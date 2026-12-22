/**
 * c6x-lint-order: with the trade rules moved into their add-ons (round 6),
 * the rules run in the order, and with the ids, versions, rule packs,
 * severities, titles and reads, they had in batch 5c
 * (`git show 7bfda9c7c:packages/bim-lint/src/rules/index.ts` and its packs).
 * Before the ranks, the add-ons' rules ran after every built-in rule.
 */
import { activeLintRules, ALL_RULES, lintRuleRank } from "../src";
import { BATCH_5C, type Row } from "./c6x-batch-5c-rules";

/** Built-in rules added after batch 5c, in their own group (round 9 J9, rank 1250): they run after the typicals and change no 5c rule. */
const ADDED_AFTER_5C = ["connector-touching-not-joined", "connector-shape-size-mismatch", "connector-end-type-mismatch", "connector-service-mismatch", "drain-over-drainage-units", "sewer-walk"];

/** Add-on rules added in round 14: Mechanical's two route checks (run in its systems group, after its makeup air check) and Structural's footing checks (Structural became first-party, so it runs in every model, last). */
const ADDED_ROUND_14 = ["duct-rated-crossing", "duct-ceiling-clearance", "struct.stem_wall_support", "struct.footing_unsupported", "struct.column_head_contact", "struct.pile_length_required", "struct.footing_outline_invalid", "struct.footing_butt_inactive"];
const BEAM_SECTION = "struct.beam_section_unresolved";
/** #1247: Mechanical's opposed-takeoff advice on a level duct, after its route checks (the kernel no longer refuses opposed takeoffs), then its energy code option check. */
const ADDED_OPPOSED_TAKEOFFS = ["duct-opposed-takeoffs", "duct-tap-overhang", "energy-code-option-missing"];

/** Structural's structure-against-structure checks (#1226), its steel connectivity and its column on a beam (#1513): unranked, so they run after its footing check, in the order the add-on gives them. */
const ADDED_STRUCTURE_1226 = ["struct.member_clash", "struct.bearing_length", "struct.beam_end_unsupported", "struct.steel_connectivity", "struct.column_on_beam"];

/** Structural's base plate and anchor rod assembly checks: an error rule and a warning rule under their own ids, unranked, after the column head contact check. */
const ADDED_ANCHOR_ASSEMBLY = ["struct.anchor_assembly_geometry", "struct.anchor_assembly_review"];

/** Plumbing WS-2 (#206) clear-water, backflow taxonomy and code lint rules (IPC 604.8 / 607.3 / 608 / 803.2 / 903.5 / 1003.3, IFGC 402.4 / 408.4 / 501.2). */
const ADDED_PLUMBING_WS2 = [
  "clear-water-in-grease-waste",
  "vtr-air-intake-clearance",
  "water-heater-condensate-neutralizer",
  "closed-water-expansion-tank",
  "gas-appliance-venting-check",
  "water-pressure-prv-required",
  "gas-system-sizing-lint",
  "backflow-protection-missing",
  "backflow-protection-insufficient",
];

/** Electrical photometrics, emergency egress & equipment disconnect rules (IES LM-63 / NFPA 101 / IBC §1008.3.5 / NEC 440.14). */
const ADDED_PHOTOMETRICS = ["photometrics-normal-illuminance", "photometrics-egress-compliance", "equipment-missing-disconnect", "electrical.site_spill_light"];

/** Civil storm drainage & site grading rules (first-party Civil add-on, run last after Structural). */
const ADDED_CIVIL = [
  "civil.inlet_overloaded",
  "civil.slope_below_minimum",
  "civil.rim_grade_mismatch",
  "civil.paved_slope_too_flat",
  "civil.turf_slope_too_flat",
  "civil.slope_too_steep",
  "civil.ada_slope_violation",
  "civil.pad_drainage_toward_building",
  "civil.daylight_outside_parcel",
  "civil.terrain_wall_contact",
  "civil.terrain_wall_grade",
  "civil.hgl_surcharge",
  "civil.velocity_out_of_range",
  "civil.pipe_undersized",
  "civil.water_sewer_separation",
  "civil.pipe_insufficient_cover",
  "civil.sanitary_min_slope_velocity",
  "civil.water_velocity_pressure",
  "civil.setback_encroachment",
  "civil.easement_building_conflict",
  "civil.parking_ada_compliance",
  "civil.esc_inlet_protection_missing",
  "civil.esc_perimeter_control_missing",
  "civil.landscape_compliance",
  "civil.swept_path_conflict",
  "civil.swept_path_terrain",
];

