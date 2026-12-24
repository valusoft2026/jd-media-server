#!/bin/bash
# Watching a recording that is still running, in the TV app's own player
pip install -q websocket-client --break-system-packages
O=/tmp/out; mkdir -p $O; P=com.valusoft.jdmediaserver
key(){ adb shell input keyevent "$@"; }; pic(){ adb exec-out screencap -p > $O/$1.png; }
js(){ python3 clients/android/test/js.py "$1"; }
adb wait-for-device; adb root; sleep 3; adb wait-for-device
adb install -r /tmp/jd.apk; adb logcat -c; adb shell am start -W -n $P/.MainActivity; sleep 25
key DPAD_CENTER; sleep 10; key DPAD_CENTER; sleep 3; key DPAD_DOWN; sleep 1; key DPAD_CENTER; sleep 10
js "location.pathname.startsWith('/login')?fetch('/api/core/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({userId:1})}).then(()=>{location.href='/'}):'signed in'"; sleep 8
(
js "fetch('/api/dvr/now',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({channelId:1,until:20})}).then(r=>r.text()).then(t=>window.RR=t);1"; sleep 100; js "RR"
js "location.hash='#/tv/recordings'"; sleep 8; pic r0
js "document.querySelector('[data-watch][data-at=\"0\"]').click()"; sleep 12; pic r1
for i in 1 2 3; do key DPAD_RIGHT; sleep .2; done; sleep 6; pic r2
key BACK; sleep 4; pic r3; js "location.hash"
js "document.querySelector('[data-watch][data-at=live]').click()"; sleep 12; pic r4; sleep 40; pic r5; key BACK; sleep 3
adb logcat -d | grep JDPlayer
) > $O/rec.txt 2>&1; cat $O/rec.txt; true
