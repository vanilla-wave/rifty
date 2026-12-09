import type { ParityCase } from '../../src/types.ts';

/** `util.types.isProxy` over values a `vm` context makes (another realm's `Proxy`). */
const c: ParityCase = {
  code: `
    const { isProxy } = require('node:util').types;
    const vm = require('node:vm');
    console.log('vm proxy', isProxy(vm.runInNewContext('new Proxy({}, {})')));
    console.log('vm revocable', isProxy(vm.runInNewContext('Proxy.revocable({}, {}).proxy')));
    console.log('vm callable proxy', isProxy(vm.runInNewContext('new Proxy(function () {}, {})')));
    console.log('vm object', isProxy(vm.runInNewContext('({})')));
    console.log('vm context', isProxy(vm.createContext({})));
  `,
};

export default c;
