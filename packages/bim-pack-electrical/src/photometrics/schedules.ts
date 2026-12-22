import {
  formScheduleSupport,
  unitSystemOf,
  type EvaluatedForm,
  type FormScheduleDef,
  type FormScheduleDefinition,
  type FormTemplate,
  type ModelState,
  type ScheduleSource,
} from "@permitzip/bim-kernel";
import { formatQuantity, pinnedForProfile, PROFILE_METRIC_MM, qty, UNITS } from "@permitzip/bim-units";
import { evaluateEgressPhotometrics, evaluateNormalPhotometrics } from "./calc";
import { evaluateExteriorSitePhotometrics } from "./exterior";

/**
 * Form schedule presets for:
 * - `photometric_summary`: Photometric Summary Schedule (Normal illuminance & LPD by space)
 * - `egress_lighting_compliance`: Emergency / Egress Lighting Compliance Schedule (NFPA 101 §7.9.2.1 / IBC §1008.3.5)
 */

const { listForm } = formScheduleSupport;

export const PHOTOMETRIC_SUMMARY_TEMPLATE: FormTemplate = {
  name: "Photometric summary",
  title: "PHOTOMETRIC SUMMARY SCHEDULE",
  header: { columns: 1, fields: [] },
  body: {
    layout: "rows",
    columns: [
      { heading: "ROOM / ZONE", value: "{room}", align: "left" },
      { heading: "LEVEL", value: "{level}", align: "center" },
      { heading: "MODE", value: "{mode}", align: "center" },
      { heading: "AREA (SF)", value: "{area_sf}", align: "right" },
      { heading: "TARGET AVG / MIN", value: "{target_fc}", align: "center" },
      { heading: "CALC AVG (FC)", value: "{calc_avg}", align: "right" },
      { heading: "CALC MIN (FC)", value: "{calc_min}", align: "right" },
      { heading: "CALC MAX (FC)", value: "{calc_max}", align: "right" },
      { heading: "MAX:MIN", value: "{max_min}", align: "center" },
      { heading: "LPD (W/SF)", value: "{lpd}", align: "right" },
      { heading: "STATUS", value: "{status}", align: "center" },
    ],
  },
  notes: [
    { mark: "1", text: "IES LM-63 point-by-point illuminance (80/50/20 reflectances, 2'-0\" grid)." },
    { mark: "2", text: "Lighting Power Density checked against ASHRAE 90.1 Space-by-Space limits." },
  ],
};

export const EGRESS_LIGHTING_COMPLIANCE_TEMPLATE: FormTemplate = {
  name: "Emergency / egress lighting compliance",
  title: "EMERGENCY / EGRESS LIGHTING COMPLIANCE SCHEDULE",
  header: { columns: 1, fields: [] },
  body: {
    layout: "rows",
    columns: [
      { heading: "EGRESS PATH / ZONE", value: "{path}", align: "left" },
      { heading: "LEVEL", value: "{level}", align: "center" },
      { heading: "MODE", value: "{mode}", align: "center" },
      { heading: "TARGET AVG / MIN", value: "{target_fc}", align: "center" },
      { heading: "INIT AVG / MIN (FC)", value: "{init_fc}", align: "right" },
      { heading: "90-MIN AVG / MIN (FC)", value: "{end90_fc}", align: "right" },
      { heading: "CALC MAX (FC)", value: "{calc_max}", align: "right" },
      { heading: "MAX:MIN", value: "{max_min}", align: "center" },
      { heading: "STATUS", value: "{status}", align: "center" },
    ],
  },
  notes: [
    { mark: "1", text: "NFPA 101 §7.9.2.1 / IBC §1008.3.5 (0\" AFF): Init ≥1.0/0.1 fc; 90m ≥0.6/0.06 fc; ≤40:1 per modeled path." },
    { mark: "2", text: "Verify continuous routes. Check each contributing fixture’s source, output, runtime and retained output." },
  ],
};

