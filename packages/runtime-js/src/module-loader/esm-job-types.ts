import type { TransformResult } from './esm-ast.ts';
import type { NamespaceBox } from './namespace-box.ts';
import type { ModuleRecord, ModuleRegistry } from './registry.ts';
import type { ResolvedModule, Resolver } from './resolver.ts';
import type { SourceMapRegistry } from './source-maps.ts';

/**
 * Per-file TS/TSX/JSX transform executed before the ESM AST rewrite. The
 * request shape is the public injection contract (ADR-0052/0316).
 */
export type TransformSourceHook = (req: {
  readonly source: string;
  readonly id: string;
  readonly loader: 'ts' | 'tsx' | 'jsx';
  readonly workspace: string;
}) => Promise<string>;

export interface EsmLoaderDeps {
  readonly childGlobal?: object | undefined;
  /** Node `import.meta.main`: whether `id` is the process's entry module. */
  isNodeMain?(id: string): boolean;
  readonly registry: ModuleRegistry;
  readonly resolver: Resolver;
  loadAsync(id: string): Promise<NamespaceBox>;
  loadAsyncResolved(resolved: ResolvedModule): Promise<NamespaceBox>;
  staticImportNames(resolved: ResolvedModule): ReadonlySet<string> | null;
  primeSyncImport(resolved: ResolvedModule): Record<string, unknown>;
  loadSyncForImport(resolved: ResolvedModule): Record<string, unknown>;
  resolve(specifier: string, fromFile: string, esm: boolean): ResolvedModule;
  readonly workspace: string;
  readonly sourceMaps?: SourceMapRegistry;
  readonly transformSource?: TransformSourceHook;
  readonly transformEsm?: (source: string, id: string) => TransformResult;
}

export interface EsmEvaluationIterator {
  next(): IteratorResult<unknown> | Promise<IteratorResult<unknown>>;
}

export type EsmFactory = (
  importer: (s: unknown) => Promise<Record<string, unknown>>,
  importStatic: (s: string) => Record<string, unknown>,
  slots: Record<string, unknown>,
  resolveStatic: (s: string) => Record<string, unknown>,
  rebuild: () => void,
  importMetaUrl: string,
  metaDirname: string,
  metaFilename: string,
  metaMain: boolean,
  assetPath: (s: string) => string,
  metaResolve: (s: string, ...parent: unknown[]) => string,
  routedFunction: FunctionConstructor,
  Function: FunctionConstructor,
  globalKeyCheck: (key: unknown) => unknown,
  topLevelAwait: (site: number, value?: unknown) => unknown,
  childGlobal?: object,
) => EsmEvaluationIterator;

export type EsmDirectFactory = (...args: Parameters<EsmFactory>) => Promise<void>;

export interface PreparedDependency {
  readonly specifier: string;
  readonly resolved: ResolvedModule;
}

export interface PreparedEsm {
  readonly resolved: ResolvedModule;
  /** The text the module evaluates, before the rewrite: its sites' coordinates. */
  readonly source: string;
  readonly transformed: TransformResult;
  readonly dependencies: readonly PreparedDependency[];
  /**
   * An import that failed to resolve; `dependencies` are the ones before it (Node links requests
   * in order: their closures fail first). Such a module is never evaluated.
   */
  readonly unresolved?: { readonly error: unknown };
  readonly factory?: EsmFactory;
  readonly directFactory?: EsmDirectFactory;
}

export type EsmJobPhase = 'preparing' | 'prepared' | 'evaluating' | 'loaded' | 'errored';

export interface EsmJob {
  readonly record: ModuleRecord;
  readonly resolved: ResolvedModule;
  readonly mode: 'async' | 'sync';
  phase: EsmJobPhase;
  prepared?: PreparedEsm;
  error?: unknown;
  requireResult?: unknown;
  hasRequireResult: boolean;
  readonly promise: Promise<NamespaceBox>;
  readonly resolvePromise: (box: NamespaceBox) => void;
  readonly rejectPromise: (error: unknown) => void;
  settled: boolean;
  asyncOwner?: symbol;
  /**
   * Until the graph preparing this job has linked or failed: Node links a graph at once, so an
   * import() reaching one of its modules never evaluates ahead of it.
   */
  ownerLinked?: Promise<void>;
  /** An import() of this module started its evaluation (Node `ModuleJobSync.evaluationPromise`). */
  importEvaluates?: boolean;
  readonly preparedPromise: Promise<void>;
  readonly resolvePrepared: () => void;
  readonly rejectPrepared: (error: unknown) => void;
  preparationSettled: boolean;
  /** Set when this module's own preparation (read, transform, parse, resolve) threw. */
  preparationError?: { readonly error: unknown };
  asyncObservers?: Set<symbol>;
  /**
   * Node's `[[CycleRoot]]`, set when this job's evaluation DFS closes its cycle. `promise` of a
   * member settles with its root; `evaluation` is the job's own run (waits inside its cycle).
   */
  cycleRoot?: EsmJob;
  evaluation?: Promise<void>;
  /** Importers whose evaluation waits on this job ([[AsyncParentModules]]): its failure fails them. */
  asyncParents?: EsmJob[];
  endEvaluation?: (failure?: { readonly error: unknown }) => void;
  evaluationIterator?: EsmEvaluationIterator;
  importNamespaces?: Map<string, Record<string, unknown>>;
  suspended: boolean;
  generatorStepActive: boolean;
  /** The top-level await site the body last reached (`esm-tla-sites.ts`). */
  awaitSite?: number;
}

export interface AsyncGraph {
  readonly token: symbol;
  readonly owned: Set<EsmJob>;
  /**
   * This graph's job per module id, each observed: the one its outcome is selected from, failed
   * ones included.
   */
  readonly jobs: Map<string, EsmJob>;
  /** Settles when this graph has linked or failed (`EsmJob.ownerLinked` of the jobs it owns). */
  readonly linked: Promise<void>;
}

export interface SyncGraph {
  readonly owned: Set<EsmJob>;
  readonly visiting: Set<EsmJob>;
}

// V8's `new Function` wrapper puts the guest body four lines below its frame.
// TODO(backlog: runtime-js/worker-stack-remap-error-overlay)
export const ESM_STACK_LINE_OFFSET = 4;
export const UNINITIALIZED_EXPORT = Symbol('rifty.esm.uninitialized-export');
export const AMBIGUOUS_EXPORT = Symbol('rifty.esm.ambiguous-export');
