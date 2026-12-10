import { describe, expect, it } from 'vitest';
import {
  buildHeader,
  concat,
  gzip,
  padToBlock,
  TAR_TRAILER as trailer,
} from './_test-fixtures/tar-builder.ts';
import { extractPackageTarGz, extractTarGz, parseTarEntries } from './unpacker.ts';

const enc = new TextEncoder();

describe('extractTarGz — typeflag handling', () => {
  it.each([
    'package/../.rifty-install-stamp.json',
    'package/a/../../.rifty-install-stamp.json',
    '/absolute/.rifty-install-stamp.json',
  ])('rejects an escaping member before returning any package files: %s', async (entry) => {
    const content = enc.encode('forged');
    const tar = concat(
      buildHeader('package/keep.js', content.length),
      padToBlock(content),
      buildHeader(entry, content.length),
      padToBlock(content),
      trailer,
    );

    await expect(extractTarGz(await gzip(tar))).rejects.toMatchObject({
      code: 'EINVALIDPACKAGETAR',
      path: entry.startsWith('package/') ? entry.slice('package/'.length) : entry,
    });
  });

  it.each(['../forged.txt', 'other/../forged.txt'])(
    'never drops traversal into an admitted path: %s',
    async (name) => {
      const body = enc.encode('forged');
      const bytes = await gzip(concat(buildHeader(name, body.length), padToBlock(body), trailer));
      await expect(extractTarGz(bytes)).rejects.toMatchObject({ code: 'EINVALIDPACKAGETAR' });
    },
  );

  // npm 11.21.3 (pacote 21.5.2 lib/fetcher.js:427-430: `if (/Link$/.test(entry.type)) return false`)
  // drops SymbolicLink and Link entries. Probed on WSL Linux: `npm install ./probe.tgz` with
  // `package/sym -> exec` (typeflag 2) and `package/hard` linked to `package/exec` (typeflag 1)
  // installed neither (`ls -la node_modules/probe-pkg`: no `sym`, no `hard`), files intact.
  it.each([
    ['2', 'symlink', 'exec'],
    ['1', 'hard link', 'package/exec'],
  ])(
    "drops a typeflag '%s' (%s) entry as npm does, keeping the package's files",
    async (flag, _kind, linkname) => {
      const body = enc.encode('x');
      const tar = concat(
        buildHeader('package/exec', body.length),
        padToBlock(body),
        buildHeader('package/link', 0, flag, { linkname }),
        trailer,
      );
      expect(await extractTarGz(await gzip(tar))).toEqual({ exec: body });
    },
  );

  it("drops a link whose target needs a GNU 'K' long-linkname, as npm does", async () => {
    const target = `${'deep/'.repeat(30)}exec`;
    const longLink = concat(enc.encode(target), new Uint8Array([0]));
    const body = enc.encode('x');
    const tar = concat(
      buildHeader('././@LongLink', longLink.length, 'K'),
      padToBlock(longLink),
      buildHeader('package/link', 0, '2', { linkname: target.slice(0, 100) }),
      buildHeader('package/exec', body.length),
      padToBlock(body),
      trailer,
    );
    expect(await extractTarGz(await gzip(tar))).toEqual({ exec: body });
  });

  it.each(['1', '2'])(
    "parseTarEntries refuses a typeflag '%s' link member by name (rifty containers carry none)",
    (flag) => {
      const tar = concat(buildHeader('tarballs/x', 0, flag, { linkname: 'y' }), trailer);
      expect(() => parseTarEntries(tar)).toThrow(
        expect.objectContaining({ name: 'NotImplementedError', feature: 'npm-client.tar.link' }),
      );
    },
  );

  it("decodes GNU long-name 'L' entries — the next header's name is the previous entry's data", async () => {
    const longName = `package/${'x'.repeat(120)}/deep/inside/file.js`;
    const longNameBytes = concat(enc.encode(longName), new Uint8Array([0])); // NUL-terminated

    const longHeader = buildHeader('././@LongLink', longNameBytes.length, 'L');
    const fileContent = enc.encode('console.log(1);');
    // The "real" header carries a short truncated name (which our parser must ignore).
    const fileHeader = buildHeader('truncated-short-name', fileContent.length, '0');

    const tar = concat(
      longHeader,
      padToBlock(longNameBytes),
      fileHeader,
      padToBlock(fileContent),
      trailer,
    );
    const tgz = await gzip(tar);
    const out = await extractTarGz(tgz);

    const expectedKey = longName.slice('package/'.length);
    expect(Object.keys(out)).toEqual([expectedKey]);
    expect(out[expectedKey]).toEqual(fileContent);
  });

  it("decodes GNU long-linkname 'K' entries — content overrides linkname of the next entry", async () => {
    // 'K' applies to linkname, not name; subsequent entry is again a file. We
    // just need to confirm the parser doesn't choke and that it doesn't emit
    // the long-link metadata as a file.
    const longLinkBytes = concat(enc.encode('target/path/'.repeat(20)), new Uint8Array([0]));
    const linkHeader = buildHeader('././@LongLink', longLinkBytes.length, 'K');
    const fileContent = enc.encode('content');
    const fileHeader = buildHeader('package/normal.txt', fileContent.length, '0');

    const tar = concat(
      linkHeader,
      padToBlock(longLinkBytes),
      fileHeader,
      padToBlock(fileContent),
      trailer,
    );
    const tgz = await gzip(tar);
    const out = await extractTarGz(tgz);

    // The 'K' record should not appear as a file. Only the normal file remains.
    expect(Object.keys(out)).toEqual(['normal.txt']);
  });

  it('still extracts a plain file tar (regression — does not break the happy path)', async () => {
    const content = enc.encode('ok');
    const header = buildHeader('package/a.txt', content.length, '0');
    const tar = concat(header, padToBlock(content), trailer);
    const tgz = await gzip(tar);

    const out = await extractTarGz(tgz);
    expect(out['a.txt']).toEqual(content);
  });
});

describe('extractPackageTarGz — modes as npm leaves them', () => {
  // `npm install ./pkg.tgz` (npm 11, Node 24.16.0, umask 022) on these tar modes, `stat -c %a`.
  const NPM: ReadonlyArray<readonly [number, number]> = [
    [0o755, 0o755],
    [0o777, 0o755],
    [0o700, 0o744],
    [0o4755, 0o755],
    [0o644, 0o644],
    [0o600, 0o644],
    [0o444, 0o644],
    [0, 0o644],
  ];
  it("keeps each tar mode through npm's formula; 0o644 stays implicit", async () => {
    const body = enc.encode('x');
    const tar = concat(
      ...NPM.flatMap(([mode]) => [
        buildHeader(`package/m${mode.toString(8)}.js`, body.length, '0', { mode }),
        padToBlock(body),
      ]),
      trailer,
    );
    const { files, modes } = await extractPackageTarGz(await gzip(tar));
    expect(Object.keys(files)).toHaveLength(NPM.length);
    expect(modes).toEqual(
      Object.fromEntries(
        NPM.filter(([, npm]) => npm !== 0o644).map(([mode, npm]) => [
          `m${mode.toString(8)}.js`,
          npm,
        ]),
      ),
    );
  });
});
