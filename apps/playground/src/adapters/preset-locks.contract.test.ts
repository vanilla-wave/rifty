import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Lockfile } from '@riftydev/npm-client';
import { reprojectShadowLockfile } from '@riftydev/npm-client/internal';
import { describe, expect, it } from 'vitest';
import {
  definePlaygroundProject,
  inspectPlaygroundProjectDefinition,
} from '../../../../packages/workbench/src/workbench/internal/playground-project-definition.ts';
import { starterById } from '../glue/starter.ts';
import { PRESETS } from '../presets.ts';
import { toPlaygroundProjectPlan } from './playground-project-plan.ts';

// ADR-0586: e2e opens from-scratch presets with `?lock=` on these committed locks.
const LOCKS = fileURLToPath(
  new URL('../../../../tests/e2e/fixtures/preset-locks/', import.meta.url),
);
const URL_CONTEXT = Object.freeze({
  apiBaseUrl: 'https://playground.test/',
  clientUrl: 'https://playground.test/index.html',
});
const lockIds = readdirSync(LOCKS, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);

function lockOf(id: string): string {
  return readFileSync(`${LOCKS}${id}/package-lock.json`, 'utf8');
}

function scratchPlan(id: string, lockfile?: string) {
  const preset = PRESETS.find((candidate) => candidate.id === id);
  if (preset === undefined) throw new Error(`${id} is not a preset`);
  return toPlaygroundProjectPlan({
    projectId: 'scratch',
    starter: starterById(id),
    setup: preset.setup,
    ...(lockfile === undefined ? {} : { lockfile }),
  });
}

describe('committed preset locks Contract (ADR-0586)', () => {
  it('every from-scratch preset has one: a lock lane opens none cold', () => {
    const fromScratch = PRESETS.filter((preset) => preset.setup === 'from-scratch').map(
      (preset) => preset.id,
    );
    expect(lockIds.sort()).toEqual(fromScratch.sort());
  });

  it.each(lockIds)('%s: the Workbench accepts its plan with the committed lock', (id) => {
    expect(PRESETS.find((preset) => preset.id === id)?.setup, `${id} preset`).toBe('from-scratch');
    const lockfile = lockOf(id);
    let inspected: ReturnType<typeof inspectPlaygroundProjectDefinition>;
    try {
      inspected = inspectPlaygroundProjectDefinition(
        definePlaygroundProject(scratchPlan(id, lockfile), URL_CONTEXT),
      );
    } catch (error) {
      throw new Error(
        `tests/e2e/fixtures/preset-locks/${id}/package-lock.json no longer fits the preset; regenerate: pnpm --filter @riftydev/playground preset-locks:write ${id}\n${String(error)}`,
      );
    }
    expect(inspected.firstMaterialization).toEqual({ kind: 'install', lockfile });
  });

  // Presets run in the COI Workbench owner; a lock of another tier is rewritten on replay
  // (`reprojectShadowLockfile`), so the lane would not replay its committed bytes.
  it.each(lockIds)('%s: its shadow substitutions are already the COI tier', (id) => {
    const { replacements } = reprojectShadowLockfile(JSON.parse(lockOf(id)) as Lockfile, 'coi');
    expect(
      replacements.map((replacement) => replacement.installPath),
      `regenerate: pnpm --filter @riftydev/playground preset-locks:write ${id}`,
    ).toEqual([]);
  });

  it('a lock that does not fit the preset is the Workbench TypeError', () => {
    expect(() =>
      definePlaygroundProject(scratchPlan('hono-api', lockOf('koa-api')), URL_CONTEXT),
    ).toThrow(
      new TypeError(
        'plan.firstMaterialization.lockfile does not satisfy the plan\'s package.json: dependencies.@hono/node-server is "^1.13.0" in package.json, absent in the lock',
      ),
    );
  });

  it('index.html (Netlify SPA fallback: a lock= typed on the deploy, no /__e2e-fixtures) is refused as not JSON', () => {
    const indexHtml = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
    expect(() => definePlaygroundProject(scratchPlan('hono-api', indexHtml), URL_CONTEXT)).toThrow(
      new TypeError(
        'plan.firstMaterialization.lockfile must be an npm package-lock (lockfileVersion 3 with a packages[""] root): not JSON',
      ),
    );
  });

  it('an instant (baked snapshot) preset refuses a lock', () => {
    expect(() => scratchPlan('project-files', lockOf('hono-api'))).toThrow(
      new TypeError(
        'a lockfile applies to from-scratch starters only; project-files opens a baked snapshot',
      ),
    );
  });

  it('without a lock the plan is unchanged', () => {
    expect(scratchPlan('hono-api').firstMaterialization).toEqual({ kind: 'install' });
  });
});
