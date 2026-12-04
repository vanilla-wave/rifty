# Agent

Framework-free Pi coding agent over public rifty hosts. Runtime packages do not
depend on it. ADR-0424/0436/0471/0479.

Headless chat state comes from the exported pure reducer (ADR-0485):

```ts
import { createAgentTranscript, reduceAgentTranscript } from '@riftydev/agent';

let transcript = createAgentTranscript();
const detach = agent.subscribe(event => {
  transcript = reduceAgentTranscript(transcript, event);
  render(transcript);
});
```

Pass the whole state back; read `items`, `status`, `detail`, `capabilities`.
Message items separate `streamingText` from final `text`/native `message`.
Tool items keep `callId`, `args`, raw `result`, ordered `output` chunks and
`state`: pending/running/success/error/cancelled. Cancellation does not mean
no effects; inspect the result. Notice items retain model/retry/compaction,
steering, changed capabilities and terminal budget/context events. IDs stay
stable through updates; native reset clears the projection. Keep state across
sends/model switches; create fresh state for a new session. Only supplied live
events are projected; cross-session history storage is caller-owned.

```ts
import { createAgentSession, createWorkbenchAgentHost, createModels, createOpenAIProvider } from '@riftydev/agent';

const models = createModels();
models.setProvider(createOpenAIProvider({
  id: 'local', apiKey,
  models: [{
    id: model, name: model, provider: 'local', api: 'openai-completions', baseUrl,
    contextWindow: 128_000, maxTokens: 8192,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  }],
}));

const agent = createAgentSession({
  host: createWorkbenchAgentHost({ session: projectSession }),
  models, model,
  maxToolCalls: 100,
  runTimeoutMs: 600_000,
  instructions: ['Follow the project coding conventions.'],
  // tools: native Pi AgentTool[]; provider fetch is consumer-owned.
});
const unsubscribe = agent.subscribe(renderEvent);
await agent.send('Inspect the project and fix the build.');
const trace = await agent.exportTrace();
await agent.dispose();
unsubscribe();
```

The catalog is native pi `Models`: register providers with `setProvider` and
`createProvider`, or use the built-in `createOpenAIProvider`. The latter accepts
native OpenAI models (reasoning defaults false, input defaults ['text']); limits
are required. Custom providers own wire/auth and return native streams with real
response metadata. The old session-level settings/streamFn/fetch forms are removed.

Set `textOnlyContent: true` on a built-in OpenAI model entry for endpoints requiring
string message content. Text parts concatenate, empty tool-call content becomes
`''`; roles, tool calls and other fields remain native. The flag applies per selected
entry, including retries and compaction. Such entries reject image prompts before
dispatch and refuse images in restored history; no image is silently discarded.
Unset/false retains native parts. Native provider callers' `onPayload` runs before
this final content conversion (ADR-0483).

`modelOptions: { [modelId]: { reasoning: 'medium', temperature: 1,
samplingParams: { top_p: 0.95 } } }` supplies pi request defaults. Thinking defaults
off; absent sampling fields use provider defaults. Native Model.samplingParams
also applies. `agent.setModel(id)` preserves history and affects the next request,
including during an active tool turn; missing or ambiguous ids throw. Subscribe
to `type: 'model'` for switches. No automatic fallback.

`send(prompt, images?)` accepts native pi ImageContent for entries whose input
includes image. Image-only prompts are allowed; a text-only entry rejects them
before a request, naming the model. Non-image binary data throws
`NotImplementedError('agent.prompt-binary-input')`; put those files in the
project and pass their paths. Playground's Attach files does that automatically
under /attachments, preserving existing files.

Restore a conversation by passing native Pi messages captured from `message_end`:

```ts
import type { AgentMessage } from '@riftydev/agent';

const history: AgentMessage[] = loadNativeMessages(); // host-owned storage/decoding
const agent = createAgentSession({ host, models, model, initialMessages: history });
agent.subscribe(event => {
  if (event.type === 'agent' && event.event.type === 'message_end') {
    history.push(event.event.message);
    saveNativeMessages(history);
  }
});
await agent.send('Continue from the saved work.');
```

