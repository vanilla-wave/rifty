// `node ops.cjs list` -> prints JSON `[ops, objects]` (exact 26 ops of isolate-host's
// `stream-object-ops.cjs`).
// `node ops.cjs <op> <name> [--core=<path>]` -> runs one operation over one object.
// When `--core=<path>` is given, loads `createNodeStreamCore` from that CJS bundle inside the
// guest realm (for Workbench / SDK 3rd column without product changes).
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');

const rawArgs = process.argv.slice(2);
let corePath = null;
let outFile = null;
const positional = [];
for (const a of rawArgs) {
  if (a.startsWith('--core=')) corePath = a.slice('--core='.length);
  else if (a.startsWith('--out=')) outFile = a.slice('--out='.length);
  else positional.push(a);
}
const [op, name] = positional;

const stream =
  globalThis.__bsoCoreStream ??
  (corePath ? require(corePath).createGuestStreamCore(process) : require('node:stream'));
const { compose, Duplex, Readable, Writable, PassThrough, finished, pipeline, addAbortSignal } =
  stream;

// Hang bound applied strictly AFTER object factory setup has settled (never includes server listen,
// handshake, or child-process spawn latency). Measured max non-hang post-factory settle on a
// loaded 4-core run (`taskset -c 0-3`, 751 Node+rifty samples): 44 ms (`addAbortSignal fs.ReadStream`;
// next: `pipeInto` 27 ms, all other ops <= 13 ms). 350 ms gives 7.9x margin (>= 2x required).
const OP_HANG_MS = 350;
const FACTORY_TIMEOUT_MS = 10_000;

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
let hasOpenServer = false;

function openHttpPair() {
  hasOpenServer = true;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('http pair setup timeout')),
      FACTORY_TIMEOUT_MS,
    );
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
      if (server.unref) server.unref();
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
        resolve({ server, serverReq, serverRes, clientReq, clientRes });
      });
      clientReq.end();
    });
  });
}

function openServerRequestResponse() {
  hasOpenServer = true;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('http server setup timeout')),
      FACTORY_TIMEOUT_MS,
    );
    if (timer.unref) timer.unref();
    const server = http.createServer((req, res) => {
      clearTimeout(timer);
      resolve({ server, req, res });
    });
    server.on('error', reject);
    track(() => {
      try {
        server.close();
      } catch {}
    });
    server.listen({ port: 0, host: '127.0.0.1' }, () => {
      if (server.unref) server.unref();
      const { port } = server.address();
      const clientReq = http.get({ host: '127.0.0.1', port, path: '/', agent: false }, (cres) => {
        cres.resume();
        cres.on('error', () => {});
      });
      clientReq.on('error', () => {});
      track(() => {
        try {
          clientReq.destroy?.();
        } catch {}
      });
    });
  });
}

function openLiveClientRequest() {
  hasOpenServer = true;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('client request setup timeout')),
      FACTORY_TIMEOUT_MS,
    );
    if (timer.unref) timer.unref();
    const server = http.createServer((req, res) => {
      req.resume();
      req.on('end', () => res.end('ok'));
    });
    server.on('error', reject);
    track(() => {
      try {
        server.close();
      } catch {}
    });
    server.listen({ port: 0, host: '127.0.0.1' }, () => {
      if (server.unref) server.unref();
      const { port } = server.address();
      clearTimeout(timer);
      const cr = http.request({
        host: '127.0.0.1',
        port,
        path: '/post',
        method: 'POST',
        agent: false,
      });
      cr.on('response', (cres) => {
        cres.resume();
        cres.on('error', () => {});
      });
      track(() => {
        try {
          cr.destroy?.();
        } catch {}
      });
      resolve(cr);
    });
  });
}

