# Streamed consoles (Stage 0)

Separate Docker project for consoles too heavy for a browser. JD's own container and compose file are not changed.

- `sudo ./setup.sh`  — finds JD's network, games folder and the Radeon VII, writes `.env`, starts `jd-pcsx2`
- `sudo ./verify.sh` — proves: broker private and reachable only from JD, secret enforced, stream gate on, Radeon + VA-API encoder present, PCSX2 renderer
- Remove completely: `sudo docker compose -p jd-streaming down` (add `-v` and delete `pcsx2-config/` to drop its settings too)