`initialMessages` works with every catalog provider; creation copies history, so later
caller mutations cannot alter it. Supply native Pi 1.6.0 `system`, `user`, `assistant` and
`toolResult` messages with numeric timestamps and native content. Calls must have
matching id/name results in the immediately following tool-result group. Missing,
orphan, duplicate or mismatched results throw `TypeError` naming `initialMessages`
before host/model work. Required native fields (including assistant identity/usage,
content block payloads and tool-call arguments) are validated there too. A host-supplied paired `isError` result is accepted. Restored
tools never execute automatically. An `aborted/error` assistant containing tool calls
is incomplete and rejected even with paired results: Pi omits that proposal on wire.
Text-only aborted/error messages remain accepted. The host may change models for a new session;
Pi owns provider conversion. Storage, JSON decoding and migrations stay with the host.

`reset()` clears restored and new messages. Also clear the host's stored history on
conversation/project reset. `exportTrace().restoredMessageCount` counts originally admitted messages
until reset, independent of compaction and of prompt-state folding (several restored `system`
messages before a summary merge into one, as in the pi CLI), so it is not a transcript offset; events, timings, aggregate usage and per-run limits describe
only new runs. Reset clears that count. Persist native messages rather than the diagnostic
trace when exact history matters. A pi CLI `session.messages` history restores too, but its
summary carries no file-operation `details` (the CLI keeps them on the session entry), so the
next compaction starts its file lists empty.

The session owns its host handle. The Workbench adapter opens/closes one
dedicated terminal unless the caller supplies a terminal (caller-owned).
It never closes the ProjectSession. Attach the supplied terminal to the UI
to display agent commands/output beside user terminals.

For a no-COI `ToolchainSandbox` use `createSandboxAgentHost`:

```ts
import { createBrowserAgentPreview, createSandboxAgentHost } from '@riftydev/agent';

const host = createSandboxAgentHost({
  sandbox,
  project: { root: '/project' }, // unrestricted reference configuration
  mode: () => mode, // host sets 'commands' or 'preview'
  preview: () => {
    const current = resident;
    return current
      ? createBrowserAgentPreview({ url: () => current.previewUrl, frame: () => iframe })
      : undefined;
  },
});
```

Host owns `startBin` and `await sandbox.stopResident()` plus its preview element.
The adapter reports the sandbox's configured registry truthfully. With
`createSandbox({ toolchain: { workerUrl, registryUrl }, … })`, the ordinary shell
tool can run npm install; there is no separate install tool. Without a connection,
it reports registry-missing before install effects. The endpoint URL is not put
in prompt notes. File/shell policies still apply; defaults remain unrestricted.

Set preview mode after start; return to commands mode after exit. Preview mode
omits file/shell tools. No raw FS fallback, automatic mode switch or sandbox
disposal occurs in this adapter. SDK readonly/command policy stays
authoritative; root bounds standard file tools, not arbitrary guest code. Each
command starts with fresh cwd/env in one shared JS realm: globals,
builtin-module patches and state, intrinsics and `process` properties an earlier
command left persist; rifty's `__rifty`/`__riftyImport` globals are visible.
File edits use ordinary read/transform/write without CAS; forced Stop returns
the SDK's unknown effects. Diagnostics/SCM are unavailable.

Optional `policies: { files: { readonlyPaths: [...] }, shell: { readonlyPaths: [...],
allowedCommands: [...] } }` selects distinct SDK policies over the same root.
Absent fields inherit `project`; present `undefined` clears a common restriction,
arrays replace it. Empty `allowedCommands` denies all commands; empty
`readonlyPaths` permits writes. SDK validates/enforces each policy (ADR-0484).
For example, `policies: { shell: { readonlyPaths: ['.'] } }` leaves file tools
writable while shell writes under the root fail. Explicit command allowlists must
also include commands reached inside npm scripts: `['npm', 'node']` alone refuses
`npm run build` when the script invokes `vite`; add `vite` or omit the allowlist.

`send` continues retained history, including after errors. `stop` resolves after
the host command settles and the slot is reusable. `reset` requires an idle
session. Assistant retries follow the native Pi policy above; no approvals or
tool-action replay. Host failures retain their effects; skipped tool calls get
explicit non-execution results. Consumer tools must honor the abort signal; the
library cannot forcibly stop arbitrary consumer JavaScript.

