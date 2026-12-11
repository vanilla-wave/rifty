// Records GNU bash 5.2 / coreutils 9.4 (`LC_ALL=C`) pathname expansion (exit, stdout, stderr,
// tree after) inside an isolated `unshare -Urm` pure tmpfs chroot (zero host bind mounts — safe
// for destructive `rm -rf /*` cells and reproducible for root-anchored `echo`/`printf /*` cells).
// Run on Linux: `node packages/shell/fixtures/glob-pathname/capture.mjs > packages/shell/fixtures/glob-pathname/linux.json`.

import { execFileSync, spawnSync } from 'node:child_process';
import {
  copyFileSync,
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

const CELLS = [
  // Root-anchored & leading-slash single-segment patterns
  "printf '[%s]\\n' /*",
  "printf '[%s]\\n' /?",
  "printf '[%s]\\n' /[a-z]*",
  "printf '[%s]\\n' //*",
  "printf '[%s]\\n' ///*",
  "printf '[%s]\\n' /./*",
  "printf '[%s]\\n' /../*",
  "printf '[%s]\\n' $UNSET/*",
  'printf \'[%s]\\n\' "$UNSET"/*',
  "printf '[%s]\\n' ''/*",
  'printf \'[%s]\\n\' ""/*',
  // Absolute multi-segment prefixes (glob in final segment)
  "printf '[%s]\\n' /t/*",
  "printf '[%s]\\n' /t/d/*",
  "printf '[%s]\\n' /t//*",
  "printf '[%s]\\n' /t/./*",
  "printf '[%s]\\n' /t/../*",
  // Relative prefixes
  "printf '[%s]\\n' *",
  "printf '[%s]\\n' ./*",
  "printf '[%s]\\n' ../*",
  "printf '[%s]\\n' d/*",
  "printf '[%s]\\n' d//*",
  "printf '[%s]\\n' d///*",
  "printf '[%s]\\n' ./d/*",
  "printf '[%s]\\n' ld/*",
  // From `/` and nested cwd
  "cd / && printf '[%s]\\n' *",
  "cd / && printf '[%s]\\n' /*",
  "cd /t/d && printf '[%s]\\n' /*",
  "cd /t/d && printf '[%s]\\n' ../*",
  "cd /t/d && printf '[%s]\\n' ../../*",
  // Trailing slash (dirs & symlinks to dirs, excluding files/dangling/loops)
  "printf '[%s]\\n' */",
  "printf '[%s]\\n' /*/",
  "printf '[%s]\\n' //*/",
  "printf '[%s]\\n' l*/",
  "printf '[%s]\\n' /r*/",
  "printf '[%s]\\n' d/*/",
  "printf '[%s]\\n' *//",
  "printf '[%s]\\n' /*//",
  "printf '[%s]\\n' f*/",
  "printf '[%s]\\n' dangling*/",
  "printf '[%s]\\n' loop*/",
  // Multi-segment globs
  "printf '[%s]\\n' */*",
  "printf '[%s]\\n' /*/*",
  "printf '[%s]\\n' /t/*/*",
  "printf '[%s]\\n' */g",
  // Pattern in the middle of a word
  "printf '[%s]\\n' f*o",
  "printf '[%s]\\n' /t/f*o",
  "printf '[%s]\\n' /a*b",
  "printf '[%s]\\n' f?o",
  "printf '[%s]\\n' x=/*",
  "printf '[%s]\\n' x=*",
  // No match (literal pass-through)
  "printf '[%s]\\n' /nope*",
  "printf '[%s]\\n' nope*",
  "printf '[%s]\\n' /t/nope*",
  "printf '[%s]\\n' /no/such/*",
  "printf '[%s]\\n' //*nope*",
  "printf '[%s]\\n' /t/f/*",
  "printf '[%s]\\n' /a/*",
  "printf '[%s]\\n' nope*/",
  // Dotfiles
  "printf '[%s]\\n' .*",
  "printf '[%s]\\n' /.*",
  "printf '[%s]\\n' /t/.*",
  "printf '[%s]\\n' ./.*",
  "printf '[%s]\\n' d/.*",
  "printf '[%s]\\n' /.[d]*",
  // Quoted and escaped metacharacters (whole-word and adjacent to unquoted)
  "printf '[%s]\\n' '/*'",
  'printf \'[%s]\\n\' "/*"',
  "printf '[%s]\\n' '*'",
  'printf \'[%s]\\n\' "/t/"*',
  "printf '[%s]\\n' '/'*",
  'printf \'[%s]\\n\' /*""',
  'printf \'[%s]\\n\' "*"*',
  'printf \'[%s]\\n\' f"o"*',
  'printf \'[%s]\\n\' "f"*',
  "printf '[%s]\\n' 'f'*",
  "printf '[%s]\\n' f\\*",
  "printf '[%s]\\n' /\\*",
  "printf '[%s]\\n' \\/\\*",
  "printf '[%s]\\n' /\\*/",
  "printf '[%s]\\n' \\*/",
  "printf '[%s]\\n' d\\*/",
  "printf '[%s]\\n' f\\**",
  "printf '[%s]\\n' /\\a*",
  "printf '[%s]\\n' \\*",
  // Assignments, tilde, command position, and redirect targets
  'X=/*; printf \'[%s]\\n\' "$X"',
  'X=*; printf \'[%s]\\n\' "$X"',
  "X=/*; printf '[%s]\\n' $X",
  'X=f\\*; printf \'[%s]\\n\' "$X"',
  "X='a*'; printf '[%s]\\n' \"$X\"",
  "HOME=/t; printf '[%s]\\n' ~",
  "HOME=/t; printf '[%s]\\n' ~/*",
  "HOME='*'; printf '[%s]\\n' ~",
  "HOME=/t; printf '[%s]\\n' '~' \"~\"",
  "'echo' hi",
  '\\echo hi',
  'e"c"ho hi',
  "echo hi > '/t/out*'",
  'echo hi > /t/out\\*',
  'echo hi > /t/out',
  'echo hi > /t/f*o',
  'echo hi > /t/f*',
  'echo hi > /*',
  'echo hi > /a?',
  'echo hi > /nope*',
  'cat < /t/f*o',
  'cat < /t/f*',
  // Destructive root globs (isolated pure-tmpfs chroot ONLY)
  'rm -rf /*',
  'rm -rf $UNSET/*',
  'rm -rf "$UNSET"/*',
  'rm -rf //*',
  'rm -rf /./*',
  'rm -rf /../*',
  // Destructive escaped-glob cells (bash keeps all; isolated pure-tmpfs chroot ONLY)
  'rm -rf /\\*',
  'rm -rf \\/\\*',
  'rm -rf -- /\\*',
  'rm -rf /\\*/',
  'rm -rf \\*/',
  'rm -rf d\\*/',
  'rm -f /\\*',
  'mv /\\* /rd/',
  'rm -rf \\*',
  'rm -rf f\\*',
  'rm -rf f\\**',
];

// Optional extra-tree and custom-tree cells (isolated chroot).
const EXTRA_CELLS = [
  {
    id: "utf8-byte-sort: printf '[%s]\\n' /u/*",
    command: "printf '[%s]\\n' /u/*",
    extra: [
      ['/u/\uE000', 'p'],
      ['/u/\u{10000}', 'a'],
    ],
  },
  {
    id: "literal-bracket-dir: printf '[%s]\\n' [a]/*",
    command: "printf '[%s]\\n' [a]/*",
    extra: [['/t/[a]/g', 'g']],
  },
  {
    id: 'literal-bracket-dir: rm -rf [a]/*',
    command: 'rm -rf [a]/*',
    extra: [['/t/[a]/g', 'g']],
  },
  {
    id: "literal-star-dir: printf '[%s]\\n' */*",
    command: "printf '[%s]\\n' */*",
    customTree: true,
    files: [['/t/*/one', 'KEEP']],
  },
  {
    id: 'literal-star-dir: rm -rf */*',
    command: 'rm -rf */*',
    customTree: true,
    files: [['/t/*/one', 'KEEP']],
  },
  {
    id: "dotfile-only-cwd: printf '[%s]\\n' /\\*",
    command: "printf '[%s]\\n' /\\*",
    customTree: true,
    files: [
      ['/important', 'KEEP'],
      ['/t/.keep', 'keep'],
    ],
  },
  {
    id: 'dotfile-only-cwd: rm -rf /\\*',
    command: 'rm -rf /\\*',
    customTree: true,
    files: [
      ['/important', 'KEEP'],
      ['/t/.keep', 'keep'],
    ],
  },
];

// Axes-generated quote-provenance matrix (metacharacter × quoting form × position × tree × command).
const SPECIAL_TREE_FILES = [
  ['/*', 'rstar'],
  ['/\\', 'rbs'],
  ['/a', 'ra'],
  ['/rd/r', 'r'],
  ['/t/*', 'star'],
  ['/t/f*', 'fstar'],
  ['/t/[a]', 'br'],
  ['/t/\\', 'bs'],
  ['/t/\\a', 'bsa'],
  ['/t/f\\', 'fbs'],
  ['/t/?', 'q'],
  ['/t/a', 'a'],
  ['/t/!', 'bang'],
  ['/t/]', 'rbr'],
  ['/t/f', 'f'],
  ['/t/foo', 'foo'],
  ['/t/d/g', 'g'],
  ['/t/[a]d/x', 'bx'],
  ['/t/*d/x', 'sx'],
  ['/t/dest/keep', 'keep'],
  ['/t/.h', 'h'],
];

const NO_MATCH_TREE_FILES = [
  ['/important', 'KEEP'],
  ['/t/.keep', 'keep'],
];

const QUOTE_AXES_SPECS = [
  // Metacharacter × how written (final segment)
  '*',
  '\\*',
  "'*'",
  '"*"',
  "'*'*",
  '"*"*',
  'f\\*',
  'f\\**',
  "f'*'*",
  'f"*"*',
  '?',
  '\\?',
  "'?'",
  '"?"',
  'f\\?',
  '[a]',
  '\\[a]',
  "'[a]'",
  '"[a]"',
  '[f\\]',
  '[f"]"',
  "['!'a]",
  '[\\!a]',
  "[']'a]",
  '[a\\]]',
  "[a'b']",
  '[a//',
  // Backslash & trailing lone backslash
  '\\\\*',
  '\\\\?',
  '\\\\[a]',
  '/\\\\*',
  'f\\',
  '*\\',
  '\\',
  '/*\\',
  // Variable expansion (unquoted $X, quoted "$X", X='\*' then $X)
  "X='*'; printf '[%s]\\n' $X",
  "X='*'; printf '[%s]\\n' \"$X\"",
  "X='?'; printf '[%s]\\n' $X",
  "X='?'; printf '[%s]\\n' \"$X\"",
  "X='[a-z]'; printf '[%s]\\n' $X",
  "X='[a-z]'; printf '[%s]\\n' \"$X\"",
  "X='/*'; printf '[%s]\\n' $X",
  "X='/*'; printf '[%s]\\n' \"$X\"",
  "X='\\*'; printf '[%s]\\n' $X",
  "X='\\*'; printf '[%s]\\n' \"$X\"",
  "X='\\*'; printf '[%s]\\n' $X*",
  "X='\\?'; printf '[%s]\\n' $X",
  "X='\\[a]'; printf '[%s]\\n' $X",
  "X='\\'; printf '[%s]\\n' $X*",
  "X='\\\\*'; printf '[%s]\\n' $X",
  "X='/\\*'; printf '[%s]\\n' $X",
  "X='\\.'; printf '[%s]\\n' $X*",
  "X='\\d'; printf '[%s]\\n' $X/*",
  // Directory prefix & trailing slash with quoting
  "'[a]d'/*",
  '"[a]d"/*',
  '\\[a]d/*',
  '[a]d/*',
  "'*d'/*",
  '\\*d/*',
  "'*'/ ",
  '"*"/',
  '\\*/',
  "*'/'",
  '*"/"',
  "'[a]d'/*/",
  '\\[a]d/*/',
  "'.'*",
  '\\.*',
  // Root-anchored quoted/escaped metacharacters
  '/\\?',
  '/\\[a]',
  "'/'*",
  '"$UNSET"/*',
  '"/t/"*',
];

const GENERATED_QUOTE_CELLS = [];
for (const rawSpec of QUOTE_AXES_SPECS) {
  const spec = rawSpec.trimEnd();
  const cmd = spec.includes('printf ') ? spec : `printf '[%s]\\n' ${spec}`;
  GENERATED_QUOTE_CELLS.push({
    id: `special: ${cmd}`,
    command: cmd,
    customTree: true,
    files: SPECIAL_TREE_FILES,
  });
}

for (const spec of [
  'f\\*',
  'f"o"*',
  "'[a]'",
  '\\\\*',
  'f\\',
  "X='\\*'; printf '[%s]\\n' $X",
  '/\\*',
  "'/'*",
]) {
  const cmd = spec.includes('printf ') ? spec : `printf '[%s]\\n' ${spec}`;
  GENERATED_QUOTE_CELLS.push({
    id: `nomatch: ${cmd}`,
    command: cmd,
    customTree: true,
    files: NO_MATCH_TREE_FILES,
  });
}

// Mutating commands on special-literal-names tree (rm -rf, rm -f, mv ... dest/)
const SPECIAL_MUTATING = [
  'rm -rf \\*',
  'rm -f \\*',
  'mv \\* /t/dest/',
  "rm -rf '*'",
  'rm -rf "*"',
  'rm -rf f\\*',
  'rm -rf f\\**',
  'mv f\\* /t/dest/',
  'rm -rf \\[a]',
  'rm -f \\[a]',
  'rm -rf \\?',
  'rm -f \\?',
  'rm -rf \\\\*',
  'rm -f *\\',
  'rm -rf /\\*',
  'rm -f /\\*',
  'mv /\\* /rd/',
  'rm -rf /\\*/',
  'rm -rf \\*/',
  "rm -rf '[a]d'/*",
  'rm -rf "[a]d"/*',
  'rm -rf \\[a]d/*',
  'rm -rf [a]d/*',
  "rm -rf '*d'/*",
  'rm -rf \\*d/*',
  "X='\\*'; rm -rf $X",
  'X=\'*\'; rm -rf "$X"',
  "X='*'; rm -f $X",
  'rm -rf "$UNSET"/*',
  "rm -rf '/'*",
];
for (const command of SPECIAL_MUTATING) {
  GENERATED_QUOTE_CELLS.push({
    id: `special: ${command}`,
    command,
    customTree: true,
    files: SPECIAL_TREE_FILES,
  });
}
for (const command of ['rm -rf /\\*', 'rm -f \\*', 'rm -rf \\*/', "X='\\*'; rm -rf $X"]) {
  GENERATED_QUOTE_CELLS.push({
    id: `nomatch: ${command}`,
    command,
    customTree: true,
    files: NO_MATCH_TREE_FILES,
  });
}

if (process.env.RIFTY_GLOB_CHROOT_INNER !== '1') {
  // Re-exec inside an isolated user+mount namespace so tmpfs mounts and chroot work unprivileged.
  const r = spawnSync('unshare', ['-Urm', process.execPath, ...process.argv.slice(1)], {
    env: { ...process.env, LC_ALL: 'C', RIFTY_GLOB_CHROOT_INNER: '1' },
    stdio: ['inherit', 'inherit', 'inherit'],
  });
  process.exit(r.status ?? 1);
}

// Fail closed if somehow invoked with RIFTY_GLOB_CHROOT_INNER=1 in the host user namespace.
const uidMap = readFileSync('/proc/self/uid_map', 'utf8').trim();
if (/^\s*0\s+0\s+/.test(uidMap)) {
  throw new Error(`Refusing to run outside an isolated user namespace (uid_map=${uidMap})`);
}

const BASH_PATH = '/usr/bin/bash';
const RM_PATH = '/usr/bin/rm';
const MV_PATH = '/usr/bin/mv';
const CAT_PATH = '/usr/bin/cat';
const LIBS = [
  ['/lib/x86_64-linux-gnu/libtinfo.so.6', 'libtinfo.so.6'],
  ['/lib/x86_64-linux-gnu/libc.so.6', 'libc.so.6'],
  ['/lib/x86_64-linux-gnu/libselinux.so.1', 'libselinux.so.1'],
  ['/lib/x86_64-linux-gnu/libacl.so.1', 'libacl.so.1'],
  ['/lib/x86_64-linux-gnu/libattr.so.1', 'libattr.so.1'],
  ['/lib/x86_64-linux-gnu/libpcre2-8.so.0', 'libpcre2-8.so.0'],
  ['/lib64/ld-linux-x86-64.so.2', 'ld-linux-x86-64.so.2'],
];

function seedTree(root) {
  writeFileSync(join(root, 'a'), 'a');
  writeFileSync(join(root, 'ab'), 'ab');
  writeFileSync(join(root, '1'), '1');
  writeFileSync(join(root, '.dot'), 'dot');
  mkdirSync(join(root, 'rd'), { recursive: true });
  writeFileSync(join(root, 'rd', 'r'), 'r');
  symlinkSync('/rd', join(root, 'rld'));
  symlinkSync('/a', join(root, 'rlf'));
  mkdirSync(join(root, 't', 'd', 'sub'), { recursive: true });
  writeFileSync(join(root, 't', 'd', 'g'), 'g');
  writeFileSync(join(root, 't', 'd', '.dh'), 'dh');
  writeFileSync(join(root, 't', 'd', 'sub', 's'), 's');
  writeFileSync(join(root, 't', 'f'), 'f');
  writeFileSync(join(root, 't', 'foo'), 'foo');
  symlinkSync('f', join(root, 't', 'l'));
  symlinkSync('d', join(root, 't', 'ld'));
  symlinkSync('nope', join(root, 't', 'dangling'));
  symlinkSync('loop', join(root, 't', 'loop'));
  writeFileSync(join(root, 't', '.h'), 'h');
}

function seedSys(root) {
  mkdirSync(join(root, '.sys', 'bin'), { recursive: true });
  mkdirSync(join(root, '.sys', 'lib'), { recursive: true });
  copyFileSync(BASH_PATH, join(root, '.sys', 'bin', 'bash'));
  copyFileSync(RM_PATH, join(root, '.sys', 'bin', 'rm'));
  copyFileSync(MV_PATH, join(root, '.sys', 'bin', 'mv'));
  copyFileSync(CAT_PATH, join(root, '.sys', 'bin', 'cat'));
  for (const [src, name] of LIBS) copyFileSync(src, join(root, '.sys', 'lib', name));
}

function dumpTree(root) {
  const out = [];
  const walk = (p, n) => {
    const st = lstatSync(p);
    if (st.isSymbolicLink()) {
      out.push(`${n}@${readlinkSync(p)}`);
      return;
    }
    if (!st.isDirectory()) {
      out.push(`${n}=${JSON.stringify(readFileSync(p, 'utf8'))}`);
      return;
    }
    out.push(`${n}/`);
    for (const c of readdirSync(p).sort()) walk(join(p, c), `${n}/${c}`);
  };
  for (const c of readdirSync(root).sort()) {
    if (c === '.sys') continue;
    walk(join(root, c), c);
  }
  return out.join(' ');
}

function clearDir(root) {
  for (const c of readdirSync(root)) {
    rmSync(join(root, c), { recursive: true, force: true });
  }
}

const root = mkdtempSync(join(tmpdir(), 'glob-pathname-'));
execFileSync('mount', ['-t', 'tmpfs', 'tmpfs', root]);

try {
  const allCells = [
    ...CELLS.map((command) => ({
      id: undefined,
      command,
      extra: undefined,
      customTree: false,
      files: undefined,
    })),
    ...EXTRA_CELLS,
    ...GENERATED_QUOTE_CELLS,
  ];
  const cells = [];
  for (const { id, command, extra, customTree, files } of allCells) {
    clearDir(root);
    seedSys(root);
    if (customTree) {
      mkdirSync(join(root, 't'), { recursive: true });
      for (const [relPath, content] of files ?? []) {
        const full = join(root, relPath);
        mkdirSync(join(full, '..'), { recursive: true });
        writeFileSync(full, content);
      }
    } else {
      seedTree(root);
      if (extra) {
        for (const [relPath, content] of extra) {
          const full = join(root, relPath);
          mkdirSync(join(full, '..'), { recursive: true });
          writeFileSync(full, content);
        }
      }
    }

    const needsExternal = /\b(?:rm|mv|cat)\b/.test(command);
    // When no external binary is needed, delete `/.sys` inside the chroot before running `command`
    // so `/.*` observes zero harness entries in `/`.
    const prelude = needsExternal
      ? [
          'rm() { /.sys/lib/ld-linux-x86-64.so.2 --library-path /.sys/lib /.sys/bin/rm "$@"; }',
          'mv() { /.sys/lib/ld-linux-x86-64.so.2 --library-path /.sys/lib /.sys/bin/mv "$@"; }',
          'cat() { /.sys/lib/ld-linux-x86-64.so.2 --library-path /.sys/lib /.sys/bin/cat "$@"; }',
          'export LC_ALL=C',
          'cd /t',
        ].join('\n')
      : [
          '/.sys/lib/ld-linux-x86-64.so.2 --library-path /.sys/lib /.sys/bin/rm -rf /.sys',
          'export LC_ALL=C',
          'cd /t',
        ].join('\n');

    const r = spawnSync(
      '/usr/sbin/chroot',
      [
        root,
        '/.sys/lib/ld-linux-x86-64.so.2',
        '--library-path',
        '/.sys/lib',
        '/.sys/bin/bash',
        '-c',
        `${prelude}\n${command}`,
      ],
      {
        encoding: 'utf8',
        env: { LC_ALL: 'C', PATH: '/.sys/bin' },
      },
    );
    if (r.error) throw r.error;

    const stderr = r.stderr
      .replace(/^\/\.sys\/bin\/bash: line \d+: /gm, '')
      .replace(/^bash: line \d+: /gm, '')
      .replace(/^\/\.sys\/bin\/(rm|mv|cat): /gm, '$1: ');

    cells.push({
      ...(id ? { id } : {}),
      command,
      ...(extra ? { extra } : {}),
      ...(customTree ? { customTree, files } : {}),
      exit: r.status,
      stdout: r.stdout,
      stderr,
      tree: dumpTree(root),
    });
  }

  const version = (c) => execFileSync(c, ['--version'], { encoding: 'utf8' }).split('\n')[0];
  process.stdout.write(
    `${JSON.stringify(
      {
        recorded: {
          bash: version('bash'),
          coreutils: version('rm'),
          kernel: execFileSync('uname', ['-r'], { encoding: 'utf8' }).trim(),
          isolation: 'unshare -Urm pure tmpfs chroot',
        },
        cells,
      },
      null,
      2,
    )}\n`,
  );
} finally {
  execFileSync('umount', [root]);
  rmSync(root, { recursive: true, force: true });
}
