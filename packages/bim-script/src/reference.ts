import { indexNames } from "./function-index";
import { z } from "zod";
import { scriptParameterSchema } from "@permitzip/bim-library";
import { isReadonlyArray, MAX_MERGE_RESOLUTIONS, COMMAND_POINT, LOCKABLE_CATEGORIES, SERVICE_LINE_CODE_POINT, activeServiceRegistry, commandSchema, editDistance, connectorEndTypeTable, type ConnectorEndTypeItem } from "@permitzip/bim-kernel";
import { PACK_READ_POINT, activePackSet, isFirstPartyPackId } from "@permitzip/bim-kernel/packs";
import { KIT_EXAMPLES, KIT_EXAMPLES_PATH } from "./examples";
import { kitExampleSource } from "./example-source";
import { OPT_IN_EXAMPLE_SOURCES } from "./examples.generated";
import { namespacePage, type KitNamespaceQueryResult, type NamespacePageOptions } from "./namespace-page";
import { stepRefusal } from "./output";
import { CONTROL_DECLARATIONS, CONTROL_ENTRIES } from "./reference-controls";
import { SEQUENCE_DECLARATIONS, SEQUENCE_ENTRIES } from "./reference-sequence";
import { KIT_ENTRIES as BASE_KIT_ENTRIES, KIT_NAMESPACE_SEARCH_PREFIXES, KIT_RECIPES, type KitEntry, type KitRecipe } from "./reference-entries";

/**
 * The kit's reference, generated: the kit's functions (`reference-entries`),
 * worked recipes, and every command `ctx.edit` takes, read from the kernel's
 * own zod schemas (and those of the add-ons in force), so a renamed field
 * changes the reference the moment it changes the kernel. Served by the
 * script tools (topic search, one command's fields), emitted as plain
 * markdown (`referenceMarkdown`) and TypeScript declarations
 * (`kitDeclarations`) for agents that run the kit themselves.
 */

const EXTRA_PLUMBING_ENTRIES: readonly KitEntry[] = [
  {
    name: "plumbing.getCodeRules",
    summary: "Return the active project/jurisdiction plumbing code rule thresholds (cleanouts, wet/circuit/island/stack venting, trap to vent distance by trap size (IPC Table 909.1), dry vent rise above the flood level rim, air admittance valve limits, water velocities & PRV, drainage slopes). The plumbing lint rules read these.",
    topics: ["plumbing", "code", "rules", "ipc", "upc", "cleanout", "vent", "velocity", "slope", "settings", "jurisdiction", "trap arm", "trap to vent", "table 909.1", "wet vent", "dry vent", "air admittance valve", "aav"],
    signature: "getCodeRules(ctx: ScriptContext): PlumbingCodeRulesResolved",
    example: `import { defineScript, plumbing } from "@permitzip/bim-script";\nexport default defineScript({\n  kind: "layout",\n  reads: { levels: true },\n  parameters: {},\n  run(ctx) {\n    const rules = plumbing.getCodeRules(ctx);\n    ctx.report("Code rules", { codeBasis: rules.codeBasis, configured: rules.configured });\n  },\n});\n`,
  },
  {
    name: "plumbing.configureCodeRules",
    summary: "Configure project/jurisdiction plumbing code rule overrides on the `plumbing_settings` catalog entry (non-IPC/UPC or firm standards). venting takes the limits the venting lint rules read: trapToVentMaxFtByTrapIn (IPC Table 909.1; replaces the table whole), trapArmMaxFallDiameters (909.2), backToBackWcMinIn (706.3 exception: back-to-back water closets on a double sanitary tee; 0 for none), fixtureOutletToTrapMaxIn (1002.1), wetVentMaxUpstreamFixtures (912.2.1), dryVentMinRiseAboveFloodRimIn (905.4 / 905.5), aavMinAboveDrainIn, aavStackMinAboveFloodRimIn, aavRequireSameFloor and aavRequireOpenAirVent (918), ventUpsizeOverFt (906.2).",
    topics: ["plumbing", "code", "rules", "ipc", "upc", "cleanout", "vent", "wet", "circuit", "island", "stack", "velocity", "slope", "settings", "jurisdiction", "configure", "trap arm", "trap to vent", "table 909.1", "dry vent", "air admittance valve", "aav"],
    signature: "configureCodeRules(ctx: ScriptContext, spec: PlumbingCodeRulesSpec): PlumbingCodeRulesResolved",
    example: `import { defineScript, plumbing } from "@permitzip/bim-script";\nexport default defineScript({\n  kind: "layout",\n  reads: { levels: true },\n  parameters: {},\n  run(ctx) {\n    const rules = plumbing.configureCodeRules(ctx, { codeBasis: "UPC 2021", cleanouts: { maxSpacingFt: 100, maxDirectionChangeDeg: 135 }, water: { maxHotVelocityFps: 5 } });\n    ctx.report("Code rules", { codeBasis: rules.codeBasis, configured: rules.configured });\n  },\n});\n`,
  },
];

const EXTRA_STRUCTURAL_ENTRIES: readonly KitEntry[] = [
  {
    name: "structural.loadCriteria",
    summary: "Read the Structural pack's saved Project gravity criteria by stable model level ID. Returns explicit floor/roof classification, model evidence or unresolved conflicts, superimposed dead/live/roof-live/snow/equipment criteria in psf with source and unset-vs-zero status, orphaned IDs, and the existing model Code of Record's ASCE 7 instrument/edition/source or an explicit unconfigured/unresolved state. It does not apply loads or combinations. Include `slab` and `architecture.roof` for classification evidence. Declare `reads: { levels: true, kinds: [\"service_catalog\", \"determination\"] }`.",
    topics: ["structural", "structural load criteria", "structural loading assumptions", "gravity", "ASCE 7", "code of record", "dead load", "superimposed dead load", "floor live load", "roof live load", "snow load", "equipment allowance", "level", "psf", "unset", "zero", "source", "criteria"],
    signature: "loadCriteria(ctx: ScriptContext, input?: { readonly levelId?: string }): StructuralLoadCriteriaReadResult",
    example: `import { defineScript, structural } from "@permitzip/bim-script";\nexport default defineScript({\n  kind: "layout",\n  reads: { levels: true, kinds: ["service_catalog", "determination", "slab", "architecture.roof"] },\n  parameters: {},\n  run(ctx) {\n    const criteria = structural.loadCriteria(ctx);\n    ctx.report("Structural load criteria and recorded loading standard", criteria);\n  },\n});\n`,
  },
  {
    name: "structural.equipmentMass",
    summary: "Read the effective operating mass of one modeled part using the structural frame's parameter rules. Read both part and part_type. Missing inputs or an invalid mass return null. Confirm which extras are already included before using this as the base for equipmentWeight.",
    topics: ["structural", "equipment", "operating mass", "base weight", "RTU", "instance"],
    signature: "equipmentMass(ctx: ScriptContext, partId: string): Measure | null",
    example: kitExampleSource("structural-equipment-weight"),
  },
  {
    name: "structural.equipmentWeight",
    summary: "Unfactored rooftop equipment gravity load. Supply distinct operating base, curb and accessory masses, plus net concrete fill area after voids, depth and density. Explicit zero masses for absent extras and 'none' for no fill. Use null for unknowns to hold the total. No reactions, capacity checks or model changes.",
    topics: ["structural", "equipment weight", "rooftop unit", "RTU load", "curb weight", "net concrete fill", "accessories", "gravity load", "dead weight"],
    signature: "equipmentWeight(input: EquipmentWeightInput): EquipmentWeightResult",
    example: kitExampleSource("structural-equipment-weight"),
  },
  {
    name: "structural.simpleBeamFromCriteria",
    summary: "After an explicit user/agent request, read one saved level criterion and a supported horizontal model beam, convert psf to plf using the required explicit tributary width, require an explicit simply-supported assertion, and call the existing `struct.simple_beam` calc. Optional E and I must be supplied together; absent stiffness yields statics only. No load combination, self-weight, other criterion, automatic assignment or model mutation is performed. Refuses unset/mismatched criteria, unsupported geometry, equipment allowances and incomplete stiffness. The read scope must include levels, beam, service_catalog and determination.",
    topics: ["structural", "simple beam", "load criteria", "ASCE 7", "tributary width", "statics", "beam span", "E", "I", "explicit calculation", "read only", "no load combinations"],
    signature: "simpleBeamFromCriteria(ctx: ScriptContext, input: { readonly beamId: string; readonly criterion: StructuralLoadCriterionKey; readonly tributaryWidth: Measure; readonly supportCondition: \"simply_supported\"; readonly elasticModulus?: Measure; readonly momentOfInertia?: Measure }): StructuralSimpleBeamFromCriteriaResult",
    example: kitExampleSource("structural-load-criteria-simple-beam"),
  },
  {
    name: "structural.padFootingAssembly",
    summary: "Design or check an isolated pad, base plate and four cast-in rods under a centred steel W or rectangular/square HSS column (round HSS and pipe are UNSUPPORTED). Supply service and strength reactions, soil, materials and imperial or SI units. Runs struct.pad_footing_assembly for bearing, stability, shear, flexure, reinforcement, plate, weld and anchor checks. Auto mode sizes unlocked inputs. Check mode uses supplied sizes. Review detail for limits, failures and missing data. The erection check covers the plate and rods only. The weld and foundation still need review, so the result remains UNVERIFIED even if individual checks pass. Read only.",
    topics: ["structural", "foundation", "pad footing", "spread footing", "isolated footing", "base plate", "anchor rods", "anchor bolts", "ACI 318", "ACI 318-19 chapter 17", "AISC 360", "AISC Design Guide 1", "DG1", "J8", "bearing", "punching", "one-way shear", "flexure", "reinforcement", "sliding", "uplift", "overturning", "surcharge", "auto design", "check", "recheck", "override", "Tekla", "SI", "imperial"],
    signature: "padFootingAssembly(ctx: ScriptContext, input: PadFootingAssemblyInputSpec): PadFootingAssemblyResult",
    example: kitExampleSource("pad-footing-assembly"),
  },
  {
    name: "structural.padFootingAssemblyFromModel",
    summary: "Build a structural.padFootingAssembly input from a centred column, rectangular footing and optional anchor assembly. Check mode reads plan size, type or instance thickness, bars, plate and rods. Supply reactions, soil and materials in base. Include the element ids and referenced types in reads.ids, or include element_type in reads.kinds with the required elements. Read only.",
    topics: ["structural", "pad footing", "base plate", "anchor rods", "model", "recheck", "from model", "input"],
    signature: "padFootingAssemblyFromModel(ctx: ScriptContext, spec: PadFootingFromModelSpec): PadFootingFromModelResult",
    example: kitExampleSource("pad-footing-assembly"),
  },
  {
    name: "structural.applyPadFootingAssembly",
    summary: "Write a calculated pad, bottom-bar note, linked base plate and rods. Omit footing to create one. An existing pad must support that column alone, with matching orientation and elevation. Include referenced types in the read. A scheduled foundation needs a matching pad type first. Check the calculated bars against the schedule. Set allowFootingResize to false to prevent resizing. The stored calculation keeps the original status and survives reopening unless storeRecord is false.",
    topics: ["structural", "pad footing", "base plate", "anchor rods", "apply", "write", "model", "editable results", "calc record", "save", "reopen", "persist", "resize in place", "editor dialog", "Design pad footing"],
    signature: "applyPadFootingAssembly(ctx: ScriptContext, spec: PadFootingApplySpec): PadFootingApplyResult",
    example: kitExampleSource("pad-footing-assembly"),
  },
  {
    name: "structural.padFootingAssemblyStale",
    summary: "Compare the stored design with the footing, column and assembly. Include the footing type in the read. Supply input to check the saved inputs too. If stale, rebuild the input with padFootingAssemblyFromModel and recheck with padFootingAssembly. Read only.",
    topics: ["structural", "pad footing", "stale", "recheck", "fingerprint", "revision", "manual edit"],
    signature: "padFootingAssemblyStale(ctx: ScriptContext, spec: { readonly footing: string; readonly column?: string; readonly input?: PadFootingAssemblyInputSpec }): PadFootingStaleResult",
    example: kitExampleSource("pad-footing-assembly"),
  },
];

const EXTRA_BUILDING_ENTRIES: readonly KitEntry[] = [
  {
    name: "building.lockableCategories",
    summary: `List every canonical view category accepted by \`building.lockCategory\` and \`lock_category\`: ${LOCKABLE_CATEGORIES.join(", ")}.`,
    topics: ["lock", "category", "lockable", "freeze", "protect", "sections", "elevations", "callouts", "canonical"],
    signature: "lockableCategories(): readonly LockableCategory[]",
    example: `import { defineScript, building } from "@permitzip/bim-script";\nexport default defineScript({\n  kind: "layout",\n  reads: { levels: true },\n  parameters: {},\n  run(ctx) {\n    const cats = building.lockableCategories();\n    ctx.report("Lockable categories", cats);\n  },\n});\n`,
  },
  {
    name: "building.inspectAssembly",
    summary: "Inspect the resolved envelope assembly & thermal metadata of a wall, slab, roof, ceiling, opening, or `element_type` (authored U-factor, R-value, SHGC, material conductivity/density/specific heat, layer-set id and its R/U from its layers, `boundary.condition` override). `effective` is the U/R EnergyPlus gets and where it came from (authored, layer set, material, default); `incompleteFields` names every missing piece in words, including each layer-set layer with no conductivity, and is empty only when nothing is missing.",
    topics: ["envelope", "assembly", "thermal", "inspect", "r-value", "u-value", "shgc", "material", "thermal mass", "layers", "incomplete", "boundary", "energyplus", "architecture"],
    signature: "inspectAssembly(ctx: ScriptContext, elementOrTypeId: string): AssemblyThermalInspection",
    example: `import { defineScript, building, units } from "@permitzip/bim-script";\nexport default defineScript({\n  kind: "layout",\n  reads: { levels: true, kinds: ["wall", "element_type"] },\n  parameters: {},\n  run(ctx) {\n    const wallId = building.wall(ctx, { level: "L1", from: { x: units.ft(0), y: units.ft(0) }, to: { x: units.ft(20), y: units.ft(0) }, thickness: units.in(8), material: "architecture.cmu_8" });\n    const info = building.inspectAssembly(ctx, wallId);\n    ctx.report("Assembly thermal", { materialId: info.materialId, effective: info.effective, incompleteFields: info.incompleteFields });\n  },\n});\n`,
  },
];

const UPDATED_ENTRY_OVERRIDES: ReadonlyMap<string, KitEntry> = new Map<string, KitEntry>([
  [
    "building.materials",
    {
      name: "building.materials",
      summary: "List every material registered in the active add-ons (`kernel.material`), with visual poché and building-envelope thermal-mass properties (`thermalConductivityWPerMK`, `densityKgPerM3`, `specificHeatJPerKgK`, `shgc`). Pass `ctx` to list the model's own project materials (`rendering.defineMaterial`) too, after the add-ons'.",
      signature: "materials(ctx?: ScriptContext): readonly { readonly id: string; readonly name: string; readonly category?: string; readonly color: string; readonly pattern?: string; readonly thermalConductivityWPerMK?: number; readonly densityKgPerM3?: number; readonly specificHeatJPerKgK?: number; readonly shgc?: number }[]",
      example: `import { defineScript, building } from "@permitzip/bim-script";\nexport default defineScript({\n  kind: "layout",\n  reads: { levels: true },\n  parameters: {},\n  run(ctx) {\n    const mats = building.materials();\n    if (mats.length === 0) throw new Error("expected architectural materials");\n    ctx.report("Materials", { count: mats.length });\n  },\n});\n`,
      topics: ["material", "color", "texture", "poche", "thermal", "thermal mass", "specific heat", "density", "conductivity", "envelope", "architecture"],
    },
  ],
  [
    "building.lockCategory",
    {
      name: "building.lockCategory",
      summary: `Lock or unlock an entire canonical view category across the model. Validated up front against \`building.lockableCategories()\` (${LOCKABLE_CATEGORIES.join(", ")}) with "Did you mean ...?" hints on typos.`,
      signature: "lockCategory(ctx: ScriptContext, category: string, locked?: boolean): void",
      example: `import { defineScript, building } from "@permitzip/bim-script";\nexport default defineScript({\n  kind: "layout",\n  reads: { levels: true },\n  parameters: {},\n  run(ctx) {\n    building.lockCategory(ctx, "lighting_fixtures", true);\n    building.lockCategory(ctx, "sections", true);\n  },\n});\n`,
      topics: ["lock", "category", "freeze", "protect", "sections", "elevations", "callouts", "canonical", "lockable"],
    },
  ],
  [
    "building.siteLocation",
    {
      name: "building.siteLocation",
      summary: "Reads the model's site geographic location, climate/weather reference, design-day conditions, Plan North vs True North (`trueNorthDeg`, `planNorthLabel`, `isRotatedFromTrueNorth`), and derived ISA barometric pressure.",
      signature: "siteLocation(ctx: ScriptContext): SiteLocationReport",
      example: `import { defineScript, building } from "@permitzip/bim-script";\nexport default defineScript({\n  kind: "layout",\n  reads: { levels: true },\n  parameters: {},\n  run(ctx) {\n    const site = building.siteLocation(ctx);\n    ctx.report("Site", { trueNorthDeg: site.trueNorthDeg, planNorthLabel: site.planNorthLabel, barometricPressurePa: site.barometricPressurePa });\n  },\n});\n`,
      topics: ["site", "location", "latitude", "longitude", "elevation", "climate", "weather", "epw", "design day", "barometric pressure", "plan north", "true north", "orientation", "thermal"],
    },
  ],
  [
    "building.spaceBoundaries",
    {
      name: "building.spaceBoundaries",
      summary: "Extracts deterministic 3D analytical space boundaries (walls, floors, roofs/ceilings, virtual air-walls / adiabatic overrides via `boundaryOverride` & `adjacency.kind === \"air_boundary\"`, Open-to-Below voids via `spaceRole === \"void_open_to_below\"` + `verticalVoidLinks` + `excludedVoidAreaM2` / `occupiedFloorAreaM2`, hosted window/door sub-surfaces, outward normals, net/gross areas, WWR, watertight closure, reflex corners, and shading overhangs) for one space or the whole model.",
      signature: "spaceBoundaries<T extends string | undefined = undefined>(ctx: ScriptContext, spaceId?: T): T extends string ? SpaceAnalyticalBoundaries : BuildingSpaceBoundariesReport",
      example: `import { defineScript, building } from "@permitzip/bim-script";\nexport default defineScript({\n  kind: "layout",\n  reads: { levels: true, kinds: ["space", "wall", "slab", "opening"] },\n  parameters: {},\n  run(ctx) {\n    const bounds = building.spaceBoundaries(ctx);\n    ctx.report("Envelope totals", { totals: bounds.totals, verticalVoidLinks: bounds.verticalVoidLinks.length });\n  },\n});\n`,
      topics: ["space", "boundaries", "3d surfaces", "envelope", "wwr", "window to wall ratio", "watertight", "convexity", "shading", "energyplus", "thermal", "air wall", "air_boundary", "adiabatic", "open to below", "void_open_to_below", "boundaryOverride"],
    },
  ],
  [
    "mechanical.envelopeSchedule",
    {
      name: "mechanical.envelopeSchedule",
      summary: "Extracts the EnergyPlus 26.1-synced ASHRAE 90.1 / 183 building envelope schedule (`assemblies` with U-factor, R-eff, SHGC, `thermalMassMode`, `heatCapacityJPerM2K`, EnergyPlus construction names, `byOrientation` and per-surface `surfaces` separating `planNorthLabel` from `trueAzimuthDeg` / `trueCardinal`, Climate Zone prescriptive checks) and per-space HVAC load assumptions (LPD, EPD, occupancy, infiltration ACH, OA, setpoints, compiled epJSON digest). `spaceAssumptions[].gainHours` gives the hours each room's people, lights and equipment run on a cooling design day and whether the room, its unit or nothing set them; see the `load-assumptions` example. `spaceAssumptions[].use` names the built-in use a room's defaults follow, or in `problem` why none matched; see `library-use-loads`. Pass `codeBasis: \"iecc_2021\"` with `occupancy: \"group_r\"` to check against IECC 2021 Tables C402.1.4 and C402.4 (mass walls found from the assembly, glass walls counted as fenestration, WWR 30 %); `simulationBasis.codeLimits` names the tables and `simulationBasis.climateZoneSource` says whether the zone was authored, overridden, taken from a weather station, estimated from the nearest reference station, or assumed (with a warning).",
      signature: "envelopeSchedule(ctx: ScriptContext, spec?: BuildingEnvelopeScheduleSpec): BuildingEnvelopeScheduleResult",
      example: `import { defineScript, mechanical } from "@permitzip/bim-script";\nexport default defineScript({\n  kind: "route",\n  reads: { levels: true, kinds: ["space", "zone", "wall", "opening", "slab", "architecture.roof", "load_point"], calc: ["mech.building_envelope_summary"] },\n  parameters: {},\n  run(ctx) {\n    const env = mechanical.envelopeSchedule(ctx);\n    ctx.report("Envelope & EnergyPlus basis", { wwrPct: env.overallWwrPct, uaBtuhF: env.totalUaBtuhPerF, assemblies: env.assemblies.length });\n  },\n});\n`,
      topics: ["mechanical", "hvac", "envelope", "iecc", "iecc 2021", "c402", "code basis", "climate zone", "group r", "multifamily", "curtain wall", "ashrae 90.1", "ashrae 183", "wwr", "u-factor", "r-value", "shgc", "thermal mass", "thermalMassMode", "heatCapacityJPerM2K", "plan north", "true north", "trueAzimuthDeg", "surfaces", "energyplus", "load assumptions", "infiltration", "lpd", "epd", "plug load", "occupancy hours", "gain hours"],
    },
  ],
]);

const EXTRA_THERMAL_ENTRIES: readonly KitEntry[] = [
  {
    name: "ctx.analyze",
    summary: "Queue an external host-executed simulation or analysis run (e.g. `engine: \"energyplus_native\"`) with optional model writeback; up to 8 analyses per script.",
    topics: ["analyze", "analysis", "simulation", "energyplus", "thermal", "external", "worker", "writeback"],
    signature: "analyze(request: ScriptAnalysisRequest): void",
    example: `import { defineScript } from "@permitzip/bim-script";\nexport default defineScript({\n  kind: "route",\n  reads: { all: true },\n  parameters: {},\n  run(ctx) {\n    ctx.analyze({ engine: "energyplus_native", label: "Design-day load check", options: { designDayOnly: true }, writeback: false });\n  },\n});\n`,
  },
  {
    name: "thermal.compileEpJson",
    summary: "Check `summary.valid` and `summary.validationErrors` before simulation. Adjacent vertices less than 10 mm apart can collapse a surface in EnergyPlus. Validation follows EnergyPlus vertex removal order. A surface that cannot retain three distinct vertices fails validation. Other short edges produce warnings. Set infiltrationAch (0–50 air changes per hour) for a trial envelope rate, or omit it to preserve space values. Compile the current working model into a deterministic EnergyPlus 26.1 epJSON document with thermal-mass constructions, True North orientation, optional detailed `AirLoopHVAC`/`PlantLoop` topology (`hvacMode: \"auto\" | \"detailed\"`, `hvacOptions`), and offline 8,760-hr EPW RunPeriod synthesis (`annual: true | { weatherRef, beginMonth, beginDay, endMonth, endDay }`). On a cooling design day and in a weather-file run, people, lights and equipment follow the operating schedule of the unit the room's zone names; without one they run all day. Walls, roofs and slabs with a `material.layer_set` compile layer by layer; glass walls compile as windows. `summary.climate` says where the climate zone came from and `summary.defaultDesignDays` whether generic design days were used (both also in `warnings`); `summary.annualWeather` names the station an annual run uses. `summary.digest` (sha256:...) changes with the annual weather and run period. `summary.hvacTopology.equipment` lists every air handler and zone unit with the zones it went to: those it serves (links, `servedBy`, connected diffusers), else, for a zone unit, the room it sits in. A ducted DX unit serving several zones (a split, an RTU) is ONE `AirLoopHVAC` with one `AirLoopHVAC:UnitarySystem` and a constant-volume terminal per zone; a packaged terminal unit (PTAC, VPAK) is `ZoneHVAC:PackagedTerminalHeatPump` only when its data says heat pump, else `ZoneHVAC:PackagedTerminalAirConditioner` with its stated heat. Each row has `systemObject`, `terminals`, `controlZone` (and why), `heating`, and `sizing`: whether capacity, airflow and efficiency are hard-sized from product data (`PartBuilder.hvacRatings`) or autosized. A unit it can't map, or whose heating is unknown, has `unmapped` with why. A window across a room line is written once per room, the part on each room's wall; one reaching past its wall surface (above a ceiling) is cut to fit. Each such part is a row of `summary.openingFits` and a warning: none is dropped. A room split into sub-rooms is written as its sub-rooms' zones only, never as a zone beside them: `summary.splitRooms` lists each with the zones that hold it, and `counts.zones` leaves it out. Each zone's design outdoor air is the governing ventilation result (Voz) when the ventilation calculation has one: `summary.designOutdoorAir` lists the flow and its `source` per zone. `summary.nativeLoadBasis` says what a native run of the document returns: `\"coil_with_ventilation\"` (a design-day run in `ideal_loads` mode: coil loads with outdoor air and a latent load solved at `indoorRelativeHumidity`, default 0.5) or `\"zone\"` (the room's sensible load only).",
    topics: ["thermal", "energyplus", "epjson", "compile", "envelope", "hvac", "airloop", "plantloop", "hvacMode", "annual", "epw", "weather", "loads", "thermal mass", "true north", "zone mapping", "vpak", "ptac", "pthp", "unitary system", "air loop", "hard-sized", "autosize", "unmapped equipment", "outdoor air", "ventilation", "voz", "loadBasis", "indoor humidity"],
    searchPhrases: ["energyplus short edge", "coincident vertices", "degenerate surface", "interzone wall", "interzone walls", "infiltration", "air changes per hour", "infiltration ACH", "zero infiltration", "window larger than wall", "window across two rooms", "opening too much area for base surface", "split room zones", "room split into sub-rooms energy model", "parent room counted twice", "outdoor air in the energy model", "DesignSpecification:OutdoorAir"],
    signature: "compileEpJson(ctx: ScriptContext, spec?: CompileEpJsonSpec): CompileEpJsonResult",
    example: `import { defineScript, thermal } from "@permitzip/bim-script";\nexport default defineScript({\n  kind: "route",\n  reads: { all: true },\n  parameters: {},\n  run(ctx) {\n    const compiled = thermal.compileEpJson(ctx, { hvacMode: "auto", annual: { weatherRef: "4A" }, includeEpJson: false });\n    ctx.report("epJSON summary", { digest: compiled.summary.digest, valid: compiled.summary.valid, hvacTopology: compiled.summary.hvacTopology, annualRunPeriod: compiled.summary.annualRunPeriod, openingFits: compiled.summary.openingFits, zones: compiled.summary.counts.zones, splitRooms: compiled.summary.splitRooms });\n  },\n});\n`,
  },
  {
    name: "thermal.returnPlenum",
    summary: "Draws an unconditioned ceiling space above rooms on one level. Each room takes `ceilingHeight` as its ceiling. The plenum extends up by `depth`. In EnergyPlus auto mode check `summary.hvacTopology.returnPlenums` for the room paths. Draw one plenum per loop. Name direct returns in `ductedRooms`. Set `lightingToReturnPct` from lighting data. A run reports the sensible change to the outlet in `hvacSystems[].returnPlenums[].heatPickupW`. Check recirculation and relief separately from outdoor air. For a separate selection at the same hour pass only verified positive recirculated gain as `plenumHeat: units.of('thermal_power', watts, 'W')`. A bare number means Btu/h. Do not add the same heat twice. Read all elements. Needs licensed review.",
    topics: ["thermal", "energyplus", "return plenum", "ceiling plenum", "plenum return", "return air", "ducted return", "AirLoopHVAC:ReturnPlenum", "plenum heat", "lighting heat", "space role", "coil load"],
    searchPhrases: ["return air plenum", "plenum heat pickup", "open plenum return", "ceiling space return air", "heat gain in the return air"],
    signature: "returnPlenum(ctx: ScriptContext, spec: ReturnPlenumSpec): ReturnPlenumPlaced",
    example: kitExampleSource("return-plenum"),
  },
  {
    name: "thermal.roomGainSchedule",
    summary: "Sets when rooms' people, lights and equipment run on a cooling design day and in a weather-file run, for the load calculation and the EnergyPlus export alike. Rooms without a setting follow the operating schedule of the unit their thermal zone names. Pass `\"always_on\"` for a room that runs all night, such as a server room, an operating schedule's key for other hours, or null to follow the unit again. Add `only` to set the hours of the people, the lights or the equipment alone. In the editor these are the room's `Hours of people, lights and equipment`, `Hours of people`, `Hours of lights` and `Hours of equipment`.",
    topics: ["thermal", "energyplus", "internal gains", "occupancy", "schedule", "server room", "24 hours", "always on", "people", "lights", "equipment", "design day", "peak load"],
    searchPhrases: ["keep a room's gains on all day", "server room runs all night", "occupancy hours for a cooling load", "room schedule different from the unit"],
    signature: "roomGainSchedule(ctx: ScriptContext, spec: RoomGainScheduleSpec): void",
    example: kitExampleSource("room-gain-hours"),
  },
  {
    name: "thermal.exportEpJson",
    summary: "Queue a downloadable EnergyPlus 26.1 `.epjson` file export via `EXPORT_TARGET_POINT` (`target: \"epjson\"`) for the whole model or a single level. Set `indoorRelativeHumidity` to the same dehumidification fraction used for compilation and simulation (default 0.5).",
    topics: ["thermal", "energyplus", "epjson", "export", "download", "hvac", "simulation"],
    signature: "exportEpJson(ctx: ScriptContext, spec?: ExportEpJsonSpec): ScriptExportRequest",
    example: `import { defineScript, thermal } from "@permitzip/bim-script";\nexport default defineScript({\n  kind: "route",\n  reads: { all: true },\n  parameters: {},\n  run(ctx) {\n    thermal.exportEpJson(ctx, { fileName: "building-model.epjson" });\n  },\n});\n`,
  },
  {
    name: "thermal.runEnergyPlus",
    searchPhrases: ["infiltration", "air changes per hour", "ACH", "run energyplus", "energyplus infiltration", "envelope infiltration", "latent load from energyplus", "native loads zone or coil", "outdoor air in energyplus loads", "writeback skipped"],
    summary: "Pass infiltrationAch (0–50) to replace space rates for this run, with zero for interior zones. Ventilation stays separate. Queue a host-executed native EnergyPlus 26.1 simulation (`engine: \"energyplus_native\"`) with optional `hvacMode` (`\"ideal_loads\" | \"auto\" | \"detailed\"`), `annual: true`, design-day or weather-file run periods, and approval-gated per-space load writeback (`calculationMethod: \"energyplus_native\"`). The result's summary says what each space's loads cover: `loadBasis: \"coil_with_ventilation\"` (a design-day run in `ideal_loads` mode: sensible, latent and `outdoorAirM3PerS` read from EnergyPlus at the cooling peak, outdoor-air load included) or `\"zone\"` (the room's sensible load only). A value EnergyPlus did not report is `null` with the reason in `unavailable`, never estimated. Writeback writes coil-side loads only; other spaces are listed in `writebackSkipped` with the reason. Run the energyplus-coil-loads example. With real HVAC (`hvacMode: \"auto\"`) a design-day run also returns `hvacSystems`, one per air loop: total, sensible and latent coil load at the peak against the published capacity at the same entering air, stage and runtime, air states at each node, outdoor air delivered, hours in each reheat mode, and unmet hours per zone. Example rtu-real-performance.",
    topics: ["thermal", "energyplus", "run", "simulate", "hvac", "hvacMode", "annual", "loads", "cooling", "heating", "writeback", "design day", "epw", "weather", "latent", "outdoor air", "loadBasis", "coil load", "unavailable"],
    signature: "runEnergyPlus(ctx: ScriptContext, spec?: RunEnergyPlusSpec): ScriptAnalysisRequest",
    example: `import { defineScript, thermal } from "@permitzip/bim-script";\nexport default defineScript({\n  kind: "route",\n  reads: { all: true },\n  parameters: {},\n  run(ctx) {\n    thermal.runEnergyPlus(ctx, { label: "Zero infiltration trial", infiltrationAch: 0, hvacMode: "auto", annual: true, writeback: false });\n  },\n});\n`,
  },
  {
    name: "thermal.unitAirStates",
    summary: "Read the saved EnergyPlus result of one packaged unit. Use `reads: { all: true }` to check the saved inputs against the whole model. `values` has the air leaving each section (dry bulb, wet bulb, humidity ratio, relative humidity, airflow), coil total and sensible, and fan power, by section id and mode: cooling, subcooling, hot_gas_reheat, economizer, heating. Units are SI. A value or mode the run did not give is `null` with its `reason`, never zero. `parts` names the EnergyPlus object behind each section, read from the exported document. `status` is `current`, `out_of_date` (an input changed after the run) or `not_simulated`. Save one with `thermal.runEnergyPlus(ctx, { hvacMode: \"auto\", writeback: true })`. The part type needs its sections (`parts.unitAirPath`). The same record fills the state point sheet.",
    topics: ["thermal", "energyplus", "state points", "air states", "rooftop unit", "packaged unit", "coil", "reheat", "economizer", "fan power", "out of date", "saved result", "simulation result"],
    searchPhrases: ["state point table", "leaving air temperature by mode", "which energyplus object is the coil", "is the simulation out of date", "dehumidification with reheat results"],
    signature: "unitAirStates(ctx: ScriptContext, unit: string | { id: string }): UnitAirStatesSummary",
    example: `import { defineScript, thermal } from "@permitzip/bim-script";\nexport default defineScript({\n  kind: "route",\n  reads: { all: true },\n  parameters: {},\n  run(ctx) {\n    const units = ctx.model.ofKind("part").filter((p) => p.mark === "RTU-1");\n    const [unit] = units;\n    if (!unit || units.length !== 1) {\n      ctx.report("RTU-1 air states", { issue: unit ? "More than one part is marked RTU-1. Select a unit by ID." : "Place RTU-1 first." });\n      return;\n    }\n    const { status, run, values } = thermal.unitAirStates(ctx, unit.id);\n    ctx.report("RTU-1 air states", { status, run, cooling: values.filter((v) => v.mode === "cooling") });\n  },\n});\n`,
  },
  {
    name: "thermal.verifyEquipmentCutSheet",
    summary: "Synchronously verify every `PerformanceCurve` authored on a `part_type` and its composable `sections` (structural validity, physical bounds, monotonicity, and optional manufacturer cut-sheet operating points).",
    topics: ["thermal", "energyplus", "cut sheet", "verify", "curve", "performance curve", "chiller", "fan", "coil", "monotonic", "part_type", "sections"],
    signature: "verifyEquipmentCutSheet(ctx: ScriptContext, partTypeId: string, checkPoints?: CutSheetCheckPointsInput): CutSheetVerificationResult",
    example: `import { defineScript, thermal } from "@permitzip/bim-script";\nexport default defineScript({\n  kind: "route",\n  reads: { all: true },\n  parameters: {},\n  run(ctx) {\n    const check = thermal.verifyEquipmentCutSheet(ctx, "showcase:dc-chiller-air@1");\n    ctx.report("Cut-sheet verification", { ok: check.ok, curvesEvaluated: check.curvesEvaluated, summary: check.summary });\n  },\n});\n`,
  },
  {
    name: "thermal.listWeatherStations",
    summary: "Return the 8 built-in offline ASHRAE 169 climate-zone EPW starter weather station descriptors (`ref`, `climateZone`, `city`, `region`, `wmoStation`, `latitudeDeg`, `longitudeDeg`).",
    topics: ["thermal", "energyplus", "weather", "epw", "climate zone", "ashrae", "station", "annual", "offline"],
    signature: "listWeatherStations(): readonly WeatherStationDescriptor[]",
    example: `import { defineScript, thermal } from "@permitzip/bim-script";\nexport default defineScript({\n  kind: "layout",\n  reads: { levels: true },\n  parameters: {},\n  run(ctx) {\n    const stations = thermal.listWeatherStations();\n    ctx.report("Built-in EPW stations", { count: stations.length, zones: stations.map((s) => s.climateZone) });\n  },\n});\n`,
  },
  {
    name: "thermal.siteClimate",
    summary: "The climate zone every thermal read uses for this model's site, and where it came from: `authored` (site.climate.climateZone), `weather_station` (the pinned built-in station), `nearest_reference_station` (estimated from the site's latitude/longitude, within 150 km), or `assumed_default` (4A, with a loud CLIMATE ZONE NOT SET warning). Show `warning` beside any number that uses the zone.",
    topics: ["thermal", "climate zone", "climate", "latitude", "longitude", "weather", "station", "assumed", "warning", "ashrae 169", "iecc"],
    signature: "siteClimate(ctx: ScriptContext): ResolvedSiteClimate",
    example: `import { defineScript, thermal } from "@permitzip/bim-script";\nexport default defineScript({\n  kind: "layout",\n  reads: { all: true },\n  parameters: {},\n  run(ctx) {\n    const climate = thermal.siteClimate(ctx);\n    ctx.report("Site climate", { zone: climate.climateZone, source: climate.source, warning: climate.warning ?? null });\n  },\n});\n`,
  },
  {
    name: "thermal.envelopeCodeLimits",
    summary: "The prescriptive envelope limits a code basis gives for a climate zone: `codeBasis: \"iecc_2021\"` reads IECC 2021 Table C402.1.4 (walls by mass / metal building / metal-framed / wood-framed and other, roofs, floors, slab F-factor, doors), Table C402.4 (fenestration U and SHGC) and C402.4.1 (30 % WWR, 40 % with daylight controls in zones 0 to 6), in the `group_r` or `all_other` column, with the C402.1.3 R-value words; `\"ashrae_90_1_2019\"` gives the 90.1 nonresidential row in the same shape. `clauses` names the tables. Values are for licensed review against the adopted edition and its amendments; the Florida Building Code, Energy Conservation is not encoded.",
    topics: ["thermal", "envelope", "iecc", "iecc 2021", "c402", "c402.1.4", "c402.1.3", "c402.4", "group r", "multifamily", "climate zone", "ashrae 90.1", "u-factor", "shgc", "wwr", "mass wall", "code limits", "energy code"],
    signature: "envelopeCodeLimits(spec: { readonly codeBasis: EnvelopeCodeBasis; readonly climateZone: string; readonly occupancy?: EnvelopeOccupancy }): EnvelopeCodeLimitSet",
    example: `import { defineScript, thermal } from "@permitzip/bim-script";\nexport default defineScript({\n  kind: "layout",\n  reads: { levels: true },\n  parameters: {},\n  run(ctx) {\n    const iecc = thermal.envelopeCodeLimits({ codeBasis: "iecc_2021", climateZone: "1A", occupancy: "group_r" });\n    ctx.report("IECC 2021 CZ 1A Group R", { massWall: iecc.wallMaxUIp.mass, roof: iecc.roofMaxUIp.insulation_above_deck, windowU: iecc.windowMaxUIp, shgc: iecc.windowMaxShgc, wwr: iecc.maxWwrPct, clauses: iecc.clauses });\n  },\n});\n`,
  },
  {
    name: "thermal.compareScenarios",
    summary: "Purely compare the working baseline model against N `ScenarioOverlay` design alternatives (envelope UA/WWR, peak cooling/heating loads, annual EUI, energy cost savings, quantity deltas, and optional simple payback) without mutating the model.",
    topics: ["thermal", "energyplus", "scenario", "ScenarioOverlay", "compare", "eui", "payback", "alternatives", "what-if", "envelope", "annual"],
    signature: "compareScenarios(ctx: ScriptContext, scenarios: readonly ScenarioOverlay[], opts?: CompareScenariosOptions): ScenarioComparisonReport",
    example: `import { defineScript, thermal } from "@permitzip/bim-script";\nexport default defineScript({\n  kind: "route",\n  reads: { all: true },\n  parameters: {},\n  run(ctx) {\n    const report = thermal.compareScenarios(ctx, [{ scenario: { id: "high-perf-glass", label: "Triple Low-E Glazing", kind: "alternative" }, selectors: [{ where: { kind: "opening" }, values: { "architecture.thermal_transmittance": 1.25, "architecture.shgc": 0.24 } }] }]);\n    ctx.report("Scenario EUI ranking", { rankedByEui: report.rankedByEui, scenarios: report.scenarios.map((s) => ({ id: s.id, euiDelta: s.siteEuiDeltaKbtuPerFt2Yr, savingsUsd: s.annualEnergyCostSavingsUsd })) });\n  },\n});\n`,
  },
  {
    name: "thermal.applyScenario",
    summary: "Translate a chosen `ScenarioOverlay` into undoable kernel edits via `buildApplyScenarioCommands` and queue every step onto `ctx.edit(...)`.",
    topics: ["thermal", "energyplus", "scenario", "ScenarioOverlay", "apply", "undoable", "alternative", "what-if"],
    signature: "applyScenario(ctx: ScriptContext, overlay: ScenarioOverlay): ApplyScenarioResult",
    example: `import { defineScript, thermal } from "@permitzip/bim-script";\nexport default defineScript({\n  kind: "route",\n  reads: { all: true },\n  parameters: {},\n  run(ctx) {\n    const applied = thermal.applyScenario(ctx, { scenario: { id: "high-perf-glass", label: "Triple Low-E Glazing", kind: "alternative" }, selectors: [{ where: { kind: "opening" }, values: { "architecture.thermal_transmittance": 1.25, "architecture.shgc": 0.24 } }] });\n    ctx.report("Applied scenario", applied);\n  },\n});\n`,
  },
  {
    name: "thermal.upsertSchedule",
    summary: "Save or update a project-embedded `OperatingSchedule` on `organizationOf(model)` via `upsert_operating_schedule` through `ctx.edit(...)`.",
    topics: ["thermal", "energyplus", "schedule", "OperatingSchedule", "upsert", "occupancy", "availability", "organization"],
    signature: "upsertSchedule(ctx: ScriptContext, schedule: OperatingSchedule): UpsertScheduleResult",
    example: `import { defineScript, thermal } from "@permitzip/bim-script";\nexport default defineScript({\n  kind: "layout",\n  reads: { all: true },\n  parameters: {},\n  run(ctx) {\n    thermal.upsertSchedule(ctx, { id: "occ_office", name: "Office Occupancy", valueType: "fraction", rules: [{ dayTypes: ["weekday"], periods: [{ untilHour: 8, value: 0 }, { untilHour: 18, value: 1 }, { untilHour: 24, value: 0 }] }, { dayTypes: ["all_other_days"], periods: [{ untilHour: 24, value: 0 }] }] });\n  },\n});\n`,
  },
  {
    name: "thermal.upsertCurve",
    summary: "Save or update a project-embedded shared `PerformanceCurve` on `organizationOf(model)` via `upsert_performance_curve` through `ctx.edit(...)`.",
    topics: ["thermal", "energyplus", "curve", "PerformanceCurve", "upsert", "quadratic", "cubic", "biquadratic", "table_lookup", "organization"],
    signature: "upsertCurve(ctx: ScriptContext, key: string, curve: PerformanceCurve, name?: string): UpsertCurveResult",
    example: `import { defineScript, thermal } from "@permitzip/bim-script";\nexport default defineScript({\n  kind: "layout",\n  reads: { all: true },\n  parameters: {},\n  run(ctx) {\n    thermal.upsertCurve(ctx, "chiller_eir_fplr", { kind: "quadratic", independentVar: "part_load_ratio", dependentVar: "eir_fplr", coefficients: [0.16, 0.34, 0.5], minX: 0.1, maxX: 1.0 }, "Chiller EIR-f(PLR)");\n  },\n});\n`,
  },
  {
    name: "thermal.listPerformanceData",
    summary: "Read all project-embedded `OperatingSchedule` and `PerformanceCurve` records stored on `organizationOf(model)` in deterministic key order.",
    topics: ["thermal", "energyplus", "schedule", "curve", "performance", "list", "organization", "OperatingSchedule", "PerformanceCurve"],
    signature: "listPerformanceData(ctx: ScriptContext): PerformanceDataSummary",
    example: `import { defineScript, thermal } from "@permitzip/bim-script";\nexport default defineScript({\n  kind: "layout",\n  reads: { all: true },\n  parameters: {},\n  run(ctx) {\n    const data = thermal.listPerformanceData(ctx);\n    ctx.report("Performance data", { schedules: data.schedules.map((s) => s.key), curves: data.curves.map((c) => c.key) });\n  },\n});\n`,
  },
];

const EXTRA_MECHANICAL_ENTRIES: readonly KitEntry[] = [
  {
    name: "mechanical.linkSystems",
    summary: "Queue a logical or control mechanical `create_service_link` (`adapter: \"mechanical\"`) connecting upstream equipment (DOAS, Chiller, Boiler, BMS Controller) to downstream equipment (AHU coils, VAV reheat, terminals) with optional `sourcePort`, `role`, and `design` metadata. From an air source (an air handler, rooftop unit, fan or ERV: equipment with air duct connections) each member takes its air through one of its own air duct connectors: a member with none (a wall control, a part with no duct connection) is refused, naming the member, the connectors it has and the ways out (give its type a duct connector, leave it off, or, for a control signal, link it with `design: { kind: \"control\" }` or `controls.link`). A member named by its placed part with several air connectors gets the one the source can serve when only one carries an air the source offers and is not open to outdoors by design (a wall cap's or intake hood's duct collar, not its mouth); otherwise name it with `{ part, connector }`. A source that is not an air source (a chiller, a controller) makes a logical link, unchecked. A control or signal link carries no air, so its members need no duct connector.",
    topics: ["mechanical", "hvac", "link", "service_link", "doas", "ahu", "chiller", "boiler", "bms", "controls", "hydronic", "schematic", "topology", "coupling", "erv", "ventilation", "served by", "wall cap", "intake hood", "no mechanical connector to serve", "link member", "air source"],
    signature: "linkSystems(ctx: ScriptContext, spec: LinkMechanicalSystemsSpec): LinkMechanicalSystemsResult",
    example: `import { defineScript, equipment, mechanical, units } from "@permitzip/bim-script";\nexport default defineScript({\n  kind: "route",\n  reads: { levels: true },\n  parameters: {},\n  run(ctx) {\n    const rtu = equipment.place(ctx, { level: "L1", type: "builtin:rtu-5-ton@1", at: { x: units.ft(10), y: units.ft(10) }, mark: "RTU-1" });\n    const vav = equipment.place(ctx, { level: "L1", type: "builtin:vav-8@1", at: { x: units.ft(25), y: units.ft(10) }, mark: "VAV-1" });\n    mechanical.linkSystems(ctx, { sourceId: rtu.id, sourcePort: "supply", members: [{ elementId: vav.id, connector: "inlet" }], description: "Primary air feed", design: { kind: "flow", service: "supply_air", flowCfm: 1200, label: "SA" } });\n  },\n});\n`,
  },
  {
    name: "mechanical.createSchematicView",
    summary: "Create a live composable mechanical schematic view (`\"hydronic_schematic\"` or `\"hvac_system_schematic\"`) via `create_view` with `showInternalSections`, `showControls`, and `systemScope` diagram hints. A unit whose part has an air path (`parts.unitAirPath`) draws as a cutaway; one that keeps its design load (`mechanical.selectUnit` with `saveToUnit`) also gets numbered air states, airflows at its openings and a table of them, solved from its capacity tables each time. The HVAC system schematic also tags the model's control points (`controls.addPoints`) at their devices, with a signal line to each controller.",
    topics: ["airside schematic", "unit schematic", "state points", "air states", "mechanical", "hvac", "schematic", "diagram", "hydronic_schematic", "hvac_system_schematic", "cutaway", "sections", "controls", "control point tags", "view"],
    signature: "createSchematicView(ctx: ScriptContext, spec: CreateMechanicalSchematicViewSpec): CreateMechanicalSchematicViewResult",
    example: `import { defineScript, mechanical } from "@permitzip/bim-script";\nexport default defineScript({\n  kind: "layout",\n  reads: { levels: true },\n  parameters: {},\n  run(ctx) {\n    mechanical.createSchematicView(ctx, { kind: "hvac_system_schematic", name: "HVAC System Schematic", showInternalSections: true, showControls: true });\n  },\n});\n`,
  },
];

export const KIT_ENTRIES: readonly KitEntry[] = [
  ...BASE_KIT_ENTRIES.map((e) => UPDATED_ENTRY_OVERRIDES.get(e.name) ?? e),
  ...EXTRA_PLUMBING_ENTRIES,
  ...EXTRA_STRUCTURAL_ENTRIES,
  ...EXTRA_BUILDING_ENTRIES,
  ...EXTRA_MECHANICAL_ENTRIES,
  ...CONTROL_ENTRIES,
  ...SEQUENCE_ENTRIES,
  ...EXTRA_THERMAL_ENTRIES,
];

let functions: ReturnType<typeof indexNames<KitEntry>> | undefined;

/** Built-in function names and signatures, indexed lazily once per process. */
export function kitFunctionIndex() {
  return functions ??= indexNames(KIT_ENTRIES);
}

const MODULAR_HVAC_SCHEMATICS_AND_TOPOLOGY_RECIPE: KitRecipe = {
  name: "Modular HVAC/hydronic equipment, live schematics, EnergyPlus loops & cut-sheet checks",
  task: "modular hvac hydronic schematic airloop plantloop cut sheet",
  summary: "Compose modular air-handling & hydronic plant equipment with ordered `sections` + `sectionLinks`, wire equipment logically with `mechanical.linkSystems`, open live `hvac_system_schematic` / `hydronic_schematic` cutaway views, compile real EnergyPlus `AirLoopHVAC` / `PlantLoop` topology, and verify cut-sheet curves.",
  steps: [
    "Author reusable project operating schedules and performance curves with `thermal.upsertSchedule(ctx, schedule)` and `thermal.upsertCurve(ctx, key, curve, name)` so equipment part types can reference them cleanly by key.",
    "Author composable `PartTypeDefinition.sections` (e.g. `intake`, `heat_recovery`, `filter`, `cooling_coil`, `heating_coil`, `fan`, `evaporator`, `compressor`, `condenser`) and `sectionLinks` (`flow`, `return`, `thermal_coupling`, `control`) for modular DOAS/AHU and chiller/boiler equipment.",
    "Connect central plant or pre-conditioning equipment to downstream units in one line with `mechanical.linkSystems(ctx, { sourceId, sourcePort, members, description, design })` (`adapter: \"mechanical\"`).",
    "Create live cutaway engineering diagrams via `mechanical.createSchematicView(ctx, { kind: \"hvac_system_schematic\" | \"hydronic_schematic\", showInternalSections: true, showControls: true })`.",
    "Verify every authored curve against structural bounds, monotonicity, and rated/part-load operating points with `thermal.verifyEquipmentCutSheet(ctx, partTypeId, checkPoints?)`, then compile real EnergyPlus `AirLoopHVAC` and `PlantLoop` topology with `thermal.compileEpJson(ctx, { hvacMode: \"auto\" })`.",
  ],
  uses: [
    "thermal.upsertSchedule",
    "thermal.upsertCurve",
    "thermal.listPerformanceData",
    "thermal.verifyEquipmentCutSheet",
    "thermal.compileEpJson",
    "mechanical.linkSystems",
    "mechanical.createSchematicView",
  ],
  topics: [
    "hvac",
    "hydronic",
    "modular",
    "composable",
    "sections",
    "sectionLinks",
    "schematic",
    "hvac_system_schematic",
    "hydronic_schematic",
    "linkSystems",
    "createSchematicView",
    "AirLoopHVAC",
    "PlantLoop",
    "hvacMode",
    "cut sheet",
    "verifyEquipmentCutSheet",
    "energyplus",
    "chiller",
    "doas",
    "ahu",
  ],
  example: `import { defineScript, mechanical, thermal } from "@permitzip/bim-script";\nexport default defineScript({\n  kind: "route",\n  reads: { all: true },\n  parameters: {},\n  run(ctx) {\n    thermal.upsertCurve(ctx, "chiller_eir_fplr", { kind: "quadratic", independentVar: "part_load_ratio", dependentVar: "eir_fplr", coefficients: [0.16, 0.34, 0.5], minX: 0.1, maxX: 1.0 }, "Chiller EIR-f(PLR)");\n    mechanical.linkSystems(ctx, { sourceId: "dc-ch-1", sourcePort: "chw_out", members: [{ elementId: "dc-crah-1", connector: "chw_in" }], description: "Primary CHW Loop", design: { kind: "flow", service: "chilled_water_supply", flowGpm: 600, label: "6\\" CWS" } });\n    mechanical.createSchematicView(ctx, { kind: "hvac_system_schematic", name: "HVAC System Schematic", showInternalSections: true, showControls: true });\n    const cutSheet = thermal.verifyEquipmentCutSheet(ctx, "showcase:dc-chiller-air@1");\n    const compiled = thermal.compileEpJson(ctx, { hvacMode: "auto", includeEpJson: false });\n    ctx.report("HVAC topology & cut-sheet", { cutSheetOk: cutSheet.ok, hvacTopology: compiled.summary.hvacTopology, valid: compiled.summary.valid });\n  },\n});\n`,
};

const ANNUAL_EPW_AND_SCENARIO_COMPARISON_RECIPE: KitRecipe = {
  name: "Annual 8,760-hr EPW compilation & live ScenarioOverlay comparison",
  task: "annual epw weather scenario overlay compare eui payback",
  summary: "Select an offline ASHRAE climate-zone EPW weather station, compile an annual 8,760-hr EnergyPlus RunPeriod with monthly meters, compare N pure-model `ScenarioOverlay` design alternatives (UA, WWR, peak loads, EUI, energy cost savings, payback), and apply the winning option undoably.",
  steps: [
    "Inspect built-in offline ASHRAE 169 starter stations with `thermal.listWeatherStations()` (1A Miami through 6A Minneapolis).",
    "Compile an annual 8,760-hr EnergyPlus 26.1 epJSON RunPeriod with `thermal.compileEpJson(ctx, { hvacMode: \"auto\", annual: { weatherRef: \"4A\" } })` (or queue a full worker run via `thermal.runEnergyPlus(ctx, { hvacMode: \"auto\", annual: true })`).",
    "Define one or more `ScenarioOverlay` alternatives using explicit `overrides` or concise `selectors` (`where: { kind, typeId, classId, spaceUse }`) for glazing U/SHGC, wall assemblies, LPD, or setpoints.",
    "Run `thermal.compareScenarios(ctx, scenarios, { scenarioCapexUsd })` synchronously without mutating the model to rank options by Site EUI and annual energy cost savings.",
    "Commit the chosen alternative through undoable kernel commands via `thermal.applyScenario(ctx, winner)`.",
  ],
  uses: [
    "thermal.listWeatherStations",
    "thermal.compileEpJson",
    "thermal.runEnergyPlus",
    "thermal.compareScenarios",
    "thermal.applyScenario",
  ],
  topics: [
    "annual",
    "8760",
    "epw",
    "weather",
    "climate zone",
    "listWeatherStations",
    "scenario",
    "ScenarioOverlay",
    "compareScenarios",
    "applyScenario",
    "eui",
    "payback",
    "energy cost",
    "what-if",
    "alternatives",
    "energyplus",
  ],
  example: `import { defineScript, thermal, type ScenarioOverlay } from "@permitzip/bim-script";\nexport default defineScript({\n  kind: "route",\n  reads: { all: true },\n  parameters: {},\n  run(ctx) {\n    const stations = thermal.listWeatherStations();\n    const annual = thermal.compileEpJson(ctx, { hvacMode: "auto", annual: { weatherRef: "4A" }, includeEpJson: false });\n    const highPerfGlazing: ScenarioOverlay = {\n      scenario: { id: "triple-low-e", label: "Triple Low-E Glazing", kind: "alternative" },\n      selectors: [{ where: { kind: "opening" }, values: { "architecture.thermal_transmittance": 1.25, "architecture.shgc": 0.24 } }],\n    };\n    const comparison = thermal.compareScenarios(ctx, [highPerfGlazing], { scenarioCapexUsd: { "triple-low-e": 18000 } });\n    const applied = thermal.applyScenario(ctx, highPerfGlazing);\n    ctx.report("Annual & scenario study", { stations: stations.length, runPeriod: annual.summary.annualRunPeriod, rankedByEui: comparison.rankedByEui, appliedSteps: applied.appliedSteps });\n  },\n});\n`,
};

export { KIT_RECIPES, type KitEntry, type KitRecipe };

type Json = Record<string, unknown>;

function isJson(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A command `ctx.edit` takes: its type, where it comes from, and its schema. */
export interface CommandEntry {
  readonly type: string;
  /** "kernel", or "add-on" for a command an add-on in force contributes. */
  readonly from: string;
  readonly schema: z.ZodType;
}

function typeOf(schema: z.ZodObject): string | null {
  const t: unknown = schema.shape.type;
  return t instanceof z.ZodLiteral && typeof t.value === "string" ? t.value : null;
}

/** Every single-edit command a script may send: the kernel's, then the add-ons' in force (sorted by type). */
export function scriptCommands(): readonly CommandEntry[] {
  const out: CommandEntry[] = [];
  for (const option of commandSchema.options) {
    const type = typeOf(option);
    if (type && stepRefusal({ type }) === null) out.push({ type, from: "kernel", schema: option });
  }
  const kernel = new Set(out.map((c) => c.type));
  for (const def of activePackSet().items(COMMAND_POINT)) {
    if (def.claims || kernel.has(def.type)) continue;
    out.push({ type: def.type, from: "add-on", schema: def.schema });
  }
  return out.sort((a, b) => a.type.localeCompare(b.type));
}

function jsonSchemaOf(schema: z.ZodType): Json {
  const out = z.toJSONSchema(schema, { io: "input", unrepresentable: "any" });
  const { $schema: _drop, ...rest } = out as Json;
  return rest;
}

/** A read from a pack active for this model. */
export interface ScriptReadEntry {
  readonly kind: "read";
  readonly name: string;
  readonly label: string;
  readonly addOn: string;
  readonly version: string;
  readonly signature: string;
}

/** Code-point order: the same on every machine (a locale's collation puts "_", ":" and "." first, in its own order). */
function codePointOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function readEntry(addOn: string, version: string, { id, label }: { id: string; label: string }): ScriptReadEntry {
  return { kind: "read", name: id, label, addOn, version, signature: `ctx.read(${JSON.stringify(id)}, input)` };
}

/** Only selected opt-ins belong in the add-on index. */
export function scriptAddOnReads(): readonly ScriptReadEntry[] {
  const set = activePackSet();
  const own = new Map(set.packs.filter((p) => !p.manifest.firstParty && !isFirstPartyPackId(p.manifest.id)).map((p) => [p.manifest.id, p.manifest]));
  if (!own.size) return [];
  return set.rowsByPack(PACK_READ_POINT).flatMap(({ packId, rows }) => {
    const pack = own.get(packId);
    return pack ? rows.map((row) => readEntry(packId, pack.version, row)) : [];
  }).sort((a, b) => codePointOrder(a.name, b.name));
}

/** An exact topic also resolves the built-in reads active on this model. */
export function scriptAddOnReadTopic(name: string) {
  const key = name.trim().toLowerCase();
  const set = activePackSet();
  for (const { packId, rows } of set.rowsByPack(PACK_READ_POINT)) {
    const row = rows.find((r) => r.id.toLowerCase() === key);
    if (!row) continue;
    const pack = set.pack(packId)?.manifest;
    if (!pack) continue;
    const read = readEntry(packId, pack.version, row);
    const example = pack.firstParty || isFirstPartyPackId(packId)
      ? KIT_EXAMPLES.find((x) => x.topics.includes(row.id))?.source
      : OPT_IN_EXAMPLE_SOURCES[row.id.replace(/[._]/g, "-")] ?? (row.id === `${packId}.showcase_commands` ? OPT_IN_EXAMPLE_SOURCES["showcase"] : undefined);
    return example ? { ...read, example } : read;
  }
  return undefined;
}

/** A JSON Schema as a TypeScript type. `$ref` (recursive shapes) read as unknown. */
export function jsonSchemaToTs(j: unknown, indent = ""): string {
  if (!isJson(j)) return "unknown";
  if ("const" in j) return JSON.stringify(j.const);
  if (Array.isArray(j.enum)) return j.enum.map((e) => JSON.stringify(e)).join(" | ");
  const union = Array.isArray(j.anyOf) ? j.anyOf : Array.isArray(j.oneOf) ? j.oneOf : null;
  if (union) return union.map((b) => wrap(jsonSchemaToTs(b, indent))).join(" | ");
  if (typeof j.$ref === "string") return "unknown";
  const type = j.type;
  if (isReadonlyArray(type)) return type.map((t) => jsonSchemaToTs({ ...j, type: t }, indent)).join(" | ");
  switch (type) {
    case "string":
      return "string";
    case "number":
    case "integer":
      return "number";
    case "boolean":
      return "boolean";
    case "null":
      return "null";
    case "array":
      return Array.isArray(j.prefixItems) ? `[${j.prefixItems.map((p) => jsonSchemaToTs(p, indent)).join(", ")}]` : `${wrap(jsonSchemaToTs(j.items, indent))}[]`;
    case "object": {
      const props = isJson(j.properties) ? j.properties : {};
      const required = new Set(Array.isArray(j.required) ? j.required.filter((r): r is string => typeof r === "string") : []);
      const inner = `${indent}  `;
      const lines = Object.entries(props).map(([k, v]) => `${inner}${/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k)}${required.has(k) ? "" : "?"}: ${jsonSchemaToTs(v, inner)};`);
      const extra = isJson(j.additionalProperties) ? `${inner}[key: string]: ${jsonSchemaToTs(j.additionalProperties, inner)};` : null;
      if (extra) lines.push(extra);
      if (lines.length === 0) return j.additionalProperties === false ? "Record<string, never>" : "Record<string, unknown>";
      return `{\n${lines.join("\n")}\n${indent}}`;
    }
    default:
      return "unknown";
  }
}

/** Parentheses around a union, so `[]` after it means an array of any branch, not "the first branches, or an array of the last". */
function wrap(t: string): string {
  return isUnion(t) ? `(${t})` : t;
}

/** Whether the type has a ` | ` outside any braces, brackets, parentheses or string. */
function isUnion(t: string): boolean {
  let depth = 0;
  let quoted = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (quoted) {
      if (c === "\\") i++;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === "{" || c === "[" || c === "(" || c === "<") depth++;
    else if (c === "}" || c === "]" || c === ")" || c === ">") depth--;
    else if (depth === 0 && c === "|" && t[i - 1] === " " && t[i + 1] === " ") return true;
  }
  return false;
}

/** A command's fields in one line each, short enough for a tool answer. */
export function commandFields(type: string): { readonly type: string; readonly from: string; readonly fields: readonly string[]; readonly typeShape: string; readonly schema: Json } | null {
  const entry = scriptCommands().find((c) => c.type === type);
  if (!entry) return null;
  const schema = jsonSchemaOf(entry.schema);
  const props = isJson(schema.properties) ? schema.properties : {};
  const required = new Set(Array.isArray(schema.required) ? schema.required : []);
  const fields = Object.entries(props)
    .filter(([k]) => k !== "type")
    .map(([k, v]) => `${k}${required.has(k) ? "" : "?"}: ${brief(v)}${isJson(v) && typeof v.description === "string" ? ` (${v.description})` : ""}`);
  return { type, from: entry.from, fields, typeShape: jsonSchemaToTs(schema), schema };
}

function brief(j: unknown, depth = 0): string {
  if (!isJson(j)) return "unknown";
  if ("const" in j) return JSON.stringify(j.const);
  if (Array.isArray(j.enum)) return j.enum.map((e) => JSON.stringify(e)).join("|");
  const union = Array.isArray(j.anyOf) ? j.anyOf : Array.isArray(j.oneOf) ? j.oneOf : null;
  if (union) return union.map((b) => brief(b, depth)).join(" | ");
  if (j.type === "array") return `${brief(j.items, depth)}[]`;
  if (j.type === "object" && isJson(j.properties)) {
    if (depth > 1) return "{…}";
    const req = new Set(Array.isArray(j.required) ? j.required : []);
    return `{ ${Object.entries(j.properties)
      .map(([k, v]) => `${k}${req.has(k) ? "" : "?"}: ${brief(v, depth + 1)}`)
      .join("; ")} }`;
  }
  return Array.isArray(j.type) ? j.type.join("|") : typeof j.type === "string" ? (j.type === "integer" ? "number" : j.type) : "unknown";
}

/** `options`: the option or field names the search words matched (`capEnd` for "cap"), when it was those that matched. */
export type ReferenceHit =
  | ScriptReadEntry
  | { readonly kind: "function"; readonly name: string; readonly summary: string; readonly signature: string; readonly example: string; readonly options?: readonly string[] }
  | { readonly kind: "recipe"; readonly name: string; readonly task: string; readonly summary: string; readonly steps: readonly string[]; readonly uses: readonly string[]; readonly example: string }
  | { readonly kind: "command"; readonly name: string; readonly from: string; readonly summary: string; readonly options?: readonly string[] }
  | { readonly kind: "example"; readonly name: string; readonly title: string; readonly builds: string; readonly read: string };

const STOP = new Set(["a", "an", "the", "i", "do", "how", "to", "make", "with", "of", "for", "in", "on", "and", "or", "is", "can", "what", "my", "me", "it", "be", "use", "using", "script", "scripts"]);
const GENERIC_COMMAND_VERBS = new Set(["add", "create", "define", "delete", "edit", "get", "list", "put", "register", "remove", "save", "set", "update"]);

function words(text: string): string[] {
  const cleaned = text.replace(/[.,;:!?*()+]+$/g, "");
  const splitCamel = cleaned.replace(/([a-z0-9])([A-Z])/g, "$1 $2");
  const raw = `${cleaned} ${splitCamel}`
    .toLowerCase()
    .replace(/[^a-z0-9_. -]+/g, " ")
    .split(/[\s._-]+/)
    .map((w) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w))
    .filter((w) => w.length > 1 && !STOP.has(w));
  return [...new Set(raw)];
}

/** Normalize a search phrase by stripping trailing wildcards/punctuation (e.g. `"plumbing."`, `"plumbing.*"`, `"sizeSystem()"`). */
function normalizeSearchPhrase(query: string): string {
  return query.toLowerCase().trim().replace(/[()]+$/g, "").replace(/[.*?!,:;]+$/g, "").trim();
}

/** Phrase aliases contribute only when the whole query matches. Ignore filler
 * words and word order as in the regular search, but keep every subject term. */
function searchTopics(entry: KitEntry, phrase: string): string {
  const topics = entry.topics.join(" ");
  if (!entry.searchPhrases) return topics;
  const query = words(phrase);
  const matches = entry.searchPhrases.some((alias) => {
    const terms = words(alias);
    return terms.length === query.length && terms.every((word) => query.includes(word));
  });
  return matches ? `${topics} ${phrase}` : topics;
}

/** Detect an explicit kit namespace query such as `"plumbing."`, `"mechanical."`, or `"plumbing.*"`. */
function namespacePrefixOf(query: string): string | null {
  const m = /^([a-z][a-z0-9_]*)\.(?:\*)?$/i.exec(query.trim());
  return m?.[1] ? `${m[1].toLowerCase()}.` : null;
}

/** Active connector end types grouped by domain, read live from `connectorEndTypeTable()`. */
export function connectorEndTypesByDomain(): ReadonlyMap<string, readonly ConnectorEndTypeItem[]> {
  const table = connectorEndTypeTable();
  const byDomain = new Map<string, ConnectorEndTypeItem[]>();
  for (const id of table.ids) {
    const row = table.row(id);
    if (!row) continue;
    const domains = row.domains && row.domains.length > 0 ? row.domains : ["any"];
    for (const domain of domains) {
      const list = byDomain.get(domain) ?? [];
      list.push(row);
      byDomain.set(domain, list);
    }
  }
  return byDomain;
}

/** Live reference recipe for connector `endType` IDs from the active add-ons' `connectorEndTypeTable()`. */
export function connectorEndTypesRecipe(): KitRecipe {
  const byDomain = connectorEndTypesByDomain();
  const formatRow = (r: ConnectorEndTypeItem): string => {
    const via = r.joinsVia?.length ? ` [via: ${r.joinsVia.map((v) => `${v.endType} (${v.fitting})`).join(", ")}]` : "";
    return `${r.id} (${r.label})${via}`;
  };
  const domainSteps: string[] = [];
  const summaryParts: string[] = [];
  const dynamicTopics: string[] = [
    "endType",
    "end type",
    "end types",
    "connector",
    "connector end type",
    "pipe connector",
    "duct connector",
    "refrigerant",
    "mini-split",
    "line set",
    "joint",
    "fitting",
  ];
  for (const [domain, rows] of byDomain) {
    domainSteps.push(`${domain}: ${rows.map(formatRow).join(", ")}.`);
    summaryParts.push(`${domain}: ${rows.map((r) => r.id).join(", ")}`);
    dynamicTopics.push(domain, `${domain} connector`);
    for (const r of rows) dynamicTopics.push(r.id, r.label);
  }
  const ductExampleId = byDomain.get("duct")?.[0]?.id ?? "mechanical.slip";
  const pipeRows = byDomain.get("pipe") ?? [];
  const pipeExampleId = pipeRows.find((r) => r.id.endsWith(".flare"))?.id ?? pipeRows[0]?.id ?? "plumbing_gas.threaded";
  const pipeWaterId = pipeRows.find((r) => r.id.endsWith(".sweat"))?.id ?? pipeExampleId;
  return {
    name: "Connector end types",
    task: "connector end types",
    summary:
      summaryParts.length > 0
        ? `Exact connector endType IDs declared by active add-ons — ${summaryParts.join("; ")}. Electrical connectors use shape: "none" with no endType.`
        : 'Pass exact connector endType IDs declared by active add-ons on duct and pipe connectors. Electrical connectors use shape: "none" with no endType.',
    steps: [
      ...(domainSteps.length > 0 ? domainSteps : ["No add-on end types are active in this pack set."]),
      'Electrical connectors use domain: "electrical", systemKind: "power", shape: "none" and omit endType.',
      "Unknown or custom endType values are kept with an advisory warning so parts still preview and save, while declared IDs enable joint-compatibility and adapter checks.",
    ],
    uses: ["PartBuilder.connector", "PartBuilder.connectorAt", "parts.part"],
    topics: [...new Set(dynamicTopics)],
    example: `import { defineScript, units, parts } from "@permitzip/bim-script";
export default defineScript({
  kind: "part",
  reads: {},
  parameters: {},
  run(ctx) {
    const b = parts.part("Mini-split indoor unit", { type: "12 MBH", category: "mechanical_equipment" });
    b.box({ length: units.in(32), width: units.in(8), height: units.in(11) });
    b.connector("bottom", { id: "supply", label: "Supply air", domain: "duct", systemKind: "supply_air", shape: "rect", width: units.in(26), height: units.in(4), endType: "${ductExampleId}" });
    b.connectorAt({ id: "liquid", label: "Refrigerant liquid", domain: "pipe", systemKind: "refrigerant", shape: "round", diameter: units.in(0.25), at: [units.in(-12), units.in(4), units.in(3)], facing: "left", endType: "${pipeExampleId}" });
    b.connectorAt({ id: "condensate", label: "Condensate drain", domain: "pipe", systemKind: "condensate", shape: "round", diameter: units.in(0.75), at: [units.in(12), units.in(4), units.in(2)], facing: "left", endType: "${pipeWaterId}" });
    b.connector("right", { id: "power", label: "Power", domain: "electrical", systemKind: "power", shape: "none", voltage: 208, poles: 2 });
    ctx.parts.define("acme.minisplit.12", b.build());
  },
});
`,
  };
}

/**
 * Live `systemKind` IDs from the active service registry (built-ins + installed
 * add-ons), grouped by connector domain so part and route scripts use exact IDs
 * instead of guessing.
 */
export function systemKindsRecipe(): KitRecipe {
  const reg = activeServiceRegistry();
  const codes = new Map<string, string>();
  for (const row of activePackSet().items(SERVICE_LINE_CODE_POINT)) {
    if (row.lineCode.length > 0 && !codes.has(row.serviceId)) codes.set(row.serviceId, row.lineCode);
  }
  const byDomain = new Map<string, string[]>();
  const summaryParts: string[] = [];
  const dynamicTopics: string[] = [
    "systemKind",
    "system kind",
    "system kinds",
    "connector systemKind",
    "service",
    "services",
    "compressed_air",
    "compressed air",
    "vacuum",
    "process_water",
    "process water",
    "parts.systemKinds",
  ];
  for (const id of reg.systemKindIds) {
    const row = reg.byId.get(id);
    if (!row) continue;
    const code = codes.get(id) ?? (row.lineCode && row.lineCode.length > 0 ? row.lineCode : null);
    const entry = code ? `\`${id}\` (${row.label}, ${code})` : `\`${id}\` (${row.label})`;
    const list = byDomain.get(row.connector) ?? [];
    list.push(entry);
    byDomain.set(row.connector, list);
    dynamicTopics.push(id, row.label);
    if (code) dynamicTopics.push(code);
  }
  const domainSteps: string[] = [];
  for (const [domain, items] of byDomain) {
    domainSteps.push(`${domain}: ${items.join(", ")}.`);
    summaryParts.push(`${domain}: ${items.length}`);
  }
  return {
    name: "Connector system kinds",
    task: "connector system kinds",
    summary:
      summaryParts.length > 0
        ? `Exact registered systemKind IDs accepted by connectors, routes, and part checks (${summaryParts.join(", ")}). Call parts.systemKinds(domain?) inside any script to inspect them live; use "other" for unlisted specialty fluids.`
        : 'Pass exact registered systemKind IDs on connectors and routes (inspect live via parts.systemKinds(domain?); use "other" for unlisted specialty fluids).',
    steps: [
      ...(domainSteps.length > 0 ? domainSteps : ["Call parts.systemKinds() to list active registered systemKind IDs."]),
      'Unregistered systemKind IDs are rejected by PartBuilder.build(), bim_check_output, and bim_save_part_type before a part can be saved to the library.',
      'For a room-to-room transfer duct, use mechanical.transfer_air on both grille necks and the route. See air-terminals-and-wall-caps. The generic other service routes in pipe.',
      'For project-specific specialty fluids not yet in a pack (e.g. chemical injection or RO reclaim), use systemKind: "other" on the connector and customize the system name / lineCode on the mep_system.',
    ],
    uses: ["parts.systemKinds", "PartBuilder.connector", "PartBuilder.connectorAt", "routes.along"],
    topics: [...new Set(dynamicTopics)],
    example: `import { defineScript, units, parts } from "@permitzip/bim-script";
export default defineScript({
  kind: "part",
  reads: {},
  parameters: {},
  run(ctx) {
    const pipeKinds = parts.systemKinds("pipe").map((k) => k.id);
    const b = parts.part("Air Compressor", { type: "5 HP", category: "mechanical_equipment" });
    b.box({ length: units.in(36), width: units.in(24), height: units.in(48) });
    b.connector("right", { id: "air_out", label: "Compressed air", domain: "pipe", systemKind: pipeKinds.includes("compressed_air") ? "compressed_air" : "other", shape: "round", diameter: units.in(1), endType: "plumbing_gas.threaded" });
    b.connector("left", { id: "power", label: "Power", domain: "electrical", systemKind: "power", shape: "none", voltage: 208, poles: 3 });
    ctx.parts.define("acme.compressor.5hp", b.build());
  },
});
`,
  };
}

/**
 * Words agents guess for a command that neither its name nor its fields say,
 * from the MutinyBench traces (`update_part`, `set_part_mark`): the guessed
 * word, as `words` leaves it, and the commands that do that job.
 */
const COMMAND_ALIASES: Readonly<Record<string, readonly string[]>> = {
  update: ["set_parameters", "set_element_values"],
  change: ["set_parameters", "set_element_values"],
  modify: ["set_parameters", "set_element_values"],
  // "define a part type" is saving the definition. set_part_type changes which type a placed part uses.
  define: ["save_part_types"],
  cell: ["edit_schedule"],
  mark: ["set_parameters"],
  turn: ["rotate_elements"],
  spin: ["rotate_elements"],
  orient: ["rotate_elements"],
  occupancy: ["upsert_operating_schedule"],
  curve: ["upsert_performance_curve"],
  north: ["set_true_north"],
  coupling: ["create_service_link"],
  // Capping a run is an option on the route command, not a separate edit.
  cap: ["route_run"],
};

function aliasesOf(type: string): readonly string[] {
  return Object.entries(COMMAND_ALIASES)
    .filter(([, types]) => types.includes(type))
    .map(([word]) => word);
}

/** One field a command takes: its name, and the words of its name and of its description. */
interface CommandOption {
  readonly name: string;
  readonly words: ReadonlySet<string>;
  readonly doc: string;
}

const OPTIONS = new WeakMap<z.ZodType, readonly CommandOption[]>();

/** A command's top-level fields, read once per schema. */
function commandOptions(entry: CommandEntry): readonly CommandOption[] {
  const cached = OPTIONS.get(entry.schema);
  if (cached) return cached;
  let props: Json = {};
  try {
    const schema = jsonSchemaOf(entry.schema);
    props = isJson(schema.properties) ? schema.properties : {};
  } catch {
    props = {};
  }
  const out = Object.entries(props)
    .filter(([k]) => k !== "type")
    .map(([k, v]) => ({ name: k, words: new Set(words(k)), doc: isJson(v) && typeof v.description === "string" ? v.description : "" }));
  OPTIONS.set(entry.schema, out);
  return out;
}

/** Splits a type's text at `sep` where it isn't nested in (), {}, [], <> or a string (`A & { b: C<D, E> }` at "&" → A, { b: C<D, E> }). */
function splitTop(text: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = "";
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i] ?? "";
    if (quote) {
      if (c === quote && text[i - 1] !== "\\") quote = "";
    } else if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "(" || c === "{" || c === "[" || c === "<") depth += 1;
    else if (c === ")" || c === "}" || c === "]" || (c === ">" && text[i - 1] !== "=")) depth -= 1;
    else if (depth === 0 && text.startsWith(sep, i)) {
      out.push(text.slice(start, i));
      start = i + sep.length;
    }
  }
  out.push(text.slice(start));
  return out.map((s) => s.trim()).filter(Boolean);
}

/** Where the bracket that opens at `open` closes (its index), skipping strings and `=>`. */
function closingOf(text: string, open: number): number {
  let depth = 0;
  let quote = "";
  for (let i = open; i < text.length; i += 1) {
    const c = text[i] ?? "";
    if (quote) {
      if (c === quote && text[i - 1] !== "\\") quote = "";
    } else if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "(" || c === "{" || c === "[" || c === "<") depth += 1;
    else if (c === ")" || c === "}" || c === "]" || (c === ">" && text[i - 1] !== "=")) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return text.length;
}

/** The property names an object type's body declares at its own level (`level: string; at?: { x: … }` → level, at; not x, not methods). */
function membersOf(body: string): string[] {
  const out: string[] = [];
  for (const line of splitTop(body.replace(/\/\*[\s\S]*?\*\//g, ""), ";").flatMap((m) => splitTop(m, ",")).flatMap((m) => splitTop(m, "\n"))) {
    const m = /^(?:readonly\s+)?([A-Za-z_$][\w$]*)\??\s*:/.exec(line.trim());
    if (m?.[1] && !out.includes(m[1])) out.push(m[1]);
  }
  return out;
}

/** The literal keys of a key union (`"a" | 'b'` → a, b). */
function keysOf(text: string): Set<string> {
  return new Set(splitTop(text, "|").map((k) => /^["'](.*)["']$/.exec(k)?.[1] ?? "").filter(Boolean));
}

/** The kit's shared types as written in the prelude: each interface (its body and what it extends) and each type alias. */
interface PreludeType {
  readonly body?: string;
  readonly parents: readonly string[];
  readonly alias?: string;
}

let preludeTypes: ReadonlyMap<string, PreludeType> | null = null;

/** Every type the kit's declarations share (`RouteSpec`, `ChainSpec`, `TagStyleSpec`), read once from the prelude. */
function sharedTypes(): ReadonlyMap<string, PreludeType> {
  if (preludeTypes) return preludeTypes;
  const out = new Map<string, PreludeType>();
  // Doc comments hold apostrophes and backticks that would read as strings.
  const src = KIT_PRELUDE.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const m of src.matchAll(/export interface (\w+)(<)?/g)) {
    const at = (m.index ?? 0) + m[0].length - (m[2] ? 1 : 0);
    const afterGenerics = m[2] ? closingOf(src, at) + 1 : at;
    let open = afterGenerics;
    while (open < src.length && src[open] !== "{") open = src[open] === "<" ? closingOf(src, open) + 1 : open + 1;
    const head = src.slice(afterGenerics, open).trim();
    const parents = head.startsWith("extends") ? splitTop(head.slice("extends".length), ",") : [];
    out.set(m[1] ?? "", { body: src.slice(open + 1, closingOf(src, open)), parents });
  }
  // A generic alias (`ValuesOf<P>`) doesn't match: its fields depend on what it's given.
  for (const m of src.matchAll(/export type (\w+)\s*=/g)) {
    const start = (m.index ?? 0) + m[0].length;
    const end = src.indexOf("\nexport ", start);
    out.set(m[1] ?? "", { parents: [], alias: splitTop(src.slice(start, end < 0 ? src.length : end), ";")[0] ?? "" });
  }
  preludeTypes = out;
  return out;
}

/** Utility types whose fields are those of their first argument. */
const SAME_FIELDS = new Set(["Partial", "Required", "Readonly", "NonNullable"]);

/**
 * The fields a type takes, resolved through the prelude's interfaces and
 * aliases, `extends`, intersections, unions, `Omit`, `Pick`, `Partial` and
 * `Extract<EditCommand, { type: "…" }>`. What it can't read (an indexed
 * access, a generic alias, `Record`) adds nothing, so every name it gives is
 * one the type really has.
 */
function fieldsOfType(text: string, seen: ReadonlySet<string> = new Set()): string[] {
  let t = text.trim().replace(/^readonly\s+/, "");
  while (t.startsWith("(") && closingOf(t, 0) === t.length - 1) t = t.slice(1, -1).trim();
  const union = splitTop(t, "|");
  if (union.length > 1) return [...new Set(union.flatMap((u) => fieldsOfType(u, seen)))];
  const both = splitTop(t, "&");
  if (both.length > 1) return [...new Set(both.flatMap((b) => fieldsOfType(b, seen)))];
  if (t.startsWith("{") && closingOf(t, 0) === t.length - 1) return membersOf(t.slice(1, -1));
  const generic = /^(\w+)\s*</.exec(t);
  if (generic && closingOf(t, generic[0].length - 1) === t.length - 1) {
    const [first = "", second = ""] = splitTop(t.slice(generic[0].length, -1), ",");
    switch (generic[1]) {
      case "Omit": {
        const drop = keysOf(second);
        return fieldsOfType(first, seen).filter((f) => !drop.has(f));
      }
      case "Pick": {
        const keep = keysOf(second);
        return fieldsOfType(first, seen).filter((f) => keep.has(f));
      }
      case "Extract": {
        const type = /^\{\s*type:\s*["'](\w+)["']\s*\}$/.exec(second)?.[1];
        const command = first === "EditCommand" && type ? scriptCommands().find((c) => c.type === type) : undefined;
        return command ? commandOptions(command).map((o) => o.name) : [];
      }
      default:
        return SAME_FIELDS.has(generic[1] ?? "") ? fieldsOfType(first, seen) : [];
    }
  }
  if (!/^\w+$/.test(t) || seen.has(t)) return [];
  const shared = sharedTypes().get(t);
  if (!shared) return [];
  const inner = new Set([...seen, t]);
  if (shared.alias !== undefined) return fieldsOfType(shared.alias, inner);
  return [...new Set([...membersOf(shared.body ?? ""), ...shared.parents.flatMap((p) => fieldsOfType(p, inner))])];
}

/** The parameter types of a kit function's signature (`along(ctx: ScriptContext, spec: RouteSpec): …` → RouteSpec); none for a property (`readonly model: SliceReader`). */
function parameterTypes(signature: string): string[] {
  const head = /^(?:function\s+)?[\w.]+\s*/.exec(signature);
  if (!head) return [];
  let at = head[0].length;
  if (signature[at] === "<") at = closingOf(signature, at) + 1;
  if (signature[at] !== "(") return [];
  return splitTop(signature.slice(at + 1, closingOf(signature, at)), ",").flatMap((param) => {
    const colon = param.indexOf(":");
    const type = colon < 0 ? "" : param.slice(colon + 1).trim();
    return type && type !== "ScriptContext" ? [type] : [];
  });
}

const KIT_OPTIONS = new Map<string, readonly string[]>();

/**
 * The options a kit function takes: the fields of its parameters, resolved
 * through the shared types they name and the utility types that narrow them
 * (`RouteSpec` → capEnd, riseStyle; `Omit<ChainSpec, "topLevel" | …>` leaves
 * topLevel out). A property, not a function, takes none.
 */
export function kitOptions(entry: KitEntry): readonly string[] {
  const cached = KIT_OPTIONS.get(entry.name);
  if (cached) return cached;
  const out = [...new Set(parameterTypes(entry.signature).flatMap((t) => fieldsOfType(t)))];
  KIT_OPTIONS.set(entry.name, out);
  return out;
}

/** The options whose name holds one of the query's words (`["cap"]` → capEnd), at most 4. */
function matchedOptions(query: readonly string[], options: readonly string[]): string[] {
  if (query.length === 0) return [];
  return options.filter((o) => words(o).some((w) => query.includes(w))).slice(0, 4);
}

/**
 * A search that is the whole name of a command's field ("mark", "capEnd")
 * means that field, when the command's own name doesn't already say the word
 * (set_typical_cap's `cap` is counted once, by its name).
 */
function exactOption(phrase: string, type: string, options: readonly string[]): number {
  const p = phrase.replace(/[\s_]+/g, "");
  if (p.length <= 2 || words(type.replace(/_/g, " ")).includes(p)) return 0;
  return options.some((o) => o.toLowerCase() === p) ? 6 : 0;
}

/** Closest `ctx.edit` commands to a query or guessed command name (e.g. `"add_sheet_note"` → `create_text_note`, `"cap_run_end"` → `route_run`, which takes capEnd). */
export function searchCommands(query: string, limit = 6): readonly CommandEntry[] {
  const normalized = query.replace(/_/g, " ");
  const q = words(normalized);
  const phrase = normalizeSearchPhrase(normalized);
  if (q.length === 0) return [];
  const nouns = q.filter((w) => !GENERIC_COMMAND_VERBS.has(w));
  const headNoun = nouns[nouns.length - 1];
  const verb = q[0];
  const hits: { entry: CommandEntry; score: number }[] = [];
  for (const entry of scriptCommands()) {
    const text = entry.type.replace(/_/g, " ");
    const cmdWords = words(text);
    const have = new Set(cmdWords);
    const fields = commandOptions(entry);
    let total = 0;
    let nounMatches = 0;
    for (const w of q) {
      if (COMMAND_ALIASES[w]?.includes(entry.type)) {
        total += 8;
        nounMatches += 1;
      } else if (have.has(w)) {
        if (GENERIC_COMMAND_VERBS.has(w)) {
          total += 1;
        } else {
          total += 4;
          nounMatches += 1;
        }
      } else if (!GENERIC_COMMAND_VERBS.has(w) && w.length >= 4 && cmdWords.some((cw) => cw.includes(w) || (cw.length >= 4 && w.includes(cw)))) {
        total += 2;
        nounMatches += 1;
      } else if (!GENERIC_COMMAND_VERBS.has(w) && fields.some((f) => f.words.has(w))) {
        // A field adds weight to a command its name already matched; alone, it names no command.
        total += 1;
      }
    }
    if (nouns.length > 0 && nounMatches === 0) continue;
    // The guess spells one of the command's fields (`cap_run_end` → capEnd): more than a word a field happens to share.
    if (fields.some((f) => nouns.filter((w) => f.words.has(w)).length >= 2)) total += 3;
    if (headNoun && have.has(headNoun)) total += 2;
    // The guess's own verb is the command's (`rotate_part` → rotate_elements): that says more than a shared noun.
    if (verb && !GENERIC_COMMAND_VERBS.has(verb) && cmdWords[0] === verb) total += 4;
    if (phrase.length > 3 && text.includes(phrase)) total += 4;
    if (total > 0) hits.push({ entry, score: total });
  }
  return hits
    .sort((a, b) => b.score - a.score || a.entry.type.localeCompare(b.entry.type))
    .slice(0, limit)
    .map((h) => h.entry);
}

/** Names a few letters away from `want` (a typo: `rotate_element`), closest first. */
function spelledNear(want: string, names: readonly string[]): string[] {
  const w = want.trim().toLowerCase();
  const most = Math.max(2, Math.floor(w.length / 5));
  return names
    .map((name) => ({ name, d: editDistance(w, name.toLowerCase()) }))
    .filter((x) => x.d > 0 && x.d <= most)
    .sort((a, b) => a.d - b.d || a.name.localeCompare(b.name))
    .map((x) => x.name);
}

/** The `ctx.edit` command a name spells, give or take case, spaces and dashes (`"Lock elements"` → lock_elements), or null. */
export function commandNamed(name: string): string | null {
  const typed = name.trim().toLowerCase().replace(/[\s-]+/g, "_");
  return scriptCommands().find((c) => c.type === typed)?.type ?? null;
}

/**
 * The commands a guessed command name most likely meant, best first: the
 * command it names, a near spelling, then what the guess's words, fields and
 * verb point to (`rotate_part` → rotate_elements, `set_part_mark` →
 * set_parameters). A real name leads: `lock_elements` is not unlock_elements.
 */
export function nearCommandNames(guess: string, limit = 6): readonly string[] {
  const typed = guess.trim().replace(/[\s-]+/g, "_");
  const exact = commandNamed(typed);
  const spelled = spelledNear(typed, scriptCommands().map((c) => c.type));
  return [...new Set([...(exact ? [exact] : []), ...spelled, ...searchCommands(typed, limit).map((c) => c.type)])].slice(0, limit);
}

/** Live recipe listing every canonical lockable category from `@permitzip/bim-kernel`. */
export function lockableCategoriesRecipe(): KitRecipe {
  return {
    name: "Locking view categories (canonical ids)",
    task: "lock categories",
    summary: `Lock or unlock whole model categories with \`building.lockCategory(ctx, category, locked)\`. Validated against \`building.lockableCategories()\`: ${LOCKABLE_CATEGORIES.join(", ")}.`,
    steps: [
      `Call \`building.lockableCategories()\` to list every canonical lockable category programmatically (${LOCKABLE_CATEGORIES.join(", ")}).`,
      "Call `building.lockCategory(ctx, category, true)` to freeze a category against accidental edits or agent moves, or `false` to unlock it. Unknown spellings fail fast with a \"Did you mean ...?\" hint matching the kernel `lock_category` command.",
      "Display-only overlays (`tags`, `dimensions`, `rooms`, `insulation`, `opening_tags`, `run_labels`, `part_marks`, `space_labels`) are excluded from the quick-lock toolbar; view markers (`sections`, `elevations`, `callouts`) are first-class lockable categories.",
    ],
    uses: ["building.lockCategory", "building.lockableCategories", "building.lock", "building.unlock"],
    topics: ["lock", "category", "lock_category", "lockable", "freeze", "protect", "sections", "elevations", "callouts", "canonical"],
    example: `import { defineScript, building } from "@permitzip/bim-script";
export default defineScript({
  kind: "layout",
  reads: { levels: true },
  parameters: {},
  run(ctx) {
    const valid = building.lockableCategories();
    building.lockCategory(ctx, "lighting_fixtures", true);
    building.lockCategory(ctx, "sections", true);
    ctx.report("Locked categories", { validCount: valid.length });
  },
});
`,
  };
}

const ENVELOPE_AND_ENERGYPLUS_RECIPE: KitRecipe = {
  name: "Envelope thermal inspection & EnergyPlus 26.1 workflow",
    task: "energyplus thermal envelope",
    summary: "Inspect wall/roof/slab/window assembly layers, thermal mass (`thermalMassMode`, `heatCapacityJPerM2K`), Plan North vs True North bearings, virtual air-wall/adiabatic boundaries, and Open-to-Below voids before compiling or running EnergyPlus 26.1.",
    steps: [
      "Inspect individual walls, roofs, slabs, openings, or `element_type` records with `building.inspectAssembly(ctx, id)` to see authored U-value/R-value/SHGC, material thermal-mass properties (`thermalConductivityWPerMK`, `densityKgPerM3`, `specificHeatJPerKgK`), `materialLayerSetId`, `boundary.condition`, and any `incompleteFields` falling back to ASHRAE defaults or legacy text.",
      "Compute steady-state ISO 6946 / ASHRAE R-values and U-factors for a proposed buildup with `building.assemblyThermal(layers, { includeAirFilms })` using registered `building.materials()`, or for a saved layer set (an add-on's or the model's own) with `building.assemblyThermal(ctx, layerSetId)`. A project's own materials and assemblies (`rendering.defineMaterial`, `rendering.defineLayerSet`) feed the same calc and the EnergyPlus compile.",
      "Audit 3D analytical boundaries with `building.spaceBoundaries(ctx)` and `building.envelopeAudit(ctx)`: check watertightness, non-convex reflex corners, virtual air-wall / adiabatic edge overrides (`space.edge_boundaries` / `boundary.condition`: `exterior | adiabatic | air_boundary | interior_virtual` surfaced as `boundaryOverride` and `adjacency.kind === \"air_boundary\"`), and multi-story Open-to-Below voids (`space.role: \"void_open_to_below\"` surfaced via `verticalVoidLinks`, `occupiedFloorAreaM2`, and `excludedVoidAreaM2`).",
      "Inspect the EnergyPlus-synced envelope schedule with `mechanical.envelopeSchedule(ctx)`: review `assemblies` (`thermalMassMode`: `layered_mass | material_mass | composite_mass | no_mass | default`, `heatCapacityJPerM2K`, U/R/SHGC, ASHRAE 90.1 compliance), per-surface `surfaces` and `byOrientation` (separating `planNorthLabel` from `trueAzimuthDeg` / `trueCardinal` / `orientationDisplayLabel`), and `simulationBasis` (`trueNorthDeg`, `planNorthLabel`, `epJsonDigest`).",
      "Run EnergyPlus 26.1 script-first via the `thermal` kit: compile deterministic epJSON (`thermal.compileEpJson`), export `.epJSON` artifacts (`thermal.exportEpJson`), or queue a host-executed native EnergyPlus run (`thermal.runEnergyPlus(ctx, { writeback: true })` backed by `ctx.analyze`) so solved coil loads with outdoor air write back as `calculationMethod: \"energyplus_native\"` with provenance. Read each space's `loadBasis` first: a room-only result (`\"zone\"`) or one with a `null` latent load is not written, and `writebackSkipped` says why.",
    ],
    uses: [
      "building.inspectAssembly",
      "building.assemblyThermal",
      "building.materials",
      "building.spaceBoundaries",
      "building.envelopeAudit",
      "building.siteLocation",
      "mechanical.envelopeSchedule",
      "mechanical.setSpaceThermalLoads",
      "thermal.compileEpJson",
      "thermal.exportEpJson",
      "thermal.runEnergyPlus",
    ],
    topics: [
      "energyplus",
      "epjson",
      "thermal",
      "envelope",
      "assembly",
      "thermal mass",
      "thermalMassMode",
      "heatCapacityJPerM2K",
      "surfaces",
      "planNorthLabel",
      "trueNorthAzimuthDeg",
      "trueAzimuthDeg",
      "plan north",
      "true north",
      "air_boundary",
      "air wall",
      "adiabatic",
      "boundarySemantic",
      "boundaryOverride",
      "openToBelow",
      "void_open_to_below",
      "compileEpJson",
      "exportEpJson",
      "runEnergyPlus",
      "energyplus_native",
      "writeback",
    ],
    example: `import { defineScript, building, mechanical } from "@permitzip/bim-script";
export default defineScript({
  kind: "route",
  reads: { levels: true, kinds: ["space", "zone", "wall", "opening", "slab", "architecture.roof", "element_type", "load_point"], calc: ["mech.building_envelope_summary"] },
  parameters: {},
  run(ctx) {
    const site = building.siteLocation(ctx);
    const audit = building.envelopeAudit(ctx);
    const bounds = building.spaceBoundaries(ctx);
    const env = mechanical.envelopeSchedule(ctx);
    ctx.report("Envelope & EnergyPlus readiness", {
      trueNorthDeg: site.trueNorthDeg,
      planNorthLabel: site.planNorthLabel,
      occupiedFloorAreaM2: bounds.totals.occupiedFloorAreaM2,
      excludedVoidAreaM2: bounds.totals.excludedVoidAreaM2,
      verticalVoidLinks: bounds.verticalVoidLinks.length,
      legacyThermalCount: audit.legacyThermalValues.length,
      wwrPct: env.overallWwrPct,
      assemblies: env.assemblies.length,
    });
  },
});
`,
};

/** Envelope thermal inspection, Plan vs True North, virtual/void boundaries, and script-first EnergyPlus 26.1 workflow. */
export function envelopeAndEnergyPlusRecipe(): KitRecipe {
  return ENVELOPE_AND_ENERGYPLUS_RECIPE;
}

const PERFORMANCE_CURVES_AND_SECTIONS_RECIPE: KitRecipe = {
  name: "Performance curves, operating schedules & composable part sections",
    task: "performance curves schedules part sections",
    summary: "Author trade-neutral `PerformanceCurve` maps (`table_lookup`, `table_lookup_nd`, `quadratic`, `cubic`, `biquadratic`), `OperatingSchedule` profiles, and ordered `PartTypeDefinition.sections` (`parts:sections_1`) that compile directly to EnergyPlus 26.1 `Table:Lookup`, `Curve:*`, and `Schedule:Compact` objects.",
    steps: [
      "Define equipment performance maps with the kernel `PerformanceCurve` union: `table_lookup` (1D `points` with `linear` or Fritsch-Carlson `cubic` interpolation + `clamp`/`linear` extrapolation), `table_lookup_nd` (1D–4D `axes` + row-major `values`), `quadratic` (`[c0, c1, c2]`), `cubic` (`[c0, c1, c2, c3]`), or `biquadratic` (`[c1..c6]` in `(x, y)`). Store reusable curves in firm libraries (`performance_curve`) or inline on a part type's `curves`.",
      "Define hourly/day-type/seasonal `OperatingSchedule` profiles (`valueType`: `fraction | temperature | on_off | control_type | activity_level | number`) using seasonal `rules` (`throughMonth`, `throughDay`, `dayTypes`: `weekday | saturday | sunday | holiday | summer_design_day | winter_design_day | all_days | all_other_days`) with either explicit `periods` ending at `24:00` or a 24-element `hourly` shorthand. Store reusable schedules in firm libraries (`operating_schedule`) and reference them by `scheduleKey`.",
      "Model multi-section assemblies (AHUs, rooftop units, chiller skids, switchgear lineups) via `PartTypeDefinition.sections`: ordered `PartSection` entries (`id`, `name`, `role`, `order`, `quantity`, `partTypeId`, `connectorIds`, `classification`, `params`, `curves`, `scheduleKey`). Kernel `partTypeIssues` validates connector bindings and curve math, `partSectionBomLines` projects sub-component BOM rollups, and `partTypeProtocolFeatures` automatically advertises `parts:sections_1`.",
    ],
    uses: ["parts.part", "ctx.parts.define"],
    topics: [
      "performance curve",
      "PerformanceCurve",
      "table_lookup",
      "table_lookup_nd",
      "quadratic",
      "cubic",
      "biquadratic",
      "operating schedule",
      "OperatingSchedule",
      "Schedule:Compact",
      "Table:Lookup",
      "part sections",
      "PartSection",
      "parts:sections_1",
      "composable equipment",
      "ahu",
      "bom",
    ],
    example: `import { defineScript, parts, units } from "@permitzip/bim-script";
export default defineScript({
  kind: "part",
  reads: {},
  parameters: {},
  run(ctx) {
    const b = parts.part("Modular Air Handler", { type: "AHU-10K", category: "mechanical_equipment" });
    b.box({ length: units.ft(12), width: units.ft(6), height: units.ft(6) });
    b.connector("right", { id: "supply", label: "Supply air", domain: "duct", systemKind: "supply_air", shape: "rect", width: units.in(36), height: units.in(24), endType: "mechanical.flanged" });
    const def = {
      ...b.build(),
      scheduleKey: "firm:office_hvac_availability",
      sections: [
        { id: "filter", name: "MERV-13 Filter Bank", role: "filter", order: 1, params: { cleanPdInWc: 0.35 } },
        { id: "coil", name: "Chilled Water Cooling Coil", role: "coil", order: 2, params: { ratedMbh: 360 } },
        {
          id: "fan",
          name: "Supply Fan Array",
          role: "blower",
          order: 3,
          connectorIds: ["supply"],
          curves: {
            part_load_power: {
              kind: "cubic" as const,
              independentVar: "flow_fraction",
              dependentVar: "power_fraction",
              coefficients: [0.04, 0.15, -0.05, 0.86] as [number, number, number, number],
              minX: 0.2,
              maxX: 1.0,
            },
          },
        },
      ],
    };
    ctx.parts.define("sample.ahu.10k", def);
  },
});
`,
};

/** Composable equipment part sections, performance curves, and operating schedules (`parts:sections_1`). */
export function performanceCurvesAndSectionsRecipe(): KitRecipe {
  return PERFORMANCE_CURVES_AND_SECTIONS_RECIPE;
}

/** Composable modular HVAC/hydronic equipment, logical links, live schematics, real EnergyPlus loops, and cut-sheet verification. */
export function modularHvacSchematicsRecipe(): KitRecipe {
  return MODULAR_HVAC_SCHEMATICS_AND_TOPOLOGY_RECIPE;
}

/** Annual 8,760-hr EPW compilation and pure-model ScenarioOverlay comparison + undoable apply. */
export function annualEpwAndScenariosRecipe(): KitRecipe {
  return ANNUAL_EPW_AND_SCENARIO_COMPARISON_RECIPE;
}

/** Every recipe the kit serves, including kernel-generated recipes for active connector endTypes, service kinds, lockable categories, envelope/EnergyPlus inspection, and composable part performance. */
export function allKitRecipes(): readonly KitRecipe[] {
  return [
    ...KIT_RECIPES,
    connectorEndTypesRecipe(),
    systemKindsRecipe(),
    lockableCategoriesRecipe(),
    envelopeAndEnergyPlusRecipe(),
    performanceCurvesAndSectionsRecipe(),
    modularHvacSchematicsRecipe(),
    annualEpwAndScenariosRecipe(),
  ];
}

const NAMESPACE_TOPIC_STOP = new Set([
  "kit", "script", "mutiny", "model", "element", "elements", "read", "create",
  "update", "list", "get", "set", "check", "checks", "bim", "project", "add",
  "new", "edit", "run", "apply", "data", "info", "query", "find", "by", "all",
  "from", "to", "for", "of", "in", "on", "with", "and", "or", "the", "a", "an",
]);

function topicStem(word: string): string {
  if (word.endsWith("ies") && word.length > 4) return `${word.slice(0, -3)}y`;
  if (word.endsWith("ches") || word.endsWith("shes") || word.endsWith("xes")) return word.slice(0, -2);
  if (word.endsWith("s") && !word.endsWith("ss") && word.length > 3) return word.slice(0, -1);
  return word;
}

/** One kit namespace summarized automatically from `KIT_ENTRIES` — zero manual sync required when functions are added. */
export interface KitNamespaceSummary {
  readonly namespace: string;
  readonly count: number;
  readonly names: readonly string[];
  readonly topics: readonly string[];
}

/**
 * Dynamic catalog of every kit namespace derived directly from `KIT_ENTRIES`.
 * Adding a function or namespace to `KIT_ENTRIES` updates this automatically,
 * keeping top-level discovery O(namespaces) instead of O(all functions).
 */
export function kitNamespaceCatalog(maxTopics = 5): readonly KitNamespaceSummary[] {
  const groups = new Map<string, KitEntry[]>();
  for (const e of KIT_ENTRIES) {
    const dot = e.name.indexOf(".");
    const ns = dot < 0 ? "" : e.name.slice(0, dot);
    const list = groups.get(ns) ?? [];
    list.push(e);
    groups.set(ns, list);
  }
  const out: KitNamespaceSummary[] = [];
  for (const [namespace, entries] of groups.entries()) {
    const names = entries.map((e) => (namespace ? e.name.slice(namespace.length + 1) : e.name));
    if (!namespace) {
      out.push({ namespace, count: entries.length, names, topics: [] });
      continue;
    }
    const nsStem = topicStem(namespace.toLowerCase());
    const df = new Map<string, { count: number; first: number; raw: string }>();
    let ord = 0;
    for (const e of entries) {
      const seenInEntry = new Set<string>();
      for (const rawTopic of e.topics) {
        const clean = rawTopic.trim().toLowerCase();
        if (!clean || clean.length > 22) continue;
        const st = topicStem(clean);
        const tokens = clean.split(/\s+/);
        if (NAMESPACE_TOPIC_STOP.has(clean) || NAMESPACE_TOPIC_STOP.has(st)) continue;
        if (st === nsStem || tokens.some((tok) => topicStem(tok) === nsStem)) continue;
        if (seenInEntry.has(st)) continue;
        seenInEntry.add(st);
        const prev = df.get(st);
        if (prev) prev.count += 1;
        else df.set(st, { count: 1, first: ord++, raw: clean });
      }
    }
    const topics = [...df.values()]
      .sort((a, b) => b.count - a.count || a.raw.length - b.raw.length || a.first - b.first)
      .slice(0, maxTopics)
      .map((t) => t.raw);
    out.push({ namespace, count: entries.length, names, topics });
  }
  return out;
}

/** Compact one-line summary for a namespace in the top-level reference index. */
export function formatKitNamespaceLine(summary: KitNamespaceSummary): string {
  if (!summary.namespace) return summary.names.join(",");
  return summary.topics.length > 0
    ? `${summary.namespace} (${summary.count}): ${summary.topics.join(",")}`
    : `${summary.namespace} (${summary.count}): ${summary.names.slice(0, 5).join(",")}`;
}

/** Namespaces closest to a misspelled namespace guess. */
export function nearNamespaceNames(guess: string, limit = 5): readonly string[] {
  const namespaces = kitNamespaceCatalog().filter((n) => n.namespace).map((n) => n.namespace);
  return spelledNear(guess, namespaces).slice(0, limit);
}

export { COMPACT_NAMESPACE_THRESHOLD, REFERENCE_TOPIC_LIMIT, type KitNamespaceFunctionFull, type KitNamespaceFunctionCompact,
  type KitNamespaceRecipeFull, type KitNamespaceRecipeCompact, type KitNamespaceQueryResult } from "./namespace-page";

/** Match against complete source text before projecting any results for discovery. */
export function queryKitNamespace(namespace: string, search?: string, options?: NamespacePageOptions): KitNamespaceQueryResult | null {
  const wanted = namespace.trim().toLowerCase();
  const catalogEntry = kitNamespaceCatalog().find((n) => n.namespace.toLowerCase() === wanted && n.namespace !== "");
  if (!catalogEntry) return null;
  const canonical = catalogEntry.namespace;
  const prefixes = canonical.toLowerCase() === "parts" ? ["parts.", "partbuilder."] : [`${canonical.toLowerCase()}.`];
  const allFns = KIT_ENTRIES.filter((e) => {
    const lower = e.name.toLowerCase();
    return prefixes.some((p) => lower.startsWith(p));
  });
  const allRecipes = allKitRecipes().filter((r) =>
    r.uses.some((u) => {
      const lower = u.toLowerCase();
      return prefixes.some((p) => lower.startsWith(p));
    }),
  );

  // The namespace is already chosen, and every entry carries its word in its name (`routes.branch`): a search that
  // repeats it ("route a drain") would match every entry and answer with the whole namespace again. Leave the
  // namespace's own words out of the match; a search of nothing else narrows nothing and lists the namespace.
  // `parts` also lists `PartBuilder.*`: only a word every entry's prefix shares is the namespace's own ("part"), so
  // "builder" still narrows to the builder's entries.
  const prefixWords = [...new Set(allFns.map((e) => e.name.slice(0, e.name.indexOf("."))))].map((prefix) => new Set(words(prefix)));
  const ownWords = new Set([...(prefixWords[0] ?? [])].filter((w) => prefixWords.every((set) => set.has(w))));
  const q = (search ? words(search) : []).filter((w) => !ownWords.has(w));
  const phrase = search && q.length > 0 ? normalizeSearchPhrase(search) : "";
  const matchedFns = q.length > 0
    ? allFns
        .map((e) => {
          const options = kitOptions(e);
          const s = score(q, phrase, [
            { text: searchTopics(e, phrase), weight: 3 },
            { text: e.name, weight: 3 },
            { text: e.summary, weight: 2 },
            { text: options.join(" "), weight: 2 },
          ]);
          return { entry: e, score: s };
        })
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score || a.entry.name.localeCompare(b.entry.name))
        .map((x) => x.entry)
    : allFns;

  const matchedRecipes = q.length > 0
    ? allRecipes
        .map((r) => ({
          recipe: r,
          score: score(q, phrase, [
            { text: r.topics.join(" "), weight: 4 },
            { text: r.task, weight: 4 },
            { text: r.name, weight: 3 },
            { text: r.summary, weight: 1 },
          ]),
        }))
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score || a.recipe.name.localeCompare(b.recipe.name))
        .map((x) => x.recipe)
    : allRecipes;

  return namespacePage({
    namespace: canonical,
    total: allFns.length,
    ...(q.length > 0 ? { matched: matchedFns.length } : {}),
    ...(search?.trim() ? { search: search.trim() } : {}),
  }, matchedFns, matchedRecipes, options);
}

export type KitTopicResult =
  | {
      readonly kind: "recipe";
      readonly name: string;
      readonly task: string;
      readonly summary: string;
      readonly steps: readonly string[];
      readonly uses: readonly string[];
      readonly example: string;
    }
  | {
      readonly kind: "function";
      readonly name: string;
      readonly summary: string;
      readonly signature: string;
      readonly example: string;
    };

/**
 * Resolve one kit recipe or function by exact name, recipe task, or exact
 * case-insensitive topic tag (e.g. `"open ends"`, `"connector disposition"`,
 * `"connector role"`). Skips topic-tag matching for exact `ctx.edit` command
 * names so commands still answer as commands.
 */
export function referenceTopic(name: string): KitTopicResult | null {
  const key = name.trim().toLowerCase();
  if (!key) return null;
  const recipes = allKitRecipes();
  // A listing's exact recipe name must round-trip even when another recipe uses it as a task.
  const exactRecipe = recipes.find((r) => r.name.toLowerCase() === key) ?? recipes.find((r) => r.task.toLowerCase() === key);
  if (exactRecipe) {
    return {
      kind: "recipe",
      name: exactRecipe.name,
      task: exactRecipe.task,
      summary: exactRecipe.summary,
      steps: exactRecipe.steps,
      uses: exactRecipe.uses,
      example: exactRecipe.example,
    };
  }
  const exactEntry = kitFunctionIndex().find(key);
  if (exactEntry) {
    return {
      kind: "function",
      name: exactEntry.name,
      summary: exactEntry.summary,
      signature: exactEntry.signature,
      example: exactEntry.example,
    };
  }
  // Exact `ctx.edit` command names (e.g. `lock_elements`, `demolish_elements`) stay commands, not topic-tag matches.
  if (commandNamed(name) !== null) return null;
  const taggedRecipe = recipes.find((r) => r.topics.some((t) => t.toLowerCase() === key));
  if (taggedRecipe) {
    return {
      kind: "recipe",
      name: taggedRecipe.name,
      task: taggedRecipe.task,
      summary: taggedRecipe.summary,
      steps: taggedRecipe.steps,
      uses: taggedRecipe.uses,
      example: taggedRecipe.example,
    };
  }
  const taggedEntry = KIT_ENTRIES.find((e) => e.topics.some((t) => t.toLowerCase() === key) || e.searchPhrases?.some((t) => t.toLowerCase() === key));
  if (taggedEntry) {
    return {
      kind: "function",
      name: taggedEntry.name,
      summary: taggedEntry.summary,
      signature: taggedEntry.signature,
      example: taggedEntry.example,
    };
  }
  return null;
}

/** The functions and recipes a guessed topic name most likely meant, best first: a near spelling, then a search on its words. */
export function nearTopicNames(guess: string, limit = 5): readonly string[] {
  const names = [...KIT_ENTRIES.map((e) => e.name), ...allKitRecipes().map((r) => r.name)];
  const searched = searchReference(guess, limit + 3)
    .filter((h) => h.kind === "function" || h.kind === "recipe")
    .map((h) => h.name);
  return [...new Set([...spelledNear(guess, names), ...searched])].slice(0, limit);
}

function score(query: readonly string[], phrase: string, fields: readonly { readonly text: string; readonly weight: number }[]): number {
  let total = 0;
  const matched = new Set<string>();
  for (const f of fields) {
    const have = new Set(words(f.text));
    for (const q of query) {
      if (have.has(q)) {
        total += f.weight;
        matched.add(q);
      }
    }
    if (phrase.length > 3 && f.text.toLowerCase().includes(phrase)) total += f.weight * 2;
  }
  if (matched.size > 1) total += (matched.size - 1) * 4;
  return total;
}

/**
 * Two hits with the same score: the kit's own (recipes, examples, functions,
 * commands) by name as before, then a model's add-on reads in code-point
 * order, so their order is the same on every machine. Keeping the two groups
 * apart keeps the order total and leaves the kit's own order unchanged.
 */
function tiedHitOrder(a: ReferenceHit, b: ReferenceHit): number {
  const aRead = a.kind === "read";
  if (aRead !== (b.kind === "read")) return aRead ? 1 : -1;
  return aRead ? codePointOrder(a.name, b.name) : a.name.localeCompare(b.name);
}

/** Most functions a bare namespace word ("branch") lists in full by default; bigger families keep the short default. */
const SMALL_NAMESPACE_FAMILY = 12;

/** What the reference has on a topic ("how do I make a rooftop unit"), best first: recipes, kit functions and commands. */
export function searchReference(query: string, requestedLimit?: number): readonly ReferenceHit[] {
  const limit = requestedLimit ?? 8;
  const q = words(query);
  const phrase = normalizeSearchPhrase(query);
  const explicitPrefix = namespacePrefixOf(query);
  // Bare aliases share the namespace ranking pass. Only explicit requests
  // like "branches.*" may expand the caller's result limit.
  const nsPrefix = explicitPrefix ?? KIT_NAMESPACE_SEARCH_PREFIXES.get(phrase) ?? null;
  if (q.length === 0 && !nsPrefix) return [];
  const hits: { hit: ReferenceHit; score: number }[] = [];
  const recipes = allKitRecipes();
  // When the query names a recipe, prefer the helpers that recipe uses
  // over equally tagged functions that only mention the same subject.
  // Match after removing filler words, never on a single broad noun.
  const recipeName = q.length > 1 && !nsPrefix ? q.join(" ") : "";
  const recipeUses = new Set<string>();
  for (const r of recipes) {
    if (recipeName && words(r.name).join(" ") === recipeName) {
      for (const name of r.uses) recipeUses.add(name);
    }
    const s = score(q, phrase, [{ text: r.topics.join(" "), weight: 4 }, { text: r.task, weight: 4 }, { text: r.name, weight: 3 }, { text: r.summary, weight: 1 }]);
    if (s > 0) hits.push({ hit: { kind: "recipe", name: r.name, task: r.task, summary: r.summary, steps: r.steps, uses: r.uses, example: r.example }, score: s + 1 });
  }
  for (const x of KIT_EXAMPLES) {
    const s = score(q, phrase, [{ text: x.topics.join(" "), weight: 2 }, { text: x.title, weight: 2 }]);
    if (s > 0) hits.push({ hit: { kind: "example", name: x.name, title: x.title, builds: x.builds, read: `bim_script_reference({ example: "${x.name}" })` }, score: s });
  }
  let nsMatches = 0;
  for (const e of KIT_ENTRIES) {
    const inNs = nsPrefix !== null && e.name.toLowerCase().startsWith(nsPrefix);
    const options = kitOptions(e);
    const baseScore = score(q, phrase, [{ text: searchTopics(e, phrase), weight: 3 }, { text: e.name, weight: 3 }, { text: e.summary, weight: 1 }, { text: options.join(" "), weight: 2 }]);
    const directTopic = recipeUses.has(e.name) && e.topics.some((topic) => words(topic).join(" ") === recipeName);
    const s = baseScore + (inNs ? 25 : 0) + (directTopic ? 4 : 0);
    if (inNs) nsMatches += 1;
    const matched = matchedOptions(q, options);
    if (s > 0) hits.push({ hit: { kind: "function", name: e.name, summary: e.summary, signature: e.signature, example: e.example, ...(matched.length > 0 ? { options: matched } : {}) }, score: s });
  }
  for (const read of scriptAddOnReads()) {
    const inNs = nsPrefix !== null && read.name.toLowerCase().startsWith(nsPrefix);
    if (inNs) nsMatches += 1;
    const s = score(q, phrase, [{ text: read.name, weight: 4 }, { text: read.label, weight: 3 }, { text: read.addOn, weight: 2 }]);
    if (s || inNs) hits.push({ hit: read, score: s + (inNs ? 25 : 0) });
  }
  for (const c of scriptCommands()) {
    const fields = commandOptions(c);
    const names = fields.map((f) => f.name);
    const s = score(q, phrase, [
      { text: c.type.replace(/_/g, " "), weight: 2 },
      { text: names.join(" "), weight: 2 },
      { text: fields.map((f) => f.doc).join(" "), weight: 1 },
      { text: aliasesOf(c.type).join(" "), weight: 3 },
    ]) + (q.length > 0 ? exactOption(phrase, c.type, names) : 0);
    if (s <= 0) continue;
    const matched = matchedOptions(q, names);
    const takes = matched.length > 0 ? ` takes ${matched.join(", ")};` : ";";
    hits.push({
      hit: { kind: "command", name: c.type, from: c.from, summary: `ctx.edit({ type: "${c.type}", … })${takes} its fields: bim_script_reference({ command: "${c.type}" })`, ...(matched.length > 0 ? { options: matched } : {}) },
      score: s,
    });
  }
  // An explicit "branches.*" lists the whole family; a bare namespace word with no limit asked does too while the family is small.
  const effectiveLimit = nsPrefix && nsMatches > limit && (explicitPrefix || (requestedLimit === undefined && nsMatches <= SMALL_NAMESPACE_FAMILY)) ? nsMatches : limit;
  return hits
    .sort((a, b) => b.score - a.score || tiedHitOrder(a.hit, b.hit))
    .slice(0, effectiveLimit)
    .map((h) => h.hit);
}

/** Shared types the kit's signatures use. Generated from the commands where a command defines them. */
const KIT_PRELUDE = `/** \`parts.unitAirPath\`: what the submitted unit has, in the order the air meets it. */
export interface UnitAirPathSpec {
  /** Fan before (\`blow_through\`) or after (\`draw_through\`) the cooling coil. */
  readonly fan: "blow_through" | "draw_through";
  /** True: the outdoor and return dampers modulate for free cooling. False: a fixed minimum outdoor position. */
  readonly economizer: boolean;
  /**
   * Outdoor dry bulb (°F) and enthalpy (Btu/lb) above which the economizer returns to minimum outdoor air. The sequence of
   * operation and the energy model both read these. Leave out what the unit's controls don't state.
   */
  readonly economizerHighLimitF?: number;
  readonly economizerHighLimitBtuLb?: number;
  /** One motor linked to both economizer dampers, or a motor on each. Leave out when the product data doesn't say. */
  readonly damperActuators?: "linked" | "separate";
  /** How extra air leaves the unit. Leave out when the unit has no relief. */
  readonly relief?: "barometric" | "powered";
  readonly filterMerv?: number;
  /** A coil after the cooling coil that puts heat back to hold humidity. */
  readonly reheat?: "hot_gas" | "electric";
  readonly heat?: "electric" | "gas";
  /** Compressor stages. Leave out when the product data doesn't say. */
  readonly coolingStages?: number;
  /** Where duct smoke detectors are. */
  readonly smokeDetectors?: readonly ("supply" | "return")[];
  /**
   * The unit's duct connectors. Supply and return default to \`sa\` and \`ra\`. Name the outdoor air and relief
   * connectors when the type has them: the coil load calculation starts the outdoor air at its connector.
   */
  readonly connectors?: { readonly supply?: string; readonly return?: string; readonly outdoor?: string; readonly relief?: string };
}

type SavedAnalysis = Extract<EditCommand, { type: "save_analysis_result" }>;
export interface UnitAirStatesSummary {
  readonly status: "current" | "out_of_date" | "not_simulated";
  readonly run: string | null;
  readonly values: Readonly<SavedAnalysis["values"]>;
  readonly parts: Readonly<NonNullable<SavedAnalysis["parts"]>>;
  readonly notes: readonly string[];
}

/** A unit's manufacturer ratings for the energy model; capacities are AHRI net. \`heating\` is required. */
export interface HvacRatings {
  readonly heating: "heat_pump" | "electric_resistance" | "gas" | "hot_water" | "none";
  readonly coolingBtuh?: number; readonly heatingBtuh?: number; readonly supplementalHeatKw?: number; readonly airflowCfm?: number; readonly outdoorAirCfm?: number;
  readonly seer2?: number; readonly eer2?: number; readonly hspf2?: number; readonly eer?: number; readonly cop47?: number; readonly afue?: number;
  readonly economizer?: boolean; readonly economizerHighLimitF?: number; readonly economizerHighLimitBtuLb?: number;
}
/** What \`mechanical.energyCodeCheck\` needs beyond \`HvacRatings\`. Give only what the submittal states. */
export interface EnergyCodeData {
  readonly equipmentClass?: "split_air_conditioner" | "packaged_air_conditioner" | "split_heat_pump" | "packaged_heat_pump" | "ptac" | "pthp" | "other";
  readonly ieer?: number; readonly cop17?: number; readonly zoning?: "single_zone" | "multiple_zone"; readonly economizer?: "none" | "air" | "water";
  readonly economizerHighLimit?: "fixed_dry_bulb" | "differential_dry_bulb" | "fixed_enthalpy_fixed_dry_bulb" | "differential_enthalpy_fixed_dry_bulb";
  /** High-limit settings, °F and Btu/lb. */
  readonly economizerHighLimitF?: number; readonly economizerHighLimitBtuLb?: number; readonly economizerRelief?: "none" | "barometric" | "powered";
  readonly economizerFaultDetection?: boolean; readonly modulatingOutdoorDamper?: boolean; readonly demandControlVentilation?: boolean;
  /** Enthalpy recovery ratio at design, percent. 0 says the unit has no energy recovery. */
  readonly energyRecoveryRatioPct?: number; readonly exhaustAirCfm?: number; readonly outdoorDamperMotorized?: boolean;
  /** Damper leakage at 1 in. w.g., cfm per ft² of damper. */
  readonly outdoorDamperLeakage?: number; readonly exhaustDamperMotorized?: boolean; readonly exhaustDamperLeakage?: number;
  /** The damper's smaller dimension, inches. */
  readonly exhaustDamperMinIn?: number;
  /** Totals for every fan in the system: supply, return, relief, exhaust, terminal. */
  readonly fanMotorHp?: number; readonly fanBhp?: number;
  /** The code's pressure adjustment A, brake horsepower, with credits and deductions. */
  readonly fanPressureAdjustmentHp?: number; readonly fanVolumeControl?: "constant" | "single_zone_variable" | "multiple_zone_variable";
  readonly fanLowSpeedPct?: number; readonly fanLowPowerPct?: number; readonly automaticStart?: boolean; readonly setbackControl?: boolean;
  readonly supplementalHeatLockout?: boolean;
  /** Exceptions claimed for the unit, as the code lists them (\`mechanical.energyCode(ctx).code.exceptions\`), such as "economizer:heat_recovery". */
  readonly exceptions?: readonly string[];
}
/** One published capacity point. Sensible may be zero or negative only in a reheat mode. */
export interface CoolingCapacityRow {
  readonly airflowCfm: number;
  /** Entering wet bulb, entering dry bulb and outdoor dry bulb, °F. */
  readonly ewbF: number; readonly edbF: number; readonly odbF: number;
  readonly totalBtuh: number; readonly sensibleBtuh: number; readonly compressorKw?: number;
}
/** A reheat mode's table: evaporator and reheat coil together. \`indoorFanW\` as on the stage, for a net table. */
export interface CoolingModeTableSpec { readonly rows: readonly CoolingCapacityRow[]; readonly indoorFanW?: number | Readonly<Record<number, number>> }
export interface CoolingCapacityStageSpec extends CoolingModeTableSpec {
  /** Supply airflow while this stage runs. */
  readonly airflowCfm: number;
  readonly subcooling?: CoolingModeTableSpec;
  readonly hotGasReheat?: CoolingModeTableSpec;
}
export interface CoolingCapacityTableSpec {
  readonly basis: "gross" | "net";
  /** The submittal, table and date the numbers come from. */
  readonly source: string;
  /** Lowest stage first. */
  readonly stages: readonly CoolingCapacityStageSpec[];
}
/** A part's air pressure drop on its type: inches of water at the airflow it is rated at, or a loss coefficient C. The manufacturer's or the engineer's value. */
export interface AirPressureDrop { readonly inWc?: number; readonly atCfm?: number; readonly lossCoefficient?: number }
export type TitleSignatureField = "engineer_name" | "checked_by" | "seal_statement";
export type DurationReading = { readonly s: "minutes"; readonly minutes: number; readonly source: string; readonly unit: "min" | "h" } | { readonly s: "no_unit"; readonly number: number; readonly source: string } | { readonly s: "blank" } | { readonly s: "unreadable"; readonly source: string };
export interface HostedFinishSpec {
  readonly expectedRevision: number; readonly id: string; readonly spaceId: string; readonly overheadSlabId: string;
  readonly typeId: string; readonly outline: readonly { readonly x: Measure; readonly y: Measure }[];
  readonly height: Measure; readonly minimumHeightAboveDatum: Measure; readonly minimumGapBelowSlab: Measure;
  readonly assumption: "finish_only_support_not_designed"; readonly confirm?: string;
}
export interface HostedFinishReceipt {
  readonly format: "mutiny.hosted-finish-review/v1"; readonly modelId: string; readonly revision: number;
  readonly ceilingId: string; readonly spaceId: string; readonly levelId: string; readonly overheadSlabId: string;
  readonly upperLevelId: string; readonly typeId: string; readonly outlineMm: readonly { x: number; y: number }[];
  readonly planArea: Measure; readonly height: Measure; readonly undersideElevation: Measure; readonly gapToUnderside: Measure;
  readonly minimumHeightAboveDatum: Measure; readonly minimumGapBelowSlab: Measure;
  readonly assumption: "finish_only_support_not_designed"; readonly digest: string;
}
export type HostedFinishResult =
  | { readonly status: "withheld"; readonly reason: string }
  | { readonly status: "reviewed" | "proposed"; readonly receipt: HostedFinishReceipt };

export type TitleReviewField = "project_name" | "project_number" | "contract_number" | TitleSignatureField;
export type TitleSignaturePolicy = { readonly field: TitleSignatureField; readonly expectation: "required" } | { readonly field: TitleSignatureField; readonly expectation: "not_applicable"; readonly reason: string };
export interface ReviewedTitleProfile {
  readonly status: "reviewed"; readonly source: { readonly id: string; readonly digest: string }; readonly projectName: string;
  readonly projectNumber: { readonly kind: "project_number"; readonly value: string }; readonly contractNumber: { readonly kind: "contract_number"; readonly value: string };
  readonly disciplines: readonly { readonly discipline: string; readonly signatures: readonly TitleSignaturePolicy[] }[];
}
export interface TitleFieldObservation { readonly field: TitleReviewField; readonly text: string }
export interface TitleBlockReview {
  readonly status: "matches_reviewed_fields" | "needs_review" | "unresolved_assignment"; readonly discipline: string; readonly source: ReviewedTitleProfile["source"];
  readonly fields: readonly { readonly field: TitleReviewField; readonly status: "match" | "mismatch" | "unobserved" | "required_blank" | "required_text_present" | "exception_blank" | "unexpected_text"; readonly reason?: string }[];
  readonly evidenceOrigin: "supplied_observations_only";
}
export type PlanVisibilityReason =
  | "drawn"
  | "another discipline's run, left out of this discipline's plan"
  | "its category is hidden in this view"
  | "outside the view range"
  | "hidden by a group, phase or hidden-element setting";

export interface PlanVisibilityElement {
  readonly id: string;
  readonly kind: string;
  readonly mark: string | null;
  readonly discipline: string;
  readonly drawn: boolean;
  /** halftone is another discipline's work printed as reference; ink the view's own. Null when not drawn. */
  readonly tone: "ink" | "halftone" | null;
  /** True when the element stands on another level and reaches into the view's range. */
  readonly fromOtherLevel: boolean;
  readonly reason: PlanVisibilityReason;
}

export interface PlanVisibilityTag {
  readonly itemId: string;
  readonly hostId: string;
  readonly hostDrawn: boolean;
  /** A tag on an element the plan doesn't draw is left off the plan too. */
  readonly drawn: boolean;
}

export interface PlanVisibilityFinding {
  readonly code: "view_range_unset" | "view_has_no_level" | "discipline_unset" | "other_discipline_drawn" | "other_level_reaches_in" | "tags_on_hidden_elements";
  readonly severity: "setting" | "info";
  readonly message: string;
  /** The view setting that changes it. */
  readonly fix: string;
}

export interface PlanVisibilityReport {
  readonly viewId: string;
  readonly viewName: string;
  readonly level: string | null;
  readonly discipline: string | null;
  readonly range: { readonly mode: "unset" | "bounded"; readonly lowMm: number | null; readonly highMm: number | null; readonly auto: string | null };
  readonly elements: readonly PlanVisibilityElement[];
  readonly tags: readonly PlanVisibilityTag[];
  readonly findings: readonly PlanVisibilityFinding[];
}

export type SheetProofKind = "collision" | "tight" | "label_off_host" | "value_mismatch" | "unit_leak" | "title_block_overflow" | "viewport_overhang" | "viewport_overlap" | "note_overhang";
export interface SheetProofFinding {
  readonly kind: SheetProofKind; readonly ids: readonly string[]; readonly at: { readonly x: number; readonly y: number }; readonly message: string;
  readonly source?: "generated" | "typed" | "nominal"; readonly viewId?: string; readonly dense?: boolean;
}
export interface PageProof {
  readonly sheetNumber: string;
  readonly sheetId: string;
  readonly printHash: string;
}
export interface PageRevisionSet {
  readonly latest: readonly PageProof[];
  readonly added: readonly string[];
  readonly changed: readonly string[];
  readonly unchanged: readonly string[];
  readonly notReviewed: readonly string[];
}
export interface ProofSheetReport {
  readonly sheetId: string; readonly sheetNumber: string; readonly findings: readonly SheetProofFinding[]; readonly totalFindings: number;
  readonly counts: Readonly<Record<SheetProofKind, number>>; readonly crowdedLabels: number;
  readonly views: readonly { readonly viewId: string; readonly labels: number; readonly crowded: number; readonly dense: boolean }[];
  /** sha384: of the native drawing as it prints. Not the model revision, linked backgrounds or host picture bytes. */
  readonly printHash: string;
}
export type SourceCandidateStatus = "available" | "read-only" | "missing" | "disconnected" | "wrong" | "not-checked";
export type SourceMountStatus = SourceCandidateStatus | "ambiguous";
export interface SourceCandidateWitness { readonly id: string; readonly status: SourceCandidateStatus }
export interface SourceMountWitness { readonly id: string; readonly candidates: readonly SourceCandidateWitness[]; readonly pinnedFileIds: readonly string[] }
export interface SourceAliasRequest { readonly id: string; readonly mountId: string; readonly fileId: string; readonly destination: string; readonly transfer: "copy" | "link" }
export interface SourceIntakeInput { readonly mounts: readonly SourceMountWitness[]; readonly requests: readonly SourceAliasRequest[]; readonly occupiedAliases: readonly string[] }
export interface SourceMountReview { readonly id: string; readonly status: SourceMountStatus; readonly candidateId?: string; readonly candidates: readonly SourceCandidateWitness[] }
export interface SourceAliasReview extends SourceAliasRequest { readonly status: "ready" | "collision" | "invalid-destination" | "source-unavailable" | "file-not-pinned" }
export interface SourceIntakeReview { readonly status: "ready" | "partial" | "blocked" | "no-actions"; readonly mounts: readonly SourceMountReview[]; readonly rows: readonly SourceAliasReview[] }
export type IssueAudience = "owner" | "submission";
export type AudienceCategory = "internal_note" | "placeholder" | "private_price" | "client_detail" | "old_supplier_code";
export type AudienceFindingCode = AudienceCategory | "hidden_sheet" | "unreviewed_metadata" | "embedded_file" | "unreadable" | "unsupported_surface" | "source_changed" | "source_missing";
export interface AudienceRule { readonly id: string; readonly category: AudienceCategory; readonly phrase: string; readonly audiences: readonly IssueAudience[] }
export interface AudienceLocation { readonly artifactId: string; readonly at: string }
export interface AudienceEvidence extends AudienceLocation { readonly text?: string; readonly observation?: AudienceFindingCode }
export interface AudienceIssuePreview { readonly audience: IssueAudience; readonly status: "blocked" | "reviewable"; readonly evidenceOrigin: "supplied_observations_only"; readonly findings: readonly (AudienceLocation & { readonly code: AudienceFindingCode; readonly ruleId?: string })[] }
export interface PlotPaperMm { readonly widthMm: number; readonly heightMm: number }
export interface PlotPointMm { readonly xMm: number; readonly yMm: number }
export interface ExternalPlotExpectation {
  readonly page: number; readonly paper: PlotPaperMm; readonly paperToleranceMm: number; readonly sheetNumber: string;
  readonly titleBlock: { readonly region: { left: number; top: number; right: number; bottom: number }; readonly numberText: string; readonly titleText: string; readonly revisionText: string };
  readonly scale: { readonly denominator: number; readonly modelDistanceMm: number; readonly firstLabel: string; readonly secondLabel: string; readonly toleranceMm: number };
}
export interface ExternalPlotEvidence {
  readonly page: number; readonly visiblePaper: PlotPaperMm; readonly mediaPaper: PlotPaperMm;
  readonly titleBlock: { readonly number: boolean; readonly title: boolean; readonly revision: boolean };
  readonly scaleAnchors: readonly [PlotPointMm, PlotPointMm] | null;
}
export interface ExternalPlotAssessment {
  readonly status: "needs_review" | "matches_selected_controls";
  readonly issues: readonly ("wrong_page" | "paper_size" | "visible_size" | "title_block" | "scale_unobserved" | "wrong_scale")[];
  readonly expectedSpanMm: number; readonly measuredSpanMm: number | null; readonly evidenceOrigin: "supplied_measurements_only";
}
export interface TechnicalRoomFitSpec { readonly equipmentId: string; readonly drawingBasisIds: readonly string[]; readonly inletIds: readonly string[]; readonly clearanceIds: readonly string[]; readonly variants: readonly { readonly name: string; readonly regionId: string }[]; }
export interface TechnicalRoomFitReport { readonly basisId: string; readonly review: "geometry_only"; readonly basis: object; readonly variants: readonly object[]; readonly notChecked: readonly string[]; }
/** A quantity with its kind; build one with units.* (stored in SI). */
export interface Measure { readonly kind: string; readonly value: number }
export type StructuralLoadCriterionKey = "superimposedDeadLoad" | "floorLiveLoad" | "roofLiveLoad" | "snowLoad" | "equipmentAllowance";
export interface StructuralLoadCriterionValue {
  readonly status: "unset" | "set"; readonly value: number | null; readonly unit: "psf"; readonly source: string | null;
}
export interface StructuralLoadCriteriaLevel {
  readonly levelId: string; readonly name: string; readonly elevationMm: number;
  readonly classification: "floor" | "roof" | null;
  readonly classificationEvidence: {
    readonly suggestion: "floor" | "roof" | null; readonly status: "suggested" | "unresolved" | "conflicting";
    readonly floorDeckIds: readonly string[]; readonly roofDeckIds: readonly string[]; readonly roofIds: readonly string[];
    readonly buildingStory: boolean | null;
  };
  readonly values: Readonly<Record<StructuralLoadCriterionKey, StructuralLoadCriterionValue>>;
}
export interface StructuralLoadCriteriaReadResult {
  readonly recordStatus: "saved" | "not_saved"; readonly appliedToAnalysis: false; readonly message: string;
  readonly governingLoadingStandard: {
    readonly status: "recorded" | "unconfigured" | "unresolved"; readonly determinationKey: "code_of_record.structural.asce7";
    readonly instrument: string | null; readonly edition: string | null; readonly sourceReference: string | null;
    readonly adoptedAs: string | null; readonly hasUnconfirmedDraft: boolean; readonly message: string;
  };
  readonly levels: readonly StructuralLoadCriteriaLevel[];
  readonly orphaned: readonly {
    readonly levelId: string; readonly classification: "floor" | "roof"; readonly values: StructuralLoadCriteriaLevel["values"];
  }[];
}
export interface EquipmentWeightInput {
  /** Operating mass. Exclude items counted below. */
  readonly base: Measure | null;
  /** Additional masses. Supply explicit zero only for confirmed exclusions. */
  readonly curb: Measure | null;
  readonly accessories: Measure | null;
  /** Uniform depth over actual filled area after openings and voids. */
  readonly fill: "none" | {
    readonly netArea: Measure | null;
    readonly depth: Measure | null;
    readonly density: Measure | null;
  } | null;
}

export interface EquipmentWeightResult {
  readonly status: "hold" | "weight_only";
  readonly missing: readonly string[];
  readonly base: Measure | null;
  readonly curb: Measure | null;
  readonly accessories: Measure | null;
  readonly fillVolume: Measure | null;
  readonly fillMass: Measure | null;
  readonly totalMass: Measure | null;
  readonly gravityForce: Measure | null;
}

export interface StructuralSimpleBeamFromCriteriaResult {
  readonly calc: "struct.simple_beam"; readonly beamId: string; readonly levelId: string; readonly levelName: string;
  readonly criterion: Exclude<StructuralLoadCriterionKey, "equipmentAllowance">; readonly criterionSource: string | null;
  readonly areaLoadPsf: number; readonly tributaryWidthFt: number; readonly lineLoadPlf: number; readonly spanFt: number;
  readonly governingLoadingStandard: StructuralLoadCriteriaReadResult["governingLoadingStandard"];
  readonly assumptions: {
    readonly supportCondition: "simply_supported"; readonly loadCombinationApplied: false;
    readonly structuralSelfWeightIncluded: false; readonly otherCriteriaCombined: false; readonly modelMutated: false;
    readonly deflection: "calculated" | "not_calculated_missing_EI";
  };
  readonly calculation: RunResult;
}
/** One labelled set of simultaneous base reactions. Units per \`units\`: kip and kip·ft, or kN and kN·m. */
export interface PadReactionSetSpec { readonly id: string; readonly label?: string; readonly level: "service" | "strength"; readonly compression?: number; readonly uplift?: number; readonly vx?: number; readonly vy?: number; readonly mx?: number; readonly my?: number; readonly torsion?: number }
/** The \`struct.pad_footing_assembly\` input. imperial: plan sizes and depths in ft, other lengths in., forces kip, moments kip·ft, soil psf, f'c and fy psi, steel ksi, unit weights pcf. si: m, mm, kN, kN·m, kPa, MPa, kN/m³. In auto mode a value given is a lock. */
export interface PadFootingAssemblyInputSpec {
  readonly units: "imperial" | "si"; readonly mode?: "auto" | "check"; readonly design_id?: string; readonly revision?: string; readonly project?: string;
  readonly source?: { readonly kind: "manual" | "model"; readonly column_id?: string; readonly footing_id?: string; readonly anchor_assembly_id?: string; readonly model_revision?: string; readonly note?: string };
  readonly reactions: readonly PadReactionSetSpec[];
  readonly soil?: { readonly allowable_bearing?: number; readonly bearing_basis?: "gross" | "net"; readonly friction_coefficient?: number; readonly unit_weight?: number; readonly embedment_depth?: number; readonly groundwater?: "none" | { readonly depth: number }; readonly dead_surcharge?: number; readonly live_surcharge?: number; readonly passive?: { readonly elect: boolean; readonly resistance: number }; readonly sliding_fs?: number; readonly uplift_fs?: number; readonly overturning_fs?: number };
  readonly materials?: { readonly fc?: number; readonly fy?: number; readonly concrete_unit_weight?: number; readonly lambda?: number; readonly aggregate?: number; readonly plate_grade?: "A36" | "A572-50"; readonly plate_fy?: number; readonly rod_grade?: "F1554-36" | "F1554-55" | "F1554-105"; readonly weld_fexx?: number; readonly concrete_cracked?: boolean };
  readonly column?: { readonly section?: string; readonly d?: number; readonly bf?: number; readonly tf?: number; readonly tw?: number; readonly t?: number; readonly orientation_deg?: number; readonly offset_x?: number; readonly offset_y?: number; readonly shape?: string };
  readonly footing?: { readonly width_x?: number; readonly width_y?: number; readonly thickness?: number; readonly cover?: number; readonly bars_x?: { readonly size: string; readonly count: number }; readonly bars_y?: { readonly size: string; readonly count: number }; readonly bar_sizes?: readonly string[]; readonly keep_square?: boolean; readonly plan_increment?: number; readonly thickness_increment?: number; readonly min_thickness?: number; readonly max_width?: number; readonly max_thickness?: number; readonly lower_layer?: "x" | "y" };
  readonly plate?: { readonly n?: number; readonly b?: number; readonly thickness?: number; readonly grout_thickness?: number; readonly min_thickness?: number; readonly thickness_increment?: number; readonly plan_increment?: number; readonly weld_size?: number; readonly edge_distance?: number };
  readonly anchors?: { readonly diameter?: number; readonly embedment?: number; readonly count?: number; readonly pattern?: string; readonly spacing_n?: number; readonly spacing_b?: number; readonly hole_diameter?: number; readonly washers_welded?: boolean; readonly torqued?: boolean; readonly shear_transfer?: "friction" | "anchor_rods" | "shear_lug"; readonly plate_friction_coefficient?: number; readonly rod_to_column_clearance?: number };
  readonly max_iterations?: number;
}
export type PadFootingStatus = "PASS" | "FAIL" | "INCOMPLETE INPUTS" | "UNSUPPORTED" | "UNVERIFIED";
export interface PadFootingCheckRow { readonly key: string; readonly group: string; readonly label: string; readonly set: string | null; readonly demand: number; readonly capacity: number; readonly unit: string; readonly utilisation: number; readonly status: "pass" | "fail"; readonly methods: readonly { readonly id: string; readonly reference: string; readonly evidence: "primary" | "secondary" | "repository" | "derivation" | "unconfirmed" }[]; readonly words: string; readonly wordsMetric: string }
/** Lengths in the input's units (footing plan in ft or m, the rest in in. or mm). */
export interface PadFootingDesign {
  readonly footing: { readonly widthX: number; readonly widthY: number; readonly thickness: number; readonly barsX: { readonly size: string; readonly count: number }; readonly barsY: { readonly size: string; readonly count: number }; readonly cover: number };
  readonly plate: { readonly n: number; readonly b: number; readonly thickness: number; readonly grout: number; readonly weld: number; readonly grade: string };
  readonly anchors: { readonly diameter: number; readonly label: string; readonly grade: string; readonly embedment: number | null; readonly spacingN: number; readonly spacingB: number; readonly hole: number; readonly washer: number; readonly washerThickness: number; readonly count: number; readonly shearTransfer: string | null };
  readonly rodCoordinates: readonly { readonly x: number; readonly y: number }[];
  readonly locked: readonly string[];
}
export interface PadFootingAssemblyDetail {
  readonly status: PadFootingStatus; readonly statusReasons: readonly string[]; readonly mode: "auto" | "check"; readonly designId: string; readonly revision: string; readonly project: string | null; readonly units: "imperial" | "si";
  readonly source: { readonly kind: "manual" | "model"; readonly column_id?: string; readonly footing_id?: string; readonly anchor_assembly_id?: string; readonly model_revision?: string; readonly note?: string };
  readonly fingerprint: string; readonly calcVersion: string; readonly design: PadFootingDesign | null; readonly checks: readonly PadFootingCheckRow[];
  readonly governing: { readonly key: string; readonly label: string; readonly set: string | null; readonly utilisation: number } | null;
  readonly failures: readonly string[]; readonly missing: readonly string[]; readonly unsupported: readonly string[];
  readonly unverified: readonly { readonly method: string; readonly reference: string; readonly toConfirm: string }[]; readonly unverifiedInputs: readonly string[];
  readonly governingStrengthSet: string | null; readonly iterations: number; readonly designLog: readonly string[]; readonly notes: readonly string[];
  readonly reactions: readonly { readonly id: string; readonly label: string; readonly level: string; readonly compression: number; readonly uplift: number; readonly vx: number; readonly vy: number; readonly mx: number; readonly my: number; readonly torsion: number }[];
  readonly input: PadFootingAssemblyInputSpec;
}
export interface PadFootingAssemblyResult { readonly calc: "struct.pad_footing_assembly"; readonly status: PadFootingStatus; readonly detail: PadFootingAssemblyDetail; readonly calculation: RunResult }
export interface PadFootingFromModelSpec { readonly column: string; readonly footing?: string; readonly anchorAssembly?: string; readonly base: PadFootingAssemblyInputSpec; readonly mode?: "auto" | "check" }
export interface PadFootingFromModelResult { readonly input: PadFootingAssemblyInputSpec; readonly read: readonly string[]; readonly notes: readonly string[] }
export interface PadFootingApplySpec { readonly column: string; readonly footing?: string; readonly anchorAssembly?: string; readonly result: PadFootingAssemblyResult; readonly allowFootingResize?: boolean; readonly storeRecord?: boolean; readonly savedAt?: string; readonly mark?: string }
export interface PadFootingApplyResult { readonly footing: string; readonly anchorAssembly: string; readonly geometryDigest: string; readonly written: readonly string[] }
export interface PadFootingStaleResult {
  readonly footing: string; readonly designed: boolean; readonly stale: boolean; readonly reasons: readonly string[];
  readonly stored: { readonly designId: string | null; readonly revision: string | null; readonly status: string | null; readonly fingerprint: string | null; readonly calcVersion: string | null; readonly geometryDigest: string | null };
  readonly currentGeometryDigest: string | null;
}
export interface IssueVariantViewSelection { readonly viewportId: string; readonly title: string; readonly wallIds: readonly string[] }
export interface IssueVariantSheetSelection {
  readonly sheetId: string; readonly title: string; readonly number: string;
  readonly views: readonly IssueVariantViewSelection[]; readonly noteIds: readonly string[];
}
export interface IssueVariantSelection {
  readonly id: string; readonly name: string; readonly projectLabel: string; readonly monochrome: boolean;
  readonly sheets: readonly IssueVariantSheetSelection[];
}
export interface IssueVariantPlan {
  readonly id: string; readonly name: string; readonly monochrome: boolean;
  readonly sheets: readonly { readonly number: string; readonly title: string; readonly paperMm: { readonly x: number; readonly y: number };
    readonly viewCount: number; readonly wallCount: number; readonly noteCount: number; readonly appearanceDigest: string }[];
}
/** Canonical pinned reference to an immutable external source document or snapshot (id, revision, sha256 digest). */
export interface SourceDocumentPin { readonly id: string; readonly revision: string; readonly digest: string }
/** Whole minor units of one currency, such as USD cents. */
export interface MoneyAmount { readonly minor: number; readonly currency: string }
export interface CostReportScope { readonly projectId: string; readonly scopeId: string; readonly basis: string; readonly currency: string }
/** Hosted branch metadata carried on a script slice when the model server supports branches. */
/** parentId: the branch it was started from, or null when started from Main. baseRevision: the revision of that parent it started from (or last rebased onto). proposal: its pending merge (state "open" or "partly_merged"), null when none, absent when the host can't tell. Open proposals may already be approved. */
export interface SliceBranchInfo { readonly id: string; readonly name: string; readonly state: string; readonly baseRevision: number; readonly parentId?: string | null; readonly proposal?: SliceBranchProposal | null }
/** from: "main", or the id or exact name of the branch to start from (absent: the current branch, Main when on Main). */
export interface BranchCreateSpec { readonly name: string; readonly from?: string; readonly fromRevision?: number }
export interface BranchCheckoutSpec { readonly target: string }
export interface ScriptPullAnchor { kind: "element" | "sheet" | "view" | "revision"; id: string; revision: number }
export interface ScriptPullPerson { id: string; name: string }
export interface ScriptPullCommentView { reactions?: { kind: "thumbs_up" | "heart" | "celebrate" | "eyes"; person: ScriptPullPerson }[]; purpose?: "request_review" | "finding"; recipients?: ScriptPullPerson[]; id: string; author: ScriptPullPerson; agent?: ScriptPullPerson; body: string; createdAt: string }
/** How one side's long value differs from the merge base: size (items, keys or characters) and counts, with the first few ids. */
export interface ScriptPullSideDifference { size: number; added: number; removed: number; changed: number; addedIds?: string[]; removedIds?: string[]; changedIds?: string[]; reordered?: boolean }
/** One conflicting field. Short values come whole (ours: the target, theirs: the branch). A long list, map or text comes as compact. withheld: private notes, never printed. */
export interface ScriptPullConflictField { path: string; base?: unknown; ours?: unknown; theirs?: unknown; compact?: { type: string; baseSize: number; ours: ScriptPullSideDifference; theirs: ScriptPullSideDifference }; withheld?: boolean }
/** kind: "both_modified", "deleted_on_main", "deleted_on_branch", "both_added", "connection", "duplicate_document" or a newer kind. fieldCount, dependentIdCount: totals when the lists were cut. */
export interface ScriptPullConflict { elementId: string; elementKind?: string; elementName?: string; kind?: string; words: string; fields?: ScriptPullConflictField[]; fieldCount?: number; duplicateOfElementId?: string; dependentIds?: string[]; dependentIdCount?: number; lock?: { kind: string; reason?: string; by?: string; at?: string; name?: string } }
export interface ScriptPullRequest {
  id: string; number: number; version: number; title: string; body: string;
  status: "draft" | "open" | "closed" | "merged"; author: ScriptPullPerson; createdAt: string; updatedAt: string;
  branchId: string; branchName: string; targetId: string | null; targetName: string;
  /** Optional destination roles. Only a person with current access can merge in the editor. */
  mergePolicy?: { allowOwnerMerge: boolean; hasMergeAdmins: boolean };
  branchHead: number; mainHead: number; baseRevision: number; elementIds: string[]; blockers: string[]; canComment: boolean;
  /** outdated: the branch or its target moved after the request was submitted. submitted (pullRequests.get only): the revisions awaiting re-submission; branchHead, mainHead, elementIds and checks then describe the current revisions. */
  submitted?: { branchHead: number; mainHead: number }; outdated?: boolean;
  /** pullRequests.get only, draft or open: what conflicts with the target at branchHead and mainHead (up to 25; conflictsCount: the total when more). Absent: none. */
  conflicts?: ScriptPullConflict[]; conflictsCount?: number;
  /** pullRequests.get only: up to 200 recent commits on the branch. earlierCommits: older ones were left out. */
  commits?: { revision: number; actorName: string; actorKind: "agent" | "human" | "system"; committedAt: string; summary: string; elementCount: number }[];
  earlierCommits?: boolean;
  reviewers: (ScriptPullPerson & { state: "pending" | "approved" | "changes_requested" })[];
  checks: { checked?: number; removed?: number; scope?: { model: "source"; baseRevision: number; targetRevision: number }; revision: number; complete: boolean; total: number; words: string;
    counts: { error: number; warning: number; info: number };
    top: { check: string; severity: string; rule: string; message: string; elementIds: string[]; sheet?: string; level?: string }[];
  } | null;
  threads: { id: string; anchor?: ScriptPullAnchor & { label?: string }; resolved: boolean; comments: ScriptPullCommentView[] }[];
  events: (ScriptPullCommentView & { kind: string; branchHead: number; mainHead: number })[];
}
/** On a stale hosted pull request, a refresh records the summary as activity and keeps the discussion intact. */
export interface BranchProposeMergeSpec { readonly summary?: string }
export interface MergeCheckCounts { readonly error: number; readonly warning: number; readonly info: number }
/** ran: false when the check couldn't run (note says why). */
export interface MergeCheckSummary extends MergeCheckCounts { readonly ran: boolean; readonly note?: string }
/** check: "clash" (coordination lint), "validation" (model invariants, routing zones) or "sheet" (Print Proof). rule: the lint rule id, validation code or Print Proof kind. */
export interface MergeCheckFinding { readonly check: "clash" | "validation" | "sheet"; readonly rule: string; readonly severity: "error" | "warning" | "info"; readonly message: string; readonly elementIds: readonly string[]; readonly sheet?: string; readonly level?: string }
/** Checks run when a branch is proposed. The blocking flag is false because a proposal can be recorded. Target rules may still prevent merging. */
export interface MergeProposalChecks {
  readonly scope?: { model: "source"; baseRevision: number; targetRevision: number };
  readonly version: 1; readonly revision: number; readonly checked: number; readonly removed: number; readonly sheets: readonly string[];
  readonly counts: MergeCheckCounts; readonly total: number; readonly complete: boolean;
  readonly checks: { readonly clash: MergeCheckSummary; readonly validation: MergeCheckSummary; readonly sheet: MergeCheckSummary };
  readonly top: readonly MergeCheckFinding[]; readonly blocking: false; readonly words: string;
}
/** A branch's open merge proposal into its parent, with the automated checks run when it was proposed. */
export interface SliceBranchProposal {
  readonly id: string; readonly state: string; readonly summary?: string;
  readonly proposedBy?: string; readonly proposedAt?: string; readonly branchHead?: number; readonly mainHead?: number;
  readonly checks?: MergeProposalChecks;
}
/** A merge or rebase accepts up to ${MAX_MERGE_RESOLUTIONS} resolutions in one request. */
export interface BranchRebaseResolution { readonly elementId: string; readonly field?: string; readonly choose: "ours" | "theirs" | "custom"; readonly value?: unknown }
export interface BranchRebaseFromMainSpec { readonly summary?: string; readonly resolutions?: readonly BranchRebaseResolution[] }
/** onto: "parent" (default, the branch it was started from) or "main" (a branch started from Main, or one whose parent already merged into Main: it re-parents onto Main). ours = the line rebased onto, theirs = this branch. */
export interface BranchRebaseSpec { readonly onto?: "parent" | "main"; readonly summary?: string; readonly resolutions?: readonly BranchRebaseResolution[] }
/** branches.mergeInto: source (default: current branch) into target, by id or exact name. target is never "main" (use branches.proposeMerge). ours = target, theirs = source; ours on a whole element also keeps the target's copy of an element without a conflict (e.g. one locked on the target: a locked_on_target conflict). */
export interface BranchMergeIntoSpec { readonly source?: string; readonly target: string; readonly summary?: string; readonly resolutions?: readonly BranchRebaseResolution[]; readonly closeSource?: boolean }
/** branches.approvals / branches.setApprovals: "each_step" (default) asks for approval. "none" allows unattended agent work on verified development branches. Main always asks. */
export type BranchApprovals = "each_step" | "none";
export interface BranchApprovalsSpec { readonly approvals: BranchApprovals }
/** branches.close target: a branch id, composite <model>~<branch id>, or exact name (never "main"), and an optional reason shown on the approval. */
export interface BranchCloseSpec { readonly target: string; readonly reason?: string }
export interface CostReportLine { readonly category: string; readonly line: string; readonly sourceLine: string; readonly amount: MoneyAmount; readonly objectIds?: readonly string[]; readonly evidence?: DocumentEvidenceAnchor }
export interface CostReport {
  readonly id: string; readonly revision: string; readonly kind: "approved_budget" | "detail_estimate";
  readonly scope: CostReportScope; readonly lines: readonly CostReportLine[];
}
export interface PinnedCostReport { readonly report: CostReport; readonly digest: string }
export interface FundingSourceRow { readonly id: string; readonly revision: string; readonly digest: string; readonly sourceLine: string }
export interface FundingAssignment {
  readonly sourceLine: string; readonly workBreakdown: readonly string[]; readonly fundingScope: string | null;
  readonly eligibility: "declared_eligible" | "declared_ineligible" | "unreviewed"; readonly evidence: FundingSourceRow | null;
  readonly basis: { readonly kind: "model"; readonly key: string; readonly objects: readonly { readonly id: string; readonly version: number }[] }
    | { readonly kind: "procurement"; readonly itemKey: string };
  readonly boundary?: { readonly id: string; readonly source: FundingSourceRow; readonly axis: "x" | "y"; readonly coordinateMm: number };
}
export interface FundingMap {
  readonly format: "mutiny-funding-map/v1"; readonly estimateDigest: string;
  /** Match the system used by cost.takeoff. Omit for each object's first classification. */
  readonly classificationSystem?: string;
  readonly model: { readonly id: string; readonly revision: number }; readonly assignments: readonly FundingAssignment[];
}
export interface PinnedFundingMap { readonly map: FundingMap; readonly digest: string }
export type FundingReviewRow = Pick<CostReportLine, "sourceLine" | "category" | "line" | "amount"> & (
  | { readonly mode: "unclassified"; readonly declared: null; readonly quantity: null; readonly boundary: null }
  | { readonly mode: "procurement"; readonly itemKey: string; readonly declared: Omit<FundingAssignment, "basis" | "boundary">;
      readonly quantity: null; readonly boundary: null }
  | { readonly mode: "model"; readonly declared: Omit<FundingAssignment, "basis" | "boundary">;
      readonly quantity: { readonly key: string; readonly kind: string; readonly unit: string; readonly value: number;
        readonly contributors: readonly { readonly id: string; readonly version: number; readonly value: number }[] } | null;
      readonly boundary: (NonNullable<FundingAssignment["boundary"]> & {
        readonly status: "split_review" | "unavailable" | "no_crossing_in_bounds";
        readonly crossingObjects: readonly string[]; readonly unavailableObjects: readonly string[];
        readonly lowerObjects: readonly string[]; readonly upperObjects: readonly string[];
      }) | null }
);
export interface FundingReview {
  readonly format: "mutiny-funding-review/v1"; readonly receiptId: string;
  readonly model: FundingMap["model"]; readonly classificationSystem?: string; readonly fundingMapDigest: string;
  readonly estimate: SourceDocumentPin & { readonly scope: CostReportScope };
  readonly rows: readonly FundingReviewRow[];
  readonly counts: { readonly unclassified: number; readonly procurementOnly: number; readonly splitReview: number };
  readonly declaredEstimateTotals: Readonly<Record<"declared_eligible" | "declared_ineligible" | "unreviewed" | "unclassified", MoneyAmount>>;
  readonly budgetComparison: null | {
    readonly budget: { readonly id: string; readonly revision: string; readonly digest: string };
    readonly overall: CostRollup;
    readonly lines: readonly { readonly category: string; readonly line: string; readonly status: CostLineComparison["status"];
      readonly budget: CostReportLine | null; readonly detailedAmount: MoneyAmount | null; readonly difference: MoneyAmount | null;
      readonly detailRows: readonly { readonly sourceLine: string; readonly classification: keyof FundingReview["declaredEstimateTotals"] }[];
      readonly classifications: readonly (keyof FundingReview["declaredEstimateTotals"])[] }[];
  };
  readonly limitations: readonly string[];
}
export interface ProcurementSourceRow { readonly id: string; readonly revision: string; readonly digest: string; readonly sourceLine: string }
export type ProcurementDate = { readonly timing: "planned"; readonly date: string }
  | { readonly timing: "estimated_window"; readonly earliest: string; readonly latest: string } | { readonly timing: "not_scheduled" };
export interface ProcuredQuantity { readonly value: number; readonly unit: "each" | "assembly" | "lot" | "m" | "m2" | "m3" | "kg"; readonly source: ProcurementSourceRow }
export interface ProcurementPhase { readonly id: string; readonly firstDate: string; readonly lastDate: string; readonly source: ProcurementSourceRow }
export type ProcurementPhaseStanding = "no_phase" | "no_dated_event" | "inside_phase" | "outside_phase" | "crosses_phase_boundary";
export interface ProcurementEntry {
  readonly itemKey: string; readonly name: string; readonly category: string; readonly budgetLine: string; readonly estimateLine: string;
  readonly source: ProcurementSourceRow; readonly exclusionReason: string; readonly quantity?: ProcuredQuantity; readonly phaseId?: string;
  readonly plannedEvent: { readonly eventId: string; readonly sourceLine: string; readonly description: string; readonly date: ProcurementDate };
}
export interface ProcurementPlan {
  readonly format: "mutiny-procurement-plan/v1"; readonly id: string; readonly revision: string; readonly priorReceiptId: string | null;
  readonly budgetDigest: string; readonly estimateDigest: string; readonly schedule: Omit<ProcurementSourceRow, "sourceLine">;
  readonly entries: readonly ProcurementEntry[]; readonly phases?: readonly ProcurementPhase[];
}
export interface PinnedProcurementPlan { readonly plan: ProcurementPlan; readonly digest: string }
export interface ProcurementLedger {
  readonly format: "mutiny-procurement-ledger/v1"; readonly receiptId: string; readonly priorReceiptId: string | null;
  readonly scope: CostReportScope; readonly plan: SourceDocumentPin; readonly schedule: SourceDocumentPin;
  readonly sources: { readonly budget: SourceDocumentPin; readonly estimate: SourceDocumentPin };
  readonly identity: readonly { readonly itemKey: string; readonly category: string; readonly budgetLine: string;
    readonly eventId: string; readonly phaseId?: string; readonly omitted: boolean }[];
  readonly rows: readonly { readonly itemKey: string; readonly name: string; readonly scope: { readonly geometry: false; readonly design: false; readonly sheets: false; readonly reason: string };
    readonly source: ProcurementSourceRow; readonly budget: Pick<CostReportLine, "category" | "line" | "sourceLine" | "amount">;
    readonly estimate: Pick<CostReportLine, "sourceLine" | "amount">;
    readonly event: ProcurementEntry["plannedEvent"]; readonly purchasedQuantity: ProcuredQuantity | null;
    readonly phase: ProcurementPhase | null; readonly phaseStanding: ProcurementPhaseStanding; readonly standing: "new" | "retained" | "restored" }[];
  readonly omitted: readonly string[]; readonly limits: readonly string[];
}
export interface ProcurementScopeSet {
  readonly format: "mutiny-procurement-scope-set/v1"; readonly receiptId: string;
  readonly limits: readonly string[];
  readonly partitions: readonly { readonly partition: string; readonly receiptId: string; readonly scope: CostReportScope;
    readonly items: readonly { readonly identity: { readonly projectId: string; readonly scopeId: string; readonly itemKey: string };
      readonly eventId: string; readonly exclusion: ProcurementLedger["rows"][number]["scope"];
      readonly purchasedQuantity: ProcuredQuantity | null; readonly phaseStanding: ProcurementPhaseStanding }[] }[];
}
export type CostComparisonStatus = "match" | "within_rounding" | "material_difference";
export interface CostLineComparison {
  readonly category: string; readonly line: string; readonly status: CostComparisonStatus | "missing_budget" | "missing_estimate";
  readonly budget: CostReportLine | null; readonly estimate: { readonly amount: MoneyAmount; readonly rows: readonly CostReportLine[] } | null;
  readonly difference: MoneyAmount | null;
}
export interface CostRollup {
  readonly budget: MoneyAmount; readonly estimate: MoneyAmount; readonly difference: MoneyAmount | null;
  readonly netStatus: CostComparisonStatus | "incomplete"; readonly missingLines: number; readonly materialLines: number;
}
export interface CostReconciliation {
  readonly scope: CostReportScope; readonly budget: SourceDocumentPin;
  readonly estimate: SourceDocumentPin; readonly roundingTolerance: MoneyAmount;
  readonly lines: readonly CostLineComparison[]; readonly categories: readonly (CostRollup & { readonly category: string })[]; readonly overall: CostRollup;
}
export type DeliverableKind = "sheet" | "calculation" | "report" | "editable";
export type DeliverableStatus = "missing" | "waived" | "received" | "reviewed" | "signed";
export type DeliverableTarget = "received" | "reviewed" | "signed";
export interface DeliverableScope { readonly phase: string; readonly discipline: string; readonly deliverable: string }
export interface PhaseParty { readonly organizationId: string; readonly role: string }
export interface PhaseWaiverWindow { readonly decisionRef: string; readonly expiresAt: string; readonly artifact: DeliverableArtifact | null }
export interface PhaseDeliverable extends DeliverableScope {
  readonly owner?: PhaseParty; readonly allowWaiver?: boolean; readonly waiverWindow?: PhaseWaiverWindow;
}
export interface ReadinessPhase {
  readonly id: string; readonly label: string;
  readonly deliverables: readonly PhaseDeliverable[];
  readonly prerequisites?: readonly { readonly phaseId: string; readonly recipient?: PhaseParty }[];
  readonly freezeBy?: readonly PhaseParty[];
}
export interface PhaseReadinessPlan { readonly id: string; readonly version: string; readonly phases: readonly ReadinessPhase[] }
export interface PhaseFreezeReceipt {
  readonly phaseId: string; readonly party: PhaseParty; readonly basisDigest: string; readonly receiptRef: string;
}
export interface PhaseHandoffReceipt {
  readonly fromPhaseId: string; readonly toPhaseId: string; readonly recipient: PhaseParty;
  readonly basisDigest: string; readonly receiptRef: string;
}
export interface PhaseReadinessEvidence {
  readonly asOf?: string; readonly freezes?: readonly PhaseFreezeReceipt[]; readonly handoffs?: readonly PhaseHandoffReceipt[];
}
export type PhaseBlocker =
  | { readonly kind: "missing-deliverable" | "review-deliverable" | "sign-deliverable" | "waiver-not-permitted" | "waiver-clock-required" | "waiver-expired" | "waiver-stale"; readonly scope: DeliverableScope; readonly owner?: PhaseParty }
  | { readonly kind: "blocked-prerequisite"; readonly phaseId: string }
  | { readonly kind: "missing-handoff" | "stale-handoff"; readonly phaseId: string; readonly party: PhaseParty }
  | { readonly kind: "missing-freeze" | "stale-freeze"; readonly party: PhaseParty };
export interface PhaseReadinessRow {
  readonly id: string; readonly label: string; readonly state: "blocked" | "ready"; readonly basisDigest: string | null;
  readonly blockers: readonly PhaseBlocker[]; readonly freezeReceiptRefs: readonly string[]; readonly handoffReceiptRefs: readonly string[];
}
export interface PhaseReadinessReport {
  readonly modelId: string; readonly modelRevision: number; readonly planId: string; readonly planVersion: string;
  readonly rows: readonly PhaseReadinessRow[]; readonly readyPhaseIds: readonly string[];
}
export interface DeliverableRequirement {
  readonly id: string; readonly label: string; readonly kind: DeliverableKind; readonly requiredStanding: DeliverableTarget; readonly sheetId?: string;
}
export interface BeamAnnotationSpec {
  readonly reactionStart?: number | null; readonly reactionEnd?: number | null; readonly reactionSource?: string | null; readonly studs?: number | null; readonly gradeNote?: string | null;
  readonly startConnection?: "moment" | "shear" | null; readonly endConnection?: "moment" | "shear" | null; readonly tosReference?: string | null;
}
export interface ColumnAnnotationSpec {
  readonly footing?: string | null; readonly basePlate?: string | null; readonly basePlateSize?: string | null; readonly note?: string | null; readonly gradeNote?: string | null;
}
export type WoodTrussLumber = string | { readonly size: string; readonly grade?: string; readonly depth?: Measure; readonly thickness?: Measure; readonly flat?: boolean };
export interface WoodTrussPoint { readonly x: Measure; readonly z: Measure }
export interface WoodTrussChordSpec {
  readonly id: string; readonly kind: "top" | "bottom"; readonly from: string; readonly to: string; readonly lumber?: WoodTrussLumber;
  readonly startCut?: "plumb" | "square"; readonly endCut?: "plumb" | "square";
}
export interface WoodTrussWebSpec {
  readonly id: string; readonly from: string; readonly to: string; readonly lumber?: WoodTrussLumber; readonly line?: "center" | "left" | "right";
}
export interface WoodTrussPlateSpec {
  readonly at: string | WoodTrussPoint; readonly length: Measure; readonly width: Measure; readonly angleDeg?: number;
  readonly offset?: { readonly x?: Measure; readonly z?: Measure }; readonly face?: "both" | "front" | "back"; readonly type?: string; readonly thickness?: Measure;
}
export interface WoodTrussBearingSpec {
  readonly id?: string; readonly from: Measure; readonly width: Measure; readonly elevation?: Measure; readonly support?: string;
  readonly down?: Measure; readonly uplift?: Measure; readonly horizontal?: Measure;
}
export interface WoodTrussDesignLoads {
  readonly topLive?: Measure; readonly topSnow?: Measure; readonly topDead?: Measure; readonly bottomLive?: Measure; readonly bottomDead?: Measure;
  readonly wind?: Measure; readonly notes?: string;
}
export interface WoodTrussSpec {
  readonly mark: string;
  readonly span: Measure;
  readonly configuration?: "king_post" | "fink" | "howe" | "mono" | "scissor" | "attic" | "parallel_chord";
  readonly pitch?: number | Measure;
  readonly heel?: Measure;
  readonly overhang?: Measure | { readonly left?: Measure; readonly right?: Measure };
  readonly panels?: number;
  readonly bottomPitch?: number | Measure;
  readonly depth?: Measure;
  readonly room?: { readonly width: Measure; readonly height: Measure };
  readonly points?: Readonly<Record<string, WoodTrussPoint>>;
  readonly chords?: readonly WoodTrussChordSpec[];
  readonly webs?: readonly WoodTrussWebSpec[];
  readonly lumber: { readonly topChord: WoodTrussLumber; readonly bottomChord: WoodTrussLumber; readonly webs?: WoodTrussLumber };
  readonly members?: Readonly<Record<string, WoodTrussLumber>>;
  readonly plies?: number;
  readonly plates?: readonly WoodTrussPlateSpec[];
  readonly bearings: readonly WoodTrussBearingSpec[];
  readonly designLoads?: WoodTrussDesignLoads;
  readonly supplier?: { readonly name?: string; readonly job?: string; readonly drawing?: string };
  readonly source?: string;
  readonly quantity?: number;
  readonly spacing?: Measure;
  readonly id?: string;
}
export interface WoodTrussMemberInfo { readonly id: string; readonly role: "top_chord" | "bottom_chord" | "web"; readonly size: string; readonly grade?: string; readonly length: Measure }
export interface WoodTrussInfo { readonly type: string; readonly mark: string; readonly members: readonly WoodTrussMemberInfo[]; readonly warnings: readonly string[] }
/** A wood truss as stored: millimetres, newtons and pascals. */
export interface WoodTrussData {
  schema: 1; mark: string; configuration: string; plies: number; plyThicknessMm: number; spanMm: number; pitch?: string; slope?: number; heelMm?: number;
  points: Record<string, [number, number]>;
  chords: { id: string; from: string; to: string; size: string; depthMm: number; grade?: string; kind: "top" | "bottom"; startCut?: "plumb" | "square"; endCut?: "plumb" | "square" }[];
  webs: { id: string; from: string; to: string; size: string; depthMm: number; grade?: string; line?: "center" | "left" | "right" }[];
  plates: { xMm: number; zMm: number; lengthMm: number; widthMm: number; angleDeg: number; face: "both" | "front" | "back"; thicknessMm: number; at?: string; type?: string }[];
  bearings: { id: string; fromMm: number; widthMm: number; elevationMm: number; support?: string; downN?: number; upliftN?: number; horizontalN?: number }[];
  designLoads?: { topLivePa?: number; topSnowPa?: number; topDeadPa?: number; bottomLivePa?: number; bottomDeadPa?: number; windMps?: number; notes?: string };
  supplier?: { name?: string; job?: string; drawing?: string };
  source?: string; quantity?: number; spacingMm?: number;
}
export interface WoodTrussRecord extends WoodTrussInfo { readonly data: WoodTrussData }
export interface PlaceWoodTrussesSpec {
  readonly truss: string; readonly level: string; readonly at: PlanPoint; readonly rotationDeg?: number; readonly height: Measure;
  readonly count?: number; readonly spacing?: Measure; readonly side?: "left" | "right"; readonly id?: string;
}
export interface StemWallSpec {
  readonly footing: string;
  readonly thickness: Measure;
  readonly height?: Measure;
  readonly topElevation?: Measure;
  readonly align?: "center" | "left" | "right";
  readonly offset?: Measure;
  readonly from?: PlanPoint;
  readonly to?: PlanPoint;
  readonly associative?: boolean;
  readonly kind?: "structural" | "stem";
  readonly mark?: string;
  readonly fc?: Measure;
  readonly reinforcementNotes?: string;
  readonly label?: string;
  readonly id?: string;
}
export interface StemWallRunSpec extends Omit<StemWallSpec, "footing" | "from" | "to"> {
  readonly footings: readonly string[];
  readonly closed?: boolean;
}
export interface StructuralWallSpec extends Omit<WallSpec, "classId"> {
  readonly kind?: "wall" | "stem";
  readonly mark?: string;
  readonly fc?: Measure;
  readonly reinforcementNotes?: string;
}
export interface AlignWallSpec {
  readonly wall: string;
  readonly align?: "center" | "left" | "right";
  readonly offset?: Measure;
}
export interface SetWallSupportSpec {
  readonly wall: string;
  readonly footing: string | null;
  readonly associative?: boolean;
}
export interface SupportStatus {
  readonly state: "unlinked" | "ok" | "moved" | "stale" | "off_footing" | "broken" | "incompatible";
  readonly footingId: string | null;
  readonly mode: "associative" | "fixed" | null;
  readonly message: string;
  readonly wallBaseMm: number | null;
  readonly footingTopMm: number | null;
}
export interface GridHeadsSpec {
  readonly auto?: boolean;
  readonly place?: readonly { readonly grid: string; readonly end: "start" | "end"; readonly offset: Measure }[];
  readonly clear?: readonly string[] | "all";
}
export interface ComponentFootprintsSpec {
  readonly furniture?: boolean;
  readonly casework?: boolean;
}
export interface FoundationTypeSpec {
  readonly family: "pad" | "continuous" | "pedestal" | "pier"; readonly mark?: string;
  readonly width?: Measure; readonly depth?: Measure; readonly thickness?: Measure; readonly height?: Measure; readonly penetration?: Measure;
  readonly topReinf?: string; readonly bottomReinf?: string; readonly vertReinf?: string; readonly ties?: string; readonly notes?: string; readonly id?: string;
}
export interface FoundationTypeProposal {
  readonly family: "pad" | "continuous" | "pedestal" | "pier"; readonly mark: string; readonly values: Readonly<Record<string, string | number>>;
  readonly instanceIds: readonly string[]; readonly currentMarks: readonly string[];
}
export interface StructuralAnnotationSpec {
  readonly notation?: "compact" | "legacy";
  readonly references?: readonly {
    readonly id: string; readonly at: { readonly x: Measure; readonly y: Measure }; readonly level?: string; readonly offset?: Measure; readonly elevation?: Measure;
    readonly region?: { readonly min: { readonly x: Measure; readonly y: Measure }; readonly max: { readonly x: Measure; readonly y: Measure } }; readonly label?: string;
  }[];
}
export interface DesignOptionBrief {
  readonly title: string;
  readonly sources: readonly string[];
  readonly envelopeId: string;
  readonly levelIds?: readonly string[];
  readonly program: readonly { readonly id: string; readonly label: string; readonly minimumArea: Measure; readonly priority: "required" | "preferred"; readonly retainOutline?: boolean }[];
}
export type DesignOptionShape = { readonly level: string; readonly levelElevation?: Measure; readonly outline: readonly { readonly x: number; readonly y: number }[]; readonly area: Measure };
export type DesignOptionEvidence = { readonly status: "unreviewed"; readonly reason: string } | {
  readonly status: "measured";
  readonly title: string;
  readonly briefDigest: string;
  readonly sources: readonly string[];
  readonly scope: "selected_native_plan_outlines";
  readonly basis: { readonly envelope: DesignOptionShape | null; readonly frame: string | null };
  readonly program: readonly {
    readonly id: string; readonly label: string; readonly minimumArea: Measure; readonly priority: "required" | "preferred";
    readonly shape: DesignOptionShape | null;
    readonly status: "met" | "below_target" | "unread" | "absent" | "unsupported";
  }[];
};
export interface DeliverableTemplate {
  readonly id: string; readonly version: string;
  readonly rules: readonly { readonly phases: readonly string[]; readonly disciplines: readonly string[]; readonly requirements: readonly DeliverableRequirement[] }[];
  readonly waivers?: readonly (DeliverableScope & { readonly decisionRef: string; readonly reason: string })[];
}
export interface DeliverableArtifact { readonly sourceId: string; readonly revision: string; readonly digest: string }
export interface DeliverableReceipt extends DeliverableScope { readonly artifact: DeliverableArtifact; readonly receiptRef: string; readonly sheetId?: string; readonly evidence?: DocumentEvidenceAnchor }
export interface DeliverableReview extends DeliverableScope { readonly artifact: DeliverableArtifact; readonly reviewRef: string }
export interface DeliverableEvidence { readonly receipts?: readonly DeliverableReceipt[]; readonly reviews?: readonly DeliverableReview[] }
export interface IssuedDeliverableSheetManifest {
  readonly kind: "drawing_set"; readonly issueId: string; readonly modelId: string; readonly modelRevision: number;
  readonly sheetFiles?: readonly { readonly sheetId: string; readonly file: string; readonly sha256: string }[];
}
export interface DeliverableRow extends DeliverableScope {
  readonly label: string; readonly kind: DeliverableKind; readonly status: DeliverableStatus; readonly requiredStanding: DeliverableTarget;
  readonly requiredAction: "obtain" | "review" | "sign" | null;
  readonly sheet: { readonly id: string; readonly number: string } | null; readonly receipt?: DeliverableReceipt; readonly reviewRef?: string;
  readonly staleReviewRefs: readonly string[]; readonly waiver?: { readonly decisionRef: string; readonly reason: string };
  readonly approval?: { readonly approvalRef: string; readonly signer: { readonly subject: string; readonly provider: string; readonly displayName?: string; readonly kind: string; readonly keyId?: string } };
}
export interface DesignFactKey { readonly subjectKind: string; readonly subjectId: string | null; readonly key: string; }
export interface DesignFactPin {
  readonly id: string; readonly version: number; readonly fact: DesignFactKey; readonly status: string;
  readonly value: string | number | boolean; readonly unit?: string;
  readonly evidence: readonly Pick<DocumentEvidenceAnchor, "digest" | "locator" | "reading">[];
}
export interface DeliverableMatrix {
  readonly modelId: string; readonly modelRevision: number; readonly template: { readonly id: string; readonly version: string; readonly digest: string };
  readonly rows: readonly DeliverableRow[]; readonly counts: Readonly<Record<DeliverableStatus, number>>;
  readonly outstanding: readonly DeliverableScope[]; readonly approvalsChecked: boolean;
}
export interface HandoffSnapshot { readonly modelId: string; readonly revision: number }
export interface HandoffSourcePin { readonly underlayId: string; readonly digest: string; readonly locator: string }
export interface HandoffSourceReceipt extends HandoffSourcePin { readonly status: "pinned" | "stale" | "missing" | "unverified"; readonly page?: number }
export interface HandoffValue<K extends string = string> { readonly kind: K; readonly value: number; readonly unit: string }
type PowerScenarioRole = "pv_string" | "inverter" | "storage" | "generator" | "transfer" | "grid" | "load";
type PowerScenarioMode = "normal" | "backup" | "island";
interface PowerScenarioPort { readonly id: string; readonly side: "ac" | "dc"; readonly direction: "input" | "output" | "both" }
export interface PowerScenarioDevice {
  readonly id: string; readonly role: PowerScenarioRole; readonly source: HandoffSourcePin; readonly partId?: string;
  readonly ports: readonly (PowerScenarioPort & { readonly nativeConnector?: string })[];
  readonly continuousPower?: Measure; readonly usableStorage?: Measure;
  readonly roof?: { readonly id: string; readonly moduleArea: Measure; readonly conditions: string; readonly source: HandoffSourcePin };
}
export interface PowerScenarioConnection {
  readonly id: string; readonly from: { readonly device: string; readonly port: string }; readonly to: { readonly device: string; readonly port: string };
  readonly activeIn: readonly PowerScenarioMode[]; readonly source: HandoffSourcePin;
}
export interface PowerScenarioSpec {
  readonly expected?: HandoffSnapshot; readonly devices: readonly PowerScenarioDevice[]; readonly connections: readonly PowerScenarioConnection[];
  readonly energy?: { readonly name: string; readonly year: number; readonly source: HandoffSourcePin;
    readonly months: readonly { readonly month: number; readonly production?: Measure; readonly consumption?: Measure }[] };
}
export interface PowerScenarioReport {
  readonly schema: "onsite-power-scenario/1"; readonly purpose: "scenario_evidence_only"; readonly snapshot: HandoffSnapshot;
  readonly devices: readonly { readonly id: string; readonly role: PowerScenarioRole; readonly partId: string | null;
    readonly partState: "read" | "missing" | "reference_only"; readonly source: HandoffSourceReceipt;
    readonly ports: readonly (PowerScenarioPort & { readonly native: "read" | "missing" | "not_claimed" })[];
    readonly continuousPower: HandoffValue<"power_real"> | null; readonly usableStorage: HandoffValue<"energy"> | null;
    readonly roof: { readonly id: string; readonly moduleArea: HandoffValue<"area"> | null; readonly conditions: string; readonly source: HandoffSourceReceipt } | null;
    readonly unresolved: readonly string[] }[];
  readonly connections: readonly (Omit<PowerScenarioConnection, "source"> & { readonly source: HandoffSourceReceipt;
    readonly state: "referenced" | "unresolved"; readonly unresolved: readonly string[] })[];
  readonly modes: readonly { readonly mode: PowerScenarioMode; readonly referencedConnectionIds: readonly string[]; readonly unresolvedConnectionIds: readonly string[] }[];
  readonly energy: { readonly name: string; readonly year: number; readonly source: HandoffSourceReceipt; readonly purpose: "supplied_assumptions";
    readonly months: readonly { readonly month: number; readonly production: HandoffValue<"energy"> | null; readonly consumption: HandoffValue<"energy"> | null }[];
    readonly missingProductionMonths: readonly number[]; readonly missingConsumptionMonths: readonly number[] } | null;
}
interface NamedPowerPort { readonly id: string; readonly at: PowerScenarioConnection["from"] }
export interface DeclaredPowerTransfer {
  readonly id: string; readonly device: string; readonly inputPort: string; readonly outputPort: string; readonly source: HandoffSourcePin;
}
export interface DeclaredPowerVariant {
  readonly id: string; readonly mode: PowerScenarioMode; readonly connections: readonly PowerScenarioConnection[];
  readonly transfers: readonly DeclaredPowerTransfer[];
  readonly loads: readonly { readonly loadId: string; readonly permittedSourceIds: readonly string[] }[];
}
export interface PowerVariantComparisonSpec {
  readonly expected?: HandoffSnapshot; readonly devices: readonly PowerScenarioDevice[];
  readonly sources: readonly NamedPowerPort[]; readonly loads: readonly NamedPowerPort[];
  readonly variants: readonly [DeclaredPowerVariant, DeclaredPowerVariant];
}
interface PowerPathStep { readonly kind: "connection" | "transfer"; readonly id: string }
interface PowerPathWitness {
  readonly sourceId: string; readonly steps: readonly PowerPathStep[];
  readonly blocked: readonly (PowerPathStep & { readonly reason: string })[];
}
interface PowerPathOutcome {
  readonly variantId: string; readonly mode: PowerScenarioMode;
  readonly status: "permitted_path_declared" | "prohibited_path_declared" | "path_unresolved" | "no_declared_path";
  readonly permitted: PowerPathWitness | null; readonly prohibited: PowerPathWitness | null; readonly unresolved: PowerPathWitness | null;
}
export interface PowerVariantComparison {
  readonly schema: "declared-power-variants/1"; readonly purpose: "declared_topology_only"; readonly snapshot: HandoffSnapshot;
  readonly loads: readonly { readonly loadId: string; readonly before: PowerPathOutcome; readonly after: PowerPathOutcome }[];
}
export interface MaterialFlowAlternativesSpec {
  readonly expected?: HandoffSnapshot; readonly zones: readonly MaterialFlowZone[];
  readonly direction: { readonly from: string; readonly to: string }; readonly corridorZoneId: string;
  readonly assumption: string; readonly minimumEdgeMargin: Measure;
  readonly alternatives: readonly [{ readonly id: string; readonly path: MaterialFlowRoute["path"] }, { readonly id: string; readonly path: MaterialFlowRoute["path"] }];
}
export interface MaterialFlowAlternativesReview {
  readonly schema: "material-flow-alternatives/1"; readonly purpose: "directed_plan_geometry_only"; readonly snapshot: HandoffSnapshot;
  readonly direction: MaterialFlowAlternativesSpec["direction"]; readonly corridorZoneId: string;
  readonly assumption: string; readonly minimumEdgeMargin: HandoffValue<"length">;
  readonly alternatives: readonly { readonly id: string; readonly state: "meets_edge_margin" | "below_edge_margin" | "contacts_or_exits_boundary" | "directed_endpoints_unresolved" | "corridor_unread";
    readonly declaredPlanLength: HandoffValue<"length">; readonly minimumObservedMargin: HandoffValue<"length"> | null;
    readonly closest: { readonly leg: number; readonly boundary: "outline" | "hole"; readonly edge: number; readonly hole?: number } | null }[];
}
export type ComponentMetric = "heating_output" | "cooling_output" | "real_power_input" | "air_delivery" | "liquid_delivery" | "pressure_drop" | "overall_length" | "overall_width" | "overall_height" | "dry_mass";
export interface CatalogMeasure { readonly unit: string; readonly value: number }
export interface ComponentInstallation {
  readonly environment: "interior" | "exterior" | "sheltered_exterior";
  readonly orientation: "horizontal" | "vertical";
  readonly mounting: "freestanding" | "surface_mounted" | "suspended" | "inline";
}
export interface CatalogBounds { readonly lower: CatalogMeasure; readonly upper: CatalogMeasure }
export interface ComponentConditions {
  readonly mode: "heating" | "cooling" | "delivery" | "standby" | "dimensions";
  readonly ambient: CatalogMeasure | null; readonly inletTemperature: CatalogMeasure | null; readonly pressure: CatalogMeasure | null;
  readonly installation?: ComponentInstallation;
}
export interface ComponentRange { readonly unit: string; readonly minimum: number | null; readonly typical: number | null; readonly maximum: number | null }
export interface ComponentRating {
  readonly id: string; readonly metric: ComponentMetric; readonly basis: "nameplate" | "design" | "test";
  readonly conditions: ComponentConditions; readonly range: ComponentRange;
  readonly testedExtent?: { readonly ambient?: CatalogBounds; readonly inletTemperature?: CatalogBounds; readonly pressure?: CatalogBounds };
  readonly uncertainty?: CatalogMeasure;
  readonly source: { readonly id: string; readonly revision: string; readonly digest: string; readonly sourceLine: string };
}
export interface ComponentCatalog {
  readonly format: "mutiny-component-catalog/v1"; readonly id: string; readonly revision: string;
  readonly variants: readonly { readonly id: string; readonly componentId: string; readonly modelVariant: string;
    readonly family: "air_treatment" | "heat_provider" | "circulation" | "storage" | "other"; readonly ratings: readonly ComponentRating[] }[];
}
export interface PinnedComponentCatalog { readonly catalog: ComponentCatalog; readonly digest: string }
export interface ComponentRatingQuery { readonly variantId: string; readonly metrics: readonly ComponentMetric[];
  readonly purpose: "design_comparison" | "nameplate_lookup"; readonly conditions: ComponentConditions }
/** Normalized coordinates in a rating receipt. Catalog inputs keep their supplied units. */
export interface ComponentSample {
  readonly mode: ComponentConditions["mode"]; readonly installation: ComponentInstallation | null;
  readonly ambientK: number | null; readonly inletK: number | null; readonly pressurePa: number | null;
}
export interface ComponentExtentBounds { readonly lower: number; readonly upper: number }
export interface ComponentTestedExtent {
  readonly ambientK: ComponentExtentBounds | null; readonly inletK: ComponentExtentBounds | null;
  readonly pressurePa: ComponentExtentBounds | null;
}
export type ComponentResultUnit = "kW" | "m3/s" | "L/s" | "Pa" | "mm" | "kg";
export interface ComponentResultRange extends ComponentRange { readonly unit: ComponentResultUnit }
export interface ComponentResultEvidence {
  readonly id: string; readonly source: ComponentRating["source"]; readonly range: ComponentResultRange;
  readonly uncertainty: { readonly value: number; readonly unit: ComponentResultUnit } | null;
  readonly extent: ComponentTestedExtent | null;
}
export interface ComponentRatingReview {
  readonly format: "mutiny-component-rating-review/v1"; readonly receiptId: string;
  readonly catalog: { readonly id: string; readonly revision: string; readonly digest: string };
  readonly variant: Omit<ComponentCatalog["variants"][number], "ratings">;
  readonly purpose: ComponentRatingQuery["purpose"]; readonly conditions: ComponentSample;
  readonly limits: readonly string[];
  readonly fields: readonly { readonly metric: ComponentMetric; readonly status: string;
    readonly range: ComponentResultRange | null; readonly otherConditions: number;
    readonly evidence: readonly (ComponentResultEvidence & { readonly basis: ComponentRating["basis"] })[];
    readonly coverage: readonly (ComponentResultEvidence & { readonly match: "inside" | "outside"; readonly sample: ComponentSample })[];
  }[];
}
export interface PlanPoint { readonly x: Measure; readonly y: Measure }
export interface ZoneCeilingAssemblySpec { readonly zoneId: string; readonly expected?: { readonly modelId: string; readonly revision: number } }
export interface ZoneAssemblySource { readonly id: string; readonly version: number; readonly kind: string }
export type ZoneAssemblyFact<T> = RoomAssemblyUnavailable | { readonly status: "read"; readonly source: ZoneAssemblySource; readonly value: T };
export type ZoneCeilingAssemblyRoom =
  | { readonly status: "missing" | "ambiguous" | "not_checked"; readonly roomId: string; readonly room?: ZoneAssemblySource;
      readonly reason: string; readonly ceilingCandidates?: { readonly total: number; readonly shown: readonly ZoneAssemblySource[] } }
  | { readonly status: "read_at_seed"; readonly roomId: string; readonly room: ZoneAssemblySource; readonly level: ZoneAssemblySource;
      readonly ceiling: ZoneAssemblySource; readonly at: PlanPoint; readonly heightAboveLevel: Measure; readonly statedHeight: ZoneAssemblyFact<Measure>;
      readonly statementComparison: "agrees_at_seed" | "differs_at_seed" | "not_read"; readonly ceilingType: ZoneAssemblyFact<string>;
      readonly material: ZoneAssemblyFact<string>; readonly layerSet: ZoneAssemblyFact<string> };
export interface ZoneAssemblyComparison<T> {
  readonly status: "agrees" | "disagrees" | "partial" | "not_read";
  readonly groups: readonly { readonly value: T; readonly roomIds: readonly string[] }[]; readonly notReadRoomIds: readonly string[];
}
export type ZoneCeilingAssemblyReport =
  | { readonly status: "not_checked"; readonly message: string }
  | { readonly status: "reviewed"; readonly scope: "saved_zone_member_ceiling_seed_evidence";
      readonly snapshot: { readonly modelId: string; readonly revision: number }; readonly zone: ZoneAssemblySource & { readonly purpose: string };
      readonly rooms: readonly ZoneCeilingAssemblyRoom[]; readonly heightAboveLevel: ZoneAssemblyComparison<Measure>;
      readonly ceilingType: ZoneAssemblyComparison<string>; readonly materialReference: ZoneAssemblyComparison<string>;
      readonly layerSetReference: ZoneAssemblyComparison<string> };
/** What a component's plan position follows (\`building.anchor\`): \`free\`, one \`element\` by id, the \`centroid\` of elements, a \`grid_intersection\` of two grid lines, or a \`grid_offset\` along one. \`dx\`/\`dy\`: an eccentric offset in the model's x and y. */
export type AnchorSpec =
  | { readonly kind: "free" }
  | { readonly kind: "element"; readonly id: string; readonly dx?: Measure; readonly dy?: Measure }
  | { readonly kind: "centroid"; readonly ids: readonly string[]; readonly dx?: Measure; readonly dy?: Measure }
  | { readonly kind: "grid_intersection"; readonly grids: readonly [string, string]; readonly dx?: Measure; readonly dy?: Measure }
  | { readonly kind: "grid_offset"; readonly grid: string; readonly along: Measure; readonly offset: Measure; readonly dx?: Measure; readonly dy?: Measure };
/** A component's anchor state (\`building.anchorStatus\`). \`resolved\`: where the anchor puts it; \`lost\`: the deleted ids of a detached anchor. */
export interface AnchorRead { readonly state: "none" | "free" | "attached" | "detached"; readonly kind?: "free" | "element" | "centroid" | "grid_intersection" | "grid_offset"; readonly resolved?: PlanPoint; readonly position?: PlanPoint; readonly lost?: readonly string[]; readonly problem?: string }
export interface SpaceImpact {
  /** Exact membership in native gen.space list schedules. No name matching. */
  readonly schedules: { readonly checked: number; readonly unchecked: number; readonly total: number;
    readonly shown: readonly { readonly viewId: string; readonly spaceId: string; readonly before: boolean; readonly after: boolean }[] };
  /** Grouped service loads anchored to the reviewed spaces. No automatic repair. */
  readonly assemblyLoads: { readonly total: number; readonly shown: readonly {
    readonly groupId: string; readonly loadId: string; readonly before: string | null; readonly after: string | null;
  }[] };
}
export type SpaceDeleteRelationship = "load_anchor" | "zone_membership" | "hosted_ceiling" | "child_space" | "separation_line";
export type SpaceDeleteEffect = "blocks_delete" | "unchanged_on_refusal" | "would_remove_record" | "would_remove_reference" | "would_leave_reference";
export interface SpaceDeleteReference { readonly id: string; readonly relationship: SpaceDeleteRelationship; readonly effect: SpaceDeleteEffect }
export interface SpaceDeleteIdList { readonly total: number; readonly ids: readonly string[] }
export type SpaceDeletePreview =
  | { readonly status: "not_checked"; readonly spaceId: string; readonly reason: string }
  | {
      readonly status: "would_delete" | "refused";
      readonly spaceId: string;
      readonly scope: "native_delete_spaces";
      readonly snapshot: SpaceRejoinSnapshot;
      readonly impact: SpaceImpact;
      readonly checkedRelationships: readonly SpaceDeleteRelationship[];
      readonly refusal?: { readonly code: string; readonly message: string; readonly implicated: SpaceDeleteIdList };
      readonly wouldChange: SpaceDeleteIdList;
      readonly wouldRemove: SpaceDeleteIdList;
      readonly references: {
        readonly total: number;
        readonly byEffect: Readonly<Record<SpaceDeleteEffect, number>>;
        readonly shown: readonly SpaceDeleteReference[];
      };
    };
export interface SpaceRejoinSnapshot { readonly modelId: string; readonly revision: number }
export interface SpaceRejoinSpec { readonly spaceId: string; readonly expected?: SpaceRejoinSnapshot }
export type SpaceRejoinEffect = "would_move_anchor" | "would_remove_record" | "would_remove_membership" | "would_leave_reference";
export interface SpaceRejoinReference {
  readonly id: string;
  readonly kind: "space_load" | "zone_membership" | "ceiling_host" | "room_boundary";
  readonly targetId: string;
  readonly effect: SpaceRejoinEffect;
  readonly newTargetId?: string;
}
export interface SpaceRejoinList<T> { readonly total: number; readonly shown: readonly T[] }
export type SpaceRejoinReview =
  | { readonly status: "not_checked" | "refused"; readonly message: string; readonly code?: string }
  | { readonly status: "would_rejoin"; readonly snapshot: SpaceRejoinSnapshot;
      readonly parent: { readonly id: string; readonly name: string; readonly number: string; readonly levelId: string };
      readonly impact: SpaceImpact;
      readonly separationLineId: string; readonly removedChildren: SpaceRejoinList<string>;
      readonly changedIds: SpaceRejoinList<string>; readonly removedIds: SpaceRejoinList<string>;
      readonly createdLoadIds: SpaceRejoinList<string>; readonly references: SpaceRejoinList<SpaceRejoinReference> & { readonly left: number } };
export interface NativeLevelCoverageSelection {
  readonly levelId: string; readonly role: "ordinary" | "setback" | "mezzanine" | "basement";
  readonly slabIds: readonly string[]; readonly roomIds: readonly string[];
}
export interface NativeLevelCoverageRequest { readonly datumLevelId?: string; readonly levels: readonly NativeLevelCoverageSelection[] }
interface NativeLevelAreaFields {
  readonly grossFloorFootprint: Measure; readonly netSlabArea: Measure; readonly sharedSlabArea: Measure;
  readonly coveredRoomArea: Measure; readonly overlappingRoomArea: Measure; readonly unclaimedSlabArea: Measure;
}
export interface NativeLevelCoverageRow extends NativeLevelCoverageSelection, NativeLevelAreaFields { readonly elevation: Measure }
export type NativeLevelCoverage = { readonly state: "not_checked"; readonly reason: string; readonly ids: readonly string[] } |
  { readonly state: "checked"; readonly scope: "selected_native_level_plans"; readonly levels: readonly NativeLevelCoverageRow[];
    readonly totalsAcrossLevels: NativeLevelAreaFields; readonly netPlanProjection: Measure };
export interface SavedLevelCoverageSpec extends NativeLevelCoverageRequest { readonly expected?: { readonly modelId: string; readonly revision: number } }
export type SavedLevelCoverage = NativeLevelCoverage & { readonly snapshot: { readonly modelId: string; readonly revision: number } };
export interface CampusFootprintReview {
  readonly datumLevelId: string;
  readonly sources: readonly { readonly buildingId: string; readonly buildingType: string; readonly slabId: string }[];
}
export interface CampusFootprint {
  readonly buildingId: string;
  readonly buildingType: string;
  readonly bounds: { readonly min: PlanPoint; readonly max: PlanPoint };
  readonly thickness: Measure;
}
export interface CampusScaffold {
  readonly datumLevelId: string;
  readonly footprints: readonly CampusFootprint[];
  readonly stage?: { readonly modelId: string; readonly revision: number };
}
export type CampusFootprintReviewResult =
  | { readonly state: "refused"; readonly reason: string; readonly ids: readonly string[] }
  | { readonly state: "reviewed"; readonly source: { readonly modelId: string; readonly revision: number };
    readonly datumLevelId: string; readonly elevation: Measure; readonly footprints: readonly (CampusFootprint & {
      readonly slabId: string; readonly nativeLevelId: string; readonly buildingStoreyKey: string })[] };
export type CampusScaffoldResult =
  | { readonly state: "refused"; readonly reason: string; readonly ids: readonly string[] }
  | { readonly state: "reviewed" | "staged" | "already_present"; readonly snapshot: { readonly modelId: string; readonly revision: number };
    readonly datumLevelId: string; readonly buildings: readonly { readonly buildingId: string; readonly buildingType: string;
      readonly levelId: string; readonly slabId: string }[] };
export interface CampusDisciplineHandoff {
  readonly datumLevelId: string;
  readonly expected?: { readonly modelId: string; readonly revision: number };
  readonly buildings: readonly { readonly buildingId: string; readonly buildingType: string; readonly slabId: string;
    readonly levelIds: readonly string[]; readonly spaceIds: readonly string[]; readonly structureIds: readonly string[];
    readonly equipmentIds: readonly string[]; readonly zoneIds: readonly string[];
    readonly systems: readonly { readonly systemId: string; readonly memberIds: readonly string[] }[] }[];
}
export interface CampusMemberCheck {
  readonly id: string; readonly levelId?: string;
  readonly state: "in_scope" | "unread" | "unsupported" | "other_level" | "outside_footprint" | "other_system" | "dependency_not_checked";
}
export interface CampusZoneCheck extends CampusMemberCheck { readonly spaceIds?: readonly string[]; readonly servingEquipmentId?: string }
export type CampusDisciplineHandoffResult = { readonly state: "not_checked"; readonly reason: string } |
  { readonly state: "reviewed"; readonly scope: "selected_native_plan_anchors"; readonly source: { readonly modelId: string; readonly revision: number };
    readonly buildings: readonly { readonly buildingId: string; readonly buildingType: string; readonly footprintId: string;
      readonly levels: readonly { readonly id: string; readonly storeyKey: string }[];
      readonly spaces: readonly CampusMemberCheck[]; readonly structure: readonly CampusMemberCheck[];
      readonly equipment: readonly CampusMemberCheck[]; readonly zones: readonly CampusZoneCheck[];
      readonly systems: readonly { readonly systemId: string; readonly state: "in_scope" | "partial" | "unread" | "unsupported";
        readonly domain?: string; readonly systemKind?: string; readonly use?: "coordination_only" | "native_route_only"; readonly members: readonly CampusMemberCheck[] }[];
      readonly thermalBasis: "named_zone_relationships" | "not_established" }[] };
export interface HandoffSnapshot { readonly modelId: string; readonly revision: number }
export interface HandoffValue<K extends string = string> { readonly kind: K; readonly value: number; readonly unit: string }
type MaterialReportLength = { readonly kind: "length"; readonly value: number; readonly unit: string };
type MaterialReportPoint = { readonly x: MaterialReportLength; readonly y: MaterialReportLength };
type MaterialChange = "changed" | "unchanged" | "unresolved";
type MaterialService = { readonly connector: string; readonly kind: "run" | "service"; readonly elementId: string };
export interface MaterialFlowZone { readonly id: string; readonly role: "receiving" | "storage" | "processing" | "dispatch"; readonly spaceId: string; readonly label: string }
export interface MaterialFlowRoute { readonly id: string; readonly from: string; readonly to: string; readonly path: readonly PlanPoint[]; readonly requiresSharedBoundary?: boolean }
export interface MaterialFlowEquipment { readonly partId: string; readonly zoneId: string; readonly expectedConnections?: readonly MaterialService[] }
export interface MaterialFlowFootprints { readonly schema: "material-flow-footprints/1"; readonly snapshot: HandoffSnapshot; readonly layoutFingerprint: string;
  readonly zones: readonly { readonly id: string; readonly stamp: string | null }[]; readonly equipment: readonly { readonly id: string; readonly stamp: string | null }[] }
export interface MaterialFlowSpec { readonly expected?: HandoffSnapshot; readonly zones: readonly MaterialFlowZone[]; readonly routes: readonly MaterialFlowRoute[];
  readonly equipment: readonly MaterialFlowEquipment[]; readonly previous?: MaterialFlowFootprints }
export interface MaterialFlowReport { readonly schema: "material-flow-layout/1"; readonly purpose: "layout_coordination_only"; readonly snapshot: HandoffSnapshot;
  readonly zones: readonly (MaterialFlowZone & { readonly state: "read" | "unresolved"; readonly levelId: string | null;
    readonly regions: readonly { readonly outline: readonly MaterialReportPoint[]; readonly holes: readonly (readonly MaterialReportPoint[])[] }[]; readonly changed: MaterialChange | null })[];
  readonly routes: readonly { readonly id: string; readonly from: string; readonly to: string; readonly state: "endpoints_in_named_zones" | "endpoint_outside_zone" | "different_levels" | "required_boundary_missing" | "unresolved";
    readonly sharedBoundary: boolean | null; readonly path: readonly MaterialReportPoint[]; readonly declaredPlanLength: MaterialReportLength; readonly reviewBecauseZonesChanged: readonly string[] }[];
  readonly equipment: readonly { readonly partId: string; readonly zoneId: string; readonly footprint: readonly MaterialReportPoint[]; readonly levelId: string | null;
    readonly location: "within_named_zone" | "not_within_named_zone" | "other_level" | "unresolved"; readonly changed: MaterialChange | null; readonly reviewBecauseZoneChanged: boolean;
    readonly services: readonly (MaterialService & { readonly state: "matched" | "connection_differs" | "not_connected" | "unresolved" })[] }[];
  readonly comparison: { readonly state: "not_requested" | "compared_supplied_receipt" | "receipt_mismatch"; readonly previous: HandoffSnapshot | null }; readonly footprints: MaterialFlowFootprints }
/** Where a route starts: a plan point, or a space (id or number) on the level, from its most open spot. */
export type PathOfTravelFrom = { readonly at: PlanPoint; readonly label?: string } | { readonly space: string; readonly label?: string };
export interface PathOfTravelPlace { readonly at: PlanPoint; readonly label?: string }
/** A zone kept clear (occupied seats, a queue): its convex hull. */
export interface PathOfTravelKeepOut { readonly outline: readonly PlanPoint[]; readonly label: string }
/** to: a door's id or mark (reached in its doorway) or a plan point. Band: floorClearance (default 50 mm) up to height (default 2000 mm). */
export interface PathOfTravelSpec { readonly level: string; readonly from: readonly PathOfTravelFrom[]; readonly to: readonly (string | PathOfTravelPlace)[]; readonly width: Measure;
  readonly doorWidth?: Measure; readonly height?: Measure; readonly floorClearance?: Measure; readonly keepOut?: readonly PathOfTravelKeepOut[];
  readonly area?: { readonly min: PlanPoint; readonly max: PlanPoint }; readonly grid?: Measure; readonly limit?: Measure }
/** The clear width square to the route, read outside doorways, and what bounds it left and right. A reading, not a proof. */
export interface PathOfTravelNarrowest { readonly width: Measure; readonly at: PlanPoint; readonly between: readonly [string | null, string | null] }
/** reached: fits, checked exactly. no_route: starts inside something (exact). not_found: none found at the grid step (not a proof). not_checked: outside the area searched. */
export interface PathOfTravelRoute { readonly from: string; readonly status: "reached" | "no_route" | "not_found" | "not_checked"; readonly clear: boolean; readonly message: string;
  readonly to?: string; readonly length?: Measure; readonly withinLimit?: boolean; readonly points?: readonly PlanPoint[]; readonly startMoved?: Measure;
  /** A lower bound of half the route width plus 300 mm when no outline is in range. */
  readonly minClearance?: Measure; readonly minClearanceIsLowerBound?: boolean;
  readonly through?: readonly string[]; readonly narrowest?: PathOfTravelNarrowest | null; readonly inside?: string }
export interface PathOfTravelResult { readonly level: string; readonly band: { readonly bottom: Measure; readonly top: Measure }; readonly width: Measure; readonly doorWidth: Measure;
  readonly grid: Measure; readonly bodies: { readonly read: number; readonly outer: number }; readonly unread: readonly string[]; readonly blockedTargets: readonly string[];
  readonly obstructedDoors: readonly { readonly door: string; readonly by: readonly string[] }[]; readonly routes: readonly PathOfTravelRoute[];
  readonly summary: { readonly reached: number; readonly noRoute: number; readonly notFound: number; readonly notChecked: number; readonly longest: Measure | null; readonly overLimit: number } }
export interface FloorRoomCoverageExclusion { readonly roomId: string; readonly code: "missing" | "unsupported" | "open" | "other_level" | "outside"; readonly reason: string }
export interface FloorRoomCoverageRegion { readonly min: PlanPoint; readonly max: PlanPoint; readonly area: Measure; readonly roomIds: readonly string[] }
export interface FloorRoomCoverageAreas { readonly area: Measure; readonly regionCount: number; readonly regions: readonly FloorRoomCoverageRegion[] }
export type FloorRoomCoverage =
  | { readonly status: "not_checked"; readonly slabId: string; readonly reason: string; readonly excluded: readonly FloorRoomCoverageExclusion[] }
  | { readonly status: "checked"; readonly scope: "supplied_rooms_only"; readonly slabId: string; readonly levelId: string; readonly checkedRoomIds: readonly string[]; readonly excluded: readonly FloorRoomCoverageExclusion[]; readonly floorArea: Measure; readonly coveredArea: Measure; readonly unclaimed: FloorRoomCoverageAreas; readonly overlap: FloorRoomCoverageAreas };
export interface RoomAssemblySpec {
  readonly spaceId: string;
  readonly at: PlanPoint;
  readonly floorSlabId?: string;
  readonly ceilingId?: string;
  readonly structureSlabId?: string;
  readonly floorFinishId?: string;
  readonly finishLayerCatalogue?: { readonly source: string; readonly entry: unknown };
}
export type RoomAssemblyOrigin =
  | { readonly kind: "native" }
  | { readonly kind: "linked_copy"; readonly linkId: string; readonly globalId: string; readonly version: string }
  | { readonly kind: "unreadable_link_stamp"; readonly reason: string };
export interface RoomAssemblyUnavailable {
  readonly status: "unread" | "missing" | "not_requested" | "detached" | "not_checked" | "not_stored" | "not_registered";
  readonly sourceId?: string;
  readonly reason: string;
}
export interface RoomAssemblyValue<T> { readonly status: "read"; readonly sourceId: string; readonly value: T }
export type RoomAssemblySurface =
  | RoomAssemblyUnavailable
  | {
      readonly status: "measured";
      readonly sourceId: string;
      readonly levelId: string;
      readonly sourceKind: "slab" | "ceiling";
      readonly relation: "section_context" | "authored_space_host";
      readonly elevation: Measure;
      readonly material: RoomAssemblyValue<string> | RoomAssemblyUnavailable;
      readonly layerSet: RoomAssemblyValue<string> | RoomAssemblyUnavailable;
      readonly layers: RoomAssemblyLayers;
      readonly origin: RoomAssemblyOrigin;
    };
export interface RoomAssemblyLayer { readonly materialId: string; readonly thickness: Measure; readonly function?: string }
export type RoomAssemblyLayers = RoomAssemblyUnavailable
  | { readonly status: "registered"; readonly layerSetId: string; readonly sourceId: string; readonly name?: string;
      readonly totalThickness: Measure; readonly layers: readonly RoomAssemblyLayer[] }
  | { readonly status: "matched_supplied_catalogue"; readonly layerSetId: string; readonly sourceId: string; readonly catalogueSource: string;
      readonly layers: readonly RoomAssemblyLayer[]; readonly unknownFunctions: readonly string[] };
export type RoomAssemblyFinish =
  | RoomAssemblyUnavailable
  | {
      readonly status: "placed_at_point";
      readonly sourceId: string;
      readonly levelId: string;
      readonly category: "floor_finish";
      readonly typeName: string;
      readonly material: RoomAssemblyValue<string> | RoomAssemblyUnavailable;
      readonly layerSet: RoomAssemblyValue<string> | RoomAssemblyUnavailable;
      readonly layers: RoomAssemblyLayers;
      readonly origin: RoomAssemblyOrigin;
    };
export type RoomAssemblyReport =
  | RoomAssemblyUnavailable
  | {
      readonly status: "read_at_point";
      readonly spaceId: string;
      readonly point: PlanPoint;
      readonly planArea: RoomAssemblyValue<Measure>;
      readonly levelDatum: RoomAssemblyValue<Measure>;
      readonly statedCeilingHeight: RoomAssemblyValue<Measure> | RoomAssemblyUnavailable;
      readonly statedSlabToSlabHeight: RoomAssemblyValue<Measure> | RoomAssemblyUnavailable;
      readonly floorSlab: RoomAssemblySurface;
      readonly ceiling: RoomAssemblySurface;
      readonly structureSlab: RoomAssemblySurface;
      readonly roomFinish: RoomAssemblyFinish;
    };
export interface StoreyWallFacePartCopySpec {
  readonly circuit?: { readonly sourceLinkId: string; readonly copyLinkId: string; readonly panelId: string; readonly position: number };
  readonly sourcePartId: string;
  readonly sourceWallId: string;
  readonly targetWallId: string;
  readonly copyId: string;
  readonly targetStation: Measure;
  readonly targetSide: 1 | -1;
  readonly reviewDigest?: string;
}
export interface WallFacePartCopyBasis {
  readonly omittedHostIds: readonly string[];
  readonly modelId: string;
  readonly revision: number;
  readonly remap: { readonly sourcePartId: string; readonly copyId: string; readonly sharedTypeId: string; readonly sourceWallId: string;
    readonly targetWallId: string; readonly sourceLevelId: string; readonly targetLevelId: string };
  readonly stationMm: number;
  readonly side: 1 | -1;
  readonly faceOffsetMm: number;
  readonly heightAboveWallBaseMm: number;
  readonly offsetMm: number;
  readonly position: { readonly x: number; readonly y: number };
  readonly rotationDeg: number;
  readonly startsUnmarked: true;
}
export interface StoreyWallFacePartCopyBasis extends WallFacePartCopyBasis {
  readonly circuit?: Readonly<{ sourceLinkId: string; copyLinkId: string; panelId: string; panelTypeId: string; sourcePosition: number; position: number; connector: string; port: string; startsUndescribed: true }>;
}
export type StoreyWallFacePartCopyReview =
  | { readonly state: "not_checked" | "refused"; readonly reason: string }
  | { readonly state: "reviewed" | "staged"; readonly basis: StoreyWallFacePartCopyBasis; readonly reviewDigest: string };
export interface WallAlternativeBase { readonly modelId: string; readonly revision: number }
export interface WallAlternativeDraft { readonly label: string; readonly base: WallAlternativeBase; readonly command: unknown }
export interface WallAlternativesSpec { readonly wallIds: readonly string[]; readonly alternatives: readonly [WallAlternativeDraft, WallAlternativeDraft] }
export type WallAlternativeEvidence =
  | { readonly status: "measured"; readonly centerline: Measure }
  | { readonly status: "absent" }
  | { readonly status: "unsupported"; readonly kind: string };
export interface WallAlternativeRow {
  readonly wallId: string;
  readonly status: "matched" | "added" | "removed" | "absent" | "unsupported";
  readonly before: WallAlternativeEvidence;
  readonly after: WallAlternativeEvidence;
  readonly delta?: Measure;
}
export type WallAlternativeCheck =
  | { readonly status: "stale" | "unsupported" | "refused"; readonly label: string; readonly reason: string; readonly code?: string }
  | { readonly status: "checked"; readonly label: string; readonly walls: readonly WallAlternativeRow[];
      readonly totals?: { readonly before: Measure; readonly after: Measure; readonly delta: Measure } };
export type WallAlternativesResult =
  | { readonly status: "not_checked"; readonly reason: string }
  | { readonly status: "comparable" | "not_comparable"; readonly base: WallAlternativeBase; readonly alternatives: readonly [WallAlternativeCheck, WallAlternativeCheck] };
export type SubsystemMount = "as_drawn" | "turned_over" | "on_side";
export type SubsystemProfile = { readonly shape: "round"; readonly diameter: number } | { readonly shape: "rect" | "oval"; readonly width: number; readonly height: number };
export type SubsystemGeometryEvidence = "verified" | "incompatible" | "unresolved";
export type SubsystemContinuityEvidence = "unjoined" | "reciprocal" | "nonreciprocal" | "missing_route" | "unresolved";
export interface SubsystemMemberPlacement { readonly id: string; readonly type: string; readonly level: string; readonly zone: string; readonly at: PlanPoint; readonly height: Measure; readonly rotationDeg: number; readonly mount?: Exclude<SubsystemMount, "as_drawn">; readonly mark?: string; readonly values?: Record<string, string | number | boolean> }
export type SubsystemPoint = { x: number; y: number; z: number };
export type SubsystemTolerance = { toleranceMm: number; toleranceDeg: number };
export type SubsystemPort = { elementId: string; port: string };
export type SubsystemInterface = { id: string; from: SubsystemPort; to: SubsystemPort; service: string } & SubsystemTolerance & (
  | { kind: "attachment"; connectorDomain: string }
  | { kind: "route"; domain: "duct" | "pipe" | "conduit" | "profile"; systemId: string; path?: { elementId: string; enter: string; exit: string }[] }
);
export interface NativeSubsystemRecipe {
  id: string;
  members: { id: string; role: string; typeId: string; levelId: string; zone: string; pose: { atMm: SubsystemPoint; rotationDeg: number; mount?: SubsystemMount } & SubsystemTolerance }[];
  interfaces: SubsystemInterface[];
}
export interface NativeSubsystemReceipt {
  readonly format: "mutinybim-native-subsystem-v1"; readonly modelId: string; readonly recipeId: string; readonly digest: string;
  readonly status: "layouts_verified" | "unresolved";
  readonly members: readonly { readonly id: string; readonly role: string; readonly observed?: { readonly typeId: string; readonly levelId: string; readonly zone: string | null; readonly atMm: SubsystemPoint; readonly rotationDeg: number; readonly mount: SubsystemMount; readonly absoluteAtMm: SubsystemPoint; readonly elementVersion: number; readonly typeVersion: number; readonly levelVersion: number }; readonly issues: readonly { readonly code: string; readonly subject: string }[] }[];
  readonly interfaces: readonly { readonly id: string; readonly status: "unresolved" | "references_aligned" | "native_route_verified" | "native_attachment_verified"; readonly geometry: SubsystemGeometryEvidence; readonly continuity: SubsystemContinuityEvidence; readonly joints: readonly { readonly ref: SubsystemPort; readonly atMm: SubsystemPoint; readonly direction: SubsystemPoint; readonly widthDirection?: SubsystemPoint; readonly domain: string; readonly service: string | null; readonly profile: SubsystemProfile | null; readonly levelId: string; readonly elementVersion: number; readonly link?: SubsystemPort; readonly size?: RunSize }[]; readonly systemVersion?: number; readonly issues: readonly { readonly code: string; readonly subject: string }[] }[];
}
export interface NativeSubsystemAssembly {
  readonly id: string;
  readonly subsystems: { id: string; members: NativeSubsystemRecipe["members"] }[];
  readonly boundaries: { fromSubsystem: string; toSubsystem: string; interface: SubsystemInterface }[];
}
export interface NativeSubsystemAssemblyReceipt {
  readonly format: "mutinybim-native-subsystem-assembly-v1"; readonly assemblyId: string; readonly modelId: string;
  readonly observedRevision: number; readonly status: "assembly_verified" | "unresolved"; readonly digest: string;
  readonly subsystems: readonly { readonly id: string; readonly memberIds: readonly string[] }[];
  readonly boundaries: readonly (NativeSubsystemReceipt["interfaces"][number] & { readonly fromSubsystem: string; readonly toSubsystem: string })[];
  readonly members: NativeSubsystemReceipt["members"];
}
/** A point on a sheet: paper mm from the sheet's top-left corner (x right, y down). */
export interface SheetPoint { readonly x: Measure; readonly y: Measure }
export type Dim = number | { param: string; scale?: number; add?: number } | { formula: string };
export type Length = Measure | Dim;
export type Face = "top" | "bottom" | "front" | "back" | "left" | "right";
export type DetailLevel = "coarse" | "medium" | "fine";
export type View = "plan" | "front" | "side";
/** A closed outline with any holes (parts.rect / circle / polygon). */
export interface Profile { hole(inner: Profile): Profile; at(du: Length, dv: Length): Profile }
export interface BodyOptions { cut?: boolean; show?: DetailLevel[]; material?: string; id?: string }
export type PathSegment = { straight: Length } | { bend: { radius: Length; angle: number; turn: "left" | "right" } };
export interface SweepPath { on: View; at?: Length; start: [Length, Length]; heading: "right" | "left" | "up" | "down"; segments: PathSegment[] }
export interface ImportedBodyRef { fileId: string; format: string; contentHash: string; mmPerUnit: number; upAxis?: "y" | "z" }
export type ConnectorRole = "source" | "load" | "passthrough";
export type ConnectorDispositionStatus = "open_as_designed" | "capped" | "future";
export interface ConnectorDisposition { readonly status: ConnectorDispositionStatus; readonly reason?: string }
/** A placed part's placement (parts.placement): insertion point, base height above its level, rotation. */
export interface PartPlacementRead { readonly id: string; readonly typeId: string; readonly mark: string; readonly levelId: string; readonly levelElevation: Measure; readonly x: Measure; readonly y: Measure; readonly base: Measure; readonly baseElevation: Measure; readonly rotationDeg: number }
/** One connector of a placed part in model terms (parts.connectorAt): z is above the part's level, elevation above project zero. */
export interface PartConnectorRead {
  readonly partId: string; readonly connectorId: string; readonly label: string; readonly domain: string; readonly systemKind: string; readonly levelId: string;
  readonly x: Measure; readonly y: Measure; readonly z: Measure; readonly elevation: Measure;
  readonly direction: { readonly x: number; readonly y: number; readonly z: number }; readonly headingDeg: number | null;
  readonly size: { readonly shape: "round"; readonly diameter: Measure } | { readonly shape: "rect"; readonly width: Measure; readonly height: Measure } | { readonly shape: "none" };
  /** A rectangular opening's width direction as placed (unit vector, model axes); null for other shapes or a type that declares none. */
  readonly widthAxis: { readonly x: number; readonly y: number; readonly z: number } | null;
  readonly joinedTo: { readonly elementId: string; readonly port: string } | null;
  readonly part: PartPlacementRead;
  /** A plan point out along the facing (and to its left by left); route points square to a turned part. */
  ahead(distance: Measure, left?: Measure): PlanPoint;
}
export interface ConnectorSpec { readonly id: string; readonly label: string; readonly domain: string; readonly systemKind: string; readonly shape: "rect" | "round" | "none"; readonly width?: Length; readonly height?: Length; readonly diameter?: Length; readonly flow?: number | Dim; readonly flowDirection?: "in" | "out" | "bidirectional"; readonly role?: ConnectorRole; readonly openAsDesigned?: boolean; readonly endType?: string; readonly widthAxis?: readonly [number, number, number]; readonly intake?: "hood" | "louver" | "screen"; readonly values?: Record<string, number | string | boolean>; readonly voltage?: Dim | readonly number[]; readonly poles?: 1 | 2 | 3; readonly loadClass?: string; readonly continuous?: boolean; readonly motorHp?: Dim }
export interface ConnectorOnFace extends ConnectorSpec { readonly offset?: readonly [Length, Length] }
export interface ConnectorAtSpec extends ConnectorSpec { readonly at: readonly [Length, Length, Length]; readonly facing: Face | readonly [number, number, number] }
export type RunSize = Extract<EditCommand, { type: "route_run" }>["size"];
export type PipeMaterial = Extract<RunSize, { shape: "pipe" }>["material"];
export type ConduitType = Extract<RunSize, { shape: "conduit" }>["conduitType"];
export type RouteEnd = NonNullable<Extract<EditCommand, { type: "route_run" }>["from"]>;
export type AcousticConfiguration = { product: string; role: "absorber" | "reflector"; mount: "wall" | "cloud"; thicknessMm: number };
export type AcousticBands = [number | null, number | null, number | null, number | null, number | null, number | null];
export type AcousticReport = AcousticConfiguration & { source: string; revision: string; basis: "catalog" | "lab" | "assumed"; backing: string; gapMm: number; bands: AcousticBands };
export type AcousticPanelSpec = Omit<AcousticConfiguration, "thicknessMm"> & { width: Measure; length: Measure; thickness: Measure; reports?: AcousticReport[] };
export type ReflectionStudy = { speakerId: string; listenerId: string; height: Measure; panelIds: readonly string[] };
export type ReflectionPointMm = { x: number; y: number; z: number };
export type ReflectionResult = { status: "Not proven"; reason: string } | {
  status: "Geometry only"; scope: "Selected panels only"; speakerMm: ReflectionPointMm; listenerMm: ReflectionPointMm;
  direct: { length: Measure; blockedBy: string[] };
  reflections: { panelId: string; mark: string; role: string; product: string; evidence: string; hitMm: ReflectionPointMm; length: Measure; extra: Measure; blockedBy: string[] }[];
};
export type RoomResponse = { status: "Not proven"; reason: string } | {
  status: "Simulation"; setup: string; speedMps: number; directMs: number; bandsHz: readonly number[];
  positions: { speakerId: string; listenerId: string; speakerMm: ReflectionPointMm; listenerMm: ReflectionPointMm };
  arrivals: { panelId: string; mark: string; basis: string; delayMs: number; gains: (number | null)[] | null }[];
};
export type ListeningStudy = { seatIds: readonly string[]; panelIds: readonly string[]; height: Measure };
export type ListeningMap = { status: "Not proven"; reason: string } | {
  status: "Listening map"; pairs: { from: string; to: string; response: RoomResponse }[];
};
export type ListeningComparison = { status: "Not proven"; reason: string } | {
  status: "Compared"; directions: { changed: number; same: number; seatChanged: number; unknown: number };
  pairs: { from: string; to: string; change: "Not proven" | "Seat changed" | "Same" | "Changed" }[];
};
export type ReadingReview = { status: "Not proven"; reason: string } | {
  status: "Same setup"; revision: number; source: string; air: string;
} | {
  status: "Timing only"; revision: number; source: string; air: string; panelId: string;
  markedMs: number; predictedMs: number; differenceMs: number; sampleMs: number; shared: boolean;
};
export type DecayDifference = { status: "Not proven"; reason: string } | {
  status: "Reported B minus A"; source: string; air: string; changes: OctaveDecay[];
};
export type OctaveDecay = { bandHz: number; edtSeconds: number | null; t20Seconds: number | null; t30Seconds: number | null };
export type EarlyTrace = { directSample: number; rateHz: number; binMs: number; peaks: (number | null)[] };
export type AcousticCut = { widthMm: number; lengthMm: number; thicknessMm: number };
export type AcousticTakeoff = {
  rows: { id: string; mark: string; typeId: string; product: string; role: string; cut: AcousticCut; mountId: string | null; gapMm: number | null; backing: string | null; basis: string; bands: AcousticBands | null; reports: AcousticReport[] }[];
  cuts: (AcousticCut & { typeId: string; product: string; count: number })[];
  faceArea: Measure;
};
export interface AnchorFinding { readonly code: string; readonly severity: "error" | "warning"; readonly message: string; readonly rods?: readonly number[] }
export type AnchorRodPattern = { readonly kind: "rectangular"; readonly nx: number; readonly ny: number; readonly spacingXMm: number | null; readonly spacingYMm: number | null } | { readonly kind: "custom" };
/** Rods in a rectangular pattern centred on the plate: counts, and per direction a spacing, an edge distance or both. */
export interface AnchorRectangularPattern {
  readonly nx: number;
  readonly ny: number;
  /** Rod centre to rod centre along the plate's width / depth. */
  readonly spacingX?: Measure;
  readonly spacingY?: Measure;
  /** Plate edge to the nearest rod centre along the plate's width / depth. */
  readonly edgeX?: Measure;
  readonly edgeY?: Measure;
}

export interface AnchorRodSpec {
  readonly diameter: Measure;
  /** Overall rod length. */
  readonly length: Measure;
  /** Embedment below the plate's bearing surface; at most length. */
  readonly embedment: Measure;
  /** Either a rectangular pattern or an explicit list; not both. */
  readonly pattern?: AnchorRectangularPattern;
  /** Rod centres in the plate frame: origin at the plate centre, x along its width, y along its depth, before its rotation. */
  readonly coordinates?: readonly PlanPoint[];
  /** The count meant, checked against the pattern or the list. */
  readonly count?: number;
  readonly mark?: string;
  /** A free label; no strength is read from it. */
  readonly material?: string;
}

export interface AnchorPlateSpec {
  readonly width: Measure;
  readonly depth: Measure;
  readonly thickness: Measure;
  /** Diameter of every rod hole. */
  readonly holeDiameter: Measure;
  readonly mark?: string;
  readonly material?: string;
}

export interface AnchorAssemblySpec {
  readonly id?: string;
  readonly level: string;
  /** The plate's centre. */
  readonly at: PlanPoint;
  readonly rotationDeg?: number;
  /** The plate's underside (the bearing surface) above the level; 0 when left out. */
  readonly baseOffset?: Measure;
  readonly plate: AnchorPlateSpec;
  readonly rods: AnchorRodSpec;
  /** Id of the column that stands on the plate: any element, its class is not read. */
  readonly column?: string;
  /** Id of the pedestal or footing under the plate: any element, its class is not read. */
  readonly support?: string;
}

export interface AnchorAssemblyUpdate {
  readonly at?: PlanPoint;
  readonly rotationDeg?: number;
  readonly baseOffset?: Measure;
  readonly plate?: Partial<AnchorPlateSpec>;
  readonly rods?: Partial<AnchorRodSpec>;
  /** An id, or null to clear. */
  readonly column?: string | null;
  readonly support?: string | null;
}

export interface AnchorAssemblyRead {
  readonly id: string;
  readonly mark: string | null;
  readonly center: { readonly x: Measure; readonly y: Measure };
  readonly rotationDeg: number;
  readonly plate: { readonly width: Measure; readonly depth: Measure; readonly thickness: Measure | null; readonly holeDiameter: Measure | null; readonly material: string | null };
  readonly rods: { readonly diameter: Measure | null; readonly length: Measure | null; readonly embedment: Measure | null; readonly projection: Measure | null; readonly count: number; readonly mark: string | null; readonly material: string | null; readonly coordinates: readonly { readonly x: Measure; readonly y: Measure }[]; readonly planCoordinates: readonly { readonly x: Measure; readonly y: Measure }[]; readonly pattern: AnchorRodPattern | null };
  readonly column: string | null;
  readonly support: string | null;
  /** Geometry-derived, at nominal steel density; null when the plate is not fully sized. */
  readonly plateVolume: Measure | null;
  readonly plateWeight: Measure | null;
  readonly findings: readonly AnchorFinding[];
}
export type PartTypeDefinition = Extract<EditCommand, { type: "save_part_types" }> extends { types: (infer T)[] } ? (T extends { definition: infer D } ? D : never) : never;
type PartSection = NonNullable<PartTypeDefinition["sections"]>[number];
type PartSectionLink = NonNullable<PartTypeDefinition["sectionLinks"]>[number];
type PartSchematic = NonNullable<PartTypeDefinition["schematic"]>;
export interface PartTypeReloadSpec { readonly typeId: string; readonly partId: string; readonly replacement: PartTypeDefinition }
export type PartReloadRows<T> = { readonly total: number; readonly rows: readonly T[] };
export type PartReloadPoint = { readonly x: Measure; readonly y: Measure; readonly z: Measure };
export type PartReloadImpact = { readonly scope: "selected_instance"; readonly modelId: string; readonly revision: number; readonly typeId: string; readonly partId: string } & (
  { readonly status: "not_checked"; readonly reason: string } | {
    readonly status: "review"; readonly typeVersion: number; readonly partVersion: number;
    readonly defaults: PartReloadRows<{ readonly id: string; readonly label: string; readonly before: string; readonly after: string }>;
    readonly overrides: PartReloadRows<{ readonly id: string; readonly label: string; readonly stored: string; readonly status: "retained" | "no_parameter" | "not_declared" | "now_computed" | "incompatible" }>;
    readonly connectors: PartReloadRows<{ readonly id: string; readonly label: string; readonly change: "added" | "removed" | "moved" | "changed"; readonly before?: PartReloadPoint; readonly after?: PartReloadPoint; readonly changedFields?: readonly string[] }> | { readonly notChecked: string };
    readonly references: PartReloadRows<{ readonly id: string; readonly kind: "route" | "served_by" | "feeds"; readonly port?: string; readonly status: "read" | "not_read" | "not_confirmed" }>;
    readonly connectedRun?: { readonly connectorId: string; readonly reason: string };
  });
export interface PartParameterReviewSpec { readonly typeId: string; readonly sourceJson: string; readonly partIds?: readonly string[] }
export interface PartParameterSide {
  readonly label: string;
  readonly kind: "number" | "length" | "angle" | "text" | "boolean" | "choice" | "material";
  readonly binding: "type" | "instance";
  readonly computed: boolean;
  readonly unitToken: string | null;
  readonly quantity: { readonly kind: string; readonly unit: string } | null;
}
export interface PartParameterReviewRow {
  readonly name: string;
  readonly fieldKey: string;
  readonly status: "added" | "unchanged" | "conflicting";
  readonly reason?: "duplicate_source_key" | "duplicate_target_key" | "different_definition";
  readonly changedFields: readonly string[];
  readonly proposed: readonly PartParameterSide[];
  readonly existing: readonly PartParameterSide[];
  readonly proposalCount: number;
  readonly existingCount: number;
  readonly sameLabelOtherKeys: readonly string[];
  readonly usage: { readonly storedTypeValue: boolean; readonly typeTagField: boolean; readonly selectedPartsWithStoredValue: readonly string[] };
}
export type PartParameterReview = { readonly mode: "preview_only"; readonly modelId: string; readonly revision: number; readonly typeId: string } & (
  { readonly status: "not_checked"; readonly reason: string } | {
    readonly status: "review"; readonly targetVersion: number; readonly targetSnapshot: "input" | "working";
    readonly source: { readonly itemId: string; readonly key: string; readonly revision: number; readonly contentHash: string; readonly itemHash: "matches" | "not_declared"; readonly packageVerification: "not_checked" };
    readonly counts: { readonly added: number; readonly unchanged: number; readonly conflicting: number };
    readonly targetOnlyCount: number;
    readonly rows: readonly PartParameterReviewRow[];
    readonly sourceIssues: { readonly total: number; readonly messages: readonly string[] };
    readonly usage: { readonly scope: "supplied_parts_only"; readonly otherUses: "not_checked"; readonly parts: readonly { readonly id: string; readonly status: "matching_part" | "other_type" | "not_a_part" | "not_read"; readonly snapshot?: "input" | "working" }[] };
  });
export type PartCategory = PartTypeDefinition["category"];
export type Mechanism = Pick<Extract<NonNullable<PartTypeDefinition["model"]>, { schema: 3 }>, "bodies" | "joints" | "closures">;
export type PartPosition = NonNullable<PartTypeDefinition["positions"]>[number];
/** One value a calculation returns (by key: "size_in", "velocity_fpm"). */
export interface CalcValue { readonly key: string; readonly label: string; readonly value: number | string | boolean | null; readonly unit: string | null }
/** An issue reported by any calculation, with the basis for the finding. */
export interface CalcIssue {
  readonly severity: "error" | "warning" | "info";
  readonly message: string;
  readonly cite: readonly { readonly source: "code" | "design_criteria" | "method"; readonly code: string; readonly edition: string | null; readonly clause: string; readonly detail?: string; readonly text: string }[];
  readonly elementIds?: readonly string[];
}
/** A calculation's answer: its values, and what it flagged. */
export interface CalcRun { readonly calc: { readonly id: string; readonly title: string }; readonly values: readonly CalcValue[]; readonly issues: readonly CalcIssue[] }
export type ScheduleCategory = "mechanical_equipment" | "air_terminal" | "duct_accessory" | "pipe_accessory" | "plumbing_fixture" | "electrical_equipment" | "electrical_device" | "lighting_fixture" | "generic" | "sheet_list" | "duct" | "pipe";
export type TagTemplate = NonNullable<Extract<EditCommand, { type: "add_drawing_item" }>["tag"]>["template"];
export type PinnedSpaceUse = NonNullable<Extract<EditCommand, { type: "create_space" }>["spaces"][number]["use"]>;
export type SpaceUseInput = string | PinnedSpaceUse;
export interface SpaceUseSummary { readonly id: string; readonly name: string; readonly category: string; readonly occupantsPer1000Ft2?: number; readonly lpdWPerFt2?: number; readonly plugLoadWPerFt2?: number; readonly outdoorAirCfmPerPerson?: number; readonly outdoorAirCfmPerFt2?: number; readonly exhaustCfmPerFt2?: number; readonly recirculation?: { readonly maxSupplyFraction: number; readonly why: string; readonly cite: string }; readonly ventilationCite?: string; readonly note?: string }
export interface SpaceRegionRedraw {
  readonly levelId: string;
  readonly region: { readonly min: PlanPoint; readonly max: PlanPoint };
  readonly keepSpaceIds: readonly string[];
  readonly spaces: readonly { readonly spaceId: string; readonly outline: readonly PlanPoint[] }[];
  readonly stage?: boolean;
}
export type SpaceRegionReview =
  | { readonly state: "refused"; readonly reason: string; readonly elementIds: readonly string[] }
  | { readonly state: "reviewed" | "staged"; readonly baseRevision: number; readonly changedIds: readonly string[]; readonly keptIds: readonly string[] };
/** Generate placements for one drawn space without redesigning its shape. */
export interface SpaceRegionEditBasis {
  readonly version: 1;
  readonly modelId: string;
  readonly revision: number;
  readonly scopeDigest: string;
  readonly moveOutlineDigest: string;
  readonly held: readonly { readonly id: string; readonly outlineDigest: string }[];
  readonly digest: string;
}
export interface SpaceRegionEditCarry {
  readonly prior: SpaceRegionEditBasis;
  readonly reviewedRevision: number;
  readonly adoptHeldSpaceIds: readonly string[];
}
export interface SpaceRegionLayout {
  readonly levelId: string;
  readonly region: SpaceRegionRedraw["region"];
  readonly moveSpaceId: string;
  readonly keepSpaceIds: readonly string[];
  /** Copy the selection from a prior report to stage one option for approval. */
  readonly carry?: SpaceRegionEditCarry;
  readonly stage?: { readonly id: string; readonly inputDigest: string };
}

export interface SpaceRegionLayoutOption {
  readonly id: string;
  readonly min: PlanPoint;
  readonly max: PlanPoint;
}

export type SpaceRegionLayoutReport =
  | { readonly state: "refused"; readonly reason: string; readonly elementIds: readonly string[] }
  | { readonly state: "reviewed" | "staged"; readonly policy: "rectangular-anchors-v1"; readonly modelId: string; readonly baseRevision: number;
    readonly inputDigest: string; readonly moveSpaceId: string; readonly keptIds: readonly string[]; readonly options: readonly SpaceRegionLayoutOption[];
    readonly rejected: readonly { readonly id: string; readonly reason: string }[]; readonly selectedId?: string;
    readonly editBasis?: SpaceRegionEditBasis;
    readonly carried?: { readonly adoptedSpaceIds: readonly string[]; readonly fromRevision: number; readonly toRevision: number } };
export interface SpaceEditSpec { readonly retrace?: true; readonly number?: string; readonly name?: string; readonly level?: string; readonly outline?: readonly PlanPoint[]; readonly use?: SpaceUseInput | null; readonly occupants?: number | null; readonly ceilingHeight?: Measure | null; readonly slabToSlab?: Measure | null; readonly note?: string | null }
export type CreateTagStyleFields = Omit<Extract<EditCommand, { type: "create_tag_style" }>, "type" | "styleId">;
export type TagStyleSpec = (CreateTagStyleFields & { readonly preset?: undefined; readonly id?: string }) | (Partial<CreateTagStyleFields> & { readonly preset: string; readonly id?: string });
export interface TagStylePresetSummary {
  readonly id: string; readonly name: string; readonly trade: "general" | "mechanical" | "plumbing" | "electrical" | "gas" | "fire"; readonly description: string;
  readonly lines: readonly string[]; readonly textSizeMm?: number; readonly leader?: boolean; readonly box?: CreateTagStyleFields["box"];
  readonly orientation?: CreateTagStyleFields["orientation"]; readonly units?: CreateTagStyleFields["units"]; readonly leaderEnd?: CreateTagStyleFields["leaderEnd"];
  readonly prefix?: string; readonly suffix?: string; readonly appliesTo?: CreateTagStyleFields["appliesTo"]; readonly arrow?: CreateTagStyleFields["arrow"];
}
export interface TagFieldCatalog { readonly common: readonly { readonly name: string; readonly label: string }[]; readonly available: readonly string[] }
export interface TagStyleSummary {
  readonly id: string; readonly name: string; readonly builtIn: boolean; readonly lines: readonly string[]; readonly columns?: readonly string[]; readonly textSizeMm: number; readonly leader: boolean;
  readonly box: CreateTagStyleFields["box"]; readonly orientation: CreateTagStyleFields["orientation"]; readonly units: CreateTagStyleFields["units"];
  readonly leaderEnd?: CreateTagStyleFields["leaderEnd"]; readonly prefix?: string; readonly suffix?: string; readonly appliesTo?: CreateTagStyleFields["appliesTo"];
  readonly defaultFor: NonNullable<CreateTagStyleFields["defaultFor"]>; readonly arrow?: CreateTagStyleFields["arrow"]; readonly mask?: boolean; readonly textStyleId?: string;
}
export type TitleBlock = NonNullable<Extract<EditCommand, { type: "create_sheet" }>["titleBlock"]>;
export type ViewportTitle = NonNullable<Extract<EditCommand, { type: "set_viewport_title" }>["title"]>;
export type ScheduleEditStep = Extract<EditCommand, { type: "edit_schedule" }>["steps"][number];
/** The kernel's refusal code and named element IDs (scriptRefusalOf). */
export interface ScriptRefusal { readonly kernel_code: string; readonly element_ids: readonly string[]; readonly repair_hint?: ScriptRepairHint }
/** One fixed next step from what the script could see. The revision is the run's saved starting point. Nothing retries for you. */
export interface ScriptRepairHint { readonly action: "use_fresh_id" | "add_to_reads" | "check_id"; readonly element_ids: readonly string[]; readonly revision: number; readonly text: string; /** The kit call or argument that fixes it (the next convention). */ readonly next: string }
/** A device an add-on's proposer would place (not in the model yet), with the requirement it meets. Positions are plan mm. */
export interface GhostPlacement { readonly key: string; readonly roomId: string; readonly hostId?: string; readonly typeId: string; readonly position: { readonly x: number; readonly y: number }; readonly levelId?: string; readonly heightMm: number; readonly rotationDeg: number; readonly requirementId?: string; readonly reason: string; readonly cite?: string }
export interface ProposerRequest { readonly typeId: string; readonly roomIds: readonly string[]; readonly options?: Readonly<Record<string, unknown>> }
export interface ProposerAnswer { readonly ghosts: readonly GhostPlacement[]; readonly summary: string; readonly passes: boolean; readonly notes: readonly string[] }
/** A schedule column beyond a plain field path: a formula, an aggregate over a relationship, a part parameter. */
export interface ScheduleColumn { readonly id: string; readonly kind: "field" | "parameter" | "formula" | "aggregate"; readonly path?: string; readonly expression?: string; readonly unit?: string; readonly fn?: string; readonly relationship?: string; readonly heading?: string; readonly total?: boolean }
/** One condition on a row. in and not_in take a list of 1 to 100 values; the others take one, and present / absent none. A blank field passes not_in, as it does not_equals. */
export type ScheduleFilter =
  | { readonly path: string; readonly op: "equals" | "not_equals" | "contains" | "greater_than" | "less_than" | "present" | "absent"; readonly value?: string }
  | { readonly path: string; readonly op: "in" | "not_in"; readonly value: readonly string[] };
/** One schedule row: cells by column id (SI by default, or display-unit numbers when units: "display"), and display formatted strings in the schedule's display units. */
export interface ScheduleRow { readonly key: string; readonly element: string; readonly elements?: readonly string[]; readonly cells: Readonly<Record<string, number | string | boolean | null>>; readonly display: Readonly<Record<string, string>> }
export interface ScheduleRowsOptions { readonly offset?: number; readonly limit?: number; readonly units?: "si" | "display" }
export interface ScheduleRows { readonly name: string; readonly columns: readonly { readonly id: string; readonly heading: string; readonly valueType: string; readonly quantityKind?: string; readonly unit?: string }[]; readonly rows: readonly ScheduleRow[]; readonly totals: Readonly<Record<string, number | null>>; readonly displayTotals: Readonly<Record<string, string>>; readonly totalRows: number }
export interface ScheduleCellEditSpec { readonly row: string; readonly column: string; readonly value: number | string | boolean | Measure | null }
export interface ScheduleCellEditResult { readonly edited: number; readonly affectedElementIds: readonly string[]; readonly scopes: readonly ("instance" | "type")[] }
export interface CalendarSource { readonly documentId: string; readonly revision: string; readonly locator: string }
export type CalendarWeekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;
export interface BusinessCalendar {
  readonly source: CalendarSource; readonly from: string; readonly through: string;
  readonly nonworkingWeekdays: readonly CalendarWeekday[]; readonly holidays: readonly string[];
}
export type CalendarAnchor = { readonly kind: "date"; readonly date: string } | { readonly kind: "event"; readonly eventId: string };
export type CalendarTermRule =
  | { readonly kind: "fixed"; readonly date: string }
  | { readonly kind: "calendar-days"; readonly from: CalendarAnchor; readonly days: number }
  | { readonly kind: "business-days"; readonly from: CalendarAnchor; readonly days: number; readonly calendar: BusinessCalendar }
  | { readonly kind: "event"; readonly eventId: string }
  | { readonly kind: "estimate"; readonly earliest: string; readonly latest: string };
export interface AudienceCalendarTerm {
  readonly id: string; readonly audience: string; readonly label: string;
  readonly terms: { readonly agreementId: string; readonly wording: string }; readonly source: CalendarSource; readonly rule: CalendarTermRule;
}
export interface AudienceCalendarEvent { readonly id: string; readonly audience: string; readonly date: string; readonly source: CalendarSource }
export interface AudienceCalendarInput { readonly audience: string; readonly terms: readonly AudienceCalendarTerm[]; readonly events?: readonly AudienceCalendarEvent[] }
export type CalendarTermOutcome =
  | { readonly status: "fixed" | "resolved"; readonly date: string }
  | { readonly status: "pending-event"; readonly eventId: string }
  | { readonly status: "outside-calendar" }
  | { readonly status: "estimated"; readonly earliest: string; readonly latest: string };
export type ReviewedCalendarTerm = Pick<AudienceCalendarTerm, "id" | "label" | "terms" | "source" | "rule"> & { readonly outcome: CalendarTermOutcome; readonly eventSource?: CalendarSource };
export interface AudienceCalendarReview { readonly audience: string; readonly dates: readonly ReviewedCalendarTerm[] }
export type PublicationField = "client_address" | "site_location" | "official_contact" | "contract_id" | "drawing_project_code";
export interface PublicationSource {
  readonly documentId: string; readonly revision: string; readonly digest: string;
  readonly locator: { readonly kind: "page"; readonly page: number } | { readonly kind: "record"; readonly key: string };
}
export type PublicationClaim = { readonly field: PublicationField; readonly source: PublicationSource } & (
  | { readonly state: "masked" }
  | { readonly state: "unconfirmed"; readonly aliasOf?: PublicationField }
  | { readonly state: "confirmed"; readonly use: "registry-only" | "draft-paper"; readonly value: string; readonly reviewRef: string }
);
export interface PublicationDraft { readonly number: string; readonly name: string }
export interface PublicationMetadataInput { readonly claims: readonly PublicationClaim[]; readonly draft?: PublicationDraft }
export interface PublicationMetadataReview {
  readonly status: "review-only"; readonly modelId: string; readonly baseRevision: number; readonly digest: string;
  readonly fields: readonly { readonly field: PublicationField; readonly label: string; readonly state: "masked" | "unconfirmed" | "confirmed" | "missing";
    readonly source?: PublicationSource; readonly aliasOf?: PublicationField; readonly use?: "registry-only" | "draft-paper"; readonly value?: string; readonly reviewRef?: string }[];
  readonly draft?: PublicationDraft & { readonly fields: Readonly<Record<string, string>> };
}
export interface ScheduleBaselinePin { readonly id: string; readonly revision: string; readonly digest: string }
export type ScheduleCalendarWindow = { readonly kind: "dated"; readonly start: string; readonly endExclusive: string } | { readonly kind: "unresolved"; readonly reason: "lane_anchor_outside_calendar" | "start_outside_calendar" | "end_outside_calendar" };
export interface ScheduleRelativeBand { readonly id: string; readonly label: string; readonly phase: "pre_implementation" | "implementation"; readonly start: number; readonly endExclusive: number }
export type ScheduleRebaseBand = ScheduleRelativeBand & { readonly window: ScheduleCalendarWindow };
export type ScheduleRebaseChange = ScheduleRelativeBand & { readonly before: ScheduleCalendarWindow; readonly after: ScheduleCalendarWindow; readonly effect: "preserved_pre_implementation" | "unchanged_implementation" | "shifted_implementation" | "unresolved"; readonly overlappingPreparationId?: string; readonly dependencyDelayPeriods?: number };
export interface ScheduleRebaseLane<R> { readonly id: string; readonly label: string; readonly parentId?: string; readonly unit: "week" | "month"; readonly offset: number; readonly origin: string | null; readonly bands: readonly R[] }
export interface ScheduleRebasePreview {
  readonly format: "mutiny-schedule-rebase-preview-v1"; readonly status: "preview_only" | "review_required";
  readonly logic?: { readonly digest: string; readonly blockers: readonly {
    readonly kind: "unmapped_activity" | "cycle_or_depends_on_cycle" | "unsupported_calendar" |
      "unresolved_activity_window" | "unresolved_dependency" | "fixed_preparation" | "dependency_outside_calendar";
    readonly activity?: { readonly laneId: string; readonly bandId: string }; readonly dependencyId?: string;
  }[] };
  readonly approved: { readonly pin: ScheduleBaselinePin; readonly anchor: { readonly id: string; readonly date: string }; readonly lanes: readonly ScheduleRebaseLane<ScheduleRebaseBand>[] };
  readonly proposed: { readonly pin: ScheduleBaselinePin; readonly basedOn: ScheduleBaselinePin; readonly anchor: { readonly id: string; readonly date: string }; readonly requestedAnchor: string; readonly lanes: readonly (ScheduleRebaseLane<ScheduleRebaseChange> & { readonly rebasedOrigin: string | null })[] };
}
export interface NativeStageDateRebaseReview {
  readonly format: "mutiny-native-stage-date-rebase/v1"; readonly status: "ready" | "blocked" | "no_changes";
  readonly modelId: string; readonly mappingSource: SourceDocumentPin; readonly approved: ScheduleBaselinePin; readonly proposed: ScheduleBaselinePin;
  readonly targetAnchor: string; readonly logic?: ScheduleRebasePreview["logic"]; readonly digest: string;
  readonly stages: readonly { readonly stageId: string; readonly laneId: string; readonly bandId: string; readonly recordVersion: number; readonly recordDigest: string;
    readonly before: { readonly plannedStart: string; readonly plannedFinish: string }; readonly after: { readonly plannedStart: string; readonly plannedFinish: string } }[];
  readonly nativeGraphPins: readonly { readonly id: string; readonly digest: string }[];
  readonly blockers: readonly { readonly kind: string; readonly stageId?: string; readonly relatedStageId?: string }[];
}
export type GanttCellFill = { readonly kind: "solid"; readonly rgb: string; readonly argb: string; readonly style: number } | { readonly kind: "unfilled" } | { readonly kind: "unsupported" | "inherited" | "conditional" | "merged"; readonly style?: number };
export type GanttPeriod = { readonly status: "known"; readonly header: string; readonly start: string; readonly endExclusive: string; readonly reviewRef?: string } | { readonly status: "unknown"; readonly header: string; readonly reason: "missing_date" | "unsupported_date" | "conflicting_date" };
export type GanttCellReview = { readonly cell: string; readonly period: GanttPeriod; readonly fill: GanttCellFill } & ({ readonly confidence: "explicit_fill_and_period" | "explicit_fill_and_confirmed_period"; readonly label: string } | { readonly confidence: "unknown"; readonly reason: "unfilled" | "unknown_color" | "unsupported_fill" | "inherited_fill" | "conditional_fill" | "merged_cell" | "unknown_period" });
export interface GanttHeaderConfirmation { readonly header: string; readonly start: string; readonly reviewRef: string }
export interface GanttHeaderConfirmations { readonly workbookSha256: string; readonly sheet: string; readonly period: "week" | "month"; readonly headers: readonly GanttHeaderConfirmation[] }
export interface StyledGanttLayout { readonly sheet: string; readonly range: string; readonly labelColumn: string; readonly dateRow: number; readonly period: "week" | "month"; readonly legend: readonly { readonly rgb: string; readonly label: string }[]; readonly stageByRow?: Readonly<Record<string, string>>; readonly confirmedDates?: GanttHeaderConfirmations; }
export interface StyledGanttReview {
  readonly format: "mutiny-styled-gantt-review-v1";
  readonly workbook: { readonly format: "mutiny-styled-gantt-cells-v1"; readonly workbookSha256: string; readonly byteLength: number; readonly sheet: string; readonly sheetPart: string; readonly dateSystem: "1900" | "1904"; readonly scope: { readonly range: string; readonly labelColumn: number; readonly dateRow: number } };
  readonly layout: StyledGanttLayout;
  readonly rows: readonly { readonly row: number; readonly label: string | null; readonly labelCell: string; readonly stageId?: string; readonly periods: readonly GanttCellReview[]; readonly bands: readonly { readonly label: string; readonly rgb: string; readonly confidence: "explicit_fill_and_period" | "explicit_fill_and_confirmed_period"; readonly start: string; readonly endExclusive: string; readonly sourceCells: readonly string[] }[] }[];
}
export type ActivityArtifactPin = SourceDocumentPin;
export type ActivitySourceLocator = { readonly kind: "cells"; readonly sheet: string; readonly range: string } | { readonly kind: "page"; readonly page: number; readonly section: string } | { readonly kind: "record"; readonly key: string };
export interface ActivityQuantityRef { readonly key: string; readonly group: string; readonly groupLabel: string; readonly measure: string; readonly amount: { readonly value: number; readonly kind: string; readonly unit: string }; readonly elementCount: number; readonly measuredFrom: string }
export type ActivityStageWitness = { readonly status: "found"; readonly stageId: string; readonly recordVersion: number; readonly recordDigest: string; readonly name: string; readonly plannedStart?: string; readonly plannedFinish?: string; readonly visibleMemberCount: number; readonly quantities: readonly ActivityQuantityRef[] } | { readonly status: "stage_not_in_model" | "stage_not_in_slice"; readonly stageId: string };
export interface ActivityStageLink { readonly activityId: string; readonly stageId: string; readonly locator: ActivitySourceLocator; readonly purpose: "context" | "quantity_basis"; readonly attribution?: "primary" | "reference"; readonly requestedMeasures?: readonly string[]; readonly quantityStatus: "context_only" | "withheld_incomplete_slice" | "stage_unavailable" | "unmeasured" | "measured" | "some_measures_unavailable"; readonly quantityRefs: readonly string[]; readonly missingMeasures: readonly string[] }
export interface ActivityQuantityAttribution {
  readonly quantityRef: string; readonly stageId: string; readonly status: "attributed" | "reference_only" | "undeclared" | "partially_declared" | "conflicting_primary";
  readonly primaryActivityId?: string;
  readonly uses: readonly { readonly activityId: string; readonly attribution: "primary" | "reference" | "undeclared"; readonly locator: ActivitySourceLocator }[];
}
export interface ActivityStageMap {
  readonly format: "mutiny-activity-stage-map-v1"; readonly status: "review_only" | "review_required"; readonly plannedOnly: true;
  readonly model: { readonly modelId: string; readonly revision: number; readonly scope: "full" | "limited_slice"; readonly basis: "model_revision" | "working_preview" };
  readonly sources: { readonly activities: SourceDocumentPin; readonly links: SourceDocumentPin; readonly mappingDigest: string };
  readonly classificationSystem?: string; readonly stages: readonly ActivityStageWitness[];
  readonly quantityAttributions: readonly ActivityQuantityAttribution[];
  readonly activities: readonly { readonly id: string; readonly label: string; readonly kind: "work" | "payment" | "procurement" | "milestone"; readonly locator: ActivitySourceLocator; readonly coverage: "linked" | "unlinked_work" | "without_geometry"; readonly geometry: "linked_work" | "unlinked_work" | "non_geometric"; readonly links: readonly ActivityStageLink[] }[];
}
export interface ScheduleClassFields { readonly id: string; readonly label: string; readonly fields: readonly { readonly path: string; readonly label: string; readonly valueType: string; readonly kind?: string; readonly unit?: string; readonly totals?: string }[]; readonly relationships: readonly { readonly id: string; readonly label: string; readonly to: string }[] }
export type AutoTagCategory = "duct" | "pipe" | "air_terminal" | "equipment" | "fixture" | "part" | "room" | "space" | "opening" | "beam" | "column" | "wall" | "slab" | "footing";
/** A live one-line dots demolished equipment and its feed. Use diagram.demolition for a static removal drawing.
 * One-line equipment with a name, ratings and children. Use "tap_box" for a wireway with separate outgoing conductors. A "fused_disconnect" with no children ends at the fuse. */
export interface OneLineNode { readonly id: string; readonly kind: string; readonly name: string; readonly ratings?: readonly string[]; readonly main?: { readonly device: string; readonly label?: string }; readonly feeder?: Readonly<Record<string, string | number | undefined>>; readonly children?: readonly OneLineNode[]; readonly placeholder?: boolean }
/** A surface found over or under a point: its elevation (mm) and height above the floor. */
export interface SurfaceAt { readonly role: string; readonly elevationMm: number; readonly aboveFloorMm: number | null; readonly source: unknown }
export interface SurfacesAt { readonly point: { readonly x: number; readonly y: number }; readonly probeMm: number; readonly level: { readonly id: string; readonly name: string; readonly elevationMm: number } | null; readonly floor: SurfaceAt | null; readonly ceiling: SurfaceAt | null; readonly roof: SurfaceAt | null; readonly structureAbove: SurfaceAt | null; readonly notes: readonly string[] }
export interface LevelSyncPlan { readonly rows: readonly { readonly storeyId: string; readonly storeyName: string; readonly elevationMm: number; readonly action: "add" | "update" | "match" | "unchanged"; readonly levelId: string; readonly name: string }[]; readonly orphaned: readonly { readonly levelId: string; readonly name: string; readonly elevationMm: number }[]; readonly changes: boolean }
export interface AssetBasisPoint { readonly x: number; readonly y: number; readonly z: number }
export type AssetBasisReference = { readonly state: "specified"; readonly basis: string } | { readonly state: "provisional"; readonly why: string };
export interface AssetBasisStation { readonly id: string; readonly label: string; readonly at: number }
export interface AssetBasisNode { readonly x: string; readonly y: string; readonly height: number }
export interface AssetDesignBasis {
  readonly assetId: string; readonly revision: string; readonly name: string; readonly unit: "mm" | "m" | "in" | "ft";
  readonly datum: { readonly mode: "local" } | { readonly mode: "registered"; readonly originMm: AssetBasisPoint; readonly rotationDeg: number; readonly toleranceMm: number; readonly sourceDigest: string; readonly controls: readonly { readonly id: string; readonly local: AssetBasisPoint; readonly sharedMm: AssetBasisPoint }[] };
  readonly grid: { readonly x: readonly AssetBasisStation[]; readonly y: readonly AssetBasisStation[] };
  readonly zones: readonly { readonly id: string; readonly label: string; readonly x0: string; readonly x1: string; readonly y0: string; readonly y1: string; readonly floor: number; readonly top: number; readonly reference: AssetBasisReference }[];
  readonly members: readonly { readonly id: string; readonly label: string; readonly a: AssetBasisNode; readonly b: AssetBasisNode; readonly section?: { readonly width: number; readonly depth: number }; readonly reference: AssetBasisReference }[];
  readonly sections: readonly { readonly id: string; readonly axis: "x" | "y"; readonly station: string }[];
}
export interface GeneratedAssetBasis {
  readonly schema: "reusable-asset-basis/v1"; readonly key: string; readonly revision: string; readonly name: string; readonly basisSha256: string; readonly sha256: string; readonly sourceUnit: AssetDesignBasis["unit"]; readonly modelUnit: "mm";
  readonly frame: { readonly mode: "local"; readonly registered: false; readonly controls: readonly never[] } | { readonly mode: "registered"; readonly registered: true; readonly originMm: AssetBasisPoint; readonly rotationDeg: number; readonly toleranceMm: number; readonly sourceDigest: string; readonly controls: readonly { readonly id: string; readonly actualSharedMm: AssetBasisPoint; readonly expectedSharedMm: AssetBasisPoint; readonly residualMm: number }[] };
  readonly planBounds: { readonly min: AssetBasisPoint; readonly max: AssetBasisPoint };
  readonly bounds: { readonly min: AssetBasisPoint; readonly max: AssetBasisPoint };
  readonly grids: readonly { readonly id: string; readonly axis: "x" | "y"; readonly label: string; readonly a: AssetBasisPoint; readonly b: AssetBasisPoint }[];
  readonly zones: readonly { readonly id: string; readonly label: string; readonly min: AssetBasisPoint; readonly max: AssetBasisPoint; readonly footprint: readonly AssetBasisPoint[]; readonly reference: AssetBasisReference }[];
  readonly members: readonly { readonly id: string; readonly label: string; readonly a: AssetBasisPoint; readonly b: AssetBasisPoint; readonly runMm: number; readonly riseMm: number; readonly slope: number | null; readonly section: { readonly widthMm: number; readonly depthMm: number } | null; readonly reference: AssetBasisReference; readonly body: "specified" | "reference-line-only"; readonly geometry: { readonly lengthMm: number; readonly verticesMm: readonly AssetBasisPoint[]; readonly triangles: readonly (readonly number[])[] } | null }[];
  readonly sections: readonly { readonly id: string; readonly axis: "x" | "y"; readonly atMm: number; readonly outlines: readonly { readonly zoneId: string; readonly leftMm: number; readonly rightMm: number; readonly floorMm: number; readonly topMm: number }[]; readonly intersections: readonly { readonly memberId: string; readonly points: readonly { readonly alongMm: number; readonly elevationMm: number }[] }[] }[];
  readonly provisional: readonly { readonly id: string; readonly reference: AssetBasisReference }[];
  readonly missingMemberSectionIds: readonly string[];
}
export interface LoadTemplateItemSpec { readonly connectionType?: string; readonly count?: number; readonly service?: string; readonly label?: string; readonly values?: Readonly<Record<string, unknown>> }
export interface LoadTemplateSpec { readonly key: string; readonly name: string; readonly description?: string; readonly items?: readonly LoadTemplateItemSpec[]; readonly sourceGroupId?: string; readonly replaces?: string }
export interface LoadTemplateSummary { readonly key: string; readonly name: string; readonly description: string; readonly sourceGroupId?: string; readonly itemCount: number; readonly perInstance: Readonly<Record<string, unknown>>; readonly byService: Readonly<Record<string, Readonly<Record<string, unknown>>>>; readonly linkedLoadCount: number; readonly linkedLoadIds: readonly string[]; readonly rolledUp: Readonly<Record<string, unknown>> }
export type TemplateLoadAnchorSpec = { readonly kind: "none" } | { readonly kind: "space"; readonly space: string } | { readonly kind: "zone"; readonly zone: string } | { readonly kind: "run_end"; readonly hostId: string; readonly port: string } | { readonly kind: "point"; readonly level: string; readonly at: PlanPoint } | { readonly kind: "part"; readonly partId: string; readonly connector?: string };
export interface TemplateLoadInstanceSpec { readonly id?: string; readonly anchor?: TemplateLoadAnchorSpec; readonly service?: string; readonly count?: number; readonly servedBy?: string; readonly values?: Readonly<Record<string, unknown>>; readonly mark?: string; readonly note?: string }
export interface PlaceTemplateLoadsSpec { readonly template: string; readonly instances: readonly TemplateLoadInstanceSpec[] }
export interface PlaceTemplateLoadsResult { readonly templateKey: string; readonly ids: readonly string[]; readonly instances: readonly { readonly id: string; readonly mark: string | null; readonly service: string | null; readonly bag: Readonly<Record<string, unknown>> }[]; readonly rolledUp: Readonly<Record<string, unknown>> }
/** One free end on the plan; coordinates are model millimetres. */
export interface WallGapEnd {
  readonly wallId: string;
  readonly label: string;
  readonly end: "start" | "end";
  readonly at: { readonly x: number; readonly y: number };
  readonly fixed: { readonly x: number; readonly y: number };
}
/** A verified wall extension and the scope to review, or why one cannot be offered. Never writes. */
export type WallGapRepairPreview =
  | {
      readonly ok: true;
      readonly from: WallGapEnd;
      readonly target: WallGapEnd;
      readonly gap: Measure;
      readonly changedIds: readonly string[];
      readonly reviewIds: readonly string[];
      readonly outline: readonly { readonly x: number; readonly y: number }[];
      readonly command: Extract<EditCommand, { type: "move_line_end" }>;
    }
  | { readonly ok: false; readonly message: string };
export interface FittingFamily { readonly id: string; readonly name: string; readonly domain: string; readonly fittingTypes: readonly string[]; readonly shapes: readonly string[]; readonly description: string }
/** Read-only review of the eligible subset for a group assignment. */
export type GroupAssignmentReview =
  | {
      readonly ok: true;
      readonly total: number;
      readonly groupName: string;
      readonly unchanged: number;
      readonly unavailable: number;
      readonly locked: number;
      readonly command: Extract<EditCommand, { type: "assign_elements_to_group" }> | null;
    }
  | { readonly ok: false; readonly message: string };
export interface StarterType { readonly id: string; readonly definition: PartTypeDefinition }
export interface RegisteredSystemKind { readonly id: string; readonly label: string; readonly domain: string; readonly discipline: string; readonly lineCode: string | null }
/** A linked reference-model element involved in a coordination finding (read-only). */
export interface LinkedRef { readonly modelId: string; readonly globalId: string; readonly name: string; readonly ifcClass: string }
/** A coordination finding: the rule, the elements, where, and what to do. */
export interface Finding { readonly id: string; readonly rule: string; readonly subject?: string; readonly fix?: { readonly tool: string; readonly hint: string }; readonly severity: string; readonly elementIds: readonly string[]; readonly linked?: readonly LinkedRef[]; readonly severityFrom?: "error" | "warning" | "info"; readonly setBy?: readonly ("firm" | "project" | "session")[]; readonly at: { readonly level: string; readonly x_ft: number; readonly y_ft: number; readonly z_ft: number }; readonly message: string }
export interface BimElement { readonly id: string; readonly kind: string; readonly [field: string]: unknown }
export interface Level extends BimElement { readonly kind: "level"; readonly name: string; readonly elevationMm: number; readonly buildingStory?: boolean }
export interface ScriptReads { all?: boolean; levels?: boolean; kinds?: string[]; ids?: string[] | "selection"; partTypes?: string[]; fields?: string[]; rows?: string[]; calc?: string[]; footprint?: boolean; linked?: boolean; linkedRevisions?: string[]; pullRequests?: true | string; linkedPoints?: { xMm: number; yMm: number }[]; undo?: number | true }
export interface LinkedPointSample {
  xMm: number; yMm: number;
  status: "hit" | "ambiguous" | "no_hit" | "partial" | "unavailable";
  hits: { modelId: string; revision: string; globalId: string; ifcClass: string; zMm: number[] }[];
}
/** The library owns stored parameter shapes. Only quantity bounds also accept authoring measures. */
type StoredScriptParameter = ${jsonSchemaToTs(jsonSchemaOf(scriptParameterSchema))};
/** A declared parameter: a type (quantity, number, choice, boolean, text, part_type; text for words, never "string") and a label; choices are { value, label } objects. Values arrive as run(ctx, values): values.<name>; ctx has no params or parameters. */
export type ParameterDecl =
  | (Omit<Extract<StoredScriptParameter, { type: "quantity" }>, "default" | "min" | "max"> & { default?: Measure | number; min?: Measure | number; max?: Measure | number })
  | Exclude<StoredScriptParameter, { type: "quantity" }>;
export type ValuesOf<P> = { readonly [K in keyof P]: P[K] extends { type: "quantity" } ? Measure : P[K] extends { type: "number" } ? number : P[K] extends { type: "boolean" } ? boolean : string };
export interface ScriptDefinition { readonly manifest: unknown }
export interface LinkedWallSegment {
  readonly linkedModelId: string;
  readonly linkedModelLabel: string;
  readonly globalId: string;
  /** As the linked file names it; its IFC class when the file gives none. */
  readonly name: string;
  /** Its type's name in the linked file. */
  readonly typeName?: string;
  /** IsExternal as the linked file states it. Absent: not stated (not "interior"). */
  readonly isExternal?: boolean;
  /** ThermalTransmittance as the linked file states it, W/(m²·K). Absent: not stated, or in a unit the file does not declare as SI. */
  readonly uValueWPerM2K?: number;
  readonly start: { readonly x: number; readonly y: number };
  readonly end: { readonly x: number; readonly y: number };
  readonly thicknessMm: number;
  readonly baseMm: number;
  readonly topMm: number;
  readonly lengthMm: number;
  readonly unitDir: { readonly x: number; readonly y: number };
  readonly normalLeft: { readonly x: number; readonly y: number };
}
export type LinkedOpeningKind = "door" | "window" | "opening";
export interface LinkedOpening {
  /** Placement when distinct from the source model id, for matching this row to linked walls. */
  readonly linkedPlacementId?: string;
  readonly linkedModelId: string;
  readonly linkedModelLabel: string;
  readonly globalId: string;
  /** As the linked file names it; its IFC class when the file gives none. */
  readonly name: string;
  /** Its type's name in the linked file. */
  readonly typeName?: string;
  /** IsExternal as the linked file states it. Absent: not stated (not "interior"). */
  readonly isExternal?: boolean;
  /** ThermalTransmittance as the linked file states it, W/(m²·K). Absent: not stated, or in a unit the file does not declare as SI. */
  readonly uValueWPerM2K?: number;
  /** Solar heat gain coefficient as the linked file states it, 0 to 1. */
  readonly shgc?: number;
  /** GlobalId of the linked wall it sits in, when known. */
  readonly hostGlobalId?: string;
  /** "ifc": the file relates them. "geometry": the wall whose plan box holds the opening's centre; check it. */
  readonly hostSource?: "ifc" | "geometry";
  readonly openingKind: LinkedOpeningKind;
  readonly center: { readonly x: number; readonly y: number };
  readonly widthMm: number;
  readonly baseMm: number;
  readonly topMm: number;
  readonly box: readonly [number, number, number, number, number, number];
}
export interface LinkedSpace {
  /** Source of polygon, holes and areaM2. "mesh" (the room's body projected to plan), "profile", "boundary" and "outline" are the room's own outline. "hull" and "bounding_box" can enclose floor outside the room. A host may name another source. */
  readonly footprintSource: "mesh" | "profile" | "boundary" | "outline" | "hull" | "bounding_box" | (string & {});
  /** Placement when distinct from the source model id, for matching this row to linked walls. */
  readonly linkedPlacementId?: string;
  readonly linkedModelId: string;
  readonly linkedModelLabel: string;
  readonly globalId: string;
  /** The room's name (IfcSpace LongName, else Name); its IFC class when the file gives none. */
  readonly name: string;
  /** The room's number (IfcSpace Name). */
  readonly number?: string;
  /** The storey the linked file puts it on. */
  readonly storey?: string;
  /** Occupancy type and number of occupants as the linked file states them. */
  readonly occupancyType?: string;
  readonly occupants?: number;
  readonly isExternal?: boolean;
  readonly box: readonly [number, number, number, number, number, number];
  /** Counter-clockwise outer ring, model mm. */
  readonly polygon: readonly { readonly x: number; readonly y: number }[];
  /** Clockwise rings cut out of the polygon; areaM2 leaves them out. */
  readonly holes?: readonly (readonly { readonly x: number; readonly y: number }[])[];
  readonly baseMm: number;
  readonly topMm: number;
  readonly areaM2: number;
}
export interface LinkedModelElement {
  readonly linkedModelId: string;
  /** Stable placement identifier when it differs from the source model id. */
  readonly linkedPlacementId?: string;
  readonly linkedModelLabel: string;
  readonly globalId: string;
  readonly name: string;
  readonly ifcClass: string;
  readonly kind: string;
  readonly box: readonly [number, number, number, number, number, number];
  readonly hull?: readonly number[];
  /** Storey name in the linked file. */
  readonly storey?: string | null;
  /** What the linked file states, when the host read it: a room's number, the type's name, IsExternal, ThermalTransmittance in W/(m²·K), solar heat gain 0 to 1, the wall an opening sits in, a room's occupancy. */
  readonly number?: string;
  readonly typeName?: string;
  readonly isExternal?: boolean;
  readonly uValueWPerM2K?: number;
  readonly shgc?: number;
  readonly hostGlobalId?: string;
  readonly occupancyType?: string;
  readonly occupants?: number;
  /** A room's plan outline, flat [x0, y0, x1, y1, …] in model mm, the rings cut out of it and how the host got it. Prefer linkedSpaces, which checks and winds them. */
  readonly footprint?: readonly number[];
  readonly footprintHoles?: readonly (readonly number[])[];
  readonly footprintSource?: string;
}
export interface LinkedWallSnap {
  readonly host: { readonly kind: "linked_wall_face"; readonly linkedModelId: string; readonly globalId: string; readonly start: { x: number; y: number }; readonly end: { x: number; y: number }; readonly wallAxis?: { start: { x: number; y: number }; end: { x: number; y: number } }; readonly stationMm: number; readonly side: 1 | -1; readonly faceOffsetMm?: number };
  readonly wall: LinkedWallSegment;
  readonly pointOnFace: { readonly x: number; readonly y: number };
  readonly normal: { readonly x: number; readonly y: number };
  readonly rotationDeg: number;
  readonly distanceMm: number;
  readonly stationMm: number;
  readonly side: 1 | -1;
}
export interface LinkedWallsFilter { readonly cutZMm?: number; readonly levelId?: string; readonly elevationMm?: number; readonly toleranceMm?: number; readonly modelId?: string }
export interface LinkedOpeningsFilter { readonly levelId?: string; readonly elevationMm?: number; readonly toleranceMm?: number; readonly kind?: LinkedOpeningKind; readonly modelId?: string }
export interface LinkedSpacesFilter { readonly levelId?: string; readonly elevationMm?: number; readonly toleranceMm?: number; readonly modelId?: string }
export interface LinkedElementsFilter { readonly ifcClass?: string; readonly kind?: string; readonly levelId?: string; readonly elevationMm?: number; readonly toleranceMm?: number; readonly modelId?: string }
export interface LinkedWallSnapScriptOptions { readonly cutZMm?: number; readonly levelId?: string; readonly elevationMm?: number; readonly toleranceMm?: number; readonly maxDistanceMm?: number; readonly preferRoomSidePoint?: { readonly x: number; readonly y: number }; readonly modelId?: string }
/** These identities belong to every routed segment and fitting, in any discipline. */
type SliceElement<K extends string> =
  K extends Level["kind"] ? Level :
  K extends "run_segment" | "run_fitting" ? BimElement & { readonly kind: K; readonly systemId: string; readonly levelId: string } :
  BimElement & { readonly kind: K };
export interface SliceReader {
  get(id: string): BimElement;
  find(id: string): BimElement | undefined;
  /** Preserve the requested kind without closing the list of add-on kinds or guessing their fields. */
  ofKind<K extends string>(kind: K): SliceElement<K>[];
  levels(): Level[];
  /** With reads.ids set to "selection", read the attached IDs. Pass selection_context to pin the saved target. */
  selection(): BimElement[];
  partTypes(pattern?: string): BimElement[];
  /** A part definition the host's library supplied for this run (name its id in reads.partTypes); equipment.place sends it for you. */
  libraryPart(typeId: string): object | undefined;
  /** Compact summaries of linked IFC/architectural reference models attached to this run or referenced by the model. */
  linkedModels(): readonly LinkedModelSummary[];
  linkedPointSamples(): readonly LinkedPointSample[];
  /** Wall segments extracted from linked IFC/architectural models attached to this run. */
  linkedWalls(filter?: LinkedWallsFilter): readonly LinkedWallSegment[];
  /** Doors, windows, and openings extracted from linked IFC/architectural models attached to this run. */
  linkedOpenings(filter?: LinkedOpeningsFilter): readonly LinkedOpening[];
  /** Rooms/spaces extracted from linked IFC/architectural models attached to this run. */
  linkedSpaces(filter?: LinkedSpacesFilter): readonly LinkedSpace[];
  /** Raw linked elements filtered by IFC class, kind, level/elevation, or linked model id. */
  linkedElements(filter?: LinkedElementsFilter): readonly LinkedModelElement[];
  /** Snap a plan point (mm) to the nearest finish face of a linked wall, returning flush point, outward normal, and rotationDeg (+Y into room). */
  snapToLinkedWall(point: { readonly x: number; readonly y: number }, opts?: LinkedWallSnapScriptOptions): LinkedWallSnap | null;
  readonly revision: number;
}
export interface Slope { readonly rise: Measure; readonly per: Measure }
export interface RouteSelectionReview {
  readonly kind: "native_route_review";
  readonly revision: number;
  readonly system: { readonly id: string; readonly name: string; readonly kind: string; readonly domain: string; readonly discipline: string };
  readonly standing: "incomplete" | "continuous_selection";
  readonly members: readonly { readonly id: string; readonly kind: "run_segment" | "run_fitting"; readonly levelId: string; readonly size?: unknown; readonly axisLength?: Measure; readonly fitting?: string; readonly family?: string | null; readonly ports?: readonly unknown[]; readonly turnDegrees?: number | null }[];
  readonly components: readonly (readonly string[])[];
  readonly intentionalOpen: readonly { readonly elementId: string; readonly port: string }[];
  readonly unexpectedOpen: readonly { readonly elementId: string; readonly port: string }[];
  readonly expectedOpenNotFound: readonly { readonly elementId: string; readonly port: string }[];
  readonly outside: readonly { readonly here: { readonly elementId: string; readonly port: string }; readonly there: { readonly elementId: string; readonly port: string } }[];
  readonly excluded: readonly { readonly id: string; readonly reason: string }[];
  readonly issues: readonly { readonly code: string; readonly message: string; readonly elementIds: readonly string[] }[];
  readonly unassessed: readonly string[];
}
export interface RouteSpec {
  level: string; domain: Extract<EditCommand, { type: "route_run" }>["domain"]; size: RunSize; system: Extract<EditCommand, { type: "route_run" }>["system"];
  insulation?: Extract<EditCommand, { type: "route_run" }>["insulation"] | null;
  height?: Measure; points: { x: Measure; y: Measure; height?: Measure }[]; from?: RouteEnd; to?: RouteEnd;
  riseStyle?: "vertical" | "45" | "60" | "22.5"; turnAtStart?: boolean; capEnd?: boolean; zone?: string; /** Per slot { family, params? }, or the family id alone as shorthand for { family }. */ fittings?: { [slot in keyof NonNullable<Extract<EditCommand, { type: "route_run" }>["fittings"]>]?: NonNullable<Extract<EditCommand, { type: "route_run" }>["fittings"]>[slot] | string }; slope?: Slope; flow?: "with_points" | "against_points"; pumped?: boolean; id?: string;
}
export interface RouteHandle { readonly prefix: string; segment(n: number): string }
export interface RiserCollection {
  readonly elementIds: readonly string[]; readonly segmentIds: readonly string[]; readonly fittingIds: readonly string[];
  readonly takeoffIds: readonly string[]; readonly stubIds: readonly string[]; readonly connectedTakeoffIds: readonly string[];
  readonly position: { readonly x: number; readonly y: number } | null;
}
export interface MoveRiserSpec { readonly riser: string | RouteHandle; readonly to?: { readonly x: Measure; readonly y: Measure }; readonly by?: { readonly x: Measure; readonly y: Measure } }
export interface MovedRiser extends RiserCollection { readonly movedIds: readonly string[]; readonly delta: { readonly x: number; readonly y: number } }
export interface ChangeHeightSpec {
  /** The runs to raise or lower (run segment ids; fittings and parts may be named too). */
  readonly ids?: readonly string[];
  /** Also every run segment, run fitting and part read or made whose id starts with one of these. */
  readonly prefixes?: readonly string[];
  /** Positive raises, negative lowers: units.mm(-250). */
  readonly by: Measure;
}
export interface HeightChangeSet {
  /** What the one move_elements moved: the runs, their fittings and taps, and the parts joined only to them. */
  readonly elementIds: readonly string[]; readonly fittingIds: readonly string[]; readonly partIds: readonly string[];
  /** Plumb pieces joined to something that stays: they stretch or shrink at the end that meets the move. */
  readonly stretchIds: readonly string[]; readonly unmovableIds: readonly string[];
}
export interface ChangedHeight extends HeightChangeSet { readonly by: number }
export interface MoveStackSpec { readonly stack: string | RouteHandle; readonly to?: { readonly x: Measure; readonly y: Measure }; readonly by?: { readonly x: Measure; readonly y: Measure } }
export interface TrimExtendRunsOptions {
  readonly mode: "corner" | "single" | "multiple" | "axis";
  readonly primaryId: string;
  readonly targetIds?: readonly string[];
  readonly keepSide?: "auto" | "start" | "end";
  readonly end?: "start" | "end" | "top" | "bottom";
  readonly toHeight?: Measure;
  readonly by?: Measure;
  readonly toFitting?: string;
  readonly closeWith?: "auto" | "elbow" | "cap";
  /** \`axis\` with \`toHeight\` or \`by\`: cap the moved end when it is open. \`by: 0\` caps it where it is. */
  readonly cap?: boolean;
  readonly id?: string;
}
/** routes.capEnd: the open end of a straight piece to cap where it is (\`routes.atRunEnd(pieceId, "start" | "end" | "top" | "bottom")\`). */
export interface CapEndOptions { readonly at: RouteEnd; readonly id?: string }
export interface ResizeRunsOptions {
  readonly segments: readonly string[];
  readonly size: RunSize;
  /** One segment: only this stretch of it. An end on a tap moves just clear of it, the tap staying on the larger main. */
  readonly from?: Measure;
  readonly to?: Measure;
  /** Where a neighbour keeps its size. { family: "duct.transition.eccentric", params: { flat: "top" } } keeps that side flat and moves the resized pieces onto its shifted centreline. */
  readonly transition?: Extract<EditCommand, { type: "resize_stretch" }>["transition"];
  readonly slideHosted?: boolean;
  /** Swap the part at the end of the run for a type whose neck takes the new size, in the same edit (no transition). */
  readonly retypeEnd?: { readonly part: string; readonly type: string };
  readonly id?: string;
}
export interface SlopeRunOptions {
  /** Straight pieces of one run in drain order: the first meets the stack, drain or trunk. Plumb pieces between are passed over. */
  readonly segments: readonly string[];
  readonly slope: Slope;
  /** The first piece's low end. Absent: the way it slopes, else the end at a trunk or fixture, else its start. */
  readonly toward?: "start" | "end";
  /** downstream (default): the drainage end holds, the far end rises. upstream: the far end holds, the drainage end drops. */
  readonly keep?: "downstream" | "upstream";
}
export interface AlignElementsOptions {
  readonly referenceId: string;
  readonly elementIds: readonly string[];
  readonly axis?: "center" | "x" | "y" | "elevation";
}
export type TopSurface = "structure above" | "ceiling" | "roof";
export type WallTop = { level: string; offset?: Measure } | TopSurface | { to: TopSurface; elementId?: string; offset?: Measure };
export type WallBase = { offset: Measure } | "slab below" | { to: "slab below"; offset?: Measure };
export interface ChainSpec { classId?: string; level: string; points: readonly PlanPoint[]; closed?: boolean; typeId?: string; thickness?: Measure; height?: Measure; top?: WallTop; base?: WallBase; topLevel?: string; topOffset?: Measure; material?: string; values?: Record<string, string | number | boolean>; label?: string; id?: string }
export interface WallSpec { classId?: string; level: string; from: PlanPoint; to: PlanPoint; typeId?: string; thickness?: Measure; height?: Measure; top?: WallTop; base?: WallBase; topLevel?: string; topOffset?: Measure; material?: string; values?: Record<string, string | number | boolean>; label?: string; id?: string }
export type LockableCategory = string;
export interface AssemblyMissingLayer {
  /** 1-based position from the exterior face. */
  readonly layer: number;
  readonly materialId: string;
  readonly thicknessMm: number;
  readonly missing: "material" | "thermalConductivityWPerMK";
}
export interface AssemblyThermalSummary {
  readonly totalThicknessMm: number;
  /** False when a layer has no thermal conductivity: R and U are then null, never a partial sum. */
  readonly complete: boolean;
  readonly rSiM2KPerW: number | null;
  readonly rImperial: number | null;
  readonly uValueWPerM2K: number | null;
  readonly uValueImperial: number | null;
  readonly missingThermalMaterials: readonly string[];
  readonly missingLayers: readonly AssemblyMissingLayer[];
}
export interface ElementLayers {
  /** The layer set's id (\`project.…\` or an add-on's). */
  readonly layerSet: string;
  readonly name: string | null;
  readonly layers: readonly {
    readonly materialId: string;
    /** The material's name; null when this model doesn't have it. */
    readonly material: string | null;
    /** Its surface colour, \`#rrggbb\` (one an IFC import made has the file's), and opacity, 0 to 1. Null with \`material\`. */
    readonly color: string | null;
    readonly opacity: number | null;
    readonly thicknessMm: number;
    readonly function: string | null;
  }[];
  /** Which face of a wall its first layer is on, seen from its start to its end. Null: not set (the model finds it from the rooms). */
  readonly exteriorSide: "left" | "right" | null;
  readonly totalMm: number;
  /** The element's own thickness. Null: it states none (a type). */
  readonly thicknessMm: number | null;
  /** How far the layers may be from its thickness: 10 mm, or 2 % of it when that is more. */
  readonly toleranceMm: number | null;
  /** The layers add up to its thickness within \`toleranceMm\`. Null: it states no thickness. */
  readonly fits: boolean | null;
}
export interface AssemblyThermalInspection {
  readonly elementId: string;
  readonly kind: string;
  readonly name: string;
  readonly typeId?: string;
  readonly typeName?: string;
  readonly thicknessMm?: number;
  readonly materialId?: string;
  readonly material?: {
    readonly id: string;
    readonly name: string;
    readonly category?: string;
    readonly thermalConductivityWPerMK?: number;
    readonly densityKgPerM3?: number;
    readonly specificHeatJPerKgK?: number;
    readonly shgc?: number;
  };
  readonly materialLayerSetId?: string;
  /** R/U of the declared layer set from its layers (null R/U and missingLayers when a layer lacks a conductivity). */
  readonly layerSetThermal?: AssemblyThermalSummary;
  readonly boundaryCondition?: string;
  /** Authored on the element or its type; source "missing" when neither authors one (see effective). */
  readonly uValue: ParsedThermalValue;
  readonly rValue: ParsedThermalValue;
  readonly shgc: ParsedThermalValue;
  /** The U/R EnergyPlus gets for an opaque assembly: authored, layer set, material, or the default. */
  readonly effective?: {
    readonly source: "authored" | "layer_set" | "material" | "default";
    readonly constructionName: string;
    readonly uValueWPerM2K: number;
    readonly rSiM2KPerW: number;
    readonly heatCapacityJPerM2K: number;
    readonly warnings: readonly string[];
  };
  /** Everything that must be authored before the result is the assembly's own (empty only when nothing is missing). */
  readonly incompleteFields: readonly string[];
}
export interface ChainHandle { readonly prefix: string; element(n: number): string }
export type DoorOperation = "SINGLE_SWING_LEFT" | "SINGLE_SWING_RIGHT" | "DOUBLE_DOOR_SINGLE_SWING" | "DOUBLE_SWING_LEFT" | "DOUBLE_SWING_RIGHT" | "DOUBLE_DOOR_DOUBLE_SWING" | "SLIDING_TO_LEFT" | "SLIDING_TO_RIGHT" | "DOUBLE_DOOR_SLIDING" | "FOLDING_TO_LEFT" | "FOLDING_TO_RIGHT" | "DOUBLE_DOOR_FOLDING" | "REVOLVING" | "ROLLINGUP" | "SWING_FIXED_LEFT" | "SWING_FIXED_RIGHT" | "USERDEFINED" | "NOTDEFINED" | "single_left" | "single_right" | "double" | "double_swing" | "double_acting_left" | "double_acting_right" | "double_acting_pair" | "sliding_left" | "sliding_right" | "sliding_double" | "folding_left" | "folding_right" | "folding_double" | "bifold_left" | "bifold_right" | "bifold_double" | "overhead" | "rolling" | "revolving" | "swing_fixed_left" | "swing_fixed_right";
export type DoorSwing = "inward" | "outward" | "INWARD" | "OUTWARD";
export type DoorHanding = "LH" | "RH" | "LHR" | "RHR";
export type WindowPartitioning = "SINGLE_PANEL" | "DOUBLE_PANEL_VERTICAL" | "DOUBLE_PANEL_HORIZONTAL" | "TRIPLE_PANEL_VERTICAL" | "TRIPLE_PANEL_HORIZONTAL" | "TRIPLE_PANEL_BOTTOM" | "TRIPLE_PANEL_TOP" | "TRIPLE_PANEL_LEFT" | "TRIPLE_PANEL_RIGHT" | "USERDEFINED" | "NOTDEFINED" | "single" | "double_vertical" | "double_hung" | "double_horizontal" | "triple_vertical" | "triple_horizontal" | "triple_bottom" | "triple_top" | "triple_left" | "triple_right";
export interface FloorOpeningSpec { floor: string; center: PlanPoint; diameter?: Measure; width?: Measure; depth?: Measure }
export interface SlabEdgeSpec { id?: string; edge?: number; edges?: number; width: Measure; depth: Measure; profile?: "rectangular" | "tapered"; bottomWidth?: Measure }
export interface SlabEdgesRead { readonly slabId: string; readonly edges: readonly { readonly edge: number; readonly from: { readonly x: number; readonly y: number }; readonly to: { readonly x: number; readonly y: number }; readonly length: Measure }[]; readonly thickenings: readonly { readonly id: string; readonly profile: "rectangular" | "tapered"; readonly width: Measure; readonly depth: Measure; readonly bottomWidth?: Measure; readonly state: "bound" | "unresolved" | "invalid"; readonly reason?: string; readonly edges: readonly number[]; readonly volume: Measure }[]; readonly slabVolume: Measure; readonly thickeningVolume: Measure; readonly totalVolume: Measure }
export interface PlanAreaRead { readonly elementId: string; readonly kind: string; readonly outline: readonly { readonly x: number; readonly y: number }[]; readonly holes: readonly (readonly { readonly x: number; readonly y: number }[])[]; readonly grossArea: Measure; readonly holesArea: Measure; readonly netArea: Measure }
export interface OpeningSpec { wall: string; along: Measure; width?: Measure; height?: Measure; sill?: Measure; side?: 1 | -1; typeId?: string; mark?: string; material?: string; frameDepth?: Measure; external?: boolean; hole?: OpeningHoleReach; values?: Record<string, string | number | boolean>; id?: string }
export interface OpeningHoleReach { start?: Measure; end?: Measure; below?: Measure; above?: Measure }
export interface OpeningHole { readonly reach: { readonly start: number; readonly end: number; readonly below: number; readonly above: number }; readonly width: number; readonly height: number; readonly from: number; readonly to: number; readonly bottom: number; readonly top: number }
export interface CasedOpeningSpec extends OpeningSpec { width: Measure; height: Measure }
export interface WallOpeningSpec extends OpeningSpec { diameter?: Measure }
export interface GlazingDividers { readonly horizontal?: readonly number[]; readonly vertical?: readonly number[] }
export interface WideFlangeSpec { readonly name: string; readonly depth: Measure; readonly flangeWidth: Measure; readonly webThickness: Measure; readonly flangeThickness: Measure; readonly weight: Measure; readonly area?: Measure; readonly ix?: Measure; readonly sx?: Measure; readonly source: string }
export interface BeamBlockout { readonly along: Measure; readonly side: "left" | "right"; readonly length: Measure; readonly depth: Measure }
export interface DoorSpec extends OpeningSpec { operation?: DoorOperation; hinge?: "left" | "right"; swing?: DoorSwing; handing?: DoorHanding; fireRating?: string; pocket?: boolean; glazedLeaf?: boolean; glazingDividers?: GlazingDividers }
export interface SectionalDoorSpec extends OpeningSpec { newTypeId?: string; trackRadiusIn: 12 | 15; liftType: "standard" | "high_lift"; highLift?: Measure; sections?: number; operator?: "trolley" | "jackshaft"; operatorSide?: "left" | "right" }
export interface WindowSpec extends OpeningSpec { partitioning?: WindowPartitioning }
export type PassageSection = { readonly kind: "space_section"; readonly space: string; readonly from: PlanPoint; readonly to: PlanPoint } | { readonly kind: "door_opening"; readonly opening: string };
export interface PassageBottleneckSpec { readonly level: string; readonly sections: readonly PassageSection[] }
export type PassageSectionEvidence = { readonly sectionIndex: number; readonly kind: PassageSection["kind"]; readonly sourceId: string } & (
  { readonly status: "measured"; readonly modeledWidth: Measure; readonly hostId?: string } | { readonly status: "not_checked"; readonly reason: string });
export type PassageBottleneckEvidence = { readonly scope: "selected_modeled_widths_only"; readonly level: string; readonly sections: readonly PassageSectionEvidence[] } & (
  { readonly status: "measured"; readonly limitingWidth: Measure; readonly limitingSectionIndexes: readonly number[] } | { readonly status: "not_checked"; readonly reason: string });
export interface PlacedPart { readonly id: string; connector(connectorId: string): RouteEnd }
export type SystemLinePattern = "solid" | "dashed" | "dotted" | "dash_dot" | "dash_dot_dot" | "dash_dot_dot_dot" | "long_dash";
export type SystemLineWeight = "thin" | "medium" | "wide" | "heavy";
export interface CategoryOverrideSpec {
  visible?: boolean; halftone?: boolean;
  lineWeights?: { cut?: SystemLineWeight; projection?: SystemLineWeight };
  pattern?: SystemLinePattern; colour?: string; planSymbol?: boolean; maskBeneath?: boolean; transparency?: number;
  detailLevel?: "coarse" | "medium" | "fine";
  singleLineBelow?: Measure;
}
export interface CropBoxSpec {
  from?: PlanPoint; to?: PlanPoint;
  cropView?: boolean; showCropBox?: boolean;
  annotationCrop?: boolean; annotationCropOffsetMm?: number;
  depth?: Measure;
  levelLeftExtMm?: number; levelRightExtMm?: number;
  headExt?: Measure; tailExt?: Measure; splitGap?: boolean;
}
export interface PlanViewSpec {
  level: string; name: string; discipline?: string; scale?: number; cutHeight?: Measure;
  viewTop?: Measure; viewTopRef?: "associated_level" | "level_above" | "unlimited"; viewBottom?: Measure; viewDepth?: Measure;
  browserGroup?: string; sortOrder?: number; viewTemplate?: string;
  detailLevel?: "coarse" | "medium" | "fine";
  visualStyle?: "wireframe" | "hidden_line" | "shaded" | "shaded_edges" | "realistic";
  showLineCodes?: boolean;
  offsetStackedRuns?: boolean;
  stackedRunSpacingMm?: number;
  stackedRunCallout?: boolean;
  showReferenceDisciplines?: readonly string[];
  symbolScale?: number;
  hide?: string[];
  hideElements?: readonly string[];
  showClearanceLabels?: boolean;
  hideDeviceMarks?: boolean;
  /** Drafting categories hidden on this view. tags hides every tag, placed ones included (explicit_tags hides only the placed ones); enlarged-plan callouts stay until callouts is listed. */
  hideDrafting?: readonly ("detail_lines" | "hatching" | "masking" | "components" | "insulation" | "text" | "dimensions" | "tags" | "callouts" | "clouds" | "run_labels" | "run_insulation" | "part_marks" | "space_labels" | "explicit_tags" | "pipe_labels" | "room_labels")[];
  categoryOverrides?: Readonly<Record<string, CategoryOverrideSpec>>;
  crop?: { from: PlanPoint; to: PlanPoint };
  cropPolygon?: readonly PlanPoint[];
  id?: string;
}
export interface CeilingViewSpec extends PlanViewSpec {
  showFloorUnderlay?: boolean;
}
type ViewLinkDisplay = NonNullable<Extract<EditCommand, { type: "create_3d_view" }>["references"]>[string];
export interface ViewChanges {
  /** Replace grid bubble offsets in this plan by grid ID. Signed paper lengths up to 50 mm. Positive is right looking from start to end. Pass {} to reset. */
  gridHeadOffsets?: Readonly<Record<string, Measure>>;
  /** Replace only the named placements. A null entry restores the default display. */
  readonly references?: Readonly<Record<string, (Omit<ViewLinkDisplay, "hiddenElements"> & { readonly hiddenElements?: readonly string[] }) | null>>;
  viewTemplate?: string | null;
  discipline?: string | null; scale?: number; cutHeight?: Measure;
  viewTop?: Measure | null; viewTopRef?: "associated_level" | "level_above" | "unlimited" | null;
  browserGroup?: string | null; sortOrder?: number | null;
  viewBottom?: Measure | null; viewDepth?: Measure; showFloorUnderlay?: boolean;
  /** Floor plans: the site aerial under the linework, printed on sheets. true: 60% colour; { opacityPct 10–100, halftone }; false/null: off. */
  siteImagery?: boolean | { opacityPct?: number; halftone?: boolean } | null;
  detailLevel?: "coarse" | "medium" | "fine";
  visualStyle?: "wireframe" | "hidden_line" | "shaded" | "shaded_edges" | "realistic";
  showLineCodes?: boolean;
  offsetStackedRuns?: boolean;
  stackedRunSpacingMm?: number;
  stackedRunCallout?: boolean;
  showReferenceDisciplines?: readonly string[];
  symbolScale?: number;
  hide?: string[];
  hideElements?: readonly string[];
  showClearanceLabels?: boolean;
  hideDeviceMarks?: boolean;
  /** Drafting categories hidden on this view. tags hides every tag, placed ones included (explicit_tags hides only the placed ones); enlarged-plan callouts stay until callouts is listed. */
  hideDrafting?: readonly ("detail_lines" | "hatching" | "masking" | "components" | "insulation" | "text" | "dimensions" | "tags" | "callouts" | "clouds" | "run_labels" | "run_insulation" | "part_marks" | "space_labels" | "explicit_tags" | "pipe_labels" | "room_labels")[];
  /** Replaces the view's category override map; pass {} to clear all overrides. */
  categoryOverrides?: Readonly<Record<string, CategoryOverrideSpec>>;
  cropPolygon?: readonly PlanPoint[] | null;
  diagramHints?: DiagramHints;
  /** Saved 3D views: true freezes the camera, projection and crop box so the view takes notes, tags and dimensions; false unlocks it. */
  locked?: boolean;
}
export interface SheetSummary {
  readonly id: string;
  readonly number: string;
  readonly title: string;
  readonly discipline: string | null;
  readonly group: string | null;
  readonly sortOrder: number | null;
  /** The title block the sheet prints with: a library or custom title block's name, else the built-in id. */
  readonly titleBlock: string | null;
  readonly titleBlockSource: "library" | "built_in";
  readonly titleBlockRow: { readonly id: string; readonly revision: number } | null;
  readonly paperMm: { readonly x: number; readonly y: number };
  readonly fields: Readonly<Record<string, string>>;
  readonly viewportCount: number;
}
export interface SetDiagramSpec {
  readonly hints?: DiagramHints;
  readonly name?: string;
  readonly discipline?: string | null;
  readonly browserGroup?: string | null;
  readonly sortOrder?: number | null;
}
export interface SetDiagramResult {
  readonly viewId: string;
  readonly name: string;
  readonly kind: string;
  readonly hints: DiagramHints;
}
export type ViewTemplateLockKey = "view_range" | "category_overrides" | "detail_level" | "visual_style" | "discipline" | "annotations" | "pack_props";
export interface DetachViewTemplateOptions {
  /** When true, discard the bound template's locked settings and revert to the view's prior local values instead of baking them in. */
  readonly reset?: boolean;
}
export interface ViewTemplateSpec {
  id?: string; name: string; description?: string;
  viewTypes?: readonly ("floor_plan" | "ceiling_plan" | "section" | "elevation" | "three_d" | "detail" | "schedule" | "profile")[];
  locks: readonly ViewTemplateLockKey[];
  discipline?: string; browserGroup?: string; scale?: number; cutHeight?: Measure;
  viewTop?: Measure; viewTopRef?: "associated_level" | "level_above" | "unlimited";
  viewBottom?: Measure; viewDepth?: Measure; showFloorUnderlay?: boolean;
  detailLevel?: "coarse" | "medium" | "fine";
  visualStyle?: "wireframe" | "hidden_line" | "shaded" | "shaded_edges" | "realistic";
  showHiddenLines?: boolean; hiddenLineCategories?: readonly string[];
  cutPattern?: "cross" | "solid" | "hatch";
  lineWeights?: Readonly<Record<string, { readonly cut?: SystemLineWeight; readonly projection?: SystemLineWeight }>>;
  showLineCodes?: boolean; offsetStackedRuns?: boolean; stackedRunSpacingMm?: number; stackedRunCallout?: boolean;
  showReferenceDisciplines?: readonly string[]; symbolScale?: number;
  hide?: string[]; showClearanceLabels?: boolean; hideDeviceMarks?: boolean;
  /** Drafting categories this template hides. Applied when category_overrides is locked. */
  hideDrafting?: readonly ("detail_lines" | "hatching" | "masking" | "components" | "insulation" | "text" | "dimensions" | "tags" | "callouts" | "clouds" | "run_labels" | "run_insulation" | "part_marks" | "space_labels" | "explicit_tags" | "pipe_labels" | "room_labels")[];
  categoryOverrides?: Readonly<Record<string, CategoryOverrideSpec>>;
  packProps?: Readonly<Record<string, unknown>>;
  sourceLibraryId?: string;
}
export interface VerticalViewSpec {
  name: string; from: PlanPoint; to: PlanPoint; direction?: 1 | -1; depth?: Measure;
  /** Section frame, lengths: x along the cut from the from point (0 there), y elevation above project zero. */
  crop?: { from: PlanPoint; to: PlanPoint };
  headExt?: Measure; tailExt?: Measure; splitGap?: boolean;
  levelLeftExtMm?: number; levelRightExtMm?: number;
  showInDisciplines?: readonly string[];
  level?: string; discipline?: string; scale?: number; hide?: string[]; id?: string;
}
export interface EnlargedPlanSpec { parent: string; name: string; from?: PlanPoint; to?: PlanPoint; polygon?: readonly PlanPoint[]; showLabel?: boolean; scale?: number; label?: string; head?: PlanPoint; discipline?: string; cutHeight?: Measure; id?: string; calloutId?: string }
export interface CalloutRefSpec { view: string; target: string; from?: PlanPoint; to?: PlanPoint; polygon?: readonly PlanPoint[]; showLabel?: boolean; head?: PlanPoint; label?: string; id?: string }
export interface SurfaceContactsSpec {
  readonly min: Point3Spec;
  readonly max: Point3Spec;
  readonly triangles: readonly (readonly Point3Spec[])[];
}
export interface SurfaceContactsResult {
  readonly checked: number;
  readonly contacts: readonly {
    readonly triangleIndex: number;
    readonly kind: "interior" | "boundary";
    readonly pointMm: { readonly x: number; readonly y: number; readonly z: number };
  }[];
}
export interface Point3Spec { readonly x: Measure; readonly y: Measure; readonly z: Measure }
/** A point in the model: east, north and height. */
export interface ModelPoint3 { readonly x: Measure; readonly y: Measure; readonly z: Measure }
/** A named place on an element's body: its middle, the middle of its top, or the middle of its underside. */
export type BodySpot = "center" | "top" | "bottom";
/** A place in the model for a locked 3D view's note, tag or dimension: a free point, or a point on an element (at absent: the middle of its body), which follows the element. */
export type Model3dTarget = ModelPoint3 | { readonly element: string; readonly at?: ModelPoint3 | BodySpot };
/** A dimension on a locked, orthographic saved 3D view; it prints the true distance in the model. Give from and to, or along (one edge of an element's body). offset: paper distance of the dimension line, default 8 mm. */
export interface Dimension3dSpec {
  view: string; from?: Model3dTarget; to?: Model3dTarget;
  along?: { element: string; edge: "length" | "width" | "height" };
  axis?: "x" | "y" | "z"; offset?: Measure; id?: string;
}
export type LookFrom3d = "south_west" | "south_east" | "north_west" | "north_east" | "south" | "north" | "east" | "west" | "top";
export interface Camera3dSpec {
  lookFrom?: LookFrom3d; eye?: Point3Spec; target?: Point3Spec; up?: { x: number; y: number; z: number };
  fovDeg?: number; orthoHeight?: Measure; projection?: "perspective" | "orthographic";
}
export interface View3dSpec extends Camera3dSpec {
  name: string; fitElements?: readonly string[]; fitRegion?: { min: Point3Spec; max: Point3Spec };
  cropBox?: { center: Point3Spec; halfSize: Point3Spec; rotationDeg?: number };
  cropView?: boolean; showCropBox?: boolean; id?: string;
}
export type LuminaireEmergencyMode = "none" | "battery_pack" | "generator_circuit" | "inverter";
export type LuminaireEmergencyRole = "luminaire" | "emergency_heads" | "exit_sign";
export type PhotometricOverlayMode = "off" | "normal" | "egress" | "site";
export interface ExteriorPhotometricsSpec {
  readonly gridSpacing?: Measure | number; readonly propertyLineSpacing?: Measure | number;
  readonly maxPropertyLineFc?: number; readonly targetAvgFc?: number; readonly targetMinFc?: number;
  readonly maxToMinRatio?: number; readonly includeBuildingShadows?: boolean;
}
export type PhotometricsCalculationMode = "simplified" | "detailed" | "surfaces";
export type RadiosityMethod = "patch_radiosity" | "cavity";
export type DaylightSkyModel = "cie_overcast" | "cie_clear" | "cie_intermediate";
export interface DaylightSpec {
  enabled?: boolean; skyModel?: DaylightSkyModel; outdoorHorizontalFc?: number;
  sunAzimuthDeg?: number; sunElevationDeg?: number; directSunNormalFc?: number; includeElectric?: boolean;
}
export type FireAlarmCircuitTypeId = "SLC" | "NAC" | "IDC";
export interface FireAlarmCircuitSpec {
  readonly type: FireAlarmCircuitTypeId; readonly panel: string; readonly devices?: readonly string[]; readonly name?: string;
}
export type DemandProfileData = { readonly id: string; readonly inventoryOnly?: boolean } & Readonly<Record<string, unknown>>;
export interface DemandProfileSaveSpec {
  readonly profile: DemandProfileData; readonly edition: string; readonly description?: string;
  readonly facts?: Readonly<Record<string, number>>;
}
export interface NodeDemandProfileSpec {
  readonly profile: string | null; readonly reason?: string; readonly facts?: Readonly<Record<string, number>> | null;
}
export interface DemandProfileItem {
  readonly id: string; readonly revision: number; readonly contentHash?: string; readonly key: string;
  readonly name: string; readonly description?: string; readonly trade: string; readonly edition?: string;
  readonly profile: Readonly<Record<string, unknown>>; readonly facts?: Readonly<Record<string, number>>;
}
export interface SchoolLightingMinimum {
  readonly areaFt2: number;
  readonly vaPerFt2: number;
  readonly minimumVa: number;
  readonly continuousIncluded: boolean;
  readonly citation: string;
  readonly verified: boolean;
}
export interface LuminaireSourceEvidenceSpec {
  /** Exact placed native lighting fixture IDs, at most eight. */
  readonly fixtureIds: readonly string[];
  /** Optionally require the same saved model or working copy. */
  readonly expectedModelId?: string;
  /** A known saved revision. Refuses instead of silently reporting from another revision. */
  readonly expectedRevision?: number;
}

export interface LuminaireIesSpec {
  profile?: string; iesText?: string; saveAsProfile?: string;
  emergencyMode?: LuminaireEmergencyMode; emergencyLumens?: number; emergencyBallastFactor?: number;
  emergencyRuntimeMin?: number; emergencyEndFactor?: number;
  egressFixture?: boolean; emergencyRole?: LuminaireEmergencyRole; lld?: number; ldd?: number; llf?: number; tiltDeg?: number;
}
export interface PhotometricsRunSpec {
  level?: string; spaceIds?: readonly string[]; gridSpacing?: Measure | number; workplaneHeight?: Measure | number;
  calculationMode?: PhotometricsCalculationMode; useMaterialReflectances?: boolean;
  includeFurnitureOcclusion?: boolean; includeTaskSurfaces?: boolean;
  interReflectance?: boolean; radiosityMethod?: RadiosityMethod; daylight?: DaylightSpec;
  reflectances?: { ceiling?: number; wall?: number; floor?: number };
}
export interface DaylightAnalysisSpec extends Omit<PhotometricsRunSpec, "daylight"> {
  skyModel?: DaylightSkyModel; outdoorHorizontalFc?: number; sunAzimuthDeg?: number;
  sunElevationDeg?: number; directSunNormalFc?: number; includeElectric?: boolean;
}
export interface RadianceExportSpec {
  skyModel?: DaylightSkyModel; sunAzimuthDeg?: number; sunElevationDeg?: number;
  includeLuminaires?: boolean; gridSpacing?: Measure | number; workplaneHeight?: Measure | number;
}
export interface EgressLightingCheckSpec {
  level?: string; gridSpacing?: Measure | number; workplaneHeight?: Measure | number;
  calculationMode?: PhotometricsCalculationMode; includeFurnitureOcclusion?: boolean;
  interReflectance?: boolean; battery90MinDerate?: number;
  egressPaths?: readonly { id: string; name: string; levelId?: string; levelName?: string; outline?: readonly { x: Measure | number; y: Measure | number }[]; polyline?: readonly { x: Measure | number; y: Measure | number }[]; widthFt?: number }[];
  explicitOnly?: boolean;
  /** "designated" reads Yes flags on doors. Include "opening" in reads.kinds. */
  exitDoors?: "designated" | readonly string[];
}
export interface PhotometricOverlaySpec {
  mode: PhotometricOverlayMode; showContours?: boolean; showGridValues?: boolean; showFailingHighlights?: boolean;
  gridSpacing?: Measure | number; workplaneHeight?: Measure | number; contourLevels?: readonly number[];
}
export type SymbolPrimitive = NonNullable<PartTypeDefinition["symbol"]>[number];
/** A solid of a part type's simple geometry, as parts.pieceAlong makes one. */
export type PiecePrimitive = PartTypeDefinition["geometry"][number];
export type PlanSymbolPrimitive = Exclude<SymbolPrimitive, { kind: "rect" | "polyline" }> | Extract<SymbolPrimitive, { kind: "rect" }> | (Omit<Extract<SymbolPrimitive, { kind: "rect" }>, "center" | "size"> & { readonly min: readonly [number, number]; readonly max: readonly [number, number]; readonly center?: undefined; readonly size?: undefined }) | (Omit<Extract<SymbolPrimitive, { kind: "polyline" }>, "closed"> & { readonly closed?: boolean });
export type CeilingGridSpec =
  | { readonly preset: "2x4" | "2x2"; readonly origin?: PlanPoint; readonly rotationDeg?: number }
  | { readonly preset?: undefined; readonly spacingX: Measure; readonly spacingY: Measure; readonly origin?: PlanPoint; readonly rotationDeg?: number };
export type CopyLinkTarget = string | { readonly id: string };
export interface CopyTargetSpec {
  readonly level: string; readonly token?: string; readonly idMap?: Readonly<Record<string, string>>;
  /** Outside links to rejoin on this level: source-level element id → the element already here whose same-named connector takes the copy's port. Refused in words when not coincident, facing another way or incompatible. */
  readonly linkTo?: Readonly<Record<string, CopyLinkTarget>>;
  /** Set this floor's copy higher (+) or lower (−) than the source: mm or a length. Its runs, fittings, taps and parts move together as routes.changeHeight moves them; a copied plumb piece joined to something that stays (a riser rejoined to this floor's air handler) stretches. Ceilings keep their height. */
  readonly dzMm?: number | Measure;
}
export interface CopyToLevelsSpec {
  readonly ids?: readonly string[]; readonly prefixes?: readonly string[]; readonly levels: readonly (string | CopyTargetSpec)[];
  readonly fromToken?: string; readonly marks?: "clear" | "renumber";
  /** "coincident": join each open copied port to the one compatible, unjoined part connector at the same place on its level. Include "part" in reads.kinds. */
  readonly rejoin?: "coincident";
}
export interface CopyOpenEnd { readonly copyId: string; readonly port: string; readonly sourceId: string; readonly wasLinkedTo: { readonly elementId: string; readonly port: string }; readonly note?: string }
export interface CopyRejoined {
  readonly copyId: string; readonly port: string; readonly sourceId: string; readonly wasLinkedTo: { readonly elementId: string; readonly port: string };
  readonly to: { readonly elementId: string; readonly port: string }; readonly by: "linkTo" | "coincident";
}
export interface CopyDetached { readonly copyId: string; readonly field: "host" | "planeId" | "spaceId" | "supportedRunId"; readonly was: string }
export interface LevelCopyResult {
  readonly level: string; readonly levelName: string; readonly ids: Readonly<Record<string, string>>;
  readonly openEnds: readonly CopyOpenEnd[]; readonly rejoined: readonly CopyRejoined[]; readonly detached: readonly CopyDetached[];
  /** mm higher (+) or lower (−) than the source (0 without dzMm); plumb pieces that stretched to reach it. */
  readonly dzMm: number; readonly stretched: readonly string[];
}
export interface CopyToLevelsResult {
  readonly sourceLevel: string; readonly sourceLevelName: string; readonly copies: readonly LevelCopyResult[];
  readonly copied: number; readonly openEnds: number; readonly rejoined: number;
}
/** A linked wall, door or window, or room as ctx.model.linkedWalls(), linkedOpenings() and linkedSpaces() return them (model mm). Only these fields are read. */
export interface ThermalShellWallInput { readonly linkedModelId?: string; readonly globalId: string; readonly start: { readonly x: number; readonly y: number }; readonly end: { readonly x: number; readonly y: number }; readonly thicknessMm: number; readonly baseMm: number; readonly topMm: number }
export interface ThermalShellOpeningInput { readonly linkedModelId?: string; readonly linkedPlacementId?: string; readonly globalId: string; readonly openingKind: "door" | "window" | "opening"; readonly center: { readonly x: number; readonly y: number }; readonly widthMm: number; readonly baseMm: number; readonly topMm: number }
/** A linked room: its footprint (polygon, else box: minX, minY, minZ, maxX, maxY, maxZ), or a point at inside it. Without number, a room number is read from name ("101 Classroom", "Classroom 101"). */
export interface ThermalShellSpaceInput { readonly linkedModelId?: string; readonly linkedPlacementId?: string; readonly globalId: string; readonly name?: string; readonly number?: string; readonly polygon?: readonly { readonly x: number; readonly y: number }[]; readonly holes?: readonly (readonly { readonly x: number; readonly y: number }[])[]; readonly footprintSource?: string; readonly box?: readonly number[]; readonly at?: { readonly x: number; readonly y: number }; readonly areaM2?: number }
export interface ThermalShellLinkedInput { readonly linkedModelId?: string; readonly walls: readonly ThermalShellWallInput[]; readonly openings?: readonly ThermalShellOpeningInput[]; readonly spaces?: readonly ThermalShellSpaceInput[] }
export interface ThermalShellFromLinkSpec {
  /** The level to draw on (id or name): linked walls standing on its floor are used. */
  readonly level: string;
  /** Which linked model, when more than one has walls here (an id from ctx.model.linkedModels()). */
  readonly linkedModelId?: string;
  /** Linked geometry as data, for a run that can't read the link. Absent: read from the link. */
  readonly linked?: ThermalShellLinkedInput;
  /** Stand-in wall height. Default: up to the next level; with none above, the usual height of the linked walls. */
  readonly height?: Measure;
  /** Defaults: walls under 75 mm thick or rising under 2 m are left out; an end moves up to 450 mm (plus half the wall it meets) to close a corner; side-by-side walls up to 75 mm apart are layers of one wall; walls within 2 degrees of the axes are squared up. */
  readonly minWallThickness?: Measure; readonly minWallHeight?: Measure; readonly endSnap?: Measure; readonly layerGap?: Measure; readonly axisSnapDeg?: number;
  /** "exterior" (default): doors and windows in walls that face outside. "all", or "none". */
  readonly openings?: "exterior" | "all" | "none";
  /** A point inside each enclosed open-air court: its walls count as outside walls and it gets no room, floor or roof. */
  readonly outdoors?: readonly PlanPoint[];
  /** false: no spaces. Default: one per linked room whose walls close. */
  readonly spaces?: boolean;
  /** false: no floor. Default: 150 mm under each block. */
  readonly floor?: boolean | { readonly thickness?: Measure; readonly typeId?: string };
  /** false: no roof. "auto" (default): a roof unless a building storey is above. true or { … }: a roof either way. */
  readonly roof?: boolean | "auto" | { readonly thickness?: Measure; readonly typeId?: string };
  readonly types?: { readonly exteriorWall?: string; readonly interiorWall?: string; readonly window?: string; readonly door?: string };
  /** Id prefix: <id>-w1, <id>-o1, <id>-s1, <id>-floor-1, <id>-roof-1. */
  readonly id?: string;
}
export interface ThermalShellDrop { readonly globalId: string; readonly reason: string; readonly why: string }
export interface ThermalShellSummary {
  readonly level: string; readonly linkedModelId: string | null; readonly heightMm: number;
  readonly linked: { readonly walls: number; readonly openings: number; readonly spaces: number };
  readonly made: { readonly walls: number; readonly exteriorWalls: number; readonly openings: number; readonly spaces: number; readonly floors: number; readonly roofs: number };
  /** Left out, counted by reason. */
  readonly dropped: { readonly walls: Readonly<Record<string, number>>; readonly openings: Readonly<Record<string, number>> };
  readonly mergedWalls: number; readonly snappedEnds: number; readonly openEnds: number; readonly notClosed: number; readonly shared: number; readonly unassignedRooms: number;
  readonly floorAreaM2: number; readonly spaceAreaM2: number;
  /** What to check before relying on loads from this shell. */
  readonly review: readonly string[];
}
export interface ThermalShellResult {
  /** Counts that fit a report (reports are capped at 16 KB a run); the lists hold the ids. */
  readonly summary: ThermalShellSummary;
  readonly walls: ReadonlyArray<{ readonly id: string; readonly exposure: "exterior" | "interior" | "mixed" | "free"; readonly lengthMm: number; readonly thicknessMm: number; readonly sources: readonly string[] }>;
  readonly openings: ReadonlyArray<{ readonly id: string; readonly wall: string; readonly kind: "door" | "window"; readonly exterior: boolean; readonly source: string }>;
  readonly spaces: ReadonlyArray<{ readonly id: string; readonly source: string; readonly name: string; readonly number: string; readonly areaM2: number; readonly areaRatio: number | null }>;
  readonly floors: readonly string[]; readonly roofs: readonly string[];
  readonly dropped: { readonly walls: readonly ThermalShellDrop[]; readonly openings: readonly ThermalShellDrop[] };
  readonly merged: ReadonlyArray<{ readonly wall: string; readonly sources: readonly string[]; readonly how: string }>;
  /** Wall ends moved to meet another wall: longer is positive. */
  readonly snapped: ReadonlyArray<{ readonly wall: string; readonly end: "start" | "end"; readonly to: string; readonly moveMm: number; readonly join: "corner" | "tee" }>;
  /** Wall ends that meet nothing: where rooms may be open. */
  readonly openEnds: ReadonlyArray<{ readonly wall: string; readonly end: "start" | "end"; readonly at: { readonly x: number; readonly y: number }; readonly nearestMm: number | null }>;
  /** Linked rooms no space was made for, each with why. */
  readonly notClosed: ReadonlyArray<{ readonly source: string; readonly name: string; readonly at: { readonly x: number; readonly y: number } | null; readonly why: string }>;
  /** Linked rooms in a closed room another linked room took: a wall between them was left out. */
  readonly shared: ReadonlyArray<{ readonly source: string; readonly name: string; readonly space: string; readonly with: string }>;
  /** Linked rooms a space already covers. */
  readonly existing: ReadonlyArray<{ readonly source: string; readonly name: string; readonly space: string }>;
  /** Closed rooms no linked room is in: a shaft, or a court to name in outdoors. */
  readonly unassignedRooms: ReadonlyArray<{ readonly at: { readonly x: number; readonly y: number }; readonly areaM2: number }>;
}
export interface SiteLocationSpec {
  readonly latitudeDeg: number; readonly longitudeDeg: number; readonly elevation?: Measure;
  readonly timeZoneOffsetHours?: number; readonly label?: string;
}
export interface SiteClimateRef {
  readonly climateZone?: string; readonly weatherAssetRef?: string; readonly stationId?: string;
  readonly stationName?: string; readonly source?: string;
}
export interface SiteDesignConditionSpec {
  readonly id: string; readonly label: string; readonly season: "summer" | "winter" | (string & {});
  readonly basis?: "cooling_dry_bulb" | "peak_enthalpy" | "peak_dew_point" | "peak_wet_bulb" | "heating_dry_bulb" | "custom" | (string & {});
  readonly dryBulb: Measure | number; readonly wetBulb?: Measure | number; readonly dailyRange?: Measure | number;
  readonly dewPoint?: Measure | number; readonly enthalpy?: Measure | number; readonly enthalpyBtuLb?: number;
  readonly month?: number; readonly day?: number; readonly windSpeed?: Measure | number;
  readonly windDirectionDeg?: number; readonly skyClearness?: number;
}
export interface SetSiteLocationSpec {
  readonly location?: SiteLocationSpec | null; readonly climate?: SiteClimateRef | null;
  readonly designConditions?: readonly SiteDesignConditionSpec[] | null;
}
export interface SiteLocationReport {
  readonly trueNorthDeg: number; readonly planNorthLabel: string; readonly isRotatedFromTrueNorth: boolean;
  readonly elevationMm: number; readonly barometricPressurePa: number;
  readonly location?: { readonly latitudeDeg: number; readonly longitudeDeg: number; readonly elevationMm?: number; readonly timeZoneOffsetHours?: number; readonly label?: string };
  readonly climate?: SiteClimateRef;
  readonly designConditions: readonly { readonly id: string; readonly label: string; readonly season: "summer" | "winter" | (string & {}); readonly dryBulbC: number; readonly wetBulbC?: number; readonly dailyRangeC?: number; readonly month?: number; readonly day?: number; readonly windSpeedMPerS?: number; readonly windDirectionDeg?: number; readonly skyClearness?: number }[];
}
/** Wall-face placement. A type's wall_recess_offset shifts its pocket vertically, leaving the placement height unchanged. */
export interface WallMountSpec { readonly wall: string; readonly along?: Measure; readonly side?: 1 | -1; readonly toward?: PlanPoint; readonly offset?: Measure }
export interface CalloutBoundarySpec { readonly from?: PlanPoint; readonly to?: PlanPoint; readonly polygon?: readonly PlanPoint[]; readonly head?: PlanPoint; readonly showLabel?: boolean; readonly syncViewCrop?: boolean }
export type TextStyleRole = "part_mark" | "link_label" | "tag" | "dimension" | "note" | "space_label";
export interface CircuitGraphicsSettingsSpec {
  readonly style?: "arcs" | "orthogonal" | "numbers" | "off";
  readonly showCircuits?: boolean; readonly homeRuns?: boolean; readonly switchLegs?: boolean;
  readonly switchLegLabels?: boolean; readonly allCopies?: boolean;
  readonly hashMarks?: "off" | "hots_neutral" | "hots_neutral_ground";
  readonly hashMarksOn?: "home_runs" | "home_runs_and_switch_legs" | "all_runs";
  readonly typLabelsOnce?: boolean;
}
export interface HomeRunSpec {
  readonly member?: string;
  readonly tipOffset?: { readonly x: Measure; readonly y: Measure };
  readonly bendOffset?: { readonly x: Measure; readonly y: Measure };
  readonly labelOffset?: { readonly x: Measure; readonly y: Measure };
}
export type DiagramHints = NonNullable<NonNullable<NonNullable<Extract<EditCommand, { type: "create_view" }>["props"]>["diagram"]>["hints"]>;
export interface DiagramPaginationHints {
  readonly compact?: boolean;
  readonly maxWidthMm?: number;
  readonly sheetIndex?: number;
  readonly sheetCount?: number;
  readonly sheetNumbers?: readonly string[];
}
export interface DetailAssemblyFilterSpec {
  readonly discipline?: string;
  readonly category?: string;
  readonly search?: string;
}
export interface DetailAssemblySummary {
  readonly id: string;
  readonly name: string;
  readonly discipline: string;
  readonly category: string;
  readonly widthMm: number;
  readonly heightMm: number;
  readonly defaultScale?: number;
  readonly standardRef?: string;
}
export interface PlaceDetailAssemblyOptions {
  readonly origin?: { readonly x: Measure | number; readonly y: Measure | number };
  readonly scale?: number;
  readonly rotationDeg?: number;
  readonly idPrefix?: string;
  readonly detailGroup?: string;
  /** Records which library item and revision this drawing was copied from (detail views only; scale 1, no rotation). */
  readonly source?: DetailSourceInput;
}
/** Which library item and revision a placed detail was copied from. */
export interface DetailSourceInput {
  readonly itemId: string;
  /** e.g. firm:local, project:7301. */
  readonly scope: string;
  readonly scopeName?: string;
  readonly revision: number;
  /** sha256:<hex> content hash of the library item at that revision. */
  readonly contentHash: string;
}
export interface PlacedDetailState {
  readonly state: "none" | "unchanged" | "modified";
  readonly source?: DetailSourceInput & { readonly placedDigest: string };
}
export interface DetailAssemblyDef {
  readonly id: string;
  readonly name: string;
  readonly discipline: string;
  readonly category: string;
  readonly description?: string;
  readonly standardRef?: string;
  readonly defaultScale?: number;
  readonly widthMm: number;
  readonly heightMm: number;
  readonly items: readonly Readonly<Record<string, unknown>>[];
}
export interface CaptureDetailOptions {
  readonly id: string;
  readonly name: string;
  readonly discipline: string;
  readonly category: string;
  readonly description?: string;
  readonly standardRef?: string;
  readonly defaultScale?: number;
  readonly itemIds?: readonly string[];
}
export interface CapturedDetailAssembly {
  readonly ok: boolean;
  readonly definition?: DetailAssemblyDef;
  readonly itemCount?: number;
  readonly notices?: readonly string[];
  readonly message?: string;
  readonly unsupported?: readonly { readonly itemId: string; readonly shape: string; readonly message: string }[];
}
export interface DetailAssemblyPreviewResult {
  readonly svg: string;
  readonly widthMm: number;
  readonly heightMm: number;
}
export type SheetContentEntryKind = "spec_sheet" | "standard_legend" | "detail_assembly";
export interface SheetContentLibraryFilter {
  readonly kind?: SheetContentEntryKind;
  readonly discipline?: string;
  readonly search?: string;
}
export interface SheetContentLibrarySummary {
  readonly kind: SheetContentEntryKind;
  readonly id: string;
  readonly name: string;
  readonly discipline: string;
  readonly subtitle: string;
  readonly assemblyId?: string;
}
export interface FloorFinishCoverageSpec {
  readonly target: { readonly roomId: string } | {
    readonly zone: { readonly levelId: string; readonly outline: readonly PlanPoint[]; readonly offset?: Measure };
  };
  readonly finishIds: readonly string[];
  readonly exclusions?: readonly (readonly PlanPoint[])[];
  readonly tolerance?: Measure;
}
export interface FloorFinishConfirmation {
  readonly confirmed: true;
  readonly phaseId: string;
  readonly target: FloorFinishCoverageSpec["target"];
  readonly finishIds: readonly string[];
  readonly confirmedExclusions?: readonly (readonly PlanPoint[])[];
}
export type FloorFinishCoverage =
  | { readonly status: "not_verified"; readonly reason: string }
  | {
      readonly status: "pass" | "fail";
      readonly levelId: string;
      readonly offset: Measure;
      readonly finishIds: readonly string[];
      readonly tolerance: Measure;
      readonly expectedArea: Measure;
      readonly coveredArea: Measure;
      readonly uncoveredArea: Measure;
      readonly regions: readonly { readonly outline: readonly PlanPoint[]; readonly area: Measure }[];
    };
export interface InsulationPenetrationSpec {
  readonly insulationId: string;
  readonly counterpartId: string;
  /** Minimum solid overlap to flag. Defaults to 1 mm. */
  readonly tolerance?: Measure;
}

export interface InsulationPenetrationResult {
  readonly insulationId: string;
  readonly counterpartId: string;
  readonly status: "clear" | "collision" | "not_verified";
  readonly penetrationMm?: number;
  readonly toleranceMm?: number;
  readonly reason?: string;
}

export interface InsulationFitSpec {
  readonly insulationId: string;
  readonly liningId: string;
  /** Convex patch in plan on the named insulation face, corners in order. */
  readonly interface: {
    readonly face: "underside" | "top";
    readonly outline: readonly PlanPoint[];
  };
  /** Zero requests contact. Omission never implies contact. */
  readonly expectedGap?: Measure;
  readonly tolerance: Measure;
}

export interface InsulationFitResult {
  readonly fullCoverage?: boolean;
  readonly interfaceAreaM2?: number;
  readonly coveredAreaM2?: number;
  readonly coverage?: number;
  readonly minGapMm?: number;
  readonly maxGapMm?: number;
  readonly insulationId: string;
  readonly liningId: string;
  readonly status: "fit" | "mismatch" | "not_verified";
  readonly expectedGapMm?: number;
  readonly toleranceMm?: number;
  readonly reason?: string;
}

export interface StairArrivalCheck {
  readonly status: "unbound" | "missing" | "unknown" | "invalid" | "valid";
  readonly stairId: string;
  readonly slabId?: string;
  readonly reason?: string;
  readonly point?: { readonly x: number; readonly y: number };
  readonly toleranceMm: number;
  readonly arrivalMm?: number;
  readonly slabTopMm?: number;
  readonly uncoveredWidthMm?: number;
  readonly gapMm?: number;
}
export type RegisterCell = string | number | boolean | null | undefined;
export type RegisterRow = Readonly<Record<string, RegisterCell>>;

export interface RegisterSide {
  readonly name?: string;
  readonly rows: readonly RegisterRow[];
}

export interface CompareRegistersSpec {
  readonly a: RegisterSide;
  readonly b: RegisterSide;
  readonly key: string | readonly string[];
  readonly fields?: readonly string[];
}

export interface RegisterDifference {
  readonly key: string;
  readonly field: string;
  readonly a: string | number | boolean | null;
  readonly b: string | number | boolean | null;
}

export interface RegisterComparison {
  readonly agree: readonly string[];
  readonly differ: readonly string[];
  readonly differences: readonly RegisterDifference[];
  readonly onlyA: readonly string[];
  readonly onlyB: readonly string[];
  readonly duplicatesA: readonly string[];
  readonly duplicatesB: readonly string[];
  readonly unkeyedA: number;
  readonly unkeyedB: number;
  readonly fields: readonly string[];
  readonly summary: string;
}

/** checks.buildingCode: which rules (ids from checks.rules), which stairs and slabs, which results, how many items. */
export interface BuildingCodeSpec { readonly rules?: readonly string[]; readonly ids?: readonly string[]; readonly status?: readonly ("fail" | "pass" | "unverified")[]; readonly maxItems?: number; }
/** One measured subject: a flight, a stair, a slab edge, a garage deck or tier. fail and pass carry measured and required; unverified says what could not be measured. at is a marker in feet. */
export interface BuildingCodeItem { readonly rule: string; readonly section: string; readonly status: "fail" | "pass" | "unverified"; readonly elementIds: readonly string[]; readonly subject: string; readonly measured?: number; readonly required?: number; readonly unit?: "in" | "ft" | "%"; readonly message: string; readonly at: { readonly level: string; readonly x_ft: number; readonly y_ft: number; readonly z_ft: number }; readonly values?: Readonly<Record<string, number>>; }
/** One building-code rule as it ran: its section, whether a setting turned it off, and every limit in force. */
export interface BuildingCodeRuleState { readonly id: string; readonly section: string; readonly enabled: boolean; readonly severity: "error" | "warning" | "info"; readonly parameters: readonly { readonly name: string; readonly value: number | string | boolean | readonly string[]; readonly default: number | string | boolean | readonly string[]; readonly unit?: string; readonly overridden: boolean }[]; }
export interface BuildingCodeReport { readonly code: string; readonly summary: { readonly fail: number; readonly pass: number; readonly unverified: number }; readonly by_rule: Readonly<Record<string, { readonly fail: number; readonly pass: number; readonly unverified: number }>>; readonly rules: readonly BuildingCodeRuleState[]; readonly shown: number; readonly items: readonly BuildingCodeItem[]; readonly note: string; }
export type ClashType = "hard" | "self" | "soft" | "clearance" | "dedicated_space" | "ceiling" | "placement" | "connectors" | "junctions" | "structure" | "door_clearance" | "drawings" | "duplicates" | "nearby_family";
/** routes.hostedOn: one fitting hosted on a straight piece. A double fitting (two branches from opposite sides at one station) has openings \`branch\` and \`branch_2\`. */
export interface HostedFittingInfo { readonly id: string; readonly family: string | null; readonly label: string; readonly stationMm: number; readonly double: boolean; readonly openings: readonly { readonly port: string; readonly joinedTo: { readonly elementId: string; readonly port: string } | null }[]; }
/** routes.section: a straight piece's cross-section as drawn. widthAxis and heightAxis are unit vectors on the model's axes; plumb is a riser or drop. */
export interface RunSectionRead { readonly segmentId: string; readonly size: RunSize; readonly plumb: boolean; readonly widthAxis: { readonly x: number; readonly y: number; readonly z: number }; readonly heightAxis: { readonly x: number; readonly y: number; readonly z: number }; }
export interface PathPiece {
  readonly id: string;
  readonly pointsMm: readonly { readonly x: number; readonly y: number; readonly z: number }[];
  readonly lengthMm: number;
  readonly radiusMm?: number;
  readonly turnDeg?: number;
}
export interface PathTrace {
  readonly status: "linked" | "open" | "broken";
  readonly levelId: string | null;
  readonly pieces: readonly PathPiece[];
  readonly lengthMm: number | null;
  readonly issues: readonly string[];
}
/** routes.reachableFrom: where the walk starts, and optionally one system (id or name) whose segments and fittings it walks. */
export interface ReachableFromOptions { readonly seeds: readonly string[]; readonly system?: string; }
/** Every part, segment and fitting the seeds reach (part.links, run_fitting.ports[].link, run_fitting.host, run_segment.links and branches, both ways), and the segments and fittings none reaches. Ids sorted. */
export interface RunReachability { readonly system: string | null; readonly seeds: readonly string[]; readonly reachable: readonly string[]; readonly unreachable: readonly string[]; }
/** checks.orphanRuns: one system (id or name), and the seeds; absent seeds: every part joined to a run of the system, directly or through a fitting port. */
export interface OrphanRunsOptions { readonly system?: string; readonly seeds?: readonly string[]; }
export type SprinklerEvidenceState = "specified" | "drawn" | "modelled" | "tested";
export interface SprinkleredSpec {
  readonly sprinklered: boolean;
  readonly state: SprinklerEvidenceState;
  readonly source: string;
  readonly decidedBy: string;
  readonly reasoning: string;
  readonly recordLocations?: string;
}
export interface SprinkleredReport {
  readonly status: "missing" | "conflict" | "incomplete" | "recorded";
  readonly determinationId: string | null;
  readonly sprinklered: boolean | null;
  readonly state: string | null;
  readonly source: string | null;
  readonly recordLocations: string | null;
  readonly tag: string;
  readonly notes: readonly { readonly text: string; readonly state: string | null; readonly printed: string }[];
}
/** Compare snapshots of synchronous plain-data results with each named group removed separately. */
export interface WhichChangedSpec<T> {
  readonly groups: Readonly<Record<string, readonly string[]>>;
  readonly result: (ctx: ScriptContext) => T;
  readonly before?: T;
  readonly tolerance?: number;
}
export interface WhichChangedGroup<T> {
  readonly group: string;
  readonly ids: readonly string[];
  readonly removed: boolean;
  readonly why?: string;
  readonly value?: T;
  readonly changes: boolean | null;
  readonly restores: boolean | null;
}
export interface WhichChangedReport<T> {
  readonly now: T;
  readonly groups: readonly WhichChangedGroup<T>[];
  readonly changedBy: readonly string[];
  readonly restoredBy: readonly string[];
  readonly notAssessed: readonly string[];
  readonly summary: string;
}
/** Segments and fittings that reach no seed (orphans), split into segments and fittings. Ids sorted. */
export interface ExitMeasurement {
  readonly value: Measure;
  readonly verified: boolean;
  readonly source: string;
}
export interface ExitWidthSpec {
  readonly criteria: {
    readonly source: string;
    readonly maxCreditShare: number;
    readonly maxRise: Measure;
    readonly minRun: Measure;
    readonly qualifyingStairPerPerson: Measure;
    readonly otherStairPerPerson: Measure;
    readonly levelPerPerson: Measure;
  };
  readonly exits: readonly {
    readonly id: string;
    readonly kind: "stair" | "level";
    readonly minimum: Measure;
    readonly rise?: ExitMeasurement;
    readonly run?: ExitMeasurement;
    readonly clearWidth?: ExitMeasurement;
  }[];
  readonly scenarios: readonly {
    readonly name: string;
    readonly occupants: number;
    readonly assigned: Readonly<Record<string, number>>;
  }[];
}
export interface ExitWidthRow {
  readonly id: string;
  readonly assigned: number;
  readonly factor: "qualifying stair" | "other stair" | "level" | "unknown";
  readonly perPerson: Measure | null;
  readonly minimum: Measure;
  readonly demand: Measure | null;
  readonly required: Measure | null;
  readonly cap: Measure | null;
  readonly credited: Measure | null;
  readonly status: "unknown" | "shortfall" | "met";
  readonly message: string;
}
export interface ExitWidthReport {
  readonly source: string;
  readonly scenarios: readonly {
    readonly name: string;
    readonly occupants: number;
    readonly rows: readonly ExitWidthRow[];
    readonly status: "unknown" | "shortfall" | "met";
  }[];
  readonly review: string;
}
export interface OrphanRunsReport { readonly system: string | null; readonly seeds: readonly string[]; readonly orphans: readonly string[]; readonly segments: readonly string[]; readonly fittings: readonly string[]; }
/** checks.blockingInputs: one missing input and the results it holds back (firstIds: at most 10, in run order). */
export interface BlockingInput { readonly input: string; readonly blocks: number; readonly blocksAll: boolean; readonly firstIds: readonly string[]; }
/** Per missing input, how many results it blocks (most first); top is the one to ask for, null when nothing is missing. */
export interface BlockingInputsReport { readonly results: number; readonly blocked: number; readonly ready: number; readonly inputs: readonly BlockingInput[]; readonly top: BlockingInput | null; readonly tiedWithTop: readonly string[]; readonly ask: string; }
/** A part limit PartBuilder.headroom reports on. */
export type PartLimit = "sketches" | "profiles" | "features" | "planes" | "polygonCorners" | "loopEdges";
/** Each part limit's use, cap and room left; tightest has the smallest share left; summary is one line for a report. */
export interface PartHeadroom { readonly limits: readonly { readonly limit: PartLimit; readonly used: number; readonly cap: number; readonly left: number }[]; readonly tightest: PartLimit; readonly summary: string; }
/** A measured verdict and its display focus have separate provenance. Coordinates are in model millimetres. */
export interface DecisionReview {
  readonly decision: {
    readonly sequence: number; readonly actor: string; readonly commandId: string;
    readonly modelId: string; readonly revision: number; readonly revisionHash: string;
    readonly checkId: "clash-hard"; readonly checkVersion: number;
    readonly subjectId: string; readonly obstacleId: string;
    readonly inputs: { readonly units: "mm"; readonly toleranceMm: number; readonly serviceOverlapEpsilonMm: number };
    readonly verdict: "blocked" | "clear"; readonly basis: "clash-hard" | "separated solids";
    readonly findingId: string | null; readonly message: string;
    readonly focus: { readonly kind: "reconstructed"; readonly pointMm: { readonly x: number; readonly y: number; readonly z: number } };
  };
  readonly path: CameraPath;
}
export interface ClashCheckSpec {
  readonly ruleset?: "default" | "coordination" | "documents" | "issue";
  readonly types?: readonly ClashType[];
  /** The lowest severity kept. A severity, not a clash type: "hard" goes in types. */
  readonly minSeverity?: "error" | "warning" | "info";
  /** "touched": what this script edited (and what depends on it, the placed parts of an edited part type included); "level"; "all". */
  readonly scope?: "touched" | "level" | "all";
  readonly level?: string;
  /** Only findings within the scope radius (10 ft) of each id, or that depend on one. Scattered ids never check the span between them. */
  readonly ids?: readonly string[];
  /** With ids: only findings that name one of the ids (the panel and the duct in its space), not every finding near them. */
  readonly involving?: boolean;
  readonly includeLinked?: boolean;
  readonly tolerance?: Measure;
  readonly softClearance?: Measure;
  readonly structureClearance?: Measure;
  readonly maxFindings?: number;
  readonly skipRules?: readonly string[];
  /** Run these rules and no others (ids from checks.rules). With no ruleset given, every rule set is searched. Use ["parallel-supply-flow"] to check shared supply headers or ["no-host"] for ceiling air terminals. */
  readonly onlyRules?: readonly string[];
  /** Parameters for this check only, by rule id (checks.rules lists them), e.g. { "architecture.door_clearance": { code_basis: "IBC 1010.1.5" } }. Unknown rules, parameters or bad values are refused. */
  readonly ruleParams?: Readonly<Record<string, Readonly<Record<string, number | string | boolean | readonly string[]>>>>;
}
/** checks.doorClearance: screen beams, services and components against door landings and swings. Include beam in reads.kinds for framing. */
export interface DoorClearanceSpec {
  /** "IRC R311.3" (36 in. landing, exterior doors; default) or "IBC 1010.1.5" (44 in. under the 2021 code). "IBC 1010.1.5 Exception" (36 in.) is its exception for Groups R-3 and U and within individual R-2 units. Legacy "IBC 1010.1.6" also uses 44 in. */
  readonly codeBasis?: "IRC R311.3" | "IBC 1010.1.5" | "IBC 1010.1.5 Exception" | "IBC 1010.1.6";
  /** The project's own landing depth from the wall face, over the code basis's. */
  readonly landingDepth?: Measure;
  /** How far the landing reaches past each jamb (default 3 in.). */
  readonly widthAllowance?: Measure;
  readonly scope?: "touched" | "level" | "all";
  readonly level?: string;
  readonly ids?: readonly string[];
  /** With ids, keep only findings naming one of those elements. Default false also includes nearby findings. */
  readonly involving?: boolean;
  readonly includeLinked?: boolean;
  readonly minSeverity?: "error" | "warning" | "info";
  readonly maxFindings?: number;
}
/** One check rule as checks.rules lists it: the id onlyRules takes, what it flags (with its code clause), and the rule sets that run it. */
export interface CheckRuleInfo { readonly id: string; readonly title: string; readonly severity: "error" | "warning" | "info"; readonly defaultSeverity: "error" | "warning" | "info"; readonly version: number; readonly pack: string; readonly source: "kernel" | "addon"; readonly scope: "element" | "system" | "document" | "edit"; readonly rulesets: readonly ("default" | "coordination" | "documents" | "issue")[]; readonly inRuleset: boolean; readonly enabled: boolean; readonly setBy: readonly ("firm" | "project" | "session")[]; readonly parameters: readonly RuleParamEntry[]; readonly limits?: string; }
export interface CheckRulesSpec { readonly search?: string; readonly ruleset?: "default" | "coordination" | "documents" | "issue"; readonly pack?: string; readonly ids?: readonly string[]; readonly changedOnly?: boolean; }
export interface CompactClashFinding {
  readonly rule: string;
  readonly severity: "error" | "warning" | "info";
  /** The elements the finding names (as Finding.elementIds on detail "full"). */
  readonly elementIds: readonly string[];
  /** Same list as elementIds, kept for older scripts. */
  readonly elements: readonly string[];
  readonly linked?: readonly LinkedRef[];
  readonly level: string;
  readonly message: string;
  readonly subject?: string;
  readonly severityFrom?: "error" | "warning" | "info";
  readonly setBy?: readonly ("firm" | "project" | "session")[];
}
export interface StraightSlider {
  format: "mutiny.straight-slider.v1";
  parent: { partId: string; frame: string };
  child: { partId: string; frame: string };
  from: { name: string; travelMm: number };
  to: { name: string; travelMm: number };
}
export interface SliderPose { name: string; travelMm: number; childOriginMm: readonly [number,number,number]; frameOriginMm: readonly [number,number,number]; yawDeg: number }
export type SliderProblem = { reason: "invalid-declaration" | "nonfinite-result" }
  | { reason: "part-unavailable" | "unsupported-placement" | "invalid-placement" | "missing-frame" | "invalid-frame"; endpoint: "parent" | "child"; partId: string; frame: string };
export type SliderResolution = { readonly state: "unresolved"; readonly problem: SliderProblem }
  | { readonly state: "resolved"; readonly relation: StraightSlider; readonly parentFrameOriginMm: readonly [number,number,number];
    readonly parentFrameYawDeg: number; readonly childAxis: readonly [number,number,number]; readonly childLevelElevationMm: number;
    readonly from: SliderPose; readonly to: SliderPose };
export type SliderCheck = { readonly state: "unresolved"; readonly problem: SliderProblem; readonly answer: null }
  | { readonly state: "checked"; readonly resolution: Extract<SliderResolution, { state: "resolved" }>; readonly basis: "hypothetical-from-pose"; readonly relationKey: string; readonly answer: MoveAnswer };
export interface StraightSliderAttachment {
  format: "mutiny.straight-slider.v1";
  parent: StraightSlider["parent"];
  childFrame: string;
  from: StraightSlider["from"];
  to: StraightSlider["to"];
  parked: string;
}
export interface SliderPlacement { readonly position: { readonly x: number; readonly y: number }; readonly offsetMm: number; readonly rotationDeg: number; }
export type SavedSliderProblem = SliderProblem | { readonly reason: "invalid-attachment" | "cyclic-relation" | "nested-relation" | "occupied-parent-frame"; readonly partId: string };
export type SavedSliderStatus =
  | { readonly state: "absent"; readonly childId: string }
  | { readonly state: "unresolved"; readonly childId: string; readonly problem: SavedSliderProblem }
  | { readonly state: "aligned" | "needs-realignment"; readonly childId: string; readonly attachment: StraightSliderAttachment;
      readonly resolution: Extract<SliderResolution, { state: "resolved" }>; readonly expected: SliderPlacement; readonly actual: SliderPlacement };
export interface SavedSliderRead {
  readonly status: SavedSliderStatus; readonly basis: { readonly modelId: string; readonly revision: number }; readonly check: SliderCheck | null;
}
export interface MoveAnswer {
  state: "clear" | "blocked" | "not-proven"; firstContactMm:number|null; clearBeforeMm:number;
  contacts: {obstacleId:string;enterMm:number;exitMm:number}[]; unresolved:string[];
  unresolvedEvidence: readonly {obstacleId:string;reason:string;earliestPossibleMm:number;possibleSpanMm:readonly [number,number]|null}[];
  prefix: {distanceMm:number;includesLimit:boolean;limits:readonly {kind:"witness"|"uncertainty";obstacleId:string}[]};
  coverage: {id:string;grade:"exact"|"outer"|"unknown"|"reference";reason:string}[];
  basis: {modelId:string;revision:number;moveKey:string;geometryKey:string;contact:"closed";toleranceMm:0};
}
export interface ClashReport {
  readonly warning?: string;
  readonly scope: "touched" | "level" | "all";
  readonly detail: "summary" | "compact" | "full";
  readonly total: number;
  readonly shown: number;
  readonly include_linked?: boolean;
  readonly linked_models?: number;
  readonly by_severity: { readonly error: number; readonly warning: number; readonly info: number };
  readonly by_rule: Readonly<Record<string, number>>;
  /** With ids: "near" (default) or "involving", how many were given, and ids the model doesn't have. */
  readonly ids?: { readonly match: "near" | "involving"; readonly given: number; readonly notFound?: readonly string[] };
  readonly turned_off?: readonly { readonly rule: string; readonly title: string; readonly setBy: "firm" | "project"; readonly note?: string }[];
  /** Check types that could not run on part of the scope (walls with no named junction), so a 0 there is not a pass. */
  readonly not_checked?: readonly { readonly type: string; readonly count: number; readonly message: string; readonly elementIds: readonly string[] }[];
  readonly findings?: readonly (CompactClashFinding | Finding)[];
}
export interface GroupedLintOptions {
  readonly ruleset?: "default" | "coordination" | "documents" | "issue";
  readonly skipRules?: readonly string[];
}
export interface LintFindingSample {
  readonly id: string;
  readonly severity: "error" | "warning" | "info";
  readonly elements: readonly string[];
  readonly message: string;
}
export interface LintFindingGroup {
  readonly rule: string;
  readonly level: string;
  readonly count: number;
  readonly bySeverity: Readonly<Record<"error" | "warning" | "info", number>>;
  readonly sample?: LintFindingSample;
}
export type LintRuleCheck =
  | { readonly rule: string; readonly status: "checked"; readonly subjects: number }
  | { readonly rule: string; readonly status: "skipped"; readonly reason: "disabled" | "outside_ruleset" | "no_targets" }
  | { readonly rule: string; readonly status: "unsupported"; readonly reason: string };
export interface GroupedLintReport {
  readonly ruleset: "default" | "coordination" | "documents" | "issue";
  readonly modelCoverage: "complete_native_model" | "script_slice_only";
  readonly linkedModels: "excluded";
  readonly total: number;
  readonly groups: readonly LintFindingGroup[];
  readonly omittedGroups: number;
  readonly omittedFindings: number;
  readonly coverage: {
    readonly checked: number;
    readonly skipped: number;
    readonly unsupported: number;
    readonly rules: readonly LintRuleCheck[];
    readonly omittedRules: number;
  };
}
export interface OpenEndDisposition {
  readonly status: ConnectorDispositionStatus;
  readonly source: "instance" | "part_type" | "intake";
  readonly reason?: string;
}
export interface OpenEnd {
  readonly kind: "run_end" | "part_connector";
  readonly elementId: string;
  readonly port: string;
  readonly label: string;
  readonly elementName: string;
  readonly domain: string;
  readonly systemKind: string | null;
  readonly levelId: string | null;
  readonly at: { readonly x: number; readonly y: number; readonly z: number };
  readonly disposition: OpenEndDisposition | null;
}
export interface OpenEndsSpec {
  readonly scope?: "touched" | "level" | "all";
  readonly level?: string;
  readonly ids?: readonly string[];
  readonly domains?: readonly ("duct" | "pipe" | "electrical")[];
  readonly includeIntentional?: boolean;
}
export interface OpenEndsReport {
  readonly scope: "touched" | "level" | "all";
  readonly total: number;
  readonly runEnds: readonly OpenEnd[];
  readonly partConnectors: readonly OpenEnd[];
  readonly intentionalCount: number;
  readonly byDomain: Readonly<Record<string, number>>;
  readonly summary: string;
}
export type RoutingZoneKind = "wall_cavity" | "service_chase" | "ceiling_plenum" | "under_slab" | "shaft" | "service_space";
export type DetectedRoutingZone = RoutingZoneKind | "exposed";
export interface RoutingZoneRule {
  readonly id: string; readonly label: string; readonly severity: "error" | "warning" | "info";
  readonly citation: { readonly source: string; readonly note?: string };
  readonly appliesTo: { readonly domains?: readonly ("duct" | "pipe" | "conduit" | "profile")[]; readonly discipline?: string; readonly services?: readonly string[]; readonly systems?: readonly string[]; readonly materials?: readonly string[]; readonly elementClasses?: readonly string[] };
  readonly allowedZones: readonly RoutingZoneKind[]; readonly disallowedWallTags?: readonly string[];
  readonly exemptSpacePatterns?: readonly string[]; readonly plenumClearanceMm?: number; readonly wallCavityToleranceMm?: number;
  /** Require continuous coverage and this gap in mm between the wrapped run and modeled side faces. Zero accepts a flush fit. */
  readonly wallFaceClearanceMm?: number;
  /** For service_chase, name each parallel pair, its maximum clear gap and the reserve outside the wrapped radius on all sides. */
  readonly serviceChases?: readonly { readonly wallIds: readonly [string, string]; readonly maxGapMm: number; readonly clearanceMm: number }[];
}
export interface RoutingZoneViolation {
  readonly code: "routing_zone_violation" | "routing_zone_disallowed_wall"; readonly severity: "error" | "warning" | "info";
  readonly ruleId: string; readonly ruleLabel: string; readonly layer: "project" | "firm" | "addon";
  readonly citation: { readonly source: string; readonly note?: string };
  readonly elementIds: readonly string[]; readonly segmentId: string; readonly domain: "duct" | "pipe" | "conduit" | "profile";
  readonly zoneDetected: DetectedRoutingZone; readonly allowedZones: readonly RoutingZoneKind[];
  readonly wallId?: string; readonly wallName?: string; readonly matchedWallTag?: string;
  readonly spaceId?: string; readonly spaceName?: string; readonly message: string;
}
export interface RoutingZoneReport { readonly ruleCount: number; readonly checkedSegments: number; readonly violations: readonly RoutingZoneViolation[]; }
/** One parameter a rule declares, with the value in force. unit says what a number is in. */
export interface RuleParamEntry { readonly name: string; readonly type: "number" | "string" | "boolean" | "string_list"; readonly default: number | string | boolean | readonly string[]; readonly value: number | string | boolean | readonly string[]; readonly overridden: boolean; readonly description: string; readonly unit?: string; readonly min?: number; readonly max?: number; readonly options?: readonly string[]; }
/** What to set on one rule; a part left out keeps what the layer has. null for a part (or a parameter) removes this layer's value, so the layer below or the default applies. */
export interface RuleSettingSpec { readonly enabled?: boolean | null; readonly severity?: "error" | "warning" | "info" | null; readonly params?: Readonly<Record<string, number | string | boolean | readonly string[] | null>>; /** Why: required when a rule citing a code clause is turned off or made less serious; dropped when enabled or severity change without a new one. */ readonly note?: string | null; }
/** checks.configureRules: settings by rule id (null removes the layer's setting for that rule), for the project (default) or the firm. */
export interface ConfigureRulesSpec { readonly layer?: "project" | "firm"; readonly rules: Readonly<Record<string, RuleSettingSpec | null>>; readonly replace?: boolean; readonly note?: string; }
export interface ConfigureRulesResult { readonly layer: "project" | "firm"; readonly changed: readonly string[]; readonly rules: readonly CheckRuleInfo[]; }
export interface RoutingZonesSpec { readonly segmentIds?: readonly string[]; readonly rules?: readonly RoutingZoneRule[]; readonly firmRules?: readonly RoutingZoneRule[]; readonly domains?: readonly string[]; readonly onlyRuleIds?: readonly string[]; readonly cellSizeMm?: number; }
export interface SetRoutingZoneRulesResult { readonly ruleCount: number; readonly ruleIds: readonly string[]; }
export interface ModelSettings {
  readonly minStraightMm: number;
  readonly tapEndClearanceMm: number;
  readonly minTapSpacingMm: number;
  readonly connectorToleranceMm: number;
  readonly packs?: readonly unknown[];
  readonly requirementsSources?: readonly unknown[];
  readonly strictProvenance?: boolean;
  readonly unitSystem?: "imperial" | "metric";
}
export interface SettingsMergeResult {
  readonly nextSettings: ModelSettings | null;
  readonly changedKeys: readonly string[];
  readonly autoMergedKeys: readonly string[];
  readonly alreadyOnMainKeys: readonly string[];
  readonly conflict: {
    readonly elementId: string;
    readonly words: string;
    readonly kind?: string;
    readonly fields?: readonly { readonly path: string; readonly base: unknown; readonly ours: unknown; readonly theirs: unknown }[];
  } | null;
}
export type DetailLineStyleId = "thin" | "medium" | "wide" | "heavy" | "hidden" | "overhead" | "dashed" | "match" | "center" | "phantom" | "dotted";
export type LineWeight2D = "thin" | "medium" | "wide" | "heavy";
export type LinePattern2D = "solid" | "dashed" | "hidden" | "center" | "phantom" | "dotted";
export type DraftingCategory = "detail_lines" | "detail_regions" | "detail_components" | "insulation" | "centerlines" | "hidden_lines" | "reference";
export type HatchPattern = "solid" | "diagonal" | "diagonal_reverse" | "crosshatch" | "horizontal" | "vertical" | "dots" | "concrete" | "earth" | "insulation_rigid" | "masonry" | "steel_section" | "gravel" | "sand" | "gypsum" | "wood_grain" | "metal_deck" | "roofing_membrane" | "acoustic";
export type RegionTone = "ink" | "halftone" | "screened";
export type NoteLeaderArrow = "arrow" | "filled_arrow" | "dot" | "filled_dot" | "tick" | "none";
export type NoteAlign = "left" | "center" | "right";
export interface DraftStyleSpec { lineStyle?: DetailLineStyleId; weight?: LineWeight2D; pattern?: LinePattern2D; tone?: RegionTone; category?: DraftingCategory; group?: string }
export interface StructuralSymbolSpec {
  view: string; at: PlanPoint; kind: "bare_deck" | "composite_deck" | "negative_moment";
  note?: string; slab?: string; rotationDeg?: number; id?: string;
  fields?: {
    profile?: string; gauge?: string; deckType?: string; reference?: string; instructions?: string;
    topping?: string | Measure; total?: string | Measure; wwr?: string; tosc?: string | Measure;
    barSize?: string; barLength?: string | Measure; spacing?: string | Measure; cover?: string | Measure; location?: string;
  };
  options?: Readonly<Record<string, string | number | boolean | Measure>>;
}
export interface StructuralSymbolLink {
  readonly itemId: string; readonly slabId: string;
  readonly state: "current" | "stale" | "slab_missing" | "no_elevation" | "no_tosc_line";
  readonly stated: string | null; readonly current: string | null;
}
export type DraftRectGeometry = { corner: PlanPoint; opposite: PlanPoint } | { at: PlanPoint; width: Measure; height: Measure };
export interface DetailViewSpec { name: string; scale?: number; discipline?: string; crop?: { from: PlanPoint; to: PlanPoint }; id?: string }
export interface DraftLeaderSpec { to: PlanPoint | Model3dTarget; elbow?: "auto" | PlanPoint | null; arrow?: NoteLeaderArrow }
export interface DraftNoteSpec {
  view: string; at: PlanPoint; text?: string;
  paragraphs?: readonly { align?: NoteAlign; list?: "bullet" | "number"; runs: readonly { text: string; bold?: boolean; italic?: boolean; underline?: boolean; size?: number }[] }[];
  width?: Measure; textHeight?: Measure; align?: NoteAlign; bold?: boolean; italic?: boolean; underline?: boolean;
  mask?: boolean; textStyleId?: string; leaders?: readonly DraftLeaderSpec[]; id?: string;
}
export interface TextReplaceOp { old: string; new: string; all?: boolean }
export interface DraftEditNoteSpec {
  /** The text note's id (what drafting.note returned, or its id in the model). */
  note: string; text?: string; paragraphs?: DraftNoteSpec["paragraphs"];
  replace?: readonly TextReplaceOp[];
  append?: string | DraftNoteSpec["paragraphs"];
  insertAt?: { at: number; text?: string; paragraphs?: DraftNoteSpec["paragraphs"] };
  removeParagraphs?: readonly number[];
  textHeight?: Measure; align?: NoteAlign; bold?: boolean; italic?: boolean; underline?: boolean; mask?: boolean;
}
export interface CalloutStackEntry { text: string; to?: PlanPoint | readonly PlanPoint[]; arrow?: NoteLeaderArrow; bold?: boolean; id?: string }
export interface DraftCalloutStackSpec {
  view: string; side: "left" | "right"; x: Measure; topY: Measure;
  width?: Measure; textHeight?: Measure; gap?: Measure; mask?: boolean; arrow?: NoteLeaderArrow;
  notes: readonly CalloutStackEntry[];
}
export type DraftModifyOp =
  | { op: "move"; dx: Measure; dy: Measure; disjoin?: boolean }
  | { op: "copy"; dx: Measure; dy: Measure }
  | { op: "rotate"; center: PlanPoint; angleDeg: number; copy?: boolean }
  | { op: "scale"; center: PlanPoint; factor: number }
  | { op: "mirror"; axisFrom: PlanPoint; axisTo: PlanPoint; copy?: boolean }
  | { op: "linear_array"; dx: Measure; dy: Measure; count: number; group?: boolean }
  | { op: "radial_array"; center: PlanPoint; angleDeg: number; count: number; group?: boolean }
  | { op: "align"; from: PlanPoint; axisFrom: PlanPoint; axisTo: PlanPoint }
  | { op: "offset"; distance: Measure; side: PlanPoint; copy?: boolean }
  | { op: "trim_corner"; keepA: PlanPoint; keepB: PlanPoint }
  | { op: "trim_single"; boundaryId: string; pick: PlanPoint }
  | { op: "trim_multiple"; boundaryId: string; picks: readonly PlanPoint[] }
  | { op: "trim"; boundaryId: string; keep: PlanPoint }
  | { op: "extend"; boundaryId: string; near: PlanPoint }
  | { op: "split"; at: PlanPoint; to?: PlanPoint }
  | { op: "split_gap"; at: PlanPoint; gap: Measure }
  | { op: "fillet"; radius: Measure; near1?: PlanPoint; near2?: PlanPoint }
  | { op: "chamfer"; distanceA: Measure; distanceB?: Measure; near1?: PlanPoint; near2?: PlanPoint }
  | { op: "drag_end"; end: 0 | 1 | "start" | "end"; to: PlanPoint; disjoin?: boolean }
  | { op: "pin" | "unpin" | "delete" }
  | { op: "match_type"; sourceId: string };
export interface DetailAudit {
  readonly ok: boolean; readonly clean: boolean; readonly viewId: string; readonly scale: number;
  readonly itemCount: number; readonly noteCount: number; readonly dimensionCount: number; readonly dimCount: number;
  readonly boundsMm: { readonly min: { readonly x: number; readonly y: number }; readonly max: { readonly x: number; readonly y: number } } | null;
  readonly textOverlaps: readonly { readonly aId: string; readonly aText: string; readonly bId: string; readonly bText: string; readonly overlapAreaMm2: number }[];
  readonly lineCrossings: readonly { readonly itemId: string; readonly text: string; readonly crossingCount: number }[];
  readonly clippedItems: readonly string[];
  readonly orphanedDimensions: readonly string[];
  readonly issues: readonly string[];
}
export type MarkupTool = "marker" | "highlighter";
export type MarkupStatus = "open" | "addressed" | "resolved";
export type MarkupSmartShape = "line" | "rect" | "circle";
/** A render crop box: each coordinate a number of millimetres or a length (units.ft(53.5)); z only for modelRegion. */
export interface RenderBox { readonly min: { readonly x: number | Measure; readonly y: number | Measure; readonly z?: number | Measure }; readonly max: { readonly x: number | Measure; readonly y: number | Measure; readonly z?: number | Measure } }
export type PaperPointInput = { readonly x: number; readonly y: number } | { readonly x: Measure; readonly y: Measure };
export interface ScriptRenderRequest {
  readonly kind: "sheet" | "view";
  readonly targetId: string;
  readonly label: string;
  /** Paper millimetres from the image's top-left corner (sheets and views alike). */
  readonly regionMm?: { readonly min: { readonly x: number; readonly y: number }; readonly max: { readonly x: number; readonly y: number } };
  /** View renders: model millimetres (plan x/y, z for a section), placed on the view's paper by the host. */
  readonly modelRegionMm?: { readonly min: { readonly x: number; readonly y: number; readonly z?: number }; readonly max: { readonly x: number; readonly y: number; readonly z?: number } };
  readonly aroundIds?: readonly string[];
  readonly aroundPadMm?: number;
  readonly markupCrop?: { readonly ids: readonly string[]; readonly padMm: number };
  readonly includeMarkups?: boolean;
  readonly includeResolvedMarkups?: boolean;
  readonly monochromeSheet?: boolean;
  readonly highlightIds?: readonly string[];
  readonly linkedModels?: boolean;
  readonly dpi?: number;
  readonly maxPx?: number;
}
export interface ScriptExportRequest {
  readonly indoorRelativeHumidity?: number;
  readonly target: string;
  readonly scope:
    | { readonly kind: "model" }
    | { readonly kind: "level"; readonly levelId: string }
    | { readonly kind: "elements"; readonly ids: readonly string[] }
    | { readonly kind: "view"; readonly viewId: string }
    | { readonly kind: "sheet"; readonly sheetId: string }
    | { readonly kind: "sheets"; readonly sheetIds: readonly string[] };
  readonly label: string;
  readonly fileName?: string;
  readonly detail?: "fine" | "medium" | "coarse";
  readonly centerAtOrigin?: boolean;
  readonly unit?: "m" | "mm" | "in" | "ft";
  readonly upAxis?: "y" | "z";
}
export interface ExportModelSpec {
  /** Use format "pdf" and scope { sheet: "M-101" } to print one review sheet or { sheets: ["M-101", "A-101"] } for one ordered PDF. Format "ifc" writes the whole model as IFC 4.3; the file's metadata.skipped lists what it left out and why. */
  readonly format?: string;
  readonly scope?: "model" | { readonly level: string } | { readonly elements: readonly string[] } | { readonly view: string } | { readonly sheet: string } | { readonly sheets: readonly string[] };
  readonly label?: string;
  readonly fileName?: string;
  readonly detail?: "fine" | "medium" | "coarse";
  readonly centerAtOrigin?: boolean;
  readonly unit?: "m" | "mm" | "in" | "ft";
  readonly upAxis?: "y" | "z";
  readonly version?: "AC1015" | "AC1018" | "AC1024" | "AC1032";
  readonly mode?: "3d" | "2d";
}
export type CadUnit = "mm" | "cm" | "m" | "in" | "ft";
export type UnderlayDisplayMode = "background" | "foreground";
export type UnderlayColorMode = "preserve" | "halftone" | "monochrome";
export type CadUnderlayHostSpec =
  | { readonly kind: "level"; readonly level: string; readonly elevationOffset?: Measure }
  | { readonly kind: "reference_plane"; readonly referencePlane: string; readonly baseElevation?: Measure }
  | { readonly kind: "view_plane"; readonly view: string; readonly baseElevation?: Measure }
  | {
      readonly kind: "plane";
      readonly origin: { readonly x: Measure; readonly y: Measure; readonly z: Measure };
      readonly uAxis: { readonly x: number; readonly y: number; readonly z: number };
      readonly vAxis: { readonly x: number; readonly y: number; readonly z: number };
      readonly label?: string;
    };
export interface LinkCadVectorInput {
  readonly layers: readonly { readonly name: string; readonly color?: string; readonly visible?: boolean }[];
  readonly segments: readonly { readonly x1: number; readonly y1: number; readonly x2: number; readonly y2: number; readonly layer?: string }[];
  readonly texts?: readonly { readonly x: number; readonly y: number; readonly text: string; readonly height?: number; readonly rotationDeg?: number; readonly layer?: string }[];
  readonly unit?: CadUnit;
}
export interface UnderlayVectorData {
  readonly layers: readonly { readonly name: string; readonly color?: string; readonly visible?: boolean }[];
  readonly segments: readonly (readonly [number, number, number, number, number])[];
  readonly segments3d?: readonly (readonly [number, number, number, number, number, number, number])[];
  readonly texts?: readonly { readonly x: number; readonly y: number; readonly z?: number; readonly text: string; readonly height: number; readonly rotationDeg?: number; readonly layerIndex: number }[];
  readonly bounds: { readonly minX: number; readonly minY: number; readonly maxX: number; readonly maxY: number; readonly minZ?: number; readonly maxZ?: number };
  readonly cadUnit?: CadUnit;
  readonly sourceVersion?: string;
  readonly externalDrawingCount?: number;
}
export interface ReloadCadSpec {
  readonly expectedDigest: string;
  readonly modelFileId: string;
  readonly name: string;
  readonly format: "dwg" | "dxf" | "pdf";
  readonly page?: number;
  readonly sourceFileDigest: string;
  readonly vectors: UnderlayVectorData;
}

export interface LinkCadUnderlaySpec {
  /** Opaque uploaded file id. Never pass a signed URL. */
  readonly modelFileId?: string;
  readonly id?: string;
  readonly name: string;
  readonly format?: "dwg" | "dxf" | "pdf";
  readonly ref?: string;
  readonly sourceFileDigest?: string;
  readonly page?: number;
  readonly host: CadUnderlayHostSpec;
  readonly vectors: UnderlayVectorData | LinkCadVectorInput;
  readonly cadUnit?: CadUnit;
  readonly paperScale?: string;
  readonly modelAt?: { readonly x: Measure; readonly y: Measure };
  readonly rotationDeg?: number;
  readonly viewOnly?: string;
  readonly displayMode?: UnderlayDisplayMode;
  readonly colorMode?: UnderlayColorMode;
  readonly hiddenLayers?: readonly string[];
  readonly opacityPct?: number;
  readonly locked?: boolean;
}
export interface EditCadUnderlayPatch {
  readonly host?: CadUnderlayHostSpec;
  readonly viewOnly?: string | null;
  readonly displayMode?: UnderlayDisplayMode;
  readonly colorMode?: UnderlayColorMode;
  readonly hiddenLayers?: readonly string[];
  readonly visible?: boolean;
  readonly opacityPct?: number;
  readonly locked?: boolean;
  readonly modelAt?: { readonly x: Measure; readonly y: Measure };
  readonly rotationDeg?: number;
}
export interface UnderlaySummary {
  readonly modelFileId?: string;
  readonly page?: number;
  readonly id: string;
  readonly name: string;
  readonly format: "pdf" | "image" | "dxf" | "dwg";
  readonly sourceFileDigest?: string;
  readonly hostKind: "level" | "reference_plane" | "view_plane" | "plane";
  /** Level used for plan tracing. A custom or vertical plane has no host level. */
  readonly hostLevelId: string | null;
  readonly hostLabel: string;
  readonly orientation: "horizontal" | "vertical" | "oblique" | null;
  readonly calibrated: boolean;
  readonly visible: boolean;
  readonly locked: boolean;
  readonly opacityPct: number;
  readonly displayMode: UnderlayDisplayMode;
  readonly colorMode: UnderlayColorMode;
  readonly viewOnlyId: string | null;
  readonly layers: readonly string[];
  readonly hiddenLayers: readonly string[];
  readonly segmentCount: number;
  readonly textCount: number;
  readonly externalDrawingCount?: number;
}
export interface UnderlayAlignmentItem {
  readonly elementId: string;
  readonly kind: string;
  readonly label: string;
  readonly status: "aligned" | "shifted" | "unmatched";
  readonly offsetMm: number | null;
  readonly deltaMm: { readonly x: number; readonly y: number; readonly z: number } | null;
  readonly angleDiffDeg: number | null;
  readonly nearestLayer: string | null;
  readonly hint: string;
}
export interface OpeningReviewSpec {
  readonly id?: string;
  readonly openingId: string;
  readonly owner: string;
  readonly decidedBy: string;
  readonly reason: string;
  readonly disposition: "proposed" | "accepted";
  readonly drawingId?: string;
  readonly relatedElementIds?: readonly string[];
  readonly replaces?: string;
}
export interface OpeningReviewSchedule {
  readonly modelRevision: number;
  readonly accepted: readonly {
    readonly reviewId: string; readonly openingId: string; readonly hostId: string; readonly levelId: string; readonly mark: string;
    readonly widthMm: number; readonly heightMm: number; readonly centerMm: { readonly x: number; readonly y: number };
    readonly owner: string; readonly decidedBy: string; readonly inputIds: readonly string[]; readonly reviewedRevision: number;
  }[];
  readonly withheld: readonly {
    readonly reviewId: string; readonly openingId: string | null;
    readonly reason: "pending" | "superseded" | "stale" | "unchecked" | "conflicting";
  }[];
}
export type ClarificationStage = "filing" | "query" | "response" | "revised_drawing";
export interface ClarificationEvidenceReviewSpec {
  readonly round: string; readonly questionId: string; readonly decisionIds: readonly string[];
  readonly stages?: readonly { readonly stage: ClarificationStage; readonly recordId: string; readonly anchor: DocumentEvidenceAnchor }[];
}
export interface ClarificationEvidenceReview {
  readonly round: string; readonly modelRevision: number;
  readonly question: { readonly id: string; readonly version: number; readonly number: string; readonly status: string };
  readonly stages: readonly { readonly stage: ClarificationStage; readonly recordId: string; readonly status: "direct_pin" | "pending_read" | "ambiguous" | "unavailable"; readonly anchor?: DocumentEvidenceAnchor }[];
  readonly unstaged: readonly ClarificationStage[];
  readonly claims: readonly {
    readonly id: string; readonly version: number; readonly key: string; readonly subjectKind: string; readonly subjectId: string | null;
    readonly value: string | number | boolean; readonly unit?: string; readonly status: "anchored" | "unanchored" | "draft" | "superseded";
    readonly anchors: readonly DocumentEvidenceAnchor[];
  }[];
  readonly unavailableDecisionIds: readonly string[];
  readonly differences: readonly { readonly leftId: string; readonly rightId: string; readonly kind: "disagreement" | "units_uncomparable" }[];
  readonly sourceBytes: "not_opened"; readonly signatures: "not_checked";
}
export interface ConflictSource { readonly source: string; readonly says: string }
export interface ConflictSpec {
  readonly id?: string; readonly number?: string; readonly about: string;
  readonly a: ConflictSource; readonly b: ConflictSource; readonly follows?: "a" | "b";
  readonly askOf: string; readonly elementIds: readonly string[];
}
export interface ConflictRow {
  readonly questionId: string; readonly number: string; readonly about: string;
  readonly a: ConflictSource; readonly b: ConflictSource; readonly follows: "a" | "b" | null;
  readonly askOf: string; readonly status: string; readonly elementIds: readonly string[]; readonly elements: readonly string[];
}
export interface ConflictTable { readonly rows: readonly ConflictRow[]; readonly text: string }
export interface UnderlayControlReviewSpec {
  readonly underlayId: string; readonly crsCode: string; readonly horizontalDatum: string; readonly verticalDatum: string;
  readonly tolerance: Measure;
  readonly controls: readonly { readonly benchmarkId: string; readonly source: { readonly x: number; readonly y: number; readonly z?: number } }[];
  readonly expectedBasisDigest?: string;
}
export interface UnderlayControlReview {
  readonly modelRevision: number; readonly underlayId: string; readonly basisDigest: string;
  readonly status: "aligned" | "mismatch" | "insufficient_controls" | "stale_basis";
  readonly sourceEvidence: "stored_underlay_vectors"; readonly sourceUnit: string; readonly toleranceMm: number;
  readonly controls: readonly {
    readonly benchmarkId: string;
    readonly status: "within_tolerance" | "outside_tolerance" | "missing_source_point" | "missing_benchmark";
    readonly actualSharedMm?: { readonly eastWest: number; readonly northSouth: number; readonly elevation: number };
    readonly expectedSharedMm?: { readonly eastWest: number; readonly northSouth: number; readonly elevation: number };
    readonly residualMm?: number;
  }[];
}
export interface UnderlayAlignmentReport {
  readonly underlayId: string;
  readonly underlayName: string;
  readonly hostKind: "level" | "reference_plane" | "view_plane" | "plane";
  readonly hostLabel: string;
  readonly toleranceMm: number;
  readonly searchRadiusMm: number;
  readonly checkedCount: number;
  readonly alignedCount: number;
  readonly shiftedCount: number;
  readonly unmatchedCount: number;
  readonly alignmentPct: number;
  readonly items: readonly UnderlayAlignmentItem[];
  readonly summary: string;
}
export interface UnderlayLineworkComparison {
  readonly modelId: string;
  readonly modelRevision: number;
  readonly before: { readonly underlayId: string; readonly version: number; readonly sourceName: string; readonly sourceFormat: "dwg" | "dxf" | "pdf"; readonly page?: number };
  readonly after: UnderlayLineworkComparison["before"];
  readonly gridMm: number;
  readonly unchanged: number;
  readonly addedCount: number;
  readonly removedCount: number;
  readonly added: readonly { readonly layer: string; readonly startMm: { readonly x: number; readonly y: number; readonly z: number }; readonly endMm: { readonly x: number; readonly y: number; readonly z: number }; readonly count: number }[];
  readonly removed: UnderlayLineworkComparison["added"];
  readonly truncated: boolean;
  readonly scope: "stored_segments_only";
}
export interface UnderlayOpeningImpactReport {
  readonly modelId: string;
  readonly modelRevision: number;
  readonly before: UnderlayLineworkComparison["before"];
  readonly after: UnderlayLineworkComparison["after"];
  readonly levelId: string;
  readonly gridMm: number;
  readonly checkedOpeningIds: readonly string[];
  readonly scope: "plan_footprint_contact_only";
  readonly affected: readonly {
    readonly openingId: string;
    readonly openingVersion: number;
    readonly hostWallId: string;
    readonly hostWallVersion: number;
    readonly addedOccurrences: number;
    readonly removedOccurrences: number;
    readonly addedExample?: UnderlayLineworkComparison["added"][number];
    readonly removedExample?: UnderlayLineworkComparison["removed"][number];
  }[];
}
export interface SheetMarkupSummary {
  readonly id: string; readonly sheetId: string; readonly sheetNumber: string; readonly sheetTitle: string;
  readonly tool: MarkupTool; readonly color: string; readonly widthMm: number; readonly status: MarkupStatus;
  readonly smartShape?: MarkupSmartShape; readonly author?: string; readonly createdAt?: string; readonly addressedNote?: string; readonly addressedColor?: string; readonly note?: string;
  readonly pointCount: number;
  readonly boundsMm: { readonly min: { readonly x: number; readonly y: number }; readonly max: { readonly x: number; readonly y: number } } | null;
  readonly boundsIn: { readonly min: { readonly x: number; readonly y: number }; readonly max: { readonly x: number; readonly y: number } } | null;
  readonly viewports: readonly {
    readonly viewportId: string; readonly viewId: string; readonly viewName: string; readonly viewType: string; readonly scale: number; readonly level?: string;
    readonly modelBoundsFt: { readonly min: { readonly xFt: number; readonly yFt: number }; readonly max: { readonly xFt: number; readonly yFt: number } };
    readonly modelPointsFt: readonly { readonly xFt: number; readonly yFt: number }[];
  }[];
}
export interface MarkedSheetSummary {
  readonly sheetId: string; readonly number: string; readonly title: string; readonly paperSize: string;
  readonly openCount: number; readonly addressedCount: number; readonly resolvedCount: number; readonly totalCount: number;
  readonly markupIds: readonly string[];
  readonly boundsMm: { readonly min: { readonly x: number; readonly y: number }; readonly max: { readonly x: number; readonly y: number } } | null;
  readonly viewports: readonly { readonly viewportId: string; readonly viewId: string; readonly viewName: string; readonly scale: number }[];
}
export interface RenderSheetMarkupOptions {
  readonly label?: string; readonly focusMarkupIds?: readonly string[]; readonly focusStatus?: MarkupStatus | "all";
  readonly padMm?: number;
  readonly regionMm?: { readonly min: { readonly x: number; readonly y: number }; readonly max: { readonly x: number; readonly y: number } };
  readonly regionIn?: { readonly min: { readonly x: number; readonly y: number }; readonly max: { readonly x: number; readonly y: number } };
  readonly includeMarkups?: boolean; readonly includeResolvedMarkups?: boolean; readonly monochromeSheet?: boolean;
  readonly highlightIds?: readonly string[]; readonly dpi?: number; readonly maxPx?: number;
}
export interface RenderAllMarkedSheetsOptions {
  readonly status?: MarkupStatus | "all"; readonly mode?: "full" | "crop" | "both"; readonly maxImages?: number;
  readonly padMm?: number; readonly monochromeSheet?: boolean; readonly dpi?: number; readonly maxPx?: number;
}
export interface AddSheetMarkupSpec {
  readonly id?: string; readonly points: readonly PaperPointInput[];
  readonly tool?: MarkupTool; readonly color?: string; readonly widthMm?: number;
  readonly closed?: boolean; readonly smartShape?: MarkupSmartShape;
  readonly status?: MarkupStatus; readonly author?: string; readonly note?: string;
}
export type MarkupRevisionStatus = "proposed" | "accepted" | "dismissed";
/** A change attached to a markup: what it does, and the script or commands that make it. */
export interface MarkupRevisionSpec {
  readonly summary: string; readonly scriptSource?: string; readonly label?: string;
  readonly commands?: readonly Readonly<Record<string, unknown>>[]; readonly params?: Readonly<Record<string, unknown>>;
  readonly targetElementIds?: readonly string[]; readonly proposedBy?: string; readonly proposedAt?: string; readonly appliedAtRevision?: number;
}
export interface AttachMarkupRevisionSpec {
  readonly summary: string; readonly scriptSource?: string; readonly label?: string;
  readonly commands?: readonly Readonly<Record<string, unknown>>[]; readonly params?: Readonly<Record<string, unknown>>;
  readonly targetElementIds?: readonly string[]; readonly proposedBy?: string; readonly proposedAt?: string; readonly appliedAtRevision?: number;
  readonly revisionStatus?: MarkupRevisionStatus;
}
/** at: the point it points to; labelAt: where the text lands (default 24 mm right, 16 mm up). */
export interface CalloutMarkupSpec {
  readonly id?: string; readonly at: PaperPointInput; readonly labelAt?: PaperPointInput; readonly text: string;
  readonly color?: string; readonly widthMm?: number; readonly author?: string; readonly status?: MarkupStatus;
  readonly revision?: MarkupRevisionSpec; readonly revisionStatus?: MarkupRevisionStatus;
}
/** headLengthMm: arrowhead size on paper (default 6 mm). */
export interface ArrowMarkupSpec {
  readonly id?: string; readonly from: PaperPointInput; readonly to: PaperPointInput; readonly headLengthMm?: number; readonly note?: string;
  readonly color?: string; readonly widthMm?: number; readonly author?: string; readonly status?: MarkupStatus;
  readonly revision?: MarkupRevisionSpec; readonly revisionStatus?: MarkupRevisionStatus;
}
/** scallopMm: arc size on paper (default 8 mm). */
export interface CloudMarkupSpec {
  readonly id?: string; readonly min: PaperPointInput; readonly max: PaperPointInput; readonly scallopMm?: number; readonly note?: string;
  readonly color?: string; readonly widthMm?: number; readonly author?: string; readonly status?: MarkupStatus;
  readonly revision?: MarkupRevisionSpec; readonly revisionStatus?: MarkupRevisionStatus;
}
/** Either points, or a band from one point to another. */
export interface HighlightMarkupSpec {
  readonly id?: string; readonly points?: readonly PaperPointInput[]; readonly from?: PaperPointInput; readonly to?: PaperPointInput;
  readonly color?: string; readonly widthMm?: number; readonly opacity?: number; readonly note?: string; readonly author?: string; readonly status?: MarkupStatus;
}
/** radiusMm: pin size on paper (default 4 mm). */
export interface CommentMarkupSpec {
  readonly id?: string; readonly at: PaperPointInput; readonly text: string; readonly radiusMm?: number;
  readonly color?: string; readonly widthMm?: number; readonly author?: string; readonly status?: MarkupStatus;
  readonly revision?: MarkupRevisionSpec; readonly revisionStatus?: MarkupRevisionStatus;
}
/** What routes.legalAngles needs: the run's domain, and its system and size when known. */
export interface RunAngleConstraintsInput {
  readonly domain: Extract<EditCommand, { type: "route_run" }>["domain"]; readonly systemKind?: string; readonly size?: RunSize;
  /** Elbow turns to allow instead (degrees), e.g. [45, 90]. */
  readonly discreteTurnAngles?: readonly number[];
  /** Optional working-angle frame in degrees (rotates legal plan headings into the building's rotated axes). */
  readonly workFrameDeg?: number;
}
/** The plan headings and elbow turns a run may take, in degrees. The step and turn lists are empty when any angle goes. */
export interface LegalRunAngles {
  readonly allowsAnyAngle: boolean; readonly arbitraryHeadings?: true; readonly turnAnglesDeg: readonly number[]; readonly planStepsDeg: readonly number[];
  readonly headingsDeg: readonly number[]; readonly maxTurnDeg: number;
  readonly workFrameDeg?: number;
}
/** Compact summary of one linked IFC/architectural reference model available on this slice. */
export interface LinkedModelSummary {
  readonly id: string;
  readonly name: string;
  readonly format: "ifc" | "linked";
  readonly source: "host" | "model_reference";
  readonly revision?: string;
  readonly elementCount: number;
  readonly wallCount: number;
  readonly openingCount: number;
  readonly spaceCount: number;
  readonly levelCount: number;
}
export type ViewKind = Extract<EditCommand, { type: "create_view" }>["viewType"];
export type ViewCategory = NonNullable<Extract<EditCommand, { type: "set_view_properties" }>["props"]["hiddenCategories"]>[number];
/** How one category draws in a view, as the view stores it. */
export interface ViewCategoryOverride {
  readonly visible?: boolean; readonly halftone?: boolean;
  readonly lineWeights?: { readonly cut?: SystemLineWeight; readonly projection?: SystemLineWeight };
  readonly pattern?: string; readonly colour?: string; readonly planSymbol?: boolean; readonly maskBeneath?: boolean;
  readonly transparency?: number; readonly detailLevel?: DetailLevel; readonly singleLineBelowMm?: number;
}
export interface ViewTemplateSummary {
  readonly id: string; readonly name: string; readonly description: string | null;
  /** Empty: any view type. */
  readonly viewTypes: readonly ViewKind[]; readonly locks: readonly ViewTemplateLockKey[];
  readonly sourceLibraryId: string | null; readonly boundViewIds: readonly string[];
}
/** A view's settings after its view template. null: not set. Heights in mm. */
export interface ViewSettingsReport {
  readonly id: string; readonly name: string; readonly viewType: ViewKind;
  readonly viewTemplateId: string | null; readonly viewTemplateName: string | null; readonly lockedGroups: readonly ViewTemplateLockKey[];
  readonly level: string | null; readonly discipline: string | null; readonly scale: number | null;
  readonly browserGroup: string | null; readonly sortOrder: number | null;
  readonly siteImagery: { readonly opacityPct: number; readonly halftone: boolean } | null;
  readonly viewRange: {
    readonly viewTopRef: "associated_level" | "level_above" | "unlimited" | null; readonly viewTopMm: number | null;
    readonly cutHeightMm: number | null; readonly viewBottomMm: number | null; readonly viewDepthMm: number | null; readonly showFloorUnderlay: boolean;
    readonly effectiveLowMm: number | null; readonly effectiveHighMm: number | null; readonly autoTopDescription: string | null;
  };
  readonly detailLevel: DetailLevel | null; readonly visualStyle: "wireframe" | "hidden_line" | "shaded" | "shaded_edges" | "realistic" | null;
  readonly offsetStackedRuns: boolean; readonly stackedRunSpacingMm: number; readonly stackedRunCallout: boolean;
  readonly hiddenCategories: readonly ViewCategory[]; readonly hiddenElementIds: readonly string[];
  readonly categoryOverrides: Readonly<Record<string, ViewCategoryOverride>>;
}
export interface StandardNoteSetSummary {
  readonly id: string; readonly discipline: "electrical" | "mechanical" | "plumbing" | "fire_protection" | "architecture" | "structure";
  readonly title: string; readonly codeBasis: string; readonly noteCount: number; readonly firstNote: string;
}
/** excludeNumbers: 1-based numbers of the set's notes to leave out. */
export interface FormatStandardNoteOptions { readonly title?: string; readonly extraNotes?: readonly string[]; readonly excludeNumbers?: readonly number[] }
/** Options for placing a keynote (Plan Reference Note) tag on an element in a view. */
export interface KeynoteTagSpec {
  readonly id?: string; readonly view: string; readonly element: string; readonly key?: string;
  readonly at: { readonly x: Measure; readonly y: Measure };
  readonly leader?: boolean; readonly elbow?: "auto" | { readonly x: Measure; readonly y: Measure };
  readonly mask?: boolean; readonly textSizeMm?: number;
}
/** Shared optional graphics overrides for sheet tables (schedules, keynotes, legends, and calc blocks). */
export type KeynoteBadgeShape = "box" | "hex" | "circle" | "plain";
export interface SheetTableGraphics {
  readonly border?: "box" | "header_only" | "none";
  readonly rowDivider?: "solid" | "hairline" | "none";
  readonly columnDivider?: "solid" | "hairline" | "none";
  readonly headerFill?: "none" | "light" | "solid";
  readonly zebraStripe?: boolean;
  readonly titleAlign?: "left" | "center";
  readonly textSizeMm?: number;
  readonly maxWidthMm?: number;
  readonly columns?: 1 | 2;
  readonly cellPaddingMm?: number;
}
export interface FormScheduleSpec {
  readonly kind: string;
  readonly name?: string;
  readonly element?: string | { readonly id: string };
  readonly elementId?: string | { readonly id: string };
  readonly rules?: string;
  readonly graphics?: SheetTableGraphics;
  readonly id?: string;
}
/** Options for placing a live sheet Keynote List (Plan Reference Notes table) onto a sheet. */
export interface KeynoteListOptions {
  readonly id?: string; readonly title?: string; readonly tableId?: string; readonly tableName?: string;
  readonly keynotes: readonly { readonly key: string; readonly text: string; readonly group?: string }[];
  readonly textSize?: Measure;
  readonly keyBadge?: KeynoteBadgeShape; readonly showGroups?: boolean; readonly showColumnHeaders?: boolean;
  readonly graphics?: SheetTableGraphics;
}
/** Specification for a static custom-rows schedule view (source.kind === "static"). */
export interface StaticTableSpec {
  readonly id?: string;
  readonly name: string;
  readonly columns: readonly { readonly key: string; readonly label: string; readonly align?: "left" | "center" | "right"; readonly widthMm?: number }[];
  readonly rows: readonly Readonly<Record<string, string | number | boolean | null>>[];
  readonly footerNotes?: readonly string[];
  readonly graphics?: SheetTableGraphics;
}
/** Options for placing a multi-column CSI specification / general notes sheet block (table.kind === "spec_sheet"). */
export interface PlaceSpecSheetOptions {
  readonly id?: string;
  readonly title: string;
  readonly columns?: 2 | 3 | 4;
  readonly columnGapMm?: number;
  readonly maxHeightMm?: number;
  readonly widthMm?: number;
  readonly textSize?: Measure;
  readonly sections: readonly { readonly code?: string; readonly heading: string; readonly paragraphs: readonly string[] }[];
  readonly graphics?: SheetTableGraphics;
}
/** A live legend of the model's systems, rise/drop symbols and part symbols. Defaults: every system and part, hairline rows grouped by section, sorted by name, one column, 2 mm text. */
export interface PlaceLegendOptions {
  readonly id?: string; readonly title?: string; readonly discipline?: string;
  readonly includeSystems?: boolean | readonly string[];
  readonly includeRiseDrop?: boolean | readonly ("elbow_up" | "elbow_down" | "tee_up" | "tee_down" | "up_and_down")[];
  readonly riseDropDetail?: "auto" | "single_line" | "double_line";
  readonly includeParts?: boolean; readonly includeCategories?: readonly string[]; readonly excludeCategories?: readonly string[];
  readonly showQuantities?: boolean; readonly groupBy?: "section" | "category" | "system" | "none";
  readonly sortBy?: "name" | "mark" | "category" | "quantity"; readonly showDescriptions?: boolean;
  readonly lineSeparator?: "solid" | "hairline" | "none"; readonly columns?: 1 | 2; readonly monochromeLines?: boolean; readonly textSize?: Measure;
  readonly graphics?: SheetTableGraphics;
}
/** A detail view linked to an element; refCode reads like "1/P-501", or the view's name before it is on a sheet. */
export interface LinkedDetailRef {
  readonly viewId: string; readonly viewName: string; readonly sheetId: string | null; readonly sheetNumber: string | null;
  readonly detailNumber: string | null; readonly refCode: string; readonly linkKind: "element" | "system";
}
export interface LinkedDetailElementRef { readonly elementId: string; readonly label: string; readonly kind: string; readonly linkKind: "element" | "system" }
/** One item on a sheet and its box, paper mm. */
export interface SheetLayoutItemBox {
  readonly id: string; readonly kind: "viewport" | "legend" | "calc" | "block" | "note"; readonly label: string;
  readonly box: { readonly xMm: number; readonly yMm: number; readonly widthMm: number; readonly heightMm: number };
}
/** The size a view prints at, paper mm; scale null for a live diagram or schedule (it prints at its own size). placed.box: its printed frame on its sheet. */
export interface PrintedSize {
  readonly viewId: string; readonly widthMm: number; readonly heightMm: number; readonly scale: number | null;
  readonly placed: { readonly viewportId: string; readonly sheetId: string; readonly box: { readonly xMm: number; readonly yMm: number; readonly widthMm: number; readonly heightMm: number } } | null;
}
export interface SheetLayoutInspection {
  readonly sheetId: string; readonly sheetNumber: string; readonly paper: { readonly widthMm: number; readonly heightMm: number };
  readonly drawingArea: { readonly xMm: number; readonly yMm: number; readonly widthMm: number; readonly heightMm: number };
  readonly items: readonly SheetLayoutItemBox[];
  readonly overlaps: readonly { readonly a: string; readonly b: string; readonly overlapAreaMm2: number }[];
  readonly outOfBounds: readonly { readonly id: string; readonly reason: string }[];
}
export type TitleBlockLength = Measure | number;
export interface TitleBlockGraphicSlotSpec {
  readonly kind: "graphic"; readonly height?: TitleBlockLength; readonly heightMm?: number; readonly width?: TitleBlockLength; readonly widthMm?: number; readonly label?: string;
  readonly lines?: readonly { readonly x1: TitleBlockLength; readonly y1: TitleBlockLength; readonly x2: TitleBlockLength; readonly y2: TitleBlockLength; readonly weightMm?: number; readonly color?: string; readonly dashed?: boolean }[];
  readonly rects?: readonly { readonly x: TitleBlockLength; readonly y: TitleBlockLength; readonly width: TitleBlockLength; readonly height: TitleBlockLength; readonly fill?: string; readonly stroke?: string; readonly weightMm?: number }[];
  readonly polygons?: readonly { readonly points: readonly { readonly x: TitleBlockLength; readonly y: TitleBlockLength }[]; readonly fill?: string; readonly stroke?: string; readonly weightMm?: number }[];
  readonly texts?: readonly { readonly text?: string; readonly field?: string; readonly template?: string; readonly x: TitleBlockLength; readonly y: TitleBlockLength; readonly capMm?: number; readonly cap?: TitleBlockLength; readonly anchor?: "start" | "middle" | "end"; readonly font?: "display" | "displayBold" | "body"; readonly color?: string; readonly bold?: boolean; readonly maxWidthMm?: number; readonly maxWidth?: TitleBlockLength; readonly uppercase?: boolean }[];
  /** Pictures (PNG/JPEG data: URIs of at most 64,000 characters), at most 4: top-left in mm from the slot's top-left (y down); give width and/or height (the other follows the picture's shape; both: fit inside, or stretch with keepAspect: false). Cut to the slot. */
  readonly images?: readonly TitleBlockGraphicImageSpec[];
}
export interface TitleBlockGraphicImageSpec { readonly uri: string; readonly x: TitleBlockLength; readonly y: TitleBlockLength; readonly width?: TitleBlockLength; readonly height?: TitleBlockLength; readonly keepAspect?: boolean; readonly name?: string }
/** A title block font face the host serves (documents.titleBlockFonts), ready for a title block definition's fonts. */
export interface TitleBlockFontFace { readonly family: string; readonly weight: number; readonly file: string; readonly capHeight: number }
export interface SheetPdfSpec {
  /** Original PDF as a base64 data URI, one-based page and full displayed page width divided by height. */
  readonly uri: string;
  readonly page: number;
  readonly aspect: number;
  readonly crop?: { left: number; top: number; right: number; bottom: number };
  readonly at: SheetPoint;
  readonly width: Measure;
  readonly name?: string;
  readonly id?: string;
}

/** A picture for documents.placeImage: a PNG/JPEG data: URI (at most 200,000 characters; SVG refused), its top-left corner on the sheet (paper mm, y down), and a width and/or height. */
export interface SheetImageSpec {
  readonly uri: string; readonly at: SheetPoint; readonly width?: Measure; readonly height?: Measure;
  /** With both width and height: fit inside from the top-left (default true), or stretch (false). */
  readonly keepAspect?: boolean; readonly name?: string; readonly id?: string;
}
/** What documents.placeImage placed; dpi is its resolution at the printed size (300+ prints crisp). */
export interface PlacedSheetImage { readonly id: string; readonly widthMm: number; readonly heightMm: number; readonly widthPx: number; readonly heightPx: number; readonly dpi: number }
export interface PictureInfo { readonly mime: "image/png" | "image/jpeg"; readonly widthPx: number; readonly heightPx: number; readonly bytes: number }
export interface TitleBlockDefinitionSpec {
  readonly borderStyles?: Partial<Record<"left" | "top" | "right" | "bottom" | "strip", "solid" | "dashed" | "hidden">>;
  readonly alignmentGuides?: { columns: number; rows: number; centerlines: boolean };
  readonly paperName?: string; readonly paper?: { readonly width: TitleBlockLength; readonly height: TitleBlockLength }; readonly paperMm?: { readonly x: number; readonly y: number };
  readonly margins?: { readonly top?: TitleBlockLength; readonly right?: TitleBlockLength; readonly bottom?: TitleBlockLength; readonly left?: TitleBlockLength };
  readonly orientation?: "right" | "bottom"; readonly stripWidth?: TitleBlockLength; readonly stripWidthMm?: number; readonly stripHeight?: TitleBlockLength; readonly stripHeightMm?: number;
  readonly colors?: { readonly ink?: string; readonly label?: string; readonly accent?: string; readonly tint?: string };
  /** Faces from documents.titleBlockFonts (only faces the host serves print). */
  readonly fonts?: { readonly display?: TitleBlockFontFace; readonly displayBold?: TitleBlockFontFace; readonly body?: TitleBlockFontFace };
  readonly lines?: { readonly borderMm?: number; readonly dividerMm?: number; readonly ruleMm?: number; readonly accentRuleMm?: number };
  readonly slots: readonly (TitleBlockGraphicSlotSpec | Record<string, unknown>)[];
}
export type TitleBlockDefinitionRef = Record<string, unknown>;
/** Defaults: id disc-<equipment id>, mark SD-<equipment mark>, a non-fused NEMA 3R/1 switch for ratingA (30 A), 900 mm to the side of the equipment at its height. */
export interface InsertDisconnectSpec {
  readonly disconnectId?: string; readonly mark?: string; readonly typeId?: string; readonly fused?: boolean;
  readonly offset?: { readonly x?: Measure | number; readonly y?: Measure | number }; readonly height?: Measure | number;
  /** The panel that feeds it, when the equipment has no circuit yet, and the breaker positions there. */
  readonly sourceId?: string; readonly positions?: readonly number[];
  readonly ratingA?: number; readonly downstreamLinkId?: string;
}
export interface InsertDisconnectResult {
  readonly disconnectId: string; readonly mark: string; readonly typeId: string; readonly upstreamLinkId: string | null; readonly downstreamLinkId: string;
}
/** outfall: the outfall or sewer manhole's id or mark; omit it to check every outfall. */
/** Fall per horizontal run. The source identifies the design detail or the adopted criterion. */
export interface FallBasis {
  readonly drop: Measure;
  readonly per: Measure;
  readonly source: string;
}
export interface DrainFallSpec {
  readonly segment: string;
  readonly upstream: "start" | "end";
  readonly downstream: "start" | "end";
  readonly design?: FallBasis;
  readonly minimum?: FallBasis;
}
export interface DrainFallReport {
  readonly segment: string;
  readonly upstream: "start" | "end";
  readonly downstream: "start" | "end";
  readonly planMm: number;
  readonly modelledDropMm: number;
  readonly modelledRatio: number | null;
  readonly design: { readonly ratio: number; readonly source: string } | null;
  readonly minimum: { readonly ratio: number; readonly source: string } | null;
  readonly designAgainstMinimum: "meets" | "short" | "unknown";
  readonly modelAgainstDesign: "meets" | "short" | "unknown";
}

export interface OutfallReportOptions { readonly outfall?: string; readonly plumbingEdition?: string; readonly plumbing_edition?: string; readonly state?: string }
export interface OutfallReportFinding {
  readonly code: string; readonly message: string; readonly selectIds: readonly string[];
  readonly fix?: { readonly label: string; readonly places: string; readonly at: string };
}
/** One fixture branch to an outfall: its flood rim and the invert downstream, mm. */
export interface OutfallBranchAudit {
  readonly headSegmentId: string; readonly fixtureId: string | null; readonly fixtureMark: string | null;
  readonly levelId: string | null; readonly levelName: string | null; readonly floodRimMm: number | null;
  readonly floodRimSource: "fixture_rim" | "part_offset" | "floor"; readonly downstreamInvertMm: number | null;
  readonly protectedByValve: boolean; readonly findings: readonly OutfallReportFinding[];
}
export interface OutfallAuditSummary {
  readonly outfallId: string; readonly label: string; readonly invertMm: number | null; readonly rimMm: number | null;
  readonly backwater: boolean; readonly branches: readonly OutfallBranchAudit[]; readonly findings: readonly OutfallReportFinding[];
}
export interface OutfallReport {
  readonly ok: boolean; readonly outfalls: readonly OutfallAuditSummary[]; readonly totalBranches: number;
  readonly findingCount: number; readonly findings: readonly OutfallReportFinding[]; readonly issues: readonly string[];
}
/** A row of the person's fixture table: from this occupant load up, this many of each group (wc, lavatory, or their own). */
export interface FixtureTableRow { readonly fromOccupants: number; readonly required: Readonly<Record<string, number>> }
/** occupantLoad: a number with occupantLoadSource, or "spaces" to sum stated occupants, counting sub-rooms in place of a split parent. table: rows and their source; the kit ships none. groups: connection types per group (defaults wc WC-FT/WC-FV, lavatory LAV/HS). */
export interface RequiredFixturesSpec {
  readonly occupantLoad: number | "spaces"; readonly occupantLoadSource?: string;
  readonly table: { readonly source: string; readonly rows: readonly FixtureTableRow[] };
  readonly groups?: Readonly<Record<string, readonly string[]>>;
}
/** modelled: null when no connection type is mapped to the group (unknown, not zero). */
export interface RequiredFixtureGroup { readonly group: string; readonly required: number; readonly modelled: number | null; readonly designators: readonly string[]; readonly status: "meets" | "short" | "unknown" }
export interface RequiredFixturesResult {
  /** Existing and new work at completion of this active phase. */
  readonly phaseId: string;
  readonly occupantLoad: number | null; readonly occupantLoadSource: string; readonly tableSource: string; readonly row: number | null;
  readonly groups: readonly RequiredFixtureGroup[]; readonly findings: readonly string[]; readonly status: "meets" | "short" | "unknown";
}
export type ServiceAmenityKind = "pool" | "clubhouse" | "fitness" | "retail" | "other";
export type SewerRateBasis = "swimmer" | "person" | "per_1000_ft2" | "each";
/** One dwelling type's overrides; the rest come from its name (bedrooms) and the project's UNIT-<type> load template. */
export interface ServiceUnitTypeSpec {
  readonly bedrooms?: number; readonly wsfu?: number; readonly fixtures?: Readonly<Record<string, number>>;
  readonly templateKey?: string; readonly sewerGpd?: number;
}
/** area: an area measure or square feet; persons: swimmers (pool) or users per day. */
export interface ServiceAmenitySpec {
  readonly kind: ServiceAmenityKind; readonly label?: string; readonly area?: Measure | number; readonly persons?: number; readonly count?: number;
  readonly wsfu?: number; readonly fixtures?: Readonly<Record<string, number>>; readonly templateKey?: string; readonly sewerGpd?: number; readonly waterGpd?: number;
}
/** The utility's or jurisdiction's sewer rates; source is cited where supplied rates are used. */
export interface ServiceSewerRatesSpec {
  readonly source: string; readonly gpdPerPerson?: number; readonly personsPerBedroom?: number; readonly gpdPerBedroom?: number; readonly studioBedrooms?: number;
  readonly uses?: Partial<Record<ServiceAmenityKind, { readonly gpd: number; readonly per: SewerRateBasis; readonly clause?: string }>>;
}
/** unitMix absent: read from the model's unit spaces (Unit 1BR, 2 Bedroom, Studio). table: place the summary on a sheet. */
export interface ServiceDemandSpec {
  readonly unitMix?: Readonly<Record<string, number>>; readonly fromSpaces?: boolean; readonly spaceIds?: readonly string[]; readonly unitTypes?: Readonly<Record<string, ServiceUnitTypeSpec>>;
  readonly amenities?: readonly ServiceAmenitySpec[]; readonly sewerRates?: ServiceSewerRatesSpec; readonly peakFactor?: number; readonly waterToSewerRatio?: number;
  readonly curve?: "ashrae_a" | "ashrae_b" | "ashrae_c" | "ashrae_d" | "ipc_e_tank" | "ipc_e_valve" | "firm" | "legacy_fit";
  readonly buildingType?: "restaurant" | "hospital" | "nursing_home" | "dormitory" | "hotel" | "motel" | "apartment" | "office" | "school" | "other";
  readonly curvePoints?: readonly { readonly wsfu: number; readonly gpm: number }[]; readonly curveNote?: string;
  readonly meterSchedule?: readonly { readonly size: string; readonly sizeIn: number; readonly maxGpm: number }[]; readonly meterScheduleSource?: string;
  readonly serviceMaterial?: string; readonly serviceSpec?: string; readonly maxVelocityFps?: number;
  /** Place a "Utility demand summary" static table on this sheet (sheet id or number; "at" is paper mm from the top-left). Its view is named "UTILITY DEMAND SUMMARY (<sheet number>)" unless "name" is given; view names are unique in a model. */
  readonly table?: { readonly sheet: string; readonly at: { readonly x: Measure; readonly y: Measure }; readonly name?: string; readonly id?: string };
}
export interface ServiceDemandRow {
  readonly kind: "dwelling" | ServiceAmenityKind; readonly label: string; readonly source: string; readonly spaceIds: readonly string[];
  readonly count: number; readonly bedrooms: number | null; readonly wsfuEach: number | null; readonly wsfu: number; readonly wsfuSource: string;
  readonly sewerGpd: number; readonly sewerBasis: string; readonly waterGpd: number; readonly cites: readonly string[];
}
export interface ServiceDemandReport {
  readonly ok: boolean; readonly rows: readonly ServiceDemandRow[]; readonly dwellingUnits: number; readonly bedrooms: number;
  readonly water: {
    readonly totalWsfu: number; readonly curve: string; readonly peakGpm: number; readonly beyondCurve: boolean; readonly averageDayGpd: number; readonly averageDayGpm: number;
    readonly meter: { readonly size: string; readonly maxGpm: number; readonly source: string } | null;
    readonly service: { readonly size: string; readonly nominalIn: number; readonly material: string; readonly velocityFps: number; readonly maxVelocityFps: number; readonly governs: string } | null;
  };
  readonly sewer: { readonly averageGpd: number; readonly averageGpm: number; readonly population: number; readonly peakFactor: number; readonly peakFactorMethod: string; readonly peakGpd: number; readonly peakGpm: number; readonly rates: string };
  readonly citations: readonly string[]; readonly notes: readonly string[];
  readonly issues: readonly { readonly severity: "error" | "warning" | "info"; readonly message: string }[];
  readonly table: { readonly columns: ReadonlyArray<{ readonly key: string; readonly label: string; readonly align?: "left" | "center" | "right" }>; readonly rows: ReadonlyArray<Readonly<Record<string, string>>>; readonly footerNotes: readonly string[] };
  readonly tableViewId: string | null; readonly viewportId: string | null;
}
export interface WaterFlowTestSpec {
  readonly staticPsi: number; readonly residualPsi: number; readonly testGpm: number;
  readonly elevationFt?: number; readonly safetyMarginPsi?: number; readonly testedAt?: string; readonly location?: string;
}
export interface DhwrDesignSpec {
  readonly deltaTF?: number; readonly heatLossBtuPerHrFt?: number; readonly maxVelocityFps?: number; readonly minVelocityFps?: number;
  readonly supplyTempF?: number; readonly returnTempF?: number; readonly pumpGpm?: number; readonly pumpHeadFt?: number;
  readonly bufferTankGal?: number; readonly aquastatLowF?: number; readonly aquastatHighF?: number;
}
export interface PlumbingSystemDesignSpec {
  readonly name?: string; readonly sizingMode?: "check" | "auto" | null;
  readonly demandCurve?: "ashrae_a" | "ashrae_b" | "ashrae_c" | "ashrae_d" | "ipc_e_tank" | "ipc_e_valve" | "firm" | "legacy_fit" | null;
  readonly fuel?: "natural" | "natural_gas" | "propane";
  readonly inletPressure?: Measure | number; readonly inletPressureInWc?: number; readonly inletPressurePsi?: number;
  readonly allowableDrop?: Measure | number; readonly allowableDropInWc?: number; readonly allowableDropPsi?: number;
  readonly gasSizing?: "longest_length" | "longest_run" | "branch_length" | "actual_length";
  readonly gasEquation?: "spitzglass" | "mueller"; readonly specificGravity?: number; readonly heatingValueBtuPerCf?: number;
  readonly staticPressure?: Measure | number; readonly staticPressurePsi?: number; readonly supplyPressurePsi?: number;
  readonly fixedLosses?: Measure | number; readonly fixedLossesPsi?: number;
  readonly minFixturePressure?: Measure | number; readonly minFixturePressurePsi?: number;
  readonly maxVelocityFps?: number; readonly waterTempF?: number; readonly hazenC?: number;
  readonly frictionMethod?: "hazen_williams" | "darcy"; readonly fittingMethod?: "k" | "equivalent_length";
  readonly demandMethod?: "table" | "hunter_formula" | "flow_is_gpm";
  readonly demandTable?: readonly { readonly fu: number; readonly gpm: number }[];
  readonly fixtureTable?: readonly { readonly fixture: string; readonly wsfu?: number; readonly dfu?: number; readonly mbh?: number }[];
  readonly flowTest?: WaterFlowTestSpec; readonly dhwr?: DhwrDesignSpec;
  readonly rainfallInPerHr?: number;
  readonly slopes?: readonly { readonly maxNominalIn: number; readonly inPerFt: number }[];
  readonly fillRatio?: number; readonly manningN?: number;
  readonly capacityTable?: readonly { readonly nominalIn: number; readonly inPerFt?: number; readonly maxDfu: number }[];
  readonly insulation?: { readonly thickness: Measure | number; readonly material?: string; readonly rValue?: number } | null;
}
export interface PlumbingSizeSystemSpec {
  readonly system: string; readonly apply?: boolean; readonly allowSmaller?: boolean; readonly strict?: boolean;
  readonly method?: "longest_length" | "branch_length"; readonly elementId?: string;
  /** plumbing_edition / fuel_gas_edition (the names a calc refusal gives) work too. */
  readonly plumbingEdition?: string; readonly plumbing_edition?: string; readonly fuelGasEdition?: string; readonly fuel_gas_edition?: string; readonly state?: string; readonly idPrefix?: string;
}
export interface PlumbingPipeSizeChange {
  readonly segmentId: string; readonly label: string; readonly currentIn: number | null; readonly currentLabel: string | null;
  readonly proposedIn: number; readonly proposedLabel: string; readonly change: "up" | "down" | "same"; readonly applied: boolean;
  readonly zoneId?: string; readonly governs?: string; readonly role?: string; readonly carries?: string;
  /** Vent: 906.1 "stack_vent" | "vent_stack" | "vent_header" (904.5), or 906.2 "individual_vent" | "branch_vent" | "relief_vent". */
  readonly ventKind?: "stack_vent" | "vent_stack" | "vent_header" | "individual_vent" | "branch_vent" | "relief_vent";
  /** Vent: DFU sized on (stack vents and headers: the stacks' DFU at their base), developed length (ft) and the stacks served. */
  readonly dfu?: number; readonly developedLengthFt?: number; readonly stacks?: readonly string[];
}
export interface PlumbingSizeSystemResult {
  readonly ok: boolean; readonly systemId: string; readonly systemName: string; readonly systemKind: string;
  readonly calcId: "plumbing.gas_system" | "plumbing.size_system"; readonly applied: boolean; readonly appliedCount: number;
  readonly changes: readonly PlumbingPipeSizeChange[]; readonly proposals: readonly PlumbingPipeSizeChange[];
  readonly skipped: readonly { readonly segmentId: string; readonly reason: string }[];
  readonly findings: readonly { readonly code?: string; readonly severity: string; readonly message: string; readonly elementId?: string }[];
  readonly issues: readonly { readonly severity: string; readonly message: string; readonly elementIds: readonly string[] }[]; readonly summary: string;
  readonly totalMbh?: number; readonly totalLoad?: number; readonly designGpm?: number | null; readonly allowablePsiPer100Ft?: number | null;
  readonly zones?: readonly unknown[]; readonly reason?: string; readonly raw: unknown;
}
export interface PlumbingCodeRulesSpec {
  readonly codeBasis?: string;
  readonly reset?: boolean;
  readonly cleanouts?: {
    readonly maxSpacingFt?: number; readonly maxSpacingSmallDrainFt?: number;
    readonly spacingBySize?: readonly { readonly maxNominalIn: number; readonly spacingFt: number }[];
    readonly maxDirectionChangeDeg?: number; readonly requireAtStackBase?: boolean; readonly requireAtBuildingExit?: boolean;
    /** IPC 708.1.4: the cleanout at one change of direction serves the changes in this run after it (ft, default 40). */
    readonly directionChangeRunFt?: number;
    /** Upper terminal of each horizontal drain (UPC 707.4); default by codeBasis. requireAtStackBase defaults on only for IPC 2015 and earlier (708.3.4). */
    readonly requireAtUpperEnd?: boolean;
    /** Count cleanout equivalents (IPC 708.1.6): a water closet, a removable P-trap for drains up to one size larger (708.1.5 Ex. 1). Default true. */
    readonly creditEquivalents?: boolean;
    readonly existingClearanceFt?: number;
  };
  readonly venting?: {
    readonly wetVentMaxDfuBySizeIn?: Readonly<Record<string, number>>;
    readonly circuitVentMaxFixtures?: number; readonly circuitVentMinSizeIn?: number; readonly circuitVentRequireReliefVent?: boolean;
    readonly islandVentProhibitWaterCloset?: boolean; readonly islandVentRequireReturnVent?: boolean; readonly islandVentRequireCleanout?: boolean;
    readonly stackVentMaxStories?: number; readonly stackVentMaxDfu?: number;
    /** IPC Table 909.1: most developed length (ft) from trap weir to vent, by trap size in inches; replaces the table whole. */
    readonly trapToVentMaxFtByTrapIn?: Readonly<Record<string, number>>;
    readonly trapArmMaxFallDiameters?: number; readonly backToBackWcMinIn?: number; readonly fixtureOutletToTrapMaxIn?: number; readonly wetVentMaxUpstreamFixtures?: number;
    readonly dryVentMinRiseAboveFloodRimIn?: number; readonly aavMinAboveDrainIn?: number; readonly aavStackMinAboveFloodRimIn?: number;
    readonly aavRequireSameFloor?: boolean; readonly aavRequireOpenAirVent?: boolean; readonly ventUpsizeOverFt?: number;
  };
  readonly water?: {
    readonly maxColdVelocityFps?: number; readonly maxHotVelocityFps?: number; readonly maxDhwrVelocityFps?: number;
    readonly maxStaticPressurePsi?: number;
  };
  readonly drainage?: {
    readonly minSlopes?: readonly { readonly maxNominalIn: number; readonly inPerFt: number }[];
    readonly vtrIntakeHorizClearanceFt?: number; readonly vtrIntakeVertClearanceFt?: number;
  };
}
export interface PlumbingCodeRulesResolved {
  readonly codeBasis: string; readonly configured: boolean;
  readonly cleanouts: {
    readonly maxSpacingFt: number; readonly maxSpacingSmallDrainFt: number;
    readonly spacingBySize: readonly { readonly maxNominalIn: number; readonly spacingFt: number }[];
    readonly maxDirectionChangeDeg: number; readonly requireAtStackBase: boolean; readonly requireAtBuildingExit: boolean;
    readonly directionChangeRunFt: number; readonly requireAtUpperEnd: boolean; readonly creditEquivalents: boolean;
    readonly existingClearanceFt: number;
  };
  readonly venting: {
    readonly wetVentMaxDfuBySizeIn: Readonly<Record<string, number>>;
    readonly circuitVentMaxFixtures: number; readonly circuitVentMinSizeIn: number; readonly circuitVentRequireReliefVent: boolean;
    readonly islandVentProhibitWaterCloset: boolean; readonly islandVentRequireReturnVent: boolean; readonly islandVentRequireCleanout: boolean;
    readonly stackVentMaxStories: number | null; readonly stackVentMaxDfu: number | null;
    readonly trapToVentMaxFtByTrapIn: Readonly<Record<string, number>>;
    readonly trapArmMaxFallDiameters: number; readonly backToBackWcMinIn: number; readonly fixtureOutletToTrapMaxIn: number; readonly wetVentMaxUpstreamFixtures: number;
    readonly dryVentMinRiseAboveFloodRimIn: number; readonly aavMinAboveDrainIn: number; readonly aavStackMinAboveFloodRimIn: number;
    readonly aavRequireSameFloor: boolean; readonly aavRequireOpenAirVent: boolean; readonly ventUpsizeOverFt: number;
  };
  readonly water: {
    readonly maxColdVelocityFps: number; readonly maxHotVelocityFps: number; readonly maxDhwrVelocityFps: number;
    readonly maxStaticPressurePsi: number;
  };
  readonly drainage: {
    readonly minSlopes: readonly { readonly maxNominalIn: number; readonly inPerFt: number }[];
    readonly vtrIntakeHorizClearanceFt: number; readonly vtrIntakeVertClearanceFt: number;
  };
}
export type PlumbingAccessoryKind = "gas_regulator" | "regulator" | "gas_shutoff" | "gas_cock" | "drip_leg" | "sediment_trap" | "gas_union" | "ball_valve" | "shutoff_valve" | "gate_valve" | "check_valve" | "balancing_valve" | "prv" | "pressure_reducing_valve" | "cleanout" | "cleanout_tee" | "cleanout_wye" | "test_tee" | "p_trap" | "union" | "coupling" | "backflow" | "rpz" | "dcva" | "pvb";
export interface GasRegulatorParams {
  readonly role?: "line" | "service" | "appliance"; readonly outletInWc?: number; readonly outletPsi?: number; readonly outletPressure?: Measure;
  readonly dropInWc?: number; readonly dropPsi?: number; readonly allowableDrop?: Measure;
  readonly vent?: "vent_limiter" | "vent_to_outdoors" | "none"; readonly capacityMbh?: number;
}
export interface PlacePlumbingAccessorySpec {
  readonly segment: string; readonly kind?: PlumbingAccessoryKind; readonly family?: string; readonly partTypeId?: string;
  readonly at?: Measure | number; readonly fromEnd?: Measure | number; readonly fraction?: number;
  readonly regulator?: GasRegulatorParams; readonly nippleLength?: Measure | number;
  readonly params?: Readonly<Record<string, number | string>>; readonly mark?: string; readonly flip?: boolean; readonly id?: string;
}
export interface PlacePlumbingAccessoryResult {
  readonly id: string; readonly segmentId: string; readonly atMm: number; readonly mode: "accessory" | "inline_part";
  readonly family?: string; readonly partTypeId?: string;
}
export interface IndirectWasteReviewSpec {
  readonly segment: string;
  readonly end: "start" | "end";
  readonly receptor?: string;
  /** Clear rectangle centred on the part insertion point, in its local axes. Rim above the part datum. */
  readonly opening?: { readonly width: Measure; readonly depth: Measure; readonly rimOffset: Measure };
  /** Bare outlet OD for this review only. Omit for listed sizes. */
  readonly outsideDiameter?: Measure;
  readonly minimumGap?: Measure;
  readonly maximumGap?: Measure;
}
export type IndirectWasteReview = {
  readonly segment: string; readonly end: "start" | "end"; readonly receptor: string | null;
} & ({ readonly status: "unverified"; readonly reason: string; readonly gap?: Measure } | {
  readonly status: "measured" | "review";
  /** Why a review is not measured: outside_opening, at_or_below_rim, below_minimum, above_maximum, or verify_direction (the end is not a plumb drop, so its projection does not show where it discharges). Empty when measured. */
  readonly reasons: readonly string[];
  readonly outsideDiameter: Measure; readonly diameterSource: "catalog" | "supplied";
  readonly gap: Measure; readonly edgeMargin: Measure; readonly offsetX: Measure; readonly offsetY: Measure;
});

export interface MarkOpenEndSpec {
  readonly segment: string; readonly end: "start" | "end";
  /** Why it stays open. At most 200 characters. */
  readonly reason?: string;
  /** Take the mark off again. */
  readonly clear?: boolean;
}

export interface ProposeCleanoutsSpec {
  readonly segments?: readonly string[]; readonly system?: string; readonly spacing?: Measure | number;
  readonly apply?: boolean; readonly idPrefix?: string;
}
export interface ProposeCleanoutsResult {
  readonly ghosts: readonly GhostPlacement[];
  readonly spots: readonly { readonly key: string; readonly segmentId: string; readonly atMm: number; readonly spot: string; readonly typeId: string; readonly reason: string }[];
  readonly summary: string; readonly passes: boolean; readonly notes: readonly string[]; readonly applied: boolean; readonly placedIds: readonly string[];
}
export type ManageStackSpec =
  | { readonly action: "name" | "create"; readonly stacks: readonly { readonly stackId?: string; readonly pipeId: string; readonly number?: string; readonly name?: string; readonly systemCode?: string; readonly serves?: string }[] }
  | { readonly action: "name" | "create"; readonly stackId?: string; readonly pipeId: string; readonly number?: string; readonly name?: string; readonly systemCode?: string; readonly serves?: string }
  | { readonly action: "edit" | "assign"; readonly stackId: string; readonly number?: string; readonly name?: string | null; readonly systemCode?: string | null; readonly serves?: string | null; readonly pipeId?: string }
  | { readonly action: "delete" | "remove"; readonly stackIds: string | readonly string[] }
  | { readonly action: "checks"; readonly baseClearanceDiameters: number | null }
  | { readonly action: "list" };
export interface ManageStackResult {
  readonly action: string; readonly stackIds?: readonly string[]; readonly stacks?: readonly unknown[]; readonly baseClearanceDiameters?: number | null;
}
export interface SetInsulationScheduleSpec {
  readonly rows: readonly { readonly systemKinds: readonly string[]; readonly belowNominal: Measure | number; readonly thickness: Measure | number; readonly material?: string }[];
  readonly source?: string; readonly sizingMode?: "check" | "auto";
  readonly buildingType?: "restaurant" | "hospital" | "nursing_home" | "dormitory" | "hotel" | "motel" | "apartment" | "office" | "school" | "other";
  readonly demandCurve?: "ashrae_a" | "ashrae_b" | "ashrae_c" | "ashrae_d" | "ipc_e_tank" | "ipc_e_valve" | "firm" | "legacy_fit";
  readonly applyToSystems?: boolean | readonly string[];
}
export interface SetInsulationScheduleResult {
  readonly saved: true; readonly rowCount: number; readonly source: string | null;
  readonly appliedSystems: readonly { readonly systemId: string; readonly updatedSegments: number }[];
}
export interface GasReportOptions { readonly method?: "longest_length" | "branch_length"; readonly elementId?: string; readonly fuelGasEdition?: string; readonly fuel_gas_edition?: string; readonly state?: string }
export interface GasSystemReport {
  readonly ok: boolean; readonly systemId: string; readonly systemName: string; readonly method: string | null; readonly totalMbh: number | null;
  readonly zones: readonly unknown[]; readonly proposals: readonly PlumbingPipeSizeChange[];
  readonly findings: readonly { readonly code?: string; readonly severity: string; readonly message: string; readonly elementId?: string }[];
  readonly issues: readonly { readonly severity: string; readonly message: string }[];
  readonly values: readonly { readonly key: string; readonly label: string; readonly value: unknown; readonly unit: string | null }[];
  readonly detail: unknown; readonly reason?: string;
}
export interface WaterReportOptions {
  readonly elementId?: string; readonly plumbingEdition?: string; readonly plumbing_edition?: string; readonly state?: string;
  readonly pressure?: {
    readonly supplyKind?: "design_minimum" | "flow_test"; readonly supplyPsi?: number; readonly meterLossPsi?: number;
    readonly backflowLossPsi?: number; readonly backflowDevice?: string; readonly tapLossPsi?: number; readonly prvLossPsi?: number;
    readonly otherLosses?: readonly { readonly label: string; readonly psi: number }[];
    readonly highestFixtureHeight?: Measure | number; readonly staticHeadPsiPerFt?: number;
    readonly criticalFixture?: string; readonly criticalFixturePsi?: number; readonly developedLength?: Measure | number;
  };
}
export interface WaterSystemReport {
  readonly ok: boolean; readonly systemId: string; readonly systemName: string; readonly totalWsfu: number | null;
  readonly designGpm: number | null; readonly curve: string | null; readonly availablePsi: number | null;
  readonly allowablePsiPer100Ft: number | null; readonly developedLengthFt: number | null;
  readonly criticalFixture: string | null; readonly criticalPressurePsi: number | null; readonly hydraulicsPass: boolean | null;
  readonly proposals: readonly PlumbingPipeSizeChange[];
  readonly findings: readonly { readonly code?: string; readonly severity: string; readonly message: string; readonly elementId?: string }[];
  readonly pressureReport: { readonly ok: boolean; readonly availablePsi: number | null; readonly allowablePsiPer100Ft: number | null; readonly values: readonly unknown[]; readonly issues: readonly { readonly severity: string; readonly message: string }[] } | null;
  readonly issues: readonly { readonly severity: string; readonly message: string; readonly elementIds: readonly string[] }[];
  readonly sizingRaw: unknown; readonly hydraulicsRaw: unknown;
}
export interface CombustionVentBranchSpec {
  readonly connectorId?: string; readonly system?: { readonly id: string; readonly kind?: string; readonly name?: string };
  readonly size?: RunSize; readonly diameter?: Measure; readonly material?: PipeMaterial; readonly domain?: "pipe" | "duct";
  readonly points?: readonly { readonly x: Measure; readonly y: Measure; readonly height?: Measure }[]; readonly height?: Measure;
  readonly termination?: { readonly x: Measure; readonly y: Measure; readonly height?: Measure };
  readonly offset?: { readonly x?: Measure; readonly y?: Measure }; readonly riseStyle?: "vertical" | "45" | "60" | "22.5"; readonly capEnd?: boolean; readonly id?: string;
  /** Open end for equipment without this connector (default: an intake starts beside the equipment, clear of its clearance zones; an exhaust on its top, or beside it toward its termination when a clearance zone covers the top). */
  readonly start?: { readonly x: Measure; readonly y: Measure; readonly height?: Measure };
}
export interface ConnectCombustionVentSpec {
  readonly equipment: string | PlacedPart; readonly level: string; readonly toLevel?: string;
  readonly termination: { readonly x: Measure; readonly y: Measure; readonly height?: Measure };
  readonly exhaust?: CombustionVentBranchSpec; readonly intake?: boolean | CombustionVentBranchSpec;
}
export interface ConnectCombustionVentResult { readonly equipmentId: string; readonly exhaust: RouteHandle; readonly intake?: RouteHandle }
export interface MechanicalSystemDesignSpec {
  readonly name?: string; readonly altitude?: Measure | number; readonly temperatureF?: number; readonly temperatureC?: number;
  readonly material?: "galvanized" | "aluminum" | "stainless" | "flex" | "fiberglass";
  readonly frictionMethod?: "colebrook" | "altshul_tsal";
  /** On the system's ducts already drawn and on new runs (null: none). */
  readonly insulation?: { readonly kind: "wrap" | "liner"; readonly thickness: Measure | number; readonly material?: string; readonly rValue?: number; readonly surface?: "faced" | "spray_coated" } | null;
  /** "keep": the ducts already drawn keep their insulation; only new runs get the insulation. */
  readonly existing?: "apply" | "keep";
  readonly sizing?: { readonly frictionInPer100Ft?: number; readonly maxVelocityFpm?: number; readonly maxAspectRatio?: number } | null;
}
export type RtuPointTag = "SF-CMD" | "SF-STS" | "SAT" | "ZT" | "ZCO2" | "OA-CMD";
export type RtuFanProof = "differential-pressure" | "airflow-switch" | "unassigned";

export interface RtuDrawingSpec {
  readonly equipmentId: string;
  /** First number for the five consecutive BA sheets. Defaults to 101. */
  readonly start?: number;
}

export interface RtuDrawingSet {
  /** False when the same five live drawings already exist. */
  readonly created: boolean;
  readonly sheets: readonly { number: string; name: string; sheetId: string; viewId: string }[];
}

export interface RtuReviewSpec {
  readonly equipmentId: string;
  /** Simulated input for one fan proof check. No device is read or commanded. */
  readonly proof?: {
    readonly request: boolean;
    readonly feedback: "on" | "off" | "unknown";
    readonly delayElapsed: boolean;
  };
}

export interface RtuConfigureSpec {
  readonly equipmentId: string;
  readonly controllerId: string;
  readonly expectedVersion?: number | null;
  readonly changes: {
    readonly fanProof?: RtuFanProof;
    readonly exhaustId?: string;
    readonly bacnet?: { readonly deviceId?: number; readonly instances?: Readonly<Record<string, number>> };
    readonly network?: string;
    readonly sensorId?: string;
    readonly spaceId?: string;
    /** Supply only the tags being changed. An empty string clears a channel. */
    readonly channels?: Readonly<Partial<Record<RtuPointTag, string>>>;
  };
}

export interface RtuControlPoint {
  readonly id: string;
  readonly tag: RtuPointTag;
  readonly name: string;
  readonly io: "AI" | "AO" | "BI" | "BO";
  readonly channel: string;
  readonly sourceId: string | null;
  readonly mapped: boolean;
  readonly unit: string;
  readonly trend: string;
  readonly check: string;
}

export interface RtuSimulation {
  readonly steps: readonly { atSec: number; mode: string; outputs: Readonly<Record<string, number | boolean | string | null>> }[];
  readonly events: readonly { atSec: number; id: string; state: string }[];
  readonly samples: readonly { atSec: number; tag: string; value: number | boolean | string | null; quality: string }[];
}

export interface RtuReview {
  readonly version: number | null;
  readonly integration: {
    readonly fanProof: RtuFanProof;
    readonly exhaustMark: string;
    readonly exhaustCfm: number | null;
    readonly exhaustId: string;
    readonly authority: "DDC requests / OEM outputs";
  };
  readonly bacnet: {
    readonly deviceId: number | null;
    readonly points: readonly {
      tag: string; name: string; objectType: string; instance: number; property: string; access: string; unit: string;
      channel: string; priority: number | null; mapped: boolean; description: string; owner: string;
    }[];
    readonly csv: string;
  };
  readonly operation: {
    readonly sequence: readonly { id: string; title: string; text: string }[];
    readonly alarms: readonly { id: string; tag: string; priority: string; delaySec: number; condition: string; response: string; latched: boolean }[];
    readonly trends: readonly { tag: string; method: string; intervalSec: number; retentionDays: number }[];
    readonly tests: readonly { id: string; title: string; procedure: string; expected: string; actual: string; passed: boolean }[];
  };
  readonly equipmentId: string;
  readonly mark: string;
  readonly controllerId: string | null;
  readonly controllerMark: string;
  readonly network: string;
  readonly sensorId: string | null;
  readonly spaceId: string | null;
  readonly confirmed: boolean;
  readonly sensors: readonly { readonly id: string; readonly mark: string; readonly spaceId: string | null; readonly space: string; readonly eligible: boolean }[];
  readonly spaces: readonly { readonly id: string; readonly name: string }[];
  readonly schedule: string;
  readonly sequence: string;
  readonly points: readonly RtuControlPoint[];
  readonly airflow: {
    readonly ratedCfm: number | null;
    readonly outdoorCfm: number | null;
    readonly connectedCfm: number | null;
    readonly differenceCfm: number | null;
    /** Design assumptions for individual spaces, separate from connected outlet flow. */
    readonly assumed: readonly { readonly spaceId: string; readonly cfm: number }[];
    readonly returnCfm: number | null;
    readonly grilles: readonly { readonly id: string; readonly levelId: string; readonly mark: string; readonly cfm: number | null; readonly spaceId: string | null }[];
    readonly outlets: readonly { readonly id: string; readonly levelId: string; readonly mark: string; readonly cfm: number | null; readonly spaceId: string | null }[];
  };
  readonly issues: readonly string[];
  readonly csv: string;
  readonly proof: "pass" | "pending" | "mismatch" | "inconclusive";
}
export interface SizeDuctsSpec {
  readonly system?: string; readonly segments?: readonly string[]; readonly cfm?: number; readonly shape?: "rect" | "round";
  readonly systemKind?: string; readonly holdHeight?: Measure | number;
  readonly frictionInPer100Ft?: number; readonly maxVelocityFpm?: number; readonly maxAspectRatio?: number;
  readonly apply?: boolean; readonly strict?: boolean; readonly idPrefix?: string;
}
export interface SizeDuctsResult {
  readonly systemId: string | null; readonly applied: boolean; readonly appliedCount: number;
  readonly segments: readonly { readonly segmentId: string | null; readonly cfm: number; readonly shape: "rect" | "round"; readonly current: RunSize | null; readonly suggested: RunSize; readonly changed: boolean; readonly applied: boolean; readonly velocityFpm: number | null; readonly frictionInPer100Ft: number | null }[];
  readonly skipped: readonly { readonly segmentId: string; readonly reason: string }[];
}
export interface AirBalanceSpec { readonly scope?: "model" | "level" | "zone"; readonly level?: string; readonly zoneId?: string; readonly system?: string }
export interface AirBalanceResult {
  readonly ok: boolean; readonly scope: "model" | "level" | "zone";
  readonly building: { readonly netCfm: number | null; readonly exhaustCfm: number | null; readonly makeupCfm: number | null; readonly outdoorCfm: number | null; readonly state: string | null } | null;
  readonly zones: readonly unknown[]; readonly issues: readonly { readonly severity: string; readonly message: string }[];
  /** Without a connected fan, requiredEspInWc is null. See totalPa and issues for estimated path loss. */
  readonly pressure?: { readonly systemId: string; readonly requiredEspInWc: number | null; readonly totalPa: number | null; readonly criticalEnd: string | null; readonly criticalPath: readonly AirPressureStep[]; readonly partsWithoutDrop: readonly { readonly elementId: string; readonly label: string }[]; readonly issues: readonly { readonly severity: string; readonly message: string }[] };
  readonly raw: unknown;
}
/** One step of a duct system's critical path; kind "part" is an inline part or terminal counted from its entered pressure drop. Losses in in. w.g. */
export interface AirPressureStep { readonly elementId: string; readonly label: string; readonly kind: "duct" | "fitting" | "part"; readonly lossInWc: number; readonly cumulativeInWc: number }
export interface SetPressureDropSpec {
  readonly parts: string | PlacedPart | readonly (string | PlacedPart)[];
  /** A pressure measure, or a number in inches of water. null clears this placement's own drop. */
  readonly drop?: Measure | number | null;
  /** The airflow the drop is rated at, CFM; omit when the drop is at the design airflow. */
  readonly atCfm?: number | null;
  /** Loss coefficient C on the velocity pressure at the part's fan-side duct connector. */
  readonly lossCoefficient?: number | null;
}
export interface SetPressureDropResult { readonly partIds: readonly string[]; readonly updated: Readonly<Record<string, number | null>> }
export type DamperKind = "volume" | "fire" | "smoke" | "fire_smoke" | "backdraft";
export interface MountRegisterSpec {
  readonly segment: string;
  readonly typeId: string;
  readonly face: "left" | "right" | "top" | "bottom";
  readonly at?: Measure | number;
  readonly fromEnd?: Measure | number;
  readonly fraction?: number;
  readonly id?: string;
  readonly mark?: string;
  readonly values?: Readonly<Record<string, number | string | boolean>>;
}
export interface MountedRegister {
  readonly id: string;
  readonly fittingId: string;
  readonly segmentId: string;
  readonly atMm: number;
}

/** Omit typeId to match the duct size and air service automatically. */
export interface PlaceDamperSpec {
  readonly segment: string; readonly kind?: DamperKind; readonly at?: Measure | number; readonly fromEnd?: Measure | number; readonly fraction?: number;
  readonly typeId?: string; readonly mark?: string; readonly flip?: boolean; readonly id?: string;
}
export interface PlaceMechanicalAccessorySpec {
  readonly segment: string; readonly typeId?: string; readonly partType?: PartTypeDefinition; readonly family?: string;
  readonly params?: Readonly<Record<string, number | string>>;
  readonly at?: Measure | number; readonly fromEnd?: Measure | number; readonly fraction?: number;
  readonly mark?: string; readonly flip?: boolean; readonly id?: string;
}
export interface PlaceMechanicalAccessoryResult {
  readonly id: string; readonly segmentId: string; readonly atMm: number; readonly mode: "inline_part" | "accessory";
  readonly typeId?: string; readonly family?: string;
}
export type DiffuserRef = string | PlacedPart | { readonly elementId: string; readonly port?: string; readonly cfm?: number } | { readonly part: PlacedPart; readonly port?: string; readonly cfm?: number };
export interface ConnectDiffusersSpec { readonly from: readonly DiffuserRef[]; readonly into: string; readonly port?: string; readonly id?: string }
export interface ConnectDiffusersResult {
  readonly idPrefix: string; readonly connectedCount: number;
  readonly terminals: readonly { readonly elementId: string; readonly port: string; readonly cfm?: number }[];
}
export interface SetTerminalAirflowSpec {
  /** Design airflow in CFM, zero or more. The duct port defaults to "neck". */
  readonly terminals: readonly { readonly id: string; readonly cfm: number; readonly port?: string }[];
}

export interface SetTerminalAirflowResult {
  readonly terminals: readonly {
    readonly id: string;
    readonly cfm: number;
    /** Final flow on the segment nearest the root of this path, or null for an unrouted terminal. */
    readonly upstream: { readonly segmentId: string; readonly cfm: number } | null;
  }[];
}

export interface UnitFlowRow {
  readonly unitId: string; readonly unitName: string; readonly connector: string; readonly systemKind: string; readonly flowUnit: string;
  readonly terminals: readonly { readonly partId: string; readonly name: string; readonly connector: string; readonly flow: number | null }[];
  readonly loadPoints: readonly { readonly id: string; readonly name: string; readonly flow: number | null }[];
  readonly connectedFlow: number; readonly unknownTerminals: number; readonly sharedWith: readonly string[];
  readonly scheduledFlow: number | null; readonly scheduledFrom: "given" | "connector" | "part_value" | "not_set";
  readonly difference: number | null; readonly state: "matches" | "over" | "under" | "unknown"; readonly line: string;
}
export interface UnitFlowsReport { readonly units: readonly UnitFlowRow[]; readonly summary: string }
export type NodeRef = { readonly kind: string; readonly id: string; readonly provider?: string };
export type EvidenceRegion = { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number };
export interface QuestionExchangeSelection {
  readonly questionId: string; readonly subjectId: string; readonly pdfIndex: number;
  readonly publicTitle: string; readonly publicQuestion: string; readonly owner: string; readonly discipline: string;
}
export interface QuestionExchangePacket {
  readonly schema: "mutiny-question-exchange/v1"; readonly digest: string;
  readonly question: { readonly id: string; readonly version: number; readonly modelId: string; readonly status: string };
  readonly subject: { readonly id: string; readonly version: number };
  readonly pdf: { readonly sourceDigest: string; readonly locatorDigest: string; readonly page: number };
  readonly publicTitle: string; readonly publicQuestion: string; readonly owner: string; readonly discipline: string;
}
export interface QuestionExchangeResponse {
  readonly schema: "mutiny-question-exchange-response/v1"; readonly digest: string; readonly packetDigest: string;
  readonly question: QuestionExchangePacket["question"]; readonly claimedResponder: string; readonly message: string;
}
export interface QuestionExchangeReplyInput {
  readonly expectedPacketDigest: string; readonly packet: QuestionExchangePacket; readonly response: QuestionExchangeResponse;
}
export interface DocumentEvidenceAnchor {
  readonly assetRef: string; readonly digest: string; readonly reading: "direct" | "ocr_pending";
  readonly locator: { readonly kind: "pdf_page"; readonly page: number; readonly region?: EvidenceRegion }
    | { readonly kind: "image_region"; readonly region: EvidenceRegion }
    | { readonly kind: "worksheet_cells"; readonly sheet: string; readonly range: string };
}
export interface InputRef { readonly key: string; readonly elementId?: string; readonly value?: number | string | boolean; readonly unit?: string; readonly evidence?: DocumentEvidenceAnchor }
export interface ProposedEdit { readonly removedIds?: readonly string[]; readonly changedIds?: readonly string[]; readonly after?: Readonly<Record<string, unknown>>; readonly label?: string }
export interface StorybookEntry {
  readonly id: string; readonly subjectId: string; readonly key: string; readonly title: string; readonly value: string;
  readonly status: string; readonly decidedBy: string; readonly decidedAt: string; readonly hasPublicNote: boolean;
  readonly publicNote?: string; readonly privateNote?: string; readonly supersedes?: string; readonly supersededBy?: string;
  readonly evidence?: readonly { readonly inputKey: string; readonly value?: string; readonly anchor: DocumentEvidenceAnchor }[]; readonly evidenceCount?: number;
}
export interface StorybookIndex {
  readonly strictProvenance: boolean; readonly activeCount: number; readonly supersededCount: number;
  readonly total: number; readonly returned: number; readonly more: number; readonly entries: readonly StorybookEntry[];
}
export interface DecisionImpactSummary {
  readonly kind: "determination" | "rule" | "requirement_state"; readonly id: string; readonly subjectId: string;
  /** The decision's key ("code_of_record.electrical"); value is a determination's decided value ("NEC 2023"), absent on rules and requirement states. */
  readonly key: string; readonly value?: number | string | boolean; readonly unit?: string; readonly edition?: string;
  readonly title: string; readonly status: string; readonly publicNote?: string; readonly privateNote?: string;
}
export interface ScriptDetailImpact {
  readonly viewId: string; readonly viewName: string; readonly matchedElementIds: readonly string[];
  readonly matchedSystemIds: readonly string[]; readonly deletedElementIds: readonly string[]; readonly notice: string;
}
export interface GraphEdge { readonly from: NodeRef; readonly to: NodeRef; readonly kind: string; readonly cause: string }
export interface RankedItem { readonly node: NodeRef; readonly label: string; readonly cause: string; readonly weight: number; readonly edges?: readonly GraphEdge[] }
export interface RankedAnswer { readonly items: readonly RankedItem[]; readonly more: number; readonly empty?: string }
export interface QuantityDelta { readonly measure: string; readonly group: string; readonly classification?: { readonly system: string; readonly code: string }; readonly delta: number; readonly unit: string; readonly label: string }
export interface DependsOnAnswer extends RankedAnswer { readonly quantityDeltas: readonly QuantityDelta[] }
export interface RecordDecisionInput {
  readonly determinationId?: string;
  readonly subject: { readonly kind: "space" | "zone" | "element" | "model"; readonly id?: string };
  readonly key: string; readonly value: number | string | boolean; readonly unit?: string; readonly title?: string;
  readonly inputs?: readonly InputRef[]; readonly reasoning: string; readonly publicNote?: string; readonly privateNote?: string;
  readonly decidedBy: string; readonly decidedAt?: string; readonly edition?: string;
  readonly confidence?: "high" | "medium" | "low"; readonly status?: "draft" | "recorded";
}
export interface SupersedeDecisionInput {
  readonly determinationId: string; readonly newDeterminationId?: string; readonly value: number | string | boolean;
  readonly unit?: string; readonly title?: string; readonly inputs?: readonly InputRef[]; readonly reasoning: string;
  readonly publicNote?: string; readonly privateNote?: string; readonly decidedBy: string; readonly decidedAt?: string;
  readonly edition?: string; readonly confidence?: "high" | "medium" | "low";
}
export interface DecisionQueryFilter {
  readonly elementIds?: readonly string[]; readonly subjectId?: string; readonly key?: string;
  readonly includeModelWide?: boolean; readonly includePrivateNotes?: boolean; readonly limit?: number;
}
export interface ScriptWhyResult { readonly target: NodeRef; readonly requirements: RankedAnswer; readonly storybook: readonly StorybookEntry[] }
export interface ScriptDependsOnResult {
  readonly targetIds: readonly string[]; readonly requirements: DependsOnAnswer;
  readonly decisions: readonly DecisionImpactSummary[]; readonly detailImpacts: readonly ScriptDetailImpact[];
  readonly serviceLinks: readonly string[];
}
export interface PlaceCalcBlockOptions {
  readonly id?: string; readonly subjectId?: string; readonly title?: string; readonly caption?: string;
  readonly useBuiltinFallback?: boolean; readonly options?: Readonly<Record<string, unknown>>; readonly textSize?: Measure;
  readonly graphics?: SheetTableGraphics;
}
export interface SlopeRatioFormatOptions { readonly decimals?: number; readonly separator?: string; readonly suffix?: string }
export interface BearingDmsFormatOptions { readonly secondsDecimals?: number; readonly compact?: boolean }
export interface SiteCrsBenchmarkSpec {
  readonly id: string; readonly name: string; readonly elevation: Measure;
  readonly easting?: Measure; readonly northing?: Measure; readonly description?: string;
}
export interface SiteCrsSpec {
  readonly crsCode?: string; readonly crsLabel?: string;
  readonly horizontalDatum?: string; readonly verticalDatum?: string;
  readonly linearUnit?: "m" | "ft" | "ftUS"; readonly gridScaleFactor?: number;
  readonly benchmarks?: readonly SiteCrsBenchmarkSpec[];
  /** Project zero's vertical datum elevation (e.g. 15.00' NAVD88); easting and northing stay. */
  readonly projectBaseElevation?: Measure;
}
export interface ReflexVertex {
  readonly index: number;
  readonly point: { readonly x: number; readonly y: number };
  readonly interiorAngleDeg: number;
}
export interface ParsedThermalValue {
  readonly kind: "u_value" | "r_value" | "shgc";
  readonly source: "numeric" | "legacy_text" | "unparseable_text" | "missing";
  readonly parsedNumericSi?: number;
  readonly originalText?: string;
  readonly needsUpgrade: boolean;
  readonly detectedUnit?: string;
}
export interface SpaceVerticalBounds {
  readonly baseElevationMm: number;
  readonly topElevationMm: number;
  readonly heightMm: number;
  readonly source: "ceiling_height" | "slab_to_slab" | "roof_surface" | "ceiling_surface" | "level_to_level" | "wall_height" | "default";
  readonly hasRoofAbove: boolean;
  readonly roofElementId?: string;
  readonly ceilingElementId?: string;
  readonly isAmbiguousDefault: boolean;
}
export interface AnalyticalSubSurface {
  readonly id: string;
  readonly elementId: string;
  readonly hostSurfaceId: string;
  readonly openingType: string;
  readonly role: "fill" | "open";
  readonly verticesMm: readonly (readonly [number, number, number])[];
  readonly normal: readonly [number, number, number];
  readonly grossAreaM2: number;
  readonly widthMm: number;
  readonly heightMm: number;
  readonly sillMm: number;
  readonly alongStartMm: number;
  readonly alongEndMm: number;
  /** Set when only part of a wider opening lies on this surface (it crosses onto the next room's face): the whole opening's width, mm. */
  readonly openingWidthMm?: number;
  readonly withinHostBounds: boolean;
  readonly overlapsSiblingIds: readonly string[];
  readonly uValue: ParsedThermalValue;
  readonly shgc: ParsedThermalValue;
}
export type BoundaryConditionOverride = "exterior" | "adiabatic" | "air_boundary" | "interior_virtual";
export type SpaceRole = "occupied" | "void_open_to_below" | "plenum" | "shaft" | "unconditioned";
export interface VerticalVoidLink {
  readonly upperSpaceId: string;
  readonly lowerSpaceId: string;
  readonly overlapAreaM2: number;
  readonly upperSurfaceAdjacency: { readonly kind: "air_boundary"; readonly adjacentSpaceId: string };
  readonly lowerSurfaceAdjacency: { readonly kind: "air_boundary"; readonly adjacentSpaceId: string };
  readonly boundaryOverride: "air_boundary";
}
export interface AnalyticalSurface {
  readonly id: string;
  readonly spaceId?: string;
  readonly category: "exterior_wall" | "interior_wall" | "air_wall" | "floor_ground" | "floor_interior" | "floor_exterior" | "roof" | "ceiling" | "shading";
  readonly adjacency: { readonly kind: "outside" } | { readonly kind: "ground" } | { readonly kind: "adiabatic" } | { readonly kind: "surface"; readonly adjacentSpaceId: string } | { readonly kind: "air_boundary"; readonly adjacentSpaceId?: string };
  readonly boundaryOverride?: BoundaryConditionOverride;
  readonly verticesMm: readonly (readonly [number, number, number])[];
  readonly normal: readonly [number, number, number];
  readonly grossAreaM2: number;
  readonly netAreaM2: number;
  readonly tiltDeg: number;
  readonly azimuthDeg: number;
  readonly sourceElementId?: string;
  readonly materialLayerSetId?: string;
  readonly assemblyThermal?: AssemblyThermalSummary;
  readonly uValue?: ParsedThermalValue;
  readonly rValue?: ParsedThermalValue;
  readonly subSurfaces: readonly AnalyticalSubSurface[];
}
export interface SpaceAnalyticalBoundaries {
  readonly spaceId: string;
  readonly spaceNumber: string;
  readonly spaceName: string;
  readonly spaceRole: SpaceRole;
  readonly levelId?: string;
  readonly verticalBounds: SpaceVerticalBounds;
  readonly surfaces: readonly AnalyticalSurface[];
  readonly closureFluxM2: number;
  readonly watertight: boolean;
  readonly volumeM3: number;
  readonly floorAreaM2: number;
  readonly excludedVoidAreaM2: number;
  readonly exteriorWallGrossAreaM2: number;
  readonly exteriorWallNetAreaM2: number;
  readonly windowAreaM2: number;
  readonly wwr: number;
  readonly isConvex: boolean;
  readonly reflexVertices: readonly ReflexVertex[];
}
export interface BuildingSpaceBoundariesReport {
  readonly spaces: readonly SpaceAnalyticalBoundaries[];
  readonly shadingSurfaces: readonly AnalyticalSurface[];
  readonly verticalVoidLinks: readonly VerticalVoidLink[];
  readonly totals: {
    readonly spaceCount: number;
    readonly floorAreaM2: number;
    readonly occupiedFloorAreaM2: number;
    readonly excludedVoidAreaM2: number;
    readonly volumeM3: number;
    readonly exteriorWallGrossAreaM2: number;
    readonly exteriorWallNetAreaM2: number;
    readonly windowAreaM2: number;
    readonly wwr: number;
    readonly watertightCount: number;
    readonly nonConvexCount: number;
  };
}
export interface EnvelopeAuditReport {
  readonly totals: BuildingSpaceBoundariesReport["totals"] & { readonly shadingSurfaceCount: number };
  readonly nonConvexSpaces: readonly { readonly spaceId: string; readonly spaceNumber: string; readonly spaceName: string; readonly reflexVertices: readonly ReflexVertex[] }[];
  readonly unclosedSpaces: readonly { readonly spaceId: string; readonly spaceNumber: string; readonly spaceName: string; readonly reason: "no_outline" | "open_boundary" }[];
  readonly ambiguousHeightSpaces: readonly { readonly spaceId: string; readonly spaceNumber: string; readonly spaceName: string; readonly fallbackHeightMm: number }[];
  readonly legacyThermalValues: readonly { readonly elementId: string; readonly surfaceCategory: string; readonly field: "uValue" | "rValue" | "shgc"; readonly originalText: string; readonly parsedNumericSi?: number }[];
  readonly openingGeometryIssues: readonly { readonly elementId: string; readonly hostSurfaceId: string; readonly withinHostBounds: boolean; readonly overlapsSiblingIds: readonly string[] }[];
}
export interface SiteCrs {
  readonly crsCode?: string; readonly crsLabel?: string;
  readonly horizontalDatum?: string; readonly verticalDatum?: string;
  readonly linearUnit?: "m" | "ft" | "ftUS"; readonly gridScaleFactor?: number;
  readonly benchmarks?: readonly {
    readonly id: string; readonly name: string; readonly elevationMm: number;
    readonly eastingMm?: number; readonly northingMm?: number; readonly description?: string;
  }[];
}
export interface SurfaceElevationSpec { readonly x: Measure; readonly y: Measure; readonly surfaceId?: string }
export interface SurfaceSample {
  readonly elevationMm: number; readonly surfaceId: string;
  readonly slope?: { readonly dx: number; readonly dy: number; readonly grade: number; readonly aspectDeg: number };
}
export interface PsychrometricAirInput {
  readonly dryBulb?: Measure | number;
  readonly relativeHumidity?: number;
  readonly wetBulb?: Measure | number;
  readonly dewPoint?: Measure | number;
  readonly humidityRatio?: Measure | number;
  readonly enthalpy?: Measure | number; readonly enthalpyBtuLb?: number;
}
export interface PsychrometricPressureInput {
  readonly barometricPressure?: Measure | number;
  readonly elevation?: Measure | number;
}
export type PsychrometricsSpec =
  | (PsychrometricAirInput & PsychrometricPressureInput & { readonly op: "state" })
  | (PsychrometricPressureInput & { readonly op: "siteCondition"; readonly idOrBasis: string })
  | (PsychrometricPressureInput & { readonly op: "mix"; readonly streams: readonly (PsychrometricAirInput & { readonly label?: string; readonly airflow: Measure | number })[] })
  | (PsychrometricPressureInput & { readonly op: "coil"; readonly entering: PsychrometricAirInput; readonly leaving: PsychrometricAirInput; readonly airflow: Measure | number })
  | (PsychrometricPressureInput & { readonly op: "erv"; readonly outdoor: PsychrometricAirInput; readonly exhaust: PsychrometricAirInput; readonly airflow: Measure | number; readonly sensibleEffectiveness: number; readonly latentEffectiveness?: number });
/** \`mechanical.selectUnit\`: a unit with published cooling capacity tables and the design load it must carry. */
export interface UnitSelectionSpec {
  /** The placed unit's id or mark, or a part type id. */
  readonly unit: string;
  /** Outdoor cooling condition. Omit to use the site's cooling design condition (dry bulb with its wet bulb). */
  readonly outdoor?: { readonly dryBulb: Measure; readonly wetBulb: Measure };
  readonly room: {
    readonly dryBulb: Measure;
    readonly relativeHumidityPct: number;
    /** The highest room humidity the design accepts. Without it, too little moisture removal fails. */
    readonly maxRelativeHumidityPct?: number;
    /** Humidity that calls for the unit's subcooling or hot gas reheat. Default: \`maxRelativeHumidityPct\`, else \`relativeHumidityPct\`. */
    readonly humiditySetpointPct?: number;
    /** Change in the room's own sensible load per °F it warms, Btu/h per °F. It only sizes the temperature drift (default 0). */
    readonly uaBtuhPerF?: number;
  };
  /** Outdoor airflow (\`flow_air\` measure or cfm). */
  readonly outdoorAir: Measure | number;
  /** The room's own loads (\`thermal_power\` measures or Btu/h): no outdoor air, plenum or fan heat. */
  readonly roomLoad: { readonly sensible: Measure | number; readonly latent: Measure | number };
  /** Heat the return air picks up in a ceiling plenum (\`thermal_power\` measure or Btu/h). */
  readonly plenumHeat?: Measure | number;
  /** Indoor fan power into the airstream at full airflow, W, and which side of the cooling coil it is on. */
  readonly fan: {
    readonly watts: number;
    readonly position: "blow_through" | "draw_through";
    /** Project fan heat in watts at other published stages. */
    readonly stageWatts?: readonly { readonly stage: number; readonly watts: number }[];
  };
  /** Published pressure range of this exact capacity table. Supply already corrected capacities where required. */
  readonly tablePressure?: { readonly minPa: number; readonly maxPa: number; readonly source: string };
  readonly heating?: {
    /** Omit to use the site's heating design condition. */
    readonly outdoorDryBulb?: Measure;
    readonly roomDryBulb: Measure;
    /** The room's heat loss without outdoor air (\`thermal_power\` measure or Btu/h). */
    readonly roomLoss: Measure | number;
    /** The heating coil's output at this outdoor temperature (\`thermal_power\` measure or Btu/h). */
    readonly capacity: Measure | number;
    readonly outdoorAir?: Measure | number;
    readonly airflow?: Measure | number;
  };
  /** Also keep the cooling conditions, loads and humidity setpoint on the placed unit (\`design_*\` values), for the air states an \`hvac_system_schematic\` draws. */
  readonly saveToUnit?: boolean;
}

export type UnitSelectionStatus = "pass" | "fail" | "not_verified";

export interface UnitSelectionReport {
  /** False when the check could not run (\`summary\` says why). */
  readonly ok: boolean;
  readonly verdict: UnitSelectionStatus;
  readonly summary: string;
  readonly source: string | null;
  readonly checks: readonly {
    readonly id: "cooling_total" | "cooling_sensible" | "cooling_latent" | "heating";
    readonly label: string;
    readonly status: UnitSelectionStatus;
    readonly requiredBtuh: number;
    readonly availableBtuh: number | null;
    /** Negative is the shortfall. */
    readonly marginBtuh: number | null;
    readonly marginPct: number | null;
    readonly note?: string;
  }[];
  readonly states: readonly {
    readonly point: string;
    readonly label: string;
    readonly airflowCfm: number;
    readonly dryBulbF: number;
    readonly wetBulbF: number;
    readonly relativeHumidityPct: number;
    readonly humidityRatio: number;
    readonly enthalpyKJPerKg: number;
  }[];
  readonly stages: readonly {
    readonly stage: number;
    readonly airflowCfm: number;
    readonly requiredTotalBtuh: number | null;
    readonly requiredSensibleBtuh: number | null;
    readonly requiredLatentBtuh: number | null;
    readonly availableTotalBtuh: number | null;
    readonly availableSensibleBtuh: number | null;
    readonly availableLatentBtuh: number | null;
    readonly reason?: string;
  }[];
  readonly balance: { readonly runtimeFraction: number | null; readonly roomRelativeHumidityPct: number | null; readonly note: string } | null;
  /** A unit with published subcooling or hot gas reheat capacity: how long each mode runs, the air leaving it, and the room temperature drift. */
  readonly dehumidification: {
    readonly setpointPct: number;
    readonly called: boolean;
    readonly holdsBoth: boolean;
    readonly roomDrift: { readonly dryBulbF: number; readonly driftF: number } | null;
    readonly note: string;
    readonly modes: readonly {
      readonly mode: "cooling" | "subcooling" | "hot_gas_reheat";
      readonly label: string;
      readonly totalBtuh: number | null;
      /** Negative: the mode heats the air. */
      readonly sensibleBtuh: number | null;
      readonly latentBtuh: number | null;
      readonly leaving: { readonly dryBulbF: number; readonly wetBulbF: number; readonly relativeHumidityPct: number } | null;
      readonly runShare: number | null;
      readonly reason?: string;
    }[];
  } | null;
  readonly heating: { readonly mixedDryBulbF: number; readonly riseF: number; readonly leavingDryBulbF: number; readonly requiredLeavingDryBulbF: number } | null;
  readonly issues: readonly string[];
}

/**
 * An energy code as data, for \`mechanical.saveEnergyCode\`: a whole edition,
 * or changes to one. Conditions are formulas in the same language as schedule
 * formulas. They read facts (\`{unit.supply_airflow_cfm}\`, listed by
 * \`mechanical.energyCode(ctx).vocabulary\`), \`{param.x}\`, \`{derived.x}\`,
 * \`{result.<provision>}\`, \`{claim.<group>.<name>}\` and \`{stated.<fact>}\`.
 * Write numbers, labels and reasons in your own words, never the code's text.
 */
export type ProvisionSetInput = ProvisionSetWhole | ProvisionSetAmended;
interface ProvisionSetIdentity {
  readonly schema: 1;
  readonly id: string;
  /** As it prints. */
  readonly label: string;
  readonly version?: string;
  /** What the project's code of record calls it, such as "IECC" and "2021". */
  readonly instrument?: string;
  readonly edition?: string;
  /** Where it was adopted. A code for the project's own place is used before a general one. */
  readonly jurisdiction?: string;
  /** Where the numbers were read, and when. */
  readonly source?: string;
}
export interface ProvisionSetWhole extends ProvisionSetIdentity {
  readonly instrument: string;
  readonly edition: string;
  readonly parameters?: readonly ProvisionParameter[];
  readonly tables?: readonly ProvisionTable[];
  readonly facts?: readonly ProvisionFact[];
  readonly derived?: readonly ProvisionDerived[];
  readonly exceptions?: readonly ProvisionException[];
  readonly provisions: readonly Provision[];
  /** Checked once over all the units, such as a building total. */
  readonly overall?: readonly Provision[];
  /** What this code data leaves out. Printed with every result. */
  readonly not_checked?: readonly string[];
}
export interface ProvisionSetAmended extends ProvisionSetIdentity {
  /** The id of the code it changes. */
  readonly base: string;
  readonly changes: readonly ProvisionChange[];
}
interface ProvisionParameter { readonly name: string; readonly label?: string; readonly value: number | string | boolean; readonly unit?: string; readonly section?: string }
type ProvisionCell = number | string | boolean | null;
interface ProvisionTable {
  readonly name: string;
  readonly label?: string;
  /** \`floor\`: the largest key at or below the value. */
  readonly key: { readonly unit?: string; readonly match: "exact" | "floor" };
  readonly across?: { readonly unit?: string; readonly match: "exact" | "floor" };
  readonly columns: readonly { readonly name: string; readonly at?: number | string; readonly unit?: string }[];
  /** The key, then a cell per column. "none": the code leaves it out. null: not filled in, so the answer is unknown. */
  readonly rows: readonly (readonly ProvisionCell[])[];
  readonly section?: string;
}
/** A value MutinyBIM doesn't know yet. For \`item\` it is read from the unit's own parameter of that name, as \`{unit.<name>}\`; for \`project\` from \`project\` in the check. */
interface ProvisionFact { readonly name: string; readonly of: "item" | "project"; readonly label: string; readonly type: "quantity" | "text" | "boolean"; readonly unit?: string }
/** One of \`value\`, \`cell\`, \`any\` or \`sum\`. */
interface ProvisionDerived {
  readonly name: string;
  readonly label?: string;
  readonly value?: string;
  readonly cell?: { readonly table: string; readonly row: string; readonly column?: string; readonly across?: string };
  readonly any?: { readonly in: string; readonly when: string };
  readonly sum?: { readonly of: string; readonly when?: string };
  readonly unit?: string;
}
interface ProvisionException { readonly id: string; readonly label: string; readonly section?: string; readonly releases: readonly string[] }
interface ProvisionCase<T extends string> { readonly when?: string; readonly then: T; readonly must_show?: boolean; readonly reason?: string; readonly section?: string }
/** The first case that is true answers. The last has no \`when\`. */
export interface Provision {
  readonly id: string;
  readonly label: string;
  readonly short?: string;
  readonly section: string;
  /** Raise a check-rule warning when it is required and the product doesn't state it. */
  readonly warn?: boolean;
  readonly cases: readonly ProvisionCase<"required" | "not_required" | "unknown">[];
  /** Whether the product provides it: a yes/no formula, or cases. */
  readonly provided?: string | readonly ProvisionCase<"yes" | "no" | "unknown">[];
  readonly open?: string;
  readonly inputs?: readonly string[];
}
interface ProvisionWhy { readonly reason: string; readonly section?: string; readonly source?: string }
/** One change to the base, with its reason. The reason prints beside every answer that rests on it. */
export type ProvisionChange = ProvisionWhy & (
  | { readonly change: "parameter"; readonly name: string; readonly value: number | string | boolean; readonly unit?: string; readonly label?: string }
  | { readonly change: "rows"; readonly table: string; readonly rows: readonly (readonly ProvisionCell[])[] }
  | { readonly change: "table"; readonly table: ProvisionTable }
  | { readonly change: "fact"; readonly fact: ProvisionFact }
  | { readonly change: "derived"; readonly derived: ProvisionDerived }
  | { readonly change: "exception"; readonly exception: ProvisionException }
  | { readonly change: "remove_exception"; readonly id: string }
  | { readonly change: "provision"; readonly provision: Provision; readonly scope?: "item" | "overall" }
  | { readonly change: "remove_provision"; readonly id: string }
);
export type ProvisionSet = ProvisionSetWhole & { readonly [K in "parameters" | "tables" | "facts" | "derived" | "exceptions" | "overall" | "not_checked"]-?: NonNullable<ProvisionSetWhole[K]> };

/** \`mechanical.energyCodeCheck\`: which units, and what the model can't say about the project. */
export interface EnergyCodeCheckSpec {
  /** Placed units by id or mark, or part type ids. Default: every placed fan cooling unit. */
  readonly units?: readonly string[];
  /** A code by id: "iecc_2021", or one saved with \`mechanical.saveEnergyCode\`. Default: the project's energy code of record. With neither, the check doesn't run. */
  readonly code?: string;
  /** Such as "4A", as the code names it. Default: the site's stated zone; an estimated one is never used. */
  readonly climateZone?: string;
  /** Left out: checked as \`all_other\`, and the report says it was assumed. */
  readonly occupancy?: "all_other" | "group_r";
  readonly storiesAboveGrade?: number;
  readonly ventilationHoursPerYear?: number;
  /** Values for the project facts the code declares itself (\`facts\` with \`of: "project"\`). */
  readonly project?: Readonly<Record<string, number | string | boolean>>;
  /** Values for a unit the model doesn't hold yet, by the unit's id or mark. They win over the part's. */
  readonly given?: Readonly<Record<string, EnergyCodeGiven>>;
}

export interface EnergyCodeGiven extends EnergyCodeData, Omit<Partial<HvacRatings>, keyof EnergyCodeData> {
  /** Values for the unit facts the code declares itself, by parameter name. */
  readonly declared?: Readonly<Record<string, number | string | boolean>>;
}

export interface EnergyCodeProvisionResult {
  /** The provision's id in the code. */
  readonly id: string;
  readonly label: string;
  readonly requirement: "required" | "not_required" | "unknown";
  /** Whether the selected product provides it; \`unknown\` when its data doesn't say. */
  readonly provided: "yes" | "no" | "unknown";
  readonly section: string;
  readonly input: string;
  readonly reason: string;
  /** The local changes this answer rests on, each with its reason. */
  readonly amendments: readonly string[];
}

/** \`mechanical.energyCode\`: a code as data, to read or to amend. */
export interface EnergyCodeRecord {
  /** Every code this model can use, by id. */
  readonly codes: readonly string[];
  /** The code with its amendments applied: parameters, tables, exceptions and provisions. Null when it can't be used. */
  readonly code: ProvisionSet | null;
  readonly amendments: readonly string[];
  readonly problem: string | null;
  /** What a formula in a code may read about a unit and the project. */
  readonly vocabulary: readonly { readonly name: string; readonly label: string; readonly type: "quantity" | "text" | "boolean"; readonly unit?: string }[];
}

/** Columns and rows ready for \`documents.staticTable(ctx, table)\`. */
export interface EnergyCodeTable {
  readonly name: string;
  readonly columns: readonly { readonly key: string; readonly label: string; readonly widthMm: number; readonly align?: "left" | "center" | "right" }[];
  readonly rows: readonly Readonly<Record<string, string>>[];
  readonly footerNotes: readonly string[];
}

export interface EnergyCodeReport {
  /** False when the check could not run (\`issues\` says why). It is not a verdict. */
  readonly ok: boolean;
  /** The code used, why it was chosen, and every local change it holds. */
  readonly code: { readonly id: string; readonly label: string; readonly jurisdiction: string | null; readonly source: string | null; readonly chosen: "named" | "code_of_record"; readonly notes: readonly string[]; readonly amendments: readonly string[] } | null;
  readonly climateZone: string | null;
  readonly climateZoneNote: string;
  readonly occupancy: "all_other" | "group_r";
  readonly occupancyAssumed: boolean;
  readonly units: readonly { readonly id: string; readonly label: string; readonly typeName: string; readonly checks: readonly EnergyCodeProvisionResult[] }[];
  /** Required and not provided, required and not stated, or unknown. */
  readonly openItems: readonly { readonly unit: string; readonly provision: string; readonly requirement: "required" | "unknown"; readonly provided: "no" | "unknown" | "yes"; readonly section: string; readonly reason: string }[];
  /** Provisions over all the units together, such as the building's cooling without economizers. */
  readonly overall: readonly EnergyCodeProvisionResult[];
  readonly skipped: readonly string[];
  readonly notChecked: readonly string[];
  /** \`comcheck\` holds the values to type into COMcheck by hand. Nothing is sent there. */
  readonly tables: { readonly requirements: EnergyCodeTable; readonly openItems: EnergyCodeTable; readonly comcheck: EnergyCodeTable } | null;
  readonly issues: readonly { readonly severity: string; readonly message: string }[];
}
export interface PsychrometricsResult {
  readonly ok: boolean;
  readonly op: PsychrometricsSpec["op"];
  readonly values: Readonly<Record<string, string | number | boolean | null>>;
  readonly detail: unknown;
  readonly issues: readonly { readonly severity: string; readonly message: string }[];
  readonly raw: unknown;
}
export interface MultiZoneVentilationZoneSpec {
  readonly zoneId: string;
  readonly name: string;
  readonly voz: Measure | number;
  readonly primaryAirflow: Measure | number;
  readonly dischargeAirflow?: Measure | number;
  readonly ez?: number;
  readonly primaryAirFractionEp?: number;
  readonly localRecirculationEr?: number;
  readonly rpPzCfm?: number;
  readonly raAzCfm?: number;
}
export interface VentilationMultiZoneSpec {
  readonly unitId?: string;
  readonly systemLabel?: string;
  readonly standard?: "ashrae_62_1" | "imc";
  readonly method?: "simplified" | "appendix_a";
  readonly occupantDiversityD?: number;
  readonly systemPrimaryAirflow?: Measure | number;
  readonly unitOutdoorAir?: Measure | number | null;
  readonly unitMinOutdoorAir?: Measure | number | null;
  readonly unitExhaust?: Measure | number | null;
  readonly zones?: readonly MultiZoneVentilationZoneSpec[];
}
export interface VentilationMultiZoneResult {
  readonly ok: boolean;
  readonly ev: number | null;
  readonly xs: number | null;
  readonly vouCfm: number | null;
  readonly vpsCfm: number | null;
  readonly votCfm: number | null;
  readonly criticalZoneName: string | null;
  readonly unitComparison: string;
  readonly conflicts: readonly string[];
  readonly recirculation: VentilationRecirculationCheck | null;
  readonly issues: readonly { readonly severity: string; readonly message: string }[];
  readonly detail: unknown;
  readonly raw: unknown;
}
export interface VentilationRecirculationCheck {
  readonly status: "not_applicable" | "within" | "over";
  readonly groups: readonly { readonly maxSupplyFraction: number; readonly spaceIds: readonly string[]; readonly suppliedCfm: number; readonly requiredExhaustCfm: number; readonly exhaustCfm: number; readonly returnedCfm: number; readonly share: number; readonly within: boolean }[];
}
export type OctaveBandHz = 63 | 125 | 250 | 500 | 1000 | 2000 | 4000 | 8000;
/** Decibels by band. Leave a band out where the source gives none: it is withheld, never guessed. */
export type OctaveBandLevels = { readonly [Hz in OctaveBandHz]?: number | null };
/** Absorption by band, or six values from 125 to 4000 Hz as acoustics.takeoff reports them, or eight from 63 to 8000 Hz. */
export type SoundAbsorption = OctaveBandLevels | readonly (number | null)[];
/** 63 to 8000 Hz in order. Null: withheld, and issues says why. */
export type OctaveBandValues = readonly (number | null)[];

export interface SoundSurfaceSpec {
  readonly name: string;
  readonly area: Measure;
  readonly absorption: SoundAbsorption;
  /** Where the absorption values come from. */
  readonly source: string;
}
export type ClearDuctSize = { readonly clearWidth: Measure; readonly clearHeight: Measure } | { readonly clearDiameter: Measure };
/** One piece of a sound path, in the order the sound meets them. */
export type SoundPathPiece =
  | ({ readonly kind: "duct"; readonly label?: string; readonly length: Measure; readonly liner?: Measure; readonly velocity?: Measure; readonly flex?: boolean; readonly wrapped?: boolean } & ClearDuctSize)
  | { readonly kind: "elbow"; readonly label?: string; readonly shape?: "rect" | "round"; readonly turnDimension: Measure; readonly angleDeg?: number; readonly liner?: Measure; readonly vanes?: boolean; readonly ductLinedBothSides?: boolean; readonly velocity?: Measure }
  | { readonly kind: "branch"; readonly label?: string; readonly branchArea: Measure; readonly totalArea: Measure }
  | ({ readonly kind: "end_reflection"; readonly label?: string; readonly mounting: "acoustic_ceiling" | "hard_surface"; readonly straightBefore?: Measure; readonly linearDiffuser?: boolean } & ClearDuctSize)
  | { readonly kind: "plenum"; readonly label?: string; readonly outletWidth: Measure; readonly outletHeight: Measure; readonly distance: Measure; readonly angleDeg: number; readonly surfaces: readonly SoundSurfaceSpec[] }
  | { readonly kind: "data"; readonly label: string; readonly insertionLoss: OctaveBandLevels; readonly source: string }
  | { readonly kind: "element"; readonly elementId: string; readonly label?: string; readonly liner?: Measure; readonly turnDimension?: Measure; readonly vanes?: boolean; readonly ductLinedBothSides?: boolean };

export type SoundRoomSpec =
  | { readonly distance: Measure; readonly surfaces: readonly SoundSurfaceSpec[] }
  | { readonly distance: Measure; readonly roomConstantFt2: OctaveBandLevels };

export interface DuctAcousticsSpec {
  readonly title?: string;
  /** One path on its own, for its attenuation. */
  readonly path?: readonly SoundPathPiece[];
  /** Sound sources with the manufacturer's sound power and the path each takes to the room. */
  readonly sources?: readonly {
    readonly name: string;
    readonly power: OctaveBandLevels;
    /** The manufacturer's document and the operating point it is for. */
    readonly source: string;
    readonly path?: readonly SoundPathPiece[];
    readonly count?: number;
  }[];
  readonly room?: SoundRoomSpec;
  readonly target?: { readonly nc?: number; readonly dba?: number; readonly source: string };
}
export interface SoundIssue {
  readonly severity: string;
  readonly message: string;
}
export interface SoundPathResult {
  readonly pieces: readonly { readonly kind: string; readonly label: string; readonly elementId?: string; readonly attenuationDb: OctaveBandValues; readonly atLeastDb: OctaveBandValues; readonly withheld: readonly string[]; readonly notes: readonly string[]; readonly source: readonly string[] }[];
  readonly attenuationDb: OctaveBandValues;
  /** Minimum loss by band. Null when no lower bound is known. */
  readonly atLeastDb: OctaveBandValues;
}
export interface DuctAcousticsResult {
  readonly bandsHz: readonly OctaveBandHz[];
  readonly basis: string;
  readonly path: SoundPathResult | null;
  readonly sources: readonly { readonly name: string; readonly source: string; readonly count: number; readonly powerDb: OctaveBandValues; readonly path: SoundPathResult; readonly levelDb: OctaveBandValues; readonly atMostDb: OctaveBandValues }[];
  readonly room: {
    readonly roomConstantFt2: OctaveBandValues;
    readonly roomFactorDb: OctaveBandValues;
    readonly levelDb: OctaveBandValues;
    readonly atMostDb: OctaveBandValues;
    readonly nc: number | null;
    readonly ncAtLeast: number | null;
    readonly ncAtMost: number | null;
    readonly governingHz: number | null;
    readonly dba: number | null;
    readonly dbaAtMost: number | null;
    /** The rating in words, with the bands that are missing. */
    readonly text: string;
    readonly target: { readonly nc?: number; readonly dba?: number; readonly source: string; readonly verdict: "met" | "over" | "not_proven" } | null;
  } | null;
  readonly notCovered: readonly string[];
  readonly issues: readonly SoundIssue[];
  /** The published tables and equations behind the numbers. */
  readonly citations: readonly string[];
}

export interface RoomCrosstalkSpec {
  readonly title?: string;
  readonly from: { readonly name: string; readonly level: OctaveBandLevels; readonly source: string; readonly opening: Measure };
  readonly path: readonly SoundPathPiece[];
  readonly to: { readonly name: string } & SoundRoomSpec;
  /** The wall beside the path: its transmission loss per band is used, its STC is only recorded. */
  readonly partition?: { readonly area: Measure; readonly transmissionLoss: OctaveBandLevels; readonly source: string; readonly stc?: number };
  /** The ceiling's tested CAC: recorded, not combined. */
  readonly ceiling?: { readonly cac: number; readonly source: string };
  readonly background?: { readonly level: OctaveBandLevels; readonly source: string };
}
export interface RoomCrosstalkResult {
  readonly bandsHz: readonly OctaveBandHz[];
  readonly basis: string;
  readonly from: string;
  readonly to: string;
  readonly path: SoundPathResult;
  readonly sourceLevelDb: OctaveBandValues;
  readonly openingLevelDb: OctaveBandValues;
  readonly partitionLevelDb: OctaveBandValues | null;
  readonly levelDb: OctaveBandValues;
  readonly atMostDb: OctaveBandValues;
  /** Source room less receiving room. A level difference, never an STC. */
  readonly levelDifferenceDb: OctaveBandValues;
  readonly differenceAtLeastDb: OctaveBandValues;
  /** Mean of 500 to 4000 Hz. */
  readonly speechDifferenceDb: number | null;
  readonly speechDifferenceAtLeastDb: number | null;
  readonly aboveBackgroundDb: OctaveBandValues | null;
  readonly notCovered: readonly string[];
  readonly issues: readonly SoundIssue[];
  readonly citations: readonly string[];
}
export interface DeliveryAirState { readonly dryBulbC: number; readonly relativeHumidity: number }
export interface DeliveryAirStream { readonly dryAirKgPerS: number; readonly leaving: DeliveryAirState | "untreated" }
export interface OutdoorAirDeliverySpec {
  readonly spaceId: string;
  readonly conditionId: string;
  readonly destination: "room" | "return";
  readonly room: DeliveryAirState;
  readonly primaryDryAirKgPerS: number;
  readonly fanHeatW: number;
  readonly supply: DeliveryAirStream | readonly (DeliveryAirStream & { readonly hour: number })[];
}
export interface AirDeliveryLoad { readonly sensibleW: number; readonly latentW: number; readonly totalW: number }
export interface AirDeliveryHour {
  readonly hour: number;
  readonly spaceLoad: AirDeliveryLoad;
  readonly residual: AirDeliveryLoad;
  readonly upstream: AirDeliveryLoad & { readonly waterKgPerS: number };
  readonly delivery: AirDeliveryLoad & { readonly waterKgPerS: number };
  readonly coil: AirDeliveryLoad;
  readonly coilWaterKgPerS: number;
  readonly offCoil: { readonly dryBulbC: number; readonly humidityRatioKgPerKg: number } | null;
  readonly warnings: readonly string[];
  readonly netW: number;
  readonly roomSupplyKgPerS: number;
  readonly exhaustKgPerS: number;
  readonly recirculatedKgPerS: number;
  readonly inletDryBulbC: number;
  readonly inletHumidityRatio: number;
  readonly outdoorDryBulbC: number;
  readonly outdoorHumidityRatio: number;
  readonly deliveredDryBulbC: number;
  readonly deliveredHumidityRatio: number;
}
export interface OutdoorAirDeliveryReport {
  readonly spaceId: string;
  readonly conditionId: string;
  readonly destination: "room" | "return";
  readonly fanHeatW: number;
  readonly barometricPa: number;
  readonly rows: readonly AirDeliveryHour[];
  readonly upstreamPeak: AirDeliveryHour;
  readonly coilPeak: AirDeliveryHour;
  readonly netPeak: AirDeliveryHour;
}

export interface DesignDayLoadsSpec {
  readonly spaceIds?: readonly string[];
  readonly unitId?: string;
  readonly indoorCoolingF?: number;
  readonly indoorHeatingF?: number;
  readonly indoorRhPct?: number;
  /** Room air less supply air in cooling (°F). Sizes room airflow, not the load. Default 20 (55 °F supply into 75 °F). */
  readonly supplyDeltaTF?: number;
  /** Supply air less room air in heating (°F). Sizes room airflow, not the load. Default 34 (104 °F supply into 70 °F). */
  readonly heatingSupplyDeltaTF?: number;
  readonly infiltrationAch?: number;
  readonly includeUnconditioned?: boolean;
  /** Save the loads on the rooms. A room with an EnergyPlus or typed load keeps it. */
  readonly apply?: boolean;
  /** With \`apply\`, also replace EnergyPlus and typed room loads. Default false. */
  readonly replaceSavedLoads?: boolean;
}
/** A room whose saved load \`apply\` left as it was. */
export interface KeptRoomLoadRow {
  readonly spaceId: string;
  /** An EnergyPlus result, another solver's result, or a load someone typed. */
  readonly keptLoad: "energyplus" | "calculated" | "typed";
  readonly reason: string;
}
/** One unit's cooling load at its own peak hour: its rooms at the same hour, its outdoor air after energy recovery and its fan's heat. */
export interface UnitPeakLoad {
  readonly unitId: string;
  readonly mark: string;
  readonly spaceIds: readonly string[];
  /** The design day and the solar hour (0 to 24) of the peak. */
  readonly conditionId: string;
  readonly hour: number;
  readonly roomSensibleBtuh: number;
  readonly roomLatentBtuh: number;
  /** The unit's outdoor air at the coil, after any energy recovery. */
  readonly outdoorAirSensibleBtuh: number;
  readonly outdoorAirLatentBtuh: number;
  readonly fanHeatBtuh: number;
  readonly sensibleBtuh: number;
  readonly latentBtuh: number;
  /** Estimated gross coil load including fan heat. Check design-condition capacity separately. */
  readonly totalBtuh: number;
  /** Sum of individual room peaks. These may occur at different hours. */
  readonly sumOfRoomPeaksBtuh: number;
  readonly supplyCfm: number;
  readonly outdoorAirCfm: number;
  /** Air entering the unit before relief. Only the remainder reaches the mixer. */
  readonly returnAirCfm: number;
  readonly reliefAirCfm: number;
  /** An open return assumes room conditions and omits plenum heat pickup. */
  readonly openReturn: boolean;
  /** Nameplate net rating or nominal tons, for reference only. */
  readonly ratedBtuh: number | null;
  readonly ratedFrom: "net_rating" | "nominal_tons" | null;
  /** True when at least one fan input uses a default (600 Pa or 62% efficiency). */
  readonly fanAssumed: boolean;
}
export interface IncompleteUnitLoad {
  readonly unitId: string;
  readonly mark: string;
  readonly spaceIds: readonly string[];
  readonly reason: string;
  /** Simultaneous room demand, excluding outdoor air and fan heat, when all served rooms are known. */
  readonly roomPeak: {
    readonly conditionId: string;
    readonly hour: number;
    readonly sensibleBtuh: number;
    readonly latentBtuh: number;
    readonly totalBtuh: number;
  } | null;
}
export interface DesignDayLoadsResult {
  readonly ok: boolean;
  readonly coolingTotalBtuh: number;
  readonly coolingTons: number;
  readonly coolingSensibleBtuh: number;
  readonly coolingLatentBtuh: number;
  readonly heatingTotalBtuh: number;
  /** Sum of the room airflows, each from the room's own load without outdoor air. */
  readonly supplyCfm: number;
  /** The supply air differences the airflows assume (°F). Not the output of a selected unit. */
  readonly supplyDeltaTF: number;
  readonly heatingSupplyDeltaTF: number;
  readonly ft2PerTon: number | null;
  readonly appliedLoadPoints: number;
  /** Rooms that kept an EnergyPlus or typed load, and why. Empty without \`apply\`. */
  readonly keptLoads: readonly KeptRoomLoadRow[];
  readonly spaces: readonly Record<string, unknown>[];
  /** Preliminary estimates at each unit's peak hour. */
  readonly units: readonly UnitPeakLoad[];
  /** Units that could not be evaluated, with a reason for each. */
  readonly incompleteUnits: readonly IncompleteUnitLoad[];
  readonly issues: readonly { readonly severity: string; readonly message: string }[];
  readonly detail: unknown;
  readonly raw: CalcRun;
}
/** Options for \`mechanical.loadCalculationReport(ctx, spec?)\`. */
export interface LoadCalculationReportSpec {
  /** Report one level or one zone, by id. The whole building when neither is given. */
  readonly levelId?: string;
  readonly zoneId?: string;
  /** Report only these rooms. */
  readonly spaceIds?: readonly string[];
  readonly indoorCoolingF?: number;
  readonly indoorHeatingF?: number;
  readonly indoorRhPct?: number;
  /** Room air less supply air in cooling (°F). Default 20. */
  readonly supplyDeltaTF?: number;
  /** Supply air less room air in heating (°F). Default 34. */
  readonly heatingSupplyDeltaTF?: number;
}

/** Room-only peaks exclude ventilation and fan heat. A quick estimate: EnergyPlus is the heat balance calculation. */
export interface LoadReportRoom {
  readonly spaceId: string;
  readonly label: string;
  readonly zoneName: string | null;
  readonly unitMarks: readonly string[];
  readonly floorAreaFt2: number;
  /** Room load at its own peak hour, before outdoor air and fan heat. */
  readonly roomCoolingPeak: IncompleteUnitLoad["roomPeak"];
  readonly roomHeatingBtuh: number;
  /** Quick estimate with untreated outdoor air, for comparison with saved loads. */
  readonly coolingSensibleBtuh: number;
  readonly coolingLatentBtuh: number;
  readonly coolingTotalBtuh: number;
  readonly heatingTotalBtuh: number;
  readonly supplyCfm: number;
  readonly airflowGovernedBy: "cooling" | "heating" | "ventilation";
  readonly oaCfm: number;
  /** The loads saved on the room, or null when none are. */
  readonly savedCoolingBtuh: number | null;
  readonly savedHeatingBtuh: number | null;
}

/** What \`mechanical.loadCalculationReport\` returns: the numbers the load report sheet tables print. */
export interface LoadCalculationReportResult {
  readonly ok: boolean;
  /** Why there is no report, in words. Null when \`ok\`. */
  readonly problem: string | null;
  readonly scopeLabel: string;
  readonly building: {
    readonly roomCount: number;
    readonly floorAreaFt2: number;
    /** Noncoincident sum of room-only peaks, before ventilation and fan heat. */
    readonly roomOnly: {
      readonly sensibleBtuh: number | null;
      readonly latentBtuh: number | null;
      readonly coolingBtuh: number | null;
      readonly heatingBtuh: number;
    };
    /** Reference sum with untreated outdoor air at each room’s own peak. */
    readonly sumOfRoomPeaksBtuh: number;
    readonly sensibleBtuh: number;
    readonly latentBtuh: number;
    readonly heatingBtuh: number;
    readonly supplyCfm: number;
    readonly outdoorAirCfm: number;
    readonly coolingBtuhPerFt2: number | null;
    readonly heatingBtuhPerFt2: number | null;
    readonly ft2PerTon: number | null;
  } | null;
  /** Each unit's coil load at its own peak hour, for units whose outdoor air path is known. Check product data before selecting. */
  readonly units: readonly UnitPeakLoad[];
  /** Units whose coil load can't be worked, with the reason and what their rooms need at one hour. */
  readonly incompleteUnits: readonly IncompleteUnitLoad[];
  readonly rooms: readonly LoadReportRoom[];
  /** What makes up the reference peaks including untreated outdoor air. */
  readonly parts: readonly { readonly part: string; readonly coolingBtuh: number | null; readonly heatingBtuh: number | null }[];
  /** Whether the loads saved in the model agree with this calculation. */
  readonly savedLoads: { readonly status: "agree" | "differ" | "incomplete" | "not_saved" | "another_engine"; readonly message: string } | null;
  /** Every input the model does not state, and everything left out, with the rooms or units it touches. Show it to the engineer. */
  readonly toConfirm: readonly { readonly topic: string; readonly message: string; readonly where: readonly string[] }[];
  /** How many sheet tables each list needs, for \`placeLoadReport\` \`page\`. */
  readonly pages: { readonly rooms: number; readonly assumptions: number };
  readonly raw: CalcRun;
}

/** Options for \`mechanical.placeLoadReport(ctx, sheetRef, options)\`. */
export interface PlaceLoadReportOptions {
  /** Paper position from the sheet's top-left corner. */
  readonly at: { readonly x: Measure; readonly y: Measure };
  readonly section: "summary" | "rooms" | "assumptions";
  /** Which page of a long list, from 1. \`loadCalculationReport().pages\` says how many there are. */
  readonly page?: number;
  readonly levelId?: string;
  readonly zoneId?: string;
  readonly title?: string;
  readonly textSize?: Measure;
  readonly graphics?: SheetTableGraphics;
  readonly id?: string;
}
/** EnergyPlus compiler basis only. No run or professional approval is implied. */
interface ThermalEvidenceQuantity<K extends string, U extends string> {
  readonly kind: K;
  readonly value: number;
  readonly unit: U;
}

export interface MechanicalDesignDayBasis {
  readonly schema: "thermal-design-day-basis/1";
  readonly method: "energyplus_design_day_zone_sensible_sizing";
  readonly modelId: string;
  readonly modelRevision: number;
  readonly epJsonVersion: string;
  readonly epJsonDigest: string;
  readonly expectedZones: readonly { readonly spaceId: string; readonly zoneName: string }[];
  readonly siteLocation: "authored" | "compiler_default";
  readonly designDays: readonly {
    readonly id: string;
    readonly source: "authored" | "compiler_default";
    readonly dryBulb: ThermalEvidenceQuantity<"temperature", "degC">;
    readonly wetBulb?: ThermalEvidenceQuantity<"temperature", "degC">;
  }[];
  readonly zones: readonly {
    readonly spaceId: string;
    readonly floorArea: ThermalEvidenceQuantity<"area", "m2">;
    readonly occupants: ThermalEvidenceQuantity<"count", "ea">;
    readonly lighting: ThermalEvidenceQuantity<"power_real", "W">;
    readonly equipment: ThermalEvidenceQuantity<"power_real", "W">;
    readonly infiltration: ThermalEvidenceQuantity<"air_change_rate", "ACH">;
    readonly outdoorAir: ThermalEvidenceQuantity<"flow_air", "m3/s">;
    /** outdoorAir is "ventilation_calc" when the governing ventilation result (Voz) set the figure. */
    readonly sources: Readonly<Record<"occupants" | "lighting" | "equipment" | "infiltration", "authored" | "space_use" | "load_point" | "ashrae_default">>
      & { readonly outdoorAir: "authored" | "space_use" | "load_point" | "ashrae_default" | "ventilation_calc" };
  }[];
  readonly missingFacts: readonly { readonly fact: string; readonly spaceId?: string }[];
  readonly compileWarnings: readonly string[];
  readonly schemaErrors: readonly string[];
}

export interface BuildingEnvelopeScheduleSpec {
  /** Retain source precision for net assembly areas and U-values in SI and for air flows used in later calculations. */
  readonly sourcePrecision?: boolean;
  readonly spaceIds?: readonly string[];
  readonly unitId?: string;
  readonly indoorCoolingF?: number;
  readonly indoorHeatingF?: number;
  /** "ashrae_90_1_2019" (default) or "iecc_2021" (Tables C402.1.4 / C402.4). Rows keep ashrae901Limit either way. */
  readonly codeBasis?: "ashrae_90_1_2019" | "iecc_2021";
  /** IECC column: "group_r" for residential Group R (multifamily), else "all_other" (default, with a warning). */
  readonly occupancy?: "group_r" | "all_other";
  /** Check against this climate zone instead of the site's (reported as source "override"). */
  readonly climateZone?: string;
  readonly framedWallClass?: "metal_building" | "metal_framed" | "wood_framed_and_other";
  readonly roofClass?: "insulation_above_deck" | "metal_building" | "attic_and_other";
  readonly daylightResponsiveControls?: boolean;
}
/** One room's inputs to the load calculation, each with where it came from. */
export interface SpaceLoadAssumption extends Readonly<Record<string, unknown>> {
  readonly spaceId: string;
  readonly spaceNumber: string;
  readonly spaceName: string;
  readonly occupants: number;
  readonly occupantSource: string;
  readonly lpdWPerFt2: number;
  readonly lightingSource: string;
  readonly epdWPerFt2: number;
  readonly equipmentSource: string;
  /**
   * When its people, lights and equipment run. \`coolingDay\` is the cooling design day in words: "06:00–21:00 (20–100%)", "All day" or "Off".
   * \`source\` is "room" (own or inherited from a suite), "unit" (serving unit) or "none" (full all day).
   * A fallback indicates an unusable schedule or a missing cooling day rule. Both use full gains all day.
   */
  readonly gainHours: { readonly scheduleKey: string | null; readonly scheduleName: string | null; readonly source: "room" | "unit" | "none"; readonly inheritedFromSpaceId?: string; readonly fallback?: "unusable_schedule" | "no_cooling_rule"; readonly coolingDay: string };
  /**
   * The heat people, lights and equipment give off, how it splits and when each runs. Shares run from 0 to 1.
   * An input's \`source\` is "authored", "space_use" or "default"; \`basis\` names the document; \`unverified\` marks a default to confirm.
   */
  readonly gains: {
    /** \`heatW\`: total heat of one person, W. \`sensibleW\`: the sensible part at the cooling setpoint. A null \`sensibleFraction\` lets EnergyPlus work it out from the room's temperature. */
    readonly people: { readonly activity: PeopleActivity | null; readonly heatW: GainInput; readonly sensibleFraction: GainInput<number | null>; readonly radiantFraction: GainInput; readonly sensibleW: number; readonly hours: SpaceLoadAssumption["gainHours"] };
    readonly lighting: { readonly mounting: LightMounting | null; readonly returnFraction: GainInput; readonly radiantFraction: GainInput; readonly visibleFraction: GainInput; readonly convectiveFraction: number; readonly hours: SpaceLoadAssumption["gainHours"] };
    readonly equipment: { readonly radiantFraction: GainInput; readonly latentFraction: GainInput; readonly ventedFraction: GainInput; readonly convectiveFraction: number; readonly hours: SpaceLoadAssumption["gainHours"] };
  };
}
export interface GainInput<T = number> { readonly value: T; readonly source: "authored" | "space_use" | "default"; readonly basis: string; readonly unverified: boolean }
export type PeopleActivity = "seated_quiet" | "light_work" | "standing" | "walking" | "cooking" | "lifting" | "dancing" | "exercise" | "competitive_sport";
export type LightMounting = "recessed_lens" | "recessed_louver" | "recessed_direct_indirect" | "surface" | "pendant" | "pendant_indirect";
export interface BuildingEnvelopeScheduleResult {
  readonly ok: boolean;
  readonly grossExtWallFt2: number;
  readonly glazingFt2: number;
  readonly overallWwrPct: number;
  readonly roofFt2: number;
  readonly groundSlabFt2: number;
  readonly totalUaBtuhPerF: number;
  /** Assembly rows including uValueSi, uValueIp, rValueSi, rValueIp, shgc, thermalMassMode, heatCapacityJPerM2K, epConstructionName, planCardinals, trueCardinals, trueAzimuthsDeg, compliance. */
  readonly assemblies: readonly Record<string, unknown>[];
  /** Cardinal orientation breakdown separating Plan North (orientation, planCardinal) from True North (trueCardinal, trueAzimuthDeg, displayLabel). */
  readonly byOrientation: readonly Record<string, unknown>[];
  /** Per-surface envelope details (thermalMassMode, heatCapacityJPerM2K, planOrientation, trueCardinal, trueAzimuthDeg, orientationDisplayLabel) when present in raw.detail. */
  readonly surfaces?: readonly Record<string, unknown>[];
  readonly spaceAssumptions: readonly SpaceLoadAssumption[];
  /** Simulation basis including trueNorthDeg, planNorthLabel, isRotatedFromTrueNorth, climateZone, epJsonDigest, designDays, and solverProvenance. */
  readonly simulationBasis: Record<string, unknown> | null;
  readonly totals: Record<string, unknown> | null;
  readonly issues: readonly { readonly severity: string; readonly message: string }[];
  readonly raw: CalcRun;
}
export interface SpaceThermalLoadsSpec {
  readonly spaceId?: string;
  readonly spaceIds?: readonly string[];
  readonly lightingPowerDensity?: Measure | null;
  readonly plugLoadDensity?: Measure | null;
  readonly infiltration?: Measure | number | null;
  readonly coolingSetpoint?: Measure | null;
  readonly heatingSetpoint?: Measure | null;
  /** Heat each person gives off, for adults by activity. State \`heatPerPerson\` (thermal_power) for children or a mixed group. Percents run from 0 to 100; null clears. */
  readonly people?: { readonly activity?: PeopleActivity | null; readonly heatPerPerson?: Measure | null; readonly sensiblePct?: number | null; readonly radiantPct?: number | null };
  /** Where the lights' heat goes. The rest is convective. */
  readonly lights?: { readonly mounting?: LightMounting | null; readonly toReturnPct?: number | null; readonly radiantPct?: number | null; readonly visiblePct?: number | null };
  /** Where the equipment's heat goes. \`ventedPct\` leaves by a hood and never reaches the room. The rest is convective. */
  readonly equipment?: { readonly radiantPct?: number | null; readonly latentPct?: number | null; readonly ventedPct?: number | null };
}
export interface SpaceThermalLoadsResult {
  readonly spaceIds: readonly string[];
  readonly updated: Readonly<Record<string, number | string | null>>;
}
export interface ProfileViewInputSpec {
  readonly id?: string; readonly name: string; readonly discipline?: string;
  readonly horizontalScale: number; readonly verticalScale: number;
  readonly startStation: Measure; readonly endStation: Measure;
  readonly minElevation: Measure; readonly maxElevation: Measure;
  readonly stationMajorStep?: Measure; readonly elevationMajorStep?: Measure;
  readonly stationStyle?: "us_feet" | "metric"; readonly alignmentId?: string;
  readonly series?: readonly {
    readonly id: string; readonly label: string;
    readonly points: readonly { readonly station: Measure; readonly elevation: Measure }[];
    readonly style?: "solid" | "dashed" | "halftone"; readonly pen?: "thin" | "medium" | "wide" | "heavy";
  }[];
  readonly structures?: readonly {
    readonly id: string; readonly label: string; readonly station: Measure;
    readonly top: Measure; readonly bottom: Measure; readonly width?: Measure;
    readonly inverts?: readonly { readonly label: string; readonly elevation: Measure }[];
  }[];
  readonly runs?: readonly {
    readonly id: string; readonly label?: string;
    readonly startStation: Measure; readonly startInvert: Measure;
    readonly endStation: Measure; readonly endInvert: Measure;
    readonly diameter: Measure; readonly slopeLabel?: string;
  }[];
  readonly crossings?: readonly {
    readonly id: string; readonly label: string; readonly station: Measure;
    readonly elevation: Measure; readonly diameter: Measure;
  }[];
  readonly bands?: readonly {
    readonly label: string; readonly values: readonly { readonly station: Measure; readonly text: string }[];
  }[];
}
export type RunResult = { readonly ok: true; readonly run: CalcRun } | { readonly ok: false; readonly reason: string };
export type CivilFeatureLineRole =
  | "building_pad" | "curb_top" | "curb_bottom" | "gutter" | "sidewalk" | "swale"
  | "retaining_wall_top" | "retaining_wall_bottom" | "daylight" | "breakline"
  | "ada_route" | "ada_stall" | "ada_ramp" | "parcel_boundary"
  | "setback_line" | "easement_line" | "silt_fence" | "super_silt_fence"
  | "diversion_dike" | "swept_path" | "fire_lane" | "parking_striping" | "site_fence";
export interface CivilImportLandXmlSpec {
  readonly landXml: string; readonly level?: string;
  readonly roles?: Readonly<Record<string, "existing" | "proposed" | "unassigned">>;
}
export interface CivilFeatureLineVertexSpec {
  readonly x: Measure | number; readonly y: Measure | number;
  readonly elevation?: Measure | number; readonly gradePctFromPrev?: number;
  readonly relativeToSurfaceId?: string; readonly offset?: Measure | number; readonly label?: string;
}
export interface CivilFeatureLineSpec {
  /** Persist the terrain check for a swept_path line. */
  readonly sweptPathTerrain?: CivilSweptPathTerrain;
  readonly id?: string; readonly name: string; readonly role: CivilFeatureLineRole;
  readonly closed?: boolean; readonly vertices: readonly CivilFeatureLineVertexSpec[];
  readonly site?: string; readonly priority?: number; readonly crossSlopePct?: number;
  readonly parentFeatureLineId?: string; readonly targetSurfaceId?: string; readonly level?: string;
}
export interface CivilTerrainWallContactSpec {
  readonly id: string;
  readonly wallId: string;
  readonly wallSide: "left" | "right";
  readonly terrainId: string;
  /** The two plan points that end the stretch. It runs between where they fall on the wall. */
  readonly from: PlanPoint;
  readonly to: PlanPoint;
  readonly gradeLineId?: string;
}

export interface CivilGradingSpotSpec {
  readonly id?: string; readonly x: Measure | number; readonly y: Measure | number;
  readonly elevation: Measure | number; readonly priority?: number;
}
export interface CivilSpotElevationSpec {
  readonly id: string; readonly role: "grade" | "meet" | "top_of_curb";
  readonly x: Measure | number; readonly y: Measure | number; readonly elevation: Measure | number;
  readonly basis: "survey" | "design"; readonly label?: string; readonly level?: string;
}
export interface CivilBuildGradingSurfaceSpec {
  readonly id?: string; readonly name: string; readonly role?: "existing" | "proposed" | "unassigned";
  readonly linearUnit?: "ft" | "m" | "mm" | "in"; readonly featureLineIds?: readonly string[];
  readonly spotPoints?: readonly CivilGradingSpotSpec[]; readonly spotElevationIds?: readonly string[];
  readonly padExclusions?: readonly (readonly { readonly x: Measure | number; readonly y: Measure | number }[])[];
  readonly outerBoundary?: readonly { readonly x: Measure | number; readonly y: Measure | number }[];
  readonly hideBoundaries?: readonly (readonly { readonly x: Measure | number; readonly y: Measure | number }[])[];
  readonly compositeBaseSurfaceId?: string; readonly level?: string;
}
export interface CivilEarthworkSpec {
  readonly existingId: string; readonly proposedId: string;
  readonly topsoilDepth?: Measure | number; readonly cutShrinkFactor?: number; readonly fillSwellFactor?: number;
  readonly strata?: readonly { readonly id?: string; readonly name: string; readonly depth: Measure | number; readonly outline: readonly { readonly x: Measure | number; readonly y: Measure | number }[] }[];
  readonly zones?: readonly { readonly id: string; readonly name: string; readonly phase?: string; readonly outline: readonly { readonly x: Measure | number; readonly y: Measure | number }[] }[];
}
export interface CivilTimeOfConcentrationSpec {
  readonly method: "kirpich" | "tr55"; readonly length?: Measure | number; readonly slopeFtPerFt?: number;
  readonly segments?: readonly Record<string, unknown>[]; readonly minInletTimeMin?: number;
  readonly returnPeriodYr?: number; readonly subareas?: readonly Record<string, unknown>[];
}
export interface CivilStormHydraulicsSpec {
  readonly returnPeriodYr?: number; readonly useIdf?: boolean;
  readonly tailwaterElev?: Measure | number; readonly minFreeboard?: Measure | number;
}
export interface CivilHec22SegmentSpec {
  readonly id?: string; readonly from: string; readonly to: string;
  readonly diameter: Measure | number; readonly flowCfs: number; readonly length: Measure | number;
  readonly invUpper: Measure | number; readonly invLower: Measure | number; readonly manningN?: number;
  readonly rimElev?: Measure | number; readonly deflectionDeg?: number; readonly accessHoleDiam?: Measure | number;
}
export interface CivilHec22Spec {
  readonly segments: readonly CivilHec22SegmentSpec[]; readonly tailwaterElev?: Measure | number;
  readonly benching?: "flat" | "depressed" | "half" | "full"; readonly minFreeboard?: Measure | number;
}
export interface CivilInletCapacitySpec {
  readonly placement: "sag" | "on_grade"; readonly inletType: "grate" | "curb" | "combo";
  readonly flowCfs: number; readonly longitudinalSlope?: number; readonly crossSlope?: number;
  readonly gutterManningN?: number; readonly maxSpread?: Measure | number; readonly cloggingFactor?: number;
  readonly grateWidth?: Measure | number; readonly grateLength?: Measure | number; readonly openAreaFt2?: number;
  readonly perimeter?: Measure | number; readonly curbLength?: Measure | number; readonly curbHeight?: Measure | number;
  readonly head?: Measure | number;
}
export interface CivilDetentionRoutingSpec {
  readonly area: Measure | number; readonly rainfallIn: number; readonly curveNumber: number;
  readonly tcMin: number; readonly dtMin?: number;
  readonly basin: Record<string, unknown>; readonly outlets: readonly Record<string, unknown>[];
}
export interface CivilInletChartBoxSpec {
  readonly x: Measure; readonly y: Measure; readonly width: Measure; readonly height: Measure;
}
export interface CivilInletChartOptions { readonly id?: string; readonly title?: string; readonly curveId?: string; readonly autoZoom?: boolean; readonly maxHeadFt?: number; readonly maxFlowCfs?: number; readonly designHeadFt?: number; readonly designFlowCfs?: number; }
export interface CivilFireFlowSpec {
  readonly areaFt2?: number; readonly area?: Measure | number; readonly constructionType?: string;
  readonly occupancyFactor?: number; readonly sprinklerReductionPct?: number; readonly minimumFloorGpm?: number;
  readonly isSprinklered?: boolean; readonly buildingType?: string;
}
export interface CivilUtilityDemandSpec {
  readonly uses?: readonly { readonly label?: string; readonly useType: string; readonly areaFt2?: number; readonly count?: number; readonly customGpd?: number }[];
  readonly readModelSpaces?: boolean; readonly defaultModelUseType?: string;
  readonly waterPeakDayFactor?: number; readonly waterPeakHourFactor?: number; readonly sanitaryReturnFraction?: number;
}
export interface CivilPressureHydraulicsSpec {
  readonly length: Measure | number; readonly diameter: Measure | number; readonly flowGpm: number;
  readonly material?: string; readonly hazenWilliamsC?: number; readonly inletPressurePsi?: number;
  readonly elevationGain?: Measure | number; readonly fitting?: string; readonly testPressurePsi?: number;
  readonly soilBearingPsf?: number; readonly coverDepth?: Measure | number;
}
export interface CivilSanitaryHydraulicsSpec {
  readonly diameter: Measure | number; readonly slopePct: number; readonly peakFlowGpm?: number;
  readonly peakFlowCfs?: number; readonly material?: string; readonly manningN?: number;
  readonly pipeRole?: "main" | "lateral" | "force_main";
}
export interface CivilSiteUtilitiesSpec { readonly includeStorm?: boolean; readonly minCoverFt?: number; readonly minHorizontalSepFt?: number; readonly minVerticalSepIn?: number; }
export interface CivilImportLandXmlPipeNetworksSpec {
  readonly landXml: string; readonly level?: string; readonly idPrefix?: string;
  readonly includeAlignments?: boolean; readonly systemKindOverride?: string;
}
export interface CivilExportLandXmlSpec {
  readonly linearUnit?: "foot" | "meter"; readonly includeSurfaces?: boolean;
  readonly includeAlignments?: boolean; readonly projectName?: string;
}
export type CivilSiteZonePurpose =
  | "civil.parcel" | "civil.setback" | "civil.easement" | "civil.parking_bay"
  | "civil.pavement_area" | "civil.sidewalk" | "civil.open_space"
  | "civil.esc_lod" | "civil.esc_stockpile" | "civil.esc_seeding_zone" | "civil.landscape_bed";
/** A hash of the exact native record visible to this script. It does not sign it or assert authorship. */
export interface CivilSiteEvidencePin { readonly id: string; readonly sha256: string }

type SiteRuleBasis = { readonly id: string; readonly basis: string };
export type CivilSiteConstraint = SiteRuleBasis & (
  | { readonly kind: "elevation"; readonly surface: CivilSiteEvidencePin; readonly at: { readonly x: Measure; readonly y: Measure }; readonly minimum: Measure; readonly maximum: Measure }
  | { readonly kind: "parcel_footprint"; readonly parcel: CivilSiteEvidencePin; readonly footprint: CivilSiteEvidencePin }
  | { readonly kind: "phase_footprint"; readonly parcel: CivilSiteEvidencePin; readonly footprint: CivilSiteEvidencePin; readonly limit: CivilSiteEvidencePin; readonly stage: CivilSiteEvidencePin }
  | { readonly kind: "access_grade"; readonly line: CivilSiteEvidencePin; readonly maxGradePct: number; readonly maxCrossSlopePct: number }
  | { readonly kind: "drainage_grade"; readonly line: CivilSiteEvidencePin; readonly minFallPct: number }
  | { readonly kind: "sampled_utility_cover"; readonly surface: CivilSiteEvidencePin; readonly segment: CivilSiteEvidencePin; readonly level: CivilSiteEvidencePin; readonly system: CivilSiteEvidencePin; readonly minimum: Measure; readonly step: Measure }
  | { readonly kind: "external_evidence"; readonly role: "foundation_ground_and_reactions" | "roof_loads_and_clearance" | "utility_owner_approval"; readonly reference: string }
);

export interface CivilSiteConstraintsSpec {
  readonly site: CivilSiteEvidencePin;
  readonly datum: string;
  readonly rules: readonly CivilSiteConstraint[];
}

export interface CivilSiteConstraintsReport {
  readonly schema: "civil-site-constraints/1";
  readonly modelId: string;
  readonly revision: number;
  readonly site: CivilSiteEvidencePin;
  readonly datum: string;
  readonly rows: readonly {
    readonly criterion: SiteRuleBasis & { readonly kind: CivilSiteConstraint["kind"] };
    readonly status: "meets" | "does_not_meet" | "unresolved";
    readonly message: string;
    readonly measurements?: Readonly<Record<string, number>>;
  }[];
  readonly counts: { readonly meets: number; readonly doesNotMeet: number; readonly unresolved: number };
  /** Canonical checksum of the report without this field, not a signature or approval. */
  readonly sha256: string;
}
export interface CivilSiteZoneSpec {
  readonly id?: string; readonly name: string; readonly purpose: CivilSiteZonePurpose;
  readonly level?: string; readonly outline: readonly { readonly x: Measure | number; readonly y: Measure | number }[];
  readonly stageId?: string; readonly values?: Readonly<Record<string, string | number | boolean>>;
}
export interface CivilSiteStatisticsSpec {
  readonly maxFar?: number; readonly maxImperviousPct?: number; readonly minOpenSpacePct?: number;
  readonly parkingRatioPer1000Sf?: number; readonly requiredLoadingSpaces?: number; readonly iteLandUseCode?: string;
}
export interface CivilEscTakeoffSpec { readonly stageId?: string; readonly inletProtectionRadiusFt?: number; readonly perimeterThresholdSqFt?: number; }
export interface CivilLandscapeSpec { readonly minInteriorPct?: number; readonly peripheralTreeSpacingFt?: number; }
export type CivilPlantSpecies = "royal_palm" | "sabal_palm" | "foxtail_palm" | "date_palm" | "clipped_hedge" | "ornamental_grass" | "tropical_shrub";
export type CivilAmenityItem = "chaise_lounge" | "market_umbrella" | "cabana" | "fire_pit";
export type CivilSiteLightItem = "uplight_2700k" | "uplight_3000k" | "string_lights" | "pool_light";
export interface CivilSitePlacement { readonly level?: string; readonly at: PlanPoint; readonly rotationDeg?: number; readonly onSlab?: string; readonly mark?: string; readonly id?: string }
export interface CivilPlantSpec extends CivilSitePlacement {
  readonly species: CivilPlantSpecies; readonly trunkHeight?: Measure; readonly frondLength?: Measure;
  readonly plantHeight?: Measure; readonly length?: Measure; readonly width?: Measure;
}
export interface CivilAmenitySpec extends CivilSitePlacement { readonly item: CivilAmenityItem; readonly open?: boolean }
export interface CivilScaleFigureSpec extends CivilSitePlacement { readonly pose: "standing" | "seated" }
export interface CivilSiteLightSpec extends Omit<CivilSitePlacement, "at"> {
  readonly item: CivilSiteLightItem; readonly at?: PlanPoint; readonly onWall?: WallMountSpec | "nearest"; readonly height?: Measure;
  readonly span?: Measure; readonly hangHeight?: Measure; readonly sag?: Measure;
}
export interface CivilGroundcoverSpec {
  readonly level?: string; readonly points: readonly PlanPoint[]; readonly holes?: readonly (readonly PlanPoint[])[];
  readonly depth?: Measure; readonly top?: Measure; readonly species?: string; readonly mark?: string; readonly id?: string;
}
/** Only supplied vehicle or project limits are checked. */
export interface CivilSweptPathLimits {
  readonly groundClearanceMm?: number;
  readonly approachAngleDeg?: number;
  readonly departureAngleDeg?: number;
  readonly maxGradePct?: number;
  readonly maxCrossSlopePct?: number;
}
export interface CivilSweptPathTerrain extends CivilSweptPathLimits {
  readonly surfaceId: string;
}
/** Custom read-time vehicle dimensions in feet, steering angle in degrees.
 * Width and wheelbase: 0.1–100 ft. Overhangs: 0–100 ft. Steer: 3–80° inclusive.
 * Trailer kingpin offset is signed (positive forward), ±100 ft. */
export interface CivilDesignVehicleSpec extends CivilSweptPathLimits {
  readonly id: string;
  readonly name: string;
  readonly widthFt: number;
  readonly wheelbaseFt: number;
  readonly frontOverhangFt: number;
  readonly rearOverhangFt: number;
  readonly maxSteerAngleDeg: number;
  readonly trailer?: {
    readonly kingpinOffsetFt: number;
    readonly wheelbaseFt: number;
    readonly frontOverhangFt: number;
    readonly rearOverhangFt: number;
    readonly widthFt: number;
  };
}
export interface CivilSweptPathSpec {
  readonly terrain?: CivilSweptPathTerrain;
  readonly vehicle?: "fire_apparatus" | "su_30" | "refuse_truck" | "wb_50" | "wb_67" | CivilDesignVehicleSpec;
  readonly featureLineId?: string; readonly centerlineFt?: readonly { readonly xFt: number; readonly yFt: number }[];
  readonly clearanceBufferFt?: number; readonly stepFt?: number;
}
export interface CivilSiteComplianceSpec { readonly stageId?: string; readonly iteLandUseCode?: string; }
export type CivilSitePlanMode = "off" | "site_plan" | "grading" | "esc" | "landscaping" | "utilities" | "photometrics";
export interface CivilSitePlanGraphicsSpec {
  readonly mode?: CivilSitePlanMode; readonly maskBuildingInterior?: boolean;
  readonly showMetesAndBounds?: boolean; readonly showParkingStriping?: boolean; readonly showSweptPath?: boolean;
  readonly escStageId?: string; readonly showLegend?: boolean;
  /** Flat slab whose top is the finished floor. Pass null to clear the selection. */
  readonly finishedFloorSlabId?: string | null;
  /** "datum" reads a tied vertical datum. "project" (default) reads project elevations. */
  readonly elevations?: "datum" | "project";
}
export interface CivilZoningRequirementsSpec {
  readonly parcelNumber?: string; readonly zoningDistrict?: string; readonly deedRef?: string;
  readonly maxFar?: number; readonly maxImperviousPct?: number; readonly minOpenSpacePct?: number;
  readonly iteLandUseCode?: string; readonly parkingRatioPer1000Sf?: number; readonly requiredLoadingSpaces?: number;
  readonly frontSetback?: Measure | number; readonly sideSetback?: Measure | number; readonly rearSetback?: Measure | number;
}
export type StageDependencyType = "FS" | "SS" | "FF" | "SF";
export interface StageDependency { readonly predecessorId: string; readonly type: StageDependencyType; readonly lagDays?: number; }
export interface StageSegment { readonly start: string; readonly finish: string; readonly label?: string; }
export interface ScheduleStageSummary {
  readonly id: string; readonly name: string; readonly order: number; readonly kind: "task" | "milestone";
  readonly phaseId?: string; readonly plannedStart?: string; readonly plannedFinish?: string;
  readonly baselineStart?: string; readonly baselineFinish?: string; readonly percentComplete: number;
  readonly dependencies: readonly StageDependency[]; readonly segments: readonly StageSegment[]; readonly elementCount: number;
  readonly plannedState?: PlannedStageState;
}
export interface AddScheduleStageSpec {
  readonly id?: string; readonly name: string; readonly kind?: "task" | "milestone"; readonly order?: number;
  readonly phaseId?: string; readonly plannedStart?: string; readonly plannedFinish?: string;
  readonly baselineStart?: string; readonly baselineFinish?: string; readonly percentComplete?: number;
  readonly dependencies?: readonly StageDependency[]; readonly segments?: readonly StageSegment[];
  readonly zoneIds?: readonly string[]; readonly classIds?: readonly string[]; readonly elementIds?: readonly string[];
}
export interface EditScheduleStagePatch {
  readonly name?: string; readonly kind?: "task" | "milestone"; readonly phaseId?: string | null;
  readonly plannedStart?: string | null; readonly plannedFinish?: string | null;
  readonly baselineStart?: string | null; readonly baselineFinish?: string | null;
  readonly percentComplete?: number | null; readonly dependencies?: readonly StageDependency[] | null;
  readonly segments?: readonly StageSegment[] | null; readonly zoneIds?: readonly string[]; readonly classIds?: readonly string[];
}
export interface GanttDependencyEdge {
  readonly predecessorId: string; readonly successorId: string; readonly type: StageDependencyType;
  readonly lagDays: number; readonly violated: boolean; readonly violationDays: number; readonly critical: boolean;
}
export interface GanttStageAnalysis {
  readonly id: string; readonly name: string; readonly order: number; readonly kind: "task" | "milestone";
  readonly phaseId?: string; readonly scheduled: boolean; readonly plannedStart?: string; readonly plannedFinish?: string;
  readonly durationDays: number | null; readonly baselineStart?: string; readonly baselineFinish?: string;
  readonly startVarianceDays: number | null; readonly finishVarianceDays: number | null;
  readonly slipStatus: "ahead" | "on_track" | "slipped" | "no_baseline"; readonly percentComplete: number;
  readonly segments: readonly StageSegment[]; readonly dependencies: readonly StageDependency[];
  readonly earlyStart?: string; readonly earlyFinish?: string; readonly lateStart?: string; readonly lateFinish?: string;
  readonly totalFloatDays: number | null; readonly freeFloatDays: number | null; readonly isCritical: boolean; readonly elementCount: number;
}
export interface GanttPhaseRollup {
  readonly phaseId: string; readonly phaseName: string; readonly stageIds: readonly string[];
  readonly plannedStart?: string; readonly plannedFinish?: string; readonly durationDays: number | null;
  readonly elementCount: number; readonly percentComplete: number; readonly hasCritical: boolean;
}
/** Where analyzeGantt's data date came from: the option, the planned span, or nowhere (nothing is scheduled). */
export type GanttDataDateSource = "supplied" | "planned_span" | "none";
/** dataDate: the option, else 35% through the planned span, else null; the kit never reads the clock. */
export interface GanttScheduleAnalysis {
  readonly dataDate: string | null; readonly dataDateSource: GanttDataDateSource; readonly projectStart: string | null; readonly projectFinish: string | null;
  readonly totalDurationDays: number; readonly stages: readonly GanttStageAnalysis[];
  readonly phaseRollups: readonly GanttPhaseRollup[]; readonly edges: readonly GanttDependencyEdge[];
  readonly criticalStageIds: readonly string[]; readonly unscheduledStageIds: readonly string[];
  readonly dependencyViolations: readonly GanttDependencyEdge[]; readonly cycles: readonly (readonly string[])[];
}
export interface CascadeShiftItem {
  readonly stageId: string; readonly name: string; readonly beforeStart: string; readonly beforeFinish: string;
  readonly afterStart: string; readonly afterFinish: string; readonly deltaDays: number; readonly reason: string;
}
export interface CascadeShiftPreview {
  readonly rootStageId: string; readonly requestedDeltaDays: number; readonly updates: readonly CascadeShiftItem[];
}
export interface SchedulePlayback {
  readonly completeRead: boolean;
  readonly date: string;
  readonly dates: readonly string[];
  readonly linkedPhase: { readonly id: string; readonly name: string } | null;
  readonly elementIds: Readonly<Record<PlannedStageState, readonly string[]>>;
  readonly undatedStageIds: readonly string[];
}
export type PlannedStageState = "not-started" | "in-progress" | "complete";
export type PackSet = unknown;
export interface Money { readonly minor: number; readonly currency: string; }
export type ReaderParty = string;
export interface CostParty { readonly kind: string; readonly id: string; readonly label: string; }
export interface CostProvenance { readonly ownedBy: { readonly party: string; readonly person?: string }; readonly source: string; readonly date: string; }
export interface LaborRateComponent { readonly hoursPerUnit: number; readonly ratePerHour: Money; readonly crew?: string; }
export interface CostRateBreakdown {
  readonly material?: Money; readonly labor?: LaborRateComponent; readonly equipment?: Money;
  readonly subcontract?: Money; readonly indirectPct?: number; readonly markupPct?: number;
}
export interface CostRate {
  /** A classification code, or one of the native selectors below (classId, groupKey, typeId, …). */
  readonly classification?: { readonly system: string; readonly code: string; readonly label?: string };
  readonly classId?: string; readonly groupKey?: string; readonly sizeGroup?: string; readonly systemId?: string; readonly systemKind?: string;
  readonly stageId?: string; readonly typeId?: string; readonly unitRate: Money;
  readonly breakdown?: CostRateBreakdown; readonly description?: string;
  readonly measure: string; readonly per: string; readonly provenance: CostProvenance;
}
export interface CostSourceDef {
  readonly id: string; readonly party: CostParty; readonly basis: string; readonly basisLevel?: string;
  readonly currency: string; readonly effectiveDate: string;
  readonly visibility: { readonly kind: "party_only" } | { readonly kind: "shared_with"; readonly parties: readonly string[] };
  rates(): readonly CostRate[];
}
export type ReaderCostSources = readonly CostSourceDef[];
export interface TakeoffOptions {
  readonly system?: string; readonly stageId?: string;
}
export interface TakeoffTotal {
  readonly key: string; readonly group: { readonly key: string; readonly label: string; readonly classification?: { readonly system: string; readonly code: string; readonly label?: string } };
  /** The line's class ("struct.beam_precast"), or null when unclassed. */
  readonly classId: string | null; readonly sizeGroup: string | null;
  readonly stageId: string | null; readonly typeId: string | null; readonly systemId: string | null; readonly systemKind: string | null;
  readonly measure: { readonly key: string; readonly kind: string; readonly unit: string; readonly from: string; readonly label?: string };
  /** SI, in measure.unit (m, m2, m3, kg, ea). */
  readonly value: number;
  readonly elementCount: number;
}
export interface PriceTakeoffOptions { readonly sources?: ReaderCostSources; }
export interface PricedBreakdownTotals {
  readonly material: Money; readonly labor: Money; readonly laborHours: number; readonly crews?: readonly string[];
  readonly equipment: Money; readonly subcontract: Money; readonly indirects: Money; readonly markup: Money;
}
export type PricingCoverageStatus = "complete" | "partial" | "unpriced";
export interface PricingCoverage { readonly status: PricingCoverageStatus; readonly pricedCount: number; readonly unpricedCount: number; }
export interface RateBreakdownGap {
  readonly system: string; readonly code: string; readonly measure: string; readonly per: string;
  readonly stageId?: string; readonly typeId?: string;
  readonly unitRate: Money; readonly builtUp: Money | null; readonly gapMinor: number | null;
  readonly message: string;
}
export interface PricedTakeoff {
  readonly source: { readonly id: string; readonly party: CostParty; readonly basis: string; readonly basisLevel?: string; readonly currency: string; readonly effectiveDate: string };
  readonly lines: readonly Record<string, unknown>[]; readonly unpriced: readonly Record<string, unknown>[];
  readonly noRate: readonly Record<string, unknown>[]; readonly total: Money; readonly coverage: PricingCoverage;
  readonly breakdownTotals?: PricedBreakdownTotals; readonly breakdownGaps?: readonly RateBreakdownGap[]; readonly totalProvenance: Record<string, unknown>;
}
export type ProFormaColumnBy = "phase" | "stage" | "building" | "none";
/** amount per area unit ("ft2", "m2"), per dwelling "unit" or per parking "stall". */
export interface ProFormaRate { readonly amount: Money; readonly per: string; }
export interface ProFormaIncomeRate extends ProFormaRate { readonly period: "month" | "year"; }
export type ProFormaOpex = { readonly shareOfIncome: number } | ProFormaIncomeRate;
/** A total (spread over the columns by the use's floor area) or one count per column key. */
export type ProFormaCountInput = number | Readonly<Record<string, number>>;
export interface ProFormaUseInput {
  readonly label?: string; readonly hardCost?: ProFormaRate; readonly rent?: ProFormaIncomeRate;
  /** Rentable ÷ gross area for a rent per area, 0 to 1. */
  readonly efficiency?: number; readonly vacancy?: number; readonly opex?: ProFormaOpex;
  readonly units?: ProFormaCountInput; readonly stalls?: ProFormaCountInput;
}
export interface ProFormaInput {
  readonly currency: string; readonly columns?: ProFormaColumnBy;
  /** Assumptions per use tag ("residential", "parking_garage"); only floors with these tags count. */
  readonly uses: Readonly<Record<string, ProFormaUseInput>>;
  readonly capRate: number; readonly vacancy?: number; readonly opex?: ProFormaOpex; readonly softCostShare?: number;
  readonly land?: Money | Readonly<Record<string, Money>>;
  readonly targetProfit?: { readonly share: number; readonly of: "cost" | "value" };
  readonly ignore?: readonly string[]; readonly groups?: readonly string[]; readonly areaUnit?: string;
  readonly occupancyKey?: string; readonly unitTypeKey?: string; readonly stallCountKeys?: readonly string[];
}
export type ProFormaSourceKind = "model" | "input" | "input_allocated" | "none";
export interface ProFormaSource {
  readonly quantity: "gsf" | "units" | "stalls" | "land"; readonly column: string; readonly use?: string;
  readonly source: ProFormaSourceKind; readonly count?: number; readonly area?: Measure;
  readonly elementIds?: readonly string[]; readonly elementCount?: number; readonly note?: string;
}
export interface ProFormaWarning {
  readonly code: "missing_occupancy" | "unmapped_occupancy" | "zero_area" | "count_conflict" | "missing_count" | "unassigned_count" | "demolished" | "unknown_column" | "no_target_profit" | "negative_count";
  readonly message: string; readonly ids?: readonly string[];
}
export interface ProFormaAreaRow {
  readonly column: string; readonly building: string; readonly level: { readonly id: string; readonly name: string } | null;
  readonly use: string; readonly area: Measure; readonly floors: number; readonly elementIds: readonly string[];
}
export interface ProFormaUseLine {
  readonly use: string; readonly label: string; readonly gsf: Measure; readonly units: number; readonly stalls: number;
  readonly hardCost: Money; readonly grossPotentialRent: Money; readonly vacancy: Money; readonly effectiveGrossIncome: Money;
  readonly operatingExpenses: Money; readonly noi: Money;
}
export interface ProFormaFigures {
  readonly gsf: Measure; readonly units: number; readonly stalls: number;
  readonly hardCost: Money; readonly softCost: Money; readonly land: Money; readonly totalDevelopmentCost: Money;
  readonly grossPotentialRent: Money; readonly vacancy: Money; readonly effectiveGrossIncome: Money; readonly operatingExpenses: Money;
  readonly noi: Money; readonly yieldOnCost: number | null; readonly stabilizedValue: Money; readonly profit: Money;
  readonly margin: number | null; readonly residualLandValue: Money;
}
export interface ProFormaColumn extends ProFormaFigures {
  readonly key: string; readonly label: string; readonly byUse: readonly ProFormaUseLine[]; readonly unitMix: Readonly<Record<string, number>>;
}
export interface ProFormaReport {
  readonly basis: { readonly modelId: string; readonly revision: number }; readonly currency: string; readonly columnBy: ProFormaColumnBy;
  readonly columns: readonly ProFormaColumn[];
  readonly total: ProFormaFigures & { readonly byUse: readonly ProFormaUseLine[]; readonly unitMix: Readonly<Record<string, number>> };
  readonly areas: readonly ProFormaAreaRow[]; readonly sources: readonly ProFormaSource[]; readonly warnings: readonly ProFormaWarning[];
  readonly assumptions: { readonly capRate: number; readonly vacancy: number; readonly softCostShare: number; readonly targetProfit: { readonly share: number; readonly of: "cost" | "value" } | null };
  readonly table: { readonly header: readonly string[]; readonly rows: readonly (readonly string[])[] };
}
export interface PricedDeltaLine {
  readonly group: string; readonly measure: string; readonly label: string;
  readonly quantity: number; readonly per: string; readonly unitRate: Money; readonly amount: Money;
}
export interface PricedDelta {
  readonly source: { readonly id: string; readonly party: CostParty; readonly basis: string; readonly currency: string; readonly effectiveDate: string };
  readonly lines: readonly PricedDeltaLine[];
  readonly noRate: readonly { readonly group: string; readonly label: string }[];
  readonly total: Money; readonly coverage: PricingCoverage;
}
export interface PricedTakeoffReportInput {
  readonly id: string; readonly revision: string;
  readonly scope: { readonly projectId: string; readonly scopeId: string; readonly basis: string; readonly currency: string };
  readonly lineMap?: Readonly<Record<string, { readonly category: string; readonly line: string }>>;
  readonly objectIdsByTakeoffKey?: Readonly<Record<string, readonly string[]>>;
}
export interface PricingBaseline {
  readonly modelId: string; readonly baseRevision: number; readonly capturedAt: string;
  readonly baselineDigest: string; readonly sourceId: string; readonly systems: readonly string[];
  readonly total: Money; readonly elements: Readonly<Record<string, Record<string, unknown>>>;
}
export interface AuditPricingIntegrityOptions {
  readonly reader?: ReaderParty; readonly sources?: ReaderCostSources;
}
export interface PricingIntegrityAudit {
  readonly status: "clean" | "stale"; readonly baselineDigest: string; readonly currentDigest: string;
  readonly subject: string; readonly findings: readonly Record<string, unknown>[];
  readonly visualDiff: { readonly addedIds: readonly string[]; readonly modifiedIds: readonly string[]; readonly deletedIds: readonly string[]; };
  readonly counts: { readonly added: number; readonly modified: number; readonly deleted: number; readonly reclassified: number; readonly restaged: number; readonly total: number; };
  readonly costDelta?: Money;
}
export interface CompareCostSourcesOptions { readonly sources?: ReaderCostSources; readonly referenceSourceId?: string; }
export interface BidLevelingSourceCell {
  readonly unitRate: Money; readonly amount: Money; readonly quantity: number; readonly isBlendedRate?: boolean; readonly laborHours?: number;
}
export interface BidLevelingComparison {
  readonly modelId: string; readonly revision: number; readonly referenceSourceId: string;
  readonly sources: readonly Record<string, unknown>[];
  readonly lines: readonly Record<string, unknown>[];
  readonly scopeGaps: readonly { readonly system: string; readonly code: string; readonly stageId: string | null; readonly missingInSources: readonly string[]; readonly partialInSources?: readonly string[] }[];
}
export interface PinnedCurrencyRate {
  readonly fromCurrency: string; readonly toCurrency: string; readonly rate: number;
  readonly asOfDate: string; readonly sourceRef: string; readonly sourceDigest: string;
}
export interface PinnedCurrencyView {
  readonly approvedNative: Money; readonly converted: Money; readonly fx: PinnedCurrencyRate; readonly viewDigest: string;
}
export interface CurrencyEvidenceReceipt {
  readonly schema: "mutiny-currency-evidence/v1"; readonly scenario: string; readonly asOf: string;
  readonly rounding: "half-away-from-zero" | "half-even";
  readonly basis: { readonly id: string; readonly revision: string; readonly sha256: string };
  readonly rate: { readonly from: string; readonly to: string; readonly targetPerSource: string; readonly effectiveDate: string; readonly publishedOn: string;
    readonly source: { readonly id: string; readonly revision: string; readonly sha256: string } };
  readonly lines: readonly { readonly id: string; readonly original: Money; readonly converted: Money }[];
  readonly sha256: string;
}

export type SheetMatchReason = "linked_detail" | "viewport_plan" | "viewport_3d" | "viewport_section" | "direct_anchor";
export interface SheetElementMatch {
  readonly sheetId: string; readonly sheetNumber: string; readonly sheetTitle: string;
  readonly viewIds: readonly string[]; readonly matchedElementIds: readonly string[];
  readonly reasons: readonly SheetMatchReason[];
}
export interface SheetCoordinationItem {
  readonly id: string; readonly kind: "question" | "submittal" | "divergence" | "determination";
  readonly numberOrTitle: string; readonly summary: string; readonly status: string;
  readonly hubSection: "coordination" | "storybook";
  readonly elementIds: readonly string[]; readonly orphanedElementIds: readonly string[];
}
export interface SheetCoordinationLinks {
  readonly sheetId: string; readonly sheetNumber: string; readonly sheetTitle: string;
  readonly questions: readonly SheetCoordinationItem[]; readonly submittals: readonly SheetCoordinationItem[];
  readonly divergences: readonly SheetCoordinationItem[]; readonly determinations: readonly SheetCoordinationItem[];
  readonly total: number;
}
export interface CoordinationImpact {
  readonly recordKind: "question" | "submittal" | "divergence";
  readonly recordId: string; readonly label: string; readonly severity: "orphan" | "modified";
  readonly touchedElementIds: readonly string[]; readonly orphanedElementIds: readonly string[];
  readonly message: string; readonly hint: string;
}
export interface ElementCoordinationTrace {
  readonly elementIds: readonly string[]; readonly missingElementIds: readonly string[];
  readonly sheets: readonly SheetElementMatch[]; readonly questions: readonly SheetCoordinationItem[];
  readonly submittals: readonly SheetCoordinationItem[]; readonly divergences: readonly SheetCoordinationItem[];
  readonly determinations: readonly SheetCoordinationItem[];
}
export type RecordKind = "determination" | "rule" | "requirement_state" | "question" | "question_answer" | "submittal" | "divergence" | "construction_stage" | "issued_artifact" | "change_order" | (string & {});
export interface RecordRef { readonly kind: RecordKind; readonly id: string; readonly lineageId?: string; }
export interface RecordLink { readonly target: RecordRef; readonly relation: string; readonly note?: string; readonly createdBy?: string; readonly createdAt?: string; }
export interface PartyPrivateNote { readonly partyId: string; readonly text: string; readonly updatedBy?: string; readonly updatedAt?: string; }
export type DocumentEvidenceLocator =
  | { readonly kind: "pdf_page"; readonly page: number; readonly region?: { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number } }
  | { readonly kind: "image_region"; readonly region: { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number } }
  | { readonly kind: "worksheet_cells"; readonly sheet: string; readonly range: string };
export interface DocumentEvidenceAnchor { readonly assetRef: string; readonly digest: string; readonly reading: "direct" | "ocr_pending"; readonly locator: DocumentEvidenceLocator; }
export type IssuedArtifactType = "drawing_set" | "calculation" | "engineering_report";
export type Validity = { readonly state: "holds" } | { readonly state: "may_not_hold"; readonly changes: readonly { readonly id: string; readonly name: string; readonly kind: "changed" | "removed" | "older_rule"; readonly revision: number | null }[]; readonly words: string };
export interface ResolvedRecordLink {
  readonly direction: "outgoing" | "incoming" | "shared_elements"; readonly relation: string;
  readonly targetKind: RecordKind; readonly targetId: string; readonly targetTitle: string;
  readonly targetStatus?: string; readonly lineageId?: string; readonly note?: string;
}
export interface UnifiedStorybookEntry {
  readonly id: string; readonly kind: RecordKind; readonly commercial: boolean;
  readonly numberOrKey: string; readonly title: string; readonly summary: string;
  readonly status: string; readonly author: string; readonly timestamp: string | null; readonly sortTimeMs: number;
  readonly lineageId?: string; readonly discipline?: string; readonly elementIds: readonly string[];
  readonly sheets: readonly SheetElementMatch[]; readonly publicNote?: string;
  readonly privateNotes: readonly PartyPrivateNote[]; readonly evidence: readonly DocumentEvidenceAnchor[];
  readonly links: readonly ResolvedRecordLink[]; readonly validity?: Validity;
  readonly libraryTemplateRef?: { readonly id: string; readonly revision: number; readonly contentHash?: string };
  readonly artifactType?: IssuedArtifactType; readonly contentDigest?: string; readonly licenceRef?: string;
}
export interface UnifiedStorybookOptions {
  readonly readerPartyId?: string | null; readonly includeLegacyUnownedPrivateNotes?: boolean;
  readonly kinds?: readonly RecordKind[]; readonly elementIds?: readonly string[];
  readonly includeSuperseded?: boolean; readonly includeAllStages?: boolean;
  readonly changeOrders?: readonly Record<string, unknown>[]; readonly limit?: number;
}
export interface UnifiedStorybookResult {
  readonly readerPartyId: string | null; readonly total: number;
  readonly countsByKind: Readonly<Record<string, number>>; readonly staleCount: number;
  readonly entries: readonly UnifiedStorybookEntry[];
}
export interface DecisionTemplateItem {
  readonly id: string; readonly key: string; readonly revision: number; readonly contentHash?: string;
  readonly name: string; readonly discipline: string; readonly subjectKind: "model" | "space" | "zone" | "element";
  readonly defaultValue: string | number | boolean; readonly unit?: string; readonly reasoning: string;
  readonly publicNote?: string; readonly firmPrivateNote?: string; readonly confidence: "high" | "medium" | "low";
  readonly edition?: string; readonly codeCitations?: readonly string[]; readonly tags?: readonly string[];
}
export interface IntakeRequirementReceipt {
  readonly id: string; readonly label: string; readonly discipline: string; readonly status: string;
  readonly candidates: readonly { readonly id: string; readonly revision: string; readonly sha256: string }[];
  readonly confirmed: { readonly requirementId: string; readonly reviewedBy: string; readonly pin: { readonly id: string; readonly revision: string; readonly sha256: string } } | null;
}
export interface ProjectIntakeBoardV1 {
  readonly schema: "project-intake-board/v1"; readonly sha256: string; readonly project: string;
  readonly documents: readonly object[]; readonly requirements: readonly IntakeRequirementReceipt[];
}
export interface ProjectIntakeBoardV2 {
  readonly schema: "project-intake-board/v2"; readonly basis: "supplied-metadata"; readonly sha256: string; readonly project: string;
  readonly documents: readonly object[];
  readonly requirements: readonly (IntakeRequirementReceipt & { readonly owner: string | null; readonly reviewClaim: IntakeRequirementReceipt["confirmed"] })[];
  readonly counts: {
    readonly documents: Readonly<Record<string, number>>; readonly requirements: Readonly<Record<string, number>>;
    readonly requirementsWithoutOwner: number; readonly supplementRevisions: readonly { readonly revision: string; readonly count: number }[];
  };
}
export interface CodeReferenceSummary {
  readonly id: string; readonly provider: string; readonly ruleId: string; readonly title: string;
  readonly summary: string; readonly discipline: string; readonly citation: string; readonly verification: string;
  readonly anchorIds: readonly string[]; readonly linksCount: number; readonly evidenceCount: number;
}
export interface ScriptAnalysisRequest {
  readonly engine: string;
  readonly label?: string;
  readonly options?: Readonly<Record<string, unknown>>;
  readonly writeback?: boolean;
}
export type BuildingTerrain = "Country" | "Suburbs" | "City" | "Ocean" | "Urban";
export type ThermalMassMode = "layered_mass" | "material_mass" | "composite_mass" | "no_mass" | "default";
export type CompileEpJsonHvacMode = "ideal_loads" | "auto" | "detailed";
export interface CompileEpJsonAnnualSpec {
  readonly weatherRef?: string;
  readonly beginMonth?: number;
  readonly beginDay?: number;
  readonly endMonth?: number;
  readonly endDay?: number;
}
export interface HvacTopologyOptions {
  readonly mode?: CompileEpJsonHvacMode;
  readonly curveLibrary?: ReadonlyMap<string, PerformanceCurve> | Readonly<Record<string, PerformanceCurve>>;
  readonly scheduleLibrary?: ReadonlyMap<string, OperatingSchedule> | Readonly<Record<string, OperatingSchedule>>;
  readonly defaultSupplyAirTempC?: number;
  readonly defaultDoasSupplyAirTempC?: number;
  readonly defaultChwSupplyTempC?: number;
  readonly defaultHwSupplyTempC?: number;
  readonly defaultCwSupplyTempC?: number;
  readonly includeIdealLoadsFallback?: boolean;
}
/** Where a size came from: the unit's ratings, the model's diffusers, EnergyPlus autosizing, or a default the data does not state. */
export interface HvacSizingRow { readonly source: "product_data" | "design_data" | "autosized" | "assumed"; readonly detail: string }
export interface HvacCoolingTableRow {
  readonly source: string; readonly basis: "gross" | "net";
  readonly stages: readonly {
    readonly stage: number; readonly mode: "cooling" | "subcooling" | "hot_gas_reheat"; readonly airflowCfm: number;
    readonly referenceAt: { readonly edbF: number; readonly ewbF: number; readonly odbF: number };
    readonly referenceGrossTotalBtuh: number; readonly referenceSensibleHeatRatio: number; readonly referenceCop: number | null;
    /** Published points where the unit heats the air; EnergyPlus holds them at zero sensible. */
    readonly pointsBelowZeroSensible: number;
    /** The fit's error over every published point. In a reheat mode the sensible error is a percent of the published total. */
    readonly residual: { readonly points: number; readonly totalMaxPct: number; readonly totalMeanPct: number; readonly sensibleMaxPct: number; readonly sensibleMeanPct: number; readonly worstAt: { readonly airflowCfm: number; readonly ewbF: number; readonly edbF: number; readonly odbF: number } };
  }[];
  /** \`limits\` says what EnergyPlus's reheat coil leaves out, or why the modes are not simulated. */
  readonly dehumidification?: { readonly modes: readonly ("subcooling" | "hot_gas_reheat")[]; readonly simulated: boolean; readonly setpointRhPct: number | null; readonly setpointFrom: string; readonly limits: readonly string[] };
}
export interface HvacEquipmentRow {
  readonly equipmentId: string; readonly equipmentMark: string;
  /** \`ptac\` / \`pthp\` by the unit's stated heating; \`ptu\`: a packaged terminal unit whose heating is not stated. */
  readonly kind: "ahu" | "rtu" | "doas" | "fcu" | "pthp" | "ptac" | "ptu" | "dehumidifier";
  readonly zoneNames: readonly string[]; readonly mappedBy?: "served" | "location" | "only_air_handler"; readonly unmapped?: string;
  /** "AirLoopHVAC:UnitarySystem", "ZoneHVAC:PackagedTerminalAirConditioner", … */
  readonly systemObject?: string; readonly systemName?: string; readonly airLoopName?: string;
  readonly terminals?: readonly { readonly zoneName: string; readonly object: string; readonly name: string; readonly airflow: HvacSizingRow }[];
  readonly controlZone?: string; readonly controlZoneBasis?: "thermostat" | "largest_design_cooling_load" | "largest_floor_area" | "only_zone"; readonly controlZoneDetail?: string;
  readonly heating?: { readonly type: HvacRatings["heating"]; readonly from: string };
  readonly sizing?: { readonly coolingCapacity?: HvacSizingRow; readonly heatingCapacity?: HvacSizingRow; readonly airflow: HvacSizingRow; readonly coolingEfficiency?: HvacSizingRow; readonly heatingEfficiency?: HvacSizingRow };
  /** Present when the coil runs from the type's published capacity tables. */
  readonly coolingTable?: HvacCoolingTableRow;
  readonly outdoorAir?: string;
}
export interface HvacTopologySummary {
  readonly mode: "detailed" | "hybrid" | "ideal_loads";
  readonly airLoops: readonly Record<string, unknown>[];
  readonly plantLoops: readonly Record<string, unknown>[];
  readonly zoneEquipments: readonly Record<string, unknown>[];
  /** Every air handler and zone unit with the zones it went to; a unit with none has \`unmapped\` (why), never left out. */
  readonly equipment: readonly HvacEquipmentRow[];
  /** Each ceiling return plenum in a unit's return path, with the rooms whose air passes through it. */
  readonly returnPlenums: readonly { readonly spaceId: string; readonly zoneName: string; readonly airLoopName: string; readonly roomZoneNames: readonly string[] }[];
  readonly idealLoadsFallbackZones: readonly string[];
  readonly compiledScheduleNames: readonly string[];
  readonly compiledCurveNames: readonly string[];
  readonly simulationControlOverrides: Readonly<Record<string, string>>;
}
export interface CompileEpJsonSpec {
  /** Trial envelope ACH (0–50) for exposed zones. Zero leaves ventilation unchanged. */
  readonly infiltrationAch?: number;
  readonly version?: string;
  readonly terrain?: BuildingTerrain;
  readonly timestepsPerHour?: number;
  readonly runWeatherFilePeriod?: boolean;
  readonly level?: string;
  readonly coolingSetpointC?: number;
  readonly heatingSetpointC?: number;
  readonly hvacMode?: CompileEpJsonHvacMode;
  readonly hvacOptions?: HvacTopologyOptions;
  readonly annual?: boolean | CompileEpJsonAnnualSpec;
  /** Indoor design relative humidity, a fraction in (0, 1). Default 0.5. */
  readonly indoorRelativeHumidity?: number;
  readonly includeEpJson?: boolean;
  readonly maxAssemblies?: number;
  readonly maxWarnings?: number;
}
/** What a space's load numbers cover: the coil (room plus outdoor air, sensible and latent) or the room's sensible load alone. */
export type ThermalLoadBasis = "coil_with_ventilation" | "zone";
export type DesignOutdoorAirSource = "authored" | "space_use" | "load_point" | "ashrae_default" | "ventilation_calc";
export interface CompiledDesignOutdoorAir {
  readonly spaceId: string;
  readonly zoneName: string;
  readonly m3PerS: number;
  /** "ventilation_calc": the governing ventilation result (Voz). */
  readonly source: DesignOutdoorAirSource;
  /** The governing standard, when the ventilation calculation set the figure. */
  readonly standard?: string;
}
export interface CompiledSurfaceThermalAssemblySummary {
  readonly constructionName: string;
  readonly thermalMassMode: ThermalMassMode;
  readonly layerCount: number;
  readonly materialRSiM2KPerW: number;
  readonly totalRSiM2KPerW: number;
  readonly uValueWPerM2K: number;
  readonly heatCapacityJPerM2K: number;
  readonly massThicknessMm: number;
  readonly primaryMaterialId?: string;
}
export interface EpJsonOpeningFit {
  readonly elementId: string;
  /** The opening's mark, else its id. */
  readonly label: string;
  readonly openingType: string;
  readonly zoneName: string;
  readonly surfaceName: string;
  /** The FenestrationSurface:Detailed written; absent when no part of it fit this surface. */
  readonly fenestrationName?: string;
  /** Only part of the opening lies on this surface; the rest is on the next face of its wall. */
  readonly split: boolean;
  /** Cut to fit inside its base surface (above a ceiling, past a wall's end). */
  readonly clipped: boolean;
  readonly openingAreaM2: number;
  readonly exportedAreaM2: number;
}
/** A room split into sub-rooms: not a zone itself; its sub-rooms' zones hold it. */
export interface EpJsonSplitRoom {
  readonly spaceId: string;
  /** The room's number and name. */
  readonly label: string;
  /** One zone per sub-room in this export. */
  readonly zoneNames: readonly string[];
}
export interface CompileEpJsonSummary {
  readonly version: string;
  readonly digest: string;
  readonly jsonBytes: number;
  readonly valid: boolean;
  readonly validationErrors: readonly string[];
  readonly counts: Readonly<Record<string, number>>;
  readonly solarDistribution: "FullExterior" | "FullInteriorAndExterior";
  readonly buildingNorthAxisDeg: number;
  readonly zoneNames: readonly string[];
  readonly designDayIds: readonly string[];
  readonly totalSurfaceAssemblies: number;
  readonly truncatedAssemblies: boolean;
  /** Doors and windows split across wall surfaces (crossing from one room's face onto the next) or cut to fit their base surface, one row per surface; each also has a warning. First 50. */
  readonly openingFits: readonly EpJsonOpeningFit[];
  /** Rooms split into sub-rooms, written as their sub-rooms' zones and never as a zone of their own (counts.zones leaves them out). First 50. */
  readonly splitRooms: readonly EpJsonSplitRoom[];
  readonly hvacTopology?: HvacTopologySummary;
  readonly annualRunPeriod?: {
    readonly name: string;
    readonly beginMonth: number;
    readonly beginDay: number;
    readonly endMonth: number;
    readonly endDay: number;
    readonly epwDigest?: string;
  };
  /** The site's climate zone and where it came from (see thermal.siteClimate). */
  readonly climate: ResolvedSiteClimate;
  /** True when the site has no designConditions and the generic design days (winter -10 C) were emitted: sized loads do not follow the site. */
  readonly defaultDesignDays: boolean;
  /** The built-in weather the annual run uses, and whether annual.weatherRef or the site chose it. */
  readonly annualWeather?: { readonly ref: string; readonly climateZone: string; readonly chosenBy: "weatherRef" | "site" };
  /** What a native run of this document returns per space; "zone" leaves the latent load and total unknown (null). */
  readonly nativeLoadBasis: ThermalLoadBasis;
  readonly indoorRelativeHumidity: number;
  /** Design outdoor air written for each zone. First 100. */
  readonly designOutdoorAir: readonly CompiledDesignOutdoorAir[];
  /** Sum over all zones, m3/s. */
  readonly designOutdoorAirM3PerS: number;
}
export interface CompileEpJsonResult {
  readonly epJson?: Record<string, unknown>;
  readonly summary: CompileEpJsonSummary;
  readonly warnings: readonly string[];
  readonly surfaceThermalAssemblies: Readonly<Record<string, CompiledSurfaceThermalAssemblySummary>>;
  readonly buildingNorthAxisDeg: number;
}
/** The hours of rooms' people, lights and equipment (\`thermal.roomGainSchedule\`). */
export interface RoomGainScheduleSpec {
  readonly rooms: readonly string[];
  /** An operating schedule's key, "always_on" for rooms that run all night, or null to follow the unit that serves them. */
  readonly schedule: string | null;
  /** Only the people, the lights or the equipment. With null they follow the room's shared hours again. */
  readonly only?: "people" | "lighting" | "equipment";
}
/** A ceiling return plenum over rooms on one level (\`thermal.returnPlenum\`). */
export interface ReturnPlenumSpec {
  readonly rooms: readonly string[]; readonly outline: readonly PlanPoint[];
  /** Height of the ceiling above the rooms' floor; the plenum runs from there up by \`depth\`. */
  readonly ceilingHeight: Measure; readonly depth: Measure;
  readonly number: string; readonly name?: string;
  /** Rooms under it that return their air in duct instead. */
  readonly ductedRooms?: readonly string[];
  /** Share of the rooms' lighting heat the return air carries off at the lights, percent. */
  readonly lightingToReturnPct?: number;
}
export interface ReturnPlenumPlaced { readonly spaceId: string; readonly levelId: string }
export interface ExportEpJsonSpec {
  readonly indoorRelativeHumidity?: number;
  readonly level?: string;
  readonly label?: string;
  readonly fileName?: string;
}
export interface EnergyPlusRunPeriodSpec {
  readonly beginMonth: number;
  readonly beginDay: number;
  readonly endMonth: number;
  readonly endDay: number;
}
export interface RunEnergyPlusSpec {
  readonly label?: string;
  readonly weatherId?: string;
  readonly epwText?: string;
  readonly designDayOnly?: boolean;
  readonly runPeriod?: EnergyPlusRunPeriodSpec;
  readonly hvacMode?: CompileEpJsonHvacMode;
  readonly annual?: boolean;
  readonly level?: string;
  readonly indoorCoolingTempC?: number;
  readonly indoorHeatingTempC?: number;
  readonly indoorRelativeHumidity?: number;
  readonly supplyAirDeltaTC?: number;
  readonly supplyAirHeatingDeltaTC?: number;
  readonly infiltrationAch?: number;
  readonly timeoutMs?: number;
  /** Writes coil loads with outdoor air only; a room-only or partly solved space is left alone (summary.writebackSkipped). */
  readonly writeback?: boolean;
}
export interface CutSheetCheckPoint {
  readonly label?: string;
  readonly input: number | readonly number[];
  readonly expectedMin?: number;
  readonly expectedMax?: number;
  readonly expectedValue?: number;
  readonly tolerance?: number;
}
export type CutSheetCheckPointsInput =
  | readonly CutSheetCheckPoint[]
  | Readonly<Record<string, readonly CutSheetCheckPoint[]>>;
export interface CutSheetVerificationResult {
  readonly partTypeId: string;
  readonly partTypeName: string;
  readonly ok: boolean;
  readonly curvesEvaluated: number;
  readonly curves: readonly Record<string, unknown>[];
  readonly issues: readonly { readonly severity: "error" | "warning"; readonly scope: string; readonly code: string; readonly message: string }[];
  readonly summary: string;
}
export type SiteClimateSource = "override" | "authored" | "weather_station" | "nearest_reference_station" | "assumed_default";
export interface ResolvedSiteClimate {
  readonly climateZone: string;
  readonly source: SiteClimateSource;
  /** The built-in station the zone was taken from (weather_station / nearest_reference_station). */
  readonly stationRef?: string;
  /** Distance from the site to that station, km. */
  readonly distanceKm?: number;
  /** Set unless the zone was authored or overridden: show it beside every number that uses the zone. */
  readonly warning?: string;
}
export type EnvelopeCodeBasis = "ashrae_90_1_2019" | "iecc_2021";
export type EnvelopeOccupancy = "group_r" | "all_other";
export type IeccWallClass = "mass" | "metal_building" | "metal_framed" | "wood_framed_and_other";
export type IeccRoofClass = "insulation_above_deck" | "metal_building" | "attic_and_other";
export type IeccFloorClass = "mass" | "joist_framing";
/** Prescriptive envelope limits, U-factors in Btu/(h ft2 F). */
export interface EnvelopeCodeLimitSet {
  readonly codeBasis: EnvelopeCodeBasis;
  readonly label: string;
  readonly climateZone: string;
  readonly occupancy?: EnvelopeOccupancy;
  readonly wallMaxUIp: Readonly<Record<IeccWallClass, number>>;
  readonly roofMaxUIp: Readonly<Record<IeccRoofClass, number>>;
  readonly floorMaxUIp: Readonly<Record<IeccFloorClass, number>>;
  /** Null when the code limits a slab F-factor instead (IECC). */
  readonly slabMaxUIp: number | null;
  readonly slabMaxFFactorIp?: number;
  readonly windowMaxUIp: number;
  readonly operableWindowMaxUIp: number;
  readonly windowMaxShgc: number;
  readonly skylightMaxUIp: number;
  readonly skylightMaxShgc: number | null;
  readonly doorMaxUIp: number;
  readonly garageDoorMaxUIp?: number;
  readonly entranceDoorMaxUIp: number;
  readonly maxWwrPct: number;
  readonly maxWwrPctWithDaylightControls?: number;
  readonly maxSkylightPctOfRoof?: number;
  readonly rValueWords?: { readonly wall: Readonly<Record<IeccWallClass, string>>; readonly roof: Readonly<Record<IeccRoofClass, string>> };
  readonly clauses: { readonly opaque: string; readonly fenestration: string; readonly wwr: string };
}
export interface WeatherStationDescriptor {
  readonly ref: string;
  readonly climateZone: string;
  readonly city: string;
  readonly region: string;
  readonly wmoStation: string;
  readonly latitudeDeg: number;
  readonly longitudeDeg: number;
}
export interface ScenarioOverlay {
  readonly scenario: { readonly id: string; readonly label: string; readonly kind: string };
  readonly terms?: readonly { readonly ref: string; readonly factor: number }[];
  readonly overrides?: readonly {
    readonly elementId: string;
    readonly values?: Readonly<Record<string, number | string | boolean>>;
    readonly typeId?: string;
    readonly materialLayerSetId?: string;
  }[];
  readonly selectors?: readonly {
    readonly where: { readonly kind?: string; readonly typeId?: string; readonly classId?: string; readonly spaceUse?: string };
    readonly values?: Readonly<Record<string, number | string | boolean>>;
    readonly typeId?: string;
    readonly materialLayerSetId?: string;
  }[];
}
export interface CompareScenariosOptions {
  readonly compileOptions?: Readonly<Record<string, unknown>>;
  readonly scenarioCapexUsd?: Readonly<Record<string, number>>;
  readonly unitCostByKey?: Readonly<Record<string, number>>;
  readonly electricityRateUsdPerKwh?: number;
  readonly gasRateUsdPerTherm?: number;
  readonly defaultCoolingCop?: number;
  readonly defaultHeatingEfficiency?: number;
  readonly occupiedHoursPerYear?: number;
}
export interface ScenarioComparisonReport {
  readonly climateZone: string;
  readonly baseline: Readonly<Record<string, unknown>>;
  readonly scenarios: readonly Readonly<Record<string, unknown>>[];
  readonly rankedByEui: readonly string[];
  readonly rankedByAnnualCost: readonly string[];
  readonly warnings: readonly string[];
}
export interface ApplyScenarioResult {
  readonly scenarioId: string;
  readonly label: string;
  readonly appliedSteps: number;
}
export type OperatingSchedule = {
  readonly id: string;
  readonly name: string;
  readonly valueType: "fraction" | "temperature" | "on_off" | "control_type" | "activity_level" | "number";
  readonly unit?: string;
  readonly description?: string;
  readonly minValue?: number;
  readonly maxValue?: number;
  readonly rules: readonly {
    readonly throughMonth?: number;
    readonly throughDay?: number;
    readonly dayTypes: readonly ("weekday" | "saturday" | "sunday" | "holiday" | "summer_design_day" | "winter_design_day" | "all_days" | "all_other_days")[];
    readonly periods?: readonly { readonly untilHour: number; readonly untilMinute?: number; readonly value: number }[];
    readonly hourly?: readonly number[];
  }[];
};
export type PerformanceCurve =
  | {
      readonly kind: "table_lookup";
      readonly independentVar: string;
      readonly independentUnit?: string;
      readonly dependentVar: string;
      readonly dependentUnit?: string;
      readonly interpolation?: "linear" | "cubic";
      readonly extrapolation?: "clamp" | "linear";
      readonly points: readonly { readonly x: number; readonly y: number }[];
      readonly minX?: number;
      readonly maxX?: number;
      readonly minY?: number;
      readonly maxY?: number;
    }
  | {
      readonly kind: "table_lookup_nd";
      readonly axes: readonly { readonly variable: string; readonly unit?: string; readonly values: readonly number[]; readonly interpolation?: "linear" | "cubic"; readonly extrapolation?: "clamp" | "linear" }[];
      readonly dependentVar: string;
      readonly dependentUnit?: string;
      readonly values: readonly number[];
      readonly minY?: number;
      readonly maxY?: number;
    }
  | {
      readonly kind: "quadratic";
      readonly independentVar: string;
      readonly independentUnit?: string;
      readonly dependentVar: string;
      readonly dependentUnit?: string;
      readonly coefficients: readonly [number, number, number];
      readonly minX?: number;
      readonly maxX?: number;
      readonly minY?: number;
      readonly maxY?: number;
    }
  | {
      readonly kind: "cubic";
      readonly independentVar: string;
      readonly independentUnit?: string;
      readonly dependentVar: string;
      readonly dependentUnit?: string;
      readonly coefficients: readonly [number, number, number, number];
      readonly minX?: number;
      readonly maxX?: number;
      readonly minY?: number;
      readonly maxY?: number;
    }
  | {
      readonly kind: "biquadratic";
      readonly independentVars: readonly [string, string];
      readonly independentUnits?: readonly [string | undefined, string | undefined];
      readonly dependentVar: string;
      readonly dependentUnit?: string;
      readonly coefficients: readonly [number, number, number, number, number, number];
      readonly minX?: number;
      readonly maxX?: number;
      readonly minY?: number;
      readonly maxY?: number;
      readonly minOut?: number;
      readonly maxOut?: number;
    };
export interface UpsertScheduleResult {
  readonly key: string;
  readonly name: string;
}
export interface UpsertCurveResult {
  readonly key: string;
  readonly name?: string;
  readonly kind: PerformanceCurve["kind"];
}
export interface PerformanceDataSummary {
  readonly schedules: readonly {
    readonly key: string;
    readonly name: string;
    readonly valueType: OperatingSchedule["valueType"];
    readonly unit?: string;
    readonly ruleCount: number;
    readonly schedule: OperatingSchedule;
  }[];
  readonly curves: readonly {
    readonly key: string;
    readonly name?: string;
    readonly kind: PerformanceCurve["kind"];
    readonly dependentVar: string;
    readonly curve: PerformanceCurve;
  }[];
}
export type MechanicalLinkMemberRef =
  | string
  | PlacedPart
  | { readonly elementId: string; readonly connector?: string }
  | { readonly part: PlacedPart; readonly connector?: string };
export interface MechanicalLinkDesignSpec {
  readonly kind?: "flow" | "return" | "bypass" | "control" | "signal";
  readonly service?: string;
  readonly label?: string;
  readonly pipeSize?: string;
  readonly ductSize?: string;
  readonly flowGpm?: number;
  readonly gpm?: number;
  readonly flowCfm?: number;
  readonly cfm?: number;
  readonly dashed?: boolean;
  readonly [key: string]: unknown;
}
export interface LinkMechanicalSystemsSpec {
  readonly sourceId: string | PlacedPart;
  readonly sourcePort?: string;
  readonly members: readonly MechanicalLinkMemberRef[];
  readonly role?: string;
  readonly description?: string;
  readonly design?: MechanicalLinkDesignSpec | Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  readonly id?: string;
}
export interface LinkMechanicalSystemsResult {
  readonly linkId: string;
  /** "controls" when an air source sends a control or signal link: such a link carries no air. */
  readonly adapter: "mechanical" | "controls";
  readonly sourceId: string;
  readonly sourcePort?: string;
  readonly role?: string;
  readonly members: readonly { readonly elementId: string; readonly connector?: string }[];
}
${CONTROL_DECLARATIONS}${SEQUENCE_DECLARATIONS}export type MechanicalSchematicViewKind = "hydronic_schematic" | "hvac_system_schematic";
export interface CreateMechanicalSchematicViewSpec {
  readonly kind: MechanicalSchematicViewKind;
  readonly name?: string;
  readonly id?: string;
  readonly showInternalSections?: boolean;
  readonly showControls?: boolean;
  readonly systemScope?: string;
  readonly hints?: Partial<DiagramHints>;
}
export interface CreateMechanicalSchematicViewResult {
  readonly viewId: string;
  readonly name: string;
  readonly kind: MechanicalSchematicViewKind;
}
export type RenderingMaterialPattern = "solid" | "concrete" | "brick" | "wood" | "metal" | "glass" | "tile" | "gypsum" | "insulation" | "earth" | "stone" | "fabric" | "foliage" | "water";
export interface RenderingMaterialTextureMaps {
  readonly albedo?: string; readonly normal?: string; readonly roughness?: string; readonly ao?: string;
  readonly metalness?: string; readonly repeatM?: readonly [number, number];
}
export interface RenderingMaterialInfo {
  readonly id: string; readonly name: string; readonly category?: string; readonly color: string;
  readonly roughness: number; readonly metalness: number; readonly opacity?: number;
  readonly pattern?: RenderingMaterialPattern; readonly tileSizeMm?: number;
  readonly ripples?: "still" | "gentle" | "agitated"; readonly supportsPlacement?: boolean;
  readonly clearcoat?: number; readonly clearcoatRoughness?: number; readonly ior?: number;
  readonly transmission?: number; readonly sheen?: number; readonly sheenColor?: string;
  readonly emissive?: string; readonly emissiveIntensity?: number; readonly textures?: RenderingMaterialTextureMaps;
  readonly thermalConductivityWPerMK?: number; readonly densityKgPerM3?: number; readonly specificHeatJPerKgK?: number;
  readonly solarReflectance?: number; readonly thermalEmittance?: number;
  /** true: the colour is only how it looks, not a measured surface (an IFC import's material). */
  readonly displayColorOnly?: true;
  /** true for a material saved in this model (rendering.defineMaterial). */
  readonly project?: true;
}
/** Credit, licence (SPDX) and the library item a project record copies. Never a project's name. */
export interface RenderingAssetProvenance {
  readonly author?: string; readonly license?: string;
  readonly source?: { readonly scope: "personal" | "firm" | "community" | "builtin"; readonly itemId: string; readonly revision?: number };
}
/** A model's own material: render look (colour, roughness, procedural pattern at a real tile size) plus thermal data. */
export interface RenderingProjectMaterialSpec {
  /** "project." then lower case letters, digits or underscores. Saving the same id again changes it. */
  readonly id: string; readonly name: string; readonly category?: string;
  /** "#rrggbb" */
  readonly color: string; readonly roughness?: number; readonly metalness?: number; readonly opacity?: number;
  readonly pattern?: RenderingMaterialPattern;
  readonly ripples?: "still" | "gentle" | "agitated"; readonly supportsPlacement?: boolean;
  readonly ior?: number; readonly transmission?: number;
  /** One repeat of the pattern: one length (square) or { width, height }. */
  readonly tile?: Measure | { readonly width: Measure; readonly height?: Measure };
  readonly tileRotationDeg?: number; readonly relief?: number;
  /** W/(m·K). Give this or rPerInch, not both. */
  readonly thermalConductivityWPerMK?: number;
  /** R per inch of thickness (h·ft²·°F/Btu per in.), as data sheets print it. */
  readonly rPerInch?: number;
  readonly densityKgPerM3?: number; readonly specificHeatJPerKgK?: number;
  readonly reflectance?: number; readonly solarReflectance?: number; readonly thermalEmittance?: number;
  /** true: the colour is only how it looks, not a measured surface; light reads keep standard values. Leave it out to clear it. */
  readonly displayColorOnly?: true;
  readonly clearcoat?: number; readonly clearcoatRoughness?: number;
  readonly planCutFill?: string | number; readonly planCutHatch?: string; readonly surfaceHatch?: string;
  readonly provenance?: RenderingAssetProvenance;
}
/** One layer, exterior (or top) first: an add-on's or a project material, a thickness, and a function. */
export interface RenderingProjectLayerSpec {
  readonly material: string; readonly thickness: Measure;
  readonly function?: "structure" | "substrate" | "insulation" | "membrane" | "air_gap" | "finish" | "air_barrier" | "vapor_retarder" | string;
}
export interface RenderingProjectLayerSetSpec {
  /** "project." then lower case letters, digits or underscores. */
  readonly id: string; readonly name: string; readonly layers: readonly RenderingProjectLayerSpec[];
  readonly provenance?: RenderingAssetProvenance;
}
export interface RenderingLibraryEntryOptions {
  /** "personal" (default) or "community" (a proposal a maintainer reviews; needs author and Apache-2.0). */
  readonly scope?: "personal" | "community"; readonly author?: string; readonly license?: string; readonly tags?: readonly string[];
}
/** A point in model mm (x east, y north, z above project zero). */
export interface SightlinePoint { readonly x: number; readonly y: number; readonly z: number }
export type SightlineVerdict = "hidden" | "partly_visible" | "visible";
/** An eye: plan point, and the ground under it as a length or a level (default 0); eye 5'-6" above it unless eyeHeight or z is given. */
export interface SightlineViewpointSpec { readonly name: string; readonly at: { readonly x: Measure; readonly y: Measure }; readonly ground?: Measure; readonly level?: string; readonly eyeHeight?: Measure; readonly z?: Measure }
/** What to test: element ids, part marks, part categories or kinds, or the parts on one system (any mix). */
export interface SightlineTargetsSpec { readonly ids?: readonly string[]; readonly marks?: readonly string[]; readonly category?: string | readonly string[]; readonly system?: string }
export interface SightlineVisibilitySpec { readonly viewpoint: SightlineViewpointSpec; readonly targets: SightlineTargetsSpec; readonly ignore?: readonly string[]; readonly occluders?: readonly string[]; readonly samplesPerSide?: number }
export interface SightlineStudySpec { readonly viewpoints: readonly SightlineViewpointSpec[]; readonly targets: SightlineTargetsSpec; readonly ignore?: readonly string[]; readonly occluders?: readonly string[]; readonly samplesPerSide?: number }
export interface SightlineBlocker { readonly id: string; readonly samples: number }
/** The critical sightline: from the eye to the target's top at its near edge, and the lowest clear line over the screen it grazes. */
export interface SightlineCritical {
  readonly target: SightlinePoint; readonly distanceMm: number; readonly occluderId: string | null; readonly occluderLabel: string | null;
  readonly grazing: SightlinePoint | null; readonly grazingDistanceMm: number | null; readonly lineAtTargetMm: number | null;
  /** Positive: the target's top is that far under the line (screened); negative: exposed by that much; null with nothing between or no clear line. */
  readonly clearanceMm: number | null;
}
export interface SightlineTargetVerdict {
  readonly id: string; readonly mark: string | null; readonly verdict: SightlineVerdict; readonly visibleFraction: number;
  readonly samples: number; readonly visibleSamples: number; readonly blockers: readonly SightlineBlocker[];
  readonly box: { readonly min: SightlinePoint; readonly max: SightlinePoint }; readonly critical: SightlineCritical;
  readonly clearance: Measure | null; readonly clearanceText: string;
}
export interface SightlineVisibilityResult {
  readonly phaseId: string;
  readonly viewpoint: string; readonly eye: SightlinePoint; readonly groundMm: number; readonly targets: readonly SightlineTargetVerdict[];
  readonly unmeasured: readonly string[]; readonly verdict: SightlineVerdict | "unmeasured"; readonly occludersTested: number; readonly rays: number;
}
export interface SightlineStudyRow { readonly viewpoint: string; readonly target: string; readonly verdict: SightlineVerdict; readonly samplesSeen: string; readonly screen: string | null; readonly screenId: string | null; readonly clearanceText: string }
export interface SightlineStudyResult { readonly viewpoints: readonly SightlineVisibilityResult[]; readonly rows: readonly SightlineStudyRow[]; readonly summary: Readonly<Record<SightlineVerdict, number>> }
export interface SightlineViewpointViewsSpec { readonly study: SightlineStudyResult; readonly target?: string; readonly fovDeg?: number; readonly nameSuffix?: string }
export interface SightlineSectionKitSpec { readonly result: SightlineVisibilityResult; readonly target?: string; readonly name?: string; readonly scale?: number; readonly level?: string; readonly discipline?: string; readonly id?: string }
/** A text, number or truth value as an IFC file gives it. */
export type IfcKeptScalar = string | number | boolean;
/** The IFC measure type a value was written as (IFCLABEL, IFCLENGTHMEASURE) and the unit code its number is in, when the file settles one. */
export interface IfcKeptMeasure { readonly measure?: string; readonly unit?: string }
/** One property or quantity as the file wrote it. */
export type IfcKeptValue =
  | (IfcKeptMeasure & { readonly kind: "single"; readonly value: IfcKeptScalar | null })
  | (IfcKeptMeasure & { readonly kind: "list"; readonly values: readonly IfcKeptScalar[] })
  | (IfcKeptMeasure & { readonly kind: "bounded"; readonly lower?: IfcKeptScalar; readonly upper?: IfcKeptScalar; readonly setPoint?: IfcKeptScalar })
  | { readonly kind: "enumerated"; readonly values: readonly IfcKeptScalar[]; readonly measure?: string; readonly enumeration?: { readonly name: string; readonly choices: readonly IfcKeptScalar[] } }
  | { readonly kind: "table"; readonly defining: readonly IfcKeptScalar[]; readonly defined: readonly IfcKeptScalar[]; readonly definingMeasure?: IfcKeptMeasure; readonly definedMeasure?: IfcKeptMeasure; readonly expression?: string; readonly interpolation?: string }
  | { readonly kind: "complex"; readonly usage?: string; readonly properties: readonly IfcKeptProperty[] }
  | { readonly kind: "quantity"; readonly quantity: "length" | "area" | "volume" | "weight" | "time" | "count" | "number"; readonly value: number; readonly unit?: string; readonly formula?: string };
export interface IfcKeptProperty { readonly name: string; readonly description?: string; readonly value: IfcKeptValue }
/** A property set ("properties") or quantity set ("quantities") as the file gave it. */
export interface IfcKeptSet { readonly name: string; readonly kind: "properties" | "quantities"; readonly description?: string; readonly properties: readonly IfcKeptProperty[] }
export interface IfcKeptSetsRead {
  readonly elementId: string; readonly ifcGlobalId: string | null;
  /** False once the element was edited after import or had a door or window added or taken out: an IFC export then leaves out its kept quantity sets and the sizes in its property sets. */
  readonly quantitiesCurrent: boolean; readonly sets: readonly IfcKeptSet[];
}
/** A part whose shape is a mesh kept from its IFC file, as ifc.mesh reads it. Box, volume (mm³) and surface (mm²) in the part's own frame, millimetres. */
export interface IfcMeshRead {
  readonly elementId: string; readonly typeId: string; readonly fileId: string; readonly digest: string; readonly format: "mbmesh";
  readonly bytes: number; readonly vertices: number; readonly triangles: number; readonly unit: "mm";
  readonly bounds: { readonly min: readonly [number, number, number]; readonly max: readonly [number, number, number] };
  readonly volumeMm3: number; readonly areaMm2: number;
  /** Whether this host has the file loaded, so the part draws. */
  readonly loaded: boolean;
  /** Always false: the part moves, copies and deletes, but its shape can't be edited. */
  readonly shapeEditable: false;
}
/** A hole in a wall (its opening, kind, file GlobalId, span along and up) or a slab (its plan corners and area). */
export interface IfcHole {
  readonly elementId?: string; readonly openingType?: string; readonly ifcGlobalId?: string | null;
  readonly from?: number; readonly to?: number; readonly bottom?: number; readonly top?: number;
  readonly corners?: readonly { readonly x: number; readonly y: number }[]; readonly areaM2?: number;
}
export interface IfcHolesRead { readonly hostId: string; readonly kind: "wall" | "slab"; readonly ifcGlobalId: string | null; readonly holes: readonly IfcHole[] }
/** A room's floor offset from its level and its stated height, mm: the body an IFC export sweeps it to. heightMm null: not stated (an export sweeps it to the next storey). */
export interface IfcRoomBodyRead { readonly roomId: string; readonly floorOffsetMm: number; readonly heightMm: number | null }
export interface SightlineTableSpec { readonly study: SightlineStudyResult; readonly name?: string; readonly discipline?: string; readonly id?: string }
export interface RenderingMaterialFilter { readonly pattern?: RenderingMaterialPattern; readonly query?: string; readonly emissive?: boolean; }
export interface RenderingLayerSetFilter { readonly query?: string; }
export interface RenderingMaterialLayer {
  readonly materialId: string; readonly thicknessMm: number;
  readonly function?: "structure" | "substrate" | "insulation" | "membrane" | "air_gap" | "finish" | string;
}
export interface RenderingLayerSetInfo {
  readonly id: string; readonly name: string; readonly totalThicknessMm: number;
  /** Null when a layer has no thermal conductivity (listed in missingThermal). */
  readonly rImperial: number | null; readonly uValueImperial: number | null;
  readonly thermalComplete: boolean; readonly missingThermal: readonly string[];
  readonly exteriorMaterialId?: string; readonly interiorMaterialId?: string;
  readonly layers: readonly RenderingMaterialLayer[];
  /** Layer materials with no conductivity: the R-value leaves them out. */
  readonly missingThermalMaterials?: readonly string[];
  /** true for a layer set saved in this model (rendering.defineLayerSet). */
  readonly project?: true;
}
export interface RenderingFaceMaterialsSpec {
  readonly primary?: string; readonly exterior?: string; readonly interior?: string;
  readonly top?: string; readonly bottom?: string; readonly exteriorSide?: "left" | "right";
}
export interface RenderingVisualAssetSpec {
  readonly uri: string; readonly format?: "glb" | "gltf"; readonly scale?: number;
  readonly offsetMm?: readonly [number, number, number]; readonly rotationDeg?: readonly [number, number, number];
  readonly castShadow?: boolean; readonly receiveShadow?: boolean;
}
export type ViewLightingPreset = "morning" | "noon" | "afternoon" | "evening" | "dusk" | "night" | "night_blackout" | "overcast";
export type ViewHdriMode = "auto" | "overcast" | "golden_hour" | "studio" | "custom";
export interface ViewSiteContextVisibility {
  readonly terrain?: boolean; readonly imagery?: boolean; readonly massing?: boolean; readonly scatter?: boolean;
}
export interface ViewAtmosphere {
  readonly lightingPreset?: ViewLightingPreset;
  readonly useSolarTime?: boolean; readonly localTimeHours?: number; readonly dayOfYear?: number;
  readonly hdriMode?: ViewHdriMode; readonly hdriUri?: string | null;
  readonly hdriIntensity?: number; readonly hdriRotationDeg?: number; readonly hdriAsBackground?: boolean;
  readonly exposureOffset?: number;
  readonly emitterDimmer?: number; readonly emitterColorTempK?: number | null;
  readonly interiorSpotShadows?: boolean;
  readonly siteContext?: ViewSiteContextVisibility;
}
export interface RenderingRealisticViewSpec {
  readonly id?: string; readonly name: string;
  readonly eye: readonly [Measure, Measure, Measure]; readonly target: readonly [Measure, Measure, Measure];
  readonly fovDeg?: number; readonly lightingPreset?: ViewLightingPreset;
  readonly localTimeHours?: number; readonly dayOfYear?: number; readonly exposureOffset?: number;
  readonly atmosphere?: ViewAtmosphere;
  readonly level?: string; readonly discipline?: string;
}
export interface RenderingWalkthroughPresetSpec {
  /** Up to 16 probe heights above the floor. Obstacles between samples may be missed. */
  readonly walkProfile?: { readonly bands: readonly Measure[]; readonly maxStep: Measure };
  readonly id?: string; readonly roomId?: string; readonly roomName?: string; readonly name?: string;
  readonly eyeHeight?: Measure; readonly lookDirectionDeg?: number; readonly lightingPreset?: ViewLightingPreset;
  readonly localTimeHours?: number; readonly dayOfYear?: number; readonly exposureOffset?: number;
  readonly atmosphere?: ViewAtmosphere;
  readonly fovDeg?: number; readonly discipline?: string;
}
export type StillRenderFormat = "png" | "jpeg" | "webp" | "exr";
export type StillResolutionPreset = "hd_1080p" | "qhd_1440p" | "uhd_4k" | "square_2k";
export type StillRenderBackendId = "viewer.realistic" | "viewer.studio" | "viewer.pathtracer";
export type CameraPathEasing = "linear" | "smoothstep" | "ease_in_out";
export interface StillSpecInput {
  readonly viewId?: string; readonly preset?: StillResolutionPreset;
  readonly width?: number; readonly height?: number; readonly format?: StillRenderFormat;
  readonly samples?: number; readonly backendId?: StillRenderBackendId; readonly quality?: number;
  readonly eye?: readonly [Measure, Measure, Measure]; readonly target?: readonly [Measure, Measure, Measure];
  readonly fovDeg?: number; readonly atmosphere?: ViewAtmosphere; readonly filename?: string;
}
export interface StillRenderSpec {
  readonly viewId?: string; readonly width: number; readonly height: number;
  readonly format: StillRenderFormat; readonly samples: number; readonly backendId: StillRenderBackendId;
  readonly quality: number; readonly fovDeg?: number; readonly atmosphere?: ViewAtmosphere; readonly filename?: string;
}
export interface CameraPathKeyframeInput {
  readonly timeSec: number; readonly eye: readonly [Measure, Measure, Measure];
  readonly target: readonly [Measure, Measure, Measure]; readonly fovDeg?: number;
  readonly easing?: CameraPathEasing; readonly label?: string; readonly atmosphere?: ViewAtmosphere;
}
export interface CameraPathSpecInput {
  readonly id?: string; readonly name: string; readonly fps?: number; readonly loop?: boolean;
  readonly keyframes: readonly CameraPathKeyframeInput[];
}
export interface MaterialUvInput {
  readonly scaleU?: number; readonly scaleV?: number;
  readonly offsetU?: number; readonly offsetV?: number; readonly rotationDeg?: number;
}
export interface SiteGeoOrigin {
  readonly latitudeDeg: number; readonly longitudeDeg: number;
  readonly elevationMm?: number; readonly trueNorthDeg?: number;
  readonly basePointMm?: { readonly x: number; readonly y: number };
}
export interface GeoBoundingBoxWgs84 {
  readonly south: number; readonly west: number; readonly north: number; readonly east: number;
}
export interface DemElevationGrid {
  readonly demSource?: { readonly kind: "live" | "synthetic"; readonly provider: string; readonly resolutionM: number; readonly spacingM: number; readonly surface?: "DSM" | "DTM"; readonly notice?: string };
  readonly cols: number; readonly rows: number;
  readonly boundsWgs84: GeoBoundingBoxWgs84;
  readonly elevationsM: readonly number[];
  readonly datumOffsetM?: number; readonly nodataValue?: number;
}
export interface ImportSiteBuildingsGeoJsonOptions {
  readonly origin?: SiteGeoOrigin; readonly defaultHeight?: Measure; readonly floorHeight?: Measure;
  readonly excludeRadius?: Measure; readonly maxFootprints?: number;
  readonly defaultMaterialId?: string; readonly replace?: boolean;
}
export interface ImportSiteDemGridOptions {
  readonly origin?: SiteGeoOrigin; readonly id?: string; readonly name?: string;
  readonly role?: "existing" | "proposed"; readonly maxGridDim?: number;
}
export interface SiteImageryCreditSpec {
  /** Printed on plans: "USDA NAIP 2019 via USGS US Topo, public domain". */
  readonly attribution?: string; readonly provider?: string; readonly capturedOn?: string; readonly license?: string;
}
export interface SiteImageryGeoBoundsSpec extends SiteImageryCreditSpec {
  /** https:// (served with CORS), /-relative, or data:image/png|jpeg;base64 (at most 200 000 characters). */
  readonly uri: string;
  /** North-up lat/lon box. Give this or boundsProjected. */
  readonly boundsWgs84?: GeoBoundingBoxWgs84;
  /** Grid-north-up box in the site CRS's linear unit (State Plane ftUS, UTM m). */
  readonly boundsProjected?: { readonly minEasting: number; readonly minNorthing: number; readonly maxEasting: number; readonly maxNorthing: number; readonly unit?: "m" | "ft" | "ftUS" };
  /** CRS coordinates of model (0, 0) when the site's shared coordinates aren't set. */
  readonly projectedOrigin?: { readonly easting: number; readonly northing: number };
  readonly opacity?: number; readonly origin?: SiteGeoOrigin;
}
export type SurfaceDecalKind = "signage" | "artwork" | "marking" | "pavement" | "custom";
export interface SurfaceDecal {
  readonly id: string; readonly label?: string; readonly imageUri: string;
  readonly positionMm: { readonly x: number; readonly y: number; readonly z: number };
  readonly normal: { readonly x: number; readonly y: number; readonly z: number };
  readonly widthMm: number; readonly heightMm: number; readonly rotationDeg?: number;
  readonly opacity?: number; readonly roughness?: number; readonly kind?: SurfaceDecalKind;
}
export interface SurfaceDecalInput {
  readonly id?: string; readonly label?: string; readonly imageUri: string;
  readonly position: readonly [Measure, Measure, Measure];
  readonly normal: readonly [number, number, number];
  readonly width: Measure; readonly height: Measure; readonly rotationDeg?: number;
  readonly opacity?: number; readonly roughness?: number; readonly kind?: SurfaceDecalKind;
}
export interface MaterialPlanarReflectionInput {
  readonly enabled: boolean; readonly opacity?: number;
}
export interface CameraPath {
  readonly id: string; readonly name: string; readonly fps: number; readonly loop: boolean;
  readonly keyframes: readonly {
    readonly timeSec: number;
    readonly eyeMm: { readonly x: number; readonly y: number; readonly z: number };
    readonly targetMm: { readonly x: number; readonly y: number; readonly z: number };
    readonly fovDeg: number; readonly easing?: CameraPathEasing; readonly label?: string; readonly atmosphere?: ViewAtmosphere;
  }[];
}
export interface RenderLightInput {
  readonly lighting?: ViewLightingPreset; readonly timeOfDay?: number; readonly dayOfYear?: number; readonly exposure?: number;
}
export interface RenderStillSpec extends RenderLightInput {
  /** A saved 3D view (id or name): its camera, 3D box and light. Or give eye and target, or neither (the whole model). */
  readonly view?: string; readonly viewId?: string; readonly preset?: StillResolutionPreset;
  /** Default 1280 x 720, 32 samples, 2 bounces. */
  readonly width?: number; readonly height?: number; readonly samples?: number; readonly bounces?: number;
  readonly eye?: readonly [Measure, Measure, Measure]; readonly target?: readonly [Measure, Measure, Measure];
  readonly eyeMm?: { readonly x: number; readonly y: number; readonly z: number }; readonly targetMm?: { readonly x: number; readonly y: number; readonly z: number };
  readonly fovDeg?: number; readonly atmosphere?: ViewAtmosphere;
  readonly label?: string; readonly fileName?: string; readonly filename?: string;
  readonly format?: StillRenderFormat; readonly backendId?: StillRenderBackendId; readonly quality?: number;
}
export interface RenderFlythroughSpec extends RenderLightInput {
  readonly path: CameraPath | CameraPathSpecInput; readonly view?: string; readonly preset?: StillResolutionPreset;
  /** Default 640 x 360, 4 samples, 2 bounces, 12 fps. */
  readonly width?: number; readonly height?: number; readonly samples?: number; readonly bounces?: number; readonly fps?: number;
  readonly atmosphere?: ViewAtmosphere; readonly label?: string; readonly fileName?: string;
}
export interface RenderJobInfo {
  readonly label: string; readonly target: "still" | "flythrough"; readonly viewId: string | null;
  readonly width: number; readonly height: number; readonly samples: number; readonly bounces: number;
  readonly frames: number; readonly fps: number | null; readonly durationSec: number | null;
  readonly pixelSamples: number; readonly qualityTier: "cpu_path_traced"; readonly note: string;
}
export interface FlythroughShotInput {
  readonly view?: string;
  readonly eye?: readonly [Measure, Measure, Measure]; readonly target?: readonly [Measure, Measure, Measure];
  readonly fovDeg?: number; readonly travelSec?: number; readonly holdSec?: number;
  readonly caption?: string; readonly label?: string; readonly easing?: CameraPathEasing; readonly atmosphere?: ViewAtmosphere;
}
export interface FlythroughTitleCardInput {
  readonly title: string; readonly subtitle?: string; readonly durationSec?: number; readonly atShot?: number | "end";
}
export interface FlythroughSoundtrackInput {
  readonly uri: string; readonly title?: string; readonly credit?: string; readonly volume?: number;
  readonly startOffsetSec?: number; readonly fadeInSec?: number; readonly fadeOutSec?: number;
}
export interface FlythroughSpecInput {
  readonly id?: string; readonly name: string; readonly fps?: number;
  readonly shots: readonly FlythroughShotInput[];
  readonly titleCards?: readonly FlythroughTitleCardInput[];
  readonly soundtrack?: FlythroughSoundtrackInput | null;
  readonly atmosphere?: ViewAtmosphere;
}
export interface SavedFlythroughInfo {
  readonly id: string; readonly name: string; readonly fps: number; readonly durationSec: number;
  readonly atmosphere?: ViewAtmosphere;
  readonly shots: readonly {
    readonly label?: string; readonly caption?: string; readonly timeSec: number; readonly holdSec?: number;
    readonly fovDeg: number;
    readonly easing?: CameraPathEasing;
    readonly atmosphere?: ViewAtmosphere;
    readonly eyeMm: { readonly x: number; readonly y: number; readonly z: number };
    readonly targetMm: { readonly x: number; readonly y: number; readonly z: number };
  }[];
  readonly titleCards: readonly { readonly title: string; readonly subtitle?: string; readonly durationSec: number; readonly atShot: number }[];
  readonly soundtrack?: FlythroughSoundtrackInput;
}
export interface RenderingExportGlbSummaryOptions {
  readonly detail?: "coarse" | "medium" | "fine"; readonly includeBase64?: boolean;
  readonly maxBase64Chars?: number; readonly elementIds?: readonly string[];
  readonly level?: string; readonly centerAtOrigin?: boolean;
}
export interface RenderingGlbExportSummary {
  readonly bytes: number; readonly nodeCount: number; readonly materialCount: number;
  readonly triangleCount: number; readonly vertexCount: number; readonly glbBase64?: string; readonly truncated: boolean;
}
export interface VisualAssetFilter {
  readonly domain?: string; readonly category?: string;
  readonly catalogKind?: "item" | "vegetation" | "context" | "assembly" | "general";
  readonly tag?: string; readonly featured?: boolean; readonly query?: string;
}
export interface RenderingVisualAssetSummary {
  readonly id: string; readonly name: string; readonly domain?: string; readonly category?: string;
  readonly catalogKind?: "item" | "vegetation" | "context" | "assembly" | "general";
  readonly description?: string; readonly tags?: readonly string[];
  readonly format: "glb" | "gltf"; readonly uriKind: "data" | "url";
  readonly boundsMm?: { readonly widthMm: number; readonly depthMm: number; readonly heightMm: number };
  readonly previewColor?: string; readonly materialIds?: readonly string[];
  readonly featured?: boolean; readonly license?: string; readonly author?: string;
}
export interface RenderingVisualAssetDetail extends RenderingVisualAssetSummary {
  readonly uri: string; readonly digest?: string;
}
export interface AttachLibraryAssetOptions {
  readonly scale?: number; readonly offsetMm?: readonly [number, number, number];
  readonly rotationDeg?: readonly [number, number, number]; readonly castShadow?: boolean; readonly receiveShadow?: boolean;
}
export interface SolarPositionSpec {
  readonly localTimeHours: number; readonly dayOfYear?: number; readonly month?: number; readonly day?: number;
}
export interface SolarPosition {
  readonly altitudeDeg: number; readonly azimuthTrueDeg: number; readonly azimuthModelDeg: number;
  readonly directionModel: readonly [number, number, number];
  readonly declinationDeg: number; readonly isDaylight: boolean;
  readonly solarNoonHour: number; readonly sunriseHour: number | null; readonly sunsetHour: number | null;
}
export interface SiteContextSpec {
  readonly imageryDrape?: {
    readonly uri: string; readonly minX: Measure; readonly minY: Measure;
    readonly maxX: Measure; readonly maxY: Measure; readonly opacity?: number;
    readonly rotationDeg?: number; readonly attribution?: string; readonly provider?: string;
    readonly capturedOn?: string; readonly license?: string;
  } | null;
  readonly surroundingMassing?: readonly {
    readonly id: string; readonly label?: string;
    readonly footprint: readonly { readonly x: Measure; readonly y: Measure }[];
    readonly baseElevation?: Measure; readonly height: Measure; readonly materialId?: string;
  }[];
  readonly scatterGroups?: readonly {
    readonly id: string; readonly assetId: string; readonly label?: string;
    readonly instances: readonly {
      readonly x: Measure; readonly y: Measure; readonly z?: Measure;
      readonly rotationDeg?: number; readonly scale?: number;
    }[];
  }[];
  readonly replace?: boolean;
}
export interface SiteImageryDrape {
  readonly uri: string;
  /** The picture's rectangle before rotationDeg: centre and true ground size. */
  readonly boundsMm: { readonly minX: number; readonly minY: number; readonly maxX: number; readonly maxY: number };
  readonly opacity?: number;
  /** Counter-clockwise turn about the bounds' centre (a north-up ortho turns by -trueNorthDeg). */
  readonly rotationDeg?: number;
  readonly attribution?: string; readonly provider?: string; readonly capturedOn?: string; readonly license?: string;
}
export interface SiteVisualContext {
  readonly imageryDrape?: SiteImageryDrape;
  readonly surroundingMassing?: readonly {
    readonly id: string; readonly label?: string;
    readonly outline: readonly { readonly x: number; readonly y: number }[];
    readonly baseElevationMm?: number; readonly heightMm: number; readonly materialId?: string;
  }[];
  readonly scatterGroups?: readonly {
    readonly id: string; readonly assetId: string; readonly label?: string;
    readonly instances: readonly {
      readonly x: number; readonly y: number; readonly z?: number;
      readonly rotationDeg?: number; readonly scale?: number;
    }[];
  }[];
}
`;

function member(e: KitEntry): string {
  return `  /** ${e.summary} */\n  ${e.signature};`;
}

function ctxMembers(entries: readonly KitEntry[]): string {
  const direct: string[] = [];
  const nested = new Map<string, { summary: string; signature: string }[]>();
  const directEntries: { rest: string; entry: KitEntry }[] = [];
  for (const e of entries) {
    const rest = e.name.slice("ctx.".length);
    const dot = rest.indexOf(".");
    if (dot >= 0) {
      const sub = rest.slice(0, dot);
      if (e.signature.startsWith(`${sub}.`)) {
        const list = nested.get(sub) ?? [];
        list.push({ summary: e.summary, signature: e.signature.slice(sub.length + 1) });
        nested.set(sub, list);
        continue;
      }
    }
    directEntries.push({ rest, entry: e });
  }
  const typedDirect = new Set(
    directEntries
      .filter(({ entry }) => /:\s*[A-Z][A-Za-z0-9_]*$/.test(entry.signature.trim()))
      .map(({ rest }) => rest),
  );
  for (const { rest, entry } of directEntries) {
    if (nested.has(rest) && !typedDirect.has(rest)) continue;
    direct.push(member(entry));
  }
  for (const [sub, items] of nested) {
    if (typedDirect.has(sub)) continue;
    const body = items.map((i) => `    /** ${i.summary} */\n    ${i.signature};`).join("\n");
    direct.push(`  readonly ${sub}: {\n${body}\n  };`);
  }
  return direct.join("\n");
}

// Command schemas are immutable. Resolve the active commands on each call so
// an opt-in command can never leak into another pack scope.
const declarationBySchema = new WeakMap<z.ZodType, string>();

function commandDeclaration({ schema }: CommandEntry): string {
  const cached = declarationBySchema.get(schema);
  if (cached) return cached;
  const declaration = `  | ${jsonSchemaToTs(jsonSchemaOf(schema), "  ")}`;
  declarationBySchema.set(schema, declaration);
  return declaration;
}

/** Populate immutable schema caches while a fresh discovery process is
 * starting. Lookups still enumerate the active commands for each pack set. */
export function prepareDiscoveryCatalog(): void {
  for (const entry of KIT_ENTRIES) kitOptions(entry);
  for (const command of scriptCommands()) {
    commandOptions(command);
    commandDeclaration(command);
  }
}

/** The kit as TypeScript declarations (`declare module "@permitzip/bim-script"`), the commands generated from the kernel's schemas. */
export function kitDeclarations(): string {
  const commands = scriptCommands().map(commandDeclaration);
  const groups = new Map<string, KitEntry[]>();
  const top: KitEntry[] = [];
  for (const e of KIT_ENTRIES) {
    const dot = e.name.indexOf(".");
    if (dot < 0) top.push(e);
    else {
      const ns = e.name.slice(0, dot);
      groups.set(ns, [...(groups.get(ns) ?? []), e]);
    }
  }
  const ctx = groups.get("ctx") ?? [];
  const builder = groups.get("PartBuilder") ?? [];
  const namespaces = [...groups.entries()].filter(([ns]) => ns !== "ctx" && ns !== "PartBuilder");
  return [
    "// Generated by @permitzip/bim-script kitDeclarations(): the kit a MutinyBIM script imports.",
    'declare module "@permitzip/bim-script" {',
    "/** Every single edit `ctx.edit` takes: the kernel's commands and the add-ons' in force. */",
    `export type EditCommand =\n${commands.join("\n")};`,
    KIT_PRELUDE,
    `export interface ScriptContext {\n  readonly kind: "part" | "layout" | "route";\n${ctxMembers(ctx)}\n}`,
    `export interface PartBuilder {\n${builder.map(member).join("\n")}\n}`,
    // Already ambient inside `declare module`: a second `declare` is an error (TS1038).
    ...top.map((e) => `/** ${e.summary} */\nexport ${e.signature};`),
    ...namespaces.map(([ns, entries]) => `export const ${ns}: {\n${entries.map(member).join("\n")}\n};`),
    "}",
    "",
  ].join("\n");
}

/** The reference as plain markdown, for agents and people outside a host app. */
export function referenceMarkdown(): string {
  const out: string[] = [
    "# MutinyBIM script kit reference",
    "",
    "Generated from the kit and the kernel's command schemas. A script imports only `@permitzip/bim-script`, reads only what it declares, and returns edits or part types; nothing lands until a person approves it.",
    "",
    "Workflow: reference → write → check → run (preview) → Approve.",
    "",
    "A namespace function takes the script context first, as its signature below says: `rendering.setSiteContext(ctx, spec)`, `building.wall(ctx, spec)`. The bound form `rendering(ctx).setSiteContext(spec)` takes ctx once, up front. A call that leaves ctx out is flagged by the check and stopped in the run.",
    "",
    "## Start here: whole example scripts",
    "",
    `Copy and adapt an example from \`${KIT_EXAMPLES_PATH}\`. Read-only examples report their findings. Examples that edit a model produce a preview to check and apply.`,
    "",
    ...KIT_EXAMPLES.map((x) => `- **${x.title}** (\`${x.name}\`): ${x.builds}`),
    "",
    "## Recipes",
    "",
  ];
  for (const r of allKitRecipes()) out.push(`### ${r.name}`, "", r.summary, "", ...r.steps.map((s, i) => `${i + 1}. ${s}`), "", `Uses: ${r.uses.map((u) => `\`${u}\``).join(", ")}`, "");
  out.push("## Kit functions", "");
  for (const e of KIT_ENTRIES) out.push(`### \`${e.name}\``, "", e.summary, "", "```ts", e.signature, "```", "", "```ts", e.example.trimEnd(), "```", "");
  out.push("## Commands (`ctx.edit`)", "");
  for (const c of scriptCommands()) {
    const f = commandFields(c.type);
    out.push(`### \`${c.type}\`${c.from === "kernel" ? "" : ` (${c.from})`}`, "", ...(f?.fields ?? []).map((l) => `- ${l}`), "");
  }
  return out.join("\n");
}
