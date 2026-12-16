#!/bin/sh
# JD Media Server — one-time server setup (run again any time, it's safe):
#  1. installs the small helper that opens Raspberry Pi game images for JD
#  2. gives JD the graphics card (Radeon / Intel) for video conversion, if the server has one
#  3. restarts JD
# usage: sudo sh jd-host-setup.sh
set -e
[ "$(id -u)" = 0 ] || { echo "Run with sudo"; exit 1; }
DIR=$(cd "$(dirname "$0")" && pwd)
mkdir -p /usr/local/lib/jd "$DIR/data/host/requests" "$DIR/data/host/results"
install -m 755 "$DIR/jd-mount-image.sh" /usr/local/lib/jd/jd-mount-image.sh
install -m 755 "$DIR/jd-host-helper.sh" /usr/local/lib/jd/jd-host-helper.sh
# drop the old crontab way of mounting images (the helper does it now)
crontab -l 2>/dev/null | grep -v "jd-mount-image.sh" | crontab - 2>/dev/null || true

cat > /etc/systemd/system/jd-helper.service <<UNIT
[Unit]
Description=JD Media Server helper (opens game images)
[Service]
Type=oneshot
ExecStart=/bin/sh /usr/local/lib/jd/jd-host-helper.sh $DIR
UNIT
cat > /etc/systemd/system/jd-helper.path <<UNIT
[Unit]
Description=Watch for JD helper requests
[Path]
PathExistsGlob=$DIR/data/host/requests/*.json
[Install]
WantedBy=multi-user.target
UNIT
cat > /etc/systemd/system/jd-images.service <<UNIT
[Unit]
Description=JD Media Server: re-open game images after a reboot
After=local-fs.target remote-fs.target
Before=docker.service
[Service]
Type=oneshot
ExecStart=/bin/sh /usr/local/lib/jd/jd-host-helper.sh $DIR --boot
[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable --now jd-helper.path >/dev/null
systemctl enable jd-images.service >/dev/null
printf '{"version":"%s","dir":"%s"}' "$(cat "$DIR/VERSION")" "$DIR" > "$DIR/data/host/helper.json"
echo "✓ Image helper installed"

# The server's home-network address, for LAN-party connection details
IP=$(hostname -I 2>/dev/null | awk '{print $1}')
if [ -n "$IP" ] && [ -f "$DIR/.env" ]; then
  grep -q '^JD_HOST_IP=' "$DIR/.env" && sed -i "s#^JD_HOST_IP=.*#JD_HOST_IP=$IP#" "$DIR/.env" || printf '\nJD_HOST_IP=%s\n' "$IP" >> "$DIR/.env"
  echo "✓ Home address for LAN parties: $IP (UDP ports 8485-8489; forward them on your router for players outside the house)"
fi

# Graphics card for video conversion
if [ -e /dev/dri/renderD128 ]; then
  cat > "$DIR/docker-compose.override.yml" <<YML
# Made by jd-host-setup.sh: lets JD use the graphics card to convert videos
services:
  jd-hub:
    devices:
      - /dev/dri:/dev/dri
YML
  echo "✓ Graphics card found ($(ls /dev/dri | tr '\n' ' ')) — JD will use it for video conversion"
else
  rm -f "$DIR/docker-compose.override.yml"
  echo "• No graphics card found — videos that need converting will use the CPU"
fi
cd "$DIR" && docker compose up -d >/dev/null && echo "✓ JD restarted"
