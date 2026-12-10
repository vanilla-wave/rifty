// Declared: `cpSync(dir, '', {recursive})` (`link-walk-matrix`'s skipped `"" cpTo`). Node's native
// cp takes the empty dest as libstdc++ `std::filesystem` does — a directory's copy `EINVAL` (`cp`);
// rifty answers the walk's `ENOENT` at the copy (`copyfile`). A rule of cp's own algebra, not of
// the path reading (backlog vfs/one-path-walk-for-consumers).
// Pinned both ways: Node's line as measured, rifty's as it is — either changing reds the row.
import { describe, expect, it } from 'vitest';
import { runInNode } from '../../src/run-in-node.ts';
import { runInRifty } from '../../src/run-in-rifty.ts';
import type { ParityCase } from '../../src/types.ts';

const emptyDest: ParityCase = {
  cwd: '/project',
  code: `const fs=require('fs');fs.mkdirSync('pd');fs.writeFileSync('pd/q','Q');
try{fs.cpSync('pd','',{recursive:true});console.log('ok');}
catch(e){console.log([e.code,e.syscall,e.path,e.dest].map((x)=>x===undefined?'':x).join('|'));}
console.log(fs.readdirSync('.').sort().join(','));`,
};

describe('declared: fs.cpSync of a directory to the empty path', () => {
  it("Node: libstdc++'s EINVAL (cp); rifty: the walk's ENOENT (copyfile); nothing copied", async () => {
    expect(await runInNode(emptyDest)).toBe('EINVAL|cp||\npd\n');
    expect(await runInRifty(emptyDest)).toBe('ENOENT|copyfile|pd|\npd\n');
  }, 30_000);
});
