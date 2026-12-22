import { to } from "@permitzip/bim-units";
import type { BimElement, FieldProvider, FieldWriter } from "@permitzip/bim-kernel";
import { CIVIL_CLASS, STRUCTURE_CLASSES } from "./ids";
import { solveStormHydraulics, type HglPipeRow, type PipeCapacityRow, type StormHydraulicsResult } from "./hec22";
import { solveStormNetwork, type StormNetworkResult, type StormPipeResult } from "./network";
import { decodeGradingRecord, gradingSurfaceStats } from "./surfaces";
import { decodeFeatureLineRecord, resolveFeatureLinePoints } from "./feature-lines";
import { UTILITY_CLASS, UTILITY_STRUCTURE_CLASSES } from "./utility-catalog";
import { analyzeSiteUtilities, type SiteUtilityAnalysis, type SiteUtilityPipeSummary, type SiteUtilityStructureSummary } from "./utility-checks";
import { SITE_LAYOUT_CLASS, SITE_LAYOUT_PARAM } from "./site-layout";
import { evaluateSiteStatistics, zoneOutlineOf } from "./site-zoning";
import { outlineAreaMm2, type UnitSystem, type Zone } from "@permitzip/bim-kernel";
import { plantSizeText } from "./units-text";

/**
 * Derived fields for Civil schedules and the Inspector (`FIELD_PROVIDER_POINT`).
 * Parameter-backed fields (rim, invert, inlet capacity, catchment surface, C,
 * design intensity, min slope, Manning's n) come from `CIVIL_PARAMETER_SETS`;
 * this provider adds the live solved network totals, pipe slopes/capacities,
 * catchment runoff, and TIN grading surface stats.
 */

type Field = NonNullable<FieldProvider["fields"]>[number];
type Elements = Readonly<Record<string, BimElement>>;

const locked = (reason: string): FieldWriter => ({ kind: "none", reason });
const finite = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

const READS_STORM = { elementKinds: ["part", "run_segment", "zone", "mep_system"] } as const;

interface StormIndex {
  readonly solved: StormNetworkResult;
  readonly hydraulics: StormHydraulicsResult;
  readonly structureName: ReadonlyMap<string, string>;
  readonly structureDepthMm: ReadonlyMap<string, number>;
  readonly pipeBySegment: ReadonlyMap<string, StormPipeResult>;
  readonly capBySegment: ReadonlyMap<string, PipeCapacityRow>;
  readonly hglBySegment: ReadonlyMap<string, HglPipeRow>;
  readonly catchmentById: ReadonlyMap<string, StormNetworkResult["site"]["catchments"][number]>;
}

const stormCache = new WeakMap<Elements, StormIndex>();

const UTILITY_PIPE_CLASSES: readonly string[] = [
  UTILITY_CLASS.waterPipe,
  UTILITY_CLASS.fireWaterPipe,
  UTILITY_CLASS.sanitaryPipe,
  UTILITY_CLASS.dryUtilityConduit,
];
const READS_UTILITIES = { elementKinds: ["part", "run_segment", "mep_system"] } as const;

interface UtilityIndex {
  readonly analysis: SiteUtilityAnalysis;
  readonly pipeById: ReadonlyMap<string, SiteUtilityPipeSummary>;
  readonly structureById: ReadonlyMap<string, SiteUtilityStructureSummary>;
}

const utilityCache = new WeakMap<Elements, UtilityIndex>();

function utilityIndexOf(elements: Elements): UtilityIndex {
  const hit = utilityCache.get(elements);
  if (hit) return hit;
  const analysis = analyzeSiteUtilities({ elements } as Parameters<typeof analyzeSiteUtilities>[0]);
  const pipeById = new Map(analysis.pipes.map((p) => [p.segmentId, p] as const));
  const structureById = new Map(analysis.structures.map((s) => [s.elementId, s] as const));
  const idx: UtilityIndex = { analysis, pipeById, structureById };
  utilityCache.set(elements, idx);
  return idx;
}

