# internal — runtime state and helpers shared across builtins, not a Node surface

`index.ts` is the `@riftydev/runtime-js/internal` entry: what sibling rifty packages (workbench,
isolate-guest, kernel glue) need from the runtime and no guest program may import. Next to it,
the process-wide state several builtins share: the event-loop hold (`event-loop-keepalive.ts`,
`pending-imports.ts`, `message-port-ref.ts`, `child-pipe-reference.ts`, `worker-reference.ts`),
the Node child-process IPC wire (`node-ipc-*.ts`, `node-received.ts`), worker and process startup
(`worker-*.ts`, `node-startup-options.ts`, `node-process-globals.ts`, `sandbox-toolchain-realm.ts`),
structured-clone marks (`clone-*.ts`), and small primitives used by more than one builtin
(`abort-error.ts`, `primordial-error.ts`, `proxy-identity.ts`, `promisify-args.ts`, Node's argument
validators `node-validators.ts`, URL/path helpers).

Belongs here: state or a helper two or more builtins, or a builtin and a host, must share, and
whose shape Node does not define. Doesn't: a `node:` module's surface (→ `../builtins`), module
loading and source rewrites (→ `../module-loader`), the IPC transports (→ `../ipc`), the REPL
(→ `../repl`).
