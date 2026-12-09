import type { ParityCase } from '../../src/types.ts';

/**
 * `util.promisify` over fs's callbacks of more than one value: `read`/`readv`/`write`/`writev` resolve the named
 * object Node's `customPromisifyArgs` gives (writev's second name is `buffer`), `exists` its own custom; then
 * write-file-atomic's sequence (pnpm's lockfile write: open, write at 0, fsync, close, rename).
 */
const c: ParityCase = {
  code: `
const fs = require('node:fs');
const { promisify } = require('node:util');
const show = (r) => typeof r === 'object' && r !== null
  ? Object.keys(r).join(',') + ' ' + Object.values(r).map((v) => Buffer.isBuffer(v) ? 'buffer:' + v.toString('latin1') : Array.isArray(v) ? 'array:' + v.length : String(v)).join(' ')
  : typeof r + ' ' + r;
(async () => {
  fs.writeFileSync('f', 'abcdef');
  const fd = fs.openSync('f', 'r+');
  console.log('write', show(await promisify(fs.write)(fd, Buffer.from('XY'), 0, 2, 0)));
  console.log('write string', show(await promisify(fs.write)(fd, 'Z', 5)));
  console.log('read', show(await promisify(fs.read)(fd, Buffer.alloc(3), 0, 3, 0)));
  console.log('writev', show(await promisify(fs.writev)(fd, [Buffer.from('1'), Buffer.from('2')], 2)));
  console.log('readv', show(await promisify(fs.readv)(fd, [Buffer.alloc(2), Buffer.alloc(2)], 0)));
  console.log('exists', await promisify(fs.exists)('f'), await promisify(fs.exists)('missing'));
  console.log('fsync', await promisify(fs.fsync)(fd), await promisify(fs.fdatasync)(fd));
  fs.closeSync(fd);
  const names = Object.keys(fs).filter((k) => typeof fs[k] === 'function' && fs[k][promisify.custom]);
  console.log('custom', names.join(','));
  // write-file-atomic 7.0.1 (pnpm 11)
  const tmp = 'lock.yaml.123';
  const t = await promisify(fs.open)(tmp, 'w', undefined);
  const data = Buffer.from('lockfileVersion: 9.0\\n');
  console.log('wfa write', show(await promisify(fs.write)(t, data, 0, data.length, 0)));
  await promisify(fs.fsync)(t);
  await promisify(fs.close)(t);
  await promisify(fs.rename)(tmp, 'lock.yaml');
  console.log('wfa', JSON.stringify(fs.readFileSync('lock.yaml', 'utf8')), fs.existsSync(tmp));
})();
`,
};

export default c;
