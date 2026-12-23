#!/bin/bash
# Every core, started straight from the command line
O=/tmp/out; mkdir -p $O; P=com.valusoft.jdmediaserver
adb wait-for-device; adb root; sleep 4; adb wait-for-device; adb shell getprop ro.product.cpu.abilist | tee $O/abi.txt
adb install -r /tmp/jd.apk; adb logcat -c; I=100
for g in nes:suite.nes snes:hello.sfc gb:cpu.gb gba:gfx.gba n64:hello.z64 psx:hello.exe segaMD:cpu.gb segaMS:cpu.gb pce:cpu.gb atari2600:hello.sfc arcade:none.zip; do s=${g%%:*}; f=${g##*:}; I=$((I+1))
  adb shell "am start -W -n $P/.EmuActivity --es base http://10.0.2.2:9191 --es request '{\"id\":$I,\"title\":\"Test\",\"system\":\"$s\",\"systemName\":\"$s\",\"rom\":\"/$f\",\"romName\":\"$f\"}'" >/dev/null; sleep 16; adb exec-out screencap -p > $O/$s.png
  [ $s = nes ] && { adb shell input keyevent DPAD_RIGHT; sleep 2; adb exec-out screencap -p > $O/nes-right.png; adb shell input keyevent MEDIA_FAST_FORWARD; sleep 3; adb exec-out screencap -p > $O/nes-b.png; for k in 1 2 3; do adb shell input keyevent DPAD_DOWN; sleep 1; done; adb exec-out screencap -p > $O/nes-down.png; adb shell input keyevent DPAD_CENTER; sleep 3; adb exec-out screencap -p > $O/nes-a.png; }
  adb shell am force-stop $P; sleep 1
done
adb logcat -d > $O/logcat-all.txt; grep -E 'JDGame|F DEBUG|Fatal signal' $O/logcat-all.txt | cut -c1-220 | tee $O/logcat.txt | grep -E 'JDGame|Fatal'; true
