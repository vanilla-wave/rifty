// The isolate guest's `URL`/`URLSearchParams` beyond the WPT corpus (url-cases.test.ts): shape,
// errors, brand checks, `searchParams` live binding, the constructor shapes, the runtime's own uses
// (file URLs, `createRequire`, `fs`, legacy `url`) — also after the guest replaces the globals —
// blob URLs, inputs that cross the engine's boundary in odd ways. One line per case:
// `<id>\t<observation>`, run unchanged by live Node, a sandbox `exec` and `runCode`.
'use strict';
const fs = require('node:fs');
const url = require('node:url');
const { createRequire } = require('node:module');

const out = [];
const show = (v) => {
  if (typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'function') return `function ${v.name}`;
  if (v instanceof URL) return `URL ${v.href}`;
  try {
    return JSON.stringify(v) ?? String(v);
  } catch {
    return String(v);
  }
};
const describeError = (e) => {
  if (!(e instanceof Error)) return `throw ${show(e)}`;
  const own = Object.keys(e).map((k) => `${k}=${show(e[k])}`);
  return `throw ${e.constructor.name} ${String(e.stack).split('\n')[0]} | ${String(e)} | ${own.join(' ')}`;
};
function row(id, fn) {
  let text;
  try {
    text = show(fn());
  } catch (e) {
    text = describeError(e);
  }
  out.push(`${id}\t${text}`);
}
const desc = (o, k) => {
  const d = Object.getOwnPropertyDescriptor(o, k);
  return (
    d && {
      ...d,
      value: typeof d.value === 'function' ? d.value.name : d.value,
      get: d.get?.name,
      set: d.set?.name,
    }
  );
};

// --- shape ---
row('typeof', () => [typeof URL, typeof URLSearchParams]);
row('names', () => [URL.name, URL.length, URLSearchParams.name, URLSearchParams.length]);
row('global descriptors', () => [desc(globalThis, 'URL'), desc(globalThis, 'URLSearchParams')]);
row('URL statics', () => Reflect.ownKeys(URL).map(String));
row('URL static descriptors', () =>
  ['canParse', 'parse', 'createObjectURL', 'revokeObjectURL'].map((k) => desc(URL, k)),
);
row('URL.prototype keys', () => Reflect.ownKeys(URL.prototype).map(String));
row('URL.prototype href', () => desc(URL.prototype, 'href'));
row('URL.prototype toString', () => desc(URL.prototype, 'toString'));
row('URLSearchParams.prototype keys', () => Reflect.ownKeys(URLSearchParams.prototype).map(String));
row('URLSearchParams.prototype size', () => desc(URLSearchParams.prototype, 'size'));
row('toStringTag', () => [
  Object.prototype.toString.call(new URL('http://a')),
  Object.prototype.toString.call(new URLSearchParams()),
  Object.prototype.toString.call(new URLSearchParams('a=1').keys()),
  Object.prototype.toString.call(Object.getPrototypeOf(new URLSearchParams().entries())),
]);
row('own keys of an instance', () => [
  Reflect.ownKeys(new URL('http://a')),
  Reflect.ownKeys(new URLSearchParams('a=1')),
]);
row('URL without new', () => URL('http://a'));
row('URLSearchParams without new', () => URLSearchParams('a'));
row('url module identity', () => [url.URL === URL, url.URLSearchParams === URLSearchParams]);
row('subclass', () => {
  class Sub extends URL {}
  const s = new Sub('http://a/b');
  return [s instanceof URL, s.constructor.name, s.href, Sub.canParse('x:')];
});

