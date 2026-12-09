import type { ParityCase } from '../../src/types.ts';

/**
 * Every subpath builtin id of Node v24.16.0's `builtinModules` but the scheme-only
 * `node:test/reporters` (with `node:test`, unregistered: compat modules.md): a builtin for
 * `isBuiltin`, listed, and loadable with and without `node:`. `inspector/promises` and
 * `readline/promises` load as named refusals (NotImplementedError at use), so only the id is
 * compared here.
 */
const c: ParityCase = {
  code: `
    const mod = require('node:module');
    // Sorted: rifty lists in registration order (compat modules.md, node:module helpers).
    const ids = mod.builtinModules.filter((id) => id.includes('/') && !id.startsWith('node:')).sort();
    console.log(ids.join(' '));
    for (const id of ids) {
      const row = [mod.isBuiltin(id), mod.isBuiltin('node:' + id)];
      for (const spec of ['node:' + id, id]) {
        try { row.push(typeof require(spec)); } catch (error) { row.push(error.code ?? error.name); }
      }
      console.log(id, row.join(' '));
    }
  `,
  expected: [
    'assert/strict dns/promises fs/promises inspector/promises path/posix path/win32 readline/promises stream/consumers stream/promises stream/web timers/promises util/types',
    'assert/strict true true function function',
    'dns/promises true true object object',
    'fs/promises true true object object',
    'inspector/promises true true object object',
    'path/posix true true object object',
    'path/win32 true true object object',
    'readline/promises true true object object',
    'stream/consumers true true object object',
    'stream/promises true true object object',
    'stream/web true true object object',
    'timers/promises true true object object',
    'util/types true true object object',
  ].join('\n'),
};

export default c;
