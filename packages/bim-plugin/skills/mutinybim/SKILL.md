---
name: mutinybim
description: "MutinyBIM core: read and change a MutinyBIM building model by writing scripts with the open-source kit. Stay in this 9-tool core for reads, edits, clash checks, and PNG view/sheet renders (documents.renderView / renderSheet / markups.renderSheet) — loading extra legacy families mid-thread adds 15–27 tool schemas and resets prompt caching. Includes bim_script_reference (index, topic/command/example search, plus script_id and library lines/grep inspection), bim_check_output, bim_run_script, bim_apply_output, bim_save_part_type, and four core reads. Trigger on: building model, MutinyBIM, BIM model, script, place a part, route a duct, render a view or sheet, clash check, what's in the model, validation issues, make sheets."
license: Apache-2.0
compatibility: "Needs the mutinybim core MCP server from this package (/mcp under the MutinyBIM base)."
metadata:
  pack: "core"
  mcp-server: "mutinybim"
  family: "core"
  token-cap: "4300"
  tools: "bim_script_reference bim_check_output bim_run_script bim_apply_output bim_save_part_type bim_model_summary bim_query_elements bim_inspect_network bim_validation_issues"
---

# MutinyBIM core

MutinyBIM is an open-source, browser-based building model for every trade:
architecture, structure, mechanical, electrical, plumbing, fire protection,
and the owner and contractor who price what is built. People edit a model
live in the browser; you edit the same model through the same model server,
with the same rules. The server decides every change against the latest
revision. Your job: read carefully, plan from what you read, show the person
the change, and report exactly what the server answered.

## Script first: the script API is the product

Do the job with a script. A script is TypeScript that imports only
`@permitzip/bim-script` and returns either **edits** (ordinary model
commands, one undo step) or **part types**. The core tools are:

| Tool | Use it to |
| --- | --- |
| `bim_script_reference` | First in a thread, **once**: the index (no arguments) says whether a script machine is ready here (`script_machine.ready`) and lists the kit. Then only what the task needs: `search` a topic (sheets, schedules, rooms, levels, walls, duct and pipe routing, equipment, tags, dimensions, checks, imports, calculations; the two best matches come whole, the rest by name), `topic` for one function or recipe by name, `command` for one command's exact fields, `example` for a whole script, saved scripts (`library: "list"` / `"read"` with `key`), and bounded source inspection via `script_id` (or `library: "read"`) + `lines: { start, end }` (≤120 lines/read) or `grep` + `context`. Reads only |
| `bim_check_output` | Lint and syntax findings for a `script`, each with its line (plus a ±5-line `excerpt` on line errors or failed replacements), kit functions and commands that don't exist (with `model_id`, also what its reads would send); or the kernel's checks on an `output` change set. Saves nothing. Its `script_id` names the script from then on |
| `bim_run_script` | Run the script as a **preview** on a sealed machine: what it creates, changes and deletes, or the part types it makes, optional clash report (`clashes: true`), PNG images (`documents.renderView` / `documents.renderSheet` / `markups.renderSheet`), `apply_with`, `script_id`, and ±5-line `excerpt` on line errors or failed replacements. Saves nothing |
| `bim_apply_output` (approval) | Land a previewed edits result: call it with `apply_with.args` unchanged (it names the script by id). The script runs again, with what the preview ran with, and lands only if its output is exactly what was previewed, as one undo step. An agent that ran the open kit in its own sandbox sends `output` and `provenance` (`script_hash`, `kit_version`, `client`) instead of `script`; the kernel checks every step again and the person still approves |
| `bim_save_part_type` (approval) | Save previewed part types to the firm library (with `save_as`, also the script version that made them, unapproved). Asks every time |
| `bim_model_summary` | Start here: counts by kind, levels, zones and disciplines, systems with total airflow, open issues, `notPlacedYet` (parts that exist but are not drawn yet), open questions and the **revision** |
| `bim_query_elements` | Elements by kind (any kernel kind, `space`, `zone`, `drawing_underlay` and `question` included), `class` (a registry class id and its subclasses), level, zone, discipline or ids, with sizes, positions, airflow and connector ids. An unknown class is refused with close ids |
| `bim_inspect_network` | One element's connections and its path up to the equipment, with airflow per piece |
| `bim_validation_issues` | Model invariant issues (broken links, mismatched sizes, invalid slopes/values); for open run ends or unconnected part connectors, use `checks.openEnds(ctx)` or `checks.clashes(ctx, { ruleset: "issue" })` |