/** WS-6 (#210) kernel-neutral governance lint rules: stale linked details and equipment requirements drift. */
const ADDED_WS6 = ["linked-detail-stale", "equipment-requirements-drift"];
/** Print Proof: printed labels that collide on a sheet (documents pack, after the viewport check). */
const ADDED_PRINT_PROOF = ["labels-collide-on-sheet"];
const OPEN_RUN_END = "open-run-end";
const OPEN_PART_CONNECTOR = "open-part-connector";
const ORPHANED_FITTING = "orphaned-fitting";
/** #847: runs through wall openings and floor slabs, listed beside the clash rules they relieve. */
const PENETRATION = "penetration";
/** Two slabs, or two parts of one category, built on one footprint (Mike's idea bank #256): runs after the clash rules. */
const DUPLICATE_FOOTPRINT = "duplicate-footprint";

/** Building-envelope & space-convexity lint rules (#304). */
const ADDED_ENVELOPE = [
  "envelope-non-convex-space",
  "envelope-unclosed-space",
  "envelope-missing-space-height",
  "envelope-missing-thermal-data",
  "envelope-opening-geometry",
  "envelope-missing-thermal-zone",
];

/** Coordination against linked CAD / vector PDF drawings: runs last in the coordination group. */
const ADDED_DRAWINGS = ["off-linked-drawing"];

/** Named wall surface bindings (#416, #561), unbound wall tops short of the structure over them, and wall end attachments (#715) run immediately after the envelope rules. */
const ADDED_JUNCTIONS = ["wall-junction-target", "wall-junction-coverage", "wall-junction-base-target", "wall-junction-clearance", "wall-floor-junction-clearance", "wall-top-slab-clearance", "wall-top-structure-gap", "wall-end-junction", "architecture.stair_arrival", "architecture.wall_rating_metadata", "architecture.continuous_surface_split"];

/** The Architecture add-on's door clearance check (MEP and components in a door's swing or landing), in the coordination group after the stair arrival. */
const ADDED_DOOR_CLEARANCE = ["architecture.door_clearance", "architecture.exterior_door_landing"];

/** IBC 2021 stair, guard and parking garage geometry rules (#1227), Architecture's add-on rules, run together in this order. */
const ADDED_BUILDING_CODE = [
  "architecture.stair_riser_tread",
  "architecture.stair_width",
  "architecture.stair_landing",
  "architecture.stair_flight_rise",
  "architecture.stair_headroom",
  "architecture.guard_height",
  "architecture.garage_clear_height",
  "architecture.garage_vehicle_barrier",
  "architecture.garage_openness",
  "architecture.building_code_unverified",
];

/** Plumbing DWV & venting rules added alongside WS-2/WS-3 (IPC 708, 901, 909, 910, 912, 913, 914, 916). */
const ADDED_PLUMBING_DWV_VENTS = [
  "cleanout-required-missing",
  "wet-vent-sizing",
  "circuit-vent-check",
  "island-vent-check",
  "stack-vent-check",
  "unvented-fixture-trap",
  "vent-takeoff-below-centerline",
];

/** Plumbing venting layout rules (#1128: IPC 904.5, 905.2, 905.4, 905.5, 909.1, 909.2, 912.1, 912.2.1, 918; #1176: 706.3, 911), after the WS-2 code rules. */
const ADDED_PLUMBING_VENT_LAYOUT = [
  "trap-arm-length",
  "trap-arm-fall",
  "fixture-drain-vertical-before-vent",
  "wet-vent-order",
  "wet-vent-connections",
  "dry-vent-rise",
  "vent-drain-back",
  "air-admittance-valve-check",
  "vent-roof-terminal",
  "vent-header-sizing",
  "common-vent",
];

