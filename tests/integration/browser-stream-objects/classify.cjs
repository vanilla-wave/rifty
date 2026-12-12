// Closed-world classification of every stream / stream-like object reachable on live Node v24.16.0
// across four generated/audited families:
//   1. legacyStream        — builtin exports & `process.*` where `instanceof stream` (generated)
//   2. webStream           — builtin exports & `globalThis` constructors whose prototype has
//                            `getReader`, `getWriter`, or both `readable` and `writable`
//                            (generated, deduplicated by identity with all paths recorded)
//   3. streamLikeNonStream — builtin exports & `globalThis` constructors whose prototype is an
//                            `EventEmitter` with `write`+`end` (or `read`/`pipe`), not in 1–2
//                            (generated)
//   4. handedAndExtra      — call-reached objects (`HANDED` + `EXTRA_RUNTIME`), audited against
//                            `stream-member-audit.json` by a closed-world member-name walk over
//                            every visited builtin/global container and `FileHandle.prototype`
//
// CLI modes (when run as main):
//   node classify.cjs list
//     Runs on live Node v24.16.0; emits `@@LIST`, `@@FAMILIES`, `@@ALIASES`, `@@MEMBERS`.
//   node classify.cjs classify [--aliases=<file>] [entries...]
//     Classifies each entry on the current host as:
//       core | ceiling <NotImplementedError ...> | absent <error|undefined> | other <Class>
//     Also prints `@@META` (`legacyStreamChain`).
'use strict';

const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const stream = require('node:stream');

const MEMBER_NAME_RE =
  /stream|toWeb|fromWeb|readable|writable|body|stdin|stdout|stderr|stdio|socket|pipe/i;