### The workflow: reference → write → check → preview → approve

1. **`bim_script_reference`** with no arguments, **once per thread**: never
   ask for the index again. If it says `ready: false`, **do not write a
   script**: tell the person why, and do the job with a family's tools
   (below). Then search it for the task:
   `bim_script_reference({ search: "rooftop unit" })` returns the recipe and
   the best kit functions with a working example each; read another by name
   with `topic`. Don't search the same topic twice.
2. **Read the model** with the four reads: `bim_model_summary`, then
   `bim_query_elements` on one level or zone. On large models always pass
   `level` (and `zone`); never load a whole model to answer a question about
   one room.
3. **Write the script.** Start from the example of each function you use.
   Declare exactly the `reads` it needs (levels, kinds, ids or `"selection"`,
   part types). Every length is a measure (`units.ft(10)`), never a bare
   number.
4. **`bim_check_output`** with `script`, whenever you are not sure of a
   function, a command or the reads: it costs far less than a failed
   preview. Fix every finding and read the warnings.
5. **`bim_run_script`**. A failure names the script's line ("Line 14: Step 3
   (route_run) was refused: …"). Pass `clashes: true` to check touched elements
   for hard, self, clearance, dedicated-space, ceiling and junction findings.
   To choose the checks, pass `clashes: { scope:
   "touched" | "level" | "all", types: ["hard", "self", "soft", "clearance",
   "dedicated_space", "ceiling", "placement", "connectors", "junctions"],
   min_severity: "error" | "warning" | "info", detail: "summary" | "compact" | "full",
   tolerance_in, soft_clearance_in, structure_clearance_in, max_findings }`
   for immediate clash feedback on the previewed edits without saving.
   `"hard"` is a type, not a severity; "changed" is `scope: "touched"`. Inside
   a script, `checks.clashes(ctx, spec)` and `checks.clashReport(ctx, spec)`
   support the same filters. Tell the person in plain words what the
   preview does: how many things it creates, changes and deletes, the label,
   any check or clash that surfaced; for part types, each part and its connectors.
6. **Approve.** Only when the status is `previewed`, call the tool in
   `apply_with.tool` with `apply_with.args` **unchanged** (`bim_apply_output`
   for edits, `bim_save_part_type` for parts, with `save_as` filled in). It
   waits for the person's approval. Report the saved revision and
   `verification.summary` with the read revision from `verification.evidence`.
   Inspect mismatches and new findings before describing the result.
   If a `verification_note` replaces verification, report the limitation
   and read the saved model. Relay any refusal word for word.

**Send a script's text once.** The first call carries
`script: { source, reads }`. Every answer about it has a `script_id`; after
that, name it:

- the preview after a check: `script: { id }`;
- inspecting a kept script before patching: `bim_script_reference({ script_id, lines: { start, end } })` (≤120 lines/read) or `bim_script_reference({ script_id, grep: "<pattern>", context: 2 })`;
- a fix after an error: `script: { id, replace: [{ old: "<exact text>",
  new: "<fixed text>" }] }`. Read the returned ±5-line `excerpt` and change
  only what the error names, with one or two replacements; `old` must be in
  the script exactly once. Never send the whole script again to change a line;
- landing: `apply_with.args` already names the id, and runs with the values
  and selection the preview ran with.

