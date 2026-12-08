import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkLockfileRegistry, fingerprint, repoPaths } from './lockfile-registry.mjs';

const FOREIGN = 'https://registry.example.invalid';
const NPM = 'https://registry.npmjs.org';
const ALLOWED = '(allowed: registry.npmjs.org, loopback, *.test)';
const lines = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const HOST_ADVICE =
  'a registry mirror: rewrite the host to https://registry.npmjs.org (keep integrity; npm ci verifies); a git/URL dependency: not allowed in committed locks, use a registry version';
const lineIn = (text: string, needle: string) =>
  text.slice(0, text.indexOf(needle)).split('\n').length;
const esc = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
// A refusal names carrier, digest of the refused origin/host/value and its first location —
// never the value itself (public CI logs, ADR-0583). `at` unchecked here: own tests below.
const refusalOf = (head: string, label: string, tail: string) =>
  new RegExp(`^${esc(`${head} (${fingerprint(label)}, first at `)}[^)]+\\) ${esc(tail)}$`, 'u');
const onHost = (carrier: string, n: number, host = 'https://registry.example.invalid') =>
  expect.stringMatching(
    refusalOf(
      `${carrier}: ${lines(n, 'address line', 'address lines')} on a foreign origin`,
      host,
      `${ALLOWED} — ${HOST_ADVICE}`,
    ),
  );
const unreadable = (carrier: string, n: number, value: string) =>
  expect.stringMatching(
    refusalOf(
      `${carrier}: ${lines(n, 'unreadable address value', 'unreadable address values')}`,
      value,
      '(neither a URL nor a declared non-network form: file:, link:, workspace:, github:, rifty:, relative path)',
    ),
  );
const gitDep = (carrier: string, n: number, host: string) =>
  expect.stringMatching(
    refusalOf(
      `${carrier}: ${lines(n, 'git dependency address', 'git dependency addresses')} on a host`,
      host,
      '(git/URL dependencies are not allowed in committed locks: the host may be internal; use a registry version)',
    ),
  );

const packageLock = (origin: string, minified = false) => {
  const lock = {
    name: 'fixture',
    lockfileVersion: 3,
    requires: true,
    packages: {
      '': { name: 'fixture', dependencies: { ms: '2.1.3', debug: '4.4.1' } },
      'node_modules/ms': {
        version: '2.1.3',
        resolved: `${origin}/ms/-/ms-2.1.3.tgz`,
        integrity: 'sha512-x',
        funding: { url: 'https://github.com/sponsors/someone' },
      },
      'node_modules/debug': {
        version: '4.4.1',
        resolved: `${origin}/debug/-/debug-4.4.1.tgz`,
        integrity: 'sha512-y',
      },
      'node_modules/local': { resolved: 'file:../local', link: true },
    },
  };
  return minified ? JSON.stringify(lock) : `${JSON.stringify(lock, null, 2)}\n`;
};

const pnpmLock = (origin: string) => `lockfileVersion: '9.0'

packages:

  ms@2.1.3:
    resolution: {integrity: sha512-x, tarball: ${origin}/ms/-/ms-2.1.3.tgz}

  debug@4.4.1:
    resolution:
      integrity: sha512-y
      tarball: ${origin}/debug/-/debug-4.4.1.tgz
    deprecated: Package no longer supported. Contact Support at https://www.npmjs.com/support for more info.
`;

const yarnLock = (origin: string) => `# yarn lockfile v1

ms@^2.1.3:
  version "2.1.3"
  resolved "${origin}/ms/-/ms-2.1.3.tgz#abc"
  integrity sha512-x
`;

const snapshot = (origin: string) =>
  gzipSync(
    JSON.stringify({
      version: 3,
      templateId: 'vite',
      lockfile: packageLock(origin),
      nodeModules: {},
    }),
  );

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'lockfile-registry-'));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function put(path: string, bytes: string | Buffer) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), bytes);
  return path;
}

function check(paths: string[]) {
  return checkLockfileRegistry(root, paths);
}

