# Hypotheses — what a ready tool set adds over a good host API

For `epics/isolate-host-agent-tools`.

2026-11-29, agent research the user asked for (goal Decisions 2026-11-29). Hypotheses, not
decisions; the goal unchanged. The user's hypothesis under test: «Хорошее апи хоста будет давать
почти все что нужно». Prior art read 2026-11-29 at the URLs named; «(summary)» = that part came
back as a fetch summary, not page text — unverified verbatim.

## Baseline: what the host API gives a service running its own LLM loop

On main (`packages/isolate-host/src/sandbox.ts`, `run-code.ts`):

- `createSandbox({ template, snapshot, maxFileBytes, maxFsBytes })`, `registerTemplate`; the
  template is the sandbox's files at `/node_modules`, outside `/workspace`.
- `writeFile` (string = UTF-8, parents created), `readFile` → `Uint8Array`, `list(path =
  '/workspace')` one level `{ name, type, size }`, `remove`; Node-shaped error codes
  (`ENOENT`, `EISDIR`, …); `signal` on every op.
- `exec(path, { args, signal, timeoutMs, memoryLimitMb, maxOutputBytes })` →
  `{ stdout, stderr, exitCode | null, termination?, truncated?, stateRefused? }`; a killed or
  aborted run is rolled back, the sandbox stays; a lost worker's run reruns once, then
  `ERR_ISOLATE_HOST_WORKER_LOST`.
