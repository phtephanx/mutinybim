import { defineCalc, type CalcOutput } from "@permitzip/bim-pack/runtime";
import { z } from "zod";
import {
  ALLOWABLE_BEARING_BASIS,
  ASCE7_BASIC_COMBINATIONS,
  GIVEN_LOAD_BASIS,
  WEIGHT_BASIS,
  LICENSED_REVIEW_NOTICE,
  PHI_BEARING,
  PHI_SHEAR,
  aci,
  bar,
  barSizeSchema,
  concreteMaterialShape,
  developmentLength,
  factoredFromService,
  flexureCapacity,
  fmt,
  kip,
  kipFt,
  minClearSpacing,
  oneWayShearVc,
  passes,
  ratio,
  requiredFlexuralSteel,
  rootFcForShear,
  round,
  sizeEffect,
  slabMinSteelRatio,
  type BarSize,
  type CalcIssue,
  type CalcStep,
  type CalcValue,
  type Check,
} from "./aci-concrete";
import { measure, say } from "./calc-words";

/**
 * `struct.spread_footing`: an isolated, concentrically loaded rectangular
 * spread footing under one rectangular column (cast-in-place or precast
 * concrete, masonry, or a steel column on a base plate), checked to ACI
 * 318-19 Chapter 13 with the Chapter 22 strengths:
 *
 * - service soil pressure from the column load plus the footing's own weight
 *   and the soil over it, against an allowable bearing pressure (an input:
 *   it comes from the geotechnical report, never from this calc);
 * - the factored net soil pressure (footing and soil weight are carried
 *   straight to the soil under them, so they cause no shear or moment);
 * - two-way (punching) shear on the perimeter d/2 from the column, 22.6 with
 *   Table 22.6.5.2 (α_s = 40: a footing's column is always interior);
 * - one-way shear d from the critical face in each direction, 22.5 with
 *   Table 22.5.5.1 row (c) (no shear reinforcement);
 * - flexure at the critical section of 13.2.7.1 in each direction: the
 *   steel needed against the steel provided, φMn against Mu, the strain in
 *   the bars;
 * - the minimum steel of 8.6.1.1 (through 13.3.3.1 for two-way isolated
 *   footings) on the gross section, each direction, all in the bottom mat;
 *   the bar spacing limits of 8.7.2.2 and 25.2.1; the central band of
 *   13.3.3.3 for a rectangular footing; the 6 in. above the bottom bars of
 *   13.3.1.2;
 * - straight development of the bottom bars past the critical section
 *   (13.2.8.1 through 25.4.2);
 * - bearing of the column on the footing, 22.8.3.2.
 *
 * Not checked (said in the issues): moment or eccentric load (soil pressure
 * is taken as uniform), uplift, the top mat, dowels and the column-to-footing
 * connection (16.3), hooks, and seismic detailing.
 */

export const SPREAD_FOOTING_CALC_ID = "struct.spread_footing";
export const SPREAD_FOOTING_CALC_VERSION = "1.0.0";

const barsSchema = z.object({ size: barSizeSchema, count: z.number().int().min(2).max(200) }).strict();

