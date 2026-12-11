/**
 * Single real-filesystem oracle jail & path guard for `packages/isolate-host/tests/`.
 *
 * Every real-FS oracle tree lives nested at `<mkdtemp>/jail/a/b/workspace` so `..` and link-to-`..`
 * shapes land strictly inside `<mkdtemp>/jail`. Every removing, renaming, moving, or writing call
 * passes through {@link assertInsideJail} before touching the host filesystem.
 */
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const MAX_LINK_HOPS = 40;

function readLinkOrNull(p: string): string | null {
  try {
    return fs.readlinkSync(p);
  } catch {
    return null;
  }
}

/**
 * Physically walk `rawPath` component-by-component as the Linux kernel does — resolving symlinks
 * BEFORE consuming any subsequent `..` component (final component followed when `followLast` is
 * true or when the path ends in `/`, `.`, or `..`) — and throw unless the resolved target lies
 * strictly inside `jailRoot`.
 */
export function assertInsideJail(jailRoot: string, rawPath: string, followLast: boolean): string {
  const root = fs.realpathSync(jailRoot);
  if (!rawPath || !rawPath.startsWith('/')) {
    throw new Error(`oracle guard: non-absolute path refused: ${JSON.stringify(rawPath)}`);
  }
  const slashed = rawPath.length > 1 && rawPath.endsWith('/');
  const trimmed = rawPath.replace(/\/+$/u, '') || '/';
  const base = trimmed.slice(trimmed.lastIndexOf('/') + 1);
  const follow = followLast || slashed || base === '' || base === '.' || base === '..';

  const pending = trimmed.split('/').reverse();
  let current = '/';
  let hops = 0;
  let steppedInside = false;

  while (pending.length > 0) {
    const seg = pending.pop() as string;
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      current = dirname(current);
      if (steppedInside && (current === root || !current.startsWith(`${root}/`))) {
        throw new Error(
          `oracle guard: ${JSON.stringify(rawPath)} climbs outside jail ${JSON.stringify(root)} at ${JSON.stringify(current)}`,
        );
      }
      continue;
    }
    const next = current === '/' ? `/${seg}` : `${current}/${seg}`;
    const isLast = pending.length === 0;
    if (!isLast || follow) {
      const target = readLinkOrNull(next);
      if (target !== null) {
        if (++hops > MAX_LINK_HOPS) {
          if (current !== root && current.startsWith(`${root}/`)) return current;
          throw new Error(
            `oracle guard: ELOOP outside jail ${JSON.stringify(root)} on ${JSON.stringify(rawPath)}`,
          );
        }
        if (target.startsWith('/')) current = '/';
        const parts = target.split('/');
        for (let i = parts.length - 1; i >= 0; i--) pending.push(parts[i] as string);
        continue;
      }
    }
    current = next;
    if (current.startsWith(`${root}/`)) steppedInside = true;
  }

  if (current === root || !current.startsWith(`${root}/`)) {
    throw new Error(
      `oracle guard: ${JSON.stringify(rawPath)} resolves to ${JSON.stringify(current)}, outside jail ${JSON.stringify(root)}`,
    );
  }
  return current;
}

export interface OracleJail {
  readonly jailRoot: string;
  readonly workspace: string;
  write(rawPath: string, data: string): void;
  remove(rawPath: string): void;
  unlink(rawPath: string): void;
  rmdir(rawPath: string): void;
  rename(fromPath: string, toPath: string): void;
  cleanup(): void;
}

export function createOracleJail(prefix: string): OracleJail {
  const tmp = fs.mkdtempSync(join(tmpdir(), prefix));
  const jailRoot = fs.realpathSync(tmp);
  const workspace = join(jailRoot, 'jail', 'a', 'b', 'workspace');
  fs.mkdirSync(workspace, { recursive: true });
  const realTmp = fs.realpathSync(tmpdir());

  return {
    jailRoot,
    workspace,
    write(rawPath: string, data: string): void {
      const cut = rawPath.replace(/\/+$/u, '').lastIndexOf('/');
      const parentRaw = cut <= 0 ? '/' : rawPath.slice(0, cut);
      assertInsideJail(jailRoot, parentRaw, true);
      assertInsideJail(jailRoot, rawPath, true);
      fs.mkdirSync(dirname(rawPath), { recursive: true });
      fs.writeFileSync(rawPath, data);
    },
    remove(rawPath: string): void {
      const trimmed = rawPath.replace(/\/+$/u, '') || '/';
      const base = trimmed.slice(trimmed.lastIndexOf('/') + 1);
      const follow = rawPath.endsWith('/') || base === '.' || base === '..';
      assertInsideJail(jailRoot, rawPath, follow);
      fs.rmSync(rawPath, { recursive: true });
    },
    unlink(rawPath: string): void {
      assertInsideJail(jailRoot, rawPath, false);
      fs.unlinkSync(rawPath);
    },
    rmdir(rawPath: string): void {
      assertInsideJail(jailRoot, rawPath, false);
      fs.rmdirSync(rawPath);
    },
    rename(fromPath: string, toPath: string): void {
      assertInsideJail(jailRoot, fromPath, false);
      assertInsideJail(jailRoot, toPath, false);
      fs.renameSync(fromPath, toPath);
    },
    cleanup(): void {
      if (!jailRoot.startsWith(`${realTmp}/`)) {
        throw new Error(`oracle guard: refusing cleanup outside tmpdir: ${jailRoot}`);
      }
      fs.rmSync(jailRoot, { recursive: true, force: true });
    },
  };
}