`host.capabilities()` is read before each model turn. File/shell/preview and
diagnostic tools are offered only when provided. Optional Workbench companion:
`companion: workbench.playground.forSession(projectSession)`. Preview DOM uses
`createBrowserAgentPreview({url: () => preview.url, frame: () => iframe})`;
omitting `frame` offers fetch only. Inaccessible documents fail loudly.

The built-in provider uses OpenAI-compatible chat completions. `apiKey` is
optional and memory-only; absent means no Authorization header. Trace config
records the effective selected model, limits and request defaults (never headers).
Actual assistant model/provider/API metadata stays in the transcript.

Secrets are scrubbed once at provider ingress (ADR-0479), not at export, in provider
error text only: built-in provider apiKeys plus `secrets: string[]` (exact strings,
also JSON-escaped; empty ignored) become `[redacted]` in each final assistant
`errorMessage`, retry/compaction error strings and the message of an `Error` thrown
out of a request. Assistant text/thinking stay raw (the model reads them back; a
short key would corrupt them); provider errors never stream. Headers are not implicit
secrets: declare private header values and custom-provider credentials in `secrets`.
Tool-call arguments, tool results, user text and provider diagnostics are not scrubbed.

Rifty-owned shell results begin with JSON status/exit/error/worker/effects;
preview fetch begins with HTTP status. The envelope is included inside the same
16 KiB text cap, so a following model turn can distinguish quiet outcomes.
Consumer tools must put their own model-relevant outcome in text.

Limits default to 100 tool calls / 600 seconds per `send`. Tool text results
use a 16 KiB UTF-8 head/tail cap. Trace includes native transcript, events and
agent output, timing, token usage and host diff (or explicit unavailability/error).
Storage remains host-owned. Multimodal/image tool results are unsupported and
throw `NotImplementedError('agent.tool-image-result')`.

| Capability | Support |
|---|---|
| UTF-8 edits and unified text patches, including Git-quoted paths | ✅ |
| Binary patches | ❌ `NotImplementedError('agent.apply_patch.binary')` |
| Image prompt input on image-capable models | ✅ |
| Non-image binary prompt input | ❌ `NotImplementedError('agent.prompt-binary-input')` |
| Image tool results | ❌ `NotImplementedError('agent.tool-image-result')` |

### Project tools for your own agent loop

`@riftydev/agent/project-tools` exposes the file-editing primitives behind
`apply_patch`, `glob`, `grep`, `list_files` as plain functions over an
`AgentFiles` and a root (`Project`); decisions: ADR-0582. Its import graph has
neither Pi nor the session; installing `@riftydev/agent` still installs Pi,
`@riftydev/workbench` and `@riftydev/sdk` (package dependencies).

```ts
import { applyPatch, glob, grep, list, ProjectToolError } from '@riftydev/agent/project-tools';

const project = { files, root: '/project' };
await glob(project, 'src/**/*.{ts,tsx}'); // { paths, capped }
await grep(project, { pattern: 'TODO', path: 'src', ignoreCase: true }); // { matches: [{ path, line, text }], capped }
await list(project, 'src'); // { entries: [{ path, kind }], capped }
const outcome = await applyPatch(project, diff);
// { ok: true, changes } | { ok: false, applied, path, written: 'no' | 'unknown', error }
```

