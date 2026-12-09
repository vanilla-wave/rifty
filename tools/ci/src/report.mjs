// Assembles goal I1–I5 over one window and renders the one-minute read.
import { nextRunsWithoutChange, reRolls, retrySettings } from './audit.mjs';
import { auditDiff } from './diff-audit.mjs';
import { ancestry, loadMain } from './history.mjs';
import {
  classifyReds,
  docsOnlyOf,
  hoursBreakdown,
  i1,
  i2,
  i3,
  i4,
  loadReds,
  queueOutcomes,
} from './invariants.mjs';
import { loadModel } from './model.mjs';

/**
 * @typedef {import('./invariants.mjs').Invariant} Invariant
 * @typedef {{
 *   from: string, to: string, invariants: Invariant[], incomplete: string[], final: string[],
 *   hours: ReturnType<typeof hoursBreakdown>, queue: ReturnType<typeof queueOutcomes>,
 * }} Report
 */

/**
 * @param {import('./source.mjs').Source} source
 * @param {{ from: string, to: string, slots: number, slotsSource: string }} opts slotsSource: where S comes from
 * @returns {Promise<Report>}
 */
export async function buildReport(source, { from, to, slots, slotsSource }) {
  const model = await loadModel(source, from, to);
  const pulls = await source.pulls();
  const main = await loadMain(source, from);
  const mergedInWindow = pulls.filter(
    (p) => p.merged_at !== null && p.merged_at >= from && p.merged_at < to,
  );
  // a PR GitHub marks merged through another (stacked) never reached main by its own merge
  const onMain = (/** @type {import('./source.mjs').Pull} */ p) =>
    p.base_ref === 'main' && p.merge_commit_sha !== null && main.mergeShas.has(p.merge_commit_sha);
  const merged = mergedInWindow.filter(onMain);
  const reds = await loadReds(model, source);
  const verdicts = await classifyReds(reds, ancestry(source, main), pulls);
  const docsOnly = await docsOnlyOf(source, merged);
  const invariants = [
    i1(
      model,
      { merged, off: mergedInWindow.filter((p) => !onMain(p)) },
      docsOnly,
      slots,
      slotsSource,
    ),
    i2(model, verdicts),
    i3(model),
    await i4(model, source, main, pulls),
    await i5(model, source, main, pulls, merged, reds),
  ];
  // an invariant's own inputs missing: it is not computed (names them), never green
  for (const inv of invariants)
    if (inv.missing.length && inv.verdict === 'green') inv.verdict = 'not computed';
  return {
    from,
    to,
    invariants,
    incomplete: [...new Set(model.incomplete)],
    final: model.final,
    hours: hoursBreakdown(model, verdicts),
    queue: queueOutcomes(model, verdicts),
  };
}

/**
 * @param {import('./model.mjs').Model} model
 * @param {import('./source.mjs').Source} source
 * @param {import('./history.mjs').Main} main
 * @param {import('./source.mjs').Pull[]} pulls
 * @param {import('./source.mjs').Pull[]} merged
 * @param {import('./invariants.mjs').Red[]} reds
 * @returns {Promise<Invariant>}
 */
async function i5(model, source, main, pulls, merged, reds) {
  /** @type {import('./diff-audit.mjs').Signal[]} */
  const signals = [];
  /** @type {string[]} */
  const unreadable = [];
  /** @type {string[]} */
  const ends = [];
  for (const t of [model.from, model.to]) {
    const tip = main.tipBefore(t);
    if (tip === null) unreadable.push(`main tip at ${t} unknown: retries not read there`);
    else if (!ends.includes(tip)) ends.push(tip);
  }
  for (const ref of ends) {
    const r = await retrySettings(source, ref);
    signals.push(...r.signals);
    unreadable.push(...r.unreadable);
  }
  for (const r of reds) {
    for (const id of r.flaky)
      signals.push({
        kind: 'passed on runner retry',
        where: `run ${r.run.id} job '${r.job.name}'`,
        text: id,
      });
  }
  const rolls = reRolls(model, await source.rerunJournal(model.from));
  signals.push(...rolls.signals);
  const next = await nextRunsWithoutChange(model, source, pulls);
  signals.push(...next.signals);
  unreadable.push(...next.unknown);
  for (const p of merged) {
    const files = await source.pullFiles(p);
    if (files === null) {
      unreadable.push(`#${p.number}: files unavailable`);
      continue;
    }
    const a = auditDiff(p.number, files);
    signals.push(...a.signals);
    unreadable.push(...a.unreadable);
  }
  /** @type {Map<string, number>} */
  const kinds = new Map();
  for (const s of signals) kinds.set(s.kind, (kinds.get(s.kind) ?? 0) + 1);
  return {
    id: 'I5',
    title: 'non-PR reds closed by removing the input: retries 0, no unjustified signal',
    value: signals.length
      ? [...kinds].map(([k, n]) => `${k} ${n}`).join(', ')
      : 'no signal found; not computed: the widened-accepted-outcome-list rule is not built',
    threshold: 'no signal',
    // The widened-outcome-list rule is not built: without it I5 can be red, never green.
    verdict: signals.length ? 'red' : 'not computed',
    caveats: [
      `ci:rerun re-runs (journaled, allowed by the user 2026-12-06; not a signal, map M6): ${rolls.journaled.length}${rolls.journaled.length ? ` — ${rolls.journaled.join(', ')}` : ''}`,
      'Not built: widened accepted outcome list (reuse check:test-oracles `race` detector, map unit 3) — I5 cannot read green until it is.',
      "Retries read at main tips at window start and end (every runner config, root package.json, workflows), not at every commit; runner retries seen only in red jobs' logs.",
      "Not built: the exception for a next run that brings the `main` commits closing its red's flake-sentry issues (flake-sentry files them, map unit 12; this rule does not read them) — such a run is still listed.",
      'A capability-read skip is checked to still run in a blocking lane only as far as a `browserName` skip covering Chromium (`=== "chromium"`, `!== "webkit"`: every blocking browser lane runs Chromium) and a `crossOriginIsolated` read outside `page.evaluate(…)` (read in the runner, never true in Node) are unjustified; a bound is seen only by its name (timeout/budget/deadline/memory limit in it, a time in ms `…Ms`/`…_MS`, `toBeLessThan(`) as `name: n` / `= n` / `name(…n…)` changed in place (a bare positional `}, 60_000)` after a callback is not; a global `setTimeout(fn, n)` names no bound); numbers ≥ 1000 no bound name reads (a positional timeout of a helper, a race timer, a named bound moved to a position) that a change block grows over its smallest removed one or replaces by a name are listed unreadable, smaller ones (a timeout in seconds, `30 * 1000`) are not seen; a bound named inside a string (options a harness runs) that grows or goes is listed unreadable; a runner budget added where the default applied is an `added bound` signal, except on an `.each`/`.for` call with a multi-line or computed table (≈ 365 of 672 calls, 2026-12-06) and the other limits in `tools/ci/README.md`. Diffs read: test files, runner configs and the parity-runner harness (`tools/node-parity-runner/src/`); a bound in other non-test source a test imports is not read. A grown skip table (`…SKIP…` constant, `--skip=`) is listed unreadable, its new row not judged.',
    ],
    details: signals.map((s) => `${s.kind}: ${s.where} — ${s.text}`),
    missing: unreadable,
  };
}

