#!/bin/sh
# Fetches the emulator cores the app ships with (prebuilt by the Lemuroid project; open-source libretro cores).
# Pinned to one exact version of that repository. Usage: get-cores.sh [abi…]
set -e
cd "$(dirname "$0")"; SHA=88369275e5dd705603cbe3df29cb659fe966ebb2; OUT=$PWD/app/src/main/jniLibs; ABIS="${*:-armeabi-v7a arm64-v8a}"
CORES="fceumm snes9x genesis_plus_gx gambatte mgba mednafen_pce_fast stella prosystem handy mednafen_ngp mednafen_wswan pcsx_rearmed mupen64plus_next_gles3 fbneo mame2003_plus"
T=$(mktemp -d); git -C "$T" init -q; git -C "$T" config gc.auto 0; git -C "$T" remote add o https://github.com/Swordfish90/LemuroidCores
P=""; for a in $ABIS; do for c in $CORES; do P="$P /lemuroid_core_$c/src/main/jniLibs/$a/"; done; done
git -C "$T" config remote.o.promisor true; git -C "$T" fetch -q --depth 1 --filter=blob:none o $SHA
git -C "$T" sparse-checkout set --no-cone $P; git -C "$T" checkout -q FETCH_HEAD
for a in $ABIS; do mkdir -p "$OUT/$a"; for c in $CORES; do cp "$T/lemuroid_core_$c/src/main/jniLibs/$a/lib${c}_libretro_android.so" "$OUT/$a/"; done; done
rm -rf "$T"; ls "$OUT"/*
