/** Node v24.16.0 `internal/worker/js_transferable` over the given bindings
 * (generate-node-transferable.mjs): `structuredClone` (the global) and `setup` (registers the
 * deserializer factory with `internalBinding('messaging')`). */
export default function createNodeTransferable(
  primordials: Readonly<Record<string, unknown>>,
  internalBinding: (id: string) => unknown,
  require: (id: string) => unknown,
): {
  readonly structuredClone: (value: unknown, options?: unknown) => unknown;
  readonly setup: () => void;
};
