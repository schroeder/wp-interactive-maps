<?php
/**
 * Plugin Name: WP Interactive Maps
 * Plugin URI: https://schmedding.digital
 * Description: Create interactive maps with clickable locations (points and areas) for WordPress sites
 * Version: 1.5.0
 * Author: Dirk Schmedding
 * Author URI: https://schmedding.digital
 * License: GPL v2 or later
 * License URI: https://www.gnu.org/licenses/gpl-2.0.html
 * Text Domain: wp-interactive-maps
 * Domain Path: /languages
 * Requires at least: 5.8
 * Requires PHP: 7.4
 */

// If this file is called directly, abort.
if ( ! defined( 'WPINC' ) ) {
    die;
}

/**
 * Plugin version.
 */
define( 'WIM_VERSION', '1.5.0' );

/**
 * Plugin root directory path.
 */
define( 'WIM_PLUGIN_DIR', plugin_dir_path( __FILE__ ) );

/**
 * Plugin root directory URL.
 */
define( 'WIM_PLUGIN_URL', plugin_dir_url( __FILE__ ) );

/**
 * Plugin basename.
 */
define( 'WIM_PLUGIN_BASENAME', plugin_basename( __FILE__ ) );

/**
 * Activation hook.
 * Runs when the plugin is activated.
 */
function wim_activate() {
    // Load required files for activation
    require_once WIM_PLUGIN_DIR . 'includes/class-sanitization.php';
    require_once WIM_PLUGIN_DIR . 'includes/class-post-types.php';
    
    // Trigger post type registration
    $post_types = new WIM_Post_Types();
    $post_types->register_post_types();
    $post_types->register_meta_fields();
    
    // Flush rewrite rules to register custom post types
    flush_rewrite_rules();
}
register_activation_hook( __FILE__, 'wim_activate' );

/**
 * Deactivation hook.
 * Runs when the plugin is deactivated.
 */
function wim_deactivate() {
    // Flush rewrite rules to clean up custom post types
    flush_rewrite_rules();
}
register_deactivation_hook( __FILE__, 'wim_deactivate' );

/**
 * Initialize the plugin.
 * Load all required files and initialize components.
 */
function wim_init() {
    // Load plugin classes
    require_once WIM_PLUGIN_DIR . 'includes/class-sanitization.php';
    require_once WIM_PLUGIN_DIR . 'includes/class-post-types.php';
    require_once WIM_PLUGIN_DIR . 'includes/class-map-data.php';
    require_once WIM_PLUGIN_DIR . 'includes/class-meta-boxes.php';
    require_once WIM_PLUGIN_DIR . 'includes/class-rest-api.php';
    require_once WIM_PLUGIN_DIR . 'includes/class-fullscreen.php';
    require_once WIM_PLUGIN_DIR . 'includes/class-shortcode.php';
    require_once WIM_PLUGIN_DIR . 'includes/class-gutenberg-block.php';
    require_once WIM_PLUGIN_DIR . 'includes/class-settings.php';
    
    // Note: All classes are instantiated within their respective files
    // This ensures proper initialization order and hook registration

    // Run data migrations when the stored version differs from the current one.
    wim_maybe_upgrade();
}
add_action( 'plugins_loaded', 'wim_init' );

/**
 * Run version-based data migrations.
 *
 * Keeps existing location data compatible with the unified visual editor.
 * Safe to run on every load: it only acts when the stored DB version is older
 * than the current plugin version.
 */
function wim_maybe_upgrade() {
    $installed = get_option( 'wim_db_version', '0' );

    if ( version_compare( $installed, WIM_VERSION, '>=' ) ) {
        return;
    }

    // Migration for 1.1.0: normalise locations so the visual editor can
    // always rely on a location type being present.
    if ( version_compare( $installed, '1.1.0', '<' ) ) {
        wim_migrate_110_normalise_locations();
    }

    // Migration for 1.2.0: re-sanitise stored JSON meta that older versions
    // accepted unfiltered via the REST API.
    if ( version_compare( $installed, '1.2.0', '<' ) ) {
        wim_migrate_120_sanitise_location_meta();

        // Locations no longer have public URLs: rebuild rewrite rules once
        // the post types are registered (see wim_maybe_flush_rewrite_rules).
        update_option( 'wim_flush_rewrite_rules', 1 );
    }

    // Migration for 1.3.0: the map of a location is stored in post_parent.
    if ( version_compare( $installed, '1.3.0', '<' ) ) {
        wim_migrate_130_location_parent();
    }

    // 1.4.0: locations have public URLs again (default target of the info box
    // on the large map), so the rewrite rules must be rebuilt once.
    if ( version_compare( $installed, '1.4.0', '<' ) ) {
        update_option( 'wim_flush_rewrite_rules', 1 );
    }

    update_option( 'wim_db_version', WIM_VERSION );
}

/**
 * Flush rewrite rules after an update that changed post type URLs.
 * Runs late on init, after the post types are registered.
 */