// --- parse, serialise, toJSON ---
row('href', () => new URL('HTTP://User:Pa%20ss@EXAMPLE.com:80/./a/../b?q=1#h').href);
row('toJSON', () => [JSON.stringify({ u: new URL('http://a/b?c') }), new URL('http://a').toJSON()]);
row('toString', () => [String(new URL('http://a/ü')), `${new URL('http://a/')}`]);
row('origin', () =>
  ['blob:https://a.com/x', 'blob:ftp://a', 'file:///x', 'foo://h/p', 'http://[::1]:81'].map(
    (s) => new URL(s).origin,
  ),
);
row('canParse', () => [
  URL.canParse('x'),
  URL.canParse('x', 'http://a'),
  URL.canParse('http://a', undefined),
  URL.canParse('a', 'b'),
]);
row('parse', () => [
  URL.parse('x'),
  URL.parse('x', 'http://a/b'),
  URL.parse('http://a') instanceof URL,
]);
row('input coercion', () => [
  new URL({ toString: () => 'http://a/b' }).href,
  new URL(new URL('http://c/d')).href,
  new URL('x', new URL('http://e/f/g')).href,
]);
row('base undefined vs null', () => [
  new URL('http://a', undefined).href,
  URL.canParse('http://a', null),
]);
row('lone surrogates', () => [
  new URL('http://a/\ud800?\udc00#\ud800').href,
  new URL('http://a/?x').searchParams.toString(),
]);
row('NUL and controls', () => [
  new URL('http://a/\u0000\u0001?\u0000#\u0000').href,
  new URL(' \t\nhttp://a/\t\nb \n').href,
]);
row('long path, 70 000 chars', () => {
  const u = new URL(`http://a/${'p'.repeat(70000)}?${'q'.repeat(70000)}#${'h'.repeat(70000)}`);
  return [u.href.length, u.pathname.length, u.search.length, u.hash.length];
});
row(
  'long non-ASCII path, 70 000 chars',
  () => new URL(`http://a/${'é😀'.repeat(35000)}`).href.length,
);
row('long host label', () => new URL(`http://${'a'.repeat(64)}.com/`).host.length);
row('long host, 70 000 chars', () => new URL(`http://${'a.'.repeat(35000)}com/`).host.length);
row('long IDN host', () => new URL(`http://${'ü'.repeat(70000)}.com/`).host.length);
row('engine after a failure', () => {
  try {
    new URL('nope');
  } catch {}
  return new URL('http://a/after').href;
});
row(
  'coercion that parses a URL meanwhile',
  () =>
    new URL(
      { toString: () => new URL('/inner', 'http://x').href },
      { toString: () => new URL('http://b/').href },
    ).href,
);
row('coercion that throws', () => {
  let first;
  try {
    new URL({
      toString() {
        throw new RangeError('mine');
      },
    });
  } catch (e) {
    first = `${e.name}: ${e.message}`;
  }
  return [first, new URL('http://a/b').href];
});

// --- setters, searchParams live binding ---
row('setters', () => {
  const u = new URL('http://a/b?c#d');
  u.protocol = 'https';
  u.username = 'ü s';
  u.password = 'p:w';
  u.host = 'β.com:8080';
  u.pathname = '/x y';
  u.search = 'a=1&b= 2';
  u.hash = 'h h';
  return u.href;
});
row('setter refusals', () => {
  const u = new URL('http://a/b');
  u.protocol = 'mailto';
  u.port = 'x';
  u.host = '';
  u.hostname = 'a b';
  const f = new URL('file:///x');
  f.username = 'u';
  f.port = '1';
  return [u.href, f.href];
});
row('href setter, invalid', () => {
  new URL('http://a').href = 'nope';
});
row('setters coerce', () => {
  const u = new URL('http://a/');
  u.pathname = 42;
  u.search = null;
  u.hash = undefined;
  return u.href;
});
row('searchParams identity', () => {
  const u = new URL('http://a/?x=1');
  // biome-ignore lint/suspicious/noSelfCompare: the getter's identity is the case.
  return u.searchParams === u.searchParams;
});
row('searchParams → search', () => {
  const u = new URL('http://a/?x=1');
  const p = u.searchParams;
  p.append('y', 'a b&c');
  p.set('x', 'é');
  p.delete('zz');
  return [u.search, u.href];
});
row('search → searchParams', () => {
  const u = new URL('http://a/?x=1');
  const p = u.searchParams;
  u.search = '?k=v&k=w';
  const after = p.getAll('k');
  u.href = 'http://b/?z=9';
  return [after, p.get('z'), [...p.keys()]];
});
row('empty searchParams clears ?', () => {
  const u = new URL('http://a/?x=1#f');
  u.searchParams.delete('x');
  return u.href;
});
row('sort', () => {
  const p = new URLSearchParams('z=1&a=2&😀=3&ﬃ=4&a=0&B=5');
  p.sort();
  return p.toString();
});
row('sort, 200 entries', () => {
  const p = new URLSearchParams();
  for (let i = 0; i < 200; i++) p.append(String((i * 7919) % 101), String(i));
  p.sort();
  return p.toString();
});

