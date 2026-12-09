/**
 * Symbolic links (ADR-0596) in the agent's file tools and resource discovery, over a real Memory
 * VFS with real links. Expected shapes probed on Linux (`src/linked -> ../shared`,
 * `src/alias.ts -> a.ts`, `src/loop -> ..`, `src/broken -> nowhere`):
 *  - GNU findutils `find src`: every link listed, none descended.
 *  - GNU grep 3.11 `grep -r TODO src`: `src/a.ts` only (links met in recursion skipped);
 *    `grep -r TODO src/linked`: `src/linked/s.ts` (a named link followed).
 *  - Node 24 `fs.globSync('**\/*.ts')`: `shared/s.ts`, `src/a.ts`, `src/alias.ts`.
 *  - Pi 1.6.0 resource discovery classes a link by `statSync` (followed), skips a broken one.
 */
import { describe, expect, it } from 'vitest';
import { memoryProject } from './fixtures/memory-project.ts';
import { glob, grep, list } from './project-tools/index.ts';
import { loadResources } from './resources.ts';
import type { AgentHost } from './types.ts';

const tree = { '/work/src/a.ts': 'TODO\n', '/work/shared/s.ts': 'TODO\n' };
const links = {
  '/work/src/linked': '../shared',
  '/work/src/alias.ts': 'a.ts',
  '/work/src/loop': '..',
  '/work/src/broken': 'nowhere',
};

describe('agent file tools over links', () => {
  it('list shows each link with its target and never descends one (find)', async () => {
    const { project } = await memoryProject(tree, { links });
    expect((await list(project, 'src')).entries).toEqual([
      { path: 'src/a.ts', kind: 'file' },
      { path: 'src/alias.ts', kind: 'link', target: 'a.ts' },
      { path: 'src/broken', kind: 'link', target: 'nowhere' },
      { path: 'src/linked', kind: 'link', target: '../shared' },
      { path: 'src/loop', kind: 'link', target: '..' },
    ]);
  });

  it('glob matches link names, no descent through a dir link (Node fs.globSync)', async () => {
    const { project } = await memoryProject(tree, { links });
    expect((await glob(project, '**/*.ts')).paths.sort()).toEqual([
      'shared/s.ts',
      'src/a.ts',
      'src/alias.ts',
    ]);
  });

  it('grep skips links in the walk, follows a named one (GNU grep -r)', async () => {
    const { project } = await memoryProject(tree, { links });
    expect((await grep(project, { pattern: 'TODO', path: 'src' })).matches).toEqual([
      { path: 'src/a.ts', line: 1, text: 'TODO' },
    ]);
    expect((await grep(project, { pattern: 'TODO', path: 'src/linked' })).matches).toEqual([
      { path: 'src/linked/s.ts', line: 1, text: 'TODO' },
    ]);
    expect((await grep(project, { pattern: 'TODO', path: 'src/alias.ts' })).matches).toEqual([
      { path: 'src/alias.ts', line: 1, text: 'TODO' },
    ]);
  });
});

describe('resource discovery over links (Pi statSync)', () => {
  it('reads a linked context file and a skill behind a dir link; a broken link is skipped', async () => {
    const { project } = await memoryProject(
      {
        '/work/docs/agents.md': 'Be brief.\n',
        '/work/shared-skills/deploy/SKILL.md':
          '---\nname: deploy\ndescription: Deploy the app\n---\nRun it.\n',
      },
      {
        links: {
          '/work/AGENTS.md': 'docs/agents.md',
          '/work/.pi/skills/deploy': '../../shared-skills/deploy',
          '/work/.pi/skills/gone': '../../nowhere',
        },
      },
    );
    const capabilities = { files: project.files };
    const host: AgentHost = {
      root: '/work',
      capabilities: () => capabilities,
      close: async () => {},
    };
    const report = await loadResources('/work', capabilities, { host });
    expect(report.contextFiles).toEqual([{ path: '/work/AGENTS.md', content: 'Be brief.\n' }]);
    expect(report.skills.map((skill) => [skill.name, skill.filePath])).toEqual([
      ['deploy', '/work/.pi/skills/deploy/SKILL.md'],
    ]);
    expect(report.diagnostics).toEqual([]);
  });
});
