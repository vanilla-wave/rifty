# tools/ci — throughput report

Acceptance carrier of `docs/backlog/epics/ci-throughput-5x` (map unit 8): goal I1–I5 over a
window of GitHub Actions data, by the goal's measurement comment.

```sh
GITHUB_API_URL=<REST API root> GITHUB_REPOSITORY=<owner>/<repo> GH_TOKEN=$(gh auth token) \
  pnpm ci:report [--from 2026-11-24T20:34:00Z] [--to 2026-12-04T19:30:00Z] [--days 14] [--slots 20]
```

Default window: the 14 whole UTC days before today. Exit 0 = I1–I5 green, 1 = an invariant red
or not computable, 2 = incomplete data (no verdict).

- Reproducible: every response lands in `--cache` (default `node_modules/.cache/ci-throughput`);
  the report prints the snapshot's fingerprint, and the same snapshot gives the same report.
  `--refresh` re-reads the API. Re-run attempts that started after `--to` are ignored.
- Loud: a page short of `total_count`, a run whose jobs are gone, a job of the gating workflow
  with no lane rule (`src/lanes.mjs` `GATING_LANES`), an in-progress run → exit 2; a rate limit
  waits (`retry-after` / reset) up to `--max-wait`, then exit 2. Never a shorter list.
- Rules are code: lanes and failing test ids (`src/lanes.mjs`), non-PR reds (`src/invariants.mjs`
  `classifyReds`), I5 signals (`src/audit.mjs`). Each invariant prints its method's caveats.

Not yet: I2's first clause (in-job re-execution step, a `ci.yml` change), the saturation probe
measuring S, I5's widened-outcome-list rule (I5 cannot read green until it lands).
