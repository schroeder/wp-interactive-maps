<?php
/**
 * REST API Endpoints
 *
 * Handles custom REST API endpoints for maps and locations.
 *
 * @package WP_Interactive_Maps
 * @since 1.0.0
 */

// If this file is called directly, abort.
if ( ! defined( 'WPINC' ) ) {
    die;
}

/**
 * Class WIM_REST_API
 *
 * Registers and manages custom REST API endpoints.
 */
class WIM_REST_API {

    /**
     * API namespace.
     *
     * @var string
     */
    private $namespace = 'wim/v1';

    /**
     * Initialize the class and register hooks.
     */
    public function __construct() {
        add_action( 'rest_api_init', array( $this, 'register_routes' ) );
        add_filter( 'rest_pre_serve_request', array( $this, 'serve_not_modified' ), 10, 2 );
    }

    /**
     * Register REST API routes.
     */
    public function register_routes() {
        // Register map endpoint
        register_rest_route(
            $this->namespace,
            '/maps/(?P<id>\d+)',
            array(
                'methods'             => 'GET',
                'callback'            => array( $this, 'get_map' ),
                'permission_callback' => array( $this, 'get_map_permissions_check' ),
                'args'                => array(
                    'id' => array(
                        'validate_callback' => function( $param, $request, $key ) {
                            return is_numeric( $param );
                        },
                        'sanitize_callback' => 'absint',
                    ),
                ),
            )
        );

        // Register location endpoint
        register_rest_route(
            $this->namespace,
            '/locations/(?P<id>\d+)',
            array(
                'methods'             => 'GET',
                'callback'            => array( $this, 'get_location' ),
                'permission_callback' => array( $this, 'get_location_permissions_check' ),
                'args'                => array(
                    'id' => array(
                        'validate_callback' => function( $param, $request, $key ) {
                            return is_numeric( $param );
                        },
                        'sanitize_callback' => 'absint',
                    ),
                ),
            )
        );

        // Editor endpoint: get all hotspots of a map (incl. drafts) for the visual editor.
        register_rest_route(
            $this->namespace,
            '/maps/(?P<id>\d+)/editor',
            array(
                'methods'             => 'GET',
                'callback'            => array( $this, 'get_map_editor_data' ),
                'permission_callback' => array( $this, 'edit_map_permissions_check' ),
                'args'                => array(
                    'id' => array(
                        'validate_callback' => function( $param ) {
                            return is_numeric( $param );
                        },
                        'sanitize_callback' => 'absint',
                    ),
                ),
            )
        );

        // Editor endpoint: create a new hotspot (location) for a map.
        register_rest_route(
            $this->namespace,
            '/maps/(?P<id>\d+)/hotspots',
            array(
                'methods'             => 'POST',
                'callback'            => array( $this, 'create_hotspot' ),
                'permission_callback' => array( $this, 'edit_map_permissions_check' ),
                'args'                => array(
                    'id' => array(
                        'validate_callback' => function( $param ) {
                            return is_numeric( $param );
                        },
                        'sanitize_callback' => 'absint',
                    ),
                ),
            )
        );

        // Editor endpoint: update or delete an existing hotspot (location).
        register_rest_route(
            $this->namespace,
            '/hotspots/(?P<id>\d+)',
            array(
                array(
                    'methods'             => 'POST',
                    'callback'            => array( $this, 'update_hotspot' ),
                    'permission_callback' => array( $this, 'edit_location_permissions_check' ),
                    'args'                => array(
                        'id' => array(
                            'validate_callback' => function( $param ) {
                                return is_numeric( $param );
                            },
                            'sanitize_callback' => 'absint',
                        ),
                    ),
                ),
                array(
                    'methods'             => 'DELETE',
                    'callback'            => array( $this, 'delete_hotspot' ),
                    'permission_callback' => array( $this, 'delete_location_permissions_check' ),
                    'args'                => array(
                        'id' => array(
                            'validate_callback' => function( $param ) {
                                return is_numeric( $param );
                            },
                            'sanitize_callback' => 'absint',
                        ),
                    ),
                ),
            )
        );
    }

