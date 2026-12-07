import { type Page, type Request, type Worker, test } from '@playwright/test';
import { sealedWorkbenchFixtureUrl } from '../fixtures.ts';

/**
 * #565 diagnostics: a command still running past `afterMs` gets one snapshot of the page's
 * kernel realms attached to the test. It captures, never judges: the row's verdict stays
 * with its own budget (a read may still release a lost wake: a late settle is reported). Reads only what the dev-served realms already hold (no `src/` hook).
 * Reading the files: `docs/backlog/playground/vite-build-rolldown-wasi-hang.md` §Observability.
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

/** Runs inside one realm, no import: answers iff a task runs there. */
function readAlive(): Record<string, unknown> {
  const read = (target: unknown, key: string): unknown =>
    typeof target === 'object' && target !== null ? Reflect.get(target, key) : undefined;
  const spec = read(globalThis, '__riftyProcessSpec__');
  return {
    href: typeof location === 'undefined' ? null : location.href,
    spec:
      spec === undefined
        ? null
        : { pid: read(spec, 'pid'), ppid: read(spec, 'ppid'), argv: read(spec, 'argv') },
  };
}

/** Runs inside one realm: its ProcessManager's records (the realm's own module instance). */
async function readRealm(pmUrl: string): Promise<Record<string, unknown>> {
  const read = (target: unknown, key: string): unknown =>
    typeof target === 'object' && target !== null ? Reflect.get(target, key) : undefined;
  const out: Record<string, unknown> = {};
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
 * Fire two reads per realm, each attached when it settles: `realm-<n>-alive` (no import) and
 * `realm-<n>` (needs `import()`). Nothing waits for them: an unanswered read leaves no file, or
 * an `evaluateError` when the context closes at the row's own timeout.
 */
function readRealmsAsTheyAnswer(
  page: Page,
  workers: readonly Worker[],
  attach: Attach,
  startedAt: number,
): void {
  const reads: [string, string, () => Promise<unknown>][] = [
    ...workers.flatMap((worker, index): [string, string, () => Promise<unknown>][] => [
      [`${String(index)}-alive`, shortUrl(worker.url()), () => worker.evaluate(readAlive)],
      [String(index), shortUrl(worker.url()), () => worker.evaluate(readRealm, processManagerUrl)],
    ]),
    [`${String(workers.length)}-alive`, 'page', () => page.evaluate(readAlive)],
    [String(workers.length), 'page', () => page.evaluate(readRealm, processManagerUrl)],
    [
      String(workers.length + 1),
      'owner-health',
      () =>
        page.evaluate(async (fixtureUrl) => {
          const fixture = await import(/* @vite-ignore */ fixtureUrl);
          return {
            health: fixture.currentWorkbench().health.snapshot(),
            lineInFlight: fixture.currentLineInFlight(),
          };
        }, sealedWorkbenchFixtureUrl),
    ],
  ];
  for (const [name, url, read] of reads) {
    void read().then(
      (realm) => attach(`realm-${name}`, { url, answeredMs: Date.now() - startedAt, realm }),
      (error: unknown) =>
        attach(`realm-${name}`, {
          url,
          erroredMs: Date.now() - startedAt,
          evaluateError: String(error),
        }),
    );
  }
}

/** The synchronous part: realms asked (by `<n>`), Worker births/closes, requests in flight. */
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
 * Run `command`; if it is still running after `afterMs`, attach `hang-snapshot-<label>-base.json`
 * and `hang-snapshot-<label>-realm-<n>[-alive].json` per read as it settles (also printed); a
 * command settling after that is reported (stdout, GitHub `::warning::`, annotation). The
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
  let fired = false;
  const watchdog = setTimeout(() => {
    fired = true;
    const workers = page.workers();
    attach('base', hangSnapshot(activity, workers, label, startedAt));
    readRealmsAsTheyAnswer(page, workers, attach, startedAt);
  }, afterMs);
  let outcome = 'threw';
  try {
    const result = await command();
    outcome = 'returned';
    return result;
  } finally {
    clearTimeout(watchdog);
    if (fired) {
      const settled = `${label} ${outcome} ${String(Date.now() - startedAt)} ms after start, snapshot at ${String(afterMs)} ms`;
      process.stdout.write(
        `[hang-snapshot #565] ${label} settled\n::warning title=#565 hang snapshot::${settled}\n`,
      );
      info.annotations.push({ type: 'hang-snapshot-565', description: settled });
    }
  }
}
