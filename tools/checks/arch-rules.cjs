/**
 * Architecture rules for dependency-cruiser (check:arch). Runtime topology and
 * compile-time dependency policy deliberately use separate graphs: erased type
 * edges are access dependencies, but cannot form runtime cycles.
 *
 * Layer match is segment-based (`/<pkg>/`), so the same rules fire on real
 * `packages/<pkg>/src/...` and on test fixtures under any root.
 */

// Layer tiers, low → high. A lower tier importing a strictly-higher tier = reverse (forbidden).
const TIERS = [
  ['vfs', 'io', 'net', 'service-worker', 'git'],
  ['kernel', 'shadow-registry'],
  ['runtime-js', 'runtime-wasi'],
  ['isolate-guest'],
  ['shell', 'terminal', 'npm-client', 'ts-language-service', 'isolate-host'],
  ['workbench'],
  ['rifty'],
  ['agent'],
  ['playground'],
];

const seg = (pkgs) => `(?:^|/)(?:${pkgs.join('|')})/`;
const ALL = TIERS.flat();

// Server-side services (outside the browser layer graph). They may import UP
// into browser-layer packages (e.g. eddy → npm-client, ADR-0182), but no
// browser-layer package may import them. Kept OUT of TIERS so the linear
// reverse-import logic never constrains their (legitimate) upward imports.
const SERVICES = ['eddy'];

// enhancedResolveOptions: honor package.json `exports` so cross-package subpath
// imports (`@riftydev/vfs/internal`) resolve to src — madge could not (blindspot).
const runtimeOptions = {
  tsConfig: { fileName: 'tsconfig.base.json' },
  doNotFollow: { path: 'node_modules' },
  // skip build output, coverage, type decls and tests — layering applies to
  // source only. Also skip the transient temp configs tsup/vitest write next to
  // their config (they appear mid-run and would race depcruise to an ENOENT).
  exclude: {
    path: '(^|/)(dist|build|coverage|playwright-report|test-results)/|/tests?/|/__tests__/|/__mocks__/|\\.test\\.[tj]sx?$|\\.d\\.ts$|(^|/)tsup\\.config\\.bundled_[^/]+\\.mjs$|(^|/)vitest\\.config\\.[tj]s\\.timestamp-[^/]+\\.mjs$',
  },
  enhancedResolveOptions: {
    exportsFields: ['exports'],
    conditionNames: ['import', 'node', 'default', 'types'],
    mainFields: ['module', 'main', 'types'],
    extensions: ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json'],
  },
};

const dependencyPolicyOptions = {
  ...runtimeOptions,
  tsPreCompilationDeps: 'specify',
};

const runtimeTopologyRules = [
  {
    name: 'no-circular',
    severity: 'error',
    comment: 'no runtime import cycles (incl. cross-package via subpath exports)',
    from: {},
    to: { circular: true },
  },
];

const NODE_STREAM_CORE = '(?:^|/)io/src/streams/node/';
/** Its one importer until 8c-b: the isolate guest's selection module. */
const NODE_STREAM_CORE_WIRING = '(?:^|/)isolate-guest/src/guest/node-streams\\.ts$';
const NODE_STREAM_CORE_WIRING_IMPORTER = '(?:^|/)isolate-guest/src/guest/entry\\.ts$';
const NODE_STREAM_CORE_WIRING_RULE = 'node-stream-core-selection-has-one-importer';
const NODE_STREAM_CORE_ENTRY_RULE = 'node-stream-core-selection-entry-has-no-importer';
/** A product module: one of a tier's or a service's `src/` (`tools/shadow-registry/src` too). */
const PRODUCTION = `(?:^|/)(?:${[...ALL, ...SERVICES].join('|')})/src/`;
/** A build or check tool: under `tools/` but no product package there (the shadow registry), or a `scripts/` dir. */
const TOOL = `(?:^|/)tools/(?!(?:${ALL.join('|')})/)|(?:^|/)scripts/`;
/** A test module or a test's fixture, out of the graph (`runtimeOptions.exclude`) or used by tests alone. */
const TEST = '/(?:tests?|__tests__|__mocks__|test-fixtures?)/|\\.test(?:-fixture)?\\.[cm]?[jt]sx?$';
const TOOL_RULE = 'product-imports-no-tool-or-test';
const NODE_STREAM_CORE_SUBPATH = '@riftydev/io/streams/node';
const NODE_STREAM_CORE_RULE = 'node-stream-core-has-no-production-importer';