// Preserve the historical fixture. Both comparisons omit WS-6's linked-detail-stale,
// so the new document rule follows edited-operator-view in the filtered rows.
const LOST_ANCHOR: Row = [
  "annotation-lost-anchor", "warning", "documents", 1, undefined,
  "A note, tag or dimension on a 3D view whose element was deleted or is not drawn there, or a dimension that no longer reads true",
];
const PARALLEL_SUPPLY: Row = [
  "parallel-supply-flow", "warning", "systems", 1, undefined,
  "Stored pipe flow counts from one source on a shared supply header",
];
const WITH_LOST_ANCHOR = BATCH_5C.flatMap((row) => {
  if (row[0] === "edited-operator-view") return [row, LOST_ANCHOR];
  if (row[0] === "system-without-terminals") return [row, PARALLEL_SUPPLY];
  return [row];
});

describe("c6x-lint-order", () => {
  it("preserves batch 5c order and metadata with the declared rule revisions", () => {
    const now = activeLintRules()
      .filter((r) => r.id !== "feeder-raceway" && r.id !== "fire-alarm-connectivity") // Project modeling threshold, after the load group (#1158); the fire-alarm model-integrity rule, after it.
      .filter((r) => r.id !== BEAM_SECTION)
      .filter((r) => !ADDED_AFTER_5C.includes(r.id) && !ADDED_ROUND_14.includes(r.id) && !ADDED_DRAWINGS.includes(r.id) && !ADDED_OPPOSED_TAKEOFFS.includes(r.id) && !ADDED_STRUCTURE_1226.includes(r.id) && !ADDED_ANCHOR_ASSEMBLY.includes(r.id) && !ADDED_PLUMBING_WS2.includes(r.id) && !ADDED_PLUMBING_DWV_VENTS.includes(r.id) && !ADDED_PLUMBING_VENT_LAYOUT.includes(r.id) && !ADDED_PHOTOMETRICS.includes(r.id) && r.id !== "electrical.demand_area_review" && r.id !== "electrical.load_evidence" && !ADDED_CIVIL.includes(r.id) && !ADDED_WS6.includes(r.id) && !ADDED_PRINT_PROOF.includes(r.id) && r.id !== OPEN_RUN_END && r.id !== OPEN_PART_CONNECTOR && r.id !== ORPHANED_FITTING && r.id !== PENETRATION && !ADDED_ENVELOPE.includes(r.id) && !ADDED_JUNCTIONS.includes(r.id) && !ADDED_BUILDING_CODE.includes(r.id))
      .filter((r) => r.id !== DUPLICATE_FOOTPRINT)
      .filter((r) => !ADDED_DOOR_CLEARANCE.includes(r.id))
      .map((r): Row => [r.id, r.severity, r.pack, r.version, r.reads, r.title]);
    expect(activeLintRules().filter((r) => r.id === "feeder-raceway").map(lintRuleRank)).toEqual([710]);
    expect(activeLintRules().filter((r) => r.id === "fire-alarm-connectivity").map(lintRuleRank)).toEqual([720]);
    // Conduit checks are add-on rules between distribution and shared loads.
    // Keep every baseline row intact and check the new rows in place.
    const firstLoad = WITH_LOST_ANCHOR.findIndex(([id]) => id === "load-unserved");
    expect(firstLoad).toBeGreaterThan(0);
    const conduit: readonly Row[] = [
      ["conduit-bend-radius", "error", "electrical", 1, undefined, "Conduit or SE cable bend radius below minimum or unverifiable"],
      ["conduit-size-unlisted", "warning", "electrical", 1, undefined, "Conduit or SE cable segment uses an unlisted trade size"],
      ["conduit-fill", "warning", "electrical", 1, ["service_link", "service_catalog", "determination"], "Assigned conduit exceeds its fill limit or cannot be verified"],
    ];
    // Pin terminal demand, closed linked faces and the full dedicated footprint
    // without changing the historical fixture or relaxing the other fields.
    const expected = WITH_LOST_ANCHOR.map((row): Row => {
      if (row[0] === "clearance-intrusion") return [row[0], row[1], row[2], 3, row[4], "Something inside a part's clearance or an opening's fixed keep-out zone"];
      if (row[0] === "outside-building") return [row[0], row[1], row[2], 6, ["wall", "room", "space"], row[5]];
      if (row[0] === "floating-equipment") return [row[0], row[1], row[2], 4, ["space"], row[5]];
      if (row[0] === "zero-flow-terminal" || row[0] === "view-shows-nothing") return [row[0], row[1], row[2], 2, row[4], row[5]];
      if (row[0] === "dedicated-space-intrusion") return [row[0], row[1], row[2], row[3], row[4], "A duct, pipe or other foreign system in the dedicated space for electrical equipment (NEC 110.26(E))"];
      if (row[0] === "empty-schedule-on-sheet") return [row[0], row[1], row[2], row[3], row[4], "A schedule placed on a sheet with no rows, or one that couldn't be checked"];
      if (row[0] === "title-field-not-printing") return [row[0], row[1], row[2], row[3], row[4], "A sheet field is set but the title block doesn't print it, or it prints the model id, or the title block couldn't be checked"];
      return row;
    });
    const reads = ["part", "part_type", "service_link", "mechanical.control_point"];
    const sequenceReads = [...reads, "mechanical.sequence_step"];
    const controls: readonly Row[] = [
      ["control-point-no-device", "error", "systems", 1, reads, "A control point whose device or equipment section is gone"],
      ["control-point-no-controller", "error", "systems", 1, reads, "A control point with no controller"],
      ["control-terminal-used-twice", "error", "systems", 1, reads, "Two control points on one controller terminal"],
      ["control-object-used-twice", "warning", "systems", 1, reads, "Two control points on one network object"],
      ["control-interlock-source-missing", "error", "systems", 1, reads, "A control point interlocked to a point that is gone"],
      ["control-device-no-point", "warning", "systems", 1, reads, "A sensor or controlled device with no control point"],
      ["sequence-step-reference-gone", "error", "systems", 1, sequenceReads, "A sequence step whose unit, section, point or device is gone"],
      ["sequence-step-no-value", "warning", "systems", 1, sequenceReads, "A sequence step with a live value that is missing"],
      ["sequence-alarm-no-value", "warning", "systems", 1, sequenceReads, "An alarm with no limit or delay"],
      ["sequence-energy-humidity", "warning", "systems", 1, sequenceReads, "Dehumidification setpoint that differs from the unit's EnergyPlus run"],
      ["sequence-energy-economizer", "warning", "systems", 1, sequenceReads, "Economizer limit that differs from the unit's EnergyPlus run"],
      ["sequence-exhaust-over-outdoor", "warning", "systems", 1, sequenceReads, "Exhaust above outdoor air in a unit's design balance"],
    ];
    const planSymbol: Row = ["lighting-control-plan-symbol", "warning", "placement", 1, undefined, "A lighting control with no plan symbol at any detail level"];
    const ranked = [...expected.slice(0, firstLoad), planSymbol, ...conduit, ...expected.slice(firstLoad)];
    expect(now).toEqual(ranked.flatMap((row) => row[0] === "makeup-air-tempering-unknown" ? [row, ...controls] : [row]));
    expect(activeLintRules().filter((r) => conduit.some(([id]) => r.id === id)).map(lintRuleRank)).toEqual([650, 650, 650]);
  });

  it("runs the building-code rules together, in their order", () => {
    const ids = activeLintRules().map((r) => r.id);
    const at = ids.indexOf(ADDED_BUILDING_CODE[0] as string);
    expect(at).toBeGreaterThan(0);
    expect(ids.slice(at, at + ADDED_BUILDING_CODE.length)).toEqual(ADDED_BUILDING_CODE);
  });

  it("runs the rules added after 5c together, after the typicals' group", () => {
    const ids = activeLintRules().map((r) => r.id);
    const at = ids.indexOf(ADDED_AFTER_5C[0] as string);
    expect(ids.slice(at, at + ADDED_AFTER_5C.length)).toEqual(ADDED_AFTER_5C);
    expect(ids.indexOf("typical-copy-intake-near-exhaust")).toBeLessThan(at);
  });

  it("keeps the built-in rules in that order on their own, with no add-on's rules among them", () => {
    const builtin = new Set(ALL_RULES.map((r) => r.id));
    const anchor = ALL_RULES.findIndex((r) => r.id === LOST_ANCHOR[0]);
    expect(ALL_RULES[anchor - 1]?.id).toBe("linked-detail-stale");
    expect(ALL_RULES.filter((r) => r.id === LOST_ANCHOR[0]).map(lintRuleRank)).toEqual([500]);
    expect(ALL_RULES.map((r) => r.id).filter((id) => !ADDED_AFTER_5C.includes(id) && !ADDED_WS6.includes(id) && !ADDED_PRINT_PROOF.includes(id) && id !== OPEN_RUN_END && id !== OPEN_PART_CONNECTOR && id !== ORPHANED_FITTING && id !== PENETRATION && id !== DUPLICATE_FOOTPRINT && !ADDED_ENVELOPE.includes(id) && !ADDED_JUNCTIONS.includes(id) && !ADDED_DRAWINGS.includes(id))).toEqual(WITH_LOST_ANCHOR.map(([id]) => id).filter((id) => builtin.has(id)));
    expect(ALL_RULES.map((r) => r.id)).not.toContain("not-fed");
    expect(ALL_RULES.map((r) => r.id)).not.toContain("sewer-floor-needs-pump");
    expect(ALL_RULES.map((r) => r.id)).not.toContain("zone-pressure-off-target");
  });

  it("runs the venting layout rules together, straight after the plumbing code rules, each with its own version", () => {
    const rules = activeLintRules();
    const ids = rules.map((r) => r.id);
    const at = ids.indexOf(ADDED_PLUMBING_VENT_LAYOUT[0] as string);
    expect(ids.slice(at, at + ADDED_PLUMBING_VENT_LAYOUT.length)).toEqual(ADDED_PLUMBING_VENT_LAYOUT);
    expect(ids.indexOf("backflow-protection-insufficient")).toBeLessThan(at);
    expect(ids.indexOf("unvented-fixture-trap")).toBeLessThan(at);
    for (const r of rules.slice(at, at + ADDED_PLUMBING_VENT_LAYOUT.length)) {
      expect(r.version).toBe(1);
      expect(r.pack).toBe("systems");
      expect(lintRuleRank(r)).toBe(915);
    }
  });

  it("runs round 14's add-on rules where their add-ons' groups run, moving no 5c rule", () => {
    const ids = activeLintRules().map((r) => r.id);
    const tempering = ids.indexOf("makeup-air-tempering-unknown");
    expect(ids.slice(tempering + 1, tempering + 3)).toEqual(["duct-rated-crossing", "duct-ceiling-clearance"]);
    expect(ids.slice(-(7 + ADDED_STRUCTURE_1226.length + ADDED_ANCHOR_ASSEMBLY.length + ADDED_CIVIL.length))).toEqual(["struct.stem_wall_support", "struct.footing_unsupported", ...ADDED_STRUCTURE_1226, "struct.column_head_contact", "struct.pile_length_required", ...ADDED_ANCHOR_ASSEMBLY, "struct.footing_outline_invalid", "struct.footing_butt_inactive", BEAM_SECTION, ...ADDED_CIVIL]);
  });

  it("runs the junction rules together after the envelope group", () => {
    const ids = activeLintRules().map(rule => rule.id);
    const start = ids.indexOf("envelope-missing-thermal-zone") + 1;
    expect(ids.slice(start, start + ADDED_JUNCTIONS.length)).toEqual(ADDED_JUNCTIONS);
  });

  it("runs the door clearance rules together, ranked after the stair arrival", () => {
    const rules = activeLintRules();
    const door = rules.filter((r) => ADDED_DOOR_CLEARANCE.includes(r.id));
    expect(door.map((r) => [r.id, r.severity, r.pack, r.version, lintRuleRank(r)])).toEqual([
      ["architecture.door_clearance", "warning", "architecture", 2, 1296],
      ["architecture.exterior_door_landing", "error", "architecture", 2, 1296],
    ]);
    expect(rules.findIndex((r) => r.id === "architecture.stair_arrival")).toBeLessThan(rules.indexOf(door[0]!));
  });

  it("ranks never decrease along the run", () => {
    const ranks = activeLintRules().map(lintRuleRank);
    expect(ranks.every((r, i) => i === 0 || r >= (ranks[i - 1] as number))).toBe(true);
  });
});
