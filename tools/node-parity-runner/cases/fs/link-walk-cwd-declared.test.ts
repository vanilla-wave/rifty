// Declared: rifty's cwd is a path, not a held directory (backlog runtime-js/cwd-held-directory).
// Once the cwd's directory is removed or renamed, Linux still walks from it; rifty's walks from its
// old name fail.
// Pinned both ways: Node's lines as measured, rifty's as they are — either changing reds the row.
import { describe, expect, it } from 'vitest';
import { runInNode } from '../../src/run-in-node.ts';
import { runInRifty } from '../../src/run-in-rifty.ts';
import type { ParityCase } from '../../src/types.ts';

const removedCwd: ParityCase = {
  cwd: '/project',
  code: `const process=require('process');const fs=require('fs');
const ROOT=fs.realpathSync('.');
const t=(f)=>{try{const v=f();return v===undefined?'ok':JSON.stringify(v).split(ROOT).join('R');}
 catch(e){return [e.code,e.syscall,String(e.path).split(ROOT).join('R')].join('|');}};
fs.mkdirSync('w/a',{recursive:true});fs.writeFileSync('w/f','F');process.chdir('w/a');
console.log('rm -rf ..',t(()=>fs.rmSync('..',{recursive:true,force:true})));
console.log('cwd',t(()=>process.cwd()));
console.log('stat .',t(()=>fs.statSync('.').isDirectory()));
console.log('mkdir ../n',t(()=>fs.mkdirSync('../n')));
process.chdir(ROOT);console.log('w',JSON.stringify(fs.readdirSync('w')));`,
};

const renamedCwd: ParityCase = {
  cwd: '/project',
  code: `const process=require('process');const fs=require('fs');
const ROOT=fs.realpathSync('.');
const t=(f)=>{try{const v=f();return v===undefined?'ok':JSON.stringify(v).split(ROOT).join('R');}
 catch(e){return [e.code,e.syscall,String(e.path).split(ROOT).join('R')].join('|');}};
fs.mkdirSync('w/a',{recursive:true});process.chdir('w/a');
console.log('mv',t(()=>fs.renameSync(ROOT+'/w/a',ROOT+'/w/b')));
console.log('cwd',t(()=>process.cwd()));
console.log('write x',t(()=>fs.writeFileSync('x','X')));
console.log('readdir .',t(()=>fs.readdirSync('.')));
process.chdir(ROOT);console.log('w/b',JSON.stringify(fs.readdirSync('w/b')));`,
};

describe('declared: a removed or renamed cwd is walked from by Linux, not by rifty', () => {
  it('rm -rf .. from inside, then the cwd', async () => {
    expect(await runInNode(removedCwd)).toBe(
      [
        'rm -rf .. ENOTEMPTY|rm|..',
        'cwd ENOENT|uv_cwd|undefined',
        'stat . true',
        'mkdir ../n ok',
        'w ["n"]',
      ].join('\n') + '\n',
    );
    expect(await runInRifty(removedCwd)).toBe(
      [
        'rm -rf .. ok',
        'cwd "R/w/a"',
        'stat . ENOENT|stat|.',
        'mkdir ../n ENOENT|mkdir|../n',
        'w []',
      ].join('\n') + '\n',
    );
  }, 30_000);

  it('the cwd renamed', async () => {
    expect(await runInNode(renamedCwd)).toBe(
      ['mv ok', 'cwd "R/w/b"', 'write x ok', 'readdir . ["x"]', 'w/b ["x"]'].join('\n') + '\n',
    );
    expect(await runInRifty(renamedCwd)).toBe(
      [
        'mv ok',
        'cwd "R/w/a"',
        'write x ENOENT|open|x',
        'readdir . ENOENT|scandir|.',
        'w/b []',
      ].join('\n') + '\n',
    );
  }, 30_000);
});
