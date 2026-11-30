#!/bin/bash
# Baut eine fuer das alte iPad (iOS 12) uebersetzte Kopie von T3 Hub nach ~/peanut-os/hub.
# Das Original in ~/t3-hub wird nur gelesen, nie veraendert.
# Aufruf: bash ~/peanut-os/tools/build-hub.sh
set -euo pipefail
SRC="$HOME/t3-hub"; OUT="$HOME/peanut-os/hub"; ES="$HOME/.local/bin/esbuild"; HERE="$(cd "$(dirname "$0")" && pwd)"
rm -rf "$OUT"; mkdir -p "$OUT/css" "$OUT/js"
cp -R "$SRC/fonts" "$SRC/vendor" "$SRC/icons" "$OUT/"
cp "$SRC/css/fonts.css" "$OUT/css/fonts.css"
# JavaScript: alle Module zu einer Datei, neue Schreibweisen in alte uebersetzen
"$ES" "$SRC/js/app.js" --bundle --format=iife --target=safari12 --supported:destructuring=true --charset=utf8 --log-level=warning --outfile="$OUT/js/app.js"
# Eigener Offline-Speicher von T3 Hub wird nicht gebraucht (PEANUT hat einen)
python3 -I - "$OUT/js/app.js" <<'PY'
import sys,re
p=sys.argv[1];s=open(p,encoding='utf-8').read()
n=s.count('"serviceWorker" in navigator')
s=s.replace('"serviceWorker" in navigator','false /* in PEANUT kein eigener Offline-Speicher */')
open(p,'w',encoding='utf-8').write(s);print('Offline-Teil abgeschaltet:',n)
PY
# CSS: uebersetzen und fehlende Abstaende (flex gap) fuer altes Safari nachbauen
"$ES" "$SRC/css/app.css" --target=safari12 --charset=utf8 --log-level=warning --outfile="$OUT/css/app.css"
python3 -I "$HERE/hub-css.py" "$OUT/css/app.css"
# Startseite: normales Skript statt Modul, kleine Ergaenzungen fuer iOS 12
python3 -I - "$SRC/index.html" "$OUT/index.html" "$HERE/hub-polyfills.js" <<'PY'
import sys
src,dst,poly=sys.argv[1:4];s=open(src,encoding='utf-8').read()
import json,os
asp=open(os.path.join(os.path.dirname(dst),'css','aspect.json')).read()
s=s.replace('<script type="module" src="js/app.js"></script>','<script>'+open(poly,encoding='utf-8').read().replace('__ASPECT__',asp)+'</script>\n  <script src="js/app.js"></script>')
s=s.replace('<link rel="manifest" href="manifest.webmanifest">\n','')
s=s.replace('<link rel="stylesheet" href="css/app.css">','<link rel="stylesheet" href="css/app.css">\n  <link rel="stylesheet" href="peanut.css">')
open(dst,'w',encoding='utf-8').write(s)
PY
cp "$HERE/hub-peanut.css" "$OUT/peanut.css"
# Liste aller Dateien fuer PEANUTs Offline-Speicher
( cd "$HOME/peanut-os"; echo "// automatisch erzeugt von tools/build-hub.sh"; printf "var HUB_FILES=["; find hub -type f ! -name '.DS_Store' ! -name 'files.js' ! -name LICENSE ! -name '*.txt' | sort | sed "s/.*/'&'/" | paste -sd, -; echo "];" ) > "$OUT/files.js"
VER=$(grep -o "v0\.[0-9.]*" "$SRC/sw.js" | head -1); echo "var HUB_VERSION='$VER';" >> "$OUT/files.js"
echo "T3 Hub $VER uebersetzt nach $OUT"
