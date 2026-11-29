#!/bin/bash
export PATH=${NODE24_BIN:?}:$PATH
cd "$(dirname "$0")"
for k in 1 4 8 16; do node calib.mjs compute $k; done
for k in 1 4 8 16; do node calib.mjs copy $k; done
for b in 0 0 0 150; do node calib-pipe.mjs $b; done
echo -n "per vCPU compute ms (cpu 0..19): "; for c in $(seq 0 19); do echo -n "$(taskset -c $c node percpu.mjs) "; done; echo
