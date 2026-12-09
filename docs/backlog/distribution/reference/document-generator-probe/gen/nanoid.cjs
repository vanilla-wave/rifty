// node nanoid.cjs <out>: README way — `nanoid()` and `customAlphabet` ids for document sections
// (checked by length and alphabet on stdout: random), `customRandom` with a seeded generator for the
// ids written to the file; nanoid is ES-module-only, here by `require`.
// probe-pkg: nanoid
// probe-ext: json
const fs = require('node:fs');
const { nanoid, customAlphabet, customRandom, urlAlphabet } = require('nanoid');
const out = process.argv[2];
const ids = Array.from({ length: 1000 }, () => nanoid());
const short = customAlphabet('0123456789ABCDEF', 10);
const hex = Array.from({ length: 100 }, () => short());
let seed = 42;
const seeded = customRandom(urlAlphabet, 12, (size) => {
  const b = new Uint8Array(size);
  for (let i = 0; i < size; i++) b[i] = seed = (seed * 1103515245 + 12345) & 255;
  return b;
});
const sections = ['intro', 'revenue', 'costs', 'outlook'].map((s) => ({
  id: seeded(),
  section: s,
}));
fs.writeFileSync(out, `${JSON.stringify(sections, null, 2)}\n`);
console.log(
  'wrote',
  out,
  new Set(ids).size,
  ids.every((i) => /^[A-Za-z0-9_-]{21}$/.test(i)),
  hex.every((i) => /^[0-9A-F]{10}$/.test(i)),
  nanoid(5).length,
);
