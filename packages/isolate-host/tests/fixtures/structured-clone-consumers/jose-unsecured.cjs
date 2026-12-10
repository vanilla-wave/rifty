// node jose-unsecured.cjs <out>: jose 6's claims builder (`structuredClone` of the payload in its
// constructor, `lib/jwt_claims_set.js`) without a key: `UnsecuredJWT` encode with registered
// claims, the caller's payload changed after (the builder keeps its own copy), `decode` back.
const fs = require('node:fs');
const { UnsecuredJWT, decodeJwt } = require('jose');
const out = process.argv[2];
const iat = 1782907200;
const claims = { doc: 'report-2026-Q2.pdf', pages: 12, tags: ['q2', 'audit'], meta: { v: 1 } };
const jwt = new UnsecuredJWT(claims)
  .setIssuedAt(iat)
  .setIssuer('probe')
  .setAudience(['a', 'b'])
  .setExpirationTime(iat + 3600)
  .setNotBefore(iat)
  .setSubject('s1')
  .setJti('j1');
claims.meta.v = 2;
claims.tags.push('late');
const token = jwt.encode();
const back = UnsecuredJWT.decode(token, { currentDate: new Date(iat * 1000) });
fs.writeFileSync(out, `${token}\n`);
console.log(
  'wrote',
  out,
  JSON.stringify(back.payload),
  JSON.stringify(decodeJwt(token)) === JSON.stringify(back.payload),
);
