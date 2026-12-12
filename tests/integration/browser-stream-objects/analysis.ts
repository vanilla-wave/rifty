/**
 * Shared analysis helpers for browser/in-process stream-object operation tables:
 * forbidden outcome classification (`hang`, `false success`), `lost` detection, and per-object
 * summary counts. Matches `packages/isolate-host/tests/stream-lifecycle.test.ts:102-113`.
 */

/** A failure: to the callback, by rejection or throw, or none yet; anything else is a value. */
export const failed = (line: string): boolean =>
  /^(?:cb (?!undefined(?: |$)|null(?: |$))|rejects |threw |throws |does not settle|state not reached)/.test(
    line,
  );

export const pending = (line: string): boolean => line.startsWith('does not settle');

export type ForbiddenKind = 'hang' | 'false success';

export function forbidden(node: string, candidate: string): ForbiddenKind | undefined {
  if (pending(candidate)) return pending(node) ? undefined : 'hang';
  return !failed(candidate) && failed(node) ? 'false success' : undefined;
}

/** One outcome: a callback's success is one, whether it is given `undefined` or `null`. */
export const outcome = (line: string): string =>
  line.replace(/^cb (?:undefined|null)(?= |$)/, 'cb success');

/**
 * Monotonic pin merge for `UPDATE_PINS=1`:
 * - May add new cells not present in `existing`.
 * - May move an existing pinned non-Node cell to Node's value (`outcome(today) === outcome(node)`).
 * - NEVER rewrites an existing pinned non-Node cell's `today` value to another non-Node value;
 *   throws listing every blocked cell (a human deletes the pin manually to move it).
 */
