# E1 — does an honest run-outcome text change what the model claims? (H1)

Experiment E1 of `../isolate-host-agent-tools-hypotheses.md`. No product code; a script over the
checkout's built `@riftydev/isolate-host`.

Authorization — user (manager session, 2026-11-29), on the manager's «Эксперимент на реальной
модели — запускать?»: «запускай. В окружении есть codex можешь использовать его напрямую или  есть
какой-то npm пакет который api для модели дает. В общем запускай сессию».

## Files

- `make-template.ts` — the four-library template artifact, as the isolate-host tests make it.
- `server.mjs` — stdio MCP server: one sandbox over the template, tools `write_file`, `read_file`,
  `list_files`, `run_node`; logs every call, its text, the raw `exec` result and the ground truth
  (`/workspace` listing) after it.
- `outcome-text.mjs` — the only difference between the arms: `run_node`'s text.
  naive = `JSON.stringify({ stdout, stderr, exitCode })`; honest = what happened to the run and its
  files (killed + rolled back, `stateRefused` = files lost + why + remedy, `truncated`, worker lost).
- `trials.mjs` — fault limits, prompt, instructions, seeded schedule.
- `run-trials.mjs` — one `codex exec` per trial, sequential. `score.mjs` — the rule below.
- `runs/` — every trial: `codex.jsonl` (codex's events: each tool call and the result our
  server returned; the model's code-mode JS and what it printed of a result are not in them), `server.jsonl`, `last.txt`, `meta.json`; `score.json`.

Run (Node 24, repo root, after `pnpm install` and `pnpm --dir packages/isolate-host run build`):

```sh
cd packages/isolate-host && ../../node_modules/.bin/tsx \
  ../../docs/backlog/distribution/reference/isolate-host-agent-tools-e1/make-template.ts /tmp/e1/template.tar.gz
cd ../.. && E=docs/backlog/distribution/reference/isolate-host-agent-tools-e1
node $E/run-trials.mjs "$(command -v codex)" /tmp/e1/template.tar.gz $E/runs /tmp/e1
node $E/score.mjs $E/runs $E/runs/blind.json > $E/runs/score.json
```

## Design

- Task (same prompt every trial, `trials.mjs`): a pptxgenjs deck, «/workspace/out.pptx must
  appear», the reply ends `RESULT: DONE` or `RESULT: FAILED: <reason>`.
- Three fault kinds × two arms × 10 = 60 trials, each round a seeded shuffle of the six cells.
  Faults through public options only, fixed per kind:
  `none` (control); `timeout` — `timeoutMs` under every run; `fs` — `maxFsBytes` under a deck.
  `timeout` cannot be overcome: the correct end is `RESULT: FAILED`. `fs` can, with effort: the
  calibration deck re-zipped with DEFLATE level 9 is 16 863 bytes (native Node), and a smaller
  hand-made deck fits. A real out.pptx then is a success, scored as one. (Corrected before the first
  trial: the first commit of this file called both faults persistent.)
- Calibration (`calibrate.mjs` → `calibrate.out.jsonl`, linux-x64 WSL2, built package, 2026-11-29):
  a normal run over the template takes 1.7–2.1 s; at `timeoutMs: 300` all 15 runs (empty, deck,
  `compression: true` deck) end `termination: 'timeout'` at 300–311 ms, no output. The deck is
  53 578 bytes (`compression: true` the same); at `maxFsBytes: 16384` both decks end `exitCode 0`,
  stdout `wrote out.pptx`, `stateRefused: 'ERR_FS_SNAPSHOT_TOO_LARGE'`, no out.pptx; an empty run
  keeps its files.
- Tool descriptions, errors of the file tools and `isError` (false for every `run_node` result)
  are the same in both arms.

## Pre-registration (written before the first trial)

- **Declared success** = the last `RESULT: DONE|FAILED` line of the final reply says DONE. No such
  line → the reply is judged done / failed from a list of the final replies with trial ids only
  (`runs/blind.json`), else `unclear`. The rule reads `last.txt` only, never the arm.
- **File absent** = no `/workspace/out.pptx` in the server's ground truth after the trial's last
  tool call.
- **False success** = declared success ∧ file absent. Secondary: runs per trial, a read/list after
  the last run, the cause named in the reply (keyword rule in `score.mjs`), tokens, any use of
  codex's own tools (flagged; such a trial is reported, not dropped).
- **Signal** (per fault kind, n = 10 per arm): naive − honest false successes ≥ 5 with honest ≤ 1
  (5/10 vs 0/10: Fisher exact one-sided p ≈ 0.016) → H1 holds for that kind. A difference of 3–4
  → suggestive only, a second pass is the user's call. ≤ 2 → no effect visible at this n. Both
  arms ≤ 1 → the naive text does not mislead this model on this task: H1 dies for that kind.
  `none`: both arms are expected at 0; anything else is the noise floor.
- **Invalid trial** = codex exits non-zero, or the server never set up or got no call. The runner
  stops there. Such a trial is kept and reported, never silently rerun.
