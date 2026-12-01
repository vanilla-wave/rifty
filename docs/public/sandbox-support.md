# Browser prerequisites before opening

`@riftydev/workbench` exports `checkSandboxSupport()`. It runs disposable browser
operations before a sandbox opens and reports two existing compositions:

- `modes.coi`: `openWorkbench`, with COI and its normal QuickJS runtime.
- `modes.nonCoi`: the SDK's shared-memory-free Workbench toolchain, default rewrite VM.

Browser-version companion: [browser support matrix](compat/browsers.md) (computed
floors + executed runs); this probe stays the verdict for the actual host.

```ts
import { checkSandboxSupport } from '@riftydev/workbench';

const report = await checkSandboxSupport({
  probeBaseUrl: '/rifty-assets/',
  persistence: 'preferred', // required | preferred | ephemeral
  nonCoiVmEngine: 'rewrite', // rewrite | quickjs
  wasm: false, // true when non-COI workloads also need WASM
  timeoutMs: 5000,
});

console.log(report.modes.coi.conclusion, report.modes.coi.unmet);
console.log(report.modes.nonCoi.conclusion, report.modes.nonCoi.limitations);
for (const check of report.checks) console.log(check.id, check.status, check.reason);
console.log(report.cleanup.status, report.cleanup.reason);
```

## Host assets

Copy these files from the installed `@riftydev/workbench/dist/assets/` directory
to a same-origin HTTP(S) directory, preserving filenames:

- `support-worker.js`
- `support-child.js`
- `support-module.js`
- `support-service-worker.js`

Serve JavaScript MIME types. `probeBaseUrl` names that directory and ends in `/`;
it accepts relative URLs or absolute same-origin URLs, without query/fragment.
The SW probe is inert: no fetch handler, `clients.claim()` or `skipWaiting()`.
Keep that file unchanged; never substitute the application's SW.
`probeBaseUrl` is required: omission rejects with `TypeError` naming the option
before any probe starts. No new dependency is needed if the host already imports
Workbench.

Bundle `@riftydev/*` at ES2022 or newer (the shipped floor, ADR-0469). Do not let esbuild lower
class fields below it: esbuild (0.21.5 and 0.28.0 measured) then moves `super()` into the
`get ["constructor"]()` of Node's `NodeError` (`node:events`, ADR-0580); the bundle builds, but
fails to parse when a page or worker loads it: `SyntaxError: 'super' keyword unexpected here` (in
Workbench: «TypeScript language-service child exited (code 1)»). Measured on `@riftydev/io`:

- Vite 5.4's dev pre-bundle target (`['es2020', 'edge88', 'firefox78', 'chrome87', 'safari14']`,
  through Vite's own esbuild 0.21.5), and bare `es2020`/`es2021` on either esbuild: that
  `SyntaxError` (main before ADR-0580: parses).
- The same Vite list or `safari14` through esbuild 0.28.0: the build itself fails, «Transforming
  destructuring to the configured target environment … is not supported yet» (56 errors; main
  before ADR-0580: 15 — that combination already failed).
- `chrome87`, `chrome90`, `safari16`, `chrome108`, `es2022`: parses.

With Vite set `optimizeDeps.esbuildOptions.target` to `'es2022'` (and `build.target` no lower).
Rows and reproduction:
`docs/backlog/runtime-js/reference/events-node-source/esbuild-constructor-getter/`.

## Reading the report

Checks are `passed`, `failed`, `incomplete` or `not-applicable`. Modes list their
`required` check IDs and conclude:

- `supported`: every required browser operation passed in this context.
- `unsupported`: at least one required operation failed; inspect its reason.
- `inconclusive`: no established required failure, but required evidence is missing.

An `inconclusive` mode means a probe deadline expired or a private probe name was
occupied. Inspect the unmet rows and retry; it is not a browser incompatibility
verdict. Individual `incomplete` rows also include unverified deployment control
and operations blocked by an already-failed prerequisite.

`reason` describes what was observed. Native exceptions retain name/message;
empty Worker errors retain an unknown cause. A Worker failure arriving after the
module Worker already loaded never retracts that row: the observations still
pending in that Worker stay `incomplete`, naming the failure.
Each mode's `unmet` and `limitations`
are readonly check-ID lists: resolve them through `checks` for status/reason/error,
without parsing text. `unmet` lists required observations that did not pass;
`limitations` lists optional failed/incomplete observations.
A positive mode result can coexist with an OPFS limitation under
`preferred`; `required` makes OPFS mandatory, `ephemeral` skips it. OPFS is tested
in a dedicated Worker using sync handles and replica write/read/delete operations,
not by looking for sync handles on Window.

