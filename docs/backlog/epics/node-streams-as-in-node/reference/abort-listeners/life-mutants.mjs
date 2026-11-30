// Does `programs/life.cjs` see a structure of the C patch that holds too much? Each mutant puts one
// strong hold back into c-patch.ts (a copy in the prepared tree), runs the lifetime rows under C on
// one Chromium worker, and prints the rows whose count grew over the unmutated patch. A mutant with
// no grown row means the probe is blind there. usage: node life-mutants.mjs TREE [--exe CHROME] [--port P]
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const here = dirname(fileURLToPath(import.meta.url));
const { values: o, positionals } = parseArgs({
  allowPositionals: true,
  options: { exe: { type: 'string' }, port: { type: 'string', default: '5601' } },
});
const [tree] = positionals;
if (!tree) throw new Error('usage: node life-mutants.mjs TREE [--exe CHROME] [--port P]');
const file = join(tree, 'al-probe/c-patch.ts');
const good = readFileSync(join(here, 'c-patch.ts'), 'utf8');
/** structure → [text in c-patch.ts, its replacement] (each must be present). */
const MUTANTS = {
  'states (dispatch state holds entries strongly)': [
    ['ran: new WeakSet()', 'ran: new Set() as unknown as WeakSet<Entry>'],
    [
      'state.stoppedBy = by === null ? null : new WeakRef(by);',
      'state.stoppedBy = by === null ? null : ({ deref: () => by } as WeakRef<Entry>);',
    ],
  ],
  "entry's signal held strongly": [
    [
      'signal: signal === undefined ? undefined : new WeakRef(signal as AbortSignal),',
      'signal: signal === undefined ? undefined : ({ deref: () => signal } as WeakRef<AbortSignal>),',
    ],
  ],
  'finalizer holds the entry strongly, never unregistered': [
    ['if (e.weak) finalizer.unregister(e);', ''],
    [
      'finalizer.register(listener as object, { t: new WeakRef(self), e: new WeakRef(e) }, e);',
      'finalizer.register(listener as object, { t: new WeakRef(self), e: { deref: () => e } as WeakRef<Entry> }, e);',
    ],
  ],
  'manyOwners never pruned': [['if (k >= 0) held?.splice(k, 1);', '']],
  'owners keep every listener': [
    [
      '} else owners.set(owner as object, listener);',
      '} else { const all = (owners.get(owner as object) as unknown[] | undefined) ?? []; all.push(listener); owners.set(owner as object, all); }',
    ],
  ],
  'registry held by a realm-wide set': [
    [
      'list(self, t, true)?.push(e);',
      'list(self, t, true)?.push(e); ((globalThis as { __alLeak?: Set<unknown> }).__alLeak ??= new Set()).add(e);',
    ],
  ],
};
const run = (src) => {
  writeFileSync(file, src);
  const out = join(
    tmpdir(),
    `al-life-mutant-${process.pid}-${Math.random().toString(36).slice(2)}.jsonl`,
  );
  const args = [
    'run.mjs',
    '--tree',
    tree,
    '--host',
    'coi',
    '--port',
    o.port,
    '--variants',
    'C',
    '--realms',
    'worker',
    '--only',
    'life',
    '--out',
    out,
  ];
  if (o.exe) args.push('--exe', o.exe);
  execFileSync(process.execPath, args, { cwd: here, stdio: ['ignore', 'ignore', 'inherit'] });
  const rec = JSON.parse(readFileSync(out, 'utf8').trim().split('\n').at(-1));
  rmSync(out);
  return {
    version: rec.chromium,
    lines: Object.fromEntries(
      (rec.lines?.['life.cjs'] ?? []).map((l) => [
        l.slice(0, l.indexOf(' => ')),
        l.slice(l.indexOf(' => ') + 4),
      ]),
    ),
  };
};
const count = (v) =>
  [...v.matchAll(/(?:alive|listeners|streams alive|owners|callbacks|targets)=(\d+)/g)].reduce(
    (a, m) => a + Number(m[1]),
    0,
  );
let rc = 0;
try {
  const base = run(good);
  console.log(`life mutants, C, worker, Chromium ${base.version}`);
  for (const [name, edits] of Object.entries(MUTANTS)) {
    let src = good;
    for (const [from, to] of edits) {
      if (!src.includes(from)) throw new Error(`mutant "${name}": text not found: ${from}`);
      src = src.replace(from, to);
    }
    const mut = run(src);
    const grown = Object.keys(mut.lines).filter(
      (k) => count(mut.lines[k]) > count(base.lines[k] ?? ''),
    );
    if (grown.length === 0) rc = 1;
    console.log(`${grown.length > 0 ? 'CAUGHT' : 'NOT CAUGHT'} ${name}`);
    for (const k of grown) console.log(`    ${k}: ${base.lines[k]} -> ${mut.lines[k]}`);
  }
} finally {
  writeFileSync(file, good);
}
process.exit(rc);
