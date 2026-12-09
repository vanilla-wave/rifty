// node uuid.cjs <out>: README way — `v4()` ids for document parts, `v5(name, namespace)` stable
// ids, `v7()`, `validate`, `version`, `parse`/`stringify`; a manifest as JSON (v4/v7 values are
// random: compared with ids normalized); uuid is ES-module-only, here by `require`.
// probe-pkg: uuid
// probe-ext: json
const fs = require('node:fs');
const { v4, v5, v7, validate, version, parse, stringify, NIL } = require('uuid');
const out = process.argv[2];
const NS = '6ba7b811-9dad-11d1-80b4-00c04fd430c8';
const parts = ['cover', 'summary', 'table', 'chart'].map((name) => ({
  name,
  id: v4(),
  stable: v5(`report/${name}`, NS),
}));
const ordered = Array.from({ length: 5 }, () => v7());
const manifest = { parts, ordered, nil: NIL };
fs.writeFileSync(out, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(
  'wrote',
  out,
  parts.every((p) => validate(p.id) && version(p.id) === 4),
  parts.map((p) => p.stable).join(' '),
  ordered.every((u) => version(u) === 7),
  [...ordered].sort().join() === ordered.join(),
  stringify(parse(parts[0].stable)) === parts[0].stable,
);
