# @permitzip/bim-pack-structural

The MutinyBIM Structural pack (namespace `struct`). Apache-2.0, private, version 0.1.0.

## What it proves

That a whole discipline can be added to MutinyBIM as a pack, through the add-on
contract only, with **no kernel edits**. It imports `@permitzip/bim-pack`,
`@permitzip/bim-units`, zod and the kernel's published subpaths, nothing else
(`packages/bim-kernel/__tests__/c5k-proof-pack-isolation.test.ts`).

## What it contributes

- **Classes** with IFC 4.3 hints: steel beams (`IfcBeam` BEAM) and columns
  (`IfcColumn` COLUMN) placed along lines, pad footings (`IfcFooting`
  PAD_FOOTING) at points, roof and floor decks (`IfcSlab` ROOF / FLOOR) over
  areas with a span direction.
- **A wide-flange catalogue** (eight W-shapes, AISC Manual 16th Ed. Table 1-1,
  not yet checked against the printed table), Ix and Sx as typed quantities.
- **Parameters** (section, steel grade, live load use) on the parameter-set
  point, so the Inspector, schedules, agent tools and IFC export offer them.
- **Live load by use**: a `struct.live_load` space-use rate (psf over area),
  its value on the built-in office, corridor, retail and storage uses, and a
  roof use; ASCE 7-22 Table 4.3-1, unreduced.
- **Tributary areas** as a derived-zone rule (`struct.tributary`) with a
  dependency signature, and a `struct.tributary` zone purpose.
- **The gravity load path**: a `struct.gravity_load` service row and a
  network-to-total adapter (`struct.load_path`); the kernel walks and totals
  reactions down deck → secondary beam → girder → column → footing
  (`serviceNetworkTotals`), by load case (dead, live, equipment). Beams expose
  separate live-load and combined service-load elastic deflections and
  calculated span-to-deflection ratios when explicit E and catalogue
  strong-axis Ix are available.
