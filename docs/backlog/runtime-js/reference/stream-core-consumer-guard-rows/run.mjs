// Unit 8b's mutation table (`README.md`, `mutants.json`): each run applies its mutants (exact-text
// swaps of today's product code), runs the host's test of the named programs, and restores the files —
// also when the run fails, times out or is interrupted. Run it in a worktree of its own: the swapped
// product files must be clean first.
//
//   node run.mjs list [host]          the runs, numbered
//   node run.mjs check                every swap's text is found where it must be, in the tree as it is
//   node run.mjs run <n> [...]        runs by number: each must turn its named rows red
//   node run.mjs mutant <name> <host> [program] [...]   one mutant on its programs, printing the red keys
//   node run.mjs table                the markdown table, with the file of every swap
//
// A run is killed when every key it lists (`mutants.json`, `red`) is among the changed lines of the
// failing test; `runFails`: the program left no outcome (a hang) and its whole test must fail.
// Browser runs take free ports and never reuse a server; only processes this script started are stopped.
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const { mutants, runs } = JSON.parse(readFileSync(resolve(here, 'mutants.json'), 'utf8'));
const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const RUN_LIMIT_MS = 25 * 60_000;

const find = (name) => {
  const m = mutants[name];
  if (m === undefined) throw new Error(`no mutant ${name}`);
  return { name, ...m };
};

/** The text with `find` replaced (`first`: its first occurrence of several). */
function swap(text, m) {
  const count = text.split(m.find).length - 1;
  if (count !== 1 && !(m.first && count > 0))
    throw new Error(`${m.name}: its text is found ${count} times in ${m.file}`);
  return text.replace(m.find, () => m.replace);
}

/** Runs `body` with the named mutants applied; restores the files whatever happens. */
async function withMutants(names, body) {
  const originals = new Map();
  const restore = () => {
    for (const [file, text] of originals) writeFileSync(resolve(root, file), text);
  };
  const onSignal = (signal) => {
    if (current) stop(current);
    restore();
    process.exit(signal === 'SIGINT' ? 130 : 143);
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
  try {
    for (const name of names) {
      const m = find(name);
      const text = readFileSync(resolve(root, m.file), 'utf8');
      if (!originals.has(m.file)) {
        if (execFileSync('git', ['status', '--porcelain', '--', m.file], { cwd: root }).length > 0)
          throw new Error(`${m.file} has changes: use a clean worktree`);
        originals.set(m.file, text);
      }
      writeFileSync(resolve(root, m.file), swap(text, m));
    }
    return await body();
  } finally {
    restore();
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
  }
}

let current;
/** Ends the process group this script started. */
const stop = (child) => {
  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    // already gone
  }
};
const freePort = () =>
  new Promise((ok, no) => {
    const s = createServer().on('error', no);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => ok(port));
    });
  });

