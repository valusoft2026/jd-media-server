#!/bin/bash
# A throwaway JD server with awkward sample videos and one live channel, for the emulator test.
set -e
T=/tmp/jdt; mkdir -p $T/{data,games,v/Family,hls}; F="ffmpeg -v error -y"
S="-f lavfi -i testsrc2=s=1280x720:r=30:d=60 -f lavfi -i sine=f=440:d=60"
$F $S -c:v libx264 -preset ultrafast -pix_fmt yuv420p -c:a aac $T/v/a-h264.mp4
$F $S -c:v libx265 -preset ultrafast -pix_fmt yuv420p10le -c:a ac3 $T/v/b-hevc10-ac3.mkv 2>/dev/null
$F $S -c:v mpeg4 -c:a mp3 $T/v/c-oldcam.avi
$F $S -c:v mpeg2video -b:v 4M -c:a mp2 $T/v/d-camcorder.mpg
$F $S -c:v prores_ks -c:a pcm_s16le $T/v/e-prores.mov
for i in 1 2 3 4 5 6 7 8; do $F -f lavfi -i "gradients=s=640x360:d=3:seed=$i" -c:v libx264 -preset ultrafast -pix_fmt yuv420p $T/v/Family/clip$i.mp4; done
nohup ffmpeg -v error -y -re -f lavfi -i testsrc2=s=640x360:r=25 -f lavfi -i sine -c:v libx264 -preset ultrafast -b:v 1500k -pix_fmt yuv420p -g 50 -c:a aac -f hls -hls_time 4 -hls_list_size 6 -hls_flags delete_segments $T/hls/live.m3u8 >/dev/null 2>&1 &
bash clients/android/test/roms.sh $T/hls/r; mkdir -p $T/games/nes; cp $T/hls/r/suite.nes "$T/games/nes/Test Suite.nes"
(cd $T/hls && nohup python3 -m http.server 9191 >/dev/null 2>&1 &)
(cd server && JD_DATA=$T/data MASTER_FOLDER=$T/games BROWSE_ROOTS=$T nohup node src/index.js > /tmp/jdserver.log 2>&1 &)
sleep 6; C="curl -s -b $T/c -c $T/c -H Content-Type:application/json"; B=http://localhost:8484
$C -d '{"username":"admin","password":"admin"}' $B/api/core/login
$C -d '{"name":"Home videos","kind":"home"}' $B/api/media/libraries; $C -d "{\"path\":\"$T/v\",\"mode\":\"link\"}" $B/api/media/libraries/1/sources
python3 - <<'P'
import sqlite3,time
d=sqlite3.connect('/tmp/jdt/data/jd.db',timeout=20);n=int(time.time()*1000)
d.execute("update users set must_change=0");d.execute("insert into tv_sources(id,name,url,enabled,updated_at) values(1,'Test','http://127.0.0.1:9191/none',1,?)",(n,))
for i in range(1,13):
    d.execute("insert into tv_channels(id,source_id,name,grp,url,tvg_id,number) values(?,1,?,?,?,?,?)",(i,f"Channel {i}","News",f"http://127.0.0.1:9191/live.m3u8?c={i}",f"t{i}",i))
    s=n-n%1800000
    for k in range(6): d.execute("insert into tv_epg(tvg_id,start,stop,title) values(?,?,?,?)",(f"t{i}",s+k*1800000,s+(k+1)*1800000,f"Program {k+1} on {i}"))
d.commit()
P
$C -X POST $B/api/arcade/scan; sleep 25; $C "$B/api/arcade/systems" | head -c 300; $C "$B/api/media/libraries" | head -c 400; ip=$(curl -sk -o /dev/null -w '%{http_code}' https://localhost:8443/api/core/profiles); echo " https $ip"