const UTILITY_SERVICE_LABELS: Readonly<Record<string, string>> = {
  "civil.water": "Potable Water",
  "civil.fire_water": "Fire Protection",
  "civil.sanitary": "Sanitary Sewer",
  "civil.storm": "Storm Drain",
  "civil.gas_site": "Site Gas",
  "civil.electric_site": "Site Electric",
  "civil.telecom": "Site Telecom",
};

const UTILITY_STRUCTURE_LABELS: Readonly<Record<string, string>> = {
  [UTILITY_CLASS.fireHydrant]: "Fire Hydrant",
  [UTILITY_CLASS.gateValve]: "Gate Valve & Box",
  [UTILITY_CLASS.piv]: "Post Indicator Valve (PIV)",
  [UTILITY_CLASS.fdc]: "Fire Dept. Connection (FDC)",
  [UTILITY_CLASS.tappingSleeve]: "Tapping Sleeve & Valve",
  [UTILITY_CLASS.waterMeterVault]: "Water Meter Vault",
  [UTILITY_CLASS.sanitaryManhole]: "Sanitary Manhole",
  [UTILITY_CLASS.sanitaryCleanout]: "Sanitary Cleanout",
  [UTILITY_CLASS.greaseInterceptor]: "Grease Interceptor",
  [UTILITY_CLASS.thrustBlock]: "Thrust Block",
  [UTILITY_CLASS.roofLeaderTieIn]: "Roof Leader Tie-In",
};

const UTILITY_MATERIAL_LABELS: Readonly<Record<string, string>> = {
  "civil.dip": "DIP CL 52",
  "civil.pvc_c900": "PVC C900",
  "civil.pvc_sdr26": "PVC SDR-26",
  "civil.pvc_sdr35": "PVC SDR-35",
  "civil.hdpe": "HDPE",
  "civil.pex_a": "PEX-A",
  "civil.rcp": "RCP CL III",
};

function stormIndexOf(elements: Elements): StormIndex {
  const hit = stormCache.get(elements);
  if (hit) return hit;
  const solved = solveStormNetwork(elements);
  const hydraulics = solveStormHydraulics(elements);
  const structureName = new Map<string, string>();
  const structureDepthMm = new Map<string, number>();
  for (const s of solved.site.structures) {
    structureName.set(s.id, s.name);
    if (s.rim !== null && s.invert !== null) {
      structureDepthMm.set(s.id, to(s.rim, "mm") - to(s.invert, "mm"));
    }
  }
  const pipeBySegment = new Map<string, StormPipeResult>();
  for (const p of solved.pipes) {
    pipeBySegment.set(p.id, p);
    const segId = solved.runs.segmentOf.get(p.id);
    if (segId) pipeBySegment.set(segId, p);
  }
  const capBySegment = new Map<string, PipeCapacityRow>();
  for (const row of hydraulics.pipeCapacity) {
    capBySegment.set(row.pipeId, row);
    const segId = solved.runs.segmentOf.get(row.pipeId);
    if (segId) capBySegment.set(segId, row);
  }
  const hglBySegment = new Map<string, HglPipeRow>();
  for (const row of hydraulics.hgl) {
    hglBySegment.set(row.pipeId, row);
    const segId = solved.runs.segmentOf.get(row.pipeId);
    if (segId) hglBySegment.set(segId, row);
  }
  const catchmentById = new Map(solved.site.catchments.map((c) => [c.id, c] as const));
  const idx: StormIndex = { solved, hydraulics, structureName, structureDepthMm, pipeBySegment, capBySegment, hglBySegment, catchmentById };
  stormCache.set(elements, idx);
  return idx;
}

function pipeDiameterMm(el: BimElement): number | null {
  if (el.kind !== "run_segment") return null;
  if (el.size.shape === "pipe") return el.size.nominalMm;
  if (el.size.shape === "round") return el.size.diameter;
  return null;
}

