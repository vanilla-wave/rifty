// Records GNU bash/coreutils (exit status ok or not, stdout, the strerror text in stderr, the tree after) over the links-trailing-slash tree: every reader, writer, remover and
// mover × link kind × shape, each cell on a fresh tree. `node capture.mjs > linux.json` on Linux;
// the recording host's versions are in the file.
import { execFileSync, spawnSync } from 'node:child_process';
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const NAMES = ['dir', 'chain', 'abs', 'dangling', 'loop', 'tofile', 'f', 'nothere'];
const SHAPES = ['L/', 'L/.', '/t/L/./'];
const COMMANDS = {
  cat: 'cat P',
  head: 'head -n 1 P',
  tail: 'tail -n 1 P',
  wc: 'wc -c P',
  grep: 'grep . P',
  'cat <': 'cat < P',
  find: 'find P -name s',
  'grep -r': 'grep -r . P',
  '>': 'echo x > P',
  '>>': 'echo x >> P',
  touch: 'touch P',
  rm: 'rm P',
  'rm -r': 'rm -r P',
  'mv from': 'mv P moved',
  'mv to': 'mv f P',
  'cp from': 'cp P copied',
  'cp to': 'cp f P',
  ls: 'ls -1 P',
  realpath: 'realpath P',
};
const ERRNO = [
  'Is a directory',
  'Not a directory',
  'No such file or directory',
  'Too many levels of symbolic links',
  'File exists',
  'Directory not empty',
  'Device or resource busy',
  'Invalid argument',
];

const tree = (t) => {
  mkdirSync(join(t, 'deep/sub'), { recursive: true });
  writeFileSync(join(t, 'f'), 'top\n');
  writeFileSync(join(t, 'deep/sub/s'), 's\n');
  symlinkSync('deep/sub', join(t, 'dir'));
  symlinkSync('dir', join(t, 'chain'));
  symlinkSync(join(t, 'deep/sub'), join(t, 'abs'));
  symlinkSync('nope', join(t, 'dangling'));
  symlinkSync('loop', join(t, 'loop'));
  symlinkSync('f', join(t, 'tofile'));
};
const dump = (t) => {
  const out = [];
  const walk = (p, n) => {
    const s = lstatSync(p);
    if (s.isSymbolicLink()) out.push(`${n}@${readlinkSync(p).split(t).join('/t')}`);
    else if (s.isDirectory()) {
      out.push(`${n}/`);
      for (const c of readdirSync(p).sort()) walk(join(p, c), `${n}/${c}`);
    } else out.push(`${n}=${JSON.stringify(readFileSync(p, 'utf8'))}`);
  };
  for (const c of readdirSync(t).sort()) walk(join(t, c), c);
  return out.join(' ');
};

const root = mkdtempSync(join(tmpdir(), 'lts-'));
const cells = [];
for (const [cmd, line] of Object.entries(COMMANDS))
  for (const name of NAMES)
    for (const shape of SHAPES) {
      const t = join(root, 't');
      rmSync(t, { recursive: true, force: true });
      mkdirSync(t);
      tree(t);
      const p = shape.replace('L', name).replace('/t/', `${t}/`);
      const r = spawnSync('bash', ['-c', line.replace('P', p)], { cwd: t, encoding: 'utf8' });
      const fix = (s) => s.split(t).join('/t');
      cells.push({
        cmd,
        name,
        shape,
        command: line.replace('P', shape.replace('L', name)),
        ok: r.status === 0,
        stdout: fix(r.stdout),
        errno: ERRNO.find((e) => r.stderr.includes(e)) ?? (r.stderr === '' ? '' : 'other'),
        stderr: fix(r.stderr),
        tree: dump(t),
      });
    }
rmSync(root, { recursive: true, force: true });
const version = (c) => execFileSync(c, ['--version'], { encoding: 'utf8' }).split('\n')[0];
process.stdout.write(
  `${JSON.stringify({ recorded: { bash: version('bash'), coreutils: version('ls'), find: version('find'), grep: version('grep'), kernel: execFileSync('uname', ['-r'], { encoding: 'utf8' }).trim() }, cells }, null, 1)}\n`,
);