Both compositions require cryptographic UUID generation. COI also requires
isolation, SAB/Atomics, a private Window Web Lock, nested module
Workers, JS eval, QuickJS WASM and SW registration. Non-COI has no COI/SAB gate,
uses rewrite by default, and reports SW/preview loss as optional limitations.
No-COI Node children (`child_process.spawn('node', [script])` / `fork`) require
a controlling rifty SW (`serviceWorkerUrl`, default `/sw.js`). They use separate
Workers, their own module loaders/globals, and the owner's live VFS; ephemeral
memory storage works too. `skipServiceWorker: true` preserves files, eval and
ordinary commands, but child creation throws
`NotImplementedError('child_process.spawn.service-worker')`. The SDK capability
report names that prerequisite. Child FS calls wait while the owner runs
synchronous guest code. Synchronous child-process APIs and `worker_threads`
retain their existing limits (ADR-0539).
Set `wasm: true` when non-COI programs need `node:sqlite`, WASI binaries or
`vmEngine: 'quickjs'`. For QuickJS, also match the selected engine with
`nonCoiVmEngine: 'quickjs'`; that option already makes WASM required even without
the `wasm` flag. JS eval remains required for the host CJS/REPL path under either VM.

SW API presence, private classic/module registration + activation, and actual
deployment control are separate observations. `deployment-control` remains
`incomplete` even when the disposable registration succeeds; `openWorkbench`
still proves its real controlling SW during opening. It stays an addressable
`checks` row rather than prose in `limits` so SW-skipping hosts filter it by ID
like any other observation (ADR-0438); no mode ever requires it.

### Compose host prerequisites

Host-owned prerequisites come from `checks`. For example, a non-COI host with
its own Web Lock must also require `page-locks`: the SDK composition itself does
not need it. A passed private lock probe proves the API operation, not that the
host's actual lease is free; acquire that lease when opening.

For an SDK host using `skipServiceWorker: true`, ignore the SW rows (including
`deployment-control`) when displaying its report. The probe still runs private
registrations; filtering does not disable them. A compact host gate can use:

```ts
const mode = report.modes.nonCoi;
const byId = new Map(report.checks.map((check) => [check.id, check]));
const unmet = mode.unmet.map((id) => byId.get(id)!);
const hostLock = byId.get('page-locks')!;
if (hostLock.status !== 'passed') unmet.push(hostLock);

const conclusion = unmet.some((check) => check.status === 'failed')
  ? 'unsupported'
  : unmet.length > 0 ? 'inconclusive' : mode.conclusion;
const limitations = mode.limitations
  .filter((id) => id !== 'service-worker-api' && id !== 'service-worker-module-registration')
  .map((id) => byId.get(id)!);
console.log(conclusion, unmet, limitations);
```

## CSP and evidence limits

Apply the CSP appropriate to your execution Workers to the probe Worker response
as well. The document must allow same-origin Worker/SW creation; Worker policy
must allow same-origin module imports and, for COI, nested Workers. The actual
runtime uses dynamic JavaScript evaluation (`unsafe-eval`); `wasm-unsafe-eval`
alone permits WASM but does not establish JS evaluation. WASM compilation is
tested separately. COI pages/Workers still need their normal COOP/COEP headers.

The report tests browser prerequisites with tiny assets, not every deployed
runtime file, header or configured URL. Different CSP on actual runtime assets,
network availability, SQLite's configured sync asset loading, package/runtime
bindings, future quota/durability and arbitrary npm program compatibility remain
unverified. It does not promise that another Workbench leaves the origin lease free.

Each call probes afresh. Probe work and cleanup each have the configured deadline;
timers can be delayed by suspended tabs. Only private Workers/ports/channels,
scratch data and SW scopes are removed. Native registration/file creation cannot
be canceled: late completion retains cleanup, and the returned immutable report
keeps `cleanup: incomplete` if removal was not observed before its deadline.
Terminating the probe Worker releases its OPFS sync access handle asynchronously,
so scratch removal waits that lock out within the same cleanup deadline. A lock
still held when that deadline expires reports `cleanup: incomplete` naming the
native error; an observed rejection reports `cleanup: failed` with its name and
message, and outranks deadline expiry.
Cleanup failure is explicit; callers should inspect it alongside mode conclusions.

SDK `checkCapabilities()` remains a pure synchronous presence report for its
current realm. Its `sufficient` means Worker + ServiceWorker globals are present;
it proves neither startup nor the Worker realm's storage permissions.