function openUpgradePair() {
  hasOpenServer = true;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('upgrade setup timeout')), FACTORY_TIMEOUT_MS);
    if (timer.unref) timer.unref();
    let serverSocket;
    const server = http.createServer();
    server.on('error', reject);
    server.on('upgrade', (_req, socket) => {
      serverSocket = socket;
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
      if (server.unref) server.unref();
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
}

function openNetServerSocket() {
  hasOpenServer = true;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('net setup timeout')), FACTORY_TIMEOUT_MS);
    if (timer.unref) timer.unref();
    const server = net.createServer((sock) => {
      clearTimeout(timer);
      track(() => {
        try {
          sock.destroy?.();
        } catch {}
      });
      resolve(sock);
    });
    server.on('error', reject);
    track(() => {
      try {
        server.close();
      } catch {}
    });
    server.listen(0, '127.0.0.1', () => {
      if (server.unref) server.unref();
      const { port } = server.address();
      const req = http.get({ host: '127.0.0.1', port, path: '/x', agent: false }, (cres) => {
        cres.resume();
        cres.on('error', () => {});
      });
      req.on('error', () => {});
      track(() => {
        try {
          req.destroy?.();
        } catch {}
      });
    });
  });
}

const OBJECTS = {
  'process.stdout': () => process.stdout,
  'process.stderr': () => process.stderr,
  'process.stdin': () => process.stdin,
  'crypto.Hash': () => crypto.createHash('sha256'),
  'crypto.Hmac': () => crypto.createHmac('sha256', 'k'),
  'fs.ReadStream': () => {
    fs.writeFileSync('op-rs.txt', 'hello\n');
    return fs.createReadStream('op-rs.txt');
  },
  'fs.WriteStream': () => fs.createWriteStream('op-ws.txt'),
  'http.ServerResponse': async () => (await openServerRequestResponse()).res,
  'http.ClientRequest': () => openLiveClientRequest(),
  'req.socket': async () => (await openServerRequestResponse()).req.socket,
  'clientRes.socket': async () => (await openHttpPair()).clientRes.socket,
  WebSocketUpgradeSocket: async () => (await openUpgradePair()).serverSocket,
  WebSocketClientSocket: async () => (await openUpgradePair()).clientSocket,
  'net.Server socket': () => openNetServerSocket(),
  'net.Socket': () => new net.Socket(),
  'stream/web.ReadableStream': () =>
    new (require('node:stream/web').ReadableStream)({
      start(c) {
        c.enqueue(new Uint8Array([97, 98]));
        c.close();
      },
    }),
  'stream/web.WritableStream': () =>
    new (require('node:stream/web').WritableStream)({
      write() {},
    }),
  'stream/web.TransformStream': () => new (require('node:stream/web').TransformStream)(),
  'stream/web.CompressionStream': () => new globalThis.CompressionStream('gzip'),
  'stream/web.DecompressionStream': () => new globalThis.DecompressionStream('gzip'),
  'child.process.stdin (same-realm)': null,
  'child.process.stdout (same-realm)': null,
  'child.process.stderr (same-realm)': null,
};

const CHILD_STDIO_PROP = {
  'child.process.stdin (same-realm)': 'stdin',
  'child.process.stdout (same-realm)': 'stdout',
  'child.process.stderr (same-realm)': 'stderr',
};

const EXTRA_OBJECTS = {
  'child.stdin': () => {
    hasOpenServer = true;
    // Stay open past the OP_HANG_MS (350 ms) op window (CLEANUPS kills the child after each op) so
    // neither live Node nor browser Worker boot latency races child exit against the op deadline.
    fs.writeFileSync('op-child.cjs', 'setTimeout(() => {}, 5000);\n');
    const c = require('node:child_process').spawn('node', ['op-child.cjs']);
    c.on('error', () => {});
    c.stdout?.resume();
    c.stderr?.resume();
    track(() => {
      try {
        c.kill?.();
      } catch {}
    });
    return c.stdin;
  },
};

const getObjectFactory = (objName) => OBJECTS[objName] ?? EXTRA_OBJECTS[objName];

