// node yaml.cjs <out>: README way — `YAML.parse`, `YAML.parseDocument` (comments kept, a value set
// in place), `doc.toString()`, `YAML.stringify` of report data.
// probe-pkg: yaml
// probe-ext: yaml
const fs = require('node:fs');
const YAML = require('yaml');
const out = process.argv[2];
const src = fs.readFileSync('fixtures/config.yaml', 'utf8');
const cfg = YAML.parse(src, { merge: true });
const doc = YAML.parseDocument(src, { merge: true });
doc.set('title', 'Quarterly report (final)');
doc.setIn(['owners', 'East'], 'Émilie du Châtelet');
doc.commentBefore = ' edited by the generator';
const data = YAML.stringify({
  rows: [
    { region: 'North', revenue: 251.5 },
    { region: 'South', revenue: 196.75 },
  ],
  total: 448.25,
});
fs.writeFileSync(out, `${doc.toString()}---\n${data}`);
console.log('wrote', out, cfg.heading.font, cfg.regions.length, doc.errors.length);