- **Project Structural Load Criteria (#79)**: one catalog-backed `Project`
  record stores explicit floor/roof classification and superimposed dead,
  floor live, roof live, snow, and equipment-allowance criteria by stable
  model level ID. Values are validated nonnegative psf with optional source
  and unset-versus-zero semantics. The Structural ribbon opens the project
  settings dialog, and scripts read it through the existing pack-read
  mechanism alongside the generic model Code of Record reader for the
  recorded ASCE 7 basis. A script may explicitly pass one applicable saved
  criterion, a caller-supplied tributary width and support assertion into the
  existing `struct.simple_beam` calc; this narrow adapter does not assign
  loads, combine cases, include self-weight or mutate the model. Edit the
  Structural Code of Record in Model Settings → Codes. See
  [`docs/STRUCTURAL-LOAD-CRITERIA.md`](../../docs/STRUCTURAL-LOAD-CRITERIA.md).
- **Two lint rules on what a column bears on**: `struct.footing_unsupported`
  is an error for a column with no footing, column or beam below it.
  `struct.column_on_beam` is a warning for one that stands on a beam, and
  names the beam (see Limits).
- **A calc**
  (`struct.simple_beam`: reactions, largest moment, utilisation and, given
  E and I or E with a verified catalogue `Ix`, the largest elastic deflection
  and where it is).
- **A prestressed member calc** (`struct.prestressed_member`, #1224): a
  simply supported pretensioned member (double tee, inverted tee, rectangular
  or L beam) with or without a composite topping, to ACI 318-19: strand
  stresses (Table 20.3.2.5.1), stresses at transfer (24.5.3) and service with
  the Class U / T / C (24.5.2, 24.5.4), φMn with the approximate fps
  (20.3.2.3.1) against Mu from given load factors, 1.2 Mcr (9.6.2), simplified
  shear at h/2 (Table 22.5.6.2), camber with Martin's long-time multipliers as
  the PCI Design Handbook tabulates them and live-load deflection (Table
  24.2.2). The same check is a live calculation sheet block
  (`CALC_SHEET_POINT`) that reads the span from a beam subject and, unless
  given, the live load from the gravity load path. Needs licensed review.

## Secondary beams framing into girders

The Structural pack keeps the existing simply-supported beam solver and
`struct.gravity_load` network. A beam end may name a receiving girder through
the beam instance's values:

```ts
ctx.edit({
  type: "set_element_values",
  elementIds: [secondaryBeamId],
  values: { "struct.start_support": girderId },
});
```

Use `struct.start_support` or `struct.end_support` only for an explicit
beam-to-girder support. The referenced record must be a placed beam on the
same level. The model's connector tolerance (0.5 mm by default) applies to
the combined 3D gap at the projected station, including any distance beyond
the girder's end. A 20 mm lateral gap and 20 mm vertical gap together exceed
a 25 mm tolerance.
The geometric lint can measure the gap to the closest eligible column.
Gravity analysis requires one unambiguous support for each reaction. A crossing
beam without a named end support is reported as unsupported; it is never
promoted to a support from geometry alone. Invalid ids, self-support, multiple
candidate supports and elevation mismatches are reported and excluded.

The pack analyzes secondary beams before receiving girders. It transfers each
supported end reaction as an individual girder point load at the projected
station, preserving the source beam, end and dead/live/equipment case. The
network adds that child reaction once: a girder's own quantity contains only
its direct loads, while its analysis includes both direct and incoming loads.
Girder reactions then reach its supports through the same kernel aggregation.
Dependency cycles and members that depend on them are refused and omitted from
the supported load path. The `max_shear` beam field is the largest absolute
internal shear from the same simple-span equilibrium used for reactions and
moment.

The implementation remains limited to gravity and simply supported members.
It does not infer end fixity, run continuous-beam or frame analysis, resolve
connections from a plan crossing, distribute two-way deck loads or apply load
combinations. The support ids are add-on-owned instance values; the host's
generic `Connection` record has no beam-to-interior-girder station, so the pack
does not claim an authored kernel connection for this relationship.

Scripts can read the same network with the registered
`struct.gravity_load_path` model-aware calc. Its `detail` is the full
`LoadPathResult`; the values summarize member and footing counts and unfactored
service load totals. The runnable `secondary-beam-girder-load-path` example
creates two supported secondary beams, a girder, a one-way office deck and
their columns and footings, then reports the transferred point reactions.
This calc is a read of the existing Structural load path; it does not apply
load combinations or perform a design check.

## Precast seats and steel connections

A precast member sits on a seat. A steel beam is connected: its physical end
stops at the support for a shear tab, end plate or angles, while its analytical
line runs on to the support's centerline. Three rules read this, one finding per
beam end.

| Rule | Applies to | Reports |
| --- | --- | --- |
| `struct.bearing_length` | precast beams; beams that state no material; steel ends said to be seated | error: a seat shorter than max(3 in., clear span/180), or (non-steel) a gap to the column under it |
| `struct.steel_connectivity` | other steel ends | error: the end misses a support it was meant for, including a column the load path counts under it however far short it stops; warning: rival supports, conflicting material, or a top overlap that stops short of the support axis |
| `struct.beam_end_unsupported` | all beams | warning: nothing at this end at all |

**Material** is read from the class (`struct.beam_steel`, `struct.beam_precast`),
the section designation (catalogue, or HSS, pipe, C, Z, angle and tapered
designations as written) and `material.id` (instance, then type; the word
`steel` is enough). Timber and cast-in-place beams are never held to the precast
minimum. A beam that states nothing, or only "concrete", is still held to it,
as before; set `unstated_material: "skip"` to stop that. Statements that name two materials (a precast section with a steel finish) are a
`struct.steel_connectivity` warning, and the beam is held to the precast minimum
until they agree. A short seat still gets flagged, but the designer must resolve the conflict before changing the beam.

**Connectivity** is inferred from centerlines and solids, never from a plan
crossing alone:

- To a column: the beam's line passes through the column in plan, the end is no
  further than the tolerance from its face, and their heights meet.
- To a girder: the line meets the girder's line at any station, the end is no
  further than the tolerance from the girder's face, and their depths meet (a
  beam bearing on top of a girder counts). Review the connection detail when a beam rests on a support but stops short of its axis. The measured overlap alone establishes no capacity.
- To a wall, or to the next collinear piece of a split girder.
- Two beam ends meeting at a corner hold nothing. A beam's end carries another
  only if the beam continues past it, or that end is said to be free.

Physical against analytical, with 10 in. columns 20 ft apart:

| Beam drawn | Result |
| --- | --- |
| centre to centre | connected |
| 6 in. short of each centre (1 in. off each face) | connected |
| 12 in. short of one centre (7 in. off the face) | `steel_connectivity` error |
| on the line, 18 in. above the column tops | `steel_connectivity` error |
| parallel, 30 in. to one side | `beam_end_unsupported` warning |

**Settings** (`checks.configureRules`): `connection_tolerance_in` on
`struct.steel_connectivity` (default 2 in., a modeling default that wants a
structural engineer's review); `check_steel: true` on `struct.bearing_length`
measures every steel end as a seat.

**Statements on a beam** (instance or type values):
`struct.end_condition_start` / `_end` (`seated` or `free`),
`struct.start_support` / `struct.end_support` (a support's id, the same value the gravity load path reads, subject to the same geometric tolerance as an inferred connection),
`struct.separation_group` (different names never connect), and
`struct.boundary_condition: "Cantilever"` (one free end is expected when the other end is supported).

**Limits.** The model has no analytical nodes, rigid links or connection offset
vectors. Naming a support resolves ambiguity. An offset outside the configured tolerance still gets flagged for review. A connected
node is not moment restraint, capacity or a designed connection. Whether the
support is itself carried is not checked here. A separation joint narrower than
the tolerance is crossed unless `struct.separation_group` says otherwise.
Lines within 10 degrees of parallel connect only as one split line. The gravity load
path sends a beam end into a girder only where `struct.start_support` or
`struct.end_support` names that girder, and this rule reads the same value; a
plan crossing alone is neither a support there nor a connection here. Steel is
recognised by what the model states; a steel beam that states nothing is held to
the precast rule.

## Steel shapes catalogue

Typed section properties for every shape family of the AISC Shapes Database
(v16.0, which its readme states is consistent with the AISC Steel Construction
Manual, 16th Edition, 1st printing): `W`, `M`, `S`, `HP`, `C`, `MC`, `L`,
`2L`, `WT`, `MT`, `ST`, `HSS` (rectangular, square and round) and `PIPE`,
2299 shapes in all. It lives in `src/steel-catalogue/` and holds section
properties only: yield and tensile strength, modulus of elasticity and code
criteria are other records, and nothing here assigns one from a designation.

**Support by family** (catalogue means the property record and lookup; the
other columns are what already existed and were not changed):

| Family | Catalogue | Modeled geometry | IFC profile | Strength check |
| --- | --- | --- | --- | --- |
| W | yes | the eight bundled rows only (`sectionById`) | as before | none yet |
| M, S, HP, C, MC, L, 2L, WT, MT, ST, HSS, PIPE | yes | none | none | none |

A catalogue shape does not resolve through `sectionById` or
`memberSectionById`, so no model, drawing, schedule, load path or IFC result
changes because the catalogue exists. Drawing a new family is its own change.

**Getting the catalogue.** The package ships the schema, the importer and the
lookup; the shape data is imported on your computer from the AISC workbook:

```bash
node --import tsx tools/steel-shapes/import-aisc-shapes.ts path/to/Aisc-shapes-database-v16.0.xlsx \
  --report .steel-catalogue/summary.json
```

The import checks the header against the property glossary, refuses (and
writes nothing) on any blank cell, unknown family, missing or unexpected
property for a family, duplicate designation, or customary/metric cell that is
a dash in one block and a number in the other, and prints a summary: row
reconciliation, unique designations, the HSS forms, double-angle
configurations, how many metric cells agree with the converted customary cells
to the printed precision, and tabulated identities (`Ix = A·rx²`,
`ho = d − tf`, `rts²`). It writes `.steel-catalogue/aisc-shapes.json`
(git-ignored). Every imported property starts unverified; the CLI has no
catalogue-wide attestation option.

**Publishing into the existing library.** The importer can publish the
converted table into an existing `.mutinylib.json` scope through
`FileLibraryProvider`:

```bash
node --import tsx tools/steel-shapes/import-aisc-shapes.ts path/to/Aisc-shapes-database-v16.0.xlsx \
  --library path/to/firm.mutinylib.json --scope firm:acme
```

Use `--scope project:<id>` for a project library file. The target file must
already be a valid library bundle; the importer does not create a second store.
It publishes one `lookup_table` with slot `struct.steel_sections`, typed
customary and metric property columns, per-property verification evidence,
and the source citation. The standard `lookupTable` resolver selects a project
table over the firm's. A project table replaces the catalogue for that slot as
a whole. The importer reports each warning and never marks workbook data
verified.

**Recording a property review.** An engineer can record evidence for one
shape-property using the Structural add-on API:

```ts
const reviewed = recordSteelPropertyVerification(catalogueFile, "W16X26", "Ix", {
  method: "printed_reference",
  reference: "AISC Steel Construction Manual, 16th Edition",
  location: "Table and page checked by the reviewer",
  checkedBy: "Reviewer name",
  checkedAt: "2026-01-01T00:00:00.000Z",
  note: "Compared the printed customary and metric property values.",
});
```

This records an explicit assertion; the file format does not authenticate the
reviewer or establish professional licensure. The source value strings remain
unchanged, and the evidence is bound to both customary and metric strings. If
the designation, family, property key, unit/kind, source publication/release,
or either value changes later, the evidence becomes stale and the property is
refused until it is reviewed again. The current evidence records all of those
identity fields. Legacy v1 catalogue-wide attestations and v2 property records
without identity are retained as non-authorizing history; each property must
be explicitly reviewed again.

**Using a library table in a calculation or script.** A host that already has
the firm/project `EditorFirmLibraryPort` can list the existing `lookup_table`
items, select `struct.steel_sections`, and pass the selected table to the
calculation. The `ctx.calc` input accepts the same explicit payload:

```ts
ctx.calc({
  calc: "struct.simple_beam",
  inputs: {
    span_ft: 20,
    uniform_plf: 500,
    elastic_modulus_ksi: 29000,
    steel_section: { designation: "W16X26", catalogue: selectedTable },
  },
});
```

The calc validates the slot, table rows, property column units, and provenance,
then requires a verified `Ix`; E remains explicit. A missing, malformed or
unverified section property is a refusal. If a caller supplies both a selected
table and an explicit `moment_inertia_in4`, the calc refuses the ambiguous
inputs. `steelCatalogueFromSources` chooses an explicit inline table first,
then uses the kernel's project-over-firm rule; an invalid inline table is not
replaced by a library table. Scripts can receive a selected table as explicit
input, and the runnable `beam-steel-deflection` example demonstrates that
boundary with clearly fabricated, non-design data.

The shared ScriptContext does not currently expose the firm/project library to
every `ctx.calc` call, and model-driven Inspector/field-provider reads do not
carry a library policy context. Automatic library resolution in those shared
paths remains an open architecture question tracked by #1009. This change
leaves those shared contracts unchanged.

**Using it.**

```ts
import { loadSteelCatalogue } from "@permitzip/bim-pack-structural";

const catalogue = loadSteelCatalogue(JSON.parse(readFileSync(".steel-catalogue/aisc-shapes.json", "utf8")));
const req = catalogue.require("W16X26", ["d", "tf", "Zx", "Cw"], { verified: true });
if (!req.ok) return incomplete(req.message); // names each property and why: unknown, not_applicable, not_tabulated, unverified
const { Zx } = req.values; // { quantity (typed), raw ("38.4" as the source writes it), unit: "in3", verified, source }
```

- A **designation** is found by the manual label (`HSS10X8X1/4`), the EDI name
  (`HSS10X8X.250`) or either metric name, ignoring case, spacing and `×`. A
  manual label always finds its own shape. Any other name two shapes answer to
  (the source has two pipe names that do) is refused with both candidates.
- **One shape, two unit blocks.** The source's metric columns describe the same
  shape; they are kept as text beside the customary value and compared, never
  imported as a second shape. Values are stored as the source writes them
  (three significant digits) and typed through `@permitzip/bim-units`; the
  warping constant has its own kind, `warping_constant` (`mm6`, `cm6`, `in6`).
- **Not applicable is not zero.** The source's dash means a property does not
  apply to the shape; it is not stored, and asking for it refuses by name. Only
  the properties a family uses are required (`STEEL_FAMILY_SPECS`; an HSS adds
  `HSS_FORM_SPECS` for its form).
- **Double angles** keep their back-to-back spacing and orientation
  (`parseDoubleAngle`): equal legs, long legs back to back (`LLBB`), short legs
  back to back (`SLBB`), each spacing a shape of its own.
- **Validation status.** Each property is unverified until it has its own
  recorded evidence. The importer's cross-checks are consistency checks
  between two blocks of one source, not a comparison with the printed Manual.
  Warnings remain on the import report; source values are not corrected or
  verified automatically. Disagreement outside the importer’s rounding limits
  prevents verification, including when a table carries matching evidence text.
- `T_F` is the source's special-note flag, kept as given (`specialNote`): for
  `W` and `WT` it marks a flange thicker than 2 in., for `M` and `MT` a sloped
  flange. It is `null` for families that do not carry it.

A strength check asks for the properties it needs through `require`, turns a
refusal into an incomplete result (never a pass), and brings its own material
and criteria records.

## Limits

- One service-level load case. No load factors or combinations (scenarios,
  round 6), no live-load reduction, no lateral loads.
- Deflection only when both E and I are given (never a default): elastic
  bending, constant EI, small deflections, no shear deformation, positive
  down. Live deflection uses the modeled live load only; total deflection uses
  dead + live + equipment. Ratios are calculated L/Δ values, not code limits.
  Missing stiffness omits deflection values. A beam carrying no live-loaded deck
  reports zero live deflection; a beam carrying a deck with missing or unknown
  occupancy omits live deflection and reports incomplete live loading rather
  than reporting zero. No deflection limit is checked.
- One-way rectangular decks; beams square to the span; simple spans only.
- Footing and deck self-weight are not counted.
- A post standing on a beam: the load path carries none of its load into the
  beam. `struct.column_on_beam` warns and names the beam when the post's
  centre is on it in plan (within 50 mm, never past the post's edge) and its
  base is at the beam's top: up to `struct.bearing_length`'s seat gap above
  (1 in by default), up to the clash tolerance below (1/2 in by default). The
  warning is about position, not strength. A post on a slab over a beam, or
  set deeper into one, still gets the `struct.footing_unsupported` error.
- `struct.prestressed_member`: gross (uncracked) sections; a lump-sum
  long-term loss with elastic shortening computed; one depression point at
  midspan or straight strands; normalweight concrete; no Vci / Vcw, stirrup
  design, horizontal shear at the topping, strain compatibility, mild steel,
  sections inside the development length, ledges, bearing, connections or
  handling. Section properties are typed until precast sections are in the
  catalogue (#1209); load factors are plain numbers (no combination engine).
- Beam ends are network nodes of their own (`<beamId>@start`), because one
  edge factor can't split a beam's loads case by case. Open gaps are listed in
  the internal design note, "Foundation gaps found".
