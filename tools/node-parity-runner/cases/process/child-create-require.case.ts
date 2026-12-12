import type { ParityCase } from '../../src/types.ts';

// Both children outlive their synchronous entry. A created require retains its loader's file APIs.
export default {
  cwd: '/project',
  stdin: [],
  setup: {
    files: {
      'data.cjs': 'module.exports = { value: 42 };',
      'project/child.cjs': `
        const mod = require('node:module');
        const os = require('os');
        const base = process.argv[1];
        const via = mod.createRequire(base);
        const other = via('node:os');
        const first = [other === os, via('module') === mod, via('process') === process];
        const tag = process.argv[2];
        Object.defineProperty(process, 'arch', { value: tag });
        delete process.platform;
        Promise.resolve().then(() => {
          const nested = via('module').Module.createRequire(base);
          const late = require('module').createRequire(base);
          const routes = [require, via, nested, late];
          const same = routes.every(load =>
            ['os', 'module', 'process'].every(id =>
              load(id) === require(id) && load('node:' + id) === require(id)));
          const files = nested('module').createRequire(process.argv[3]);
          const data = files('./data.cjs');
          const path = files.resolve('./data.cjs');
          const aliases = [mod, via('module'), nested('node:module')].every(m =>
            m.createRequire === m.Module.createRequire && m.createRequire === mod.createRequire);
          process.stdout.write(JSON.stringify([
            first, same, aliases, os.arch(), other.arch(), late('os').arch(), typeof nested('os').platform(),
            data.value, data === via.cache[path].exports, nested.cache === via.cache,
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
    function run(tag) {
      return new Promise(resolve => {
        const child = spawn('node', ['child.cjs', tag, __filename]);
        let out = '';
        child.stdout.on('data', chunk => { out += chunk.toString(); });
        child.on('close', code => resolve([code, out]));
      });
    }
    Promise.all([run('one'), run('two')]).then(results => {
      console.log(JSON.stringify(results));
      console.log(parent === require('process'), original[0] === os.arch(), original[1] === os.platform());
    });
  `,
} satisfies ParityCase;
