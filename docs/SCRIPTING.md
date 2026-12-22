# Scripting

The scripting kit (`packages/bim-script`, `@permitzip/bim-script`) lets a
person or an AI assistant write a small TypeScript program that makes model
edits or part types. Scripts are how agents do repetitive or parametric work:
"a receptacle every 12 ft on Level 2", "a plenum in these five sizes",
"three more floors at 13 ft".

A script never edits a model directly. It produces **ordinary edits**
(`batch_edits` of kernel commands) or **ordinary part types**. The model
server re-parses and re-runs them like any other edit, and a person approves
them. Scripts never run inside a model server.

## A first script

```ts
import { defineScript, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true },
  parameters: {
    count: { type: "number", label: "Floors to add", integer: true, default: 3, min: 1, max: 50 },
    height: { type: "quantity", kind: "length", unit: "ft", label: "Floor to floor", default: units.ft(13), min: units.ft(8), max: units.ft(30) },
  },
  run(ctx, v) {
    const levels = ctx.model.levels();
    let top = 0;
    for (const l of levels) if (l.kind === "level" && l.elevationMm > top) top = l.elevationMm;
    const step = units.in_(v.height, "mm");
    for (let i = 1; i <= v.count; i++) {
      ctx.edit({ type: "create_level", levelId: ctx.id("lvl"), name: `Level ${levels.length + i}`, elevationMm: top + i * step });
    }
    ctx.label(`${v.count} floors at ${units.in_(v.height, "ft")} ft`);
  },
});
```

What happens:

- `defineScript` checks the manifest (kind, parameters, presets, reads) and
  returns a definition any host can draw a form from.
- `v.height` arrives as a `Measure` with a unit kind, never a bare number.
  `units.ft(13)`, `units.in(18)`, `units.mm(…)`, `units.m(…)` build measures;
  `units.of(kind, value, unit)` builds any kind; `units.in_(m, "mm")` reads one
  back in a unit.
- Each `ctx.edit(command)` is parsed with the kernel's own command schema and
  applied to a working copy at once, so later reads see it. A refused step
  stops the run with the step number and the kernel's reason.
- `ctx.id(prefix)` gives ids that are the same on every run with the same
  script, values and model revision. `ctx.random()` is seeded the same way.
- `ctx.label(text)` is the one-line summary a person sees when approving.
- `ctx.calc(request)` runs an engineering calculation, `ctx.read(id, input)`
  an add-on's computed read (a panel's loads per phase, a rebalance or
  room-template plan, a duct size, a catalogue; `ctx.reads()` lists them), and
  `ctx.propose(id, request)` an add-on's proposer (receptacles by code
  spacing), each on the model as the script has it so far. A read's plan is
  sent with `ctx.editSteps(plan.command)`; proposed devices are placed with
  `ctx.acceptGhosts`.
- The kit's planners do what the editor's commands do, on the same working
  copy: `documents.autoTag`, `autoDimension`, `packSheet`, `oneLine`,
  `scheduleRows`, `checks.clashes`, `building.surfacesAt`. `bim_script_reference`
  has a worked example for each.

## Script kinds

| Kind | Makes | Uses |
| --- | --- | --- |
| `layout` | Edits | `ctx.edit` |
| `route` | Edits (runs) | `ctx.edit`, the `routes` helpers |
| `part` | Part types | `ctx.parts.define(typeId, definition)`, the `parts` builder |

A part script may not edit; an edit script may not define parts.

## Parameters

Parameter types: `quantity` (a unit kind and display unit; stored in SI),
`number` (optional `integer`), `choice`, `boolean`, `text`, and `part_type`
(a part type the model has). Each takes a label, an optional description, a
default, and bounds where they apply.

**Presets** are named sets of values (`{ id: "p24x12", title: "24 x 12 with a
10 in outlet", values: { … } }`). Values are resolved preset over defaults,
given values over both. An unknown name, a missing required value or one out
of range is refused in words.

## Reads: what a script may see

A script declares what it reads. The host sends only that **slice** of the
model, and reading past it is a plain error that names what to add.