function pipeStatus(p: StormPipeResult): string {
  const slope = p.gravity?.slope;
  if (slope !== null && slope !== undefined && slope <= 0) return "Backfall";
  if (p.gravity?.status === "too_flat") return "Flat";
  if (p.flow !== null && p.capacity !== null && p.flow > p.capacity) return "Surcharged";
  return "OK";
}

const derivedQuantity = (
  path: string,
  label: string,
  classes: readonly string[],
  kind: NonNullable<Field["kind"]>,
  unit: NonNullable<Field["unit"]>,
  group: string,
  read: (el: BimElement, els: Elements) => number | null,
  deps?: Field["deps"],
): Field => ({
  path,
  label,
  classes,
  valueType: "quantity",
  kind,
  unit,
  writer: locked("Computed by the civil add-on."),
  group,
  ...(deps ? { deps } : {}),
  read: (el, ctx) => finite(read(el, ctx.elements)),
});

const derivedText = (
  path: string,
  label: string,
  classes: readonly string[],
  group: string,
  read: (el: BimElement, els: Elements, units: UnitSystem) => string | null,
  deps?: Field["deps"],
): Field => ({
  path,
  label,
  classes,
  valueType: "text",
  writer: locked("Computed by the civil add-on."),
  group,
  ...(deps ? { deps } : {}),
  read: (el, ctx) => read(el, ctx.elements, ctx.unitSystem ?? "imperial"),
});

function structureTypeLabel(el: BimElement): string | null {
  if (el.kind !== "part") return null;
  if (el.classId === CIVIL_CLASS.stormInlet) return "Storm Inlet";
  if (el.classId === CIVIL_CLASS.manhole) return "Manhole";
  if (el.classId === CIVIL_CLASS.outfall) return "Outfall";
  return null;
}

