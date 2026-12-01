/**
 * `options.signal` of `fs.readFile`/`writeFile`/`appendFile` and their `fs.promises` forms (Node
 * v24.16.0: `getOptions` → `validateAbortSignal`; `lib/fs.js` `checkAborted` at the call — the
 * callback runs synchronously — then `ReadFileContext.read()`/`writeAll` before each read/write;
 * `lib/internal/fs/promises.js` `checkAborted` before the open, then after it, after its fstat and
 * before each read/write). Rows per API: a bad signal (Node's duck test: an object with `aborted`);
 * aborted before the call (by path, by fd — Node's user-fd read yields no bytes and no error — and
 * with a reason); `abort()` in the same tick, in a microtask (a write leaves what its open made: `w`
 * empty, `a` as it was), in an immediate (reads); after completion; a missing directory (an open's
 * error wins); a directory (a read's EISDIR comes after an abort, a write's at its open); a non-int32
 * number as a path; Node's read counts of `options.signal` and `aborted`; a view whose `buffer`
 * getter aborts (fs/promises checks again); a duck signal aborted in a microtask on an fd read.
 * Printed: the outcome, whether the callback ran inside the call, the file after; a cause by its
 * name (a default reason's message is the host's `DOMException`'s on browser hosts: backlog
 * runtime-js/host-abort-signal-default-reason-message). Node v24.16.0: one output in 300/300 runs
 * (sequential; the rows before the directory ones also at 16 parallel). Not here: an abort after the operation's turn, too late in rifty
 * (`file-signal-too-late-program.ts`, declared: backlog runtime-js/fs-async-op-io-rounds); an abort
 * in a 0 ms timer (Node races its round trips: ok 260–292/300). `process`/timers required explicitly
 * (trap parity-runner-in-process).
 */
import type { ParityCase } from '../../src/types.ts';