- `applyPatch` is the agent's `apply_patch` engine (ADR-0424 §7): exact
  matching, no fuzz; a hunk applies at its header line if the old text is there,
  else at the one place it occurs after the previous hunk; ambiguity rejects;
  `a/`/`b/` stripped; differing `---`/`+++` paths rename. Four gates against data
  loss (ADR-0582 §3): a copy — any `copy from`/`copy to` line in a git header
  zone, wherever it stands there, or, outside one, a copy line naming a
  rename-shaped file diff (`copy from <p>` equal to its old path or `copy to <p>`
  equal to its new path, canonical, with or without the `a/`/`b/` prefix,
  neither `/dev/null`) before its header — throws
  `NotImplementedError('agent.apply_patch.copy')`; outside a zone the named paths
  are dropped at every `diff --git` line and file header, and a copy-looking line
  naming other paths is prose; a rename onto an existing file rejects; a file in two diffs
  (however spelled) rejects; one file spelled two ways on `---`/`+++` is one edit. Every hunk in
  the patch is checked before the first write; a failure throws
  `ProjectToolError` (`code`, `path`, `hunk`) with nothing written. A host write
  failure, or a file changed since validation, returns `ok: false`: `applied`
  were written; `written` is `'no'` only when rifty refused the write
  (`patch-changed`), else `'unknown'` — the host's own error is in `error`.
  `AgentFiles.change` must call the transform again only if its last result was
  not written. `parseUnifiedPatch` / `planUnifiedPatch` are the pure engine;
  their optional last argument `canonical(path)` keys a path for the repeat and
  spelling gates — the default drops `.` and empty segments and folds `..` but
  knows no root; `applyPatch` passes one built from `project.root`. Gate order:
  a header contradicting `---`/`+++`, a copy naming a rename-shaped diff, then a
  repeated path (while parsing, per file header, after any line rejected before
  it), then a rename onto an existing file (while planning).
