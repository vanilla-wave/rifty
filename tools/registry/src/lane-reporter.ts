/**
 * Playwright reporter for registry lanes (ADR-0586): every route refusal and
 * upstream failure is attributed to the tests running when it was logged, and
 * the run fails on any refusal, also one a test caught and survived. An upstream
 * failure is printed as an outage (in live: transport, 5xx, 429), never fails the run.
 */
import { existsSync, readFileSync, rmSync } from 'node:fs';
import type { RouteEvent } from './registry-route.ts';

/** The slice of Playwright's reporter types this reporter reads. */
interface TestLike {
  titlePath(): string[];
}
type RunStatus = 'passed' | 'failed' | 'timedout' | 'interrupted';

/** Heads the outage block in a lane's log; flake-sentry files a nightly job carrying it as one outage. */
export const REGISTRY_OUTAGE = 'upstream failed — registry outage, not the test';

export function readEvents(log: string | undefined): RouteEvent[] {
  if (log === undefined || !existsSync(log)) return [];
  return readFileSync(log, 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as RouteEvent);
}

/** Prints outages and refusals with the tests running at each; true = a refusal, the run fails. */
export function printRegistryEvents(attributed: readonly { event: RouteEvent; tests: string[] }[]) {
  const line = ({ event, tests }: { event: RouteEvent; tests: string[] }) =>
    `  - ${event.message}\n    during: ${tests.length > 0 ? tests.join(' | ') : 'no test (lane setup/teardown)'}`;
  const refusals = attributed.filter((a) => a.event.kind !== 'upstream');
  const outages = attributed.filter((a) => a.event.kind === 'upstream');
  if (outages.length > 0) {
    console.error(`npm-registry: ${REGISTRY_OUTAGE}:\n${outages.map(line).join('\n')}`);
  }
  if (refusals.length === 0) return false;
  console.error(
    `npm-registry lock lane: ${refusals.length} request(s) refused:\n${refusals.map(line).join('\n')}`,
  );
  return true;
}

export default class RegistryLaneReporter {
  private readonly log = process.env.RIFTY_REGISTRY_REFUSALS;
  private seen = 0;
  private readonly running = new Set<string>();
  private readonly attributed: { event: RouteEvent; tests: string[] }[] = [];

  private collect(): void {
    const events = readEvents(this.log);
    for (const event of events.slice(this.seen)) {
      this.attributed.push({ event, tests: [...this.running] });
    }
    this.seen = events.length;
  }

  onTestBegin(test: TestLike): void {
    this.collect();
    this.running.add(test.titlePath().filter(Boolean).join(' › '));
  }

  onTestEnd(test: TestLike): void {
    this.collect();
    this.running.delete(test.titlePath().filter(Boolean).join(' › '));
  }

  onEnd(): { status: RunStatus } | undefined {
    this.collect();
    if (this.log !== undefined) rmSync(this.log, { force: true });
    return printRegistryEvents(this.attributed) ? { status: 'failed' } : undefined;
  }

  printsToStdio(): boolean {
    return false;
  }
}