describe('committed lockfiles pin only registry.npmjs.org', () => {
  it('passes clean locks of every format; funding, file: and deprecation URLs are not addresses', () => {
    const paths = [
      put('a/package-lock.json', packageLock(NPM)),
      put('b/npm-shrinkwrap.json', packageLock(NPM, true)),
      put('c/pnpm-lock.yaml', pnpmLock(NPM)),
      put('d/yarn.lock', yarnLock(NPM)),
      put('apps/playground/public/snapshots/x-node-modules.json.gz', snapshot(NPM)),
      put('tsconfig.json', '{ // jsonc\n "compilerOptions": {} }'),
    ];
    expect(check(paths)).toEqual({ violations: [], carriers: 5 });
  });

  it.each([
    ['package-lock.json', packageLock(FOREIGN), 2],
    ['npm-shrinkwrap.json', packageLock(FOREIGN, true), 2],
    ['pnpm-lock.yaml', pnpmLock(FOREIGN), 2],
    ['yarn.lock', yarnLock(FOREIGN), 1],
  ])('refuses %s on a foreign host with file, line count and host', (name, text, lines) => {
    const path = put(`fixture/${name}`, text);
    expect(check([path]).violations).toEqual([onHost(path, lines)]);
  });

  it.each([
    ['test fixture (PR #266)', 'tests/e2e/fixtures/npm-lock-replay/next/package-lock.json'],
    [
      'backlog reference probe (PR #430, #443)',
      'docs/backlog/x/reference/probe/deps/package-lock.json',
    ],
  ])('refuses a %s lock', (_, path) => {
    put(path, packageLock(FOREIGN));
    expect(check([path]).violations).toEqual([onHost(path, 2)]);
  });

  it('refuses a baked dependency snapshot whose embedded lockfile is foreign', () => {
    const path = put(
      'apps/playground/public/snapshots/next-node-modules.json.gz',
      snapshot(FOREIGN),
    );
    expect(check([path]).violations).toEqual([onHost(`${path} (embedded lock 1)`, 2)]);
  });

  it('finds a lock by content form in a new .json.gz anywhere, whatever its key', () => {
    const doc = { runs: [{ diff: { before: packageLock(FOREIGN), after: 'plain text' } }] };
    const path = put('some/new/dir/evidence.json.gz', gzipSync(JSON.stringify(doc)));
    expect(check([path]).violations).toEqual([onHost(`${path} (embedded lock 1)`, 2)]);
  });

  it('finds a text lock embedded under a lockfile-named key', () => {
    const path = put(
      'seed/project.json',
      JSON.stringify({ 'app/pnpm-lock.yaml': pnpmLock(FOREIGN) }),
    );
    expect(check([path]).violations).toEqual([onHost(`${path} (embedded lock 1)`, 2)]);
  });

  it('a foreign host on a non-https scheme or a git dependency is refused too', () => {
    const lock = packageLock('http://registry.npmjs.org').replace(
      'file:../local',
      'git+ssh://git@github.com/o/local.git#abc',
    );
    const path = put('x/package-lock.json', lock);
    expect(check([path]).violations).toEqual([
      onHost(path, 2, 'http://registry.npmjs.org'),
      gitDep(path, 1, 'github.com'),
    ]);
  });
});

describe('a lock written as a JSON object is a carrier too (B1)', () => {
  const lockObject = (origin: string) => JSON.parse(packageLock(origin)) as object;

  it('an object with lockfileVersion at any depth', () => {
    const doc = { cases: [{ name: 'empty', lock: lockObject(FOREIGN) }] };
    const path = put('docs/backlog/x/reference/native-output.json', JSON.stringify(doc));
    expect(check([path]).violations).toEqual([onHost(`${path} (embedded lock 1)`, 2)]);
  });

  it('a whole lock under a non-lock file name', () => {
    const path = put('tests/fixtures/expected-lock.json', packageLock(FOREIGN));
    expect(check([path]).violations).toEqual([onHost(path, 2)]);
  });

  it('a baked snapshot whose lockfile is an object', () => {
    const bytes = gzipSync(JSON.stringify({ version: 3, lockfile: lockObject(FOREIGN) }));
    const path = put('apps/playground/public/snapshots/obj-node-modules.json.gz', bytes);
    expect(check([path]).violations).toEqual([onHost(`${path} (embedded lock 1)`, 2)]);
  });

  it('an object under a lockfile-named key, even without lockfileVersion', () => {
    const doc = {
      files: {
        'package-lock.json': { packages: { 'node_modules/ms': { resolved: `${FOREIGN}/ms.tgz` } } },
      },
    };
    const path = put('seed/project.json', JSON.stringify(doc));
    expect(check([path]).violations).toEqual([onHost(`${path} (embedded lock 1)`, 1)]);
  });

  it('npm v1 nested dependencies are walked', () => {
    const v1 = {
      lockfileVersion: 1,
      dependencies: {
        a: { resolved: `${NPM}/a.tgz`, dependencies: { b: { resolved: `${FOREIGN}/b.tgz` } } },
      },
    };
    const path = put('v1/package-lock.json', JSON.stringify(v1));
    expect(check([path]).violations).toEqual([onHost(path, 1)]);
  });
});

