#!/bin/bash
# Cheats in the TV app's own game player, OK held down, and a controller whose release got lost
pip install -q websocket-client --break-system-packages
O=/tmp/out; mkdir -p $O; P=com.valusoft.jdmediaserver
key(){ adb shell input keyevent "$@"; }; pic(){ adb exec-out screencap -p > $O/$1.png; }
js(){ python3 clients/android/test/js.py "$1"; }
db(){ python3 -c "import sqlite3,sys;d=sqlite3.connect('/tmp/jdt/data/jd.db',timeout=20);print(d.execute(sys.argv[1]).fetchall());d.commit()" "$1"; }
db "update games set canon='Contra (USA)' where id=1"
adb wait-for-device; adb root; sleep 3; adb wait-for-device
adb install -r /tmp/jd.apk; adb logcat -c; adb shell am start -W -n $P/.MainActivity; sleep 25
key DPAD_CENTER; sleep 10; key DPAD_CENTER; sleep 3; key DPAD_DOWN; sleep 1; key DPAD_CENTER; sleep 10
js "location.pathname.startsWith('/login')?fetch('/api/core/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({userId:1})}).then(()=>{location.href='/'}):'signed in'"; sleep 8
(
echo "== OK held down on a page"; js "location.hash='#/settings'"; sleep 5; js "window.K=0;document.addEventListener('click',()=>K++,true);1"
adb shell input keyevent --longpress DPAD_CENTER; sleep 2; js "K"
echo "== native game"; js "JDMedia.nativeGame(1,false)"; sleep 25; pic n0
key BACK; sleep 2; pic n1; key DPAD_DOWN; key DPAD_DOWN; key DPAD_DOWN; sleep 1; key DPAD_CENTER; sleep 12; pic n2
key DPAD_CENTER; sleep 1; key DPAD_DOWN; key DPAD_CENTER; sleep 2; pic n3
db "select * from user_cheats"
key DPAD_RIGHT; sleep 1; pic n4; key DPAD_CENTER; sleep 4; pic n5
key BACK; sleep 1; key DPAD_DOWN; key DPAD_DOWN; key DPAD_DOWN; key DPAD_CENTER; sleep 2; key DPAD_RIGHT; key DPAD_RIGHT; key DPAD_CENTER; sleep 4; pic n6
key BACK; sleep 1; for i in 1 2 3 4 5 6; do key DPAD_DOWN; done; key DPAD_CENTER; sleep 6; js "location.href"
echo "== second time: cheats come back on"; adb logcat -d | grep -c 'cheats on'; js "JDMedia.nativeGame(1,false)"; sleep 15; pic n7
adb logcat -d | grep -E 'JDGame' 
curl -s http://localhost:8484/api/arcade/cheats/1 | head -c 100; ls -R /tmp/jdt/games/_JD/cheats
) > $O/cheats.txt 2>&1; cat $O/cheats.txt
adb logcat -d | grep -E 'AndroidRuntime|JDGame|FATAL' > $O/logcat.txt; true
