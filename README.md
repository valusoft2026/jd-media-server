# JD Media Server — 0.15.4

Free and open source (GPL-3.0). One hub for every TV in the house: retro games with online play, your movies, shows and home videos, Live TV, streaming-service shortcuts and photos.
Runs in Docker on your server, plays in any browser, works with no internet. See `ARCHITECTURE.md`.

## Install (Linux server with Docker)

```sh
git clone https://github.com/valusoft2026/jd-media-server.git && cd jd-media-server && sudo sh install.sh /path/to/games
```

`/path/to/games` becomes the **master games folder**. Open `http://<server-ip>:8484` and sign in as **admin / admin** (you'll be asked to change it).
The first build needs internet (downloads Node and the emulator cores). After that the hub never needs it.

## Update

```sh
cd jd-media-server && git pull && sudo docker compose up -d --build
```

Or download a release zip from [Releases](https://github.com/valusoft2026/jd-media-server/releases) and unzip it over your install folder, then `sudo docker compose up -d --build`.
Your `.env`, database (`data/`) and everything in the games folder are never touched by updates.

## Apps

Every app connects to your JD server (it finds it on your home network, or you type its address) and opens it full screen. Download them from [Releases](https://github.com/valusoft2026/jd-media-server/releases):

| Device | File |
|---|---|
| Mac (Apple Silicon) | `JD-Media-Server-App-<ver>-arm64.dmg` — signed and notarized |
| Windows | `JD-Media-Server-App-<ver>-x64.exe` — signed installer |
| Fire TV / Android TV / Android | `JD-Media-Server-App-<ver>.apk` — sideload (Fire TV: Downloader app) |
| Anything with a browser | just open `http://<server-ip>:8484` |

Building them yourself: see `clients/README.md`.

**Once, after updating to 0.3.0** (installs the Pi-image helper and gives JD your graphics card for video conversion):

```sh
sudo sh jd-host-setup.sh
```

## Adding games

* The master folder has one folder per system (`Nintendo NES`, `Super Nintendo`, `Sega Genesis`, `PlayStation`…). **Drop ROMs or zips in — that's it.** JD notices within seconds, adds them and downloads the box art, screenshot, title screen, year, maker, genre and player count.
* Not sure of the system? Use `_Unsorted`, or drag files onto the web page.
* **Games kept elsewhere** (other drives, NAS): Settings → Games → *Add a location*, browse to the folder. JD links it into the right system folder — nothing is copied.
* **Raspberry Pi gaming images** (RetroPie / Batocera / Recalbox `.img` / `.iso`): Settings → Games → *Add a Pi image*. JD opens it read-only and either plays the games from inside it or copies them out.
* **Pi images / EmulationStation folders:** names, descriptions, years, genres, players and the box art / screenshots already inside (gamelist.xml + downloaded media) and any BIOS files inside are used first, offline; the internet fills the gaps.
* The same game in several places (two images, a copy and the original) shows once.
* **Cheats:** Pause → Cheats while you play (or the Cheats button on a game's page) finds every cheat for that game online, saves the list with the game so it works offline afterwards, and remembers which ones you turned on, or the host's Cheats button online (switches on for everyone at the same frame). Codes come from the libretro cheat database; add your own Game Genie / Action Replay / GameShark codes too.
* Arcade (FBNeo/MAME) zips go in the `Arcade (FBNeo)` or `Arcade (MAME 2003+)` folder.
* Art, game info, saves and BIOS files live in the master folder's `_JD` folder. BIOS files: `5200.rom`, `disksys.rom`, `lynxboot.img`, `bios_CD_U.bin`, `panafz10.bin`, `pcfx.rom`; optional `scph5501.bin` (PS1), `saturn_bios.bin`.

## People

Settings → Users: everyone gets their own favorites, saves and lobby. At home, TVs show a "Who's playing?" picker (no password); from outside, people sign in with their password.

## Playing online

* Every person has a permanent lobby: `https://<your subdomain>/lobby/<username>` (Play Online on the home menu). Make more, rename the link, add a password.
* Friends open the link (no account), enter the lobby password and confirm they own the games.
* They see your screen as you browse by console, player count or search. Pick a game and it downloads to everyone automatically (removed when they leave); press **Start** when everyone shows *Ready*.
* Everyone picks their own player number (P1 too) — taking someone's seat asks them first; the host can move anyone. Arcade games: **Insert coin** button, and Start can insert a coin automatically.
* Any number of people can join and watch live. **Take turns**: watchers line up (#1, #2…); after each game the next in line play — or *P1 stays* (winner stays). Untick “I want a turn” to just watch.
* Everyone runs the game; only button presses travel, so ordinary internet is fine. Very distant players add a little input delay.
* **Voice chat** is built into every lobby (Join voice — needs the https subdomain). Or pick **Discord**: each lobby can show your Discord voice channel, and the player list shows who's on which.
* **Discord announcements** (Settings → Games → Discord): lobby opened, game started, LAN party, watch party — with a Join link.
* **LAN parties** (PS2, PS3, Xbox, Xbox 360, GameCube, Wii, Dreamcast): the host picks the game in the lobby, everyone gets the game (if shared) and the connection steps for their emulator. JD runs a relay for xemu (UDP 8485–8489 — forward those on your router for players outside the house); PS3 uses RPCN, GameCube/Wii use Dolphin's host code, system-link games use XLink Kai. The Windows/Mac JD app will do all of it automatically.

* **Where games run** (host tools): *Auto* picks for the devices in the party — if anyone is on a TV box, phone, older computer or a browser without 3D graphics, the server runs the game and streams it to everyone (same picture for all, about 30–60 ms of added delay at home); if every device is fast, each one runs the game itself (no delay). You can also force *Each device* or *Server*.
* The lobby picker browses like the library: console cover flow, shelves by players and kind, search in one console or all.

## Navigation (0.6)
* **Side spine** (default): a slim strip of icons on the left. Hover, click, or press Left on a remote and it opens into labels; the section you pick opens its own list underneath (a movie library's genres, a home-video library's folders, Arcade's systems…). Every library you add gets its own entry automatically.
* **Classic**: the big word menu on Home and tabs at the top of Media. Pick per screen in Settings → General → Navigation.
* On phones the spine becomes a bottom bar.

## Movies & TV, Live TV, Streaming, Photos

* Settings → Videos: make libraries (Movies, TV shows, Home videos, Other) and add folders — **leave in place** or **copy** to the server. Paste a free TMDB key for posters, cast and plots (local `.nfo` / `poster.jpg` are used first). Tag folders or titles (“home videos”, “action movies”…).
* Folders with both photos and videos: Photos only shows the pictures, Videos only the videos. New files are picked up within seconds.
* MP4s stream as they are; other files are converted while you watch (on the graphics card after `jd-host-setup.sh`).
* Settings → Live TV: add free channel lists (Free-TV, iptv-org, Pluto…) or your own M3U + guide. The guide shows in each screen's time zone.
* Streaming: tiles for the services you have, trending / coming soon, “where to watch”, watchlist. The service opens on the device (sign in once per TV).
* Photos: timeline with year scrubber, memories, albums, folders, slideshows. Optional Immich. Cloud: Google Drive, Box, Dropbox, OneDrive (Settings → Videos or Photos → Cloud accounts).
* **Watch together:** on any video page (and *Show together* in photos) — everyone stays on the same moment.
* Themes: Settings → General — Today, 2010s Flat, 2000s Glossy, ’90s Saturday Morning, ’80s Neon Arcade.

## Subdomain

`apache-subdomain.conf` has the reverse-proxy setup (incl. WebSockets for lobbies) and the certbot command. PSP and DOS need HTTPS, so they run through the subdomain.

## Controllers

Menus: D-pad/arrows move, A select, B back, Y favorite, LB/RB switch system, Start play.
In a game: **Esc** (keyboard) or **hold Select + Start** / the Guide button (controller) opens the pause menu: resume, save & back to the game, to the system's games, or Home. In menus, **Select + Start**, the Guide button or the Home key goes Home. Saves are per person and follow you to every TV.
Arcade games are free play: Start drops a coin in first.

## Credits

Emulation: [EmulatorJS](https://github.com/EmulatorJS/EmulatorJS) (GPL-3.0) with libretro cores. Art and game info: libretro-database and libretro-thumbnails. Video: FFmpeg, hls.js. Cloud: rclone. Photos: sharp, exifr. Movie info: TMDB (this product uses the TMDB API but is not endorsed or certified by TMDB); where-to-watch data by JustWatch. Fonts: Inter, Space Grotesk, Press Start 2P, VT323, Bungee, Exo 2, Montserrat (SIL OFL).
