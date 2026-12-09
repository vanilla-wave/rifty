import type { ParityCase } from '../../src/types.ts';

/**
 * `require('node:buffer')`'s own keys in Node's order, each one's `typeof` and descriptor shape;
 * `constants` (a plain object, read-only members) = `kMaxLength` / `kStringMaxLength`; the engine
 * holds a string of exactly `kStringMaxLength` units, not one more (`repeat` builds a rope: no copy).
 * `kMaxLength` restored after its write: a later no-COI `node` shares the realm (compat process.md).
 */
const c: ParityCase = {
  code: `
    const b = require('node:buffer');
    const shape = (o, k) => {
      const d = Object.getOwnPropertyDescriptor(o, k);
      return [k, typeof o[k], 'get' in d ? 'accessor' : 'data writable=' + d.writable, d.enumerable, d.configurable].join(' ');
    };
    for (const k of Object.getOwnPropertyNames(b)) console.log(shape(b, k));
    console.log('keys', Object.keys(b).join(','));
    console.log('symbols', Object.getOwnPropertySymbols(b).length, Object.getPrototypeOf(b) === Object.prototype);
    console.log('same module', require('buffer') === b);
    const c = b.constants;
    console.log('constants', JSON.stringify(c), Object.getPrototypeOf(c) === Object.prototype, Object.isFrozen(c), Object.isExtensible(c));
    for (const k of Object.getOwnPropertyNames(c)) console.log('constants.' + shape(c, k));
    console.log('kMaxLength', b.kMaxLength, b.kMaxLength === c.MAX_LENGTH, b.kMaxLength === Number.MAX_SAFE_INTEGER);
    console.log('kStringMaxLength', b.kStringMaxLength, b.kStringMaxLength === c.MAX_STRING_LENGTH);
    console.log('string at kStringMaxLength', 'a'.repeat(b.kStringMaxLength).length === b.kStringMaxLength);
    try { 'a'.repeat(b.kStringMaxLength + 1); console.log('string over: held'); }
    catch (e) { console.log('string over', e.name, e.message); }
    console.log('transcode', b.transcode.length, b.transcode.name);
    c.MAX_LENGTH = 1;
    console.log('sloppy write', c.MAX_LENGTH, delete b.constants, b.constants === c);
    try { (() => { 'use strict'; c.MAX_STRING_LENGTH = 1; })(); } catch (e) { console.log('strict write', e.name, e.message); }
    const kMaxLength = b.kMaxLength;
    b.kMaxLength = 64;
    console.log('kMaxLength writable', b.kMaxLength, c.MAX_LENGTH, b.Buffer.alloc(100).length);
    b.kMaxLength = kMaxLength;
  `,
};

export default c;
