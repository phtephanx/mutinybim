import { qty, to } from "@permitzip/bim-units";
import { CALC_POINT, CHART_KIND_POINT, CLASS_POINT, COMMAND_POINT, ELEMENT_KIND_POINT, FIELD_PROVIDER_POINT, LIBRARY_ROWS_POINT, LINT_RULE_POINT, NETWORK_ADAPTER_POINT, PACK_READ_POINT, PARAMETER_SET_POINT, SERVICE_POINT, ZONE_PURPOSE_POINT, EXISTING_CONDITIONS_POINT, contribute, defineCalc, definePack, type BimElement, type Pack, type RuleContext, type RuleDef } from "@permitzip/bim-pack/runtime";
import { FORM_SCHEDULE_POINT, MATERIAL_POINT, PART_TYPE_POINT, MEASURE_RULE_POINT, slabClassMeasureRule, PIPE_MATERIAL_POINT, VIEW_GRAPHICS_POINT, unitSystemOf, type ModelState, type UnitSystem } from "@permitzip/bim-kernel";
import { CIVIL_MANIFEST } from "@permitzip/bim-kernel/packs";
import { IMPORT_LANDXML_SURFACES_COMMAND, SURFACE_CUT_FILL_CALC } from "./grading-command";
import { GRADING_SURFACE_KIND_ROW } from "./surfaces";
import { CREATE_FEATURE_LINE_COMMAND, FEATURE_LINE_KIND_ROW } from "./feature-lines";
import { CREATE_TERRAIN_WALL_CONTACT_COMMAND, TERRAIN_WALL_CONTACT_KIND_ROW } from "./terrain-wall-intent";
import { BUILD_GRADING_SURFACE_COMMAND } from "./tin-builder";
import { CREATE_SPOT_ELEVATION_COMMAND, SPOT_ELEVATION_KIND_ROW } from "./spot-elevations";
import { GRADING_LINT_RULES } from "./grading-checks";
import { WALL_TERRAIN_RULES } from "./wall-terrain-checks";
import { EARTHWORK_BALANCE_CALC } from "./earthwork";
import { TIME_OF_CONCENTRATION_CALC } from "./hydrology";
import { HEC22_HGL_CALC, HYDRAULIC_LINT_RULES } from "./hec22";
import { INLET_CAPACITY_CALC, INLET_CAPACITY_CHART_KIND } from "./inlets";
import { DETENTION_ROUTING_CALC } from "./detention";
import {
  CIVIL_UTILITY_CLASSES,
  CIVIL_UTILITY_PARAMETER_SETS,
  CIVIL_UTILITY_PIPE_MATERIALS,
  CIVIL_UTILITY_SERVICES,
} from "./utility-catalog";
import {
  FIRE_FLOW_CALC,
  PRESSURE_HYDRAULICS_CALC,
  SANITARY_HYDRAULICS_CALC,
  UTILITY_DEMAND_CALC,
} from "./utility-calcs";
import { UTILITY_LINT_RULES } from "./utility-checks";
import { IMPORT_LANDXML_PIPE_NETWORKS_COMMAND } from "./landxml-networks";
import { CIVIL_EXISTING_CONDITIONS, CIVIL_SITE_LAYOUT_CLASSES, CIVIL_SITE_LAYOUT_PARAMETER_SETS, CIVIL_SITE_ZONE_PURPOSES } from "./site-layout";
import { SITE_STATISTICS_CALC, SITE_ZONING_LINT_RULES } from "./site-zoning";
import { ESC_LINT_RULES, ESC_QUANTITIES_CALC } from "./esc";
import { LANDSCAPE_COMPLIANCE_CALC, LANDSCAPE_LINT_RULES } from "./landscaping";
import { SWEPT_PATH_CALC, SWEPT_PATH_LINT_RULES } from "./swept-path";
import { MANNING_CAPACITY_EXAMPLE, manningCapacityInput, RATIONAL_RUNOFF_EXAMPLE, rationalRunoffInput, runManningCapacity, runRationalRunoff } from "./calcs";
import { inletOverloadFindings, INLET_OVERLOADED_RULE, rimGradeFindings, RIM_GRADE_MISMATCH_RULE, slopeFindings, SLOPE_BELOW_MINIMUM_RULE, type CivilFinding } from "./checks";
import { CIVIL_CLASSES, CIVIL_PIPE_MATERIALS, CIVIL_STORM_SERVICE_ROW } from "./classes";
import { CIVIL_FIELD_PROVIDER } from "./fields";
import { CIVIL_CLASS, CIVIL_PACK_ID, CIVIL_PARAM } from "./ids";
import { CIVIL_STORM_NETWORK, solveStormNetwork, stormOptionsIn, type StormNetworkResult } from "./network";
import { CIVIL_MATERIALS } from "./materials";
import { CIVIL_LANDSCAPE_PART_TYPE_ROWS } from "./landscape-library";
import { CIVIL_SITE_GRAPHICS_ROW } from "./site-plan-overlay";
import { CIVIL_PACK_READS } from "./pack-reads";
import { CIVIL_PARAMETER_SETS } from "./parameters";
import { CIVIL_SCHEDULE_TEMPLATES } from "./schedules";
import { CIVIL_FORM_SCHEDULES } from "./form-schedules";

