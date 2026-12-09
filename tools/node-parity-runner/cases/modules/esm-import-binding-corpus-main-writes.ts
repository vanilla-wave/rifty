/**
 * The import-binding corpus's one declared divergence from Node: a write to an import renders as a
 * read, as on main (backlog `runtime-js/esm-import-binding-write-no-throw`, compat modules.md "ESM
 * import binding writes"). Where Node throws on a write that reaches the import, rifty must give
 * main's outcome below, exactly; every other row stays Node's. Applied to Node's answer only.
 */
import {
  type CorpusCase,
  IMPORT_KINDS,
  type ImportKind,
  label,
} from './esm-import-binding-corpus.ts';

/**
 * A write to `x` that reaches the import, as main renders it: like a read
 * (`runtime-js/esm-import-binding-write-no-throw`). Absent where a local binds `x`.
 */
export interface CaseWrite {
  /** The write's form: decides what a namespace binding as target gives. */
  readonly form:
    | 'assign'
    | 'compound'
    | 'postfix'
    | 'prefix'
    | 'for'
    | 'pattern'
    | 'pattern-default'
    | 'logical';
  /** The case's row where the write is ignored; `IMPORT` stands for the import's value. */
  readonly ignored: string;
  /** A row the case's later code adds once the write is ignored. */
  readonly then?: string;
  /** In class code (strict): the ignored write throws instead. */
  readonly strict?: true;
}

/** Node's throw where a write reaches the import (a namespace binding: `+`'s ToPrimitive first). */
const NODE_THROWS = new Set([
  '!TypeError: Assignment to constant variable.',
  '!TypeError: Cannot convert object to primitive value',
]);

const VALUE = { named: 'IMPORT', default: 'DEFAULT', aliased: 'ALIASED' } as const;
const PROPERTY = { named: 'x', default: 'default', aliased: 'x y' } as const;
const LOAD = '!ModuleLoadError: Failed to wrap transformed ESM body for <module>: ';

/** The namespace binding as a pattern or logical target: main's `(ns())` there fails the module's compile. */
export const failsLoad = (w: CaseWrite, kind: ImportKind): boolean =>
  kind === 'namespace' &&
  (w.form === 'pattern' || w.form === 'pattern-default' || w.form === 'logical');

/** Main's rows (values) for a write reaching the import that Node answered with a throw. */
function mainValues(w: CaseWrite, kind: ImportKind): string[] {
  // `pattern-default` (`{ x = d }` target) is the one write whose outcome is not main's: main's
  // `{ (__m0().x) = d }` fails the module's compile, head's `{ x: (__m0().x) = d }` loads as Node does.
  if (kind === 'namespace') {
    // `(ns()) = v`: not a reference — V8 throws at the write (or rejects the module).
    if (w.form === 'pattern' || w.form === 'pattern-default')
      return [`${LOAD}Invalid destructuring assignment target`];
    if (w.form === 'logical') return [`${LOAD}Invalid left-hand side in assignment`];
    if (w.form === 'postfix' || w.form === 'prefix')
      return [`!ReferenceError: Invalid left-hand side expression in ${w.form} operation`];
    if (w.form === 'for') return ['!ReferenceError: Invalid left-hand side in for-loop'];
    return ['!ReferenceError: Invalid left-hand side in assignment'];
  }
  // The namespace object's getter-only property: sloppy code ignores the write, class code throws.
  if (w.strict)
    return [
      `!TypeError: Cannot set property ${PROPERTY[kind]} of [object Module] which has only a getter`,
    ];
  return [w.ignored.replace('IMPORT', VALUE[kind]), ...(w.then ? [w.then] : [])];
}

const ROW = new RegExp(`^(${IMPORT_KINDS.join('|')})(\\d{5})\\|`);
const id = (kind: ImportKind, n: number, c: CorpusCase) =>
  `${kind}${String(n).padStart(5, '0')}|${label(c)}`;

/** Node's rows of `corpusFiles(cases)` as main answers them. */
export function nodeAsMain(cases: readonly CorpusCase[], nodeStdout: string): string {
  const lines = nodeStdout.split('\n');
  const trailer = lines.pop() ?? '';
  const out: string[] = [];
  // A namespace case whose module does not load (alone, `corpusFiles`): one row, the load error.
  cases.forEach((c, n) => {
    if (c.write && failsLoad(c.write, 'namespace'))
      out.push(`${id('namespace', n, c)} ${mainValues(c.write, 'namespace')[0]}`);
  });
  for (const line of lines) {
    const m = ROW.exec(line);
    const kind = m?.[1] as ImportKind | undefined;
    const n = Number(m?.[2]);
    const c = cases[n];
    if (!kind || !c?.write) {
      out.push(line);
      continue;
    }
    if (failsLoad(c.write, kind)) continue;
    // `<id>[.<sub>] <value>`: the label may hold spaces, a sub id does not.
    const rest = line.slice(id(kind, n, c).length);
    const row = rest.slice(0, rest.indexOf(' '));
    if (!NODE_THROWS.has(rest.slice(row.length + 1))) out.push(line);
    else for (const v of mainValues(c.write, kind)) out.push(`${id(kind, n, c)}${row} ${v}`);
  }
  return [...out.sort(), trailer].join('\n');
}
