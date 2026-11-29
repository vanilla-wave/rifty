// The node-file carrier's path: `node <file>` as a `child_process.spawn` child (cwd as the runner's);
// prints the child's stdout, then witness.txt when the child closed and 200 ms later.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const read = () =>
  fs.existsSync('witness.txt') ? fs.readFileSync('witness.txt', 'utf8') : 'absent';
const child = spawn('node', [process.argv[2]], { stdio: ['ignore', 'pipe', 'inherit'] });
let out = '';
child.stdout.setEncoding('utf8').on('data', (c) => {
  out += c;
});
child.on('close', (code) => {
  const atClose = read();
  setTimeout(() => {
    process.stdout.write(`${out}child-exit=${code} w@close=${atClose} w@200ms=${read()}\n`);
  }, 200);
});
