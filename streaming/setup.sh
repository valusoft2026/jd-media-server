#!/usr/bin/env bash
# Start JD's streamed consoles next to JD (JD itself is not touched).
#   sudo ./setup.sh            → PlayStation 2
#   sudo ./setup.sh gc         → also GameCube and Wii
#   sudo ./setup.sh x360 ps3   → also Xbox 360 and PlayStation 3 (each is built once, ~10 minutes)
# What you turned on before stays on.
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

# Which graphics card: an NVIDIA card if there is one, otherwise the AMD/Intel card with the most video memory
# (so the processor's built-in graphics is never picked). Works the same after swapping cards — just run setup.sh again.
RV=""; GPU_VENDOR=""
for n in /sys/class/drm/renderD*; do [ "$(cat $n/device/vendor 2>/dev/null)" = "0x10de" ] && { RV=$(basename $n); GPU_VENDOR=nvidia; break; }; done
if [ -z "$RV" ]; then
  RV=$(for n in /sys/class/drm/renderD*; do echo "$(cat $n/device/mem_info_vram_total 2>/dev/null || echo 0) $(basename $n)"; done | sort -nr | head -n1 | awk '{print $2}')
  case "$(cat /sys/class/drm/$RV/device/vendor 2>/dev/null)" in 0x1002) GPU_VENDOR=amd ;; 0x8086) GPU_VENDOR=intel ;; *) GPU_VENDOR=other ;; esac
fi
[ -n "$RV" ] || { echo "No graphics card found under /dev/dri"; exit 1; }
DRINODE=/dev/dri/$RV
GPU_ID=$(printf '%s:%s' "$(sed 's/^0x//' /sys/class/drm/$RV/device/vendor 2>/dev/null)" "$(sed 's/^0x//' /sys/class/drm/$RV/device/device 2>/dev/null)")

# a long random secret for JD <-> broker, kept only in this folder
[ -f .env ] && . ./.env || true
# which modern consoles to run (remembered, so later "docker compose up -d" keeps them)
PROFILES="${COMPOSE_PROFILES:-}"
for a in "$@"; do [ "$a" = wii ] && a=gc; case "$a" in gc|x360|ps3) case ",$PROFILES," in *",$a,"*) ;; *) PROFILES="${PROFILES:+$PROFILES,}$a" ;; esac ;; *) echo "Unknown console: $a (use gc, x360 or ps3)"; exit 1 ;; esac; done
BROKER_SECRET=${BROKER_SECRET:-$(head -c 32 /dev/urandom | base64 | tr -d '/+=' | head -c 43)}
STREAM_PASSWORD=${STREAM_PASSWORD:-$(head -c 32 /dev/urandom | base64 | tr -d "/+=" | head -c 40)}
cat > .env <<ENV
BROKER_SECRET=$BROKER_SECRET
STREAM_PASSWORD=$STREAM_PASSWORD
JD_NETWORK=$JD_NETWORK
GAMES_HOST=$GAMES_HOST
DRINODE=$DRINODE
JD_DATA=$JD_DATA
GPU_ID=$GPU_ID
GPU_VENDOR=$GPU_VENDOR
COMPOSE_PROFILES=$PROFILES
ENV
chmod 600 .env

# What JD needs to reach the container (JD reads it; nothing else can)
# games linked from other drives (/media, /mnt) are visible to the consoles read-only under _JD/ext
mkdir -p "$GAMES_HOST/_JD/ext/media" "$GAMES_HOST/_JD/ext/mnt"
mkdir -p "$JD_DATA/streaming/ps2-inis"
cat > "$JD_DATA/streaming/ps2.json" <<JSON
{ "host": "jd-pcsx2", "http": 3000, "broker": 8000, "secret": "$BROKER_SECRET", "password": "$STREAM_PASSWORD", "romRoot": "/games", "ext": true }
JSON
chmod 600 "$JD_DATA/streaming/ps2.json"
chown -R 1000:1000 "$JD_DATA/streaming/ps2-inis"

# PS2 BIOS: chosen in JD (Settings → Games → PlayStation 2 streaming); PCSX2 reads it from games/_JD/bios
mkdir -p pcsx2-config/.XDG && chmod 700 pcsx2-config/.XDG
chown -R 1000:1000 pcsx2-config

