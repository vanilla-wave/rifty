/**
 * `Readable` before the exit (PR #486 round 9): that PR is about the exit, so until a process is
 * exiting a stream behaves as on `main`. Programs are generated (source × listeners × act × when,
 * and single shapes the reviews found), run many to an isolate, and compared with the column
 * recorded from `main` (`streams-before-exit-main.json`; record: `recordBeforeExit(build)` through
 * `docs/backlog/distribution/reference/isolate-host-exit-differential-probe.mjs before <dist>`).
 * The core is replaced by Node's in `backlog/runtime-js/stream-core-node-sources`: record again there.
 */
interface Api {
  runCode(
    code: string,
    options: { timeoutMs: number },
  ): Promise<{ stdout: string; stderr: string; exitCode: number | null }>;
}

const SOURCES: Readonly<Record<string, string>> = {
  manual: 'const r = new S.Readable({ read() {} });',
  from: "const r = S.Readable.from(['a', 'b']);",
  pass: 'const r = new S.PassThrough();',
  duplex: 'const r = new S.Duplex({ read() {}, write(c, e, cb) { cb() } });',
  objects: 'const r = new S.Readable({ objectMode: true, read() {} });',
  pulls:
    'let n = 0; const r = new S.Readable({ read() { if (n < 3) this.push(String(n++)); else this.push(null) } });',
};
const LISTENERS: Readonly<Record<string, string>> = {
  none: '',
  data: "r.on('data', (d) => L('d', d));",
  readable: "r.on('readable', f);",
  dataReadable: "r.on('data', (d) => L('d', d)); r.on('readable', f);",
  readableData: "r.on('readable', f); r.on('data', (d) => L('d', d));",
  prepended: "r.on('data', (d) => L('d', d)); r.prependListener('readable', f);",
  onceData: "r.once('data', (d) => L('d', d));",
  onceReadable: "r.once('readable', f); r.on('data', (d) => L('d', d));",
};
const ACTS: Readonly<Record<string, string>> = {
  none: '',
  pause: 'r.pause();',
  pauseResume: 'r.pause(); r.resume();',
  resume: 'r.resume();',
  resumeTwice: 'r.resume(); r.resume(); r.pause(); r.resume();',
  destroy: "r.destroy(); r.on('data', (d) => L('late', d));",
  destroyError: "r.destroy(new Error('x')); r.resume();",
  off: "r.off('readable', f);",
  removeAll: "r.removeAllListeners('readable');",
  removeEvery: 'r.removeAllListeners();',
  iterate:
    "(async () => { for await (const c of r) L('i', c); L('done') })().catch((e) => L('ie', e.message));",
  iterateBreak:
    "(async () => { for await (const c of r) { L('i', c); break } L('broke', r.destroyed); r.on('data', (d) => L('late', d)) })().catch((e) => L('ie', e.message));",
  iteratorKeep:
    "(async () => { const it = r.iterator({ destroyOnReturn: false }); L('n', (await it.next()).value); await it.return(); r.on('data', (d) => L('late', d)) })().catch((e) => L('ie', e.message));",
  iteratorIdle: 'r[Symbol.asyncIterator]();',
  pipe: "r.pipe(new S.Writable({ write(c, e, cb) { L('w', c); cb() } }));",
  pipeSlow:
    "r.pipe(new S.Writable({ highWaterMark: 1, write(c, e, cb) { L('w', c); setTimeout(cb, 1) } }));",
  unpipe:
    "{ const w = new S.Writable({ write(c, e, cb) { L('w', c); cb() } }); r.pipe(w); setTimeout(() => { r.unpipe(w); L('fl', r.readableFlowing) }, 1) }",
  throwsOnResume: "r.on('resume', () => { throw new Error('rx') }); r.resume();",
};
const FEED = `if (typeof r.write === 'function') { try { r.write('p'); r.write('q'); later(3, () => r.end()) } catch (e) { L('we', e.message) } }
 else if (!r.readableEnded && !r.destroyed && r.fed !== true) { try { r.push('p'); r.push('q'); later(3, () => { if (!r.destroyed) r.push(null) }) } catch (e) { L('pe', e.message) } }`;
