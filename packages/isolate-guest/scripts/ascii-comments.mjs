/**
 * The guest bundle's comments in ASCII. esbuild escapes every non-ASCII character of code
 * (`charset: 'ascii'`, its default) but copies comments as they are, and one character above
 * U+00FF makes V8 hold the whole text at two bytes a character, in every isolate. Each non-ASCII
 * UTF-16 unit of a comment becomes one `?`, so no line or column moves; one outside a comment
 * fails the build: its replacement could change what the code does (a raw template, a regex).
 * esbuild's own `// <module path>` lines become empty: no guest function holds one, no line moves,
 * 16 KB less in every isolate (the `memoryLimitMb` floor, `isolate-host/tests/limits.test.ts`).
 */
import { createRequire } from 'node:module';

const ts = createRequire(new URL('../../../package.json', import.meta.url))('typescript');
const NON_ASCII = /[^\0-\x7f]/;
const MODULE_PATH = /^ {2}\/\/ \S+\.[cm]?[jt]s$/gm;

/** @param {string} text A script. */
export function asciiComments(text) {
  const file = ts.createSourceFile(
    'guest.js',
    text,
    ts.ScriptTarget.ES2022,
    true,
    ts.ScriptKind.JS,
  );
  /** Every token's own range, in order: what is between them is comments and white space. */
  const tokens = [];
  const visit = (node) => {
    // JSDoc nodes are comments the parser understood.
    if (node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode)
      return;
    const children = node.getChildren(file);
    if (children.length === 0) tokens.push([node.getStart(file), node.end]);
    else for (const child of children) visit(child);
  };
  visit(file);
  const out = [];
  let at = 0;
  const between = (end) => {
    out.push(
      text
        .slice(at, end)
        .replace(MODULE_PATH, '')
        .replace(/[^\0-\x7f]/g, '?'),
    );
  };
  for (const [start, end] of tokens) {
    if (end <= start) continue;
    between(start);
    const code = text.slice(start, end);
    const bad = NON_ASCII.exec(code);
    if (bad) {
      const { line } = file.getLineAndCharacterOfPosition(start + bad.index);
      throw new Error(
        `guest bundle: non-ASCII character outside a comment, line ${line + 1}: ${JSON.stringify(code.slice(0, 80))}`,
      );
    }
    out.push(code);
    at = end;
  }
  between(text.length);
  return out.join('');
}
