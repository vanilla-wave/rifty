// A FileHandle dropped open, then collected: Node closes its fd and warns (once the deprecation). Run on both
// sides by unclosed-filehandle.test.ts with the side's `fs` and `process`; prints the rows.
export async function run(fs, proc, cwd) {
  const rows = [];
  proc.on('warning', (w) =>
    rows.push(`warning ${w.name} ${w.code} ${w.message.replace(/\d+/, 'N')}`),
  );
  const file = `${cwd}/unclosed.txt`;
  fs.writeFileSync(file, 'x');
  const kept = await fs.promises.open(file);
  const fds = [];
  for (let i = 0; i < 2; i++) {
    let fh = await fs.promises.open(file);
    fds.push(fh.fd);
    fh = null;
  }
  for (let i = 0; i < 10 && rows.length < 3; i++) {
    globalThis.gc();
    await new Promise((r) => setTimeout(r, 10));
  }
  for (const fd of fds) {
    try {
      fs.fstatSync(fd);
      rows.push('dropped fd open');
    } catch (e) {
      rows.push(`dropped fd ${e.code}`);
    }
  }
  rows.push(`kept fd ${typeof fs.fstatSync(kept.fd).size}`);
  await kept.close();
  return rows.sort();
}
