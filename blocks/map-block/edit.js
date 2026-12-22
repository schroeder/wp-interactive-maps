/**
 * Interactive Map Block - Edit Component
 * Build-free version using wp.element.createElement.
 * Dependencies are declared in edit.asset.php.
 */

(function () {
    const { __, sprintf, _n } = wp.i18n;
    const { registerBlockType } = wp.blocks;
    const { useBlockProps, InspectorControls, BlockControls } = wp.blockEditor;
    const {
        PanelBody,
        SelectControl,
        Placeholder,
        Spinner,
        Notice,
        ExternalLink,
        ToolbarGroup,
        ToolbarButton
    } = wp.components;
    const { useSelect } = wp.data;
    const { useEffect, useState, createElement: el, Fragment } = wp.element;
    const apiFetch = wp.apiFetch;
    const { addQueryArgs } = wp.url;

    /**
     * Admin URL for editing a map (relative, works in subdirectory installs
     * because the block editor runs inside wp-admin).
     */
    function editMapUrl(mapId) {
        return addQueryArgs('post.php', { post: mapId, action: 'edit' });
    }

    registerBlockType('wim/interactive-map', {
        edit: function ({ attributes, setAttributes }) {
            const { mapId, layout } = attributes;
            const [mapPreview, setMapPreview] = useState(null);
            const [isLoading, setIsLoading] = useState(false);

            // All maps the current user can see (published and drafts).
            const { maps, mapsResolved } = useSelect(function (select) {
                const core = select('core');
                const query = {
                    per_page: -1,
                    status: ['publish', 'draft'],
                    orderby: 'title',
                    order: 'asc',
                    _fields: 'id,title,status'
                };
                return {
                    maps: core.getEntityRecords('postType', 'wim_map', query),
                    mapsResolved: core.hasFinishedResolution('getEntityRecords', ['postType', 'wim_map', query])
                };
            }, []);

            // Load the preview (image + hotspot count) when the map changes.
            useEffect(function () {
                if (!mapId) {
                    setMapPreview(null);
                    return;
                }
                let cancelled = false;
                setIsLoading(true);
                apiFetch({ path: '/wim/v1/maps/' + mapId })
                    .then(function (data) {
                        if (!cancelled) {
                            setMapPreview(data);
                        }
                    })
                    .catch(function () {
                        if (!cancelled) {
                            setMapPreview(null);
                        }
                    })
                    .finally(function () {
                        if (!cancelled) {
                            setIsLoading(false);
                        }
                    });
                return function () {
                    cancelled = true;
                };
            }, [mapId]);

            const mapOptions = [{ label: __('Karte auswählen …', 'wp-interactive-maps'), value: 0 }];
            (maps || []).forEach(function (map) {
                const title = (map.title && map.title.rendered) || __('(ohne Titel)', 'wp-interactive-maps');
                mapOptions.push({
                    label: map.status === 'publish' ? title : sprintf(__('%s (Entwurf)', 'wp-interactive-maps'), title),
                    value: map.id
                });
            });

            const selectedMap = (maps || []).find(function (map) {
                return map.id === mapId;
            });

            const blockProps = useBlockProps({ className: 'wim-block-editor' });

            const mapSelect = el(SelectControl, {
                label: __('Karte', 'wp-interactive-maps'),
                value: mapId,
                options: mapOptions,
                onChange: function (value) {
                    setAttributes({ mapId: parseInt(value, 10) || 0 });
                },
                __nextHasNoMarginBottom: true
            });

            const layoutSelect = el(SelectControl, {
                label: __('Darstellung', 'wp-interactive-maps'),
                value: layout,
                options: [
                    { label: __('Seitenleiste', 'wp-interactive-maps'), value: 'side' },
                    { label: __('Popup', 'wp-interactive-maps'), value: 'popup' }
                ],
                onChange: function (value) {
                    setAttributes({ layout: value });
                },
                help: __('Wie die Details eines Ortes angezeigt werden.', 'wp-interactive-maps'),
                __nextHasNoMarginBottom: true
            });

            const inspectorControls = el(
                InspectorControls,
                {},
                el(
                    PanelBody,
                    { title: __('Karten-Einstellungen', 'wp-interactive-maps'), initialOpen: true },
                    mapSelect,
                    el('div', { style: { height: '16px' } }),
                    layoutSelect,
                    mapId
                        ? el('p', {}, el(ExternalLink, { href: editMapUrl(mapId) }, __('Karte und Hotspots bearbeiten', 'wp-interactive-maps')))
                        : null
                )
            );

            // Toolbar button to quickly switch back to the map selection.
            const blockControls = mapId
                ? el(
                    BlockControls,
                    {},
                    el(
                        ToolbarGroup,
                        {},
                        el(ToolbarButton, {
                            icon: 'location-alt',
                            label: __('Andere Karte wählen', 'wp-interactive-maps'),
                            onClick: function () {
                                setAttributes({ mapId: 0 });
                            }
                        })
                    )
                )
                : null;

            let blockContent;

            if (!mapId) {
                let inner;
                if (!mapsResolved) {
                    inner = el(Spinner);
                } else if (!maps || maps.length === 0) {
                    inner = el(
                        'p',
                        {},
                        __('Es gibt noch keine Karten. ', 'wp-interactive-maps'),
                        el(ExternalLink, { href: addQueryArgs('post-new.php', { post_type: 'wim_map' }) }, __('Neue Karte anlegen', 'wp-interactive-maps'))
                    );
                } else {
                    inner = el('div', { style: { width: '100%', maxWidth: '400px' } }, mapSelect);
                }
                blockContent = el(
                    Placeholder,
                    {
                        icon: 'location-alt',
                        label: __('Interaktive Karte', 'wp-interactive-maps'),
                        instructions: __('Wähle die Karte aus, die hier angezeigt werden soll.', 'wp-interactive-maps')
                    },
                    inner
                );
            } else if (isLoading) {
                blockContent = el(Placeholder, { icon: 'location-alt', label: __('Interaktive Karte', 'wp-interactive-maps') }, el(Spinner));
            } else if (!mapPreview) {
                blockContent = el(
                    Notice,
                    { status: 'warning', isDismissible: false },
                    __('Die Karte wurde nicht gefunden oder konnte nicht geladen werden.', 'wp-interactive-maps')
                );
            } else {
                const count = (mapPreview.locations || []).length;
                blockContent = el(
                    'div',
                    { className: 'wim-block-preview' },
                    selectedMap && selectedMap.status !== 'publish'
                        ? el(Notice, { status: 'warning', isDismissible: false }, __('Diese Karte ist noch ein Entwurf und für Besucher nicht sichtbar.', 'wp-interactive-maps'))
                        : null,
                    el(
                        'div',
                        { className: 'wim-block-preview-header' },
                        el('h4', {}, mapPreview.title),
                        el(
                            'span',
                            { className: 'wim-block-preview-badge' },
                            layout === 'side' ? __('Seitenleiste', 'wp-interactive-maps') : __('Popup', 'wp-interactive-maps')
                        )
                    ),
                    mapPreview.image_url
                        ? el(
                            'div',
                            { className: 'wim-block-preview-image' },
                            el('img', { src: mapPreview.image_url, alt: mapPreview.title }),
                            el('div', { className: 'wim-block-preview-overlay' }, el('span', {}, __('Vorschau', 'wp-interactive-maps')))
                        )
                        : el(Notice, { status: 'info', isDismissible: false }, __('Diese Karte hat noch kein Bild.', 'wp-interactive-maps')),
                    el(
                        'div',
                        { className: 'wim-block-preview-info' },
                        el('p', {}, sprintf(_n('%d veröffentlichter Ort', '%d veröffentlichte Orte', count, 'wp-interactive-maps'), count))
                    )
                );
            }

            return el(Fragment, {}, blockControls, inspectorControls, el('div', blockProps, blockContent));
        },

        save: function () {
            // Dynamic block - rendered on the server.
            return null;
        }
    });
})();
