#!/usr/bin/env bash
# usage: node-oracle-load.sh — node-oracle.sh in 16 parallel copies of 19 runs (304 per program) beside 8 CPU burners.
set -u
here=$(dirname "$0"); tmp=$(mktemp -d)
for _ in $(seq 8); do node -e 'for(;;){}' & done
for i in $(seq 16); do "$here/node-oracle.sh" 19 > "$tmp/$i.tsv" & done
wait -n; sleep 0
while [ "$(jobs -rp | wc -l)" -gt 8 ]; do wait -n; done
kill $(jobs -rp) 2>/dev/null
cat "$tmp"/*.tsv | awk -F'\t' '{k=$1"\t"$3; c[k]+=$2} END {for (k in c) {split(k,a,"\t"); printf "%s\t%d\t%s\n", a[1], c[k], a[2]}}' | sort
rm -rf "$tmp"
