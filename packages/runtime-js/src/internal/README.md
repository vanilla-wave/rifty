# internal — runtime-js plumbing shared across builtins and the module loader

Not exported from the package (`src/index.ts`); each file is imported by several of `../builtins`,
`../module-loader` and the worker entries.

Belongs here: process and Worker startup state (`node-startup-options.ts`, `worker-*.ts`,
`node-process-globals.ts`), handle references and loop keepalive (`event-loop-keepalive.ts`,
`*-reference.ts`, `message-port-ref.ts`), structured-clone admission and IPC framing
(`clone-*.ts`, `node-ipc-*.ts`, `node-received.ts`), Node's argument validators and error shapes
used by more than one builtin (`node-validators.ts`, `abort-error.ts`, `primordial-error.ts`,
`promisify-args.ts`), and path/URL helpers (`posix-file-url.ts`, `url-scheme.ts`,
`create-require-path.ts`, `node-entry-path.ts`).

Doesn't: a builtin module's surface (→ `../builtins`), module resolution or evaluation
(→ `../module-loader`), code used by one module only (keep it beside that module).
