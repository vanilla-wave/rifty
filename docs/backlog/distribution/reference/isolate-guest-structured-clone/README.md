# `structuredClone` + `markAsUncloneable` in the isolate guest: probe (2026-12-10)

Question: which source gives the guest Node v24.16.0's `structuredClone` and the `worker_threads` marks, proven
against live Node (unit `distribution/isolate-guest-structured-clone`, ceiling lifted by the user 2026-12-10).

**Machine:** WSL2, i5-13600KF, 20 threads; Node 24.16.0, isolated-vm 7.0.2, esbuild 0.28.0.

## Files

| file | what |
|---|---|
| `matrix.cjs` | generated cases: value kinds × containers, transfer buffers × lists, argument errors, scenarios (getter order, mutation during the walk, marks, descriptors, `new`) → one CJS program |
| `recorder.cjs` | the result record: kind (brand checks), prototype, own keys + flags + values, identity (`ref`/`same`), buffer bytes/detached/max, view geometry, error name/message/code/own keys, call log |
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

Declared mask in `run.mjs`: a thrown `DOMException`'s own keys (item `isolate-guest-domexception-node-shape`).

## Matrix

RESULTS_MATRIX

## WPT

RESULTS_WPT

## Candidates rejected

- isolated-vm `ExternalCopy` (V8's own serializer): `DataCloneError` thrown as `TypeError`, no Node host
  objects (Blob, File, marks, FileHandle), copies outside the isolate's memory limit, and the guest would need
  the ivm module inside the isolate (`Isolate`/`NativeModule` constructors reachable — amends ADR-0557 §6).
- npm polyfills: scores above; none follows V8's walk order, getters, errors or host objects.
- A host bridge (serialize in the host Node): outside the memory limit, a host function over guest input
  (ADR-0557 §6), and identity/getter order lost across the boundary.

## Not observable from JS (named, pinned)

RESULTS_DIFFS

## Cost

RESULTS_COST
