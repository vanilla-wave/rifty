import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TARBALL_CACHE_ROOT } from '@riftydev/npm-client';
import { MemoryFsSync } from '@riftydev/vfs/internal';
import { describe, expect, it } from 'vitest';
import { decodeDepSnapshotTar, encodeDepSnapshotTar } from './dep-snapshot-tar.ts';
import type { DepSnapshot } from './dep-snapshot.ts';
import { installArtifactIdentity } from './install-artifact-identity.ts';
import { type WorkspaceArchive, buildWorkspaceArchive } from './workspace-archive.ts';

const enc = new TextEncoder();
const LONG = `${'deep/'.repeat(30)}cli.js`;

function nodeModules(): WorkspaceArchive {
  const fs = new MemoryFsSync();
  fs.mkdirSync('/w/node_modules/x', { recursive: true });
  fs.writeFileSync('/w/node_modules/x/cli.js', enc.encode('#!/usr/bin/env node'), 0o755);
  fs.mkdirSync('/w/node_modules/.bin', { recursive: true });
  fs.symlinkSync('../x/cli.js', '/w/node_modules/.bin/x');
  fs.symlinkSync(`../${LONG}`, '/w/node_modules/.bin/long');
  fs.mkdirSync('/w/node_modules/private', { mode: 0o700 });
  return buildWorkspaceArchive(fs, '/w/node_modules', { exclude: [], includeDirectories: true });
}

function snapshot(archive: WorkspaceArchive): DepSnapshot {
  return {
    version: 3,
    templateId: 't',
    packageJsonText: '{"name":"t","dependencies":{}}',
    installArtifactIdentity,
    deps: {},
    packages: 0,
    lockfile: '',
    tarballCache: { version: 1, root: TARBALL_CACHE_ROOT, files: [] },
    nodeModules: archive,
  };
}

describe('dependency snapshot tar links and modes (ADR-0596)', () => {
  it('round-trips links (ustar linkname and PAX linkpath) and modes', () => {
    const archive = nodeModules();
    const decoded = decodeDepSnapshotTar(encodeDepSnapshotTar(snapshot(archive))) as {
      readonly nodeModules: WorkspaceArchive;
    };
    expect(decoded.nodeModules.version).toBe(2);
    expect(decoded.nodeModules.links).toEqual(archive.links);
    expect(decoded.nodeModules.modes).toEqual({ private: 0o700, 'x/cli.js': 0o755 });
  });

  it('carries modes of entries named `__proto__` and `constructor` exactly', () => {
    const fs = new MemoryFsSync();
    fs.mkdirSync('/w/node_modules/constructor', { recursive: true });
    fs.writeFileSync('/w/node_modules/__proto__', enc.encode('x'), 0o600);
    const archive = buildWorkspaceArchive(fs, '/w/node_modules', {
      exclude: [],
      includeDirectories: true,
    });
    const decoded = decodeDepSnapshotTar(encodeDepSnapshotTar(snapshot(archive))) as {
      readonly nodeModules: WorkspaceArchive;
    };
    expect(JSON.stringify(decoded.nodeModules.modes)).toBe('{"__proto__":384}');
  });

  it('is a standard tar: GNU tar lists the link and the modes', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rifty-snapshot-links-'));
    try {
      const path = join(dir, 's.tar');
      writeFileSync(path, encodeDepSnapshotTar(snapshot(nodeModules())));
      const listing = execFileSync('tar', ['-tvf', path], { encoding: 'utf8' });
      expect(listing).toMatch(
        /^lrwxrwxrwx .* payload\/node_modules\/\.bin\/x -> \.\.\/x\/cli\.js$/m,
      );
      expect(listing).toContain(`payload/node_modules/.bin/long -> ../${LONG}`);
      expect(listing).toMatch(/^-rwxr-xr-x .* payload\/node_modules\/x\/cli\.js$/m);
      expect(listing).toMatch(/^drwx------ .* payload\/node_modules\/private\/$/m);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('keeps a link-free default-mode payload v1', () => {
    const fs = new MemoryFsSync();
    fs.mkdirSync('/w/node_modules/a', { recursive: true });
    fs.writeFileSync('/w/node_modules/a/i.js', enc.encode('a'));
    const archive = buildWorkspaceArchive(fs, '/w/node_modules', {
      exclude: [],
      includeDirectories: true,
    });
    const decoded = decodeDepSnapshotTar(encodeDepSnapshotTar(snapshot(archive))) as {
      readonly nodeModules: WorkspaceArchive;
    };
    expect(decoded.nodeModules).toEqual({ ...archive, root: '/workspace/node_modules' });
  });
});