describe('allowed hosts: npmjs origin by parsed URL, loopback and .test (manager decision 2026-11-26)', () => {
  const lockAt = (url: string) =>
    JSON.stringify({ lockfileVersion: 3, packages: { 'node_modules/ms': { resolved: url } } });
  const verdict = (url: string) => {
    const path = put('x/package-lock.json', lockAt(url));
    return check([path]).violations;
  };

  it.each([
    'https://registry.npmjs.org/ms/-/ms-2.1.3.tgz',
    'https://REGISTRY.npmjs.org/ms/-/ms-2.1.3.tgz',
    'https://registry.npmjs.org:443/ms/-/ms-2.1.3.tgz',
    'http://127.0.0.1:57562/ms/-/ms-2.1.3.tgz',
    'http://127.8.9.10/ms.tgz',
    'http://localhost:4873/ms.tgz',
    'http://[::1]:4873/ms.tgz',
    'https://registry.test/ms/-/ms-2.1.3.tgz',
  ])('%s passes', (url) => {
    expect(verdict(url)).toEqual([]);
  });

  it.each([
    ['https://registry.npmjs.org.evil/ms.tgz', 'https://registry.npmjs.org.evil'],
    ['https://registry.npmjs.org@evil.example/ms.tgz', 'https://<userinfo>@evil.example'],
    ['https://user:pw@registry.npmjs.org/ms.tgz', 'https://<userinfo>@registry.npmjs.org'],
    ['https://registry.npmjs.org:8443/ms.tgz', 'https://registry.npmjs.org:8443'],
    ['https://registry.test.evil/ms.tgz', 'https://registry.test.evil'],
    ['http://localhost.evil/ms.tgz', 'http://localhost.evil'],
    ['http://127.0.0.1.evil/ms.tgz', 'http://127.0.0.1.evil'],
    ['https://registry.internal/ms.tgz', 'https://registry.internal'],
    ['https://registry.example.invalid/ms.tgz', 'https://registry.example.invalid'],
  ])('%s is refused', (url, host) => {
    const [violation] = verdict(url);
    expect(violation).toEqual(onHost('x/package-lock.json', 1, host));
  });

  it.each([
    // The whole value is parsed: a fragment cut at ' } , or a missing // would hide the host.
    [
      "https://registry.npmjs.org'x@evil.invalid/ms/-/ms-2.1.3.tgz",
      'https://<userinfo>@evil.invalid',
    ],
    [
      'https://registry.npmjs.org}@evil.invalid/ms/-/ms-2.1.3.tgz',
      'https://<userinfo>@evil.invalid',
    ],
    ['https:evil.invalid/ms/-/ms-2.1.3.tgz', 'https://evil.invalid'],
    ['https:\\\\evil.invalid\\a.tgz', 'https://evil.invalid'],
  ])('reviewer form %s is refused in a lock object', (url, host) => {
    expect(verdict(url)).toEqual([onHost('x/package-lock.json', 1, host)]);
  });

  it.each([
    'file:../local',
    'link:../local',
    'workspace:*',
    'packages/foo',
    '../foo',
    'github:o/x#abc',
  ])('declared non-network form %s passes', (value) => {
    expect(verdict(value)).toEqual([]);
  });

  // 127.evil.1.1.1: WHATWG rejects a host whose last label is numeric but not IPv4.
  it.each(['//evil.invalid/ms.tgz', 'http://[bad/ms.tgz', 'http://127.evil.1.1.1/ms.tgz'])(
    'an address value that is no URL nor a non-network form is red: %s',
    (value) => {
      expect(verdict(value)).toEqual([unreadable('x/package-lock.json', 1, value)]);
    },
  );

  it('a leading space does not hide a scheme', () => {
    expect(verdict(' https://evil.invalid/a.tgz')).toEqual([
      onHost('x/package-lock.json', 1, 'https://evil.invalid'),
    ]);
  });

  it('a scp-form git address (no scheme) is a git dependency, not a path', () => {
    expect(verdict('git@evil.invalid:o/r.git#abc')).toEqual([
      gitDep('x/package-lock.json', 1, 'evil.invalid'),
    ]);
  });

  it('git dependencies are refused with a reason; github: shorthand is not a URL', () => {
    const lock = JSON.stringify({
      lockfileVersion: 3,
      packages: {
        'node_modules/a': { resolved: 'git+ssh://git@github.com/o/a.git#abc' },
        'node_modules/b': { resolved: 'git+https://git.corp.example/o/b.git#abc' },
        'node_modules/c': { resolved: 'github:o/c#abc' },
      },
    });
    const path = put('g/package-lock.json', lock);
    expect(check([path]).violations).toEqual([
      gitDep(path, 1, 'github.com'),
      gitDep(path, 1, 'git.corp.example'),
    ]);
  });
});

