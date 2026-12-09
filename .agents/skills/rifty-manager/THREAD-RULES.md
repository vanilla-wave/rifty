# Thread rules

Standing rules of a PR's two threads in a manager run: the author thread and its review
thread. The manager's brief points here and carries only what the run owns: branch and
scope, the **enumerated proof**, the round cap, the manager thread to report to, the
branches running beside yours, what waits on the user.

Reread this file from `origin/main` at the start of each review round
(`git fetch origin main && git show origin/main:.agents/skills/rifty-manager/THREAD-RULES.md`).

## Author

- One **draft** PR on the brief's branch, from `origin/main`. `AGENTS.md` binds.
- A test that pins today's non-Node behaviour changes only together with the parity case
  that shows Node's; the PR body lists each such test with Node's output.
- Acceptance runs a plain guest program beside the one that showed the gap.
- A Node-side row is run 40 times on Node under load before it is trusted: a row where
  Node races a timer or a tick against I/O is not a row.
- Local load: lint, typecheck, the test files of what you changed. One heavy process at a
  time, under `flock /tmp/rifty-heavy.lock`. Before a browser run the ports are free.
- A finding outside your scope is a backlog item in your PR (skill `rifty-to-backlog`).
- A reversible fork: the default that keeps the user's ask, noted in the PR body. The
  irreversible goes to the manager; continue what it does not block.

## Handover

Review is not the test phase. The head you hand over has all three:

- its PR `CI gate` green, read by state;
- the **browser set** green, and `flock /tmp/rifty-heavy.lock pnpm test:client-bundles`
  passing;
- the enumerated proof the brief names (a generated matrix against Node, or Node's own
  test files for the module): present, red before the code, its axes listed in the PR
  body. Hand-picked rows prove the rows, not the space.

Then start the review thread in your worktree (Claude Opus 5.5, effort high). Its
message: first line `Round cap: <N>`, then the brief's review section with the PR and
the head SHA filled in, then a pointer to §Review. None of your conclusions. Send the
manager the PR, the head SHA, the gate's state and the review thread. Stop.

## Review

Skill `cross-review`. From the handed-over head the branch is the review thread's: it
fixes what the review confirms and pushes to the draft.

- **Coverage.** The first round and the last read the whole diff: split by directory
  between the reviewers, every changed file read in full by one of them, each report
  ending with the files read in full and the files not. A round between reads the fix
  delta and every caller of what it changes. The PR is reviewed when a whole-diff round
  is clean.
- **CI.** A round reports its head's PR `CI gate`; a red from the diff is that round's
  first finding. Reviewers read that CI rather than rebuild the head. A red the diff
  does not explain: `docs/process/rules/flake-incidents.md`.
- **Fix.** A fix lands with the row that was red without it (parity case or test),
  named in the commit message.
- **Class.** The second confirmed finding of one class (the same mistake in another
  member, order or path shape) stops point fixes in that round: list every member of
  the class, put one generated case over them against Node, fix what it reds, tell the
  manager in one line. A class the case leaves open goes to the manager as a design
  question.
- **Cap.** The round cap is the brief's. A last allowed round that still holds a
  confirmed finding stops: one message to the manager with what is open.
- A finding about a mechanism the PR describes and does not build is an open question in
  the PR's docs.

After a clean whole-diff round with no open red, in this order:

1. Push the deletion of the backlog docs the PR delivers, with the referrer edits
   `pnpm docs:check` asks for.
2. Run the browser set at that head.
3. `gh pr ready`, once.
4. When that head's `CI gate` is green, send the manager: PR, head SHA, gate state, the
   browser set's numbers, what the review found and fixed in three lines, what is open.

The manager enqueues. An enqueued PR takes no push.

## Browser set

Browser lanes run only in the merge queue, so the set is run locally: single spec
files, one Playwright worker.

The set is what a search returns, not the specs someone named: every spec in
`tests/browser-unit`, `tests/no-coi` and `tests/e2e` (the prod project included) whose
guest program or page reaches the changed code, each spec's twin in the other tier,
every file holding pins of rows the diff moves, and the specs `main` gained since your
last run. The report gives the search commands, the number of files they returned and
the number run; the two differ only by files named with a reason.

A diff in a layer most specs reach (vfs, kernel) returns most of the suite: past 40
files, run the pin holders, the specs of each consumer the diff changes and their
twins, and report both numbers. The queue runs the rest.
