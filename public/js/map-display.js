/**
 * Interactive Map Display Component
 * Handles frontend rendering and interaction for WordPress Interactive Maps.
 *
 * Accessibility:
 * - Every place/area is a focusable SVG element with role="button" and a label.
 * - Enter/Space opens the details, Escape closes them.
 * - Side layout: details panel is a labelled region; keyboard users get focus
 *   moved to its heading. Popup layout: modal dialog with focus trap.
 * - Focus returns to the triggering hotspot when the details are closed.
 * - Changes are announced through a polite live region.
 */

const WIM_SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Translated string from wimData.i18n with a German fallback.
 */
function wimT(key, fallback) {
  const i18n = (window.wimData && window.wimData.i18n) || {};
  return i18n[key] || fallback;
}

class InteractiveMap {
  /**
   * @param {string} containerId - ID of the container element
   * @param {number} mapId - WordPress post ID of the map
   * @param {object} options - Configuration options
   */
  constructor(containerId, mapId, options = {}) {
    this.container = document.getElementById(containerId);
    if (!this.container) {
      console.error(`Container element with ID "${containerId}" not found`);
      return;
    }

    this.mapId = mapId;
    this.uid = containerId;
    this.mapData = null;
    this.svg = null;
    this.contentPanel = null;
    this.liveRegion = null;
    this.activeLocation = null;
    this.lastTrigger = null;

    this.options = {
      layout: options.layout === 'popup' ? 'popup' : 'side',
      apiUrl: options.apiUrl || '/wp-json/wim/v1',
      nonce: options.nonce || '',
      ...options
    };

    this.settings = (window.wimData && window.wimData.settings) || {};
    this.onKeydown = this.onKeydown.bind(this);
  }

  async init() {
    try {
      await this.loadMapData();
      this.renderMap();
      // renderLocations() runs once the map image has loaded (setupSVGOverlay).
    } catch (error) {
      console.error('Failed to initialize interactive map:', error);
      this.showError(wimT('loadError', 'Die Karte konnte nicht geladen werden. Bitte versuche es später erneut.'));
    }
  }

  async loadMapData() {
    // Data embedded by the shortcode/block: no request needed.
    const embedded = window.wimMaps && window.wimMaps[this.mapId];
    if (embedded && embedded.image_url) {
      this.mapData = embedded;
      return this.mapData;
    }

    // Fallback: REST API (HTTP-cacheable via ETag / Cache-Control).
    const url = `${this.options.apiUrl.replace(/\/$/, '')}/maps/${this.mapId}`;
    const headers = {};
    if (this.options.nonce) {
      headers['X-WP-Nonce'] = this.options.nonce;
    }

    const response = await fetch(url, { headers, credentials: 'same-origin' });
    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }

