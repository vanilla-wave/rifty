/** Node v24.16.0 `Blob`/`File` over the given bindings (generate-node-blob.mjs); `webidl` is the
 * evaluated `internal/webidl`, bound into node-event-target (one copy); `blob` the evaluated
 * `internal/blob` (`isBlob`, `kHandle`: node-url's `createObjectURL`); `blob`/`file` also the
 * modules `structuredClone`'s deserializer constructs from (`internal/blob:Blob`,
 * `internal/file:TransferableFile`). */
export default function createNodeBlob(
  primordials: Readonly<Record<string, unknown>>,
  internalBinding: (id: string) => unknown,
  bind: (id: string) => unknown,
): {
  readonly Blob: unknown;
  readonly File: unknown;
  readonly webidl: unknown;
  readonly blob: { readonly isBlob: (value: unknown) => boolean; readonly kHandle: symbol };
  readonly file: Readonly<Record<string, unknown>>;
};
