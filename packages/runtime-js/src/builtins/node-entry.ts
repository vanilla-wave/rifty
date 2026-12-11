/**
 * Run a VFS Node entry through the rifty module loader (ADR-0137).
 *
 * Shared by the shell `.bin` executor (a `node_modules/.bin/<name>` launcher
 * shim) and `child_process` (`node <script>`): both need a Node entry executed
 * with shebang stripping AND relative `import`/`require` resolved against the
 * VFS — which only `createModuleLoader` does. The kernel's raw `kind:'source'`
 * path (`new AsyncFunction`) does neither, so it cannot run either.
 *
 * `.bin` launchers are NOT executed as text: a launcher is
 * `#!/usr/bin/env node` + `import('../<pkg>/<bin>')`, and dynamic `import()`
 * inside a CJS module is not routed to the loader. Instead we read the shim,
 * pull its launcher target, and import THAT through the loader (resolved
 * against the shim's own path) — running the real bin (CJS or ESM).
 *
 * Pure module-loader work; the caller runs it inside the Worker realm where the
 * VFS sync mirror and the Node `process` shim are already installed.
 */

import { NotImplementedError } from '@riftydev/io';
import type { FsSync } from '@riftydev/vfs';
import { linkView } from '@riftydev/vfs/internal';
import { registerNodeEvalDrainLifecycle } from '../internal/event-loop-keepalive.ts';
import { nodeStartupOptions } from '../internal/node-startup-options.ts';
import { forgetUncountedSources } from '../internal/pending-imports.ts';
import { ModuleLoadError } from '../module-loader/errors.ts';
import {
  type ModuleLoader,
  createModuleLoader,
  createNodeEvalScriptRunner,
  prepareNodeEvalCompiler,
  projectNodeEvalError,
} from '../module-loader/loader.ts';
import type { TwinSubstitutionOptions } from '../module-loader/twin-substitution.ts';
import { formatNodeEvalPrintValue, formatNodeEvalPrintValueNow } from '../repl/inspect.ts';
import { forgetEntryEvaluation } from './entry-unsettled-await.ts';
import { setFatalEvalRejection, setFatalEvalSource } from './fatal-report.ts';
import { refreshRuntimeJsProcessBuiltin } from './index.ts';
import { importNodeMain } from './node-entry-main.ts';
import {
  type UncaughtOrigin,
  dispatchUncaughtException,
  fatalReportText,
  forgetNodeProcessFatal,
  isRiftyProcessExit,
  nodeFatalReportInstalled,
  terminateFatalToParent,
} from './process-lifecycle-events.ts';

const utf8 = new TextDecoder();
const reflectApplyPrimordial = Reflect.apply;
const reflectDefinePropertyPrimordial = Reflect.defineProperty;
const reflectDeletePropertyPrimordial = Reflect.deleteProperty;

/** Node Module._load(isMain): `process.mainModule` is a plain own data property. */
function publishMainModule(module: object): void {
  const process = (globalThis as { process?: object }).process;
  if (process === undefined) return;
  reflectDefinePropertyPrimordial(process, 'mainModule', {
    value: module,
    writable: true,
    enumerable: true,
    configurable: true,
  });
}

interface NodeEvalTerminalProcess {
  writeStdout(chunk: string): void;
  writeStderr(chunk: string): void;
  exit(code: number): unknown;
}

function captureNodeEvalTerminalProcess(): NodeEvalTerminalProcess {
  const process = (
    globalThis as typeof globalThis & {
      process?: {
        readonly stdout?: { readonly write?: (chunk: string) => unknown };
        readonly stderr?: { readonly write?: (chunk: string) => unknown };
        readonly exit?: (code?: unknown) => unknown;
      };
    }
  ).process;
  const stdout = process?.stdout;
  const stderr = process?.stderr;
  const writeStdout = stdout?.write;
  const writeStderr = stderr?.write;
  const exit = process?.exit;
  if (
    process === undefined ||
    stdout === undefined ||
    stderr === undefined ||
    typeof writeStdout !== 'function' ||
    typeof writeStderr !== 'function' ||
    typeof exit !== 'function'
  ) {
    throw new Error('node eval requires the active process stdout, stderr, and exit');
  }
  return {
    writeStdout(chunk) {
      reflectApplyPrimordial(writeStdout, stdout, [chunk]);
    },
    writeStderr(chunk) {
      reflectApplyPrimordial(writeStderr, stderr, [chunk]);
    },
    exit(code) {
      return reflectApplyPrimordial(exit, process, [code]);
    },
  };
}

