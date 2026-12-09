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
import type { AsyncGraph, EsmJob, EsmLoaderDeps, SyncGraph } from './esm-job-types.ts';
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

async function prepareAsyncGraph(
  job: EsmJob,
  deps: EsmLoaderDeps,
  graph: AsyncGraph,
): Promise<void> {
  if (job.phase === 'loaded' || job.phase === 'errored' || job.prepared) return;
  if (graph.visiting.has(job)) return;
  graph.visiting.add(job);
  try {
    try {
      const prepared = prepareLocalAsync(job.resolved, deps);
      job.prepared = prepared instanceof Promise ? await prepared : prepared;
    } catch (error) {
      // Dead, whoever observes it: its waiters fail, a later import prepares it again.
      rollbackJobs([job], deps, error);
      throw error;
    }
    predeclareLinkedExports(job);
    rebuildExports(job.record);
    job.phase = 'prepared';
    settlePreparationSuccess(job);
    // Every dependency job exists once `job` settles prepared: a closure walk woken by it finds them.
    const children: EsmJob[] = [];
    const ownPreparations = new Map<EsmJob, Promise<void>>();
    for (const dependency of job.prepared.dependencies) {
      if (dependency.resolved.kind !== 'esm') continue;
      const child = joinDependencyJob(dependency.resolved, deps, graph).job;
      children.push(child);
      if (graph.owned.has(child)) ownPreparations.set(child, prepareAsyncGraph(child, deps, graph));
    }
    // Started together, failed in DFS order: the first failing dependency names the error,
    // also one another graph prepares (its closure, waited for on failure only).
    for (const preparation of ownPreparations.values()) void preparation.catch(() => undefined);
    try {
      for (const preparation of ownPreparations.values()) await preparation;
    } catch (error) {
      for (const child of children) {
        await (ownPreparations.get(child) ??
          awaitPreparedClosure(child, deps, graph, new Set([job])));
      }
      throw error;
    }
  } finally {
    graph.visiting.delete(job);
  }
}

