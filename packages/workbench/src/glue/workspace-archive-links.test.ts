import { MemoryFsSync } from '@riftydev/vfs/internal';
import { describe, expect, it } from 'vitest';
import { prepareWorkspaceArchiveOverlay } from './workspace-archive-overlay.ts';
import {
  type WorkspaceArchive,
  buildWorkspaceArchive,
  decodeWorkspaceArchive,
  exportWorkspaceArchive,
  importWorkspaceArchive,
  prepareWorkspaceArchiveImport,
} from './workspace-archive.ts';

const enc = new TextEncoder();

function write(fs: MemoryFsSync, path: string, text: string, mode?: number): void {
  fs.mkdirSync(path.slice(0, path.lastIndexOf('/')), { recursive: true });
  fs.writeFileSync(path, enc.encode(text), mode);
}

/**
 * A pnpm-shaped tree: `.bin/x -> ../x/cli.js`, a package dir link, an executable file, a 0o700
 * dir. GNU `cp -r` on this machine kept `bin -> ../x/cli.js` a link and 0700/0755 modes as is.
 */
function linkedTree(): MemoryFsSync {
  const fs = new MemoryFsSync();
  write(fs, '/w/node_modules/x/cli.js', '#!/usr/bin/env node', 0o755);
  write(fs, '/w/node_modules/.pnpm/y@1/node_modules/y/index.js', 'y');
  fs.mkdirSync('/w/node_modules/.bin', { recursive: true });
  fs.symlinkSync('../x/cli.js', '/w/node_modules/.bin/x');
  fs.symlinkSync('.pnpm/y@1/node_modules/y', '/w/node_modules/y');
  // A dir link to its own parent: a walk that followed it would never end.
  fs.symlinkSync('..', '/w/node_modules/loop');
  fs.mkdirSync('/w/node_modules/private', { recursive: true, mode: 0o700 });
  return fs;
}

