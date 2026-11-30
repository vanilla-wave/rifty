/**
 * PROBE: one guest realm (a page or a dedicated worker) set up as the browser hosts set up theirs
 * (runtime-js `worker-entry.ts`: memory VFS, rifty `process`, timers, web globals, clone admission,
 * `Buffer`), the variant installed first, then the programs run through rifty's module loader with
 * `stream`/`stream/promises` = PR #471's core over its bindings (`today`: rifty's own streams), as
 * PR #471's differential does in Node (`tests/integration/node-streams-differential/rifty-core.mts`).
 * Copied by prepare.mjs to `<tree>/al-probe/realm.ts`; imports are relative to that place.
 */
export type Variant = 'today' | 'A' | 'B' | 'C' | 'Cl' | 'Cs' | 'D' | 'Df';
export interface HostBridge {
  /** Counts host listeners of `globalThis.__alTarget` for `type` (DevTools' getEventListeners, CDP). */
  count(type: string): Promise<number>;
  /** Used JS heap of this realm's isolate, bytes (CDP Runtime.getHeapUsage). */
  heap(): Promise<number>;
}
export interface RunSpec {
  readonly variant: Variant;
  readonly realm: 'page' | 'worker';
  readonly programs: Readonly<Record<string, string>>;
  /** Defines what Chromium < 125 lacks and PR #471's primordials read (README §108). */
  readonly floorShim: boolean;
  readonly url: string;
}
export interface RunResult {
  readonly lines: Record<string, string[]>;
  readonly setup: Record<string, unknown>;
}

const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));

function floorShim(): string[] {
  const added: string[] = [];
  const S = Symbol as unknown as Record<string, symbol>;
  for (const name of ['dispose', 'asyncDispose'])
    if (S[name] === undefined) {
      Object.defineProperty(Symbol, name, { value: Symbol(`Symbol.${name}`) });
      added.push(`Symbol.${name}`);
    }
  const P = Promise as unknown as Record<string, unknown>;
  if (P.withResolvers === undefined) {
    Object.defineProperty(Promise, 'withResolvers', {
      writable: true,
      configurable: true,
      value: function withResolvers<T>(this: PromiseConstructor) {
        let resolve!: (v: T) => void;
        let reject!: (e: unknown) => void;
        const promise = new this<T>((y, n) => {
          resolve = y;
          reject = n;
        });
        return { promise, resolve, reject };
      },
    });
    added.push('Promise.withResolvers');
  }
  return added;
}

