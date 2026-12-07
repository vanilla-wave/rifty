/**
 * node-streams goal carrier (docs/backlog/epics/node-streams-as-in-node/map.md item 0), isolate
 * host: each `c-*` program run by its own sandbox (`exec`) over the same files as live
 * `node <program>` on this runner, the oracle run per case too, so no case reads another's state.
 * Equal whole: exit code, stdout, stderr, the written files (unit 9-i). Browser-host twins:
 * owning unit replaces its pin with Node's. Browser-host twins: tests/browser-unit
 * `streams-scenario-*.spec.ts`, tests/no-coi `streams-scenario.spec.ts`.
 */
import { realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { inSandboxWritten } from './package-closure.ts';
import { CONSUMER_PINS } from './stream-consumer-pins.ts';
import { CONSUMERS, differingRows, maskCounts, nodePin } from './stream-consumers.ts';
import {
  CARRIER,
  type Program,
  entriesOf,
  inNode,
  isWritten,
  manifest,
  manifestOf,
  programFile,
  workspace,
} from './streams-scenario.ts';
import { type Observed, pinOf } from './zlib-scenario.ts';

const here = dirname(fileURLToPath(import.meta.url));
async function inIsolate(p: Program): Promise<Observed> {
  const r = await inSandboxWritten(workspace(p), programFile(p), (path) => isWritten(p, path));
  return {
    exitCode: r.exitCode,
    stdout: r.stdout,
    stderr: r.stderr,
    output: await manifestOf(r.written),
  };
}

describe('node-streams goal scenario vs Node (isolate host)', () => {
  for (const p of CARRIER) {
    // Above the oracle's bound plus the sandbox's `exec` bound (120 s, `inSandboxWritten`).
    it(`${p.id} ${p.title}`, { timeout: 240_000 }, async () => {
      const node = pinOf(await inNode(p));
      const rifty = pinOf(await inIsolate(p));
      expect(rifty).toEqual(node);
    });
  }
});

describe('unit 8b consumer rows vs Node (isolate host)', () => {
  for (const p of CONSUMERS) {
    it(`${p.id} ${p.title}`, { timeout: 240_000 }, async () => {
      const node = maskCounts(pinOf(await inNode(p)));
      const rifty = pinOf(await inIsolate(p));
      expect(node, "Node's side").toEqual(nodePin(p.id, 'pipe'));
      const pin = CONSUMER_PINS.isolate[p.id];
      expect(rifty).toEqual(pin?.outcome ?? node);
      expect(differingRows(node, rifty), 'differing rows = the pin’s owned rows').toEqual(
        Object.keys(pin?.rows ?? {}).sort(),
      );
    });
  }
});

// External review of PR #467, round 3: a zip is compared by every container byte but `ZIP_MASKS`.
describe('a zip entry of the manifest sees every container byte', () => {
  const JSZip = createRequire(
    join(realpathSync(join(here, '../node_modules/exceljs')), 'package.json'),
  )('jszip') as new () => {
    file(name: string, data: string, options?: { date?: Date }): void;
    generateAsync(o: Record<string, unknown>): Promise<Uint8Array>;
  };
  const zip = async (
    names: readonly string[],
    options: Record<string, unknown> = {},
    core = '<x>2026-01-01T00:00:00.000Z</x>',
  ): Promise<Uint8Array> => {
    const z = new JSZip();
    for (const name of names)
      z.file(name, name === 'docProps/core.xml' ? core : `${name} body`, { date: new Date(0) });
    return z.generateAsync({ type: 'uint8array', compression: 'DEFLATE', ...options });
  };
  const NAMES = ['a.xml', 'docProps/core.xml', 'b.xml'];
  const of = async (b: Uint8Array): Promise<string | null> => manifest(await entriesOf('x.zip', b));
  const cat = (a: Uint8Array, b: Uint8Array): Uint8Array => {
    const o = new Uint8Array(a.length + b.length);
    o.set(a);
    o.set(b, a.length);
    return o;
  };
  it('changes with bytes before, after and around the structures', async () => {
    const base = await zip(NAMES);
    const four = new Uint8Array([1, 2, 3, 4]);
    for (const changed of [cat(base, four), cat(four, base)])
      expect(await of(changed)).not.toEqual(await of(base));
  });
  it('changes with a comment, the entry order, a data descriptor, external attributes', async () => {
    const base = await of(await zip(NAMES));
    expect(await of(await zip(NAMES, { comment: 'c' }))).not.toEqual(base);
    expect(await of(await zip([...NAMES].reverse()))).not.toEqual(base);
    expect(await of(await zip(NAMES, { streamFiles: true }))).not.toEqual(base);
    expect(await of(await zip(NAMES, { platform: 'UNIX' }))).not.toEqual(base);
  });
  it("hides docProps/core.xml's timestamps and what follows from them, nothing else", async () => {
    const base = await of(await zip(NAMES));
    expect(await of(await zip(NAMES, {}, '<x>1999-12-31T23:59:59.5Z</x>'))).toEqual(base);
    expect(await of(await zip(NAMES, {}, '<x>2026-01-01T00:00:00.000Z</x><y/>'))).not.toEqual(base);
  });
  it('names an empty archive', async () => {
    expect(await of(await zip([]))).toMatch(/^x\.zip!eocd .*entries=0 /);
  });
});
