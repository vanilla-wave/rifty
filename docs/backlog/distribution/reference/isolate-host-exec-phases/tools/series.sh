#!/bin/bash
# series.sh <tag> <spec>...: spec = mode:file:N:rounds (mode ph = with the phase preload, api = without)
S=${SCRATCH:?}
cd ${REPO:?}/packages/isolate-host
tag=$1; shift
for spec in "$@"; do
  IFS=: read mode file n rounds <<< "$spec"
  label=$tag-$mode-${file%.cjs}-$n
  if [ $mode = ph ]; then
    D=$S/runs/$label.d; rm -rf $D; mkdir -p $D
    $S/run.sh $label node --expose-gc --import "file://$PWD/scripts/exec-phases/consumer.mjs?dir=$D" scripts/measure-template.mjs $S/template.tar.gz --concurrent $n --rounds $rounds --file $file --phases
  elif [ $mode = table ]; then
    $S/run.sh $label node --expose-gc scripts/measure-template.mjs $S/template.tar.gz --n $n $rounds
  else
    $S/run.sh $label node --expose-gc scripts/measure-template.mjs $S/template.tar.gz --concurrent $n --rounds $rounds --file $file
  fi
done
