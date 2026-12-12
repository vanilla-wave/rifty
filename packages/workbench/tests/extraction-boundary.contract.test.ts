import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, extname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Loader, build, transform } from 'esbuild';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { EXTRACTION_MAP } from './extraction-map.ts';

const PACKAGE_ROOT = resolve(fileURLToPath(new URL('../', import.meta.url)));
const REPO_ROOT = resolve(PACKAGE_ROOT, '../..');
const APP_SRC_ROOT = resolve(REPO_ROOT, 'apps/playground/src');
const PACKAGE_SRC_ROOT = resolve(PACKAGE_ROOT, 'src');

const EXPORTED_SOURCE_ENTRIES = [
  'src/index.ts',
  'src/workbench/playground.ts',
  'src/workers/workbench-owner-bootstrap.ts',
  'src/workers/kernel-worker-entry.ts',
  'src/workers/node-entry-bootstrap.ts',
  'src/workers/dev-server-child-bootstrap.ts',
  'src/workers/ts-lsp-worker-entry.ts',
  'src/workers/no-coi-toolchain-worker.ts',
] as const;

// ADR-0437: independently built static carriers; not new package subpath exports.
const SUPPORT_ASSET_ENTRIES = [
  'src/support/support-worker.ts',
  'src/support/support-child.ts',
  'src/support/support-module.ts',
  'src/support/support-service-worker.ts',
] as const;

const EXPECTED_EXTERNAL_PACKAGES = [
  '@riftydev/git',
  '@riftydev/io',
  '@riftydev/kernel',
  '@riftydev/net',
  '@riftydev/npm-client',
  '@riftydev/runtime-js',
  '@riftydev/service-worker',
  '@riftydev/shadow-registry',
  '@riftydev/shell',
  '@riftydev/ts-language-service',
  '@riftydev/vfs',
  'brotli-compress', // ADR-0546: lazy host-side snapshot encoder.
  'semver',
] as const;

interface PackageManifest {
  readonly exports: Readonly<Record<string, string>>;
  readonly dependencies: Readonly<Record<string, string>>;
}

interface ModuleReference {
  readonly importer: string;
  readonly specifier: string;
}

interface ClosureAudit {
  readonly files: ReadonlySet<string>;
  readonly externalPackages: ReadonlySet<string>;
  readonly escapedEdges: readonly string[];
  readonly unresolvedEdges: readonly string[];
  readonly allReferences: readonly ModuleReference[];
  readonly importMetaEnvFiles: readonly string[];
}

function isProductionSource(path: string): boolean {
  return (
    /\.(?:[cm]?[jt]sx?|json)$/u.test(path) &&
    !/[\\/]test-fixtures[\\/]/u.test(path) &&
    !/(?:\.(?:contract\.)?(?:fault\.)?test|\.test-fixture)\.[cm]?[jt]sx?$/u.test(path)
  );
}

function readManifest(): PackageManifest {
  return JSON.parse(readFileSync(resolve(PACKAGE_ROOT, 'package.json'), 'utf8')) as PackageManifest;
}

function packageName(specifier: string): string {
  if (specifier.startsWith('@')) return specifier.split('/').slice(0, 2).join('/');
  return specifier.split('/')[0] ?? specifier;
}

function moduleReferences(path: string, sourceText: string): readonly ModuleReference[] {
  const source = ts.createSourceFile(path, sourceText, ts.ScriptTarget.Latest, true);
  const references: ModuleReference[] = [];

  function visit(node: ts.Node): void {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier !== undefined &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      references.push({ importer: path, specifier: node.moduleSpecifier.text });
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const argument = node.arguments[0];
      if (node.arguments.length === 1 && argument !== undefined && ts.isStringLiteral(argument)) {
        references.push({ importer: path, specifier: argument.text });
      }
    }
    ts.forEachChild(node, visit);
  }

  visit(source);
  return references;
}

