// node jose.cjs <out>: README way — a signed document manifest: `new SignJWT(claims)` HS256 with a
// fixed `iat`, RS256 with `importPKCS8` of a PEM key, `jwtVerify` both; `CompactSign` of a file's
// bytes; `calculateJwkThumbprint`. jose 6 is ES-module-only on WebCrypto, here by `require`.
// probe-pkg: jose
// probe-ext: txt
const fs = require('node:fs');
const {
  SignJWT,
  jwtVerify,
  importPKCS8,
  exportJWK,
  CompactSign,
  compactVerify,
  calculateJwkThumbprint,
  createLocalJWKSet,
} = require('jose');
const out = process.argv[2];
(async () => {
  const secret = new TextEncoder().encode('a-32-byte-long-secret-for-hs256!');
  const iat = 1782907200; // 2026-07-01T12:00:00Z
  const claims = { doc: 'report-2026-Q2.pdf', sha256: 'deadbeef', pages: 12 };
  const hs = await new SignJWT(claims)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt(iat)
    .setIssuer('probe')
    .setExpirationTime(iat + 3600)
    .sign(secret);
  const key = await importPKCS8(fs.readFileSync('fixtures/key.pem', 'utf8'), 'RS256', {
    extractable: true,
  });
  const rs = await new SignJWT(claims)
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .setIssuedAt(iat)
    .sign(key);
  const jwk = await exportJWK(key);
  const pub = { kty: jwk.kty, n: jwk.n, e: jwk.e, kid: 'k1', alg: 'RS256' };
  const v1 = await jwtVerify(hs, secret, { currentDate: new Date(iat * 1000 + 1000) });
  const v2 = await jwtVerify(rs, createLocalJWKSet({ keys: [pub] }), {
    currentDate: new Date(iat * 1000),
  });
  const jws = await new CompactSign(fs.readFileSync('fixtures/data.csv'))
    .setProtectedHeader({ alg: 'HS256' })
    .sign(secret);
  const back = await compactVerify(jws, secret);
  fs.writeFileSync(out, `${hs}\n${rs}\n${jws}\n`);
  console.log(
    'wrote',
    out,
    v1.payload.doc,
    v2.protectedHeader.kid,
    back.payload.length,
    (await calculateJwkThumbprint(pub)).length,
  );
})();
