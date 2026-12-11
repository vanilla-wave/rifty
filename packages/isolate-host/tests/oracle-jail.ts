/**
 * Single real-filesystem oracle jail & path guard for `packages/isolate-host/tests/`.
 *
 * Every real-FS oracle tree lives nested at `<mkdtemp>/jail/a/b/workspace` so `..` and link-to-`..`
 * shapes land strictly inside `<mkdtemp>/jail`. Every removing, renaming, moving, or writing call
 * passes through {@link assertInsideJail} before touching the host filesystem.
 */
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

function readLinkOrNull(p: string): string | null {
  try {
    return fs.readlinkSync(p);
  } catch {
    return null;
  }
}

/**
 * Resolve `rawPath` as the kernel walks it (symlinks in existing ancestors followed via
 * `realpathSync`; final component followed when `followLast` is true or when the path ends in `/`,
 * `.`, or `..`) and throw unless the result lies strictly inside `jailRoot`.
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

  const resolveExistingPrefix = (p: string): string => {
    const abs = resolve(p);
    const tail: string[] = [];
    let cur = abs;
    while (cur !== '/' && !fs.existsSync(cur)) {
      const idx = cur.lastIndexOf('/');
      tail.push(cur.slice(idx + 1));
      cur = idx <= 0 ? '/' : cur.slice(0, idx);
    }
    const real = cur === '/' ? '/' : fs.realpathSync(cur);
    let out = tail.length === 0 ? real : resolve(real, ...tail.reverse());
    const dangling = readLinkOrNull(out);
    if (dangling !== null) out = resolve(dirname(out), dangling);
    return out;
  };

  let target: string;
  if (follow) {
    target = resolveExistingPrefix(trimmed);
  } else {
    const idx = trimmed.lastIndexOf('/');
    const parentRaw = idx <= 0 ? '/' : trimmed.slice(0, idx);
    const realParent = resolveExistingPrefix(parentRaw);
    target = resolve(realParent, base);
  }

  if (target === root || !target.startsWith(`${root}/`)) {
    throw new Error(
      `oracle guard: ${JSON.stringify(rawPath)} resolves to ${JSON.stringify(target)}, outside jail ${JSON.stringify(root)}`,
    );
  }
  return target;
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
      assertInsideJail(jailRoot, dirname(rawPath), true);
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