function usesImportMetaEnv(path: string, sourceText: string): boolean {
  const source = ts.createSourceFile(path, sourceText, ts.ScriptTarget.Latest, true);
  let found = false;

  function isImportMeta(node: ts.Node): boolean {
    return (
      ts.isMetaProperty(node) &&
      node.keywordToken === ts.SyntaxKind.ImportKeyword &&
      node.name.text === 'meta'
    );
  }

  function visit(node: ts.Node): void {
    if (
      (ts.isPropertyAccessExpression(node) &&
        node.name.text === 'env' &&
        isImportMeta(node.expression)) ||
      (ts.isElementAccessExpression(node) &&
        node.argumentExpression !== undefined &&
        ts.isStringLiteral(node.argumentExpression) &&
        node.argumentExpression.text === 'env' &&
        isImportMeta(node.expression))
    ) {
      found = true;
      return;
    }
    ts.forEachChild(node, visit);
  }

  visit(source);
  return found;
}

function relativeSource(importer: string, specifier: string): string | null {
  if (!specifier.startsWith('.')) return null;
  const base = resolve(dirname(importer), specifier);
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.js`,
    `${base}.mjs`,
    `${base}.json`,
    resolve(base, 'index.ts'),
    resolve(base, 'index.tsx'),
    resolve(base, 'index.js'),
  ];
  return (
    candidates.find((candidate) => existsSync(candidate) && statSync(candidate).isFile()) ?? base
  );
}

function isOutsidePackage(path: string): boolean {
  const fromPackage = relative(PACKAGE_ROOT, path);
  return (
    fromPackage === '..' ||
    fromPackage.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) ||
    isAbsolute(fromPackage)
  );
}

function sourceClosure(entries: readonly string[]): ClosureAudit {
  const pending = [...entries];
  const files = new Set<string>();
  const externalPackages = new Set<string>();
  const escapedEdges: string[] = [];
  const unresolvedEdges: string[] = [];
  const allReferences: ModuleReference[] = [];
  const importMetaEnvFiles: string[] = [];

  while (pending.length > 0) {
    const path = pending.pop();
    if (path === undefined || files.has(path)) continue;
    files.add(path);
    const sourceText = readFileSync(path, 'utf8');
    if (usesImportMetaEnv(path, sourceText)) importMetaEnvFiles.push(relative(PACKAGE_ROOT, path));

    const references = moduleReferences(path, sourceText);
    allReferences.push(...references);
    for (const reference of references) {
      const dependency = relativeSource(path, reference.specifier);
      if (dependency === null) {
        externalPackages.add(packageName(reference.specifier));
        continue;
      }
      const edge = `${relative(PACKAGE_ROOT, path)} -> ${reference.specifier}`;
      if (isOutsidePackage(dependency)) {
        escapedEdges.push(edge);
      } else if (!existsSync(dependency) || !statSync(dependency).isFile()) {
        unresolvedEdges.push(edge);
      } else {
        pending.push(dependency);
      }
    }
  }

  return {
    files,
    externalPackages,
    escapedEdges: escapedEdges.sort(),
    unresolvedEdges: unresolvedEdges.sort(),
    allReferences,
    importMetaEnvFiles: importMetaEnvFiles.sort(),
  };
}

function productionFiles(root: string): readonly string[] {
  const pending = [root];
  const files: string[] = [];
  while (pending.length > 0) {
    const path = pending.pop();
    if (path === undefined) continue;
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      const child = resolve(path, entry.name);
      if (entry.isDirectory()) pending.push(child);
      else if (entry.isFile() && isProductionSource(child)) files.push(child);
    }
  }
  return files.sort();
}

function resolvedExportEntries(): readonly string[] {
  return Object.values(readManifest().exports).map((target) => resolve(PACKAGE_ROOT, target));
}

function resolvedBuildEntries(): readonly string[] {
  return [
    ...resolvedExportEntries(),
    ...SUPPORT_ASSET_ENTRIES.map((path) => resolve(PACKAGE_ROOT, path)),
  ];
}

function sourceLoader(path: string): Loader {
  switch (extname(path)) {
    case '.ts':
    case '.mts':
    case '.cts':
      return 'ts';
    case '.tsx':
      return 'tsx';
    case '.jsx':
      return 'jsx';
    case '.json':
      return 'json';
    default:
      return 'js';
  }
}

async function runtimeBearingSourcesOutsideBuild(): Promise<readonly string[]> {
  const manifest = readManifest();
  const result = await build({
    absWorkingDir: PACKAGE_ROOT,
    entryPoints: resolvedBuildEntries(),
    bundle: true,
    external: Object.keys(manifest.dependencies).flatMap((dependency) => [
      dependency,
      `${dependency}/*`,
    ]),
    format: 'esm',
    logLevel: 'silent',
    metafile: true,
    outdir: resolve(PACKAGE_ROOT, '.runtime-reachability-output'),
    platform: 'browser',
    target: 'es2022',
    treeShaking: true,
    write: false,
  });
  const runtimeInputs = new Set(
    Object.keys(result.metafile.inputs).map((path) => resolve(PACKAGE_ROOT, path)),
  );
  const outsideBuild = productionFiles(PACKAGE_SRC_ROOT).filter((path) => !runtimeInputs.has(path));
  const emitted = await Promise.all(
    outsideBuild.map(async (path) => ({
      path,
      code: (
        await transform(readFileSync(path, 'utf8'), {
          format: 'esm',
          loader: sourceLoader(path),
          target: 'es2022',
          treeShaking: true,
        })
      ).code,
    })),
  );
  return emitted
    .filter(({ code }) => code.trim().length > 0)
    .map(({ path }) => relative(PACKAGE_ROOT, path))
    .sort();
}

describe('@riftydev/workbench extraction boundary', () => {
  it('pins the retained 221-file move, including all 106 tests and three fixtures', () => {
    expect(EXTRACTION_MAP).toHaveLength(221);
    expect(new Set(EXTRACTION_MAP.map(([source]) => source)).size).toBe(221);
    expect(new Set(EXTRACTION_MAP.map(([, target]) => target)).size).toBe(221);
    expect(
      EXTRACTION_MAP.filter(([, target]) =>
        /(?:[\\/]test-fixtures[\\/]|(?:\.(?:contract\.)?(?:fault\.)?test|\.test-fixture)\.[cm]?[jt]sx?$)/u.test(
          target,
        ),
      ),
    ).toHaveLength(109);

    expect(
      EXTRACTION_MAP.filter(([source]) => existsSync(resolve(APP_SRC_ROOT, source))).map(
        ([source]) => source,
      ),
    ).toEqual([]);
    expect(
      EXTRACTION_MAP.filter(
        ([, target]) =>
          !existsSync(
            target === 'glue/npm-shell-command.test.ts'
              ? resolve(PACKAGE_ROOT, '../../tests/integration/npm-shell-command.test.ts')
              : resolve(PACKAGE_SRC_ROOT, target),
          ),
      ).map(([, target]) => target),
    ).toEqual([]);
  });

  it('resolves exactly the eight sealed package source entries', () => {
    const entries = resolvedExportEntries();
    expect(entries.map((path) => relative(PACKAGE_ROOT, path))).toEqual(EXPORTED_SOURCE_ENTRIES);
    expect(
      entries.filter((path) => !existsSync(path)).map((path) => relative(PACKAGE_ROOT, path)),
    ).toEqual([]);
    expect(entries.filter(isOutsidePackage)).toEqual([]);
  });

  it('contains the whole production closure with no unreachable implementation files', () => {
    const entries = resolvedBuildEntries();
    const closure = sourceClosure(entries);
    const packageProductionFiles = productionFiles(PACKAGE_SRC_ROOT);

    expect(closure.escapedEdges).toEqual([]);
    expect(closure.unresolvedEdges).toEqual([]);
    // 136 → 139 (2026-08-16, #256 first-open unit): file-size-ratchet splits
    // riding the delivery — owner-protocol-inspect.ts + owner-protocol-pty.ts
    // (owner-protocol.ts was pushed past 800) and
    // workbench-browser-owner-spawn.ts (browser owner sat at its exact pin).
    // 139 → 140 (2026-08-19, #255 silence deadline): same ratchet, same
    // reason — open-workbench.ts sat at its exact pin, so the one options
    // validation authority moved to internal/workbench-options.ts.
    // 140 → 141 (2026-08-19, #247 item 5): emnapi install policy.
    // 141 → 143 (2026-08-24, ADR-0362): PTY pending-authority file-size split
    // and the owner-only `.bin` path classifier.
    // 143 → 142 (2026-08-31, ADR-0371): delete the N=1 owner asset authority.
    // 142 → 143 (2026-09-01, ADR-0375): public no-COI toolchain Worker.
    // 143 → 145 (2026-09-01, ADR-0375): generic finalizer + bounded gap provenance.
    // 145 → 146 (PR #122): browser-project-runtime.ts owns kind dispatch.
    // 146 → 147 (ADR-0379): deep resident-entry admission authority.
    // 147 → 148 (PR #313): first-use no-COI install/activation module.
    // ADR-0384: seven package implementations now belong to registry.
    // ADR-0386: standard dependency snapshot tar codec.
    // ADR-0387: published dependency snapshot producer.
    // ADR-0394: snapshot overlay, claim reading and owner type/tree helpers.
    // ADR-0407: stored catalog schema/projection extracted without another state owner.
    // ADR-0392: shared claim guard, thin claim FS, install context and durable-equality adapter.
    // ADR-0412: source-only dependency snapshot preparation validation.
    // ADR-0414/0415: companion package policy and pure package-runtime tree composition.
    // ADR-0418: project policy view and invocation command composition.
    // ADR-0420: explicit no-COI snapshot application composition.
    // PR #299: targeted page reads extracted from the ratcheted owner module.
    // ADR-0432: native storage diagnosis shares the owner's existing publication point.
    // ADR-0437: three diagnostic modules and four separately emitted probe assets.
    // ADR-0445: one no-COI invocation scope shared by project command and runBin.
    // ADR-0487: package JSON/spec helpers split from the ratcheted npm command.
    // ADR-0531: guest layout module; legacy index parsing split from the
    // ratcheted playground project authority.
    // ADR-0543: dependency snapshot projection selects the target runtime tier.
    // 176 → 175 (ADR-0135 correction 2026-11-17): stamp-miss restore's dev-boot predicate removed.
    // 175 → 176 (ADR-0586 §Presets): first-install lockfile root check, shared by define and owner admission.
    // 176 → 177 (PR #651): one byte-exact base64 helper replaces three copies in glue.
    // 177 → 178: glue/brotli-in-turns.ts, the producer's Brotli in steps with a turn between.
    // 178 → 184: link realm, owner VFS view, tree-image links, no-COI recovery tree, glue VFS
    // entries (ADR-0596); workers/node-entry-main.ts — the program off the entry's top-level await
    // (ADR-0595).
    // 184 → 186 (ADR-0599): workers/project-revision-reach.ts (Files frame reach, helpers moved out
    // of the ratcheted workbench-project-vfs.ts), workers/scm-revision-reach.ts.
    expect(packageProductionFiles).toHaveLength(186);
    expect([...closure.files].sort()).toEqual(packageProductionFiles);
  });

  it('does not retain runtime-bearing source outside published library and probe asset build entries', async () => {
    expect(await runtimeBearingSourcesOutsideBuild()).toEqual([]);
  });

  it('imports only declared lower packages and no App, bundler query, env, Solid, or Monaco code', () => {
    const closure = sourceClosure(resolvedExportEntries());
    const references = closure.allReferences;

    expect([...closure.externalPackages].sort()).toEqual(EXPECTED_EXTERNAL_PACKAGES);
    expect(Object.keys(readManifest().dependencies).sort()).toEqual(EXPECTED_EXTERNAL_PACKAGES);
    expect(
      references
        .filter(
          ({ specifier }) =>
            specifier.includes('apps/playground') || specifier.startsWith('@riftydev/playground'),
        )
        .map(({ importer, specifier }) => `${relative(PACKAGE_ROOT, importer)} -> ${specifier}`),
    ).toEqual([]);
    expect(references.filter(({ specifier }) => specifier.includes('?'))).toEqual([]);
    expect(closure.importMetaEnvFiles).toEqual([]);
    expect(
      references.filter(({ specifier }) => {
        const dependency = packageName(specifier);
        return dependency === 'solid-js' || dependency === 'monaco-editor';
      }),
    ).toEqual([]);
  });
});
