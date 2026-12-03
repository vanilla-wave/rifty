import { describe, expect, it } from 'vitest';
import * as main from '../fixtures/main-apply-patch-004c01d4a.ts';
import { ProjectToolError } from './files.ts';
import { canonicalPatchPath, planUnifiedPatch } from './patch.ts';

// The contract of the patch engine (ADR-0582 §3): main's engine (frozen copy) and this one over
// generated patches — valid ones plus the distortions four review rounds used — from many seeds.
// Both agree on accept/reject, on the planned changes and on the text the agent tool shows, except
// inputs in the four gate classes, whose expected result follows the gates' priority (one input
// may be in several). A difference outside the classes fails. Output paths are compared after
// canonicalising: that a change keeps the diff's own spelling is `apply.test.ts`'s, on a real VFS.
const SEEDS = Array.from({ length: 40 }, (_, k) => k + 1);
const COUNT = 1000;

function random(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    chance: (p: number) => next() < p,
    int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)),
    pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T,
  };
}

type Tag =
  | 'counts-smaller'
  | 'counts-larger'
  | 'blank-context-stripped'
  | 'no-final-newline'
  | 'crlf'
  | 'stale-numbers'
  | 'garbage-numbers'
  | 'preamble-prose'
  | 'prose-after-hunk'
  | 'edit-like-after-hunk'
  | 'line-in-header-zone'
  | 'diff-line-between-hunks'
  | 'invalid-hunk-header'
  | 'rename'
  | 'path-spelling'
  | 'repeated-path'
  | 'swapped-hunks'
  | 'misplaced-marker'
  | 'mode-header'
  | 'copy'
  | 'empty-hunk'
  | 'missing-file';

interface Input {
  readonly patch: string;
  /** The same patch without its inserted prose — what prose must not change. */
  readonly clean: string;
  readonly files: Record<string, string>;
  readonly tags: ReadonlySet<Tag>;
}

const WORDS = ['a', 'b', 'c', 'x', 'y', '', 'if (x) {', '}', 'return 1;', '  z'];
const PROSE = ['', 'text', '```', 'Index: f.ts', '=====', 'Now the second file:'];
const EDIT_LIKE = ['- note', '---', '  indented', '+ plus'];