/** The child's output, its exit code (null: past the run limit). */
function exec(command, args, env = {}) {
  return new Promise((ok) => {
    const child = spawn(command, args, {
      cwd: root,
      env: { ...process.env, FORCE_COLOR: '0', ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true, // its own process group: `stop` ends what it started, nothing else
    });
    current = child;
    let out = '';
    child.stdout.on('data', (d) => {
      out += d;
    });
    child.stderr.on('data', (d) => {
      out += d;
    });
    const limit = setTimeout(() => stop(child), RUN_LIMIT_MS);
    child.on('close', (code) => {
      clearTimeout(limit);
      current = undefined;
      ok({ code, out });
    });
  });
}

/** The host's test of one program, in the unit's own spec. */
async function runProgram(host, id) {
  const spec = 'packages/isolate-host/tests/streams-scenario.test.ts';
  if (host === 'inproc')
    return exec('npx', [
      'vitest',
      'run',
      'tools/node-parity-runner/cases/stream/consumer-guards.test.ts',
      '-t',
      `${id} `,
    ]);
  if (host === 'isolate')
    return exec('npx', [
      'vitest',
      'run',
      '--project',
      'isolate-host',
      spec,
      '-t',
      `unit 8b.*${id} `,
    ]);
  if (host === 'workbench')
    return exec(
      'npx',
      [
        'playwright',
        'test',
        '--config',
        'playwright.browser-unit.config.ts',
        'tests/browser-unit/streams-scenario-consumers.spec.ts',
        '-g',
        `unit 8b.*${id} `,
        '--reporter=line',
      ],
      { RIFTY_PLAYGROUND_PORT: String(await freePort()) },
    );
  if (host === 'sdk')
    return exec(
      'npx',
      [
        'playwright',
        'test',
        '--config',
        'playwright.no-coi.config.ts',
        '--project=chromium',
        'tests/no-coi/streams-scenario.spec.ts',
        '-g',
        `unit 8b.*${id} `,
        '--reporter=line',
      ],
      {
        RIFTY_NO_COI_PORT: String(await freePort()),
        RIFTY_NO_COI_ORACLE_PORT: String(await freePort()),
        RIFTY_NO_COI_RESOURCE_PORT: String(await freePort()),
      },
    );
  throw new Error(`no host ${host}`);
}

/** A key as a diff prints it: no `stderr: ` prefix, no ` #n`, no indentation, no string escapes. */
const plain = (key) =>
  key
    .replace(/^stderr: /, '')
    .replace(/ #\d+$/, '')
    .replace(/\\(["\\])/g, '$1')
    .replace(/^raw:\s+/, 'raw: ');

/** The keys of the changed lines of a failing test's diff (`rowsOf`'s: `<row>: <sub>`, `raw: <line>`). */
function redKeys(output) {
  const keys = new Set();
  // biome-ignore lint/suspicious/noControlCharactersInRegex: ANSI colours, if a tool prints them
  for (const line of output.replace(/\x1b\[[0-9;]*m/g, '').split('\n')) {
    const m = /^\s*[-+]\s+(?:"?(?:stdout|stderr)"?: ["'`])?(.*)$/.exec(line);
    if (m === null || m[1] === '') continue;
    const text = m[1];
    const at = text.indexOf(' => ');
    keys.add(plain(at === -1 ? `raw: ${text}` : text.slice(0, at)));
  }
  return keys;
}

/** Applies `names`, runs each program, says what went red; true when every program met its line. */
async function runLine(host, names, programs) {
  return withMutants(names, async () => {
    let met = true;
    for (const [id, want] of Object.entries(programs)) {
      const { code, out } = await runProgram(host, id);
      const got = redKeys(out);
      const red = want.red ?? [];
      const missing = red.filter((k) => !got.has(plain(k)));
      const ok = code !== 0 && code !== null && (want.runFails === true || missing.length === 0);
      met &&= ok;
      const shown = want.runFails
        ? 'recorded as no outcome: any failure of its test counts'
        : `${red.length - missing.length} of ${red.length} recorded keys red${missing.length > 0 ? `; not red: ${missing.slice(0, 3).join(' | ')}` : ''}`;
      console.log(
        `${ok ? 'killed' : 'NOT KILLED'} ${host} ${id} [${names.join(',')}] — ${code === 0 ? 'test passed' : shown}`,
      );
      if (!ok && code !== 0) console.log(out.split('\n').slice(-40).join('\n'));
    }
    return met;
  });
}

const [command = 'list', ...rest] = process.argv.slice(2);
const at = (n) => {
  const run = runs[Number(n) - 1];
  if (run === undefined) throw new Error(`no run ${n}`);
  return run;
};
if (command === 'list') {
  runs.forEach((r, i) => {
    if (rest[0] === undefined || r.host === rest[0])
      console.log(
        `${i + 1} ${r.host} [${r.mutants.join(',')}] on [${Object.keys(r.programs).join(',')}]`,
      );
  });
} else if (command === 'check') {
  let bad = 0;
  for (const name of Object.keys(mutants)) {
    const m = find(name);
    try {
      swap(readFileSync(resolve(root, m.file), 'utf8'), m);
    } catch (e) {
      bad++;
      console.log(String(e));
    }
  }
  console.log(`${Object.keys(mutants).length - bad} of ${Object.keys(mutants).length} swaps apply`);
  process.exitCode = bad === 0 ? 0 : 1;
} else if (command === 'run') {
  for (const n of rest)
    if (!(await runLine(at(n).host, at(n).mutants, at(n).programs))) process.exitCode = 1;
} else if (command === 'mutant') {
  const [name, host, ...ids] = rest;
  const chosen = runs.find((r) => r.host === host && r.mutants.includes(name));
  const programs =
    ids.length > 0 ? Object.fromEntries(ids.map((id) => [id, {}])) : chosen?.programs;
  if (programs === undefined) throw new Error(`no run of ${name} on ${host}; name a program`);
  await withMutants([name], async () => {
    for (const id of Object.keys(programs)) {
      const { code, out } = await runProgram(host, id);
      console.log(
        `${host} ${id} [${name}]: ${code === 0 ? 'test passed' : 'test failed'}; keys red: ${[...redKeys(out)].slice(0, 20).join(' | ') || 'none seen'}`,
      );
    }
  });
} else if (command === 'table') {
  const files = (names) =>
    [...new Set(names.map((n) => mutants[n].file))].map((f) => `\`${f}\``).join(', ');
  console.log('| n | host | mutant(s) | file(s) | program: keys red |\n|---|---|---|---|---|');
  runs.forEach((r, i) => {
    const cells = Object.entries(r.programs).map(
      ([id, w]) => `${id}: ${w.runFails ? 'no outcome (red by name)' : w.red.length}`,
    );
    console.log(
      `| ${i + 1} | ${r.host} | \`${r.mutants.join(',')}\` | ${files(r.mutants)} | ${cells.join('; ')}${r.note ? ` (${r.note})` : ''} |`,
    );
  });
} else throw new Error(`no command ${command}`);