    /**
     * Get map data with all associated locations.
     *
     * @param WP_REST_Request $request Full request data.
     * @return WP_REST_Response|WP_Error Response object on success, or WP_Error object on failure.
     */
    public function get_map( $request ) {
        $map_id = $request->get_param( 'id' );

        // Validate map ID
        if ( empty( $map_id ) || $map_id <= 0 ) {
            return new WP_Error(
                'invalid_map_id',
                __( 'Invalid map ID provided.', 'wp-interactive-maps' ),
                array( 'status' => 400 )
            );
        }

        // Get map post
        $map_post = get_post( $map_id );

        // Check if map exists
        if ( ! $map_post || $map_post->post_type !== 'wim_map' ) {
            return new WP_Error(
                'map_not_found',
                __( 'Map not found.', 'wp-interactive-maps' ),
                array( 'status' => 404 )
            );
        }

        // Check if map is published or user has permission to view
        if ( $map_post->post_status !== 'publish' && ! current_user_can( 'edit_post', $map_id ) ) {
            return new WP_Error(
                'map_not_accessible',
                __( 'You do not have permission to access this map.', 'wp-interactive-maps' ),
                array( 'status' => 403 )
            );
        }

        $data = WIM_Map_Data::get_public_map_data( $map_id );
        if ( null === $data ) {
            return new WP_Error(
                'map_not_found',
                __( 'Map not found.', 'wp-interactive-maps' ),
                array( 'status' => 404 )
            );
        }

        return $this->cacheable_response( $data, $request, 'publish' === $map_post->post_status );
    }

    /**
     * Build a response with HTTP caching headers.
     *
     * - ETag on every response; a matching If-None-Match yields 304 without body.
     * - Anonymous requests for published maps may be cached by browsers and
     *   CDNs for 5 minutes. Logged-in users always revalidate.
     *
     * @param array           $data      Response data.
     * @param WP_REST_Request $request   Request.
     * @param bool            $is_public Whether the map is published.
     * @return WP_REST_Response
     */
    private function cacheable_response( $data, $request, $is_public ) {
        $etag = WIM_Map_Data::etag( $data );

        $if_none_match = $request->get_header( 'if_none_match' );
        $not_modified  = $if_none_match && in_array( $etag, array_map( 'trim', explode( ',', $if_none_match ) ), true );

        $response = $not_modified ? new WP_REST_Response( null, 304 ) : new WP_REST_Response( $data, 200 );
        $response->header( 'ETag', $etag );

        if ( $is_public && ! is_user_logged_in() ) {
            /** Filter the max-age (seconds) for public map responses. */
            $max_age = absint( apply_filters( 'wim_rest_map_max_age', 5 * MINUTE_IN_SECONDS ) );
            $response->header( 'Cache-Control', 'public, max-age=' . $max_age . ', stale-while-revalidate=60' );
        } else {
            $response->header( 'Cache-Control', 'private, no-cache' );
        }

        return $response;
    }

    /**
     * Send 304 responses without a body.
     *
     * WP_REST_Server would otherwise echo "null". Headers and status have
     * already been sent when this filter runs.
     *
     * @param bool             $served  Whether the request has been served.
     * @param WP_HTTP_Response $result  Result to send.
     * @return bool
     */
    public function serve_not_modified( $served, $result ) {
        if ( ! $served && $result instanceof WP_HTTP_Response && 304 === $result->get_status() ) {
            return true;
        }
        return $served;
    }

