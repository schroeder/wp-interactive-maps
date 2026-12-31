<?php
/**
 * Map Data, Caching and Map ↔ Location Relation
 *
 * Single place that knows how map and hotspot data is assembled. Used by the
 * REST API (frontend fallback, block preview, visual editor) and by the
 * shortcode/block renderer, which embeds the data directly in the page.
 *
 * - Relation: a location belongs to a map via post_parent. The meta field
 *   _wim_location_map_id is kept for compatibility and mirrored automatically.
 * - Caching: the public data of a published map is stored in a transient and
 *   invalidated whenever the map, one of its locations or a used image changes.
 *
 * @package WP_Interactive_Maps
 * @since 1.3.0
 */

// If this file is called directly, abort.
if ( ! defined( 'WPINC' ) ) {
    die;
}

/**
 * Class WIM_Map_Data
 */
class WIM_Map_Data {

    /**
     * Transient prefix. The plugin version is part of the key, so an update
     * never serves data in an outdated format.
     */
    const CACHE_PREFIX = 'wim_map_';

    /**
     * Cache lifetime. Invalidation is event-based; this is only a safety net.
     */
    const CACHE_TTL = DAY_IN_SECONDS;

    /**
     * Images wider than this are not used for the large map (loading time).
     */
    const MAX_FULL_WIDTH = 5000;

    /**
     * Words of the description shown in the info box of the large map.
     */
    const EXCERPT_WORDS = 30;

    /**
     * True while location content is rendered into map data.
     *
     * @var bool
     */
    public static $rendering = false;

    /**
     * Register hooks for relation sync and cache invalidation.
     */
    public static function init() {
        // Mirror the map ID meta into post_parent (covers meta box, REST, editor).
        add_action( 'added_post_meta', array( __CLASS__, 'on_meta_changed' ), 10, 4 );
        add_action( 'updated_post_meta', array( __CLASS__, 'on_meta_changed' ), 10, 4 );
        add_action( 'deleted_post_meta', array( __CLASS__, 'on_meta_deleted' ), 10, 4 );

        // Image replaced by one of a different size: move the hotspots along.
        // Runs before the update, while the old size is still readable.
        add_action( 'update_post_meta', array( __CLASS__, 'before_map_size_changes' ), 10, 4 );

        // Permalinks of the locations are part of the cached data.
        add_action( 'permalink_structure_changed', array( __CLASS__, 'flush_all' ) );

        // Post lifecycle.
        add_action( 'save_post', array( __CLASS__, 'flush_for_post' ) );
        add_action( 'trashed_post', array( __CLASS__, 'flush_for_post' ) );
        add_action( 'untrashed_post', array( __CLASS__, 'flush_for_post' ) );
        add_action( 'before_delete_post', array( __CLASS__, 'flush_for_post' ) );

        // Images: URL, title or alt text may be part of any cached map.
        add_action( 'edit_attachment', array( __CLASS__, 'flush_all' ) );
        add_action( 'delete_attachment', array( __CLASS__, 'flush_all' ) );
    }

    /* --------------------------------------------------------------------- *
     * Relation map ↔ location
     * --------------------------------------------------------------------- */

    /**
     * Meta added/updated: sync post_parent and invalidate caches.
     *
     * @param int    $meta_id    Meta ID.
     * @param int    $object_id  Post ID.
     * @param string $meta_key   Meta key.
     * @param mixed  $meta_value Meta value.
     */
    public static function on_meta_changed( $meta_id, $object_id, $meta_key, $meta_value ) {
        if ( '_wp_attachment_image_alt' === $meta_key ) {
            self::flush_all();
            return;
        }

        if ( 0 !== strpos( $meta_key, '_wim_' ) && '_thumbnail_id' !== $meta_key ) {
            return;
        }

        if ( '_wim_location_map_id' === $meta_key ) {
            self::set_location_parent( $object_id, absint( $meta_value ) );
        }

        self::flush_for_post( $object_id );
    }

    /**
     * Meta deleted: clear post_parent if the map ID was removed.
     *
     * @param array  $meta_ids   Meta IDs.
     * @param int    $object_id  Post ID.
     * @param string $meta_key   Meta key.
     * @param mixed  $meta_value Meta value.
     */
    public static function on_meta_deleted( $meta_ids, $object_id, $meta_key, $meta_value ) {
        self::on_meta_changed( 0, $object_id, $meta_key, '_wim_location_map_id' === $meta_key ? 0 : $meta_value );
    }

