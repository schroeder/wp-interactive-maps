#!/usr/bin/env bash
#
# Baut ein installierbares ZIP des Plugins "wp-interactive-maps".
#
# Aufruf:   bin/build-zip.sh
# Ergebnis: dist/wp-interactive-maps-<version>.zip
#
# Das ZIP enthält einen Ordner "wp-interactive-maps/" (unabhängig davon, wie
# der Projektordner lokal heißt) und nur die Dateien, die WordPress braucht.
# Entwicklungsdateien (poc/, data/, docker-compose.yml, .git, …) bleiben draußen.

set -euo pipefail

SLUG="wp-interactive-maps"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VERSION="$(grep -m1 -E '^\s*\*\s*Version:' "$ROOT/$SLUG.php" | sed -E 's/.*Version:\s*//' | tr -d '[:space:]')"
DIST="$ROOT/dist"
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT

INCLUDE=(
  "$SLUG.php"
  uninstall.php
  README.md
  admin
  blocks
  includes
  public
)

mkdir -p "$STAGE/$SLUG" "$DIST"
for item in "${INCLUDE[@]}"; do
  if [ -e "$ROOT/$item" ]; then
    cp -R "$ROOT/$item" "$STAGE/$SLUG/"
  fi
done
[ -d "$ROOT/languages" ] && cp -R "$ROOT/languages" "$STAGE/$SLUG/"

find "$STAGE" -name '.DS_Store' -delete

ZIP="$DIST/$SLUG-$VERSION.zip"
rm -f "$ZIP"
(cd "$STAGE" && zip -rq "$ZIP" "$SLUG")

echo "Fertig: $ZIP"
