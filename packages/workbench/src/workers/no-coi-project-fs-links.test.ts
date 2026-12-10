import { MemoryFsSync, linkView } from '@riftydev/vfs/internal';
import { describe, expect, it } from 'vitest';
import { createInstallClaimFs } from './install-claim-fs.ts';
import { createNoCoiProjectFs } from './no-coi-project-fs.ts';

const enc = new TextEncoder();
const dec = new TextDecoder();

/** The no-COI toolchain stack: store → claim guard → project policy → realm view. */
function toolchainStack() {
  const store = new MemoryFsSync();
  store.mkdirSync('/p/node_modules/x', { recursive: true });
  store.writeFileSync('/p/node_modules/x/cli.js', enc.encode('cli'), 0o755);
  store.mkdirSync('/p/node_modules/.bin', { recursive: true });
  store.symlinkSync('../x/cli.js', '/p/node_modules/.bin/x');
  store.mkdirSync('/p/locked', { recursive: true });
  store.writeFileSync('/p/locked/a.txt', enc.encode('a'));
  store.symlinkSync('locked', '/p/door');
  const claims = createInstallClaimFs(store);
  const project = createNoCoiProjectFs(claims.fs);
  return { store, claims, project, view: linkView(project.fs) };
}

describe('no-COI project FS stack over links (ADR-0596)', () => {
  it('reads through a .bin link and keeps the shim mode', () => {
    const { view } = toolchainStack();
    expect(dec.decode(view.readFileBytesSync('/p/node_modules/.bin/x'))).toBe('cli');
    expect(view.statSync('/p/node_modules/.bin/x').mode).toBe(0o755);
    expect(view.lstatSync('/p/node_modules/.bin/x').isSymbolicLink).toBe(true);
  });

  it('applies the readonly policy to the followed path, not the link name', () => {
    const { project, view, store } = toolchainStack();
    project.activate({ root: '/p', readonlyPaths: ['/p/locked'] });
    expect(() => view.writeFileSync('/p/door/a.txt', enc.encode('b'))).toThrow(
      expect.objectContaining({ code: 'EROFS', path: '/p/locked/a.txt' }),
    );
    expect(() => view.chmodSync('/p/door/a.txt', 0o600)).toThrow(
      expect.objectContaining({ code: 'EROFS' }),
    );
    expect(dec.decode(store.readFileBytesSync('/p/locked/a.txt'))).toBe('a');
    expect(project.effects()).toBe('no');
    view.symlinkSync('x/cli.js', '/p/node_modules/y');
    expect(project.effects()).toBe('yes');
  });

  it('removes a link, not its target, and copies links as links', () => {
    const { view, store } = toolchainStack();
    view.rmSync('/p/door', { recursive: true });
    expect(store.existsSync('/p/locked/a.txt')).toBe(true);
    view.cpSync('/p/node_modules', '/p/copy', { recursive: true });
    expect(store.readlinkSync('/p/copy/.bin/x')).toBe('../x/cli.js');
    expect(store.statSync('/p/copy/x/cli.js').mode).toBe(0o755);
  });
});
