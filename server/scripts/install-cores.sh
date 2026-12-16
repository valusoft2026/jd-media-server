#!/bin/sh
# Copies EmulatorJS + every core from node_modules into an offline folder.
# usage: install-cores.sh <server dir> <target dir>
set -e
mkdir -p "$2"
SRC="$(cd "$1" && pwd)/node_modules/@emulatorjs"
DST="$(cd "$2" && pwd)"
mkdir -p "$DST/cores/reports"
cp -r "$SRC/emulatorjs/data/"* "$DST/"
for d in "$SRC"/core-*; do
  for f in "$d"/*.data "$d"/*.zip; do [ -f "$f" ] && cp "$f" "$DST/cores/"; done
  for f in "$d"/reports/*.json; do [ -f "$f" ] && cp "$f" "$DST/cores/reports/"; done
done
echo "Installed $(ls "$DST/cores" | grep -c . ) core files into $DST/cores"
# The npm package ships source only; build the single-file bundles the loader looks for
cd "$DST/src" && cat emulator.js nipplejs.js shaders.js storage.js gamepad.js GameManager.js socket.io.min.js compression.js > ../emulator.min.js
cp "$DST/emulator.css" "$DST/emulator.min.css"
echo "Built emulator.min.js"