const dependencyPolicyRules = [
  {
    name: 'registry-data-does-not-load-runtime',
    severity: 'error',
    comment: 'ADR-0384: npm catalog consumers do not load executable package adaptations',
    from: { path: '(?:^|/)shadow-registry/src/', pathNot: '(?:^|/)shadow-registry/src/runtime/' },
    to: { path: '(?:^|/)shadow-registry/src/runtime/' },
  },

  // Layer direction: each tier must not import a strictly-higher tier (reverse import).
  ...TIERS.slice(0, -1).map((pkgs, i) => ({
    name: `no-reverse-import-${pkgs[0]}`,
    severity: 'error',
    comment: `layer [${pkgs.join(', ')}] must not import a higher layer`,
    // Host artifact tooling is outside the browser layer graph (ADR-0384).
    from: { path: seg(pkgs), pathNot: '(?:^|/)shadow-registry/tools/' },
    to: { path: seg(TIERS.slice(i + 1).flat()) },
  })),
  {
    name: 'no-foreign-internal',
    severity: 'error',
    comment: 'reach another package only via its public entry, never its src/internal/*',
    from: { path: `(?:^|/)(${[...ALL, ...SERVICES].join('|')})/src/` },
    to: {
      path: `(?:^|/)(?:${[...ALL, ...SERVICES].join('|')})/src/internal/`,
      // allow same-package internal, and a declared `./internal` export entry
      pathNot: ['(?:^|/)$1/src/internal/', '/internal/index\\.[tj]sx?$'],
    },
  },
  {
    name: NODE_STREAM_CORE_RULE,
    severity: 'error',
    comment:
      'ADR-0575 §7 unit 8c-i: the generated Node stream core and its bindings reach one product module, the isolate guest’s selection, and its bundle alone — else their tests and the differential (literal-reach edges: nodeStreamCoreLiteralImporters); unit 8c-b (runtime-js/stream-core-node-sources) wires the other hosts and removes this rule',
    from: { pathNot: [NODE_STREAM_CORE, NODE_STREAM_CORE_WIRING] },
    to: { path: NODE_STREAM_CORE },
  },
  {
    name: NODE_STREAM_CORE_WIRING_RULE,
    severity: 'error',
    comment:
      'ADR-0575 §7 unit 8c-i: the guest’s selection module re-exports the core, so its one importer is the guest entry; goes with the rule above',
    from: { pathNot: NODE_STREAM_CORE_WIRING_IMPORTER },
    to: { path: NODE_STREAM_CORE_WIRING },
  },
  {
    name: NODE_STREAM_CORE_ENTRY_RULE,
    severity: 'error',
    comment:
      'ADR-0575 §7 unit 8c-i: the guest entry re-exports nothing to another bundle — a bundle’s entry, it has no importer; goes with the rule above',
    from: {},
    to: { path: NODE_STREAM_CORE_WIRING_IMPORTER },
  },
  {
    name: TOOL_RULE,
    severity: 'error',
    comment:
      'a product module imports no build or check tool, nor a test: a tool names product files as data and a test is out of the graph, so no import rule reads either (the core’s generator, check:arch); each reaches a bundle only through a product module (the test half: the literal scan)',
    from: { path: PRODUCTION },
    to: { path: TOOL },
  },
  {
    name: 'zlib-engine-reaches-the-isolate-guest-only',
    severity: 'error',
    comment:
      'ADR-0573 unit 3, isolate half: the zlib engine + handle reach the isolate guest’s stream core selection (node-streams.ts) and URL engine (node-url/ada.ts, ADR-0590), and its bundle alone — else their tests; the browser hosts keep their CompressionStream zlib until the streams goal reaches them (zlib-node-lib-port, browser half), which removes this rule',
    from: {
      pathNot: [
        '(?:^|/)runtime-js/src/zlib-engine/',
        '(?:^|/)isolate-guest/src/guest/node-streams\\.ts$',
        // ADR-0590: the URL engine inflates ada.wasm with zlib.wasm's module.
        '(?:^|/)isolate-guest/src/guest/node-url/ada\\.ts$',
      ],
    },
    to: { path: '(?:^|/)runtime-js/src/zlib-engine/' },
  },
  {
    name: 'no-browser-imports-agent-bench',
    severity: 'error',
    comment: 'I8: the external diagnostic harness is never a browser/runtime dependency',
    from: { path: seg(ALL) },
    to: { path: '(?:^|/)agent-bench/' },
  },
  {
    name: 'no-browser-imports-eddy',
    severity: 'error',
    comment: 'ADR-0182: services/eddy is server-side; no browser-layer package may import it',
    from: { path: seg(ALL) },
    to: { path: seg(SERVICES) },
  },
  {
    name: 'solid-only-in-playground',
    severity: 'error',
    comment: 'D-002: solid-js only in apps/playground',
    from: { pathNot: '(?:^|/)playground/' },
    to: { path: '(?:^|/)solid-js(?:/|$)|(?:^|/)@solidjs/' },
  },
  {
    name: 'playground-app-uses-sealed-workbench-entrypoints',
    severity: 'error',
    comment: 'ADR-0282: do not resurrect app-local Workbench implementation imports',
    from: {
      path: '(?:^|/)playground/src/',
      pathNot: '(?:^|/)playground/src/(?:workbench|workers)/',
    },
    to: {
      path: '(?:^|/)playground/src/workbench/',
      pathNot: '(?:^|/)playground/src/workbench/(?:public|playground)\\.ts$',
    },
  },
  {
    name: 'workbench-package-uses-sealed-entrypoints',
    severity: 'error',
    comment:
      'ADR-0282: foreign production modules reach Workbench only through its seven package entrypoints',
    from: {
      // These artifact/parity owners prove package-private recipes; no other
      // foreign module may deep-import Workbench.
      pathNot: [
        '(?:^|/)workbench/src/',
        '(?:^|/)apps/playground/tools/(?:bake-dep-snapshots|write-preset-locks)\\.ts$',
        '(?:^|/)tools/shadow-registry/tools/(?:check-dep-snapshot-artifacts|generate-install-artifact-identity)\\.ts$',
        '(?:^|/)tools/node-parity-runner/src/worker-env-kernel-worker\\.ts$',
      ],
    },
    to: {
      path: '(?:^|/)workbench/src/',
      pathNot:
        '(?:^|/)workbench/src/(?:index|workbench/playground|workers/(?:workbench-owner-bootstrap|kernel-worker-entry|node-entry-bootstrap|dev-server-child-bootstrap|ts-lsp-worker-entry))\\.ts$',
    },
  },
  {
    name: 'monaco-only-in-lazy-editor-stack',
    severity: 'error',
    comment:
      'lazy-Monaco split: monaco-editor imports live only in the lazily-loaded editor stack; an eager import elsewhere re-glues ~800 kB gz onto the cold-start main chunk (App reaches monaco via api.monaco)',
    from: {
      path: '(?:^|/)playground/src/',
      pathNot:
        '(?:^|/)playground/src/(?:components/EditorHost\\.tsx|components/editor-host-core\\.ts|glue/monaco-env\\.ts|glue/ts-ls-monaco-providers\\.ts)$',
    },
    to: { path: '(?:^|/)monaco-editor(?:/|$)', dependencyTypesNot: ['type-only'] },
  },
  {
    name: 'editor-stack-loads-lazily',
    severity: 'error',
    comment:
      'lazy-Monaco split: the main chunk must reach the editor stack (host, core, env, LS providers — all monaco importers) ONLY via dynamic import (solid lazy() / effect-time import()) or type-only — a static value import from anywhere else re-drags monaco into the main chunk transitively',
    from: {
      path: '(?:^|/)playground/src/',
      pathNot:
        '(?:^|/)playground/src/(?:components/EditorHost\\.tsx|components/editor-host-core\\.ts|glue/monaco-env\\.ts|glue/ts-ls-monaco-providers\\.ts)$',
    },
    to: {
      path: '(?:^|/)playground/src/(?:components/EditorHost\\.tsx|components/editor-host-core\\.ts|glue/monaco-env\\.ts|glue/ts-ls-monaco-providers\\.ts)$',
      dependencyTypesNot: ['dynamic-import', 'type-only'],
    },
  },
];