    /**
     * Set the parent map of a location without triggering save_post again.
     *
     * @param int $location_id Location post ID.
     * @param int $map_id      Map post ID or 0.
     */
    public static function set_location_parent( $location_id, $map_id ) {
        global $wpdb;

        $post = get_post( $location_id );
        if ( ! $post || 'wim_location' !== $post->post_type ) {
            return;
        }

        $map_id = absint( $map_id );
        if ( $map_id && 'wim_map' !== get_post_type( $map_id ) ) {
            $map_id = 0;
        }

        $old_parent = (int) $post->post_parent;
        if ( $old_parent === $map_id ) {
            return;
        }

        // Direct update: wp_update_post() would re-run save_post and all
        // meta box handlers from inside a meta hook.
        $wpdb->update( $wpdb->posts, array( 'post_parent' => $map_id ), array( 'ID' => $post->ID ) ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery
        clean_post_cache( $post->ID );

        if ( $old_parent ) {
            self::flush( $old_parent );
        }
        if ( $map_id ) {
            self::flush( $map_id );
        }
    }

    /**
     * Map ID of a location (post_parent, falling back to the legacy meta).
     *
     * @param int $location_id Location post ID.
     * @return int Map ID or 0.
     */
    public static function get_location_map_id( $location_id ) {
        $post = get_post( $location_id );
        if ( ! $post ) {
            return 0;
        }
        if ( $post->post_parent ) {
            return (int) $post->post_parent;
        }
        return absint( get_post_meta( $location_id, '_wim_location_map_id', true ) );
    }

    /**
     * IDs of all locations of a map.
     *
     * Uses post_parent (indexed column) instead of a meta query.
     *
     * @param int   $map_id   Map post ID.
     * @param array $statuses Post statuses to include.
     * @return int[] Location IDs.
     */
    public static function query_location_ids( $map_id, $statuses = array( 'publish' ) ) {
        $map_id = absint( $map_id );
        if ( ! $map_id ) {
            return array();
        }

        $query = new WP_Query(
            array(
                'post_type'              => 'wim_location',
                'post_parent'            => $map_id,
                'post_status'            => $statuses,
                'posts_per_page'         => -1,
                'orderby'                => array(
                    'menu_order' => 'ASC',
                    'title'      => 'ASC',
                ),
                'no_found_rows'          => true,
                'update_post_term_cache' => false,
                'suppress_filters'       => false,
            )
        );

        // WP_Query has primed post and meta caches for these posts.
        return wp_list_pluck( $query->posts, 'ID' );
    }

    /* --------------------------------------------------------------------- *
     * Coordinates and image size
     * --------------------------------------------------------------------- */

    /**
     * Pixel size of the map image, the unit of all stored coordinates.
     *
     * @param int $map_id Map post ID.
     * @return int[] Width and height.
     */
    public static function get_image_size( $map_id ) {
        return array(
            absint( get_post_meta( $map_id, '_wim_map_width', true ) ),
            absint( get_post_meta( $map_id, '_wim_map_height', true ) ),
        );
    }

    /**
     * Scale coordinates of a place or an area.
     *
     * @param array $coordinates Coordinates with x/y or points.
     * @param float $fx          Horizontal factor.
     * @param float $fy          Vertical factor.
     * @return array
     */
    public static function scale_coordinates( $coordinates, $fx, $fy ) {
        if ( isset( $coordinates['points'] ) && is_array( $coordinates['points'] ) ) {
            foreach ( $coordinates['points'] as $i => $point ) {
                if ( isset( $point[0], $point[1] ) && is_numeric( $point[0] ) && is_numeric( $point[1] ) ) {
                    $coordinates['points'][ $i ] = array( round( $point[0] * $fx, 2 ), round( $point[1] * $fy, 2 ) );
                }
            }
        } elseif ( isset( $coordinates['x'], $coordinates['y'] ) && is_numeric( $coordinates['x'] ) && is_numeric( $coordinates['y'] ) ) {
            $coordinates['x'] = round( $coordinates['x'] * $fx, 2 );
            $coordinates['y'] = round( $coordinates['y'] * $fy, 2 );
        }
        return $coordinates;
    }

    /**
     * Rescale all hotspots when the width or height of the map image changes.
     *
     * Width and height are separate meta fields, so each one scales its axis.
     *
     * @param int    $meta_id    Meta ID.
     * @param int    $object_id  Post ID.
     * @param string $meta_key   Meta key.
     * @param mixed  $meta_value New value.
     */
    public static function before_map_size_changes( $meta_id, $object_id, $meta_key, $meta_value ) {
        if ( '_wim_map_width' !== $meta_key && '_wim_map_height' !== $meta_key ) {
            return;
        }

        $old = absint( get_post_meta( $object_id, $meta_key, true ) );
        $new = absint( $meta_value );
        if ( ! $old || ! $new || $old === $new ) {
            return;
        }

        $factor = $new / $old;
        $fx     = '_wim_map_width' === $meta_key ? $factor : 1;
        $fy     = '_wim_map_height' === $meta_key ? $factor : 1;

        // All statuses, including drafts and trash.
        foreach ( self::query_location_ids( $object_id, array_values( get_post_stati() ) ) as $location_id ) {
            $coordinates = json_decode( (string) get_post_meta( $location_id, '_wim_location_coordinates', true ), true );
            if ( is_array( $coordinates ) ) {
                update_post_meta( $location_id, '_wim_location_coordinates', wp_json_encode( self::scale_coordinates( $coordinates, $fx, $fy ) ) );
            }
        }
    }

    /* --------------------------------------------------------------------- *
     * Data assembly
     * --------------------------------------------------------------------- */

    /**
     * Decode the stored image IDs of a location.
     *
     * @param int $location_id Location post ID.
     * @return int[] Attachment IDs.
     */
    public static function get_image_ids( $location_id ) {
        $images_json = get_post_meta( $location_id, '_wim_location_images', true );
        $image_ids   = ! empty( $images_json ) ? json_decode( $images_json, true ) : array();

        return is_array( $image_ids ) ? array_values( array_filter( array_map( 'absint', $image_ids ) ) ) : array();
    }

    /**
     * Load all attachments (posts + meta) of the given locations at once.
     *
     * @param int[] $location_ids Location post IDs.
     */
    public static function prime_image_caches( $location_ids ) {
        $attachment_ids = array();
        foreach ( $location_ids as $location_id ) {
            $attachment_ids   = array_merge( $attachment_ids, self::get_image_ids( $location_id ) );
            $attachment_ids[] = (int) get_post_thumbnail_id( $location_id );
        }

        $attachment_ids = array_unique( array_filter( $attachment_ids ) );
        if ( $attachment_ids ) {
            _prime_post_caches( $attachment_ids, false, true );
        }
    }

    /**
     * Build the hotspot payload for a location.
     *
     * - 'view': public frontend data, content rendered through the_content.
     * - 'edit': editor data with raw content, status and capabilities.
     *
     * @param int    $location_id Location post ID.
     * @param string $context     'view' or 'edit'.
     * @return array Hotspot data.
     */
    public static function build_hotspot_data( $location_id, $context = 'view' ) {
        $post = get_post( $location_id );
        if ( ! $post ) {
            return array();
        }

        $coordinates_json = get_post_meta( $location_id, '_wim_location_coordinates', true );
        $coordinates      = ! empty( $coordinates_json ) ? json_decode( $coordinates_json, true ) : null;

        $images = array();
        foreach ( self::get_image_ids( $location_id ) as $img_id ) {
            $img_url = wp_get_attachment_url( $img_id );
            if ( ! $img_url ) {
                continue;
            }
            $img_alt  = get_post_meta( $img_id, '_wp_attachment_image_alt', true );
            $images[] = array(
                'id'  => $img_id,
                'url' => $img_url,
                'alt' => $img_alt ? $img_alt : get_the_title( $img_id ),
            );
        }

        $data = array(
            'id'          => (int) $post->ID,
            'title'       => get_the_title( $post ),
            'type'        => get_post_meta( $location_id, '_wim_location_type', true ),
            'coordinates' => $coordinates,
            'color'       => get_post_meta( $location_id, '_wim_location_marker_color', true ),
            'images'      => $images,
            // Only shown once the visitor zooms in (large map).
            'detail'      => (bool) get_post_meta( $location_id, '_wim_location_detail', true ),
        );

        if ( 'edit' === $context ) {
            $data['title']       = $post->post_title;
            $data['content']     = $post->post_content;
            $data['status']      = $post->post_status;
            $data['can_publish'] = current_user_can( 'publish_post', $post->ID );
            $data['can_delete']  = current_user_can( 'delete_post', $post->ID );
            $data['link']        = (string) get_post_meta( $location_id, '_wim_location_link', true );
            // Lets an open editor notice that the map image was replaced.
            $data['image_size']  = self::get_image_size( self::get_location_map_id( $location_id ) );
        } else {
            $data['content'] = self::render_content( $post );
            $data['excerpt'] = self::excerpt( $data['content'] );
            $data['url']     = self::get_location_url( $location_id );
            $data['thumb']   = self::get_thumb( $location_id, $images );
        }

        return $data;
    }

    /**
     * Link target of a location: the link field or the location's own page.
     *
     * @param int $location_id Location post ID.
     * @return string URL.
     */
    public static function get_location_url( $location_id ) {
        $link = (string) get_post_meta( $location_id, '_wim_location_link', true );
        return '' !== $link ? $link : (string) get_permalink( $location_id );
    }

    /**
     * Plain text excerpt of rendered content.
     *
     * @param string $html Rendered content.
     * @return string Plain text (entities decoded).
     */
    private static function excerpt( $html ) {
        // Keep words of neighbouring blocks apart when the tags are removed.
        $text = wp_strip_all_tags( str_replace( '<', ' <', $html ) );
        $text = html_entity_decode( $text, ENT_QUOTES, 'UTF-8' );
        $text = trim( preg_replace( array( '/\s+/u', '/ ([.,;:!?])/u' ), array( ' ', '$1' ), $text ) );
        return html_entity_decode( wp_trim_words( $text, self::EXCERPT_WORDS, '…' ), ENT_QUOTES, 'UTF-8' );
    }

    /**
     * Image for the info box: first hotspot image, then the featured image.
     *
     * Without either, the large map shows a section of the map instead.
     *
     * @param int   $location_id Location post ID.
     * @param array $images      Hotspot images.
     * @return array|null URL and alt text.
     */
    private static function get_thumb( $location_id, $images ) {
        $image_id = $images ? $images[0]['id'] : (int) get_post_thumbnail_id( $location_id );
        $src      = $image_id ? wp_get_attachment_image_src( $image_id, 'large' ) : false;
        if ( ! $src ) {
            return null;
        }
        return array(
            'url' => $src[0],
            'alt' => (string) get_post_meta( $image_id, '_wp_attachment_image_alt', true ),
        );
    }

    /**
     * URL of the sharpest usable version of the map image.
     *
     * WordPress reduces uploads to 2560 px but keeps the original. The large
     * map uses the original as long as it is not excessively wide.
     *
     * @param int $image_id Attachment ID.
     * @return string URL.
     */
    private static function get_full_image_url( $image_id ) {
        $path = wp_get_original_image_path( $image_id );
        $size = $path && file_exists( $path ) ? wp_getimagesize( $path ) : false;
        if ( $size && $size[0] <= self::MAX_FULL_WIDTH ) {
            $url = wp_get_original_image_url( $image_id );
            if ( $url ) {
                return $url;
            }
        }
        return (string) wp_get_attachment_url( $image_id );
    }

    /**
     * Run the_content for a post and restore the global post afterwards.
     *
     * Restores the previous global manually (not wp_reset_postdata()), because
     * this also runs inside a shortcode while the page itself is in the loop.
     *
     * @param WP_Post $post Post.
     * @return string Rendered HTML.
     */
    private static function render_content( $post ) {
        $previous        = isset( $GLOBALS['post'] ) ? $GLOBALS['post'] : null;
        $GLOBALS['post'] = $post; // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited
        setup_postdata( $post );

        $nested          = self::$rendering;
        self::$rendering = true;
        $html            = apply_filters( 'the_content', $post->post_content );
        self::$rendering = $nested;

        $GLOBALS['post'] = $previous; // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited
        if ( $previous instanceof WP_Post ) {
            setup_postdata( $previous );
        }

        return $html;
    }

    /**
     * Assemble the public data of a map (published locations only).
     *
     * @param int $map_id Map post ID.
     * @return array|null Map data or null if the map does not exist.
     */
    private static function build_public_map_data( $map_id ) {
        $map_post = get_post( $map_id );
        if ( ! $map_post || 'wim_map' !== $map_post->post_type ) {
            return null;
        }

        $image_id = absint( get_post_meta( $map_id, '_wim_map_image_id', true ) );

        $location_ids = self::query_location_ids( $map_id, array( 'publish' ) );
        self::prime_image_caches( $location_ids );

        $locations = array();
        foreach ( $location_ids as $location_id ) {
            $locations[] = self::build_hotspot_data( $location_id, 'view' );
        }

        return array(
            'id'           => (int) $map_id,
            'title'        => $map_post->post_title,
            'description'  => self::render_content( $map_post ),
            'image_url'    => $image_id ? (string) wp_get_attachment_url( $image_id ) : '',
            'image_full'   => $image_id ? self::get_full_image_url( $image_id ) : '',
            'image_width'  => absint( get_post_meta( $map_id, '_wim_map_width', true ) ),
            'image_height' => absint( get_post_meta( $map_id, '_wim_map_height', true ) ),
            'locations'    => $locations,
        );
    }

    /**
     * Public map data, cached for published maps.
     *
     * Access checks are the caller's job (REST permission callback, renderer).
     *
     * @param int $map_id Map post ID.
     * @return array|null Map data or null if the map does not exist.
     */
    public static function get_public_map_data( $map_id ) {
        $map_id = absint( $map_id );
        $post   = get_post( $map_id );
        if ( ! $post || 'wim_map' !== $post->post_type ) {
            return null;
        }

        // Drafts (editor preview) are never cached.
        if ( 'publish' !== $post->post_status ) {
            return self::build_public_map_data( $map_id );
        }

        $key    = self::cache_key( $map_id );
        $cached = get_transient( $key );
        if ( is_array( $cached ) ) {
            return $cached;
        }

        $data = self::build_public_map_data( $map_id );
        if ( null !== $data ) {
            set_transient( $key, $data, self::CACHE_TTL );
        }

        return $data;
    }

    /**
     * ETag for a map payload (changes whenever the data changes).
     *
     * @param array $data Map data.
     * @return string Quoted ETag.
     */
    public static function etag( $data ) {
        return '"' . md5( WIM_VERSION . wp_json_encode( $data ) ) . '"';
    }

    /* --------------------------------------------------------------------- *
     * Cache invalidation
     * --------------------------------------------------------------------- */

    /**
     * Transient key of a map.
     *
     * @param int $map_id Map post ID.
     * @return string
     */
    private static function cache_key( $map_id ) {
        return self::CACHE_PREFIX . absint( $map_id ) . '_' . str_replace( '.', '', WIM_VERSION );
    }

    /**
     * Delete the cached data of one map.
     *
     * @param int $map_id Map post ID.
     */
    public static function flush( $map_id ) {
        $map_id = absint( $map_id );
        if ( $map_id ) {
            delete_transient( self::cache_key( $map_id ) );
        }
    }

    /**
     * Invalidate the cache affected by a changed post.
     *
     * @param int $post_id Post ID.
     */
    public static function flush_for_post( $post_id ) {
        $type = get_post_type( $post_id );

        if ( 'wim_map' === $type ) {
            self::flush( $post_id );
        } elseif ( 'wim_location' === $type ) {
            self::flush( self::get_location_map_id( $post_id ) );
            // Meta may point elsewhere during a move; flush that one too.
            self::flush( absint( get_post_meta( $post_id, '_wim_location_map_id', true ) ) );
        }
    }

    /**
     * Delete the cached data of all maps (e.g. after an image changed).
     */
    public static function flush_all() {
        $map_ids = get_posts(
            array(
                'post_type'      => 'wim_map',
                'post_status'    => 'any',
                'posts_per_page' => -1,
                'fields'         => 'ids',
                'no_found_rows'  => true,
            )
        );

        foreach ( $map_ids as $map_id ) {
            self::flush( $map_id );
        }
    }
}

WIM_Map_Data::init();
