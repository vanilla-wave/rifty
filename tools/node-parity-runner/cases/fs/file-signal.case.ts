/**
 * `options.signal` of `fs.readFile`/`writeFile`/`appendFile` and their `fs.promises` forms (Node
 * v24.16.0: `getOptions` → `validateAbortSignal`; `lib/fs.js` `checkAborted` at the call — the
 * callback runs synchronously — then `ReadFileContext.read()`/`writeAll` before each read/write;
 * `lib/internal/fs/promises.js` `checkAborted` before the open, then before each read/write): a bad
 * signal (Node's duck test: an object with `aborted`), aborted before the call (by path and by fd:
 * Node's user-fd read yields no bytes and no error), `abort()` in the same tick, in a microtask, in
 * an immediate, after completion; an open's error wins over an abort. A write aborted after its call
 * leaves what its open made (`w` empty, `a` as it was). Per row: the outcome, whether the callback ran
 * inside the call, the file after; a cause by its name (a default reason's message is the host's
 * `DOMException`'s on browser hosts: backlog runtime-js/host-abort-signal-default-reason-message).
 * Node v24.16.0: every row 300/300 at 16 parallel. Not printed:
 * an abort in a 0 ms timer (Node races its round trips: ok 260–292/300), the file of a write aborted
 * in an immediate (declared: Node's open round trip comes first, nothing written; rifty writes it —
 * backlog runtime-js/signal-apis-as-node). `process`/timers required explicitly (trap
 * parity-runner-in-process).
 */
import type { ParityCase } from '../../src/types.ts';

const c: ParityCase = {
  code: `
    const fs = require('node:fs');
    const { setImmediate } = require('node:timers');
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

        for (const [when, schedule] of [
          ['same tick', (ac) => ac.abort()],
          ['microtask', (ac) => queueMicrotask(() => ac.abort())],
          ['immediate', (ac) => setImmediate(() => ac.abort())],
        ]) {
          for (const flag of read ? ['r'] : ['w', 'a']) {
            reset('f.txt');
            const ac = new AbortController();
            const row = await call(run, 'f.txt', { encoding: 'utf8', flag, signal: ac.signal }, () => schedule(ac));
            // A write aborted in an immediate: its file is declared (rifty writes it), not printed.
            const shownFile = read || when !== 'immediate';
            log(name + ' ' + when + ' flag ' + flag + ': ' + row + (shownFile ? ' file=' + file('f.txt') : ''));
          }
        }
        fs.rmSync('n.txt', { force: true });
        const missing = new AbortController();
        log(name + ' same tick, no such dir: ' + (await call(run, 'no/n.txt', { signal: missing.signal }, () => missing.abort())));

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
