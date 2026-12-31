# WordPress Interactive Map Plugin

## Overview

The WordPress Interactive Map Plugin is a custom WordPress plugin that enables administrators to create interactive maps with clickable locations (points and areas). The plugin follows WordPress best practices and integrates seamlessly with the WordPress admin interface, custom post types, REST API, and Gutenberg block editor.



## Installation

Plugin-Slug und Ordnername: **`wp-interactive-maps`**

### ZIP bauen

```bash
bin/build-zip.sh
```

Erzeugt `dist/wp-interactive-maps-<version>.zip` mit dem Ordner `wp-interactive-maps/` und nur den Dateien, die WordPress braucht (ohne `poc/`, `data/`, Docker- und Editor-Dateien).

### In WordPress installieren

1. WordPress-Admin → Plugins → Installieren → **Plugin hochladen** → ZIP auswählen → Jetzt installieren → **Aktivieren**.
   Alternativ den Ordner `wp-interactive-maps/` per SFTP nach `wp-content/plugins/` kopieren und aktivieren.
2. Voraussetzungen: WordPress 5.8 oder neuer, PHP 7.4 oder neuer.

### Update von einer älteren Version

Das ZIP über *Plugin hochladen* erneut installieren und „Aktuelle Version durch hochgeladene Version ersetzen" wählen. Datenmigrationen laufen beim nächsten Seitenaufruf automatisch.

### Lokale Entwicklung (Docker)

```bash
docker compose up -d   # http://localhost:8080
```

Das Projekt wird als `wp-content/plugins/wp-interactive-maps` eingebunden.

## Usage 

### Create a Map with Image
1. Navigate to WordPress Admin → Interactive Maps → Add New
2. Enter a map title (e.g., "Campus Map")
3. Add a description in the editor
4. Click "Select Map Image" in the Map Details meta box
5. Upload or select an existing image (recommended: at least 800x600px)
6. Verify that:
   - Image preview appears
   - Image dimensions are displayed
   - "Remove Image" button appears
7. Click "Publish"
8. Verify the map is saved successfully


### Hotspots visuell bearbeiten (empfohlen)

Ab Version 1.1.0 lassen sich alle Punkte und Flächen einer Karte in **einer** Oberfläche direkt auf der Karten-Bearbeitenseite anlegen und ändern. Ein separater Location-Beitrag pro Punkt ist nicht mehr nötig.

1. WordPress Admin → Interactive Maps → gewünschte Karte öffnen (die Karte muss ein Bild haben und gespeichert sein).
2. Im Bereich „Hotspots bearbeiten" erscheint der visuelle Editor mit dem Kartenbild.
3. Werkzeuge in der Werkzeugleiste:
   - **Auswählen**: Hotspot anklicken, um ihn zu bearbeiten. Punkte und Polygon-Eckpunkte lassen sich per Drag verschieben. Rechtsklick auf einen Eckpunkt löscht ihn.
   - **Punkt**: auf die Karte klicken, um einen Punkt zu setzen.
   - **Fläche**: nacheinander Eckpunkte klicken, dann Doppelklick oder „Fläche schließen".
4. Rechts im Seitenpanel Titel, Beschreibung, Farbe und Bilder des ausgewählten Hotspots pflegen und „Speichern".
5. Zoom/Pan über die Zoom-Buttons, Mausrad oder Shift + Ziehen.

Alle Änderungen werden sofort über die REST-API gespeichert – kein manuelles JSON und kein Seitenwechsel.

Weitere Felder und Funktionen im Editor:

- **Link**: Ziel von „Mehr erfahren“ auf der großen Karte (`https://…` oder ein Pfad wie `/turm/`). Bleibt das Feld leer, wird die eigene Seite des Punkts oder der Region verlinkt (`/location/<name>/`).
- **Erst beim Vergrößern zeigen** (nur Punkte): für viele dicht liegende Punkte, z. B. einzelne Bäume. Sie erscheinen in der großen Karte, sobald man heranzoomt oder ihre Region öffnet. In der eingebetteten Karte werden sie nicht gezeigt.
- **Importieren**: legt Punkte und Flächen aus einer JSON-Datei als Entwürfe an. Vorhandene (gleicher Titel und Typ) werden übersprungen, nur `"detail": true` (erst beim Vergrößern zeigen) wird auf Nachfrage ergänzt. Beispiele: `data/orte-2026.json`, `data/streuobst-trendelkamp.json`.
- **Bildwechsel**: Bekommt die Karte ein Bild mit anderer Pixelgröße, werden alle Positionen automatisch umgerechnet. Der Bildausschnitt muss dafür gleich geblieben sein.

### Große Karte (eigener Tab)

Unter jeder eingebetteten Karte steht der Link **Karte groß öffnen**. Er öffnet die Karte ohne Theme im ganzen Fenster (`<Karten-URL>?wim_view=full`).

