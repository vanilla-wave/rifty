/**
 * The built guest bundle is ASCII: V8 keeps a source text with any character above U+00FF at two
 * bytes a character, so one such character (a `→` in a comment) costs every isolate the bundle's
 * length again — 7.5 MiB, a `memoryLimitMb` floor of 16 instead of 9.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { asciiComments } from '../scripts/ascii-comments.mjs';

const GUEST = fileURLToPath(new URL('../dist/guest.js', import.meta.url));

describe('the guest bundle source text', () => {
  it('holds no character above U+007F', () => {
    const text = readFileSync(GUEST, 'utf8');
    const at: string[] = [];
    for (let i = 0; i < text.length && at.length < 5; i++)
      if (text.charCodeAt(i) > 0x7f)
        at.push(`offset ${i}: ${JSON.stringify(text.slice(Math.max(0, i - 40), i + 20))}`);
    expect(
      at,
      'a character above U+00FF makes V8 hold the whole bundle at two bytes a character (+7.5 MiB per isolate); the build (scripts/build-guest.mjs) replaces them in comments and refuses them in code',
    ).toEqual([]);
  });
});

describe('asciiComments', () => {
  it('replaces each non-ASCII UTF-16 unit of a comment by one `?`: every other character keeps its place', () => {
    const src = '/** a → b \u{1F600} */\nvar x = "\\u2192"; // é — end\n/* multi\n … */ x;\n';
    const out = asciiComments(src);
    expect(out).toBe('/** a ? b ?? */\nvar x = "\\u2192"; // ? ? end\n/* multi\n ? */ x;\n');
    expect(out.length).toBe(src.length);
  });

  it('leaves what only looks like a comment alone', () => {
    const src =
      "var a = 'http://x/*y*/'; var b = `//${1}/*`; var c = /\\/\\*[/*]/; var d = a / b / c;\n";
    expect(asciiComments(src)).toBe(src);
  });

  it("empties esbuild's module path lines and moves no line", () => {
    const src =
      '(() => {\n  // ../io/src/a.ts\n  var x = 1; // ../io/src/b.ts\n  // note.ts here\n})();\n';
    expect(asciiComments(src)).toBe(
      '(() => {\n\n  var x = 1; // ../io/src/b.ts\n  // note.ts here\n})();\n',
    );
    const template = 'var s = `\n  // ../io/src/a.ts\n`;\n';
    expect(asciiComments(template)).toBe(template);
  });

  // esbuild escapes these; one that came through is code whose text must not be rewritten.
  for (const [where, src] of [
    ['a string', "var a = '→';\n"],
    ['a template', 'var a = `→`;\n'],
    ['a raw template', 'var a = String.raw`→ ${1} …`;\n'],
    ['a regular expression', 'var a = /→/u;\n'],
    ['an identifier', 'var é = 1;\n'],
  ] as const)
    it(`refuses a non-ASCII character in ${where}`, () => {
      expect(() => asciiComments(src)).toThrow(
        /guest bundle: non-ASCII character outside a comment/,
      );
    });
});
