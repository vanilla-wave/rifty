import { MemoryFsSync } from '@riftydev/vfs/internal';
import { describe, expect, it } from 'vitest';
import { createOwnerVfsAuthorityComposition } from './owner-vfs-authority.ts';
import {
  applyTree,
  captureTree,
  copyManagedTree,
  imageMatches,
  legacyTree,
  removeManagedTree,
} from './playground-catalog-tree.ts';

const enc = new TextEncoder();

/** `.bin/x -> ../x/cli.js`, a pnpm dir link, a loop link, a 0o755 file and a 0o700 dir. */
function owner() {
  const raw = new MemoryFsSync();
  raw.mkdirSync('/src/node_modules/x', { recursive: true });
  raw.writeFileSync('/src/node_modules/x/cli.js', enc.encode('#!/usr/bin/env node'), 0o755);
  raw.mkdirSync('/src/node_modules/.pnpm/y@1/node_modules/y', { recursive: true });
  raw.writeFileSync('/src/node_modules/.pnpm/y@1/node_modules/y/index.js', enc.encode('y'));
  raw.mkdirSync('/src/node_modules/.bin', {});
  raw.symlinkSync('../x/cli.js', '/src/node_modules/.bin/x');
  raw.symlinkSync('.pnpm/y@1/node_modules/y', '/src/node_modules/y');
  raw.symlinkSync('..', '/src/node_modules/loop');
  raw.mkdirSync('/src/secret', { mode: 0o700 });
  raw.writeFileSync('/src/secret/key', enc.encode('k'));
  const { authority, installStampClaims } = createOwnerVfsAuthorityComposition(raw);
  return { raw, authority, claims: installStampClaims };
}

function assertCarried(raw: MemoryFsSync, root: string): void {
  expect(raw.readlinkSync(`${root}/node_modules/.bin/x`)).toBe('../x/cli.js');
  expect(raw.readlinkSync(`${root}/node_modules/y`)).toBe('.pnpm/y@1/node_modules/y');
  expect(raw.readlinkSync(`${root}/node_modules/loop`)).toBe('..');
  expect(raw.lstatSync(`${root}/node_modules/x/cli.js`).mode).toBe(0o755);
  expect(raw.lstatSync(`${root}/secret`).mode).toBe(0o700);
  expect(raw.lstatSync(`${root}/secret/key`).mode).toBe(0o644);
}

describe('catalog tree links and modes (ADR-0596)', () => {
  it('captures links unfollowed and non-default modes; applyTree restores both', () => {
    const { raw, authority, claims } = owner();
    const image = captureTree(authority, '/src');
    expect(image?.links).toEqual([
      { path: 'node_modules/.bin/x', target: '../x/cli.js' },
      { path: 'node_modules/loop', target: '..' },
      { path: 'node_modules/y', target: '.pnpm/y@1/node_modules/y' },
    ]);
    expect(image?.modes).toEqual({ 'node_modules/x/cli.js': 0o755, secret: 0o700 });
    applyTree(authority, claims, '/dst', image ?? null);
    assertCarried(raw, '/dst');
    expect(imageMatches(authority, '/dst', image as NonNullable<typeof image>, false)).toBe(true);
    raw.chmodSync('/dst/secret', 0o755);
    expect(imageMatches(authority, '/dst', image as NonNullable<typeof image>, false)).toBe(false);
  });

  it('copyManagedTree copies a link as a link and keeps modes, as GNU cp -r does', () => {
    // `cp -r` on this machine: `bin -> ../x/cli.js` stayed a link; 0700 dir / 0755 file kept.
    const { raw, authority, claims } = owner();
    copyManagedTree(authority, claims, '/src', '/copy', { copyClaims: false });
    assertCarried(raw, '/copy');
  });

  it("carries the root's own mode (capture, apply, managed copy)", () => {
    const { raw, authority, claims } = owner();
    raw.chmodSync('/src', 0o700);
    const image = captureTree(authority, '/src');
    expect(image?.modes?.['']).toBe(0o700);
    applyTree(authority, claims, '/dst', image ?? null);
    expect(raw.lstatSync('/dst').mode).toBe(0o700);
    copyManagedTree(authority, claims, '/src', '/copy', { copyClaims: false });
    expect(raw.lstatSync('/copy').mode).toBe(0o700);
  });

  it('carries a mode on an entry named `__proto__` (capture, apply, managed copy)', () => {
    const { raw, authority, claims } = owner();
    raw.writeFileSync('/src/__proto__', new TextEncoder().encode('x'), 0o600);
    const image = captureTree(authority, '/src');
    applyTree(authority, claims, '/dst', image ?? null);
    expect(raw.lstatSync('/dst/__proto__').mode).toBe(0o600);
    copyManagedTree(authority, claims, '/src', '/copy', { copyClaims: false });
    expect(raw.lstatSync('/copy/__proto__').mode).toBe(0o600);
  });

  it('legacyTree carries links and modes under tree/', () => {
    const { raw, authority, claims } = owner();
    const image = legacyTree(authority, '/src', true);
    applyTree(authority, claims, '/legacy', image);
    assertCarried(raw, '/legacy/tree');
  });

  it('removeManagedTree removes a link, never its target', () => {
    const { raw, authority, claims } = owner();
    raw.mkdirSync('/outside', { recursive: true });
    raw.writeFileSync('/outside/keep', enc.encode('keep'));
    raw.symlinkSync('/outside', '/src/out');
    removeManagedTree(authority, claims, '/src');
    expect(raw.existsSync('/src')).toBe(false);
    expect(raw.readFileBytesSync('/outside/keep')).toEqual(enc.encode('keep'));
  });
});
