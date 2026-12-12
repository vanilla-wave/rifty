/**
 * Shape of a parity case. Each `*.case.ts` under `cases/` default-exports one
 * of these. The runner executes `code` in real Node (via child_process) and in
 * the rifty runtime (in-process, through `@riftydev/runtime-js/loader`), then
 * compares stdouts. Any divergence is a bug.
 */
export interface ParityCase {
  /**
   * Files preloaded from the case fs root. With `cwd: '/app'`, `app/data.txt`
   * is read by fs APIs as relative `data.txt`; a copy also sits beside
   * `/work/main.*` for relative module imports from the case entry.
   */
  readonly setup?: {
    readonly files?: Readonly<Record<string, string>>;
    /** Symbolic links (path → target as written), made beside every copy of the files. */
    readonly links?: Readonly<Record<string, string>>;
  };
  /**
   * Relative-path ANCHOR for both runtimes, as an absolute POSIX path from the
   * case's fs root (default `'/'`). Rifty: `setProcessCwd(cwd)`; Node child:
   * `<workDir>/<cwd>` (created if absent). Setup files keep their root-relative
   * anchors — a case with `files: {'app/data.txt': …}, cwd: '/app'` reads it as
   * `data.txt`. This is what makes relative-path resolution bugs parity-visible:
   * at the historical pinned cwd `/`, an fs surface that DROPS cwd resolution
   * (treating `data.txt` as `/data.txt`) still resolved identically by accident.
   * The `process.cwd()` VALUES differ (Node: the absolute temp `<workDir>/<cwd>`;
   * rifty: `<cwd>`) — a case must never PRINT cwd or resolved-absolute paths,
   * only rely on the anchoring.
   */
  readonly cwd?: string;
  /**
   * The rifty side patches shared intrinsics (`%TypedArray%.prototype` members,
   * global `Uint8Array`/`ArrayBuffer`/`DataView`, `RegExp.prototype`, …) or
   * `globalThis` across an async boundary: `runInRifty` executes it in a
   * disposable Worker realm (and `cli.ts` runs the Node oracle first) so no
   * host-realm reader (esbuild `--ping` service, Node oracle, Vitest IPC) sees
   * the patched intrinsics and any un-restored patch dies with the Worker (#724).
   * Includes same-realm Node children: starting one patches Promise.prototype.then.
   */
  readonly patchesSharedRealm?: true;
  /**
   * Rifty-side keepalive drain cap (default 1 s): how long the program may keep
   * work pending after its entry ran. A long generated matrix raises it; a hang
   * still fails at the cap.
   */
  readonly drainCapMs?: number;
  /** Optional stdin chunks written to both runtimes after the entry attaches listeners. */
  readonly stdin?: readonly Uint8Array[];
  /** Source to evaluate as CJS in /work/main.js (or ESM in /work/main.mjs). */
  readonly code: string;
  /**
   * Compare stderr too: both sides append {@link STDERR_SEPARATOR} + stderr to the compared
   * stdout. Seeded-process kinds only (`worker-env`, `child-worker`, `stdin`): the plain
   * same-realm rifty run has no stderr of its own.
   */
  readonly stderr?: true;
  /** If set, both runtimes must produce stdout matching this (in addition to matching each other). */
  readonly expected?: string | RegExp;
  /**
   * A declared divergence (its owner names the backlog item): Node's stdout as rifty must give it.
   * Applied to Node's side only, before the comparison.
   */
  readonly nodeDeclared?: (nodeStdout: string) => string;
  /** Exact native Worker constructions required by a physical Worker case. */
  readonly expectedPhysicalWorkers?: number;
  /**
   * Exact native-Node argv for each eval launch. Present only for
   * `kind: 'node-cli-eval'`; the harness derives rifty's source, print mode,
   * execArgv, and script args from this one CLI carrier before either side runs.
   */
  readonly nodeCliEval?: {
    readonly sequential: readonly NodeCliEvalInvocation[];
    readonly concurrent?: readonly NodeCliEvalInvocation[];
  };
  /**
   * Module kind. Defaults to 'cjs'.
   *
   * - `'cjs'` / `'esm'` — module-shape parity (`node:path`, `node:buffer`, …).
   *   The rifty side runs through `@riftydev/runtime-js/loader` only.
   * - `'http'` — opt-in `@riftydev/net` registration mode. The rifty side ALSO
   *   imports `@riftydev/net/register-builtins` so `require('node:http')` resolves,
   *   and both runtimes expose a normalised request-driver global,
   *   `__riftyHttpRequest(port, path, init?) => Promise<{ status, statusText,
   *   contentType, body }>`. On the Node side the driver is a real
   *   `http.request` to `127.0.0.1:<port>`; on the rifty side it is
   *   `dispatchToPort(port, new Request('http://preview.local:<port><path>'))`.
   *   This is the ONLY way to exercise rifty's `node:http` *server* surface
   *   head-to-head against Node — the default modes never register `node:http`
   *   (it lives in `@riftydev/net`, which the runner does not import by default).
   *   The runner is a `tools/` harness permitted to import higher layers.
   * - `'ts-esm'` — TypeScript-on-import ESM mode. Both `code` and any `.ts`
   *   `setup.files` are written verbatim and the entry is `main.ts`. The Node
   *   side runs `main.ts` through a FULL TS transform (the vendored `tsx`), NOT
   *   Node's strip-only `--experimental-strip-types`, so codegen-requiring TS
   *   (`enum`, parameter properties) lowers the same way rifty's esbuild hook
   *   lowers it — strip-only would throw `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX` on
   *   those (ADR-0132).
   *   The rifty side builds `createModuleLoader(vfs, { cwd, workspace,
   *   transformSource })`; the Node-only harness injects workspace esbuild to
   *   strip types / lower JSX before the AST ESM rewrite. Product esbuild
   *   activation is proved separately through the browser registry adapter.
   * - `'sqlite'` — opt-in `node:sqlite` registration mode (ADR-0065). Like
   *   `'http'` for `@riftydev/net`'s `node:http`, the rifty side imports
   *   `@riftydev/net/sqlite/register-builtins` so `require('node:sqlite')` resolves
   *   to the sql.js-backed `DatabaseSync` shim, and it AWAITS
   *   `initSqliteEngine()` first so the synchronous `DatabaseSync` constructor
   *   has its WASM handle ready (the one async step the synchronous surface
   *   depends on). The case `code` is otherwise plain CJS — the Node side runs
   *   the genuine `node:sqlite` `DatabaseSync` (Node ≥22) with no preamble.
   * - `'exec-sync'` — opt-in `child_process.execSync` SAB-path mode (ADR-0084 #23).
   *   `execSync` is SAB-only by design (ADR-0011 — the in-realm fallback was
   *   removed as a silent stub), so the default loader path would throw
   *   `NotImplementedError`. This mode wires a REAL kernel `SyncRpcDispatcher` +
   *   `SabRing` + the v2 binary-frame encode/decodeReply round-trip and a
   *   synchronous in-realm child runner that captures stdout BYTES, then
   *   publishes the `__riftyKernelSyncCall` shim so the case's `execSync` returns
   *   a byte-exact Buffer. `setup.files` are exposed to the child via the sync
   *   mirror. The Node side runs the genuine `child_process.execSync` (a real
   *   subprocess) with no preamble — so binary stdout must be routed through a
   *   HEX channel (`out.toString('hex')`) to survive the harness's UTF-8 capture.
   * - `'worker-env'` — physical kernel-backed `worker_threads.Worker` mode for
   *   ADR-0267 env parity. The rifty side runs the same case in an isolated host
   *   Worker, adapts a real native Worker to the kernel's DOM Worker boundary,
   *   and executes the production typed entry bootstrap + Node process install.
   *   This keeps host bootstrap metadata outside the child's guest `process.env`;
   *   the default same-realm fallback cannot prove that boundary.
   * - `'child-worker'` — physical Worker-backed `child_process` mode.
   * - `'tty-resize'` — real terminal-resize mode. Node runs under an OS PTY and
   *   changes its grid with `stty`; rifty receives the same change over its
   *   process-control MessagePort. The case prints one explicit result marker
   *   so PTY transcript noise cannot become the oracle.
   * - `'node-cli-eval'` — physical node-entry eval mode. Native Node receives
   *   exact CLI argv; rifty receives one `rifty.node-entry/v6` eval launch in a
   *   real kernel Worker. Results include stdout, scoped stderr, ordered stream
   *   frames, and exit status.
   */
  readonly kind?:
    | 'cjs'
    | 'esm'
    | 'http'
    | 'ts-esm'
    | 'sqlite'
    | 'exec-sync'
    | 'worker-env'
    | 'child-worker'
    | 'tty-resize'
    | 'node-cli-eval';
}