// --- URLSearchParams constructor shapes and methods ---
row('ctor shapes', () =>
  [
    undefined,
    null,
    '',
    '?a=1',
    '??a=1',
    'a=1&a=2&b',
    'a=%zz&b=%41+%2B',
    { a: '1', b: ['2', '3'], c: null },
    [
      ['a', '1'],
      ['b', '2'],
    ],
    new Map([['m', 'n']]),
    new URLSearchParams('x=y'),
    {
      [Symbol.iterator]: function* () {
        yield ['g', 'h'];
      },
    },
    123,
    true,
  ].map((init) => new URLSearchParams(init).toString()),
);
row('ctor, record with symbol key', () =>
  new URLSearchParams({ a: 1, [Symbol('s')]: 2 }).toString(),
);
row('ctor, record with surrogates', () => new URLSearchParams({ '\ud800': '\udc00' }).toString());
row('ctor, tuple of one', () => new URLSearchParams([['a']]));
row('ctor, tuple of three', () => new URLSearchParams([['a', 'b', 'c']]));
row('ctor, non-iterable pair', () => new URLSearchParams([1]));
row('ctor, iterator not a function', () => new URLSearchParams({ [Symbol.iterator]: 1 }));
row('ctor, function init', () => new URLSearchParams(function f() {}).toString());
row('methods', () => {
  const p = new URLSearchParams('a=1&b=2&a=3');
  const seen = [];
  p.forEach((v, k, self) => seen.push(`${k}=${v}:${self === p}`));
  return [
    p.get('a'),
    p.get('x'),
    p.getAll('a'),
    p.has('a'),
    p.has('a', '3'),
    p.has('a', '9'),
    p.size,
    seen,
    [...p],
    [...p.values()],
  ];
});
row('delete with value', () => {
  const p = new URLSearchParams('a=1&a=2&b=1');
  p.delete('a', '2');
  return p.toString();
});
row('missing args', () =>
  ['append', 'delete', 'get', 'getAll', 'has', 'set'].map((m) => {
    try {
      URLSearchParams.prototype[m].call(new URLSearchParams());
      return 'ok';
    } catch (e) {
      return `${e.code} ${e.message}`;
    }
  }),
);
row('forEach without a function', () => new URLSearchParams('a=1').forEach(1));
row('iterator after mutation', () => {
  const p = new URLSearchParams('a=1&b=2');
  const it = p.entries();
  const first = it.next();
  p.delete('b');
  return [first, it.next(), it.next()];
});
row('toString encoding', () =>
  new URLSearchParams({ k: ' !"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~é' }).toString(),
);

row('util.inspect', () => [
  require('node:util').inspect(new URL('http://a/b?c#d')),
  require('node:util').inspect(new URLSearchParams('a=1')),
]);

// --- errors and brand checks ---
row('new URL()', () => new URL());
row('new URL(invalid)', () => new URL('nope'));
row('new URL(invalid, base)', () => new URL('nope', 'bad base'));
row('new URL(valid, invalid base)', () => new URL('http://a', 'bad'));
row('new URL(lone surrogate, invalid)', () => new URL('\ud800'));
row('URL.parse()', () => URL.parse());
row('URL.canParse()', () => URL.canParse());
row('ERR_INVALID_URL keys', () => {
  try {
    new URL('x', 'y');
  } catch (e) {
    return [Object.keys(e), Object.getOwnPropertyNames(e), e.name, e instanceof TypeError];
  }
});
row('href getter on a plain object', () =>
  Reflect.apply(Object.getOwnPropertyDescriptor(URL.prototype, 'href').get, {}, []),
);
row('origin getter on a URLSearchParams', () =>
  Reflect.apply(
    Object.getOwnPropertyDescriptor(URL.prototype, 'origin').get,
    new URLSearchParams(),
    [],
  ),
);
row('href setter on a plain object', () =>
  Reflect.apply(Object.getOwnPropertyDescriptor(URL.prototype, 'href').set, {}, ['http://a']),
);
row('toString detached', () => URL.prototype.toString.call({}));
row('toJSON detached', () => URL.prototype.toJSON.call(Object.create(URL.prototype)));
row('searchParams get detached', () => URLSearchParams.prototype.get.call({}, 'a'));
row('URLSearchParams toString detached', () => URLSearchParams.prototype.toString.call({}));
row('size detached', () =>
  Reflect.apply(Object.getOwnPropertyDescriptor(URLSearchParams.prototype, 'size').get, {}, []),
);
row('iterator next detached', () =>
  Object.getPrototypeOf(new URLSearchParams().keys()).next.call({}),
);

