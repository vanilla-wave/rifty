#!/bin/bash
# ph.sh <tag> <side>: one probed run (alone, pdf, 5 rounds); appends rest-of-machine cores (as run.sh, no load gate).
: "${RUNS:?}" "${SUB:?}" "${ARTIFACT:?}" "${SIDES:?}"  # SUB: isolate-host-exec-phases/tools/sub.py; SIDES/{before,after}/packages/isolate-host
tag=$1; side=$2; D=$RUNS/$tag.d; mkdir -p $D; cd $SIDES/$side/packages/isolate-host
busy() { awk '/^cpu /{print $2+$3+$4+$7+$8+$9}' /proc/stat; }
b0=$(busy); s0=$(date +%s.%N); l0=$(cut -d' ' -f1 /proc/loadavg); TIMEFORMAT='%U %S'
{ time python3 -I $SUB node --expose-gc --import "file://$PWD/scripts/exec-phases/consumer.mjs?dir=$D" scripts/measure-template.mjs $ARTIFACT --concurrent 1 --rounds 5 --file pdf.cjs --phases > $RUNS/$tag.out 2>&1 ; } 2> $RUNS/$tag.time
b1=$(busy); s1=$(date +%s.%N); read us sy < $RUNS/$tag.time; hz=$(getconf CLK_TCK)
rest=$(awk "BEGIN{w=$s1-$s0; printf \"%.2f\", (($b1-$b0)/$hz - $us - $sy)/w}")
echo "$tag $side load $l0 rest $rest cores" | tee -a $RUNS/ph.log
