# Streamed consoles (Stage 0)

Separate Docker project (PlayStation 2, GameCube, Wii, Xbox 360, PlayStation 3) for consoles too heavy for a browser. JD's own container and compose file are not changed.

- `sudo ./setup.sh`  — finds JD's network, games folder and the Radeon VII, writes `.env`, starts `jd-pcsx2`
- `sudo ./verify.sh` — proves: broker private and reachable only from JD, secret enforced, stream gate on, Radeon + VA-API encoder present, PCSX2 renderer
- Remove completely: `sudo docker compose -p jd-streaming down` (add `-v` and delete `pcsx2-config/` to drop its settings too)

## Xbox 360 and PlayStation 3 (modern consoles)

Same design as the PS2: each runs in its own container on JD's private Docker network, with no published ports,
JD's stream password and a private broker that JD alone can call. Games are read from JD's games folder (read-only).

    sudo ./setup.sh x360 ps3        # builds and starts both (first build ~10 minutes each)
    sudo docker logs -f jd-xenia    # or jd-rpcs3

- **Xbox 360** uses Xenia Canary's newest Linux build. Linux support is experimental: many games won't start yet;
  Xbox Live Arcade titles do best. Games: `.iso`, `.xex`, `.zar` in a folder named like "Xbox 360".
- **PS3** uses RPCS3. It needs Sony's PS3 system software once: download `PS3UPDAT.PUP` from playstation.com and put it
  in `games/_JD/bios`. The first Play installs it (about 2 minutes). Games: disc folders (`<Game>/PS3_GAME/USRDIR/EBOOT.BIN`)
  or `.iso` in a folder named like "PS3".
- Both draw with Vulkan on the Radeon VII (shared with the PS2 container) and stream with its hardware encoder.

## GameCube and Wii

    sudo ./setup.sh gc              # Dolphin: downloads and starts it (a few minutes)
    sudo docker logs -f jd-dolphin

- Games: `.iso`, `.gcm`, `.gcz`, `.rvz`, `.wbfs`, `.ciso` in folders named like "GameCube" and "Wii". No BIOS needed.
- GameCube games get GameCube controllers. Wii games get a Wii Remote with Nunchuk made from an ordinary controller: right stick points,
  RB shakes the remote, LB shakes the Nunchuk. Games built around real motion are hard to play this way.
- Sharper or lighter picture: put `DOLPHIN_SCALE=6` (4K) or `DOLPHIN_SCALE=2` in `.env`, then run setup.sh again.

## Cheats

In a streamed game: hold Select + Start (or Back on a remote, Esc on a keyboard) → Cheats. The list is found online by the id on the disc and saved
with the game. PS2 cheats switch on while you play; on the other consoles choose "Restart with cheats".
Containers built before 0.29.0 need `sudo ./setup.sh` once more to learn about cheats.
