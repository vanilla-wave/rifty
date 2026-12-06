// Shared by the programs: frozen clock, digests, an error's observable shape, deterministic inputs.
const { createHash } = require('node:crypto');

const T0 = 1_700_000_000_000;
const RealDate = Date;
global.Date = class extends RealDate {
  constructor(...a) {
    super(...(a.length ? a : [T0]));
  }
  static now() {
    return T0;
  }
};
const sha = (b) => `${b.length}:${createHash('sha256').update(b).digest('hex').slice(0, 16)}`;
const err = (e) =>
  e instanceof Error
    ? `${e.name} ${e.code} ${e.errno} ${JSON.stringify(e.message)}`
    : `non-error ${typeof e}`;
/** Compressible text: lines of words and numbers, written into one buffer. */
function text(bytes) {
  const words = ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'zeta', 'eta', 'theta'];
  const b = Buffer.alloc(bytes);
  for (let i = 0, n = 0; n < bytes; i++)
    n += b.write(
      `${i} ${words[i % 8]} ${words[(i * 7) % 8]} ${(i * 2654435761) % 1000003}\n`,
      n,
      'latin1',
    );
  return b;
}
/** Incompressible bytes: a 32-bit LCG. */
function noise(bytes) {
  const b = Buffer.alloc(bytes);
  let x = 12345;
  for (let i = 0; i < bytes; i++) {
    x = (Math.imul(x, 1103515245) + 12345) >>> 0;
    b[i] = x >>> 24;
  }
  return b;
}
module.exports = { sha, err, text, noise };