export function evaluatePhotometricSummarySchedule(
  model: ModelState,
  def: FormScheduleDefinition,
): EvaluatedForm {
  const result = evaluateNormalPhotometrics(model, { gridSpacingFt: 2, interReflectance: true });
  const rows = result.spaces.map((sp) => {
    const label = sp.number ? `${sp.number} ${sp.name}` : sp.name;
    const map: Readonly<Record<string, string>> = {
      room: label,
      level: sp.levelName,
      mode: `Normal (${sp.workplaneHeightIn}\" AFF)`,
      area_sf: sp.areaSqFt.toFixed(0),
      target_fc: `${sp.target.targetAvgFc < 1 ? sp.target.targetAvgFc.toFixed(1) : sp.target.targetAvgFc.toFixed(0)} / ${sp.target.targetMinFc < 1 ? sp.target.targetMinFc.toFixed(1) : sp.target.targetMinFc.toFixed(0)} fc`,
      calc_avg: sp.avgFc.toFixed(1),
      calc_min: sp.minFc.toFixed(1),
      calc_max: sp.maxFc.toFixed(1),
      max_min: `${sp.maxMinRatio.toFixed(1)}:1`,
      lpd: sp.inferredWattFixtureIds.length ? "—" : `${sp.lpdWPerSqFt.toFixed(2)} / ${sp.target.maxLpdWPerSqFt.toFixed(2)}`,
      status: sp.status === "not_checked" ? "NOT CHECKED" : sp.pass ? "PASS" : "FAIL",
    };
    return {
      ids: [sp.spaceId],
      value: (path: string) => map[path] ?? "",
    };
  });
  return listForm(model, def, rows);
}

export function evaluateEgressComplianceSchedule(
  model: ModelState,
  def: FormScheduleDefinition,
): EvaluatedForm {
  const result = evaluateEgressPhotometrics(model, { gridSpacingFt: 2, workplaneHeightIn: 0 });
  const T = result.thresholds;
  const rows = result.paths.map((p) => {
    const checked = p.evidence.status !== "not_checked";
    const map: Readonly<Record<string, string>> = {
      path: p.name,
      level: p.levelName,
      mode: "Emergency (0\" AFF)",
      target_fc: `${T.initialAvgFc.toFixed(1)} / ${T.initialMinFc.toFixed(1)} fc`,
      init_fc: checked ? `${p.avgFc.toFixed(2)} / ${p.minFc.toFixed(2)}` : "",
      end90_fc: checked ? `${p.avgFc90Min.toFixed(2)} / ${p.minFc90Min.toFixed(2)}` : "",
      calc_max: checked ? p.maxFc.toFixed(2) : "",
      max_min: checked ? `${p.maxMinRatio.toFixed(1)}:1` : "",
      status: !checked ? "NOT CHECKED" : p.pass ? "PASS" : "FAIL",
    };
    return {
      ids: [p.pathId],
      value: (path: string) => map[path] ?? "",
    };
  });
  return listForm(model, def, rows);
}

export const EXTERIOR_LUMINAIRE_SCHEDULE_TEMPLATE: FormTemplate = {
  name: "Exterior luminaire schedule",
  title: "EXTERIOR SITE LUMINAIRE SCHEDULE",
  header: { columns: 1, fields: [] },
  body: {
    layout: "rows",
    columns: [
      { heading: "MARKS", value: "{marks}", align: "left" },
      { heading: "LUMINAIRE TYPE", value: "{type}", align: "left" },
      { heading: "MOUNTING", value: "{mounting}", align: "center" },
      { heading: "MH (FT)", value: "{mh_ft}", align: "right" },
      { heading: "IES PROFILE", value: "{profile}", align: "left" },
      { heading: "LUMENS", value: "{lumens}", align: "right" },
      { heading: "WATTS", value: "{watts}", align: "right" },
      { heading: "QTY", value: "{qty}", align: "right" },
      { heading: "TOTAL W", value: "{total_w}", align: "right" },
    ],
  },
  notes: [
    { mark: "1", text: "Full-cutoff Dark-Sky exterior LED luminaires (0% uplight above 90°, IES LM-63 Type C)." },
    { mark: "2", text: "Property-line spill light verified <= 0.50 fc per IES/IDA MLO LZ-2/LZ-3 (needs licensed review)." },
  ],
};

