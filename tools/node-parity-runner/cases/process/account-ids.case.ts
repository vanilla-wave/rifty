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
// Each encoding's values: a Buffer or a string, and whether they decode to the utf8 ones.
for (const options of [{ encoding: 'buffer' }, { encoding: 'BUFFER' }, { encoding: 'hex' }, { encoding: 'base64' }, { encoding: 'latin1' }, { encoding: 'nope' }, { encoding: 7 }, 'buffer', null]) {
  const info = os.userInfo(options);
  const enc = typeof options?.encoding === 'string' && Buffer.isEncoding(options.encoding) ? options.encoding : 'utf8';
  console.log(JSON.stringify(options), ['username', 'homedir', 'shell'].map((key) => {
    const value = info[key];
    const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value, enc);
    return (Buffer.isBuffer(value) ? 'buffer' : typeof value) + ':' + (bytes.toString() === user[key]);
  }).join(' '), info.uid === user.uid);
}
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