export interface NodeCliEvalInvocation {
  readonly label: string;
  /** Exact argv after process.execPath; sole source for both parity launches. */
  readonly nodeArgv: readonly string[];
  /** Absolute logical cwd, defaulting to the case cwd. */
  readonly cwd?: string;
  /**
   * Test-only causal output gates. After observing each exact marker on its
   * physical stream, both runners write the 1-based step token to stdin.
   * Frames are the parent's read order of two pipes, which keeps the write order
   * only for stdout first, then only stderr; any other order needs a gate (#629).
   */
  readonly stdioHandshake?: readonly {
    readonly stream: 'stdout' | 'stderr';
    readonly marker: string;
  }[];
  /** Keep only Node's in-scope eval prelude/error/first user frame. */
  readonly evalErrorStderr?: boolean;
  /** Keep the rejected-Promise prefix/user frame, not Node-internal frames. */
  readonly rejectedPromiseStdout?: boolean;
}

/** Harness-owned launch semantics derived once from {@link NodeCliEvalInvocation.nodeArgv}. */
export interface ResolvedNodeCliEvalInvocation extends NodeCliEvalInvocation {
  /** Loader-owned eval source; never placed in rifty argv/env/VFS. */
  readonly source: string;
  readonly print: boolean;
  /** Exact original Node eval option tokens exposed as process.execArgv. */
  readonly execArgv: readonly string[];
  /** Exact arguments after the eval source; process argv has no entry path. */
  readonly scriptArgs: readonly string[];
}