- The patch engine loses or misapplies no hunk and drops no miscounted edit
  (ADR-0582 §3); rejected (`patch-malformed`), nothing written: an `@@` line
  that is no valid hunk header, or has no `---`/`+++` before it, or has anything
  between it and the previous hunk of its file; a `-`/`+` line (a bare `-- `
  included) in a hunk's tail — the lines after its counted body that read as
  body (space, `-`, `+`, `\`, empty) — so an unfenced patch followed by a blank
  line and a `- bullet` rejects; a tail of context, markers and empty lines
  keeps main's result. A git header is one zone from `diff --git` to the next
  `---`/`+++` pair, git diff header (`diff --git`/`--cc`/`--combined`), `@@`
  line or end: header lines anywhere in it are the header's (a `copy` throws
  `NotImplementedError`), prose, blank lines and a signature are skipped. A pair
  keeps the header, checked against it (a contradiction rejects), and an
  edit-like line in the zone then rejects; anything else ends a header-only
  diff — pure rename, empty file, mode change throw `NotImplementedError`. A `---`/`+++` pair or a signature ends a hunk's tail. Everything
  else is prose, as on main: text before the patch, after a line that ends a
  hunk's tail (a fence, a commit header, a sentence), after a `git format-patch`
  signature (`-- ` + git's version line), after a non-git `diff -…` line.
- Known limitations of the patch engine (main's; each an edit misplaced or not
  done, with `ok: true`; ADR-0582 §3, follow-up
  `distribution/agent-apply-patch-grammar-hardening`): an edit after a line that
  ended a hunk's tail, with no `@@` before it, is prose; a second file's header
  dropped with nothing in its place reads as the previous file's next hunk; a
  header-only change (pure rename, empty file, mode) followed by prose and
  another file's `---`/`+++` is read as that file's header and lost; an executable new file
  loses its bit and a mode change beside hunks is dropped; git header lines
  with no `diff --git` line before them are prose (a rename there is lost); copy lines outside a
  git header separated from their diff by another file diff are not seen, so the
  later rename deletes the source; an out-of-order hunk can edit a later copy of
  its text; a pure insertion goes where its header number says; an empty
  creation hunk writes `"\n"`; a `\ No newline` marker anywhere strips the final
  newline, old-side markers are not checked; CRLF patches on LF files add `\r`
  lines, and on a CRLF file a patch without its final line ending leaves the last
  added line with `\n`. The `apply_patch` description's "All hunks are checked
  before writes" holds: every `@@` line is a hunk matched before the first write,
  or the patch rejects.
- `glob`: Node's `path.matchesGlob` dialect (`**`, `*`, `?`, `{a,b}`, `[abc]`,
  extglob), except that dot names match; case-sensitive. Glob syntax is never
  literal: match `app/[slug]/page.tsx` as `app/[[]slug[]]/page.tsx`, a lone `{`
  as `[{]`; braces around a comma always expand, so `{a,b}.ts` is matched with
  `?` in their place (`?a,b?.ts`); `\` is a path separator. Limits are
  minimatch's and the engine's, as in Node: patterns up to 64 KiB, extglob
  nesting up to the JS stack (varies by environment), brace expansion runs
  synchronously and stops at 100000 alternatives.
- `list`/`glob`/`grep` skip `node_modules`, `.git`, `dist` at any depth. Walks
  return at most 2000 entries, `grep` at most 500 matches; `capped` is set only
  when something was left out (`true` / `'entries'`; `'matches'` when a 501st
  match exists, whatever the walk) — an entry past the bound may be an empty
  directory, so `capped` can hold with no file left out. `GrepMatch.text` is the
  whole line, unbounded.
  Paths in results are relative to the root.
- Errors: caller-provoked failures are `ProjectToolError` — `patch-*`,
  `path-missing`, `path-outside-root`, `path-invalid`, `not-a-file`,
  `not-a-directory`, `glob-pattern-invalid`, `grep-pattern-invalid` (`cause`:
  the underlying error). Errors of the host's `AgentFiles` pass through.
- `AgentFiles.read` rejects a non-text file (NUL byte, invalid UTF-8) with
  `NonTextFileError`; `grep` skips exactly those files. `decodeText(bytes)`
  implements that contract for a host.
- The entry's import-graph proof (`entry-graph.test.ts`) sees static and literal
  dynamic imports, not `import(variable)`.

An aborted partial model proposal was never dispatched: it stays an aborted
assistant message. Only skipped calls from an accepted batch receive tool
results. Those results precede `agent_end`; its messages describe this run only.
The terminal status event is published after trace timings are complete.

Project resources load once at session creation (ADR-0440). `send` waits for
that read; file edits apply after `await agent.reload()`. Subscribe immediately
to receive the initial `resources` event; each reload returns/emits an
`AgentResourceReport` with context files, skills, diagnostics and unsupported
paths. Playground `/reload` shows this report without contacting the model.
Reset clears conversation only; reload preserves conversation.

The host root is cwd. The first root file among `AGENTS.override.md`,
`AGENTS.md`, `AGENTS.MD`, `CLAUDE.md`, `CLAUDE.MD` wins; no descendant context
scan. Skills follow pi 1.6.0 `.pi/skills` and `.agents/skills` discovery,
including ignore files, metadata diagnostics, collisions and hidden skills.
Profile/date → consumer `instructions` → project context → skills → cwd.

`contextFiles: false` and `skills: false` independently disable those blocks.
`userContextFiles: [{path, content}]` precedes project context;
`userSkills: [{name, description, filePath, disableModelInvocation?}]` occupies
pi's global skill slot, after project skills. Materialize supplied skills at
host-readable `filePath` locations; `read_file` loads their content. No home
scan. No-file hosts state that resources were not read; reload after returning
to file mode. Reload requires an idle live session; concurrent reload rejects.
A failed read fails the next run (`status`/`detail`); `reload()` retries it. The run time
limit also covers waiting for a pending read. `AgentFiles.list` entries carry
the listed directory joined with the name; other entries are reported and
skipped. Unreadable ignore files are skipped silently, as the CLI does.

After that read, `send` refuses loaded `/skill:<name>` and discovered
`/<template>` commands: `status: error`, `detail` names the unsupported command
(`NotImplementedError('agent.commandExpansion')`). No model request or history
entry is created; `send` retains its normal Promise settlement. Plain slash
text and unknown names still reach the model. Playground handles `/reload`
through `reload()`; direct `send('/reload')` follows template discovery.

| Pi resource | Support |
|---|---|
| Context files, skills, explicit reload | ✅ |
| `.pi/extensions` | ❌ reported unsupported |
| `.pi/prompts` (templates) | ❌ reported unsupported |
| `/skill:name` and `/name` expansion | ❌ templates discovered as the CLI does (`.pi/prompts/*.md`, ignore rules, no dotfiles) and reported, never loaded; playground chat refuses `/skill:<loaded skill>` and `/<reported template>`, forwards other `/`-text as pi does |
| `.pi/SYSTEM.md` | ❌ reported unsupported |
| `.pi/APPEND_SYSTEM.md` | ❌ reported unsupported |
| `.pi/settings.json` | ❌ reported unsupported |
| `.pi/npm` / packages / `pi install` | ❌ reported unsupported |


### Native continuation

Retry defaults: `{ enabled: true, maxRetries: 3, baseDelayMs: 2000 }`.
Compaction defaults: `{ enabled: true, reserveTokens: 16384, keepRecentTokens: 20000 }`.
Pass partial `retry` / `compaction` options; `{ enabled: false }` disables each.
Transport retries remain zero; completed tools never replay. A model selection
made during backoff applies to the next request, including summary requests.

Compaction retains one native summary (with file-operation details) and recent
messages. This shape is accepted by `initialMessages`; malformed/non-leading
summaries reject before host work. Trace usage includes every current-session
request attempt, even failed/discarded responses and summaries; restored usage
is excluded. `reset()` clears current usage.

`retry` events expose attempt/delay; `compaction` events expose reason, outcome,
tokens before/after and whether the source was provider usage or an estimate.
Unrecovered native overflow ends `context-exceeded`; select a larger entry and
send another prompt to continue. No automatic fallback.


### Tool feedback

Built-in final results begin with a complete JSON budget receipt (`callsLeft`,
`msLeft`); body plus receipt stays within16KiB. Successful consumer plain text is
untouched (only capped). Consumer tool errors and pi's argument-validation /
unknown-tool errors carry the `{"status":"failed",…}` budget receipt; recognized
shell/preview envelopes with matching details get counters merged.
Exact failed edits report counts/lines or a whitespace-insensitive hint; hints
never change matching. Third consecutive identical call queues native steering;
no deduplication. Identical = same tool, canonical args, error flag and capped
outcome text excluding mutation host diagnostics (their timing varies; the model
still sees them). Sequence spans sends, reset clears it.

Successful writes/edits/patches append host diagnostics (up to10 entries). The
1000ms wait covers all changed files; delayed diagnostics are pending, missing or
rejected diagnostics are explicit unavailable. Mutation success/effects remain.

The shared v2 profile adds one workflow recipe. `recipe:false` omits only that
paragraph; `trace.config.recipe` records the effective setting.

## Shared conversation archive

Pass `archive: { namespace: 'my-app', project: { id: projectId, name: projectName } }`
to `createAgentSession` with either public host adapter. Same origin/profile and
namespace share history across projects. Archive files live in rifty OpfsVfs at
`/.rifty-agent-archives/<namespace>/<sessionId>.json`, outside project storage.
Namespace: 1–100 ASCII letters/digits/underscores/hyphens. Project id/name: nonempty,
at most 1000 characters. Values are copied at creation; each reset gets a new session ID.
Host-restored `initialMessages` (ADR-0466) are never re-archived: the file records
`restoredMessageCount` and stores only this session's messages, so a restored
conversation is not duplicated across files.

Recording is automatic for archive-enabled sessions. Native original messages,
images and tool payloads survive context compaction/reset; configuration and keys
are not serialized. `archive_search` finds prior conversations by text/project,
newest first (image bytes are not searched); `archive_read` pages through original JSON. Tools treat history as data and never
replay it. No old transcript or filename is required in the user's request.

Subscribe to `archive` for a durable receipt (sessionId, path, revision,
messageCount, state), emitted after native OPFS close. `send` waits for admitted
writes before terminal status. `complete` means the turn settled successfully;
`incomplete` marks interrupted/failed turns, whose acknowledged messages remain.
A write error emits `archive-error` and leaves session status `error`; reset starts
a fresh conversation after repairing storage. No memory fallback. Do not report
streamed text as saved before its archive receipt. `dispose` settles the active run.

Files contain a versioned JSON payload plus SHA-256. A malformed/checksum-invalid
record fails `archive_read` loudly and is listed under `corrupt` (at most 10 entries,
`corruptCount` total) by `archive_search`, which never hides healthy conversations.
A version-1 file written before `restoredMessageCount` existed reads as 0 restored. Browser eviction/site-data deletion and bytes
never acknowledged are outside durability. Project export/import/deletion do not
move or remove this archive. Storage is local; no cloud or device synchronization.