# GameCube + Wii / Xbox 360 / PS3: JD reaches each the same way as the PS2 (same secret and stream password)
for p in gc x360 ps3; do
  case ",$PROFILES," in *",$p,"*) ;; *) continue ;; esac
  case $p in gc) host=jd-dolphin; dir=dolphin-config ;; x360) host=jd-xenia; dir=xenia-config ;; ps3) host=jd-rpcs3; dir=rpcs3-config ;; esac
  printf '{ "host": "%s", "http": 3000, "broker": 8000, "secret": "%s", "password": "%s", "romRoot": "/games", "ext": true }\n' "$host" "$BROKER_SECRET" "$STREAM_PASSWORD" > "$JD_DATA/streaming/$p.json"
  chmod 600 "$JD_DATA/streaming/$p.json"
  mkdir -p $dir/.XDG && chmod 700 $dir/.XDG && chown -R 1000:1000 $dir
done

echo "JD network: $JD_NETWORK"
echo "Games:      $GAMES_HOST  (read-only)"
echo "Graphics:   $DRINODE ($GPU_VENDOR $GPU_ID)"
echo "Consoles:   PS2${PROFILES:+, $PROFILES}"
echo "JD data:    $JD_DATA"
# NVIDIA: the consoles need Docker's NVIDIA support (drawing + NVENC video encoding), and only NVIDIA's Vulkan driver
# is offered so the processor's built-in graphics is never picked; AMD/Intel use /dev/dri as is
if [ "$GPU_VENDOR" = nvidia ]; then
  docker info 2>/dev/null | grep -qi nvidia || { echo "NVIDIA card found, but Docker can't use it yet. Install the NVIDIA driver and the NVIDIA Container Toolkit first, then run setup.sh again."; exit 1; }
  { echo "# made by setup.sh for the NVIDIA card — deleted again if you go back to AMD/Intel"; echo "services:"
    for svc in jd-pcsx2 jd-dolphin jd-xenia jd-rpcs3; do
      printf '  %s:\n    environment:\n      - NVIDIA_DRIVER_CAPABILITIES=all\n      - NVIDIA_VISIBLE_DEVICES=all\n      - VK_DRIVER_FILES=/etc/vulkan/icd.d/nvidia_icd.json\n      - VK_ICD_FILENAMES=/etc/vulkan/icd.d/nvidia_icd.json\n      - __GLX_VENDOR_LIBRARY_NAME=nvidia\n    deploy:\n      resources:\n        reservations:\n          devices:\n            - driver: nvidia\n              count: all\n              capabilities: [gpu, video, graphics, compute, utility]\n' "$svc"
    done; } > docker-compose.override.yml
else
  rm -f docker-compose.override.yml
fi
docker compose up -d --build
# sound: point each console's programs at the container's sound server (the game launcher starts them without it)
for pair in "jd-pcsx2:pcsx2-config" "jd-dolphin:dolphin-config" "jd-xenia:xenia-config" "jd-rpcs3:rpcs3-config"; do
  c=${pair%%:*}; d=${pair#*:}; docker inspect "$c" >/dev/null 2>&1 || continue
  S=""
  for i in $(seq 1 30); do
    # the desktop's own setting (PULSE_SERVER) if it has one, else the sound server's socket file
    S=$(docker exec "$c" sh -c 'for p in /proc/[0-9]*; do tr "\\0" "\\n" < $p/environ 2>/dev/null | grep "^PULSE_SERVER=" && break; done | head -n1 | cut -d= -f2-' 2>/dev/null || true)
    [ -n "$S" ] || S=$(docker exec "$c" sh -c 'find /config /tmp /run /var/run /defaults -type s -name native 2>/dev/null | grep -i pulse | head -n1' 2>/dev/null || true)
    [ -n "$S" ] && break; sleep 2
  done
  [ -n "$S" ] || { echo "$c: sound server not found yet — run setup.sh again in a minute"; continue; }
  case "$S" in /*) S="unix:$S" ;; esac
  mkdir -p "$d/.config/pulse"; echo "default-server = $S" > "$d/.config/pulse/client.conf"; chown -R 1000:1000 "$d/.config/pulse"
  echo "$c sound: $S"
done
echo "Started. First start downloads PCSX2 and the broker (a few minutes). Then run: sudo ./verify.sh"
