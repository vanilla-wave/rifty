/**
 * SHA-512 / SHA-384 (FIPS 180-4) sync core for `crypto.ts`: same shape as its
 * Sha256. 64-bit words as hi/lo int32 pairs (BigInt is far slower per round);
 * constants written as the spec's 64-bit hex words.
 */
const hex64 = (words: string): Int32Array =>
  Int32Array.from(
    words
      .trim()
      .split(/\s+/)
      .flatMap((w) => [
        Number.parseInt(w.slice(0, 8), 16) | 0,
        Number.parseInt(w.slice(8), 16) | 0,
      ]),
  );

let cachedTables: {
  readonly K: Int32Array;
  readonly IV512: Int32Array;
  readonly IV384: Int32Array;
} | null = null;
function sha512Tables() {
  if (cachedTables !== null) return cachedTables;
  cachedTables = {
    K: hex64(`
  428a2f98d728ae22 7137449123ef65cd b5c0fbcfec4d3b2f e9b5dba58189dbbc 3956c25bf348b538
  59f111f1b605d019 923f82a4af194f9b ab1c5ed5da6d8118 d807aa98a3030242 12835b0145706fbe
  243185be4ee4b28c 550c7dc3d5ffb4e2 72be5d74f27b896f 80deb1fe3b1696b1 9bdc06a725c71235
  c19bf174cf692694 e49b69c19ef14ad2 efbe4786384f25e3 0fc19dc68b8cd5b5 240ca1cc77ac9c65
  2de92c6f592b0275 4a7484aa6ea6e483 5cb0a9dcbd41fbd4 76f988da831153b5 983e5152ee66dfab
  a831c66d2db43210 b00327c898fb213f bf597fc7beef0ee4 c6e00bf33da88fc2 d5a79147930aa725
  06ca6351e003826f 142929670a0e6e70 27b70a8546d22ffc 2e1b21385c26c926 4d2c6dfc5ac42aed
  53380d139d95b3df 650a73548baf63de 766a0abb3c77b2a8 81c2c92e47edaee6 92722c851482353b
  a2bfe8a14cf10364 a81a664bbc423001 c24b8b70d0f89791 c76c51a30654be30 d192e819d6ef5218
  d69906245565a910 f40e35855771202a 106aa07032bbd1b8 19a4c116b8d2d0c8 1e376c085141ab53
  2748774cdf8eeb99 34b0bcb5e19b48a8 391c0cb3c5c95a63 4ed8aa4ae3418acb 5b9cca4f7763e373
  682e6ff3d6b2b8a3 748f82ee5defb2fc 78a5636f43172f60 84c87814a1f0ab72 8cc702081a6439ec
  90befffa23631e28 a4506cebde82bde9 bef9a3f7b2c67915 c67178f2e372532b ca273eceea26619c
  d186b8c721c0c207 eada7dd6cde0eb1e f57d4f7fee6ed178 06f067aa72176fba 0a637dc5a2c898a6
  113f9804bef90dae 1b710b35131c471b 28db77f523047d84 32caab7b40c72493 3c9ebe0a15c9bebc
  431d67c49c100d4c 4cc5d4becb3e42b6 597f299cfc657e2a 5fcb6fab3ad6faec 6c44198c4a475817
`),
    IV512: hex64(`
  6a09e667f3bcc908 bb67ae8584caa73b 3c6ef372fe94f82b a54ff53a5f1d36f1
  510e527fade682d1 9b05688c2b3e6c1f 1f83d9abfb41bd6b 5be0cd19137e2179
`),
    IV384: hex64(`
  cbbb9d5dc1059ed8 629a292a367cd507 9159015a3070dd17 152fecd8f70e5939
  67332667ffc00b31 8eb44a8768581511 db0c2e0d64f98fa7 47b5481dbefa4fa4
`),
  };
  return cachedTables;
}
const CARRY = 0x100000000;
/** Message schedule scratch (sync, never re-entered). */
const W = new Int32Array(160);

export class Sha512 {
  private h: Int32Array;
  private buf = new Uint8Array(128);
  private bufLen = 0;
  private totalLen = 0;

  /** `size` 64 = SHA-512, 48 = SHA-384 (other IV, truncated output). */
  constructor(private readonly size: 64 | 48) {
    const tables = sha512Tables();
    this.h = (size === 64 ? tables.IV512 : tables.IV384).slice();
  }

  update(bytes: Uint8Array): void {
    let i = 0;
    while (i < bytes.length) {
      const take = Math.min(128 - this.bufLen, bytes.length - i);
      this.buf.set(bytes.subarray(i, i + take), this.bufLen);
      this.bufLen += take;
      i += take;
      this.totalLen += take;
      if (this.bufLen === 128) {
        this.processBlock(this.buf);
        this.bufLen = 0;
      }
    }
  }

