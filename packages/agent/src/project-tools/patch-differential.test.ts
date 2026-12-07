import { describe, expect, it } from 'vitest';
import * as main from '../fixtures/main-apply-patch-004c01d4a.ts';
import { ProjectToolError } from './files.ts';
import {
  canonicalPatchPath,
  parseUnifiedPatch,
  patchLineRoles,
  planUnifiedPatch,
} from './patch.ts';

// The contract of the patch engine (ADR-0582 §3): main's engine (frozen copy) and this one over
// generated patches — valid ones plus the distortions the review rounds used — from many seeds.
// Both agree on accept/reject, on the planned changes and on the text the agent tool shows, except
// inputs in the classes below, each asserting this engine's exact result:
// - no hunk lost or misapplied, no miscounted edit dropped: `scan` (the four rules, read apart from
//   the engine — it proves the engine keeps them; that they keep main's results elsewhere is these
//   inputs agreeing with main) finds the first line, in patch order, that rejects; the result is
//   its rejection, unless the patch cut before it already fails;
// - the four gates (copy, repeated path, rename onto an existing file, path spelling), by their
//   priority, for inputs in neither of the above.
// A difference no class claims fails. Output paths are compared after canonicalising: that a
// change keeps the diff's own spelling is `apply.test.ts`'s, on a real VFS. The property below is
// independent of zones: every `@@` line of an accepted patch is a hunk that took exactly its counts,
// and the lines after a hunk's body that read as body hold no `-`/`+` line and are not followed by
// `@@`.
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

interface Input {
  readonly patch: string;
  readonly files: Record<string, string>;
}

const WORDS = ['a', 'b', 'c', 'x', 'y', '', 'if (x) {', '}', 'return 1;', '  z'];
// Prose a model writes around a patch, `diff`- and copy-looking lines included.
const PROSE = [
  '',
  'text',
  '```',
  'Index: f.ts',
  '=====',
  'Now the second file:',
  'diff for the fix:',
  'diff applies cleanly.',
  'copy from the helper below into it:',
  'copy to clipboard and also:',
  '## Notes',
  '- a bullet',
  'Now y.txt:',
  'diff -u is what I used',
  'diff -u old new',
  'diff -r 111 -r 222 f.ts',
  'diff --stat shows:',
];
// Right after a hunk: `-`/`+` lines are edits its counts did not take; the others are not.
const EDIT_LIKE = ['- note', '---', '+ plus', '-- ', ' c', '  indented', '\\ trailing', '  '];
const IN_HEADER = [
  '- note',
  '+LOST',
  ' context',
  'bogus header',
  '',
  '```',
  'diff for the fix:',
  'copy to clipboard and also:',
  '@@ -1 +1 @@',
  '# note',
  'That renames it.',
];

interface Section {
  name: string;
  old: string;
  new: string;
  head: string[];
  hunks: string[][];
  /** A git header with no `---`/`+++` (pure rename, empty file, mode, copy). */
  headerOnly?: boolean;
  /** Its file header dropped or mangled, prose before it (the next file of a model's answer). */
  mangled?: 'dropped' | 'no-space' | 'fence';
}

