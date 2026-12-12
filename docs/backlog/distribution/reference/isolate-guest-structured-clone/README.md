# `structuredClone` + `markAsUncloneable` in the isolate guest: probe (2026-12-10)

Question: which source gives the guest Node v24.16.0's `structuredClone` and the `worker_threads` marks, proven
against live Node (unit done: ADR-0598; ceiling lifted by the user 2026-12-10).

**Machine:** WSL2, i5-13600KF, 20 threads; Node 24.16.0, isolated-vm 7.0.2, esbuild 0.28.0.

## Files

| file | what |
|---|---|
| `packages/isolate-host/tests/fixtures/structured-clone/matrix.cjs` | generated cases: value kinds × containers, transfer buffers × lists, argument errors, scenarios (getter order, mutation during the walk, marks, descriptors, `new`) → one CJS program |
| `…/fixtures/structured-clone/recorder.cjs` | the result record: kind (brand checks), prototype, own keys + flags + values, identity (`ref`/`same`), buffer bytes/detached/max, view geometry, error name/message/code/own keys, call log |
| `run.mjs` | the program in live Node N times (stability; `--busy` beside a busy loop) and in a sandbox `exec` with a candidate's prelude; per-row diff |
| `run-wpt.mjs` | the vendored WPT files (`tests/wpt/fixtures/html/…`) through `tests/wpt/harness.ts`, Node vs guest with the candidate installed as the global |
| `cost.mjs` | clone throughput 1 / 16 MiB (bytes, object graph) guest vs Node; warm `runCode('1')` with / without the prelude |
| `candidates/v8-port.cjs` | candidate A: V8 13.6 `ValueSerializer` order + `Message::Serialize`/`Deserialize` + `js_transferable.js`'s wrapper as JS over a record tree |
| `candidates/npm-entries.cjs` | core-js-pure 3.51.0, @ungap/structured-clone 1.4.0, realistic-structured-clone 3.0.0 (`deps/`, `npm ci --registry=https://registry.npmjs.org/`) |

```sh
export PATH=/home/user/.local/node/node-v24.16.0-linux-x64/bin:$PATH   # isolate-host built
flock /tmp/rifty-heavy.lock node run.mjs --candidate v8-port --node-runs 20 [--busy] [--only value/blob] [--show 20]
flock /tmp/rifty-heavy.lock node run-wpt.mjs --candidate v8-port --show 30
flock /tmp/rifty-heavy.lock node cost.mjs --candidate v8-port
```

Declared mask in `run.mjs` (historical non-native candidates only; `--candidate native` compares complete unmasked records): a thrown `DOMException`'s own keys.

## Matrix

Rows differing from live Node (2140 rows then; Node stable over 20 plain + 20 busy runs, 0 unstable rows):

| candidate | differ | min+gz |
|---|---|---|
| core-js-pure 3.51.0 | 1604 | 17.3 KB |
| @ungap/structured-clone 1.4.0 | 2136 | 1.7 KB |
| realistic-structured-clone 3.0.0 | 1627 (guest killed before the end) | 16.1 KB |
| **v8-port (A)** | **268 → 247** after the probe fixes | 5.9 KB |

The product (A as `packages/isolate-guest/src/guest/structured-clone/`, 3164 rows): 218 differ (0 masked), all in the
13 declared classes of ADR-0598 §6 (`structured-clone-matrix.test.ts`).

## Stack-depth characterization (2026-12-12)

Measured on live Node v24.16.0 vs the built isolate guest (`exec` and `runCode`, linux-x64, fresh top-level calls; exact cutoff is stack-frame- and JIT-warmup-sensitive; no hardcoded cutoff, owner: `compat/isolate-host.md` row `JS call stack depth` / `backlog/distribution/isolate-host-guest-stack-depth-not-nodes`):

- Nested arrays `[x]`: Node overflows with `RangeError: Maximum call stack size exceeded` at depth **3,292** (`3,291` OK); fresh guest calls succeed past **18,000** and throw `RangeError` before **25,000** (warmed calls reach ~38k).
- Nested plain objects `{ a: x }`: Node overflows at depth **1,646** (`1,645` OK); fresh guest calls succeed past **5,000** before overflowing deeper (or hitting the default 30 s `timeoutMs` under repeated binary search due to per-object brand checks — `distribution/isolate-guest-structured-clone-speed`).

## WPT

`structured-clone.any.js` (107 subtests) differing from Node: core-js 8, ungap 107, realistic 25, A 7 (6 Blob
read-backs through `Response`, `MessagePort`). `no-coop-coep`: 2 differ by the channel gap met first;
`messagechannel.any.js`: every subtest needs `MessageChannel`.

## Candidates rejected

- isolated-vm `ExternalCopy` (V8's own serializer): `DataCloneError` thrown as `TypeError`, no Node host
  objects (Blob, File, marks, FileHandle), copies outside the isolate's memory limit, and the guest would need
  the ivm module inside the isolate (`Isolate`/`NativeModule` constructors reachable — amends ADR-0557 §6).
- npm polyfills: scores above; none follows V8's walk order, getters, errors or host objects.
- A host bridge (serialize in the host Node): outside the memory limit, a host function over guest input
  (ADR-0557 §6), and identity/getter order lost across the boundary.

## Not observable from JS (named, pinned)

ADR-0598 §6: each declared class, its row count and owner.

## Cost

See ADR-0598 §Cost (the product, measured 2026-12-10).
