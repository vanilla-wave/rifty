/**
 * Node v24.16.0 internals shared by the isolate guest's generated Node sources (ADR-0578, ADR-0579),
 * one object each as in Node: `internal/util`'s constants, `internal/worker/js_transferable`'s
 * symbols (`internalBinding('symbols')` descriptions). `markTransferMode` is late-bound from
 * `entry.ts` to `@riftydev/io`'s shared WeakMap so `web-shim.ts` stays free of `@riftydev/io`
 * imports at startup (ADR-0598).
 */

type MarkTransferMode = (obj: unknown, cloneable?: boolean, transferable?: boolean) => void;
const freeze = Object.freeze;

let markTransferModeImpl: MarkTransferMode = () => {
  throw new Error('isolate-guest: markTransferMode called before bindTransferMode');
};

/** Binds `jsTransferable.markTransferMode` to `@riftydev/io`'s WeakMap before any consumer runs. */
export function bindTransferMode(fn: MarkTransferMode): void {
  markTransferModeImpl = fn;
}

export const kEmptyObject = freeze({ __proto__: null });
export const kEnumerableProperty = freeze({ __proto__: null, enumerable: true });
export const customInspectSymbol = Symbol.for('nodejs.util.inspect.custom');

export const jsTransferable = freeze({
  __proto__: null,
  markTransferMode(obj: unknown, cloneable = false, transferable = false): void {
    markTransferModeImpl(obj, cloneable, transferable);
  },
  kClone: Symbol('messaging_clone_symbol'),
  kDeserialize: Symbol('messaging_deserialize_symbol'),
  kTransfer: Symbol('messaging_transfer_symbol'),
  kTransferList: Symbol('messaging_transfer_list_symbol'),
});
