#!/usr/bin/env bash
# Stage 0 · Milestone 1 — start the PS2 streaming container next to JD (JD itself is not touched).
set -euo pipefail
cd "$(dirname "$0")"
JD=jd-media-center
docker inspect $JD >/dev/null 2>&1 || { echo "JD container ($JD) isn't running"; exit 1; }

# JD's Docker network, and where JD's games folder lives on this machine
JD_NETWORK=$(docker inspect $JD --format '{{range $k, $v := .NetworkSettings.Networks}}{{$k}}{{end}}' | head -n1)
GAMES_HOST=$(docker inspect $JD --format '{{range .Mounts}}{{if eq .Destination "/games"}}{{.Source}}{{end}}{{end}}')
JD_DATA=$(docker inspect $JD --format '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Source}}{{end}}{{end}}')
[ -n "$JD_DATA" ] || { echo "Couldn't find JD's /data folder"; exit 1; }
[ -n "$GAMES_HOST" ] || { echo "Couldn't find JD's /games folder"; exit 1; }

# The Radeon VII is the card at PCI 03:00.0; use its render node (not the Ryzen's built-in graphics)
RV=$(ls -l /dev/dri/by-path/ 2>/dev/null | awk '/0000:03:00.0-render/ {print $NF}' | sed 's#.*/##')
[ -n "$RV" ] || RV=$(for n in /sys/class/drm/renderD*; do echo "$(cat $n/device/mem_info_vram_total 2>/dev/null || echo 0) $(basename $n)"; done | sort -nr | head -n1 | awk '{print $2}')
DRINODE=/dev/dri/$RV

# a long random secret for JD <-> broker, kept only in this folder
[ -f .env ] && . ./.env || true
BROKER_SECRET=${BROKER_SECRET:-$(head -c 32 /dev/urandom | base64 | tr -d '/+=' | head -c 43)}
STREAM_PASSWORD=${STREAM_PASSWORD:-$(head -c 32 /dev/urandom | base64 | tr -d "/+=" | head -c 40)}
cat > .env <<ENV
BROKER_SECRET=$BROKER_SECRET
STREAM_PASSWORD=$STREAM_PASSWORD
JD_NETWORK=$JD_NETWORK
GAMES_HOST=$GAMES_HOST
DRINODE=$DRINODE
JD_DATA=$JD_DATA
ENV
chmod 600 .env

# What JD needs to reach the container (JD reads it; nothing else can)
mkdir -p "$JD_DATA/streaming/ps2-inis"
cat > "$JD_DATA/streaming/ps2.json" <<JSON
{ "host": "jd-pcsx2", "http": 3000, "broker": 8000, "secret": "$BROKER_SECRET", "password": "$STREAM_PASSWORD", "romRoot": "/games" }
JSON
chmod 600 "$JD_DATA/streaming/ps2.json"
chown -R 1000:1000 "$JD_DATA/streaming/ps2-inis"

# PS2 BIOS: chosen in JD (Settings → Games → PlayStation 2 streaming); PCSX2 reads it from games/_JD/bios
mkdir -p pcsx2-config/.XDG && chmod 700 pcsx2-config/.XDG
chown -R 1000:1000 pcsx2-config

echo "JD network: $JD_NETWORK"
echo "Games:      $GAMES_HOST  (read-only)"
echo "Radeon:     $DRINODE"
echo "JD data:    $JD_DATA"
docker compose up -d
echo "Started. First start downloads PCSX2 and the broker (a few minutes). Then run: sudo ./verify.sh"