function prepareSyncGraph(job: EsmJob, deps: EsmLoaderDeps, graph: SyncGraph): void {
  if (job.phase === 'loaded' || job.phase === 'errored' || job.prepared) return;
  if (graph.visiting.has(job)) return;
  graph.visiting.add(job);
  try {
    job.prepared = prepareLocalSync(job.resolved, deps);
    predeclareLinkedExports(job);
    rebuildExports(job.record);
    job.phase = 'prepared';
    settlePreparationSuccess(job);
    for (const dependency of job.prepared.dependencies) {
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
  try {
    await evaluateAsyncJob(root, deps, new Set());
  } catch (error) {
    rollbackAsyncGraph(graph, deps, error);
  }
}

async function awaitPreparedClosure(
  job: EsmJob,
  deps: EsmLoaderDeps,
  graph: AsyncGraph,
  seen: Set<EsmJob>,
): Promise<void> {
  if (seen.has(job)) return;
  seen.add(job);
  observeAsyncJob(graph, job);
  await job.preparedPromise;
  if (job.phase === 'errored') throw job.error;
  for (const dependency of job.prepared?.dependencies ?? []) {
    if (dependency.resolved.kind !== 'esm') continue;
    const joined = joinDependencyJob(dependency.resolved, deps, graph);
    // A dependency another graph's rollback dropped is prepared again here (ADR-0348 D1).
    if (joined.adopted) await prepareAsyncGraph(joined.job, deps, graph);
    await awaitPreparedClosure(joined.job, deps, graph, seen);
  }
}

/** The dependency's job, observed by `graph`; owned by it when nobody prepares it yet. */
function joinDependencyJob(
  resolved: ResolvedModule,
  deps: EsmLoaderDeps,
  graph: AsyncGraph,
): { readonly job: EsmJob; readonly adopted: boolean } {
  const found = getOrCreateDependencyJob(resolved, deps, 'async');
  observeAsyncJob(graph, found.job);
  const adopted =
    found.created ||
    (found.job.phase === 'preparing' &&
      found.job.mode === 'async' &&
      found.job.asyncOwner === undefined);
  if (adopted) {
    found.job.asyncOwner = graph.token;
    graph.owned.add(found.job);
  }
  return { job: found.job, adopted };
}

async function runAsyncGraph(root: EsmJob, deps: EsmLoaderDeps): Promise<void> {
  const graph: AsyncGraph = {
    token: Symbol(root.resolved.id),
    owned: new Set([root]),
    observed: new Set(),
    visiting: new Set(),
  };
  root.asyncOwner = graph.token;
  observeAsyncJob(graph, root);
  let crossedAsyncBoundary = false;
  try {
    try {
      const sourceOrPromise = transformedSource(root.resolved, deps);
      crossedAsyncBoundary = typeof sourceOrPromise !== 'string';
      const source = typeof sourceOrPromise === 'string' ? sourceOrPromise : await sourceOrPromise;
      root.prepared = finishPreparation(root.resolved, deps, source, 'async');
    } catch (error) {
      rollbackJobs([root], deps, error);
      throw error;
    }
    predeclareLinkedExports(root);
    rebuildExports(root.record);
    root.phase = 'prepared';
    settlePreparationSuccess(root);

    const children: EsmJob[] = [];
    const ownPreparations = new Map<EsmJob, Promise<void>>();
    for (const dependency of root.prepared.dependencies) {
      if (dependency.resolved.kind !== 'esm') continue;
      const child = joinDependencyJob(dependency.resolved, deps, graph).job;
      children.push(child);
      if (graph.owned.has(child)) ownPreparations.set(child, prepareAsyncGraph(child, deps, graph));
    }

    // The owning graph waits on the same `preparedPromise`s as an observing one (its own
    // preparations only fail it fast): roots prepared together evaluate in import order.
    // Waits are kept in DFS order: each dependency's own preparation, then its closure.
    const closureWaits: Promise<void>[] = [];
    const seen = new Set<EsmJob>([root]);
    for (const child of children) {
      const own = ownPreparations.get(child);
      if (own) closureWaits.push(own);
      closureWaits.push(awaitPreparedClosure(child, deps, graph, seen));
    }
    if (closureWaits.length > 0) {
      crossedAsyncBoundary = true;
      try {
        await Promise.all(closureWaits);
      } catch (error) {
        // Fail with the first failure in DFS order, as Node, not the first to settle.
        for (const wait of closureWaits) await wait;
        throw error;
      }
    }
    linkPreparedGraph(root, deps);
    instantiateAsyncGraph(root, deps);
  } catch (error) {
    rollbackAsyncGraph(graph, deps, error);
    // The import of `root` fails with its own graph's error, even when an observing graph keeps
    // the job (that graph fails on the same closure, never with another error for this root).
    if (root.phase === 'preparing' || root.phase === 'prepared') settleJobFailure(root, error);
    return;
  }
  try {
    if (!crossedAsyncBoundary) await Promise.resolve();
    await evaluatePreparedAsyncGraph(root, deps, graph);
  } finally {
    releaseAsyncGraph(graph);
  }
}

/** Import-side entry: one promise and one evaluation authority per ESM record. */
export function executeEsm(resolved: ResolvedModule, deps: EsmLoaderDeps): Promise<NamespaceBox> {
  const existing = deps.registry.get(resolved.id);
  if (existing) {
    const job = currentJob(existing, deps);
    if (job) return job.promise;
    if (existing.state === 'loaded') return Promise.resolve(boxNamespace(existing.exports));
    if (existing.state === 'errored') return Promise.reject(existing.error);
  }
  const record = existing ?? deps.registry.getOrCreate(resolved.id, 'esm');
  const job = createEsmJob(record, resolved, 'async');
  void runAsyncGraph(job, deps);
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
    rollbackJobs(graph.owned, deps, error);
    throw error;
  }
  instantiateSyncGraph(root, deps);
  evaluateSyncJob(root, deps, new Set());
  return requireResult(root);
}
