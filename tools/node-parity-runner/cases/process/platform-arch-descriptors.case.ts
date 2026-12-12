import type { ParityCase } from '../../src/types.ts';

// Node reads these two fields from its process, while machine() stays the OS reading.
const probe = `
  function probe() {
    const p = require('node:process');
    const os = require('node:os');
    const machine = os.machine();
    return ['platform', 'arch'].map(key => {
      const descriptor = Object.getOwnPropertyDescriptor(p, key);
      try {
        const result = [
          Object.keys(p).includes(key), descriptor.writable, descriptor.configurable,
          Reflect.set(p, key, 'changed'), p[key] === descriptor.value, os[key]() === descriptor.value,
        ];
        Object.defineProperty(p, key, { value: 'redefined' });
        result.push(os[key](), os.machine() === machine);
        result.push(Reflect.deleteProperty(p, key), Object.hasOwn(p, key), typeof os[key]());
        return result;
      } finally {
        Object.defineProperty(p, key, descriptor);
      }
    });
  }
`;

export default {
  cwd: '/project',
  stdin: [],
  setup: {
    files: {
      'project/child.js': `${probe}
        const first = probe();
        Promise.resolve().then(() => {
          process.stdout.write(JSON.stringify([first, probe(), require('os') === require('node:os')]));
        });
      `,
    },
  },
  code: `${probe}
    console.log(JSON.stringify(probe()));
    const child = require('node:child_process').spawn('node', ['child.js']);
    let out = '';
    child.stdout.on('data', chunk => { out += chunk.toString(); });
    child.on('close', code => console.log(code, out));
  `,
} satisfies ParityCase;