const e2s = (e) => (e ? (e.code ?? (e.feature ? `${e.name} ${e.feature}` : e.name)) : String(e));
let activeL = [];
const UNSETTLED = 'does not settle';
let emitted = false;
const say = (v) => {
  if (emitted) return;
  emitted = true;
  const line = `@@${op} ${name} => ${v}\n`;
  if (outFile) fs.writeFileSync(outFile, line);
  else fs.writeSync(1, `\n${line}`);
};
process.on('uncaughtException', (e) => {
  const targetLog = globalThis.__bsoActiveLog ?? activeL;
  targetLog.push(`uncaught ${e2s(e)}`);
});
const makeOps = (log, heardStreams) => {
  const heard = (d) => {
    d?.on?.('error', (e) => log.push(`error ${e2s(e)}`));
    if (heardStreams && d && typeof d.once === 'function') heardStreams.push(d);
    return d;
  };
  const read = async (d) => {
    let out = '';
    for await (const c of heard(d)) out += Buffer.from(c).toString('latin1').slice(0, 5);
    return `ended ${JSON.stringify(out)}`;
  };
  const cb = (f) => new Promise((done) => f((...a) => done(`cb ${e2s(a[0])}`)));
  const shape = (d, o) =>
    `same=${d === o} readable=${d.readable} writable=${d.writable} ${d.readableEnded}/${d.writableEnded}`;
  const sink = () => new PassThrough().resume();

  // Exact same 26 operations as `packages/isolate-host/tests/fixtures/stream-core/stream-object-ops.cjs`.
  return {
    predicates: (o) =>
      [
        stream.isReadable(o),
        stream.isWritable(o),
        stream.isDisturbed(o),
        stream.isErrored(o),
      ].join(),
    finished: (o) => cb((f) => finished(o, f)),
    finishedOnFinish: (o) =>
      cb((f) => {
        finished(o, f);
        o.emit('finish');
      }),
    pipelineInto: (o) => cb((f) => pipeline(Readable.from(['P']), o, f)),
    pipelineFrom: (o) => cb((f) => pipeline(o, sink(), f)),
    pipeInto: (o) => {
      const s = Readable.from(['p']);
      s.pipe(o, { end: false });
      return new Promise((done) => s.on('end', () => setTimeout(done, 20, 'source ended')));
    },
    pipeFrom: (o) => {
      const s = sink();
      o.pipe(s);
      return new Promise((done) => s.on('finish', () => done('sink finished')));
    },
    addAbortSignal: (o) => {
      const ac = new AbortController();
      o.on?.('error', (e) => log.push(`error ${e2s(e)}`));
      o.on?.('close', () => log.push('close'));
      const same = addAbortSignal(ac.signal, o) === o;
      ac.abort();
      return new Promise((done) => setTimeout(done, 40, `same=${same}`));
    },
    writableToWeb: (o) => Object.prototype.toString.call(Writable.toWeb(o)),
    readableToWeb: (o) => Object.prototype.toString.call(Readable.toWeb(o)),
    compose: (o) => shape(heard(compose(o)), o),
    composeRead: (o) => read(compose(o)),
    composeWrite: (o) => cb((f) => heard(compose(o)).write('W', f)),
    composeEnd: (o) => {
      const d = heard(compose(o));
      return d === o ? 'same' : cb((f) => d.end('E', f));
    },
    composeFinished: (o) => cb((f) => finished(heard(compose(o)), f)),
    composeInto: (o) => shape(heard(compose(new PassThrough(), o)), o),
    composeIntoEnd: (o) => cb((f) => heard(compose(new PassThrough(), o)).end('T', f)),
    composeOutOf: (o) => read(compose(o, new PassThrough())),
    from: (o) => shape(heard(Duplex.from(o)), o),
    fromRead: (o) => read(Duplex.from(o)),
    fromEnd: (o) => {
      const d = heard(Duplex.from(o));
      return d === o ? 'same' : cb((f) => d.end('F', f));
    },
    pairWritable: (o) =>
      shape(heard(Duplex.from({ readable: Readable.from(['x']), writable: o })), o),
    pairWrite: (o) =>
      cb((f) => heard(Duplex.from({ readable: Readable.from(['x']), writable: o })).write('D', f)),
    pairRead: (o) => read(Duplex.from({ readable: o, writable: new PassThrough() })),
    forAwait: (o) => read(o),
    readableFrom: (o) => read(Readable.from(o)),
  };
};
const OPS = makeOps(activeL);

