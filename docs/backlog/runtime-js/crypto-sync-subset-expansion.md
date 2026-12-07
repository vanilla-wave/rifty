---
area: runtime-js
status: draft
title: node:crypto beyond the sync-hash subset (ciphers/KDF/sign)
created: 2026-06-11
why: crypto is a deliberate sync subset (sha1/sha256/md5/sha384/sha512 + HMAC + random); auth/JWT/cookie-signing libs need pbkdf2/scrypt/createCipheriv/sign — recorded so the deliberate limit is auditable, with the real cost (SubtleCrypto is async-only) noted
user_story: As a dev running a JWT/auth/session lib in rifty, I want `crypto.pbkdf2`/`scrypt`/`createCipheriv`/`sign` (AES-GCM); currently `node:crypto` is a sync subset (sha1/sha256/md5/sha384/sha512 + HMAC + random) and the rest is absent or loud.
sources: [docs/research/open-webcontainers-alternative-2026-06.md, ADR-0010]
code: [packages/runtime-js/src/builtins/crypto.ts, packages/runtime-js/src/builtins/crypto-sha512.ts]
---

## Context

`crypto.ts` implements a documented sync subset — pure-JS sha1/sha256/md5/sha384/sha512 + HMAC +
`getRandomValues`-backed random — because SubtleCrypto is async-only and Vite (the primary consumer)
needs synchronous hashing. Expanding is NOT a thin SubtleCrypto mapping — the SYNC primitives real
code calls can't be backed by async SubtleCrypto on the calling worker, so it realistically needs
pure-JS implementations (as done for the hashes), with correctness/timing risk. Parked: record the
deferral + its gate; don't build speculatively. Rows: `docs/public/compat/crypto.md`.

Closed 2026-12-07: sha512/sha384 (`crypto-sha512.ts`) under the plain name, and
the shared Hash/Hmac surface (`copy()`, any view, every Buffer encoding, Node's errors) — parity
`cases/crypto/sha512-*`; consumer exceljs 4.4.0 `worksheet.protect` (observed 2026-11-24 in the
isolate-host sandbox: `Hash algorithm 'sha512' not supported!`) writes Node's protection
(`library-exceljs.test.ts`).

What remains:

- Absent (`typeof` `undefined`, a call `TypeError: … is not a function`, not loud): pbkdf2/scrypt/hkdf,
  `createCipheriv`/`Decipheriv`, sign/verify, `generateKeyPair`, `createSecretKey`/`KeyObject`, DH/ECDH
  (note below).
- Loud `NotImplementedError`: sha224, sha512-224/256, sha3-*, shake*, ripemd160, blake2*, sm3,
  md5-sha1; the OpenSSL aliases of every algorithm (`SHA-512`, `sha2-256`, `RSA-SHA256`, OIDs, …;
  Node resolves them);
  `createHmac` over a `CryptoKey`; `crypto.hash`'s third argument other than a Buffer encoding or
  `'buffer'` (an options object, `''`, `'Buffer'`, unknown, non-string).
- Divergent: `createHash` ignores `options` (`outputLength` ≠ digest size: Node throws); `createHmac`
  ignores `options.encoding` (utf8); `getHashes()` lists the five only; a `SharedArrayBuffer` HMAC key throws `ERR_INVALID_ARG_TYPE`; a name Node rejects throws
  `NotImplementedError`, not Node's `Digest method not supported`.

## Options or Next

- Gate: a verified consumer needing sync ciphers/KDF/sign (a JWT/auth library in a target project).
- Then: pure-JS sync primitives where SubtleCrypto can't be used sync; map async-tolerant paths onto
  SubtleCrypto; keep unmapped algorithms loud.

## Reversibility

REVERSIBLE — additive builtins behind a verified-need gate. Recorded here.

2026-11-17 (REV-12, PR #400 alias sweep, Node v24.16.0 parity runner): the
Diffie-Hellman/ECDH family is not loud — `typeof` of
`require('node:crypto').createDiffieHellman`, `getDiffieHellman`,
`createDiffieHellmanGroup`, `createECDH`, `DiffieHellman` is `function`
in Node, `undefined` in rifty.
