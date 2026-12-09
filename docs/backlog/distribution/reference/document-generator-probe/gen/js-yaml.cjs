// node js-yaml.cjs <out>: README way — `yaml.load` of a config file (anchors, merge keys, block
// scalars, a date), modify, `yaml.dump` with options; `loadAll`, a schema error caught.
// probe-pkg: js-yaml
// probe-ext: yaml
const fs = require('node:fs');
const yaml = require('js-yaml');
const out = process.argv[2];
const cfg = yaml.load(fs.readFileSync('fixtures/config.yaml', 'utf8'));
cfg.generated = { by: 'probe', at: new Date(Date.UTC(2026, 6, 1, 12, 0, 0)) };
cfg.rows = [
  { region: 'North', revenue: 251.5 },
  { region: 'South', revenue: 196.75 },
];
const text = yaml.dump(cfg, { indent: 2, lineWidth: 60, sortKeys: true, noRefs: false });
const docs = yaml.loadAll('a: 1\n---\nb: [1, 2]\n');
let err;
try {
  yaml.load('a: [1, 2');
} catch (e) {
  err = e.name;
}
fs.writeFileSync(out, text);
console.log('wrote', out, typeof cfg.date, String(cfg.date), cfg.heading.font, docs.length, err);
