import { renderToString } from 'solid-js/web';
import { describe, expect, it } from 'vitest';
import { NodeModulesCache } from '../glue/node-modules-cache.ts';
import { FileExplorer } from './FileExplorer.tsx';

const enc = new TextEncoder();

const entries = new Map<string, { isDirectory: boolean; data?: Uint8Array }>([
  ['/workspace', { isDirectory: true }],
  ['/workspace/README.md', { isDirectory: false, data: enc.encode('# Rifty\n') }],
  ['/workspace/src', { isDirectory: true }],
  ['/workspace/src/main.ts', { isDirectory: false, data: enc.encode('console.log(1)\n') }],
]);

const vfs = {
  readOnly: true,
  existsSync(path: string): boolean {
    return entries.has(path);
  },
  readFileBytesSync(path: string): Uint8Array {
    const entry = entries.get(path);
    if (!entry || entry.isDirectory) throw new Error(`ENOENT ${path}`);
    return entry.data ?? new Uint8Array();
  },
  readdirSync(path: string) {
    const prefix = `${path}/`;
    return [...entries.keys()]
      .filter((candidate) => candidate.startsWith(prefix))
      .map((candidate) => candidate.slice(prefix.length))
      .filter((rest) => rest.length > 0 && !rest.includes('/'))
      .map((name) => {
        const entry = entries.get(`${prefix}${name}`);
        if (!entry) throw new Error(`missing ${prefix}${name}`);
        return { name, isDirectory: entry.isDirectory, isFile: !entry.isDirectory };
      });
  },
  statSync(path: string) {
    const entry = entries.get(path);
    if (!entry) throw new Error(`ENOENT ${path}`);
    return {
      isFile: !entry.isDirectory,
      isDirectory: entry.isDirectory,
      size: entry.data?.byteLength ?? 0,
    };
  },
  writeFileSync(): void {
    throw new Error('read-only');
  },
  mkdirSync(): void {
    throw new Error('read-only');
  },
  rmSync(): void {
    throw new Error('read-only');
  },
  renameSync(): void {
    throw new Error('read-only');
  },
};

const mutations = {
  createFile: () => Promise.resolve(),
  createDir: () => Promise.resolve(),
  deletePath: () => Promise.resolve(),
  renamePath: () => Promise.resolve(),
  renameMany: () => Promise.resolve(),
  copyTree: () => Promise.resolve(),
  writeFile: () => Promise.resolve(),
  writeFiles: () => Promise.resolve(),
};

describe('FileExplorer owner-routed file manager affordances', () => {
  it('labels an admitted empty workspace as empty instead of still loading', () => {
    const html = renderToString(() =>
      FileExplorer({
        vfs: { ...vfs, readdirSync: () => [] },
        mutations,
        root: '/workspace',
        visible: true,
        onOpenFile: () => {},
      }),
    );

    expect(html).toContain('No files yet');
    expect(html).not.toContain('Loading the workspace');
  });

  it('renders owner-mode create and row mutation controls without exposing snapshot writes', () => {
    const html = renderToString(() =>
      FileExplorer({
        vfs,
        mutations,
        root: '/workspace',
        visible: true,
        gitStatus: new Map([
          ['/workspace/README.md', ' M'],
          ['/workspace/src/main.ts', ' M'],
          ['/workspace/src/new.ts', '??'],
        ]),
        onOpenFile: () => {},
        onDownloadFile: () => {},
        onCompareFiles: () => {},
        onCompareWithHead: () => {},
      }),
    );

    expect(html).toContain('aria-label="New file"');
    expect(html).toContain('aria-label="New folder"');
    expect(html).toContain('aria-label="Rename src"');
    expect(html).toContain('aria-label="Delete src"');
    expect(html).toContain('aria-label="Download README.md"');
    expect(html).not.toContain('aria-label="Download src"');
    expect(html).toContain('data-mode="owner"');
    expect(html).not.toContain('read-only');
  });

  it('renders a link row with its target and no mutation or open affordance (ADR-0596)', () => {
    const html = renderToString(() =>
      FileExplorer({
        vfs: {
          ...vfs,
          readdirSync: () => [
            { name: 'lib', isFile: false, isDirectory: false, isSymbolicLink: true },
          ],
          readlinkSync: () => '../lib',
        },
        mutations,
        root: '/workspace',
        visible: true,
        // git 2.43: an untracked link is `?? lib`, as a file.
        gitStatus: new Map([['/workspace/lib', '??']]),
        onOpenFile: () => {},
        onDownloadFile: () => {},
      }),
    );

    expect(html).toContain('data-kind="link"');
    expect(html).toContain('data-target="../lib"');
    expect(html).toContain('rf-row__gitbadge');
    expect(html).not.toContain('aria-label="Delete lib"');
    expect(html).not.toContain('aria-label="Download lib"');
  });

  it('keeps node_modules rows out of owner mutation affordances', () => {
    const html = renderToString(() =>
      FileExplorer({
        vfs,
        mutations,
        root: '/workspace',
        visible: true,
        nodeModules: {
          cache: new NodeModulesCache({
            readdir: () => Promise.resolve([]),
            readFile: () => Promise.resolve({ size: 0, content: null }),
            dispose: () => {},
          }),
          present: true,
          root: '/workspace',
        },
        onOpenFile: () => {},
      }),
    );

    // The injected node_modules row renders dimmed and non-draggable…
    expect(html).toContain('rf-row__name">node_modules<');
    expect(html).toContain('data-dim="true"');
    expect(html).toContain('draggable="false"');
    // …with none of the owner mutation affordances its mutable siblings get.
    expect(html).toContain('aria-label="Rename src"');
    expect(html).not.toContain('aria-label="Rename node_modules"');
    expect(html).not.toContain('aria-label="Delete node_modules"');
    expect(html).not.toContain('aria-label="New file in node_modules"');
  });

  it('renders rifty-git file badges and ancestor folder tint', () => {
    const html = renderToString(() =>
      FileExplorer({
        vfs,
        root: '/workspace',
        visible: true,
        gitStatus: new Map([
          ['/workspace/README.md', ' M'],
          ['/workspace/src/main.ts', ' M'],
          ['/workspace/src/new.ts', '??'],
        ]),
        onOpenFile: () => {},
      }),
    );

    expect(html).toContain('data-git="modified"');
    expect(html).toContain('title="rifty-git status: descendant modified"');
    expect(html).toContain('aria-label="rifty-git status: M modified"');
  });
});
