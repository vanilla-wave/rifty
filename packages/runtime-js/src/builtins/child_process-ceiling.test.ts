/**
 * F09 — spawn-ceiling contract (Q-2026-05-30-063).
 *
 * Pins the IMPOSSIBLE side of the opencode tool-execution ceiling as a
 * behavioral contract, not prose. Every fundamentally-impossible opencode
 * tool transitively hits `child_process.spawn` of a real binary:
 *   - the git tool   -> `Git.run` -> `ChildProcess.make('git', ...)`
 *   - the bash tool  -> `ChildProcess.make('bash', ['-c', ...])`
 *   - the ripgrep tool -> the ripgrep BINARY
 * runtime-js alone (no host executor, ADR-0595) has no `git` and no `bash`, so
 * spawning either fails as Node fails on a machine without it (with the shell's
 * executor `git` is `child_process.spawn.shell-command`, `bash` still ENOENT):
 * an `'error'` with ENOENT, `'close'` with -2, nothing on stderr
 * (parity: cases/child_process/missing-command-error). It MUST NOT fake-succeed.
 *
 * This is a CONFORMANCE (rifty browser-ceiling) contract, NOT a Node-parity
 * case: real Node WOULD spawn `git`, so a parity diff is the wrong tool here.
 * We assert on `git` / `bash` only — both always fall through, independent of
 * the kernel-worker / SAB capability gate (which only ever routes
 * `node <script>` to the Worker path). We deliberately do NOT assert on a
 * `node`-routed command because its path is env-dependent.
 *
 * opencode is NOT vendored; we test rifty's own spawn boundary, which is the
 * substrate the impossible tools would hit.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { spawn } from './child_process.ts';
import { resetSyncMirror } from './fs-sync-mirror.ts';
import { writeFileSync } from './fs.ts';

const TOOLCHAIN_REALM = Symbol.for('rifty.runtime-js.sandbox-toolchain.v1');

afterEach(() => {
  resetSyncMirror();
  Reflect.deleteProperty(globalThis, TOOLCHAIN_REALM);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/**
 * Drain a child's stderr and resolve with its exit code + the full stderr on
 * close. `stderr` is read from the closure AFTER the `'close'` promise
 * settles, not captured at resolve time: the same-realm fallback emits
 * `'close'` synchronously from `finish()` while the Readable flushes its
 * buffered `'data'` on the following microtask, so capturing inside the
 * `resolve(...)` call would race ahead of the data and read `''`.
 */
async function collect(
  child: ReturnType<typeof spawn>,
): Promise<{ code: number | null; stderr: string; error: unknown }> {
  let stderr = '';
  let error: unknown;
  child.on('error', (e) => {
    error = e;
  });
  child.stderr.on('data', (c) => {
    stderr += typeof c === 'string' ? c : new TextDecoder().decode(c as Uint8Array);
  });
  const code = await new Promise<number | null>((resolve) => {
    child.on('close', (c) => resolve(c as number | null));
  });
  return { code, stderr, error };
}

describe('spawn ceiling (F09 / Q-2026-05-30-063) — impossible tools are walled off', () => {
  it('does not claim a script fallback when refusing an unavailable executable', async () => {
    vi.stubGlobal('crossOriginIsolated', false);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await collect(spawn('git', ['status']));
    expect(warn).not.toHaveBeenCalled();

    Object.defineProperty(globalThis, TOOLCHAIN_REALM, { value: true, configurable: true });
    await collect(spawn('git', ['status']));
    await collect(spawn('git', ['status']));
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([
    // The substrate of opencode's git tool (Git.run -> ChildProcess.make('git')).
    ['git', ['status']],
    // The substrate of opencode's bash tool: this machine has sh, not bash.
    ['bash', ['-c', 'echo hi']],
  ])("spawn('%s') fails as Node does on a machine without it", async (command, args) => {
    const { code, stderr, error } = await collect(spawn(command, args));
    expect(error).toMatchObject({
      code: 'ENOENT',
      errno: -2,
      syscall: `spawn ${command}`,
      path: command,
      spawnargs: args,
      message: `spawn ${command} ENOENT`,
    });
    expect(code).toBe(-2);
    expect(stderr).toBe('');
  });

  it('keeps node-script stdin a real pipe on the in-realm fallback', async () => {
    writeFileSync(
      '/ceiling-stdin.js',
      "process.stdin.on('data', (chunk) => process.stdout.write(chunk));",
    );
    const child = spawn('node', ['/ceiling-stdin.js']);
    let stdout = '';
    child.stdout.on('data', (chunk) => {
      stdout += typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk as Uint8Array);
    });
    const closed = new Promise<void>((resolve) => child.once('close', () => resolve()));

    child.stdin.write('x');
    child.stdin.end();

    await closed;
    expect(stdout).toBe('x');
  });
});

// Node 24.16.0: `echo 1+2 | node -p` (also `-p ''`, `--print=`) prints 3 — the program
// comes from stdin, which rifty's launcher does not read: a named refusal, never `undefined`.
describe('node --print without a source', () => {
  it.each([[['-p']], [['-p', '']], [['--print=']], [['-p', '--']], [['-p', '-']]])('%j', (args) => {
    expect(() => spawn('node', args)).toThrow(
      expect.objectContaining({ feature: 'child_process.spawn.node-print-stdin' }),
    );
  });
});
