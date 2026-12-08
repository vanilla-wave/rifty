import { readFile } from 'node:fs/promises';
const here = new URL('.', import.meta.url);
function buildLightningcssMatrix(verified) {
  return {
    file: 'lightningcss.md',
    title: 'Compatibility matrix — lightningcss',
    intro: `COI installs unmodified upstream lightningcss-wasm for the requested lightningcss range (recipe \`rifty.shadow-substitution.lightningcss.wasm.v1\`, \`requested-range\`, ADR-0543). Verified against native lightningcss on Node 24: ${verified.join(', ')}. Other versions in \`^1.32.0\` (the range rifty admits): ⚠️ not verified. No-COI substitutes exact lightningcss-wasm@1.32.0 for lightningcss@1.32.0 under \`semver-admits\`: a request must admit 1.32.0 (for example \`^1.30.0\` or \`^1.32.0\`), and admitting a range still installs 1.32.0 — a version ceiling (ADR-0361, ADR-0371). Both recipes run lightningcss-wasm, not the native binding: its own differences from native stay visible below.`,
    rows: [
      [
        'COI range admission and replay',
        '✅',
        "The requested range resolves to the newest lightningcss-wasm in range (Vite 8.4.1's `^1.33.0` → 1.33.0; `^1.32.0` now gets 1.33.0, not 1.32.0). An npm-written lock replays its own lightningcss pin, as `npm ci` does (ADR-0361); a pin whose lightningcss-wasm version is not published fails by name.",
      ],
      [
        'COI transform / bundleAsync (CSS modules) parity',
        '✅',
        "`transform` (minify, targets; CSS modules with a relative filename) and `bundleAsync` with CSS modules run in rifty equal to native lightningcss on Node 24 for every verified version (`exports` compared as a map: native key order is a Rust HashMap's). Vite 8.4.1 `vite build` with `css.transformer: 'lightningcss'`, `.module.css` and lightningcss CSS minify gives a dist byte-equal to Node's when the CSS-module pattern has no `[hash]`.",
      ],
      [
        'CSS-module class names with `projectRoot` (Vite lightningcss transformer)',
        '⚠️',
        "Declared ceiling, both tiers, both recipes: upstream lightningcss-wasm ignores `projectRoot` and hashes the absolute filename (reproduced on Node 24 without rifty, 1.32.0 and 1.33.0). A Vite build with `css.transformer: 'lightningcss'` and the default `[hash]_[local]` pattern gets class names, and therefore content-hashed asset names, different from a native-Node build of the same project. JS and CSS agree on every name, so the app behaves the same. Names are stable for one project root and change with it: rifty's root is `/home/project`; an embedder can set another with the Workbench option `publicProjectRoot` (ADR-0531). Kill: upstream wasm honours `projectRoot` (`docs/backlog/npm-client/lightningcss-wasm-project-root-hash.md`).",
      ],
      [
        'Twins outside `^1.32.0`',
        '❌',
        "COI refuses by name before writing the tree. The twins COI runs are the `lightningcss-wasm` internals shim's proven range: `NotImplementedError('shadow-registry.lightningcss@<version>')` outside it, unless an earlier check names its own feature (1.21.6 and older: `lightningcss.acquisition`, `napi-wasm` not bundled). Older twins are not proven; 1.21.7's node entry lacks `bundle`, `bundleAsync` and `composeVisitors`, which the facade re-exports. Behaviour change: an npm lock pinning such a twin (npm 11 pins 1.31.1 under `^1.30.0` when locked before 1.32.0) is refused the same way, where before the range recipe it was installed as 1.32.0. Exit: `npm install lightningcss` re-resolves the declared range (here 1.33.0, saved `^1.33.0`); a range that does not reach 1.32.0 must be widened first, e.g. `npm install lightningcss@^1.32.0`. A newer 1.x twin whose tarball `package.json` gives the facade no node entry is refused with `NotImplementedError('lightningcss.node-entry')`; an ESM node entry is loaded as Node 24 does it (`require(esm)`).",
      ],
      [
        'CJS / ESM facade',
        '⚠️',
        'CJS re-exports the twin. ESM re-exports `Features`, `browserslistToTargets`, `bundle`, `bundleAsync`, `composeVisitors`, `transform`, and `transformStyleAttribute`; its default is the twin namespace. A real Node 24 probe transforms CSS through both facade entries without calling init: the twin selects synchronously initialized `wasm-node.cjs` / `wasm-node.mjs`.',
      ],
      [
        'Default browser entry initialization',
        '⚠️',
        'The upstream default entry `index.mjs`, probed directly on Node, throws `TypeError` on `transform` before async `init()`; after initialization with the real WASM bytes it transforms CSS. The facade does not call init; rifty resolves the `node` condition, so the facade never loads this entry.',
      ],
      [
        'No-COI requests not admitting 1.32.0',
        '❌',
        "Throws `NotImplementedError('lightningcss.version')` under `semver-admits`; for example `^1.33.0` (Vite ≥ 8.2) cannot use the pinned twin. Vite 8 itself does not run without COI: its rolldown WASI binding fails loudly at load.",
      ],
      [
        'No-COI: npm-written lock pinning another version',
        '⚠️',
        "An npm lock pinning another version in range (npm pins 1.33.0 for Vite 8.0.16's `^1.32.0`) is installed as 1.32.0: the substitution line is printed and the rewritten lock pins 1.32.0 (declared ceiling, `docs/backlog/npm-client/no-coi-fixed-twin-replaces-lock-pin.md`). A lock traced in COI with another twin pin fails by name instead.",
      ],
      [
        'Locks traced by an older catalog',
        '⚠️',
        'A rifty-traced package-lock.json written before this catalog (any lightningcss recipe change invalidates it, ADR-0543: no migration) fails once with EBROKENLOCK. The message says nothing was installed and names the exit that works: delete package-lock.json and install again; installed versions may change.',
      ],
      [
        'Acquisition dependency projection drift',
        '❌',
        "Throws `NotImplementedError('lightningcss.acquisition')` when the acquired twin's dependency projection differs from the recipe; the archive retains bundled `napi-wasm`.",
      ],
      [
        'CLI / bin',
        '❌',
        'No CLI or bin is published by this facade; no invented lightningcss CLI throw is claimed.',
      ],
      [
        'TypeScript declarations',
        '❌',
        'The facade publishes no types entry or declaration files. The twin has declarations, but the lightningcss facade does not expose them; this is missing metadata, not a runtime throw.',
      ],
    ],
    tests: [
      '`tools/checks/lightningcss-compat-matrix.test.ts`',
      '`packages/npm-client/src/installer-shadow-shims.test.ts`',
      '`packages/npm-client/src/internal/shadow/admission.contract.test.ts`',
      '`packages/npm-client/src/installer-shadow-recipe-v2-acquisition-replay-authority.contract.test.ts`',
      '`packages/npm-client/src/installer-npm-lock-trigger-pin.contract.test.ts`',
      '`packages/npm-client/src/internal/shadow/node-entry.contract.test.ts`',
      '`packages/workbench/src/glue/npm-shell-lightningcss-lock-exit.contract.test.ts`',
      '`tests/browser-unit/lightningcss-twin-parity.spec.ts`',
      '`tests/browser-unit/vite-css-build.spec.ts`',
    ],
    limitations: [
      'lightningcss-wasm on Node 24 is the twin; native lightningcss is the parity oracle. Native-binding behaviour the wasm build lacks stays a visible difference, not a rifty patch.',
      'No-COI 1.32.0 is a substitution ceiling; other no-COI twin versions are not claimed. Browser CSS execution is proven in COI only.',
    ],
  };
}
const lightningcssVerified = JSON.parse(
  await readFile(new URL('../shadow-registry/lightningcss-verified.json', here), 'utf8'),
);
export const lightningcssMatrix = buildLightningcssMatrix(lightningcssVerified);
