# Unit 8b's mutation table

`mutants.json` is the table of contract item 14 (`../../stream-core-consumer-guard-rows.md`): every swap of
today's product code as data (`file`, `find`, `replace`), and every run — host, mutants, programs, and the
keys of `rowsOf` that went red. `run.mjs` applies, runs and restores. Use a worktree of its own (the swapped
product files must be clean), with `pnpm install --frozen-lockfile` done:

```sh
node docs/backlog/runtime-js/reference/stream-core-consumer-guard-rows/run.mjs check      # the swaps still apply
node docs/backlog/runtime-js/reference/stream-core-consumer-guard-rows/run.mjs list workbench
node docs/backlog/runtime-js/reference/stream-core-consumer-guard-rows/run.mjs run 106    # one run of the table
node docs/backlog/runtime-js/reference/stream-core-consumer-guard-rows/run.mjs table
```

`run` exits 0 when each program's test failed and named at least one recorded key (or, for a run recorded
as `runFails`, left no outcome). It restores the files on failure, time-out and interruption, stops only the
processes it started, and gives each browser run its own free ports. In-process runs need the parity case
runner only; isolate runs build the guest.

Not in the table: pairs whose mutant cannot change that program's outcome on that host. They are named in
PR #496's body.
