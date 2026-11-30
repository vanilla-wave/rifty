# Host function probes — call shapes, values, rerun, fetch's surface (FIT input)

Input for `epics/isolate-host-guest-calls-host-functions` (FIT 2026-11-29). Disposable probes;
no product code. Linux x64 (WSL2, 20 CPUs, load ~3), Node v24.16.0, isolated-vm 7.0.2, main @
`7dca73539`; `main-today`, `webfetch` (both the same output) and `rerun` (the same outcome) rerun 2026-11-30 on the merge of main `56370d4d1`.

```sh
pnpm install && pnpm --filter @riftydev/isolate-host build
node --no-node-snapshot ivm-shapes.mjs "$PWD/packages/isolate-host"     # raw isolated-vm, no rifty
node rerun.mjs      "$PWD/packages/isolate-host/dist/index.js"          # public API, SIGKILLs its own workers
node webfetch.mjs   "$PWD/packages/isolate-host/dist/index.js"
node main-today.mjs "$PWD/packages/isolate-host/dist/index.js"
node --no-node-snapshot call-cost.mjs     "$PWD/packages/isolate-host"  # research.md, main @ e4e5feaa9
node --no-node-snapshot sync-in-async.mjs "$PWD/packages/isolate-host"  # research.md
```

Raw output: `*.out.txt` beside each script.

## What they establish

- **Shapes (`ivm-shapes`, raw isolated-vm — not rifty's worker).**
  - A1 a promise from an async host function reaches the guest through a guest-side `Reference.apply(…, { result: { promise: true, copy: true } })`; `Callback({ async: true })` over an async function refuses (`#<Promise> could not be cloned`).
  - A4 a blocking form exists: guest `Reference.applySyncPromise` waits for the host promise (200 ms) — a host timer due at 20 ms reached the guest only after the call returned: the guest's whole loop is frozen for the call.
  - A5 `dispose()` while the guest is blocked rejects at once (`Isolate was disposed during execution`, 102 ms), the process stays usable. A6 the same with a pending promise call: `Promise was abandoned`; the host settling afterwards is harmless.
  - A7 blocked time is wall time, not isolate CPU (300 ms wall, 1.2 ms CPU): rifty's deadline is a wall-clock timer, so it counts.
- **Values (A2, isolated-vm's own copy).** Structured-clone-like: `Date`, `Map`, `Error`, `BigInt`, cycles cross; a function, `Proxy`, `Symbol` refuse. A guest getter ran during the copy inside the host call. A3: a host rejection reaches the guest with its message, without its `code`, with the host's file path in `stack`; isolated-vm also left the host-side promise unhandled (`HOST unhandledRejection`).
- **Rerun (`rerun`, public API).** SIGKILL of the worker 0.7 s into a 1.5 s run: `runCode` resolves exit 0 with ONE «attempt started» line, stamped after the kill — the call ran again from its first line, the first attempt's output gone. `exec` the same: `log.txt` holds only the rerun's line. A host function called by the first attempt would be called again, and nothing in the result says so (ADR-0563 §6: «Its input is bytes, so §6's rerun stays idempotent»).
- **fetch's surface (`webfetch`; `fetch` itself and pptxgenjs by reading the code).** `fetch` and `new Response`/`Request`/`Headers`/`ReadableStream` are each `NotImplementedError('isolate-host.<name>')` today. pptxgenjs 4.0.1 loads a URL image with `https.get` (`dist/pptxgen.cjs.js` :4845, :4894), not `fetch`.
- **Main today (`main-today`).** `exec('main.js', { hostFunctions })` rejects `ERR_INVALID_ARG_VALUE` («The option 'hostFunctions' is not an option of exec»); `runCode` ignores the option; no module a guest could `require` (`rifty:host`, `node:rifty`, `@riftydev/host`: `MODULE_NOT_FOUND`); the consumer function is called 0 times (the printed `__rifty` global is runtime-js's realm table, no host function). The guest bridge is rifty's fixed set (`HostFunctions`, `packages/isolate-guest/src/contract.ts`); the worker → consumer frames carry no call (`KIND` 1–8, `packages/isolate-host/src/protocol.ts`).

- **Call cost (`call-cost`, research.md; raw isolated-vm + a probe wire shaped like `protocol.ts`, worker process ↔ consumer).** 3 runs, load ~10/20 CPUs, not under `/tmp/rifty-heavy.lock`, worker and consumer idle (beside template runs a call queues behind their states: PR #500); raw output taken before the script's lint-only edits. Small call round trip p50 0.37–0.62 ms (one process, isolated-vm only: 0.20–0.34 ms), p99 0.91–1.87 ms; 1000 concurrent 5.4–8.6 k/s. Bytes guest → host 16 MiB 94–356 ms, 64 MiB 394–1150 ms; host → guest binary 16 MiB 67–99 ms, 64 MiB 508–1885 ms; host → guest base64 inside a JSON line (today's request format) 64 MiB 1514–8743 ms, 1 MiB 17–24 ms vs 4–7 ms. Blocking (`applySyncPromise`) costs as the promise call; one neighbour isolate in the same worker keeps running (max eval 3.5–20 ms while A alone is blocked 500 ms; several blocked at once: not probed). The probe's first frame reader concatenated per chunk (quadratic: 64 MiB 29 s); fixed to doubling as `FrameReader`.
- **Blocking from anywhere (`sync-in-async`).** `applySyncPromise` works at top level, after an `await`, in a `then` callback and in a host-driven callback (rifty's timer shape); a host error arrives as A3 (message, no `code`, host path in `stack`).

Architecture fact the shapes sit under: the guest runs in a worker process, the consumer's
function in the consumer process (ADR-0557 §6, ADR-0563). Any call is a frame worker → consumer
and a line back; values cross as bytes, so isolated-vm's copy rules (A2) are not what the
consumer sees — the wire's codec is.