function generate(rand: ReturnType<typeof random>): Input {
  const files: Record<string, string> = {};
  const names = ['f.ts', 'g.ts', 'h.ts'];
  for (const name of names) {
    const length = rand.int(4, 14);
    files[name] = `${Array.from({ length }, () => rand.pick(WORDS)).join('\n')}\n`;
  }
  const sections: Section[] = [];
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
  if (rand.chance(0.1)) counts(rand.pick(first.hunks), 1);
  if (rand.chance(0.15))
    for (const hunk of first.hunks)
      for (const [k, line] of hunk.entries()) if (line === ' ') hunk[k] = '';
  if (rand.chance(0.2))
    first.head = [`diff --git ${first.old} ${first.new}`, 'index 1111111..2222222 100644'];
  if (rand.chance(0.1))
    first.head = [`diff --git ${first.old} ${first.new}`, '', ...first.head.slice(1)];
  const lastSection = sections.at(-1) ?? first;
  const lastHunk = lastSection.hunks.at(-1) ?? [];
  // Main read the patch text's final newline as the last hunk's one missing context line.
  if (rand.chance(0.08) && ['', ' '].includes(lastHunk.at(-1) ?? '-') && lastHunk.length > 1)
    lastHunk.pop();
  else if (rand.chance(0.06)) counts(lastHunk, 1);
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
    'git-rename',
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
    'orphan-hunk',
    'signature',
    'header-only',
    'contradiction',
    'mangled-header',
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
  } else if (kind === 'counts-smaller') {
    counts(rand.pick(first.hunks), -1);
  } else if (kind === 'swapped-hunks' && first.hunks.length > 1) {
    first.hunks.reverse();
  } else if (kind === 'rename') {
    // h.ts exists and has no diff of its own.
    first.new = `b/${rand.pick(['n.ts', 'h.ts'])}`;
    first.head = [];
  } else if (kind === 'git-rename') {
    // A git rename whose headers agree with ---/+++ (or, quoted, still agree).
    first.new = 'b/n.ts';
    first.head = [
      `diff --git ${first.old} b/n.ts`,
      'similarity index 90%',
      // Duplicate rename lines: the last counts (as in git), whichever order.
      ...(rand.chance(0.2) ? [rand.pick(['rename from wrong.ts', 'rename to wrong.ts'])] : []),
      rand.pick([
        `rename from ${first.name}`,
        `rename from "${first.name}"`,
        `rename old ${first.name}`,
      ]),
      rand.pick(['rename to n.ts', 'rename new n.ts']),
      ...(rand.chance(0.1) ? [rand.pick(['rename from wrong.ts', 'rename to wrong.ts'])] : []),
      // Prose, blank or whitespace-only lines, a signature or a `diff -u` line inside a git
      // header that has its pair: skipped (main renamed and edited); an indented line rejects.
      ...(rand.chance(0.4)
        ? rand.pick([
            ['Renamed and edited:'],
            [''],
            ['', 'Renamed:'],
            ['', '   '],
            ['-- ', '2.50.0'],
            ['diff -u o r'],
            ['', '    note'],
          ])
        : []),
    ];
  } else if (kind === 'repeated-path') {
    sections.push({
      ...first,
      old: `a/./${first.name}`,
      new: `b/${first.name}`,
      head: [],
      hunks: [[...firstHunk]],
    });
  } else if (kind === 'misplaced-marker') {
    const hunk = rand.pick(first.hunks);
    hunk.splice(rand.int(1, Math.max(1, hunk.length - 1)), 0, '\\ No newline at end of file');
  } else if (kind === 'mode-header') {
    const mode = rand.pick([['old mode 100644', 'new mode 100755'], ['new file mode 100755']]);
    first.head = [`diff --git ${first.old} ${first.new}`, ...mode];
  } else if (kind === 'copy') {
    // Every form main read a copy in: with or without `diff --git`, one or both copy lines; and
    // as `git show -C -C` prints it, with a blank or prose line inserted before the copy lines.
    const prefix = rand.pick(['diff --git', 'diff -u', 'diff -git', '', 'diff --git']);
    const from = rand.pick([first.name, `"${first.name}"`]);
    const lines = rand.pick([
      [`copy from ${from}`, 'copy to n.ts'],
      [`copy from ${from}`],
      ['copy to n.ts'],
    ]);
    const inserted =
      prefix === 'diff --git' && rand.chance(0.5)
        ? ['similarity index 50%', rand.pick(['', 'Copied:', '```'])]
        : [];
    first.head = [...(prefix ? [`${prefix} ${first.old} b/n.ts`] : []), ...inserted, ...lines];
    first.new = 'b/n.ts';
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
  } else if (kind === 'path-spelling') {
    first.old = `${rand.pick(['./', 'a/./', 'd/../', '', 'a/'])}${first.name}`;
    first.new = `${rand.pick(['b/', './', '', 'b/d/../'])}${first.name}${rand.pick(['', '/'])}`;
    first.head = [];
  } else if (kind === 'line-in-header-zone' && first.head.length === 0) {
    first.head = [`diff --git ${first.old} ${first.new}`];
  } else if (kind === 'header-only') {
    const head = rand.pick([
      ['diff --git a/h.ts b/n.ts', 'similarity index 100%', 'rename from h.ts', 'rename to n.ts'],
      ['diff --git a/e.ts b/e.ts', 'new file mode 100644', 'index 0000000..e69de29'],
      ['diff --git a/h.ts b/h.ts', 'deleted file mode 100644', 'index e69de29..0000000'],
      ['diff --git a/h.ts b/h.ts', 'old mode 100644', 'new mode 100755'],
      // A header line after a blank or prose line is still the header's.
      [
        'diff --git a/h.ts b/n.ts',
        'similarity index 100%',
        '',
        'rename from h.ts',
        'rename to n.ts',
      ],
      ['diff --git a/h.ts b/n.ts', 'Renamed:', 'rename from h.ts', 'rename to n.ts'],
      ['diff --git a/h.ts b/h.ts', '', 'deleted file mode 100644'],
      ['diff --git a/h.ts b/m.ts', 'similarity index 100%', '', 'copy from h.ts', 'copy to m.ts'],
      ['diff --git a/h.ts b/m.ts', 'similarity index 100%', 'copy from h.ts', 'copy to m.ts'],
      ['diff --git a/h.ts b/h.ts', 'index 1111111..2222222 100644'],
    ]);
    // As `git log -p` / `git show` print a header-only commit: a blank line, then the next one
    // (its message read as prose up to its git diff header).
    if (rand.chance(0.4)) head.push('', 'commit 2222', 'Author: A <a@b>', '', '    - edit x', '');
    else if (rand.chance(0.2))
      head.push(
        '',
        'commit 3333',
        'Merge: 1 2',
        '',
        '    Merge side',
        '',
        'diff --cc x',
        'index 1,2..3',
      );
    const section = { name: 'h.ts', old: '', new: '', head, hunks: [], headerOnly: true };
    if (rand.chance(0.5)) sections.unshift(section);
    else sections.push(section);
  } else if (kind === 'contradiction') {
    first.head = [
      `diff --git ${first.old} ${first.new}`,
      rand.pick([
        'deleted file mode 100644',
        'new file mode 100644',
        'rename from q.ts',
        'rename to q.ts',
        `rename from a/${first.name}`,
      ]),
      // A prose line ends the header: what it named is judged there.
      ...(rand.chance(0.4) ? [rand.pick(['# note', 'That is all.'])] : []),
    ];
  } else if (kind === 'mangled-header') {
    // The next file's hunk with a dropped or mangled header: never into the previous file.
    if (sections.length === 1) {
      const top = (files['g.ts'] ?? '').split('\n')[0] ?? '';
      sections.push({
        name: 'g.ts',
        old: 'a/g.ts',
        new: 'b/g.ts',
        head: [],
        hunks: [
          rand.pick([
            ['@@ -1 +1 @@', `-${top}`, '+G'],
            ['@@ -1,0 +1,1 @@', '+import z'],
          ]),
        ],
      });
    }
    const next = sections[1];
    if (next) {
      next.mangled = rand.pick(['dropped', 'no-space', 'fence'] as const);
      next.head = [rand.pick(['Now g.ts:', '', 'And then:', '```']), ...next.head];
    }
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
  if (last && !last.headerOnly && rand.chance(0.15)) {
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
  const slots: {
    at: number;
    zone: 'header' | 'after-hunk' | 'between-hunks' | 'between-files';
  }[] = [];
  for (const [index, section] of sections.entries()) {
    if (index > 0) slots.push({ at: lines.length, zone: 'between-files' });
    for (const line of section.head) {
      lines.push(line);
      slots.push({ at: lines.length, zone: 'header' });
    }
    if (section.headerOnly) continue;
    if (section.mangled === 'no-space') lines.push(`---${section.old}`, `+++ ${section.new}`);
    else if (section.mangled === 'fence') lines.push('```', `In ${section.name}:`, '```diff');
    else if (section.mangled !== 'dropped') lines.push(`--- ${section.old}`, `+++ ${section.new}`);
    for (const [k, hunk] of section.hunks.entries()) {
      lines.push(...hunk);
      slots.push({
        at: lines.length,
        zone: k < section.hunks.length - 1 ? 'between-hunks' : 'after-hunk',
      });
    }
  }
  const inserts: { at: number; line: string }[] = [];
  if (rand.chance(0.15))
    inserts.push({ at: 0, line: rand.pick([...PROSE, ...EDIT_LIKE, 'Subject: fix']) });
  const insert = (zones: readonly string[], line: string) => {
    const choices = slots.filter((slot) => zones.includes(slot.zone));
    if (choices.length) inserts.push({ at: rand.pick(choices).at, line });
  };
  if (kind === 'prose-after-hunk') insert(['after-hunk', 'between-hunks'], rand.pick(PROSE));
  if (rand.chance(0.05)) insert(['after-hunk', 'between-hunks'], rand.pick(PROSE));
  if (rand.chance(0.1)) insert(['between-files'], rand.pick([...PROSE, ...EDIT_LIKE]));
  if (kind === 'edit-like-after-hunk')
    insert(['after-hunk', 'between-hunks'], rand.pick(EDIT_LIKE));
  if (kind === 'line-in-header-zone') insert(['header'], rand.pick(IN_HEADER));
  if (kind === 'diff-line-between-hunks') insert(['between-hunks'], 'diff --git a/f.ts b/f.ts');
  if (kind === 'invalid-hunk-header') insert(['between-hunks', 'after-hunk'], '@@ invalid @@');
  if (kind === 'orphan-hunk')
    inserts.push({ at: 0, line: rand.pick(['@@ -1 +1 @@\n-a\n+A', '@@ -1,0 +1 @@\n+top']) });
  const withInserts = [...lines];
  for (const { at, line } of [...inserts].sort((x, y) => y.at - x.at))
    withInserts.splice(at, 0, ...line.split('\n'));
  // A format-patch signature (`-- ` then git's version), or a `-- ` that is no signature.
  if (kind === 'signature')
    withInserts.push(
      ...rand.pick([
        ['-- ', '2.50.0', ''],
        ['-- ', '2.39.3 (Apple Git-146)', ''],
        // A hunk after the signature has no file header.
        ['-- ', '2.50.0', '', '@@ -1 +1 @@', '-a', '+A'],
        // The signature's space trimmed by an editor.
        ['--', '2.50.0', ''],
        // Text after a line that ends the hunk's run: prose, edit-like or not (P2).
        ['```', '', 'Changes:', '- replaced b', '---', '    indented', '+1 more thing'],
        ['', 'commit 2222', 'Author: A <a@b>', 'Date: Tue', '', '    second', '    - bullet', ''],
        ['From 2222 Mon Sep 17 00:00:00 2001', 'Subject: [PATCH 2/2] y', '---', ' h.ts | 2 +-', ''],
        // Directly after the hunk: still body the counts did not take.
        ['', '- bullet'],
        ['  '],
        // The next mail of a series: its diffstat reads as hunk body, but follows a signature.
        [
          '-- ',
          '2.50.0',
          '',
          'From 1234 Mon Sep 17 00:00:00 2001',
          'Subject: [PATCH 2/2] more',
          '---',
          ' h.ts | 2 +-',
          ' 1 file changed, 1 insertion(+), 1 deletion(-)',
          '',
        ],
        ['-- '],
        ['-- ', 'Sent from my phone'],
        ['-- ', '1 more thing'],
        ['', '  '],
        [' c', '', '- after a blank'],
        // Round 3 (D): an edit behind blank and context lines is still in the body-like tail.
        ['', ' c', '-d', '+D'],
        ['', '', ' c', '+X'],
        ['', '\\ No newline at end of file', '-d'],
        ['', '    note', '- done'],
        // Prose ends the tail: what follows is prose, edit-like or not (rule 4).
        ['', 'Done.', '- done'],
      ]),
    );
  // A fenced patch: the closing fence after the last hunk.
  if (rand.chance(0.1)) {
    withInserts.unshift('```diff');
    withInserts.push('```');
  }
  let patch = `${withInserts.join('\n')}\n`;
  if (rand.chance(0.1)) patch = patch.replace(/\n+$/, '');
  if (rand.chance(0.05)) patch = patch.replaceAll('\n', '\r\n');
  return { patch, files };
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

/** A diff path as git writes it: C-quoted when unusual (the oracle's own reading). */
function unquote(raw: string): string {
  if (!raw.startsWith('"')) return raw.split('\t')[0] ?? '';
  const end = raw.indexOf('"', 1);
  const escapes: Record<string, string> = { t: '\t', n: '\n', '"': '"', '\\': '\\' };
  const bytes = raw
    .slice(1, end)
    .replace(/\\([0-7]{1,3}|.)/g, (_, code: string) =>
      /^[0-7]/.test(code) ? String.fromCharCode(Number.parseInt(code, 8)) : (escapes[code] ?? '?'),
    );
  return new TextDecoder().decode(Uint8Array.from(bytes, (char) => char.charCodeAt(0)));
}

/** File headers of a patch as written: the `---`/`+++` values with `a/`/`b/` stripped. */
function pairs(patch: string): { old: string | null; new: string | null; copy: boolean }[] {
  const lines = patch.replaceAll('\r', '').split('\n');
  const found: { old: string | null; new: string | null; copy: boolean }[] = [];
  // Paths named by copy lines main skipped; dropped at each `diff --git` line and file header.
  let from = new Set<string>();
  let to = new Set<string>();
  // Hunk bodies are skipped as main reads them: a `---`/`+++` pair inside one is body.
  let skipTo = 0;
  for (const [k, line] of lines.entries()) {
    if (k < skipTo) continue;
    if (HUNK.test(line)) {
      skipTo = hunkEnd(lines, k) ?? k + 1;
      continue;
    }
    if (line.startsWith('diff --git ')) {
      from = new Set();
      to = new Set();
    }
    const named = /^copy (from|to) (.*)$/.exec(line);
    if (named) (named[1] === 'from' ? from : to).add(canonicalPatchPath(unquote(named[2] ?? '')));
    const next = lines[k + 1] ?? '';
    if (!line.startsWith('--- ') || !next.startsWith('+++ ')) continue;
    const written = (raw: string) => unquote(raw);
    const strip = (raw: string) => {
      const path = written(raw);
      return path === '/dev/null' ? null : path.replace(/^[ab]\//, '');
    };
    const old = strip(line.slice(4));
    const fresh = strip(next.slice(4));
    const names = (raw: string, path: string | null, set: Set<string>) =>
      path !== null &&
      (set.has(canonicalPatchPath(path)) || set.has(canonicalPatchPath(written(raw))));
    found.push({
      old,
      new: fresh,
      copy: names(line.slice(4), old, from) || names(next.slice(4), fresh, to),
    });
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

// ── The no-lost-edit oracle: line zones, read apart from the engine ────────────────────────────

const HUNK = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/;
const notImplemented = (feature: string) =>
  `NotImplementedError: Not implemented: agent.apply_patch.${feature}`;
const malformedText = (message: string) => `Error: apply_patch: malformed patch — ${message}`;

/** The classes of this slice and why main's result was wrong for each input in one. */
const REASONS = {
  'miscounted-edit':
    'a `-`/`+` line among the lines after a hunk body that read as body (context, markers, empty lines) is an edit its counts did not take; main skipped it',
  'invalid-hunk-header': 'an `@@` line main could not read as a hunk header: main skipped it',
  'orphan-hunk':
    'a hunk with no file header right before it (a blank line, prose, a diff line or a mangled header between): main skipped it, and nothing says which file it belongs to',
  'header-line': 'an edit-like line inside a git header: main skipped it',
  'copy-header': 'a copy header in a git header: main made no copy (or deleted the source)',
  'header-contradiction':
    'a git header contradicting its ---/+++ pair (rename, new or deleted file): main ignored the header',
  'header-only':
    'a git header that ends with no ---/+++ (pure rename, empty file, mode change): main lost it',
} as const;
type Violation = keyof typeof REASONS;

interface Scan {
  /** The first line that rejects the patch, where to cut it, and the tool text. */
  readonly violation?: { name: Violation; cut: number; text: string };
}

/** End of the hunk body at `at` as main reads it, or undefined where main's reading fails. */
function hunkEnd(lines: readonly string[], at: number): number | undefined {
  const match = HUNK.exec(lines[at] ?? '');
  if (!match) return undefined;
  let old = match[1] === undefined ? 1 : Number(match[1]);
  let fresh = match[2] === undefined ? 1 : Number(match[2]);
  let k = at + 1;
  for (; k < lines.length && (old > 0 || fresh > 0); k++) {
    const line = lines[k] ?? '';
    const lead = line[0];
    if (line === '' || lead === ' ') {
      old -= 1;
      fresh -= 1;
    } else if (lead === '-') old -= 1;
    else if (lead === '+') fresh -= 1;
    else if (lead !== '\\') return undefined;
  }
  if ((lines[k] ?? '').startsWith('\\') && k < lines.length) k += 1;
  return old === 0 && fresh === 0 ? k : undefined;
}

interface GitZone {
  kind: 'git';
  at: number;
  /** The first edit-like line in the zone. */
  edit?: string;
  renames: { from: boolean; path: string; line: string }[];
  created?: string;
  deleted?: string;
  mode?: boolean;
}
interface HunkZone {
  kind: 'hunks';
  header: string;
  /** Nothing since the body: the next `@@` continues the file. */
  clean: boolean;
}

/** The four rules over one patch, read line by line. */
function scan(patch: string): Scan {
  const lines = patch.split('\n');
  const result = (violation?: Scan['violation']): Scan => ({ violation });
  if (lines.some((line) => /^(?:GIT binary patch|Binary files .+ differ)\r?$/.test(line)))
    return result();
  let zone: { kind: 'free' } | GitZone | HunkZone = { kind: 'free' };
  // A git header that ends without ---/+++.
  const headerOnly = (): Scan['violation'] => {
    if (zone.kind !== 'git') return undefined;
    const feature = zone.renames.length
      ? 'rename'
      : zone.created || zone.deleted
        ? 'empty-file'
        : zone.mode
          ? 'mode'
          : undefined;
    return feature && { name: 'header-only', cut: zone.at, text: notImplemented(feature) };
  };
  for (let k = 0; k < lines.length; ) {
    const line = lines[k] ?? '';
    const bare = line.replace(/\r$/, '');
    const cut = zone.kind === 'git' ? zone.at : k;
    if (line.startsWith('--- ')) {
      const next = lines[k + 1] ?? '';
      if (!next.startsWith('+++ ')) return result();
      const path = (raw: string) => {
        const written = unquote(raw.replace(/\r$/, ''));
        return written === '/dev/null' ? null : canonicalPatchPath(written.replace(/^[ab]\//, ''));
      };
      const [old, fresh] = [path(line.slice(4)), path(next.slice(4))];
      if (old === null && fresh === null) return result();
      if (zone.kind === 'git' && zone.edit !== undefined)
        return result({
          name: 'header-line',
          cut: zone.at,
          text: malformedText(`"${zone.edit}" is not a git header line`),
        });
      if (zone.kind === 'git') {
        const against =
          // `rename from` is checked before `rename to`.
          [...zone.renames]
            .sort((x, y) => Number(y.from) - Number(x.from))
            .find((rename) => rename.path !== (rename.from ? old : fresh))?.line ??
          (old !== null ? zone.created : undefined) ??
          (fresh !== null ? zone.deleted : undefined);
        if (against !== undefined)
          return result({
            name: 'header-contradiction',
            cut: zone.at,
            text: malformedText(`"${line}" contradicts "${against}"`),
          });
      }
      if (!HUNK.test(lines[k + 2] ?? '')) return result();
      zone = { kind: 'hunks', header: '', clean: true };
      k += 2;
      continue;
    }
    if (
      /^diff -\S/.test(line) &&
      !(zone.kind === 'git' && !/^diff --(git|cc|combined) /.test(line))
    ) {
      const violation = headerOnly();
      if (violation) return result(violation);
      zone = line.startsWith('diff --git ')
        ? { kind: 'git', at: k, renames: [] }
        : { kind: 'free' };
      k += 1;
      continue;
    }
    if (line.startsWith('@@')) {
      if (!HUNK.test(line))
        return result({
          name: 'invalid-hunk-header',
          cut,
          text: malformedText(`invalid hunk header "${line}"`),
        });
      if (zone.kind !== 'hunks' || !zone.clean)
        return result(
          headerOnly() ?? {
            name: 'orphan-hunk',
            cut,
            text: malformedText(
              `hunk "${line}" has no file header (--- / +++) right before it; the hunks of one file follow one another directly`,
            ),
          },
        );
      const end = hunkEnd(lines, k);
      // Main's reading fails here (once it reads this hunk), and so does the engine's.
      if (end === undefined) return result();
      zone = { kind: 'hunks', header: line, clean: true };
      k = end;
      continue;
    }
    const version = (lines[k + 1] ?? '').replace(/\r$/, '');
    const signature = /^--( )?$/.test(bare) && /^\d+\.\d+(\.[\w-]+)*( \([^)]*\))?$/.test(version);
    if (zone.kind === 'git') {
      // One zone up to the next pair, git diff header, `@@` or end: header lines are the
      // header's wherever they stand; an edit-like line counts only if a pair ends the zone.
      if (signature) {
        k += 2;
        continue;
      }
      const rename = /^rename (from|old|to|new) (.*)$/.exec(bare);
      if (/^([-+\\]| [ \t]*\S)/.test(line)) zone.edit ??= line;
      else if (/^copy (from|to) /.test(line))
        return result({ name: 'copy-header', cut: zone.at, text: notImplemented('copy') });
      else if (rename) {
        const from = rename[1] === 'from' || rename[1] === 'old';
        // Of duplicates the last counts, as in git.
        zone.renames = zone.renames.filter((earlier) => earlier.from !== from);
        zone.renames.push({ from, path: canonicalPatchPath(unquote(rename[2] ?? '')), line });
      } else if (line.startsWith('new file mode ')) zone.created = line;
      else if (line.startsWith('deleted file mode ')) zone.deleted = line;
      else if (/^(old|new) mode /.test(line)) zone.mode = true;
      k += 1;
      continue;
    }
    if (zone.kind === 'hunks') {
      if (/^[-+]/.test(line) && !signature)
        return result({
          name: 'miscounted-edit',
          cut: k,
          text: malformedText(
            `line "${line}" after hunk ${zone.header} is outside its declared counts: fix the counts if it belongs to the hunk, or remove it`,
          ),
        });
      zone.clean = false;
      if (!/^([ \\]|$)/.test(bare)) zone = { kind: 'free' };
    }
    k += signature ? 2 : 1;
    if (signature) zone = { kind: 'free' };
  }
  return result(headerOnly());
}

/** The engine's parse rejection of `patch`, or undefined (accepted, or no file diffs at all). */
function parseRejection(patch: string): string | undefined {
  try {
    parseUnifiedPatch(patch);
  } catch (error) {
    const text = toolText(error);
    return text.includes('no file diffs found') ? undefined : text;
  }
  return undefined;
}

/**
 * The four gate classes: membership from the input alone; this engine's exact result is the gates'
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
      derived(plain, 'respelled');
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
let counting = true;
/** Claims count generated inputs whose result differs from main's, not derived ones. */
const claim = (name: string) => {
  if (counting) claims.set(name, (claims.get(name) ?? 0) + 1);
};
function derived(input: Input, label: string): void {
  const outer = counting;
  counting = false;
  try {
    check(input, label);
  } finally {
    counting = outer;
  }
}
const sample = (label: string, input: Input, head: Outcome, extra = '') =>
  `${label}${extra}: ${JSON.stringify(input.patch)} head=${JSON.stringify(head).slice(0, 200)} main=${JSON.stringify(run(main.planUnifiedPatch, input)).slice(0, 200)}`;

/** One input against the contract; a class may check a derived input the same way. */
function check(input: Input, label: string): void {
  const head = run(planUnifiedPatch, input);
  const differs =
    JSON.stringify(changed(head)) !== JSON.stringify(changed(run(main.planUnifiedPatch, input)));
  const { violation } = scan(input.patch);
  if (violation) {
    // The patch before the line that decides it: its own failure comes first (held by `check`).
    const lines = input.patch.split('\n');
    const prefix = {
      ...input,
      patch: lines.slice(0, violation.cut).join('\n') + (violation.cut ? '\n' : ''),
    };
    const earlier = parseRejection(prefix.patch);
    if (earlier !== undefined) derived(prefix, `${label} prefix`);
    if (JSON.stringify(head) !== JSON.stringify({ text: earlier ?? violation.text }))
      failures.push(
        sample(label, input, head, ` ${violation.name} expected ${earlier ?? violation.text}`),
      );
    else if (differs)
      claim(earlier === undefined ? violation.name : `${violation.name} (earlier failure)`);
    return;
  }
  const classes = CLASSES.filter((entry) => entry.member(input));
  if (classes.length === 0) {
    if (differs) failures.push(sample(label, input, head));
    return;
  }
  if (classes.length > 1 && differs) claim('in several gate classes');
  for (const entry of classes) {
    try {
      entry.expect(head, input);
      if (differs) claim(entry.name);
    } catch {
      failures.push(sample(label, input, head, ` ${entry.name}`));
    }
  }
}

const inputs = SEEDS.flatMap((seed) => {
  const rand = random(seed);
  return Array.from({ length: COUNT }, () => generate(rand));
});

// A macrotask turn every TURN_EVERY inputs: a sync loop never lets the row's timer fire (Vitest
// arms it after the body's sync prefix), so the bound below guards the loop's total, not one
// hanging sync call. The rows stay one pass over the same fixed inputs.
const TURN_EVERY = 500;
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

describe('patch engine against main (differential)', () => {
  // physical: ≤ 6.9 s on EPYC 7763 (CI, 30 jobs 2026-12-05/07), margin 2.2×.
  it(`seeds ${SEEDS[0]}–${SEEDS.at(-1)}, ${COUNT} inputs each: main's results outside the classes`, async () => {
    for (const [k, input] of inputs.entries()) {
      if (k % TURN_EVERY === 0) await turn();
      check(input, `seed ${Math.floor(k / COUNT) + 1} #${k % COUNT}`);
    }
    expect(failures.slice(0, 6)).toEqual([]);
    const names = [...Object.keys(REASONS), ...CLASSES.map((entry) => entry.name)];
    expect(names.filter((name) => !claims.has(name))).toEqual([]);
    console.log('differential claims per class:', Object.fromEntries(claims));
  }, 15_000);

  // Independent of zones: every `@@` line of an accepted patch is a hunk header whose body took
  // exactly its counts; the lines after that body that read as body (space, `-`, `+`, `\`, empty)
  // hold no `-`/`+` line and are not followed by `@@` (a file header or a format-patch signature
  // ends them).
  // physical: ≤ 4.0 s on EPYC 7763 (CI, 30 jobs 2026-12-05/07), margin 2.5×.
  it('every @@ line is a hunk that took its counts; its body-like tail holds no edit or hunk', async () => {
    let accepted = 0;
    for (const [k, input] of inputs.entries()) {
      if (k % TURN_EVERY === 0) await turn();
      if ('text' in run(planUnifiedPatch, input)) continue;
      accepted += 1;
      const roles = patchLineRoles(input.patch);
      const lines = input.patch.split('\n');
      for (const [k, line] of lines.entries()) {
        if (!line.startsWith('@@')) continue;
        expect([k, line, roles[k]]).toEqual([k, line, 'hunk-header']);
        const match = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(line);
        let old = 0;
        let fresh = 0;
        let j = k + 1;
        for (; roles[j] === 'body' || roles[j] === 'marker'; j++) {
          const lead = (lines[j] ?? '')[0];
          if (roles[j] === 'marker') continue;
          if (lead === '-') old += 1;
          else if (lead === '+') fresh += 1;
          else {
            old += 1;
            fresh += 1;
          }
        }
        expect([line, old, fresh]).toEqual([
          line,
          Number(match?.[1] ?? 1),
          Number(match?.[2] ?? 1),
        ]);
        // A next hunk of the file follows directly; otherwise the lines that read as body.
        if ((lines[j] ?? '').startsWith('@@')) continue;
        const tail = j;
        for (; j < lines.length && /^([-+ \\]|\r?$)/.test(lines[j] ?? ''); j++) {
          const at = lines[j] ?? '';
          const header = at.startsWith('--- ') && (lines[j + 1] ?? '').startsWith('+++ ');
          const signature = /^--( )?\r?$/.test(at) && /^\d+\.\d+/.test(lines[j + 1] ?? '');
          if (header || signature) break;
          expect([line, at]).toEqual([line, expect.not.stringMatching(/^[-+]/)]);
        }
        if (j > tail)
          expect([line, lines[j] ?? '']).toEqual([line, expect.not.stringMatching(/^@@/)]);
      }
    }
    expect(accepted).toBeGreaterThan(COUNT);
  }, 10_000);
});
