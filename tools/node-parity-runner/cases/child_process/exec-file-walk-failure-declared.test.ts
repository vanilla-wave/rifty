// Declared: `spawn`/`execFile` of a path whose walk fails with other than ENOENT. Linux's execve:
// `ELOOP` (a link loop on the way, links past 40), `ENOTDIR` (a file before a `/`, or before a
// `..`); Node throws `spawn <code>` (errno, `syscall: 'spawn'`) at the call. rifty's lookup
// (`packages/shell/src/child-commands.ts` `statLookup`) rethrows the walk's own `VfsError` for
// `ELOOP` (code only) and reads `ENOTDIR` as an `'error'` `ENOENT`. Main: the loop and `plain/x`
// the same; `plain/../prog`, `FL/../prog` and the 41 links started `prog`/`sh` (`..` cut by name).
// A lookup rule of that consumer (backlog vfs/one-path-walk-for-consumers: `lookup(asked)`).
// Pinned both ways: Node's lines as measured, rifty's as they are — either changing reds the row.
import { describe, expect, it } from 'vitest';
import { runInNode } from '../../src/run-in-node.ts';
import { runInRifty } from '../../src/run-in-rifty.ts';
import type { ParityCase } from '../../src/types.ts';

const CELLS = ['LOOP1/x', 'plain/x', 'plain/../prog', 'FL/../prog', '(M/..)x41/sh'];

const walkFailures: ParityCase = {
  cwd: '/project',
  code: `const cp=require('node:child_process');const fs=require('node:fs');
fs.symlinkSync('LOOP2','LOOP1');fs.symlinkSync('LOOP1','LOOP2');fs.writeFileSync('plain','');
fs.symlinkSync('plain','FL');fs.writeFileSync('prog','#!/bin/sh\\n');fs.mkdirSync('d');fs.symlinkSync('d','M');
const ROOT=fs.realpathSync('.');const UP='/..'.repeat(ROOT.split('/').filter(Boolean).length);
const real=(c)=>c.startsWith('(M/..)x41')?ROOT+'/M/..'.repeat(41)+UP+'/bin/sh':ROOT+'/'+c;
const show=(e)=>[e.constructor.name,e.code,e.errno,e.syscall,e.message.replace(ROOT,'<root>').slice(0,40)].join('|');
(async()=>{for(const c of ${JSON.stringify(CELLS)}){
 console.log(c,await new Promise((r)=>{try{cp.execFile(real(c),[],(e)=>r(e?'error '+e.code:'ran'));}catch(e){r('throws '+show(e));}}));
}
 // Control: one start rifty makes (its physical-Worker count).
 console.log('control',await new Promise((r)=>cp.execFile(process.execPath,['-e','console.log(1)'],(e,o)=>r(e?e.code:o.trim()))));
})();`,
  kind: 'child-worker',
  expectedPhysicalWorkers: 1,
};

describe('declared: execFile of a path whose walk fails with ELOOP or ENOTDIR', () => {
  it(CELLS.join(', '), async () => {
    expect(await runInNode(walkFailures)).toBe(
      [
        'LOOP1/x throws Error|ELOOP|-40|spawn|spawn ELOOP',
        'plain/x throws Error|ENOTDIR|-20|spawn|spawn ENOTDIR',
        'plain/../prog throws Error|ENOTDIR|-20|spawn|spawn ENOTDIR',
        'FL/../prog throws Error|ENOTDIR|-20|spawn|spawn ENOTDIR',
        '(M/..)x41/sh throws Error|ELOOP|-40|spawn|spawn ELOOP',
        'control 1',
        '',
      ].join('\n'),
    );
    expect(await runInRifty(walkFailures)).toBe(
      [
        'LOOP1/x throws VfsError|ELOOP|||ELOOP: <root>/LOOP1/x',
        'plain/x error ENOENT',
        'plain/../prog error ENOENT',
        'FL/../prog error ENOENT',
        '(M/..)x41/sh throws VfsError|ELOOP|||ELOOP: <root>/M',
        'control 1',
        '',
      ].join('\n'),
    );
  }, 60_000);
});
