// Declared: the empty path (`fs/link-walk-matrix`'s `""` axis) with another argument Node refuses.
// Node checks every argument before the path (`ERR_INVALID_ARG_*`, `ERR_OUT_OF_RANGE`); rifty's
// members read the path first (`ENOENT`/`EINVAL` from the walk), or skip the check (`mkdtemp`
// creates a directory). Main answered none of these cells as Node either (another errno, or ok):
// each member's own checks, not the path reading (backlog vfs/one-path-walk-for-consumers «Argument
// checks after the path»). Pinned both ways: Node's lines live, rifty's as they are — either
// changing reds the row.
import { describe, expect, it } from 'vitest';
import { runInNode } from '../../src/run-in-node.ts';
import { runInRifty } from '../../src/run-in-rifty.ts';
import type { ParityCase } from '../../src/types.ts';

const CELLS: Record<string, string> = {
  'readFile flag': "fs.readFileSync('',{flag:'bad'})",
  'readFile encoding': "fs.readFileSync('',{encoding:'bad'})",
  'writeFile null': "fs.writeFileSync('',null)",
  'writeFile number': "fs.writeFileSync('',1)",
  'writeFile encoding': "fs.writeFileSync('','x',{encoding:'bad'})",
  'appendFile null': "fs.appendFileSync('',null)",
  'readlink encoding': "fs.readlinkSync('',{encoding:'bad'})",
  'readdir encoding': "fs.readdirSync('',{encoding:'bad'})",
  'mkdir recursive': "fs.mkdirSync('',{recursive:'x'})",
  'rmdir maxRetries': "fs.rmdirSync('',{maxRetries:-1})",
  'open flags': "fs.openSync('','bad')",
  'copyFile mode': "fs.copyFileSync('','',-1)",
  'copyFile dest': "fs.copyFileSync('',1)",
  'rename dest': "fs.renameSync('',1)",
  'link dest': "fs.linkSync('',1)",
  mkdtemp: "fs.mkdtempSync('')",
  'mkdtemp encoding': "fs.mkdtempSync('',{encoding:'bad'})",
};

const argumentChecks: ParityCase = {
  cwd: '/project',
  code: `const fs=require('node:fs');
for(const [k,f] of Object.entries({${Object.entries(CELLS)
    .map(([k, c]) => `${JSON.stringify(k)}:()=>${c}`)
    .join(
      ',',
    )}})){let r;try{f();r='ok'}catch(e){r=e.code+(e.syscall?'|'+e.syscall:'')}console.log(k,'=>',r)}
console.log('entries',fs.readdirSync('.').length);`,
};

describe('declared: the empty path with another argument Node refuses first', () => {
  it(Object.keys(CELLS).join(', '), async () => {
    const rows = (answer: Record<string, string>, entries: number) =>
      `${Object.keys(CELLS)
        .map((k) => `${k} => ${answer[k]}`)
        .join('\n')}\nentries ${entries}\n`;
    expect(await runInNode(argumentChecks)).toBe(
      rows(
        {
          'readFile flag': 'ERR_INVALID_ARG_VALUE',
          'readFile encoding': 'ERR_INVALID_ARG_VALUE',
          'writeFile null': 'ERR_INVALID_ARG_TYPE',
          'writeFile number': 'ERR_INVALID_ARG_TYPE',
          'writeFile encoding': 'ERR_INVALID_ARG_VALUE',
          'appendFile null': 'ERR_INVALID_ARG_TYPE',
          'readlink encoding': 'ERR_INVALID_ARG_VALUE',
          'readdir encoding': 'ERR_INVALID_ARG_VALUE',
          'mkdir recursive': 'ERR_INVALID_ARG_TYPE',
          'rmdir maxRetries': 'ERR_OUT_OF_RANGE',
          'open flags': 'ERR_INVALID_ARG_VALUE',
          'copyFile mode': 'ERR_OUT_OF_RANGE',
          'copyFile dest': 'ERR_INVALID_ARG_TYPE',
          'rename dest': 'ERR_INVALID_ARG_TYPE',
          'link dest': 'ERR_INVALID_ARG_TYPE',
          mkdtemp: 'EINVAL|mkdtemp',
          'mkdtemp encoding': 'ERR_INVALID_ARG_VALUE',
        },
        0,
      ),
    );
    expect(await runInRifty(argumentChecks)).toBe(
      rows(
        {
          'readFile flag': 'EINVAL|open',
          'readFile encoding': 'ENOENT|open',
          'writeFile null': 'ENOENT|open',
          'writeFile number': 'ENOENT|open',
          'writeFile encoding': 'ERR_UNKNOWN_ENCODING',
          'appendFile null': 'ENOENT|open',
          'readlink encoding': 'ENOENT|readlink',
          'readdir encoding': 'ENOENT|scandir',
          'mkdir recursive': 'ENOENT|mkdir',
          'rmdir maxRetries': 'ENOENT|rmdir',
          'open flags': 'EINVAL|open',
          'copyFile mode': 'EINVAL|copyfile',
          'copyFile dest': 'ENOENT|copyfile',
          'rename dest': 'undefined',
          'link dest': 'undefined',
          mkdtemp: 'ok',
          'mkdtemp encoding': 'ok',
        },
        2,
      ),
    );
  }, 60_000);
});
