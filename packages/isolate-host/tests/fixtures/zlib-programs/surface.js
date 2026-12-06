const zlib = require('node:zlib');

const kind = (v) => (typeof v === 'function' ? `function ${v.name}/${v.length}` : typeof v);
const attrs = (o, k) => {
  const d = Object.getOwnPropertyDescriptor(o, k);
  return d
    ? `${'value' in d ? 'data' : 'accessor'} ${+!!d.writable}${+d.enumerable}${+d.configurable}`
    : 'none';
};
const chain = (C) => {
  const names = [];
  for (let p = C.prototype; p; p = Object.getPrototypeOf(p)) names.push(p.constructor.name);
  return names.join('>');
};
for (const k of Reflect.ownKeys(zlib)) console.log('key', String(k), kind(zlib[k]), attrs(zlib, k));
for (const k of Object.keys(zlib).filter(
  (n) => /^[A-Z][a-z]/.test(n) && typeof zlib[n] === 'function',
))
  console.log('class', k, chain(zlib[k]), Object.keys(zlib[k].prototype).join(','));

const c = zlib.constants;
console.log(
  'constants proto',
  Object.getPrototypeOf(c),
  'extensible',
  Object.isExtensible(c),
  'frozen',
  Object.isFrozen(c),
);
console.log(
  'constants keys',
  Object.keys(c).length,
  [...new Set(Object.keys(c).map((k) => attrs(c, k)))].join(';'),
);
for (const [what, f] of [
  [
    'assign',
    () => {
      c.Z_OK = 1;
    },
  ],
  [
    'delete',
    () => {
      // biome-ignore lint/performance/noDelete: the row is `delete` on a non-configurable key (Node throws).
      delete c.Z_OK;
    },
  ],
  [
    'add',
    () => {
      c.NEW = 1;
    },
  ],
])
  try {
    f();
    console.log(what, 'ok', c.Z_OK, c.NEW);
  } catch (e) {
    console.log(what, 'threw', e.name);
  }
console.log(
  'codes frozen',
  Object.isFrozen(zlib.codes),
  Object.keys(zlib.codes).length,
  zlib.codes.Z_DATA_ERROR,
  zlib.codes['-3'],
);
console.log('Z_OK legacy', attrs(zlib, 'Z_OK'), zlib.Z_OK, zlib.Z_DEFAULT_COMPRESSION);
const d = zlib.createDeflate();
console.log(
  'instance',
  Object.keys(d)
    .filter((k) => !k.startsWith('_events'))
    .sort()
    .join(','),
);
console.log('instance own symbols', Object.getOwnPropertySymbols(d).map(String).sort().join(','));
d.close();
console.log('crc32', zlib.crc32('hello'), zlib.crc32(Buffer.from('world'), 7), kind(zlib.crc32));
