/**
 * Top-level await sites (ADR-0594): where a module's evaluation can suspend, and the
 * rewrite that records the one it suspended at, so an unsettled entry is reported at
 * V8's location (`esm-unsettled-report.ts`).
 *
 * A site is an `await` (V8 reports its keyword) or a `for await` (V8 reports its
 * target: `forAwaitPosition`). `__tla(i, (X))` runs after an await's operand `X` is
 * evaluated, right before the suspension, and returns `X`. A `for await` is recorded by
 * a statement before it (labels included), never around its iterable: V8 names that
 * expression's text in `… is not async iterable`. Each insertion ends with a newline
 * plus the original column, so the source after it keeps its column (the line map
 * absorbs the new lines).
 */
import type { Program } from 'acorn';
import type { EsmAstEdit as Edit } from './esm-declaration-plan.ts';

interface Node {
  readonly type: string;
  readonly start: number;
  readonly end: number;
  readonly [key: string]: unknown;
}

export interface TopLevelAwaitSite {
  readonly node: Node;
  /** Source offset V8 reports for this site. */
  readonly position: number;
  /** Sites enclosing this one. */
  readonly depth: number;
  /** A `for await`'s statement start: its outermost label's. */
  readonly statementStart: number;
}

/** Evaluation-time sites in walk order; nested function bodies and class members excluded. */
export function topLevelAwaitSites(program: Program, source: string): readonly TopLevelAwaitSite[] {
  const sites: TopLevelAwaitSite[] = [];
  const visit = (value: unknown, depth: number, labelStart?: number): void => {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth);
      return;
    }
    const node = value as Node;
    if (typeof node.type !== 'string') return;
    switch (node.type) {
      case 'FunctionDeclaration':
      case 'FunctionExpression':
      case 'ArrowFunctionExpression':
        return;
      case 'MethodDefinition':
      case 'PropertyDefinition':
        if (node.computed === true) visit(node.key, depth);
        return;
      case 'LabeledStatement':
        visit(node.body, depth, labelStart ?? node.start);
        return;
      case 'AwaitExpression':
        sites.push({ node, position: node.start, depth, statementStart: node.start });
        visit(node.argument, depth + 1);
        return;
      case 'ForOfStatement':
        if (node.await === true) {
          sites.push({
            node,
            position: forAwaitPosition(node.left as Node, source),
            depth,
            statementStart: labelStart ?? node.start,
          });
          visit(node.left, depth + 1);
          visit(node.right, depth + 1);
          visit(node.body, depth + 1);
          return;
        }
        break;
    }
    for (const key in node) {
      if (key !== 'type' && key !== 'start' && key !== 'end') visit(node[key], depth);
    }
  };
  visit(program.body, 0);
  return sites;
}

/**
 * Where V8 reports a `for await` (measured, Node v24.16.0): an identifier's start, a
 * property name's start, a computed member's `[`, a pattern's closing bracket.
 */
function forAwaitPosition(left: Node, source: string): number {
  const target = left.type === 'VariableDeclaration' ? declaredTarget(left) : left;
  if (target.type === 'ArrayPattern' || target.type === 'ObjectPattern') return target.end - 1;
  if (target.type !== 'MemberExpression') return target.start;
  if (target.computed !== true) return (target.property as Node).start;
  // The `[` after the object, past whitespace and comments.
  let at = (target.object as Node).end;
  while (source[at] !== '[') {
    if (source.startsWith('/*', at)) at = source.indexOf('*/', at + 2) + 2;
    else if (source.startsWith('//', at)) while (!isLineTerminator(source.charCodeAt(at))) at++;
    else at++;
  }
  return at;
}

function declaredTarget(declaration: Node): Node {
  const declarators = declaration.declarations as readonly Node[];
  return declarators[declarators.length - 1]?.id as Node;
}

interface Insertion {
  readonly at: number;
  readonly text: string;
  readonly depth: number;
  readonly closes: boolean;
}

/** Zero-length edits recording each site; `helper` is the factory's marker parameter. */
export function topLevelAwaitEdits(
  sites: readonly TopLevelAwaitSite[],
  source: string,
  helper: string,
): Edit[] {
  const insertions: Insertion[] = [];
  const keepColumn = (at: number): string => {
    let start = at;
    while (start > 0 && !isLineTerminator(source.charCodeAt(start - 1))) start--;
    return `\n${' '.repeat(at - start)}`;
  };
  const wrap = (
    span: { readonly start: number; readonly end: number },
    depth: number,
    open: string,
    close: string,
  ): void => {
    insertions.push({
      at: span.start,
      text: `${open}${keepColumn(span.start)}`,
      depth,
      closes: false,
    });
    insertions.push({ at: span.end, text: `${close}${keepColumn(span.end)}`, depth, closes: true });
  };
  sites.forEach((site, index) => {
    const { node, depth } = site;
    if (node.type === 'AwaitExpression') {
      wrap(node.argument as Node, depth, `${helper}(${index},(`, '))');
      return;
    }
    // Outside the loop's body wrap below (same end): a block, so any statement position takes it.
    // An await inside the iterable records last: the first `next()` is then reported there
    // (backlog runtime-js/esm-unsettled-tla-for-await-close-position).
    wrap({ start: site.statementStart, end: node.end }, depth - 0.5, `{${helper}(${index});`, '}');
    // A suspension in the body leaves its mark: the next `next()` is this site again.
    const body = node.body as Node;
    if (!sites.some((inner) => inner.node.start >= body.start && inner.node.end <= body.end))
      return;
    const reset = `finally{${helper}(${index})}}`;
    if (body.type === 'BlockStatement') wrap(body, depth, '{try', reset);
    else wrap(body, depth, '{try{', `}${reset}`);
  });
  // Same offset: closings before openings, inner closings first, outer openings first.
  insertions.sort(
    (a, b) =>
      a.at - b.at ||
      Number(b.closes) - Number(a.closes) ||
      (a.closes ? b.depth - a.depth : a.depth - b.depth),
  );
  return insertions.map(({ at, text }) => ({ start: at, end: at, text }));
}

/** ECMAScript LineTerminator: V8 counts lines and columns by these. */
export function isLineTerminator(code: number): boolean {
  return code === 0x0a || code === 0x0d || code === 0x2028 || code === 0x2029;
}
