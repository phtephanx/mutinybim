# Example scripts: start here

Copy, adapt and run an example. Each script imports only
`@permitzip/bim-script`. Scripts that edit a model produce one preview to
check and apply (`bim_run_script` → check → `bim_apply_output`).

| Example | What it builds |
| --- | --- |
| [`passage-widths.ts`](passage-widths.ts) | Compare a modeled corridor section and a door opening, or read the print room on Showcase A-103. |
| [`inspect-decision.ts`](inspect-decision.ts) | Uses the Showcase Receiving Hall to record four ordered clash decisions and camera paths across three edits, then reports whether the checked route is clear. |
| [`structural-member-settings.ts`](structural-member-settings.ts) | Sets explicit type-level structural design settings and one member override through the existing script command; illustrative values only, no calculation. |
| [`code-of-record-edition.ts`](code-of-record-edition.ts) | Records the electrical code of record as NFPA 70 (NEC) 2023, in the words the Codes of Record form saves, and runs a feeder calculation that resolves NEC 2023 from it. A recorded UPC has no tables, so the plumbing calculation stops and says why. |
| [`structural-code-of-record.ts`](structural-code-of-record.ts) | Reads the separately recorded IBC, ASCE 7, AISC 360 and ACI 318 editions and source references from Showcase; unresolved slots stay unresolved. |
| [`structural-load-criteria.ts`](structural-load-criteria.ts) | Reads saved project-level Structural gravity criteria by level ID, including floor/roof evidence, sources, unset-versus-zero values, and the not-applied status. Run with `npm run example -- structural-load-criteria --showcase`. |
| [`structural-load-criteria-simple-beam.ts`](structural-load-criteria-simple-beam.ts) | After an explicit request, uses one synthetic saved floor-live criterion and a stated tributary width with the existing `struct.simple_beam` calculation; no model loads or combinations are assigned. Run with `npm run example -- structural-load-criteria-simple-beam --showcase`. |
| [`script-parameters.ts`](script-parameters.ts) | Typed parameters: a text, a quantity and a choice, each with a type and a label, read as `run(ctx, values)` (`ctx` has no `params`). Adds one level from the values with the Storybook note a strict-provenance model asks for. `bim_check_output` checks the parameters before a run, in the run's own words. |
| [`opening-effective-sill.ts`](opening-effective-sill.ts) | Fits two windows with no instance sill override, then shows how to reproduce a head-over-wall refusal. |
| [`storefront-door.ts`](storefront-door.ts) | A storefront wall that frames the double door and window hosted in it. |
| [`inverse-trig-part-formulas.ts`](inverse-trig-part-formulas.ts) | Two formula-driven angle markers share y = 1 and the same asin/acos inputs; x = 1 and x = -1 show both atan2 quadrants. Their schedule reads evaluated atan2, asin, acos and atan parameters. |
| [`issue-variants.ts`](issue-variants.ts) | Drafts a source floor plan and two explicit review selections. The script previews content without printing or issuing. |
| [`ifc-layers.ts`](ifc-layers.ts) | Reads the material layers imported walls and slabs kept from their IFC file with `building.layers`, exterior (or top) layer first, with each material's colour, the face a wall's first layer is on and whether the layers add up to its thickness. Run it with `--showcase`; Showcase sheet G-917 shows the same. |
| [`wall-layer-joints.ts`](wall-layer-joints.ts) | A cavity wall corner with a window, its layers drawn as thin lines in a fine-detail 1:20 plan and wall section. Shows `exteriorSide`, which says which face the first layer is on. Showcase sheet G-917 shows the same. |
| [`envelope-code-check-1a.ts`](envelope-code-check-1a.ts) | One climate zone 1A multifamily unit checked against IECC 2021 C402 (Group R): layer-set walls and roof, windows, and the window-to-wall ratio, each beside its ASHRAE 90.1 limit. |
| [`winter-heating-duty.ts`](winter-heating-duty.ts) | Calculate room heat loss and corresponding heat pump real power with synthetic equipment data. |
| [`small-office.ts`](small-office.ts) | Two floors of a 40 x 30 ft office. Exterior and interior walls, doors and windows, and rooms found from the walls around them (open office, conference room, office), each with a 9 ft ceiling. A plan of each floor on its own sheet, and a report of the level and room ids it made. |
| [`rooftop-unit.ts`](rooftop-unit.ts) | A 10 ton rooftop unit. The script sizes the supply and return ducts from the airflow, builds the unit's part type with openings that size, places it on the roof and routes its ducts down into two rooms. Then it tags the ducts on a plan and puts an equipment schedule on a sheet. |
| [`signed-drain-fall.ts`](signed-drain-fall.ts) | Check signed downstream pipe fall against a design and check that design against a separate minimum. |
| [`plumbing-riser.ts`](plumbing-riser.ts) | Toilet rooms on two floors. The script counts their fixture units and sizes the branches, the stack and the building drain with the plumbing code's tables. It draws them sloped 1/4 in per ft, connects every fixture, works out the water demand, and tags the drain with its size, slope and fixture units. |
| [`discipline-plan-labels.ts`](discipline-plan-labels.ts) | An electrical room under steel beams with a panel on its wall. `documents.autoTag` keeps the panel's tag off its NEC 110.26 working space name (and every other word the plan prints), moving off on its leader. The mechanical and power plans draw the beams without their sizes; the framing plan prints them (`showReferenceDisciplines` or a category override asks for them on a discipline plan). |
| [`precast-framing-tags.ts`](precast-framing-tags.ts) | One bay of a precast parking deck: columns, inverted-tee girders and double tees whose flange and two stems share a piece mark. One `documents.autoTag` call tags every column, girder and double tee on the framing plan with its piece mark; `dedupeBy: "mark"` prints one tag per piece and the girder tags sit at midspan. |
| [`electrical-room.ts`](electrical-room.ts) | A one-bedroom unit. Walls, rooms and a panel. Receptacles placed by the code's wall spacing (NEC 210.52), each room on its own circuit, and the panel schedule on a sheet with the code's demand factors. |
| [`duct-riser-opposed-branches.ts`](duct-riser-opposed-branches.ts) | An 8 x 8 exhaust riser in a shaft. Two unit bath exhaust branches leave its north and south faces at the same 8'-6" height, and a third leaves its east face there: the branch spacing applies only between takeoffs on the same face, or where takeoffs on neighbouring faces would meet at the corner. Opposed side takeoffs on a level main are accepted with a `duct-opposed-takeoffs` warning. |
| [`demand-profile.ts`](demand-profile.ts) | One panel's load worked three ways. The code's standard method, a project profile derived from it with one line changed and the reason printed on that line, and a whole project profile with a formula rule that reads the floor area. Nothing is saved. |
| [`duct-bank.ts`](duct-bank.ts) | A buried 2 x 3 duct bank of 4 in. PVC with each way bent at its minimum radius (NEC Chapter 9 Table 2), a 90° stub-up into the building, and a 3/4 in. EMT run with one-shot bends and a 30° kick. A site power plan on sheet E-102. |
| [`fuel-gas-hybrid-pressure.ts`](fuel-gas-hybrid-pressure.ts) | Commercial kitchen and mechanical room supplied at 2 psi natural gas through an inline line regulator to 7 in. w.c. appliances, with shutoff, drip leg, combustion vent, IFGC 2021 sizing, gas plan, riser diagram, and schedules on sheet P-401. |
| [`domestic-water-recirc-pressure-loss.ts`](domestic-water-recirc-pressure-loss.ts) | Commercial domestic water service with hydrant flow test curve, RPZ backflow preventer, water heater, expansion tank, DHWR recirculation loop with balancing/check valves, IECC pipe insulation schedule, IPC sizing & pressure-loss report, and riser on sheet P-201. |
| [`indirect-waste-review.ts`](indirect-waste-review.ts) | Measure the indirect waste or condensate gap above a selected receptor, flag an offset discharge and identify missing dimensions with `plumbing.reviewIndirectWaste`. |
| [`commercial-kitchen-dwv-grease.ts`](commercial-kitchen-dwv-grease.ts) | Commercial kitchen and restroom core with segregated sanitary waste, dedicated grease waste through a grease interceptor, separate indirect/clear-water waste, named soil stack, IPC 708 cleanouts, under-slab DWV plan, and riser on sheet P-101. |
| [`aav-trap-arm.ts`](aav-trap-arm.ts) | An island sink vented by an air admittance valve. A vent riser branches off the top of the sanitary trap arm and ends on the valve, so the valve has no open inlet and vent sizing reads the 2 DFU it vents. |
| [`riser-trap-arm.ts`](riser-trap-arm.ts) | A wall lavatory's 1¼ in. trap arm off a vertical 2 in. riser, given no height: it takes the waste's height and falls 1/4 in. per ft to the sanitary tee on the riser. |
| [`plumbing-venting-check.ts`](plumbing-venting-check.ts) | A lavatory with a dry vent, a water closet and a floor drain on a wet-vented 3 in. branch. The script lists the plumbing venting rules with `checks.rules`, runs only those with `onlyRules`, and reports what they find: trap to vent distance (IPC Table 909.1), wet vent order and connections (912), dry vent rise (905), air admittance valves (918) and vent headers (904.5). Set the floor drain past 8 ft from the branch to see `trap-arm-length` report it. |
| [`cleanout-equivalents.ts`](cleanout-equivalents.ts) | A water closet, a hand sink and a floor drain on a 4 in. PVC building drain to a sewer manhole. `plumbing.proposeCleanouts` proposes exactly what `cleanout-required-missing` flags: the floor drain's turn and the sewer junction (VPC/IPC 708.1.4, 708.1.3). The closet's integral trap and the sink's removable P-trap are cleanout equivalents for the turns below them (708.1.6, 708.1.5 Exception 1). Each cleanout is PVC like its drain, with 18 in. clear in front of its plug (708.1.10). Showcase sheet P-112 shows the same. |
| [`wall-junctions.ts`](wall-junctions.ts) | Checks an uncovered span in plan and a 150 mm wall-top gap under a gable ridge with `checks.clashReport({ types: ["junctions"] })`, then verifies both repairs. |
| [`column-head-contact.ts`](column-head-contact.ts) | Finds a gap and an overlap at opposite edges of a post under a sloping roof. Showcase sheet S-301 names a flush column head. |
| [`terrain-wall-contact.ts`](terrain-wall-contact.ts) | Finds a gap at the wall face and a dip below a sloping design line on two marked stretches. For a passing example, see the north lawn wall on [Showcase sheet C-101](../../../docs/guide/images/showcase-terrain-wall.png). |
| [`wall-end-attachments.ts`](wall-end-attachments.ts) | Checks an intended tee after its receiving wall becomes thinner. Clears the attachment when the gap is intentional. |
| [`wall-floor-junctions.ts`](wall-floor-junctions.ts) | Checks a wall whose base could not follow its named slab after the slab was raised. Restores the wall's intended height with its 40 mm offset preserved. |
| [`wall-top-slab-clearance.ts`](wall-top-slab-clearance.ts) | Lowers the slab over a wall, measures the wall top against the underside, then restores the designed 20 mm clearance. For a flush attachment, see the core wall at grid 2 on [Showcase sheet A-201](../../../docs/guide/images/showcase-wall-top-slab.png). |
| [`shell-crossings.ts`](shell-crossings.ts) | Draws a room under a shed roof with a flat ceiling that comes out of the roof's low side and a truss (a part classed as structure) that runs out past the brick. The hard clash check reports both; ending the ceiling at the slope and moving the truss inside clears them. |
| [`wall-top-structure-gap.ts`](wall-top-structure-gap.ts) | Ties three partitions to Level 2, 10 in. under it. Reports the 2 in. slot under an 8 in. slab and the 10 in. slot under a flat roof (`wall-top-structure-gap`), leaves the one under a double tee alone, then attaches both tops to the structure above. For the same check on six partitions, see Showcase sheet A-202. |
| [`floor-finish-guard.ts`](floor-finish-guard.ts) | Proposes a confirmed zone for the limestone pavers on Showcase A-101. Run with `--showcase`. |
| [`floor-finish-coverage.ts`](floor-finish-coverage.ts) | Run `npm run example -- floor-finish-coverage --showcase` to check the saved limestone pavers on A-101. Reports a 100 mm strip missing along 3 m (0.30 m²) and the effect of excluding that border. Makes no edits. |
| [`ifc-kept.ts`](ifc-kept.ts) | Run `npm run example -- ifc-kept --showcase` to read the partition on G-912 that came in from an IFC file: every property and quantity set it kept (a list, a range, a choice, a table, a group, its base quantities and its type's sets), one value by set and name, and whether its quantities still describe it. Makes no edits. |
| [`ifc-holes.ts`](ifc-holes.ts) | Run `npm run example -- ifc-holes --showcase` to list the holes the imported wall and slab on G-914 came in with: the wall's own openings with their file GlobalIds, and the slab's holes. Makes no edits. |
| [`precast-bearing-check.ts`](precast-bearing-check.ts) | Builds a precast bay (inverted-tee girders on columns, double tees on their ledges, a topping) and checks structure against structure with `checks.clashReport({ types: ["structure"] })`: a 1 in. tee seat and a beam through a column are reported, then fixed. For the passing bay, see Showcase sheet S-601. |
| [`steel-connectivity-check.ts`](steel-connectivity-check.ts) | Checks a conceptual steel bay on its analytical centerlines: beams stopped short for their connections are clean, a filler 9 in. short of its girder is reported under `struct.steel_connectivity` (never as a short precast seat), then fixed. |
| [`timber-post-and-beam-stages.ts`](timber-post-and-beam-stages.ts) | Builds a small two-storey timber frame in four construction stages and lists what each upper post stands on: four on posts, one on a beam, which `struct.column_on_beam` names in a warning. Its beams also report short seats under `struct.bearing_length`, a precast concrete rule that does not check timber. For a frame like it, see Showcase sheet S-508. |
| [`wall-symbol-under-run.ts`](wall-symbol-under-run.ts) | Compare the wall symbol for R-01 in two floor plans with and without a duct overhead. Use `--showcase`. |
| [`duct-through-wall-opening.ts`](duct-through-wall-opening.ts) | A round outside-air duct ending in a round wall opening and a rectangular exhaust duct through a louver opening, both listed as penetrations to sleeve and seal, not hard clashes. A duct at an opening too small for it is still a hard clash, and the message says so. |
| [`wall-recess.ts`](wall-recess.ts) | Place a flush outlet with a one-sided wall pocket and check the back box against the declared dimensions. |
| [`window-trim-on-wall-face.ts`](window-trim-on-wall-face.ts) | A stone surround on a facade's outside face and an install kit in the window's rough opening, both mounted with `onWall`: neither is outside the building or a clash. A kit 100 mm too wide for its window is still a hard clash, and a bench in mid-air outside is still outside the building. See Showcase sheet A-1101. |
| [`clashes-near-ids.ts`](clashes-near-ids.ts) | Checks two new pipes by id with `checks.clashes({ ids })` at the default scope. Finds the crossing at one of them and leaves out an unrelated crossing that lies between them. |
| [`stair-arrival.ts`](stair-arrival.ts) | Binds a stair to its upper slab, opens a 500 mm gap and restores the original opening. Compares `checks.stairArrival` with the junction findings at each step. See Showcase sheet A-102 for the U-stair arrival. |
| [`stair-move.ts`](stair-move.ts) | Moves a stair and a railing drawn through several points with `set_element_placement`, then reads back the same ids, width, risers, group and phase. A move stays on the element's own level. |
| [`precast-parking-bay.ts`](precast-parking-bay.ts) | One bay of a precast parking structure: precast columns on pad footings, an L-beam and an inverted-tee girder, three 12DT30 double tees spanning 60 ft on their ledges, and spandrels, each drawn with its real cross-section. Reports concrete cubic yards and tons by member class and prices them with a synthetic private book. |
| [`beam-steel-deflection.ts`](beam-steel-deflection.ts) | Runs `struct.simple_beam` with an explicit `struct.steel_sections` lookup-table payload. The single W-shaped row is fabricated and only exercises the success path; it is not AISC data or for engineering use. |
| [`secondary-beam-girder-load-path.ts`](secondary-beam-girder-load-path.ts) | Builds an office deck on two secondary beams, explicitly names their girder supports, and reads transferred reactions and footing totals through `struct.gravity_load_path`. Results are unfactored simple-span gravity loads, not a design check. |
| [`beam-concrete-volume.ts`](beam-concrete-volume.ts) | Cast-in-place beams, an inverted tee drawn as a plain beam that names its section, and an unsized beam, then a beam concrete schedule (`qto.volume` in cubic yards with a total) read back with `documents.scheduleRows`. The tee is measured by its section, not its box; the unsized beam has no volume. |

## Run one with an assistant

Connect your assistant to the MutinyBIM tool server
([docs/CONNECT-AN-AGENT.md](../../../docs/CONNECT-AN-AGENT.md)). Then paste
the script and say "run this script". For an edit, the assistant checks and
previews the change, then applies it when you approve. A read-only script
returns its findings when it runs.

An assistant can also fetch an example itself:
`bim_script_reference({ example: "rooftop-unit" })` returns its source.

## Run one on your own computer

```bash
npm run example -- rooftop-unit
```

This runs the example the same way an assistant does, through the same
tools, against a fresh empty model. It saves the model it made to
`mutinybim-examples/rooftop-unit.model.json` and prints a summary:

```text
rooftop-unit: RTU-1 (4000 CFM) with 46x12 supply and return ducts at 1043 fpm
  18 edits, applied in one approval (1.2 s)
  the model now has: 5 wall, 4 run_segment, 3 drawing_item, 2 space, …
  saved: mutinybim-examples/rooftop-unit.model.json
```

Give a path instead of a name to run your own script
(`npm run example -- ./my-script.ts`), and `--out <folder>` to save the
result somewhere else. A script run this way runs on your computer with your
permissions, so run only scripts you trust.


## What to read next

- `bim_script_reference` (or [docs/SCRIPTING.md](../../../docs/SCRIPTING.md))
  for every kit function, with a worked example for each.
- [docs/SCRIPTING-COVERAGE.md](../../../docs/SCRIPTING-COVERAGE.md) for what a
  script does of each tool.

These examples are tested: `packages/bim-mcp/__tests__/examples-run.test.ts`
runs every one end to end, so they keep working as the kit changes. After
editing one, run `node packages/bim-script/scripts/write-examples.mjs` so the
copy the reference serves matches the file.