function wim_maybe_flush_rewrite_rules() {
    if ( get_option( 'wim_flush_rewrite_rules' ) ) {
        delete_option( 'wim_flush_rewrite_rules' );
        flush_rewrite_rules();
    }
}
add_action( 'init', 'wim_maybe_flush_rewrite_rules', 99 );

/**
 * 1.1.0 migration: ensure every location has a type and a sane color.
 */
function wim_migrate_110_normalise_locations() {
    $locations = get_posts(
        array(
            'post_type'      => 'wim_location',
            'post_status'    => 'any',
            'posts_per_page' => -1,
            'fields'         => 'ids',
        )
    );

    foreach ( $locations as $location_id ) {
        $type = get_post_meta( $location_id, '_wim_location_type', true );

        // Infer the type from stored coordinates when it is missing.
        if ( empty( $type ) ) {
            $coordinates_json = get_post_meta( $location_id, '_wim_location_coordinates', true );
            $coordinates      = ! empty( $coordinates_json ) ? json_decode( $coordinates_json, true ) : null;

            if ( is_array( $coordinates ) && isset( $coordinates['points'] ) ) {
                $type = 'area';
            } else {
                $type = 'place';
            }

            update_post_meta( $location_id, '_wim_location_type', $type );
        }

        // Guarantee a default color so markers always render.
        $color = get_post_meta( $location_id, '_wim_location_marker_color', true );
        if ( empty( $color ) ) {
            $default = ( 'area' === $type ) ? '#3388ff' : '#ff6600';
            update_post_meta( $location_id, '_wim_location_marker_color', $default );
        }
    }
}

/**
 * 1.2.0 migration: normalise image and coordinate meta to strict JSON.
 *
 * Earlier versions stored these fields with sanitize_text_field only, which
 * allowed arbitrary strings. Invalid values are replaced or removed.
 */
function wim_migrate_120_sanitise_location_meta() {
    $locations = get_posts(
        array(
            'post_type'      => 'wim_location',
            'post_status'    => 'any',
            'posts_per_page' => -1,
            'fields'         => 'ids',
        )
    );

    foreach ( $locations as $location_id ) {
        $images = get_post_meta( $location_id, '_wim_location_images', true );
        if ( '' !== $images ) {
            update_post_meta( $location_id, '_wim_location_images', WIM_Sanitization::sanitize_image_ids_json( $images ) );
        }

        $coordinates = get_post_meta( $location_id, '_wim_location_coordinates', true );
        if ( '' !== $coordinates ) {
            $type      = get_post_meta( $location_id, '_wim_location_type', true );
            $sanitized = WIM_Sanitization::sanitize_coordinates_json( $coordinates, 'area' === $type ? 'area' : 'place' );
            if ( false === $sanitized ) {
                delete_post_meta( $location_id, '_wim_location_coordinates' );
            } else {
                update_post_meta( $location_id, '_wim_location_coordinates', $sanitized );
            }
        }
    }
}

/**
 * 1.3.0 migration: copy the map ID meta into post_parent.
 *
 * Queries can then use the indexed post_parent column instead of a meta query.
 * The meta stays in place and is kept in sync by WIM_Map_Data.
 */
function wim_migrate_130_location_parent() {
    $locations = get_posts(
        array(
            'post_type'      => 'wim_location',
            'post_status'    => 'any',
            'posts_per_page' => -1,
            'fields'         => 'ids',
        )
    );

    foreach ( $locations as $location_id ) {
        $map_id = absint( get_post_meta( $location_id, '_wim_location_map_id', true ) );
        WIM_Map_Data::set_location_parent( $location_id, $map_id );
    }
}

/**
 * Enqueue admin scripts and styles.
 */
function wim_enqueue_admin_assets( $hook ) {
    // Only load on our post type edit screens
    global $post_type;
    if ( ! in_array( $post_type, array( 'wim_map', 'wim_location' ), true ) ) {
        return;
    }
    
    wp_enqueue_style(
        'wim-admin-styles',
        WIM_PLUGIN_URL . 'admin/css/admin-styles.css',
        array(),
        WIM_VERSION
    );
}
add_action( 'admin_enqueue_scripts', 'wim_enqueue_admin_assets' );

/**
 * Register frontend scripts and styles.
 *
 * Registered on init (not wp_enqueue_scripts) so the shortcode and the block
 * can enqueue them while the content is rendered. Localisation happens in
 * WIM_Shortcode::enqueue_assets(), i.e. only when a map is actually output.
 */
function wim_register_frontend_assets() {
    wp_register_style(
        'wim-map-display',
        WIM_PLUGIN_URL . 'public/css/map-display.css',
        array(),
        WIM_VERSION
    );

    wp_register_script(
        'wim-map-display',
        WIM_PLUGIN_URL . 'public/js/map-display.js',
        array(),
        WIM_VERSION,
        true
    );

    // Large map in its own tab (see WIM_Fullscreen).
    wp_register_style( 'wim-map-full', WIM_PLUGIN_URL . 'public/css/map-full.css', array(), WIM_VERSION );
    wp_register_script( 'wim-map-full', WIM_PLUGIN_URL . 'public/js/map-full.js', array(), WIM_VERSION, true );
}
add_action( 'init', 'wim_register_frontend_assets' );
