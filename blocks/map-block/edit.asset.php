<?php
/**
 * Script dependencies for the build-free block editor script.
 *
 * WordPress reads this file automatically for "file:./edit.js" in block.json.
 * Without it the script has no dependencies and may load before wp.blocks.
 *
 * @package WP_Interactive_Maps
 */

return array(
    'dependencies' => array(
        'wp-api-fetch',
        'wp-block-editor',
        'wp-blocks',
        'wp-components',
        'wp-core-data',
        'wp-data',
        'wp-element',
        'wp-i18n',
        'wp-url',
    ),
    'version'      => '1.3.0',
);