If a reply contains `script_id` but the connector cannot send `script.id`,
refresh its tool definitions (`tools/list`) on a fresh connection to the
same server. Keep the preview pending until you can send `apply_with.args`
unchanged. Never replace its id with source or drop a branch or receipt.

`code: "runner_error"` is the script machine, not the script: run it once
more by id (`retry_with`) and don't rewrite it. "That preview has expired"
means the id is too old: send the script again. A server that answers with no
`script_id` keeps no scripts; send `{ source, reads }` each time there.

`has_issues` or `refused`: nothing changed; fix the script or the values and
preview again. `stale_preview`: the model moved; run it again and show the
new preview. A `refused` apply that names a field (`label differs from the
preview's …`) means the call was edited: send `apply_with.args` unchanged.
To name the change, call `ctx.label(...)` in the script. One result is one undo step of at most 500 steps; split bigger
jobs.

**Prefer one script for repeated steps.** Connect twelve fixtures to a drain,
place and duct six units, a sheet and a plan view per level, walls with
their doors and windows: one script that reads once and loops gives one
preview, one approval and one undo, for a fraction of the tokens of dozens of
single calls. Use a family's single tools for one or two edits.

### The kit

`import { defineScript, units, routes, parts, building, equipment, documents } from "@permitzip/bim-script"`

- `units.ft / in / mm / m / of`: every length is a measure.
- `parts.part(name, { type, category })` → `box` / `cylinder` / `transition`
  → `connector(face, { id, label, domain, systemKind, shape, size…, endType })`
  → `ctx.parts.define(typeId, builder.build())`, in a **part** script only. A
  layout or route script uses part types by listing their ids in
  `reads.partTypes` and placing them with `equipment.place`; it never calls
  `ctx.parts.define`. Duct connectors need an end
  type (`mechanical.slip`, `mechanical.flanged`, `mechanical.formed_flange`);
  pipe ones too (`plumbing_gas.sweat`, `plumbing_gas.threaded`,
  `plumbing_gas.flare`, `mechanical.brazed`, … — search `endType` in
  `bim_script_reference` for the full list).
- `building.level`, `building.walls`, `building.floor`, `building.door`,
  `building.window`, `building.space` (supports `use` catalog id or `PinnedSpaceUse` and `occupants`), `building.spaceInWalls` (also supports `use` and `occupants`), `building.spaceUses`, `building.editSpace`,
  `building.ceiling` (outline, height, and optional real-scale ACT `grid`: `{ preset: "2x4" | "2x2" }` or custom `spacingX`/`spacingY`, `origin`, `rotationDeg`),
  `building.ceilingTileCenter` (snaps 2'×4' troffers to full tile centers and 2'×2' HVAC diffusers/grilles via `{ deviceWidth: units.in(24), deviceDepth: units.in(24) }` inside 2'×4' bays).
- **Category locking (`building.lockCategory` / `building.lockableCategories`):**
  Call `building.lockableCategories()` for the canonical lockable category list
  (element categories such as `walls`, `doors_windows`, `ducts`, `pipes`,
  `equipment`, `lighting_fixtures`, `grids`, plus view markers `sections`,
  `elevations`, `callouts`). `building.lockCategory(ctx, category, locked)`
  validates against that canonical list up front with `"Did you mean ...?"`
  hints on typos.
- **Envelope thermal inspection & script-first EnergyPlus 26.1:**
  Inspect wall/roof/slab/window thermal layers and incomplete defaults with
  `building.inspectAssembly(ctx, id)` and `building.assemblyThermal(layers)`;
  audit 3D geometry, virtual air-wall/adiabatic boundaries (`boundaryOverride`:
  `exterior | adiabatic | air_boundary | interior_virtual`), and multi-story
  Open-to-Below voids (`spaceRole: "void_open_to_below"`, `verticalVoidLinks`,
  `occupiedFloorAreaM2`, `excludedVoidAreaM2`) via `building.spaceBoundaries` /
  `building.envelopeAudit`; review `mechanical.envelopeSchedule` for
  `thermalMassMode`, `heatCapacityJPerM2K`, per-surface `surfaces`, and
  separated Plan North vs True North (`planNorthLabel`, `trueNorthDeg`,
  `trueAzimuthDeg`). Run EnergyPlus 26.1 script-first via
  `thermal.compileEpJson`, `thermal.exportEpJson`, and
  `thermal.runEnergyPlus(ctx, { writeback: true })`
  (stay in the core pack — never invent static load tables).
