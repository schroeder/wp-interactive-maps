<?php
/**
 * Large interactive map in its own browser tab.
 *
 * The page is the public URL of the map plus "?wim_view=full". It is printed
 * without the theme, so the map can use the whole window. "#ort-<id>" opens a
 * place or area directly.
 *
 * @package WP_Interactive_Maps
 * @since 1.4.0
 */

// If this file is called directly, abort.
if ( ! defined( 'WPINC' ) ) {
    die;
}

/**
 * Class WIM_Fullscreen
 */
class WIM_Fullscreen {

    /**
     * Register hooks.
     */
    public static function init() {
        add_action( 'template_redirect', array( __CLASS__, 'maybe_render' ), 11 );
        add_filter( 'the_content', array( __CLASS__, 'location_page_content' ), 20 );
    }

    /**
     * URL of the large map.
     *
     * @param int $map_id      Map post ID.
     * @param int $location_id Optional place or area to open.
     * @return string URL.
     */
    public static function get_url( $map_id, $location_id = 0 ) {
        $url = add_query_arg( 'wim_view', 'full', get_permalink( $map_id ) );
        return $location_id ? $url . '#ort-' . absint( $location_id ) : $url;
    }

    /**
     * "Open large map" link below an embedded map.
     *
     * @param int $map_id Map post ID.
     * @return string HTML.
     */
    public static function render_link( $map_id ) {
        /** Return false to hide the link to the large map. */
        if ( ! apply_filters( 'wim_show_fullscreen_link', true, $map_id ) ) {
            return '';
        }

        return sprintf(
            '<p class="wim-full-link"><a href="%1$s" target="_blank" rel="noopener">%2$s<span class="wim-sr-only"> %3$s</span></a></p>',
            esc_url( self::get_url( $map_id ) ),
            esc_html__( 'Karte groß öffnen', 'wp-interactive-maps' ),
            esc_html__( '(öffnet in neuem Tab)', 'wp-interactive-maps' )
        );
    }

    /**
     * Print the large map instead of the theme template.
     *
     * WP_Query has already checked that the visitor may see the map.
     */
    public static function maybe_render() {
        // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- read-only view.
        if ( ! isset( $_GET['wim_view'] ) || 'full' !== $_GET['wim_view'] || ! is_singular( 'wim_map' ) ) {
            return;
        }

        $map_id = get_queried_object_id();
        if ( post_password_required( $map_id ) ) {
            return; // The theme shows the password form.
        }

        $data = WIM_Map_Data::get_public_map_data( $map_id );
        if ( null === $data || '' === $data['image_full'] || ! $data['image_width'] || ! $data['image_height'] ) {
            return;
        }

        self::add_script_data( $data );

        $wim_title = self::plain( $data['title'] );
        require WIM_PLUGIN_DIR . 'includes/views/fullscreen.php';
        exit;
    }

    /**
     * Hand the map data and texts over to the script.
     *
     * @param array $data Public map data.
     */
    private static function add_script_data( $data ) {
        $settings  = WIM_Settings::get_settings();
        $locations = array();
        foreach ( $data['locations'] as $location ) {
            $is_area     = 'area' === $location['type'];
            $color       = sanitize_hex_color( (string) $location['color'] );
            $locations[] = array(
                'id'          => $location['id'],
                'title'       => self::plain( $location['title'] ),
                'type'        => $is_area ? 'area' : 'place',
                'coordinates' => $location['coordinates'],
                'color'       => $color ? $color : ( $is_area ? $settings['area_stroke_color'] : $settings['marker_color'] ),
                'excerpt'     => $location['excerpt'],
                'url'         => esc_url_raw( $location['url'], array( 'http', 'https' ) ),
                'thumb'       => $location['thumb'],
                'detail'      => $location['detail'],
            );
        }

        $payload = array(
            'image'     => $data['image_full'],
            'width'     => $data['image_width'],
            'height'    => $data['image_height'],
            'locations' => $locations,
            'i18n'      => array(
                'untitled'  => __( 'Ort ohne Titel', 'wp-interactive-maps' ),
                'close'     => __( 'Schließen', 'wp-interactive-maps' ),
                'partOf'    => __( 'Gehört zu:', 'wp-interactive-maps' ),
                'inside'    => __( 'Orte in dieser Region', 'wp-interactive-maps' ),
                'more'      => __( 'Mehr erfahren', 'wp-interactive-maps' ),
                'regions'   => __( 'Regionen', 'wp-interactive-maps' ),
                'places'    => __( 'Orte', 'wp-interactive-maps' ),
                'noResult'  => __( 'Kein Ort gefunden.', 'wp-interactive-maps' ),
                'hintMouse' => __( 'Fahr mit der Maus über die Karte und entdecke das Gelände', 'wp-interactive-maps' ),
                'hintTouch' => __( 'Tippe auf einen Ort oder eine Region', 'wp-interactive-maps' ),
            ),
        );

        // JSON_HEX_TAG: content such as "</script>" cannot leave the script element.
        wp_add_inline_script(
            'wim-map-full',
            'window.wimFull=' . wp_json_encode( $payload, JSON_HEX_TAG | JSON_HEX_AMP ) . ';',
            'before'
        );
    }

    /**
     * Title as plain text: get_the_title() returns HTML entities.
     *
     * @param string $title Title.
     * @return string
     */
    private static function plain( $title ) {
        return html_entity_decode( wp_strip_all_tags( $title ), ENT_QUOTES, 'UTF-8' );
    }

    /**
     * Page of a single place or area: add its images and a way back to the map.
     *
     * Themes only know title and content of a location.
     *
     * @param string $content Post content.
     * @return string
     */
    public static function location_page_content( $content ) {
        if ( WIM_Map_Data::$rendering || ! is_singular( 'wim_location' ) || get_the_ID() !== get_queried_object_id() ) {
            return $content;
        }

        $location_id = get_the_ID();
        if ( post_password_required( $location_id ) ) {
            return $content;
        }

        foreach ( WIM_Map_Data::get_image_ids( $location_id ) as $image_id ) {
            $image = wp_get_attachment_image( $image_id, 'large' );
            if ( $image ) {
                $content .= '<figure class="wp-block-image size-large">' . $image . '</figure>';
            }
        }

        $map_id = WIM_Map_Data::get_location_map_id( $location_id );
        if ( $map_id && 'publish' === get_post_status( $map_id ) ) {
            $content .= sprintf(
                '<p class="wim-back-to-map"><a href="%1$s">%2$s</a></p>',
                esc_url( self::get_url( $map_id, $location_id ) ),
                esc_html__( 'Auf der Karte zeigen', 'wp-interactive-maps' )
            );
        }

        return $content;
    }
}

WIM_Fullscreen::init();
