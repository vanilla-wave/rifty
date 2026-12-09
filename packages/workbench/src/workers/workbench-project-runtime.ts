import { NotImplementedError } from '@riftydev/io';
import { readRootProcessSnapshot } from '@riftydev/kernel';
import { NODE_PROCESS_IDENTITY, RIFTY_ACCOUNT, classifyNodeInvocation } from '@riftydev/runtime-js';
import { binNameOf, createPreviewScope } from '@riftydev/shadow-registry/runtime/common';
import {
  type BinExecutor,
  type CommandContext,
  type ProcessExit,
  Shell,
  type ShellCommandResult,
} from '@riftydev/shell';
import { type VfsMutationGuard, isAbsolute, normalizePath } from '@riftydev/vfs';
import type { OwnerToPageFrame, PageToOwnerFrame } from '../glue/pty-protocol.ts';
import { reachableCwd } from '../glue/reachable-cwd.ts';
import { runNestedShellCommand } from '../glue/run-nested-shell-command.ts';
import { nodeProjectRootShellCommand } from '../workbench/internal/node-command.ts';
import type { NodeServerPackageConfig } from '../workbench/internal/project-package-config.ts';
import { toProjectPath } from '../workbench/project-file-boundary.ts';
import { isBinShimPath } from './bin-entry-path.ts';
import { createDevServerController } from './dev-server-controller.ts';
import {
  GUEST_HOME,
  type GuestRoots,
  createGuestLayout,
  resolveGuestPath,
} from './guest-layout.ts';
import { resolveNodeEntry } from './node-entry-resolve.ts';
import { readNodeWorkerRuntimeConfig } from './node-worker-runtime-config.ts';
import { createOwnerChildBinExecutor } from './owner-child-bin-executor.ts';
import { createOwnerChildDevServer } from './owner-child-dev-server.ts';
import {
  type OwnerNodeExecution,
  createOwnerChildNodeExecutor,
} from './owner-child-node-executor.ts';
import type {
  OwnerNpmCommandOptions,
  OwnerPackageConfig,
  OwnerPackageState,
} from './owner-package-state.ts';
import { createOwnerProcessListCommand } from './owner-process-list-command.ts';
import type { OwnerVfsAuthority } from './owner-vfs-authority.ts';
import {
  createInstalledBinPreviewHooks,
  createNodePreviewRunHooks,
  createPreviewOriginCapture,
  runPtyDevServerShellCommand,
} from './preview-producer-bindings.ts';
import { createPreviewRegistry } from './preview-registry.ts';
import {
  type ProjectTerminalNamespace,
  createProjectTerminalNamespace,
} from './project-terminal-namespace.ts';
import { type PtyServer, createPtyServer } from './pty-server.ts';

export interface WorkbenchProjectRuntimeOptions {
  /** Materializer-owned root. Page claims and project ids are resolved before this seam. */
  readonly projectRoot: string;
  /** Guest mount point of the project (Workbench `publicProjectRoot`, ADR-0531). */
  readonly publicRoot: string;
  /** Exact config already activated by the lifetime package authority. */
  readonly packageConfig: OwnerPackageConfig;
  readonly authority: OwnerVfsAuthority;
  readonly packageState: OwnerPackageState;
  readonly nodeEntryWorkerUrl: string;
  readonly devServerWorkerUrl: string;
  readonly previewPrefix?: string;
  readonly nodeWorkerRuntimeEnv: Readonly<Record<string, string>>;
  /** Project VFS owns package FIFO, semantic evidence, and reply publication. */
  readonly mutationGuard: VfsMutationGuard;
  /** Owner-applied VFS state must precede every observable PTY completion. */
  readonly publicationBarrier: () => Promise<void>;
  /** Optional consumer of real npm invocation facts. */
  readonly observeNpmOperation?: OwnerNpmCommandOptions['observeOperation'];
  /** Raw project-local PTY frames; lifetime owner wraps tokens outside this module. */
  readonly send: (frame: OwnerToPageFrame) => void;
}

