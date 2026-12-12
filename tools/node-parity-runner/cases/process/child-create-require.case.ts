import type { ParityCase } from '../../src/types.ts';

const observeEsm = `
  import imported from 'node:process';
  import os from 'node:os';
  export const observe = () => [os, imported, process, globalThis.process, global.process];
`;

// Both children outlive their synchronous entry. A created require retains its loader's file APIs.
export default {
  cwd: '/project',
  stdin: [],
  setup: {
    files: {
      'info.mjs': observeEsm,
      'async.mjs': `${observeEsm} await Promise.resolve();`,
      'shadow.cjs': "const process = 'local'; module.exports = [process, arguments.length];",
      'data.cjs': `
        const nested = require('node:module').Module.createRequire(__filename);
        module.exports = {
          value: 42, nested,
          shadow: require('./shadow.cjs'),
          asyncModule: () => import('./async.mjs'),
          observe: () => [require('node:os'), require('process'), process, globalThis.process, global.process],
        };
      `,
      'project/child.cjs': `
        const mod = require('node:module');
        const os = require('os');
        const base = process.argv[1];
        const via = mod.createRequire(base);
        const other = via('node:os');
        const first = [other === os, via('module') === mod, via('process') === process];
        const tag = process.argv[2];
        Promise.resolve().then(async () => {
          const nested = via('module').Module.createRequire(base);
          const late = require('module').createRequire(base);
          const routes = [require, via, nested, late];
          const same = routes.every(load =>
            ['os', 'module', 'process'].every(id =>
              load(id) === require(id) && load('node:' + id) === require(id)));
          const files = nested('module').createRequire(process.argv[3]);
          const data = files('./data.cjs');
          const path = files.resolve('./data.cjs');
          const info = files('./info.mjs');
          const asyncInfo = await data.asyncModule();
          const load = data.nested;
          function observe() {
            return [
              ...[data, info, asyncInfo].map(m => {
                const [fileOs, ...processes] = m.observe();
                return [fileOs === os, ...processes.map(p => p === process),
                  fileOs.arch() === process.arch, fileOs.platform() === process.platform];
              }),
              load('os') === os, load('node:process') === process,
              load.cache === via.cache, load('./data.cjs') === data,
            ];
          }
          const before = observe();
          const fresh = !Object.hasOwn(data, 'tag');
          data.tag = tag;
          Object.defineProperty(process, 'arch', { value: tag });
          delete process.platform;
          await Promise.resolve();
          const after = observe();
          const aliases = [mod, via('module'), nested('node:module')].every(m =>
            m.createRequire === m.Module.createRequire && m.createRequire === mod.createRequire);
          process.stdout.write(JSON.stringify([
            first, same, aliases, os.arch(), other.arch(), late('os').arch(), typeof nested('os').platform(),
            before, after, fresh, data.shadow, data.value, data === via.cache[path].exports, nested.cache === via.cache,
            nested.extensions === via.extensions, nested.main === via.main,
          ]));
        });
      `,
    },
  },
  code: `
    const { spawn } = require('node:child_process');
    const os = require('node:os');
    const parent = require('node:process');
    const original = [os.arch(), os.platform()];
    const parentData = require('./data.cjs');
    function run(tag) {
      return new Promise(resolve => {
        const child = spawn('node', ['child.cjs', tag, __filename]);
        let out = '';
        child.stdout.on('data', chunk => { out += chunk.toString(); });
        child.on('close', code => resolve([code, out]));
      });
    }
    Promise.all([run('one'), run('two')]).then(results => {
      console.log(JSON.stringify(results), Object.hasOwn(parentData, 'tag'));
      console.log(parent === require('process'), original[0] === os.arch(), original[1] === os.platform());
    });
  `,
} satisfies ParityCase;
