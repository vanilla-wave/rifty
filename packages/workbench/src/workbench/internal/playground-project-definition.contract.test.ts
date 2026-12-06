import { describe, expect, it } from 'vitest';
import type { NpmDevServerPlaygroundPlan, PlaygroundProjectPlan } from '../playground.ts';
import {
  definePlaygroundProject,
  inspectPlaygroundProjectDefinition,
  inspectPlaygroundProjectDefinitionWire,
  ownPlaygroundProjectPlan,
  playgroundProjectDefinitionWire,
} from './playground-project-definition.ts';

const URL_CONTEXT = Object.freeze({
  apiBaseUrl: 'https://playground.test/app/',
  clientUrl: 'https://playground.test/app/index.html',
});

function plan(dev = 'webpack serve'): NpmDevServerPlaygroundPlan {
  return {
    kind: 'npm-dev-server',
    id: 'scratch',
    starterId: 'webpack-dev-server',
    templateId: 'webpack-dev-server',
    files: {
      '/package.json': `${JSON.stringify({ scripts: { dev } })}\n`,
      '/webpack.config.js': 'module.exports = {};\n',
    },
    firstMaterialization: { kind: 'install' },
  };
}

describe('npm dev-server Playground definition Contract+RED', () => {
  it('owns exactly the common public plan fields with one zero-field discriminant', () => {
    expect(
      () => ownPlaygroundProjectPlan(plan(), URL_CONTEXT),
      'valid npm dev-server plan must be admitted',
    ).not.toThrow();
    const owned = ownPlaygroundProjectPlan(plan(), URL_CONTEXT);

    expect(owned.kind).toBe('npm-dev-server');
    expect(Reflect.ownKeys(owned).sort()).toEqual([
      'files',
      'firstMaterialization',
      'id',
      'kind',
      'starterId',
      'templateId',
    ]);
    expect(Object.isFrozen(owned)).toBe(true);
    expect(Object.isFrozen(owned.files)).toBe(true);
    expect(Object.isFrozen(owned.firstMaterialization)).toBe(true);
  });
});

const supportsNpmDevServerPlan = (() => {
  try {
    ownPlaygroundProjectPlan(plan(), URL_CONTEXT);
    return true;
  } catch {
    return false;
  }
})();

describe.skipIf(!supportsNpmDevServerPlan)(
  'npm dev-server Playground definition regression and faults',
  () => {
    it.each([
      ['command', 'webpack serve'],
      ['entryPath', '/package.json'],
      ['port', 5184],
      ['readinessRegex', 'compiled successfully'],
      ['webpack', true],
    ])('rejects tool/runtime-specific extra key %s', (key, value) => {
      const forged = { ...plan(), [key]: value } as unknown as PlaygroundProjectPlan;

      expect(() => ownPlaygroundProjectPlan(forged, URL_CONTEXT)).toThrow(/unknown key|exactly/i);
    });

    it('round-trips exact plan and core bytes while recomputing owner identity', () => {
      const definition = definePlaygroundProject(plan(), URL_CONTEXT);
      const pageInspected = inspectPlaygroundProjectDefinition(definition, URL_CONTEXT);
      const wire = playgroundProjectDefinitionWire(definition);
      const ownerInspected = inspectPlaygroundProjectDefinitionWire(
        structuredClone(wire),
        URL_CONTEXT,
      );

      expect(ownerInspected).toEqual(pageInspected);
      expect(ownerInspected.identity).toBe(pageInspected.identity);
      expect('entryPath' in ownerInspected).toBe(false);
      expect('port' in ownerInspected).toBe(false);
      expect(Object.isFrozen(ownerInspected)).toBe(true);
    });

    it('rejects forged core identity and a plan whose manifest diverges from core bytes', () => {
      const definition = definePlaygroundProject(plan(), URL_CONTEXT);
      const wire = structuredClone(playgroundProjectDefinitionWire(definition));
      const forgedIdentity = structuredClone(wire) as unknown as {
        definition: Record<string, unknown>;
        plan: Record<string, unknown>;
      };
      forgedIdentity.definition.identity = 'forged';
      const divergentPlan = structuredClone(wire) as unknown as {
        definition: Record<string, unknown>;
        plan: { files: Record<string, string | Uint8Array> };
      };
      divergentPlan.plan.files['/package.json'] = '{"scripts":{"dev":"vite"}}\n';

      expect(() => inspectPlaygroundProjectDefinitionWire(forgedIdentity, URL_CONTEXT)).toThrow(
        /identity/i,
      );
      expect(() => inspectPlaygroundProjectDefinitionWire(divergentPlan, URL_CONTEXT)).toThrow(
        /plan|bytes|match/i,
      );
    });
  },
);