    /**
     * Get single location data.
     *
     * @param WP_REST_Request $request Full request data.
     * @return WP_REST_Response|WP_Error Response object on success, or WP_Error object on failure.
     */
    public function get_location( $request ) {
        $location_id = $request->get_param( 'id' );

        // Validate location ID
        if ( empty( $location_id ) || $location_id <= 0 ) {
            return new WP_Error(
                'invalid_location_id',
                __( 'Invalid location ID provided.', 'wp-interactive-maps' ),
                array( 'status' => 400 )
            );
        }

        // Get location post
        $location_post = get_post( $location_id );

        // Check if location exists
        if ( ! $location_post || $location_post->post_type !== 'wim_location' ) {
            return new WP_Error(
                'location_not_found',
                __( 'Location not found.', 'wp-interactive-maps' ),
                array( 'status' => 404 )
            );
        }

        // Check if location is published or user has permission to view
        if ( $location_post->post_status !== 'publish' && ! current_user_can( 'edit_post', $location_id ) ) {
            return new WP_Error(
                'location_not_accessible',
                __( 'You do not have permission to access this location.', 'wp-interactive-maps' ),
                array( 'status' => 403 )
            );
        }

        WIM_Map_Data::prime_image_caches( array( $location_id ) );

        $response           = WIM_Map_Data::build_hotspot_data( $location_id, 'view' );
        $response['map_id'] = WIM_Map_Data::get_location_map_id( $location_id );

        return rest_ensure_response( $response );
    }

    /**
     * Check permissions for map endpoint.
     *
     * @param WP_REST_Request $request Full request data.
     * @return bool|WP_Error True if the request has permission, WP_Error otherwise.
     */
    public function get_map_permissions_check( $request ) {
        $map_id = $request->get_param( 'id' );
        
        // Validate map ID
        if ( ! $map_id || $map_id <= 0 ) {
            return new WP_Error(
                'invalid_map_id',
                __( 'Invalid map ID provided.', 'wp-interactive-maps' ),
                array( 'status' => 400 )
            );
        }
        
        // Get the post
        $post = get_post( $map_id );
        
        // If post doesn't exist, allow the request to proceed to get proper 404 error
        if ( ! $post ) {
            return true;
        }
        
        // Verify it's a map post type
        if ( 'wim_map' !== $post->post_type ) {
            return new WP_Error(
                'invalid_post_type',
                __( 'The specified ID is not a map.', 'wp-interactive-maps' ),
                array( 'status' => 400 )
            );
        }
        
        // If post is published, allow public access
        if ( 'publish' === $post->post_status ) {
            return true;
        }
        
        // For non-published posts, check if user can edit
        if ( ! WIM_Sanitization::user_can_edit_maps( $map_id ) ) {
            return new WP_Error(
                'rest_forbidden',
                __( 'You do not have permission to access this map.', 'wp-interactive-maps' ),
                array( 'status' => 403 )
            );
        }
        
        return true;
    }

    /**
     * Check permissions for location endpoint.
     *
     * @param WP_REST_Request $request Full request data.
     * @return bool|WP_Error True if the request has permission, WP_Error otherwise.
     */
    public function get_location_permissions_check( $request ) {
        $location_id = $request->get_param( 'id' );
        
        // Validate location ID
        if ( ! $location_id || $location_id <= 0 ) {
            return new WP_Error(
                'invalid_location_id',
                __( 'Invalid location ID provided.', 'wp-interactive-maps' ),
                array( 'status' => 400 )
            );
        }
        
        // Get the post
        $post = get_post( $location_id );
        
        // If post doesn't exist, allow the request to proceed to get proper 404 error
        if ( ! $post ) {
            return true;
        }
        
        // Verify it's a location post type
        if ( 'wim_location' !== $post->post_type ) {
            return new WP_Error(
                'invalid_post_type',
                __( 'The specified ID is not a location.', 'wp-interactive-maps' ),
                array( 'status' => 400 )
            );
        }
        
        // If post is published, allow public access
        if ( 'publish' === $post->post_status ) {
            return true;
        }
        
        // For non-published posts, check if user can edit
        if ( ! WIM_Sanitization::user_can_edit_maps( $location_id ) ) {
            return new WP_Error(
                'rest_forbidden',
                __( 'You do not have permission to access this location.', 'wp-interactive-maps' ),
                array( 'status' => 403 )
            );
        }
        
        return true;
    }