export interface WorkbenchProjectRuntime {
  handlePtyFrame(frame: PageToOwnerFrame): void | Promise<void>;
  /** Fence producers synchronously; settle children, packages, then durability. */
  close(): Promise<void>;
}

interface CloseFailure {
  readonly phase: 'preview-fence' | 'pty' | 'packages' | 'durability';
  readonly error: unknown;
}

/**
 * Login-shell defaults a restored terminal seed may override (ADR-0531 §6):
 * the account `os.userInfo()` reports, and a `PATH` the shell and spawn resolve by.
 */
const LOGIN_ENV: Readonly<Record<string, string>> = Object.freeze({
  HOME: GUEST_HOME,
  USER: RIFTY_ACCOUNT.username,
  SHELL: RIFTY_ACCOUNT.shell,
  PATH: '/usr/local/bin:/usr/bin:/bin',
});

const CLOSE_PHASE_ORDER: Readonly<Record<CloseFailure['phase'], number>> = Object.freeze({
  pty: 0,
  'preview-fence': 1,
  packages: 2,
  durability: 3,
});

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function assertProjectRoot(options: WorkbenchProjectRuntimeOptions): string {
  if (
    typeof options.projectRoot !== 'string' ||
    !isAbsolute(options.projectRoot) ||
    normalizePath(options.projectRoot) !== options.projectRoot
  ) {
    throw new TypeError('Workbench project root must be an absolute normalized owner path');
  }
  if (options.packageConfig.cfg.root !== options.projectRoot) {
    throw new TypeError('Workbench package config root does not match the owner project root');
  }
  if (options.authority.statSyncOrNull(options.projectRoot)?.isDirectory !== true) {
    throw new TypeError(`Workbench owner project root is not a directory: ${options.projectRoot}`);
  }
  return options.projectRoot;
}

function assertCleanFlush(report: Awaited<ReturnType<OwnerVfsAuthority['flush']>>): void {
  if (report === undefined || report.total === 0) return;
  const details = report.failures
    .map((failure) => `${failure.op} ${failure.path}: ${failure.message}`)
    .join('; ');
  throw new Error(
    `${String(report.total)} unhealed persistence failure(s)${details ? `: ${details}` : ''}`,
  );
}

function publicNodeServerConfig(
  cfg: NodeServerPackageConfig,
  namespace: ProjectTerminalNamespace,
): NodeServerPackageConfig {
  return {
    ...cfg,
    root: namespace.layout.publicRoot,
    entryPath: namespace.toGuestPath(cfg.entryPath),
    seedFiles: Object.fromEntries(
      Object.entries(cfg.seedFiles).map(([path, content]) => [
        namespace.toGuestPath(path),
        content,
      ]),
    ),
  };
}

function projectSeedCwd(
  namespace: ProjectTerminalNamespace,
  ownerCwd: string | undefined,
): string | undefined {
  if (ownerCwd === undefined) return undefined;
  try {
    return namespace.toGuestPath(ownerCwd);
  } catch {
    return undefined;
  }
}

