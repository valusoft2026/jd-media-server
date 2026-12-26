#!/bin/bash
cd clients/ios-test; O=/tmp/out; exec > $O/ui.txt 2>&1 </dev/null
DEV=$(xcrun simctl list devices available -j | python3 -c "import json,sys;d=json.load(sys.stdin)['devices'];print(sorted([(k,x['udid']) for k,v in d.items() for x in v if 'iPad Air 11' in x['name'] and 'iOS' in k])[-1][1])"); echo $DEV
xcrun simctl boot $DEV; xcrun simctl bootstatus $DEV -b >/dev/null; echo booted; date
W=../../web; sed -i '' 's#<script src="/js/glfix.js"></script>#<script src="/js/tele.js"></script><script src="/js/glfix.js"></script>#' $W/play.html; cp tele.js $W/js/tele.js
cat > $W/go.html <<'H'
<!doctype html><meta name=viewport content="width=device-width"><body style="margin:0"><script>fetch('/api/core/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'admin',password:'admin'})}).then(()=>{const a=document.createElement('a');a.href='/play/'+location.search.slice(1);a.textContent='PLAY';a.style.cssText='position:fixed;inset:0;font-size:90px;background:#6cf;display:grid;place-items:center';document.body.append(a)})</script>
H
curl -sfL -o /tmp/xg.zip https://github.com/yonaskolb/XcodeGen/releases/latest/download/xcodegen.zip; unzip -q /tmp/xg.zip -d /tmp/xg; ls /tmp/xg; cd x; /tmp/xg/xcodegen/bin/xcodegen || exit 1; xcodebuild build-for-testing -project T.xcodeproj -scheme UI -destination "id=$DEV" -derivedDataPath /tmp/dd 2>&1 | tail -4; cd ..; date
go(){ python3 -u tele.py $DEV $1 > $O/$1.txt 2>&1 & P=$!; sleep 1; xcrun simctl terminate $DEV com.apple.mobilesafari; xcrun simctl openurl $DEV "http://localhost:8484/go.html?$2"; sleep 12; (cd x; xcodebuild test-without-building -project T.xcodeproj -scheme UI -destination "id=$DEV" -derivedDataPath /tmp/dd 2>&1 | grep -iE "error|passed|failed" | head -8); kill $P; date; }
go old $(cat /tmp/g_nes); cp audio-unlock.new.js $W/js/audio-unlock.js; sed -i '' 's#audio-unlock.js"#audio-unlock.js?2"#' $W/play.html; go new $(cat /tmp/g_nes); go snes $(cat /tmp/g_snes)