    /**
     * Permission check for editing a map (used by editor endpoints).
     *
     * @param WP_REST_Request $request Full request data.
     * @return bool|WP_Error True if allowed, WP_Error otherwise.
     */
    public function edit_map_permissions_check( $request ) {
        $map_id = $request->get_param( 'id' );
        $post   = get_post( $map_id );

        if ( ! $post || 'wim_map' !== $post->post_type ) {
            return new WP_Error(
                'map_not_found',
                __( 'Map not found.', 'wp-interactive-maps' ),
                array( 'status' => 404 )
            );
        }

        if ( ! current_user_can( 'edit_post', $map_id ) ) {
            return new WP_Error(
                'rest_forbidden',
                __( 'You do not have permission to edit this map.', 'wp-interactive-maps' ),
                array( 'status' => 403 )
            );
        }

        return true;
    }

    /**
     * Permission check for editing a single hotspot/location.
     *
     * @param WP_REST_Request $request Full request data.
     * @return bool|WP_Error True if allowed, WP_Error otherwise.
     */
    public function edit_location_permissions_check( $request ) {
        $location_id = $request->get_param( 'id' );
        $post        = get_post( $location_id );

        if ( ! $post || 'wim_location' !== $post->post_type ) {
            return new WP_Error(
                'location_not_found',
                __( 'Location not found.', 'wp-interactive-maps' ),
                array( 'status' => 404 )
            );
        }

        if ( ! current_user_can( 'edit_post', $location_id ) ) {
            return new WP_Error(
                'rest_forbidden',
                __( 'You do not have permission to edit this location.', 'wp-interactive-maps' ),
                array( 'status' => 403 )
            );
        }

        return true;
    }

    /**
     * Permission check for deleting a single hotspot/location.
     *
     * @param WP_REST_Request $request Full request data.
     * @return bool|WP_Error True if allowed, WP_Error otherwise.
     */
    public function delete_location_permissions_check( $request ) {
        $check = $this->edit_location_permissions_check( $request );
        if ( true !== $check ) {
            return $check;
        }

        if ( ! current_user_can( 'delete_post', $request->get_param( 'id' ) ) ) {
            return new WP_Error(
                'rest_forbidden',
                __( 'You do not have permission to delete this location.', 'wp-interactive-maps' ),
                array( 'status' => 403 )
            );
        }

        return true;
    }

    /**
     * Sanitize hotspot content the same way WordPress core does for posts:
     * users with unfiltered_html keep their markup, everyone else is filtered.
     *
     * @param mixed $content Raw content.
     * @return string Sanitized content.
     */
    private function sanitize_content( $content ) {
        $content = is_string( $content ) ? $content : '';

        return current_user_can( 'unfiltered_html' ) ? $content : wp_kses_post( $content );
    }

    /**
     * Get all hotspots for a map, including drafts, for the visual editor.
     *
     * @param WP_REST_Request $request Full request data.
     * @return WP_REST_Response|WP_Error
     */
    public function get_map_editor_data( $request ) {
        $map_id = $request->get_param( 'id' );

        $image_id     = get_post_meta( $map_id, '_wim_map_image_id', true );
        $image_url    = $image_id ? wp_get_attachment_url( $image_id ) : '';
        $image_width  = absint( get_post_meta( $map_id, '_wim_map_width', true ) );
        $image_height = absint( get_post_meta( $map_id, '_wim_map_height', true ) );

        $location_ids = WIM_Map_Data::query_location_ids( $map_id, array( 'publish', 'draft', 'pending', 'private' ) );
        WIM_Map_Data::prime_image_caches( $location_ids );

        $hotspots = array();
        foreach ( $location_ids as $location_id ) {
            $hotspots[] = WIM_Map_Data::build_hotspot_data( $location_id, 'edit' );
        }

        return rest_ensure_response(
            array(
                'id'           => absint( $map_id ),
                'image_url'    => $image_url,
                'image_width'  => $image_width,
                'image_height' => $image_height,
                'hotspots'     => $hotspots,
            )
        );
    }