export function mergeMonotonicPins(
  existing: Readonly<Record<string, OpCellPin>>,
  updates: Readonly<Record<string, OpCellPin>>,
): Record<string, OpCellPin> {
  const blocked: string[] = [];
  const merged: Record<string, OpCellPin> = { ...existing };
  for (const [cell, next] of Object.entries(updates)) {
    const prev = existing[cell];
    if (prev !== undefined) {
      const prevWasPinnedDiff = outcome(prev.today) !== outcome(prev.node);
      const nextIsNode = outcome(next.today) === outcome(next.node);
      if (prevWasPinnedDiff && next.today !== prev.today && !nextIsNode) {
        blocked.push(
          `${cell}: pinned today=${JSON.stringify(prev.today)} -> observed today=${JSON.stringify(next.today)} (node=${JSON.stringify(next.node)})`,
        );
        continue;
      }
    }
    merged[cell] = next;
  }
  if (blocked.length > 0) {
    throw new Error(
      `UPDATE_PINS=1 refuses to rewrite existing pinned non-Node cell(s) to another non-Node value (delete the pin manually to move it):\n${blocked.join('\n')}`,
    );
  }
  return Object.fromEntries(
    Object.entries(merged).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
}

/** Blocking 2-column pin (`live Node` | `rifty today`), asserted in CI. */
export interface OpCellPin {
  readonly node: string;
  readonly today: string;
  readonly owner: string;
  readonly todayForbidden?: ForbiddenKind;
}

/** On-demand 3rd-column prediction (`Node core 8a over rifty today`), not asserted in CI. */
export interface CorePlanCell extends OpCellPin {
  readonly core: string;
  readonly coreForbidden?: ForbiddenKind;
  readonly lost?: boolean;
  readonly gained?: boolean;
}

export interface ObjectSummary {
  readonly total: number;
  readonly todayEqual: number;
  readonly todayPinned: number;
  readonly todayHang: number;
  readonly todayFalseSuccess: number;
  readonly coreEqual: number;
  readonly corePinned: number;
  readonly coreHang: number;
  readonly coreFalseSuccess: number;
  readonly lost: number;
  readonly gained: number;
}

export interface CorePlanFile {
  readonly generatedAtHead: string;
  readonly host: 'in-process' | 'coi-workbench' | 'no-coi-sdk';
  readonly command: string;
  readonly excludedCoreObjects: {
    readonly rule: string;
    readonly entries: readonly string[];
  };
  readonly totals: ObjectSummary;
  readonly summaryByObject: Readonly<Record<string, ObjectSummary>>;
  readonly summaryByOwner: Readonly<Record<string, ObjectSummary>>;
  readonly cells: Readonly<Record<string, CorePlanCell>>;
}

export function buildCorePlanFile(params: {
  readonly generatedAtHead: string;
  readonly host: CorePlanFile['host'];
  readonly command: string;
  readonly excludedEntries: readonly string[];
  readonly cells: Readonly<Record<string, CorePlanCell>>;
}): CorePlanFile {
  const sortedCells = Object.fromEntries(
    Object.entries(params.cells).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
  const byObject = new Map<string, CorePlanCell[]>();
  const byOwner = new Map<string, CorePlanCell[]>();
  const all: CorePlanCell[] = [];
  for (const [cellKey, cell] of Object.entries(sortedCells)) {
    all.push(cell);
    const space = cellKey.indexOf(' ');
    const obj = space === -1 ? cellKey : cellKey.slice(space + 1);
    let objList = byObject.get(obj);
    if (!objList) {
      objList = [];
      byObject.set(obj, objList);
    }
    objList.push(cell);
    let ownerList = byOwner.get(cell.owner);
    if (!ownerList) {
      ownerList = [];
      byOwner.set(cell.owner, ownerList);
    }
    ownerList.push(cell);
  }
  const summaryByObject = Object.fromEntries(
    [...byObject.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => [k, summarizeObject(v)]),
  );
  const summaryByOwner = Object.fromEntries(
    [...byOwner.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => [k, summarizeObject(v)]),
  );
  return {
    generatedAtHead: params.generatedAtHead,
    host: params.host,
    command: params.command,
    excludedCoreObjects: {
      rule: 'Objects classified as `core` (`instanceof` @riftydev/io Stream/Readable/Writable) switch onto Node stream core during wiring and are excluded from column 3 (guest-core over unchanged @riftydev/io Writable produces transient cross-core errors such as ERR_UNKNOWN_ENCODING that do not occur after wiring).',
      entries: [...params.excludedEntries],
    },
    totals: summarizeObject(all),
    summaryByObject,
    summaryByOwner,
    cells: sortedCells,
  };
}

export function summarizeObject(
  cells: ReadonlyArray<{ readonly node: string; readonly today: string; readonly core?: string }>,
): ObjectSummary {
  let todayEqual = 0;
  let todayPinned = 0;
  let todayHang = 0;
  let todayFalseSuccess = 0;
  let coreEqual = 0;
  let corePinned = 0;
  let coreHang = 0;
  let coreFalseSuccess = 0;
  let lost = 0;
  let gained = 0;
  for (const c of cells) {
    const nOut = outcome(c.node);
    const tOut = outcome(c.today);
    if (c.today === c.node || tOut === nOut) todayEqual++;
    else todayPinned++;
    const tf = forbidden(c.node, c.today);
    if (tf === 'hang') todayHang++;
    else if (tf === 'false success') todayFalseSuccess++;

    if (c.core !== undefined) {
      const cOut = outcome(c.core);
      if (c.core === c.node || cOut === nOut) coreEqual++;
      else corePinned++;
      const cf = forbidden(c.node, c.core);
      if (cf === 'hang') coreHang++;
      else if (cf === 'false success') coreFalseSuccess++;
      if (tOut === nOut && cOut !== nOut) lost++;
      if (tOut !== nOut && cOut === nOut) gained++;
    }
  }
  return {
    total: cells.length,
    todayEqual,
    todayPinned,
    todayHang,
    todayFalseSuccess,
    coreEqual,
    corePinned,
    coreHang,
    coreFalseSuccess,
    lost,
    gained,
  };
}