export function evaluateExteriorLuminaireSchedule(
  model: ModelState,
  def: FormScheduleDefinition,
): EvaluatedForm {
  const result = evaluateExteriorSitePhotometrics(model, { gridSpacingFt: 10 });
  // The saved field and its grouping stay in tenths of a foot. Use the same
  // paired unit and precision as a schedule column pinned to decimal feet.
  const height = unitSystemOf(model) === "metric"
    ? pinnedForProfile("ft", { kind: "decimals", digits: 1 }, "length", PROFILE_METRIC_MM)
    : null;
  const rows = result.luminaires.map((lum) => {
    const map: Readonly<Record<string, string>> = {
      marks: lum.marks.join(", "),
      type: `${lum.familyName} — ${lum.typeName}`,
      mounting: lum.mountingKind.replace(/_/g, " ").toUpperCase(),
      mh_ft: height
        ? formatQuantity(qty("length", lum.mountingHeightFt, "ft"), "length", PROFILE_METRIC_MM, height)
        : `${lum.mountingHeightFt.toFixed(1)}'`,
      profile: lum.profileId,
      lumens: lum.ratedLumens.toLocaleString(),
      watts: `${lum.inputWatts.toFixed(0)} W`,
      qty: String(lum.quantity),
      total_w: `${lum.totalWatts.toFixed(0)} W`,
    };
    return {
      ids: [...lum.elementIds],
      value: (path: string) => map[path] ?? "",
    };
  });
  const form = listForm(model, def, rows);
  if (!height) return form;
  const symbol = UNITS[height.unit].symbol.toUpperCase();
  const headings = def.template.body.columns.map((col) =>
    col.value.includes("{mh_ft}") ? col.heading.replace("(FT)", `(${symbol})`) : col.heading,
  );
  return { ...form, grid: { ...form.grid, headings } };
}

export const EXTERIOR_PHOTOMETRICS_SUMMARY_TEMPLATE: FormTemplate = {
  name: "Exterior site photometrics summary",
  title: "EXTERIOR SITE PHOTOMETRICS & DARK-SKY SUMMARY",
  header: { columns: 1, fields: [] },
  body: {
    layout: "rows",
    columns: [
      { heading: "CALCULATION ZONE", value: "{zone}", align: "left" },
      { heading: "AREA (SF)", value: "{area_sf}", align: "right" },
      { heading: "CALC AVG (FC)", value: "{calc_avg}", align: "right" },
      { heading: "CALC MIN (FC)", value: "{calc_min}", align: "right" },
      { heading: "CALC MAX (FC)", value: "{calc_max}", align: "right" },
      { heading: "MAX:MIN", value: "{max_min}", align: "center" },
      { heading: "TARGET / LIMIT", value: "{target}", align: "center" },
      { heading: "STATUS", value: "{status}", align: "center" },
    ],
  },
  notes: [
    { mark: "1", text: "Computed live via IES LM-63 Type C point-by-point with 3D building shadow occlusion." },
    { mark: "2", text: "IES RP-8 / RP-20 Basic Parking (>=1.0 avg, >=0.2 min, <=15:1) & IDA/IES MLO Spill (<=0.50 fc)." },
  ],
};