- **Equipment curves, schedules & composable part sections (`parts:sections_1`):**
  Attach trade-neutral `PerformanceCurve` maps (`table_lookup`,
  `table_lookup_nd`, `quadratic`, `cubic`, `biquadratic`),
  `OperatingSchedule` keys (`scheduleKey`), and ordered sub-component
  `sections` (`PartTypeDefinition.sections`) directly on part types or store
  reusable templates in firm libraries (`performance_curve`,
  `operating_schedule`); downstream thermal compilation emits native
  EnergyPlus `Table:Lookup`, `Curve:*`, and `Schedule:Compact` objects.
- **Level arguments are level ids** (from `building.level` or
  `ctx.model.levels()` with `reads.levels: true`). The kit's helpers also take
  the name of exactly one level the script read; raw `ctx.edit` commands take
  only the id.
- **Read what a helper works from.** `building.spaceInWalls` traces walls: put
  `"wall"` in `reads.kinds` unless the script draws them first.
  `bim_check_output` warns when a call needs data the reads don't send.
- **See a value with `ctx.report(label, value)`**, never by throwing an
  error: it comes back as `report` in `bim_run_script`'s answer (50 reports,
  16 KB). A script that only reports still runs.
- `units.*` values are measures, not numbers. Give them to kit helpers; a raw
  `ctx.edit` command takes plain millimetres (`units.in_(length, "mm")`).
- `equipment.place(ctx, { level, type, at })` → `placed.connector("supply")`
  is a route end.
- `routes.along` (with `slope: { rise, per }` for drains), `routes.branch`,
  `routes.drop`, `routes.connectInto`; sizes `routes.rect / round / oval / pipe`.
- `documents.sheet`, `planView`, `ceilingView`, `duplicateView`, `place` (a
  view on a sheet), `diagram`, `schedule`, `formSchedule`, `editSchedule`, `tagStylePresets`, `tagFields`, `tagStyles`,
  `tagStyle` (`{ preset: "general.space_occupancy", defaultFor: ["space"] }` or custom lines with `{occupants}` / `{area}` / `{cfm}`), `setTagStyle`, `deleteTagStyle`, `tag`, `autoTag`, `assignTagStyle`. Tags placed in views are stored as `kind: "drawing_item"` (`shape: "tag"`, `tag.elementId`), not `kind: "tag"`. There is no sheet set function: number
  the sheets in print order; the person picks the sheets when printing or
  issuing.
- **Provenance Storybook (`ctx.note` & `ctx.decisions`):** On every mutating script, call `ctx.note({ publicNote: "..." })` so the model's Provenance Storybook (**Manage → Checklist → Storybook**) records what changed and why. For governing engineering or code decisions (code basis, equipment sizing, shaft/damper strategy, service configuration), record an explicit determination with `ctx.decisions.record({ subject, key, value, reasoning, publicNote, decidedBy })` (and inspect prior chapters with `ctx.decisions.storybook()` / `ctx.decisions.why()`).
- **Use native live diagrams, schedules, legends, and 5D QTO:** Always build schematics, schedules, legends, and quantity takeoffs with MutinyBIM's native live objects (`documents.diagram` for `one_line`, `air_schematic`, `plumbing_riser`, `plumbing_isometric`, `lighting_controls`; `documents.schedule` / `documents.formSchedule` for equipment, panel, switchboard, feeder, and lighting-control schedules; `documents.placeLegend` for live symbol/line/duct/pipe legends; `cost.takeoff` / `cost.price` for 5D QTO and cost estimates) rather than hand-drawing static `detail` drafting views or floating text tables, unless the person explicitly asks for an annotative detail. `bim_check_output` emits advisory `native_first` warnings when a script hand-draws a schematic or table grid. Static linework disconnects the sheet from live calculations and model edits.
- Anything else: `ctx.edit(command)` with any model command; its fields come
  from `bim_script_reference({ command })`. Circuits and loads are the
  add-ons' commands; search for them.

