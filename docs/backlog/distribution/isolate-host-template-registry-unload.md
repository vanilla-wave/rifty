---
area: distribution
status: draft
title: A registered template is never released — by the process or by a worker that has run over it
created: 2026-12-01
why: `registerTemplate` keeps every distinct template for the process's life and a worker keeps every pack it was sent for its own, so a service that rebuilds its template holds each old one (the four libraries: ~84 MiB of pack per copy, in the process and in each worker that ran it).
sources: [docs/adr/distribution/0568-run-guest-files-in-a-live-sandbox-whose-state-is-filesystem-bytes-held-by-the-consumer.md, docs/adr/distribution/0572-run-a-sandbox-over-an-immutable-template-layer-kept-out-of-the-sandbox-s-state.md, packages/isolate-host/README.md]
code: [packages/isolate-host/src/template.ts, packages/isolate-host/src/pool.ts, packages/isolate-host/src/child/main.ts]
---

## Context

Declared, not a defect: ADR-0568 Corrections 2026-11-25 («no unregister: a consumer rotating templates holds one encoded state per registration — trigger to add a release: a consumer
registering more than one template per process lifetime»), README §Sandbox template («A registered template is kept for the process's life»). With the template layer (PR #517) what is held is the
pack and its index once in the process (`registered`, `byArtifact`) and the pack once in each worker that ran a sandbox over it (`templates` in the worker, H of the README bound): H grows with
each template a worker has seen, and leaves only when the worker ends. Was the agent-owned «also open with the layer» of the deleted item `isolate-host-sandbox-template-layer`; it had no item of its own.

Not measured: a process with many templates; the index's own size in the process; how long a worker that saw several lives.

## Question

When and how a template is let go, in the process (sandboxes over it may be live) and in a worker (its isolates may be running over it). Owner: distribution (isolate host).
Trigger: a consumer registering more than one template per process lifetime (ADR-0568's).

## Challenge

challenge: 2026-12-01 — final written-result check by a fresh reader: one correction (template, not artifact), folded
