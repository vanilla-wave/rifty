import {
  evaluateAsyncJob,
  evaluateSyncJob,
  instantiateAsyncGraph,
  instantiateSyncGraph,
} from './esm-job-evaluation.ts';
import { linkPreparedGraph, predeclareLinkedExports } from './esm-job-linker.ts';
import {
  finishPreparation,
  prepareLocalAsync,
  prepareLocalSync,
  transformedLoaderForId,
  transformedSource,
} from './esm-job-preparation.ts';
import {
  createEsmJob,
  currentJob,
  dropPreparation,
  isActivelyEvaluating,
  observeAsyncJob,
  rebuildExports,
  releaseAsyncGraph,
  requireAsyncModuleError,
  requireCycleError,
  requireRaceError,
  requireResult,
  rollbackAsyncGraph,
  rollbackJobs,
  settleJobFailure,
  settlePreparationSuccess,
  syncTransformCeiling,
} from './esm-job-state.ts';
import type { AsyncGraph, EsmJob, EsmLoaderDeps, PreparedEsm, SyncGraph } from './esm-job-types.ts';
import { type NamespaceBox, boxNamespace } from './namespace-box.ts';
import type { ResolvedModule } from './resolver.ts';

export type { EsmLoaderDeps, TransformSourceHook } from './esm-job-types.ts';
export { rebuildExports } from './esm-job-state.ts';

function getOrCreateDependencyJob(
  resolved: ResolvedModule,
  deps: EsmLoaderDeps,
  mode: 'async' | 'sync',
): { readonly job: EsmJob; readonly created: boolean } {
  const existingRecord = deps.registry.get(resolved.id);
  if (existingRecord) {
    const job = currentJob(existingRecord, deps);
    if (job) return { job, created: false };
    if (existingRecord.kind !== 'esm' && existingRecord.state === 'loading') {
      throw requireCycleError(resolved.id);
    }
    return { job: createEsmJob(existingRecord, resolved, mode), created: false };
  }
  const record = deps.registry.getOrCreate(resolved.id, 'esm');
  return { job: createEsmJob(record, resolved, mode), created: true };
}

function preparationSucceeded(job: EsmJob, deps: EsmLoaderDeps, prepared: PreparedEsm): void {
  job.prepared = prepared;
  if (prepared.unresolved) {
    preparationFailed(job, deps, prepared.unresolved.error);
    return;
  }
  predeclareLinkedExports(job);
  rebuildExports(job.record);
  job.phase = 'prepared';
  settlePreparationSuccess(job);
}

/** Dead, whoever observes it: its waiters fail, a later import prepares it again (ADR-0348 D1). */
function preparationFailed(job: EsmJob, deps: EsmLoaderDeps, error: unknown): void {
  job.preparationError = { error };
  dropPreparation(job, deps, error);
}

/** Starts the module's own preparation; its outcome lands on `preparedPromise`. */
function startPreparation(job: EsmJob, deps: EsmLoaderDeps): void {
  try {
    const prepared = prepareLocalAsync(job.resolved, deps);
    if (!(prepared instanceof Promise)) {
      preparationSucceeded(job, deps, prepared);
      return;
    }
    prepared.then(
      (value) => preparationSucceeded(job, deps, value),
      (error: unknown) => preparationFailed(job, deps, error),
    );
  } catch (error) {
    preparationFailed(job, deps, error);
  }
}

/**
 * Starts the preparation of `job` and, as each settles, of all it reaches: concurrently, in any
 * completion order. Nothing here decides the outcome (`firstPreparationFailure` does).
 */
function gatherClosure(job: EsmJob, deps: EsmLoaderDeps, graph: AsyncGraph): void {
  if (graph.owned.has(job) && !job.preparationSettled && job.phase === 'preparing') {
    startPreparation(job, deps);
  }
  const gather = (): void => gatherDependencies(job, deps, graph);
  if (job.preparationSettled) {
    gather();
    return;
  }
  void job.preparedPromise.then(gather, gather);
}

function gatherDependencies(job: EsmJob, deps: EsmLoaderDeps, graph: AsyncGraph): void {
  if (job.phase === 'errored') return;
  for (const dependency of job.prepared?.dependencies ?? []) {
    if (dependency.resolved.kind !== 'esm') continue;
    if (graph.jobs.has(dependency.resolved.id)) continue;
    gatherClosure(joinDependencyJob(dependency.resolved, deps, graph), deps, graph);
  }
}

type Failure = { readonly error: unknown } | undefined;