describe('pnpm and yarn locks', () => {
  it('pnpm canonical forms are read: flow resolution, quoted keys, git repo', () => {
    const yaml = `lockfileVersion: '9.0'
packages:
  "ms@2.1.3":
    resolution: {integrity: sha512-x, "tarball": ${FOREIGN}/ms.tgz}
  dep@1.0.0:
    resolution: {type: git, repo: https://git.corp.example/o/dep, commit: abc}
`;
    const path = put('p/pnpm-lock.yaml', yaml);
    expect(check([path]).violations).toEqual([
      onHost(path, 1),
      gitDep(path, 1, 'git.corp.example'),
    ]);
  });

  // Manager decision 2026-11-26: text locks are read only in the form a package manager writes;
  // any other notation around an address key is red, never interpreted.
  it.each([
    [
      'escape in double quotes',
      '      tarball: "https://registry.npmjs.org\\x40evil.invalid/ms.tgz"',
    ],
    ['escaped quote', '      tarball: "https://registry.npmjs.org\\"@evil.invalid/ms.tgz"'],
    ["'' in single quotes", "      tarball: 'https://registry.npmjs.org''@evil.invalid/ms.tgz'"],
    ['value on the next line', '      tarball:\n        https://evil.invalid/ms.tgz'],
    [
      'continuation line',
      '      tarball: https://registry.npmjs.org\n        @evil.invalid/ms.tgz',
    ],
    ['tag (block)', '      tarball: !!str https://evil.invalid/ms.tgz'],
    ['explicit key', '      ? tarball\n      : https://evil.invalid/ms.tgz'],
    ['block scalar', '      tarball: >-\n        https://evil.invalid/ms.tgz'],
    ['anchor', '      tarball: &a https://evil.invalid/ms.tgz'],
    ['alias', '      tarball: *a'],
  ])('pnpm non-canonical address notation is red: %s', (_, entry) => {
    const path = put('n/pnpm-lock.yaml', `packages:\n  ms@2.1.3:\n    resolution:\n${entry}\n`);
    const [violation, ...rest] = check([path]).violations;
    expect(rest).toEqual([]);
    expect(violation).toMatch(
      /^n\/pnpm-lock\.yaml: 1 non-canonical address entry .* regenerate the lock with its package manager$/u,
    );
  });

  it.each([
    ['tag on the key', 'resolution: {integrity: x, !!str tarball: https://evil.invalid/ms.tgz}'],
    ['explicit key', 'resolution: {integrity: x, ? tarball: https://evil.invalid/ms.tgz}'],
    ['mapping as an address value', 'tarball: {url: https://evil.invalid/ms.tgz}'],
  ])('pnpm non-canonical flow notation is red: %s', (_, entry) => {
    const path = put('n2/pnpm-lock.yaml', `packages:\n  ms@2.1.3:\n    ${entry}\n`);
    const violations = check([path]).violations;
    expect(violations).toHaveLength(1);
    expect(violations[0]).toMatch(/non-canonical address/u);
  });

  it('pnpm non-canonical in a flow mapping is red: tag', () => {
    const path = put(
      'n/pnpm-lock.yaml',
      'packages:\n  ms@2.1.3:\n    resolution: {integrity: x, tarball: !!str https://evil.invalid/ms.tgz}\n',
    );
    expect(check([path]).violations).toHaveLength(1);
    expect(check([path]).violations[0]).toMatch(/non-canonical address/u);
  });

  it('a quoted } inside a flow mapping does not hide the next key', () => {
    const path = put(
      'q/pnpm-lock.yaml',
      'packages:\n  ms@2.1.3:\n    resolution: {a: "x}", tarball: https://evil.invalid/ms.tgz}\n',
    );
    expect(check([path]).violations).toEqual([onHost(path, 1, 'https://evil.invalid')]);
  });

  it.each([
    ['userinfo', 'resolved "https://registry.npmjs.org@evil.invalid/ms.tgz"', 'host'],
    [
      'escaped quote',
      'resolved "https://registry.npmjs.org\\"@evil.invalid/ms.tgz"',
      'non-canonical',
    ],
  ])('yarn v1 %s form is red', (_, entry, kind) => {
    const path = put('y1/yarn.lock', `ms@^2.1.3:\n  version "2.1.3"\n  ${entry}\n`);
    const violations = check([path]).violations;
    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain(
      kind === 'host' ? fingerprint('https://<userinfo>@evil.invalid') : 'non-canonical address',
    );
  });

  it.each([
    'exec:./gen.js',
    'portal:../y',
    'patch:z@npm%3A1.0.0#./p.patch::locator=w%40workspace%3A.',
  ])('yarn berry local descriptor %s carries no host', (range) => {
    const path = put(
      'b2/yarn.lock',
      `"x@${range}":\n  version: 1.0.0\n  resolution: "x@${range}"\n`,
    );
    expect(check([path]).violations).toEqual([]);
  });

  it.each([
    ["https://registry.npmjs.org'x@evil.invalid/ms.tgz", 'https://<userinfo>@evil.invalid'],
    ['https://registry.npmjs.org}@evil.invalid/ms.tgz', 'https://<userinfo>@evil.invalid'],
    ['https:evil.invalid/ms.tgz', 'https://evil.invalid'],
  ])('reviewer form %s is refused in yarn.lock and pnpm-lock.yaml (block value)', (url, host) => {
    const yarn = put('r/yarn.lock', `ms@^2.1.3:\n  resolved "${url}"\n`);
    const pnpm = put(
      'r/pnpm-lock.yaml',
      `packages:\n  ms@2.1.3:\n    resolution:\n      tarball: ${url}\n`,
    );
    expect(check([yarn, pnpm]).violations).toEqual([onHost(yarn, 1, host), onHost(pnpm, 1, host)]);
  });

  it("pnpm flow value keeps ' inside a plain scalar", () => {
    const path = put(
      'f/pnpm-lock.yaml',
      "packages:\n  ms@2.1.3:\n    resolution: {integrity: x, tarball: https://registry.npmjs.org'x@evil.invalid/ms.tgz}\n",
    );
    expect(check([path]).violations).toEqual([onHost(path, 1, 'https://<userinfo>@evil.invalid')]);
  });

  it('a pnpm flow value ends at , or } as YAML reads it', () => {
    const path = put(
      'e/pnpm-lock.yaml',
      'packages:\n  ms@2.1.3:\n    resolution: {tarball: http://localhost:4873, integrity: sha512-x}\n',
    );
    expect(check([path]).violations).toEqual([]);
  });

  it('pnpm: a single-quoted key and a block-form repo: line are read', () => {
    const yaml = `packages:
  ms@2.1.3:
    'resolution': {tarball: ${FOREIGN}/ms.tgz}
  dep@1.0.0:
    resolution:
      type: git
      repo: https://git.corp.example/o/dep
      commit: abc
`;
    const path = put('q/pnpm-lock.yaml', yaml);
    expect(check([path]).violations).toEqual([
      onHost(path, 1),
      gitDep(path, 1, 'git.corp.example'),
    ]);
  });

  it('yarn berry npm: descriptors carry no host', () => {
    const path = put(
      'b/yarn.lock',
      '"ms@npm:^2.1.3":\n  version: 2.1.3\n  resolution: "ms@npm:2.1.3"\n',
    );
    expect(check([path]).violations).toEqual([]);
  });

  it('an unterminated double quote is non-canonical, never its first line', () => {
    const path = put(
      'u/pnpm-lock.yaml',
      'packages:\n  ms@2.1.3:\n    resolution:\n      tarball: "https://registry.npmjs.org/ms.tgz\n        @evil.invalid/ms.tgz"\n',
    );
    const violations = check([path]).violations;
    expect(violations.length).toBeGreaterThan(0);
    expect(violations[0]).toBe(
      'u/pnpm-lock.yaml: 1 non-canonical address entry (unterminated quote, first at line 4) — regenerate the lock with its package manager',
    );
  });

  it('several non-canonical entries are counted in the plural', () => {
    const path = put(
      'u2/pnpm-lock.yaml',
      'packages:\n  a@1.0.0:\n    resolution: {tarball: !!str x}\n  b@1.0.0:\n    resolution: {tarball: !!str y}\n',
    );
    expect(check([path]).violations[0]).toMatch(/: 2 non-canonical address entries \(/u);
  });

  // Manager decision 2026-11-26: yarn v1's default registry stays red, with yarn's own fix.
  it('yarn v1 on its default registry.yarnpkg.com is red with the .yarnrc fix', () => {
    const path = put(
      'yd/yarn.lock',
      'ms@^2.1.3:\n  version "2.1.3"\n  resolved "https://registry.yarnpkg.com/ms/-/ms-2.1.3.tgz#abc"\n',
    );
    expect(check([path]).violations).toEqual([
      `${path}: 1 address line on a foreign origin (${fingerprint('https://registry.yarnpkg.com')}, first at line 3) ${ALLOWED} — yarn v1 writes registry.yarnpkg.com by default: set registry "https://registry.npmjs.org" in .yarnrc and regenerate the lock`,
    ]);
  });

  // github:jonschlinkert/is-number#7.0.0 as each package manager writes it.
  const CODELOAD =
    'https://codeload.github.com/jonschlinkert/is-number/tar.gz/98e8ff1da1a89f93d1397a24d7413ed15421c139';
  it('pnpm git-hosted tarball (gitHosted: true) is a git dependency', () => {
    const path = put(
      'gh/pnpm-lock.yaml',
      `packages:\n  is-number@${CODELOAD}:\n    resolution: {tarball: ${CODELOAD}, gitHosted: true}\n    version: 7.0.0\n`,
    );
    expect(check([path]).violations).toEqual([gitDep(path, 1, 'codeload.github.com')]);
  });

  it('yarn v1 codeload tarball gets the mirror-or-dependency advice', () => {
    const path = put(
      'gh/yarn.lock',
      `"is-number@github:jonschlinkert/is-number#7.0.0":\n  version "7.0.0"\n  resolved "${CODELOAD}"\n`,
    );
    expect(check([path]).violations).toEqual([onHost(path, 1, 'https://codeload.github.com')]);
  });

  it('yarn berry git resolution (.git#commit=) is a git dependency', () => {
    const path = put(
      'gh2/yarn.lock',
      '"is-number@github:jonschlinkert/is-number#7.0.0":\n  version: 7.0.0\n  resolution: "is-number@https://github.com/jonschlinkert/is-number.git#commit=98e8ff1da1a89f93d1397a24d7413ed15421c139"\n',
    );
    expect(check([path]).violations).toEqual([gitDep(path, 1, 'github.com')]);
  });

  it('yarn berry (YAML) resolution URLs are addresses', () => {
    const berry = `__metadata:
  version: 8
"ms@https://registry.example.invalid/ms.tgz":
  version: 2.1.3
  resolution: "ms@${FOREIGN}/ms.tgz"
`;
    const path = put('y/yarn.lock', berry);
    expect(check([path]).violations).toEqual([onHost(path, 1)]);
  });
});

describe('robustness', () => {
  it('strips a BOM before parsing', () => {
    const path = put('bom/package-lock.json', `﻿${packageLock(FOREIGN)}`);
    expect(check([path]).violations).toEqual([onHost(path, 2)]);
  });

  it('a lockfile by name that does not parse is red with the right advice', () => {
    const path = put('broken/package-lock.json', '{ "lockfileVersion": 3, ');
    const [violation] = check([path]).violations;
    expect(violation).toMatch(/^broken\/package-lock\.json: unparseable lock .* regenerate/u);
  });

  it('an unparseable .json with lock markers is red (closed failure)', () => {
    const path = put('jsonc/data.json', '{ // note\n "lockfileVersion": 3 }');
    const { violations } = check([path]);
    expect(violations).toHaveLength(1);
    expect(violations[0]).toMatch(
      /^jsonc\/data\.json: \.json with lock markers does not parse .* make the file valid JSON or remove the lock$/u,
    );
  });

  it('a directory or symlink named like a carrier is ignored', () => {
    mkdirSync(join(root, 'dir.json'));
    const target = put('target.txt', packageLock(FOREIGN));
    symlinkSync(join(root, target), join(root, 'package-lock.json'));
    expect(check(['dir.json', 'package-lock.json']).violations).toEqual([]);
  });

  it('a path deleted in the working tree is skipped', () => {
    expect(check(['gone/package-lock.json'])).toEqual({
      violations: [],
      carriers: 0,
    });
  });
});

describe('a refusal never prints the refused address (public CI logs, ADR-0583)', () => {
  const HOST = 'npm.corp-only.example';
  it('host, git and unreadable values: digest and first location only, any lock form', () => {
    const paths = [
      put('a/package-lock.json', packageLock(`https://${HOST}`)),
      put('b/pnpm-lock.yaml', pnpmLock(`https://${HOST}`)),
      put('c/yarn.lock', yarnLock(`https://${HOST}`)),
      put(
        'd/run.json.gz',
        gzipSync(
          JSON.stringify({
            after: {
              lockfileVersion: 3,
              packages: {
                x: { resolved: `git+ssh://git@${HOST}/o/r.git` },
                y: { resolved: `//${HOST}/y.tgz` },
              },
            },
          }),
        ),
      ),
    ];
    const { violations } = check(paths);
    expect(violations).toHaveLength(5);
    for (const v of violations) expect(v).not.toContain(HOST);
    expect(violations).toEqual([
      expect.stringContaining(
        `(${fingerprint(`https://${HOST}`)}, first at line ${lineIn(packageLock(`https://${HOST}`), `https://${HOST}/ms`)})`,
      ),
      expect.stringContaining(`(${fingerprint(`https://${HOST}`)}, first at line 6)`),
      expect.stringContaining(`(${fingerprint(`https://${HOST}`)}, first at line `),
      `d/run.json.gz (embedded lock 1): 1 git dependency address on a host (${fingerprint(HOST)}, first at line 1) (git/URL dependencies are not allowed in committed locks: the host may be internal; use a registry version)`,
      expect.stringMatching(
        new RegExp(
          `^${esc(`d/run.json.gz (embedded lock 1): 1 unreadable address value (${fingerprint(`//${HOST}/y.tgz`)}, first at line 1)`)}`,
          'u',
        ),
      ),
    ]);
  });

  it('a parse error names its line, even when V8 gives no position', () => {
    const path = put('g/package-lock.json', '{\n  "lockfileVersion": 3,\n  "x": oops\n}\n');
    const doc = put('g/doc.json', '{\n  "lockfileVersion": 3,\n\n  "y": [1,,2]\n}\n');
    expect(check([path, doc]).violations).toEqual([
      expect.stringMatching(
        /^g\/package-lock\.json: unparseable lock \(syntax error at line 3\) — /u,
      ),
      expect.stringMatching(
        /^g\/doc\.json: \.json with lock markers does not parse \(syntax error at line 4\) — /u,
      ),
    ]);
  });

  it('a parse error does not quote the text around it', () => {
    const paths = [
      put(
        'e/package-lock.json',
        `{"lockfileVersion": 3, "packages": {"x": https://${HOST}/x.tgz}}`,
      ),
      put('f/data.json', `{"lockfileVersion": 3, "resolved": https://${HOST}/x.tgz}`),
    ];
    const { violations } = check(paths);
    // V8 quotes ~10 chars around the error (`..."x": https://np"...`): only the position stays.
    expect(violations).toEqual([
      expect.stringMatching(
        /^e\/package-lock\.json: unparseable lock \(syntax error at line 1\) — /u,
      ),
      expect.stringMatching(
        /^f\/data\.json: \.json with lock markers does not parse \(syntax error at line 1\) — /u,
      ),
    ]);
  });
});

describe('a refusal carries no bytes of the scanned content (public CI logs, ADR-0583)', () => {
  // Planted wherever the guard reads: values, keys at each depth, embedded-carrier names, YAML
  // keys, malformed fragments. Only the tracked path, positions, counts and digests may show.
  const M = 'zqplantedzq';
  const lockWith = (resolved: Record<string, string>) =>
    JSON.stringify(
      {
        name: M,
        lockfileVersion: 3,
        packages: Object.fromEntries(
          Object.entries(resolved).map(([key, value]) => [
            key,
            { version: '1.0.0', resolved: value },
          ]),
        ),
        dependencies: {
          [M]: {
            version: '1.0.0',
            resolved: `https://${M}.example/x.tgz`,
            dependencies: {
              [`@${M}/deep`]: { version: '1.0.0', resolved: `https://${M}.example/deep.tgz` },
            },
          },
        },
      },
      null,
      2,
    );
  it.each([
    [
      'package-lock.json',
      'p/package-lock.json',
      lockWith({
        [`node_modules/@${M}/x`]: `https://npm.${M}.example/x.tgz`,
        [`node_modules/${M}-git`]: `git+ssh://git@${M}.example/o/r.git`,
        [`node_modules/${M}-odd`]: `//${M}.example/y.tgz`,
      }),
    ],
    [
      'embedded in a .json document',
      'e/doc.json',
      JSON.stringify({
        [M]: {
          [`${M}/package-lock.json`]: lockWith({
            [`node_modules/@${M}/x`]: `https://npm.${M}.example/x.tgz`,
          }),
        },
        runs: [
          { [M]: JSON.parse(lockWith({ [`node_modules/${M}`]: `https://${M}.example/z.tgz` })) },
        ],
      }),
    ],
    [
      'embedded in a .json.gz document',
      'e/run.json.gz',
      gzipSync(
        JSON.stringify({
          after: {
            [`${M}/package-lock.json`]: lockWith({
              [`node_modules/${M}`]: `https://${M}.example/z.tgz`,
            }),
          },
        }),
      ),
    ],
    [
      'pnpm-lock.yaml',
      'y/pnpm-lock.yaml',
      `lockfileVersion: '9.0'\n\npackages:\n\n  '@${M}/x@1.0.0':\n    resolution: {integrity: sha512-x, tarball: https://npm.${M}.example/x.tgz}\n\n  ${M}@1.0.0:\n    resolution:\n      tarball: |\n        https://${M}.example/y.tgz\n  ${M}-b@1.0.0:\n    resolution: {tarball: !!str ${M}}\n    ? resolved\n  ${M}-c@1.0.0:\n    resolution:\n      tarball: https://${M}.example/c.tgz\n        ${M}\n`,
    ],
    [
      'yarn.lock',
      'y/yarn.lock',
      `# yarn lockfile v1\n\n"@${M}/x@^1.0.0":\n  version "1.0.0"\n  resolved "https://npm.${M}.example/x.tgz#abc"\n\n${M}@^1.0.0:\n  version "1.0.0"\n  resolved "https://${M}:pw@registry.npmjs.org/${M}.tgz"\n`,
    ],
    [
      'malformed package-lock.json',
      'm/package-lock.json',
      `{"lockfileVersion": 3, "packages": {"node_modules/${M}": {"resolved": https://${M}.example/x.tgz}}}`,
    ],
    [
      'malformed .json with lock markers',
      'm/doc.json',
      `{"lockfileVersion": 3, "${M}": "https://${M}.example" ${M}}`,
    ],
    [
      'malformed lock string inside a .json document',
      'm/emb.json',
      JSON.stringify({ [`${M}/package-lock.json`]: `{"lockfileVersion": 3, "${M}": ${M}}` }),
    ],
  ])('%s', (_, path, bytes) => {
    put(path, bytes);
    const { violations } = check([path]);
    expect(violations.length).toBeGreaterThan(0);
    for (const v of violations) {
      expect(v.startsWith(`${path}`)).toBe(true);
      expect(v).not.toContain(M);
      expect(v).not.toMatch(/first at \)|at \)/u);
    }
  });
});

// The repository tree itself is `check:lockfile-registry` in `pr:check`'s static stage, which
// runs on every event and which `CI gate` requires (ADR-0583); a row here would scan it again.
describe('the CLI', () => {
  it('names the carrier count on green and carrier, count, host on red', () => {
    const run = (cwd: string) =>
      spawnSync(process.execPath, [join(process.cwd(), 'tools/checks/lockfile-registry.mjs')], {
        cwd,
        encoding: 'utf8',
      });
    const clean = mkdtempSync(join(tmpdir(), 'lockfile-registry-green-'));
    try {
      execFileSync('git', ['init', '-q'], { cwd: clean });
      writeFileSync(join(clean, 'package-lock.json'), packageLock(NPM));
      execFileSync('git', ['add', '.'], { cwd: clean });
      mkdirSync(join(clean, 'sub'));
      writeFileSync(join(clean, 'sub', 'README.md'), 'no lock here\n');
      execFileSync('git', ['add', '.'], { cwd: clean });
      // From a subdirectory too: the whole repository, not the subtree.
      for (const cwd of [clean, join(clean, 'sub')]) {
        const green = run(cwd);
        expect(green.status).toBe(0);
        expect(green.stdout).toBe('✓ lockfile-registry: 1 lock carrier(s) scanned\n');
      }
    } finally {
      rmSync(clean, { recursive: true, force: true });
    }

    // A scan that read no lock is red, not a vacuous green.
    const empty = mkdtempSync(join(tmpdir(), 'lockfile-registry-empty-'));
    try {
      execFileSync('git', ['init', '-q'], { cwd: empty });
      writeFileSync(join(empty, 'README.md'), 'no lock here\n');
      execFileSync('git', ['add', '.'], { cwd: empty });
      const none = run(empty);
      expect(none.status).toBe(1);
      expect(none.stdout).toBe('');
      expect(none.stderr).toBe(
        '✗ lockfile-registry: 0 lock carrier(s) scanned of 1 tracked path(s) — a scan that read no lock proves nothing\n',
      );
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }

    // Tracked only (staged counts): an untracked lock is ignored, the same answer as CI.
    execFileSync('git', ['init', '-q'], { cwd: root });
    put('docs/backlog/x/reference/probe/package-lock.json', packageLock(FOREIGN));
    expect(repoPaths(root)).toEqual([]);
    execFileSync('git', ['add', '.'], { cwd: root });
    const red = run(root);
    expect(red.status).toBe(1);
    expect(red.stderr).toContain(
      `docs/backlog/x/reference/probe/package-lock.json: 2 address lines on a foreign origin (${fingerprint(FOREIGN)}, first at line ${lineIn(packageLock(FOREIGN), `${FOREIGN}/ms`)})`,
    );
    expect(red.stderr).not.toContain('example.invalid');
    expect(red.stderr).toMatch(/1 violation\(s\); 1 lock carrier\(s\) scanned/u);
  });
});
