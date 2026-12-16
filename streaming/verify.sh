#!/usr/bin/env bash
# Stage 0 · Milestone 1 — prove the pieces work: broker private + reachable from JD, Radeon used, VA-API encoder present.
cd "$(dirname "$0")"; . ./.env
ok(){ printf '  \e[32mOK\e[0m   %s\n' "$1"; }; bad(){ printf '  \e[31mFAIL\e[0m %s\n' "$1"; }
echo "1. Broker answers JD on the private network:"
H=$(docker exec jd-media-center node -e "fetch('http://jd-pcsx2:8000/health').then(r=>r.text()).then(t=>console.log(t)).catch(e=>console.log('ERR',e.message))")
[[ "$H" == *ok* ]] && ok "jd-pcsx2:8000/health → $H" || bad "broker not reachable from JD ($H)"
echo "2. Broker refuses calls without the secret:"
S=$(docker exec jd-media-center node -e "fetch('http://jd-pcsx2:8000/status').then(r=>console.log(r.status))")
[ "$S" = 403 ] && ok "no secret → 403" || bad "no secret → $S (should be 403)"
echo "3. Nothing published to the outside:"
P=$(docker port jd-pcsx2 2>/dev/null); [ -z "$P" ] && ok "no host ports" || bad "published: $P"
echo "4. Stream gate is on:"
docker logs jd-pcsx2 2>&1 | grep -i -m2 -E "stream gate|stream_gate" | sed 's/^/     /'
echo "5. Radeon VII visible inside the container ($DRINODE):"
docker exec jd-pcsx2 ls -l "$DRINODE" >/dev/null 2>&1 && ok "$DRINODE present" || bad "$DRINODE missing"
echo "6. VA-API hardware encoder on that card (H.264 encode entry points):"
docker exec jd-pcsx2 sh -c "command -v vainfo >/dev/null || (apt-get update -qq >/dev/null && apt-get install -y -qq vainfo >/dev/null 2>&1); vainfo --display drm --device $DRINODE 2>&1" | grep -E "Driver version|VAProfileH264.*EncSlice|VAProfileHEVC.*EncSlice" | sed 's/^/     /'
echo "7. Broker and PCSX2 startup:"
docker logs jd-pcsx2 2>&1 | grep -E "\[broker\]" | tail -6 | sed 's/^/     /'
echo "8. PCSX2 renderer (should name the Radeon, not llvmpipe):"
docker exec jd-pcsx2 sh -c "grep -i -E 'vulkan|renderer|adapter|radeon|llvmpipe' /config/pcsx2-qt.log 2>/dev/null | tail -5" | sed 's/^/     /'
echo "9. Stream encoder chosen by Selkies:"
docker logs jd-pcsx2 2>&1 | grep -i -E "vaapi|encoder|va-api|x264|nvh264|vah264" | tail -5 | sed 's/^/     /'
