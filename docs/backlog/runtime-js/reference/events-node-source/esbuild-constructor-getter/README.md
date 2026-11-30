# esbuild: class-field lowering into a computed `get ["constructor"]()`

Node v24.16.0 `lib/internal/errors.js` builds `class NodeError extends Base { code = key; constructor(…) { super(…) } get ["constructor"]() { return Base } }`.
Lowering class fields (any target below ES2022) esbuild treats the computed `"constructor"` getter as
the constructor and puts its `__super` wrapper (with `super(...args)`) into the getter:
`SyntaxError: 'super' keyword unexpected here`. `repro.mjs` → `output-esbuild-0.28.0.txt` (esbuild
0.28.0; Vite 5.4.21's bundled 0.21.5 gives the same, measured 2026-11-29). Hit in rifty by Vite's
dev pre-bundle of a graph reaching `@riftydev/io` (ADR-0580): Vite 5.4.21's target
`['es2020','edge88','firefox78','chrome87','safari14']` through its esbuild 0.21.5. Not filed upstream (the user, 2026-11-29: «не надо»; ADR-0580 §The user's words).

`targets.mjs` → `targets-2026-11-29.txt`: io at head and at main, per esbuild (0.21.5, 0.28.0) and
target. The `super` SyntaxError: head at `es2020`/`es2021` on both, and at Vite's list on 0.21.5;
main parses there. Vite's list or `safari14` on 0.28.0: the build fails on destructuring (head 56
errors, main 15 — an unrelated esbuild limit main already hits). `chrome87`/`chrome90`/`safari16`/
`chrome108`/`es2022`: parse.