function generate(rand: ReturnType<typeof random>): Input {
  const tags = new Set<Tag>();
  const files: Record<string, string> = {};
  const names = ['f.ts', 'g.ts', 'h.ts'];
  for (const name of names) {
    const length = rand.int(4, 14);
    files[name] = `${Array.from({ length }, () => rand.pick(WORDS)).join('\n')}\n`;
  }
  const sections: { name: string; old: string; new: string; head: string[]; hunks: string[][] }[] =
    [];
  for (const name of names.slice(0, rand.int(1, 2))) {
    const lines = (files[name] ?? '').split('\n').slice(0, -1);
    const hunks: string[][] = [];
    let cursor = 0;
    let delta = 0;
    for (let count = rand.int(1, 3); count > 0 && cursor < lines.length; count--) {
      const start = rand.int(cursor, Math.min(lines.length - 1, cursor + 4));
      const before = rand.int(0, Math.min(3, start - cursor));
      const changed = rand.int(0, Math.min(2, lines.length - start));
      const after = rand.int(0, Math.min(3, lines.length - start - changed));
      const added = rand.int(changed === 0 ? 1 : 0, 2);
      const from = start - before;
      const body = [
        ...lines.slice(from, start).map((line) => ` ${line}`),
        ...lines.slice(start, start + changed).map((line) => `-${line}`),
        ...Array.from({ length: added }, (_, k) => `+new${k}`),
        ...lines.slice(start + changed, start + changed + after).map((line) => ` ${line}`),
      ];
      const oldCount = before + changed + after;
      const newCount = before + added + after;
      const oldStart = oldCount === 0 ? from : from + 1;
      const newStart = newCount === 0 ? from + delta : from + 1 + delta;
      hunks.push([`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`, ...body]);
      delta += added - changed;
      cursor = start + changed + after + 1;
    }
    if (hunks.length) sections.push({ name, old: `a/${name}`, new: `b/${name}`, head: [], hunks });
  }
  if (sections.length === 0) return generate(rand);
  const first = sections[0];
  if (!first) throw new Error('unreachable');
  const firstHunk = first.hunks[0] ?? [];
  const counts = (hunk: string[], change: number) => {
    hunk[0] = (hunk[0] ?? '').replace(
      /-(\d+),(\d+) \+(\d+),(\d+)/,
      (_, a, b, c, d) =>
        `-${a},${Math.max(0, Number(b) + change)} +${c},${Math.max(0, Number(d) + change)}`,
    );
  };
  // Neutral distortions, any combination: main's reading must hold.
  if (rand.chance(0.1)) {
    counts(rand.pick(first.hunks), 1);
    tags.add('counts-larger');
  }
  if (rand.chance(0.15)) {
    for (const hunk of first.hunks)
      for (const [k, line] of hunk.entries()) if (line === ' ') hunk[k] = '';
    tags.add('blank-context-stripped');
  }
  if (rand.chance(0.2))
    first.head = [`diff --git ${first.old} ${first.new}`, 'index 1111111..2222222 100644'];
  // At most one distortion that may change the outcome, so its class predicts it exactly.
  const kind = rand.pick([
    'none',
    'none',
    'none',
    'stale-numbers',
    'garbage-numbers',
    'counts-smaller',
    'swapped-hunks',
    'rename',
    'repeated-path',
    'misplaced-marker',
    'mode-header',
    'copy',
    'empty-hunk',
    'prose-after-hunk',
    'edit-like-after-hunk',
    'line-in-header-zone',
    'diff-line-between-hunks',
    'invalid-hunk-header',
    'path-spelling',
    'missing-file',
  ] as const);
  if (kind === 'stale-numbers' || kind === 'garbage-numbers') {
    const shift = rand.pick([-3, -1, 2, 7, 40]);
    for (const hunk of first.hunks)
      hunk[0] = (hunk[0] ?? '').replace(/-(\d+)(,\d+)? \+(\d+)/, (_, a, b, c) => {
        const garbage = rand.int(1, 30);
        const old = kind === 'stale-numbers' ? Math.max(1, Number(a) + shift) : garbage;
        const fresh = kind === 'stale-numbers' ? Math.max(1, Number(c) + shift) : garbage;
        return `-${old}${b ?? ''} +${fresh}`;
      });
    tags.add(kind);
  } else if (kind === 'counts-smaller') {
    counts(rand.pick(first.hunks), -1);
    tags.add(kind);
  } else if (kind === 'swapped-hunks' && first.hunks.length > 1) {
    first.hunks.reverse();
    tags.add(kind);
  } else if (kind === 'rename') {
    // h.ts exists and has no diff of its own.
    first.new = `b/${rand.pick(['n.ts', 'h.ts'])}`;
    first.head = [];
    tags.add(kind);
  } else if (kind === 'repeated-path') {
    sections.push({
      ...first,
      old: `a/./${first.name}`,
      new: `b/${first.name}`,
      head: [],
      hunks: [[...firstHunk]],
    });
    tags.add(kind);
  } else if (kind === 'misplaced-marker') {
    const hunk = rand.pick(first.hunks);
    hunk.splice(rand.int(1, Math.max(1, hunk.length - 1)), 0, '\\ No newline at end of file');
    tags.add(kind);
  } else if (kind === 'mode-header') {
    const mode = rand.pick([['old mode 100644', 'new mode 100755'], ['new file mode 100755']]);
    first.head = [`diff --git ${first.old} ${first.new}`, ...mode];
    tags.add(kind);
  } else if (kind === 'copy') {
    // Every form main read a copy in: with or without `diff --git`, one or both copy lines.
    const prefix = rand.pick(['diff --git', 'diff -u', 'diff -git', '']);
    const lines = rand.pick([
      [`copy from ${first.name}`, 'copy to n.ts'],
      [`copy from ${first.name}`],
      ['copy to n.ts'],
    ]);
    first.head = [...(prefix ? [`${prefix} ${first.old} b/n.ts`] : []), ...lines];
    first.new = 'b/n.ts';
    tags.add(kind);
  } else if (kind === 'missing-file') {
    sections.push({
      name: 'z.ts',
      old: 'a/z.ts',
      new: 'b/z.ts',
      head: [],
      hunks: [['@@ -1 +1 @@', '-z', '+Z']],
    });
  } else if (kind === 'empty-hunk') {
    first.hunks.push(['@@ -1,0 +1,0 @@']);
    tags.add(kind);
  } else if (kind === 'path-spelling') {
    first.old = `${rand.pick(['./', 'a/./', 'd/../', '', 'a/'])}${first.name}`;
    first.new = `${rand.pick(['b/', './', '', 'b/d/../'])}${first.name}${rand.pick(['', '/'])}`;
    first.head = [];
    tags.add(kind);
  } else if (kind === 'line-in-header-zone' && first.head.length === 0) {
    first.head = [`diff --git ${first.old} ${first.new}`];
  }
  // Copy-looking prose before a single-path diff (preamble, between files): main read it as prose.
  if (rand.chance(0.1)) {
    const target = rand.pick(sections);
    target.head = [
      rand.pick([
        'copy from the helper below into it:',
        'copy to clipboard and also:',
        `copy from ${target.name}`,
      ]),
      ...target.head,
    ];
  }
  // Gate classes combined: a second section carries a second gate.
  const last = sections.at(-1);
  if (last && rand.chance(0.15)) {
    const extra = rand.pick(['repeat', 'rename', 'copy', 'spelling'] as const);
    if (extra === 'repeat')
      sections.push({
        ...last,
        old: `a/${last.name}`,
        new: `b/${last.name}`,
        head: [],
        hunks: [[...(last.hunks[0] ?? [])]],
      });
    else if (extra === 'rename') last.new = 'b/h.ts';
    else if (extra === 'copy') {
      last.head = [`copy from ${last.name}`, 'copy to m.ts'];
      last.new = 'b/m.ts';
    } else last.old = `./${last.name}`;
  }
  // Text, then prose inserted into zones.
  const lines: string[] = [];
  const slots: { at: number; zone: 'header' | 'after-hunk' | 'between-hunks' }[] = [];
  for (const section of sections) {
    for (const line of section.head) {
      lines.push(line);
      slots.push({ at: lines.length, zone: 'header' });
    }
    lines.push(`--- ${section.old}`, `+++ ${section.new}`);
    for (const [k, hunk] of section.hunks.entries()) {
      lines.push(...hunk);
      slots.push({
        at: lines.length,
        zone: k < section.hunks.length - 1 ? 'between-hunks' : 'after-hunk',
      });
    }
  }
  const inserts: { at: number; line: string }[] = [];
  if (rand.chance(0.15)) {
    inserts.push({ at: 0, line: rand.pick([...PROSE, ...EDIT_LIKE, 'Subject: fix']) });
    tags.add('preamble-prose');
  }
  const zone = (zones: readonly string[]) => slots.filter((slot) => zones.includes(slot.zone));
  const insert = (zones: readonly string[], line: string, tag: Tag) => {
    const choices = zone(zones);
    if (!choices.length) return;
    inserts.push({ at: rand.pick(choices).at, line });
    tags.add(tag);
  };
  if (kind === 'prose-after-hunk') insert(['after-hunk', 'between-hunks'], rand.pick(PROSE), kind);
  if (kind === 'edit-like-after-hunk')
    insert(['after-hunk', 'between-hunks'], rand.pick(EDIT_LIKE), kind);
  if (kind === 'line-in-header-zone')
    insert(['header'], rand.pick(['- note', 'bogus header', '']), kind);
  if (kind === 'diff-line-between-hunks')
    insert(['between-hunks'], 'diff --git a/f.ts b/f.ts', kind);
  if (kind === 'invalid-hunk-header')
    insert(['between-hunks', 'after-hunk'], '@@ invalid @@', kind);
  const prose = new Set(
    inserts.filter((insert) => !insert.line.startsWith('diff') && !insert.line.startsWith('@@')),
  );
  const withInserts = [...lines];
  const cleanLines = [...lines];
  for (const insert of [...inserts].sort((x, y) => y.at - x.at)) {
    withInserts.splice(insert.at, 0, insert.line);
    if (!prose.has(insert)) cleanLines.splice(insert.at, 0, insert.line);
  }
  const clean = cleanLines;
  let patch = `${withInserts.join('\n')}\n`;
  let cleanText = `${clean.join('\n')}\n`;
  if (rand.chance(0.1)) {
    patch = patch.replace(/\n+$/, '');
    cleanText = cleanText.replace(/\n+$/, '');
    tags.add('no-final-newline');
  }
  if (rand.chance(0.05)) {
    patch = patch.replaceAll('\n', '\r\n');
    cleanText = cleanText.replaceAll('\n', '\r\n');
    tags.add('crlf');
  }
  return { patch, clean: cleanText, files, tags };
}

