import type { ParityCase } from '../../src/types.ts';

/**
 * `util.types.isProxy` over Proxies the program makes (constructor, `Reflect.construct`,
 * `Proxy.revocable`, revoked, nested, callable) and over values that are not Proxies. No trap runs.
 */
const c: ParityCase = {
  code: `
    const { types } = require('node:util');
    const { isProxy } = require('node:util/types');
    console.log(isProxy === types.isProxy);
    const traps = [];
    const handler = new Proxy({}, { get: (_t, key) => { traps.push(String(key)); return undefined; } });
    const log = (label, v) => console.log(label, isProxy(v));
    log('object', {});
    log('array', []);
    log('function', () => {});
    log('number', 1);
    log('undefined', undefined);
    log('null', null);
    log('Proxy itself', Proxy);
    log('proxy', new Proxy({}, handler));
    log('callable proxy', new Proxy(function f() {}, handler));
    log('nested', new Proxy(new Proxy({}, {}), handler));
    log('Reflect.construct', Reflect.construct(Proxy, [{}, {}]));
    const r = Proxy.revocable({}, handler);
    log('revocable', r.proxy);
    r.revoke();
    log('revoked', r.proxy);
    log('target of a proxy', (() => { const t = {}; new Proxy(t, {}); return t; })());
    log('process.env', process.env);
    console.log('traps run', traps.length);
  `,
};

export default c;