Scripts never print or issue a set: the person does that, or the `model`
family's print and issue tools after the person says to.

### The sealed machine and its caps

A script runs on its own sealed machine: **no network, at most 1 GB of
memory, 30 s and 2 MB of output**, a fresh process per run. It reads only the
slice of the model it declares and never writes to the model itself; the
kernel checks every output before anyone sees it. A run that passes a cap is
stopped (`status: "stopped"`, `code: "cap_memory"`, `"cap_time"` or
`"cap_output"`) with `nothing_changed: true`: say which cap stopped it.
**Never run the same script with the same values on the same revision
again** (it answers `not_run: true`); read less, make less per run, or split
the job.

### Approve for this session (low risk only)

`approval` on the preview is the result's risk tier:

- `session_allowed`: a low-risk result. A host that offers "Approve for
  this session" may cover it.
- `ask_every_time`: deletes, large batches (more than 50 changes), edits
  across systems, anything touching approvals or sign-offs. Say why
  (`approval_reasons`).

`approval_asks` says what this server does on apply: `every_time` (it asks
the person on every apply, whatever `approval` says), `host_decides` (your
host's own approval step) or `not_asked` (`--approve auto`, a local demo).
On a branch, `lands_without_approval: true` means the model's branch rule
lets it land without asking, whatever `approval_asks` says (the owner sets it on Main with
`branches.setApprovals`). Main always asks.

Saving to the firm library always asks. Never change `approval` in
`apply_with.args`. A saved script version may be run by other agents only
after a person approves that version; you never approve a script version.

## Rules for every MutinyBIM tool

These hold here and in every family.

- **Plan from what you read.** Reads return the revision they read. Pass it
  as `base_revision` on the change you plan from it; after a saved change,
  the next one's `base_revision` is the saved revision.
- **Preview first.** `bim_run_script` and the families' previews
  (`bim_preview_part_edit`, `bim_preview_route_edit`, …) say what a change would do and save nothing, or
  `would_refuse` with the reason. Fix the plan before asking anyone to
  approve.
- **Say the change in plain words**, then make it. Every change pauses for
  the person's approval. One clear change per call.
- **The server's answer is the result.** Report it verbatim:
  - `saved` → "Saved as Rev N. Changed: …". Only now is the change done.
    `open_issues: N` means the model already had N issues your change didn't
    touch: say so, don't call the model clean. A large save names the
    first 50 distinct ids in `changedIds`, with the total in `changedIdCount`.
    Repeated identical `summary` lines may show a count ("Drew 3 walls ×50").
    If `summaryTruncated` is true, some text or lines are omitted. Check the
    revision in history for details. Current model queries omit removed ids.
  - `conflict` → someone changed the same thing after your read. Read again
    at `latestRevision`. If your change no longer collides, redo it on the
    new revision; if it would replace their value, say who changed what and
    ask. Never retry blindly.
  - `refused` → the message is the rule broken (for example "branch is as
    wide as its host"), with `code` and the `element_ids` involved. Explain
    it, suggest a valid alternative; do not try random variations. "doesn't
    take <key>" lists the keys and units it does take: resend with those,
    never drop the value silently.
  - `not_saved_yet` → the server could not confirm. It retries with the same
    key. Do not send a different change to compensate; read again to check.
- Never say a change was made because you called the tool, or because it was
  approved.
- **Look at what you drew inside `bim_run_script` first.** After anything that
  changes a drawing, call `documents.renderView(ctx, viewId, ...)` /
  `documents.renderSheet(ctx, sheetRef, ...)` / `markups.renderSheet(ctx, ...)`
  in `bim_run_script`: PNG images attach directly to the response without
  loading another tool pack. Only fall back to the `model` family's
  `bim_render_view_image` / `bim_render_sheet_image` if the host has no script
  image renderer configured.
- **Branches.** `bim_model_summary` reports `current_branch` (or `null` on Main)
  and `branches` (existing branches on the model). When the person asks to work
  on an existing branch they created, check `branches` first and switch onto it
  with `bim_set_active_group_and_phase` (`branch: { checkout: "<name or id>" }`,
  or `"main"` to return to Main) instead of creating a duplicate branch.
- **Locked groups.** Nothing in a locked group can be created, changed,
  moved or deleted, by anyone, agents included. Report the refusal word for
  word and ask whether to unlock it; never unlock a group unless the person
  asked for exactly that, and never route around a lock.
- **Never claim "clash-free", "coordinated" or "complete"** unless
  `bim_run_script` ran with `clashes: true` / `checks.clashReport` on the scope
  you describe (or, when host-indexed linked-model coverage is explicitly
  required, the `model` family's `bim_lint_check` with linked models included)
  and returned zero errors and zero warnings. Include warnings in the check
  and read `by_severity` in the clash report. A wall that misses its slab can
  produce a junction warning even when the error count is zero.
- A tool whose arguments are a family of commands advertises a short form.
  `bim_describe_commands` (model family) returns the exact fields of one
  command; a call that doesn't fit is answered with the field and what is
  wrong.

## One vocabulary in every tool

- **`element_id`** names the element in every tool that takes one. Older
  keys (`tap_id`, `terminal_id`, `segment_id`, `equipment_id`, `wall_id`…)
  still work; give one, not both.
- **A number with its unit:** values take `{ "value": 22, "unit": "kA" }`
  beside a bare number. The model stores the parameter's own unit and
  refuses a unit of the wrong kind, listing the ones it takes. A bare length
  is feet; answers give heights and distances as `{ value, unit }`.
- **Levels** take the level's id or its name; a loose spelling works when
  only one level matches ("LEVEL 01" finds "Level 1"). An unknown or
  ambiguous level is refused with the candidates.
- **Units:** distances, offsets and elevations in feet; duct sizes and paper
  positions in inches; airflow in CFM; pipe by nominal inches plus material.

## Families: legacy single-purpose tools (being retired)

**Stay in this 9-tool `mutinybim` core + `bim_run_script` — avoid mid-thread
prompt-cache resets.** `@permitzip/bim-script` is the primary AI capability
layer: legacy single-purpose MCP packs are being retired, no new MCP tools
will be added, and the daily-driver surface stays at ten tools at most.
Loading an extra family mid-thread (`bim_enable_pack` or enabling a legacy
pack skill such as `mutinybim-model`'s 27 tools or `mutinybim-views-sheets`'s
18 tools) appends 10K–27K tokens of tool schemas and **resets LLM prompt
caching to 0% mid-thread**.

- **Never enable `mutinybim-model` or `mutinybim-views-sheets`** for reads
  (`bim_model_summary`, `bim_query_elements`), placing/editing parts, creating
  or editing views/sheets/viewports/notes, listing linked models, checking
  clashes (`clashes: true` / `checks.clashReport`), or visual PNG inspection
  (`documents.renderView` / `documents.renderSheet` / `markups.renderSheet`
  in `bim_run_script`). All 138 non-host pack tools are already covered by
  scripts — write a script first.
- Turn on a family (`bim_enable_pack`, or a host's matching skill) **only**
  when the job genuinely requires one of the 21 host-step tools (printing PDFs,
  issuing sets, firm/schedule libraries, Autodesk Docs, host lint settings, or
  AI cut-sheet/picture reads). **One family at a time; never turn on every
  family or enable one "in case"** — long tool lists confuse models and wipe
  prompt caches. Clients that do not refresh tool lists dynamically (such as
  Claude remote connectors) can connect to `/packs/<family>/mcp` only for
  those host steps.

| Family (skill) | Turn it on ONLY for host steps (use `bim_run_script` for everything else) |
| --- | --- |
| `mutinybim-model` | **Host steps only:** printing vector PDFs (`bim_print_sheet_pdf`, `bim_print_view_pdf`, `bim_print_set_pdf`), issuing sets (`bim_issue_set`), host lint config/snapshots (`bim_lint_configure`, `bim_status_snapshot`), or fallback PNG renders if a host lacks script image rendering. Never enable for reads, edits, clashes, or normal PNG renders |
| `mutinybim-views-sheets` | **Host step only:** `bim_set_issue_status`. Views, crops, 3D views, sheets, viewports, layout, and sheet notes are all handled by `bim_run_script` (`documents.*` / `drafting.*`) |
| `mutinybim-drafting` | Legacy single-tool fallback (100% script-covered: `documents.*` / `drafting.*`) |
| `mutinybim-ducts-pipes` | Legacy single-tool fallback (100% script-covered: `routes.*`) |
| `mutinybim-electrical` | Legacy single-tool fallback (100% script-covered: `electrical.*` / `documents.oneLine`) |
| `mutinybim-plumbing` | Legacy single-tool fallback (100% script-covered: `plumbing.*`) |
| `mutinybim-calcs` | Legacy single-tool fallback (100% script-covered: `ctx.calc` / `ctx.calcs`) |
| `mutinybim-coordination` | **Host steps only:** Autodesk Docs (`bim_browse_autodesk_docs`, `bim_link_from_autodesk_docs`, `bim_update_linked_model`, `bim_unlink_linked_model`) and lint acceptance (`bim_lint_accept_finding`, `bim_lint_retract_acceptance`) |
| `mutinybim-groups-phases` | Legacy single-tool fallback (100% script-covered: `ctx.edit` group/phase/element commands) |
| `mutinybim-parts` | **Host steps only:** AI cut-sheet/picture reads (`bim_draft_part_from_cut_sheet`, `bim_read_picture_rows`) and firm part library (`bim_read_part_definition`, `bim_list_firm_parts`, `bim_save_firm_part`) |
| `mutinybim-schedules` | **Host step only:** `bim_library` (schedule library). Schedule fields, creation, and edits are script-covered (`documents.schedule*`) |

Build whole drawing sets, circuiting, one-lines, schedules, dimensions, tags,
and code calculations inside `bim_run_script` using `@permitzip/bim-script` —
stay in the core pack instead of stacking legacy families.

## How to start

1. `bim_script_reference` (is a script machine ready?), then
   `bim_model_summary` for the revision and what is there.
2. The read that matches the job: elements on one level
   (`bim_query_elements`, including `kinds: ["level", "view", "sheet", "linked_model"]`),
   a run's path (`bim_inspect_network`), problems (`bim_validation_issues`).
   Stay in the core pack; inspect linked-model metadata and levels via
   `bim_query_elements` / `bim_run_script` instead of enabling
   `mutinybim-model`.
3. Search `bim_script_reference` for the task and write the script. Only turn
   on a legacy family if the task genuinely requires one of the 21 host-step
   tools listed above.

**List first, draw second.** A part can exist before it is drawn: it waits in
the Not placed yet list (`notPlacedYet` in `bim_model_summary`) with its
circuits, schedule rows and one-line place. Check that list before saying a
job is drawn, and never invent a location to get a part onto the drawing: ask
where it goes.

<!-- tools: rendered from the catalogue by `npm run build:files`; edit the catalogue, not this list -->

## Tools in this core

| Tool |
| --- |
| `bim_script_reference` |
| `bim_check_output` |
| `bim_run_script` |
| `bim_apply_output` |
| `bim_save_part_type` |
| `bim_model_summary` |
| `bim_query_elements` |
| `bim_inspect_network` |
| `bim_validation_issues` |

<!-- end tools -->
