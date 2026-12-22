/**
 * @jest-environment node
 *
 * The civil pack on the add-on contract (1.1): it conforms, a set with the
 * first-party packs and it builds, and inside that set's scope its classes,
 * service, network, parameters, material, lint rules and calcs are what the
 * kernel and the engines read; outside the scope they are not (built-ins
 * unchanged). Its rules run through the real lint engine (`runPackLint`) and
 * flag the synthetic site's overloaded inlet and flat pipe; its calcs run
 * through the real calc registry (`runPackCalc`) with bim-units codes.
 */
import { CALC_POINT, CHART_KIND_POINT, CLASS_POINT, FIELD_PROVIDER_POINT, LIBRARY_ROWS_POINT, LINT_RULE_POINT, PACK_READ_POINT, PackSet, activePackSet, networkForService, packFieldRegistry, runPackCalc, runPackConformance, runPackLint, withPackSet } from "@permitzip/bim-pack";
import { installedFirstPartyPacks } from "@permitzip/bim-pack";

/** The first-party add-ons every host installs (jest.setup.js installs them before this file loads). */
const FIRST_PARTY_PACKS = installedFirstPartyPacks();
import { pipeMaterialRow, type ModelState } from "@permitzip/bim-kernel";
import { activeClassRegistry } from "@permitzip/bim-kernel/registry";
import { isWalkedService, serviceById } from "@permitzip/bim-kernel/services";
import { CIVIL_PACK } from "../src/pack";
import { CIVIL_STORM_NETWORK_READ } from "../src/pack-reads";
import { CIVIL_SET, commit, syntheticSiteModel } from "./fixtures/synthetic-site";

const set = PackSet.create(FIRST_PARTY_PACKS);

