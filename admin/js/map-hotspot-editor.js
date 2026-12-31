/**
 * Unified Visual Hotspot Editor
 *
 * Renders a single editing surface on the Map edit screen where the user can
 * create, move, edit and delete all point and area hotspots of a map without
 * ever leaving the page.
 *
 * Expects a global `wimHotspotEditor` object (localized from PHP) with:
 *   - restUrl   REST base, e.g. https://site/wp-json/wim/v1
 *   - nonce     wp_rest nonce
 *   - mapId     current map post ID
 *   - i18n      translated UI strings
 *
 * @package WP_Interactive_Maps
 * @since 1.1.0
 */
(function () {
  'use strict';

  var SVG_NS = 'http://www.w3.org/2000/svg';

  function t(key, fallback) {
    return (window.wimHotspotEditor &&
      window.wimHotspotEditor.i18n &&
      window.wimHotspotEditor.i18n[key]) || fallback;
  }

  var Editor = {
    mapId: null,
    restUrl: '',
    nonce: '',
    map: null,            // { image_url, image_width, image_height }
    hotspots: [],         // array of hotspot objects
    tool: 'select',       // 'select' | 'place' | 'area'
    selectedId: null,
    draftArea: null,      // points being drawn for a new area
    dragState: null,      // active drag info
    view: { scale: 1, x: 0, y: 0 }, // pan/zoom of the svg viewBox

    // DOM references
    root: null,
    svg: null,
    overlay: null,
    panel: null,

    /**
     * Boot the editor into the given container element.
     */
    init: function (container) {
      var cfg = window.wimHotspotEditor || {};
      this.root = container;
      this.mapId = cfg.mapId;
      this.restUrl = (cfg.restUrl || '').replace(/\/$/, '');
      this.nonce = cfg.nonce || '';

      this.renderShell();
      this.loadData();
    },

    /* ----------------------------------------------------------------- *
     * Data loading & persistence
     * ----------------------------------------------------------------- */

    request: function (method, path, body) {
      var opts = {
        method: method,
        headers: {
          'Content-Type': 'application/json',
          'X-WP-Nonce': this.nonce
        }
      };
      if (body) {
        // Coordinates are pixels of the image this editor is showing.
        if (body.coordinates && !body.image_size && this.map) {
          body.image_size = [this.map.image_width, this.map.image_height];
        }
        opts.body = JSON.stringify(body);
      }
      var self = this;
      return fetch(this.restUrl + path, opts).then(function (res) {
        if (!res.ok) {
          return res.json().then(function (data) {
            throw new Error((data && data.message) || ('HTTP ' + res.status));
          });
        }
        return res.json();
      }).then(function (data) {
        // The map image was replaced since this editor was opened: reload.
        if (data.image_size && self.map &&
            (data.image_size[0] !== self.map.image_width || data.image_size[1] !== self.map.image_height)) {
          self.map.image_width = data.image_size[0];
          self.map.image_height = data.image_size[1];
          setTimeout(function () { self.loadData(); }, 0);
        }
        return data;
      });
    },

    loadData: function () {
      var self = this;
      this.setStatus(t('loading', 'Lade Karte …'));
      this.request('GET', '/maps/' + this.mapId + '/editor')
        .then(function (data) {
          self.map = data;
          self.loadError = '';
          self.hotspots = data.hotspots || [];
          if (!data.image_url) {
            self.setStatus(t('noImage', 'Diese Karte hat noch kein Bild. Bitte oben ein Kartenbild auswählen und speichern.'));
            return;
          }
          self.renderCanvas();
          self.renderHotspots();
          self.renderList();
          self.setStatus('');
        })
        .catch(function (err) {
          self.loadError = t('loadError', 'Fehler beim Laden: ') + err.message;
          self.setStatus(self.loadError);
        });
    },

    /* ----------------------------------------------------------------- *
     * Shell / layout
     * ----------------------------------------------------------------- */

    renderShell: function () {
      this.root.innerHTML =
        '<div class="wim-he">' +
          '<div class="wim-he-toolbar">' +
            '<div class="wim-he-tools">' +
              '<button type="button" class="button wim-he-tool is-active" data-tool="select">' +
                '<span class="dashicons dashicons-move"></span> ' + t('toolSelect', 'Auswählen') +
              '</button>' +
              '<button type="button" class="button wim-he-tool" data-tool="place">' +
                '<span class="dashicons dashicons-location"></span> ' + t('toolPlace', 'Punkt') +
              '</button>' +
              '<button type="button" class="button wim-he-tool" data-tool="area">' +
                '<span class="dashicons dashicons-editor-ul"></span> ' + t('toolArea', 'Fläche') +
              '</button>' +
            '</div>' +
            '<div class="wim-he-import">' +
              '<button type="button" class="button wim-he-import-btn"><span class="dashicons dashicons-upload"></span> ' + t('import', 'Importieren') + '</button>' +
              '<input type="file" accept=".json,application/json" hidden>' +
            '</div>' +
            '<div class="wim-he-zoom">' +
              '<button type="button" class="button wim-he-zoom-out"><span class="dashicons dashicons-minus"></span></button>' +
              '<button type="button" class="button wim-he-zoom-reset">100%</button>' +
              '<button type="button" class="button wim-he-zoom-in"><span class="dashicons dashicons-plus"></span></button>' +
            '</div>' +
          '</div>' +
          '<p class="wim-he-hint"></p>' +
          '<div class="wim-he-body">' +
            '<div class="wim-he-canvas-wrap">' +
              '<div class="wim-he-canvas"></div>' +
              '<p class="wim-he-status"></p>' +
            '</div>' +
            '<div class="wim-he-sidebar">' +
              '<div class="wim-he-list-wrap">' +
                '<h4>' + t('hotspotsTitle', 'Hotspots') + '</h4>' +
                '<ul class="wim-he-list"></ul>' +
              '</div>' +
              '<div class="wim-he-panel"></div>' +
            '</div>' +
          '</div>' +
        '</div>';

      this.canvasEl = this.root.querySelector('.wim-he-canvas');
      this.statusEl = this.root.querySelector('.wim-he-status');
      this.hintEl = this.root.querySelector('.wim-he-hint');
      this.listEl = this.root.querySelector('.wim-he-list');
      this.panel = this.root.querySelector('.wim-he-panel');

      this.bindToolbar();
      this.updateHint();
    },

    bindToolbar: function () {
      var self = this;
      this.root.querySelectorAll('.wim-he-tool').forEach(function (btn) {
        btn.addEventListener('click', function () {
          self.setTool(btn.getAttribute('data-tool'));
        });
      });
      var fileInput = this.root.querySelector('.wim-he-import input');
      this.root.querySelector('.wim-he-import-btn').addEventListener('click', function () {
        fileInput.click();
      });
      fileInput.addEventListener('change', function () {
        var file = fileInput.files[0];
        fileInput.value = '';
        if (file) {
          file.text().then(function (text) { return self.importLocations(text); });
        }
      });
      this.root.querySelector('.wim-he-zoom-in').addEventListener('click', function () {
        self.zoom(1.25);
      });
      this.root.querySelector('.wim-he-zoom-out').addEventListener('click', function () {
        self.zoom(0.8);
      });
      this.root.querySelector('.wim-he-zoom-reset').addEventListener('click', function () {
        self.resetView();
      });
    },

    setTool: function (tool) {
      this.tool = tool;
      // Discard an unfinished area when leaving the area tool.
      if (tool !== 'area' && this.draftArea) {
        this.draftArea = null;
        this.renderHotspots();
      }
      this.root.querySelectorAll('.wim-he-tool').forEach(function (btn) {
        btn.classList.toggle('is-active', btn.getAttribute('data-tool') === tool);
      });
      this.updateHint();
    },

    updateHint: function () {
      var msg;
      if (this.tool === 'place') {
        msg = t('hintPlace', 'Auf die Karte klicken, um einen Punkt zu setzen.');
      } else if (this.tool === 'area') {
        msg = t('hintArea', 'Nacheinander Eckpunkte klicken. Doppelklick oder „Fläche schließen" beendet die Fläche.');
      } else {
        msg = t('hintSelect', 'Hotspot anklicken zum Bearbeiten. Punkte und Eckpunkte lassen sich ziehen.');
      }
      if (this.hintEl) {
        this.hintEl.textContent = msg;
      }
    },

    setStatus: function (msg) {
      if (this.statusEl) {
        this.statusEl.textContent = msg || '';
        this.statusEl.style.display = msg ? 'block' : 'none';
      }
    },

    /* ----------------------------------------------------------------- *
     * Canvas (image + svg overlay)
     * ----------------------------------------------------------------- */

    renderCanvas: function () {
      var w = this.map.image_width || 1000;
      var h = this.map.image_height || 700;

      this.canvasEl.innerHTML =
        '<div class="wim-he-stage">' +
          '<img class="wim-he-image" src="' + this.map.image_url + '" alt="" />' +
        '</div>';

      this.svg = document.createElementNS(SVG_NS, 'svg');
      this.svg.setAttribute('class', 'wim-he-svg');
      this.svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
      this.svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
      this.canvasEl.querySelector('.wim-he-stage').appendChild(this.svg);

      this.bindCanvasEvents();
      this.applyView();
    },

    bindCanvasEvents: function () {
      var self = this;

      // Click on empty canvas: place point / add area vertex.
      this.svg.addEventListener('click', function (e) {
        if (self.dragState) {
          return; // ignore clicks that end a drag
        }
        if (e.target !== self.svg && !e.target.classList.contains('wim-he-image')) {
          // Clicked on a shape; its own handler deals with it.
          if (self.tool === 'select') {
            return;
          }
        }
        var pt = self.clientToSvg(e.clientX, e.clientY);
        if (self.tool === 'place') {
          self.createPlace(pt);
        } else if (self.tool === 'area') {
          self.addDraftPoint(pt);
        } else {
          self.selectHotspot(null);
        }
      });

      // Double click finishes an area.
      this.svg.addEventListener('dblclick', function (e) {
        if (self.tool === 'area' && self.draftArea) {
          e.preventDefault();
          self.finishDraftArea();
        }
      });

      // Wheel zoom centred on the cursor.
      this.svg.addEventListener('wheel', function (e) {
        e.preventDefault();
        self.zoom(e.deltaY < 0 ? 1.1 : 0.9);
      }, { passive: false });

      // Space/middle-mouse panning.
      this.svg.addEventListener('mousedown', function (e) {
        if (e.button === 1 || (self.tool === 'select' && e.target === self.svg && e.shiftKey)) {
          self.startPan(e);
        }
      });
    },

    /**
     * Convert viewport coordinates to the svg user coordinate system,
     * accounting for the current pan/zoom view.
     */
    clientToSvg: function (clientX, clientY) {
      var rect = this.svg.getBoundingClientRect();
      var w = this.map.image_width || 1000;
      var h = this.map.image_height || 700;
      // Base mapping (image fills svg box via preserveAspectRatio meet).
      var relX = (clientX - rect.left) / rect.width;
      var relY = (clientY - rect.top) / rect.height;
      // Current viewBox reflects pan/zoom.
      var vb = this.svg.getAttribute('viewBox').split(' ').map(Number);
      var x = vb[0] + relX * vb[2];
      var y = vb[1] + relY * vb[3];
      return {
        x: Math.max(0, Math.min(w, Math.round(x))),
        y: Math.max(0, Math.min(h, Math.round(y)))
      };
    },

    /* ----------------------------------------------------------------- *
     * Zoom & pan
     * ----------------------------------------------------------------- */

    zoom: function (factor) {
      this.view.scale = Math.max(1, Math.min(8, this.view.scale * factor));
      this.applyView();
    },

    resetView: function () {
      this.view = { scale: 1, x: 0, y: 0 };
      this.applyView();
    },

    applyView: function () {
      var w = this.map.image_width || 1000;
      var h = this.map.image_height || 700;
      var vw = w / this.view.scale;
      var vh = h / this.view.scale;
      // Clamp pan so the view stays within the image.
      this.view.x = Math.max(0, Math.min(w - vw, this.view.x));
      this.view.y = Math.max(0, Math.min(h - vh, this.view.y));
      if (this.svg) {
        this.svg.setAttribute('viewBox',
          this.view.x + ' ' + this.view.y + ' ' + vw + ' ' + vh);
      }
      var label = this.root.querySelector('.wim-he-zoom-reset');
      if (label) {
        label.textContent = Math.round(this.view.scale * 100) + '%';
      }
    },

    startPan: function (e) {
      var self = this;
      e.preventDefault();
      var startX = e.clientX;
      var startY = e.clientY;
      var origX = this.view.x;
      var origY = this.view.y;
      var rect = this.svg.getBoundingClientRect();
      var w = this.map.image_width || 1000;
      var h = this.map.image_height || 700;

      function move(ev) {
        var dx = (ev.clientX - startX) / rect.width * (w / self.view.scale);
        var dy = (ev.clientY - startY) / rect.height * (h / self.view.scale);
        self.view.x = origX - dx;
        self.view.y = origY - dy;
        self.applyView();
      }
      function up() {
        document.removeEventListener('mousemove', move);
        document.removeEventListener('mouseup', up);
      }
      document.addEventListener('mousemove', move);
      document.addEventListener('mouseup', up);
    },

    /* ----------------------------------------------------------------- *
     * Rendering hotspots
     * ----------------------------------------------------------------- */

    /** Marker sizes are designed for a 1024 px wide image. */
    unit: function () {
      return Math.max(1, (this.map.image_width || 0) / 1024);
    },

    renderHotspots: function () {
      if (!this.svg) {
        return;
      }
      this.svg.innerHTML = '';

      var self = this;
      this.hotspots.forEach(function (hs) {
        if (hs.type === 'place') {
          self.drawPlace(hs);
        } else if (hs.type === 'area') {
          self.drawArea(hs);
        }
      });

      // Draft area being drawn.
      if (this.draftArea && this.draftArea.length) {
        this.drawDraft();
      }
    },

    drawPlace: function (hs) {
      if (!hs.coordinates || typeof hs.coordinates.x === 'undefined') {
        return;
      }
      var self = this;
      var g = document.createElementNS(SVG_NS, 'g');
      g.setAttribute('class', 'wim-he-shape wim-he-place' + (hs.id === this.selectedId ? ' is-selected' : ''));
      g.setAttribute('data-id', hs.id);

      var circle = document.createElementNS(SVG_NS, 'circle');
      circle.setAttribute('cx', hs.coordinates.x);
      circle.setAttribute('cy', hs.coordinates.y);
      circle.setAttribute('r', (hs.detail ? 4 : 10) * this.unit());
      circle.setAttribute('fill', hs.color || '#ff6600');
      circle.setAttribute('stroke', '#fff');
      circle.setAttribute('stroke-width', 2);
      g.appendChild(circle);

      g.addEventListener('mousedown', function (e) {
        e.stopPropagation();
        self.selectHotspot(hs.id);
        self.startDragPlace(hs, circle, e);
      });

      this.svg.appendChild(g);
    },

    drawArea: function (hs) {
      if (!hs.coordinates || !Array.isArray(hs.coordinates.points)) {
        return;
      }
      var self = this;
      var pts = hs.coordinates.points;
      var isSel = hs.id === this.selectedId;

      var g = document.createElementNS(SVG_NS, 'g');
      g.setAttribute('class', 'wim-he-shape wim-he-area' + (isSel ? ' is-selected' : ''));
      g.setAttribute('data-id', hs.id);

      var poly = document.createElementNS(SVG_NS, 'polygon');
      poly.setAttribute('points', pts.map(function (p) { return p[0] + ',' + p[1]; }).join(' '));
      poly.setAttribute('fill', hs.color || '#3388ff');
      poly.setAttribute('fill-opacity', 0.3);
      poly.setAttribute('stroke', hs.color || '#0055cc');
      poly.setAttribute('stroke-width', 2);
      g.appendChild(poly);

      poly.addEventListener('mousedown', function (e) {
        e.stopPropagation();
        self.selectHotspot(hs.id);
      });

      // Editable vertices when selected.
      if (isSel) {
        pts.forEach(function (p, index) {
          var handle = document.createElementNS(SVG_NS, 'circle');
          handle.setAttribute('cx', p[0]);
          handle.setAttribute('cy', p[1]);
          handle.setAttribute('r', 7 * self.unit());
          handle.setAttribute('class', 'wim-he-vertex');
          handle.setAttribute('fill', '#fff');
          handle.setAttribute('stroke', hs.color || '#0055cc');
          handle.setAttribute('stroke-width', 2);
          handle.addEventListener('mousedown', function (e) {
            e.stopPropagation();
            self.startDragVertex(hs, index, handle, e);
          });
          // Right-click removes a vertex (min 3 remain).
          handle.addEventListener('contextmenu', function (e) {
            e.preventDefault();
            self.removeVertex(hs, index);
          });
          g.appendChild(handle);
        });
      }

      this.svg.appendChild(g);
    },

    drawDraft: function () {
      var pts = this.draftArea;
      var unit = this.unit();
      var g = document.createElementNS(SVG_NS, 'g');
      g.setAttribute('class', 'wim-he-draft');

      if (pts.length >= 2) {
        var line = document.createElementNS(SVG_NS, 'polyline');
        line.setAttribute('points', pts.map(function (p) { return p[0] + ',' + p[1]; }).join(' '));
        line.setAttribute('fill', 'none');
        line.setAttribute('stroke', '#ff6600');
        line.setAttribute('stroke-width', 2);
        g.appendChild(line);
      }
      pts.forEach(function (p) {
        var c = document.createElementNS(SVG_NS, 'circle');
        c.setAttribute('cx', p[0]);
        c.setAttribute('cy', p[1]);
        c.setAttribute('r', 6 * unit);
        c.setAttribute('fill', '#ff6600');
        c.setAttribute('stroke', '#fff');
        c.setAttribute('stroke-width', 2);
        g.appendChild(c);
      });
      this.svg.appendChild(g);
    },

    /* ----------------------------------------------------------------- *
     * Dragging
     * ----------------------------------------------------------------- */

    startDragPlace: function (hs, circle, e) {
      var self = this;
      this.dragState = { moved: false };

      function move(ev) {
        var pt = self.clientToSvg(ev.clientX, ev.clientY);
        self.dragState.moved = true;
        circle.setAttribute('cx', pt.x);
        circle.setAttribute('cy', pt.y);
        hs.coordinates = { x: pt.x, y: pt.y };
      }
      function up() {
        document.removeEventListener('mousemove', move);
        document.removeEventListener('mouseup', up);
        if (self.dragState.moved) {
          self.persistCoordinates(hs);
        }
        setTimeout(function () { self.dragState = null; }, 0);
      }
      document.addEventListener('mousemove', move);
      document.addEventListener('mouseup', up);
    },

    startDragVertex: function (hs, index, handle, e) {
      var self = this;
      this.dragState = { moved: false };

      function move(ev) {
        var pt = self.clientToSvg(ev.clientX, ev.clientY);
        self.dragState.moved = true;
        handle.setAttribute('cx', pt.x);
        handle.setAttribute('cy', pt.y);
        hs.coordinates.points[index] = [pt.x, pt.y];
        // Live-update the polygon outline.
        var poly = self.svg.querySelector('.wim-he-area[data-id="' + hs.id + '"] polygon');
        if (poly) {
          poly.setAttribute('points', hs.coordinates.points.map(function (p) {
            return p[0] + ',' + p[1];
          }).join(' '));
        }
      }
      function up() {
        document.removeEventListener('mousemove', move);
        document.removeEventListener('mouseup', up);
        if (self.dragState.moved) {
          self.persistCoordinates(hs);
        }
        setTimeout(function () { self.dragState = null; }, 0);
      }
      document.addEventListener('mousemove', move);
      document.addEventListener('mouseup', up);
    },

    removeVertex: function (hs, index) {
      if (hs.coordinates.points.length <= 3) {
        window.alert(t('minThree', 'Eine Fläche braucht mindestens 3 Eckpunkte.'));
        return;
      }
      hs.coordinates.points.splice(index, 1);
      this.renderHotspots();
      this.persistCoordinates(hs);
    },

    /* ----------------------------------------------------------------- *
     * Draft area handling
     * ----------------------------------------------------------------- */

    addDraftPoint: function (pt) {
      if (!this.draftArea) {
        this.draftArea = [];
      }
      this.draftArea.push([pt.x, pt.y]);
      this.renderHotspots();
      this.renderFinishButton();
    },

    renderFinishButton: function () {
      var existing = this.root.querySelector('.wim-he-finish-area');
      if (this.draftArea && this.draftArea.length >= 3) {
        if (!existing) {
          var btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'button button-primary wim-he-finish-area';
          btn.textContent = t('finishArea', 'Fläche schließen');
          var self = this;
          btn.addEventListener('click', function () { self.finishDraftArea(); });
          this.root.querySelector('.wim-he-tools').appendChild(btn);
        }
      } else if (existing) {
        existing.remove();
      }
    },

    finishDraftArea: function () {
      if (!this.draftArea || this.draftArea.length < 3) {
        window.alert(t('minThree', 'Eine Fläche braucht mindestens 3 Eckpunkte.'));
        return;
      }
      var points = this.draftArea.slice();
      this.draftArea = null;
      this.renderFinishButton();
      this.createArea(points);
      this.setTool('select');
    },

    /* ----------------------------------------------------------------- *
     * CRUD via REST
     * ----------------------------------------------------------------- */

    createPlace: function (pt) {
      var self = this;
      this.setStatus(t('saving', 'Speichere …'));
      this.request('POST', '/maps/' + this.mapId + '/hotspots', {
        type: 'place',
        title: t('newPlace', 'Neuer Punkt'),
        coordinates: { x: pt.x, y: pt.y }
      }).then(function (hs) {
        self.hotspots.push(hs);
        self.renderHotspots();
        self.renderList();
        self.selectHotspot(hs.id);
        self.setStatus('');
        self.setTool('select');
      }).catch(function (err) {
        self.setStatus(t('saveError', 'Fehler beim Speichern: ') + err.message);
      });
    },

    createArea: function (points) {
      var self = this;
      this.setStatus(t('saving', 'Speichere …'));
      this.request('POST', '/maps/' + this.mapId + '/hotspots', {
        type: 'area',
        title: t('newArea', 'Neue Fläche'),
        coordinates: { points: points }
      }).then(function (hs) {
        self.hotspots.push(hs);
        self.renderHotspots();
        self.renderList();
        self.selectHotspot(hs.id);
        self.setStatus('');
      }).catch(function (err) {
        self.setStatus(t('saveError', 'Fehler beim Speichern: ') + err.message);
      });
    },

    /**
     * Create drafts from a JSON file:
     * { "image_size": [w, h], "locations": [ { title, type, coordinates, color, content, link, detail } ] }
     * Locations that already exist (same title and type) are skipped; only a
     * missing "detail" flag is added to them.
     */
    importLocations: function (text) {
      var self = this;
      // Not a problem of the file: without map and image nothing can be placed.
      if (!this.map) {
        window.alert(t('importNoMap', 'Die Karte ist im Editor nicht geladen. Bitte die Seite neu laden und erneut importieren.') +
          (this.loadError ? '\n\n' + this.loadError : ''));
        return Promise.resolve();
      }
      if (!this.map.image_url || !this.map.image_width || !this.map.image_height) {
        window.alert(t('noImage', 'Diese Karte hat noch kein Bild. Bitte oben ein Kartenbild auswählen und speichern.'));
        return Promise.resolve();
      }

      var data;
      try {
        data = JSON.parse(text);
      } catch (e) {
        window.alert(t('importBroken', 'Die Datei ist kein gültiges JSON:') + '\n\n' + e.message);
        return Promise.resolve();
      }
      var list = data && Array.isArray(data.locations) ? data.locations : [];
      var all = list.filter(function (l) {
        return l && l.title && l.coordinates && (l.type === 'place' || l.type === 'area');
      });
      if (!all.length) {
        window.alert(t('importInvalid', 'Die Datei enthält keine Orte. Erwartet wird eine Liste „locations“ wie in orte-2026.json.'));
        return Promise.resolve();
      }
      // Without a stated size, coordinates are pixels of the current image.
      var imageSize = data.image_size || [this.map.image_width, this.map.image_height];
      var todo = all.filter(function (l) {
        return !self.hotspots.some(function (h) { return h.title === l.title && h.type === l.type; });
      });
      var update = this.hotspots.filter(function (h) {
        return !h.detail && all.some(function (l) { return l.detail && h.title === l.title && h.type === l.type; });
      });
      if (!todo.length && !update.length) {
        window.alert(t('importNothing', 'Alle Orte aus der Datei sind schon vorhanden.'));
        return Promise.resolve();
      }
      if (todo.length && !window.confirm(t('importConfirm', '%d Orte als Entwürfe anlegen?').replace('%d', todo.length))) {
        return Promise.resolve();
      }
      if (update.length && !window.confirm(t('importUpdate', '%d vorhandene Orte auf „Erst beim Vergrößern zeigen“ umstellen?').replace('%d', update.length))) {
        update = [];
      }
      var total = todo.length + update.length;
      var updated = update.reduce(function (chain, h, i) {
        return chain.then(function () {
          self.setStatus(t('importRunning', 'Importiere %1$d von %2$d …').replace('%1$d', i + 1).replace('%2$d', total));
          return self.request('POST', '/hotspots/' + h.id, { detail: true }).then(function () { h.detail = true; });
        });
      }, Promise.resolve());
      return todo.reduce(function (chain, l, i) {
        return chain.then(function () {
          self.setStatus(t('importRunning', 'Importiere %1$d von %2$d …').replace('%1$d', update.length + i + 1).replace('%2$d', total));
          return self.request('POST', '/maps/' + self.mapId + '/hotspots', {
            type: l.type,
            title: l.title,
            content: l.content || '',
            color: l.color || '',
            link: l.link || '',
            detail: !!l.detail,
            coordinates: l.coordinates,
            image_size: imageSize
          }).then(function (hs) { self.hotspots.push(hs); });
        });
      }, updated).then(function () {
        self.setStatus('');
      }).catch(function (err) {
        self.setStatus(t('saveError', 'Fehler beim Speichern: ') + err.message);
      }).then(function () {
        self.renderHotspots();
        self.renderList();
      });
    },

    persistCoordinates: function (hs) {
      var self = this;
      this.setStatus(t('saving', 'Speichere …'));
      this.request('POST', '/hotspots/' + hs.id, {
        coordinates: hs.coordinates
      }).then(function () {
        self.setStatus('');
      }).catch(function (err) {
        self.setStatus(t('saveError', 'Fehler beim Speichern: ') + err.message);
      });
    },

    saveHotspotFields: function (hs, fields) {
      var self = this;
      this.setStatus(t('saving', 'Speichere …'));
      return this.request('POST', '/hotspots/' + hs.id, fields)
        .then(function (updated) {
          Object.assign(hs, updated);
          self.renderHotspots();
          self.renderList();
          self.setStatus('');
          return updated;
        })
        .catch(function (err) {
          self.setStatus(t('saveError', 'Fehler beim Speichern: ') + err.message);
        });
    },

    deleteHotspot: function (hs) {
      var self = this;
      if (!window.confirm(t('confirmDelete', 'Diesen Hotspot wirklich löschen?'))) {
        return;
      }
      this.setStatus(t('saving', 'Speichere …'));
      this.request('DELETE', '/hotspots/' + hs.id).then(function () {
        self.hotspots = self.hotspots.filter(function (h) { return h.id !== hs.id; });
        if (self.selectedId === hs.id) {
          self.selectedId = null;
          self.teardownEditor();
          self.panel.innerHTML = '';
        }
        self.renderHotspots();
        self.renderList();
        self.setStatus('');
      }).catch(function (err) {
        self.setStatus(t('saveError', 'Fehler beim Speichern: ') + err.message);
      });
    },

    /* ----------------------------------------------------------------- *
     * Selection, list & edit panel
     * ----------------------------------------------------------------- */

    selectHotspot: function (id) {
      this.selectedId = id;
      this.renderHotspots();
      this.renderList();
      this.renderPanel();
    },

    getSelected: function () {
      var self = this;
      return this.hotspots.filter(function (h) { return h.id === self.selectedId; })[0] || null;
    },

    renderList: function () {
      var self = this;
      this.listEl.innerHTML = '';
      if (!this.hotspots.length) {
        this.listEl.innerHTML = '<li class="wim-he-empty">' +
          t('noHotspots', 'Noch keine Hotspots. Wähle „Punkt" oder „Fläche" und klicke auf die Karte.') +
          '</li>';
        return;
      }
      this.hotspots.forEach(function (hs) {
        var li = document.createElement('li');
        li.className = 'wim-he-list-item' +
          (hs.id === self.selectedId ? ' is-selected' : '') +
          (hs.status !== 'publish' ? ' is-draft' : '');
        var icon = hs.type === 'area' ? 'dashicons-editor-ul' : 'dashicons-location';
        var draftTag = hs.status !== 'publish'
          ? ' <span class="wim-he-draft-tag">' + t('draftTag', 'Entwurf') + '</span>'
          : '';
        li.innerHTML =
          '<span class="dashicons ' + icon + '" style="color:' + (hs.color || '#ff6600') + '"></span>' +
          '<span class="wim-he-list-title"></span>' + draftTag;
        li.querySelector('.wim-he-list-title').textContent = hs.title || t('untitled', '(ohne Titel)');
        li.addEventListener('click', function () {
          self.selectHotspot(hs.id);
        });
        self.listEl.appendChild(li);
      });
    },

    renderPanel: function () {
      // Tear down a TinyMCE instance left over from a previous selection.
      this.teardownEditor();

      var hs = this.getSelected();
      if (!hs) {
        this.panel.innerHTML = '<p class="wim-he-panel-empty">' +
          t('selectHint', 'Keinen Hotspot ausgewählt.') + '</p>';
        return;
      }

      var isPublished = hs.status === 'publish';
      var statusLabel = isPublished
        ? t('statusPublished', 'Veröffentlicht')
        : t('statusDraft', 'Entwurf (im Frontend noch nicht sichtbar)');
      var toggleLabel = isPublished
        ? t('unpublish', 'Zurückziehen')
        : t('publish', 'Veröffentlichen');

      // A stable per-hotspot textarea id so wp.editor can attach TinyMCE.
      this.contentFieldId = 'wim-he-content-' + hs.id;

      this.panel.innerHTML =
        '<h4>' + t('editHotspot', 'Hotspot bearbeiten') + '</h4>' +
        '<div class="wim-he-status-row wim-he-status-' + (isPublished ? 'publish' : 'draft') + '">' +
          '<span class="wim-he-status-badge">' + statusLabel + '</span>' +
          // Only offer "publish" to users who are allowed to (server enforces it too).
          ((isPublished || hs.can_publish !== false)
            ? '<button type="button" class="button wim-he-toggle-status">' + toggleLabel + '</button>'
            : '') +
        '</div>' +
        '<p><label>' + t('fieldTitle', 'Titel') + '<br>' +
          '<input type="text" class="widefat wim-he-f-title"></label></p>' +
        '<p><label>' + t('fieldContent', 'Beschreibung') + '</label>' +
          '<textarea id="' + this.contentFieldId + '" rows="6" class="widefat wim-he-f-content"></textarea></p>' +
        '<p><label>' + t('fieldLink', 'Link') + '<br>' +
          '<input type="text" inputmode="url" class="widefat wim-he-f-link" placeholder="https://"></label>' +
          '<span class="description">' + t('linkHelp', 'Ziel von „Mehr erfahren". Leer: Seite dieses Ortes.') + '</span></p>' +
        (hs.type === 'place'
          ? '<p><label><input type="checkbox" class="wim-he-f-detail"> ' + t('fieldDetail', 'Erst beim Vergrößern zeigen') + '</label><br>' +
            '<span class="description">' + t('detailHelp', 'Erscheint in der großen Karte beim Heranzoomen oder wenn die Region geöffnet ist, in der eingebetteten Karte nicht.') + '</span></p>'
          : '') +
        '<p><label>' + t('fieldColor', 'Farbe') + '<br>' +
          '<input type="color" class="wim-he-f-color"></label></p>' +
        '<p>' +
          '<label>' + t('fieldImages', 'Bilder') + '</label><br>' +
          '<span class="wim-he-images"></span><br>' +
          '<button type="button" class="button wim-he-add-images">' + t('addImages', 'Bilder hinzufügen') + '</button>' +
        '</p>' +
        '<p class="wim-he-panel-actions">' +
          '<button type="button" class="button button-primary wim-he-save">' + t('save', 'Speichern') + '</button> ' +
          (hs.can_delete !== false
            ? '<button type="button" class="button wim-he-delete">' + t('delete', 'Löschen') + '</button>'
            : '') +
        '</p>';

      var titleEl = this.panel.querySelector('.wim-he-f-title');
      var contentEl = this.panel.querySelector('.wim-he-f-content');
      var colorEl = this.panel.querySelector('.wim-he-f-color');
      var linkEl = this.panel.querySelector('.wim-he-f-link');
      var detailEl = this.panel.querySelector('.wim-he-f-detail');
      if (detailEl) detailEl.checked = !!hs.detail;
      linkEl.value = hs.link || '';
      titleEl.value = hs.title || '';
      contentEl.value = hs.content || '';
      colorEl.value = /^#[0-9a-f]{6}$/i.test(hs.color || '') ? hs.color : (hs.type === 'area' ? '#3388ff' : '#ff6600');

      this.initEditor(this.contentFieldId);
      this.renderPanelImages(hs);

      var self = this;
      this.panel.querySelector('.wim-he-save').addEventListener('click', function () {
        self.saveHotspotFields(hs, {
          title: titleEl.value,
          content: self.getEditorContent(self.contentFieldId, contentEl),
          link: linkEl.value,
          detail: !!(detailEl && detailEl.checked),
          color: colorEl.value
        }).then(function (updated) {
          if (updated) {
            linkEl.value = hs.link || ''; // show the address as it was stored
          }
        });
      });
      var deleteBtn = this.panel.querySelector('.wim-he-delete');
      if (deleteBtn) deleteBtn.addEventListener('click', function () {
        self.deleteHotspot(hs);
      });
      this.panel.querySelector('.wim-he-add-images').addEventListener('click', function () {
        self.openMediaPicker(hs);
      });
      var toggleBtn = this.panel.querySelector('.wim-he-toggle-status');
      if (toggleBtn) toggleBtn.addEventListener('click', function () {
        // Persist current content alongside the status change.
        self.saveHotspotFields(hs, {
          title: titleEl.value,
          content: self.getEditorContent(self.contentFieldId, contentEl),
          link: linkEl.value,
          detail: !!(detailEl && detailEl.checked),
          color: colorEl.value,
          status: isPublished ? 'draft' : 'publish'
        }).then(function () {
          self.renderPanel();
        });
      });
    },

    /**
     * Attach the WordPress TinyMCE editor to a textarea, if available.
     */
    initEditor: function (fieldId) {
      if (!window.wp || !window.wp.editor || typeof window.wp.editor.initialize !== 'function') {
        return; // Graceful fallback to a plain textarea.
      }
      window.wp.editor.initialize(fieldId, {
        tinymce: {
          wpautop: true,
          toolbar1: 'formatselect,bold,italic,bullist,numlist,link,unlink,undo,redo'
        },
        quicktags: true,
        mediaButtons: true
      });
      this.activeEditorId = fieldId;
    },

    /**
     * Read content from TinyMCE (falling back to the raw textarea).
     */
    getEditorContent: function (fieldId, textareaEl) {
      if (window.tinymce) {
        var ed = window.tinymce.get(fieldId);
        if (ed) {
          return ed.getContent();
        }
      }
      return textareaEl ? textareaEl.value : '';
    },

    /**
     * Remove an active TinyMCE instance before re-rendering the panel.
     */
    teardownEditor: function () {
      if (this.activeEditorId && window.wp && window.wp.editor &&
          typeof window.wp.editor.remove === 'function') {
        window.wp.editor.remove(this.activeEditorId);
      }
      this.activeEditorId = null;
    },

    renderPanelImages: function (hs) {
      var wrap = this.panel.querySelector('.wim-he-images');
      if (!wrap) {
        return;
      }
      wrap.innerHTML = '';
      var self = this;
      (hs.images || []).forEach(function (img) {
        var span = document.createElement('span');
        span.className = 'wim-he-thumb';
        var thumb = document.createElement('img');
        thumb.src = img.url;
        thumb.alt = img.alt || '';
        var removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'wim-he-thumb-remove';
        removeBtn.setAttribute('aria-label', t('removeImage', 'Bild entfernen'));
        removeBtn.textContent = '\u00d7';
        span.appendChild(thumb);
        span.appendChild(removeBtn);
        span.querySelector('.wim-he-thumb-remove').addEventListener('click', function () {
          hs.images = (hs.images || []).filter(function (i) { return i.id !== img.id; });
          self.saveHotspotFields(hs, {
            images: hs.images.map(function (i) { return i.id; })
          }).then(function () {
            self.renderPanelImages(hs);
          });
        });
        wrap.appendChild(span);
      });
    },

    openMediaPicker: function (hs) {
      var self = this;
      if (!window.wp || !window.wp.media) {
        window.alert(t('mediaMissing', 'Der WordPress-Medienmanager ist nicht verfügbar.'));
        return;
      }
      var frame = window.wp.media({
        title: t('selectImages', 'Bilder auswählen'),
        button: { text: t('useImages', 'Übernehmen') },
        multiple: true,
        library: { type: 'image' }
      });
      frame.on('select', function () {
        var selection = frame.state().get('selection').toJSON();
        var existing = (hs.images || []).map(function (i) { return i.id; });
        selection.forEach(function (att) {
          if (existing.indexOf(att.id) === -1) {
            existing.push(att.id);
          }
        });
        self.saveHotspotFields(hs, { images: existing }).then(function () {
          self.renderPanelImages(hs);
        });
      });
      frame.open();
    }
  };

  document.addEventListener('DOMContentLoaded', function () {
    var container = document.getElementById('wim-hotspot-editor');
    if (container && window.wimHotspotEditor && window.wimHotspotEditor.mapId) {
      Editor.init(container);
    }
  });
})();