/**
 * The graph's outcome, as Node's `ModuleJob.syncLink`: the first failure in a source-order DFS,
 * whatever order preparations complete in. Waits for a module's preparation only when the walk
 * reaches it, so a failure is final before later modules finish (Node stops linking there).
 */
function firstPreparationFailure(
  job: EsmJob,
  graph: AsyncGraph,
  seen: Set<EsmJob>,
): Failure | Promise<Failure> {
  if (seen.has(job)) return undefined;
  seen.add(job);
  // `gatherClosure` reacted first: the job's dependencies are joined when this runs.
  if (!job.preparationSettled) {
    const settled = (): Failure | Promise<Failure> => settledFailure(job, graph, seen);
    return job.preparedPromise.then(settled, settled);
  }
  return settledFailure(job, graph, seen);
}

function settledFailure(
  job: EsmJob,
  graph: AsyncGraph,
  seen: Set<EsmJob>,
): Failure | Promise<Failure> {
  // A module whose evaluation threw links fine (Node): its error comes at evaluation.
  if (job.phase === 'errored') return job.prepared ? undefined : { error: job.error };
  const children: EsmJob[] = [];
  for (const dependency of job.prepared?.dependencies ?? []) {
    const child =
      dependency.resolved.kind === 'esm' ? graph.jobs.get(dependency.resolved.id) : undefined;
    if (child) children.push(child);
  }
  const walk = (from: number): Failure | Promise<Failure> => {
    for (let i = from; i < children.length; i++) {
      const failure = firstPreparationFailure(children[i] as EsmJob, graph, seen);
      if (failure instanceof Promise) return failure.then((found) => found ?? walk(i + 1));
      if (failure) return failure;
    }
    // After the imports resolved before it, for an unresolvable one (`PreparedEsm.unresolved`).
    return job.preparationError;
  };
  return walk(0);
}

function prepareSyncGraph(job: EsmJob, deps: EsmLoaderDeps, graph: SyncGraph): void {
  if (job.phase === 'loaded' || job.phase === 'errored' || job.prepared) return;
  if (graph.visiting.has(job)) return;
  graph.visiting.add(job);
  try {
    const prepared = prepareLocalSync(job.resolved, deps);
    job.prepared = prepared;
    if (!prepared.unresolved) {
      predeclareLinkedExports(job);
      rebuildExports(job.record);
      job.phase = 'prepared';
      settlePreparationSuccess(job);
    }
    for (const dependency of prepared.dependencies) {
      if (dependency.resolved.kind !== 'esm') continue;
      const found = getOrCreateDependencyJob(dependency.resolved, deps, 'sync');
      if (found.job.phase === 'preparing' && found.job.mode === 'async') {
        throw requireRaceError(found.job.resolved.id);
      }
      if (found.job.phase === 'evaluating') {
        throw found.job.mode === 'async'
          ? requireRaceError(found.job.resolved.id)
          : requireCycleError(found.job.resolved.id);
      }
      if (found.created) graph.owned.add(found.job);
      if (graph.owned.has(found.job)) prepareSyncGraph(found.job, deps, graph);
    }
    if (prepared.unresolved) throw prepared.unresolved.error;
  } finally {
    graph.visiting.delete(job);
  }
}

function graphHasTopLevelAwait(job: EsmJob, deps: EsmLoaderDeps, seen: Set<EsmJob>): boolean {
  if (seen.has(job)) return false;
  seen.add(job);
  if (job.prepared?.transformed.hasTopLevelAwait) return true;
  for (const dependency of job.prepared?.dependencies ?? []) {
    if (dependency.resolved.kind !== 'esm') continue;
    const record = deps.registry.get(dependency.resolved.id);
    const child = record ? currentJob(record, deps) : undefined;
    if (child && graphHasTopLevelAwait(child, deps, seen)) return true;
  }
  return false;
}

function graphHasTransformCeiling(
  job: EsmJob,
  deps: EsmLoaderDeps,
  seen: Set<EsmJob>,
): string | null {
  if (seen.has(job)) return null;
  seen.add(job);
  if (transformedLoaderForId(job.resolved.id)) return job.resolved.id;
  for (const dependency of job.prepared?.dependencies ?? []) {
    if (dependency.resolved.kind !== 'esm') continue;
    const record = deps.registry.get(dependency.resolved.id);
    const child = record ? currentJob(record, deps) : undefined;
    if (!child) continue;
    const ceiling = graphHasTransformCeiling(child, deps, seen);
    if (ceiling) return ceiling;
  }
  return null;
}

