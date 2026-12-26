#!/bin/bash
# Freely licensed homebrew test programs only
mkdir -p "$1"; cd "$1"; R=https://raw.githubusercontent.com
curl -sfL -o suite.nes $R/christopherpow/nes-test-roms/master/240pee/240pee.nes
curl -sfL -o hello.sfc $R/PeterLemon/SNES/master/HelloWorld/HelloWorld.sfc
curl -sfL -o hello.z64 $R/PeterLemon/N64/master/HelloWorld/16BPP/HelloWorldCPU320x240/HelloWorldCPU16BPP320X240.N64
curl -sfL -o cpu.gb $R/retrio/gb-test-roms/master/cpu_instrs/cpu_instrs.gb
curl -sfL -o hello.exe $R/PeterLemon/PSX/master/HelloWorld/16BPP/HelloWorld16BPP.exe
curl -sfL -o gfx.gba $R/PeterLemon/GBA/master/Compress/DCT/DCTBlockGFX/DCTBlockGFX.gba
ls -la
