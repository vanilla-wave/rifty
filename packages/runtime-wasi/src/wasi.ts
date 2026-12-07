/**
 * WASI preview1 shim entry point. Owns the mutable runtime state (fd table,
 * exit flags, stdout/stderr buffers) and stitches together the syscall family
 * factories from {@link ./syscalls/}.
 *
 * Convention: any unimplemented call returns `__WASI_ENOSYS` (52). We never
 * silently return success.
 */

import { fdSyscalls } from './syscalls/fd.ts';
import { pathSyscalls } from './syscalls/path.ts';
import { procSyscalls } from './syscalls/proc.ts';
import {
  E_SUCCESS,
  type FileDescriptor,
  type WasiCtx,
  WasiExit,
  type WasiStdio,
  dec,
} from './syscalls/shared.ts';

export { WasiExit, type WasiStdio };

export interface WasiOptions {
  version?: 'preview1' | string;
  args?: string[];
  env?: Record<string, string>;
  preopens?: Record<string, string>;
  /**
   * Guest path of the preopen used as the guest's cwd (relative-path default).
   *
   * WASI preview1 has no `getcwd`/`chdir`; a guest derives cwd from the preopen
   * table. Consumers (esbuild's Go/WASIp1 runtime) treat fd 3 (first preopen) as
   * cwd. Passing `cwd` allocates the named preopen fd 3 explicitly rather than
   * depending on `Object.keys` order; omitting it keeps insertion-order first.
   * Resolves Q-2026-05-27-003 (Option A). See ADR-0049.
   */
  cwd?: string;
  /** Text sinks: each fd_write iovec decoded alone (lossy: backlog `runtime-wasi/wasi-guest-bytes-decode`). */
  stdout?: (chunk: string) => void;
  stderr?: (chunk: string) => void;
  /** Next stdin chunk, `null` at EOF (immediate EOF when absent). */
  stdin?: () => Uint8Array | null;
  /** Byte-exact stdio; replaces `stdout`/`stderr`/`stdin`. `node:wasi` routes host fds through it. */
  stdio?: WasiStdio;
}

export class Wasi {
  readonly imports: WebAssembly.Imports;
  private memory: WebAssembly.Memory | null = null;
  private readonly fds: Map<number, FileDescriptor> = new Map();
  private readonly nextFd = { value: 3 };
  private readonly exited = { value: false };
  private readonly exitCode = { value: 0 };
  private readonly stdoutBuffer: string[] = [];
  private readonly stderrBuffer: string[] = [];

  constructor(opts: WasiOptions = {}) {
    const args = opts.args ?? ['rifty-wasi'];
    const env = opts.env ?? {};
    const preopens = opts.preopens ?? {};
    const stdio = opts.stdio ?? this.textStdio(opts);

    this.fds.set(0, { type: 'stdin' });
    this.fds.set(1, { type: 'stdout' });
    this.fds.set(2, { type: 'stderr' });
    // `cwd` option hoists the named preopen to fd 3 (the guest's cwd); ADR-0049.
    const keys = Object.keys(preopens);
    if (opts.cwd !== undefined) {
      if (!(opts.cwd in preopens)) {
        throw new Error(`WASI: cwd '${opts.cwd}' is not one of the preopens`);
      }
      keys.sort((a, b) => (a === opts.cwd ? -1 : b === opts.cwd ? 1 : 0));
    }
    let fd = 3;
    for (const guestPath of keys) {
      this.fds.set(fd, {
        type: 'dir',
        path: preopens[guestPath],
        isPreopen: true,
        preopenName: guestPath,
      });
      fd++;
    }
    this.nextFd.value = fd;

    const ctx: WasiCtx = {
      args,
      env,
      fds: this.fds,
      // `AT_FDCWD` resolves to fd 3. With no preopens it points at an absent
      // fd, so an `AT_FDCWD`-relative call gets `E_BADF` — the honest signal.
      cwdFd: 3,
      nextFd: this.nextFd,
      exited: this.exited,
      exitCode: this.exitCode,
      stdio,
      view: () => this.memView(),
      bytes: () => this.memBytes(),
    };

    this.imports = {
      wasi_snapshot_preview1: {
        ...fdSyscalls(ctx),
        ...pathSyscalls(ctx),
        ...procSyscalls(ctx),
      },
    };
  }

