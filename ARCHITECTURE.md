# JD Media Server — Framework

## The big picture

```
                ┌──────────────────────────── lserver (Docker) ───────────────────────────┐
                │  JD Hub  (one container, port 8484)                                      │
                │   ├─ core      : web server, login, settings, SQLite index, updater      │
                │   ├─ arcade    : ROM index, artwork, saves, emulator cores  ← BUILD 1    │
                │   ├─ watch     : streaming search, up next, coming soon, watchlist       │
                │   ├─ music     : jukebox, accounts, local files                          │
                │   ├─ photos    : iCloud / Google / local libraries                       │
                │   ├─ library   : ripped movies & shows, metadata, transcoding            │
                │   └─ party     : watch-party relay (sync + WebRTC signalling)            │
                └──────────────────────────────────────────────────────────────────────────┘
                     ▲ LAN  http://lserver:8484           ▲ optional  https://jd.<your domain>
        ┌────────────┴──────────┬──────────────────────┬──┴──────────────────┐
   Pi 5 at each TV       Any browser        Mac + Windows apps     Fire TV / Android     Apple TV
   (Chromium kiosk,      (desktop, tablet)  (connector + native    (sideloaded APK)      (native tvOS
    later native player)                     emulators)                                    app)
```

* **One hub, many screens.** Everything (index, artwork, saves, settings) lives on the hub.
  Every TV is a thin client, so a save made in the living room resumes in the basement.
* **Works with no internet.** All emulator cores, fonts and icons are baked into the image.
  Internet is only used if you turn on "Allow internet" (artwork download).
* **Modules.** Each section is a folder in `server/src/modules/<name>` with its own routes,
  tables and web view. Build 1 ships `core` + `arcade`. Later builds add one module at a time.

## Arcade module (build 1)

| Piece | How |
|---|---|
| Emulators | EmulatorJS (GPL-3) running libretro cores as WebAssembly in the browser. Cores are installed from npm at image build time, so play is fully offline. |
| Systems in the browser | Atari 2600/5200/7800/Lynx/Jaguar, NES/FDS, SNES, N64, Game Boy/Color/Advance, DS, Virtual Boy, Master System, Genesis, Sega CD, 32X, Game Gear, Saturn, TurboGrafx/PC Engine, PC-FX, Neo Geo Pocket, WonderSwan, ColecoVision, 3DO, PlayStation, PSP, Arcade (FBNeo + MAME 2003+), C64, Amiga, DOS |
| Native-player systems | PS2 (PCSX2), GameCube/Wii (Dolphin), Dreamcast (Flycast), PS3 (RPCS3), PS4 (shadPS4). These can't run in a browser. They are indexed and shown now; the native JD Player (Pi 5 / PC) launches them in a later build. PS3/PS4 need a strong x86 PC — no Pi can run them. |
| ROMs anywhere | Any number of folders (local disk, RAID, NAS mount). Mounted read-only into the container and scanned. Nothing is moved or copied. |
| Drop in | Drag files onto the page (or copy into `data/inbox`). They're detected, sorted and indexed in seconds. |
| Detection | Folder name → file extension → zip contents → disc header (PS1/PS2/PSP/Saturn/Sega CD/GameCube/Wii). cue/bin and multi-disc games are grouped into one entry. |
| Artwork | Same-name image beside the ROM, a `media/` / `boxart/` folder, or `data/artwork/<system>/`. Otherwise a generated cover. Optional one-click download from the libretro thumbnail library when internet is allowed. |
| Multiplayer | Up to 4 controllers per TV (P1–P4). **Online:** permanent password-lockable lobbies per user (`/lobby/<name>`); host is P1, guests P2–P4; the chosen ROM downloads to every player and they run in lockstep (only button presses travel, frame-stamped; screens compare fingerprints every 10 s and the host re-syncs if one drifts). Arcade games get Insert Coin + auto-coin. |
| Saves | Leaving a game saves its state to the hub automatically. "Resume" on any TV picks it up. |
| Navigation | Mouse, keyboard or controller (D-pad, A select, B back, Y favorite, LB/RB switch system). Hold Select + Start in a game to quit. |

## Stack

* Node 22 (built-in `node:sqlite`, only dependency: Express)
* Plain HTML/CSS/JS front end (no build step) — Lab Dark / Lab Light / Follow System themes
* Docker + docker compose; data in `./data` (database, inbox, saves, artwork, BIOS)

## Roadmap

1. **0.1.x Arcade** · **0.2.x** users, master games folder + linked locations, auto art/info, store shelves, online lobbies (this build)
2. 0.2.x JD Player — connector apps for Pi 5, Mac (Apple Silicon) and Windows: connect to the hub, full-screen TV mode, native emulators for PS2/GC/Wii/DC (and PS3/PS4 on a strong PC), HDMI-CEC remote on the Pi
3. 0.3.0 Movies & TV, Live TV, Streaming, Photos, cloud, Immich, watch together, cheats, Pi images, duplicates, voice chat, era themes ✓
3b. 0.4.x JD Player apps: Pi image (kiosk + mpv/RetroArch), Fire TV APK, Mac/Windows (native PCSX2/RPCS3/Dolphin, streamed online play)
4. 0.4.x Music jukebox · 0.5.x Photos · 0.6.x Watch (streaming search, watchlist, trailers)
5. 0.7.x Watch Party · Fire TV APK · Apple TV app

## Server play (0.12.0)
- `server/src/modules/party/srv.js` launches headless Chromium (puppeteer-core, `CHROMIUM_PATH`) and opens `/srvplay?t=<token>` (localhost only, no proxy header).
- `web/js/srvhost.js` runs EmulatorJS there, encodes each emulator frame with WebCodecs (H.264 baseline, VP8 fallback) in two sizes (960×720 5 Mb/s, 640×480 1.5 Mb/s; only sizes someone watches are encoded), taps audio as 16-bit PCM, and talks to the hub over `/ws/srvhost`.
- The hub relays binary frames to lobby members over their lobby WebSocket (`[kind][tier][key][..][ts f64] + data`); a viewer that backs up (>1.5 MB queued) skips to the next keyframe and drops to the small size.
- `web/js/srvview.js` decodes with VideoDecoder onto a canvas, schedules audio ~40 ms ahead, sends keyboard/gamepad as `{type:'si', i, v}` (retropad indexes, same defaults as EmulatorJS).
- Where games run: host setting Auto / Each device / Server. Auto streams from the server when any seated player's device is weak (TV box, phone, no WebGL 2, <4 cores, <4 GB) or the system is heavy (PS1, N64, DS, PSP, Saturn…) and a device isn't fast; otherwise lockstep on each device.
- Docker: `chromium` in the image, `shm_size: 1gb`. `JD_SERVER_GL=gpu` tries the Radeon via Vulkan instead of SwiftShader.