  digest(): Uint8Array {
    const bitLen = this.totalLen * 8;
    this.buf[this.bufLen++] = 0x80;
    if (this.bufLen > 112) {
      this.buf.fill(0, this.bufLen);
      this.processBlock(this.buf);
      this.bufLen = 0;
    }
    this.buf.fill(0, this.bufLen, 120);
    // 128-bit big-endian bit length; the top 64 bits stay 0 below 2^53 bytes.
    const view = new DataView(this.buf.buffer, this.buf.byteOffset, 128);
    view.setUint32(120, Math.floor(bitLen / CARRY), false);
    view.setUint32(124, bitLen >>> 0, false);
    this.processBlock(this.buf);
    const out = new Uint8Array(this.size);
    const outView = new DataView(out.buffer);
    for (let j = 0; j < this.size / 4; j++) outView.setInt32(j * 4, this.h[j]!, false);
    return out;
  }

  private processBlock(block: Uint8Array): void {
    const w = W;
    const view = new DataView(block.buffer, block.byteOffset, 128);
    for (let i = 0; i < 32; i++) w[i] = view.getInt32(i * 4, false);
    for (let i = 32; i < 160; i += 2) {
      // σ0(W[t-15]) = ROTR1 ^ ROTR8 ^ SHR7; σ1(W[t-2]) = ROTR19 ^ ROTR61 ^ SHR6
      let xh = w[i - 30]!;
      let xl = w[i - 29]!;
      const s0h = ((xh >>> 1) | (xl << 31)) ^ ((xh >>> 8) | (xl << 24)) ^ (xh >>> 7);
      const s0l = ((xl >>> 1) | (xh << 31)) ^ ((xl >>> 8) | (xh << 24)) ^ ((xl >>> 7) | (xh << 25));
      xh = w[i - 4]!;
      xl = w[i - 3]!;
      const s1h = ((xh >>> 19) | (xl << 13)) ^ ((xl >>> 29) | (xh << 3)) ^ (xh >>> 6);
      const s1l =
        ((xl >>> 19) | (xh << 13)) ^ ((xh >>> 29) | (xl << 3)) ^ ((xl >>> 6) | (xh << 26));
      const lo = (s1l >>> 0) + (w[i - 13]! >>> 0) + (s0l >>> 0) + (w[i - 31]! >>> 0);
      w[i + 1] = lo;
      w[i] = s1h + w[i - 14]! + s0h + w[i - 32]! + ((lo / CARRY) | 0);
    }
    const h = this.h;
    let [ah, al, bh, bl, ch, cl, dh, dl] = [h[0]!, h[1]!, h[2]!, h[3]!, h[4]!, h[5]!, h[6]!, h[7]!];
    let [eh, el, fh, fl, gh, gl, hh, hl] = [
      h[8]!,
      h[9]!,
      h[10]!,
      h[11]!,
      h[12]!,
      h[13]!,
      h[14]!,
      h[15]!,
    ];
    const K = sha512Tables().K;
    for (let i = 0; i < 160; i += 2) {
      // Σ1(e) = ROTR14 ^ ROTR18 ^ ROTR41; Σ0(a) = ROTR28 ^ ROTR34 ^ ROTR39
      const S1h =
        ((eh >>> 14) | (el << 18)) ^ ((eh >>> 18) | (el << 14)) ^ ((el >>> 9) | (eh << 23));
      const S1l =
        ((el >>> 14) | (eh << 18)) ^ ((el >>> 18) | (eh << 14)) ^ ((eh >>> 9) | (el << 23));
      const t1l =
        (hl >>> 0) +
        (S1l >>> 0) +
        (((el & fl) ^ (~el & gl)) >>> 0) +
        (K[i + 1]! >>> 0) +
        (w[i + 1]! >>> 0);
      const t1h = hh + S1h + ((eh & fh) ^ (~eh & gh)) + K[i]! + w[i]! + ((t1l / CARRY) | 0);
      const S0h = ((ah >>> 28) | (al << 4)) ^ ((al >>> 2) | (ah << 30)) ^ ((al >>> 7) | (ah << 25));
      const S0l = ((al >>> 28) | (ah << 4)) ^ ((ah >>> 2) | (al << 30)) ^ ((ah >>> 7) | (al << 25));
      const t2l = (S0l >>> 0) + (((al & bl) ^ (al & cl) ^ (bl & cl)) >>> 0);
      const t2h = S0h + ((ah & bh) ^ (ah & ch) ^ (bh & ch)) + ((t2l / CARRY) | 0);
      hh = gh;
      hl = gl;
      gh = fh;
      gl = fl;
      fh = eh;
      fl = el;
      const nel = (dl >>> 0) + (t1l >>> 0);
      eh = (dh + t1h + ((nel / CARRY) | 0)) | 0;
      el = nel | 0;
      dh = ch;
      dl = cl;
      ch = bh;
      cl = bl;
      bh = ah;
      bl = al;
      const nal = (t1l >>> 0) + (t2l >>> 0);
      ah = (t1h + t2h + ((nal / CARRY) | 0)) | 0;
      al = nal | 0;
    }
    const add = (j: number, xh: number, xl: number): void => {
      const lo = (h[j + 1]! >>> 0) + (xl >>> 0);
      h[j + 1] = lo;
      h[j] = h[j]! + xh + ((lo / CARRY) | 0);
    };
    add(0, ah, al);
    add(2, bh, bl);
    add(4, ch, cl);
    add(6, dh, dl);
    add(8, eh, el);
    add(10, fh, fl);
    add(12, gh, gl);
    add(14, hh, hl);
  }
}