/**
 * Real-Node printed form of an uncaught CJS-loader `MODULE_NOT_FOUND`: the
 * `Error: <message>` line — the message already carries Node's `Require stack:`
 * block when the require-stack is non-empty — followed by the inspected tail of
 * the error's own props, `{ code, requireStack }`. ALL stack frames are dropped:
 * the `node:internal/…` loader frames have no in-browser equivalent (and are
 * version-specific noise tooling does not match on), and rifty does not
 * synthesize the Node-style user call-site frame either — so a nested miss omits
 * the `at <file>` line Node would interleave (an entry miss has no user frame
 * anyway). The `Node.js vX` trailer is likewise omitted. `requireStack` uses
 * Node's INLINE array form (`[]` / `[ 'a', 'b' ]`) — faithful for the common
 * short-path case; util.inspect's multi-line wrap for long paths + single-quote
 * escaping are not reproduced. See docs/public/compat/process.md.
 */
function formatNodeModuleNotFound(err: ModuleLoadError): string {
  const stack = err.requireStack ?? [];
  const inspected = stack.length === 0 ? '[]' : `[ ${stack.map((p) => `'${p}'`).join(', ')} ]`;
  return `Error: ${err.message}\n{\n  code: '${err.code}',\n  requireStack: ${inspected}\n}`;
}

/** A guest value whose traps throw (a revoked Proxy) is no loader miss. */
function isLoaderMiss(err: unknown): err is ModuleLoadError {
  try {
    return (
      err instanceof ModuleLoadError &&
      err.code === 'MODULE_NOT_FOUND' &&
      err.requireStack !== undefined
    );
  } catch {
    return false;
  }
}

/**
 * Surface an uncaught `MODULE_NOT_FOUND` as Node's CJS-loader Error. The kernel
 * worker-entry writes `err.stack` to the child stderr, so set it to the printed
 * form above (plain `Error` name, no rifty `ModuleLoadError` name / frames).
 * `code`/`requireStack` ride along for error-matching tooling.
 *
 * Gated on `requireStack` being present: the resolver sets it ONLY on the
 * CJS-loader-shaped misses (a missing entry — incl. `.mjs`, which Node runs
 * through the CJS loader — and a nested `require()`), where this CJS printed
 * form is faithful. A nested ESM `import()` miss (Node's `ERR_MODULE_NOT_FOUND`,
 * a shape rifty does not emit yet) carries NO `requireStack`, so it is left as
 * the honest rifty `ModuleLoadError` rather than masquerade as the CJS form.
 * Every other error propagates unchanged (the generic-throw path stays
 * `err.stack`). TODO(backlog: runtime-js/esm-import-miss-err-module-not-found)
 */
function asNodePrintedError(err: unknown): unknown {
  if (isLoaderMiss(err)) {
    const out = new Error(err.message) as Error & {
      code?: string;
      requireStack?: readonly string[];
    };
    out.stack = formatNodeModuleNotFound(err);
    out.code = err.code;
    out.requireStack = err.requireStack;
    return out;
  }
  return err;
}

/**
 * The launcher target of a linker `.bin` shim — the relative specifier in its
 * `import('…')`, or `null` when `source` is not a recognizable launcher.
 */
export function parseBinLauncherTarget(source: string): string | null {
  const m = source.match(/import\(\s*['"]([^'"]+)['"]\s*\)/);
  return m ? (m[1] as string) : null;
}

/**
 * `.bin/<name>` as npm writes it: a link to the bin (ADR-0596). Linux execs the target by its
 * shebang; a node one runs as `node <link>` (main resolved through the real path). Any other
 * interpreter, or none (`sh` fallback), stays a loud gap.
 */
function binIsNodeLink(view: FsSync, path: string): boolean {
  if (view.lstatSync(path).isSymbolicLink !== true) return false;
  const head = utf8.decode(view.readFileRangeSync(path, 0, 256)).split('\n', 1)[0] as string;
  if (head.startsWith('#!') && /\bnode\b/.test(head)) return true;
  throw new NotImplementedError(
    'runtime-js.bin-launcher',
    `node_modules/.bin link to a non-node program: ${path} (${head.startsWith('#!') ? head : 'no shebang'})`,
  );
}

