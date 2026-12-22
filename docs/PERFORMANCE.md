# Performance

MutinyBIM is built for 250,000- and 1,000,000-element models with many people
editing at once. Performance is checked like correctness: by measured budgets
that block a change.

## The budgets

`docs/perf/mutinybim-budgets.json` holds one row per measured operation: its
unit, scope (in-process, browser, server), cache state, and a p50 and p95
budget. It also holds **invariants**, exact limits that prove selective loading
and incremental updates (for example, how many elements one edit rewrites).

Budgets are set from measurements and only ever tightened. **Never raise a
budget to get a green build.** If your change is slower, fix the hot path; if
that is not possible, say why in the pull request and let a maintainer decide.

## Running it

```bash
npm run perf:bim:ci                 # the gate: 250k synthetic building and the suites CI runs, 3 runs each
MUTINYBIM_PERF_BUDGETS=relative npm run perf:bim:ci -- --quick   # the gate as pull requests run it
npm run perf:bim -- --suites=parts  # one suite, day to day
npm run perf:suites                 # the perf tests that build a full-size model, one per process
npm run perf:suites -- --only=k9,o8 # some of them
```

`perf:bim` writes `results.json` and `report.md` under `.perf-results/`. The
report lists every row with its budget, verdict and the counts that prove the
work was incremental.

Close other heavy programs first; a busy machine is marked "noisy" in the
report. A 250k run needs about 4 GB of free memory.

## Absolute and relative budgets

A timing means something only on known hardware.

- **Absolute** (the default): every timing must meet its budget, at
  `ci.budgetFactor` times the budget in CI. Use this on the reference laptop
  class or a calibrated runner.
- **Relative** (`MUTINYBIM_PERF_BUDGETS=relative`): for shared runners whose
  speed varies. Invariants, sizes (MB, KB), counts and same-run ratios ("the
  incremental path is faster than the full one") still block. Timings are
  measured and reported against their budgets, and do not block.

## In CI

The **Perf gate** workflow (`.github/workflows/perf-gate.yml`) runs on every
pull request and push to `main`. On a pull request that touches none of
`packages/bim-kernel`, `packages/bim-sync`, `packages/bim-viewer*`,
`packages/bim-editor`, `services/bim-authority` or the gate itself, it reports
success without measuring, so it can be a required check.

- With the repository variable `PERF_RUNNER` set to a calibrated runner label,
  pushes and pull requests from this repository's branches run there with
  absolute budgets.
- Without it, and always for pull requests from forks, the gate runs on GitHub's
  own machines with relative budgets: ARM (`ubuntu-26.04-arm`) for pull requests
  and the merge queue, x64 (`ubuntu-latest`) for `main`.

The full run takes each `perf:bim` suite three times in fresh processes, because
one process's timings vary. With relative budgets those timings don't block, so
pull requests and the merge queue take a quick run (`--quick`): each suite once,
two at a time. The suites that measure sizes still run three times, because sizes
block and vary a little. The invariants are counts, not timings, so one round
almost always gives the same answer as three. A failure that comes and goes gets
fewer chances to show, and the full run on `main` still gives it three.
Timings read a little slower in a quick run (about 4% on ARM). For steadier ones,
use a run on `main`. Absolute budgets block on timings, so they always take the
full run. The perf suites compare timings within a run, so they always run one at
a time.

A check that goes missing fails the gate, so renaming or dropping one can't turn
it off quietly. Every invariant needs a value, every size and same-run ratio
needs all its rounds, and every perf suite must run all its tests. What may stay
blank gives its reason in the report: a suite left out with `--suites`, a larger
tier (`minTier`), a fixture or baseline this machine doesn't have, or a
`notMeasuredHere` in the budgets file for an invariant no suite reports. When you
add an invariant, report it from a suite in `CI_SUITES` and add its name to
`SUITE_OF` in `lib.ts`. Timings are not covered: a missing one shows as NOT-RUN.

The run summary shows the gate's full report; the results are uploaded as the
`perf-gate-results` artifact.

## Branch and pull request review

The hosted app's review flows have their own benchmark. It builds a synthetic
project (the Showcase with extra parts, branches with their own revisions and
pull requests in every state), serves it with the real app and measures each
flow: server CPU, the longest time the server answered nobody, and bytes.

```sh
node --import tsx scripts/perf/branch-review/server-flows.ts <folder> \
  '[{"pulls":5},{"pulls":20},{"pulls":80}]' 3
```

Each entry changes only what it names (`pulls`, `branches`, `revisions`,
`parts`, `sheets`, `edits`); the last number is how often to repeat it. Timings
are not a gate. The tests count the work instead: how often checks run, how many
records an index moves.
