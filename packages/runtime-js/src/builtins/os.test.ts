/**
 * Conformance for `node:os` against the contracts in ADR-0026
 * (`os.platform()` / `os.arch()` mirror `process.platform` / `process.arch`).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  constants,
  arch,
  availableParallelism,
  cpus,
  devNull,
  homedir,
  machine,
  platform,
  release,
  tmpdir,
  type,
  userInfo,
  version,
} from './os.ts';
import { NODE_PROCESS_IDENTITY } from './process-identity.ts';
import { riftyProcess } from './process.ts';

const TOOLCHAIN_REALM = Symbol.for('rifty.runtime-js.sandbox-toolchain.v1');

afterEach(() => {
  Reflect.deleteProperty(globalThis, TOOLCHAIN_REALM);
  vi.unstubAllGlobals();
});

describe('node:os ABI (ADR-0026 / ADR-0601)', () => {
  it('platform() returns the public ABI value from NODE_PROCESS_IDENTITY', () => {
    expect(platform()).toBe('rifty');
    expect(platform()).toBe(NODE_PROCESS_IDENTITY.platform);
  });

  it('arch() returns the public ABI value from NODE_PROCESS_IDENTITY', () => {
    expect(arch()).toBe('wasm32');
    expect(arch()).toBe(NODE_PROCESS_IDENTITY.arch);
  });

  it('platform() matches process.platform exactly', () => {
    expect(platform()).toBe(riftyProcess.platform);
  });

  it('arch() matches process.arch exactly', () => {
    expect(arch()).toBe(riftyProcess.arch);
  });

  it('machine() mirrors arch() (wasm32 ABI); version()/devNull are consistent', () => {
    // Host-divergent in real Node (returns the host's machine/version), so these
    // are pinned here rather than via the parity runner.
    expect(machine()).toBe('wasm32');
    expect(machine()).toBe(arch());
    expect(machine()).toBe(NODE_PROCESS_IDENTITY.arch);
    expect(devNull).toBe('/dev/null'); // type()==='Linux' → posix path
    expect(type()).toBe('Linux');
    expect(typeof version()).toBe('string');
    expect(version()).toContain(release());
  });

  it('os.*, riftyProcess, and installNodeProcessShim derive platform/arch/machine from NODE_PROCESS_IDENTITY', async () => {
    const originalProcess = (globalThis as { process?: unknown }).process;
    const stdout = new MessageChannel();
    const stderr = new MessageChannel();
    const stdin = new MessageChannel();
    const ipc = new MessageChannel();
    vi.resetModules();
    vi.doMock('./process-identity.ts', async (importOriginal) => {
      const actual = await importOriginal<typeof import('./process-identity.ts')>();
      return {
        ...actual,
        NODE_PROCESS_IDENTITY: Object.freeze({
          ...actual.NODE_PROCESS_IDENTITY,
          platform: 'sentinel-platform',
          arch: 'sentinel-arch',
        }),
      };
    });
    try {
      const [osMod, procMod, ipcMod] = await Promise.all([
        import('./os.ts'),
        import('./process.ts'),
        import('../ipc/install-process.ts'),
      ]);
      expect(osMod.platform()).toBe('sentinel-platform');
      expect(osMod.arch()).toBe('sentinel-arch');
      expect(osMod.machine()).toBe('sentinel-arch');
      expect(procMod.riftyProcess.platform).toBe('sentinel-platform');
      expect(procMod.riftyProcess.arch).toBe('sentinel-arch');

      const childProc = ipcMod.installNodeProcessShim({
        pid: 2,
        ppid: 1,
        argv: ['node', '/entry.js'],
        env: {},
        cwd: '/workspace',
        stdio: {
          stdout: { write: (bytes) => stdout.port1.postMessage(bytes) },
          stderr: { write: (bytes) => stderr.port1.postMessage(bytes) },
          stdin: stdin.port1,
          ipc: ipc.port1,
        },
      });
      expect(childProc.platform).toBe('sentinel-platform');
      expect(childProc.arch).toBe('sentinel-arch');
    } finally {
      vi.doUnmock('./process-identity.ts');
      vi.resetModules();
      Object.defineProperty(globalThis, 'process', {
        value: originalProcess,
        writable: true,
        configurable: true,
      });
      for (const ch of [stdout, stderr, stdin, ipc]) {
        ch.port1.close();
        ch.port2.close();
      }
    }
  });

  it('exposes scoped signal and errno integer constants', () => {
    expect(constants.signals).toMatchObject({
      SIGTERM: 15,
      SIGINT: 2,
      SIGHUP: 1,
    });
    expect(constants.errno).toMatchObject({
      ENOENT: 2,
      EEXIST: 17,
      EINVAL: 22,
    });
  });

  it('reports one CPU only in the selected toolchain Worker realm', () => {
    vi.stubGlobal('navigator', { hardwareConcurrency: 8 });
    vi.stubGlobal('crossOriginIsolated', false);

    expect(cpus()).toHaveLength(8);
    expect(availableParallelism()).toBe(8);

    Object.defineProperty(globalThis, TOOLCHAIN_REALM, { value: true, configurable: true });
    expect(cpus()).toHaveLength(1);
    expect(availableParallelism()).toBe(1);
  });
});

// Node v24.16.0: `HOME=/tmp node -e "…homedir(), userInfo().homedir"` → `/tmp`
// and the account's passwd home — `$HOME` moves homedir() only.
describe('homedir and the account home (ADR-0531)', () => {
  it('HOME moves homedir() but not userInfo().homedir', () => {
    vi.stubGlobal('process', { env: { HOME: '/tmp' } });
    expect(homedir()).toBe('/tmp');
    expect(userInfo().homedir).toBe('/home/rifty');
  });

  // Node v24.16.0: `HOME= node -e "…homedir()"` → "" ; `TMPDIR= …tmpdir()` → "/tmp".
  it('an empty HOME is kept, an empty TMPDIR falls through', () => {
    vi.stubGlobal('process', { env: { HOME: '', TMPDIR: '' } });
    expect(homedir()).toBe('');
    expect(tmpdir()).toBe('/tmp');
  });
});
