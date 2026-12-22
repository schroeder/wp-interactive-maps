<?php
/**
 * Gutenberg Block Registration
 *
 * @package WP_Interactive_Maps
 */

// If this file is called directly, abort.
if ( ! defined( 'WPINC' ) ) {
    die;
}

/**
 * Class WIM_Gutenberg_Block
 * Handles Gutenberg block registration for interactive maps.
 */
class WIM_Gutenberg_Block {

    /**
     * Initialize the class.
     */
    public function __construct() {
        // After wim_register_frontend_assets() (priority 10), so block.json
        // can reference the registered frontend handles.
        add_action( 'init', array( $this, 'register_block' ), 20 );
    }

    /**
     * Register the interactive map block from block.json.
     */
    public function register_block() {
        register_block_type(
            WIM_PLUGIN_DIR . 'blocks/map-block',
            array(
                'render_callback' => array( $this, 'render_block' ),
            )
        );

        if ( function_exists( 'wp_set_script_translations' ) ) {
            wp_set_script_translations( 'wim-interactive-map-editor-script', 'wp-interactive-maps', WIM_PLUGIN_DIR . 'languages' );
        }
    }

    /**
     * Render the block on the frontend.
     *
     * Calls the shared renderer directly instead of going through
     * do_shortcode(), and outputs the block wrapper attributes so alignment
     * (wide/full), custom classes and anchors work.
     *
     * @param array $attributes Block attributes.
     * @return string Block HTML output.
     */
    public function render_block( $attributes ) {
        $map_id = isset( $attributes['mapId'] ) ? absint( $attributes['mapId'] ) : 0;
        $layout = isset( $attributes['layout'] ) ? sanitize_key( $attributes['layout'] ) : '';

        // Nothing selected yet: render nothing on the frontend.
        if ( ! $map_id ) {
            return '';
        }

        return WIM_Shortcode::render_map( $map_id, $layout, get_block_wrapper_attributes() );
    }
}

// Initialize the Gutenberg block
new WIM_Gutenberg_Block();
