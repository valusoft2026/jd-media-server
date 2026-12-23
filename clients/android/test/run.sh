#!/bin/bash
# Installs the app on an Android TV emulator, plays games in the native emulator, a video and a live channel, and takes pictures.
pip install -q websocket-client --break-system-packages
O=/tmp/out; mkdir -p $O; P=com.valusoft.jdmediaserver
key(){ adb shell input keyevent "$@"; }; pic(){ adb exec-out screencap -p > $O/$1.png; }
adb wait-for-device; adb root; sleep 3; adb wait-for-device
adb install -r /tmp/jd.apk
adb logcat -c; adb shell am start -W -n $P/.MainActivity; sleep 25; pic 01-connect
key DPAD_CENTER; sleep 10; pic 02-profiles; key DPAD_CENTER; sleep 3; key DPAD_DOWN; sleep 1; key DPAD_CENTER; sleep 10
js(){ python3 clients/android/test/js.py "$1"; }
js "location.pathname.startsWith('/login')?fetch('/api/core/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({userId:1})}).then(()=>{location.href='/'}):'signed in'"; sleep 8
js "location.hash='#/system/nes'"; sleep 6; pic 10-games
js "location.href='/play/1'"; sleep 12; pic 11-nes
for k in DPAD_DOWN DPAD_DOWN DPAD_DOWN; do key $k; sleep 1; done; pic 12-nes-moved; key DPAD_CENTER; sleep 3; pic 13-nes-pressed
key BACK; sleep 2; pic 14-menu; key DPAD_DOWN; sleep 1; key DPAD_CENTER; sleep 3; pic 15-saved; ls -la /tmp/jdt/data/saves/*/* > $O/saves.txt
key BACK; sleep 1; for i in 1 2 3 4; do key DPAD_DOWN; sleep 1; done; key DPAD_CENTER; sleep 6; pic 16-back-on-page
js "location.href='/play/1?resume=1'"; sleep 10; pic 17-resumed; sleep 25; key BACK; sleep 1; key DPAD_UP; for i in 1 2 3 4 5; do key DPAD_DOWN; done; sleep 1; key DPAD_CENTER; sleep 5
N=20; for g in snes:hello.sfc gb:cpu.gb gba:gfx.gba n64:hello.z64 psx:hello.exe; do s=${g%%:*}; f=${g##*:}
  js "JDNative.playGame(JSON.stringify({id:90$N,title:'Test $s',system:'$s',systemName:'$s',rom:'http://10.0.2.2:9191/r/$f',romName:'$f'}))"; sleep 14; pic $N-$s; key BACK; sleep 2; key DPAD_UP; for i in 1 2 3 4 5; do key DPAD_DOWN; done; sleep 1; key DPAD_CENTER; sleep 5; N=$((N+1))
done; pic 29-page
js "JDNative.playGame(JSON.stringify({id:999,title:'Broken',system:'snes',systemName:'SNES',rom:'http://10.0.2.2:9191/r/none.sfc',romName:'none.sfc'}))"; sleep 8; pic 30-broken-falls-back
js "location.href='/'"; sleep 8
# DVR: record until I stop it, then until the show is over, then stop, then watch the recording
js "location.hash='#/tv'"; sleep 6; js "JDMedia.nativeLive(1)"; sleep 9; pic 60-live; key DPAD_CENTER; sleep 1; pic 61-bar; key DPAD_CENTER; sleep 2; pic 62-ask
key DPAD_DOWN; key DPAD_CENTER; sleep 4; pic 63-recording; sleep 14; key DPAD_CENTER; sleep 2; key DPAD_CENTER; sleep 2; pic 64-ask-again; key DPAD_DOWN; key DPAD_CENTER; sleep 4; pic 65-until-over
sleep 8; key DPAD_CENTER; sleep 2; key DPAD_CENTER; sleep 2; key DPAD_CENTER; sleep 5; pic 66-stopped; key DPAD_DOWN; sleep 6; pic 67-next-channel; key BACK; sleep 1; key BACK; sleep 4
js "location.hash='#/tv/recordings'"; sleep 5; pic 68-list; js "document.querySelector('[data-play]').click()"; sleep 8; pic 69-play-recording; key BACK; sleep 1; key BACK; sleep 3
js "location.href='/'"; sleep 8; js "JDMedia.play(PLAYID['a-h264'])"; sleep 12; pic 40-video; key BACK; sleep 1; key BACK; sleep 3
js "location.href='/play/1'"; sleep 12; key HOME; sleep 6; pic 50-homekey; adb shell "ps -A | grep jdmedia" > $O/pid-after-home.txt; ls -la /tmp/jdt/data/saves/*/* >> $O/saves.txt
adb logcat -d > $O/logcat-all.txt; grep -E 'JDGame|JDPlayer|AndroidRuntime|libretro|DEBUG  ' $O/logcat-all.txt > $O/logcat.txt
grep -E 'JDGame|FATAL|signal' $O/logcat.txt; true
