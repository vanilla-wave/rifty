import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { UNSET_NATIVE_REGISTRY } from '../../registry/src/lane-env.ts';
import { nativeLaneEnv } from './lanes/local-reference.ts';

// A developer's user-level mirror `.npmrc` must not reach the native lane's npm (ADR-0583): it
// served the installs and wrote its host into recorded locks. Real npm, no network.
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'agent-bench-native-registry-'));
  writeFileSync(join(dir, 'mirror.npmrc'), 'registry=https://mirror.example.test/\n');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A developer's shell, outside any gate lane (this file runs inside one). */
const developer = { ...process.env, RIFTY_REGISTRY: undefined };
const registry = (env: NodeJS.ProcessEnv) =>
  execFileSync('npm', ['config', 'get', 'registry'], { cwd: dir, env, encoding: 'utf8' }).trim();

it('native lane npm resolves the npmjs registry over a mirror user .npmrc', () => {
  const user = {
    ...developer,
    npm_config_registry: undefined,
    npm_config_userconfig: join(dir, 'mirror.npmrc'),
  };
  expect(registry(user)).toBe('https://mirror.example.test/');
  expect(registry(nativeLaneEnv(user))).toBe('https://registry.npmjs.org/');
});

// npm reads `npm_config_*` case-insensitively; with several spellings the last in env order wins.
it.each([['NPM_CONFIG_REGISTRY'], ['Npm_Config_Registry'], ['npm_config_REGISTRY']])(
  'a %s mirror in the developer env does not survive the pin',
  (spelling) => {
    const user = {
      ...developer,
      npm_config_userconfig: join(dir, 'mirror.npmrc'),
      npm_config_registry: 'https://registry.npmjs.org/',
      [spelling]: 'https://env-mirror.example.test/',
    };
    expect(registry(user)).toBe('https://env-mirror.example.test/');
    expect(registry(nativeLaneEnv(user))).toBe('https://registry.npmjs.org/');
  },
);

it('native lane env drops NODE_PATH and keeps the rest', () => {
  const env = nativeLaneEnv({ NODE_PATH: '/checkout/node_modules', PATH: '/bin', X: '1' });
  expect(env).toEqual({
    NODE_PATH: undefined,
    PATH: '/bin',
    X: '1',
    npm_config_registry: 'https://registry.npmjs.org/',
  });
});

// ADR-0586: in a gate lock lane the lane's registry (the native guard) stays; a live pin would
// let a native lane read live metadata unseen.
it('inside a lock lane the lane registry stays', () => {
  const lane = {
    ...process.env,
    RIFTY_REGISTRY: 'lock',
    npm_config_registry: UNSET_NATIVE_REGISTRY,
  };
  expect(registry(nativeLaneEnv(lane))).toBe(UNSET_NATIVE_REGISTRY);
});
