#!/bin/bash
# series.sh <tag> <spec>...: spec = mode:file:N:rounds[:extra]
#   ph = with the phase preload; api = public API, RSS sampler on; nos = the same, --no-sampler;
#   table = the serial table (N = --n, rounds = extra flags); split = multi.mjs, N consumers × extra boxes each.
S=${SCRATCH:?}
cd ${REPO:?}/packages/isolate-host
tag=$1; shift; seq=0
for spec in "$@"; do
  IFS=: read mode file n rounds extra <<< "$spec"
  seq=$((seq+1)); label=$tag.$seq-$mode-${file%.cjs}-$n${extra:+x$extra}
  case $mode in
    ph) D=$S/runs/$label.d; rm -rf $D; mkdir -p $D
        SCRATCH=$S $S/run.sh $label node --expose-gc --import "file://$PWD/scripts/exec-phases/consumer.mjs?dir=$D" scripts/measure-template.mjs $S/template.tar.gz --concurrent $n --rounds $rounds --file $file --phases ;;
    table) SCRATCH=$S $S/run.sh $label node --expose-gc scripts/measure-template.mjs $S/template.tar.gz --n $n $rounds ;;
    api) SCRATCH=$S $S/run.sh $label node --expose-gc scripts/measure-template.mjs $S/template.tar.gz --concurrent $n --rounds $rounds --file $file ;;
    nos) SCRATCH=$S $S/run.sh $label node --expose-gc scripts/measure-template.mjs $S/template.tar.gz --concurrent $n --rounds $rounds --file $file --no-sampler ;;
    splitps) SCRATCH=$S $S/run.sh $label node --expose-gc $S/multi.mjs $S/template.tar.gz $n $extra $rounds $file --ps ;;
    split) SCRATCH=$S $S/run.sh $label node --expose-gc $S/multi.mjs $S/template.tar.gz $n $extra $rounds $file ;;
    rss) D=$S/runs/$label.d; rm -rf $D; mkdir -p $D
        SCRATCH=$S $S/run.sh $label node --expose-gc --import "file://$PWD/scripts/exec-phases/consumer.mjs?dir=$D&rss=1" scripts/measure-template.mjs $S/template.tar.gz --concurrent $n --rounds $rounds --file $file ;;
  esac
done