const c: ParityCase = {
  code: `
    const fs = require('node:fs');
    const { setImmediate } = require('node:timers');
    const { Buffer } = require('node:buffer');
    const log = (s) => console.log(s);
    const label = (e) =>
      e === null || e === undefined
        ? 'ok'
        : e.constructor.name + '|' + e.name + '|' + e.code + '|' + e.message +
          (e.cause !== undefined ? '|cause=' + (e.cause instanceof Error ? e.cause.name : String(e.cause)) : '');
    const shown = (v) => (typeof v === 'string' ? JSON.stringify(v) : v instanceof Uint8Array ? 'bytes ' + v.length : String(v));
    const file = (p) => (fs.existsSync(p) ? JSON.stringify(fs.readFileSync(p, 'utf8')) : 'absent');
    const turn = () => new Promise((r) => setImmediate(r));

    // [name, run(path, options, done(err, value))] — every API in its callback and promise form.
    const apis = [
      ['readFile', (p, o, done) => fs.readFile(p, o, done), true],
      ['writeFile', (p, o, done) => fs.writeFile(p, 'new', o, done), false],
      ['appendFile', (p, o, done) => fs.appendFile(p, '+', o, done), false],
      ['promises.readFile', (p, o, done) => fs.promises.readFile(p, o).then((v) => done(null, v), done), true],
      ['promises.writeFile', (p, o, done) => fs.promises.writeFile(p, 'new', o).then((v) => done(null, v), done), false],
      ['promises.appendFile', (p, o, done) => fs.promises.appendFile(p, '+', o).then((v) => done(null, v), done), false],
    ];

    /** One call; \`around(ac)\` runs right after it returns. Resolves with the printed row. */
    const call = (run, path, options, around) =>
      new Promise((resolve) => {
        let inside = true;
        let returned = 'returned';
        const done = (e, v) => resolve((inside ? 'sync ' : '') + label(e) + (e ? '' : ' ' + shown(v)));
        try {
          run(path, options, done);
        } catch (e) {
          resolve('threw ' + label(e));
        }
        inside = false;
        if (around) around();
      });

    (async () => {
      for (const [name, run, read] of apis) {
        const reset = (p) => fs.writeFileSync(p, 'old');
        for (const [kind, signal] of [
          ['null', null],
          ['number', 1],
          ['string', 's'],
          ['plain object', {}],
          ['function', () => {}],
          ['duck aborted', { aborted: true, reason: 'duck' }],
          ['duck live', { aborted: false }],
        ]) {
          reset('f.txt');
          log(name + ' signal ' + kind + ': ' + (await call(run, 'f.txt', { encoding: 'utf8', signal })) + ' file=' + file('f.txt'));
        }

        reset('f.txt');
        log(name + ' aborted before: ' + (await call(run, 'f.txt', { encoding: 'utf8', signal: AbortSignal.abort() })) + ' file=' + file('f.txt'));
        fs.rmSync('n.txt', { force: true });
        if (!read) log(name + ' aborted before, new file: ' + (await call(run, 'n.txt', { signal: AbortSignal.abort('why') })) + ' file=' + file('n.txt'));
        reset('f.txt');
        const reason = new Error('reason');
        log(name + ' aborted before, reason: ' + (await call(run, 'f.txt', { signal: AbortSignal.abort(reason) })) + ' file=' + file('f.txt'));
        if (!name.startsWith('promises.')) {
          reset('f.txt');
          const fd = fs.openSync('f.txt', 'r+');
          log(name + ' fd aborted before: ' + (await call(run, fd, { encoding: 'utf8', signal: AbortSignal.abort() })) + ' file=' + file('f.txt'));
          fs.closeSync(fd);
        }
        if (name === 'readFile') {
          // A duck signal aborted in a microtask: checked before the read, nothing consumed.
          reset('f.txt');
          const fd = fs.openSync('f.txt', 'r');
          const duck = { aborted: false };
          const row = await call(run, fd, { encoding: 'utf8', signal: duck }, () => queueMicrotask(() => { duck.aborted = true; }));
          const next = fs.readSync(fd, Buffer.alloc(16));
          fs.closeSync(fd);
          log(name + ' fd, duck aborted in a microtask: ' + row + ' next=' + next);
        }

        for (const [when, schedule] of [
          ['same tick', (ac) => ac.abort()],
          ['microtask', (ac) => queueMicrotask(() => ac.abort())],
          // A write aborted in an immediate is too late in rifty: declared (file-signal-too-late).
          ...(read ? [['immediate', (ac) => setImmediate(() => ac.abort())]] : []),
        ]) {
          for (const flag of read ? ['r'] : ['w', 'a']) {
            reset('f.txt');
            const ac = new AbortController();
            const row = await call(run, 'f.txt', { encoding: 'utf8', flag, signal: ac.signal }, () => schedule(ac));
            log(name + ' ' + when + ' flag ' + flag + ': ' + row + ' file=' + file('f.txt'));
          }
        }
        fs.rmSync('n.txt', { force: true });
        const missing = new AbortController();
        log(name + ' same tick, no such dir: ' + (await call(run, 'no/n.txt', { signal: missing.signal }, () => missing.abort())));
        // A directory: a read's EISDIR comes after its open, an abort before it; a write's at its open.
        fs.mkdirSync('d', { recursive: true });
        log(name + ' directory: ' + (await call(run, 'd', {})));
        for (const [when, schedule] of [
          ['same tick', (ac) => ac.abort()],
          ['immediate', (ac) => setImmediate(() => ac.abort())],
        ]) {
          const ac = new AbortController();
          log(name + ' directory, abort ' + when + ': ' + (await call(run, 'd', { signal: ac.signal }, () => schedule(ac))));
        }
        // \`encoding: 'buffer'\` (getOptions lets it through): lib/fs decodes after its read (an abort
        // first), fs/promises makes its StringDecoder right after its open, a write encodes at the call.
        for (const abort of [false, true]) {
          reset('f.txt');
          const ac = new AbortController();
          const row = await call(run, 'f.txt', { encoding: 'buffer', signal: ac.signal }, abort ? () => ac.abort() : undefined);
          log(name + ' encoding buffer' + (abort ? ', abort same tick' : '') + ': ' + row + ' file=' + file('f.txt'));
        }
        // Node's isFd is an int32: any other number is a path.
        for (const n of [1.5, 2 ** 31]) {
          log(name + ' path ' + n + ': ' + (await call(run, n, {})));
          log(name + ' path ' + n + ', aborted before: ' + (await call(run, n, { signal: AbortSignal.abort() })));
        }
        // How often Node reads \`options.signal\` and \`signal.aborted\` (a live signal).
        // By fd: readFile only (a write to an fd: backlog runtime-js/fs-write-file-family-fd-target).
        for (const target of name === 'readFile' ? ['path', 'fd'] : ['path']) {
          reset('f.txt');
          const n = { signal: 0, aborted: 0 };
          const signal = { get aborted() { n.aborted++; return false; } };
          const options = { encoding: 'utf8', get signal() { n.signal++; return signal; } };
          const fd = target === 'fd' ? fs.openSync('f.txt', 'r+') : undefined;
          const row = await call(run, fd ?? 'f.txt', options);
          if (fd !== undefined) fs.closeSync(fd);
          log(name + ' reads by ' + target + ': ' + row + ' signal=' + n.signal + ' aborted=' + n.aborted);
        }
        if (read) {
          // One \`aborted\` check per 512 KiB chunk (a live signal; 600 KiB and 3 MiB).
          for (const size of [600 * 1024, 3 * 1024 * 1024]) {
            fs.writeFileSync('big.bin', Buffer.alloc(size, 1));
            const n = { aborted: 0 };
            const signal = { get aborted() { n.aborted++; return false; } };
            const row = await call(run, 'big.bin', { signal });
            log(name + ' ' + size + ' bytes: ' + row + ' aborted=' + n.aborted);
          }
          fs.rmSync('big.bin');
          // The open comes before the late reads: a missing path whose signal getter throws on its 4th read.
          let k = 0;
          const missingOptions = { get signal() { if (++k === 4) throw new Error('getter'); return new AbortController().signal; } };
          log(name + ' missing, getter throws on read 4: ' + (await call(run, 'missing/f.txt', missingOptions)) + ' reads=' + k);
          // A late \`encoding\` read renames the file: the read already has its bytes (Node: its fd's).
          if (name === 'promises.readFile') {
            reset('f.txt');
            let j = 0;
            const renaming = { get encoding() { if (++j === 3) fs.renameSync('f.txt', 'g.txt'); return 'utf8'; } };
            log(name + ' renamed at its late encoding read: ' + (await call(run, 'f.txt', renaming)) + ' reads=' + j);
            fs.rmSync('g.txt', { force: true });
          }
        }
        if (!read && name.startsWith('promises.')) {
          // fs/promises validates \`signal\` again after its data step: a Proxy's \`has\` traps, and a
          // getter that gives \`{}\` on that later read (Node: its unnamed validator's own assertion).
          reset('f.txt');
          let traps = 0;
          // A duck: a host's native AbortSignal behind a Proxy fails its brand check on browser hosts
          // (host-signal-proxy-program.ts, backlog runtime-js/host-abort-signal-proxy-brand-check).
          const proxied = new Proxy({ aborted: false }, { has: (t, k) => (traps++, Reflect.has(t, k)) });
          log(name + ' proxy signal: ' + (await call(run, 'f.txt', { signal: proxied })) + ' has=' + traps);
          reset('f.txt');
          let k = 0;
          const late = { get signal() { return ++k === 3 ? {} : new AbortController().signal; } };
          log(name + ' signal {} on its 3rd read: ' + (await call(run, 'f.txt', late)) + ' reads=' + k);
        }
        // fs/promises checks again after reading its handle's view of the bytes.
        if (!read && name.startsWith('promises.')) {
          reset('f.txt');
          const ac = new AbortController();
          const bytes = new Uint8Array([65]);
          const buffer = bytes.buffer;
          Object.defineProperty(bytes, 'buffer', { get() { ac.abort(); return buffer; } });
          const done = (e) => e;
          const r = await (name === 'promises.writeFile' ? fs.promises.writeFile : fs.promises.appendFile)('f.txt', bytes, { signal: ac.signal }).then(() => null, done);
          log(name + ' aborted reading its view: ' + label(r) + ' file=' + file('f.txt'));
        }

        reset('f.txt');
        const ac = new AbortController();
        log(name + ' live: ' + (await call(run, 'f.txt', { encoding: 'utf8', signal: ac.signal })) + ' file=' + file('f.txt'));
        ac.abort();
        await turn();
        log(name + ' aborted after completion: ' + ac.signal.aborted + ' file=' + file('f.txt'));
      }
      log('end');
    })();
  `,
};

export default c;