describe("civil pack contract", () => {
  let model: ModelState;
  beforeAll(() => {
    model = syntheticSiteModel("c5v-pack");
  });

  it("passes the conformance suite", () => {
    const result = runPackConformance(CIVIL_PACK);
    expect(result.problems).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it("is installed first-party and contributes classes, service, network, fields, schedules, rules, calcs and pack reads", () => {
    const inside = withPackSet(set, () => ({
      manhole: activeClassRegistry().getClass("civil.manhole")?.ifc,
      storm: serviceById("civil.storm"),
      network: networkForService("civil.storm")?.aggregation?.quantities,
      rcp: pipeMaterialRow("civil.rcp")?.fallback,
      rules: activePackSet().items(LINT_RULE_POINT).map((r) => r.id).filter((id) => id.startsWith("civil.")),
      calcs: activePackSet().items(CALC_POINT).map((c) => c.info.id).filter((id) => id.startsWith("civil.")),
      fieldProviders: activePackSet().items(FIELD_PROVIDER_POINT).map((p) => p.id).filter((id) => id.startsWith("civil.")),
      schedules: activePackSet().items(LIBRARY_ROWS_POINT).map((r) => r.item.id).filter((id) => id.startsWith("civil:")),
      reads: activePackSet().items(PACK_READ_POINT).map((r) => r.id).filter((id) => id.startsWith("civil.")),
      charts: activePackSet().items(CHART_KIND_POINT).map((c) => c.id).filter((id) => id.startsWith("civil.")),
    }));
    expect(inside.manhole).toEqual({ entity: "IfcDistributionChamberElement", predefinedType: "MANHOLE" });
    expect(inside.storm && isWalkedService(inside.storm)).toBe(true);
    expect(inside.network).toEqual(["civil.runoff"]);
    expect(inside.rcp).toBe("pe");
    expect(inside.rules).toEqual([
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
    ]);
    expect(inside.calcs).toEqual([
      "civil.rational_runoff",
      "civil.manning_full_capacity",
      "civil.surface_cut_fill",
      "civil.earthwork_balance",
      "civil.time_of_concentration",
      "civil.hec22_hgl",
      "civil.inlet_capacity",
      "civil.detention_routing",
      "civil.fire_flow",
      "civil.utility_demand",
      "civil.pressure_hydraulics",
      "civil.sanitary_hydraulics",
      "civil.site_statistics",
      "civil.esc_quantities",
      "civil.landscape_compliance",
      "civil.swept_path",
    ]);
    expect(inside.fieldProviders).toEqual(["civil.site"]);
    expect(inside.schedules).toEqual([
      "civil:schedule_template:storm_structure_schedule",
      "civil:schedule_template:storm_pipe_schedule",
      "civil:schedule_template:storm_catchment_schedule",
      "civil:schedule_template:grading_surface_schedule",
      "civil:schedule_template:storm_pipe_capacity_schedule",
      "civil:schedule_template:storm_hgl_schedule",
      "civil:schedule_template:site_utility_pipe_schedule",
      "civil:schedule_template:site_utility_structure_schedule",
      "civil:schedule_template:site_easement_schedule",
      "civil:schedule_template:site_parking_bay_schedule",
      "civil:schedule_template:site_plant_schedule",
    ]);
    expect(inside.reads).toEqual([
      "civil.terrain_wall_findings",
      "civil.storm_network",
      "civil.grading_surfaces",
      "civil.site_diagnostics",
      "civil.site_constraints",
      "civil.site_evidence_pins",
      "civil.storm_hydraulics",
      "civil.grading_diagnostics",
      "civil.site_utilities",
      "civil.export_landxml",
      "civil.site_compliance",
      "civil.esc_summary",
    ]);
    expect(inside.charts).toEqual(["civil.inlet_capacity_curve"]);

    // First-party: Civil is always active beside Electrical, Architecture and Structural.
    expect(activePackSet().has("civil")).toBe(true);
    expect(activeClassRegistry().getClass("civil.manhole")?.ifc).toEqual({ entity: "IfcDistributionChamberElement", predefinedType: "MANHOLE" });
    expect(serviceById("civil.storm")?.id).toBe("civil.storm");
    expect(pipeMaterialRow("civil.rcp")?.fallback).toBe("pe");
    expect(withPackSet(set, () => serviceById("storm"))).toBe(serviceById("storm"));
    // Verify contributor counts against the classes installed alongside Civil. Other trades
    // can add a class without changing the Civil contract.
    const classIds = set.packItems(CLASS_POINT).map((c) => c.id);
    const classesIn = (namespace: string) => classIds.filter((id) => id.startsWith(namespace + "."));
    expect(classesIn("civil")).toEqual(expect.arrayContaining(["civil.water_body", "civil.basin_base", "civil.site_surface"]));
    expect(classesIn("arch")).toContain("arch.rafter_insulation");
    expect(classesIn("struct")).toEqual(expect.arrayContaining(["struct.beam_precast", "struct.column_precast"]));
    expect(classesIn("struct")).toEqual(expect.arrayContaining(["struct.pile", "struct.pile_cap"]));
    expect(classesIn("electrical").sort()).toEqual([
      "electrical.lighting_control", "electrical.receptacle", "electrical.transformer",
    ]);
    expect(classesIn("mechanical")).toEqual(expect.arrayContaining(["mechanical.control_point", "mechanical.sequence_step", "mechanical.sequence_test"]));
    expect(set.contributors(CLASS_POINT)).toEqual([
      { packId: "electrical", packName: "Electrical", version: "1.0.0", count: 3 },
      { packId: "mechanical", packName: "Mechanical", version: "1.0.0", count: classesIn("mechanical").length },
      { packId: "architecture", packName: "Architecture", version: "1.0.0", count: classesIn("arch").length },
      { packId: "struct", packName: "Structural", version: "0.1.0", count: classesIn("struct").length },
      { packId: "civil", packName: "Civil", version: "0.1.0", count: 48 },
    ]);
  });

  it("civil.storm_network pack read traces upstream catchments and downstream flow path", () => {
    const out = CIVIL_STORM_NETWORK_READ.run(model, { elementId: "MH1" }) as {
      design_intensity_in_per_h: number | null;
      structures: readonly { id: string; total_runoff_cfs: number | null }[];
      findings: readonly { rule: string }[];
      focus?: { upstreamStructureIds: readonly string[]; downstreamPathIds: readonly string[]; contributingCatchmentIds: readonly string[] };
    };
    expect(out.design_intensity_in_per_h).toBe(4);
    expect(out.structures.find((s) => s.id === "OF1")?.total_runoff_cfs).toBeCloseTo(4.501, 2);
    expect(out.findings.map((f) => f.rule).sort()).toEqual(["civil.inlet_overloaded", "civil.slope_below_minimum"]);
    expect(out.focus?.downstreamPathIds).toEqual(["MH1", "OF1"]);
    expect([...(out.focus?.upstreamStructureIds ?? [])].sort()).toEqual(["I1", "I2"]);
    expect([...(out.focus?.contributingCatchmentIds ?? [])].sort()).toEqual(["C1", "C2", "C3"]);
  });

  it("puts its parameters in the field registry with kind, unit and IFC home", () => {
    const fields = packFieldRegistry(set);
    const intensity = fields.field("civil.storm_system", "civil.design_intensity");
    expect(intensity).toMatchObject({ kind: "rainfall_intensity", unit: "in/h", ifc: { pset: "MutinyBIM_StormSystem", property: "DesignIntensity" } });
    const capacity = fields.field("civil.storm_inlet", "civil.inlet_capacity");
    expect(capacity).toMatchObject({ kind: "flow_liquid", unit: "cfs", ifc: { pset: "MutinyBIM_StormStructure", property: "InletCapacity" } });
    const i1 = model.elements.I1;
    if (!i1) throw new Error("I1 exists");
    expect(capacity?.read?.(i1, { elements: model.elements })).toBe(2.5);
    expect(fields.field("civil.manhole", "civil.inlet_capacity")).toBeUndefined();
    const c3 = model.elements.C3;
    if (!c3) throw new Error("C3 exists");
    expect(fields.field("civil.catchment", "civil.runoff_coefficient")?.read?.(c3, { elements: model.elements })).toBeNull();
    expect(fields.field("civil.catchment", "civil.surface")?.read?.(c3, { elements: model.elements })).toBe("lawn_heavy_average");
  });

  it("its rules, run by the real lint engine, flag the overloaded inlet, flat pipe, and surcharged/undersized storm runs", () => {
    const civil = runPackLint(model, CIVIL_SET).filter((f) => f.rule.startsWith("civil."));
    expect(civil.map((f) => `${f.rule}:${[...f.elementIds].sort().join(",")}`).sort()).toEqual([
      "civil.hgl_surcharge:I1,P101-s1",
      "civil.hgl_surcharge:MH1,P103-s1",
      "civil.inlet_overloaded:C1,I1",
      "civil.pipe_undersized:MH1,OF1,P103-s1",
      "civil.slope_below_minimum:MH1,OF1,P103-s1",
    ]);
    const inlet = civil.find((f) => f.rule === "civil.inlet_overloaded");
    expect(inlet?.at.x_ft).toBeCloseTo(350, 6);
    expect(inlet?.at.z_ft).toBeCloseTo(100, 6);
    expect(inlet?.message).toBe("I1 takes 2.64 cfs of runoff but can take 2.50 cfs");
    // First-party: Civil's lint rules are active even on a plain PackSet.
    expect(runPackLint(model, PackSet.create([])).filter((f) => f.rule.startsWith("civil.")).length).toBe(5);
  });

  it("its calcs, run by the real calc registry, give the hand checks in real units", () => {
    // 0.95 × 4 × 30,000 / 43,200 = 2.638889 cfs over 0.688705 ac.
    const runoff = runPackCalc(set, { calc: "civil.rational_runoff", inputs: { area_ft2: 30000, surface: "paved", intensity_in_per_h: 4 } });
    if (!runoff.ok) throw new Error(runoff.reason);
    const peak = runoff.run.values.find((v) => v.key === "peak_runoff");
    expect(peak?.unit).toBe("cfs");
    expect(typeof peak?.value === "number" ? peak.value : Number.NaN).toBeCloseTo(2.638889, 5);
    expect(runoff.run.values.find((v) => v.key === "area")).toMatchObject({ unit: "acre" });
    expect(runoff.run.citations.map((c) => c.code)).toContain("FHWA HEC-22, Urban Drainage Design Manual");
    // 12 in at 0.5 %, n 0.013: 2.519 cfs at 3.21 ft/s.
    const pipe = runPackCalc(set, { calc: "civil.manning_full_capacity", inputs: { diameter_in: 12, slope_pct: 0.5, manning_n: 0.013 } });
    if (!pipe.ok) throw new Error(pipe.reason);
    expect(pipe.run.values.find((v) => v.key === "full_capacity")).toMatchObject({ unit: "cfs" });
    expect(pipe.run.values.find((v) => v.key === "full_velocity")).toMatchObject({ unit: "ft/s" });
    const alwaysOn = runPackCalc(PackSet.create([]), { calc: "civil.rational_runoff", inputs: { area_ft2: 1, surface: "paved", intensity_in_per_h: 1 } });
    expect(alwaysOn.ok).toBe(true);
  });

  it("flags buried or proud storm manhole/inlet rims against proposed grading surfaces (civil.rim_grade_mismatch)", () => {
    const landXml = `<?xml version="1.0"?>
<LandXML version="1.2">
  <Units><Imperial linearUnit="foot"/></Units>
  <Surfaces>
    <Surface name="Proposed Grade">
      <Definition surfType="TIN">
        <Pnts>
          <P id="1">-100 -100 98.0</P>
          <P id="2">-100 500 98.0</P>
          <P id="3">500 500 98.0</P>
          <P id="4">500 -100 98.0</P>
        </Pnts>
        <Faces><F>1 2 3</F><F>1 3 4</F></Faces>
      </Definition>
    </Surface>
  </Surfaces>
</LandXML>`;
    const withTin = commit(model, { type: "civil.import_landxml_surfaces", landXml, levelId: "lvl-site", roles: { "Proposed Grade": "proposed" } });
    // I1 (rim 100 ft -> 2 ft proud above 98 ft proposed grade) and MH1 (rim 97 ft -> 1 ft buried below 98 ft) must both flag; OF1 (outfall) is skipped.
    const buried = commit(withTin, { type: "set_element_values", elementIds: ["MH1"], values: { "civil.rim_elevation": Math.round(97 * 304.8) } });
    const mismatch = runPackLint(buried, CIVIL_SET).filter((f) => f.rule === "civil.rim_grade_mismatch");
    expect(mismatch.map((f) => f.elementIds[0]).sort()).toEqual(["I1", "I2", "MH1"]);
    const mhFinding = mismatch.find((f) => f.elementIds[0] === "MH1");
    expect(mhFinding?.message).toContain("below proposed grade");
    const i1Finding = mismatch.find((f) => f.elementIds[0] === "I1");
    expect(i1Finding?.message).toContain("above proposed grade");

    // Snapping MH1 rim flush to 98.0 ft clears its finding.
    const flushed = commit(buried, { type: "set_element_values", elementIds: ["MH1"], values: { "civil.rim_elevation": Math.round(98 * 304.8) } });
    const after = runPackLint(flushed, CIVIL_SET).filter((f) => f.rule === "civil.rim_grade_mismatch");
    expect(after.some((f) => f.elementIds[0] === "MH1")).toBe(false);
  });
});
