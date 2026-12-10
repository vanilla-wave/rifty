/** ES module entries the unsettled-await report runs (ADR-0594), shared with the edit-model golden. */
export const NEVER = 'new Promise(() => {})';
const ITERATOR = `const it = { [Symbol.asyncIterator]() { return { next: () => ${NEVER} }; } };`;
const LONG = `const s = '${'x'.repeat(1100)}'; await ${NEVER};`;

export const ROWS: readonly { readonly name: string; readonly files: Record<string, string> }[] = [
  { name: 'entry', files: { 'main.mjs': `console.log('a'); await ${NEVER};` } },
  { name: 'dependency', files: { 'main.mjs': `import './d.mjs';`, 'd.mjs': `await ${NEVER};` } },
  {
    name: 'two dependencies, each reported',
    files: {
      'main.mjs': `import './a.mjs'; import './b.mjs';`,
      'a.mjs': `await ${NEVER};`,
      'b.mjs': `\n  await ${NEVER};`,
    },
  },
  {
    name: 'a dependency of a dependency',
    files: {
      'main.mjs': `import './a.mjs';`,
      'a.mjs': `import './b.mjs';`,
      'b.mjs': `await ${NEVER};`,
    },
  },
  {
    name: 'awaited import(): the entry, not the imported module',
    files: { 'main.mjs': `await import('./d.mjs');`, 'd.mjs': `await ${NEVER};` },
  },
  {
    name: 'nested await: the outer one',
    files: { 'main.mjs': `const f = () => ${NEVER}; await f(await 1);` },
  },
  { name: 'second await on a line', files: { 'main.mjs': `await null; await ${NEVER};` } },
  {
    name: 'tabs before the await',
    files: { 'main.mjs': `\tif (true) {\n\t\tawait ${NEVER};\n\t}\n` },
  },
  { name: 'non-ASCII before the await', files: { 'main.mjs': `const s = 'ééé'; await ${NEVER};` } },
  { name: 'await alone on its line', files: { 'main.mjs': `const x =\n  await\n    ${NEVER};\n` } },
  { name: 'hashbang', files: { 'main.mjs': `#!/usr/bin/env node\nawait ${NEVER};\n` } },
  {
    name: 'CRLF lines',
    files: { 'main.mjs': `const a = 1;\r\nconst b = 2;\r\n  await ${NEVER};\r\n` },
  },
  { name: 'U+2028 line', files: { 'main.mjs': `const a = 1;  await ${NEVER};` } },
  { name: 'past the underline buffer', files: { 'main.mjs': LONG } },
  {
    name: 'in parentheses and a ternary',
    files: { 'main.mjs': `const y = 1 + (await ${NEVER});\nconst z = y ? await 1 : 0;` },
  },
  { name: 'export default await', files: { 'main.mjs': `export default await ${NEVER};` } },
  {
    name: 'an imported binding and import.meta as the operand',
    files: {
      'main.mjs': `import { p } from './p.mjs'; await (import.meta.url, p);`,
      'p.mjs': `export const p = ${NEVER};`,
    },
  },
  {
    name: 'for await: an identifier',
    files: { 'main.mjs': `${ITERATOR} for await (const value of it) {}` },
  },
  {
    name: 'for await: a pattern',
    files: { 'main.mjs': `${ITERATOR} for await (const [a, b] of it) {}` },
  },
  {
    name: 'for await: a member target',
    files: { 'main.mjs': `${ITERATOR} const o = {}; for await (o.prop of it) {}` },
  },
  {
    name: 'for await: a computed member target',
    files: { 'main.mjs': `${ITERATOR} const o = {}; for await (o /* c */ [0] of it) {}` },
  },
  {
    name: 'for await: an object pattern',
    files: { 'main.mjs': `${ITERATOR} for await (let { a = 1, b } of it) {}` },
  },
  {
    name: 'for await: an assignment target in parentheses',
    files: { 'main.mjs': `${ITERATOR} let value; for await ((value) of it) {}` },
  },
  {
    name: 'for await: the target on its own line',
    files: { 'main.mjs': `${ITERATOR}\nfor await (const\n  value\n of it) {}` },
  },
  {
    name: 'for await over a parenthesized sequence',
    files: { 'main.mjs': `${ITERATOR} for await (const v of (0, it)) {}` },
  },
  {
    name: 'for await: next() again after an await in the body',
    files: {
      'main.mjs': `let n = 0; const it = { [Symbol.asyncIterator]() { return { next: () => n++ ? ${NEVER} : Promise.resolve({ done: false, value: 1 }) }; } };\nfor await (const x of it)\n  await x;\n`,
    },
  },
  {
    name: 'for await: labelled, continued by its label',
    files: { 'main.mjs': `${ITERATOR} a: b: for await (const v of it) { continue a; }` },
  },
  {
    name: 'for await: the statement of an if',
    files: { 'main.mjs': `${ITERATOR} if (it) for await (const v of it) {}\nelse 0;` },
  },
  {
    name: 'for await: stalled in its body',
    files: { 'main.mjs': `for await (const x of [1]) {\n  await ${NEVER};\n}\n` },
  },
  {
    name: 'class heritage and computed key',
    files: {
      'main.mjs': `class A extends (await Promise.resolve(Object)) { [await ${NEVER}]() {} }`,
    },
  },
  {
    name: 'a runtime global key on the line',
    files: { 'main.mjs': `const k = 'x'; globalThis[k] = 1; await ${NEVER};` },
  },
  {
    name: 'a cycle: the module suspended in its body',
    files: {
      'main.mjs': `import './a.mjs'; await 1;`,
      'a.mjs': `import './main.mjs'; await ${NEVER};`,
    },
  },
];
