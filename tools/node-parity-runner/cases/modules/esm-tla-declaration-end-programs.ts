/**
 * Generated: a top-level `await` ending where an export's declaration ends (`esm-edits.ts`: the
 * await-site marker closes inside the export's own rewrite; `main` 6bfbb30 closed it after the
 * export's closer, a compile error with no `;`). Axes: export form × where the await site ends ×
 * terminator × an import reference in the operand; several sites in one declaration (nested, a
 * second declarator's). Control: no export, the site closing at a block's `}`. Each module is
 * imported alone; no expectation is written here (live Node's).
 */

const FORMS: Readonly<Record<string, (e: string) => string>> = {
  default: (e) => `export default ${e}`,
  'default-paren': (e) => `export default (${e})`,
  const: (e) => `export const v = ${e}`,
  let: (e) => `export let v = ${e}`,
  var: (e) => `export var v = ${e}`,
  declarators: (e) => `export const a = 1, v = ${e}`,
  'awaited-declarators': (e) => `export const u = await Promise.resolve("U"), v = ${e}`,
  'default-assign': (e) => `let w;\nexport default w = ${e}`,
  specifiers: (e) => `export { v };\nconst v = ${e}`,
};

/** `o`: the awaited operand. */
const SITES: Readonly<Record<string, (o: string) => string>> = {
  end: (o) => `await ${o}`,
  nested: (o) => `await await ${o}`,
  'arrow-iife': (o) => `await (async () => ${o})()`,
  'before-comment': (o) => `await ${o} /* c */`,
  'call-tail': (o) => `String(await ${o})`,
  'template-tail': (o) => `\`t\${await ${o}}\``,
  'member-tail': (o) => `(await ${o}).valueOf()`,
};

const TERMINATORS: Readonly<Record<string, string>> = {
  semicolon: ';\n',
  newline: '\nconsole.log("next line");\n',
  eof: '',
};

/** The operand: no import, an imported callee, the import itself. */
const OPERANDS: Readonly<Record<string, string>> = {
  none: 'Promise.resolve("V")',
  callee: 'r("V")',
  whole: 'p',
};

const REF_MODULE =
  'export const r = (v) => Promise.resolve(v);\nexport const p = Promise.resolve("P");\n';

function module(ref: string, body: string): string {
  return `${ref === 'none' ? '' : `import { r, p } from './ref.mjs';\n`}${body}`;
}

function generate(): Record<string, string> {
  const files: Record<string, string> = { 'ref.mjs': REF_MODULE };
  for (const [ref, operand] of Object.entries(OPERANDS))
    for (const [site, at] of Object.entries(SITES)) {
      for (const [form, exported] of Object.entries(FORMS))
        for (const [term, end] of Object.entries(TERMINATORS))
          files[`${form}.${site}.${term}.${ref}.mjs`] = module(
            ref,
            `${exported(at(operand))}${end}`,
          );
      files[`block.${site}.brace.${ref}.mjs`] = module(
        ref,
        `export let v;\n{ v = ${at(operand)} }\n`,
      );
    }
  return files;
}

export const TLA_DECLARATION_END_FILES: Readonly<Record<string, string>> = generate();

/** `.mjs` entry: imports each module alone, prints its value or its error class. */
export const TLA_DECLARATION_END_ENTRY = `const files = ${JSON.stringify(
  Object.keys(TLA_DECLARATION_END_FILES).filter((f) => f !== 'ref.mjs'),
)};
for (const f of files) {
  try {
    const m = await import('./' + f);
    console.log(f, m.default ?? m.v);
  } catch (e) {
    console.log(f, 'threw', e.constructor.name);
  }
}
`;