/**
 * The civil pack on the add-on contract: classes, the storm service, its
 * network to total, parameter sets, reinforced concrete pipe, two lint rules
 * and two calcs. Every id is `civil.<name>`. Nothing here touches the kernel
 * beyond its published points.
 *
 * Not contributed, with the reason in the notes: space-use rates for C (a
 * rate is per space use; C is a surface property and Q needs the storm's
 * intensity), derived-zone rules (a catchment is drawn, not derived).
 */

type Elements = Readonly<Record<string, BimElement>>;

interface Linted {
  readonly net: StormNetworkResult;
  /** Findings by the element they are about (`elementIds[0]`). */
  readonly findings: ReadonlyMap<string, readonly CivilFinding[]>;
}

/** One solve per model state the runner lints (its elements record is replaced on every edit), and per unit system its messages print in. */
const solved = new WeakMap<Elements, Linted>();

function lintedOf(model: Pick<ModelState, "elements" | "settings">): Linted {
  const elements = model.elements;
  const units: UnitSystem = unitSystemOf(model);
  const hit = solved.get(elements);
  if (hit && hit.net.units === units) return hit;
  const net = solveStormNetwork(elements, stormOptionsIn(units));
  const findings = new Map<string, CivilFinding[]>();
  for (const f of [...inletOverloadFindings(net), ...slopeFindings(net), ...rimGradeFindings(net, elements)]) {
    const id = f.elementIds[0];
    if (id === undefined) continue;
    const list = findings.get(id);
    if (list) list.push(f);
    else findings.set(id, [f]);
  }
  const linted = { net, findings };
  solved.set(elements, linted);
  return linted;
}

const ft = (mm: number): number => to(qty("length", mm, "mm"), "ft");

function emit(ctx: RuleContext, el: BimElement, f: CivilFinding, at: { readonly x: number; readonly y: number; readonly z: number }): void {
  ctx.emit({ rule: f.rule, severity: f.severity, elementIds: f.elementIds, at: { level: ctx.levelNameOf(el), x_ft: ft(at.x), y_ft: ft(at.y), z_ft: ft(at.z) }, message: f.message });
}

export const INLET_OVERLOADED: RuleDef = {
  id: INLET_OVERLOADED_RULE,
  version: 1,
  pack: CIVIL_PACK_ID,
  severity: "warning",
  title: "Storm inlet gets more runoff than it can take",
  scope: "element",
  kinds: ["part"],
  run(ctx, el) {
    if (el.kind !== "part" || el.classId !== CIVIL_CLASS.stormInlet) return;
    const { findings } = lintedOf(ctx.model);
    const rim = el.values[CIVIL_PARAM.rimElevation];
    const at = { x: el.position.x, y: el.position.y, z: typeof rim === "number" ? rim : 0 };
    for (const f of findings.get(el.id) ?? []) if (f.rule === INLET_OVERLOADED_RULE) emit(ctx, el, f, at);
  },
};

