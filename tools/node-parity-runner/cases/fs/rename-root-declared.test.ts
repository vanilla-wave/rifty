// Declared: `rename(2)` with the root as either operand (`/`, `/.`, `/..`, `//`). Linux answers
// `EBUSY` (a mount point); rifty's stores answer `EINVAL` — a `rename(2)` rule, not the path's
// reading (`askedPath` names the root right; backlog vfs/one-path-walk-for-consumers:
// `rename(from, to)` on the view). Same on main.
// Pinned both ways: Node's lines as measured, rifty's as they are — either changing reds the row.
import { describe, expect, it } from 'vitest';
import { runInNode } from '../../src/run-in-node.ts';
import { runInRifty } from '../../src/run-in-rifty.ts';
import type { ParityCase } from '../../src/types.ts';

const ROOTS = ['/', '/.', '/..', '//'];

const renameRoot: ParityCase = {
  cwd: '/project',
  code: `const fs=require('fs');fs.writeFileSync('file','f');
for(const r of ${JSON.stringify(ROOTS)})for(const [a,b] of [[r,'out'],['file',r]]){
 let out;try{fs.renameSync(a,b);out='ok';}catch(e){out=e.code+'|'+e.syscall;}console.log(a,b,out);}
console.log(fs.readdirSync('.').sort().join(','));`,
};

describe('declared: fs.renameSync with the root as an operand', () => {
  it('/, /., /.., // × from, to', async () => {
    const rows = (code: string) =>
      `${ROOTS.flatMap((r) => [`${r} out ${code}|rename`, `file ${r} ${code}|rename`]).join('\n')}\nfile\n`;
    expect(await runInNode(renameRoot)).toBe(rows('EBUSY'));
    expect(await runInRifty(renameRoot)).toBe(rows('EINVAL'));
  }, 30_000);
});
