#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PLAYWRIGHT_FLOOR_VERSION = '1.28.1';

export function chromium108CacheDir() {
  return (
    process.env.RIFTY_CHROMIUM_108_CACHE ??
    join(homedir(), `.cache/ms-playwright-floor-${PLAYWRIGHT_FLOOR_VERSION}`)
  );
}

export function chromium108ExecutablePath() {
  if (process.env.RIFTY_CHROMIUM_108_PATH) return process.env.RIFTY_CHROMIUM_108_PATH;
  const rel =
    process.platform === 'darwin'
      ? 'chromium-1033/chrome-mac/Chromium.app/Contents/MacOS/Chromium'
      : 'chromium-1033/chrome-linux/chrome';
  return join(chromium108CacheDir(), rel);
}

export default function ensureChromium108() {
  const executable = chromium108ExecutablePath();
  if (existsSync(executable)) return executable;
  if (process.env.RIFTY_CHROMIUM_108_PATH) {
    throw new Error(`RIFTY_CHROMIUM_108_PATH does not exist: ${executable}`);
  }
  const cacheDir = chromium108CacheDir();
  const dir = mkdtempSync(join(tmpdir(), 'rifty-chromium108-pw-'));
  try {
    execFileSync(
      'npm',
      [
        'install',
        '--prefix',
        dir,
        '--ignore-scripts',
        '--no-audit',
        '--no-fund',
        `playwright@${PLAYWRIGHT_FLOOR_VERSION}`,
      ],
      { stdio: 'inherit', timeout: 180_000 },
    );
    execFileSync(
      'npm',
      [
        'exec',
        '--yes',
        '--package=node@18.20.8',
        '--',
        'node',
        join(dir, 'node_modules/playwright/cli.js'),
        'install',
        'chromium',
      ],
      {
        stdio: 'inherit',
        timeout: 180_000,
        env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: cacheDir },
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  if (!existsSync(executable)) throw new Error(`Chromium 108 binary missing at ${executable}`);
  return executable;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.stdout.write(`${ensureChromium108()}\n`);
}