export async function runAl(spec: RunSpec, host: HostBridge): Promise<RunResult> {
  const setup: Record<string, unknown> = {
    variant: spec.variant,
    realm: spec.realm,
    userAgent: navigator.userAgent,
    crossOriginIsolated: globalThis.crossOriginIsolated === true,
    hasAbortSignalAny: typeof (AbortSignal as unknown as { any?: unknown }).any === 'function',
    hasGc: typeof (globalThis as { gc?: unknown }).gc === 'function',
  };
  const lines: Record<string, string[]> = {};
  if (spec.floorShim) setup.floorShim = floorShim();
  let sym: { resist: symbol; weak: symbol } | null = null;
  let kEvents: symbol | undefined;
  const t0 = performance.now();
  if (spec.variant === 'C' || spec.variant === 'Cl' || spec.variant === 'Cs') {
    const { installCPatch } = await import('./c-patch.ts');
    const t1 = performance.now();
    sym = installCPatch(
      spec.variant === 'C' ? 'full' : 'lite',
      spec.variant === 'Cs' ? 'AbortSignal' : 'EventTarget',
    );
    setup.installCallMs = performance.now() - t1;
  } else if (spec.variant === 'D' || spec.variant === 'Df') {
    const { installNodeEventGlobals } = await import('./d/d-globals.ts');
    const { installFetchBridge } = await import('./d/fetch-bridge.ts');
    const t1 = performance.now();
    const d = installNodeEventGlobals();
    if (spec.variant === 'Df') installFetchBridge(d.host, d.resist);
    setup.installCallMs = performance.now() - t1;
    sym = { resist: d.resist, weak: d.weak };
    kEvents = d.kEvents;
  }
  setup.installMs = performance.now() - t0;
  const { syncMirror } = await import('../packages/vfs/src/index.ts');
  const { installMemoryFs } = await import('../packages/vfs/src/internal/index.ts');
  const { installProcessGlobals, setProcessCwd } = await import(
    '../packages/runtime-js/src/builtins/process.ts'
  );
  const { installTimerGlobals } = await import('../packages/runtime-js/src/builtins/timers.ts');
  const { installWebGlobals } = await import('../packages/runtime-js/src/builtins/web-globals.ts');
  const { installCloneAdmission } = await import(
    '../packages/runtime-js/src/internal/clone-admission.ts'
  );
  const { Buffer } = await import('../packages/runtime-js/src/builtins/buffer.ts');
  const { refreshRuntimeJsProcessBuiltin } = await import(
    '../packages/runtime-js/src/builtins/index.ts'
  );
  const { createModuleLoader, createModuleLoaderWithBuiltinOverrides } = await import(
    '../packages/runtime-js/src/module-loader/loader.ts'
  );
  installMemoryFs();
  installProcessGlobals();
  installTimerGlobals();
  installWebGlobals();
  installCloneAdmission();
  (globalThis as unknown as { Buffer: unknown }).Buffer = Buffer;
  const vfs = syncMirror();
  vfs.mkdirSync('/al', { recursive: true });
  for (const [name, code] of Object.entries(spec.programs)) vfs.writeFileSync(`/al/${name}`, code);
  setProcessCwd('/al');
  refreshRuntimeJsProcessBuiltin();
  let loader: { require(id: string, from: string): unknown };
  if (spec.variant === 'today') loader = createModuleLoader(vfs, { cwd: '/al' });
  else {
    // C, Cl, D: the bindings' `internal/event_target` gives the variant's symbols (prepare.mjs).
    const file = spec.variant === 'A' || spec.variant === 'B' ? spec.variant : 'sym';
    if (sym !== null)
      (globalThis as Record<string, unknown>).__alEventTargetSymbols = {
        kResistStopPropagation: sym.resist,
        kWeakHandler: sym.weak,
      };
    let mod: { nodeStreamModule(id: string): unknown };
    try {
      mod = await import(`../packages/io/src/streams/node/bindings-${file}.ts`);
      const over = new Map<string, Record<string, unknown>>();
      for (const id of ['stream', 'stream/promises']) {
        const m = mod.nodeStreamModule(id) as Record<string, unknown>;
        over.set(id, m);
        over.set(`node:${id}`, m);
      }
      loader = createModuleLoaderWithBuiltinOverrides(vfs, { cwd: '/al' }, over);
    } catch (error) {
      setup.coreError = `${(error as Error)?.name}: ${(error as Error)?.message}`;
      return { lines, setup };
    }
  }
  if (sym !== null) {
    // rifty's own `events.addAbortListener`/`once` pass Node's resist symbol (as the isolate, ADR-0579 §4).
    const { bindNodeEventTargetSymbols } = await import('../packages/io/src/index.ts');
    bindNodeEventTargetSymbols({ kResistStopPropagation: sym.resist });
  }
  const g = globalThis as unknown as Record<string, unknown>;
  const gc = async () => {
    for (let i = 0; i < 3; i++) {
      (g.gc as () => void)?.();
      await settle(30);
    }
  };
  const al = {
    variant: spec.variant,
    realm: spec.realm,
    url: spec.url,
    sym,
    out: (_line: string) => {},
    gc,
    async heap(): Promise<number> {
      await gc();
      return host.heap();
    },
    async count(target: object, type = 'abort'): Promise<number> {
      if (kEvents !== undefined && (target as Record<symbol, unknown>)[kEvents] !== undefined) {
        // Node's events.getEventListeners over Node's EventTarget (D): handlers whose listener is set.
        const root = ((target as Record<symbol, unknown>)[kEvents] as Map<string, unknown>).get(
          type,
        ) as { next?: { listener?: unknown; next?: unknown } } | undefined;
        let n = 0;
        for (let h = root?.next; h?.listener !== undefined; h = h.next as typeof h) n++;
        return n;
      }
      g.__alTarget = target;
      try {
        return await host.count(type);
      } finally {
        g.__alTarget = undefined;
      }
    },
  };
  // An uncaught error or rejection is a line of the program that caused it (Node would print it and exit 1).
  let current: string[] = [];
  const scope = globalThis as unknown as {
    addEventListener(
      type: string,
      f: (e: Event & { message?: string; reason?: unknown }) => void,
    ): void;
  };
  scope.addEventListener('error', (e) => {
    current.push(`uncaught ${e.message}`);
    e.preventDefault();
  });
  scope.addEventListener('unhandledrejection', (e) => {
    current.push(
      `unhandled rejection ${(e.reason as Error)?.name}: ${(e.reason as Error)?.message}`,
    );
    e.preventDefault();
  });
  for (const name of Object.keys(spec.programs)) {
    const out: string[] = [];
    lines[name] = out;
    current = out;
    al.out = (line: string) => out.push(line);
    try {
      const fn = loader.require(`/al/${name}`, '/al/[main].cjs') as (a: typeof al) => Promise<void>;
      await fn(al);
    } catch (error) {
      out.push(`program threw ${(error as Error)?.name}: ${(error as Error)?.message}`);
    }
  }
  return { lines, setup };
}
