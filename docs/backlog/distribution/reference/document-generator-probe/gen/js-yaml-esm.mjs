// node js-yaml-esm.mjs <out>: js-yaml as an ES module — `load`, `dump`.
// probe-pkg: js-yaml
// probe-ext: yaml
import { readFileSync, writeFileSync } from 'node:fs';
import { dump, load } from 'js-yaml';
const out = process.argv[2];
const cfg = load(readFileSync('fixtures/config.yaml', 'utf8'));
writeFileSync(out, dump(cfg, { sortKeys: true }));
console.log('wrote', out, Object.keys(cfg).length);