/**
 * Validated case cwd: absolute, no `.`/`..` segments, default `'/'`. Shared by
 * both runners so a malformed cwd fails loudly and identically on each side.
 */
export function caseCwd(testCase: ParityCase): string {
  const cwd = testCase.cwd ?? '/';
  const segments = cwd.split('/').filter((s) => s !== '');
  if (!cwd.startsWith('/') || segments.some((s) => s === '.' || s === '..')) {
    throw new Error(`ParityCase.cwd must be an absolute POSIX path without dot segments: ${cwd}`);
  }
  return segments.length === 0 ? '/' : `/${segments.join('/')}`;
}

export interface CaseRun {
  readonly file: string;
  readonly nodeStdout: string;
  readonly riftyStdout: string;
  readonly match: boolean;
  readonly diff?: string;
  readonly error?: string;
}

export const STDERR_SEPARATOR = '--- stderr ---\n';

/** The compared output of one side: stdout, plus stderr when the case asks for it. */
export function withStderr(
  testCase: ParityCase,
  stdout: string,
  stderr: string | undefined,
): string {
  if (testCase.stderr !== true) return stdout;
  if (stderr === undefined) throw new TypeError('ParityCase.stderr requires a seeded process kind');
  return `${stdout}${STDERR_SEPARATOR}${stderr}`;
}
