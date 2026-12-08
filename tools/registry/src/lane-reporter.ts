/**
 * Playwright reporter for registry lanes (ADR-0586): every route refusal and
 * upstream failure is attributed to the tests running when it was logged, and
 * the run fails on any refusal, also one a test caught and survived. An upstream
 * failure is printed as an outage (in live: transport, 5xx, 429), never fails the run.
 * In a lock lane an allowlisted live read is held to its entry's subjects (§Allowlist): read
 * while any running test is not a subject (or none runs), or a subject that passed without
 * reading it, fails the run — a read beside a non-subject has no owner, so it is red. A live
 * lane (nightly) forwards everything and logs no read: no subject is held there.
 */
import { existsSync, readFileSync } from 'node:fs';
import { type AllowlistEntry, readAllowlistEntries } from './registry-mode.ts';
import type { RouteEvent } from './registry-route.ts';

/** The slice of Playwright's reporter types this reporter reads. */
interface TestLike {
  titlePath(): string[];
}
type RunStatus = 'passed' | 'failed' | 'timedout' | 'interrupted';
interface ResultLike {
  readonly status: string;
}

/** `<spec file> › … › <title>`: the title path without its root and project (a lane without named projects has an empty one). */
const subjectOf = (test: TestLike) => test.titlePath().slice(2).join(' › ');
const idOf = (test: TestLike) => test.titlePath().filter(Boolean).join(' › ');

/** Heads the outage block in a lane's log; flake-sentry files a nightly job carrying it as one outage. */
export const REGISTRY_OUTAGE = 'upstream failed — registry outage, not the test';

export function readEvents(log: string | undefined): RouteEvent[] {
  if (log === undefined || !existsSync(log)) return [];
  return readFileSync(log, 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as RouteEvent);
}

/** One event and the tests running when it was logged. */
const line = ({ event, tests }: { event: RouteEvent; tests: string[] }) =>
  `  - ${event.message}\n    during: ${tests.length > 0 ? tests.join(' | ') : 'no test (lane setup/teardown)'}`;

/**
 * Vitest lanes: prints outages and refusals with the files running at each; true = the run fails.
 * An allowlisted read is red here: an entry's subjects are Playwright tests, so in a vitest lane
 * the read has no owner (§Allowlist).
 */
export function printRegistryEvents(attributed: readonly { event: RouteEvent; tests: string[] }[]) {
  const outages = attributed.filter((a) => a.event.kind === 'upstream');
  const reads = attributed.filter((a) => a.event.kind === 'allowlisted');
  const refusals = attributed.filter(
    (a) => a.event.kind !== 'upstream' && a.event.kind !== 'allowlisted',
  );
  if (outages.length > 0) {
    console.error(`npm-registry: ${REGISTRY_OUTAGE}:\n${outages.map(line).join('\n')}`);
  }
  if (reads.length > 0) {
    console.error(
      `npm-registry lock lane: ${reads.length} allowlisted read(s) with no subject (entries name Playwright tests):\n${reads.map(line).join('\n')}`,
    );
  }
  if (refusals.length > 0) {
    console.error(
      `npm-registry lock lane: ${refusals.length} request(s) refused:\n${refusals.map(line).join('\n')}`,
    );
  }
  return refusals.length + reads.length > 0;
}

export default class RegistryLaneReporter {
  private readonly log = process.env.RIFTY_REGISTRY_REFUSALS;
  private readonly allowlist: ReadonlyMap<string, AllowlistEntry>;
  private seen = 0;
  /** Running test → the allowlisted names read while it ran. */
  private readonly running = new Map<string, Set<string>>();
  /** Test id → its subject. */
  private readonly subjects = new Map<string, string>();
  private readonly attributed: { event: RouteEvent; tests: string[] }[] = [];
  private readonly unread: string[] = [];

  constructor(options: { readonly allowlistPath?: string } = {}) {
    this.allowlist =
      process.env.RIFTY_REGISTRY === 'lock'
        ? readAllowlistEntries(options.allowlistPath)
        : new Map<string, AllowlistEntry>();
  }

  private collect(): void {
    const events = readEvents(this.log);
    for (const event of events.slice(this.seen)) {
      this.attributed.push({ event, tests: [...this.running.keys()] });
      if (event.kind !== 'allowlisted' || event.name === undefined) continue;
      for (const read of this.running.values()) read.add(event.name);
    }
    this.seen = events.length;
  }

  onTestBegin(test: TestLike): void {
    this.collect();
    this.running.set(idOf(test), new Set());
    this.subjects.set(idOf(test), subjectOf(test));
  }

  onTestEnd(test: TestLike, result?: ResultLike): void {
    this.collect();
    const id = idOf(test);
    const read = this.running.get(id) ?? new Set<string>();
    this.running.delete(id);
    if (result?.status !== 'passed') return;
    for (const [name, entry] of this.allowlist) {
      if (entry.subjects.includes(subjectOf(test)) && !read.has(name)) {
        this.unread.push(
          `  - ${name} was not read by its subject ${id}: drop it from the allowlist entry`,
        );
      }
    }
  }

  onEnd(): { status: RunStatus } | undefined {
    this.collect();
    // never deleted: a nested lane (a test spawning one) inherits and shares the log
    if (this.attributed.length === 0 && this.unread.length === 0) return undefined;
    const reads = this.attributed.filter((a) => a.event.kind === 'allowlisted');
    const outages = this.attributed.filter((a) => a.event.kind === 'upstream');
    const refusals = this.attributed.filter(
      (a) => a.event.kind !== 'upstream' && a.event.kind !== 'allowlisted',
    );
    // A read with no running test, or beside one that is not its subject: no owner.
    const stray = reads.filter(({ event, tests }) => {
      const subjects = this.allowlist.get(event.name ?? '')?.subjects ?? [];
      return (
        tests.length === 0 ||
        !tests.every((test) => subjects.includes(this.subjects.get(test) ?? ''))
      );
    });
    if (reads.length > 0) {
      const counts = new Map<string, number>();
      for (const { event } of reads)
        counts.set(event.name ?? '', (counts.get(event.name ?? '') ?? 0) + 1);
      console.error(
        `npm-registry lock lane: ${reads.length} allowlisted live read(s): ${[...counts].map(([name, n]) => `${name} ×${n}`).join(', ')}`,
      );
    }
    if (outages.length > 0) {
      console.error(`npm-registry: ${REGISTRY_OUTAGE}:\n${outages.map(line).join('\n')}`);
    }
    if (stray.length > 0) {
      console.error(
        `npm-registry lock lane: ${stray.length} allowlisted read(s) outside the entry's subjects (a read beside a non-subject has no owner: run subjects on one worker, --workers=1):\n${stray.map(line).join('\n')}`,
      );
    }
    if (this.unread.length > 0) {
      console.error(`npm-registry lock lane: allowlist entries unread:\n${this.unread.join('\n')}`);
    }
    if (refusals.length > 0) {
      console.error(
        `npm-registry lock lane: ${refusals.length} request(s) refused:\n${refusals.map(line).join('\n')}`,
      );
    }
    return refusals.length + stray.length + this.unread.length > 0
      ? { status: 'failed' }
      : undefined;
  }

  printsToStdio(): boolean {
    return false;
  }
}
