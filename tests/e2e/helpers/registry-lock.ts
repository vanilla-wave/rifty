import { readFileSync } from 'node:fs';
import { type Page, expect } from '@playwright/test';
import { registryLock } from '../../registry-locks/locks.ts';
import {
  expectTerminalContains,
  runTerminalLineSettled,
  terminalHistoryExitCode,
} from './playground.ts';

/**
 * Lock mode (ADR-0586): writes `tests/registry-locks/<scenario>/<file>` to the shell-cwd path
 * `files` maps it to, fetched in-realm over Vite's `/@fs` (multi-KB: past a terminal one-liner),
 * so a later bare `npm install` replays the committed lock. `node` needs the project's package
 * tree published (an installed tree). Live: writes nothing, returns false.
 */
export async function seedRegistryScenario(
  page: Page,
  scenario: string,
  files: Readonly<Record<string, string>> = { 'package-lock.json': 'package-lock.json' },
): Promise<boolean> {
  if (registryLock(scenario) === undefined) return false;
  const dir = `${process.cwd().replaceAll('\\', '/')}/tests/registry-locks/${scenario}/`;
  const base = `${new URL(page.url()).origin}/@fs${dir}`;
  const pairs = JSON.stringify(Object.entries(files)).replaceAll('"', "'");
  const line = `node -e "Promise.all(${pairs}.map(([f,to])=>fetch('${base}'+f).then((r)=>r.ok?r.text():Promise.reject(new Error(f+' '+r.status))).then((t)=>{require('fs').writeFileSync(to,t);return to+'='+t.length;}))).then((s)=>console.log('SEEDED '+s.join(' ')))"`;
  await runTerminalLineSettled(page, line, 60_000);
  expect(await terminalHistoryExitCode(page, line)).toBe(0);
  const seeded = Object.entries(files)
    .map(([f, to]) => `${to}=${readFileSync(dir + f, 'utf8').length}`)
    .join(' ');
  await expectTerminalContains(page, `SEEDED ${seeded}`, 10_000);
  return true;
}