    /**
     * Create a new hotspot (location) for a map.
     *
     * @param WP_REST_Request $request Full request data.
     * @return WP_REST_Response|WP_Error
     */
    public function create_hotspot( $request ) {
        $map_id = $request->get_param( 'id' );
        $params = $request->get_json_params();
        if ( empty( $params ) ) {
            $params = $request->get_params();
        }

        $type = isset( $params['type'] ) ? WIM_Sanitization::sanitize_location_type( $params['type'] ) : false;
        if ( false === $type ) {
            $type = 'place';
        }

        $title = isset( $params['title'] ) ? sanitize_text_field( $params['title'] ) : '';
        if ( '' === $title ) {
            $title = __( 'New Hotspot', 'wp-interactive-maps' );
        }

        // Create the location post as a draft; it is published explicitly
        // from the editor once the author is happy with it.
        $location_id = wp_insert_post(
            array(
                'post_type'    => 'wim_location',
                'post_status'  => 'draft',
                'post_parent'  => absint( $map_id ),
                'post_title'   => $title,
                'post_content' => isset( $params['content'] ) ? $this->sanitize_content( $params['content'] ) : '',
            ),
            true
        );

        if ( is_wp_error( $location_id ) ) {
            return $location_id;
        }

        update_post_meta( $location_id, '_wim_location_map_id', $map_id );
        update_post_meta( $location_id, '_wim_location_type', $type );

        $this->save_hotspot_meta( $location_id, $type, $params );

        return rest_ensure_response( WIM_Map_Data::build_hotspot_data( $location_id, 'edit' ) );
    }

    /**
     * Update an existing hotspot (location).
     *
     * @param WP_REST_Request $request Full request data.
     * @return WP_REST_Response|WP_Error
     */
    public function update_hotspot( $request ) {
        $location_id = $request->get_param( 'id' );
        $params      = $request->get_json_params();
        if ( empty( $params ) ) {
            $params = $request->get_params();
        }

        $type = get_post_meta( $location_id, '_wim_location_type', true );
        if ( isset( $params['type'] ) ) {
            $sanitized_type = WIM_Sanitization::sanitize_location_type( $params['type'] );
            if ( false !== $sanitized_type ) {
                $type = $sanitized_type;
                update_post_meta( $location_id, '_wim_location_type', $type );
            }
        }

        // Update post fields if provided.
        $post_update = array( 'ID' => $location_id );
        $needs_update = false;
        if ( isset( $params['title'] ) ) {
            $post_update['post_title'] = sanitize_text_field( $params['title'] );
            $needs_update = true;
        }
        if ( isset( $params['content'] ) ) {
            $post_update['post_content'] = $this->sanitize_content( $params['content'] );
            $needs_update = true;
        }
        if ( isset( $params['status'] ) ) {
            $status = sanitize_key( $params['status'] );
            if ( in_array( $status, array( 'publish', 'draft' ), true ) ) {
                // wp_update_post() does not check capabilities itself, so a
                // contributor could otherwise publish via this endpoint.
                if ( 'publish' === $status && ! current_user_can( 'publish_post', $location_id ) ) {
                    return new WP_Error(
                        'rest_cannot_publish',
                        __( 'Du hast keine Berechtigung, diesen Hotspot zu veröffentlichen.', 'wp-interactive-maps' ),
                        array( 'status' => 403 )
                    );
                }
                $post_update['post_status'] = $status;
                $needs_update = true;
            }
        }
        if ( $needs_update ) {
            $result = wp_update_post( $post_update, true );
            if ( is_wp_error( $result ) ) {
                return $result;
            }
        }

        $this->save_hotspot_meta( $location_id, $type, $params );

        return rest_ensure_response( WIM_Map_Data::build_hotspot_data( $location_id, 'edit' ) );
    }

