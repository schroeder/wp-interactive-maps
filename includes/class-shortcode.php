<?php
/**
 * Shortcode Handler Class
 *
 * Handles the [interactive_map] shortcode and provides the shared map
 * renderer that the Gutenberg block uses as well.
 *
 * @package WP_Interactive_Maps
 * @since 1.0.0
 */

// If this file is called directly, abort.
if ( ! defined( 'WPINC' ) ) {
    die;
}

/**
 * Class WIM_Shortcode
 *
 * Registers and handles the interactive map shortcode.
 */
class WIM_Shortcode {

    /**
     * Whether the frontend script data has already been added on this request.
     *
     * @var bool
     */
    private static $localized = false;

    /**
     * Map IDs whose data has already been embedded on this request.
     *
     * @var int[]
     */
    private static $inlined = array();

    /**
     * Initialize the shortcode.
     */
    public function __construct() {
        add_shortcode( 'interactive_map', array( $this, 'render_shortcode' ) );
    }

    /**
     * Render the interactive map shortcode.
     *
     * @param array $atts Shortcode attributes.
     * @return string HTML output for the map.
     */
    public function render_shortcode( $atts ) {
        $atts = shortcode_atts(
            array(
                'id'     => 0,
                'layout' => '', // Empty: use the default layout from the settings.
            ),
            $atts,
            'interactive_map'
        );

        return self::render_map( $atts['id'], $atts['layout'] );
    }

    /**
     * Render a map container. Shared by the shortcode and the block.
     *
     * @param int    $map_id             Map post ID.
     * @param string $layout             'side', 'popup' or '' for the settings default.
     * @param string $wrapper_attributes Optional extra attributes for the outer element
     *                                   (e.g. from get_block_wrapper_attributes()).
     * @return string HTML output.
     */
    public static function render_map( $map_id, $layout = '', $wrapper_attributes = '' ) {
        $map_id = absint( $map_id );
        $layout = sanitize_key( $layout );

        if ( ! in_array( $layout, array( 'side', 'popup' ), true ) ) {
            $layout = WIM_Settings::get_setting( 'default_layout', 'side' );
        }

        if ( 0 === $map_id ) {
            return self::render_error( __( 'Map ID is required. Please provide a valid map ID.', 'wp-interactive-maps' ) );
        }

        $validated_map_id = WIM_Sanitization::sanitize_map_id( $map_id );
        if ( false === $validated_map_id ) {
            return self::render_error( __( 'Invalid map ID. The specified map does not exist.', 'wp-interactive-maps' ) );
        }

        // Only published maps are public; editors may preview drafts.
        $map_post = get_post( $validated_map_id );
        if ( 'publish' !== $map_post->post_status && ! WIM_Sanitization::user_can_edit_maps( $validated_map_id ) ) {
            return self::render_error( __( 'The specified map is not published.', 'wp-interactive-maps' ) );
        }

        self::enqueue_assets();
        self::inline_map_data( $validated_map_id );

        $title = get_the_title( $map_post );

        $container = sprintf(
            '<div class="wim-map-container" data-map-id="%1$d" data-layout="%2$s" role="region" aria-label="%3$s">' .
                '<p class="wim-loading">%4$s</p>' .
            '</div>',
            $validated_map_id,
            esc_attr( $layout ),
            /* translators: %s: map title */
            esc_attr( sprintf( __( 'Interaktive Karte: %s', 'wp-interactive-maps' ), $title ) ),
            esc_html__( 'Karte wird geladen …', 'wp-interactive-maps' )
        );

        $container .= WIM_Fullscreen::render_link( $validated_map_id );

        if ( '' === $wrapper_attributes ) {
            return $container;
        }

        return sprintf( '<div %1$s>%2$s</div>', $wrapper_attributes, $container );
    }

