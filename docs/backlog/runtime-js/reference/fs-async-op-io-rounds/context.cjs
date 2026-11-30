// The `setImmediate` buffer mutation by calling context: `node context.cjs <main|timer|immediate|poll>
// <cb|promise|append>` prints the file's bytes (one fresh dir per run, removed). N runs per cell.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const [ctx, api] = process.argv.slice(2);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r-'));
const f = path.join(dir, 'f');
const b = new Uint8Array([1, 2, 3]);
const done = () => {
  process.stdout.write(`${[...fs.readFileSync(f)].join(',')}\n`);
  fs.rmSync(dir, { recursive: true });
};
const call = () => {
  if (api === 'cb') fs.writeFile(f, b, () => setTimeout(done, 20));
  else if (api === 'append') fs.appendFile(f, b, () => setTimeout(done, 20));
  else fs.promises.writeFile(f, b).then(() => setTimeout(done, 20));
  setImmediate(() => b.fill(9));
};
if (ctx === 'main') call();
else if (ctx === 'timer') setTimeout(call, 1);
else if (ctx === 'immediate') setImmediate(call);
else fs.stat('.', call);