export const spreadFootingInputSchema = z
  .object({
    /** A name for the steps ("F16"). */
    mark: z.string().trim().min(1).max(80).optional(),
    /** Plan size along x and along y, and the total thickness. */
    width_x_ft: z.number().finite().positive().max(100),
    width_y_ft: z.number().finite().positive().max(100),
    thickness_in: z.number().finite().min(8).max(240),
    /** The column (or pedestal) section in plan, along x and along y. */
    column_x_in: z.number().finite().positive().max(240),
    column_y_in: z.number().finite().positive().max(240),
    /** Where 13.2.7.1 puts the critical section: concrete at the face, masonry halfway to the centre, steel halfway to the base plate edge. */
    column_type: z.enum(["concrete", "masonry", "steel_base_plate"]).default("concrete"),
    /** Steel base plate size; needed with column_type steel_base_plate. */
    base_plate_x_in: z.number().finite().positive().max(240).optional(),
    base_plate_y_in: z.number().finite().positive().max(240).optional(),
    /**
     * For a steel column on a base plate: "code" puts the moment and shear
     * sections halfway between the column face and the plate edge (13.2.7.1,
     * 13.2.7.2); "column_face" puts them at the column face, as Tekla
     * Structural Designer's pad base checks do (more conservative). Bearing
     * on the footing stays on the plate either way.
     */
    critical_section: z.enum(["code", "column_face"]).default("code"),
    /** Service (unfactored) column load at the top of the footing. Fixed equipment counts as dead load. */
    dead_kip: z.number().finite().min(0).max(100_000),
    live_kip: z.number().finite().min(0).max(100_000).default(0),
    /** Factored column load; absent, the larger of 1.4D and 1.2D + 1.6L. */
    pu_kip: z.number().finite().positive().max(200_000).optional(),
    /** Allowable soil bearing pressure from the geotechnical report, gross, at the bottom of the footing. */
    allowable_bearing_psf: z.number().finite().positive().max(100_000),
    /** Soil over the top of the footing, and its unit weight. */
    soil_depth_ft: z.number().finite().min(0).max(50).default(0),
    soil_pcf: z.number().finite().min(0).max(200).default(120),
    concrete_pcf: z.number().finite().min(80).max(160).default(150),
    ...concreteMaterialShape,
    /** Clear cover to the bottom bars: 3 in. cast against earth, Table 20.5.1.3.1. */
    cover_in: z.number().finite().min(1.5).max(12).default(3),
    /** Bottom bars running along x (they carry the moment of the x cantilevers), and along y (default: the same as x). */
    bars_x: barsSchema,
    bars_y: barsSchema.optional(),
    /** Which bars sit in the lower layer of the bottom mat. */
    lower_layer: z.enum(["x", "y"]).default("x"),
    /** Apply the size effect factor λs (22.5.5.1.3); 13.2.6.2 permits neglecting it for footings. */
    size_effect: z.boolean().default(false),
    /** Nominal maximum coarse aggregate size, for the minimum clear bar spacing. */
    aggregate_in: z.number().finite().positive().max(3).default(0.75),
    /** The column's own concrete strength, to check bearing on the column side too (concrete or masonry columns). */
    column_fc_psi: z.number().finite().min(2500).max(20_000).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.column_type === "steel_base_plate" && (v.base_plate_x_in === undefined || v.base_plate_y_in === undefined)) {
      ctx.addIssue({ code: "custom", message: "A steel column on a base plate needs base_plate_x_in and base_plate_y_in.", path: ["base_plate_x_in"] });
    }
    if (v.column_x_in >= v.width_x_ft * 12 || v.column_y_in >= v.width_y_ft * 12) ctx.addIssue({ code: "custom", message: "The column must be smaller than the footing in plan.", path: ["column_x_in"] });
  });
export type SpreadFootingInput = z.input<typeof spreadFootingInputSchema>;
type Parsed = z.output<typeof spreadFootingInputSchema>;

export const SPREAD_FOOTING_EXAMPLE: SpreadFootingInput = {
  mark: "F16",
  width_x_ft: 16,
  width_y_ft: 16,
  thickness_in: 36,
  column_x_in: 34,
  column_y_in: 34,
  dead_kip: 600,
  live_kip: 250,
  allowable_bearing_psf: 4000,
  fc_psi: 4000,
  fy_psi: 60000,
  bars_x: { size: "#8", count: 16 },
};

export interface FootingDirection {
  readonly direction: "x" | "y";
  /** Bars along this direction, their effective depth (in) and the width that carries them (in). */
  readonly bars: { readonly size: BarSize; readonly count: number };
  readonly d: number;
  readonly width: number;
  /** Cantilever from the 13.2.7.1 critical section to the footing edge (in). */
  readonly cantilever: number;
  readonly mu: number;
  readonly asRequired: number | null;
  readonly asMin: number;
  readonly asProvided: number;
  readonly phiMn: number;
  readonly epsT: number;
  readonly oneWay: { readonly vu: number; readonly phiVc: number; readonly rhoW: number };
  readonly spacing: number;
  readonly maxSpacing: number;
  readonly clearSpacing: number;
  readonly minClear: number;
  readonly ld: number;
  readonly ldAvailable: number;
}

