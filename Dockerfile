# JD Media Server — hub image
# Built once with internet; runs with none.
FROM node:22-bookworm-slim

ENV NODE_ENV=production NODE_NO_WARNINGS=1 CHROMIUM_PATH=/usr/bin/chromium UV_THREADPOOL_SIZE=16
WORKDIR /app

# Video tools: ffmpeg (thumbnails, conversion, Live TV), rclone (cloud), heif-convert (iPhone photos),
# VAAPI drivers (Radeon / Intel graphics cards for video conversion), Chromium (runs games on the server for streamed play)
RUN apt-get update && apt-get install -y --no-install-recommends \
      ffmpeg rclone openssl libheif-examples mesa-va-drivers intel-media-va-driver ca-certificates \
      chromium fonts-dejavu-core libgl1-mesa-dri libegl1 libgbm1 mesa-vulkan-drivers \
 && rm -rf /var/lib/apt/lists/*

# Server dependencies + EmulatorJS and every core (offline)
COPY server/package.json ./server/package.json
COPY server/scripts ./server/scripts
RUN cd server && npm install --omit=dev --no-audit --no-fund \
 && sh scripts/install-cores.sh /app/server /app/ejs \
 && rm -rf node_modules/@emulatorjs

COPY server ./server
COPY web ./web
COPY VERSION BUILD ./

EXPOSE 8484
VOLUME ["/data"]
CMD ["node", "server/src/index.js"]
