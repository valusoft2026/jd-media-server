#!/bin/sh
# JD host helper — runs on the server (not in Docker), started by systemd when JD asks for something.
# Opens Raspberry Pi gaming images read-only so JD can use the games inside, and closes them again.
# Installed by jd-host-setup.sh. Requests come from JD as files in <data>/host/requests.
DIR="$1"            # JD install folder
[ -d "$DIR" ] || exit 0
HOST="$DIR/data/host"; REQ="$HOST/requests"; RES="$HOST/results"; KEEP="$HOST/kept-images.list"
mkdir -p "$REQ" "$RES"; touch "$KEEP"
MOUNT="/usr/local/lib/jd/jd-mount-image.sh"
envval() { grep -E "^$1=" "$DIR/.env" 2>/dev/null | tail -n1 | cut -d= -f2-; }
abspath() { case "$1" in /*) echo "$1";; *) echo "$DIR/${1#./}";; esac; }
GAMES=$(abspath "$(envval GAMES_FOLDER)"); GAMES=${GAMES:-$DIR/games}
MEDIA=$(abspath "$(envval MEDIA_FOLDER)"); MEDIA=${MEDIA:-$DIR/media}
# paths inside the container -> paths on the server
host_path() {
  case "$1" in
    /games/*) echo "$GAMES/${1#/games/}";;
    /jdmedia/*) echo "$MEDIA/${1#/jdmedia/}";;
    /data/*) echo "$DIR/data/${1#/data/}";;
    /host/*) echo "/${1#/host/}";;
    *) echo "$1";;
  esac
}
reply() { printf '%s' "$2" > "$RES/$1.json.tmp" && mv "$RES/$1.json.tmp" "$RES/$1.json"; }
jstr() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'; }
field() { sed -n "s/.*\"$1\":\"\\([^\"]*\\)\".*/\\1/p" "$2"; }

if [ "$2" = "--boot" ]; then
  while IFS= read -r IMG; do [ -n "$IMG" ] && [ -f "$IMG" ] && sh "$MOUNT" "$IMG" >/dev/null 2>&1 || true; done < "$KEEP"
  exit 0
fi

for F in "$REQ"/*.json; do
  [ -f "$F" ] || continue
  ID=$(field id "$F"); ACT=$(field action "$F"); IMG=$(field image "$F")
  rm -f "$F"
  case "$ID" in *[!a-f0-9]*|"") continue;; esac
  HIMG=$(host_path "$IMG")
  if [ ! -f "$HIMG" ]; then reply "$ID" "{\"ok\":false,\"error\":\"Image not found on the server: $(jstr "$HIMG")\"}"; continue; fi
  case "$ACT" in
    mount)
      OUT=$(sh "$MOUNT" "$HIMG" 2>&1) && {
        NAME=$(basename "$HIMG" | sed 's/\.[^.]*$//' | tr -c 'A-Za-z0-9._\n-' '_')
        reply "$ID" "{\"ok\":true,\"mount\":\"/mnt/jd-images/$NAME\"}"
      } || reply "$ID" "{\"ok\":false,\"error\":\"$(jstr "$(echo "$OUT" | tail -n2 | tr '\n' ' ')")\"}" ;;
    keep)
      grep -qxF "$HIMG" "$KEEP" || echo "$HIMG" >> "$KEEP"
      reply "$ID" '{"ok":true}' ;;
    unmount)
      sh "$MOUNT" "$HIMG" --remove >/dev/null 2>&1
      grep -vxF "$HIMG" "$KEEP" > "$KEEP.tmp" || true; mv "$KEEP.tmp" "$KEEP"
      reply "$ID" '{"ok":true}' ;;
    *) reply "$ID" '{"ok":false,"error":"unknown request"}' ;;
  esac
done