export interface RunNodeProgramEntryOptions {
  readonly kind?: 'program';
  readonly vfs: FsSync;
  /** Absolute VFS path: a `.bin` launcher shim when `bin`, else a Node script. */
  readonly entryPath: string;
  readonly cwd: string;
  /** `entryPath` is a `node_modules/.bin/<name>` launcher — run its target. */
  readonly bin?: boolean;
  /** Loader factory seam (tests inject; production uses the real loader). */
  readonly createLoader?: (vfs: FsSync, opts: { cwd: string }) => ModuleLoader;
  /** Optional load-time native-package → twin redirect hook. */
  readonly twinSubstitution?: TwinSubstitutionOptions;
}

export interface RunNodeEvalEntryOptions {
  readonly kind: 'eval';
  readonly vfs: FsSync;
  readonly cwd: string;
  readonly source: string;
  readonly print: boolean;
  readonly explicitCommonJs: boolean;
  /** Optional load-time native-package → twin redirect hook. */
  readonly twinSubstitution?: TwinSubstitutionOptions;
}

export type RunNodeEntryOptions = RunNodeProgramEntryOptions | RunNodeEvalEntryOptions;

function exportedPromise(ns: Record<string, unknown>): PromiseLike<unknown> | null {
  const candidates = [ns.__promise];
  const d = ns.default;
  if (d && (typeof d === 'object' || typeof d === 'function')) {
    candidates.push((d as Record<string, unknown>).__promise);
  }
  for (const candidate of candidates) {
    if (!candidate || (typeof candidate !== 'object' && typeof candidate !== 'function')) continue;
    const then = (candidate as { then?: unknown }).then;
    if (typeof then === 'function') return candidate as PromiseLike<unknown>;
  }
  return null;
}