async function evaluatePreparedAsyncGraph(
  root: EsmJob,
  deps: EsmLoaderDeps,
  graph: AsyncGraph,
): Promise<void> {
  if (root.phase !== 'evaluating') root.importEvaluates = true;
  try {
    await evaluateAsyncJob(root, deps, new Set());
  } catch (error) {
    rollbackAsyncGraph(graph, deps, error);
  }
}

/** This graph's job for the dependency, observed; owned when nobody prepares it yet. */
function joinDependencyJob(
  resolved: ResolvedModule,
  deps: EsmLoaderDeps,
  graph: AsyncGraph,
): EsmJob {
  const found = getOrCreateDependencyJob(resolved, deps, 'async');
  observeAsyncJob(graph, found.job);
  graph.jobs.set(resolved.id, found.job);
  const adopted =
    found.created ||
    (found.job.phase === 'preparing' &&
      found.job.mode === 'async' &&
      found.job.asyncOwner === undefined);
  if (adopted) {
    found.job.asyncOwner = graph.token;
    found.job.ownerLinked = graph.linked;
    graph.owned.add(found.job);
  }
  return found.job;
}

/**
 * One `import()` of `root`: gathers its closure, selects the outcome, evaluates. `own`: `root` is
 * new and this graph prepares it; else it observes a job another graph prepares.
 */
async function runAsyncGraph(root: EsmJob, deps: EsmLoaderDeps, own: boolean): Promise<void> {
  let endLink!: () => void;
  const graph: AsyncGraph = {
    token: Symbol(root.resolved.id),
    owned: new Set(own ? [root] : []),
    observed: new Set(),
    jobs: new Map([[root.resolved.id, root]]),
    linked: new Promise<void>((resolve) => {
      endLink = () => {
        for (const job of graph.owned) {
          if (job.ownerLinked === graph.linked) job.ownerLinked = undefined;
        }
        resolve();
      };
    }),
  };
  if (own) {
    root.asyncOwner = graph.token;
    root.ownerLinked = graph.linked;
  }
  observeAsyncJob(graph, root);
  let crossedAsyncBoundary = false;
  try {
    if (own) {
      try {
        const sourceOrPromise = transformedSource(root.resolved, deps);
        crossedAsyncBoundary = typeof sourceOrPromise !== 'string';
        const source =
          typeof sourceOrPromise === 'string' ? sourceOrPromise : await sourceOrPromise;
        preparationSucceeded(root, deps, finishPreparation(root.resolved, deps, source, 'async'));
      } catch (error) {
        preparationFailed(root, deps, error);
      }
    }
    gatherClosure(root, deps, graph);
    let failure = firstPreparationFailure(root, graph, new Set());
    if (failure instanceof Promise) {
      crossedAsyncBoundary = true;
      failure = await failure;
    }
    if (failure) throw failure.error;
    linkPreparedGraph(root, deps);
    instantiateAsyncGraph(root, deps);
  } catch (error) {
    rollbackAsyncGraph(graph, deps, error);
    endLink();
    // The import of `root` fails with its own graph's error, even when an observing graph keeps
    // the job (that graph fails on the same closure, never with another error for this root).
    if (root.phase === 'preparing' || root.phase === 'prepared') settleJobFailure(root, error);
    return;
  }
  endLink();
  // An import() of a module another graph prepares: Node's link of that graph is synchronous,
  // so it was linked when this import() came and evaluates first.
  const owner = own ? undefined : root.ownerLinked;
  try {
    if (owner) {
      crossedAsyncBoundary = true;
      await owner;
    }
    if (!crossedAsyncBoundary) await Promise.resolve();
    await evaluatePreparedAsyncGraph(root, deps, graph);
  } finally {
    releaseAsyncGraph(graph);
  }
}

/**
 * Ids a refused `require()` reached. Node keeps their `ModuleJobSync`s, instantiated, and a later
 * `import()` of one settles on that module's own status, not its cycle root's
 * (lib/internal/modules/esm/module_job.js `ModuleJobSync.run`, v24.16.0).
 */
const requiredIdsByRegistry = new WeakMap<EsmLoaderDeps['registry'], Set<string>>();

function requiredIds(deps: EsmLoaderDeps): Set<string> {
  let ids = requiredIdsByRegistry.get(deps.registry);
  if (!ids) {
    ids = new Set();
    requiredIdsByRegistry.set(deps.registry, ids);
  }
  return ids;
}

/** `loader.invalidate(id?)`: a new generation of the module has no refused `require()` behind it. */
export function forgetRefusedRequires(registry: EsmLoaderDeps['registry'], id?: string): void {
  if (id === undefined) requiredIdsByRegistry.delete(registry);
  else requiredIdsByRegistry.get(registry)?.delete(id);
}

