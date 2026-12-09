/**
 * CI-only packed JS ceilings; min bytes / sum of separately gzipped chunks.
 * 2026-12-09, Node24.16/esbuild0.28/Chromium148, PR #735 head @9532cedce (main @69a8785 + #735):
 * Rebaseline: generic gzip cap exhausted by cumulative runtime growth, no single leak. Generic
 * gzip per merged PR: 316309 (#643) … 317865 (#664) → 323883 (#721) → 323956 (#725) → 324436
 * (#730) → 326013 (#736) → 331878 (#728) → 333426 (#735) > 332000. Inbound, each alone vs main
 * @69a8785: #729 +4373/+8096, #732 +6268/?, #733 +5912/+6938, #726 +201/+5210 (generic/toolchain
 * gzip); all landed ≈350 KB generic, toolchain ≈400 KB + #732's (≈406 KB if it ≈ its generic
 * delta) vs the new 501000/569000.
 * User accepted this rebaseline 2026-12-09; size reduction is the user's, later (sandbox
 * capability atomicity) — no trimming or size mechanism now.
 * artifact    cleaned min/gzip    reintroduced io/compiler leak min/gzip
 * main        96062/30047       204107/62717
 * sw          17339/6094        125502/38769
 * generic     1084915/333426    4637393/1354725
 * toolchain   1219763/379215    4772082/1400345
 * Ceilings: cleaned ×1.5 rounded up to 1000 B; every remeasured leak crosses both.
 * Previous rebaseline 2026-09-13 @db50e46b2 (PR #299 follow-up); lazy default-vfs entry kept.
 * Bumps require remeasurement + cause here in the same PR. Absolute caps:
 * cumulative small growth can cross one; this is not a shrink-only ratchet.
 * Raw reports/requests: docs/backlog/toolchain-build/reference/client-bundle-budget-evidence.json.
 */
export const CLIENT_BUNDLE_BUDGETS = {
  main: { min: 145_000, gzip: 46_000 },
  sw: { min: 27_000, gzip: 10_000 },
  generic: { min: 1_628_000, gzip: 501_000 },
  toolchain: { min: 1_830_000, gzip: 569_000 },
};

/** The report must already include all readiness-joined JS requests. */
export function assertClientBundleBudgets(report, boot) {
  const failures = [];
  for (const [name, limits] of Object.entries(CLIENT_BUNDLE_BUDGETS)) {
    const matches = report.rows.filter((row) => row.name === name);
    if (matches.length !== 1) {
      failures.push(`${name}: expected one artifact, got ${matches.length}`);
      continue;
    }
    const row = matches[0];
    for (const [metric, ceiling] of Object.entries(limits)) {
      const bytes = row[metric];
      if (!Number.isSafeInteger(bytes) || bytes <= 0)
        failures.push(`${name}: invalid ${metric} byte count ${bytes}`);
      else if (bytes > ceiling) failures.push(`${name}: ${metric} ${bytes} B exceeds ${ceiling} B`);
    }
    if (!['generic', 'toolchain'].includes(name)) continue;
    if (!Array.isArray(row.compiler) || row.compiler.length === 0)
      failures.push(`${name}: missing compiler provenance`);
    else if (row.compiler.some((path) => row.eager.includes(path)))
      failures.push(`${name}: TypeScript compiler in eager graph`);
    const observations = boot.rows.filter((observation) => observation.name === name);
    if (observations.length === 0) failures.push(`${name}: missing browser boot observation`);
    const observedJs = new Set(
      observations.flatMap((observation) =>
        observation.requests.filter((path) => path.endsWith('.js')),
      ),
    );
    for (const path of observedJs) {
      if (!row.eager.includes(path)) failures.push(`${name}: unaccounted boot JS ${path}`);
    }
  }
  if (failures.length) throw new Error(`Client bundle budget failed:\n${failures.join('\n')}`);
}
