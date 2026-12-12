import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { NodeFileProgram } from './node-file-programs.ts';

// ADR-0581 (unit contract deleted on done, PR #487): what a
// program observes about `Error.prepareStackTrace` and `stack` text, each row
// `id<TAB>JSON` on stdout, against live Node through the ADR-0571 `node <file>`
// carrier (COI Workbench, no-COI SDK, isolate guest).

const PRELUDE = `'use strict';
const P0 = Error.prepareStackTrace;
const head = (s) => (typeof s === 'string' ? s.split('\\n')[0] : typeof s);
const frames = (s) => (typeof s === 'string' ? s.split('\\n').length - 1 : -1);
const desc = () => {
  const d = Object.getOwnPropertyDescriptor(Error, 'prepareStackTrace');
  if (!d) return 'absent';
  return { kind: 'value' in d ? 'data' : 'accessor', type: typeof d.value, name: d.value && d.value.name,
    length: d.value && d.value.length, w: d.writable, e: d.enumerable, c: d.configurable };
};
class Late extends Error { constructor() { super(); this.message = 'late'; } }
function row(id, fn) {
  let v;
  try { v = fn(); } catch (e) { v = 'THROW ' + (e && e.name) + ': ' + (e && e.message); }
  console.log(id + '\\t' + JSON.stringify(v));
}
`;

const NODE_ERROR_HELPERS = `const NODE_ERRORS = {
  url: () => require('url').format(1),
  blob: () => new Blob([], { endings: 'bad' }),
  decoderOptions: () => new TextDecoder('utf8', 1),
  decoderLabel: () => new TextDecoder('nope'),
  signalTimeout: () => AbortSignal.timeout('x'),
  invalidThis: () => EventTarget.prototype.dispatchEvent.call({}, new Event('x')),
  illegalConstructor: () => new AbortSignal(),
  // Node's own errors of the generated node:events (ADR-0580), over the realm's kIsNodeError.
  eventsArgType: () => new (require('events'))().on('x', 1),
  eventsRange: () => new (require('events'))().setMaxListeners(-1),
  eventsUnhandled: () => new (require('events'))().emit('error', 'str'),
};
const buildNodeErrors = () => Object.entries(NODE_ERRORS).map(([k, fn]) => { try { fn(); return [k, null]; } catch (e) { return [k, e]; } });
const readHeaders = (built) => built.map(([k, e]) => { if (e === null) return k + ':no throw'; try { return k + ':' + head(e.stack); } catch (x) { return k + ':THROW ' + x.message; } });
const restoreSlot = () => Object.defineProperty(Error, 'prepareStackTrace', { value: P0, writable: true, configurable: true, enumerable: false });
`;

const program = (
  name: string,
  body: string,
  extra: Record<string, string> = {},
): NodeFileProgram => ({
  name,
  files: { 'main.js': `${PRELUDE}${body}`, ...extra },
  argv: ['main.js'],
});

const stackbackDir = dirname(createRequire(import.meta.url).resolve('stackback/package.json'));
/** stackback@0.0.2 (vitest → why-is-node-running): chains `Error.prepareStackTrace || its own`. */
const stackback = Object.fromEntries(
  ['package.json', 'index.js', 'formatstack.js'].map((file) => [
    `node_modules/stackback/${file}`,
    readFileSync(join(stackbackDir, file), 'utf8'),
  ]),
);

