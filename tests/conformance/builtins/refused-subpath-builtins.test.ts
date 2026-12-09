// `readline/promises` and `inspector/promises` (Node 24.16.0 builtin ids, parity
// `modules/builtin-subpath-ids`) load as named refusals: Node's member names link as imports, and
// every use — a call, `new`, an object member's method — throws `NotImplementedError`.
import { createModuleLoader } from '@riftydev/runtime-js/loader';
import { MemoryFsSync } from '@riftydev/vfs/internal';
import { expect, it } from 'vitest';

it('named imports link and every use names the gap', async () => {
  const vfs = new MemoryFsSync();
  vfs.loadFixture({
    '/app/main.mjs': `
      import inspector, { Session } from 'node:inspector/promises';
      import { Interface, Readline, createInterface } from 'node:readline/promises';
      import * as ns from 'node:inspector/promises';
      const named = (run) => { try { run(); } catch (e) { return e.name + ' ' + e.feature; } };
      export const keys = Object.keys(ns).filter((k) => k !== 'default');
      export const uses = [
        named(() => new Session()),
        named(() => inspector.console.log('x')),
        named(() => createInterface({})),
        named(() => new Interface({})),
        named(() => new Readline({})),
      ];
    `,
  });
  const ns = await createModuleLoader(vfs).import('/app/main.mjs', '/app/__entry__.mjs');
  expect(ns.keys).toEqual([
    'open',
    'close',
    'url',
    'waitForDebugger',
    'Session',
    'console',
    'Network',
    'NetworkResources',
    'DOMStorage',
  ]);
  expect(ns.uses).toEqual([
    'NotImplementedError inspector/promises.Session',
    'NotImplementedError inspector/promises.console.log',
    'NotImplementedError readline/promises.createInterface',
    'NotImplementedError readline/promises.Interface',
    'NotImplementedError readline/promises.Readline',
  ]);
});
