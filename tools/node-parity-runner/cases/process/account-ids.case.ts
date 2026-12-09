import type { ParityCase } from '../../src/types.ts';

// The uid family and os.userInfo() read one account. Read in a node child, a
// rifty process of its own: the default kind's guest sees the harness host's
// `process`, whose uid is the host's.
const CHECKS = `
const os = require('node:os');
const user = os.userInfo();
console.log(process.getuid() === user.uid, process.geteuid() === user.uid);
console.log(process.getgid() === user.gid, process.getegid() === user.gid);
const groups = process.getgroups();
console.log(Array.isArray(groups), groups.includes(process.getgid()));
console.log(Object.keys(user), Object.keys(os.userInfo({ encoding: 'buffer' })));
`;

const c: ParityCase = {
  code: `
const child = require('node:child_process').spawn('node', ['-e', ${JSON.stringify(CHECKS)}], {
  stdio: 'inherit',
});
child.on('close', (code) => console.log('exit', code));
`,
  kind: 'child-worker',
  expectedPhysicalWorkers: 1,
};

export default c;