| `reads` field | Gives |
| --- | --- |
| `levels: true` | Levels and the model settings (`ctx.model.levels()`). |
| `kinds: [...]` | Every element of these kinds (`ctx.model.ofKind(kind)`). |
| `ids: [...]` or `"selection"` | These elements, or the person's selection (`ctx.model.selection()`). |
| `partTypes: [...]` | Part types matching these patterns, `*` as a wildcard (`ctx.model.partTypes()`). |
| `calc: [...]` | Every element needed by these model-reading calculations, or the whole model for a calculation whose required kinds are unknown. |
| `fields`, `rows`, `footprint` | Field values, schedule rows and level outlines (newer reads; see the kit reference). |

Use `ctx.calcs()` to find which calculations read the model, then add their
IDs to `reads.calc`. If the slice is missing what a calculation needs,
`ctx.calc()` stops the run and explains what to add.

`ctx.model.get(id)` returns an element or errors; `ctx.model.find(id)`
returns it or `undefined`. Elements the script's own edits made are always
readable.

### Read the Structural Code of Record

The model's active `code_of_record.*` determinations hold each adopted code
edition. Structural keeps IBC, ASCE 7, AISC 360 and ACI 318 in separate slots.
Declare `reads: { kinds: ["determination"] }`, then inspect the relevant
`code_of_record.structural...` key and its `source_reference` input. Do not
fill an unresolved slot with a default. See
[Structural Code of Record](STRUCTURAL-CODE-OF-RECORD.md) and the runnable
[`structural-code-of-record.ts`](../packages/bim-script/examples/structural-code-of-record.ts)
example.

### Record an electrical, plumbing or fuel gas code

Record the project's code with `ctx.decisions.record` on the model key
`code_of_record.<discipline>`: value `"<instrument> <edition>"`, `edition`,
and `instrument` and `edition` inputs, as the Codes of Record form saves it.
The `ctx.decisions.record` reference lists the editions calculations have
tables for. A custom entry stays in the model even if it cannot supply
the calculation basis. Give an explicit edition for a comparison. Verify
local amendments before using the IPC or IFGC values from Virginia’s adoption.
See the runnable
[`code-of-record-edition.ts`](../packages/bim-script/examples/code-of-record-edition.ts)
example.

## Helpers

- **`parts`**: a builder for part types. Profiles (`rect`, `circle`,
  `polygon`), bodies (box, extrude, revolve, sweep, loft, imported meshes) with
  join and cut, parameters a body can follow, connectors on faces, and symbols
  per view.
- **`routes`**: run sizes (`rect`, `round`, `oval`, `pipe`), ends
  (`atConnector`, `atRunEnd`), `routes.along(ctx, spec)` for a run through
  points (the kernel places the fittings), and `routes.branch(...)` off a
  trunk.
- **`building`**, **`equipment`**, **`documents`**: walls and openings,
  spaces, placed parts, sheets and plan views.

`searchReference(query)` and `referenceMarkdown()` give the kit reference.
It is generated from the kernel's own command schemas and the add-ons in
force, so it stays correct as the kernel changes. `starterScriptItems()`
returns five worked examples to copy.

### Show fire ratings in a door schedule

With the Architecture add-on enabled, `building.door` stores `fireRating`
as `arch.fire_rating`. The built-in door schedule reads that value through
the `fire_rating` column. Import `documents` from `@permitzip/bim-script`
and call `documents.schedule` inside the layout script's `run(ctx)`.

```ts
documents.schedule(ctx, {
  name: "Door ratings",
  classes: ["arch.door"],
  columns: ["mark", "fire_rating"],
});
```

Use `documents.scheduleFields(ctx, ["arch.door"])` to list the available
fields. Use each field's `path` in `columns`.

## What a script may not do

The kit checks the source before anything runs (`checkScriptSource`,
`lintScript`). A script imports only `@permitzip/bim-script`. It may not:

- load code at run time (`import()`, `require`, `eval`, `Function`);
- use the network (`fetch`, `WebSocket`, …) or the host process (`process`);
- reach the global object;
- read the clock (`Date`, `performance`) or use timers;
- use `Math.random` (use `ctx.random()`).

These rules make a run deterministic: the same script, values and slice give
the same output.

## Output

A run returns one of:

```ts
{ kind: "edits", label, steps, batches }   // batch_edits of at most 500 steps each
{ kind: "part_types", types }              // [{ typeId, definition }]
```

