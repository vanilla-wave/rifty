# Evidence: typed-array index keys in `util.inspect`

## No JS route to `skip_indices` (2026-12-01)

```sh
git clone --depth 1 --filter=blob:none --sparse -b v24.16.0 https://github.com/nodejs/node.git   # c7d1015
git clone --depth 1 --filter=blob:none --sparse -b 10.8-lkgr https://github.com/v8/v8.git        # 0767189 (Chromium 108)
git clone --depth 1 --filter=blob:none --sparse -b 14.8-lkgr https://github.com/v8/v8.git        # 4ea375d (Chromium 148)
# sparse-checkout set --no-cone /deps/v8/src /deps/v8/include /src   (v8/v8: /src /include)
grep -rn "skip_indices\|kSkipIndices" deps/v8/src deps/v8/include src | grep -v "objects/keys\.\(cc\|h\)"
grep -n "SKIP_STRINGS || skip" deps/v8/src/objects/keys.cc
```

Setters outside `objects/keys.{cc,h}`, the same in the three trees: `api/api.cc` (the embedder's
`Object::GetPropertyNames`) and `debug/debug-property-iterator.cc`, `debug/debug-interface.*` (the inspector).
Node's callers: `src/node_util.cc` (`getOwnNonIndexProperties`), `src/node_contextify.cc`. `keys.cc`
`CollectOwnElementIndices`: `if (filter_ & SKIP_STRINGS || skip_indices_) return`.

## Enumerators

`probe.mjs` → `probe-output.txt` (Node 24.16.0, isolate, Chromium 148 and 108, Firefox 150).
Full guest (`runCode`, 256 MiB), where the runtime's heap counts too: `Object.keys` 7 MiB 1491 ms, 8 MiB
memory; `Object.values` 16 / 32 MiB 122 / 251 ms, 64 MiB memory (a bare isolate: 639 ms); symbols 0 ms at
128 MiB. PR #515's reviewer: `keys` 2^22 lives, 2^23 dies; `values` 2^24 lives, 2^26 dies; symbols free at 2^27.

## Before #515: `emit('error', { code: 1, body: Buffer.alloc(N) })`, no listener, isolate

Characters of the message and ms (2026-11-30; main `4f5ef7884`, PR #482 `5325d18c9`, author / review):

| N | main before #482 | #482 |
|---|---|---|
| 1 MiB | 40, 0 / 1 | 219, 95 / 114 |
| 2 MiB | 40, 0 | 219, 297 |
| 4 MiB | 40, 0 / 0 | 219, 706 / 711 |
| 6, 7 MiB | 40, 0–1 | 1113, 1777 ms |
| 8 MiB | 40, 0 | `termination: memory` |
| 16 MiB | 40, 1 | `termination: memory` |