export const stackHookPrograms: readonly NodeFileProgram[] = [
  program(
    'stack-default-hook',
    `row('desc', desc);
row('error-own-keys', () => Object.getOwnPropertyNames(Error));
row('typeof', () => typeof Error.prepareStackTrace);
row('proto', () => Object.getPrototypeOf(Error.prepareStackTrace) === Function.prototype);
row('own-keys', () => Reflect.ownKeys(Error.prepareStackTrace).map(String));
row('toString', () => String(Error.prepareStackTrace));
row('call-empty', () => Error.prepareStackTrace(new Error('x'), []));
row('call-object', () => Error.prepareStackTrace({ name: 'N', message: 'm', code: 'C' }, []));
row('call-sites', () => {
  let sites;
  Error.prepareStackTrace = (_, s) => { sites = s; return ''; };
  new Error('y').stack;
  Error.prepareStackTrace = P0;
  const out = P0(new Late(), sites).split('\\n');
  return [out[0], out.length === sites.length + 1, out[1] === '    at ' + sites[0]];
});
row('stackTraceLimit', () => [Error.stackTraceLimit, Object.getOwnPropertyDescriptor(Error, 'stackTraceLimit').enumerable]);
`,
  ),
  program(
    'stack-header-lazy',
    `row('late-message', () => head(new Late().stack));
row('vm-this-context', () => head(require('vm').runInThisContext('(L) => new L().stack')(Late)));
row('late-message-defined', () => { class E extends Error { constructor() { super(); Object.defineProperty(this, 'message', { value: 'late', writable: true, configurable: true }); } } return head(new E().stack); });
row('late-name', () => { const e = new Error('a'); e.name = 'Late'; return head(e.stack); });
row('changed-before-access', () => { const e = new Error('a'); e.message = 'b'; return head(e.stack); });
row('fixed-at-first-access', () => { const e = new Error('a'); e.stack; e.message = 'b'; return head(e.stack); });
row('proto-toString-ignored', () => { const t = Error.prototype.toString; Error.prototype.toString = () => 'X'; try { return head(new Error('a').stack); } finally { Error.prototype.toString = t; } });
row('own-toString-ignored', () => { const e = new Error('a'); e.toString = () => 'X'; return head(e.stack); });
row('name-getter', () => { class M extends Error { get name() { return 'MyErr'; } } return head(new M('m').stack); });
row('empty', () => new Error().stack.split('\\n')[0]);
row('multiline', () => new Error('a\\nb').stack.split('\\n').slice(0, 2));
row('aggregate-late', () => { const e = new AggregateError([], 'agg'); e.message = 'late'; return head(e.stack); });
row('cause', () => head(new Error('a', { cause: new Error('c') }).stack));
row('stack-set-first', () => { const e = new Error('a'); e.stack = 'mine'; return e.stack; });
row('stack-desc', () => { const d = Object.getOwnPropertyDescriptor(new Error('x'), 'stack'); return ['value' in d ? 'data' : 'accessor', d.enumerable, d.configurable]; });
row('hook-once', () => { let n = 0; Error.prepareStackTrace = (e, s) => { n++; return P0(e, s); }; try { const e = new Error('x'); e.stack; e.stack; return n; } finally { Error.prepareStackTrace = P0; } });
row('hook-at-construct', () => { let n = 0; Error.prepareStackTrace = () => { n++; return 'h'; }; try { new Error('x'); return n; } finally { Error.prepareStackTrace = P0; } });
`,
  ),
  program(
    'stack-capture-limit',
    `row('capture-object', () => { const o = {}; Error.captureStackTrace(o); return head(o.stack); });
row('capture-named', () => { const o = { name: 'N', message: 'm' }; Error.captureStackTrace(o); return head(o.stack); });
row('capture-late', () => { const o = {}; Error.captureStackTrace(o); o.message = 'late'; return head(o.stack); });
row('capture-desc', () => { const o = {}; Error.captureStackTrace(o); const d = Object.getOwnPropertyDescriptor(o, 'stack'); return ['value' in d ? 'data' : 'accessor', d.enumerable, d.configurable]; });
row('capture-fn', () => { function a() { const o = {}; Error.captureStackTrace(o, a); return o.stack; } return [head(a()), a().split('\\n')[1].includes(' a ')]; });
row('capture-hook', () => { let n = 0; Error.prepareStackTrace = () => { n++; return 'h'; }; try { const o = {}; Error.captureStackTrace(o); const before = n; return [before, o.stack, n]; } finally { Error.prepareStackTrace = P0; } });
row('limit-0', () => { const l = Error.stackTraceLimit; Error.stackTraceLimit = 0; let n; Error.prepareStackTrace = (e, s) => { n = s.length; return P0(e, s); }; try { return [new Late().stack, n]; } finally { Error.stackTraceLimit = l; Error.prepareStackTrace = P0; } });
row('limit-2', () => { const l = Error.stackTraceLimit; Error.stackTraceLimit = 2; try { return frames(new Error('x').stack); } finally { Error.stackTraceLimit = l; } });
row('limit-undefined', () => { const l = Error.stackTraceLimit; Error.stackTraceLimit = undefined; try { const e = new Error('x'); return [typeof e.stack, Object.hasOwn(e, 'stack')]; } finally { Error.stackTraceLimit = l; } });
row('limit-deleted', () => { const l = Error.stackTraceLimit; delete Error.stackTraceLimit; try { const e = new Error('x'); return [typeof e.stack, Object.hasOwn(e, 'stack')]; } finally { Error.stackTraceLimit = l; } });
`,
  ),
  program(
    'stack-guest-hooks',
    `row('assign', () => { const f = (e, s) => 'custom:' + s.length; Error.prepareStackTrace = f; try { return [new Error('x').stack.slice(0, 7), Error.prepareStackTrace === f, desc()]; } finally { Error.prepareStackTrace = P0; } });
row('receiver', () => { let t; Error.prepareStackTrace = function () { t = this; return ''; }; try { new Error('x').stack; return t === Error; } finally { Error.prepareStackTrace = P0; } });
row('callsites', () => { Error.prepareStackTrace = (_, s) => s; try { const s = new Error('x').stack; return [Array.isArray(s), typeof s[0].getFileName, typeof s[0].getLineNumber()]; } finally { Error.prepareStackTrace = P0; } });
row('installed-after-construct', () => { const e = new Error('x'); Error.prepareStackTrace = () => 'after'; try { return e.stack; } finally { Error.prepareStackTrace = P0; } });
row('hook-throws', () => { Error.prepareStackTrace = () => { throw new RangeError('h'); }; try { return new Error('x').stack; } finally { Error.prepareStackTrace = P0; } });
row('nested', () => { Error.prepareStackTrace = () => 'outer(' + head(new Error('in').stack) + ')'; try { return new Error('x').stack; } finally { Error.prepareStackTrace = P0; } });
row('chain', () => { const prev = Error.prepareStackTrace; Error.prepareStackTrace = (e, s) => 'W:' + prev(e, s); try { return head(new Late().stack); } finally { Error.prepareStackTrace = prev; } });
row('chain-node-error', () => { const prev = Error.prepareStackTrace; Error.prepareStackTrace = (e, s) => 'W:' + prev(e, s); try { try { require('url').format(1); } catch (e) { return head(e.stack); } } finally { Error.prepareStackTrace = prev; } });
row('restore', () => { const prev = Error.prepareStackTrace; Error.prepareStackTrace = () => 'x'; Error.prepareStackTrace = prev; return [Error.prepareStackTrace === P0, typeof prev, desc()]; });
`,
  ),
  program(
    // A CJS module's CallSites as a depd/callsites-style hook reads them (owner backlog
    // runtime-js/cjs-module-callsite-eval-shape).
    'stack-callsite-shape',
    `Error.prepareStackTrace = (_, s) => s;
const f = () => new Error('x').stack;
const sites = f();
Error.prepareStackTrace = P0;
for (const [i, c] of sites.slice(0, 2).entries()) row('frame-' + i, () => [c.getFunctionName(), c.getTypeName(), c.isEval(), c.isToplevel(), c.getFileName(), c.getScriptNameOrSourceURL(), String(c)]);
`,
  ),
  program(
    'stack-hook-stackback',
    `const stackback = require('stackback');
row('callsites', () => { const sites = stackback(new Late()); return [sites.length > 0, typeof sites[0].getLineNumber]; });
row('stack-after', () => { const e = new Late(); stackback(e); return head(e.stack); });
row('own-toString', () => { const e = new Error('a'); e.toString = () => 'custom toString'; stackback(e); return head(e.stack); });
row('node-error', () => { try { require('url').format(1); } catch (e) { stackback(e); return head(e.stack); } });
row('restored', () => { stackback(new Error('x')); return [Error.prepareStackTrace === P0, desc()]; });
`,
    stackback,
  ),
  program(
    // After a vm script with offsets (every vitest run: vite-node's columnOffset), ADR-0450's accessor.
    'stack-hook-after-offset-script',
    `require('vm').runInThisContext('0', { filename: '/offset.js', lineOffset: 1 });
row('desc', desc);
row('default-identity', () => Error.prepareStackTrace === P0);
row('late-message', () => head(new Late().stack));
row('assign-read-back', () => { const f = () => 'f'; Error.prepareStackTrace = f; try { return [Error.prepareStackTrace === f, new Error('x').stack]; } finally { Error.prepareStackTrace = P0; } });
row('null-read-back', () => { Error.prepareStackTrace = null; try { return [Error.prepareStackTrace === null, typeof Error.prepareStackTrace, head(new Late().stack)]; } finally { Error.prepareStackTrace = P0; } });
row('chain-node-error', () => { const prev = Error.prepareStackTrace; Error.prepareStackTrace = (e, s) => 'W:' + prev(e, s); try { try { require('url').format(1); } catch (e) { return head(e.stack); } } finally { Error.prepareStackTrace = prev; } });
row('restore', () => [Error.prepareStackTrace === P0, desc()]);
row('deleted', () => { delete Error.prepareStackTrace; let n; try { require('url').format(1); } catch (e) { n = head(e.stack); } return [head(new Late().stack), n, typeof Error.prepareStackTrace]; });
row('deleted-then-offset-script', () => { require('vm').runInThisContext('0', { filename: '/offset2.js', lineOffset: 1 }); return [typeof Error.prepareStackTrace, head(new Late().stack)]; });
`,
  ),
  program(
    'stack-hook-bound-proxy',
    `row('bound', () => { Error.prepareStackTrace = function () { return 'bound'; }.bind(null); try { return head(new Error('x').stack); } finally { Error.prepareStackTrace = P0; } });
row('proxy', () => { Error.prepareStackTrace = new Proxy(() => 'proxy', {}); try { return head(new Error('x').stack); } finally { Error.prepareStackTrace = P0; } });
`,
  ),
  program(
    'stack-hook-fallbacks',
    `row('non-function', () => { Error.prepareStackTrace = 1; try { return [head(new Late().stack), Error.prepareStackTrace]; } finally { Error.prepareStackTrace = P0; } });
row('undefined', () => { Error.prepareStackTrace = undefined; try { let n; try { require('url').format(1); } catch (e) { n = head(e.stack); } return [head(new Late().stack), n, desc()]; } finally { Error.prepareStackTrace = P0; } });
row('deleted', () => { delete Error.prepareStackTrace; try { let n; try { require('url').format(1); } catch (e) { n = head(e.stack); } return [head(new Late().stack), n, desc()]; } finally { Object.defineProperty(Error, 'prepareStackTrace', { value: P0, writable: true, configurable: true, enumerable: false }); } });
row('restored', () => [Error.prepareStackTrace === P0, head(new Late().stack)]);
`,
  ),
  program(
    'stack-node-errors',
    `row('url-format', () => { try { require('url').format(1); } catch (e) { return [head(e.stack), e.code]; } });
row('message-before-access', () => { try { require('url').format(1); } catch (e) { e.message = 'changed'; return head(e.stack); } });
row('code-before-access', () => { try { require('url').format(1); } catch (e) { e.code = 'ERR_CHANGED'; return head(e.stack); } });
row('fixed-at-first-access', () => { try { require('url').format(1); } catch (e) { e.stack; e.message = 'changed'; return head(e.stack); } });
row('default-call', () => { try { require('url').format(1); } catch (e) { return P0(e, []); } });
row('handwritten', () => { try { require('events').addAbortListener(1, () => {}); } catch (e) { return [head(e.stack), e.code]; } });
`,
  ),
  program(
    'stack-node-errors-web',
    `const kIsNodeError = (e) => { for (let p = e; p; p = Object.getPrototypeOf(p)) for (const s of Object.getOwnPropertySymbols(p)) if (String(s) === 'Symbol(kIsNodeError)') return s; return null; };
const caught = (fn) => { try { fn(); } catch (e) { return e; } };
const errors = { url: caught(() => require('url').format(1)), decoder: caught(() => new TextDecoder('nope')), blob: caught(() => new Blob([], { endings: 'bad' })) };
row('decoder', () => [head(errors.decoder.stack), errors.decoder.code]);
row('decoder-fatal', () => { try { new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array([0xff])); } catch (e) { return [head(e.stack), e.code]; } });
row('blob', () => [head(errors.blob.stack), errors.blob.code]);
row('blob-message-before-access', () => { const e = caught(() => new Blob([], { endings: 'bad' })); e.message = 'changed'; return head(e.stack); });
row('one-symbol', () => { const url = kIsNodeError(errors.url); return Object.entries(errors).map(([k, e]) => k + ':' + (kIsNodeError(e) === null ? 'none' : kIsNodeError(e) === url ? 'same' : 'other')); });
`,
  ),
  program(
    'stack-realms',
    `const { Worker } = require('worker_threads');
const worker = new Worker(require('path').join(__dirname, 'worker.js'));
worker.on('message', (m) => { console.log('worker-desc\\t' + JSON.stringify(m.desc)); console.log('worker-late\\t' + JSON.stringify(m.late)); console.log('worker-posted\\t' + JSON.stringify(head(m.posted.stack))); });
worker.on('error', (e) => console.log('worker-uncaught\\t' + JSON.stringify(head(e.stack))));
`,
    {
      'worker.js': `const { parentPort } = require('worker_threads');
class Late extends Error { constructor() { super(); this.message = 'late'; } }
const d = Object.getOwnPropertyDescriptor(Error, 'prepareStackTrace');
parentPort.postMessage({ desc: d && [typeof d.value, d.value && d.value.name, d.writable, d.enumerable, d.configurable], late: new Late().stack.split('\\n')[0], posted: new Late() });
setTimeout(() => { throw new Late(); });
`,
    },
  ),
  program(
    'stack-vm-contexts',
    `const vm = require('vm');
row('typeof', () => vm.runInNewContext('typeof Error.prepareStackTrace'));
row('late', () => vm.runInNewContext('class E extends Error { constructor() { super(); this.message = "late"; } }; new E().stack.split("\\\\n")[0]'));
row('hook', () => vm.runInNewContext('Error.prepareStackTrace = () => "ctx"; new Error("x").stack'));
row('read-in-main', () => head(vm.runInNewContext('class E extends Error { constructor() { super(); this.message = "late"; } }; new E()').stack));
row('main-hook', () => { const e = vm.runInNewContext('new Error("x")'); Error.prepareStackTrace = () => 'main'; try { return e.stack; } finally { Error.prepareStackTrace = P0; } });
`,
  ),
  program(
    // Node's errors when the slot holds no function: Node formats them with its default.
    'stack-hook-fallback-node-errors',
    `const headers = () => {
  const caught = (fn) => { try { fn(); } catch (e) { return head(e.stack); } };
  return [caught(() => require('url').format(1)), caught(() => new Blob([], { endings: 'bad' })), caught(() => new TextDecoder('utf8', 1)), caught(() => new TextDecoder('nope'))];
};
row('deleted', () => { delete Error.prepareStackTrace; try { return headers(); } finally { Object.defineProperty(Error, 'prepareStackTrace', { value: P0, writable: true, configurable: true, enumerable: false }); } });
row('non-function', () => { Error.prepareStackTrace = 1; try { return headers(); } finally { Error.prepareStackTrace = P0; } });
row('undefined', () => { Error.prepareStackTrace = undefined; try { return headers(); } finally { Error.prepareStackTrace = P0; } });
row('restored', () => [Error.prepareStackTrace === P0, headers()]);
`,
  ),
  program(
    // Review round 2 (R2-S1): Node's errors in every state of the slot at construction and at first read.
    'stack-node-errors-slot-states',
    `${NODE_ERROR_HELPERS}row('function', () => readHeaders(buildNodeErrors()));
row('deleted', () => { delete Error.prepareStackTrace; try { return readHeaders(buildNodeErrors()); } finally { restoreSlot(); } });
row('non-function', () => { Error.prepareStackTrace = 5; try { return readHeaders(buildNodeErrors()); } finally { restoreSlot(); } });
row('accessor-undefined', () => { let reads = 0; Object.defineProperty(Error, 'prepareStackTrace', { get() { reads++; return undefined; }, configurable: true }); try { const h = readHeaders(buildNodeErrors()); return [h, reads > 0]; } finally { restoreSlot(); } });
row('emptied-after-construction', () => { const built = buildNodeErrors(); delete Error.prepareStackTrace; try { return readHeaders(built); } finally { restoreSlot(); } });
row('hook-after-construction', () => { delete Error.prepareStackTrace; const built = buildNodeErrors(); Error.prepareStackTrace = () => 'HOOK'; try { return readHeaders(built); } finally { restoreSlot(); } });
row('guest-capture-after-delete', () => { delete Error.prepareStackTrace; try { const built = buildNodeErrors(); for (const [, e] of built) if (e) Error.captureStackTrace(e); return readHeaders(built); } finally { restoreSlot(); } });
row('throwing-name-getter', () => { const t = Object.getOwnPropertyDescriptor(TypeError.prototype, 'name'); const r = Object.getOwnPropertyDescriptor(RangeError.prototype, 'name'); delete Error.prepareStackTrace; const get = { get() { throw new RangeError('nameget'); }, configurable: true }; Object.defineProperty(TypeError.prototype, 'name', get); Object.defineProperty(RangeError.prototype, 'name', get); try { const built = buildNodeErrors(); return [built.map(([k, e]) => k + ':' + (e === null ? 'no throw' : e.code)), readHeaders(built)]; } finally { Object.defineProperty(TypeError.prototype, 'name', t); Object.defineProperty(RangeError.prototype, 'name', r); restoreSlot(); } });
row('restored', () => readHeaders(buildNodeErrors()));
`,
  ),
  program(
    // Isolate matches Node (ADR-0598 `DOMException` internal WeakMap state); browser hosts use Chromium's stackless `DOMException`.
    'stack-domexception-message',
    `row('set-then-read', () => { const e = new DOMException('dm', 'AbortError'); const set = Reflect.set(e, 'message', 'x'); return [set, head(e.stack), e.message]; });
`,
  ),
  program(
    // Review rounds 3–4 (N6): Node's HideStackFramesError builds with the limit at 0 and the
    // hideStackFrames wrapper re-captures only while there is a limit (Blob, TextDecoder).
    'stack-hide-frames-limit-deleted',
    `row('blob-dictionary', () => { const l = Object.getOwnPropertyDescriptor(Error, 'stackTraceLimit'); delete Error.stackTraceLimit; try { new Blob([], 1); } catch (e) { return [typeof e.stack, String(e.stack).split('\\n').length, head(e.stack), Object.getOwnPropertyDescriptor(Error, 'stackTraceLimit')]; } finally { Object.defineProperty(Error, 'stackTraceLimit', l); } });
row('decoder-options', () => { const l = Object.getOwnPropertyDescriptor(Error, 'stackTraceLimit'); delete Error.stackTraceLimit; try { new TextDecoder('utf8', 1); } catch (e) { return [typeof e.stack, String(e.stack).split('\\n').length, head(e.stack), Object.getOwnPropertyDescriptor(Error, 'stackTraceLimit')]; } finally { Object.defineProperty(Error, 'stackTraceLimit', l); } });
row('decoder-limit-accessor', () => { const l = Object.getOwnPropertyDescriptor(Error, 'stackTraceLimit'); let sets = 0; let v = 10; Object.defineProperty(Error, 'stackTraceLimit', { get() { return v; }, set(x) { sets++; v = x; }, configurable: true }); try { new TextDecoder('utf8', 1); } catch (e) { return [sets, String(e.stack).split('\\n').length]; } finally { Object.defineProperty(Error, 'stackTraceLimit', l); } });
row('decoder-top-frame', () => { try { new TextDecoder('utf8', 1); } catch (e) { return /^\\s+at (\\S+(?: \\S+)?) \\(/.exec(e.stack.split('\\n')[1])?.[1]; } });
`,
  ),
  program(
    // Review round 3, N3: the url copy builds its message before \`super()\` (fork A), so
    // frames are captured after a guest getter the message reads (Node: before).
    'stack-url-capture-order',
    `row('limit-set-while-formatting', () => { const l = Error.stackTraceLimit; const fn = function f() {}; Object.defineProperty(fn, 'name', { get() { Error.stackTraceLimit = 0; return 'f'; } }); try { require('url').format(fn); return 'no throw'; } catch (e) { return [e.code, e.stack.split('\\n').length > 1]; } finally { Error.stackTraceLimit = l; } });
`,
  ),
  program(
    // A getter in the slot: Node's callback reads it twice per format, V8 once.
    'stack-hook-getter',
    `row('reads', () => { let n = 0; Object.defineProperty(Error, 'prepareStackTrace', { get() { n++; return P0; }, configurable: true }); try { new Error('x').stack; return n; } finally { Object.defineProperty(Error, 'prepareStackTrace', { value: P0, writable: true, configurable: true, enumerable: false }); } });
row('throws-on-second-read', () => { let n = 0; Object.defineProperty(Error, 'prepareStackTrace', { get() { if (++n === 2) throw new RangeError('second'); return P0; }, configurable: true }); try { return head(new Error('x').stack); } catch (e) { return 'THROW ' + e.message; } finally { Object.defineProperty(Error, 'prepareStackTrace', { value: P0, writable: true, configurable: true, enumerable: false }); } });
`,
  ),
  {
    // ESM with an inline source map: rifty's ADR-0136 window holds the slot while it evaluates.
    name: 'stack-esm-source-map-window',
    files: {
      'main.mjs': `const name = () => (typeof Error.prepareStackTrace === 'function' ? Error.prepareStackTrace.name : typeof Error.prepareStackTrace);
console.log('evaluating\\t' + JSON.stringify(name()));
setTimeout(() => console.log('after\\t' + JSON.stringify(name())));
//# ${'sourceMappingURL'}=data:application/json;base64,${Buffer.from(JSON.stringify({ version: 3, sources: ['main.ts'], names: [], mappings: 'AAAA' })).toString('base64')}
`,
    },
    argv: ['main.mjs'],
  },
];

