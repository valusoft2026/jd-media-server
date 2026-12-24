#!/bin/bash
# Real (virtual USB) controllers on the emulator: does B reach a game in the web page, and does JD stay open?
pip install -q websocket-client --break-system-packages
O=/tmp/out; mkdir -p $O; P=com.valusoft.jdmediaserver
key(){ adb shell input keyevent "$@"; }; pic(){ adb exec-out screencap -p > $O/$1.png; }
js(){ python3 clients/android/test/js.py "$1"; }
adb wait-for-device; adb root; sleep 3; adb wait-for-device
adb install -r /tmp/jd.apk; adb logcat -c; adb shell am start -W -n $P/.MainActivity; sleep 25
key DPAD_CENTER; sleep 10; key DPAD_CENTER; sleep 3; key DPAD_DOWN; sleep 1; key DPAD_CENTER; sleep 10
js "location.pathname.startsWith('/login')?fetch('/api/core/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({userId:1})}).then(()=>{location.href='/'}):'signed in'"; sleep 8
# a controller: normal one with A,B,X,Y,Select,Start; and a retro one that has A but sends BACK for B
mk(){ # name keys
python3 - "$1" "$2" <<'P'
import json,sys
ab=[{"code":c,"info":{"value":0,"minimum":-1,"maximum":1,"fuzz":0,"flat":0,"resolution":0}} for c in (16,17)]+[{"code":c,"info":{"value":0,"minimum":-32768,"maximum":32767,"fuzz":0,"flat":0,"resolution":0}} for c in (0,1)]
print(json.dumps({"id":1,"command":"register","name":sys.argv[1],"vid":0x1234,"pid":0x5678+len(sys.argv[1]),"bus":"usb","configuration":[{"type":100,"data":[1,3]},{"type":101,"data":json.loads(sys.argv[2])},{"type":103,"data":[0,1,16,17]}],"abs_info":ab}))
P
}
ev(){ echo '{"id":1,"command":"inject","events":[1,'$1','$2',0,0,0]}'; }
hold(){ # press for 2 s, while the page is asked what it sees
  js "window.__seen=[];clearInterval(window.__t);window.__t=setInterval(()=>{const f=[...navigator.getGamepads()].filter(Boolean);f.forEach(p=>p.buttons.forEach((b,i)=>{if(b.pressed&&!__seen.includes(i))__seen.push(i)}))},30);1"; }
up(){ adb shell "pidof $P >/dev/null && dumpsys activity activities | grep -m1 -E 'ResumedActivity' "; }
(
for dev in "Pad normal|[304,305,307,308,310,311,314,315]|305" "Retro pad back|[304,307,308,314,315,158]|158"; do
  IFS='|' read n keys b <<<"$dev"; echo "=== $n"
  rm -f /tmp/ff; mkfifo /tmp/ff; exec 9<>/tmp/ff; (timeout 200 adb shell uinput - < /tmp/ff > /tmp/uinput.log 2>&1 9>&- &)
  mk "$n" "$keys" >&9; sleep 4; adb shell dumpsys input | grep -A6 "$n" | head -8
  for path in "/play/1?web=1" "/lobby/admin?game=1&solo=1"; do
    js "location.href='$path'"; sleep 22; js "(()=>{const a=document.querySelector('#jAgree');if(a&&!document.querySelector('#join').hidden){a.checked=true;document.querySelector('#joinForm').requestSubmit()}})()"; sleep 12
    ev 304 1 >&9; sleep 0.3; ev 304 0 >&9; sleep 1; hold
    ev $b 1 >&9; sleep 1.5; ev $b 0 >&9; sleep .5; ev $b 1 >&9; sleep 0.3; ev $b 0 >&9; sleep 0.4; ev $b 1 >&9; sleep 0.3; ev $b 0 >&9; sleep 1
    echo "$path saw buttons:"; js "JSON.stringify([__seen,location.pathname,!!document.querySelector('#modal')||!!document.querySelector('.pmenu:not([hidden])')])"; up; pic "pad-${n// /_}-$(echo $path|cut -c2-5)"
    key BACK; sleep 2; echo "remote Back opens the menu:"; js "JSON.stringify([location.pathname,!!document.querySelector('#modal')||!!document.querySelector('.pmenu:not([hidden])')])"; up; pic "back-${n// /_}-$(echo $path|cut -c2-5)"
    js "location.href='/'"; sleep 8
  done
  exec 9>&-; sleep 2; cat /tmp/uinput.log | head -5
done
echo "=== Home: Back twice still closes"; key BACK; sleep 1; up; key BACK; sleep 3; up || echo closed
adb shell am start -W -n $P/.MainActivity; sleep 15
echo "=== 3D in the app"; js "localStorage.setItem('jd.3dv','on');localStorage.setItem('jd.3d','on');localStorage.setItem('jd.3dforce','1');location.hash='#/videos/home';location.reload()"; sleep 20; js "JSON.stringify([!!document.querySelector('.stage3d'),localStorage['jd.3dv'],window.JD3D&&JD3D.live&&JD3D.live.info()])"; pic 3d-videos
js "location.hash='#/'"; sleep 10; pic 3d-home
) > $O/pad.txt 2>&1; cat $O/pad.txt
js "location.hash='#/settings/general'"; sleep 8; key DPAD_DOWN; key DPAD_DOWN; sleep 2; pic settings
adb logcat -d | grep -E 'AndroidRuntime|JDGame|FATAL' > $O/logcat.txt; true