Steps never include a server-only command or a nested batch.
`parseScriptOutput` re-checks an output the way a server does.

## Checks

`checkScriptOutput(model, output, options)` checks an output without
committing anything, the same way on a laptop, in CI or on a server:

- each batch through the kernel's preview, in order: refused or not, what it
  would re-open, which quantities change, and a fingerprint so an approval can
  tell when the model has moved on;
- optional lint on what each batch touched;
- for part types, the kernel's part checks, a connector report and a picture
  of each view.

Before anything runs, the kit also reads a script's source (nothing is
executed) and names the line of each mistake that would only fail in a run:

- `lintScript(source)`: what a script may not do, and its shape (one
  `export default defineScript(...)`, a kind);
- `readsWarnings(source, reads)`: a call that needs model data the reads
  don't send;
- `kitUseWarnings(source)`: a kit function that doesn't exist
  (`building.rooms` when the kit has `building.room`) and a
  `ctx.edit({ type: "..." })` whose command doesn't exist, each with the
  closest real names.

The tool server's `bim_check_output` returns all three. A check costs an
assistant far less than a failed preview.

### Check a two-wall service chase

Use [the service-chase example](../packages/bim-script/examples/service-chase.ts)
with `checks.routingZones`. Read the runs, their systems, both walls and levels.
Include spaces and other nearby walls to evaluate exemptions and prohibited
embeds. Specify `segmentIds` and `onlyRuleIds` to isolate a check. Confirm that
`checkedSegments` matches the intended count before interpreting a clean report.

Choose `allowedZones: ["service_chase"]` and supply one or more entries in
`serviceChases`. Each entry names two distinct `wallIds`, a positive
`maxGapMm` between the facing surfaces, and a nonnegative `clearanceMm`.
Set the gap limit to the actual chase design. A room must never be inferred
from nearby walls. Each straight round segment must fit one named pair of
parallel, flat walls on its level. The walls can run in opposite directions.
Both must stand throughout the run's lifetime. A prohibited embed only
counts when the run and the obstructing wall coexist.
Missing, profiled or staggered walls without a shared span cannot establish
a chase. Space exemptions, other allowed zones and wall prohibitions still
apply.

The check reserves the outside radius plus external wrap and clearance
along both wall faces, at both ends of the shared span, and at the common
base and top. It conservatively rounds the run ends. Pipes require a listed
product OD or a positive `geometry.outer_diameter_mm` in mm. For a 150 mm
clear gap, a 28.575 mm OD pipe with 12.7 mm wrap and 10 mm reserve needs
36.9875 mm to either face. A centered run fits. Moving its center 50 mm
toward one wall leaves only 25 mm. Check openings, framing, fittings,
other runs and intervening obstructions separately with clash checks.

## The command line

The kit's command line has three commands:

```text
mutinybim-script run   <script.json> --slice <slice.json> [--values '<json>'] [--preset <id>] [--out <output.json>]
mutinybim-script check <output.json> --slice <slice.json>
mutinybim-script pack  <dir> [--out <file.tgz>]
```

- **`run`** runs a library script item against a slice and writes the output.
- **`check`** checks an output against a slice and prints the report. It exits
  0 when the output is clean, 1 when not.
- **`pack`** builds an unsigned library package from a folder with a
  `mutinybim.json` manifest. A person signs it to publish.

`<script.json>` is a library `script` item: key, name, version, language,
kit range, manifest, source, license and authors
(`@permitzip/bim-library`). `<slice.json>` is a model slice
(`format: "mutinybim-slice"`), made with `sliceModel(model, reads, selection,
features)` from a model you hold, for example one received from the dev
server.

The command logic is `runCli(argv, io)` in `@permitzip/bim-script/cli`. The
kit never opens files or the network itself; the Node wrapper supplies file
access and the TypeScript loader.

## Where scripts run: the runner contract

The kit defines the contract; each environment supplies a runner
(`ScriptRunner`: `id`, `limits`, `run(request)`). Every runner must provide:

- a fresh process for each run;
- no network;
- no file access beyond the kit and the run's input;
- no child processes;
- caps no larger than `RUNNER_CONTRACT`: 1024 MB memory, 30 s wall clock,
  2 MB output.