/** One active Workbench project; the lifetime owner retains storage/package authorities. */
export function createWorkbenchProjectRuntime(
  options: WorkbenchProjectRuntimeOptions,
): WorkbenchProjectRuntime {
  const projectRoot = assertProjectRoot(options);
  const layout = createGuestLayout(options.publicRoot, projectRoot);
  const guestRoots: GuestRoots = Object.freeze({
    remoteFsRoot: projectRoot,
    publicRoot: layout.publicRoot,
  });
  const namespace = createProjectTerminalNamespace({
    layout,
    fileSystem: options.authority,
    mutationGuard: options.mutationGuard,
    assertPortablePaths: (paths) => options.authority.assertPortablePaths(paths),
  });
  // A guest path with no owner tree (a mount ancestor such as `/`) maps to the
  // project root: owner PTY state and package admission are project-scoped.
  const ownerPathOrRoot = (path: string): string => {
    const resolved = resolveGuestPath(layout, path);
    return resolved.kind === 'mount' ? resolved.owner : projectRoot;
  };
  /** Per PTY session (set at `pty:open`): login defaults its seed did not bring (ADR-0531 §6). */
  const seededLogin = new Map<string, readonly string[]>();
  // An unchanged injected default stays out of the reported state, so a
  // persisted terminal state round-trips exactly (ADR-0278).
  const reportedEnv = (sid: string, env: Readonly<Record<string, string>>) => {
    const reported = { ...env };
    for (const key of seededLogin.get(sid) ?? []) {
      if (reported[key] === LOGIN_ENV[key]) delete reported[key];
    }
    return reported;
  };
  const send = (frame: OwnerToPageFrame): void => {
    if (frame.type === 'pty:exit') {
      options.send({
        ...frame,
        cwd: ownerPathOrRoot(frame.cwd),
        env: reportedEnv(frame.sid, frame.env),
      });
      return;
    }
    if (frame.type === 'pty:dev-server' && frame.cwd !== undefined) {
      options.send({ ...frame, cwd: ownerPathOrRoot(frame.cwd) });
      return;
    }
    options.send(frame);
  };
  const previews = createPreviewRegistry({ send, previewPrefix: options.previewPrefix });
  const serverRef: { current?: PtyServer } = {};
  let binSequence = 0;
  let nodeSequence = 0;
  let closePromise: Promise<void> | undefined;
  const reserveChildAdmission = (path: string) =>
    options.packageState.reserveChildAdmission(ownerPathOrRoot(path));
  const directNodeServerCommand =
    options.packageConfig.cfg.runtime === 'node-server'
      ? // The npm `dev` script names the entry relative to the project root.
        nodeProjectRootShellCommand(toProjectPath(projectRoot, options.packageConfig.cfg.entryPath))
      : null;

  const ownerNodeExecutor = createOwnerChildNodeExecutor(
    options.nodeEntryWorkerUrl,
    options.nodeWorkerRuntimeEnv,
    reserveChildAdmission,
  );
  const devServer =
    options.packageConfig.cfg.runtime === 'node-server'
      ? (() => {
          const cfg = options.packageConfig.cfg;
          const childCfg = publicNodeServerConfig(cfg, namespace);
          const child = createOwnerChildDevServer(
            options.devServerWorkerUrl,
            readNodeWorkerRuntimeConfig(options.nodeWorkerRuntimeEnv, 'workbench-project-runtime'),
            reserveChildAdmission,
          );
          return createDevServerController({
            lifecycle: previews,
            boot: (ctx, origin) =>
              child.boot({
                signal: ctx.signal,
                log: (chunk) => ctx.stdout.write(chunk),
                params: {
                  cfg: childCfg,
                  env: { ...ctx.env },
                  guestRoots,
                  previewScope: createPreviewScope(),
                  isTTY: ctx.isTTY === true,
                  cols: ctx.cols ?? 80,
                  rows: ctx.rows ?? 24,
                  terminal: ctx.terminal,
                },
                // Workbench has no page-owned VFS mirror: child writes already
                // land in the sole owner authority and its revision stream.
                onSnapshotDirty: () => {},
                onPortsChanged: (ports, previewScope) => {
                  const next = ports[0];
                  if (next === undefined) previews.clearDevServer();
                  else previews.setDevServer(next, previewScope, { origin, cwd: ctx.cwd });
                },
                flush: () => options.authority.flush(),
              }),
          });
        })()
      : null;

  const activeAdmission = (ptySid: string) => serverRef.current?.activeAdmission(ptySid) ?? null;

  const makeShell = (
    seed: { readonly cwd?: string; readonly env?: Record<string, string> } | undefined,
    ptySid: string,
  ): Shell => {
    const captureOrigin = createPreviewOriginCapture(activeAdmission, ptySid);
    const childBinExecutor = createOwnerChildBinExecutor(
      options.nodeEntryWorkerUrl,
      options.nodeWorkerRuntimeEnv,
      reserveChildAdmission,
      createInstalledBinPreviewHooks({
        captureOrigin,
        allocateSid: () => `workbench-bin-${++binSequence}`,
        previews,
      }),
      (request) => ({
        ...request,
        guestRoots,
        ...(options.packageConfig.cfg.runtime === 'node-server' &&
        isBinShimPath(request.shimPath) &&
        binNameOf(request.shimPath) === 'nodemon'
          ? {
              previewScope: createPreviewScope(),
              env: {
                ...request.env,
                PORT: String(options.packageConfig.cfg.port),
              },
            }
          : {}),
      }),
    );
    const executeInstalledBin: BinExecutor = async (binPath, args, ctx) => {
      await options.packageState.reassertTemplateNodeModules(options.packageConfig);
      return childBinExecutor(binPath, args, ctx);
    };
    const shell = new Shell({
      cwd: reachableCwd(
        namespace.fileSystem,
        projectSeedCwd(namespace, seed?.cwd),
        layout.publicRoot,
      ),
      // A login-shell HOME unless the seed brings its own (ADR-0531 §6).
      env: { ...LOGIN_ENV, ...(seed?.env ?? {}) },
      execBin: executeInstalledBin,
      fileSystem: namespace.fileSystem,
      mutationGuard: namespace.mutationGuard,
      assertPortablePaths: namespace.assertPortablePaths,
    });
    const npm = options.packageState.createNpmCommand(
      async (name, command, ctx) => {
        if (name === 'dev' && command === directNodeServerCommand && devServer !== null) {
          await options.packageState.reassertTemplateNodeModules(options.packageConfig);
          return runPtyDevServerShellCommand({
            captureOrigin,
            controller: devServer,
            ctx: {
              ...ctx,
              cwd: namespace.toGuestPath(ctx.cwd),
              fileSystem: namespace.fileSystem,
              mutationGuard: namespace.mutationGuard,
              assertPortablePaths: namespace.assertPortablePaths,
            },
          });
        }
        const nested = makeShell({ cwd: ctx.cwd, env: ctx.env }, ptySid);
        const exit = await runNestedShellCommand(nested, command, ctx);
        if (devServer !== null) previews.publish();
        return exit;
      },
      {
        mapInvocationContext: namespace.toOwnerContext,
        ...(options.observeNpmOperation === undefined
          ? {}
          : { observeOperation: options.observeNpmOperation }),
      },
    );
    shell.registerCommand('npm', async (args, ctx) => {
      try {
        return await npm(args, ctx);
      } catch (error) {
        return namespace.rethrowOwnerError(error);
      }
    });
    shell.registerCommand('ps', createOwnerProcessListCommand(readRootProcessSnapshot));
    const spawnNodeEntry = (
      execution: OwnerNodeExecution,
      scriptArgs: readonly string[],
      ctx: CommandContext,
    ): Promise<ProcessExit> => {
      const sid = `workbench-node-${++nodeSequence}`;
      const previewScope = createPreviewScope();
      return ownerNodeExecutor(
        execution,
        scriptArgs,
        ctx,
        createNodePreviewRunHooks({
          captureOrigin,
          previews,
          cwd: ctx.cwd,
          sid,
          previewScope,
          guestRoots,
        }),
      );
    };
    shell.registerCommand('node', async (args, ctx): Promise<ShellCommandResult> => {
      const invocation = classifyNodeInvocation(args);
      switch (invocation.kind) {
        case 'missing': {
          // TODO(backlog: runtime-js/node-cli-bare-repl)
          const resolved = resolveNodeEntry(ctx.cwd, undefined);
          if (!resolved.ok) ctx.stderr.write(resolved.message);
          return 1;
        }
        case 'version':
          ctx.stdout.write(`${NODE_PROCESS_IDENTITY.version}\n`);
          return 0;
        case 'usageError':
          ctx.stderr.write(invocation.message);
          return 9;
        case 'badOption':
          ctx.stderr.write(`node: bad option: ${invocation.flag}\n`);
          return 9;
        case 'evalModule':
          // TODO(backlog: runtime-js/node-cli-esm-eval-context)
          throw new NotImplementedError('workbench.node.eval-module-context');
        case 'evalModulePrintError':
          ctx.stderr.write(
            'Error [ERR_EVAL_ESM_CANNOT_PRINT]: --print cannot be used with ESM input\n',
          );
          return 1;
        case 'evalTypeScript':
          // TODO(backlog: runtime-js/node-cli-typescript-eval-context)
          throw new NotImplementedError('runtime-js.node-eval-typescript-context');
        case 'preloadContext':
          // TODO(backlog: runtime-js/node-cli-preload-import-flags)
          throw new NotImplementedError('workbench.node.preload-context');
        case 'printProgram':
          // TODO(backlog: runtime-js/node-cli-print-program-context)
          throw new NotImplementedError('workbench.node.print-program-context');
        case 'eval':
          return spawnNodeEntry(
            {
              kind: 'eval',
              source: invocation.source,
              print: invocation.print,
              execArgv: invocation.execArgv,
            },
            invocation.scriptArgs,
            ctx,
          );
        case 'entry': {
          // TODO(backlog: runtime-js/node-cli-preload-import-flags)
          if (invocation.execArgv !== undefined) {
            throw new NotImplementedError('workbench.node.preload-context');
          }
          const resolved = resolveNodeEntry(ctx.cwd, invocation.arg);
          if (!resolved.ok) {
            ctx.stderr.write(resolved.message);
            return 1;
          }
          return spawnNodeEntry(resolved.path, invocation.scriptArgs, ctx);
        }
      }
    });
    return shell;
  };

  const ptyServer = createPtyServer({
    send,
    makeShell,
    beforeExit: options.publicationBarrier,
    onPreviewReq: () => previews.publish(),
    onDevServerReq: () => previews.publishDev(),
    onDevConfig: () =>
      Promise.reject(new Error('Workbench project config is immutable for the active project')),
  });
  serverRef.current = ptyServer;

  const close = (): Promise<void> => {
    if (closePromise !== undefined) return closePromise;
    let resolveClose!: () => void;
    let rejectClose!: (error: unknown) => void;
    closePromise = new Promise<void>((resolve, reject) => {
      resolveClose = resolve;
      rejectClose = reject;
    });
    const failures: CloseFailure[] = [];

    let ptyClosing: Promise<void>;
    try {
      ptyClosing = ptyServer.close();
    } catch (error) {
      failures.push({ phase: 'pty', error });
      ptyClosing = Promise.resolve();
    }

    try {
      previews.close();
    } catch (error) {
      failures.push({ phase: 'preview-fence', error });
    }

    const finalize = (async () => {
      try {
        await ptyClosing;
      } catch (error) {
        failures.push({ phase: 'pty', error });
      }
      try {
        await options.packageState.quiesce();
      } catch (error) {
        failures.push({ phase: 'packages', error });
      }
      try {
        assertCleanFlush(await options.authority.flush());
      } catch (error) {
        failures.push({ phase: 'durability', error });
      }
      if (failures.length === 0) return;
      const phaseErrors = failures
        .sort((left, right) => CLOSE_PHASE_ORDER[left.phase] - CLOSE_PHASE_ORDER[right.phase])
        .map(
          (failure) =>
            new Error(`${failure.phase}: ${errorMessage(failure.error)}`, { cause: failure.error }),
        );
      throw new AggregateError(
        phaseErrors,
        `Workbench project runtime close failed: ${phaseErrors
          .map((failure) => failure.message)
          .join('; ')}`,
      );
    })();
    void finalize.then(resolveClose, rejectClose);
    return closePromise;
  };

  return Object.freeze({
    handlePtyFrame(frame: PageToOwnerFrame): void | Promise<void> {
      // Provenance lives with the session: set when an open creates it (a repeated
      // open keeps the Shell), dropped when its close settles.
      if (frame.type === 'pty:open' && !seededLogin.has(frame.sid)) {
        const seeded = frame.env ?? {};
        seededLogin.set(
          frame.sid,
          Object.keys(LOGIN_ENV).filter((key) => !Object.hasOwn(seeded, key)),
        );
      }
      const handled = ptyServer.handleFrame(frame);
      if (frame.type !== 'pty:close') return handled;
      return Promise.resolve(handled).finally(() => seededLogin.delete(frame.sid));
    },
    close,
  });
}