// ADR-0586: a supplied lock is an input to the first install, not part of the definition.
describe('first-install lockfile Contract+RED', () => {
  const manifest = {
    scripts: { dev: 'node server.js' },
    dependencies: { hono: '^4.6.0' },
    devDependencies: { typescript: '5.6.3' },
  };
  function lock(
    root: Record<string, unknown> = {
      dependencies: manifest.dependencies,
      devDependencies: manifest.devDependencies,
    },
    lockfileVersion: unknown = 3,
  ): string {
    return JSON.stringify({
      name: 'scratch',
      lockfileVersion,
      requires: true,
      packages: { '': { name: 'scratch', ...root } },
    });
  }
  function lockedPlan(lockfile?: string): NpmDevServerPlaygroundPlan {
    return {
      ...plan(),
      files: { '/package.json': `${JSON.stringify(manifest)}\n` },
      dependencies: manifest.dependencies,
      firstMaterialization:
        lockfile === undefined ? { kind: 'install' } : { kind: 'install', lockfile },
    };
  }

  it('identity and baseline fingerprint are the same with and without a lockfile', () => {
    const plain = inspectPlaygroundProjectDefinition(
      definePlaygroundProject(lockedPlan(), URL_CONTEXT),
      URL_CONTEXT,
    );
    const locked = inspectPlaygroundProjectDefinition(
      definePlaygroundProject(lockedPlan(lock()), URL_CONTEXT),
      URL_CONTEXT,
    );

    expect(locked.identity).toBe(plain.identity);
    expect(locked.baselineFingerprint).toBe(plain.baselineFingerprint);
    expect(locked.files).toEqual(plain.files);
    expect(locked.firstMaterialization).toEqual({ kind: 'install', lockfile: lock() });
  });

  it('carries the lockfile across the owner wire', () => {
    const definition = definePlaygroundProject(lockedPlan(lock()), URL_CONTEXT);
    const owner = inspectPlaygroundProjectDefinitionWire(
      structuredClone(playgroundProjectDefinitionWire(definition)),
      URL_CONTEXT,
    );

    expect(owner.firstMaterialization).toEqual({ kind: 'install', lockfile: lock() });
  });

  it.each([
    [
      'stale range',
      lock({ dependencies: { hono: '^4.5.0' }, devDependencies: manifest.devDependencies }),
      'plan.firstMaterialization.lockfile does not satisfy the plan\'s package.json: dependencies.hono is "^4.6.0" in package.json, "^4.5.0" in the lock',
    ],
    [
      'missing section',
      lock({ dependencies: manifest.dependencies }),
      'plan.firstMaterialization.lockfile does not satisfy the plan\'s package.json: devDependencies.typescript is "5.6.3" in package.json, absent in the lock',
    ],
    [
      'extra lock entry',
      lock({
        dependencies: manifest.dependencies,
        devDependencies: manifest.devDependencies,
        optionalDependencies: { fsevents: '^2.3.3' },
      }),
      'plan.firstMaterialization.lockfile does not satisfy the plan\'s package.json: optionalDependencies.fsevents is absent in package.json, "^2.3.3" in the lock',
    ],
    [
      'lockfileVersion 2 (rifty replays v3 only)',
      lock(undefined, 2),
      'plan.firstMaterialization.lockfile must be an npm package-lock (lockfileVersion 3 with a packages[""] root): lockfileVersion is 2',
    ],
    [
      'lockfileVersion 1',
      lock(undefined, 1),
      'plan.firstMaterialization.lockfile must be an npm package-lock (lockfileVersion 3 with a packages[""] root): lockfileVersion is 1',
    ],
    [
      'no root entry',
      JSON.stringify({ lockfileVersion: 3, packages: {} }),
      'plan.firstMaterialization.lockfile must be an npm package-lock (lockfileVersion 3 with a packages[""] root): packages[""] is absent',
    ],
    [
      'not JSON',
      '{"lockfileVersion":',
      'plan.firstMaterialization.lockfile must be an npm package-lock (lockfileVersion 3 with a packages[""] root): not JSON',
    ],
  ])('rejects a %s lock at define time', (_name, lockfile, message) => {
    expect(() => definePlaygroundProject(lockedPlan(lockfile), URL_CONTEXT)).toThrow(
      new TypeError(message),
    );
  });

  it('checks the normalized package.json, not only the plan maps', () => {
    const vitePlan: PlaygroundProjectPlan = {
      kind: 'vite',
      id: 'scratch',
      starterId: 'vite',
      templateId: 'vite',
      port: 5173,
      files: { '/index.html': '<main></main>' },
      viteVersion: '8.0.16',
      firstMaterialization: { kind: 'install', lockfile: lock({}) },
    };

    expect(() => definePlaygroundProject(vitePlan, URL_CONTEXT)).toThrow(
      'devDependencies.vite is "8.0.16" in package.json, absent in the lock',
    );
  });

  it('rejects a non-string lockfile', () => {
    const forged = {
      ...lockedPlan(),
      firstMaterialization: { kind: 'install', lockfile: { lockfileVersion: 3 } },
    } as unknown as PlaygroundProjectPlan;

    expect(() => ownPlaygroundProjectPlan(forged, URL_CONTEXT)).toThrow(
      'plan.firstMaterialization.lockfile must be a non-empty NUL-free string',
    );
  });
});