export const SLOPE_BELOW_MINIMUM: RuleDef = {
  id: SLOPE_BELOW_MINIMUM_RULE,
  version: 1,
  pack: CIVIL_PACK_ID,
  severity: "warning",
  title: "Storm pipe flatter than its minimum slope",
  scope: "element",
  kinds: ["run_segment"],
  run(ctx, el) {
    if (el.kind !== "run_segment") return;
    const { findings } = lintedOf(ctx.model);
    const at = { x: (el.start.x + el.end.x) / 2, y: (el.start.y + el.end.y) / 2, z: (el.start.z + el.end.z) / 2 };
    for (const f of findings.get(el.id) ?? []) if (f.rule === SLOPE_BELOW_MINIMUM_RULE) emit(ctx, el, f, at);
  },
};

export const RIM_GRADE_MISMATCH: RuleDef = {
  id: RIM_GRADE_MISMATCH_RULE,
  version: 1,
  pack: CIVIL_PACK_ID,
  severity: "warning",
  title: "Storm structure rim does not match proposed grade",
  scope: "element",
  kinds: ["part"],
  run(ctx, el) {
    if (el.kind !== "part" || (el.classId !== CIVIL_CLASS.manhole && el.classId !== CIVIL_CLASS.stormInlet)) return;
    const { findings } = lintedOf(ctx.model);
    const rim = el.values[CIVIL_PARAM.rimElevation];
    const at = { x: el.position.x, y: el.position.y, z: typeof rim === "number" ? rim : 0 };
    for (const f of findings.get(el.id) ?? []) if (f.rule === RIM_GRADE_MISMATCH_RULE) emit(ctx, el, f, at);
  },
};

export const RATIONAL_RUNOFF_CALC = defineCalc({
  id: "civil.rational_runoff",
  version: "1.0.0",
  domain: "civil",
  title: "Rational-method peak runoff",
  summary: "Peak runoff Q = C·i·A in cfs from an area (acres or ft²), a runoff coefficient or surface type, and a design intensity in in/h. No time of concentration: the intensity is the one given.",
  codeFamily: null,
  needsModel: false,
  input: rationalRunoffInput,
  example: RATIONAL_RUNOFF_EXAMPLE,
  run: (input) => runRationalRunoff(input),
});

export const MANNING_CAPACITY_CALC = defineCalc({
  id: "civil.manning_full_capacity",
  version: "1.0.0",
  domain: "civil",
  title: "Storm pipe capacity flowing full (Manning)",
  summary: "Capacity and velocity of a round pipe flowing full from its diameter (in), slope (%) and Manning's n or material; optionally compares a flow in cfs.",
  codeFamily: null,
  needsModel: false,
  input: manningCapacityInput,
  example: MANNING_CAPACITY_EXAMPLE,
  run: (input) => runManningCapacity(input),
});