    /**
     * Delete a hotspot (location).
     *
     * @param WP_REST_Request $request Full request data.
     * @return WP_REST_Response|WP_Error
     */
    public function delete_hotspot( $request ) {
        $location_id = $request->get_param( 'id' );

        $result = wp_trash_post( $location_id );
        if ( ! $result ) {
            return new WP_Error(
                'delete_failed',
                __( 'Could not delete the hotspot.', 'wp-interactive-maps' ),
                array( 'status' => 500 )
            );
        }

        return rest_ensure_response(
            array(
                'deleted' => true,
                'id'      => absint( $location_id ),
            )
        );
    }

    /**
     * Persist coordinate, color, link and image meta for a hotspot.
     *
     * @param int    $location_id Location post ID.
     * @param string $type        Location type ('place' or 'area').
     * @param array  $params      Request parameters.
     */
    private function save_hotspot_meta( $location_id, $type, $params ) {
        // Coordinates.
        if ( isset( $params['coordinates'] ) ) {
            $coordinates = $params['coordinates'];

            // The client states which image size its coordinates refer to
            // (import files, or an editor opened before the image changed).
            if ( isset( $params['image_size'][0], $params['image_size'][1] ) && is_array( $coordinates ) ) {
                list( $width, $height ) = WIM_Map_Data::get_image_size( WIM_Map_Data::get_location_map_id( $location_id ) );
                $from_width             = absint( $params['image_size'][0] );
                $from_height            = absint( $params['image_size'][1] );
                if ( $width && $height && $from_width && $from_height && ( $width !== $from_width || $height !== $from_height ) ) {
                    $coordinates = WIM_Map_Data::scale_coordinates( $coordinates, $width / $from_width, $height / $from_height );
                }
            }

            if ( 'place' === $type ) {
                $x = isset( $coordinates['x'] ) ? $coordinates['x'] : null;
                $y = isset( $coordinates['y'] ) ? $coordinates['y'] : null;
                $sanitized = WIM_Sanitization::sanitize_place_coordinates( $x, $y );
                if ( false !== $sanitized ) {
                    update_post_meta( $location_id, '_wim_location_coordinates', wp_json_encode( $sanitized ) );
                }
            } else {
                $points = isset( $coordinates['points'] ) ? $coordinates['points'] : $coordinates;
                $sanitized = WIM_Sanitization::sanitize_area_coordinates( $points );
                if ( false !== $sanitized ) {
                    update_post_meta( $location_id, '_wim_location_coordinates', wp_json_encode( $sanitized ) );
                }
            }
        }

        // Color.
        if ( isset( $params['color'] ) ) {
            $color = WIM_Sanitization::sanitize_color( $params['color'] );
            if ( false !== $color ) {
                update_post_meta( $location_id, '_wim_location_marker_color', $color );
            }
        }

        // Link (empty: the location's own page is used).
        if ( isset( $params['link'] ) ) {
            $link = WIM_Sanitization::sanitize_link( $params['link'] );
            if ( '' === $link ) {
                delete_post_meta( $location_id, '_wim_location_link' );
            } else {
                update_post_meta( $location_id, '_wim_location_link', wp_slash( $link ) );
            }
        }

        // Show only after zooming in.
        if ( isset( $params['detail'] ) ) {
            if ( rest_sanitize_boolean( $params['detail'] ) ) {
                update_post_meta( $location_id, '_wim_location_detail', 1 );
            } else {
                delete_post_meta( $location_id, '_wim_location_detail' );
            }
        }

        // Images.
        if ( isset( $params['images'] ) ) {
            $image_ids = WIM_Sanitization::sanitize_image_ids( $params['images'] );
            update_post_meta( $location_id, '_wim_location_images', wp_json_encode( $image_ids ) );
        }
    }
}

// Initialize the REST API class
new WIM_REST_API();
