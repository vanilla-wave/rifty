import { MemoryFsSync, linkView } from '@riftydev/vfs/internal';
import { describe, expect, it } from 'vitest';
import { applyRecoveryFsOperation } from './host-fs-recovery.ts';
import type { FsOperation, ToolchainActivationState } from './protocol.ts';
import { handleWorkerFsRequest } from './worker-fs-rpc.ts';

const enc = (s: string) => new TextEncoder().encode(s);
const base: ToolchainActivationState = {
  cwd: '/p',
  bindings: [],
  vfsBackend: 'memory',
  files: [{ path: '/p/x/cli.js', data: enc('A') }],
  directories: ['/p', '/p/x', '/p/node_modules', '/p/node_modules/.bin'],
  links: [
    { path: '/p/node_modules/.bin/x', target: '../../x/cli.js' },
    { path: '/p/lx', target: 'x' },
  ],
  modes: { '/p/x/cli.js': 0o755 },
};

describe('recovery image: links and modes follow host fs operations (ADR-0596)', () => {
  it('a write through a link lands on its target; the link stays', () => {
    const next = applyRecoveryFsOperation(base, {
      op: 'writeFile',
      path: '/p/node_modules/.bin/x',
      data: enc('B'),
    } as never);
    expect(next?.files.map((f) => [f.path, new TextDecoder().decode(f.data)])).toEqual([
      ['/p/x/cli.js', 'B'],
    ]);
    expect(next?.links?.map((l) => l.path)).toEqual(['/p/lx', '/p/node_modules/.bin/x']);
    expect(next?.modes).toEqual({ '/p/x/cli.js': 0o755 });
  });

  it('rm of a link removes the link, not its target; rm of a tree drops links and modes under it', () => {
    const one = applyRecoveryFsOperation(base, { op: 'rm', path: '/p/lx' } as never);
    expect(one?.links?.map((l) => l.path)).toEqual(['/p/node_modules/.bin/x']);
    expect(one?.files.length).toBe(1);
    const tree = applyRecoveryFsOperation(base, { op: 'rm', path: '/p/x' } as never);
    expect(tree?.files).toEqual([]);
    expect(tree?.modes).toEqual({});
  });

  it('rename moves links and modes; a path through a dir link is the real one', () => {
    const next = applyRecoveryFsOperation(base, {
      op: 'rename',
      sourcePath: '/p/lx/cli.js',
      targetPath: '/p/x/run.js',
    } as never);
    expect(next?.files.map((f) => f.path)).toEqual(['/p/x/run.js']);
    expect(next?.modes).toEqual({ '/p/x/run.js': 0o755 });
    const moved = applyRecoveryFsOperation(base, {
      op: 'rename',
      sourcePath: '/p/node_modules',
      targetPath: '/p/nm',
    } as never);
    expect(moved?.links?.map((l) => l.path)).toEqual(['/p/lx', '/p/nm/.bin/x']);
  });

  it('a link target with `..` after a link in it resolves as the realm walks it', async () => {
    // /p/t -> lx/../f: lx is a link to x/sub, so its `..` is /p/x, not /p.
    const state: ToolchainActivationState = {
      ...base,
      directories: [...(base.directories ?? []), '/p/x/sub'],
      links: [
        { path: '/p/lx', target: 'x/sub' },
        { path: '/p/t', target: 'lx/../f' },
      ],
    };
    const realm = linkView(new MemoryFsSync());
    for (const dir of state.directories ?? []) realm.mkdirSync(dir, { recursive: true });
    for (const file of state.files) realm.writeFileSync(file.path, file.data);
    for (const link of state.links ?? []) realm.symlinkSync(link.target, link.path);
    const op = { op: 'writeFile', path: '/p/t', data: enc('W') } as const;
    const result = await handleWorkerFsRequest(
      { ...op, id: 1 },
      { fs: realm, invalidate: () => {} },
    );
    expect(result.ok).toBe(true);
    const next = applyRecoveryFsOperation(state, op as FsOperation);
    const written = next?.files.find((file) => new TextDecoder().decode(file.data) === 'W')?.path;
    expect(written).toBe(realm.realpathSync('/p/t'));
  });
});