/** Import the resolved Node entry (or a `.bin` launcher's target) via the loader. */
export async function runNodeEntry(opts: RunNodeEntryOptions): Promise<void> {
  refreshRuntimeJsProcessBuiltin();
  // A reused in-process process (no-COI) starts without a previous run's main.
  const process = (globalThis as { process?: object }).process;
  if (process !== undefined) reflectDeletePropertyPrimordial(process, 'mainModule');
  setFatalEvalSource(null);
  forgetNodeProcessFatal();
  forgetEntryEvaluation();
  forgetUncountedSources();
  if (opts.kind === 'eval') {
    // Capture the installed process capabilities before guest code can replace
    // `process`, its streams, or their methods. Late eval terminals are runtime
    // work and must not trust guest-mutated globals.
    const terminalProcess = captureNodeEvalTerminalProcess();
    setFatalEvalSource(opts.source);
    const preparation = prepareNodeEvalCompiler(opts.source);
    const compiler = preparation === undefined ? undefined : await preparation;
    setFatalEvalRejection((reason) =>
      projectNodeEvalError(reason, opts.source, 'unhandled', compiler),
    );
    let completion: unknown;
    let printCompletion = opts.print;
    try {
      completion = createNodeEvalScriptRunner({
        vfs: opts.vfs,
        cwd: opts.cwd,
        explicitCommonJs: opts.explicitCommonJs,
        compiler,
        ...(opts.twinSubstitution === undefined ? {} : { twinSubstitution: opts.twinSubstitution }),
      }).run(opts.source);
    } catch (error) {
      // ADR-0445: a listener-handled eval throw continues with no `-p` result.
      const outcome = dispatchUncaughtException(error, 'uncaughtException');
      if (outcome.kind === 'exited') throw outcome.signal;
      if (outcome.kind !== 'handled')
        throw projectNodeEvalError(error, opts.source, 'sync', compiler);
      printCompletion = false;
    }
    registerNodeEvalDrainLifecycle({
      // At once unless the value is a promise: an `exit()` then ends the Worker inside the call.
      beforeExit: () => {
        if (!printCompletion) return;
        const now = formatNodeEvalPrintValueNow(completion);
        if (now !== null) return void terminalProcess.writeStdout(`${now}\n`);
        return (async () => {
          terminalProcess.writeStdout(`${await formatNodeEvalPrintValue(completion)}\n`);
        })();
      },
      projectUnhandled: (reason, origin) =>
        projectNodeEvalError(
          reason,
          opts.source,
          origin === 'uncaught-error' ? 'uncaught' : 'unhandled',
          compiler,
        ),
      terminateUnhandled: (reason) => {
        terminalProcess.writeStderr(
          nodeFatalReportInstalled()
            ? fatalReportText(reason)
            : `${reason instanceof Error ? (reason.stack ?? `${reason.name}: ${reason.message}`) : String(reason)}\n`,
        );
        try {
          const returned = terminalProcess.exit(1);
          throw new Error(`node eval process.exit(1) returned ${String(returned)}`);
        } catch (error) {
          if (isRiftyProcessExit(error)) return error;
          throw error;
        }
      },
    });
    return;
  }
  const loader = opts.createLoader
    ? opts.createLoader(opts.vfs, { cwd: opts.cwd })
    : createModuleLoader(opts.vfs, {
        cwd: opts.cwd,
        ...(opts.twinSubstitution === undefined ? {} : { twinSubstitution: opts.twinSubstitution }),
      });
  let entrySpecifier = opts.entryPath;
  let preloading = true;
  try {
    // ADR-0449 §5: `--require` preloads, in order, from the cwd, before the entry.
    for (const preload of nodeStartupOptions().preloads) {
      requirePreload(loader, preload, opts.cwd);
    }
    preloading = false;
    if (opts.bin && !binIsNodeLink(linkView(opts.vfs), opts.entryPath)) {
      const shim = utf8.decode(linkView(opts.vfs).readFileBytesSync(opts.entryPath));
      const target = parseBinLauncherTarget(shim);
      if (target === null) {
        // Loud, never a silent no-op: the shell resolved a shim we can't launch.
        throw new NotImplementedError(
          'runtime-js.bin-launcher',
          `unrecognized node_modules/.bin launcher shim: ${opts.entryPath}`,
        );
      }
      entrySpecifier = target;
      // Resolve the launcher target against the shim's own path, then run it.
      const { namespace } = await importNodeMain(loader, target, opts.entryPath, publishMainModule);
      const pending = exportedPromise(namespace);
      if (pending) await pending;
      return;
    }
    await importNodeMain(loader, opts.entryPath, opts.entryPath, publishMainModule);
  } catch (err) {
    // A missing entry (`node ./nope.js`) or an uncaught nested-require miss
    // surfaces real Node's `Error: Cannot find module … { code, requireStack }`
    // on the child stderr instead of rifty's ModuleLoadError name + frames
    // (backlog/runtime-js/node-entry-miss-node-shape). All other throws are
    // re-raised unchanged.
    // The fatal report prints the loader's error in Node's shape itself, frames
    // included; the text-built stand-in is for hosts that print `err.stack`.
    const printed = nodeFatalReportInstalled() ? err : asNodePrintedError(err);
    // ADR-0445: Node delivers an entry throw to `uncaughtException`; a handled
    // one leaves the loop running.
    const origin = preloading
      ? 'uncaughtException'
      : entryOrigin(loader, entrySpecifier, opts.entryPath);
    const outcome = dispatchUncaughtException(printed, origin);
    if (outcome.kind === 'handled') return;
    if (outcome.kind === 'exited') throw outcome.signal;
    throw terminateFatalToParent(printed) ?? printed;
  }
}

/** Node's `Module._preloadModules`: a miss names the synthetic `internal/preload` parent. */
function requirePreload(loader: ModuleLoader, preload: string, cwd: string): void {
  try {
    loader.require(preload, cwd);
  } catch (err) {
    if (
      !(err instanceof ModuleLoadError) ||
      err.code !== 'MODULE_NOT_FOUND' ||
      err.specifier !== preload ||
      err.importer !== cwd
    ) {
      throw err;
    }
    throw new ModuleLoadError(
      'MODULE_NOT_FOUND',
      preload,
      `Cannot find module '${preload}'\nRequire stack:\n- internal/preload`,
      'internal/preload',
      ['internal/preload'],
    );
  }
}

/** Node reports an ES module entry's evaluation error with origin `unhandledRejection`. */
function entryOrigin(loader: ModuleLoader, specifier: string, from: string): UncaughtOrigin {
  try {
    const kind = loader.resolver.resolve(specifier, { fromFile: from, esm: true }).kind;
    return kind === 'esm' ? 'unhandledRejection' : 'uncaughtException';
  } catch {
    return 'uncaughtException';
  }
}