export const CIVIL_PACK: Pack = definePack(CIVIL_MANIFEST, [
  contribute(CLASS_POINT, [...CIVIL_CLASSES, ...CIVIL_UTILITY_CLASSES, ...CIVIL_SITE_LAYOUT_CLASSES]),
  contribute(MEASURE_RULE_POINT, [
    slabClassMeasureRule({ classId: CIVIL_CLASS.siteSurface, label: "Site surfaces", primary: "area", countsAsFloorArea: false }),
    slabClassMeasureRule({ classId: CIVIL_CLASS.basinBase, label: "Basin bases", primary: "area", countsAsFloorArea: false }),
    slabClassMeasureRule({ classId: CIVIL_CLASS.waterBody, label: "Water bodies", primary: "volume", countsAsFloorArea: false }),
  ]),
  contribute(ZONE_PURPOSE_POINT, CIVIL_SITE_ZONE_PURPOSES),
  contribute(EXISTING_CONDITIONS_POINT, CIVIL_EXISTING_CONDITIONS),
  contribute(ELEMENT_KIND_POINT, [GRADING_SURFACE_KIND_ROW, FEATURE_LINE_KIND_ROW, SPOT_ELEVATION_KIND_ROW, TERRAIN_WALL_CONTACT_KIND_ROW]),
  contribute(SERVICE_POINT, [CIVIL_STORM_SERVICE_ROW, ...CIVIL_UTILITY_SERVICES]),
  contribute(NETWORK_ADAPTER_POINT, [CIVIL_STORM_NETWORK]),
  contribute(FIELD_PROVIDER_POINT, [{ id: "civil.site", provider: CIVIL_FIELD_PROVIDER, rank: 10 }]),
  contribute(PARAMETER_SET_POINT, [...CIVIL_PARAMETER_SETS, ...CIVIL_UTILITY_PARAMETER_SETS, ...CIVIL_SITE_LAYOUT_PARAMETER_SETS]),
  contribute(MATERIAL_POINT, CIVIL_MATERIALS),
  contribute(PART_TYPE_POINT, CIVIL_LANDSCAPE_PART_TYPE_ROWS),
  contribute(PIPE_MATERIAL_POINT, [...CIVIL_PIPE_MATERIALS, ...CIVIL_UTILITY_PIPE_MATERIALS]),
  contribute(VIEW_GRAPHICS_POINT, [CIVIL_SITE_GRAPHICS_ROW]),
  contribute(LINT_RULE_POINT, [
    INLET_OVERLOADED,
    SLOPE_BELOW_MINIMUM,
    RIM_GRADE_MISMATCH,
    ...GRADING_LINT_RULES,
    ...WALL_TERRAIN_RULES,
    ...HYDRAULIC_LINT_RULES,
    ...UTILITY_LINT_RULES,
    ...SITE_ZONING_LINT_RULES,
    ...ESC_LINT_RULES,
    ...LANDSCAPE_LINT_RULES,
    ...SWEPT_PATH_LINT_RULES,
  ]),
  contribute(CALC_POINT, [
    RATIONAL_RUNOFF_CALC,
    MANNING_CAPACITY_CALC,
    SURFACE_CUT_FILL_CALC,
    EARTHWORK_BALANCE_CALC,
    TIME_OF_CONCENTRATION_CALC,
    HEC22_HGL_CALC,
    INLET_CAPACITY_CALC,
    DETENTION_ROUTING_CALC,
    FIRE_FLOW_CALC,
    UTILITY_DEMAND_CALC,
    PRESSURE_HYDRAULICS_CALC,
    SANITARY_HYDRAULICS_CALC,
    SITE_STATISTICS_CALC,
    ESC_QUANTITIES_CALC,
    LANDSCAPE_COMPLIANCE_CALC,
    SWEPT_PATH_CALC,
  ]),
  contribute(COMMAND_POINT, [
    IMPORT_LANDXML_SURFACES_COMMAND,
    IMPORT_LANDXML_PIPE_NETWORKS_COMMAND,
    CREATE_FEATURE_LINE_COMMAND,
    CREATE_SPOT_ELEVATION_COMMAND,
    BUILD_GRADING_SURFACE_COMMAND,
    CREATE_TERRAIN_WALL_CONTACT_COMMAND,
  ]),
  contribute(CHART_KIND_POINT, [INLET_CAPACITY_CHART_KIND]),
  contribute(LIBRARY_ROWS_POINT, CIVIL_SCHEDULE_TEMPLATES),
  contribute(FORM_SCHEDULE_POINT, CIVIL_FORM_SCHEDULES),
  contribute(PACK_READ_POINT, CIVIL_PACK_READS),
]);