function runChildStdioOp(opName, objName, prop) {
  return new Promise((resolve) => {
    const resFile = `child-op-${prop}-${opName}-${Math.random().toString(36).slice(2, 8)}.txt`;
    const scriptPath = process.argv[1] || 'ops.cjs';
    // In rifty's same-realm fallback, the child shares globalThis with the parent while its own
    // `require('node:stream')` bypasses parent module-loader overrides; passing the active core
    // stream via globalThis measures the real generated core over the child's stdio object. In
    // live Node the child is a separate OS process and ignores the parent's globalThis.
    const prevCore = globalThis.__bsoCoreStream;
    globalThis.__bsoCoreStream = stream;
    let settled = false;
    const done = (val) => {
      if (settled) return;
      settled = true;
      globalThis.__bsoCoreStream = prevCore;
      try {
        fs.unlinkSync(resFile);
      } catch {}
      resolve(val);
    };
    const c = require('node:child_process').spawn('node', [
      scriptPath,
      'child-op',
      opName,
      prop,
      `--out=${resFile}`,
    ]);
    c.on('error', (e) => done(`threw ${e2s(e)}`));
    c.stdout?.resume();
    c.stderr?.resume();
    // Match `runInNode` (top-level `process.stdin`): close stdin pipe so EOF state is apples-to-apples.
    try {
      c.stdin?.end();
    } catch {}
    const guard = setTimeout(() => {
      try {
        c.kill?.();
      } catch {}
      done('child-op parent timeout');
    }, FACTORY_TIMEOUT_MS);
    c.on('close', () => {
      clearTimeout(guard);
      let raw = '';
      try {
        raw = fs.readFileSync(resFile, 'utf8');
      } catch {}
      const prefix = `@@${opName} ${objName} => `;
      const line = raw.split(/\r?\n/).find((l) => l.startsWith(prefix));
      done(line !== undefined ? line.slice(prefix.length) : 'no line');
    });
  });
}