export interface SpreadFootingResult {
  readonly mark: string;
  readonly area: number;
  readonly selfWeight: number;
  readonly soilWeight: number;
  readonly serviceLoad: number;
  readonly bearingPressurePsf: number;
  readonly pu: number;
  readonly puBasis: string;
  readonly quPsi: number;
  readonly dAverage: number;
  readonly lambdaS: number;
  readonly twoWay: { readonly b1: number; readonly b2: number; readonly bo: number; readonly vu: number; readonly vcPsi: number; readonly governs: "(a)" | "(b)" | "(c)"; readonly phiVc: number; readonly beta: number; readonly outside: boolean };
  readonly x: FootingDirection;
  readonly y: FootingDirection;
  readonly band: { readonly gammaS: number; readonly shortBars: "x" | "y"; readonly inBand: number } | null;
  readonly bearing: { readonly a1: number; readonly root: number; readonly phiBn: number; readonly phiBnColumn: number | null };
  readonly checks: readonly Check[];
  readonly passes: boolean;
}

/** Where 13.2.7.1 (moment) and 13.2.7.2 (shear) put the critical sections, as an equivalent column size. */
function criticalSizes(i: Parsed): { readonly momentX: number; readonly momentY: number; readonly shearX: number; readonly shearY: number; readonly bearingX: number; readonly bearingY: number } {
  if (i.column_type === "steel_base_plate") {
    const px = i.base_plate_x_in ?? i.column_x_in;
    const py = i.base_plate_y_in ?? i.column_y_in;
    const mx = i.critical_section === "column_face" ? i.column_x_in : (i.column_x_in + px) / 2;
    const my = i.critical_section === "column_face" ? i.column_y_in : (i.column_y_in + py) / 2;
    return { momentX: mx, momentY: my, shearX: mx, shearY: my, bearingX: px, bearingY: py };
  }
  if (i.column_type === "masonry") return { momentX: i.column_x_in / 2, momentY: i.column_y_in / 2, shearX: i.column_x_in, shearY: i.column_y_in, bearingX: i.column_x_in, bearingY: i.column_y_in };
  return { momentX: i.column_x_in, momentY: i.column_y_in, shearX: i.column_x_in, shearY: i.column_y_in, bearingX: i.column_x_in, bearingY: i.column_y_in };
}

