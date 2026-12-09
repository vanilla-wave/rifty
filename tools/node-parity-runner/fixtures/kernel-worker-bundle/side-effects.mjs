// Built with `KERNEL_BUNDLE_OPTIONS`: Node evaluates a module of a `sideEffects: false` package
// imported bare and a call marked PURE; so must the bundle.
import { parentPort } from 'node:worker_threads';
import './pure/effect.mjs';

const record = (what) => globalThis.evaluated.push(what);
/* @__PURE__ */ record('call marked PURE');
parentPort.postMessage(globalThis.evaluated);
