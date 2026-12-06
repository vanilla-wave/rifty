/**
 * Fails the run on any replay miss (ADR-0584), including one a test caught and
 * survived: a request the snapshot cannot answer is red at the PR that added it.
 */
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { RECORD_COMMAND } from './registry-handler.ts';

export function registryMisses(missLog: string | undefined): string[] {
  if (missLog === undefined || !existsSync(missLog)) return [];
  const keys = readFileSync(missLog, 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => (JSON.parse(line) as { message: string }).message);
  return [...new Set(keys)];
}

export default function registryTeardown(): void {
  const missLog = process.env.RIFTY_REGISTRY_MISSES;
  const misses = registryMisses(missLog);
  if (missLog !== undefined) rmSync(missLog, { force: true });
  if (misses.length === 0) return;
  throw new Error(
    `npm-registry replay: ${misses.length} request(s) the snapshot cannot answer:\n${misses
      .map((m) => `  - ${m}`)
      .join(
        '\n',
      )}\nRecord them: ${RECORD_COMMAND}, and commit tools/registry/snapshot/manifest.json.`,
  );
}
