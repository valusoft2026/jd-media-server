#!/bin/bash
# Installs the app on an Android TV emulator, plays every sample and a live channel, and takes pictures.
pip install -q websocket-client --break-system-packages
O=/tmp/out; mkdir -p $O; P=com.valusoft.jdmediaserver
key(){ adb shell input keyevent "$@"; }; pic(){ adb exec-out screencap -p > $O/$1.png; }
adb wait-for-device; adb root; sleep 3; adb wait-for-device
adb install -r /tmp/jd.apk
adb logcat -c; adb shell am start -W -n $P/.MainActivity; sleep 25; pic 01-connect
key DPAD_CENTER; sleep 10; pic 02-profiles; key DPAD_CENTER; sleep 3; key DPAD_DOWN; sleep 1; key DPAD_CENTER; sleep 10; pic 03-home
js(){ python3 clients/android/test/js.py "$1"; }
js "navigator.userAgent+' '+innerWidth+'x'+innerHeight+' dpr'+devicePixelRatio+' '+document.documentElement.className" | tee $O/page.txt
js "location.pathname.startsWith('/login')?fetch('/api/core/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({userId:1})}).then(()=>{location.href='/'}):'signed in'"; sleep 8
js "location.hash='#/videos/lib/1/f/'"; sleep 5; pic 04-folders; for k in LEFT LEFT DOWN; do key DPAD_$k; sleep 1; done; pic 05-menu; key BACK; sleep 1; pic 06-menu-closed
N=10
for f in a-h264 b-hevc10-ac3 c-oldcam d-camcorder e-prores; do
  js "JDMedia.play(PLAYID['$f'])"; sleep 14; pic $N-$f-a; sleep 1; pic $N-$f-b; key DPAD_RIGHT; sleep 5; pic $N-$f-seek; key BACK; sleep 1; key BACK; sleep 3; pic $N-$f-back; N=$((N+1))
done
js "location.hash='#/tv'"; sleep 6; pic 20-guide; key DPAD_DOWN; sleep 1; key DPAD_CENTER; sleep 10; pic 21-live; key DPAD_DOWN; sleep 8; pic 22-live-next; key BACK; sleep 1; key BACK; sleep 3; pic 23-guide-back
js "JDMedia.play(PLAYID['a-h264'])"; sleep 8; key HOME; sleep 5; pic 30-homekey; adb shell pidof $P > $O/pid-after-home.txt; adb shell am start -W -n $P/.MainActivity; sleep 15; pic 31-reopened; adb shell dumpsys activity activities | grep -E 'jdmedia' | head -5 > $O/after.txt
adb logcat -d -s JDPlayer:V AndroidRuntime:E chromium:W ActivityManager:W > $O/logcat.txt
grep -E 'track|load stage|picture|tune|convert|sound but|FATAL' $O/logcat.txt; true
