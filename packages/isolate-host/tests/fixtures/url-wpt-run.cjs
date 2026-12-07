// The WHATWG URL corpus, one line per case: `<set>\t<index>\t<observation>` — run unchanged by live
// Node, a sandbox `exec` and `runCode` (url-wpt.test.ts). Data: WPT's url resources (Node v24.16.0's
// test/fixtures/wpt, url-wpt/LICENSE.md; written by tools/publishing/generate-ada-wasm.mjs) from
// `globalThis.URL_WPT` or ./url-wpt/url/resources, and a seeded corpus beyond WPT. Every case is
// observed whole: each component, `searchParams`, `canParse`, `parse`, or the error's class, code,
// message, input and base.
'use strict';
const data =
  globalThis.URL_WPT ??
  Object.fromEntries(
    ['urltestdata', 'setters_tests', 'IdnaTestV2', 'toascii'].map((name) => [
      name,
      JSON.parse(
        require('node:fs').readFileSync(`${__dirname}/url-wpt/url/resources/${name}.json`, 'utf8'),
      ),
    ]),
  );

const PARTS = [
  'href',
  'origin',
  'protocol',
  'username',
  'password',
  'host',
  'hostname',
  'port',
  'pathname',
  'search',
  'hash',
];
const thrown = (e) =>
  `throw ${e?.constructor?.name} ${e?.code} ${JSON.stringify(e?.message)} ${JSON.stringify(e?.input)} ${JSON.stringify(e?.base)}`;
const parts = (u) => JSON.stringify([...PARTS.map((k) => u[k]), String(u.searchParams)]);
function observe(input, base) {
  let parsed;
  try {
    parsed = base === undefined ? new URL(input) : new URL(input, base);
  } catch (e) {
    parsed = thrown(e);
  }
  const can = base === undefined ? URL.canParse(input) : URL.canParse(input, base);
  const via = base === undefined ? URL.parse(input) : URL.parse(input, base);
  return `${typeof parsed === 'string' ? parsed : parts(parsed)} ${can} ${via === null ? 'null' : via.href}`;
}
const out = [];
const line = (set, i, text) => out.push(`${set}\t${i}\t${text}`);

data.urltestdata.forEach((c, i) => {
  if (typeof c === 'string') return;
  line('urltestdata', i, observe(c.input, c.base ?? undefined));
});
for (const [setter, cases] of Object.entries(data.setters_tests)) {
  if (setter === 'comment') continue;
  cases.forEach((c, i) => {
    let text;
    try {
      const u = new URL(c.href);
      u[setter] = c.new_value;
      text = parts(u);
    } catch (e) {
      text = thrown(e);
    }
    line(`setters.${setter}`, i, text);
  });
}
data.IdnaTestV2.forEach((c, i) => {
  if (typeof c === 'string') return;
  line('IdnaTestV2', i, observe(`https://${c.input}/x`));
});
data.toascii.forEach((c, i) => {
  if (typeof c === 'string') return;
  line('toascii', i, observe(`https://${c.input}/x`));
  for (const setter of ['host', 'hostname']) {
    const u = new URL('https://x/x');
    u[setter] = c.input;
    line(`toascii.${setter}`, i, u.href);
  }
});

// Beyond WPT: a seeded corpus over the parser's branches (mulberry32; same inputs everywhere).
let seed = 0x5eed1;
const rand = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (list) => list[Math.floor(rand() * list.length)];
const SCHEMES = [
  'http:',
  'https:',
  'ws:',
  'wss:',
  'ftp:',
  'file:',
  'foo:',
  'blob:',
  'data:',
  'javascript:',
  'HTTP:',
  'mailto:',
  'git+ssh:',
  '',
];
const SLASHES = ['//', '/', '', '\\\\', '/\\', '///', '\t//', '/ /', '//\n'];
const USERINFO = [
  '',
  'user@',
  'user:pass@',
  ':@',
  'u%40x:p%3A@',
  'ü:ß@',
  'a b@',
  '@',
  'user:p@ss@',
];
const HOSTS = [
  'example.com',
  'EXAMPLE.COM',
  'xn--nxasmq6b.com',
  'βόλος.com',
  'faß.de',
  'ﬀ.com',
  'Ⅻ.example',
  'مثال.إختبار',
  'שלום.com',
  'a.שלום',
  '1.2.3.4',
  '0x7f.1',
  '0300.0250.0.1',
  '4294967295',
  '4294967296',
  '1.2.3.09',
  '127.0.0.0x10',
  '[::1]',
  '[1:2::3:4]',
  '[::ffff:1.2.3.4]',
  '[fe80::1%25eth0]',
  '[::1',
  'a..b',
  '.a',
  'a.',
  'xn--',
  'xn--a',
  '%41.com',
  '%zz',
  'a%2Fb',
  'a b',
  'a<b',
  'a\u0000b',
  '\u200b.com',
  'ex\u00adample.com',
  '\ud83d\ude00.com',
  '\ud800.com',
  'C:',
  'localhost',
  'LOCALHOST',
  '',
];
const PORTS = ['', ':', ':80', ':443', ':0', ':65535', ':65536', ':08', ':a', ':21', ':-1'];
const PATHS = [
  '',
  '/',
  '/a/b',
  '/a/./b/../c',
  '/%2e%2E/x',
  '\\a\\b',
  '/a b/ü',
  '/c:/x',
  '/C|/x',
  '/%zz',
  '/\ud800',
  '/a%00b',
  '/..',
  '/.%2e/',
];
const QUERIES = [
  '',
  '?',
  '?a=b',
  '?a=b&c=d',
  '?q=ü\'"<>`',
  '?%zz',
  '?a b',
  '?\ud800',
  '?#',
  '?a=1+2%2B3',
];
const FRAGMENTS = ['', '#', '#f', '#a b', '#ü`', '#\ud800', '#%zz'];
const BASES = [
  undefined,
  'http://example.org/a/b',
  'file:///C:/x/y',
  'foo:/bar/baz',
  'about:blank',
  'not a url',
  'https://h/?q#f',
];
const SETTERS = [
  'protocol',
  'username',
  'password',
  'host',
  'hostname',
  'port',
  'pathname',
  'search',
  'hash',
  'href',
];
const VALUES = [
  '',
  'https',
  'ws:',
  'file',
  'x',
  'ü',
  'a b',
  'h:81',
  '[::1]',
  '1.2.3.4',
  '8080',
  '99999',
  '/p?q#f',
  '?a=b',
  '#h',
  'http://other/',
  'βόλος',
  '\ud800',
  '%2e',
  'C:',
  '\t \n',
];
for (let i = 0; i < 4000; i++) {
  const input =
    pick(SCHEMES) +
    pick(SLASHES) +
    pick(USERINFO) +
    pick(HOSTS) +
    pick(PORTS) +
    pick(PATHS) +
    pick(QUERIES) +
    pick(FRAGMENTS);
  const base = pick(BASES);
  line('fuzz', i, observe(input, base));
  let u;
  try {
    u = new URL(input, base);
  } catch {
    continue;
  }
  const setter = pick(SETTERS);
  let text;
  try {
    u[setter] = pick(VALUES);
    text = parts(u);
  } catch (e) {
    text = thrown(e);
  }
  line(`fuzz.${setter}`, i, text);
  // searchParams ↔ search, both ways.
  u.searchParams.append('k', pick(VALUES));
  u.searchParams.sort();
  line('fuzz.searchParams', i, `${u.search} ${u.href}`);
}
console.log(out.join('\n'));
