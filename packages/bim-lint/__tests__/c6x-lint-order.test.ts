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

/** Add-on rules added in round 14: Mechanical's two route checks (run in its systems group, after its makeup air check) and Structural's footing check (Structural became first-party, so it runs in every model, last). */
const ADDED_ROUND_14 = ["duct-rated-crossing", "duct-ceiling-clearance", "struct.footing_unsupported"];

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
];

/** WS-6 (#210) kernel-neutral governance lint rules: stale linked details and equipment requirements drift. */
const ADDED_WS6 = ["linked-detail-stale", "equipment-requirements-drift"];
const OPEN_RUN_END = "open-run-end";
const ORPHANED_FITTING = "orphaned-fitting";

/** Building-envelope & space-convexity lint rules (#304). */
const ADDED_ENVELOPE = [
  "envelope-non-convex-space",
  "envelope-unclosed-space",
  "envelope-missing-space-height",
  "envelope-missing-thermal-data",
  "envelope-opening-geometry",
  "envelope-missing-thermal-zone",
];

/** Named wall-to-roof and wall-to-slab bindings run immediately after the envelope rules. */
const ADDED_JUNCTIONS = ["wall-junction-target", "wall-junction-coverage", "wall-junction-clearance", "wall-floor-junction-clearance"];

/** Plumbing DWV & venting rules added alongside WS-2/WS-3 (IPC 708, 901, 909, 910, 912, 913, 914, 916). */
const ADDED_PLUMBING_DWV_VENTS = [
  "cleanout-required-missing",
  "wet-vent-sizing",
  "circuit-vent-check",
  "island-vent-check",
  "stack-vent-check",
  "unvented-fixture-trap",
];

describe("c6x-lint-order", () => {
  it("runs every rule in the batch 5c order, each unchanged", () => {
    const now = activeLintRules()
      .filter((r) => !ADDED_AFTER_5C.includes(r.id) && !ADDED_ROUND_14.includes(r.id) && !ADDED_PLUMBING_WS2.includes(r.id) && !ADDED_PLUMBING_DWV_VENTS.includes(r.id) && !ADDED_PHOTOMETRICS.includes(r.id) && !ADDED_CIVIL.includes(r.id) && !ADDED_WS6.includes(r.id) && r.id !== OPEN_RUN_END && r.id !== ORPHANED_FITTING && !ADDED_ENVELOPE.includes(r.id) && !ADDED_JUNCTIONS.includes(r.id))
      .map((r): Row => [r.id, r.severity, r.pack, r.version, r.reads, r.title]);
    expect(now).toEqual(BATCH_5C);
  });

  it("runs the rules added after 5c together, after the typicals' group", () => {
    const ids = activeLintRules().map((r) => r.id);
    const at = ids.indexOf(ADDED_AFTER_5C[0] as string);
    expect(ids.slice(at, at + ADDED_AFTER_5C.length)).toEqual(ADDED_AFTER_5C);
    expect(ids.indexOf("typical-copy-intake-near-exhaust")).toBeLessThan(at);
  });

  it("keeps the built-in rules in that order on their own, with no add-on's rules among them", () => {
    const builtin = new Set(ALL_RULES.map((r) => r.id));
    expect(ALL_RULES.map((r) => r.id).filter((id) => !ADDED_AFTER_5C.includes(id) && !ADDED_WS6.includes(id) && id !== OPEN_RUN_END && id !== ORPHANED_FITTING && !ADDED_ENVELOPE.includes(id) && !ADDED_JUNCTIONS.includes(id))).toEqual(BATCH_5C.map(([id]) => id).filter((id) => builtin.has(id)));
    expect(ALL_RULES.map((r) => r.id)).not.toContain("not-fed");
    expect(ALL_RULES.map((r) => r.id)).not.toContain("sewer-floor-needs-pump");
    expect(ALL_RULES.map((r) => r.id)).not.toContain("zone-pressure-off-target");
  });

  it("runs round 14's add-on rules where their add-ons' groups run, moving no 5c rule", () => {
    const ids = activeLintRules().map((r) => r.id);
    const tempering = ids.indexOf("makeup-air-tempering-unknown");
    expect(ids.slice(tempering + 1, tempering + 3)).toEqual(["duct-rated-crossing", "duct-ceiling-clearance"]);
    expect(ids.slice(-(1 + ADDED_CIVIL.length))).toEqual(["struct.footing_unsupported", ...ADDED_CIVIL]);
  });

  it("runs the wall junction rules together after the envelope group", () => {
    const ids = activeLintRules().map(rule => rule.id);
    const start = ids.indexOf("envelope-missing-thermal-zone") + 1;
    expect(ids.slice(start, start + ADDED_JUNCTIONS.length)).toEqual(ADDED_JUNCTIONS);
  });

  it("ranks never decrease along the run", () => {
    const ranks = activeLintRules().map(lintRuleRank);
    expect(ranks.every((r, i) => i === 0 || r >= (ranks[i - 1] as number))).toBe(true);
  });
});
