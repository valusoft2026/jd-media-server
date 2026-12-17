# Streamed consoles (Stage 0)

Separate Docker project for consoles too heavy for a browser. JD's own container and compose file are not changed.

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
