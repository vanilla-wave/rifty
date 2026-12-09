import { failsLoad, nodeAsMain } from './esm-import-binding-corpus-main-writes.ts';
/** Files of the import-binding corpus (`esm-import-binding-corpus.ts`): chunks, entries, sample. */
import {
  CALLEES,
  type CorpusCase,
  IMPORT_KINDS,
  type ImportKind,
  label,
} from './esm-import-binding-corpus.ts';

/**
 * The smallest prefix-greedy subset holding every value of every axis of every family at least
 * once (with every import kind, as all cases run under all of them).
 */
export function axisCover(cases: readonly CorpusCase[]): CorpusCase[] {
  const seen = new Set<string>();
  const picked: CorpusCase[] = [];
  const keys = (c: CorpusCase) => Object.entries(c.axes).map(([k, v]) => `${c.family}.${k}=${v}`);
  // Pick the case adding most unseen values until none adds any.
  const left = [...cases];
  for (;;) {
    let best = -1;
    let gain = 0;
    for (let i = 0; i < left.length; i++) {
      const g = keys(left[i] as CorpusCase).filter((k) => !seen.has(k)).length;
      if (g > gain) {
        gain = g;
        best = i;
      }
    }
    if (best < 0) return picked;
    const [c] = left.splice(best, 1) as [CorpusCase];
    for (const k of keys(c)) seen.add(k);
    picked.push(c);
  }
}

const IMPORT_LINE: Readonly<Record<ImportKind, string>> = {
  named: `import { x } from './x.mjs';`,
  default: `import x from './x.mjs';`,
  namespace: `import * as x from './x.mjs';`,
  aliased: `import { 'x y' as x } from './x.mjs';`,
};
const importLine = (kind: ImportKind, local: string, from: string): string =>
  ({
    named: `import { x as ${local} } from '${from}';`,
    default: `import ${local} from '${from}';`,
    namespace: `import * as ${local} from '${from}';`,
    aliased: `import { 'x y' as ${local} } from '${from}';`,
  })[kind];

const X_MODULE = `export const x = 'IMPORT';\nexport default 'DEFAULT';\nconst aliased = 'ALIASED';\nexport { aliased as 'x y' };\n`;

// Rows sorted at print: async cases settle in microtask order, which the corpus does not compare.
const REC_MODULE = `import * as X from './x.mjs';
const rows = [];
const pending = [];
const show = (v) => v === X ? 'NAMESPACE' : typeof v === 'function' ? 'function ' + v.name : Array.isArray(v) ? '[' + v.map(show).join(',') + ']' : v !== null && typeof v === 'object' ? 'object' : String(v);
export const rec = (id, v) => { rows.push(id + ' ' + show(v)); };
export const err = (id, e, named) => {
  let m = e instanceof Error ? e.constructor.name + ': ' + String(e.message).split('\\n')[0] : 'non-error ' + String(e);
  // A module rifty cannot compile: its path differs per host.
  m = m.replace(/^(ModuleLoadError: Failed to wrap transformed ESM body for )\\S+(: )/, '$1<module>$2');
  if (named) m = m.replace(/^(ReferenceError: Cannot access ')[^']*(' before initialization)$/, '$1<import>$2').replace(/^(TypeError: ).+?( is not a (?:function|constructor))$/, '$1<callee>$2');
  rows.push(id + ' !' + m);
};
// The binding name in V8's message: Node's is the importer's local name, rifty's comes from the
// rewrite (backlog runtime-js/esm-import-binding-message-names; TDZ: runtime-js/esm-module-job-graph-parity).
export const errNamed = (id, e) => err(id, e, true);
export const wait = (id, p) => { pending.push(p.then(() => {}, (e) => err(id, e))); };
export async function report() {
  await Promise.all(pending);
  return rows.sort().join('\\n');
}
`;

export interface CorpusFiles {
  readonly files: Readonly<Record<string, string>>;
  /** `.mjs` entry: its own chunk, then the others by `import()`, one after another. */
  readonly mjsEntry: string;
  /** `.cjs` entry: every chunk by `require(esm)`. */
  readonly cjsEntry: string;
  /** Node's stdout of either entry as main answers it (`esm-import-binding-corpus-main-writes.ts`). */
  readonly nodeAsMain: (nodeStdout: string) => string;
}

