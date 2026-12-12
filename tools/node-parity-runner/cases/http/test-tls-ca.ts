/**
 * A throwaway CA and a server certificate it signs, made at test time with
 * `node:crypto` (ECDSA P-256, SHA-256; DER encoded here): offline TLS rows need a
 * trusted chain without an external host or an `openssl` binary.
 */
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { isIP } from 'node:net';

export interface Issued {
  readonly certPem: string;
  readonly keyPem: string;
}

interface Signer {
  readonly name: string;
  readonly key: ReturnType<typeof generateKeyPairSync>['privateKey'];
}

function len(n: number): Buffer {
  if (n < 0x80) return Buffer.from([n]);
  const bytes: number[] = [];
  for (let v = n; v > 0; v >>= 8) bytes.unshift(v & 0xff);
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}
const tlv = (tag: number, ...parts: Buffer[]): Buffer => {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from([tag]), len(body.length), body]);
};
const seq = (...parts: Buffer[]): Buffer => tlv(0x30, ...parts);
function oid(dotted: string): Buffer {
  const [a = 0, b = 0, ...rest] = dotted.split('.').map(Number);
  const out = [40 * a + b];
  for (const n of rest) {
    const chunk = [n & 0x7f];
    for (let v = n >> 7; v > 0; v >>= 7) chunk.unshift(0x80 | (v & 0x7f));
    out.push(...chunk);
  }
  return tlv(0x06, Buffer.from(out));
}
const name = (cn: string): Buffer =>
  seq(tlv(0x31, seq(oid('2.5.4.3'), tlv(0x0c, Buffer.from(cn)))));
const utc = (d: Date): Buffer =>
  tlv(0x17, Buffer.from(`${d.toISOString().slice(2, 19).replace(/[-:T]/g, '')}Z`));
const ext = (id: string, critical: boolean, value: Buffer): Buffer =>
  seq(oid(id), ...(critical ? [tlv(0x01, Buffer.from([0xff]))] : []), tlv(0x04, value));
const ECDSA_SHA256 = seq(oid('1.2.840.10045.4.3.2'));

function pem(label: string, der: Buffer): string {
  const b64 = der.toString('base64').replace(/.{64}/g, '$&\n');
  return `-----BEGIN ${label}-----\n${b64}${b64.endsWith('\n') ? '' : '\n'}-----END ${label}-----\n`;
}

function issue(
  subject: string,
  signer: Signer | null,
  extensions: Buffer[],
): { issued: Issued; signer: Signer } {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const now = Date.now();
  const tbs = seq(
    tlv(0xa0, tlv(0x02, Buffer.from([2]))),
    tlv(0x02, Buffer.concat([Buffer.from([0x01]), randomBytes(8)])),
    ECDSA_SHA256,
    name(signer?.name ?? subject),
    seq(utc(new Date(now - 3_600_000)), utc(new Date(now + 86_400_000))),
    name(subject),
    publicKey.export({ type: 'spki', format: 'der' }),
    tlv(0xa3, seq(...extensions)),
  );
  const signature = sign('sha256', tbs, signer?.key ?? privateKey);
  const der = seq(tbs, ECDSA_SHA256, tlv(0x03, Buffer.from([0]), signature));
  return {
    issued: {
      certPem: pem('CERTIFICATE', der),
      keyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
    },
    signer: { name: subject, key: privateKey },
  };
}

/** A CA certificate; `leaf(dns)` issues a server certificate for those names (DNS or IP). */
export function makeCa(cn: string): Issued & { leaf(names: readonly string[]): Issued } {
  const ca = issue(cn, null, [
    ext('2.5.29.19', true, seq(tlv(0x01, Buffer.from([0xff])))),
    ext('2.5.29.15', true, tlv(0x03, Buffer.from([0x01, 0x06]))),
  ]);
  return {
    ...ca.issued,
    leaf(names) {
      const san = names.map((n) =>
        isIP(n) ? tlv(0x87, Buffer.from(n.split('.').map(Number))) : tlv(0x82, Buffer.from(n)),
      );
      return issue(names[0] ?? 'leaf', ca.signer, [
        ext('2.5.29.19', true, seq()),
        ext('2.5.29.15', true, tlv(0x03, Buffer.from([0x07, 0x80]))),
        ext('2.5.29.37', false, seq(oid('1.3.6.1.5.5.7.3.1'))),
        ext('2.5.29.17', false, seq(...san)),
      ]).issued;
    },
  };
}
