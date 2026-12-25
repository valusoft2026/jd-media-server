#!/bin/bash
# 6,000 channels in the guide, in the TV app
pip install -q websocket-client --break-system-packages
O=/tmp/out; mkdir -p $O; P=com.valusoft.jdmediaserver
key(){ adb shell input keyevent "$@"; }; pic(){ adb exec-out screencap -p > $O/$1.png; }
js(){ python3 clients/android/test/js.py "$1" | cut -c1-300; }
python3 - <<'X'
import sqlite3,time
d=sqlite3.connect('/tmp/jdt/data/jd.db',timeout=20);c=d.execute("select source_id,url from tv_channels where id=1").fetchone()
now=int(time.time()*1000);b=now-now%1800000-3600000
d.executemany("insert into tv_channels(source_id,name,grp,url,number,tvg_id) values(?,?,?,?,?,?)",[(c[0],f'Big {i:04d}','Big',f'{c[1]}?x={i}',1000+i,f'b{i}') for i in range(6000)])
d.executemany("insert or replace into tv_epg(tvg_id,start,stop,title) values(?,?,?,?)",[(f'b{i}',b+k*1800000,b+(k+1)*1800000,f'Show {i}-{k}') for i in range(6000) for k in range(12)]);d.commit()
X
adb wait-for-device; adb root; sleep 3; adb wait-for-device
adb install -r /tmp/jd.apk; adb logcat -c; adb shell am start -W -n $P/.MainActivity; sleep 25
key DPAD_CENTER; sleep 10; key DPAD_CENTER; sleep 3; key DPAD_DOWN; sleep 1; key DPAD_CENTER; sleep 10
js "location.pathname.startsWith('/login')?fetch('/api/core/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({userId:1})}).then(()=>{location.href='/'}):'signed in'"; sleep 8
(
js "location.hash='#/tv'"; sleep 12; js "document.querySelector('#gCount').textContent+' / drawn '+document.querySelectorAll('#guide .grow2').length"; pic g0
A="(document.activeElement.closest('.grow2')||{dataset:{}}).dataset.i+' '+document.activeElement.textContent.slice(0,30)"
js "$A"; for i in $(seq 1 30); do key DPAD_DOWN; done; sleep 1; js "$A"; pic g1
js "document.querySelector('#guide').scrollTop=64*3000"; sleep 2; js "JDNav.focus([...document.querySelectorAll('#guide .grow2')].find(e=>e.dataset.i=='3003').querySelector('.gch'))"; sleep 1; key DPAD_DOWN; sleep 1; js "$A"; pic g2
key DPAD_CENTER; sleep 10; pic g3; for i in 1 2 3; do key DPAD_DOWN; sleep 4; done; pic g4; key BACK; sleep 4; js "$A"; pic g5
adb logcat -d | grep JDPlayer | grep -i "tune\|picture"
) > $O/guide.txt 2>&1; cat $O/guide.txt; true
