// Job → lane. Rules, not judgment:
// an unknown job name in the gating workflow is reported, never guessed (goal I2 counts test jobs).

/** @typedef {'change-scope' | 'static' | 'build' | 'node' | 'browser' | 'gate'} GatingLane */

/** Gating-workflow job name → lane. First match wins; matrix children carry `(…)`. */
export const GATING_LANES = /** @type {const} */ ([
  [/^Change scope$/, 'change-scope'],
  [/^lint-and-typecheck\b/, 'static'],
  [/^static-queue$/, 'static'], // a candidate's static stage (ADR-0323 correction 2026-12-07)
  [/^build$/, 'build'], // playground-dist for e2e-deploy: no test job
  [/^unit-and-conformance\b/, 'node'],
  [
    /^(?:e2e-chromium|e2e-deploy|browser-unit-chromium|no-coi-chromium|browser-floor-chromium)\b/,
    'browser',
  ],
  [/^CI gate$/, 'gate'],
]);

export const GATE_JOB = 'CI gate';

/**
 * @param {string} name
 * @returns {GatingLane | null}
 */
export function gatingLane(name) {
  for (const [re, lane] of GATING_LANES) if (re.test(name)) return lane;
  return null;
}

/** @param {GatingLane | null} lane */
export const isTestLane = (lane) => lane === 'node' || lane === 'browser';

/**
 * Report lane: browser lanes split by suite, node by matrix value; other workflows by name.
 * @param {string} workflow
 * @param {string} name
 * @param {boolean} gating
 */
export function reportLane(workflow, name, gating) {
  if (!gating) return `workflow:${workflow}`;
  const lane = gatingLane(name);
  if (lane === 'browser') return name.replace(/\s*\(.*$/, '');
  if (lane === 'node') {
    const m = /\(([^,)]+)/.exec(name);
    return m ? `node:${m[1]}` : 'node';
  }
  return lane ?? `unknown:${name}`;
}

/** A job concluded red. `cancelled` counts only when not a run-level cancel (caller decides). */
export const RED = new Set(['failure', 'timed_out']);