/** Uncaught errors whose header Node formats on first access: the fatal report (ADR-0571). */
export const stackHookFatalPrograms: readonly NodeFileProgram[] = [
  {
    name: 'throw-late-message',
    files: {
      'main.js':
        "class E extends Error {\n  constructor() {\n    super();\n    this.message = 'late';\n  }\n}\nthrow new E();\n",
    },
    argv: ['main.js'],
  },
  {
    name: 'throw-message-reassigned',
    files: { 'main.js': "const error = new Error('old');\nerror.message = 'new';\nthrow error;\n" },
    argv: ['main.js'],
  },
  {
    name: 'throw-message-reassigned-after-stack',
    files: {
      'main.js':
        "const error = new Error('old');\nerror.stack;\nerror.message = 'new';\nthrow error;\n",
    },
    argv: ['main.js'],
  },
  {
    name: 'throw-message-getter-throws',
    files: {
      'main.js':
        "const error = new Error('a');\nObject.defineProperty(error, 'message', { get() { throw new Error('getter'); } });\nthrow error;\n",
    },
    argv: ['main.js'],
  },
  {
    name: 'reject-late-message',
    files: {
      'main.js':
        "class E extends Error {\n  constructor() {\n    super();\n    this.message = 'late';\n  }\n}\nPromise.reject(new E());\n",
    },
    argv: ['main.js'],
  },
  {
    name: 'throw-node-error',
    files: { 'main.js': "require('url').format(1);\n" },
    argv: ['main.js'],
  },
];

