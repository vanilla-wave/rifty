/** Linux Node v24.16.0 and GNU coreutils 9.4 (LC_ALL=C), measured 2026-12-12. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { INDEX, flat } from '../../packages/isolate-guest/tests/fixtures/layer-sequences.ts';
import fs from '../../packages/runtime-js/src/builtins/fs.ts';
import { Shell } from '../../packages/shell/src/index.ts';
import {
  LayeredFsSync,
  askedPath,
  linkView,
  resetSyncMirror,
  setSyncMirror,
} from '../../packages/vfs/src/internal/index.ts';

afterEach(() => resetSyncMirror());

for (const [name, make] of [
  ['memory', flat],
  ['layered', () => new LayeredFsSync(INDEX)],
] as const) {
  describe(name, () => {
    let store: ReturnType<typeof make>;
    beforeEach(() => {
      store = make();
      setSyncMirror(store);
      fs.mkdirSync('/t');
    });

    it('rename walks the destination parent before checking for a move into itself', () => {
      fs.mkdirSync('/t/dir');
      fs.writeFileSync('/t/dir/g', 'G');
      fs.symlinkSync('..', '/t/dir/up');
      fs.renameSync('/t/dir', '/t/dir/up/moved');
      expect(fs.readdirSync('/t')).toEqual(['moved']);
      expect(fs.readFileSync('/t/moved/g', 'utf8')).toBe('G');
      expect(fs.readlinkSync('/t/moved/up')).toBe('..');
    });

    it('create through a link to the parent directory preserves the open error at root', () => {
      store.symlinkSync('..', '/t/up');
      const view = linkView(store);
      const write = () =>
        view.create(askedPath('up', '/t'), (entry) =>
          store.writeFileSync(view.canonical(entry, true), new Uint8Array()),
        );
      expect(write).toThrow(expect.objectContaining({ code: 'EISDIR', path: '/t/up' }));
      expect(fs.readlinkSync('/t/up')).toBe('..');
    });

    for (const mode of [0, 1, 2, 3, 4, 5, 6, 7]) {
      for (const [dest, code, errno] of [
        ['/t/f/x', 'ENOTDIR', -20],
        ['/t/missing/x', 'ENOENT', -2],
      ] as const) {
        it(`copyFileSync mode ${mode} walks ${dest} before refusing a directory source`, () => {
          fs.mkdirSync('/t/d');
          fs.writeFileSync('/t/f', 'keep');
          expect(() => fs.copyFileSync('/t/d', dest, mode)).toThrow(
            expect.objectContaining({ code, errno, syscall: 'copyfile', path: '/t/d', dest }),
          );
          expect(fs.readFileSync('/t/f', 'utf8')).toBe('keep');
          expect(fs.readdirSync('/t')).toEqual(['d', 'f']);
        });
      }
    }

    const { O_WRONLY, O_RDWR, O_CREAT, O_TRUNC, O_NOFOLLOW } = fs.constants;
    for (const access of [O_WRONLY, O_RDWR]) {
      const flag = access | O_CREAT | O_TRUNC | O_NOFOLLOW;
      it(`writeFileSync flag ${flag} refuses a final link at open, before truncation`, () => {
        fs.writeFileSync('/t/f', 'F');
        fs.symlinkSync('f', '/t/l');
        const refused = expect.objectContaining({ code: 'ELOOP', syscall: 'open', path: '/t/l' });
        expect(() => fs.openSync('/t/l', flag)).toThrow(refused);
        expect(() => fs.writeFileSync('/t/l', 'X', { flag } as never)).toThrow(refused);
        expect(fs.readFileSync('/t/f', 'utf8')).toBe('F');
        expect(fs.readlinkSync('/t/l')).toBe('f');
      });
    }

    for (const [src, dst] of [
      ['missing/f', 'out'],
      ['missing', 'f/x'],
    ] as const) {
      it(`mv ${src} ${dst} diagnoses the missing source first`, async () => {
        fs.writeFileSync('/t/f', 'F');
        const shell = new Shell({ cwd: '/t', fileSystem: store });
        const result = await shell.run(`mv ${src} ${dst}`);
        // GNU prints src as given. The shell's absolute spelling is declared in cp-mv-diagnostics-name-operand.
        expect(result).toMatchObject({
          exitCode: 1,
          stdout: '',
          stderr: `mv: cannot stat '/t/${src}': No such file or directory\n`,
        });
        expect(fs.readdirSync('/t')).toEqual(['f']);
        expect(fs.readFileSync('/t/f', 'utf8')).toBe('F');
      });
    }
  });
}