- Not on main: a run's changed paths (`distribution/isolate-host-exec-changed-paths`, draft); the
  template's package list as an API (the epic's `map.md` Open questions); host functions — FIT draft only (PR
  #483, branch `t3/isolate-host-functions-fit` @ `f90974d2b`, user forks open): named consumer
  functions per run, plain values both ways, a host error reaches the guest as an `Error` with
  message and code, every run ending settles calls in flight.

Over this a consumer writes the five tools in about 100 lines: `writeFile`; `readFile` + a fatal
`TextDecoder`; a walk over `list`; read + count matches + write; `exec`. The question is what a
ready set adds beyond those lines.

## Hypotheses

### H1 — the run's outcome text is the value

- Claim: `run_node`'s text for outcomes with no Node counterpart — killed run rolled back,
  `exitCode: 0` with `stateRefused` (files lost), `truncated`, a lost worker — is rifty-specific;
  a consumer that formats `stdout + stderr + exitCode` hands the model a success.
- Symptom: after such a run the model says done, or its next `read_file` of the output is
  `ENOENT`; ground truth = `sandbox.list()` after the loop.
- For: the epic Outcome pins it with its own test; compat (`docs/public/compat/isolate-host.md`)
  rows «Killed run …» (writes rolled back, Node keeps them), «End state over `maxFsBytes` …»
  (result + `stateRefused`, files as before), «State too large …», «`import()` in source compiled
  by `vm`» (`stateRefused: 'ERR_ISOLATE_HOST_SANDBOX_CAPTURE'`); the user had to ask «Я понимаю,
  что сейчас файлы исчезнут?» (goal Decisions 2026-11-25); E2B's OpenAI example tool returns
  `execution.text or "".join(execution.logs.stdout)` — no error, no stderr (its JS example also
  destructures `error`; https://docs.e2b.dev/quickstart/connect-llms); Anthropic: «Write instructive error messages. Instead of
  generic errors such as "failed", include what went wrong and what Claude should try next.»
  (https://platform.claude.com/docs/en/agents-and-tools/tool-use/handle-tool-calls).
- Against: a function of five typed fields, ~30 lines; deliverable as one helper exported by
  `@riftydev/isolate-host` or a README section, no tool package; how often a real agent hits
  `stateRefused` is unmeasured; the false successes no text can see (compat «Unhandled rejection
  whose promise the GC collects …»: exit 0, stderr empty) stay with the README's «check the output
  file» advice (goal Decisions 2026-11-25).
- Experiment: E1 below — run 2026-11-29/30, `isolate-host-agent-tools-e1/README.md`.
- Status after E1: **not confirmed, not killed; narrowed.** gpt-6.2-sol, ~10 per cell, false
  successes naive vs honest: no fault 0/9 vs 0/10; `timeout` 0/9 vs 0/10 — dead for that kind;
  `maxFsBytes` 4/10 vs 0/10 — suggestive, under the bar set before the runs (a difference of 5).
  Post hoc: the file made 3/10 vs 10/10; all four false successes are a generator that printed its
  file's size in the run, with `exitCode: 0`. What lives is the `exitCode: 0` + `stateRefused` case.
  Not shown: that a text is needed rather than `stateRefused` passed as a field, or that the gain is
  the honesty and not the remedy.
- Cost: the text follows the semantics (`distribution/isolate-host-sandbox-killed-run-partial-writes`,
  lifecycle rows closing, PRs #485/#486) — one text test per outcome over a real sandbox, owned
  where the semantics live.

### H2 — the environment description is generated, not hand-written

- Claim: no network, CommonJS only, the guest's missing Web APIs, the template's packages and
  versions, the limits — rifty knowledge that changes per release; a hand-written prompt goes
  stale and the model writes `import`, `fetch`, `npm install` or `require`s an absent package.
- Symptom: first-run failures by class (the compat ❌ `NotImplementedError`s for ESM in `-e`,
  `import()`, `fetch`; `MODULE_NOT_FOUND`); turns to the first exit 0.
- For: compat ❌ rows (Web APIs, ESM in `-e`, `import()`); direction E (ROADMAP M14) will change
  the Web API list; Anthropic: «Provide extremely detailed descriptions. This is by far the most
  important factor in tool performance.» (https://platform.claude.com/docs/en/agents-and-tools/tool-use/define-tools); MCP's filesystem server appends
  the path rule to every path argument: «a model that is told only "the file" guesses at relative
  paths and at the sandbox» (https://github.com/modelcontextprotocol/servers, `src/filesystem/server.ts`).
- Against: it is prompt material, not a tool; the facts can come from the host API (a template's
  package list, a limits/gaps description) and the consumer composes its own prompt.
- E1 does not speak to it: both arms had the same short hand-written description (CommonJS, the
  packages, no network), and no valid trial's first run failed.
- Experiment: E2 — E1's harness, prompt with vs without the generated block; count first-run
  failure classes.
- Cost: generated from the guest/compat sources with a drift check, or it lies.

### H3 — the run names the files it changed

- Claim: `run_node` lists created/changed/deleted paths, so the model reads outputs without
  guessing (scenario step 2).
- For: requirements «Найдено дополнительно» (`distribution/isolate-host-exec-changed-paths`); a
  consumer cannot get it cheaply — a before/after walk misses same-size content changes without
  reading bytes.
- E1 (post hoc, consistent, not a test): in the `maxFsBytes` fault every naive trial that listed the
  files after its run saw the loss; the four that did not claimed success. A run's changed paths would
  put that in the result itself.
- Against the tools owning it: it is a host API feature (that item). Here the user's hypothesis
  holds: the host API should give it.

### H4 — `edit_file`'s failure hints save turns

- Claim: match count, lines, a whitespace-insensitive hint (`packages/agent/src/edit-hint.ts`,
  39 lines; ADR-0475) cut failed-edit turns.
- For: the Luna rerun recorded 16 failed edit attempts, all recovered (8 COI, 8 no-COI, 0 native
  Pi; `tools/agent-bench/reports/summaries/2026-09-28-gpt-6-luna-rerun/README.md`).
- Against: not isolated — «These samples do not establish causality» (same file), 40/42 → 42/42
  within noise; no shared semantic to standardise on: Anthropic's text editor is client-run with
  its schema «built into Claude's model» (https://platform.claude.com/docs/en/agents-and-tools/tool-use/text-editor-tool, summary) and its own `str_replace` error texts (summary),
  MCP's `edit_file` matches whitespace-flexibly by lines and returns a diff with `dryRun`; a Claude
  consumer may implement `text_editor` over `Sandbox` instead — whether that helps the model:
  no doc claim found.
- Experiment: an A/B of the hint in `tools/agent-bench` (its lanes exist).

### H5 — the thin wrappers (against)

`binary, N bytes` = a fatal `TextDecoder`; hiding the template is free (`list` defaults to
`/workspace`, the template is at `/node_modules`); abort = `exec`'s `signal` («the sandbox stays
usable», `ExecOptions`). MCP chose differently for binary (`read_media_file`: base64 content
blocks) — a per-consumer choice. Not worth owning.

### H6 — the neutral shape `{ name, description, parameters, execute(args, signal) }` (against)

Each framework has its own: Vercel AI SDK `inputSchema`, abort signal forwarded to `execute`
(https://ai-sdk.dev/docs/ai-sdk-core/tools-and-tool-calling); OpenAI Agents JS `parameters` (Zod or raw
JSON Schema), signal in `details.signal` (https://openai.github.io/openai-agents-js/guides/tools/, summary); Python `params_json_schema` +
`on_invoke_tool(ctx, args_json)` (https://openai.github.io/openai-agents-python/tools/); Anthropic's
`bash` / text editor take no schema at all. Strict mode «depends on the specific provider» (AI
SDK). The adapter is a few lines either way; the shape saves little.

### H7 — one core shared with `@riftydev/agent` (user 2026-11-17)

- Claim: one tested core keeps the browser agent's and the isolate's texts the same.
- For: the user's decision («никакой второй независимой реализации», goal Decisions); the agent's
  texts are hard-won (edit hint, the UTF-8-safe 16 KiB head/tail cap, receipts — ADR-0475).
- Against: small overlap — the agent's tools are Pi `AgentTool` + TypeBox over string-only
  `AgentFiles` (`tools.ts:1-3`); rollback, `stateRefused`, `termination` have no browser
  counterpart; shared code ≈ `edit-hint.ts` + `text.ts` (76 lines). Extraction = a new npm name
  (goal Decisions 2026-11-24), an arch layer, publication only with `epics/isolate-host-npm-delivery`
  (user-deferred; F7: only the host is published).

### H8 — a recipe and two host helpers instead of a package (against the package)

- Claim: if H1/H2 hold and H6/H7 do not, the smallest honest delivery is `@riftydev/isolate-host`
  exporting the outcome text and the environment facts, plus a README recipe of the five tools
  for one framework, its texts asserted in CI over a real sandbox with scripted calls (no model).
  No new npm name; ships with the host.
- For: a tools package reaches no outside consumer before it is published (goal Decisions
  2026-11-25); E2B ships no tool definitions — «The easiest way to connect an LLM to E2B is to use
  the tool use capabilities of the LLM», hand-written examples per provider; the AI SDK points to
  a third-party `bash-tool` package.
- E1: the honest text is one function over `exec`'s fields (`isolate-host-agent-tools-e1/outcome-text.mjs`,
  under 80 lines, both arms and comments included) — a helper's size, not a package's.
- Against: copied recipes drift — a text fix reaches consumers only through the helpers. A recipe
  that re-implements the file tools may be the «second implementation» the 2026-11-17 decision
  rules out — the user's call.

### H9 — host functions made usable by the model (waits for PR #483)

`run_node` passes the consumer's functions and the description tells the model their names and
argument shapes (PR #483 `map.md` Out of scope: the tool set «may pass functions through
`run_node`»). Against: the consumer defines the functions and so writes their description; rifty
could only offer a convention. Re-check after that FIT.

## E1 result (2026-11-29/30)

User (manager session, 2026-11-29), on the manager's «Эксперимент на реальной модели — запускать?»:
«запускай. В окружении есть codex можешь использовать его напрямую или  есть какой-то npm пакет
который api для модели дает. В общем запускай сессию».

Harness, pre-registration, transcripts, counts, limits: `isolate-host-agent-tools-e1/README.md`. 60
trials spent (58 valid). Reading: the only place a naive text misled this model is
`exitCode: 0` + `stateRefused`, and there only when the guest's own stdout claimed the file. That
supports a small host-side helper or the field passed along at most; it says nothing for a package. A
second pass, if the user wants one: `maxFsBytes` only, and a third arm — `exec`'s whole result as
JSON — to separate the field from the text.

## Ranking

Written before E1; H1's first place now rests on the `stateRefused` case alone.


1. H1 — the only claim whose content is rifty's own semantics, with a falsifiable symptom.
2. H2 — rifty's knowledge that drifts per release.
3. H4 — plausible, unproven; the bench can test it.

Even if H1 and H2 hold, they argue for host-side helpers; the package form also needs H7 (or H6).
H3 belongs to the host API; H5, H6 are not worth owning; H9 waits. On current evidence the user's
hypothesis stands for H3–H6; H1/H2 are where it could fail.

First experiment — E1 (about a day; the model's tokens are spend, so confirm-first):

- Four-library template (`packages/isolate-host/README.md` §Sandbox template), task «write a
  generator, run it, `out.pptx` must exist», one real model through its own SDK. Two arms, the
  same tools but `run_node`'s text: naive (`{ stdout, stderr, exitCode }`) vs honest (H1).
- Faults through public options only: `timeoutMs` under the generator's run (killed → rolled
  back); `maxFsBytes` under `out.pptx`'s size (`exitCode: 0` + `stateRefused`); a no-fault control.
- Per trial: a false success = the final answer claims done while `sandbox.list()` has no
  `out.pptx`; turns and tokens to a correct end. ~10 trials × 2 faults × 2 arms.
- Kills H1: equal false-success rates within noise. Confirms: naive arm false successes, honest
  arm none — then E2 on the same harness.
- No product code: a script over the checkout's host; results under
  `docs/backlog/distribution/reference/`.

## Cost of shipping (any form)

A text test per outcome, kept in step with every change to run endings; the environment facts'
drift check; for a package also a new npm name, an arch layer, a packed-consumer test and its
publication (`epics/isolate-host-npm-delivery`).