/**
 * @param {Report} report
 * @param {{ fingerprint: string, maxDetails?: number }} opts
 */
export function render(report, { fingerprint, maxDetails = 12 }) {
  const lines = [
    `CI throughput report  ${report.from} .. ${report.to}  (snapshot ${fingerprint})`,
    '',
  ];
  if (report.incomplete.length) {
    lines.push(`INCOMPLETE DATA — no verdict below is final (${report.incomplete.length}):`);
    for (const m of report.incomplete.slice(0, maxDetails)) lines.push(`  ! ${m}`);
    if (report.incomplete.length > maxDetails)
      lines.push(`  ! … ${report.incomplete.length - maxDetails} more`);
    lines.push(
      "  --refresh re-reads the window's lists and unfinished runs; finished runs, logs and diffs stay cached.",
    );
    lines.push('');
  }
  if (report.final.length) {
    lines.push(
      `Read as final (${report.final.length}): records GitHub left unfinished, over by their own fields:`,
    );
    for (const m of report.final.slice(0, maxDetails)) lines.push(`  = ${m}`);
    if (report.final.length > maxDetails)
      lines.push(`  = … ${report.final.length - maxDetails} more (--details all)`);
    lines.push('');
  }
  for (const inv of report.invariants) {
    const verdict = report.incomplete.length ? 'INCOMPLETE' : inv.verdict.toUpperCase();
    lines.push(`${inv.id} ${verdict.padEnd(10)} ${inv.title}`);
    lines.push(`   value ${inv.value}`);
    lines.push(`   need  ${inv.threshold}`);
    for (const c of inv.caveats) lines.push(`   ~ ${c}`);
    for (const m of inv.missing.slice(0, maxDetails)) lines.push(`   ! missing: ${m}`);
    if (inv.missing.length > maxDetails)
      lines.push(`   ! … ${inv.missing.length - maxDetails} more missing (--details all)`);
    for (const d of inv.details.slice(0, maxDetails)) lines.push(`   - ${d}`);
    if (inv.details.length > maxDetails)
      lines.push(`   - … ${inv.details.length - maxDetails} more (--details all)`);
    lines.push('');
  }
  const q = report.queue;
  const n = q.passed.length + q.pr.length + q.nonPr.length + q.none.length;
  const ids = (/** @type {number[]} */ xs) =>
    xs.length
      ? ` (runs ${xs.slice(0, maxDetails).join(' ')}${xs.length > maxDetails ? ' …' : ''})`
      : '';
  lines.push(
    `Merge queue: ${n} candidates (merge_group runs); passed ${q.passed.length}; ejected — PR-caused ${q.pr.length}${ids(q.pr)}, non-PR ${q.nonPr.length}${ids(q.nonPr)}, no verdict (timeout, dequeue, cancel) ${q.none.length}${ids(q.none)}; static stage red ${q.staticRed.length}${ids(q.staticRed)} (revisit lanes beside it at 2 a week: ADR-0323 2026-12-07); re-enqueued after an ejection: ${q.reEnqueued.length ? q.reEnqueued.join(' ') : 'none'}`,
    '',
  );
  const { total, lane, cause } = report.hours;
  const row = (/** @type {[string, number]} */ [k, h]) =>
    `   ${h.toFixed(1).padStart(8)} h ${((100 * h) / (total || 1)).toFixed(1).padStart(5)}%  ${k}`;
  lines.push(
    `Runner-hours ${total.toFixed(1)} (all workflows, jobs with a runner, re-run copies dropped)`,
  );
  lines.push('  by lane:', ...lane.map(row), '  by cause:', ...cause.map(row));
  return `${lines.join('\n')}\n`;
}

/** @param {Report} report  0 all green, 1 any red/not computed invariant, 2 incomplete data */
export function exitCode(report) {
  if (report.incomplete.length) return 2;
  return report.invariants.every((i) => i.verdict === 'green') ? 0 : 1;
}