const KEY = 'dGhlIHNhbXBsZSBub25jZQ==';
const ACCEPT = crypto
  .createHash('sha1')
  .update(`${KEY}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
  .digest('base64');
const HANDSHAKE = `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${ACCEPT}\r\n\r\n`;

const CLEANUPS = [];
const track = (fn) => {
  CLEANUPS.push(fn);
};

// Same 17 HANDED entries as `packages/isolate-host/tests/fixtures/stream-core/stream-objects.cjs`.
const HANDED = {
  'fs.createReadStream()': () => {
    fs.writeFileSync('handed-rs.txt', 'hello\n');
    const s = fs.createReadStream('handed-rs.txt');
    track(() => s.destroy?.());
    return s;
  },
  'fs.createWriteStream()': () => {
    const s = fs.createWriteStream('handed-ws.txt');
    track(() => s.destroy?.());
    return s;
  },
  "crypto.createHash('sha256')": () => crypto.createHash('sha256'),
  "crypto.createHmac('sha256', 'k')": () => crypto.createHmac('sha256', 'k'),
  "crypto.createSign('sha256')": () => crypto.createSign('sha256'),
  "crypto.createVerify('sha256')": () => crypto.createVerify('sha256'),
  'crypto.createCipheriv(…)': () =>
    crypto.createCipheriv('aes-128-cbc', Buffer.alloc(16), Buffer.alloc(16)),
  'crypto.createDecipheriv(…)': () =>
    crypto.createDecipheriv('aes-128-cbc', Buffer.alloc(16), Buffer.alloc(16)),
  'zlib.createGzip()': () => {
    const s = require('node:zlib').createGzip();
    track(() => s.destroy?.());
    return s;
  },
  'http.request(…)': () => {
    const r = http.request({ host: '127.0.0.1', port: 1 });
    r.on('error', () => {});
    track(() => r.destroy?.());
    return r;
  },
  "child_process.spawn('true').stdin": () => {
    const c = require('node:child_process').spawn('true');
    c.on('error', () => {});
    track(() => c.kill?.());
    return c.stdin;
  },
  "child_process.spawn('true').stdout": () => {
    const c = require('node:child_process').spawn('true');
    c.on('error', () => {});
    track(() => c.kill?.());
    return c.stdout;
  },
  "new worker_threads.Worker('', { eval, stdin }).stdin": () => {
    const w = new (require('node:worker_threads').Worker)('', { eval: true, stdin: true });
    w.on('error', () => {});
    track(() => w.terminate?.());
    return w.stdin;
  },
  "new worker_threads.Worker('', { eval, stdout }).stdout": () => {
    const w = new (require('node:worker_threads').Worker)('', { eval: true, stdout: true });
    w.on('error', () => {});
    track(() => w.terminate?.());
    return w.stdout;
  },
  'new Console(process.stdout)._stdout': () =>
    new (require('node:console').Console)(process.stdout)._stdout,
  'readline.createInterface({ input }).input': () => {
    const rl = require('node:readline').createInterface({ input: process.stdin });
    track(() => rl.close?.());
    return rl.input;
  },
  'net.createServer()': () => net.createServer(),
};

let httpPairPromise = null;
function getHttpPair() {
  if (httpPairPromise) return httpPairPromise;
  httpPairPromise = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('http pair timeout')), 15_000);
    if (timer.unref) timer.unref();
    let serverReq;
    let serverRes;
    const server = http.createServer((req, res) => {
      serverReq = req;
      serverRes = res;
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.write('hi');
    });
    server.on('error', reject);
    track(() => {
      try {
        serverRes?.end?.();
      } catch {}
      try {
        server.close();
      } catch {}
    });
    server.listen({ port: 0, host: '127.0.0.1' }, () => {
      const { port } = server.address();
      const clientReq = http.request({ host: '127.0.0.1', port, path: '/', agent: false });
      clientReq.on('error', () => {});
      clientReq.on('response', (clientRes) => {
        clearTimeout(timer);
        track(() => {
          try {
            clientRes.destroy?.();
          } catch {}
          try {
            clientReq.destroy?.();
          } catch {}
        });
        resolve({ serverReq, serverRes, clientReq, clientRes });
      });
      clientReq.end();
    });
  });
  return httpPairPromise;
}

let upgradePairPromise = null;
function getUpgradePair() {
  if (upgradePairPromise) return upgradePairPromise;
  upgradePairPromise = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('upgrade pair timeout')), 15_000);
    if (timer.unref) timer.unref();
    let serverSocket;
    const server = http.createServer();
    server.on('error', reject);
    server.on('upgrade', (_req, socket) => {
      serverSocket = socket;
      socket.on('error', () => {});
      socket.write(HANDSHAKE);
    });
    track(() => {
      try {
        serverSocket?.destroy?.();
      } catch {}
      try {
        server.close();
      } catch {}
    });
    server.listen({ port: 0, host: '127.0.0.1' }, () => {
      const { port } = server.address();
      const req = http.request({
        host: '127.0.0.1',
        port,
        path: '/ws',
        headers: {
          Connection: 'Upgrade',
          Upgrade: 'websocket',
          'Sec-WebSocket-Key': KEY,
          'Sec-WebSocket-Version': '13',
        },
      });
      req.on('error', () => {});
      req.on('upgrade', (_res, clientSocket) => {
        clearTimeout(timer);
        clientSocket.on('error', () => {});
        track(() => {
          try {
            clientSocket.destroy?.();
          } catch {}
        });
        resolve({ serverSocket, clientSocket });
      });
      req.end();
    });
  });
  return upgradePairPromise;
}

let netSocketPromise = null;
function getNetServerSocket() {
  if (netSocketPromise) return netSocketPromise;
  netSocketPromise = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('net server timeout')), 15_000);
    if (timer.unref) timer.unref();
    let connSocket;
    const server = net.createServer((sock) => {
      connSocket = sock;
      sock.on('error', () => {});
      clearTimeout(timer);
      resolve(sock);
    });
    server.on('error', reject);
    track(() => {
      try {
        connSocket?.destroy?.();
      } catch {}
      try {
        server.close();
      } catch {}
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      const req = http.get({ host: '127.0.0.1', port, path: '/x', agent: false });
      req.on('error', () => {});
      track(() => {
        try {
          req.destroy?.();
        } catch {}
      });
    });
  });
  return netSocketPromise;
}

let nodeChild = null;
let nodeChildStdioPromise = null;
function getNodeChild() {
  if (nodeChild) return nodeChild;
  fs.writeFileSync(
    'noop-child.cjs',
    [
      "const s = require('node:stream');",
      'const cls = (v) => {',
      '  if (v === undefined) return "absent undefined";',
      '  if (v === null) return "absent null";',
      '  const isCore = typeof v === "object" && (v instanceof s || v instanceof s.Readable || v instanceof s.Writable);',
      '  return isCore ? "core" : "other " + (v?.constructor?.name ?? typeof v);',
      '};',
      'const out = { stdin: cls(process.stdin), stdout: cls(process.stdout), stderr: cls(process.stderr) };',
      'process.stdout.write("@@CHILD_STDIO " + JSON.stringify(out) + "\\n");',
    ].join('\n'),
  );
  const c = require('node:child_process').spawn('node', ['noop-child.cjs']);
  c.on('error', () => {});
  let buf = '';
  const parse = () => {
    const m = /@@CHILD_STDIO (\{[^\r\n]+\})/.exec(buf);
    if (!m) return null;
    try {
      return JSON.parse(m[1]);
    } catch {
      return null;
    }
  };
  nodeChildStdioPromise = new Promise((resolve) => {
    const timer = setTimeout(
      () =>
        resolve({ stdin: 'absent timeout', stdout: 'absent timeout', stderr: 'absent timeout' }),
      20_000,
    );
    if (timer.unref) timer.unref();
    const check = () => {
      const parsed = parse();
      if (parsed) {
        clearTimeout(timer);
        resolve(parsed);
      }
    };
    c.stdout?.on('data', (d) => {
      buf += String(d);
      check();
    });
    c.on('close', () => {
      clearTimeout(timer);
      resolve(
        parse() ?? {
          stdin: 'absent no output',
          stdout: 'absent no output',
          stderr: 'absent no output',
        },
      );
    });
  });
  track(() => {
    try {
      c.kill?.();
    } catch {}
  });
  nodeChild = c;
  return c;
}

const cpForms = Object.create(null);
function getCpForm(key, create) {
  if (key in cpForms) return cpForms[key];
  fs.writeFileSync('noop-cp.cjs', 'process.exit(0);\n');
  const c = create(require('node:child_process'));
  c.on('error', () => {});
  track(() => {
    try {
      c.kill?.();
    } catch {}
  });
  cpForms[key] = c;
  return c;
}

let failedChild = null;
function getFailedChild() {
  if (failedChild) return failedChild;
  const c = require('node:child_process').spawn('rifty-nonexistent-binary-xyz');
  c.on('error', () => {});
  failedChild = c;
  return c;
}

/**
 * Call-reached runtime objects beyond the generated Families 1–3 (`legacyStream`, `webStream`,
 * `streamLikeNonStream`). Every factory member discovered by the closed-world member walk is
 * audited in `stream-member-audit.json` against `HANDED` + `EXTRA_RUNTIME`.
 */
const EXTRA_RUNTIME = {
  'http.createServer() req': async () => (await getHttpPair()).serverReq,
  'http.createServer() req.socket': async () => (await getHttpPair()).serverReq.socket,
  'http.createServer() res': async () => (await getHttpPair()).serverRes,
  'http.createServer() res.socket': async () => (await getHttpPair()).serverRes.socket,
  'http.request() res': async () => (await getHttpPair()).clientRes,
  'http.request() req.socket': async () => (await getHttpPair()).clientReq.socket,
  'http.request() res.socket': async () => (await getHttpPair()).clientRes.socket,
  'http upgrade server socket': async () => (await getUpgradePair()).serverSocket,
  'http upgrade client socket': async () => (await getUpgradePair()).clientSocket,
  'net.createServer() socket': async () => getNetServerSocket(),
  'new net.Socket()': () => {
    const s = new net.Socket();
    track(() => s.destroy?.());
    return s;
  },
  'net.connect()': () => {
    const s = net.connect({ host: '127.0.0.1', port: 1 });
    s.on('error', () => {});
    track(() => s.destroy?.());
    return s;
  },
  'tls.connect()': () => {
    const s = require('node:tls').connect({ host: '127.0.0.1', port: 1 });
    s.on('error', () => {});
    track(() => s.destroy?.());
    return s;
  },
  'https.request(…)': () => {
    const r = require('node:https').request({ host: 'example.com', port: 443 });
    r.on('error', () => {});
    track(() => r.destroy?.());
    return r;
  },
  "child_process.spawn('true').stderr": () => {
    const c = require('node:child_process').spawn('true');
    c.on('error', () => {});
    track(() => c.kill?.());
    return c.stderr;
  },
  "child_process.spawn('node', …).stdin": () => getNodeChild().stdin,
  "child_process.spawn('node', …).stdout": () => getNodeChild().stdout,
  "child_process.spawn('node', …).stderr": () => getNodeChild().stderr,
  "child_process.spawn('node', …) child process.stdin": async () => {
    getNodeChild();
    return { __preclassified: (await nodeChildStdioPromise).stdin };
  },
  "child_process.spawn('node', …) child process.stdout": async () => {
    getNodeChild();
    return { __preclassified: (await nodeChildStdioPromise).stdout };
  },
  "child_process.spawn('node', …) child process.stderr": async () => {
    getNodeChild();
    return { __preclassified: (await nodeChildStdioPromise).stderr };
  },
  "child_process.exec('node …').stdin": () =>
    getCpForm('exec', (cp) => cp.exec('node noop-cp.cjs')).stdin,
  "child_process.exec('node …').stdout": () =>
    getCpForm('exec', (cp) => cp.exec('node noop-cp.cjs')).stdout,
  "child_process.exec('node …').stderr": () =>
    getCpForm('exec', (cp) => cp.exec('node noop-cp.cjs')).stderr,
  "child_process.execFile('node', …).stdin": () =>
    getCpForm('execFile', (cp) => cp.execFile('node', ['noop-cp.cjs'])).stdin,
  "child_process.execFile('node', …).stdout": () =>
    getCpForm('execFile', (cp) => cp.execFile('node', ['noop-cp.cjs'])).stdout,
  "child_process.execFile('node', …).stderr": () =>
    getCpForm('execFile', (cp) => cp.execFile('node', ['noop-cp.cjs'])).stderr,
  'child_process.fork(…, [], { silent: true }).stdin': () =>
    getCpForm('fork', (cp) => cp.fork('noop-cp.cjs', [], { silent: true })).stdin,
  'child_process.fork(…, [], { silent: true }).stdout': () =>
    getCpForm('fork', (cp) => cp.fork('noop-cp.cjs', [], { silent: true })).stdout,
  'child_process.fork(…, [], { silent: true }).stderr': () =>
    getCpForm('fork', (cp) => cp.fork('noop-cp.cjs', [], { silent: true })).stderr,
  "child_process.spawn('node …', { shell: true }).stdin": () =>
    getCpForm('spawnShell', (cp) => cp.spawn('node noop-cp.cjs', { shell: true })).stdin,
  "child_process.spawn('node …', { shell: true }).stdout": () =>
    getCpForm('spawnShell', (cp) => cp.spawn('node noop-cp.cjs', { shell: true })).stdout,
  "child_process.spawn('node …', { shell: true }).stderr": () =>
    getCpForm('spawnShell', (cp) => cp.spawn('node noop-cp.cjs', { shell: true })).stderr,
  "child_process.spawn('nonexistent').stdin": () => getFailedChild().stdin,
  "child_process.spawn('nonexistent').stdout": () => getFailedChild().stdout,
  "child_process.spawn('nonexistent').stderr": () => getFailedChild().stderr,
  "new worker_threads.Worker('', { eval, stderr }).stderr": () => {
    const w = new (require('node:worker_threads').Worker)('', { eval: true, stderr: true });
    w.on('error', () => {});
    track(() => w.terminate?.());
    return w.stderr;
  },
  'new worker_threads.Worker(file, { stdout }).stdout': () => {
    fs.writeFileSync('noop-worker.cjs', '');
    const w = new (require('node:worker_threads').Worker)(
      require('node:path').resolve('noop-worker.cjs'),
      { stdout: true },
    );
    w.on('error', () => {});
    track(() => w.terminate?.());
    return w.stdout;
  },
  'new worker_threads.Worker(file, { stderr }).stderr': () => {
    fs.writeFileSync('noop-worker.cjs', '');
    const w = new (require('node:worker_threads').Worker)(
      require('node:path').resolve('noop-worker.cjs'),
      { stderr: true },
    );
    w.on('error', () => {});
    track(() => w.terminate?.());
    return w.stderr;
  },
  'fs.promises.open().createReadStream()': async () => {
    fs.writeFileSync('fh-rs.txt', 'hello\n');
    const fh = await fs.promises.open('fh-rs.txt', 'r');
    track(() => fh.close().catch(() => {}));
    const s = fh.createReadStream();
    track(() => s.destroy?.());
    return s;
  },
  'fs.promises.open().createWriteStream()': async () => {
    const fh = await fs.promises.open('fh-ws.txt', 'w');
    track(() => fh.close().catch(() => {}));
    const s = fh.createWriteStream();
    track(() => s.destroy?.());
    return s;
  },
  'fs.promises.open().readableWebStream()': async () => {
    fs.writeFileSync('fh-rws.txt', 'hello\n');
    const fh = await fs.promises.open('fh-rws.txt', 'r');
    track(() => fh.close().catch(() => {}));
    const s = fh.readableWebStream();
    track(() => s?.cancel?.().catch(() => {}));
    return s;
  },
  "new Blob(['hi']).stream()": () => {
    const BlobCtor = require('node:buffer').Blob ?? globalThis.Blob;
    const s = new BlobCtor(['hi']).stream();
    track(() => s?.cancel?.().catch(() => {}));
    return s;
  },
  'new Request(…).body': () => {
    const s = new globalThis.Request('http://127.0.0.1/', { method: 'POST', body: 'hi' }).body;
    track(() => s?.cancel?.().catch(() => {}));
    return s;
  },
  'new Response(…).body': () => {
    const s = new globalThis.Response('hi').body;
    track(() => s?.cancel?.().catch(() => {}));
    return s;
  },
  'process.openStdin()': () => process.openStdin(),
};

const ARGUMENTS = {
  'crypto Hash': ['sha256'],
  'crypto Hmac': ['sha256', 'k'],
  'fs ReadStream': ['handed-rs.txt'],
  'fs WriteStream': ['constructed-ws.txt'],
  'fs Utf8Stream': [{ dest: 'constructed-utf8.txt' }],
  'stream/web CompressionStream': ['gzip'],
  'stream/web DecompressionStream': ['gzip'],
};

// In Node (and 8a), Readable/Writable extend Stream. On rifty's hand-written core today,
// Readable/Writable extend EventEmitter directly (runtime-js/stream-classes-skip-legacy-stream).
// Treating Stream | Readable | Writable as the realm's core classes separates objects built on
// `@riftydev/io`'s stream core (which switch to Node's core in PR-6) from `other <Class>`.
const isCoreClass = (v) =>
  typeof v === 'function' &&
  typeof v.prototype === 'object' &&
  v.prototype !== null &&
  (v === stream ||
    v === stream.Readable ||
    v === stream.Writable ||
    v.prototype instanceof stream ||
    v.prototype instanceof stream.Readable ||
    v.prototype instanceof stream.Writable);
const isCoreStream = (v) =>
  typeof v === 'object' &&
  v !== null &&
  (v instanceof stream || v instanceof stream.Readable || v instanceof stream.Writable);

const isNodeStreamClass = (v) =>
  typeof v === 'function' &&
  typeof v.prototype === 'object' &&
  v.prototype !== null &&
  (v === stream || v.prototype instanceof stream);
const isNodeStream = (v) => typeof v === 'object' && v !== null && v instanceof stream;

const isWebStreamClass = (v) => {
  if (typeof v !== 'function' || typeof v.prototype !== 'object' || v.prototype === null) {
    return false;
  }
  const p = v.prototype;
  return 'getReader' in p || 'getWriter' in p || ('readable' in p && 'writable' in p);
};

const isStreamLikeNonStreamClass = (v) => {
  if (typeof v !== 'function' || typeof v.prototype !== 'object' || v.prototype === null) {
    return false;
  }
  if (isNodeStreamClass(v) || isWebStreamClass(v)) return false;
  if (!(v.prototype instanceof EventEmitter)) return false;
  const p = v.prototype;
  const hasFn = (k) => typeof p[k] === 'function';
  return (hasFn('write') && hasFn('end')) || hasFn('read') || hasFn('pipe');
};

function resolvePath(path) {
  if (path.startsWith('globalThis.')) {
    const key = path.slice('globalThis.'.length);
    return globalThis[key];
  }
  const [id, ...keys] = path.split(' ');
  let v = id === 'process' ? process : require(`node:${id}`);
  for (const k of keys) v = v[k];
  return v;
}

function loadLiveNodeBuiltins() {
  const { builtinModules } = require('node:module');
  const ids = [
    ...new Set([
      ...builtinModules.filter((id) => !id.startsWith('_')).map((id) => id.replace(/^node:/, '')),
      'sea',
      'sqlite',
      'test',
      'test/reporters',
    ]),
  ];
  const builtins = Object.create(null);
  process.removeAllListeners('warning');
  process.on('warning', () => {});
  for (const id of ids) {
    if (id === 'process') continue;
    try {
      builtins[id] = require(`node:${id}`);
    } catch {}
  }
  return builtins;
}

/**
 * Pure closed-world discovery over live Node (or injected sources for mutant tests):
 * - Family 1 (`legacyStream`): builtin exports & `process.*` where `instanceof stream`
 * - Family 2 (`webStream`): builtin exports & `globalThis` constructors matching the web-stream
 *   prototype predicate, deduplicated by constructor identity (`===`) with all paths recorded
 * - Family 3 (`streamLikeNonStream`): builtin exports & `globalThis` EventEmitter subclasses with
 *   `write`+`end` (or `read`/`pipe`), not in Families 1–2
 * Also returns `visited` containers for the Family 4 member-name walk.
 */
function discoverFamilies(sources) {
  const builtins = sources?.builtins ?? loadLiveNodeBuiltins();
  const processObj = sources?.processObj ?? process;
  const globalObj = sources?.globalObj ?? globalThis;

  const legacyPaths = [];
  const webByRef = new Map();
  const streamLikeByRef = new Map();
  const visited = new Map();

  const recordPath = (map, ref, path) => {
    let list = map.get(ref);
    if (!list) {
      list = [];
      map.set(ref, list);
    }
    if (!list.includes(path)) list.push(path);
  };

  const look = (path, v, depth) => {
    if (v === null || (typeof v !== 'object' && typeof v !== 'function')) return;
    if (isNodeStreamClass(v) || (isNodeStream(v) && !path.endsWith(' prototype'))) {
      legacyPaths.push(path);
    } else if (isWebStreamClass(v)) {
      recordPath(webByRef, v, path);
    } else if (isStreamLikeNonStreamClass(v)) {
      recordPath(streamLikeByRef, v, path);
    }
    if (!visited.has(v)) visited.set(v, path);
    if (depth === 0) return;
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

  for (const [id, mod] of Object.entries(builtins)) {
    look(id, mod, 2);
  }
  visited.set(processObj, 'process');
  for (const k of Object.getOwnPropertyNames(processObj)) {
    try {
      look(`process ${k}`, processObj[k], 0);
    } catch {}
  }
  for (const k of Object.getOwnPropertyNames(globalObj)) {
    let v;
    try {
      v = globalObj[k];
    } catch {
      continue;
    }
    if (typeof v !== 'function' || typeof v.prototype !== 'object' || v.prototype === null) {
      continue;
    }
    const gPath = `globalThis.${k}`;
    if (isWebStreamClass(v)) recordPath(webByRef, v, gPath);
    else if (isStreamLikeNonStreamClass(v)) recordPath(streamLikeByRef, v, gPath);
    if (!visited.has(v)) visited.set(v, gPath);
  }

  const legacyStream = [...new Set(legacyPaths)];
  const webStream = [...webByRef.values()].map((paths) => ({ entry: paths[0], paths }));
  const streamLikeNonStream = [...streamLikeByRef.values()].map((paths) => ({
    entry: paths[0],
    paths,
  }));

  return { legacyStream, webStream, streamLikeNonStream, visited };
}

/**
 * Family 4 closed-world member-name walk over every visited container (statics + prototypes) plus
 * any non-exported runtime prototypes (e.g. `FileHandle.prototype`).
 */
function discoverMatchingMembers(visited, extraPrototypes = []) {
  const members = new Set();
  const inspect = (owner, obj) => {
    if (!obj || (typeof obj !== 'object' && typeof obj !== 'function')) return;
    for (const k of Object.getOwnPropertyNames(obj)) {
      if (!MEMBER_NAME_RE.test(k)) continue;
      let desc;
      try {
        desc = Object.getOwnPropertyDescriptor(obj, k);
      } catch {
        continue;
      }
      if (!desc) continue;
      if (
        typeof desc.value === 'function' ||
        typeof desc.get === 'function' ||
        typeof desc.set === 'function'
      ) {
        members.add(`${owner}.${k}`);
      }
    }
  };
  for (const [ref, label] of visited) {
    if (label.endsWith(' prototype') || label.endsWith(' _events')) continue;
    inspect(label, ref);
    if (typeof ref === 'function' && ref.prototype && typeof ref.prototype === 'object') {
      inspect(`${label}.prototype`, ref.prototype);
    }
  }
  for (const [label, proto] of extraPrototypes) {
    inspect(label, proto);
  }
  return [...members].sort();
}

/**
 * Validates that a committed inventory + member audit matches the closed-world generated families
 * and member walk. Returns an array of human-readable violation strings (empty = valid).
 */
function validateEnumeration({ families, members, committedEntries, audit }) {
  const errors = [];
  const committedSet = new Set(committedEntries);
  const expectedByFamily = [
    ['legacyStream', families.legacyStream],
    ['webStream', families.webStream.map((w) => w.entry)],
    ['streamLikeNonStream', families.streamLikeNonStream.map((s) => s.entry)],
    ['handedAndExtra', families.handedAndExtra],
  ];
  const expectedSet = new Set();
  for (const [family, entries] of expectedByFamily) {
    for (const entry of entries) {
      expectedSet.add(entry);
      if (!committedSet.has(entry)) {
        errors.push(`missing ${family} entry in committed inventory: ${entry}`);
      }
    }
  }
  for (const entry of committedSet) {
    if (!expectedSet.has(entry)) {
      errors.push(`stale entry in committed inventory not produced by enumeration: ${entry}`);
    }
  }

  const factoryMap = audit?.factoryToEntries ?? {};
  const notSourceMap = audit?.notStreamSource ?? {};
  const memberSet = new Set(members);

  for (const m of members) {
    const inFactory = Object.prototype.hasOwnProperty.call(factoryMap, m);
    const inNot = Object.prototype.hasOwnProperty.call(notSourceMap, m);
    if (!inFactory && !inNot) {
      errors.push(
        `unaudited stream-matching member (neither factoryToEntries nor notStreamSource): ${m}`,
      );
    } else if (inFactory && inNot) {
      errors.push(`member listed in both factoryToEntries and notStreamSource: ${m}`);
    }
  }
  for (const [m, targets] of Object.entries(factoryMap)) {
    if (!memberSet.has(m)) errors.push(`stale factoryToEntries member not in live walk: ${m}`);
    if (!Array.isArray(targets) || targets.length === 0) {
      errors.push(`factoryToEntries[${m}] must name at least one entry`);
    } else {
      for (const t of targets) {
        if (!committedSet.has(t)) {
          errors.push(`factoryToEntries[${m}] references missing inventory entry: ${t}`);
        }
      }
    }
  }
  for (const [m, reason] of Object.entries(notSourceMap)) {
    if (!memberSet.has(m)) errors.push(`stale notStreamSource member not in live walk: ${m}`);
    if (typeof reason !== 'string' || reason.trim().length === 0) {
      errors.push(`notStreamSource[${m}] requires a non-empty reason`);
    }
  }
  return errors;
}

async function listAll() {
  const { legacyStream, webStream, streamLikeNonStream, visited } = discoverFamilies();
  const handed = [];
  for (const [entry, make] of Object.entries(HANDED)) {
    let v;
    try {
      v = make();
    } catch {
      continue;
    }
    if (isNodeStream(v)) handed.push(entry);
  }
  const handedAndExtra = [...handed, ...Object.keys(EXTRA_RUNTIME)];
  const entries = [
    ...new Set([
      ...legacyStream,
      ...webStream.map((w) => w.entry),
      ...streamLikeNonStream.map((s) => s.entry),
      ...handedAndExtra,
    ]),
  ];
  const aliases = {};
  for (const item of [...webStream, ...streamLikeNonStream]) {
    if (item.paths.length > 1) aliases[item.entry] = item.paths;
  }

  fs.writeFileSync('fh-proto-probe.txt', 'hi');
  const fh = await fs.promises.open('fh-proto-probe.txt', 'r');
  const fhProto = Object.getPrototypeOf(fh);
  await fh.close();
  try {
    fs.unlinkSync('fh-proto-probe.txt');
  } catch {}

  const members = discoverMatchingMembers(visited, [['fs.promises.FileHandle.prototype', fhProto]]);
  return {
    entries,
    families: { legacyStream, webStream, streamLikeNonStream, handedAndExtra },
    aliases,
    members,
  };
}

async function classify(entry, aliases) {
  const why = (e) =>
    `${e.name}${e.feature ? ` ${e.feature}` : e.code ? ` ${e.code}` : `: ${e.message}`}`;
  let v;
  try {
    if (entry in EXTRA_RUNTIME) {
      v = await EXTRA_RUNTIME[entry]();
    } else if (entry in HANDED) {
      v = HANDED[entry]();
    } else {
      const candidatePaths = aliases?.[entry] ?? [entry];
      // Also allow multi-path fallback for `stream/web <Name>` -> `globalThis.<Name>` when callers
      // pass plain entry lists without `--aliases`.
      const paths =
        candidatePaths.length === 1 && entry.startsWith('stream/web ')
          ? [entry, `globalThis.${entry.slice('stream/web '.length)}`]
          : candidatePaths;
      let lastErr;
      for (const p of paths) {
        try {
          const resolved = resolvePath(p);
          if (resolved !== undefined) {
            v = resolved;
            lastErr = undefined;
            break;
          }
        } catch (e) {
          lastErr = e;
        }
      }
      if (v === undefined && lastErr !== undefined) throw lastErr;
    }
  } catch (e) {
    return e && e.name === 'NotImplementedError' ? `ceiling ${why(e)}` : `absent ${why(e)}`;
  }
  if (v === undefined) return 'absent undefined';
  if (v === null) return 'absent null';
  if (typeof v === 'object' && typeof v.__preclassified === 'string') return v.__preclassified;
  if (isCoreStream(v)) return 'core';
  if (typeof v !== 'function') return `other ${v?.constructor?.name ?? typeof v}`;
  try {
    if (entry === 'fs ReadStream') fs.writeFileSync('handed-rs.txt', 'hello\n');
    const inst = Reflect.construct(v, ARGUMENTS[entry] ?? []);
    track(() => inst?.destroy?.());
  } catch (e) {
    if (e && e.name === 'NotImplementedError') return `ceiling ${why(e)}`;
  }
  return isCoreClass(v) ? 'core' : `other ${v.name}`;
}

module.exports = {
  MEMBER_NAME_RE,
  HANDED,
  EXTRA_RUNTIME,
  isNodeStreamClass,
  isWebStreamClass,
  isStreamLikeNonStreamClass,
  discoverFamilies,
  discoverMatchingMembers,
  validateEnumeration,
  listAll,
  classify,
};

const [cliMode, ...cliRawArgs] = process.argv.slice(2);
if (cliMode === 'list' || cliMode === 'classify') {
  let aliasesFile = null;
  const entries = [];
  for (const a of cliRawArgs) {
    if (a.startsWith('--aliases=')) aliasesFile = a.slice('--aliases='.length);
    else entries.push(a);
  }
  process.on('uncaughtException', () => {});
  (async () => {
    if (cliMode === 'list') {
      const result = await listAll();
      fs.writeSync(1, `\n@@LIST ${JSON.stringify(result.entries)}\n`);
      fs.writeSync(1, `@@FAMILIES ${JSON.stringify(result.families)}\n`);
      fs.writeSync(1, `@@ALIASES ${JSON.stringify(result.aliases)}\n`);
      fs.writeSync(1, `@@MEMBERS ${JSON.stringify(result.members)}\n`);
    } else {
      const aliases = aliasesFile ? JSON.parse(fs.readFileSync(aliasesFile, 'utf8')) : undefined;
      const out = {};
      for (const entry of entries) {
        out[entry] = await classify(entry, aliases);
      }
      const meta = {
        legacyStreamChain: stream.Readable.prototype instanceof stream,
      };
      fs.writeSync(1, `\n@@META ${JSON.stringify(meta)}\n`);
      fs.writeSync(1, `@@CLASSIFY ${JSON.stringify(out)}\n`);
    }
    for (const fn of CLEANUPS.splice(0).reverse()) {
      try {
        fn();
      } catch {}
    }
    setTimeout(() => process.exit(0), 50);
  })();
}
