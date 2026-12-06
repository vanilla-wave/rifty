/**
 * Gate-lane registry wiring for Playwright configs (ADR-0584): replay unless
 * the caller chose a mode, and one miss log per run that the teardown reads.
 * Config modules re-evaluate in workers; `??=` keeps the main process's values.
 */
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export function registryLaneEnv(env: NodeJS.ProcessEnv = process.env): void {
  env.RIFTY_REGISTRY ??= 'replay';
  env.RIFTY_REGISTRY_MISSES ??= join(
    tmpdir(),
    `rifty-registry-misses-${process.pid}-${Date.now()}.jsonl`,
  );
}

export const REGISTRY_TEARDOWN = './tools/registry/src/playwright-teardown.ts';
