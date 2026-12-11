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
import { riftyProcess } from './process.ts';
import { NODE_PROCESS_IDENTITY } from './process-identity.ts';

const TOOLCHAIN_REALM = Symbol.for('rifty.runtime-js.sandbox-toolchain.v1');

afterEach(() => {
  Reflect.deleteProperty(globalThis, TOOLCHAIN_REALM);
  vi.unstubAllGlobals();
});

describe('node:os ABI (ADR-0026 + guest-arch-wasm32)', () => {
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
