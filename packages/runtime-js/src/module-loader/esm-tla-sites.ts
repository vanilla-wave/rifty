/**
 * Top-level await sites (ADR-0594): where a module's evaluation can suspend, and the
 * rewrite that records the one it suspended at, so an unsettled entry is reported at
 * V8's location (`esm-unsettled-report.ts`).
 *
 * A site is an `await` (V8 reports its keyword) or a `for await` (V8 reports its
 * target: `forAwaitPosition`). `__tla(i, (X))` runs after an await's operand `X` is
 * evaluated, right before the suspension, and returns `X`. A `for await` is recorded by
 * a statement before it (labels included), never around its iterable: V8 names that
 * expression's text in `… is not async iterable`. No insertion adds a line: no line
 * moves; a token after one on its line (the await's, its operand's end, a `for await`'s
 * close) moves right by its length (declared, backlog runtime-js/esm-tla-marker-columns).
 */
import type { Program } from 'acorn';
import type { EsmWrap } from './esm-edits.ts';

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
  /** A `for await`'s statement start: its outermost label's. */
  readonly statementStart: number;
}

/** Evaluation-time sites in walk order; nested function bodies and class members excluded. */
export function topLevelAwaitSites(program: Program, source: string): readonly TopLevelAwaitSite[] {
  const sites: TopLevelAwaitSite[] = [];
  const visit = (value: unknown, labelStart?: number): void => {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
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
        if (node.computed === true) visit(node.key);
        return;
      case 'LabeledStatement':
        visit(node.body, labelStart ?? node.start);
        return;
      case 'AwaitExpression':
        sites.push({ node, position: node.start, statementStart: node.start });
        visit(node.argument);
        return;
      case 'ForOfStatement':
        if (node.await === true) {
          sites.push({
            node,
            position: forAwaitPosition(node.left as Node, source),
            statementStart: labelStart ?? node.start,
          });
          visit(node.left);
          visit(node.right);
          visit(node.body);
          return;
        }
        break;
    }
    for (const key in node) {
      if (key !== 'type' && key !== 'start' && key !== 'end') visit(node[key]);
    }
  };
  visit(program.body);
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

/**
 * Wraps recording each site (`helper`: the factory's marker parameter). A site's wraps come
 * before those of the sites inside it: at an equal range (a loop body that is itself a
 * `for await`), the enclosing site's is outer.
 */
export function topLevelAwaitEdits(sites: readonly TopLevelAwaitSite[], helper: string): EsmWrap[] {
  const edits: EsmWrap[] = [];
  const wrap = (span: Node, open: string, close: string): void => {
    edits.push({ start: span.start, end: span.end, open, close });
  };
  sites.forEach((site, index) => {
    const { node } = site;
    if (node.type === 'AwaitExpression') {
      wrap(node.argument as Node, `${helper}(${index},(`, '))');
      return;
    }
    // Around the loop's body wrap below (same end): a block, so any statement position takes it.
    // An await inside the iterable records last: the first `next()` is then reported there
    // (backlog runtime-js/esm-unsettled-tla-for-await-close-position).
    edits.push({
      start: site.statementStart,
      end: node.end,
      open: `{${helper}(${index});`,
      close: '}',
    });
    // A suspension in the body leaves its mark: the next `next()` is this site again.
    const body = node.body as Node;
    if (!sites.some((inner) => inner.node.start >= body.start && inner.node.end <= body.end))
      return;
    const reset = `finally{${helper}(${index})}}`;
    if (body.type === 'BlockStatement') wrap(body, '{try', reset);
    else wrap(body, '{try{', `}${reset}`);
  });
  return edits;
}

/** ECMAScript LineTerminator: V8 counts lines and columns by these. */
export function isLineTerminator(code: number): boolean {
  return code === 0x0a || code === 0x0d || code === 0x2028 || code === 0x2029;
}
