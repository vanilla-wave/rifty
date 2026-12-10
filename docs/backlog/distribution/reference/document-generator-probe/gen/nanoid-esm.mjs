// node nanoid-esm.mjs <out>: nanoid as an ES module — `nanoid()` (checked by shape), `customRandom`
// seeded for the file.
// probe-pkg: nanoid
// probe-ext: json
import { writeFileSync } from 'node:fs';
import { customRandom, nanoid, urlAlphabet } from 'nanoid';
const out = process.argv[2];
let seed = 7;
const seeded = customRandom(urlAlphabet, 10, (size) => {
  const b = new Uint8Array(size);
  for (let i = 0; i < size; i++) {
    seed = (seed * 69069 + 1) & 255;
    b[i] = seed;
  }
  return b;
});
writeFileSync(out, `${JSON.stringify([seeded(), seeded()])}\n`);
console.log('wrote', out, /^[A-Za-z0-9_-]{21}$/.test(nanoid()));
