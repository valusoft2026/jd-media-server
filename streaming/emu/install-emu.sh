#!/bin/sh
# Downloads the newest Linux build of the emulator (or EMU_URL if given) to /opt/emu and links /usr/local/bin/emu
set -e
EMU="$1"; URL="$2"
latest() { curl -fsSL "https://api.github.com/repos/$1/releases/latest" | grep -o '"browser_download_url": *"[^"]*"' | sed 's/.*"\(http[^"]*\)"/\1/' | grep -i "$2" | head -n1; }
if [ "$EMU" = dolphin ]; then        # comes with the base image
  BIN=$(command -v dolphin-emu || ls /usr/games/dolphin-emu /opt/dolphin/usr/bin/dolphin-emu 2>/dev/null | head -n1)
  [ -n "$BIN" ] || { echo "Dolphin isn't in this base image"; exit 1; }
  printf '#!/bin/sh\nexec "%s" "$@"\n' "$BIN" > /usr/local/bin/emu; chmod +x /usr/local/bin/emu
  echo "dolphin program: $BIN"; exit 0
fi
case "$EMU" in
  xenia) [ -n "$URL" ] || URL=$(latest xenia-canary/xenia-canary-releases linux) ;;
  rpcs3) [ -n "$URL" ] || URL=$(latest RPCS3/rpcs3-binaries-linux 'x86_64.*AppImage\|AppImage') ;;
  *) echo "Unknown emulator $EMU"; exit 1 ;;
esac
[ -n "$URL" ] || { echo "No Linux build found for $EMU — rebuild with EMU_URL=<download link>"; exit 1; }
echo "$EMU: $URL"
curl -fL "$URL" -o /tmp/emu.pkg
mkdir -p /opt/emu /tmp/x; cd /tmp/x
case "$URL" in
  *.AppImage|*.appimage) chmod +x /tmp/emu.pkg; /tmp/emu.pkg --appimage-extract >/dev/null ;;
  *) tar -xf /tmp/emu.pkg 2>/dev/null || unzip -q /tmp/emu.pkg 2>/dev/null || 7z x -y /tmp/emu.pkg >/dev/null ;;
esac
AI=$(find /tmp/x -maxdepth 3 -iname '*.AppImage' | head -n1); if [ -n "$AI" ]; then chmod +x "$AI"; "$AI" --appimage-extract >/dev/null; fi
cp -a /tmp/x/. /opt/emu/
if [ -x /opt/emu/squashfs-root/AppRun ]; then BIN=/opt/emu/squashfs-root/AppRun
else BIN=$(find /opt/emu -type f \( -name 'xenia_canary' -o -name 'xenia-canary' -o -name 'xenia_canary*' -o -name 'rpcs3' \) ! -name '*.so*' | sort | head -n1); fi
[ -n "$BIN" ] || { echo "Couldn't find the $EMU program in the download"; find /opt/emu | head -50; exit 1; }
chmod +x "$BIN"
# a small script, not a shortcut: AppImage launchers look for their files next to themselves ($0)
printf '#!/bin/sh\nexec "%s" "$@"\n' "$BIN" > /usr/local/bin/emu; chmod +x /usr/local/bin/emu
[ "$EMU" = xenia ] && touch "$(dirname "$BIN")/portable.txt" 2>/dev/null || true
chown -R 1000:1000 /opt/emu; rm -rf /tmp/x /tmp/emu.pkg
echo "$EMU program: $BIN"
