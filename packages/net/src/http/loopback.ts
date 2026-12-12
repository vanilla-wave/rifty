/** Loopback hosts: the realm's port registry is their whole network (ADR-0180). */
const LOOPBACK_HOSTS = new Set(['localhost', '0.0.0.0', '::1', '[::1]']);

// Whole 127.0.0.0/8 block is loopback (Node connects any 127.x.y.z locally).
// The http client routes it to the port registry; a TLS connection to it is refused.
export function isLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[(.*)\]$/, '$1');
  if (LOOPBACK_HOSTS.has(lower)) return true;
  if (lower.startsWith('::ffff:')) {
    const mapped = lower.slice('::ffff:'.length);
    if (/^127(\.\d{1,3}){3}$/.test(mapped)) return true;
    const parts = mapped.split(':');
    if (parts.length === 2) {
      const hi = Number.parseInt(parts[0] ?? '', 16);
      const lo = Number.parseInt(parts[1] ?? '', 16);
      if (Number.isInteger(hi) && Number.isInteger(lo)) {
        const firstOctet = (hi >> 8) & 0xff;
        return firstOctet === 127;
      }
    }
  }
  return /^127(\.\d{1,3}){3}$/.test(lower);
}