// --- blob URLs ---
row('createObjectURL(non-Blob)', () => URL.createObjectURL('x'));
row('revokeObjectURL()', () => URL.revokeObjectURL());
row('revokeObjectURL(unknown)', () => [
  URL.revokeObjectURL('blob:nodedata:abc'),
  URL.revokeObjectURL('nope'),
]);
row('createObjectURL(blob)', () =>
  URL.createObjectURL(new Blob(['a'])).replace(/[0-9a-f-]{36}$/, '<uuid>'),
);

// --- the runtime's own uses ---
fs.mkdirSync('/tmp/url-cases/dir', { recursive: true });
fs.writeFileSync('/tmp/url-cases/f a.txt', 'content');
fs.writeFileSync('/tmp/url-cases/dir/m.js', 'module.exports = __filename;');
const runtimeUses = () => [
  url.pathToFileURL('/tmp/a b#?%.txt').href,
  url.pathToFileURL('/tmp/dir/').href,
  url.fileURLToPath('file:///tmp/a%20b'),
  url.fileURLToPath(new url.URL('file:///tmp/%C3%BC')),
  fs.readFileSync(new url.URL('file:///tmp/url-cases/f%20a.txt'), 'utf8'),
  fs.existsSync(new url.URL('file:///tmp/url-cases/nope')),
  fs.readFileSync(Buffer.from('/tmp/url-cases/f a.txt'), 'utf8'),
  fs.statSync(Buffer.from('/tmp/url-cases/f a.txt')).size,
  createRequire('file:///tmp/url-cases/dir/x.js')('./m.js'),
  createRequire(new url.URL('file:///tmp/url-cases/dir/')).resolve('./m.js'),
  new url.URL('file:///x').href,
  new url.URLSearchParams('a=1').get('a'),
  url.parse('http://u:p@ü.com:8/b?c=d#e').hostname,
  url.resolve('http://a.com/b/c', '../d'),
  url.format(new url.URL('http://u:p@ü.com/a?b#c')),
];
row('runtime uses', runtimeUses);
row('url.format(URL, options)', () =>
  url.format(new URL('http://u:p@ü.com/a?b#c'), {
    unicode: true,
    auth: false,
    search: false,
    fragment: false,
  }),
);
row('fileURLToPath(non-file)', () => url.fileURLToPath('http://a/x'));
row('fileURLToPath(encoded slash)', () => url.fileURLToPath('file:///a%2Fb'));
row('fs path {}', () => fs.readFileSync({}));
row('legacy toASCII hosts', () =>
  ['ü.com', 'xn--tda.com', 'Ⅻ.example', 'faß.de', 'βόλος.com', 'a‍b.com'].map(
    (h) => url.parse(`http://${h}/`).hostname,
  ),
);

// The guest replaces the globals: the runtime's own uses still have Node's class, as Node's do.
const NodeURL = URL;
globalThis.URL = function URL() {
  throw new Error('replaced');
};
// biome-ignore lint/performance/noDelete: the global must be gone, as a guest removes it.
delete globalThis.URLSearchParams;
row('runtime uses after the globals were replaced', runtimeUses);
row('fs URL instance made before the replacement', () =>
  fs.existsSync(new NodeURL('file:///tmp/url-cases/f%20a.txt')),
);
globalThis.URL = NodeURL;
fs.rmSync('/tmp/url-cases', { recursive: true });

console.log(out.join('\n'));
