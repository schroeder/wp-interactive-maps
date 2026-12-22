<?php
/**
 * Uninstall routine for WP Interactive Maps.
 *
 * Runs only when the plugin is deleted in WordPress (Plugins → Delete),
 * not on deactivation.
 *
 * - Always: cached map data and internal flags are removed.
 * - Only if "Daten beim Löschen entfernen" is enabled in
 *   Settings → Interactive Maps: all maps, hotspots (locations), their
 *   meta data and the plugin settings are deleted permanently.
 *   Images in the media library are never deleted.
 *
 * @package WP_Interactive_Maps
 */

// Only run when WordPress uninstalls this plugin.
if ( ! defined( 'WP_UNINSTALL_PLUGIN' ) ) {
    exit;
}

/**
 * Clean up a single site.
 */
function wim_uninstall_site() {
    global $wpdb;

    // Cached map data (transients "wim_map_<id>_<version>").
    $like_value   = $wpdb->esc_like( '_transient_wim_map_' ) . '%';
    $like_timeout = $wpdb->esc_like( '_transient_timeout_wim_map_' ) . '%';
    $wpdb->query( // phpcs:ignore WordPress.DB.DirectDatabaseQuery
        $wpdb->prepare(
            "DELETE FROM {$wpdb->options} WHERE option_name LIKE %s OR option_name LIKE %s",
            $like_value,
            $like_timeout
        )
    );

    // Internal flags.
    delete_option( 'wim_flush_rewrite_rules' );

    $settings = get_option( 'wim_settings', array() );
    if ( empty( $settings['delete_data_on_uninstall'] ) ) {
        // Keep maps, hotspots, settings and the DB version, so a reinstall
        // finds everything again.
        return;
    }

    // Delete all maps and locations including their meta data.
    // Attachments (images) are not touched.
    $post_ids = get_posts(
        array(
            'post_type'        => array( 'wim_map', 'wim_location' ),
            'post_status'      => 'any',
            'posts_per_page'   => -1,
            'fields'           => 'ids',
            'no_found_rows'    => true,
            'suppress_filters' => true,
        )
    );

    // get_posts() skips trashed posts with 'any'; include them explicitly.
    $trashed = get_posts(
        array(
            'post_type'        => array( 'wim_map', 'wim_location' ),
            'post_status'      => 'trash',
            'posts_per_page'   => -1,
            'fields'           => 'ids',
            'no_found_rows'    => true,
            'suppress_filters' => true,
        )
    );

    foreach ( array_unique( array_merge( $post_ids, $trashed ) ) as $post_id ) {
        wp_delete_post( $post_id, true );
    }

    delete_option( 'wim_settings' );
    delete_option( 'wim_db_version' );
}

if ( is_multisite() ) {
    $site_ids = get_sites(
        array(
            'fields' => 'ids',
            'number' => 0,
        )
    );
    foreach ( $site_ids as $site_id ) {
        switch_to_blog( $site_id );
        wim_uninstall_site();
        restore_current_blog();
    }
} else {
    wim_uninstall_site();
}
