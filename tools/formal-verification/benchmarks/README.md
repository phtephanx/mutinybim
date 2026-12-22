# Opt-in benchmark verification pilots

These are checks of saved model state and exported fixtures, not a proof of an
agent, a building, or the whole thermal compiler. Nothing is added to CI, no
model provider is called, and no existing benchmark answers or gates change.
Run the commands below from the repository root with its locked dependencies.

## MutinyBench outcome oracle (formal backlog #109)

```bash
node --import tsx tools/mutinybench/cli.ts --agent reference --only CK-01,SH-04 --jobs 1 --time-limit 120 --out .mutinybench/formal-outcomes --run-id reference
node --import tsx tools/mutinybench/cli.ts --agent noop --only CK-01,SH-04 --jobs 1 --time-limit 120 --out .mutinybench/formal-outcomes --run-id noop
node --import tsx tools/mutinybench/cli.ts --agent echo --only CK-01,SH-04 --jobs 1 --time-limit 120 --out .mutinybench/formal-outcomes --run-id echo
node --import tsx tools/formal-verification/benchmarks/mutinybench-outcomes.mts .mutinybench/formal-outcomes
```

Use a new output directory when changing source revisions or the request set.
The checker verifies the manifests and the starting models match across all
three arms. The reference scripts actually apply edits through the loopback
tool server. Available diagnostics must agree with the controls, but the
independent oracle reads full saved snapshots and does not grade the order of
calls or the reply. CK-01 checks the new receptacle's placement and both sides
of its circuit membership. SH-04 checks the two authored edits and each
original addressed markup. Both check that all unrelated records, settings
and connections survive. A changed snapshot on its own earns nothing.

Both reference outcomes passed on `8af2972e`, four unchanged live controls
failed, and six incorrect end states made from the saved reference snapshots
failed their targeted assertions. The incorrect states are in-memory
counterfactuals, not additional agent rollouts. The MutinyBench diagnostics
leave four assertions unchecked per reference case. This does not resolve
them or cover the rest of the request bank.

## Station 9 translation fixture (formal backlog #108 and scoped #83)

```bash
node --import tsx --test tools/formal-verification/benchmarks/station9-translation.test.mts
```

The production thermal compiler emits epJSON for the existing public,
checksum-pinned export. The check independently measures each of the five
door rectangles from emitted coordinates and verifies its parent plane and
bounds. Expected width and height come from the cited printed schedule values
already in `answers.json`. The fixture does not use the engine-derived gross
wall area as an independent expected value. Controls change a width, move an
intact door off its wall plane, or attach it to the wrong real wall.

On the same fixture, each source space has a covered zone, every emitted
interzone `Surface` reference reciprocates across two different zones. On this
fixture each `Adiabatic` surface has a matching unmatched-surface disclosure,
and the check fails if a known disclosure is deleted. This is a graph check.
Paired polygons can be offset, and the check does not establish coincident
faces, complete fallback reporting on arbitrary buildings, or the correctness
of a finished EnergyPlus simulation.

On `8af2972e` this measured 91.036445 m² of door aperture, 55 covered zones,
91 reciprocal pairs and 82 disclosed fallbacks. Separately, the main Station
9 fast command reported two `XPASS` results, for bay doors reaching the
envelope and net wall area. This pilot leaves that answer-key decision and the
existing gate unchanged.

```bash
npx tsc -p tools/formal-verification/benchmarks/tsconfig.json
```
