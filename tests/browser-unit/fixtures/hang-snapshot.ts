import { type Page, type Request, type Worker, test } from '@playwright/test';
import { sealedWorkbenchFixtureUrl } from '../fixtures.ts';

/**
 * #565 diagnostics: a command still running past `afterMs` gets one snapshot of the page's
 * kernel realms attached to the test. It captures, never judges: the row's verdict stays
 * with its own budget. A realm that never answers is one whose thread is blocked. Reads only what the dev-served realms already hold (no `src/` hook).
 */

const workspacePath = process.cwd().replaceAll('\\', '/');
const processManagerUrl = `/@fs${workspacePath}/packages/kernel/src/process-manager.ts`;

interface WorkerEvent {
  readonly at: number;
  readonly kind: 'created' | 'closed';
  readonly url: string;
}

export interface PageActivity {
  readonly pending: Map<Request, number>;
  readonly workerEvents: WorkerEvent[];
  readonly createdAt: WeakMap<Worker, number>;
}

/** Install before the commands under watch: pending requests and Worker births/closes. */
export function trackPageActivity(page: Page): PageActivity {
  const activity: PageActivity = { pending: new Map(), workerEvents: [], createdAt: new WeakMap() };
  const context = page.context();
  context.on('request', (request) => activity.pending.set(request, Date.now()));
  context.on('requestfinished', (request) => activity.pending.delete(request));
  context.on('requestfailed', (request) => activity.pending.delete(request));
  page.on('worker', (worker) => {
    const at = Date.now();
    activity.createdAt.set(worker, at);
    activity.workerEvents.push({ at, kind: 'created', url: shortUrl(worker.url()) });
    worker.on('close', () =>
      activity.workerEvents.push({ at: Date.now(), kind: 'closed', url: shortUrl(worker.url()) }),
    );
  });
  return activity;
}

function shortUrl(url: string): string {
  return url.replace(/^https?:\/\/[^/]+/u, '').replace(`/@fs${workspacePath}`, '');
}

/** Runs inside one realm: its process spec and its ProcessManager's records. */
async function readRealm(pmUrl: string): Promise<Record<string, unknown>> {
  const read = (target: unknown, key: string): unknown =>
    typeof target === 'object' && target !== null ? Reflect.get(target, key) : undefined;
  const spec = read(globalThis, '__riftyProcessSpec__');
  const out: Record<string, unknown> = {
    href: typeof location === 'undefined' ? null : location.href,
    spec:
      spec === undefined
        ? null
        : { pid: read(spec, 'pid'), ppid: read(spec, 'ppid'), argv: read(spec, 'argv') },
  };
  try {
    const manager = read(await import(/* @vite-ignore */ pmUrl), 'globalProcessManager');
    const rows = (records: Iterable<unknown>): unknown[] =>
      [...records].map((record) => {
        const handle = read(record, 'handle');
        return {
          pid: read(record, 'pid'),
          ppid: read(record, 'ppid'),
          treeParentPid: read(record, 'treeParentPid'),
          command: read(record, 'command'),
          published: read(record, 'published'),
          exitCode: read(record, 'exitCode'),
          signalCode: read(record, 'signalCode'),
          terminationRequested: read(record, 'terminationRequested'),
          handle:
            handle === null || handle === undefined
              ? null
              : {
                  kind: read(handle, 'kind'),
                  exitCode: read(handle, 'exitCode'),
                  signalCode: read(handle, 'signalCode'),
                },
        };
      });
    const table = read(manager, 'table');
    const hidden = read(manager, 'hiddenThreads');
    out.table = table instanceof Map ? rows(table.values()) : null;
    out.hiddenThreads = hidden instanceof Set ? rows(hidden) : null;
    out.realmEnding = read(manager, 'realmEnding');
    const settling = read(manager, 'settlingPids');
    out.settlingPids = settling instanceof Set ? [...settling] : null;
  } catch (error) {
    out.managerError = String(error);
  }
  return out;
}

type Attach = (name: string, value: unknown) => void;

/**
 * Fire one read per realm; each answer is attached when it arrives (`realm-<n>`). A realm whose
 * thread is blocked never answers, so its file is absent — nothing waits on a clock for it.
 */
function readRealmsAsTheyAnswer(
  page: Page,
  workers: readonly Worker[],
  attach: Attach,
  startedAt: number,
): void {
  const reads: [string, () => Promise<unknown>][] = [
    ...workers.map((worker): [string, () => Promise<unknown>] => [
      shortUrl(worker.url()),
      () => worker.evaluate(readRealm, processManagerUrl),
    ]),
    ['page', () => page.evaluate(readRealm, processManagerUrl)],
    [
      'owner-health',
      () =>
        page.evaluate(async (fixtureUrl) => {
          const fixture = await import(/* @vite-ignore */ fixtureUrl);
          return { health: fixture.currentWorkbench().health.snapshot() };
        }, sealedWorkbenchFixtureUrl),
    ],
  ];
  reads.forEach(([url, read], index) => {
    void read().then(
      (realm) =>
        attach(`realm-${String(index)}`, { url, answeredMs: Date.now() - startedAt, realm }),
      (error: unknown) => attach(`realm-${String(index)}`, { url, evaluateError: String(error) }),
    );
  });
}

/** The synchronous part: realms asked (by index), Worker births/closes, requests in flight. */
export function hangSnapshot(
  activity: PageActivity,
  workers: readonly Worker[],
  label: string,
  startedAt: number,
): Record<string, unknown> {
  const relative = (at: number): number => at - startedAt;
  return {
    issue: 565,
    label,
    elapsedMs: relative(Date.now()),
    workerCount: workers.length,
    realmsAsked: [
      ...workers.map((worker, index) => ({
        index,
        url: shortUrl(worker.url()),
        createdMs: relative(activity.createdAt.get(worker) ?? startedAt),
      })),
      { index: workers.length, url: 'page' },
      { index: workers.length + 1, url: 'owner-health' },
    ],
    workerEvents: activity.workerEvents
      .filter((event) => event.at >= startedAt)
      .map((event) => ({ ...event, at: relative(event.at) })),
    pendingRequests: [...activity.pending]
      .filter(([, at]) => at >= startedAt)
      .map(([request, at]) => ({ startedMs: relative(at), url: shortUrl(request.url()) })),
  };
}

/**
 * Run `command`; if it is still running after `afterMs`, attach `hang-snapshot-<label>.json`
 * and one `hang-snapshot-<label>-realm-<n>.json` per realm that answers (also printed). The
 * command's own outcome is returned unchanged.
 */
export async function withHangSnapshot<T>(
  page: Page,
  activity: PageActivity,
  label: string,
  afterMs: number,
  command: () => Promise<T>,
): Promise<T> {
  const info = test.info();
  const startedAt = Date.now();
  const attach: Attach = (name, value) => {
    const body = JSON.stringify(value, null, 2);
    process.stdout.write(`[hang-snapshot #565] ${label} ${name}\n${body}\n`);
    void info
      .attach(`hang-snapshot-${label}-${name}.json`, { body, contentType: 'application/json' })
      .catch(() => {});
  };
  const watchdog = setTimeout(() => {
    const workers = page.workers();
    attach('base', hangSnapshot(activity, workers, label, startedAt));
    readRealmsAsTheyAnswer(page, workers, attach, startedAt);
  }, afterMs);
  try {
    return await command();
  } finally {
    clearTimeout(watchdog);
  }
}