  get wasiImport(): WebAssembly.ModuleImports {
    return this.imports.wasi_snapshot_preview1 as WebAssembly.ModuleImports;
  }

  getImportObject(): WebAssembly.Imports {
    return { wasi_snapshot_preview1: this.wasiImport };
  }

  initialize(instance: WebAssembly.Instance): void {
    this.bindExportedMemory(instance);
    const start = instance.exports._start;
    if (typeof start === 'function') {
      throw new Error('WASI.initialize requires a module without _start export');
    }
    const initialize = instance.exports._initialize;
    if (initialize !== undefined && typeof initialize !== 'function') {
      throw new Error('WASI module _initialize export is not callable');
    }
    if (typeof initialize === 'function') initialize();
  }

  /** Convenience: instantiate and call `_start`. Returns the exit code. */
  start(instance: WebAssembly.Instance): number {
    this.bindExportedMemory(instance);
    const start = instance.exports._start as (() => void) | undefined;
    if (!start) throw new Error('WASI module has no _start export');
    try {
      start();
    } catch (err) {
      if (!this.exited.value) throw err;
    }
    return this.exitCode.value;
  }

  collectedStdout(): string {
    return this.stdoutBuffer.join('');
  }
  collectedStderr(): string {
    return this.stderrBuffer.join('');
  }

  private textStdio(opts: WasiOptions): WasiStdio {
    const onStdout = opts.stdout ?? ((c: string) => this.stdoutBuffer.push(c));
    const onStderr = opts.stderr ?? ((c: string) => this.stderrBuffer.push(c));
    const onStdin = opts.stdin ?? (() => null);
    return {
      write(fd, bytes) {
        (fd === 1 ? onStdout : onStderr)(dec.decode(bytes));
        return E_SUCCESS;
      },
      read: () => onStdin() ?? new Uint8Array(0),
    };
  }

  private memView(): DataView {
    if (!this.memory) throw new Error('WASI: memory not set');
    return new DataView(this.memory.buffer);
  }
  private memBytes(): Uint8Array {
    if (!this.memory) throw new Error('WASI: memory not set');
    return new Uint8Array(this.memory.buffer);
  }
  private bindExportedMemory(instance: WebAssembly.Instance): void {
    const memory = instance.exports.memory;
    if (memory === undefined) return;
    if (!(memory instanceof WebAssembly.Memory)) {
      throw new Error('WASI module memory export is not WebAssembly.Memory');
    }
    this.memory = memory;
  }
}

/** Convenience: compile bytes (or reuse a precompiled Module — the caller's
 * cross-run compile cache), instantiate with the WASI shim, run `_start`. A
 * fresh instance per call keeps one-process-per-run WASI semantics either way. */
export async function runWasi(
  wasm: BufferSource | WebAssembly.Module,
  opts: WasiOptions = {},
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  const wasi = new Wasi(opts);
  // Branch on the RESULT, not the input: `wasm instanceof WebAssembly.Module` is
  // realm-local (a Module from node:vm / a structured-clone boundary fails it,
  // yet instantiate() accepts it and returns a bare Instance). The Instance is
  // always created by THIS realm's WebAssembly, so its instanceof is reliable.
  const result: WebAssembly.Instance | WebAssembly.WebAssemblyInstantiatedSource =
    await WebAssembly.instantiate(wasm as BufferSource, wasi.imports);
  const instance = result instanceof WebAssembly.Instance ? result : result.instance;
  let exitCode = 0;
  try {
    exitCode = wasi.start(instance);
  } catch (err) {
    if (err instanceof WasiExit) exitCode = err.exitCode;
    else throw err;
  }
  return { exitCode, stdout: wasi.collectedStdout(), stderr: wasi.collectedStderr() };
}
