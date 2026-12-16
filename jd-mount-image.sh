#!/bin/sh
# Opens a Raspberry Pi gaming image (RetroPie / Batocera / Recalbox .img or .iso) READ-ONLY
# under /mnt/jd-images/<name>/ so JD can link its ROM folders. Nothing in the image is changed.
#   sudo sh jd-mount-image.sh /path/to/image.img            mount now
#   sudo sh jd-mount-image.sh /path/to/image.img --boot     mount now and at every boot
#   sudo sh jd-mount-image.sh /path/to/image.img --remove   unmount and stop mounting at boot
# Then in JD: Settings → Games → Add a location → /mnt/jd-images/<name>
set -e
IMG="$1"; MODE="$2"
[ -n "$IMG" ] && [ -f "$IMG" ] || { echo "Usage: sudo sh $0 /path/to/image.img [--boot|--remove]"; exit 1; }
[ "$(id -u)" = 0 ] || { echo "Run with sudo"; exit 1; }
IMG=$(readlink -f "$IMG")
case "$IMG" in *.gz|*.xz|*.zip|*.7z) echo "Unpack the image first (it ends in ${IMG##*.})."; exit 1;; esac
NAME=$(basename "$IMG" | sed 's/\.[^.]*$//' | tr -c 'A-Za-z0-9._\n-' '_')
BASE="/mnt/jd-images/$NAME"
if [ "$MODE" = "--remove" ]; then
  for m in $(mount | awk -v b="$BASE" '$3 ~ "^"b {print $3}' | sort -r); do umount "$m" || true; done
  for l in $(losetup -j "$IMG" | cut -d: -f1); do losetup -d "$l" || true; done
  crontab -l 2>/dev/null | grep -v "jd-mount-image.sh $IMG" | crontab - || true
  echo "Removed $BASE"; exit 0
fi
mkdir -p "$BASE"
LOOP=$(losetup -j "$IMG" | head -n1 | cut -d: -f1)
[ -n "$LOOP" ] || LOOP=$(losetup -P -r -f --show "$IMG")
sleep 1
N=0
for P in "${LOOP}"p*; do
  [ -b "$P" ] || continue
  N=$((N+1)); D="$BASE/p${P##*p}"; mkdir -p "$D"
  mountpoint -q "$D" || mount -o ro "$P" "$D" 2>/dev/null || mount -o ro,noload "$P" "$D" 2>/dev/null || { rmdir "$D"; echo "Skipped $P (unknown filesystem)"; }
done
if [ "$N" = 0 ]; then mountpoint -q "$BASE" || mount -o ro "$LOOP" "$BASE"; fi
if [ "$MODE" = "--boot" ]; then
  SELF=$(readlink -f "$0")
  ( crontab -l 2>/dev/null | grep -v "jd-mount-image.sh $IMG"; echo "@reboot sh $SELF $IMG" ) | crontab -
fi
echo "Mounted read-only at $BASE"
echo "In JD: Settings → Games → Add a location → $BASE  (JD finds the roms folder inside)"