A run that hits a cap says which one (`cap_memory`, `cap_time`,
`cap_output`) and is not retried unchanged. `script_error` means the script
threw; `runner_error` means the runner failed. `runFailureWords` turns any
failure into plain words.

When the kernel refuses an edit in a running script, `bim_run_script`
returns `code: "step_refused"`. The result includes `kernel_code` (for example
`already_exists` or `invalid_value`) and `element_ids` alongside the message.
Syntax, runtime and kit helper errors use `script_error`. Inside a script,
`scriptRefusalOf(err)` returns the kernel fields from a caught edit refusal.
When an edit passes on the script's slice and is refused during full-model
preflight, the `has_issues` result includes the same fields. The corresponding
refused batch in a check also carries them.

Two mistakes in a script used to look like a runner failure, and now say
what they are (`script_error`, with the script's line when there is one):

- an async call the script didn't `await` that then threw: "… (thrown by an
  async call the script didn't await: put await in front of it)";
- `run()` waiting on something that never finishes: "The script ended
  without a result: run() is waiting on something that never finishes".

A `runner_error` that remains is the machine's (it didn't start, or it was
stopped from outside, most often for memory), and its words say so: run the
same script once more, don't rewrite it. A script error longer than 3,500
characters is cut, and says how much, instead of being refused whole.

`runRunnerConformance(runner, targets)` proves a runner meets the contract:
limits, fresh process, determinism, no network, no files, no child processes,
and each cap. `packages/bim-script-runner` is the runner:
`LocalScriptRunner` runs each script in a fresh Node process with
Node's permission model, an empty environment and the caps, on your own
computer (the tool server uses it; Node cannot deny a process the network,
so it is for your own scripts only), and the same two bundled files run on a
sealed machine with a deny-all network for a host that runs other people's
scripts. `ContainerScriptRunner` is that sealed machine on any computer with
Docker: a fresh container per run with no network, a read-only file system,
user nobody and an empty environment, checked before the first run
(`packages/bim-script-runner/README.md`). The kit's `runScript` still runs a
script in the current process, for tests.

## Move a part between the editor and a script

Open **Library → New part** or select an existing part. For a script-owned
part, choose **Edit a copy**. The copy has its own identity. Regenerating the
original script will leave your copy alone.