const WHEN: Readonly<Record<string, (act: string) => string>> = {
  sync: (act) => `${act} FEED`,
  microtask: (act) => `queueMicrotask(() => { ${act} }); FEED`,
  timer: (act) => `FEED; setTimeout(() => { ${act} }, 1);`,
};
const OBSERVE =
  "for (const e of ['resume', 'pause', 'end', 'close', 'finish', 'pipe', 'unpipe']) r.on(e, () => L(e)); r.on('error', (e) => L('error', e.message));";

const MANUAL = SOURCES.manual;
const PULLS = SOURCES.pulls;
const READS = "r.on('data', (d) => L('d', d)); r.on('end', () => L('end'));";

/** Single shapes: the reviews' (rounds 8 to 10) and what a program can read off the objects. */
const SHAPES: Readonly<Record<string, string>> = {
  order:
    "const r = S.Readable.from(['a', 'b']); r.on('resume', () => L('resume')); r.on('data', (d) => L('d', d)); L('sync'); process.nextTick(() => L('tick')); queueMicrotask(() => L('mt')); setImmediate(() => L('im'));",
  flowing:
    "const r = new S.Readable({ read() {} }); L(r.readableFlowing); r.on('data', () => {}); L(r.readableFlowing); r.pause(); L(r.readableFlowing); r.resume(); L(r.readableFlowing); r.on('readable', () => {}); L(r.readableFlowing); r.removeAllListeners('readable'); L(r.readableFlowing); later(2, () => L(r.readableFlowing));",
  subclass:
    "class R extends S.Readable { on(e, f) { L('on', String(e)); return super.on(e, f) } removeListener(e, f) { L('rl', String(e)); return super.removeListener(e, f) } off(e, f) { L('off', String(e)); return super.off(e, f) } } const r = new R({ read() {} }); const f = () => {}; r.on('data', f); r.removeListener('data', f); r.off('data', f); r.once('end', f); r.push('a'); r.push(null);",
  subclassIterated:
    "class R extends S.Readable { on(e, f) { L('on', String(e)); return super.on(e, f) } pause() { L('pause'); return super.pause() } } const r = new R({ read() {} }); (async () => { for await (const x of r) L('i', x) })(); r.push('a'); r.push(null);",
  newListener:
    "const r = new S.Readable({ read() {} }); r.on('newListener', (e) => L('nl', String(e))); r.on('removeListener', (e) => L('rm', String(e))); r.on('data', (d) => L('d', d)); r.prependListener('readable', () => L('rd')); r.removeAllListeners('readable'); r.push('a'); r.push(null);",
  counts:
    "const r = new S.Readable({ read() {} }); const f = () => {}; r.on('data', f); r.on('readable', f); r.prependOnceListener('end', f); L(r.listenerCount('data'), r.rawListeners('end').length, r.eventNames().map(String).sort().join()); r.removeAllListeners(); L(r.eventNames().length);",
  chain:
    "const r = new S.Readable({ read() {} }); L(r.on('data', () => {}) === r, r.addListener('x', () => {}) === r, r.off('x', () => {}) === r, r.removeAllListeners() === r);",
  state:
    'const r = new S.Readable({ read() {} }); L(Object.keys(r._readableState).join()); L(Object.keys(r).join()); L(Object.keys(new S.PassThrough()._readableState).join());',
  inspected:
    "L(require('util').inspect(new S.Readable({ read() {} })._readableState, { depth: 3 }));",
  members:
    "for (const m of ['on', 'addListener', 'removeListener', 'off', 'removeAllListeners', 'resume', 'pause', 'push', 'read']) L(m, S.Readable.prototype[m].name, S.Readable.prototype[m].length);",
  forIn:
    'const k = []; for (const m in new S.Readable({ read() {} })) k.push(m); L(k.sort().join());',
  ownKeys:
    'for (const r of [new S.Readable({ read() {} }), new S.PassThrough(), new S.Writable({ write() {} })]) for (const o of [r, r._readableState, r._writableState]) L(o ? Reflect.ownKeys(o).map(String).join() : o);',
  methodsMade:
    "for (const m of ['on', 'addListener', 'removeListener', 'off', 'removeAllListeners']) { const f = S.Readable.prototype[m]; L(m, String(f).slice(0, 8), typeof f.prototype); try { new f('x', () => {}); L('made') } catch (e) { L(e.name) } }",
  stateSpread: `${PULLS} r._readableState = { ...r._readableState }; ${READS}`,
  stateAssigned: `${PULLS} r._readableState = Object.assign({}, r._readableState); ${READS}`,
  stateCopiedLater: `${MANUAL} ${READS} r._readableState = { ...r._readableState }; r.push('a'); r.push(null);`,
  stateCopiedWaiting: `${MANUAL} ${READS} later(2, () => { r._readableState = { ...r._readableState }; r.push('a'); r.push(null) });`,
  stateCreated: `${MANUAL} r._readableState = Object.create(r._readableState); ${READS} r.push('a'); r.push(null);`,
  stateProxied: `${MANUAL} r._readableState = new Proxy(r._readableState, {}); ${READS} r.push('a'); r.push(null);`,
  stateMembrane: `${MANUAL} r._readableState = new Proxy(r._readableState, { get(t, k) { const v = t[k]; return typeof v === 'object' && v !== null ? new Proxy(v, {}) : v } }); ${READS} r.push('a'); r.push(null);`,
  stateReads: `${MANUAL} const seen = new Set(); r._readableState = new Proxy(r._readableState, { get(t, k) { seen.add(String(k)); return t[k] } }); ${READS} r.push('a'); r.push(null); later(3, () => L([...seen].filter((k) => !(k in r._readableState)).join()));`,
  stateIterated: `${PULLS} const it = r[Symbol.asyncIterator](); r._readableState = { ...r._readableState }; (async () => { for await (const x of it) L('i', x); L('done') })();`,
  stateTransform: `const r = new S.PassThrough(); r._readableState = { ...r._readableState }; ${READS} r.write('a'); r.end();`,
  stateSubclass: `function Q() { S.Readable.call(this, { read() {} }); this._readableState = { flowing: null, buffer: [], length: 0, objectMode: false, ended: false, endEmitted: false, reading: false, highWaterMark: 16 } } require('util').inherits(Q, S.Readable); const r = new Q(); ${READS} r.resume(); r.pause(); r.resume(); r.push('a'); r.push(null); r.removeAllListeners('readable');`,
  stateClass: `class Q extends S.Readable { constructor() { super({ read() {} }); this._readableState = { ...this._readableState, mine: 1 } } } const r = new Q(); ${READS} r.push('a'); r.push(null);`,
  stateNone: `class Q extends E {} Object.setPrototypeOf(Q.prototype, S.Readable.prototype); const r = Object.create(Q.prototype); E.call(r); for (const go of ["on('data', f)", "on('readable', f)", "off('readable', f)", "removeAllListeners('readable')", 'resume()', 'pause()', "push('a')", '[Symbol.asyncIterator]()']) try { new Function('r', 'f', 'r' + (go[0] === '[' ? '' : '.') + go)(r, () => {}); L(go, 'ok') } catch (e) { L(go, e.message) }`,
  foreign:
    "const e = new E(); const p = S.Readable.prototype; for (const go of [() => p.on.call(e, 'data', () => {}), () => p.on.call(e, 'readable', () => {}), () => p.off.call(e, 'readable', () => {}), () => p.removeAllListeners.call(e)]) try { L(go() === e) } catch (x) { L(x.name) }",
  streamProxied: `const t = new S.Readable({ read() {} }); const r = new Proxy(t, {}); ${READS} r.pause(); r.resume(); r.push('a'); t.push('b'); t.push(null);`,
  streamDerived: `const t = new S.Readable({ read() {} }); const r = Object.create(t); ${READS} r.push('a'); t.push(null);`,
  stateShared: `const t = new S.Readable({ read() {} }); const r = new S.Readable({ read() {} }); r._readableState = t._readableState; ${READS} r.push('a'); t.push(null);`,
  aliases:
    'L(S.Readable.prototype.on === S.Readable.prototype.addListener, S.Readable.prototype.off === S.Readable.prototype.removeListener);',
  resumeThrows:
    "const r = new S.Readable({ read() {} }); r.on('resume', () => { throw new Error('x') }); r.on('data', (d) => L('c', d)); r.push('1'); r.push('2'); r.on('end', () => L('end')); r.push(null);",
  afterIteration:
    "(async () => { const r = S.Readable.from(['a']); r.on('resume', () => L('resume')); for await (const x of r) L('i', x); r.on('data', () => {}) })();",
  iteratorListened:
    "const r = new S.Readable({ read() {} }); r.on('readable', () => {}); r.on('data', () => {}); r.on('resume', () => L('resume')); queueMicrotask(() => { r.push('a'); r.push(null); (async () => { for await (const x of r) {} })() });",
  eventsOnce:
    "const r = new S.Readable({ read() {} }); r.on('resume', () => L('resume')); r.destroy(); E.once(r, 'data').catch(() => L('once'));",
  compose:
    "S.pipeline(S.Readable.from(['a', 'b']), async function* (s) { for await (const x of s) yield x + x }, async (s) => { for await (const x of s) L('o', x) }, (e) => L('P', e && e.message));",
  transform:
    "const t = new S.Transform({ transform(c, e, cb) { cb(null, String(c).toUpperCase()) } }); t.on('resume', () => L('t resume')); S.Readable.from(['a', 'b']).pipe(t).on('data', (d) => L('d', d)); t.on('end', () => L('end'));",
};