describe('workspace archive links and modes (ADR-0596)', () => {
  it('stores links unfollowed and non-default modes, as v2, and restores both', () => {
    const archive = buildWorkspaceArchive(linkedTree(), '/w/node_modules', {
      exclude: [],
      includeDirectories: true,
    });
    expect(archive.version).toBe(2);
    expect(archive.links).toEqual([
      { path: '.bin/x', target: '../x/cli.js' },
      { path: 'loop', target: '..' },
      { path: 'y', target: '.pnpm/y@1/node_modules/y' },
    ]);
    expect(archive.modes).toEqual({ private: 0o700, 'x/cli.js': 0o755 });
    expect(archive.files.map((file) => file.path).sort()).toEqual([
      '.pnpm/y@1/node_modules/y/index.js',
      'x/cli.js',
    ]);

    const target = new MemoryFsSync();
    prepareWorkspaceArchiveImport(target, archive, {
      root: '/p/node_modules',
      rebase: true,
    }).apply();
    expect(target.readlinkSync('/p/node_modules/.bin/x')).toBe('../x/cli.js');
    expect(target.readlinkSync('/p/node_modules/y')).toBe('.pnpm/y@1/node_modules/y');
    expect(target.lstatSync('/p/node_modules/x/cli.js').mode).toBe(0o755);
    expect(target.lstatSync('/p/node_modules/.pnpm/y@1/node_modules/y/index.js').mode).toBe(0o644);
    expect(target.lstatSync('/p/node_modules/private').mode).toBe(0o700);
  });

  it("carries the root's own mode as the '' key", () => {
    const fs = new MemoryFsSync();
    write(fs, '/w/a.ts', 'a');
    fs.chmodSync('/w', 0o700);
    const archive = buildWorkspaceArchive(fs, '/w');
    expect(archive.modes).toEqual({ '': 0o700 });
    const target = new MemoryFsSync();
    importWorkspaceArchive(target, JSON.stringify(archive));
    expect(target.lstatSync('/w').mode).toBe(0o700);
    expect(target.lstatSync('/w/a.ts').mode).toBe(0o644);
  });

  it('carries a mode on an entry named `__proto__` or `constructor`', () => {
    const fs = new MemoryFsSync();
    fs.mkdirSync('/w/constructor', { recursive: true, mode: 0o700 });
    fs.writeFileSync('/w/__proto__', new TextEncoder().encode('x'), 0o600);
    const archive = buildWorkspaceArchive(fs, '/w');
    expect(archive.version).toBe(2);
    const target = new MemoryFsSync();
    importWorkspaceArchive(target, JSON.stringify(archive));
    expect(target.lstatSync('/w/__proto__').mode).toBe(0o600);
    expect(target.lstatSync('/w/constructor').mode).toBe(0o700);
  });

  it('writes v1 when nothing needs v2: a v1 reader reads it exactly', () => {
    const fs = new MemoryFsSync();
    write(fs, '/w/src/a.ts', 'a');
    const parsed = JSON.parse(exportWorkspaceArchive(fs, '/w')) as Record<string, unknown>;
    expect(parsed.version).toBe(1);
    expect('links' in parsed || 'modes' in parsed).toBe(false);
  });

  it('reads v1 data with the default modes and no links', () => {
    const v1: WorkspaceArchive = {
      version: 1,
      root: '/w',
      files: [{ path: 'src/a.ts', encoding: 'base64', content: btoa('a') }],
      directories: ['empty'],
    };
    const target = new MemoryFsSync();
    importWorkspaceArchive(target, JSON.stringify(v1));
    expect(target.lstatSync('/w/src/a.ts').mode).toBe(0o644);
    expect(target.lstatSync('/w/empty').mode).toBe(0o755);
  });

  it('refuses an unknown version and links in a v1 archive by name', () => {
    expect(() => decodeWorkspaceArchive({ version: 3, root: '/w', files: [] })).toThrow(
      'Unsupported workspace archive version 3',
    );
    expect(() =>
      decodeWorkspaceArchive({
        version: 1,
        root: '/w',
        files: [],
        links: [{ path: 'a', target: 'b' }],
      }),
    ).toThrow('v1 carries no links');
  });

  it('refuses an entry below an archived link: it would be written through the link', () => {
    expect(() =>
      decodeWorkspaceArchive({
        version: 2,
        root: '/w',
        files: [{ path: 'lib/evil.js', encoding: 'base64', content: '' }],
        links: [{ path: 'lib', target: '/etc' }],
        modes: {},
      }),
    ).toThrow('link "lib" is an ancestor of "lib/evil.js"');
  });

  it('overlay replaces a differing link and changes a kept file mode in place', () => {
    const fs = new MemoryFsSync();
    write(fs, '/p/node_modules/x/cli.js', '#!/usr/bin/env node');
    fs.mkdirSync('/p/node_modules/.bin', { recursive: true });
    fs.symlinkSync('../old/cli.js', '/p/node_modules/.bin/x');
    const decoded = decodeWorkspaceArchive(
      buildWorkspaceArchive(linkedTree(), '/w/node_modules', {
        exclude: [],
        includeDirectories: true,
      }),
      { root: '/p/node_modules', rebase: true },
    );
    const overlay = prepareWorkspaceArchiveOverlay(fs, decoded, { conflict: 'overwrite' });
    expect(overlay.intents).toContainEqual({ kind: 'replace', path: '/p/node_modules/.bin/x' });
    expect(overlay.intents).toContainEqual({ kind: 'symlink', path: '/p/node_modules/y' });
    expect(overlay.intents).toContainEqual({ kind: 'chmod', path: '/p/node_modules/x/cli.js' });
    overlay.apply();
    expect(fs.readlinkSync('/p/node_modules/.bin/x')).toBe('../x/cli.js');
    expect(fs.readFileBytesSync('/p/node_modules/x/cli.js')).toEqual(
      enc.encode('#!/usr/bin/env node'),
    );
    expect(fs.lstatSync('/p/node_modules/x/cli.js').mode).toBe(0o755);
    expect(fs.lstatSync('/p/node_modules/private').mode).toBe(0o700);
  });
});
