import { describe, expect, it } from 'vitest';
import { DEP_SNAPSHOT_TAR_BLOCK as BLOCK, readDepSnapshotTar } from './internal/index.ts';

const enc = new TextEncoder();

/** One ustar header (`type` '0' file, '2' link, '5' directory, 'x' PAX), its checksum filled in. */
function header(path: string, type: string, size: number, mode = 0o644, linkname = ''): Uint8Array {
  const h = new Uint8Array(BLOCK);
  const octal = (at: number, width: number, value: number): void =>
    h.set(enc.encode(value.toString(8).padStart(width - 1, '0')), at);
  h.set(enc.encode(path), 0);
  octal(100, 8, mode);
  octal(108, 8, 0);
  octal(116, 8, 0);
  octal(124, 12, size);
  octal(136, 12, 0);
  h[156] = type.charCodeAt(0);
  h.set(enc.encode(linkname), 157);
  h.set(enc.encode('ustar\0' + '00'), 257);
  h.fill(32, 148, 156);
  const sum = h.reduce((a, b) => a + b, 0);
  h.set(enc.encode(`${sum.toString(8).padStart(6, '0')}\0 `), 148);
  return h;
}

const record = (key: string, value: string): string => {
  const body = ` ${key}=${value}\n`;
  let n = body.length + 1;
  while (String(n).length + body.length !== n) n = String(n).length + body.length;
  return `${n}${body}`;
};

interface Extra {
  readonly path: string;
  readonly type: string;
  readonly mode?: number;
  readonly linkname?: string;
  readonly pax?: Record<string, string>;
}

/** A minimal envelope; `pax` records go before `payload/node_modules/a.js`; `extra` entries last. */
function envelope(pax: Record<string, string>, extra: readonly Extra[] = []): Uint8Array {
  const blocks: Uint8Array[] = [];
  const add = (
    path: string,
    type: string,
    data = new Uint8Array(),
    mode?: number,
    link = '',
  ): void => {
    blocks.push(
      header(path, type, data.length, mode ?? (type === '5' ? 0o755 : 0o644), link),
      data,
    );
    const pad = (BLOCK - (data.length % BLOCK)) % BLOCK;
    if (pad) blocks.push(new Uint8Array(pad));
  };
  for (const dir of ['payload/', 'payload/node_modules/', 'rifty/']) add(dir, '5');
  add('payload/package.json', '0', enc.encode('{}'));
  add('payload/package-lock.json', '0', enc.encode('{}'));
  add('rifty/manifest.json', '0', enc.encode('{}'));
  const records = Object.entries(pax)
    .map(([k, v]) => record(k, v))
    .join('');
  add('PaxHeaders/a', 'x', enc.encode(records));
  add('payload/node_modules/a.js', '0', enc.encode('1'));
  for (const e of extra) {
    if (e.pax)
      add(
        'PaxHeaders/e',
        'x',
        enc.encode(
          Object.entries(e.pax)
            .map(([k, v]) => record(k, v))
            .join(''),
        ),
      );
    add(e.path, e.type, new Uint8Array(), e.mode, e.linkname);
  }
  blocks.push(new Uint8Array(BLOCK * 2));
  const out = new Uint8Array(blocks.reduce((n, b) => n + b.length, 0));
  let o = 0;
  for (const b of blocks) {
    out.set(b, o);
    o += b.length;
  }
  return out;
}

describe('dependency snapshot envelope reader', () => {
  it('reads an entry time: the header seconds, or the PAX mtime', () => {
    const a = (tar: Uint8Array) =>
      readDepSnapshotTar(tar).find((e) => e.path === 'payload/node_modules/a.js');
    expect(a(envelope({}))?.mtimeMs).toBe(0);
    expect(a(envelope({ mtime: '1700000000.5' }))?.mtimeMs).toBe(1_700_000_000_500);
  });

  it('admits a signed PAX mtime (a file before 1970), as the reader always did', () => {
    const entry = readDepSnapshotTar(envelope({ mtime: '-1' })).find(
      (e) => e.path === 'payload/node_modules/a.js',
    );
    expect(entry?.mtimeMs).toBe(-1000);
  });

  // Old writers (workbench `headerFor`) put 0o644/0o755 in every header: read back as those defaults.
  it("carries each entry's permission bits from the header mode field", () => {
    const entries = readDepSnapshotTar(
      envelope({}, [
        { path: 'payload/node_modules/.bin', type: '5', mode: 0o700 },
        { path: 'payload/node_modules/.bin/x', type: '0', mode: 0o755 },
      ]),
    );
    const mode = (path: string) => entries.find((e) => e.path === path)?.mode;
    expect(mode('payload/node_modules/a.js')).toBe(0o644);
    expect(mode('payload')).toBe(0o755);
    expect(mode('payload/node_modules/.bin')).toBe(0o700);
    expect(mode('payload/node_modules/.bin/x')).toBe(0o755);
  });

  it('carries a symbolic link (typeflag 2): its target verbatim, no bytes', () => {
    const long = `../${'x/'.repeat(60)}cli.js`;
    const entries = readDepSnapshotTar(
      envelope({}, [
        { path: 'payload/node_modules/.bin', type: '5' },
        { path: 'payload/node_modules/.bin/x', type: '2', mode: 0o777, linkname: '../x/cli.js' },
        { path: 'payload/node_modules/.bin/y', type: '2', mode: 0o777, pax: { linkpath: long } },
      ]),
    );
    const x = entries.find((e) => e.path === 'payload/node_modules/.bin/x');
    expect(x).toMatchObject({ directory: false, link: '../x/cli.js', bytes: new Uint8Array() });
    expect(entries.find((e) => e.path === 'payload/node_modules/.bin/y')?.link).toBe(long);
    expect(entries.find((e) => e.path === 'payload/node_modules/a.js')?.link).toBeUndefined();
  });

  it('refuses a link outside node_modules, and an entry beneath a link', () => {
    expect(() =>
      readDepSnapshotTar(envelope({}, [{ path: 'rifty/l', type: '2', linkname: 'manifest.json' }])),
    ).toThrow(/unsupported envelope entry "rifty\/l"/);
    expect(() =>
      readDepSnapshotTar(
        envelope({}, [
          { path: 'payload/node_modules/l', type: '2', linkname: 'a.js' },
          { path: 'payload/node_modules/l/f', type: '0' },
        ]),
      ),
    ).toThrow(/file ancestor of "payload\/node_modules\/l\/f"/);
  });
});
