import type { ParityCase } from '../../src/types.ts';

/**
 * A command the machine does not have never becomes a process: Node reports
 * `'error'` ENOENT (errno −2, `syscall: 'spawn <cmd>'`, `path`, `spawnargs`),
 * then `close` −2, no pid, nothing on stderr. Tools branch on
 * `error.code === 'ENOENT'` (`@npmcli/promise-spawn`, `which`-style probes), so
 * an exit 127 with a stderr line is a different program outcome.
 */
export default {
  code: `
const cp = require('node:child_process');
const { promisify } = require('node:util');
const show = (value) => JSON.stringify(value, (_key, v) => (v === undefined ? '<undefined>' : v));
const pick = (e) => e && {
  name: e.name, message: e.message, code: e.code, errno: e.errno, syscall: e.syscall,
  path: e.path, spawnargs: e.spawnargs, cmd: e.cmd, killed: e.killed, signal: e.signal,
  stdout: e.stdout, stderr: e.stderr, status: e.status, keys: Object.keys(e),
};
const seen = [];
const child = cp.spawn('definitely-missing-cmd', ['a', 'b']);
let out = '';
let err = '';
child.stdout.on('data', (d) => { out += d; });
child.stderr.on('data', (d) => { err += d; });
let wcb = 'pending';
const written = child.stdin.write('x', (e) => { wcb = e ? [e.code, e.errno, e.syscall, e.message] : null; });
seen.push(['sync', child.pid, child.exitCode, child.spawnfile, child.spawnargs, written]);
// execa-style callers wait for every stdio stream to close (the order is Node's own).
const closed = [];
for (const name of ['stdin', 'stdout', 'stderr']) child[name].on('close', () => closed.push(name));
child.on('spawn', () => seen.push(['spawn']));
child.on('error', (e) => seen.push(['error', pick(e)]));
child.on('exit', (code, signal) => seen.push(['exit', code, signal]));
child.on('close', (code, signal) => {
  seen.push(['close', code, signal, out, err, child.exitCode, child.signalCode, child.killed]);
  setTimeout(() => console.log(show(seen), closed.sort(), show(wcb)), 20);
  setTimeout(() => cp.execFile('definitely-missing-cmd', ['x'], (error, stdout, stderr) => {
    console.log('execFile', show([pick(error), stdout, stderr]));
    promisify(cp.execFile)('definitely-missing-cmd', ['y']).catch((e) => {
      console.log('promise', show(pick(e)));
      const r = cp.spawnSync('definitely-missing-cmd', ['z']);
      console.log('spawnSync', show({ ...r, error: pick(r.error) }));
      try {
        cp.execFileSync('definitely-missing-cmd', ['w']);
      } catch (e2) {
        console.log('execFileSync', show(pick(e2)));
      }
      // No reader at all: each pipe still ends, then closes (get-stream/execa settle on 'end').
      const idle = cp.spawn('definitely-missing-cmd', []);
      const events = [];
      for (const name of ['stdout', 'stderr']) {
        for (const ev of ['end', 'close']) idle[name].on(ev, () => events.push(name + ':' + ev));
      }
      idle.on('error', () => {});
      setTimeout(() => {
        console.log('idle', events.sort());
        // At the child's 'close' each pipe has ended (Node closes stderr, then stdout, then stdin).
        const shapes = [['pipe', 'pipe', 'pipe'], 'ignore', ['ignore', 'pipe', 'inherit'], ['pipe', 'ignore', 'ignore']];
        const step = (i) => {
          if (i === shapes.length) return;
          const c = cp.spawn('definitely-missing-cmd', [], { stdio: shapes[i] });
          const log = [];
          for (const name of ['stdin', 'stdout', 'stderr']) {
            if (c[name] === null) continue;
            for (const ev of ['end', 'close']) c[name].on(ev, () => log.push(name + ':' + ev));
          }
          c.on('error', (e) => log.push('error:' + e.code + ':' + c.exitCode));
          c.on('close', (code) => log.push('close:' + code));
          setTimeout(() => { console.log('order', show(shapes[i]), log.join(' ')); step(i + 1); }, 40);
        };
        step(0);
      }, 40);
    });
  }), 40);
});
`,
  kind: 'cjs',
} satisfies ParityCase;
