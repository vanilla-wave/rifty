'use strict';
// Entry points of the npm candidates, bundled by run.mjs (esbuild IIFE) into a prelude that sets
// `__probeSC`. None has Node's marks: `__probeWT` gets no-op marks (what a consumer would supply).
const noMarks = {
  markAsUncloneable() {},
  markAsUntransferable() {},
  isMarkedAsUntransferable: () => false,
};
module.exports = {
  'core-js-pure': () => {
    globalThis.__probeSC = require('core-js-pure/actual/structured-clone');
    globalThis.__probeWT = noMarks;
  },
  ungap: () => {
    const sc = require('@ungap/structured-clone').default;
    globalThis.__probeSC = (v, o) => sc(v, o);
    globalThis.__probeWT = noMarks;
  },
  'realistic-structured-clone': () => {
    globalThis.__probeSC = require('realistic-structured-clone');
    globalThis.__probeWT = noMarks;
  },
};
