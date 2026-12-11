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

export interface OpCellPin {
  readonly node: string;
  readonly today: string;
  readonly core?: string;
  readonly owner: string;
  readonly todayForbidden?: ForbiddenKind;
  readonly coreForbidden?: ForbiddenKind;
  readonly lost?: boolean;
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
