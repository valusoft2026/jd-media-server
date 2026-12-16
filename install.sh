#!/bin/sh
# JD Media Server — install or update the hub with Docker.
# usage: sudo sh install.sh [master games folder]     e.g. sudo sh install.sh /media/server/games
set -e
cd "$(dirname "$0")"
[ -f .env ] || cp .env.example .env
if [ -n "$1" ]; then
  mkdir -p "$1"
  sed -i "s#^GAMES_FOLDER=.*#GAMES_FOLDER=$1#" .env
fi
grep -q '^MEDIA_FOLDER=' .env || printf '\nMEDIA_FOLDER=./media\n' >> .env
mkdir -p data games media
docker compose up -d --build
sh jd-host-setup.sh || echo "(Image helper / graphics card setup skipped — run: sudo sh jd-host-setup.sh)"
PORT=$(grep -E '^JD_PORT=' .env | cut -d= -f2); PORT=${PORT:-8484}
IP=$(hostname -I 2>/dev/null | awk '{print $1}')
echo ""
echo "JD Media Server $(cat VERSION) (build $(cat BUILD)) is running:"
echo "  http://${IP:-localhost}:${PORT}      first sign-in: admin / admin"
echo "Games folder: $(grep -E '^GAMES_FOLDER=' .env | cut -d= -f2) — drop ROMs into the folder for each system."