/**
 * Last in every carrier: on the no-COI SDK one reused realm runs the programs in turn
 * (review rounds 1–4). An `Error.prepareStackTrace`/`stackTraceLimit` descriptor it cannot put
 * back, or a non-extensible `Error`, retires it after the command (the next starts fresh). Not
 * restored, so seen by later programs (declared, process.md): a frozen `Error.prototype`, a
 * replaced `captureStackTrace`, new statics on `Error`.
 */
export const stackHookRealmPrograms: readonly NodeFileProgram[] = [
  program(
    'stack-node-errors-locked-slot',
    `${NODE_ERROR_HELPERS}Object.defineProperty(Error, 'prepareStackTrace', { value: null, writable: false, configurable: false });
row('headers', () => readHeaders(buildNodeErrors()));
`,
  ),
  program(
    'stack-node-errors-non-extensible',
    `${NODE_ERROR_HELPERS}delete Error.prepareStackTrace;
Object.preventExtensions(Error);
row('headers', () => readHeaders(buildNodeErrors()));
`,
  ),
  program(
    'stack-node-errors-sealed',
    `${NODE_ERROR_HELPERS}delete Error.prepareStackTrace;
Object.seal(Error);
row('headers', () => readHeaders(buildNodeErrors()));
`,
  ),
  program(
    'stack-node-errors-frozen',
    `${NODE_ERROR_HELPERS}delete Error.prepareStackTrace;
Object.freeze(Error);
row('headers', () => readHeaders(buildNodeErrors()));
`,
  ),
  program(
    'stack-hook-then-frozen-error',
    `Error.prepareStackTrace = (e, s) => 'guest:' + P0(e, s);
Object.freeze(Error);
row('frozen', () => [Object.isFrozen(Error), head(new Late().stack)]);
`,
  ),
  program(
    'stack-after-retired-realm',
    `row('desc', desc);
row('late-message', () => head(new Late().stack));
row('frozen', () => Object.isFrozen(Error));
`,
  ),
  program(
    'stack-error-prevent-extensions',
    `Object.preventExtensions(Error);
row('extensible', () => [Object.isExtensible(Error), head(new Late().stack)]);
`,
  ),
  program(
    'stack-frozen-error',
    `Object.freeze(Error);
row('frozen', () => [Object.isFrozen(Error), head(new Late().stack)]);
`,
  ),
];