    /**
     * Enqueue frontend CSS and JavaScript and add the script data.
     *
     * The data is added here and not on wp_enqueue_scripts: shortcodes and
     * blocks are rendered after that hook has run, so a check there never
     * saw the script as enqueued and wimData was missing on every page.
     */
    private static function enqueue_assets() {
        wp_enqueue_style( 'wim-map-display' );
        wp_enqueue_script( 'wim-map-display' );

        if ( self::$localized ) {
            return;
        }
        self::$localized = true;

        $settings = WIM_Settings::get_settings();

        $data = array(
            'restUrl'  => esc_url_raw( rest_url( 'wim/v1' ) ),
            'settings' => array(
                'markerColor'     => $settings['marker_color'],
                'areaFillColor'   => $settings['area_fill_color'],
                'areaStrokeColor' => $settings['area_stroke_color'],
                'areaFillOpacity' => $settings['area_fill_opacity'] / 100,
                'defaultLayout'   => $settings['default_layout'],
            ),
            'i18n'     => array(
                'placeholder'  => __( 'Klicke auf einen Ort oder wähle ihn mit der Tab-Taste aus, um die Details zu sehen.', 'wp-interactive-maps' ),
                'close'        => __( 'Schließen', 'wp-interactive-maps' ),
                'loadError'    => __( 'Die Karte konnte nicht geladen werden. Bitte versuche es später erneut.', 'wp-interactive-maps' ),
                'mapLabel'     => __( 'Orte auf der Karte', 'wp-interactive-maps' ),
                'detailsLabel' => __( 'Details zum Ort', 'wp-interactive-maps' ),
                /* translators: %s: location title */
                'opened'       => __( 'Details angezeigt: %s', 'wp-interactive-maps' ),
                'closed'       => __( 'Details geschlossen', 'wp-interactive-maps' ),
                'untitled'     => __( 'Ort ohne Titel', 'wp-interactive-maps' ),
                'mapImageAlt'  => __( 'Kartenbild', 'wp-interactive-maps' ),
            ),
        );

        // Logged-in users get a nonce so previews of drafts authenticate.
        // Anonymous visitors don't need it, which keeps pages cache-friendly.
        if ( is_user_logged_in() ) {
            $data['nonce'] = wp_create_nonce( 'wp_rest' );
        }

        wp_localize_script( 'wim-map-display', 'wimData', $data );

        // Custom CSS from the settings, attached to the plugin stylesheet.
        if ( ! empty( $settings['custom_css'] ) ) {
            wp_add_inline_style( 'wim-map-display', $settings['custom_css'] );
        }
    }

    /**
     * Embed the map data in the page so the frontend needs no REST request.
     *
     * The data comes from the transient cache (WIM_Map_Data). If it cannot be
     * embedded, the script falls back to the REST endpoint.
     *
     * @param int $map_id Map post ID.
     */
    private static function inline_map_data( $map_id ) {
        /**
         * Filter whether map data is embedded in the page.
         * Return false to always load it via the REST API.
         */
        if ( isset( self::$inlined[ $map_id ] ) || ! apply_filters( 'wim_inline_map_data', true, $map_id ) ) {
            return;
        }

        $data = WIM_Map_Data::get_public_map_data( $map_id );
        if ( null === $data ) {
            return;
        }
        self::$inlined[ $map_id ] = true;

        // JSON_HEX_TAG turns < and > into \u003C / \u003E, so content such as
        // "</script>" cannot break out of the script element.
        $json = wp_json_encode( $data, JSON_HEX_TAG | JSON_HEX_AMP );
        if ( false === $json ) {
            return;
        }

        wp_add_inline_script(
            'wim-map-display',
            sprintf( 'window.wimMaps=window.wimMaps||{};window.wimMaps[%d]=%s;', $map_id, $json ),
            'before'
        );
    }

    /**
     * Render error message. Only shown to users who can edit posts, so
     * visitors never see configuration errors.
     *
     * @param string $message Error message to display.
     * @return string HTML error output.
     */
    private static function render_error( $message ) {
        if ( ! current_user_can( 'edit_posts' ) ) {
            return '';
        }

        return sprintf(
            '<div class="wim-error" role="alert" style="padding: 15px; background-color: #f8d7da; border: 1px solid #f5c6cb; border-radius: 4px; color: #721c24;">
                <strong>%s:</strong> %s
            </div>',
            esc_html__( 'Interactive Map Error', 'wp-interactive-maps' ),
            esc_html( $message )
        );
    }
}

// Initialize the shortcode
new WIM_Shortcode();