/**
 * `ModuleJobSync.run` past instantiation: the module's own namespace or error, at once; an
 * evaluation an import() of this module started is awaited.
 */
function ownStatusResult(job: EsmJob): Promise<NamespaceBox> | undefined {
  if (job.phase === 'evaluating' && job.importEvaluates) return job.promise;
  if (job.phase === 'loaded' || job.phase === 'evaluating') {
    return Promise.resolve(boxNamespace(job.record.exports));
  }
  if (job.phase === 'errored') return Promise.reject(job.error);
  return undefined;
}

/** Import-side entry: one promise and one evaluation authority per ESM record. */
export function executeEsm(resolved: ResolvedModule, deps: EsmLoaderDeps): Promise<NamespaceBox> {
  const existing = deps.registry.get(resolved.id);
  if (existing) {
    const job = currentJob(existing, deps);
    if (job) {
      if (requiredIds(deps).has(resolved.id)) {
        const own = ownStatusResult(job);
        if (own) return own;
      }
      // Each import() is a graph of its own: another graph's rollback never fails it.
      if (job.phase === 'preparing' || job.phase === 'prepared')
        void runAsyncGraph(job, deps, false);
      return job.promise;
    }
    if (existing.state === 'loaded') return Promise.resolve(boxNamespace(existing.exports));
    if (existing.state === 'errored') return Promise.reject(existing.error);
  }
  const record = existing ?? deps.registry.getOrCreate(resolved.id, 'esm');
  const job = createEsmJob(record, resolved, 'async');
  void runAsyncGraph(job, deps, true);
  return job.promise;
}

/** Node 24 synchronous require(ESM) entry. */
export function requireEsm(resolved: ResolvedModule, deps: EsmLoaderDeps): unknown {
  if (transformedLoaderForId(resolved.id)) throw syncTransformCeiling(resolved.id);
  const existing = deps.registry.get(resolved.id);
  if (existing) {
    const job = currentJob(existing, deps);
    if (job) {
      // A member of a failed cycle carries the root's error (Node: one [[EvaluationError]]).
      // A member whose cycle is still open (its evaluation DFS on the stack) is a require cycle.
      if (job.phase === 'loaded' && !job.cycleRoot) {
        if (graphHasTopLevelAwait(job, deps, new Set())) throw requireAsyncModuleError(resolved.id);
        throw requireCycleError(resolved.id);
      }
      const failed = job.phase === 'loaded' && job.cycleRoot?.phase === 'errored';
      if (job.phase === 'loaded' && !failed) {
        const ceiling = graphHasTransformCeiling(job, deps, new Set());
        if (ceiling) throw syncTransformCeiling(ceiling);
        if (graphHasTopLevelAwait(job, deps, new Set())) throw requireAsyncModuleError(resolved.id);
        return requireResult(job);
      }
      if (job.phase === 'errored' || failed) {
        if (graphHasTopLevelAwait(job, deps, new Set())) throw requireAsyncModuleError(resolved.id);
        throw failed ? job.cycleRoot?.error : job.error;
      }
      if (graphHasTopLevelAwait(job, deps, new Set())) throw requireAsyncModuleError(resolved.id);
      if (isActivelyEvaluating(job) || job.mode === 'sync') throw requireCycleError(resolved.id);
      throw requireRaceError(resolved.id);
    }
    if (existing.kind !== 'esm' && existing.state === 'loading') {
      throw requireCycleError(resolved.id);
    }
    if (existing.state === 'loaded') return existing.exports;
    if (existing.state === 'errored') throw existing.error;
  }

  const record = existing ?? deps.registry.getOrCreate(resolved.id, 'esm');
  const root = createEsmJob(record, resolved, 'sync');
  const graph: SyncGraph = { owned: new Set([root]), visiting: new Set() };
  try {
    prepareSyncGraph(root, deps, graph);
    linkPreparedGraph(root, deps);
  } catch (error) {
    rollbackJobs(graph.owned, deps, error);
    throw error;
  }
  const ceiling = graphHasTransformCeiling(root, deps, new Set());
  if (ceiling) {
    const error = syncTransformCeiling(ceiling);
    rollbackJobs(graph.owned, deps, error);
    throw error;
  }
  if (graphHasTopLevelAwait(root, deps, new Set())) {
    const error = requireAsyncModuleError(resolved.id);
    for (const job of graph.owned) requiredIds(deps).add(job.resolved.id);
    rollbackJobs(graph.owned, deps, error);
    throw error;
  }
  instantiateSyncGraph(root, deps);
  evaluateSyncJob(root, deps, new Set());
  return requireResult(root);
}
