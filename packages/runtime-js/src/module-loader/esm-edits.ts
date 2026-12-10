/**
 * The ES module transform's edits and their rendering over the source. Producers (declaration
 * plan, import references, top-level-await sites) each hand a list; `applyEdits` takes them in
 * rank order. Ranges are `[start, end)` over the source, never empty.
 * - A replacement: the range becomes `text`; nothing may lie inside it.
 * - A wrap: `open` before the range, `close` after it, the range kept; edits inside it stay inside.
 * Order is containment: an outer wrap opens first and closes last; a wrap closing where another
 * opens closes first. At an equal range a wrap holds a replacement, and of two wraps the
 * earlier-ranked producer's is outer (within one producer: the earlier emitted). Anything else —
 * a partial overlap, an edit inside a replacement, an empty or out-of-source range — throws.
 */

export type EsmEdit = EsmReplacement | EsmWrap;

export interface EsmReplacement {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

export interface EsmWrap {
  readonly start: number;
  readonly end: number;
  readonly open: string;
  readonly close: string;
}

export interface AppliedEdits {
  readonly body: string;
  /**
   * 1-based output line -> 1-based source line: after a source newline, the next source line;
   * else its first source character's (its own newline included); else `0` (generated text only).
   */
  readonly lineMap: readonly number[];
}

interface Ranked {
  readonly edit: EsmEdit;
  readonly rank: number;
  readonly seq: number;
}

const isWrap = (edit: EsmEdit): edit is EsmWrap => 'open' in edit;

function describe(edit: EsmEdit): string {
  return `[${edit.start}, ${edit.end}) ${JSON.stringify(isWrap(edit) ? [edit.open, edit.close] : edit.text)}`;
}

/** `producers`: edit lists, outermost rank first. */
export function applyEdits(
  source: string,
  producers: readonly (readonly EsmEdit[])[],
): AppliedEdits {
  const ranked: Ranked[] = [];
  producers.forEach((edits, rank) => {
    for (const edit of edits) {
      if (!(edit.start >= 0 && edit.start < edit.end && edit.end <= source.length))
        throw new Error(`internal: ESM edit ${describe(edit)} has an empty or out-of-source range`);
      ranked.push({ edit, rank, seq: ranked.length });
    }
  });
  ranked.sort(
    (a, b) =>
      a.edit.start - b.edit.start ||
      b.edit.end - a.edit.end ||
      Number(isWrap(b.edit)) - Number(isWrap(a.edit)) ||
      a.rank - b.rank ||
      a.seq - b.seq,
  );

  const out = new Output(source);
  const open: EsmEdit[] = [];
  const closeTop = (): void => {
    const top = open.pop() as EsmEdit;
    if (isWrap(top)) {
      out.source(top.end);
      out.generated(top.close);
    }
  };
  for (const { edit } of ranked) {
    while (open.length > 0 && (open[open.length - 1] as EsmEdit).end <= edit.start) closeTop();
    const parent = open[open.length - 1];
    if (parent && (edit.end > parent.end || !isWrap(parent)))
      throw new Error(`internal: ESM edit ${describe(edit)} overlaps ${describe(parent)}`);
    out.source(edit.start);
    if (isWrap(edit)) out.generated(edit.open);
    else out.replace(edit.text, edit.end);
    open.push(edit);
  }
  while (open.length > 0) closeTop();
  out.source(source.length);
  return { body: out.body, lineMap: out.lineMap };
}

/** The rendered body and its line map, source copied up to an offset or generated text appended. */
class Output {
  body = '';
  readonly lineMap: number[] = [0];
  private line = 1;
  private cursor = 0;
  private readonly lineStarts: number[] = [0];

  constructor(private readonly text: string) {
    for (let i = 0; i < text.length; i++) if (text[i] === '\n') this.lineStarts.push(i + 1);
  }

  /** Copies the source from the cursor up to `to`. */
  source(to: number): void {
    if (to <= this.cursor) return;
    let sourceLine = lineAt(this.lineStarts, this.cursor);
    for (const char of this.text.slice(this.cursor, to)) {
      if (!this.lineMap[this.line - 1]) this.lineMap[this.line - 1] = sourceLine;
      this.body += char;
      if (char === '\n') {
        this.line += 1;
        sourceLine += 1;
        this.lineMap[this.line - 1] = sourceLine;
      }
    }
    this.cursor = to;
  }

  generated(text: string): void {
    for (const char of text) {
      if (this.lineMap[this.line - 1] === undefined) this.lineMap[this.line - 1] = 0;
      this.body += char;
      if (char === '\n') {
        this.line += 1;
        this.lineMap[this.line - 1] = 0;
      }
    }
  }

  /** `text` in place of the source up to `to`. */
  replace(text: string, to: number): void {
    this.generated(text);
    this.cursor = to;
  }
}

function lineAt(lineStarts: readonly number[], offset: number): number {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    if ((lineStarts[mid] ?? 0) <= offset) lo = mid + 1;
    else hi = mid - 1;
  }
  return hi + 1;
}
