// node jose-esm.mjs <out>: jose as an ES module — HS256 `SignJWT` with a fixed `iat`, `jwtVerify`.
// probe-pkg: jose
// probe-ext: txt
import { writeFileSync } from 'node:fs';
import { SignJWT, jwtVerify } from 'jose';
const out = process.argv[2];
const secret = new TextEncoder().encode('a-32-byte-long-secret-for-hs256!');
const jwt = await new SignJWT({ doc: 'report.pdf' })
  .setProtectedHeader({ alg: 'HS256' })
  .setIssuedAt(1782907200)
  .sign(secret);
const { payload } = await jwtVerify(jwt, secret, { currentDate: new Date(1782907200000) });
writeFileSync(out, `${jwt}\n`);
console.log('wrote', out, payload.doc);