type Outcome = { changes: readonly unknown[] } | { text: string };

/** What the agent tool shows for a rejection (`tools.ts` `legacyError`, `wrapTool`). */
function toolText(error: unknown): string {
  if (error instanceof ProjectToolError) {
    if (error.cause instanceof Error) return `${error.cause.name}: ${error.cause.message}`;
    return `Error: ${error.code.startsWith('patch-') ? 'apply_patch: ' : ''}${error.message}`;
  }
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

function run(
  plan: typeof planUnifiedPatch | typeof main.planUnifiedPatch,
  input: Input,
  patch = input.patch,
): Outcome {
  try {
    // A file is found however the diff spells it, as on a real file system.
    return { changes: plan(patch, (path) => input.files[canonicalPatchPath(path)] ?? null) };
  } catch (error) {
    return { text: toolText(error) };
  }
}

/** File headers of a patch as written: the `---`/`+++` values with `a/`/`b/` stripped. */
function pairs(patch: string): { old: string | null; new: string | null; copy: boolean }[] {
  const lines = patch.replaceAll('\r', '').split('\n');
  const found: { old: string | null; new: string | null; copy: boolean }[] = [];
  // Paths named by copy lines main skipped; dropped at each `diff --git` line and file header.
  let from = new Set<string>();
  let to = new Set<string>();
  for (const [k, line] of lines.entries()) {
    if (line.startsWith('diff --git ')) {
      from = new Set();
      to = new Set();
    }
    const named = /^copy (from|to) (.*)$/.exec(line);
    if (named) (named[1] === 'from' ? from : to).add(canonicalPatchPath(named[2] ?? ''));
    const next = lines[k + 1] ?? '';
    if (!line.startsWith('--- ') || !next.startsWith('+++ ')) continue;
    const strip = (raw: string) => {
      const path = raw.split('\t')[0] ?? '';
      return path === '/dev/null' ? null : path.replace(/^[ab]\//, '');
    };
    const old = strip(line.slice(4));
    const fresh = strip(next.slice(4));
    const copy =
      (old !== null && from.has(canonicalPatchPath(old))) ||
      (fresh !== null && to.has(canonicalPatchPath(fresh)));
    found.push({ old, new: fresh, copy });
    from = new Set();
    to = new Set();
  }
  return found;
}

const canonical = (path: string | null) => (path === null ? null : canonicalPatchPath(path));
const changed = (outcome: Outcome) =>
  'changes' in outcome
    ? {
        changes: (outcome.changes as { path: string }[]).map((change) => ({
          ...change,
          path: canonicalPatchPath(change.path),
        })),
      }
    : outcome;

/** Every `---`/`+++` path written `a/<canonical>` / `b/<canonical>`. */
function plainPaths(patch: string): string {
  return patch.replace(/^(---|\+\+\+) (\S+)/gm, (_, side: string, raw: string) => {
    if (raw === '/dev/null') return `${side} ${raw}`;
    const path = canonicalPatchPath(raw.replace(/^[ab]\//, ''));
    return `${side} ${side === '---' ? 'a' : 'b'}/${path}`;
  });
}

/** Main wrote the new path and deleted the old one only for these. */
const renameShaped = (pair: { old: string | null; new: string | null }) =>
  pair.old !== null && pair.new !== null && canonical(pair.old) !== canonical(pair.new);

/**
 * The gates in priority order (ADR-0582 §3): while parsing, at each file header in patch order, a
 * copy line before a rename-shaped diff, then a path already seen; then while planning, in file order, a rename onto
 * an existing file. Undefined when no gate fires.
 */
function gateResult(input: Input): Outcome | undefined {
  const seen = new Set<string>();
  const found = pairs(input.patch);
  for (const pair of found) {
    if (pair.copy && renameShaped(pair))
      return { text: 'NotImplementedError: Not implemented: agent.apply_patch.copy' };
    for (const key of new Set([canonical(pair.old), canonical(pair.new)])) {
      if (key === null) continue;
      if (seen.has(key)) return { text: `Error: apply_patch: ${key} appears twice in the patch` };
      seen.add(key);
    }
  }
  const rename = found.find(
    (pair) =>
      pair.old !== null &&
      pair.new !== null &&
      canonical(pair.old) !== canonical(pair.new) &&
      input.files[canonical(pair.new) ?? ''] !== undefined,
  );
  if (rename)
    return { text: `Error: apply_patch: cannot create ${rename.new} — it already exists` };
  return undefined;
}

/**
 * The four classes: membership from the input alone; this engine's exact result is the gates'
 * (`gateResult`, by priority, the same for every class an input is in), or main's rejection when
 * main rejects (a failure the input has besides, met before the gate).
 */
const CLASSES: readonly {
  name: string;
  member: (input: Input) => boolean;
  expect: (head: Outcome, input: Input) => void;
}[] = [
  {
    name: 'copy',
    // main read a copy as a rename and deleted the source.
    member: (input) => pairs(input.patch).some((pair) => pair.copy && renameShaped(pair)),
    expect: (head, input) => exactOrMainRejection(head, input, gateResult(input)),
  },
  {
    name: 'repeated-path',
    // main planned two writes of one file: a partial write when the second fails.
    member: (input) => {
      const keys = pairs(input.patch).flatMap((pair) => [
        ...new Set([canonical(pair.old), canonical(pair.new)].filter((key) => key !== null)),
      ]);
      return new Set(keys).size < keys.length;
    },
    expect: (head, input) => exactOrMainRejection(head, input, gateResult(input)),
  },
  {
    name: 'rename-onto-existing',
    // main overwrote the target.
    member: (input) =>
      pairs(input.patch).some(
        (pair) =>
          pair.old !== null &&
          pair.new !== null &&
          canonical(pair.old) !== canonical(pair.new) &&
          input.files[canonical(pair.new) ?? ''] !== undefined,
      ),
    expect: (head, input) => exactOrMainRejection(head, input, gateResult(input)),
  },
  {
    name: 'path-spelling',
    // main read one file spelled two ways as a rename onto itself: wrote it, then deleted it.
    member: (input) =>
      pairs(input.patch).some(
        (pair) =>
          pair.old !== null &&
          pair.new !== null &&
          pair.old !== pair.new &&
          canonical(pair.old) === canonical(pair.new),
      ),
    // Exactly this engine's result for the patch with every path spelled plainly — itself held
    // to main (or its own classes) by `check`.
    expect: (head, input) => {
      const plain = { ...input, patch: plainPaths(input.patch) };
      exactOrMainRejection(head, input, gateResult(input) ?? run(planUnifiedPatch, plain));
      check(plain, 'respelled');
    },
  },
];

/** `head` is `exact`, or main's rejection of the same input. */
function exactOrMainRejection(head: Outcome, input: Input, exact: Outcome | undefined): void {
  const before = run(main.planUnifiedPatch, input);
  if ('text' in before && JSON.stringify(head) === JSON.stringify(before)) return;
  if (exact === undefined) throw new Error('a class member with no gate result');
  expect(changed(head)).toEqual(changed(exact));
}

const failures: string[] = [];
const claims = new Map<string, number>();

/** One input against the contract; class expectations may check a derived input the same way. */
function check(input: Input, label: string): void {
  const head = run(planUnifiedPatch, input);
  const classes = CLASSES.filter((entry) => entry.member(input));
  if (classes.length === 0) {
    const before = run(main.planUnifiedPatch, input);
    if (JSON.stringify(head) !== JSON.stringify(before))
      failures.push(
        `${label}: ${JSON.stringify(input.patch)} head=${JSON.stringify(head).slice(0, 200)} main=${JSON.stringify(before).slice(0, 200)}`,
      );
    return;
  }
  if (classes.length > 1)
    claims.set('in several classes', (claims.get('in several classes') ?? 0) + 1);
  for (const entry of classes) {
    try {
      entry.expect(head, input);
      claims.set(entry.name, (claims.get(entry.name) ?? 0) + 1);
    } catch {
      failures.push(
        `${label} ${entry.name}: ${JSON.stringify(input.patch)} head=${JSON.stringify(head).slice(0, 200)}`,
      );
    }
  }
}

describe('patch engine against main (differential)', () => {
  it(`seeds ${SEEDS[0]}–${SEEDS.at(-1)}, ${COUNT} inputs each: main's results outside the four classes`, () => {
    for (const seed of SEEDS) {
      const rand = random(seed);
      for (let k = 0; k < COUNT; k++) check(generate(rand), `seed ${seed} #${k}`);
    }
    expect(failures.slice(0, 6)).toEqual([]);
    expect(CLASSES.filter((entry) => !claims.has(entry.name)).map((entry) => entry.name)).toEqual(
      [],
    );
    console.log('differential claims per class:', Object.fromEntries(claims));
  });
});
