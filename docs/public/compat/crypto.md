# Compatibility matrix — `node:crypto`

One module on every host (Workbench, SDK, isolate host, the parity runner): `packages/runtime-js/src/builtins/crypto.ts`. A deliberate sync subset: pure-JS hash cores (Web Crypto is async-only) and random sources over the platform `getRandomValues`. Owner of the gaps: `docs/backlog/runtime-js/crypto-sync-subset-expansion.md`.

Legend: ✅ implemented and tested · ⚠️ partial / known caveat / exact-version ceiling · ❌ not implemented (throws `NotImplementedError` or `UNSUPPORTED_PROTOCOL`).

| Feature | Status | Notes |
|---|---|---|
| `createHash`/`createHmac`/`crypto.hash` with `sha1`, `sha256`, `md5`, `sha384`, `sha512` | ✅ | Digests = Node v24.16.0 (parity `cases/crypto/sha512-digests`, `sha512-hmac`, `hash-oneshot`; isolate `crypto-sha512.test.ts`): block and length-field boundaries, 1M bytes, chunk splits, views with `byteOffset`, HMAC keys shorter/equal/longer than the block. Inputs of 2^32 bits and more (512 MiB) not run. exceljs `worksheet.protect` (100000 sha512 spins) in the isolate: about 0.8 s, Node 0.2 s (2026-12-07, linux-x64, approximate) |
| Algorithm names | ⚠️ | Case-insensitive, cut at NUL, trailing spaces ignored, as Node. sha384/sha512: every OpenSSL spelling Node resolves (`SHA-512`, `sha2-512`, `RSA-SHA512`, `sha512WithRSAEncryption`, OID `2.16.840.1.101.3.4.2.3`; `cases/crypto/sha512-hash-api`). sha1/sha256/md5: the plain name only; `sha-256`, `RSA-SHA256`, `sha2-256`, … throw `NotImplementedError` (Node: the hash). A name Node rejects throws `NotImplementedError` (Node: `Digest method not supported` / `ERR_CRYPTO_INVALID_DIGEST`) |
| `Hash`/`Hmac` surface: `update(string, encoding)` / any `ArrayBufferView`, `digest(encoding)` (every Buffer encoding; none or unknown = the bytes), `Hash#copy()`, errors after `digest()`, a second `Hmac#digest()` (empty), data/key type errors, odd-length hex | ✅ | `cases/crypto/sha512-hash-api` (every algorithm of the subset) |
| HMAC key | ⚠️ | string, any view, `ArrayBuffer` ✅; `CryptoKey` throws `NotImplementedError`; `KeyObject` (`createSecretKey`) absent; `createHmac`'s `options.encoding` for a string key ignored (utf8) |
| `createHash(alg, options)` | ⚠️ | `options` ignored: `outputLength` other than the digest size gives the full digest (Node: throws for a non-XOF hash) |
| `Hash`/`Hmac` as streams (`write`/`end`/`pipe`, `pipeline`) | ❌ | Plain classes, not `Transform`: `backlog/runtime-js/crypto-hash-not-transform` |
| `sha224`, `sha512-224`, `sha512-256`, `sha3-*`, `shake*`, `ripemd160`, `blake2*`, `sm3`, `md5-sha1` | ❌ | `NotImplementedError('crypto.createHash(…)')` / `createHmac` / `crypto.hash` (`crypto.test.ts`) |
| `getHashes()` | ⚠️ | The five implemented names (Node: its OpenSSL list) |
| `pbkdf2`, `scrypt`, `hkdf`, `createCipheriv`/`Decipheriv`, `sign`/`verify`, `generateKeyPair`, `createSecretKey`, DH/ECDH | ❌ | Absent: `typeof` is `undefined`, a call is `TypeError: … is not a function` (not a `NotImplementedError`) |
| `randomBytes`, `randomFill(Sync)`, `randomInt`, `randomUUID`, `getRandomValues` | ✅ | `cases/crypto/random-*` |
