// node past-jose.cjs <out>: diagnostic, not a route of the table — `jose.cjs`'s calls with
// `structuredClone` (its first guest stop) supplied by the program as a JSON round trip, to see
// what jose reaches next (WebCrypto: `crypto.subtle.importKey`/`sign`).
// probe-pkg: jose
// probe-ext: txt
const fs = require('node:fs');
globalThis.structuredClone = (v) => JSON.parse(JSON.stringify(v));
const { SignJWT, jwtVerify } = require('jose');
const out = process.argv[2];
(async () => {
  const secret = new TextEncoder().encode('a-32-byte-long-secret-for-hs256!');
  const jwt = await new SignJWT({ doc: 'report.pdf' })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt(1782907200)
    .sign(secret);
  const { payload } = await jwtVerify(jwt, secret, { currentDate: new Date(1782907200000) });
  fs.writeFileSync(out, `${jwt}\n`);
  console.log('wrote', out, payload.doc);
})();