export interface Program {
  readonly id: string;
  readonly body: string;
}

export function beforeExitPrograms(): Program[] {
  const out: Program[] = [];
  for (const [source, create] of Object.entries(SOURCES))
    for (const [listeners, listen] of Object.entries(LISTENERS))
      for (const [act, code] of Object.entries(ACTS))
        for (const [when, at] of Object.entries(WHEN)) {
          const feed = source === 'from' || source === 'pulls' ? '' : FEED;
          out.push({
            id: `${source}/${listeners}/${act}/${when}`,
            body: `${create} const f = () => L('rd'); ${OBSERVE} ${listen} ${at(code).replace('FEED', feed)}`,
          });
        }
  for (const [name, body] of Object.entries(SHAPES)) out.push({ id: `shape/${name}`, body });
  return out;
}

const PER_RUN = 96;

/**
 * Each program's log, run `PER_RUN` to an isolate; a program is over before the next begins.
 * Every timer is 1 ms and what comes later is a chain of them (`later`): their order is creation's, whatever
 * the load.
 */
export async function runBeforeExit(api: Api): Promise<Record<string, string>> {
  const programs = beforeExitPrograms();
  const out: Record<string, string> = {};
  const batches: Program[][] = [];
  for (let i = 0; i < programs.length; i += PER_RUN) batches.push(programs.slice(i, i + PER_RUN));
  let next = 0;
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (let i = next++; i < batches.length; i = next++) {
        const batch = batches[i] ?? [];
        const { stdout, stderr, exitCode } = await api.runCode(batchCode(batch), {
          timeoutMs: 60_000,
        });
        const lines = stdout.split('\n').filter((l) => l.startsWith('@@'));
        if (lines.length !== batch.length)
          throw new Error(
            `batch ${i}: ${lines.length} of ${batch.length}, exit ${exitCode}\n${stderr}`,
          );
        for (const line of lines) {
          const [id, log] = JSON.parse(line.slice(2)) as [string, string];
          out[id] = log;
        }
      }
    }),
  );
  return out;
}

export function batchCode(batch: readonly Program[]): string {
  return `const S = require('stream'), E = require('events'); let log = [];
process.on('uncaughtException', (e) => log.push('U ' + e.message));
process.on('unhandledRejection', (e) => log.push('R ' + (e && e.message)));
const later = (n, f) => setTimeout(n === 1 ? f : () => later(n - 1, f), 1);
const list = [${batch.map(({ id, body }) => `[${JSON.stringify(id)}, (L) => { ${body} }]`).join(',\n')}];
(function go(i) {
  if (i === list.length) return;
  const mine = log = [];
  const L = (...a) => mine.push(a.map(String).join(' '));
  try { list[i][1](L) } catch (e) { mine.push('threw ' + e.message) }
  later(14, () => { console.log('@@' + JSON.stringify([list[i][0], mine.join('|')])); go(i + 1) });
})(0);`;
}
