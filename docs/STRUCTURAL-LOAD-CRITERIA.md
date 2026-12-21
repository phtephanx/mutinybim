# Structural Load Criteria

Structural Load Criteria records the project's gravity criteria by model level. Open the **Structural** ribbon tab and choose **Project settings → Load criteria…**. Saving uses the model's existing catalog and edit/undo path; there is one named `Project` record owned by the Structural add-on.

## Governing loading standard

The dialog and script read the existing model Code of Record. Structural looks for the generic determination slot `code_of_record.structural.asce7` (ASCE/SEI 7), and exposes its recorded instrument, edition, source reference, and adopted-as context. A draft is shown as unconfirmed; a missing or ambiguous record is shown as unconfigured or unresolved. The reader never infers ASCE 7 from the IBC, jurisdiction, level, or load criteria, and it does not copy the edition into the Structural Load Criteria catalog record.

Use Model Settings → Codes to record the ASCE 7 edition and its adoption source. The load criteria dialog reads that same record. Selecting a code does not generate load combinations or trigger calculations.

## Level classification

Each configured level must be explicitly classified as **Floor** or **Roof**. The level ID is the record key, so renaming or reordering a level does not move its criteria. When a level is removed, its old ID and values remain visible as orphaned criteria until an engineer removes them. A newly created level never inherits criteria from a matching name.

Modeled floor-deck, roof-deck, roof, and building-story data can be shown as evidence to help the engineer choose a classification. Evidence is only a suggestion: the dialog does not select or save a classification automatically, and a level name alone is never treated as evidence.

## Gravity fields

All values are nonnegative area loads in **psf**. Each may include a source or reference of up to 500 characters.

| Field | Floor | Roof |
| --- | :---: | :---: |
| Superimposed Dead Load | yes | yes |
| Floor Live Load | yes | — |
| Roof Live Load | — | yes |
| Snow Load | — | yes |
| Equipment Load Allowance | yes | yes |

Blank means **unset**. Entering `0` records an **explicit zero**. Values that are not applicable to the selected classification are retained if the classification changes and are not silently transferred to another level.

Self-weight is handled separately by the Structural model. Do not include member self-weight in superimposed dead load. This does not mean every possible element's self-weight is currently calculated. The equipment allowance is a project criterion; it does not replace actual hosted equipment weights.

## Script and MCP reads

Scripts and MCP agents use the existing script runner and `ctx.read` mechanism through `structural.loadCriteria(ctx, { levelId? })`. Declare `reads: { levels: true, kinds: ["service_catalog", "determination"] }` so the read can resolve stable level IDs, distinguish an absent record from data outside the script's read slice, and report the existing Code of Record without supplying a default. Include `slab` and `architecture.roof` in `kinds` to get classification evidence. Without both, suggestions remain unresolved. The method returns level names/elevations, explicit classification, model evidence, values with units and sources, unset versus set status, removed-level records, and the ASCE 7 record state.

The runnable read-only example is [`structural-load-criteria.ts`](../packages/bim-script/examples/structural-load-criteria.ts). The read reports `appliedToAnalysis: false`. Saving criteria does not assign loads to slabs, decks, beams, or load cases and does not change Structural gravity calculations.

## Explicit simple-beam calculation

For an explicitly requested check, `structural.simpleBeamFromCriteria(ctx, input)` reads one saved criterion for the modeled beam's level and calls the existing `struct.simple_beam` calculation. It supports one selected `superimposedDeadLoad`, `floorLiveLoad`, `roofLiveLoad`, or `snowLoad` value per call. `equipmentAllowance` is refused because an area allowance is not actual equipment weight. Floor live load requires a saved Floor classification; roof live load and snow require Roof. Roof live and snow are never combined.

The beam must be a supported straight, horizontal line with matching placement/partition level identity. The caller must explicitly provide a positive typed tributary width and confirm the simple-support idealization. The adapter converts the saved psf value to a uniform plf load and invokes only `struct.simple_beam`; it does not model a point load or automatically distribute area loads. E and I are caller-supplied as typed quantities and must be provided together. Without both, the existing calc returns reactions and moment only and the adapter marks deflection as not calculated. With them, the calc reports elastic deflection for its supported constant-EI idealization.

The calculation is user/agent initiated and read-only. It does not assign beam loads, combine criteria, apply LRFD/ASD factors, add structural self-weight, mutate the model, or automatically rerun when criteria change. The governing ASCE 7 record is returned as project context only; it does not select a code combination or change the calculation.

[`structural-load-criteria-simple-beam.ts`](../packages/bim-script/examples/structural-load-criteria-simple-beam.ts) exercises the workflow on the Showcase using a clearly labeled synthetic 40 psf L2 floor-live value, explicit 10 ft tributary width, and an explicit simply-supported assumption. It has no E/I and therefore demonstrates statics only. It is not an engineering design example or adopted project criterion.

## Not supported

The Lateral tab is a placeholder. Wind, seismic, other lateral criteria, load cases, load combinations, strength/serviceability design, automatic load assignment, automatic recalculation on criteria changes, automatic sizing, multiple loading zones, general frame analysis, and engineering approval workflows are outside this feature. Criteria are stored and readable, and one existing simple-beam statics/elastic-deflection calculation can be explicitly invoked under the limitations above.
