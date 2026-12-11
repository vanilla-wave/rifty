// Classification of every object that is a stream in Node v24.16.0, plus browser/host runtime
// stream objects (`http`, `https`, `net`, upgrade sockets, `child_process`, `worker_threads`,
// `fs.FileHandle`, `stream/web`).
//
// Modes:
//   node classify.cjs list
//     Runs on live Node v24.16.0: prints JSON array of every entry (live builtin walk + process +
//     HANDED + EXTRA_RUNTIME).
//   node classify.cjs classify [--extra-only] [entries...]
//     Classifies each entry on the current host as:
//       core | ceiling <NotImplementedError ...> | absent <error|undefined> | other <Class>
//     Also prints a `@@META` line with `legacyStreamChain` (whether Readable.prototype instanceof Stream).
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const stream = require('node:stream');

const [mode, ...rawArgs] = process.argv.slice(2);
const entries = rawArgs;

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

/** Extra runtime objects beyond isolate-host's 59-entry list (sync or async). */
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
  'stream/web ReadableStream': () => new (require('node:stream/web').ReadableStream)(),
  'stream/web WritableStream': () => new (require('node:stream/web').WritableStream)(),
  'stream/web TransformStream': () => new (require('node:stream/web').TransformStream)(),
  'stream/web TextEncoderStream': () => new (require('node:stream/web').TextEncoderStream)(),
  'stream/web TextDecoderStream': () => new (require('node:stream/web').TextDecoderStream)(),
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
};

const ARGUMENTS = {
  'crypto Hash': ['sha256'],
  'crypto Hmac': ['sha256', 'k'],
  'fs ReadStream': ['handed-rs.txt'],
  'fs WriteStream': ['constructed-ws.txt'],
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
    if (isNodeStreamClass(v) || (isNodeStream(v) && !path.endsWith(' prototype'))) found.push(path);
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
    if (isNodeStream(v)) handed.push(entry);
  }
  return [...new Set(found), ...handed, ...Object.keys(EXTRA_RUNTIME)];
}

async function classify(entry) {
  const why = (e) =>
    `${e.name}${e.feature ? ` ${e.feature}` : e.code ? ` ${e.code}` : `: ${e.message}`}`;
  let v;
  try {
    if (entry in EXTRA_RUNTIME) v = await EXTRA_RUNTIME[entry]();
    else if (entry in HANDED) v = HANDED[entry]();
    else v = at(entry);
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

process.on('uncaughtException', () => {});

(async () => {
  if (mode === 'list') {
    const out = list();
    fs.writeSync(1, `\n@@LIST ${JSON.stringify(out)}\n`);
  } else {
    const out = {};
    for (const entry of entries) {
      out[entry] = await classify(entry);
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
