# Review civil site constraints

Run `npm run example -- civil-site-constraints` for a synthetic site. It uses
the same script API and add-on reads available against an open project. The
example authors the model, then checks it against its own example criteria.
The Showcase C-101 sheet shows the result of a small actual check.

For a separate review, include the site and exact source element IDs in
`reads.ids` or name their kinds in `reads.kinds`. Call
`civil.siteEvidencePins(ctx, ids)` to capture a pin for each record
(`null` if it is not in the slice). Keep those pins with the reviewed
criteria. To review the same evidence later, pass those saved pins to
`civil.siteConstraints(ctx, { site, datum, rules })`; do not recapture pins
that are meant to represent the earlier review. The criterion's `basis`
should name the decision or source and its revision.

| Rule | What is compared |
| --- | --- |
| `elevation` | Native TIN at a supplied model X/Y and the named site's exact vertical transform. Compare the resulting shared elevation to a typed length interval. |
| `parcel_footprint` | A simple outlined zone footprint against an explicit parcel outline. Edges through concave notches count, even when their ends are inside. |
| `phase_footprint` | An outlined zone within both the parcel and a distinct limit of disturbance. Both the limit and the footprint must belong to the exact named construction stage. |
| `access_grade` | Worst absolute longitudinal grade of an authored open access feature line, plus its explicitly authored cross-slope. Does not check width or certify vehicle or accessible travel. |
| `drainage_grade` | Least downhill grade of an open swale or gutter, in the authored direction. Does not check runoff, hydraulic capacity or an outlet. |
| `sampled_utility_cover` | Smallest sampled cover over a pinned site utility pipe in the pinned terrain, host level and matching system. Uses the cataloged outside diameter or the pipe's authored override. Supply a typed sampling step. Terrain gaps at a sample stay unresolved. This is not a continuous clearance check. |
| `external_evidence` | A named outstanding review, such as foundation ground and reactions, roof loading and clearances, or utility-owner approval. A reference records the question, not a verified approval. |

The result separates `meets`, `does_not_meet`, and `unresolved` for each
criterion. A result only asserts what was compared against the stated limits.
Missing, moved, or unrecognized evidence does not pass. The report's checksum
covers the exact rule values, referenced pins, starting model revision and
measurements. A preview may also pin changes staged within that script. To
review the saved state, run the read in a separate script after applying any
authoring edits. The checksum is not a signature, and the read does not change
the model.

## Before relying on an imported elevation grid

Keep the original grid and its source information with the review. Untagged
imports can reduce each axis independently: the Civil import and script kit
default to 24 samples per axis; the editor's site-context command uses
20 for untagged input. Untagged imports are capped at 64 per axis. Reduced grids take the nearest source height
but place it at the evenly spaced target coordinate. A point count tells
you how many points were emitted, not their source spacing or coverage.

The [synthetic regression](../packages/bim-pack-civil/__tests__/site-dem-sampling.test.ts)
uses a 25 × 3 grid
with a 4 m ridge at source column 12. At the same model XY, the default
24-column TIN gives 3 m; setting `maxGridDim: 25` gives 7 m.
The corners agree in both. A tagged complete grid keeps all its samples
within the 64 × 64 input limit and retains the supplied source notice.
Run the comparison with:

```sh
npx jest --runInBand packages/bim-pack-civil/__tests__/site-dem-sampling.test.ts
```

Missing values are not zero. A tagged grid with a missing elevation is
refused before triangulation. The legacy untagged path skips selected
missing posts and can form triangles across them; a height inside that
TIN does not establish source coverage. Do not use that interpolation
as evidence of a drainage route, design grade, or a surveyed elevation.
