# JD's streamed-console container for modern systems (GameCube and Wii = Dolphin, Xbox 360 = Xenia Canary, PS3 = RPCS3).
# Same Selkies streaming desktop as the PS2 one (linuxserver's PCSX2 image is the base, so streaming, the
# virtual controllers and the Radeon encoder work the same way) with JD's small broker to start/stop games.
# Build with --build-arg EMU=xenia or EMU=rpcs3, or EMU=dolphin with BASE=lscr.io/linuxserver/dolphin:latest (Dolphin is already in that one).
ARG BASE=lscr.io/linuxserver/pcsx2:latest
FROM ${BASE}
ARG EMU=xenia
ARG EMU_URL=
ENV TITLE="JD Streaming" JD_EMU=${EMU}
RUN apt-get update && \
    apt-get install -y --no-install-recommends curl ca-certificates p7zip-full unzip xz-utils mesa-vulkan-drivers libvulkan1 libsdl2-2.0-0 python3 && \
    (apt-get install -y --no-install-recommends libgtk-3-0t64 || apt-get install -y --no-install-recommends libgtk-3-0) && \
    (apt-get install -y --no-install-recommends libc++1 libc++abi1 || true) && \
    rm -rf /var/lib/apt/lists/*
COPY install-emu.sh /tmp/install-emu.sh
RUN sh /tmp/install-emu.sh "$EMU" "$EMU_URL" && rm /tmp/install-emu.sh
COPY root/ /
# JD starts games through the broker, so the desktop opens with nothing running
RUN for f in /defaults/autostart /defaults/autostart_wayland; do [ -e "$f" ] && printf 'true\n' > "$f" || true; done; \
    chmod +x /etc/s6-overlay/s6-rc.d/svc-jdbroker/run
