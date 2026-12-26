#!/bin/bash
O=/tmp/out; mkdir -p $O; T=/tmp/jdt; mkdir -p $T/{data,games/nes}
exec > $O/run.txt 2>&1 </dev/null
(cd server && npm install --omit=dev --no-audit --no-fund >/dev/null 2>&1; sh scripts/install-cores.sh $PWD $T/ejs | tail -3)
bash clients/ios-test/roms.sh $T/r; ls -la $T/r; cp $T/r/suite.nes "$T/games/nes/Test Suite.nes"; mkdir -p $T/games/snes; cp $T/r/hello.sfc "$T/games/snes/Hello World.sfc"
(cd server && JD_DATA=$T/data MASTER_FOLDER=$T/games BROWSE_ROOTS=$T EJS_DIR=$T/ejs nohup node src/index.js > /tmp/jdserver.log 2>&1 &)
sleep 8; C="curl -s -b $T/c -c $T/c -H Content-Type:application/json"; B=http://localhost:8484
$C -d '{"username":"admin","password":"admin"}' $B/api/core/login | head -c 200
python3 -c "import sqlite3;d=sqlite3.connect('$T/data/jd.db',timeout=20);d.execute('update users set must_change=0');d.commit()"
$C -X POST $B/api/arcade/scan; sleep 10; python3 -c "import sqlite3;print(sqlite3.connect('$T/data/jd.db').execute('select id,system,title from games').fetchall())"
for y in nes snes; do python3 -c "import sqlite3;print(sqlite3.connect('$T/data/jd.db').execute('select id from games where system=?',('$y',)).fetchone()[0])" > /tmp/g_$y; done; cat /tmp/g_*