- Punkte und Regionen, Titel, Farben, Bilder und Links kommen aus dem Hotspot-Editor. Sichtbar ist nur, was veröffentlicht ist.
- Der Infokasten zeigt einen Textanschnitt (30 Wörter) und den Link „Mehr erfahren“.
- Bild im Kasten: erstes Bild des Hotspots, sonst das Beitragsbild, sonst ein Ausschnitt aus der Karte.
- Orte, die innerhalb einer Fläche liegen, werden dieser Region automatisch zugeordnet.
- `#ort-<ID>` am Ende der URL öffnet einen Ort direkt, z. B. für QR-Codes.
- Kartenbilder am besten mit etwa 4000 px Breite hochladen. Die große Karte nutzt das Original bis 5000 px Breite, die eingebettete Karte die von WordPress verkleinerte Version.

### Barrierefreiheit

- Alle Punkte und Flächen sind per Tab-Taste erreichbar und mit Enter oder Leertaste zu öffnen. Escape schließt die Details.
- Screenreader bekommen jeden Ort als Button mit Titel angesagt; geöffnete und geschlossene Details werden angekündigt.
- In der Popup-Darstellung verhält sich das Detailfenster wie ein Dialog (Fokus bleibt darin, danach zurück zum Ort).
- Für Bilder im Hotspot den Alternativtext in der Mediathek pflegen.

### Locations klassisch anlegen (optional)

Der ältere Weg über einzelne Location-Beiträge bleibt weiterhin verfügbar:

1. Navigate to WordPress Admin → Interactive Maps → Locations → Add New
2. Enter a location title (e.g., "Main Building")
3. Add description content in the editor
4. In Location Details meta box: Karte, Typ (Place/Area), Koordinaten, Farbe und Bilder setzen.
5. Click "Publish"

### Embed Map Using Shortcode
1. Create a new Page or Post
2. Add the shortcode with your map ID:
   ```
   [interactive_map id="123" layout="side"]
   ```
   (Replace 123 with your actual map ID. `layout` is optional: `side` or `popup`; without it the default from Settings → Interactive Maps is used.)
3. Publish the page
4. View the page on the frontend
5. Verify that:
   - Map image displays correctly
   - Place markers appear at correct positions
   - Area polygons render correctly
   - Colors match the settings

### Embed Map Using Gutenberg Block
1. Create a new Page using the Block Editor
2. Add a new block and search for "Interaktive Karte" (or "map")
3. Select the block
4. In block settings:
   - Select your map from the dropdown
   - Choose layout (side or popup)
5. Preview or publish the page
6. View on frontend

## Performance & Caching

- **Daten in der Seite:** Shortcode und Block schreiben die Kartendaten direkt ins HTML (`window.wimMaps`). Das Frontend braucht dadurch keinen zusätzlichen Request. Die REST-API `GET /wp-json/wim/v1/maps/<id>` bleibt als Fallback und für die Block-Vorschau.
- **Server-Cache:** Die Daten veröffentlichter Karten liegen als Transient vor (bei vorhandenem Object Cache in Redis/Memcached). Der Cache wird automatisch geleert, wenn sich Karte, Hotspot, Hotspot-Status, Koordinaten oder ein verwendetes Bild (Titel, Alt-Text, Löschen) ändert.
- **HTTP-Cache:** Die REST-Antwort hat ein `ETag` (Antwort `304 Not Modified`, wenn sich nichts geändert hat). Anonyme Aufrufe veröffentlichter Karten dürfen 5 Minuten von Browser oder CDN zwischengespeichert werden.
- **Zuordnung:** Hotspots hängen über `post_parent` an ihrer Karte (schnelle, indizierte Abfrage). Das Meta-Feld `_wim_location_map_id` bleibt zur Kompatibilität bestehen und wird automatisch gespiegelt.

Hinweis: Wenn ein Seiten-Cache-Plugin (z. B. WP Rocket, LiteSpeed) aktiv ist, enthalten zwischengespeicherte Seiten die Kartendaten zum Zeitpunkt des Cachens. Nach Änderungen an Hotspots den Seiten-Cache der betroffenen Seite leeren.

### Filter für Entwickler

| Filter | Standard | Zweck |
| --- | --- | --- |
| `wim_inline_map_data` | `true` | `false` lädt die Daten immer per REST statt eingebettet |
| `wim_show_fullscreen_link` | `true` | `false` blendet „Karte groß öffnen“ aus |
| `wim_rest_map_max_age` | `300` | Cache-Dauer (Sekunden) der öffentlichen REST-Antwort |

## Deinstallation

Plugins → *WP Interactive Maps* deaktivieren → Löschen.

- Zwischengespeicherte Kartendaten werden immer entfernt.
- Karten, Hotspots und Einstellungen werden **nur** gelöscht, wenn unter *Einstellungen → Interactive Maps → Deinstallation* der Haken „Beim Löschen des Plugins alle Karten, Hotspots und Einstellungen endgültig entfernen" gesetzt ist. Bilder in der Mediathek bleiben immer erhalten.
- Bei Multisite wird jede Site einzeln bereinigt.

## Reporting Issues

If you encounter any issues during testing:

1. Note the exact steps to reproduce
2. Check browser console for errors
3. Verify WordPress and PHP versions
4. Check for plugin conflicts
5. Review server error logs
6. Document expected vs actual behavior