/** The whole check on parsed inputs. Pure, in inches, pounds and psi inside. */
export function spreadFooting(i: Parsed): SpreadFootingResult {
  const bx = i.width_x_ft * 12;
  const by = i.width_y_ft * 12;
  const h = i.thickness_in;
  const area = bx * by;
  const fc = i.fc_psi;
  const fy = i.fy_psi;
  const crit = criticalSizes(i);

  // Service bearing (gross).
  const selfWeight = (area * h * i.concrete_pcf) / 1728;
  const soilWeight = ((area - i.column_x_in * i.column_y_in) * i.soil_depth_ft * 12 * i.soil_pcf) / 1728;
  const serviceLoad = (i.dead_kip + i.live_kip) * 1000 + selfWeight + soilWeight;
  const bearingPressurePsf = (serviceLoad / area) * 144;

  // Factored net soil pressure.
  const factored = factoredFromService(i.dead_kip, i.live_kip);
  const pu = (i.pu_kip ?? factored.value) * 1000;
  const puBasis = i.pu_kip !== undefined ? "given" : factored.governs;
  const qu = pu / area;

  // Effective depths of the two layers of the bottom mat.
  const barsX = i.bars_x;
  const barsY = i.bars_y ?? i.bars_x;
  const lower = i.lower_layer === "x" ? barsX : barsY;
  const upper = i.lower_layer === "x" ? barsY : barsX;
  const dLower = h - i.cover_in - bar(lower.size).db / 2;
  const dUpper = h - i.cover_in - bar(lower.size).db - bar(upper.size).db / 2;
  const dX = i.lower_layer === "x" ? dLower : dUpper;
  const dY = i.lower_layer === "x" ? dUpper : dLower;
  const dAverage = (dLower + dUpper) / 2;
  const lambdaS = i.size_effect ? sizeEffect(dAverage) : 1;

  // Two-way shear at d/2 from the critical shear section.
  const b1 = crit.shearX + dAverage;
  const b2 = crit.shearY + dAverage;
  const outside = b1 >= bx || b2 >= by;
  const bo = 2 * (b1 + b2);
  const beta = Math.max(crit.shearX, crit.shearY) / Math.min(crit.shearX, crit.shearY);
  const root = rootFcForShear(fc);
  const coefficients = { "(a)": 4, "(b)": 2 + 4 / beta, "(c)": 2 + (40 * dAverage) / bo } as const;
  const governs = (Object.keys(coefficients) as ("(a)" | "(b)" | "(c)")[]).reduce((best, k) => (coefficients[k] < coefficients[best] ? k : best), "(a)");
  const vcPsi = coefficients[governs] * lambdaS * i.lambda * root;
  const vu2 = outside ? 0 : qu * (area - b1 * b2);
  const phiVc2 = PHI_SHEAR * vcPsi * bo * dAverage;

  const direction = (dir: "x" | "y"): FootingDirection => {
    const along = dir === "x" ? bx : by;
    const across = dir === "x" ? by : bx;
    const bars = dir === "x" ? barsX : barsY;
    const d = dir === "x" ? dX : dY;
    const { db, area: ab } = bar(bars.size);
    const cantilever = (along - (dir === "x" ? crit.momentX : crit.momentY)) / 2;
    const shearArm = (along - (dir === "x" ? crit.shearX : crit.shearY)) / 2 - d;
    const mu = (qu * across * cantilever * cantilever) / 2;
    const asProvided = bars.count * ab;
    const asRequired = requiredFlexuralSteel(mu, across, d, fc, fy);
    const asMin = slabMinSteelRatio(fy) * across * h;
    const flex = flexureCapacity(asProvided, across, d, fc, fy);
    const vu = shearArm > 0 ? qu * across * shearArm : 0;
    const vc = oneWayShearVc(across, d, asProvided, fc, i.lambda, i.size_effect ? sizeEffect(d) : 1);
    const spacing = (across - 2 * i.cover_in - db) / (bars.count - 1);
    const dev = developmentLength(bars.size, fy, fc, i.lambda, i.cover_in + db / 2, spacing);
    return {
      direction: dir,
      bars,
      d,
      width: across,
      cantilever,
      mu,
      asRequired,
      asMin,
      asProvided,
      phiMn: flex.phiMn,
      epsT: flex.epsT,
      oneWay: { vu, phiVc: PHI_SHEAR * vc.vc, rhoW: vc.rhoW },
      spacing,
      maxSpacing: Math.min(2 * h, 18),
      clearSpacing: spacing - db,
      minClear: minClearSpacing(db, i.aggregate_in),
      ld: dev.ld,
      ldAvailable: cantilever - i.cover_in,
    };
  };
  const x = direction("x");
  const y = direction("y");

  // 13.3.3.3: in a rectangular footing, γs of the short-direction bars go in a band one short side wide.
  const longSide = Math.max(bx, by);
  const shortSide = Math.min(bx, by);
  const rectangular = longSide / shortSide > 1 + 1e-6;
  const shortBars: "x" | "y" = bx <= by ? "x" : "y";
  const gammaS = 2 / (longSide / shortSide + 1);
  const band = rectangular ? { gammaS, shortBars, inBand: Math.ceil(gammaS * (shortBars === "x" ? barsX : barsY).count - 1e-9) } : null;

  // 22.8.3.2: bearing on the footing, with √(A2/A1) ≤ 2 over the largest similar concentric area inside a 1:2 frustum.
  const a1 = crit.bearingX * crit.bearingY;
  const scale = Math.min(bx / crit.bearingX, by / crit.bearingY, (crit.bearingX + 4 * h) / crit.bearingX, (crit.bearingY + 4 * h) / crit.bearingY);
  const rootA = Math.min(Math.max(scale, 1), 2);
  const phiBn = PHI_BEARING * 0.85 * fc * a1 * rootA;
  const phiBnColumn = i.column_fc_psi !== undefined && i.column_type !== "steel_base_plate" ? PHI_BEARING * 0.85 * i.column_fc_psi * a1 : null;

  const dirChecks = (r: FootingDirection): Check[] => {
    const need = Math.max(r.asRequired ?? Infinity, r.asMin);
    return [
      { key: `one_way_shear_${r.direction}`, label: `One-way shear, ${r.direction} direction`, utilisation: r.oneWay.vu / r.oneWay.phiVc, cite: [aci("22.5.5.1", "Vc of a member without shear reinforcement, row (c)"), aci("13.2.7.2", "critical section d from the face")], ...say((w) => w`Vu ${measure(r.oneWay.vu / 1000, "kip", 1)} kip vs φVc ${measure(r.oneWay.phiVc / 1000, "kip", 1)} kip`) },
      { key: `flexure_${r.direction}`, label: `Flexure, ${r.direction} direction`, utilisation: r.phiMn > 0 ? r.mu / r.phiMn : Infinity, cite: [aci("13.2.7.1", "moment at the critical section"), aci("22.2", "flexural strength")], ...say((w) => w`Mu ${measure(r.mu / 12000, "kip·ft", 1)} kip·ft vs φMn ${measure(r.phiMn / 12000, "kip·ft", 1)} kip·ft`) },
      { key: `steel_${r.direction}`, label: `Bottom steel, ${r.direction} direction`, utilisation: need / r.asProvided, cite: [aci("13.3.3.1", "two-way isolated footing designed to 8.6.1.1"), aci("8.6.1.1", "minimum steel on the gross section")], ...say((w) => w`As needed ${measure(need, "in²")} in² (strength ${r.asRequired === null ? "—" : measure(r.asRequired, "in²")}, minimum ${measure(r.asMin, "in²")}) vs ${measure(r.asProvided, "in²")} in² provided (${r.bars.count} ${r.bars.size})`) },
      { key: `spacing_${r.direction}`, label: `Bar spacing, ${r.direction} direction`, utilisation: Math.max(r.spacing / r.maxSpacing, r.minClear / r.clearSpacing), cite: [aci("8.7.2.2", "maximum spacing the lesser of 2h and 18 in."), aci("25.2.1", "minimum clear spacing")], ...say((w) => w`${measure(r.spacing, "in", 1)} in. on centre (at most ${measure(r.maxSpacing, "in", 1)}), ${measure(r.clearSpacing, "in", 2)} in. clear (at least ${measure(r.minClear, "in", 2)})`) },
      { key: `development_${r.direction}`, label: `Bar development, ${r.direction} direction`, utilisation: r.ld / r.ldAvailable, cite: [aci("13.2.8.1", "development past the critical section"), aci("25.4.2.4", "straight tension development, Ktr = 0")], ...say((w) => w`ld ${measure(r.ld, "in", 1)} in. vs ${measure(r.ldAvailable, "in", 1)} in. available`) },
    ];
  };
  const checks: Check[] = [
    { key: "bearing", label: "Soil bearing (service)", utilisation: bearingPressurePsf / i.allowable_bearing_psf, cite: [aci("13.3.1.1", "base area from unfactored loads and the allowable bearing pressure")], ...say((w) => w`q ${measure(bearingPressurePsf, "psf", 0)} psf vs ${measure(i.allowable_bearing_psf, "psf", 0)} psf allowable`) },
    { key: "two_way_shear", label: "Two-way (punching) shear", utilisation: vu2 / phiVc2, cite: [aci("22.6.5.2", "vc the least of (a), (b), (c), αs = 40"), aci("22.6.4.1", "critical perimeter d/2 from the column")], ...say((w) => w`Vu ${measure(vu2 / 1000, "kip", 1)} kip vs φVc ${measure(phiVc2 / 1000, "kip", 1)} kip`) },
    ...dirChecks(x),
    ...dirChecks(y),
    { key: "min_depth", label: "Depth above the bottom bars", utilisation: 6 / Math.min(dX, dY), cite: [aci("13.3.1.2", "at least 6 in. above the bottom reinforcement")], ...say((w) => w`${measure(Math.min(dX, dY), "in", 2)} in. vs ${measure(6, "in", 0)} in.`) },
    { key: "column_bearing", label: "Column bearing on the footing", utilisation: pu / Math.min(phiBn, phiBnColumn ?? Infinity), cite: [aci("22.8.3.2", "bearing strength, √(A2/A1) at most 2"), aci("21.2.1", "φ = 0.65 for bearing")], ...say((w) => w`Pu ${measure(pu / 1000, "kip", 1)} kip vs φBn ${measure(Math.min(phiBn, phiBnColumn ?? Infinity) / 1000, "kip", 1)} kip`) },
  ];
  return {
    mark: i.mark ?? "Footing",
    area,
    selfWeight,
    soilWeight,
    serviceLoad,
    bearingPressurePsf,
    pu,
    puBasis,
    quPsi: qu,
    dAverage,
    lambdaS,
    twoWay: { b1, b2, bo, vu: vu2, vcPsi, governs, phiVc: phiVc2, beta, outside },
    x,
    y,
    band,
    bearing: { a1, root: rootA, phiBn, phiBnColumn },
    checks,
    passes: checks.every(passes),
  };
}

