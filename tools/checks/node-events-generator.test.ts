/**
 * `generate-node-events.mjs` (backlog runtime-js/events-static-surface, ADR-0580): the vendored text
 * is live Node v24.16.0's; the module set handed to esbuild is that text — whole modules byte for
 * byte, selected modules each statement an upstream one in upstream order, plus rifty's frame — and
 * the committed file is its print by the pinned esbuild with `keepNames` (drift check).
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PINS, PRELUDE, VENDOR, WHOLE, generate } from '../publishing/generate-node-events.mjs';
import { acorn, buildModuleSet } from '../publishing/node-module-set.mjs';

type Statement = { start: number; end: number };
const statements = (text: string): string[] =>
  (
    acorn.parse(text, {
      ecmaVersion: 'latest',
      sourceType: 'script',
      allowReturnOutsideFunction: true,
    }) as unknown as { body: Statement[] }
  ).body.map((st) => text.slice(st.start, st.end));

/**
 * Identifiers every esbuild pass renames (a nested name colliding in esbuild's scope model: a named
 * function or class expression beside a module function of its name, a local shadowing a global the
 * file reads). A plain bundle of the unprinted text (the guest, Workbench assets) renames the same
 * ones but `Error`/`Symbol`: `keepNames` restores each function's `name`; `String(fn)` and a V8
 * message naming one (`Class constructor EventEmitterAsyncResource2 …`) are declared rows (ADR-0580).
 */
const RENAMED = [
  'Error2',
  'EventEmitterAsyncResource2',
  'HideStackFramesError2',
  'Promise2',
  'Symbol2',
  'TypeError2',
  'genericNodeError2',
  'getMaxListeners2',
  'isEventTarget2',
  'listenerCount2',
  'once2',
  'require2',
];

describe('generate-node-events', () => {
  it("the vendored files are live Node v24.16.0's text", async () => {
    if (process.version !== 'v24.16.0') return; // CI runs v24.16.0; the sha256 pins hold elsewhere.
    const natives = (process as unknown as { binding(id: string): Record<string, string> }).binding(
      'natives',
    );
    for (const path of Object.keys(PINS)) {
      if (path === 'LICENSE') continue;
      const id = path.replace(/^lib\//, '').replace(/\.js$/, '');
      expect(await readFile(join(VENDOR, path), 'utf8'), id).toBe(natives[id]);
    }
  });

  it('the committed output is what the generator writes (drift check)', async () => {
    await expect(generate('--check')).resolves.toBeDefined();
  });

  it('esbuild gets the vendored text: whole modules byte for byte, selected ones upstream statements', async () => {
    const { built } = await generate('--check');
    const modules = built.modules as { id: string; kind: string; text: string }[];
    expect(modules.filter((m) => m.kind === 'whole').map((m) => m.id)).toEqual([...WHOLE].sort());
    for (const { id, kind, text } of modules) {
      const vendored = await readFile(join(VENDOR, `lib/${id}.js`), 'utf8');
      if (kind === 'whole') {
        expect(text, id).toBe(vendored);
        continue;
      }
      // rifty's frame: `'use strict'`, the narrowed primordials header, the prelude, `module.exports`.
      const upstream = statements(vendored);
      const prelude = statements((PRELUDE as Record<string, string>)[id] ?? '');
      let at = -1;
      for (const st of statements(text)) {
        const found = upstream.indexOf(st, at + 1);
        if (found !== -1) {
          at = found;
          continue;
        }
        const frame =
          st === "'use strict';" ||
          /^const \{[\s\w,]*\} = primordials;$/.test(st) ||
          prelude.includes(st) ||
          /^module\.exports = \{ [\w, ]+ \};$/.test(st);
        expect(frame, `${id}: neither upstream nor frame: ${st.slice(0, 120)}`).toBe(true);
      }
    }
  });

  it("esbuild's print renames only the pinned set (each a declared row)", async () => {
    const { files, built } = await generate('--check');
    const vendored = new Set<string>();
    for (const { id } of built.modules as { id: string }[]) {
      const text = await readFile(join(VENDOR, `lib/${id}.js`), 'utf8');
      for (const name of text.match(/\b[A-Za-z_$][\w$]*\b/g) ?? []) vendored.add(name);
    }
    const code = files['node-events.js'].replace(/^\/\/.*\n/gm, ''); // the header comment
    const printed = new Set<string>(code.match(/\b[A-Za-z_$][\w$]*\b/g) ?? []);
    const added = [...printed].filter(
      (n) => !vendored.has(n) && /\d$/.test(n) && vendored.has(n.replace(/\d+$/, '')),
    );
    expect(added.sort()).toEqual(RENAMED);
  });

  it('the slicer refuses a statement that completes a taken binding in a form it does not keep', async () => {
    const sources: Record<string, string> = {
      root: "'use strict';\nconst { kept } = require('sel');\nmodule.exports = kept;\n",
      sel: "'use strict';\nconst kept = {};\nkept.a = 1;\nObjectFreeze(kept);\nmodule.exports = { kept };\n",
    };
    const set = (sel: string) =>
      buildModuleSet({
        label: 'probe',
        roots: ['root'],
        read: async (id: string) => (id === 'sel' ? sel : (sources[id] as string)),
        isWhole: (id: string) => id === 'root',
        prelude: { sel: '' },
        expected: {},
      });
    await expect(set(sources.sel as string)).rejects.toThrow(
      'probe: sel completes kept by an unrecognised statement: ObjectFreeze(kept);',
    );
    const kept = await set(
      "'use strict';\nconst kept = {};\nkept.a.b = 1;\nmodule.exports = { kept };\n",
    );
    expect(kept.modules.find((m: { id: string }) => m.id === 'sel')?.text).toContain(
      'kept.a.b = 1;',
    );
  });
});