if (op === 'list') {
  console.log(JSON.stringify([Object.keys(OPS), Object.keys(OBJECTS)]));
} else if (op === 'child-op') {
  // Runs one operation inside a spawned child process on `process.<prop>` (`stdin|stdout|stderr`).
  const [, childOpName, prop] = positional;
  const objName = `child.process.${prop} (same-realm)`;
  const opLog = [];
  activeL = opLog;
  const prevLog = globalThis.__bsoActiveLog;
  globalThis.__bsoActiveLog = opLog;
  const ops = makeOps(opLog);
  let childEmitted = false;
  let v;
  const emitChild = (timedOut) => {
    if (childEmitted) return;
    childEmitted = true;
    globalThis.__bsoActiveLog = prevLog;
    if (v === undefined) {
      v = opLog.some((l) => l.startsWith('uncaught ')) ? 'throws uncaught, unsettled' : UNSETTLED;
    }
    const line = `@@${childOpName} ${objName} => ${v}${opLog.length > 0 ? ` [${opLog.join('; ')}]` : ''}\n`;
    if (outFile) fs.writeFileSync(outFile, line);
    else fs.writeSync(1, `\n${line}`);
    if (timedOut) {
      process.exitCode = 0;
      process.exit(0);
    }
  };
  const hangTimer = setTimeout(() => emitChild(true), OP_HANG_MS);
  (async () => {
    try {
      v = await ops[childOpName](process[prop]);
    } catch (e) {
      v = `threw ${e2s(e)}`;
    }
    clearTimeout(hangTimer);
    setTimeout(() => emitChild(true), 50);
  })();
  process.on('exit', () => emitChild(false));
} else if (op === 'batch') {
  // Runs all 26 ops sequentially in one process for a stateless factory object (or a child-spawned
  // stdio object). Hang timer starts strictly AFTER `await factory()` settles so server/worker
  // startup latency is never misclassified as a stream hang.
  (async () => {
    const results = {};
    const childProp = CHILD_STDIO_PROP[name];
    const factory = getObjectFactory(name);
    for (const opName of Object.keys(OPS)) {
      if (childProp) {
        results[opName] = await runChildStdioOp(opName, name, childProp);
        continue;
      }
      const opLog = [];
      const heardStreams = [];
      activeL = opLog;
      const ops = makeOps(opLog, heardStreams);
      let v;
      let timedOut = false;
      let target;
      let factoryErr;
      try {
        target = await Promise.race([
          Promise.resolve().then(() => factory()),
          new Promise((_, rej) => {
            const ft = setTimeout(
              () => rej(new Error(`factory setup timeout (${FACTORY_TIMEOUT_MS}ms)`)),
              FACTORY_TIMEOUT_MS,
            );
            if (ft.unref) ft.unref();
          }),
        ]);
      } catch (e) {
        factoryErr = e;
      }
      if (factoryErr !== undefined) {
        v = `threw ${e2s(factoryErr)}`;
      } else {
        const runOne = (async () => {
          try {
            v = await ops[opName](target);
          } catch (e) {
            v = `threw ${e2s(e)}`;
          }
        })();
        let hangTimer;
        await Promise.race([
          runOne.finally(() => clearTimeout(hangTimer)),
          new Promise((resolve) => {
            hangTimer = setTimeout(() => {
              timedOut = true;
              resolve();
            }, OP_HANG_MS);
          }),
        ]);
        if (!timedOut) {
          // Deterministically await close on any destroyed `heard(d)` stream (e.g. `composeRead
          // fs.WriteStream` whose libuv `fs.open` + `ABORT_ERR` + `close` can arrive after a fixed
          // 50 ms tail under load) before reading `opLog`.
          const closing = heardStreams.filter((d) => d.destroyed && !d.closed);
          if (closing.length > 0) {
            await Promise.race([
              Promise.all(
                closing.map(
                  (d) =>
                    new Promise((resolve) => {
                      if (d.closed) resolve();
                      else d.once('close', resolve);
                    }),
                ),
              ),
              new Promise((resolve) => setTimeout(resolve, 2000)),
            ]);
          }
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
      }
      if (v === undefined)
        v = opLog.some((l) => l.startsWith('uncaught ')) ? 'throws uncaught, unsettled' : UNSETTLED;
      results[opName] = `${v}${opLog.length > 0 ? ` [${opLog.join('; ')}]` : ''}`;
      activeL = [];
      for (const fn of CLEANUPS.splice(0).reverse()) {
        try {
          fn();
        } catch {}
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const line = `@@BATCH ${JSON.stringify(results)}\n`;
    if (outFile) fs.writeFileSync(outFile, line);
    else fs.writeSync(1, `\n${line}`);
    process.exitCode = 0;
    setTimeout(() => process.exit(0), 0);
  })();
} else {
  const childProp = CHILD_STDIO_PROP[name];
  if (childProp) {
    (async () => {
      const val = await runChildStdioOp(op, name, childProp);
      say(val);
      process.exitCode = 0;
      process.exit(0);
    })();
  } else {
    let v;
    const finish = (timedOut) => {
      if (v === undefined)
        v = activeL.some((l) => l.startsWith('uncaught '))
          ? 'throws uncaught, unsettled'
          : UNSETTLED;
      say(`${v}${activeL.length > 0 ? ` [${activeL.join('; ')}]` : ''}`);
      for (const fn of CLEANUPS.splice(0).reverse()) {
        try {
          fn();
        } catch {}
      }
      if (timedOut || hasOpenServer) {
        process.exitCode = 0;
        process.exit(0);
      }
    };

    (async () => {
      let target;
      try {
        target = await Promise.race([
          Promise.resolve().then(() => getObjectFactory(name)()),
          new Promise((_, rej) => {
            const ft = setTimeout(
              () => rej(new Error(`factory setup timeout (${FACTORY_TIMEOUT_MS}ms)`)),
              FACTORY_TIMEOUT_MS,
            );
            if (ft.unref) ft.unref();
          }),
        ]);
      } catch (e) {
        v = `threw ${e2s(e)}`;
        finish(true);
        return;
      }

      // Bound hangs strictly AFTER factory setup has settled. Unref'd so an idle event loop exits
      // immediately via `process.on('exit')`.
      const hangTimer = setTimeout(() => finish(true), OP_HANG_MS);
      if (hangTimer.unref) hangTimer.unref();

      try {
        v = await OPS[op](target);
      } catch (e) {
        v = `threw ${e2s(e)}`;
      }
      clearTimeout(hangTimer);
      if (hasOpenServer) {
        // Allow deferred nextTick/microtask error or close listeners to fire before closing server.
        const tail = setTimeout(() => finish(true), 60);
        if (tail.unref) tail.unref();
      }
    })();

    process.on('exit', () => {
      if (!emitted) {
        if (v === undefined)
          v = activeL.some((l) => l.startsWith('uncaught '))
            ? 'throws uncaught, unsettled'
            : UNSETTLED;
        say(`${v}${activeL.length > 0 ? ` [${activeL.join('; ')}]` : ''}`);
      }
      process.exitCode = 0;
    });
  }
}