export const CIVIL_FIELD_PROVIDER: FieldProvider = {
  id: "civil.site",
  fields: [
    // Storm structure derived fields
    derivedText("civil.structure_type", "Structure type", STRUCTURE_CLASSES, "Identity", (el) => structureTypeLabel(el)),
    derivedQuantity("civil.structure_depth", "Structure depth", STRUCTURE_CLASSES, "length", "mm", "Drainage", (el, els) => stormIndexOf(els).structureDepthMm.get(el.id) ?? null, READS_STORM),
    derivedQuantity("civil.surface_runoff", "Surface runoff", STRUCTURE_CLASSES, "flow_liquid", "cfs", "Drainage", (el, els) => {
      const q = stormIndexOf(els).solved.surfaceRunoff.get(el.id);
      return q === undefined ? null : to(q, "cfs");
    }, READS_STORM),
    derivedQuantity("civil.total_runoff", "Total runoff", STRUCTURE_CLASSES, "flow_liquid", "cfs", "Drainage", (el, els) => {
      const q = stormIndexOf(els).solved.totalRunoff.get(el.id);
      return q === undefined ? null : to(q, "cfs");
    }, READS_STORM),
    derivedText("civil.downstream_structure", "Drains to", STRUCTURE_CLASSES, "Drainage", (el, els) => {
      const idx = stormIndexOf(els);
      if (!idx.solved.downstream.has(el.id)) return null;
      const next = idx.solved.downstream.get(el.id);
      if (next === null || next === undefined) return "Outfall";
      return idx.structureName.get(next) ?? next;
    }, READS_STORM),

    // Storm pipe derived fields
    derivedText("civil.pipe_from", "Upstream", [CIVIL_CLASS.stormPipe], "Drainage", (el, els) => {
      const idx = stormIndexOf(els);
      const p = idx.pipeBySegment.get(el.id);
      return p ? (idx.structureName.get(p.from) ?? p.from) : null;
    }, READS_STORM),
    derivedText("civil.pipe_to", "Downstream", [CIVIL_CLASS.stormPipe], "Drainage", (el, els) => {
      const idx = stormIndexOf(els);
      const p = idx.pipeBySegment.get(el.id);
      return p ? (idx.structureName.get(p.to) ?? p.to) : null;
    }, READS_STORM),
    derivedQuantity("civil.pipe_diameter", "Diameter", [CIVIL_CLASS.stormPipe], "length", "mm", "Drainage", (el) => pipeDiameterMm(el)),
    derivedQuantity("civil.pipe_length", "Pipe length", [CIVIL_CLASS.stormPipe], "length", "mm", "Drainage", (el, els) => {
      const p = stormIndexOf(els).pipeBySegment.get(el.id);
      return p ? to(p.length, "mm") : null;
    }, READS_STORM),
    derivedQuantity("civil.pipe_slope", "Slope", [CIVIL_CLASS.stormPipe], "slope", "%", "Drainage", (el, els) => {
      const slope = stormIndexOf(els).pipeBySegment.get(el.id)?.gravity?.slope;
      return slope === null || slope === undefined ? null : slope * 100;
    }, READS_STORM),
    derivedQuantity("civil.pipe_flow", "Design flow", [CIVIL_CLASS.stormPipe], "flow_liquid", "cfs", "Drainage", (el, els) => {
      const q = stormIndexOf(els).pipeBySegment.get(el.id)?.flow;
      return q === null || q === undefined ? null : to(q, "cfs");
    }, READS_STORM),
    derivedQuantity("civil.pipe_capacity", "Full capacity", [CIVIL_CLASS.stormPipe], "flow_liquid", "cfs", "Drainage", (el, els) => {
      const cap = stormIndexOf(els).pipeBySegment.get(el.id)?.capacity;
      return cap === null || cap === undefined ? null : to(cap, "cfs");
    }, READS_STORM),
    derivedText("civil.pipe_status", "Hydraulic status", [CIVIL_CLASS.stormPipe], "Drainage", (el, els) => {
      const p = stormIndexOf(els).pipeBySegment.get(el.id);
      return p ? pipeStatus(p) : null;
    }, READS_STORM),

    // Storm pipe permit computation & HEC-22 HGL/EGL derived fields
    derivedQuantity("civil.pipe_inc_acres", "Incremental area", [CIVIL_CLASS.stormPipe], "area", "acre", "Hydraulics", (el, els) => stormIndexOf(els).capBySegment.get(el.id)?.incAc ?? null, READS_STORM),
    derivedQuantity("civil.pipe_total_acres", "Total area", [CIVIL_CLASS.stormPipe], "area", "acre", "Hydraulics", (el, els) => stormIndexOf(els).capBySegment.get(el.id)?.totalAc ?? null, READS_STORM),
    derivedQuantity("civil.pipe_c", "Runoff C", [CIVIL_CLASS.stormPipe], "ratio", "1", "Hydraulics", (el, els) => stormIndexOf(els).capBySegment.get(el.id)?.c ?? null, READS_STORM),
    // The dimensionless runoff coefficient scales the contributing area. C × A retains the solver’s acres.
    derivedQuantity("civil.pipe_incr_ca", "Incremental CA", [CIVIL_CLASS.stormPipe], "area", "acre", "Hydraulics", (el, els) => stormIndexOf(els).capBySegment.get(el.id)?.incrCa ?? null, READS_STORM),
    derivedQuantity("civil.pipe_accum_ca", "Accumulated CA", [CIVIL_CLASS.stormPipe], "area", "acre", "Hydraulics", (el, els) => stormIndexOf(els).capBySegment.get(el.id)?.accumCa ?? null, READS_STORM),
    derivedQuantity("civil.pipe_inlet_time", "Inlet Tc", [CIVIL_CLASS.stormPipe], "time", "min", "Hydraulics", (el, els) => stormIndexOf(els).capBySegment.get(el.id)?.inletTimeMin ?? null, READS_STORM),
    derivedQuantity("civil.pipe_intensity", "Rainfall intensity", [CIVIL_CLASS.stormPipe], "rainfall_intensity", "in/h", "Hydraulics", (el, els) => stormIndexOf(els).capBySegment.get(el.id)?.intensityInPerHr ?? null, READS_STORM),
    derivedQuantity("civil.pipe_incr_q", "Incremental Q", [CIVIL_CLASS.stormPipe], "flow_liquid", "cfs", "Hydraulics", (el, els) => stormIndexOf(els).capBySegment.get(el.id)?.incrQ ?? null, READS_STORM),
    derivedQuantity("civil.pipe_accum_q", "Accumulated Q", [CIVIL_CLASS.stormPipe], "flow_liquid", "cfs", "Hydraulics", (el, els) => stormIndexOf(els).capBySegment.get(el.id)?.accumQ ?? null, READS_STORM),
    derivedQuantity("civil.pipe_inv_upper", "Invert upper", [CIVIL_CLASS.stormPipe], "length", "ft", "Hydraulics", (el, els) => stormIndexOf(els).capBySegment.get(el.id)?.invUpperFt ?? null, READS_STORM),
    derivedQuantity("civil.pipe_inv_lower", "Invert lower", [CIVIL_CLASS.stormPipe], "length", "ft", "Hydraulics", (el, els) => stormIndexOf(els).capBySegment.get(el.id)?.invLowerFt ?? null, READS_STORM),
    derivedQuantity("civil.pipe_velocity", "Velocity", [CIVIL_CLASS.stormPipe], "velocity", "ft/s", "Hydraulics", (el, els) => stormIndexOf(els).capBySegment.get(el.id)?.velFps ?? null, READS_STORM),
    derivedQuantity("civil.pipe_travel_time", "Pipe travel time", [CIVIL_CLASS.stormPipe], "time", "min", "Hydraulics", (el, els) => stormIndexOf(els).capBySegment.get(el.id)?.pipeTimeMin ?? null, READS_STORM),

    derivedQuantity("civil.hgl_dc", "Critical depth dc", [CIVIL_CLASS.stormPipe], "length", "ft", "Hydraulics", (el, els) => stormIndexOf(els).hglBySegment.get(el.id)?.dcFt ?? null, READS_STORM),
    derivedQuantity("civil.hgl_vel_head", "Velocity head", [CIVIL_CLASS.stormPipe], "length", "ft", "Hydraulics", (el, els) => stormIndexOf(els).hglBySegment.get(el.id)?.velHeadFt ?? null, READS_STORM),
    derivedQuantity("civil.hgl_egl_out", "EGL out", [CIVIL_CLASS.stormPipe], "length", "ft", "Hydraulics", (el, els) => stormIndexOf(els).hglBySegment.get(el.id)?.eglOutFt ?? null, READS_STORM),
    derivedQuantity("civil.hgl_out", "HGL out", [CIVIL_CLASS.stormPipe], "length", "ft", "Hydraulics", (el, els) => stormIndexOf(els).hglBySegment.get(el.id)?.hglOutFt ?? null, READS_STORM),
    derivedQuantity("civil.hgl_sf", "Friction slope Sf", [CIVIL_CLASS.stormPipe], "slope", "ft/ft", "Hydraulics", (el, els) => stormIndexOf(els).hglBySegment.get(el.id)?.sfFtPerFt ?? null, READS_STORM),
    derivedQuantity("civil.hgl_pipe_loss", "Pipe friction loss", [CIVIL_CLASS.stormPipe], "length", "ft", "Hydraulics", (el, els) => stormIndexOf(els).hglBySegment.get(el.id)?.pipeLossFt ?? null, READS_STORM),
    derivedQuantity("civil.hgl_egl_in", "EGL in", [CIVIL_CLASS.stormPipe], "length", "ft", "Hydraulics", (el, els) => stormIndexOf(els).hglBySegment.get(el.id)?.eglInFt ?? null, READS_STORM),
    derivedQuantity("civil.hgl_in", "HGL in", [CIVIL_CLASS.stormPipe], "length", "ft", "Hydraulics", (el, els) => stormIndexOf(els).hglBySegment.get(el.id)?.hglInFt ?? null, READS_STORM),
    derivedQuantity("civil.hgl_ea", "Structure loss Ea", [CIVIL_CLASS.stormPipe], "length", "ft", "Hydraulics", (el, els) => stormIndexOf(els).hglBySegment.get(el.id)?.eaFt ?? null, READS_STORM),
    derivedQuantity("civil.hgl_egl_adj", "Adjusted EGL", [CIVIL_CLASS.stormPipe], "length", "ft", "Hydraulics", (el, els) => stormIndexOf(els).hglBySegment.get(el.id)?.eglAdjFt ?? null, READS_STORM),
    derivedQuantity("civil.hgl_us_toc", "U/S TOC", [CIVIL_CLASS.stormPipe], "length", "ft", "Hydraulics", (el, els) => stormIndexOf(els).hglBySegment.get(el.id)?.usTocFt ?? null, READS_STORM),
    derivedQuantity("civil.hgl_surface_elev", "Surface elev.", [CIVIL_CLASS.stormPipe], "length", "ft", "Hydraulics", (el, els) => stormIndexOf(els).hglBySegment.get(el.id)?.surfaceElevFt ?? null, READS_STORM),
    derivedQuantity("civil.hgl_freeboard", "Freeboard", [CIVIL_CLASS.stormPipe], "length", "ft", "Hydraulics", (el, els) => stormIndexOf(els).hglBySegment.get(el.id)?.freeboardFt ?? null, READS_STORM),

    // Catchment derived fields
    derivedText("civil.catchment_name", "Catchment", [CIVIL_CLASS.catchment], "Identity", (el) => (el.kind === "zone" ? el.name : null)),
    derivedQuantity("civil.catchment_area", "Catchment area", [CIVIL_CLASS.catchment], "area", "m2", "Drainage", (el, els) => {
      const c = stormIndexOf(els).catchmentById.get(el.id);
      return c ? to(c.area, "m2") : null;
    }, READS_STORM),
    derivedQuantity("civil.effective_c", "Effective C", [CIVIL_CLASS.catchment], "ratio", "1", "Drainage", (el, els) => stormIndexOf(els).catchmentById.get(el.id)?.c ?? null, READS_STORM),
    derivedText("civil.drains_to", "Drains to", [CIVIL_CLASS.catchment], "Drainage", (el, els) => {
      const idx = stormIndexOf(els);
      const target = idx.catchmentById.get(el.id)?.drainsTo;
      return target ? (idx.structureName.get(target) ?? target) : null;
    }, READS_STORM),
    derivedQuantity("civil.catchment_runoff", "Peak runoff", [CIVIL_CLASS.catchment], "flow_liquid", "cfs", "Drainage", (el, els) => {
      const q = stormIndexOf(els).solved.catchmentRunoff.get(el.id);
      return q === undefined ? null : to(q, "cfs");
    }, READS_STORM),

    // Grading surface derived fields
    derivedText("civil.surface_name", "Surface", [CIVIL_CLASS.gradingSurface], "Identity", (el) => {
      const d = decodeGradingRecord(el);
      return d.ok ? d.surface.name : null;
    }),
    derivedText("civil.surface_role", "Role", [CIVIL_CLASS.gradingSurface], "Grading", (el) => {
      const d = decodeGradingRecord(el);
      return d.ok ? d.surface.role : null;
    }),
    derivedText("civil.surface_unit", "Source unit", [CIVIL_CLASS.gradingSurface], "Grading", (el) => {
      const d = decodeGradingRecord(el);
      return d.ok ? d.surface.sourceLinearUnit : null;
    }),
    derivedQuantity("civil.surface_vertices", "Vertices", [CIVIL_CLASS.gradingSurface], "dimensionless", "1", "Grading", (el) => {
      const d = decodeGradingRecord(el);
      return d.ok ? d.surface.points.length : null;
    }),
    derivedQuantity("civil.surface_faces", "Triangles", [CIVIL_CLASS.gradingSurface], "dimensionless", "1", "Grading", (el) => {
      const d = decodeGradingRecord(el);
      return d.ok ? d.surface.faces.length : null;
    }),
    derivedQuantity("civil.surface_area", "Plan area", [CIVIL_CLASS.gradingSurface], "area", "m2", "Grading", (el) => {
      const d = decodeGradingRecord(el);
      return d.ok ? (gradingSurfaceStats(d.surface)?.planAreaM2 ?? null) : null;
    }),
    derivedQuantity("civil.surface_min_elevation", "Min elevation", [CIVIL_CLASS.gradingSurface], "length", "mm", "Grading", (el) => {
      const d = decodeGradingRecord(el);
      return d.ok ? (gradingSurfaceStats(d.surface)?.minElevationMm ?? null) : null;
    }),
    derivedQuantity("civil.surface_max_elevation", "Max elevation", [CIVIL_CLASS.gradingSurface], "length", "mm", "Grading", (el) => {
      const d = decodeGradingRecord(el);
      return d.ok ? (gradingSurfaceStats(d.surface)?.maxElevationMm ?? null) : null;
    }),

    // Feature line derived fields
    derivedText("civil.feature_line_name", "Feature line", [CIVIL_CLASS.featureLine], "Identity", (el) => {
      const d = decodeFeatureLineRecord(el);
      return d.ok ? d.featureLine.name : null;
    }),
    derivedText("civil.feature_line_role", "Role", [CIVIL_CLASS.featureLine], "Grading", (el) => {
      const d = decodeFeatureLineRecord(el);
      return d.ok ? d.featureLine.role : null;
    }),
    derivedQuantity("civil.feature_line_vertices", "Vertices", [CIVIL_CLASS.featureLine], "dimensionless", "1", "Grading", (el) => {
      const d = decodeFeatureLineRecord(el);
      return d.ok ? d.featureLine.vertices.length : null;
    }),
    derivedQuantity("civil.feature_line_length", "Length", [CIVIL_CLASS.featureLine], "length", "mm", "Grading", (el, els) => {
      const d = decodeFeatureLineRecord(el);
      if (!d.ok) return null;
      const pts = resolveFeatureLinePoints(d.featureLine, els);
      let len = 0;
      for (let i = 1; i < pts.length; i++) {
        len += Math.hypot(pts[i]!.xMm - pts[i - 1]!.xMm, pts[i]!.yMm - pts[i - 1]!.yMm);
      }
      if (d.featureLine.closed && pts.length >= 3) {
        len += Math.hypot(pts[0]!.xMm - pts[pts.length - 1]!.xMm, pts[0]!.yMm - pts[pts.length - 1]!.yMm);
      }
      return len;
    }),

    // Site utility pipe & structure derived fields (#317)
    derivedText("civil.utility_service", "Utility service", UTILITY_PIPE_CLASSES, "Utilities", (el, els) => {
      const p = utilityIndexOf(els).pipeById.get(el.id);
      return p ? (UTILITY_SERVICE_LABELS[p.serviceKind] ?? p.serviceKind) : null;
    }, READS_UTILITIES),
    derivedText("civil.utility_material", "Pipe material", UTILITY_PIPE_CLASSES, "Utilities", (el, els) => {
      const p = utilityIndexOf(els).pipeById.get(el.id);
      if (!p) return null;
      return p.materialId ? (UTILITY_MATERIAL_LABELS[p.materialId] ?? p.materialId) : (el.kind === "run_segment" && el.size.shape === "pipe" ? el.size.material.toUpperCase() : "Pipe");
    }, READS_UTILITIES),
    derivedQuantity("civil.utility_diameter", "Nominal size", UTILITY_PIPE_CLASSES, "length", "in", "Utilities", (el, els) => utilityIndexOf(els).pipeById.get(el.id)?.diameterIn ?? null, READS_UTILITIES),
    derivedQuantity("civil.utility_length", "Pipe length", UTILITY_PIPE_CLASSES, "length", "ft", "Utilities", (el, els) => utilityIndexOf(els).pipeById.get(el.id)?.lengthFt ?? null, READS_UTILITIES),
    derivedQuantity("civil.utility_slope", "Slope", UTILITY_PIPE_CLASSES, "slope", "%", "Utilities", (el, els) => utilityIndexOf(els).pipeById.get(el.id)?.slopePct ?? null, READS_UTILITIES),
    derivedQuantity("civil.utility_min_cover", "Min cover", UTILITY_PIPE_CLASSES, "length", "ft", "Utilities", (el, els) => utilityIndexOf(els).pipeById.get(el.id)?.minCoverFt ?? null, READS_UTILITIES),
    derivedQuantity("civil.utility_max_trench", "Max trench depth", UTILITY_PIPE_CLASSES, "length", "ft", "Utilities", (el, els) => utilityIndexOf(els).pipeById.get(el.id)?.maxTrenchDepthFt ?? null, READS_UTILITIES),
    derivedText("civil.utility_cover_status", "Cover status", UTILITY_PIPE_CLASSES, "Utilities", (el, els) => {
      const p = utilityIndexOf(els).pipeById.get(el.id);
      if (!p || p.minCoverFt === null) return "No Surface";
      if (p.meetsMinCover === null) return "Partial Surface";
      return p.meetsMinCover ? "OK" : `Shallow (<${p.minRequiredCoverFt.toFixed(1)} ft)`;
    }, READS_UTILITIES),
    derivedText("civil.utility_structure_type", "Appurtenance type", UTILITY_STRUCTURE_CLASSES, "Identity", (el) => {
      if (el.kind !== "part" || !el.classId) return null;
      return UTILITY_STRUCTURE_LABELS[el.classId] ?? null;
    }),
    derivedQuantity("civil.utility_surface_elev", "Grade elevation", UTILITY_STRUCTURE_CLASSES, "length", "ft", "Utilities", (el, els) => utilityIndexOf(els).structureById.get(el.id)?.surfaceElevationFt ?? null, READS_UTILITIES),

    // Site layout, easement, parking & landscaping derived fields (#318)
    derivedText("civil.zone_name", "Site zone name", [SITE_LAYOUT_CLASS.easement, SITE_LAYOUT_CLASS.parkingBay, SITE_LAYOUT_CLASS.parcel, SITE_LAYOUT_CLASS.landscapeBed], "Identity", (el) =>
      el.kind === "zone" ? el.name : null,
    ),
    derivedQuantity("civil.easement_area", "Easement area", [SITE_LAYOUT_CLASS.easement], "area", "mm2", "Site Layout", (el) => {
      if (el.kind !== "zone") return null;
      const out = zoneOutlineOf(el as Zone);
      return out ? outlineAreaMm2(out) : null;
    }),
    derivedText("civil.easement_status", "Conflict status", [SITE_LAYOUT_CLASS.easement], "Site Layout", (el, els) => {
      if (el.kind !== "zone") return null;
      const stats = evaluateSiteStatistics({ elements: els });
      const row = stats.easements.find((e) => e.id === el.id);
      if (!row) return "Clear";
      return row.buildingConflictIds.length === 0 ? "CLEAR" : `CONFLICT (${row.buildingConflictIds.length})`;
    }, { elementKinds: ["zone", "slab", "room", "space", "level"] }),
    derivedQuantity("civil.parking_bay_area", "Bay area", [SITE_LAYOUT_CLASS.parkingBay], "area", "mm2", "Site Layout", (el) => {
      if (el.kind !== "zone") return null;
      const out = zoneOutlineOf(el as Zone);
      return out ? outlineAreaMm2(out) : null;
    }),
    derivedText("civil.plant_size_label", "Install size", [SITE_LAYOUT_CLASS.plant], "Landscaping", (el, _els, units) => {
      if (el.kind !== "part") return null;
      const num = (key: string) => {
        const v = el.values?.[key];
        return typeof v === "number" && Number.isFinite(v) ? v : null;
      };
      const cont = el.values?.[SITE_LAYOUT_PARAM.plantContainer];
      return plantSizeText(num(SITE_LAYOUT_PARAM.plantCaliperIn), num(SITE_LAYOUT_PARAM.plantHeightFt), typeof cont === "string" && cont.trim() ? cont : "B&B", units);
    }),
  ],
};