/**
 * The core's rules' and TOOL_RULE's edges depcruise does not extract (it reads literal specifiers only):
 * a computed `import(x)`, `new URL(x, import.meta.url)`. Under `paths`, a production module whose
 * string literal (or template head) resolves from its directory into the core (the selection module) is an importer.
 * Not seen: a path built at runtime (`'./streams/' + x`, `` `./streams/${x}` ``, `join(…)`): no
 * literal names the core, and flagging every non-literal `import()` reds legitimate ones
 * (isolate-host codec-loader, workbench support-worker, playground presets).
 */
function nodeStreamCoreLiteralImporters(paths) {
  const fs = require('node:fs');
  const path = require('node:path');
  const ts = require('typescript');
  const core = new RegExp(NODE_STREAM_CORE);
  const wiring = new RegExp(NODE_STREAM_CORE_WIRING);
  const wiringImporter = new RegExp(NODE_STREAM_CORE_WIRING_IMPORTER);
  const production = new RegExp(PRODUCTION);
  const tool = new RegExp(TOOL);
  const test = new RegExp(TEST);
  const exclude = new RegExp(runtimeOptions.exclude.path);
  const violations = [];
  const visit = (abs) => {
    const rel = path.relative(process.cwd(), abs).split(path.sep).join('/');
    const dir = fs.statSync(abs).isDirectory();
    if (/(?:^|\/)node_modules\//.test(`${rel}/`) || exclude.test(dir ? `${rel}/` : rel)) return;
    if (dir) {
      for (const e of fs.readdirSync(abs)) visit(path.join(abs, e));
      return;
    }
    if (!/\.(?:[cm]?[jt]s|[jt]sx)$/.test(rel) || !production.test(rel) || test.test(`/${rel}`))
      return;
    if (core.test(rel) || wiring.test(rel)) return;
    const from = path.posix.dirname(rel);
    const scan = (n) => {
      if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateHead(n)) {
        const target = path.posix.join(from, n.text);
        const red = (name) =>
          violations.push({ rule: { name, severity: 'error' }, from: rel, to: n.text });
        if (n.text === NODE_STREAM_CORE_SUBPATH || core.test(`${target}/`))
          red(NODE_STREAM_CORE_RULE);
        if (wiring.test(target) && !wiringImporter.test(rel)) red(NODE_STREAM_CORE_WIRING_RULE);
        if (wiringImporter.test(target)) red(NODE_STREAM_CORE_ENTRY_RULE);
        // A relative specifier (a product module's other strings name its own runtime's paths).
        if (/^\.\.?\//.test(n.text) && (tool.test(`${target}/`) || test.test(`/${target}`)))
          red(TOOL_RULE);
      }
      ts.forEachChild(n, scan);
    };
    scan(ts.createSourceFile(rel, fs.readFileSync(abs, 'utf8'), ts.ScriptTarget.Latest));
  };
  for (const p of paths) visit(path.resolve(p));
  return violations;
}

module.exports = {
  nodeStreamCoreLiteralImporters,
  TIERS,
  seg,
  runtimeOptions,
  runtimeTopologyRules,
  dependencyPolicyOptions,
  dependencyPolicyRules,
};