type Output = CalcOutput<SpreadFootingResult>;

/** The calc point form: values with units and citations, steps in words, issues. */
export function runSpreadFooting(i: Parsed): Output {
  const r = spreadFooting(i);
  const cite = (k: string) => r.checks.find((c) => c.key === k)?.cite ?? [];
  const v = (key: string, label: string, value: CalcValue["value"], unit: CalcValue["unit"], c: CalcValue["cite"] = []): CalcValue => ({ key, label, value, unit, cite: c });
  const loadCite = i.pu_kip === undefined ? [ASCE7_BASIC_COMBINATIONS] : [GIVEN_LOAD_BASIS];
  const coverCite = [aci("20.5.1.3.1", "3 in. cover for concrete cast against earth")];
  const values: CalcValue[] = [
    v("area", "Footing area", round(r.area / 144, 2), "ft2", cite("bearing")),
    v("self_weight", "Footing self-weight", kip(r.selfWeight), "kip", [WEIGHT_BASIS]),
    v("soil_weight", "Soil over the footing", kip(r.soilWeight), "kip", [WEIGHT_BASIS]),
    v("service_load", "Service load on the soil", kip(r.serviceLoad), "kip", cite("bearing")),
    v("bearing_pressure", "Service soil pressure", round(r.bearingPressurePsf, 0), "psf", cite("bearing")),
    v("allowable_bearing", "Allowable soil pressure", i.allowable_bearing_psf, "psf", [ALLOWABLE_BEARING_BASIS]),
    v("pu", "Factored column load", kip(r.pu, 1), "kip", loadCite),
    v("qu", "Factored net soil pressure", round(r.quPsi * 144, 0), "psf", [aci("13.2.6.1", "factored loads and the soil reaction they cause"), ...loadCite]),
    v("d_x", "Effective depth, x bars", round(r.x.d, 2), "in", coverCite),
    v("d_y", "Effective depth, y bars", round(r.y.d, 2), "in", coverCite),
    v("vu_two_way", "Two-way shear demand", kip(r.twoWay.vu, 1), "kip", cite("two_way_shear")),
    v("phi_vc_two_way", "Two-way shear strength φVc", kip(r.twoWay.phiVc, 1), "kip", cite("two_way_shear")),
    v("bo", "Critical perimeter bo", round(r.twoWay.bo, 1), "in", cite("two_way_shear")),
  ];
  for (const d of [r.x, r.y]) {
    const s = d.direction;
    values.push(
      v(`vu_one_way_${s}`, `One-way shear demand, ${s}`, kip(d.oneWay.vu, 1), "kip", cite(`one_way_shear_${s}`)),
      v(`phi_vc_one_way_${s}`, `One-way shear strength φVc, ${s}`, kip(d.oneWay.phiVc, 1), "kip", cite(`one_way_shear_${s}`)),
      v(`mu_${s}`, `Factored moment at the critical section, ${s}`, kipFt(d.mu), "kip.ft", cite(`flexure_${s}`)),
      v(`phi_mn_${s}`, `Flexural strength φMn, ${s}`, kipFt(d.phiMn), "kip.ft", cite(`flexure_${s}`)),
      v(`as_required_${s}`, `Steel for strength, ${s}`, d.asRequired === null ? null : round(d.asRequired, 2), "in2", cite(`flexure_${s}`)),
      v(`as_min_${s}`, `Minimum steel, ${s}`, round(d.asMin, 2), "in2", cite(`steel_${s}`)),
      v(`as_provided_${s}`, `Steel provided, ${s}`, round(d.asProvided, 2), "in2", cite(`steel_${s}`)),
      v(`spacing_${s}`, `Bar spacing, ${s}`, round(d.spacing, 2), "in", cite(`spacing_${s}`)),
      v(`ld_${s}`, `Development length, ${s}`, round(d.ld, 1), "in", cite(`development_${s}`)),
      v(`ld_available_${s}`, `Length available to develop, ${s}`, round(d.ldAvailable, 1), "in", cite(`development_${s}`)),
    );
  }
  values.push(v("phi_bn", "Bearing strength on the footing φBn", kip(r.bearing.phiBn, 1), "kip", cite("column_bearing")));
  for (const c of r.checks) values.push(v(`utilisation_${c.key}`, `${c.label}: demand ÷ capacity`, ratio(c.utilisation), "1", c.cite));
  const worst = r.checks.reduce((a, b) => (b.utilisation > a.utilisation ? b : a));
  const allCites = [...new Map(r.checks.flatMap((c) => c.cite).map((c) => [c.text, c] as const)).values()];
  values.push(v("governing", "Governing check", worst.label, null, worst.cite), v("max_utilisation", "Largest demand ÷ capacity", ratio(worst.utilisation), "1", worst.cite), v("passes", "Every check passes", r.passes, null, allCites));

  const sx = r.x;
  const sy = r.y;
  const steps: CalcStep[] = [
    { label: "Service soil pressure", detail: `q = (D + L + footing ${fmt(kip(r.selfWeight), 1)} kip + soil ${fmt(kip(r.soilWeight), 1)} kip) / ${fmt(r.area / 144, 1)} ft² = ${fmt(r.bearingPressurePsf, 0)} psf against ${fmt(i.allowable_bearing_psf, 0)} psf allowable (gross)`, cite: cite("bearing") },
    { label: "Factored load", detail: i.pu_kip !== undefined ? `Pu = ${fmt(i.pu_kip, 1)} kip as given` : `Pu = max(1.4D, 1.2D + 1.6L) = ${fmt(r.pu / 1000, 1)} kip (${r.puBasis} governs)`, cite: loadCite },
    { label: "Factored net soil pressure", detail: `qu = Pu / A = ${fmt(r.quPsi * 144, 0)} psf. The footing and soil weigh down on the soil directly under them, so they add no shear or moment.`, cite: [aci("13.2.6.1", "factored loads and the soil reaction they cause")] },
    { label: "Effective depths", detail: `${i.lower_layer} bars in the lower layer: d_x = ${fmt(sx.d, 2)} in., d_y = ${fmt(sy.d, 2)} in., average ${fmt(r.dAverage, 2)} in. (${fmt(i.cover_in, 1)} in. clear cover)`, cite: coverCite },
    {
      label: "Two-way shear",
      detail: r.twoWay.outside
        ? "The perimeter d/2 from the column falls outside the footing: no punching shear section exists."
        : `bo = 2(${fmt(r.twoWay.b1, 1)} + ${fmt(r.twoWay.b2, 1)}) = ${fmt(r.twoWay.bo, 1)} in.; Vu = qu(A − b1·b2) = ${fmt(r.twoWay.vu / 1000, 1)} kip; vc = least of 4, 2 + 4/β (β = ${fmt(r.twoWay.beta, 2)}), 2 + αs·d/bo (αs = 40), times λs·λ·√f'c; row ${r.twoWay.governs} governs, vc = ${fmt(r.twoWay.vcPsi, 1)} psi (λs = ${fmt(r.lambdaS, 3)}); φVc = 0.75·vc·bo·d = ${fmt(r.twoWay.phiVc / 1000, 1)} kip`,
      cite: [...cite("two_way_shear"), aci("13.2.6.2", "size effect may be neglected for isolated footings")],
    },
    ...[sx, sy].flatMap((d): CalcStep[] => [
      { label: `One-way shear, ${d.direction}`, detail: `At d from the face: Vu = qu × ${fmt(d.width, 0)} in. × ${fmt(Math.max(0, d.oneWay.vu / (r.quPsi * d.width)), 2)} in. = ${fmt(d.oneWay.vu / 1000, 1)} kip; ρw = ${fmt(d.oneWay.rhoW, 5)}; Vc = 8·λs·λ·ρw^(1/3)·√f'c·bw·d; φVc = ${fmt(d.oneWay.phiVc / 1000, 1)} kip`, cite: cite(`one_way_shear_${d.direction}`) },
      { label: `Flexure, ${d.direction}`, detail: `Cantilever ${fmt(d.cantilever, 2)} in. from the critical section: Mu = qu·b·ℓ²/2 = ${fmt(d.mu / 12000, 1)} kip·ft; As for strength ${d.asRequired === null ? "— (section too shallow)" : `${fmt(d.asRequired)} in²`}, minimum 0.0018·b·h = ${fmt(d.asMin)} in², provided ${d.bars.count} ${d.bars.size} = ${fmt(d.asProvided)} in²; φMn = ${fmt(d.phiMn / 12000, 1)} kip·ft with εt = ${fmt(d.epsT, 4)}`, cite: [...cite(`flexure_${d.direction}`), ...cite(`steel_${d.direction}`)] },
      { label: `Spacing and development, ${d.direction}`, detail: `${fmt(d.spacing, 2)} in. on centre (limit ${fmt(d.maxSpacing, 1)} in.), ${fmt(d.clearSpacing, 2)} in. clear; ld = ${fmt(d.ld, 1)} in. straight against ${fmt(d.ldAvailable, 1)} in. from the critical section to the bar end`, cite: [...cite(`spacing_${d.direction}`), ...cite(`development_${d.direction}`)] },
    ]),
    { label: "Column bearing", detail: `A1 = ${fmt(r.bearing.a1, 0)} in², √(A2/A1) = ${fmt(r.bearing.root, 2)} (at most 2); φBn = 0.65 × 0.85·f'c·A1·√(A2/A1) = ${fmt(r.bearing.phiBn / 1000, 1)} kip${r.bearing.phiBnColumn !== null ? `; column side φ·0.85·f'c,col·A1 = ${fmt(r.bearing.phiBnColumn / 1000, 1)} kip` : ""}`, cite: cite("column_bearing") },
  ];

  const issues: CalcIssue[] = [{ severity: "info", message: LICENSED_REVIEW_NOTICE, cite: [] }];
  for (const c of r.checks) if (!passes(c)) issues.push({ severity: "error", message: `${r.mark}: ${c.label} fails, ${c.words} (${Math.round(c.utilisation * 100)}%)`, cite: c.cite });
  for (const d of [sx, sy]) {
    if (d.asRequired === null) issues.push({ severity: "error", message: `${r.mark}: the footing is too thin to carry the ${d.direction}-direction moment with bottom bars alone. Make it thicker.`, cite: cite(`flexure_${d.direction}`) });
    if (d.epsT < 0.004) issues.push({ severity: "warning", message: `${r.mark}: the ${d.direction} bars reach a net tensile strain of only ${fmt(d.epsT, 4)} (slabs and footings need 0.004). Make the footing thicker.`, cite: [aci("8.3.3.1", "εt at least 0.004")] });
  }
  if (r.band) {
    const count = (r.band.shortBars === "x" ? sx : sy).bars.count;
    issues.push({
      severity: "warning",
      message: `${r.mark} is rectangular: place at least ${r.band.inBand} of the ${count} short-direction (${r.band.shortBars}) bars inside the central band one short side wide (γs = ${fmt(r.band.gammaS, 3)}); spread the rest outside it. Spacing here assumes even spacing.`,
      cite: [aci("13.3.3.3", "short-direction band reinforcement")],
    });
  }
  issues.push({
    severity: "info",
    message: "Not checked: moment or eccentric load (soil pressure is taken as uniform), uplift, the top mat, column dowels and the column-to-footing connection (16.3), hooked bars, and seismic detailing. Loads combine only dead and live; other load combinations are not applied.",
    cite: [],
  });
  return { values, steps, issues, detail: r };
}

export const SPREAD_FOOTING_CALC = defineCalc({
  id: SPREAD_FOOTING_CALC_ID,
  version: SPREAD_FOOTING_CALC_VERSION,
  domain: "struct",
  title: "Spread footing (ACI 318-19)",
  summary:
    "An isolated concentric rectangular footing under a concrete, masonry or base-plated steel column, to ACI 318-19: service soil pressure (with footing and soil weight) against the allowable, factored net pressure, two-way and one-way shear, flexure at the critical section with required and minimum steel, bar spacing, development length and column bearing; pass or fail per check.",
  codeFamily: null,
  needsModel: false,
  input: spreadFootingInputSchema,
  example: SPREAD_FOOTING_EXAMPLE,
  run: (input) => runSpreadFooting(input),
});