    this.mapData = await response.json();
    if (!this.mapData || !this.mapData.image_url) {
      throw new Error('Invalid map data received');
    }
    return this.mapData;
  }

  /**
   * Render the map image, the details panel and the live region.
   */
  renderMap() {
    const mapWrapper = document.createElement('div');
    mapWrapper.className = 'wim-map-wrapper';

    const mapImage = document.createElement('img');
    mapImage.alt = this.mapData.title
      ? `${wimT('mapImageAlt', 'Kartenbild')}: ${this.mapData.title}`
      : wimT('mapImageAlt', 'Kartenbild');
    mapImage.className = 'wim-map-image';
    mapImage.decoding = 'async';
    if (this.mapData.image_width && this.mapData.image_height) {
      // Reserve the space up front to avoid layout shift.
      mapImage.width = this.mapData.image_width;
      mapImage.height = this.mapData.image_height;
    }

    // Register the load handler BEFORE setting src, otherwise a cached image
    // can be "complete" before the handler exists and the overlay never appears.
    let overlayReady = false;
    const buildOverlay = () => {
      if (overlayReady) {
        return;
      }
      overlayReady = true;
      this.setupSVGOverlay(mapWrapper);
    };
    mapImage.addEventListener('load', buildOverlay);
    mapImage.addEventListener('error', () => {
      console.error('Interactive map: failed to load map image', this.mapData.image_url);
    });
    mapImage.src = this.mapData.image_url;
    if (mapImage.complete && mapImage.naturalWidth > 0) {
      buildOverlay();
    }
    mapWrapper.appendChild(mapImage);

    // Details panel.
    this.contentPanel = document.createElement('div');
    this.contentPanel.id = `${this.uid}-details`;
    this.contentPanel.className = `wim-content-panel wim-layout-${this.options.layout}`;

    if (this.options.layout === 'popup') {
      this.contentPanel.setAttribute('role', 'dialog');
      this.contentPanel.setAttribute('aria-modal', 'true');
      this.contentPanel.hidden = true;
    } else {
      this.contentPanel.setAttribute('role', 'region');
      this.contentPanel.setAttribute('aria-label', wimT('detailsLabel', 'Details zum Ort'));
      this.renderPlaceholder();
    }

    // Visually hidden live region for screen reader announcements.
    this.liveRegion = document.createElement('div');
    this.liveRegion.className = 'wim-sr-only';
    this.liveRegion.setAttribute('aria-live', 'polite');
    this.liveRegion.setAttribute('aria-atomic', 'true');

    this.container.innerHTML = '';
    this.container.classList.add('wim-container', `wim-layout-${this.options.layout}`);
    this.container.appendChild(mapWrapper);
    this.container.appendChild(this.contentPanel);
    this.container.appendChild(this.liveRegion);

    this.container.addEventListener('keydown', this.onKeydown);
  }

  renderPlaceholder() {
    this.contentPanel.innerHTML = `
      <div class="wim-content-placeholder">
        <div class="wim-placeholder-icon" aria-hidden="true">
          <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" focusable="false">
            <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path>
            <circle cx="12" cy="10" r="3"></circle>
          </svg>
        </div>
        <p class="wim-placeholder-text">${this.escapeHtml(wimT('placeholder', 'Klicke auf einen Ort oder wähle ihn mit der Tab-Taste aus, um die Details zu sehen.'))}</p>
      </div>
    `;
  }

  setupSVGOverlay(mapWrapper) {
    this.svg = document.createElementNS(WIM_SVG_NS, 'svg');
    this.svg.setAttribute('class', 'wim-overlay');
    this.svg.setAttribute('viewBox', `0 0 ${this.mapData.image_width} ${this.mapData.image_height}`);
    this.svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    this.svg.setAttribute('role', 'group');
    this.svg.setAttribute('aria-label', wimT('mapLabel', 'Orte auf der Karte'));
    mapWrapper.appendChild(this.svg);

    this.renderLocations();
    this.setupEventListeners();
  }

  /**
   * Render areas first and places on top, so markers inside areas stay
   * clickable and the tab order runs from large areas to single places.
   */
  renderLocations() {
    if (!this.svg || !this.mapData || !Array.isArray(this.mapData.locations)) {
      return;
    }
    this.svg.innerHTML = '';

    const locations = this.mapData.locations;
    locations.filter(l => l.type === 'area').forEach(l => this.renderAreaPolygon(l));
    // Detail points need zoom, which only the large map has.
    locations.filter(l => l.type === 'place' && !l.detail).forEach(l => this.renderPlaceMarker(l));
  }

  /**
   * Create the focusable group element shared by markers and areas.
   */
  createHotspotGroup(location, className) {
    const group = document.createElementNS(WIM_SVG_NS, 'g');
    group.setAttribute('class', className);
    group.setAttribute('data-location-id', location.id);
    group.setAttribute('tabindex', '0');
    group.setAttribute('role', 'button');
    group.setAttribute('aria-label', location.title || wimT('untitled', 'Ort ohne Titel'));
    group.setAttribute('aria-controls', this.contentPanel.id);
    group.setAttribute(this.options.layout === 'popup' ? 'aria-haspopup' : 'aria-pressed', this.options.layout === 'popup' ? 'dialog' : 'false');
    group.locationData = location;
    return group;
  }

  /** Marker sizes are designed for a 1024 px wide image. */
  unit() {
    return Math.max(1, (this.mapData.image_width || 0) / 1024);
  }

  renderPlaceMarker(location) {
    const c = location.coordinates;
    if (!c || typeof c.x === 'undefined' || typeof c.y === 'undefined') {
      return;
    }

    const color = location.color || this.settings.markerColor || '#ff6600';
    const group = this.createHotspotGroup(location, 'wim-marker wim-hotspot');

    // Larger invisible circle for easier clicking/tapping.
    const hitArea = document.createElementNS(WIM_SVG_NS, 'circle');
    hitArea.setAttribute('cx', c.x);
    hitArea.setAttribute('cy', c.y);
    hitArea.setAttribute('r', 15 * this.unit());
    hitArea.setAttribute('fill', 'transparent');
    hitArea.setAttribute('class', 'wim-marker-hitarea');

    const circle = document.createElementNS(WIM_SVG_NS, 'circle');
    circle.setAttribute('cx', c.x);
    circle.setAttribute('cy', c.y);
    circle.setAttribute('r', 8 * this.unit());
    circle.setAttribute('fill', color);
    circle.setAttribute('stroke', '#ffffff');
    circle.setAttribute('stroke-width', '2');
    circle.setAttribute('class', 'wim-marker-circle');

    // Focus ring drawn inside the SVG (CSS outlines on SVG groups are unreliable).
    const ring = document.createElementNS(WIM_SVG_NS, 'circle');
    ring.setAttribute('cx', c.x);
    ring.setAttribute('cy', c.y);
    ring.setAttribute('r', 13 * this.unit());
    ring.setAttribute('class', 'wim-focus-ring');

    group.appendChild(hitArea);
    group.appendChild(ring);
    group.appendChild(circle);
    this.svg.appendChild(group);
  }

  renderAreaPolygon(location) {
    const c = location.coordinates;
    if (!c || !Array.isArray(c.points) || c.points.length < 3) {
      return;
    }

    const pointsString = c.points.map(p => `${p[0]},${p[1]}`).join(' ');
    const group = this.createHotspotGroup(location, 'wim-area wim-hotspot');

    const polygon = document.createElementNS(WIM_SVG_NS, 'polygon');
    polygon.setAttribute('points', pointsString);
    polygon.setAttribute('fill', location.color || this.settings.areaFillColor || '#3388ff');
    polygon.setAttribute('fill-opacity', this.getAreaOpacity());
    polygon.setAttribute('stroke', this.settings.areaStrokeColor || '#0055cc');
    polygon.setAttribute('stroke-width', '2');
    polygon.setAttribute('class', 'wim-area-polygon');

    const ring = document.createElementNS(WIM_SVG_NS, 'polygon');
    ring.setAttribute('points', pointsString);
    ring.setAttribute('class', 'wim-focus-ring');

    group.appendChild(polygon);
    group.appendChild(ring);
    this.svg.appendChild(group);
  }

  getAreaOpacity() {
    const value = parseFloat(this.settings.areaFillOpacity);
    return Number.isFinite(value) ? value : 0.3;
  }

  setupEventListeners() {
    if (!this.svg) {
      return;
    }

    this.svg.querySelectorAll('.wim-hotspot').forEach(el => {
      el.addEventListener('click', e => {
        e.stopPropagation();
        // detail === 0 means the click came from the keyboard/assistive tech.
        this.showLocationContent(el.locationData, el, e.detail === 0);
      });

      el.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
          e.preventDefault();
          this.showLocationContent(el.locationData, el, true);
        }
      });

      if (el.classList.contains('wim-area')) {
        const emphasize = () => this.setAreaEmphasis(el, true);
        const reset = () => this.setAreaEmphasis(el, false);
        el.addEventListener('mouseenter', emphasize);
        el.addEventListener('mouseleave', reset);
        el.addEventListener('focus', emphasize);
        el.addEventListener('blur', reset);
      }
    });
  }

  setAreaEmphasis(area, on) {
    const polygon = area.querySelector('.wim-area-polygon');
    if (!polygon) {
      return;
    }
    const base = this.getAreaOpacity();
    polygon.setAttribute('fill-opacity', on ? Math.min(base + 0.2, 1) : base);
  }

  /**
   * Show location details.
   * @param {object} location
   * @param {Element} trigger - hotspot element that opened the details
   * @param {boolean} fromKeyboard - move focus into the panel if true
   */
  showLocationContent(location, trigger, fromKeyboard) {
    if (!location || !this.contentPanel) {
      return;
    }

    this.activeLocation = location;
    this.lastTrigger = trigger || null;

    const titleId = `${this.uid}-title`;
    const title = location.title || wimT('untitled', 'Ort ohne Titel');
    let html = `
      <div class="wim-content-header">
        <h3 class="wim-content-title" id="${titleId}" tabindex="-1">${this.escapeHtml(title)}</h3>
        <button type="button" class="wim-close-button" aria-label="${this.escapeHtml(wimT('close', 'Schließen'))}">
          <span aria-hidden="true">&times;</span>
        </button>
      </div>
      <div class="wim-content-body">
    `;

    // Content is rendered and filtered server-side (the_content / wp_kses_post).
    if (location.content) {
      html += `<div class="wim-content-description">${location.content}</div>`;
    }

    if (Array.isArray(location.images) && location.images.length > 0) {
      html += '<div class="wim-content-images">';
      location.images.forEach(image => {
        html += `<img src="${this.escapeHtml(image.url)}" alt="${this.escapeHtml(image.alt || '')}" class="wim-content-image" loading="lazy" decoding="async">`;
      });
      html += '</div>';
    }
    html += '</div>';

    this.contentPanel.innerHTML = html;
    this.contentPanel.setAttribute('aria-labelledby', titleId);
    this.contentPanel.removeAttribute('aria-label');

    this.contentPanel.querySelector('.wim-close-button')
      .addEventListener('click', () => this.closeLocationContent());

    this.highlightActiveLocation(location.id);

    if (this.options.layout === 'popup') {
      this.contentPanel.hidden = false;
      // Dialog: focus always moves inside.
      this.contentPanel.querySelector('.wim-close-button').focus();
    } else {
      this.announce(wimT('opened', 'Details angezeigt: %s').replace('%s', title));
      if (fromKeyboard) {
        this.contentPanel.querySelector('.wim-content-title').focus({ preventScroll: false });
      }
    }
  }

  closeLocationContent() {
    if (!this.contentPanel) {
      return;
    }

    if (this.options.layout === 'side') {
      this.renderPlaceholder();
      this.contentPanel.removeAttribute('aria-labelledby');
      this.contentPanel.setAttribute('aria-label', wimT('detailsLabel', 'Details zum Ort'));
      this.announce(wimT('closed', 'Details geschlossen'));
    } else {
      this.contentPanel.hidden = true;
      this.contentPanel.innerHTML = '';
    }

    this.activeLocation = null;
    this.removeLocationHighlight();

    // Return focus to where the user was.
    if (this.lastTrigger && document.contains(this.lastTrigger)) {
      this.lastTrigger.focus();
    }
    this.lastTrigger = null;
  }

  /**
   * Escape closes the details; Tab is trapped inside the popup dialog.
   */
  onKeydown(e) {
    if (!this.activeLocation) {
      return;
    }

    if (e.key === 'Escape' || e.key === 'Esc') {
      e.preventDefault();
      this.closeLocationContent();
      return;
    }

    if (e.key === 'Tab' && this.options.layout === 'popup' && !this.contentPanel.hidden) {
      const focusable = Array.from(this.contentPanel.querySelectorAll(
        'a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])'
      ));
      if (focusable.length === 0) {
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      } else if (!this.contentPanel.contains(document.activeElement)) {
        e.preventDefault();
        first.focus();
      }
    }
  }

  highlightActiveLocation(locationId) {
    this.removeLocationHighlight();
    if (!this.svg) {
      return;
    }
    const el = this.svg.querySelector(`[data-location-id="${Number(locationId)}"]`);
    if (el) {
      el.classList.add('wim-active');
      if (el.hasAttribute('aria-pressed')) {
        el.setAttribute('aria-pressed', 'true');
      }
    }
  }

  removeLocationHighlight() {
    if (!this.svg) {
      return;
    }
    this.svg.querySelectorAll('.wim-active').forEach(el => {
      el.classList.remove('wim-active');
      if (el.hasAttribute('aria-pressed')) {
        el.setAttribute('aria-pressed', 'false');
      }
    });
  }

  announce(message) {
    if (!this.liveRegion) {
      return;
    }
    // Clear first so repeated identical messages are announced again.
    this.liveRegion.textContent = '';
    window.setTimeout(() => {
      this.liveRegion.textContent = message;
    }, 50);
  }

  escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text == null ? '' : String(text);
    return div.innerHTML.replace(/"/g, '&quot;');
  }

  showError(message) {
    this.container.innerHTML = `<div class="wim-error" role="alert"><p>${this.escapeHtml(message)}</p></div>`;
  }
}

if (typeof window !== 'undefined') {
  window.InteractiveMap = InteractiveMap;
}

/**
 * Auto-initialize maps from Gutenberg blocks and shortcodes.
 */
function wimInitMaps() {
  const data = window.wimData || {};
  const defaultLayout = (data.settings && data.settings.defaultLayout) || 'side';

  document.querySelectorAll('.wim-map-container[data-map-id]').forEach((container, index) => {
    if (container.dataset.wimInitialized) {
      return;
    }
    const mapId = parseInt(container.getAttribute('data-map-id'), 10);
    if (!(mapId > 0)) {
      return;
    }
    container.dataset.wimInitialized = '1';

    if (!container.id) {
      container.id = `wim-map-${mapId}-${index}`;
    }

    const map = new InteractiveMap(container.id, mapId, {
      layout: container.getAttribute('data-layout') || defaultLayout,
      apiUrl: data.restUrl || '/wp-json/wim/v1',
      nonce: data.nonce || ''
    });
    map.init();
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', wimInitMaps);
} else {
  wimInitMaps();
}
