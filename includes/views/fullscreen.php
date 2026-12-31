<?php
/**
 * Page of the large map (printed by WIM_Fullscreen::maybe_render()).
 *
 * @package WP_Interactive_Maps
 * @var string $wim_title Map title as plain text.
 * @var int    $map_id    Map post ID.
 */

// If this file is called directly, abort.
if ( ! defined( 'WPINC' ) ) {
    die;
}
?>
<!DOCTYPE html>
<html <?php language_attributes(); ?>>
<head>
<meta charset="<?php bloginfo( 'charset' ); ?>">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title><?php echo esc_html( $wim_title . ' – ' . html_entity_decode( get_bloginfo( 'name' ), ENT_QUOTES, 'UTF-8' ) ); ?></title>
<link rel="canonical" href="<?php echo esc_url( get_permalink( $map_id ) ); ?>">
<?php
wp_site_icon();
wp_print_styles( 'wim-map-full' );
?>
</head>
<body class="wim-full">
<h1 class="sr-only"><?php echo esc_html( $wim_title ); ?></h1>

<div id="bar">
    <a class="ctl" href="<?php echo esc_url( home_url( '/' ) ); ?>"><svg width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 9H2M8 3L2 9l6 6"/></svg><?php esc_html_e( 'Zurück zur Startseite', 'wp-interactive-maps' ); ?></a>
    <button type="button" id="toggle" class="ctl" aria-expanded="false" aria-controls="list" hidden><?php esc_html_e( 'Alle Orte', 'wp-interactive-maps' ); ?></button>
</div>

<svg id="map" role="group" aria-label="<?php esc_attr_e( 'Karte mit Orten und Regionen', 'wp-interactive-maps' ); ?>">
    <defs>
        <radialGradient id="glow"><stop offset=".35" stop-color="#000"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>
        <filter id="soft" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="3"/></filter>
        <linearGradient id="fade"><stop class="paper-stop" offset="0"/><stop class="paper-stop" offset="1" stop-opacity="0"/></linearGradient>
        <mask id="cut" maskUnits="userSpaceOnUse" x="-3000" y="-3000" width="8000" height="8000">
            <rect x="-3000" y="-3000" width="8000" height="8000" fill="#fff"/>
            <path id="cutShape" fill="#000" filter="url(#soft)"/>
            <circle id="lamp" r="95" cx="-9999" cy="-9999" fill="url(#glow)"/>
        </mask>
    </defs>
    <g id="cam">
        <image id="base" preserveAspectRatio="none"/>
        <g id="edges" fill="url(#fade)" pointer-events="none"></g>
        <rect id="veil" x="-3000" y="-3000" width="8000" height="8000" mask="url(#cut)"/>
        <g id="regions"></g>
    </g>
    <g id="places"></g>
</svg>
<svg id="wire" aria-hidden="true" hidden><path pathLength="1"/><circle r="4"/></svg>

<nav id="list" aria-label="<?php esc_attr_e( 'Alle Orte', 'wp-interactive-maps' ); ?>" hidden>
    <input type="search" placeholder="<?php esc_attr_e( 'Ort suchen', 'wp-interactive-maps' ); ?>" aria-label="<?php esc_attr_e( 'Ort suchen', 'wp-interactive-maps' ); ?>">
    <div id="items"></div>
</nav>
<aside id="card" hidden></aside>
<div id="zoom">
    <button type="button" class="ctl" data-z="1.5" aria-label="<?php esc_attr_e( 'Vergrößern', 'wp-interactive-maps' ); ?>">+</button>
    <button type="button" class="ctl" data-z=".667" aria-label="<?php esc_attr_e( 'Verkleinern', 'wp-interactive-maps' ); ?>">−</button>
    <button type="button" class="ctl" data-z="0" aria-label="<?php esc_attr_e( 'Ganze Karte zeigen', 'wp-interactive-maps' ); ?>"><svg width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M1 6V1h5M12 1h5v5M17 12v5h-5M6 17H1v-5"/></svg></button>
</div>
<p id="hint"></p>
<noscript><p id="hint"><?php esc_html_e( 'Für die interaktive Karte wird JavaScript benötigt.', 'wp-interactive-maps' ); ?></p></noscript>

<?php wp_print_scripts( 'wim-map-full' ); ?>
</body>
</html>
