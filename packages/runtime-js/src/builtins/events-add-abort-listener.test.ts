/**
 * `events.addAbortListener` resists an earlier `stopImmediatePropagation()` on the host
 * `AbortSignal` once `installAbortSignalPatch` binds native symbols, matching live Node.
 * Browser hosts: node-file row `events-add-abort-listener-stop-propagation`.
 */
import { spawnSync } from 'node:child_process';
import { addAbortListener as nodeAddAbortListener } from 'node:events';
import { installAbortSignalPatch } from '@riftydev/io';
import { describe, expect, it } from 'vitest';
import { addAbortListener } from './events.ts';

function afterStoppingListener(add: typeof addAbortListener): string[] {
  const seen: string[] = [];
  const ac = new AbortController();
  ac.signal.addEventListener('abort', (event) => {
    seen.push('first: stopImmediatePropagation');
    event.stopImmediatePropagation();
  });
  add(ac.signal, () => seen.push('addAbortListener: ran'));
  ac.signal.addEventListener('abort', () => seen.push('later addEventListener: ran'));
  ac.abort();
  return seen;
}

describe('events.addAbortListener after a listener that stops propagation', () => {
  it('rifty matches Node after installAbortSignalPatch()', () => {
    installAbortSignalPatch();
    const expected = afterStoppingListener(nodeAddAbortListener);
    expect(expected).toEqual(['first: stopImmediatePropagation', 'addAbortListener: ran']);
    expect(afterStoppingListener(addAbortListener)).toEqual(expected);
  });
});

// Read the entire child output. Node resumes the tick queue after each uncaught exception.
const dispatch = `
import * as native from 'node:events';
const [mode, stop, fatal] = process.argv.slice(1);
const host = process;
const write = host.stdout.write.bind(host.stdout);
let events = native;
if (mode === 'guest') {
  const { publishKernelProcessSpec } = await import('../kernel/src/index.ts');
  const { installNodeRuntime } = await import('./src/ipc/install-process.ts');
  events = await import('./src/builtins/events.ts');
  const stdin = new MessageChannel(), ipc = new MessageChannel();
  const spec = {
    pid: 7, ppid: 3, argv: ['rifty', '/srv.js'], cwd: '/workspace/app',
    env: { __RIFTY_VM_ENGINE: 'rewrite' },
    stdio: { stdout: { write() {} }, stderr: { write() {} }, stdin: stdin.port1, ipc: ipc.port1 },
  };
  publishKernelProcessSpec(spec);
  installNodeRuntime(spec);
  if (process === host) throw Error('missing process shim');
  for (const channel of [stdin, ipc]) { channel.port1.close(); channel.port2.close(); }
}
const ac = new AbortController(), log = [], errors = Array.from({length: 5}, (_, i) => Error('boom-' + i));
let original;
if (!fatal) host.on('uncaughtException', e => log.push('u' + errors.indexOf(e)));
host.on('unhandledRejection', e => log.push('r' + errors.indexOf(e)));
host.on('exit', () => write(JSON.stringify(log)));
ac.signal.addEventListener('abort', e => { original = e; });
if (stop === 'second') ac.signal.addEventListener('abort', e => { e.stopImmediatePropagation(); log.push('rest'); });
for (let i = 0; i < 6; i++) events.addAbortListener(ac.signal, function(e) {
  log.push(this === ac.signal && original === e ? i : 'bad receiver/event');
  if (i < 2) throw errors[i];
  if (i === 2) return Promise.reject(errors[i]);
  if (i === 3) return { get then() { throw errors[i]; } };
  if (i === 4) return { then(_, reject) { reject(errors[i]); } };
});
const ee = new events.EventEmitter();
const outcome = events.once(ee, 'x', { signal: ac.signal }).then(() => 'resolved', e => e.code);
setImmediate(() => {
  host.nextTick(() => log.push('beforeTick'));
  ac.abort();
  log.push('after');
  ee.emit('x');
  host.nextTick(() => log.push('afterTick'));
  queueMicrotask(() => log.push('micro'));
  outcome.then(value => log.push(value));
});
`;

function runDispatch(mode: string, stop: string, fatal: boolean) {
  const result = spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      '--input-type=module',
      '-e',
      dispatch,
      mode,
      stop,
      ...(fatal ? ['fatal'] : []),
    ],
    { cwd: new URL('../../', import.meta.url), encoding: 'utf8' },
  );
  expect(result.status, result.stderr).toBe(fatal ? 1 : 0);
  if (fatal) expect(result.stderr).toContain('Error: boom-0');
  else expect(result.stderr).toBe('');
  return JSON.parse(result.stdout) as (string | number)[];
}

it.each(['regular', 'second'])(
  'real process shim: %s listener dispatch and error order',
  (stop) => {
    const oracle = runDispatch('native', stop, false);
    expect(oracle).toContain('ABORT_ERR');
    expect(oracle.filter((x) => typeof x === 'string' && x.startsWith('u'))).toEqual([
      'u0',
      'u1',
      'u3',
      'u4',
      'u2',
    ]);
    expect(runDispatch('guest', stop, false)).toEqual(oracle);
  },
);

it('real process shim: unhandled listener error terminates the child', () => {
  const oracle = runDispatch('native', 'second', true);
  expect(runDispatch('guest', 'second', true)).toEqual(oracle);
});
