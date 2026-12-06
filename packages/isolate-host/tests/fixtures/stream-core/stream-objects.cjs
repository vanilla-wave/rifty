// What Node v24.16.0 exports or hands out that is a stream: `node stream-objects.cjs list` prints one
// entry a line, found by asking (`Stream.prototype` in the chain of a class, `instanceof Stream` of an
// object): every builtin's exports, two levels; `process`'s members; what the factories below give.
// `node stream-objects.cjs classify <entry> …` (the isolate): what each entry is there.
const stream = require('node:stream');
const [mode, ...entries] = process.argv.slice(2);
/** Objects only a call gives: entry → how (a class it is an instance of may have no export). */
const HANDED = {
  'fs.createReadStream()': () => require('node:fs').createReadStream(__filename),
  'fs.createWriteStream()': () => require('node:fs').createWriteStream('handed-ws.txt'),
  "crypto.createHash('sha256')": () => require('node:crypto').createHash('sha256'),
  "crypto.createHmac('sha256', 'k')": () => require('node:crypto').createHmac('sha256', 'k'),
  "crypto.createSign('sha256')": () => require('node:crypto').createSign('sha256'),
  "crypto.createVerify('sha256')": () => require('node:crypto').createVerify('sha256'),
  'crypto.createCipheriv(…)': () =>
    require('node:crypto').createCipheriv('aes-128-cbc', Buffer.alloc(16), Buffer.alloc(16)),
  'crypto.createDecipheriv(…)': () =>
    require('node:crypto').createDecipheriv('aes-128-cbc', Buffer.alloc(16), Buffer.alloc(16)),
  'zlib.createGzip()': () => require('node:zlib').createGzip(),
  'http.request(…)': () => {
    const r = require('node:http').request({ host: '127.0.0.1', port: 1 });
    r.on('error', () => {});
    return r;
  },
  "child_process.spawn('true').stdin": () => require('node:child_process').spawn('true').stdin,
  "child_process.spawn('true').stdout": () => require('node:child_process').spawn('true').stdout,
  "new worker_threads.Worker('', { eval, stdin }).stdin": () =>
    new (require('node:worker_threads').Worker)('', { eval: true, stdin: true }).stdin,
  "new worker_threads.Worker('', { eval, stdout }).stdout": () =>
    new (require('node:worker_threads').Worker)('', { eval: true, stdout: true }).stdout,
  'new Console(process.stdout)._stdout': () =>
    new (require('node:console').Console)(process.stdout)._stdout,
  'readline.createInterface({ input }).input': () =>
    require('node:readline').createInterface({ input: process.stdin }).input,
  'net.createServer()': () => require('node:net').createServer(),
};
/** What a class needs to construct at all (else `[]`). */
const ARGUMENTS = {
  'crypto Hash': ['sha256'],
  'crypto Hmac': ['sha256', 'k'],
  'fs ReadStream': [__filename],
  'fs WriteStream': ['constructed-ws.txt'],
};
const isClass = (v) =>
  typeof v === 'function' &&
  typeof v.prototype === 'object' &&
  v.prototype !== null &&
  (v === stream || v.prototype instanceof stream);
const isStream = (v) => typeof v === 'object' && v !== null && v instanceof stream;
const at = (path) => {
  const [id, ...keys] = path.split(' ');
  let v = id === 'process' ? process : require(`node:${id}`);
  for (const k of keys) v = v[k];
  return v;
};

function list() {
  const found = [];
  const { builtinModules } = require('node:module');
  const ids = builtinModules
    .filter((id) => !id.startsWith('_'))
    .map((id) => id.replace(/^node:/, ''));
  const look = (path, v, depth) => {
    if (isClass(v) || (isStream(v) && !path.endsWith(' prototype'))) found.push(path);
    if (depth === 0 || v === null || !/^(?:object|function)$/.test(typeof v)) return;
    for (const k of Object.getOwnPropertyNames(v)) {
      if (/\s/.test(k) || k === 'constructor') continue;
      let next;
      try {
        next = v[k];
      } catch {
        continue;
      }
      if (next !== v) look(`${path} ${k}`, next, depth - 1);
    }
  };
  process.removeAllListeners('warning');
  process.on('warning', () => {});
  for (const id of [...ids, 'sea', 'sqlite', 'test', 'test/reporters']) {
    let m;
    try {
      m = require(`node:${id}`);
    } catch {
      continue;
    }
    if (id !== 'process') look(id, m, 2);
  }
  for (const k of Object.getOwnPropertyNames(process)) look(`process ${k}`, process[k], 0);
  const handed = [];
  for (const [entry, make] of Object.entries(HANDED)) {
    let v;
    try {
      v = make();
    } catch {
      continue;
    }
    if (isStream(v)) handed.push(entry);
  }
  return [...new Set(found), ...handed];
}

/** The entry here: `core`, `ceiling <feature>`, `absent <error>`, `other <class>`. */
function classify(entry) {
  const why = (e) =>
    `${e.name}${e.feature ? ` ${e.feature}` : e.code ? ` ${e.code}` : `: ${e.message}`}`;
  let v;
  try {
    v = entry in HANDED ? HANDED[entry]() : at(entry);
  } catch (e) {
    return e.name === 'NotImplementedError' ? `ceiling ${why(e)}` : `absent ${why(e)}`;
  }
  if (v === undefined) return 'absent undefined';
  if (isStream(v)) return 'core';
  if (typeof v !== 'function') return `other ${v?.constructor?.name ?? typeof v}`;
  // A class: a loud constructor is a ceiling whatever its chain.
  try {
    Reflect.construct(v, ARGUMENTS[entry] ?? []);
  } catch (e) {
    if (e.name === 'NotImplementedError') return `ceiling ${why(e)}`;
  }
  return isClass(v) ? 'core' : `other ${v.name}`;
}
if (mode === 'list') console.log(list().join('\n'));
else console.log(JSON.stringify(Object.fromEntries(entries.map((e) => [e, classify(e)]))));
process.on('uncaughtException', () => {});
setTimeout(() => process.exit(0), 50);
