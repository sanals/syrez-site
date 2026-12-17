#!/bin/sh
# Copies the assembly page from the parametric-models repo into christmas-tree/, with only the guides listed below.
# Usage: sh update-christmas-tree.sh [path to the page, default C:/dev/projects/pm-origin-test/web/assembly]
set -e
SRC="${1:-C:/dev/projects/pm-origin-test/web/assembly}"
DST="$(dirname "$0")/christmas-tree"
GUIDES="tree-36cm tree-61cm"
rm -rf "$DST"; mkdir -p "$DST/vendor" "$DST/models"
cp "$SRC/index.html" "$SRC/guide.js" "$SRC/kit3mf.js" "$SRC/compare.js" "$SRC/topup.js" "$SRC/style.css" "$DST/"
cp "$SRC/vendor/three.module.min.js" "$SRC/vendor/OrbitControls.js" "$SRC/vendor/LICENSE-three.txt" "$DST/vendor/"
for g in $GUIDES; do mkdir -p "$DST/models/$g"; cp "$SRC/models/$g/guide.json" "$SRC/models/$g/guide.bin" "$DST/models/$g/"; done
printf '[{"id": "tree-36cm", "title": "Snowy pine Christmas tree, 1 foot (36 cm)"}, {"id": "tree-61cm", "title": "Snowy pine Christmas tree, 2 foot (61 cm)"}]\n' > "$DST/models/index.json"
# Google Analytics: the tag in ga-tag.html goes in after <meta charset> of every page here (the source page has none).
for p in "$(dirname "$0")/index.html" "$DST/index.html"; do
  grep -q googletagmanager "$p" || sed -i '/<meta charset="utf-8">/r '"$(dirname "$0")/ga-tag.html" "$p"
done
echo "copied: $(ls "$DST" | tr '\n' ' ')"