export function evaluateExteriorPhotometricsSummarySchedule(
  model: ModelState,
  def: FormScheduleDefinition,
): EvaluatedForm {
  const result = evaluateExteriorSitePhotometrics(model, { gridSpacingFt: 6 });
  const rows = result.zones.map((z) => {
    const sampled = z.gridPoints.length > 0;
    const map: Readonly<Record<string, string>> = {
      zone: z.name,
      area_sf: Math.round(z.areaSqFt).toLocaleString(),
      calc_avg: !sampled ? "—" : z.avgFc.toFixed(2),
      calc_min: !sampled ? "—" : z.minFc.toFixed(2),
      calc_max: !sampled ? "—" : z.maxFc.toFixed(2),
      max_min: sampled && Number.isFinite(z.maxMinRatio) ? `${z.maxMinRatio.toFixed(1)}:1` : "—",
      target: `>=${z.targetAvgFc.toFixed(1)} / >=${z.targetMinFc.toFixed(1)} fc`,
      status: !sampled ? "NOT CHECKED" : z.pass ? "PASS" : "FAIL",
    };
    return {
      ids: [z.zoneId],
      value: (path: string) => map[path] ?? "",
    };
  });
  const hasPerimeter = result.propertyLinePoints.length > 0;
  rows.push({
    ids: [],
    value: (path: string) => {
      const spillMap: Readonly<Record<string, string>> = {
        zone: `Property-Line Spill (${result.propertyLinePoints.length} pts)`,
        area_sf: "Perimeter",
        calc_avg: !hasPerimeter ? "—" : result.avgSpillFc.toFixed(2),
        calc_min: hasPerimeter ? "0.00" : "—",
        calc_max: !hasPerimeter ? "—" : result.maxSpillFc.toFixed(2),
        max_min: !hasPerimeter ? "—" : `${result.spillViolations} viol.`,
        target: `<= ${result.maxPropertyLineFc.toFixed(2)} fc`,
        status: !hasPerimeter ? "NOT CHECKED" : result.passSpillLight ? "PASS" : "FAIL",
      };
      return spillMap[path] ?? "";
    },
  });
  rows.push({
    ids: result.luminaires.flatMap((l) => l.elementIds),
    value: (path: string) => {
      const totMap: Readonly<Record<string, string>> = {
        zone: `Total Exterior Connected Load (${result.totalExteriorLuminaires} fixt.)`,
        area_sf: Math.round(result.totalAreaSqFt).toLocaleString(),
        calc_avg: result.gridPoints.length === 0 ? "—" : result.overallAvgFc.toFixed(2),
        calc_min: "—",
        calc_max: `${result.totalExteriorWatts.toFixed(0)} W`,
        max_min: result.totalAreaSqFt > 0 ? `${(result.totalExteriorWatts / result.totalAreaSqFt).toFixed(3)} W/SF` : "—",
        target: "Full-Cutoff",
        status: result.status === "not_checked" ? "NOT CHECKED" : result.pass ? "PASS" : "CHECK",
      };
      return totMap[path] ?? "";
    },
  });
  return listForm(model, def, rows);
}

const PHOTOMETRICS_SOURCE: ScheduleSource = {
  kind: "classes",
  classes: ["mep.lighting_fixture", "arch.room"],
  includeSubclasses: true,
};

export const PHOTOMETRIC_FORM_ROWS: readonly FormScheduleDef[] = [
  {
    kind: "photometric_summary",
    evaluate: evaluatePhotometricSummarySchedule,
    label: "Photometric summary schedule",
    template: PHOTOMETRIC_SUMMARY_TEMPLATE,
    source: PHOTOMETRICS_SOURCE,
    order: 56,
  },
  {
    kind: "egress_lighting_compliance",
    evaluate: evaluateEgressComplianceSchedule,
    label: "Emergency / egress lighting compliance schedule",
    template: EGRESS_LIGHTING_COMPLIANCE_TEMPLATE,
    source: PHOTOMETRICS_SOURCE,
    order: 57,
  },
  {
    kind: "exterior_luminaire_schedule",
    evaluate: evaluateExteriorLuminaireSchedule,
    label: "Exterior site luminaire schedule",
    template: EXTERIOR_LUMINAIRE_SCHEDULE_TEMPLATE,
    source: PHOTOMETRICS_SOURCE,
    order: 58,
  },
  {
    kind: "exterior_photometrics_summary",
    evaluate: evaluateExteriorPhotometricsSummarySchedule,
    label: "Exterior site photometrics summary",
    template: EXTERIOR_PHOTOMETRICS_SUMMARY_TEMPLATE,
    source: PHOTOMETRICS_SOURCE,
    order: 59,
  },
];