| In the part editor | In a [part script](reference/script-kit/part-builder.md) |
| --- | --- |
| Start with a box or cylinder, or sketch a profile and choose solid, void or revolve | `box`, `cylinder`, `extrude`, `cut`, `revolve` |
| Sweep a section along a path, loft through sections or taper between openings | `sweep`, `loft`, `transition` |
| Repeat earlier shapes or reflect them across a plane | `pattern`, `mirror` |
| Import a body | `importBody` |
| Parameters and sizes, values for individual placements | `param`, `instanceParam` |
| Connectors, including a tilted outlet with a rotated rectangular face | `connector`, [`connectorAt`](reference/script-kit/part-builder.md#partbuilderconnectorat) |
| Clearances | `clearance` |
| Symbols and detail levels | `symbol`, `symbolRef`, `planSymbol` |
| Motion, joints and positions | `mechanism`, `position` |
| Assembly → Components and Internal links | `assembly.sections`, `assembly.sectionLinks` |
| Assembly → Performance and Diagram | `assembly.curves`, section curves, `assembly.schematic` |
| Test sizes and check warnings | `build`, `check` |

For example, open **Sweep**, set a diameter and add a bend. After adding the
sweep, use **Script** to inspect the path and its section. Download the
TypeScript file and run it with the script runner or switch
to JSON to inspect just the definition. Lengths in the definition are
millimetres even when the editor displays inches. Connector coordinates are
local to the part, with X forward, Y left and Z up.

To bring a file back, open **Script** in a new part or the same editable
part. Open the exported file or paste its definition, choose **Review
changes**, then **Apply changes**. Inspect the result in 3D and test each
size before saving. Undo returns to the previous draft. Applying changes
keeps the destination model ID. Use a new part for a different source.

The common format is the kernel's `PartTypeDefinition`. The exported
`ctx.parts.define` call captures the current definition, including feature
order, parameters and connectors. It cannot reconstruct loops or functions
that produced that definition. After applying, choose **Reopen original script** and download the program
before closing the editor
if you want to keep the original code. Use JSON for oversized definitions.

### Preview a custom part program

Run `npm run example -- equipment-assembly` to try the same example
from a checkout. It uses `bim_save_part_type` with a temporary local
library and prints the resulting type ID. The library lasts for this
run only. To keep a copy in a project, follow the editor steps below.

1. Open **Library → New part → Script → Open file** and choose
   [equipment-assembly.ts](../packages/bim-script/examples/equipment-assembly.ts).
   You can also paste TypeScript from the script reference.
2. Click **Run & review**. The host runs a `kind: "part"` program in a
   sealed process against an empty model. It sends the source and input
   values to the runner only when you request a preview. A script that
   needs existing project data belongs in the model scripting workflow.
3. If the script declares inputs, choose a preset or enter your values and
   run again. Quantity fields use the display unit from the script. The
   editor converts values to SI for the runner. When the program builds
   multiple parts, pick the one to import.
4. Click **Apply changes** to make an editable copy. Open **Assembly**
   to inspect the filter, fan, internal flow and pressure curve. Compare
   both cabinet sizes in **Parameters**. Use **Undo** to restore the
   previous draft or **Save to project library** to keep your work.

The hosted editor requires a signed-in session and a sealed script box.
Local preview requires the in-process Linux demo on localhost with
bubblewrap, prlimit and user namespaces available. A failed isolation probe
disables execution. Exported definitions and JSON imports still work.

You can also open the JSON output of a part script directly. For example,
if you have a saved library script item, run
`mutinybim-script run my-item.json --out parts.json` for your own trusted
script. Open `parts.json` in **Script** and choose **Review changes**.
When the result contains several types, pick the one to bring into this
draft. Applying imports that definition only. Other script results such as
reports or model edits stay outside the part. The browser reads data in the
export wrapper, plain JSON definition or `part_types` output. It never runs
pasted TypeScript.

### Link a clearance to a size

In **Parameters**, add a length named Reach. Open **Clearances**, select a
purpose and click **Add**. Pick a face, then use **Link** next to Depth to
choose Reach. The plan and elevation diagrams show the reserved space for
the current size. Under **Width, height and offset**, leave an extent matched
to the part or customize it. A positive offset slides toward the part's left
on front and back faces, and toward its front on other faces. For a top
clearance, **Coordination rules and source** controls whether structure or a
suspended ceiling can shorten the zone on a placed part.

The scripting equivalent below uses the same lengths, formulas and placement
settings. Numeric length limits are in millimetres. A calculated parameter
uses a formula in place of a value.

```ts
const b = parts.part("Cabinet", { type: "600", category: "generic", typeMark: "CB-1" });
const width = b.param("width", { label: "Width", value: units.mm(600), min: 300 });
const reach = b.param("reach", { label: "Reach", kind: "length", formula: "width * 1.5" });
b.instanceParam("slide", { label: "Slide", kind: "length", default: units.mm(0) });
b.box({ length: units.mm(450), width, height: units.mm(800) });
b.clearance({
  id: "access", name: "Service access", purpose: "service_access", face: "front",
  depth: reach, offset: { param: "slide" },
});
ctx.parts.define("cabinet", b.build());
```

Imported bodies store a content reference. A local OBJ, GLB or glTF supplies
geometry for the current tab. Keep the original file for reopening on a
different machine or after refresh unless your host supplies the same body.

## Provenance

Part types made by a script carry where they came from: the script, its
version and content hash, and the values used (`partTypeItemsFromRun`).
`regenerate` re-runs a saved script and says whether each part type still
matches.

## Scripts in other languages

`scriptJsonSchemas()` returns JSON Schemas for the manifest and the output, so
a builder in another language can produce output that `checkScriptOutput`
accepts.

## Find a worked recipe for a stage

The existing `bim_script_reference` tool can list worked recipes for `setup`,
`model`, `check`, `document`, or `exchange`. Add `search` to narrow the stage
and optionally list your target's known add-on IDs:

```json
{"stage":"model","search":"rooftop unit","target_add_ons":["mechanical"]}
```

The result names planned add-ons, manual app steps, runner availability or
known model prerequisites and gives a digest of the recipe and its planning
metadata. Use the exact name as a `topic` to read the full worked example.
These are planning hints. The reference does not inspect a model's actual
add-ons, turn on tools, grant permissions, or approve an edit.