/**
 * Chunk modules: per import kind, `perChunk` cases each; rows are `<kind><n> <label> <value>`. A
 * case whose write would fail its module's compile on main (`failsLoad`) is a module alone.
 */
export function corpusFiles(cases: readonly CorpusCase[], perChunk = 400): CorpusFiles {
  const files: Record<string, string> = { 'x.mjs': X_MODULE, 'rec.mjs': REC_MODULE, ...CALLEES };
  const header = `import { rec, err, errNamed, wait, report } from './rec.mjs';\n`;
  const tdz = cases.flatMap((c, i) => (c.tdz ? [[c, i] as const] : []));
  for (const kind of IMPORT_KINDS) {
    // Imported by `tdz-<kind>.mjs`, whose `probe` it calls before its own bindings exist.
    files[`tdz-src-${kind}.mjs`] =
      `import { probe } from './tdz-${kind}.mjs';\nprobe();\nexport let x = 'IMPORT';\nlet d = 'DEFAULT';\nexport { d as default };\nlet a = 'ALIASED';\nexport { a as 'x y' };\n`;
    files[`tdz-${kind}.mjs`] =
      `${header}${IMPORT_LINE[kind].replace('./x.mjs', `./tdz-src-${kind}.mjs`)}
export function probe() {
${tdz
  .map(([c, i]) => {
    const id = `${kind}${String(i).padStart(5, '0')}|${label(c)}`;
    return `try { ${c.code.replaceAll("'ID", `'${id}`)} } catch (e) { errNamed('${id}', e); }`;
  })
  .join('\n')}
}
`;
  }
  const kept = cases.filter((c) => !c.tdz);
  const index = new Map(cases.map((c, i) => [c, i]));
  /** Modules after the entry's own: file, and the row id its load error is recorded under. */
  const loads: (readonly [file: string, id: string])[] = [];
  const module = (kind: ImportKind, list: readonly CorpusCase[]) => {
    const parts: string[] = [];
    const imports = new Set([IMPORT_LINE[kind]]);
    for (const c of list) {
      if (c.extraImport) imports.add(importLine(kind, c.extraImport.local, c.extraImport.from));
      const n = index.get(c) ?? -1;
      const id = `${kind}${String(n).padStart(5, '0')}|${label(c)}`;
      const code = c.code
        .replaceAll("'ID", `'${id}`)
        .replaceAll('`ID', `\`${id}`)
        .replaceAll('_ID', `_${n}`);
      parts.push(c.topLevel ? code : `try {\n${code}\n} catch (e) { err('${id}', e); }`);
    }
    return `${[...imports].join('\n')}\n${header}${parts.join('\n')}\n`;
  };
  for (const kind of IMPORT_KINDS) {
    const alone = (c: CorpusCase) => c.write !== undefined && failsLoad(c.write, kind);
    const together = kept.filter((c) => !alone(c));
    for (let at = 0; at < together.length; at += perChunk) {
      const name = `c-${kind}-${loads.length}.mjs`;
      files[name] = module(kind, together.slice(at, at + perChunk));
      loads.push([name, name]);
    }
    for (const c of kept.filter(alone)) {
      const n = index.get(c) ?? -1;
      const name = `a-${kind}-${n}.mjs`;
      files[name] = module(kind, [c]);
      loads.push([name, `${kind}${String(n).padStart(5, '0')}|${label(c)}`]);
    }
  }
  if (tdz.length > 0)
    loads.push(...IMPORT_KINDS.map((kind) => [`tdz-${kind}.mjs`, `tdz-${kind}.mjs`] as const));
  const [first, ...rest] = loads;
  const mjsEntry = `${(first && files[first[0]]) ?? ''}
${JSON.stringify(rest)}
  .reduce((p, [f, id]) => p.then(() => import('./' + f).catch((e) => err(id, e))), Promise.resolve())
  .then(report)
  .then((text) => console.log(text));
`;
  const cjsEntry = `const { err, report } = require('./rec.mjs');
for (const [f, id] of ${JSON.stringify(loads)}) {
  try { require('./' + f); } catch (e) { err(id, e); }
}
report().then((text) => console.log(text));
`;
  return { files, mjsEntry, cjsEntry, nodeAsMain: (stdout) => nodeAsMain(cases, stdout) };
}
