import { bar, type BarSize } from "./aci-concrete";
import { nutBearingArea, rodStressArea, WATER_PCF, type PadMethodId, type RodRow } from "./pad-assembly-basis";
import type { ColumnShape, PadNorm, PadSet } from "./pad-assembly-input";
import { spreadFooting, spreadFootingInputSchema, type SpreadFootingResult } from "./spread-footing";
import { measure, say, type Measure, type Words } from "./calc-words";

/**
 * The checks of one trial geometry: soil and stability per service set; the
 * footing's concrete checks for the governing strength set; the base plate,
 * welds, shear transfer and anchor rods per strength set; the detailing and
 * erection minimums that hold even with no tension. Pure; inches, pounds
 * and psi (psf for soil) inside.
 */

export type Quantity = "force" | "moment" | "soil_pressure" | "stress" | "length" | "ratio";
export type CheckGroup = "soil" | "stability" | "footing" | "plate" | "weld" | "shear_transfer" | "anchors" | "detailing" | "erection";

export interface PadCheck {
  readonly key: string;
  readonly group: CheckGroup;
  readonly label: string;
  /** The reaction set the check is for (null: geometry only). */
  readonly set: string | null;
  readonly demand: number;
  readonly capacity: number;
  readonly quantity: Quantity;
  /** demand ÷ capacity, or the check's own ratio (≤ 1 passes). */
  readonly utilisation: number;
  readonly methods: readonly PadMethodId[];
  /** The equation with its numbers, for the report, in US units. */
  readonly words: string;
  /** The same equation in SI units, for a metric model's sheet. */
  readonly wordsMetric: string;
}

/** A check as the evaluation writes it: its wording for either unit system. */
type PadCheckDraft = Omit<PadCheck, "words" | "wordsMetric"> & { readonly words: (w: Words, metric: boolean) => string };

/** A check passes at a demand/capacity ratio of 1.0001 or less: the 0.01 % absorbs unit conversion of table sizes (a 1-5/16 in. hole typed as 33.338 mm), never a design margin. */
export const checkPasses = (c: PadCheck): boolean => Number.isFinite(c.utilisation) && c.utilisation <= 1 + 1e-4;

export interface Bars {
  readonly size: BarSize;
  readonly count: number;
}

/** A trial geometry, in inches. N runs along the column depth d, B along bf. */
export interface PadGeom {
  readonly bx: number;
  readonly by: number;
  readonly h: number;
  readonly barsX: Bars;
  readonly barsY: Bars;
  readonly n: number;
  readonly b: number;
  readonly tp: number;
  readonly rod: RodRow;
  readonly sN: number;
  readonly sB: number;
  readonly weld: number;
}

/** The plate, column and rods in the footing's own x and y. */
export function inFooting(norm: PadNorm, g: PadGeom): { readonly px: number; readonly py: number; readonly cx: number; readonly cy: number; readonly rx: number; readonly ry: number } {
  const d = norm.column.d ?? 0;
  const bf = norm.column.bf ?? 0;
  return norm.column.orientation === 0 ? { px: g.n, py: g.b, cx: d, cy: bf, rx: g.sN, ry: g.sB } : { px: g.b, py: g.n, cx: bf, cy: d, rx: g.sB, ry: g.sN };
}

/** Design-criteria distances, from the input or their defaults. */
export function criteria(norm: PadNorm, rod: RodRow): { readonly clearance: number; readonly plateEdge: number; readonly hole: number } {
  const hole = norm.anchors.hole ?? rod.hole;
  return {
    clearance: norm.anchors.clearance ?? Math.max(rod.washer / 2 + 0.5, 1.5),
    plateEdge: norm.plate.edge ?? Math.max(1.5 * rod.da, hole / 2 + 0.75),
    hole,
  };
}

/** Footing and soil weights, surcharges and buoyancy, lb. */
export function weights(norm: PadNorm, g: PadGeom): { readonly area: number; readonly wf: number; readonly ws: number; readonly sd: number; readonly sl: number; readonly buoy: number; readonly soilDepth: number } | null {
  const { gamma, df, groundwater } = norm.soil;
  if (gamma === null || df === null || groundwater === null) return null;
  const { cx, cy } = inFooting(norm, g);
  const area = g.bx * g.by;
  const soilDepth = Math.max(0, df - g.h);
  const wf = (area * g.h * norm.mat.wc) / 1728;
  // Soil over the footing area less the column (Tekla's Af − Ac, with Ac the d × bf envelope); the soil sits on the plate outstand.
  const ws = ((area - cx * cy) * soilDepth * gamma) / 1728;
  const sd = (norm.soil.qDead * area) / 144;
  const sl = (norm.soil.qLive * area) / 144;
  const submerged = groundwater === "none" ? 0 : Math.max(0, df - groundwater.depth);
  const buoy = (WATER_PCF * submerged * area) / 1728;
  return { area, wf, ws, sd, sl, buoy, soilDepth };
}

const shearOf = (s: PadSet) => Math.hypot(s.vx, s.vy);
const lever = (norm: PadNorm, g: PadGeom) => g.h + norm.plate.grout;

export interface Eccentricity {
  readonly ex: number;
  readonly ey: number;
  /** 6eₓ/Bₓ + 6e_y/B_y: at most 1 keeps the whole base in contact. */
  readonly kern: number;
}

function eccentricity(vx: number, vy: number, p: number, arm: number, bx: number, by: number): Eccentricity {
  if (p <= 0) return { ex: 0, ey: 0, kern: vx === 0 && vy === 0 ? 0 : Infinity };
  const ex = (Math.abs(vx) * arm) / p;
  const ey = (Math.abs(vy) * arm) / p;
  return { ex, ey, kern: (6 * ex) / bx + (6 * ey) / by };
}

export interface AnchorCapacities {
  readonly ase: number;
  readonly futa: number;
  readonly phiNsa: number;
  readonly phiVsa: number;
  readonly abrg: number;
  readonly phiNpn: number;
  readonly hefUsed: number;
  readonly phiNcbg: number;
  readonly ncbg: number;
  readonly anc: number;
  readonly anco: number;
  readonly psiEdN: number;
  readonly edgeX: number;
  readonly edgeY: number;
}

const PHI_STEEL_T = 0.75;
const PHI_STEEL_V = 0.65;
const PHI_CONCRETE_B = 0.7;
/** DG1 3rd ed. Eq. 4-30. */
const PHI_FRICTION = 0.65;
const PHI_AISC_ROD = 0.75;

/** AISC 360-22 J3.7 / Table J3.2 rod strengths on the nominal area Ab: Fnt = 0.75Fu; Fnv = 0.450Fu (threads not excluded), × 0.80 over a grout pad as Tekla applies it. */
export function aiscRod(norm: PadNorm, da: number): { readonly ab: number; readonly fnt: number; readonly fnv: number; readonly phiRnt: number; readonly phiRnv: number } {
  const ab = (Math.PI * da * da) / 4;
  const fnt = 0.75 * norm.mat.rodFu;
  const fnv = 0.45 * norm.mat.rodFu * (norm.plate.grout > 0 ? 0.8 : 1);
  return { ab, fnt, fnv, phiRnt: PHI_AISC_ROD * fnt * ab, phiRnv: PHI_AISC_ROD * fnv * ab };
}

/** ACI 318-19 Chapter 17 tension capacities of the 2 × 2 group in this footing. */
export function anchorCapacities(norm: PadNorm, g: PadGeom, hef: number, fc: number): AnchorCapacities {
  const { rx, ry } = inFooting(norm, g);
  const lam = norm.mat.lambda;
  const rootFc = Math.sqrt(Math.min(fc, 10_000));
  const ase = rodStressArea(g.rod);
  const futa = Math.min(norm.mat.rodFu, 1.9 * norm.mat.rodFy, 125_000);
  const edgeX = g.bx / 2 - rx / 2;
  const edgeY = g.by / 2 - ry / 2;
  // 17.6.2.1.2: near three or more edges closer than 1.5hef, a smaller hef'.
  const close = (edgeX < 1.5 * hef ? 2 : 0) + (edgeY < 1.5 * hef ? 2 : 0);
  const influencing = [edgeX, edgeY].filter((c) => c < 1.5 * hef);
  const hefUsed = close >= 3 ? Math.min(hef, Math.max(Math.max(...influencing) / 1.5, Math.max(rx, ry) / 3)) : hef;
  const span = (c: number) => Math.min(c, 1.5 * hefUsed);
  const anco = 9 * hefUsed * hefUsed;
  const anc = Math.min((2 * span(edgeX) + rx) * (2 * span(edgeY) + ry), 4 * anco);
  const cmin = Math.min(edgeX, edgeY);
  const psiEdN = cmin < 1.5 * hefUsed ? 0.7 + (0.3 * cmin) / (1.5 * hefUsed) : 1;
  const psiC = norm.mat.cracked ? 1 : 1.25;
  const nb15 = 24 * lam * rootFc * hefUsed ** 1.5;
  const nb = hefUsed >= 11 ? Math.min(nb15, 16 * lam * rootFc * hefUsed ** (5 / 3)) : nb15;
  const ncbg = (anc / anco) * psiEdN * psiC * nb;
  const abrg = nutBearingArea(g.rod.da);
  const npn = (norm.mat.cracked ? 1 : 1.4) * 8 * abrg * fc;
  const groutFactor = norm.plate.grout > 0 ? 0.8 : 1;
  return {
    ase,
    futa,
    phiNsa: PHI_STEEL_T * ase * futa,
    phiVsa: PHI_STEEL_V * 0.6 * ase * futa * groutFactor,
    abrg,
    phiNpn: PHI_CONCRETE_B * npn,
    hefUsed,
    phiNcbg: PHI_CONCRETE_B * ncbg,
    ncbg,
    anc,
    anco,
    psiEdN,
    edgeX,
    edgeY,
  };
}

/** ACI 318-19 17.7.2 breakout of one row of two anchors pushed toward an edge ca1 away. */
export function shearBreakout(norm: PadNorm, ca1: number, ca2: number, sPerp: number, ha: number, da: number, hef: number, fc: number): { readonly phiVcb: number; readonly c1: number; readonly avc: number; readonly avco: number; readonly psiEd: number; readonly psiH: number; readonly vb: number } {
  const lam = norm.mat.lambda;
  const rootFc = Math.sqrt(Math.min(fc, 10_000));
  const c1 = ca2 < 1.5 * ca1 && ha < 1.5 * ca1 ? Math.min(ca1, Math.max(ca2 / 1.5, ha / 1.5, sPerp / 3)) : ca1;
  const avco = 4.5 * c1 * c1;
  const avc = Math.min((2 * Math.min(1.5 * c1, ca2) + sPerp) * Math.min(1.5 * c1, ha), 2 * avco);
  const psiEd = ca2 < 1.5 * c1 ? 0.7 + (0.3 * ca2) / (1.5 * c1) : 1;
  const psiC = norm.mat.cracked ? 1 : 1.4;
  const psiH = ha < 1.5 * c1 ? Math.sqrt((1.5 * c1) / ha) : 1;
  const le = Math.min(hef, 8 * da);
  const vb = Math.min(7 * (le / da) ** 0.2 * Math.sqrt(da) * lam * rootFc * c1 ** 1.5, 9 * lam * rootFc * c1 ** 1.5);
  return { phiVcb: PHI_CONCRETE_B * (avc / avco) * psiEd * psiC * psiH * vb, c1, avc, avco, psiEd, psiH, vb };
}

/** Minimum fillet weld size by the thinner part joined, AISC 360-22 Table J2.4. */
export function minFilletWeld(thinner: number): number {
  if (thinner <= 0.25) return 0.125;
  if (thinner <= 0.5) return 0.1875;
  if (thinner <= 0.75) return 0.25;
  return 0.3125;
}

/**
 * Fillet length on the column's outline. W: both faces of both flanges and
 * the web. Rectangular HSS: the outside perimeter less its corners, taken at
 * ASTM A500's largest (3t) outside corner radius, the corners themselves not
 * counted.
 */
export const weldLength = (d: number, bf: number, tf: number, tw: number, shape: ColumnShape = "W"): number =>
  shape === "HSS_RECT" ? Math.max(2 * (d + bf) - 24 * tf, 0) : 2 * (2 * bf - tw) + 2 * (d - 2 * tf);

export interface PlateBearing {
  readonly a1: number;
  readonly root: number;
  readonly phiPp: number;
}

export function plateBearing(norm: PadNorm, g: PadGeom, fc: number): PlateBearing {
  const { px, py } = inFooting(norm, g);
  const a1 = g.n * g.b;
  const root = Math.min(Math.max(Math.min(g.bx / px, g.by / py), 1), 2);
  return { a1, root, phiPp: 0.65 * 0.85 * fc * a1 * root };
}

/**
 * DG1 required thickness for a concentric compression Pu. W: m = (N − 0.95d)/2,
 * n = (B − 0.80bf)/2 and the yield-line λn'. Rectangular HSS: 0.95 times the
 * depth and the width; for a tube λn' is not used (DG1 2nd ed. §3.1.3, 3rd ed. §4.3.1), so it is returned as 0.
 */
export function dg1Thickness(n: number, b: number, d: number, bf: number, pu: number, phiPp: number, fy: number, shape: ColumnShape = "W"): { readonly m: number; readonly nn: number; readonly x: number; readonly lambda: number; readonly lambdaN: number; readonly l: number; readonly t: number } {
  const kb = shape === "HSS_RECT" ? 0.95 : 0.8;
  const mm = (n - 0.95 * d) / 2;
  const nn = (b - kb * bf) / 2;
  const x = phiPp > 0 ? ((4 * d * bf) / (d + bf) ** 2) * (pu / phiPp) : Infinity;
  const lambda = x >= 1 ? 1 : Math.min(1, (2 * Math.sqrt(x)) / (1 + Math.sqrt(1 - x)));
  const lambdaN = shape === "W" ? (lambda * Math.sqrt(d * bf)) / 4 : 0;
  const l = Math.max(mm, nn, lambdaN);
  return { m: mm, nn, x, lambda, lambdaN, l, t: pu > 0 ? l * Math.sqrt((2 * pu) / (0.9 * fy * b * n)) : 0 };
}

/**
 * Plate bending from rod tension: the two rods past one flange bend the plate
 * about a straight yield line at the flange face. Effective width: the lesser
 * of DG1 3rd ed.'s 45° spread from each rod to the flange face (2a per rod)
 * and Tekla Structural Designer's limit min(B, bf + N − d).
 */
export function plateTensionRequired(norm: PadNorm, g: PadGeom, tSide: number): { readonly a: number; readonly beff: number; readonly mu: number; readonly tReq: number } {
  const d = norm.column.d ?? 0;
  const bf = norm.column.bf ?? 0;
  const a = Math.max(g.sN / 2 - d / 2, 0);
  // DG1 3rd ed.: 45° from each of the two rods to the flange face (2a each); Tekla's limit min(B, bf + N − d). The lesser governs.
  const beff = Math.min(4 * a, g.b, bf + Math.max(g.n - d, 0));
  const mu = tSide * a;
  const tReq = beff > 0 && tSide > 0 ? Math.sqrt((4 * mu) / (0.9 * norm.mat.plateFy * beff)) : 0;
  return { a, beff, mu, tReq };
}

export interface PadEvaluation {
  readonly checks: readonly PadCheck[];
  readonly unsupported: readonly string[];
  readonly footing: SpreadFootingResult | null;
  readonly governingStrengthSet: string | null;
  readonly puEffective: number;
  readonly anchor: AnchorCapacities | null;
  readonly bearing: PlateBearing | null;
  readonly dg1: ReturnType<typeof dg1Thickness> | null;
  readonly weights: ReturnType<typeof weights>;
  readonly tensionPlateRequired: number;
  readonly weldRequired: number;
  readonly oshaRodTension: number;
}

const fmt = (v: number, p = 2) => (Number.isFinite(v) ? v.toLocaleString("en-US", { minimumFractionDigits: p, maximumFractionDigits: p }) : "∞");
// The wording's measures: a force in kip (from lb), a length in inches, a stress, an area.
const k = (lb: number): Measure => measure(lb / 1000, "kip", 1);
const L = (inches: number, places = 2): Measure => measure(inches, "in", places);

/** Every check of one trial geometry. */
export function evaluatePad(norm: PadNorm, g: PadGeom): PadEvaluation {
  const checks: PadCheck[] = [];
  const unsupported: string[] = [];
  const add = (c: PadCheckDraft) => checks.push({ ...c, ...say(c.words) });
  const { px, py, cx, cy, rx, ry } = inFooting(norm, g);
  const fc = norm.mat.fc;
  const wt = weights(norm, g);
  const arm = lever(norm, g);
  const area = g.bx * g.by;
  const service = norm.sets.filter((s) => s.level === "service");
  const strength = norm.sets.filter((s) => s.level === "strength");
  const supportedSet = (s: PadSet) => s.mx === 0 && s.my === 0 && s.torsion === 0;

  // Soil bearing and stability, service sets.
  if (wt) {
    const resisting = wt.wf + wt.ws + wt.sd - wt.buoy;
    for (const s of service.filter(supportedSet)) {
      const total = s.p - s.t + wt.wf + wt.ws + wt.sd + wt.sl;
      if (s.p > 0 && norm.soil.qa !== null && norm.soil.basis !== null) {
        const e = eccentricity(s.vx, s.vy, total, arm, g.bx, g.by);
        if (e.kern > 1) {
          unsupported.push(`Set "${s.id}": the shear lifts part of the footing off the soil (6eₓ/Bₓ + 6e_y/B_y = ${fmt(e.kern)} > 1); partial contact is outside this calc.`);
        } else {
          const gross = (total / area) * 144 * (1 + e.kern);
          const q = norm.soil.basis === "gross" ? gross : gross - (norm.soil.gamma ?? 0) * ((norm.soil.df ?? 0) / 12);
          add({
            key: `bearing:${s.id}`,
            group: "soil",
            label: `Soil bearing (${norm.soil.basis}), ${s.id}`,
            set: s.id,
            demand: q,
            capacity: norm.soil.qa,
            quantity: "soil_pressure",
            utilisation: q / norm.soil.qa,
            methods: e.kern > 0 ? ["soil_bearing", "bearing_eccentricity"] : ["soil_bearing"],
            words: (w) =>
              w`q_gross = (P ${k(s.p)} + footing ${k(wt.wf)} + soil ${k(wt.ws)} + dead surcharge ${k(wt.sd)} + live surcharge ${k(wt.sl)} kip) / ${measure(area / 144, "ft²", 1)} ft²` +
              (e.kern > 0 ? ` × (1 + ${fmt(e.kern, 3)}) for the shear at the plate` : "") +
              w` = ${measure(gross, "psf", 0)} psf` +
              (norm.soil.basis === "net" ? w`; q_net = q_gross − γs·Df = ${measure(q, "psf", 0)} psf` : "") +
              w` vs ${measure(norm.soil.qa ?? 0, "psf", 0)} psf allowable (${norm.soil.basis})`,
          });
        }
      }
      const v = shearOf(s);
      if (v > 0 && norm.soil.mu !== null) {
        const nNormal = s.p - s.t + resisting;
        const cap = nNormal > 0 ? (norm.soil.mu * nNormal) / norm.soil.fsSliding + (norm.soil.passive ?? 0) : norm.soil.passive ?? 0;
        add({
          key: `sliding:${s.id}`,
          group: "stability",
          label: `Sliding, ${s.id}`,
          set: s.id,
          demand: v,
          capacity: cap,
          quantity: "force",
          utilisation: cap > 0 ? v / cap : Infinity,
          methods: ["stability"],
          words: (w) => w`V ${k(v)} kip vs μ·N/FS = ${fmt(norm.soil.mu ?? 0)} × ${k(Math.max(nNormal, 0))} kip / ${fmt(norm.soil.fsSliding, 2)}${norm.soil.passive !== null ? w` + elected passive ${k(norm.soil.passive)} kip` : " (passive not elected)"} = ${k(cap)} kip; N counts dead weight and dead surcharge only, less buoyancy ${k(wt.buoy)} kip`,
        });
      }
      for (const [dir, vv, width] of [["x", s.vx, g.bx], ["y", s.vy, g.by]] as const) {
        if (vv === 0) continue;
        const mOt = Math.abs(vv) * arm;
        const mR = (s.p - s.t + resisting) * (width / 2);
        add({
          key: `overturning_${dir}:${s.id}`,
          group: "stability",
          label: `Overturning about the ${dir === "x" ? "y" : "x"} axis, ${s.id}`,
          set: s.id,
          demand: mOt * norm.soil.fsOverturning,
          capacity: Math.max(mR, 0),
          quantity: "moment",
          utilisation: mR > 0 ? (mOt * norm.soil.fsOverturning) / mR : Infinity,
          methods: ["stability"],
          words: (w) => w`FS·V·(h + grout) = ${fmt(norm.soil.fsOverturning, 2)} × ${k(Math.abs(vv))} kip × ${L(arm, 1)} in. = ${measure((mOt * norm.soil.fsOverturning) / 12_000, "kip·ft", 1)} kip·ft vs (P + dead weight) × B/2 = ${measure(mR / 12_000, "kip·ft", 1)} kip·ft`,
        });
      }
      if (s.t > 0) {
        add({
          key: `uplift:${s.id}`,
          group: "stability",
          label: `Uplift of the footing, ${s.id}`,
          set: s.id,
          demand: s.t * norm.soil.fsUplift,
          capacity: Math.max(resisting, 0),
          quantity: "force",
          utilisation: resisting > 0 ? (s.t * norm.soil.fsUplift) / resisting : Infinity,
          methods: ["stability"],
          words: (w) => w`FS·T = ${fmt(norm.soil.fsUplift, 2)} × ${k(s.t)} kip = ${k(s.t * norm.soil.fsUplift)} kip vs footing ${k(wt.wf)} + soil above ${k(wt.ws)} + dead surcharge ${k(wt.sd)} − buoyancy ${k(wt.buoy)} = ${k(resisting)} kip (live surcharge and any soil cone not counted)`,
        });
      }
    }
  }

  // Strength sets: the footing's concrete checks at the governing uniform pressure.
  let footing: SpreadFootingResult | null = null;
  let governing: string | null = null;
  let puEff = 0;
  const compStrength = strength.filter((s) => supportedSet(s) && s.p > 0);
  for (const s of compStrength) {
    const e = eccentricity(s.vx, s.vy, s.p, arm, g.bx, g.by);
    if (e.kern > 1) {
      unsupported.push(`Set "${s.id}": the factored shear moves the soil reaction outside the kern (6eₓ/Bₓ + 6e_y/B_y = ${fmt(e.kern)}); partial contact is outside this calc.`);
      continue;
    }
    const eff = s.p * (1 + e.kern);
    if (eff > puEff) {
      puEff = eff;
      governing = s.id;
    }
  }
  if (strength.some((s) => supportedSet(s) && s.t > 0)) unsupported.push("Footing flexure and shear under uplift (top reinforcement) are outside this calc; uplift stability, the anchor rods and the plate are checked.");
  if (fc !== null && norm.mat.fy !== null && governing !== null) {
    const parsed = spreadFootingInputSchema.safeParse({
      mark: norm.designId,
      width_x_ft: g.bx / 12,
      width_y_ft: g.by / 12,
      thickness_in: g.h,
      column_x_in: cx,
      column_y_in: cy,
      column_type: "steel_base_plate",
      base_plate_x_in: px,
      base_plate_y_in: py,
      dead_kip: 0,
      live_kip: 0,
      pu_kip: puEff / 1000,
      allowable_bearing_psf: 1,
      soil_depth_ft: 0,
      fc_psi: fc,
      fy_psi: norm.mat.fy,
      lambda: norm.mat.lambda,
      cover_in: norm.footing.cover,
      bars_x: g.barsX,
      bars_y: g.barsY,
      lower_layer: norm.footing.lowerLayer,
      aggregate_in: norm.mat.aggregate,
      critical_section: norm.code.criticalSection === "column_face" ? "column_face" : "code",
      size_effect: norm.code.sizeEffect,
    });
    if (!parsed.success) {
      unsupported.push(`The footing concrete checks cannot run on this geometry: ${parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`);
    } else {
      footing = spreadFooting(parsed.data);
      const ecc = puEff > (compStrength.find((s) => s.id === governing)?.p ?? 0) + 1e-9;
      for (const c of footing.checks) {
        if (c.key === "bearing") continue;
        add({
          key: `footing.${c.key}`,
          group: "footing",
          label: c.label,
          set: governing,
          demand: c.utilisation,
          capacity: 1,
          quantity: "ratio",
          utilisation: c.utilisation,
          methods: ecc ? ["footing_structural", "uniform_pressure_bound"] : ["footing_structural"],
          words: (_w, metric) => (metric ? c.wordsMetric ?? c.words : c.words),
        });
      }
    }
  }
  if (norm.anchors.hef !== null) {
    const lower = norm.footing.lowerLayer === "x" ? g.barsX : g.barsY;
    const upper = norm.footing.lowerLayer === "x" ? g.barsY : g.barsX;
    const needed = norm.footing.cover + bar(lower.size).db + bar(upper.size).db;
    const hef0 = norm.anchors.hef;
    const avail = g.h - hef0;
    add({ key: "embedment_fit", group: "detailing", label: "Rod heads clear the bottom mat", set: null, demand: needed, capacity: avail, quantity: "length", utilisation: avail > 0 ? needed / avail : Infinity, methods: ["embedment_fit"], words: (w) => w`h − hef = ${L(g.h, 1)} − ${L(hef0, 1)} = ${L(avail)} in. vs cover + two bar diameters = ${L(needed)} in.` });
  }

  // Base plate.
  const { d, bf, tf, tw } = norm.column;
  let bearing: PlateBearing | null = null;
  let dg1: ReturnType<typeof dg1Thickness> | null = null;
  const crit = criteria(norm, g.rod);
  let tensionPlateRequired = 0;
  let weldRequired = 0;
  let oshaRodTension = 0;
  if (d !== null && bf !== null && tf !== null && tw !== null) {
    const puMax = Math.max(0, ...strength.filter(supportedSet).map((s) => s.p));
    if (fc !== null && puMax > 0) {
      const b0 = plateBearing(norm, g, fc);
      bearing = b0;
      add({ key: "plate_bearing", group: "plate", label: "Concrete bearing under the plate", set: strength.find((s) => s.p === puMax)?.id ?? null, demand: puMax, capacity: b0.phiPp, quantity: "force", utilisation: puMax / b0.phiPp, methods: ["aisc_j8_bearing"], words: (w) => w`Pu ${k(puMax)} kip vs φcPp = 0.65 × 0.85·f'c·A1·√(A2/A1) = 0.65 × 0.85 × ${measure(fc, "psi", 0)} psi × ${measure(b0.a1, "in²", 1)} in² × ${fmt(b0.root, 3)} = ${k(b0.phiPp)} kip (√(A2/A1) ≤ 2)` });
      if (norm.mat.plateFy > 0) {
        const d0 = dg1Thickness(g.n, g.b, d, bf, puMax, b0.phiPp, norm.mat.plateFy, norm.column.shape);
        dg1 = d0;
        add({ key: "plate_thickness", group: "plate", label: "Plate thickness for bearing pressure", set: strength.find((s) => s.p === puMax)?.id ?? null, demand: d0.t, capacity: g.tp, quantity: "length", utilisation: d0.t / g.tp, methods: norm.column.shape === "W" ? ["dg1_thickness"] : ["dg1_thickness_hss"], words: (w) => norm.column.shape === "W" ? w`m = ${L(d0.m)}, n = ${L(d0.nn)}, X = ${fmt(d0.x, 3)}, λ = ${fmt(d0.lambda, 3)}, λn' = ${L(d0.lambdaN)} in.; ℓ = ${L(d0.l)} in.; t_req = ℓ·√(2Pu/(0.9·Fy·B·N)) = ${L(d0.t, 3)} in. vs ${L(g.tp, 3)} in.` : w`HSS: m = ${L(d0.m)}, n = ${L(d0.nn)} in. (λn' not used for a tube); ℓ = ${L(d0.l)} in.; t_req = ℓ·√(2Pu/(0.9·Fy·B·N)) = ${L(d0.t, 3)} in. vs ${L(g.tp, 3)} in.` });
      }
    }
    add({ key: "plate_min_thickness", group: "plate", label: "Plate at least the minimum thickness", set: null, demand: norm.plate.tMin, capacity: g.tp, quantity: "length", utilisation: norm.plate.tMin / g.tp, methods: ["plate_fit"], words: (w) => w`${L(g.tp, 3)} in. vs the ${L(norm.plate.tMin, 3)} in. design-criteria minimum` });
    const gapN = g.sN / 2 - d / 2;
    add({ key: "rod_column_clearance", group: "plate", label: norm.column.shape === "W" ? "Rods clear the column flanges" : "Rods clear the column walls", set: null, demand: crit.clearance, capacity: gapN, quantity: "length", utilisation: gapN > 0 ? crit.clearance / gapN : Infinity, methods: ["plate_fit"], words: (w) => w`sN/2 − d/2 = ${L(gapN)} in. vs ${L(crit.clearance)} in. clearance (washer and wrench room; a design criterion)` });
    const edgeN = (g.n - g.sN) / 2;
    const edgeB = (g.b - g.sB) / 2;
    add({ key: "plate_edge_distance", group: "plate", label: "Rod hole to plate edge", set: null, demand: crit.plateEdge, capacity: Math.min(edgeN, edgeB), quantity: "length", utilisation: Math.min(edgeN, edgeB) > 0 ? crit.plateEdge / Math.min(edgeN, edgeB) : Infinity, methods: ["plate_fit"], words: (w) => w`edge along N ${L(edgeN)} in., along B ${L(edgeB)} in. vs ${L(crit.plateEdge)} in.` });
    add({ key: "plate_hole", group: "plate", label: "Hole no larger than the table maximum", set: null, demand: crit.hole, capacity: g.rod.hole, quantity: "length", utilisation: crit.hole / g.rod.hole, methods: ["hole_table"], words: (w, metric) => w`hole ${L(crit.hole, 4)} in. vs ${L(g.rod.hole, 4)} in. for a ${metric ? w`${L(g.rod.da)}` : `${g.rod.label} in.`} rod (plate washer ${L(g.rod.washer, 2)} × ${L(g.rod.washerThickness, 4)} in.)` });

    // Method lists that grow for a tube: its wall and its weld outline.
    const hssWall: PadMethodId[] = norm.column.shape === "W" ? [] : ["hss_wall"];
    const hssOutline: PadMethodId[] = norm.column.shape === "W" ? [] : ["hss_weld_outline"];
    // Welds.
    const thinner = Math.min(tf, g.tp);
    const wMin = minFilletWeld(thinner);
    add({ key: "weld_min_size", group: "weld", label: "Fillet weld at least the Table J2.4 minimum", set: null, demand: wMin, capacity: g.weld, quantity: "length", utilisation: wMin / g.weld, methods: ["aisc_weld_min", ...hssWall], words: (w) => w`${L(g.weld, 4)} in. vs ${L(wMin, 4)} in. for a thinner part of ${L(thinner, 3)} in.` });
    const lw = weldLength(d, bf, tf, tw, norm.column.shape);
    const outline = norm.column.shape === "W" ? "both faces of the flanges and the web" : "the tube's flat faces, corners left out";
    const perIn = 0.75 * 0.6 * norm.mat.fexx * 0.707;
    for (const s of strength.filter(supportedSet)) {
      const f = Math.hypot(shearOf(s), s.t) / lw;
      if (f === 0) continue;
      weldRequired = Math.max(weldRequired, f / perIn);
      add({ key: `weld_strength:${s.id}`, group: "weld", label: `Column-to-plate weld, ${s.id}`, set: s.id, demand: f * lw, capacity: perIn * g.weld * lw, quantity: "force", utilisation: f / (perIn * g.weld), methods: ["aisc_weld_strength", "column_bearing_transfer", ...hssWall, ...hssOutline], words: (w) => w`√(V² + T²) = ${k(f * lw)} kip on ${L(lw, 1)} in. of fillet (${outline}) vs 0.75 × 0.60·FEXX × 0.707 × ${L(g.weld, 4)} in. × L = ${k(perIn * g.weld * lw)} kip; compression bears (finished to bear)` });
    }
    for (const s of strength.filter((x) => supportedSet(x) && x.t > 0)) {
      const req = plateTensionRequired(norm, g, s.t / 2);
      tensionPlateRequired = Math.max(tensionPlateRequired, req.tReq);
      add({ key: `plate_tension:${s.id}`, group: "plate", label: `Plate bending from rod tension, ${s.id}`, set: s.id, demand: req.tReq, capacity: g.tp, quantity: "length", utilisation: req.tReq / g.tp, methods: ["plate_tension_bending"], words: (w) => w`T per side ${k(s.t / 2)} kip at a = ${L(req.a)} in. from the column face on b_eff = ${L(req.beff, 1)} in.: t_req = √(4·T·a/(0.9·Fy·b_eff)) = ${L(req.tReq, 3)} in. vs ${L(g.tp, 3)} in.` });
    }
    // OSHA 1926.755(a)(2): 300 lb 18 in. past the outer face of the column, each way.
    const mStrong = 300 * (18 + d / 2);
    const mWeak = 300 * (18 + bf / 2);
    oshaRodTension = Math.max(mStrong / g.sN, mWeak / g.sB) / 2;
    const reqOsha = plateTensionRequired(norm, g, 2 * oshaRodTension);
    tensionPlateRequired = Math.max(tensionPlateRequired, reqOsha.tReq);
    add({ key: "osha_plate", group: "erection", label: "Plate under the OSHA erection load", set: null, demand: reqOsha.tReq, capacity: g.tp, quantity: "length", utilisation: reqOsha.tReq / g.tp, methods: ["osha_erection", "plate_tension_bending"], words: (w) => w`two rods at ${k(oshaRodTension)} kip each: t_req ${L(reqOsha.tReq, 3)} in. vs ${L(g.tp, 3)} in.` });
  }

  // Anchor rods.
  let anchor: AnchorCapacities | null = null;
  const hef = norm.anchors.hef;
  add({ key: "osha_rod_count", group: "erection", label: "At least four anchor rods", set: null, demand: 4, capacity: norm.anchors.count, quantity: "ratio", utilisation: 4 / norm.anchors.count, methods: ["osha_erection"], words: () => `${norm.anchors.count} rods vs 4 (29 CFR 1926.755(a)(1))` });
  if (fc !== null && hef !== null) {
    anchor = anchorCapacities(norm, g, hef, fc);
    const a = anchor;
    const minSpacing = (norm.anchors.torqued ? 6 : 4) * g.rod.da;
    const minEdge = norm.anchors.torqued ? 6 * g.rod.da : Math.max(norm.footing.cover, 2 * norm.mat.aggregate);
    add({ key: "anchor_spacing", group: "detailing", label: "Rod spacing at least the Table 17.9.2(a) minimum", set: null, demand: minSpacing, capacity: Math.min(rx, ry), quantity: "length", utilisation: minSpacing / Math.min(rx, ry), methods: ["aci17_detailing"], words: (w) => w`${L(Math.min(rx, ry))} in. vs ${norm.anchors.torqued ? "6" : "4"}da = ${L(minSpacing)} in.` });
    add({ key: "anchor_edge", group: "detailing", label: "Rod edge distance at least the Table 17.9.2(a) minimum", set: null, demand: minEdge, capacity: Math.min(a.edgeX, a.edgeY), quantity: "length", utilisation: minEdge / Math.min(a.edgeX, a.edgeY), methods: ["aci17_detailing"], words: (w) => w`${L(Math.min(a.edgeX, a.edgeY))} in. vs ${norm.anchors.torqued ? "6da" : "the greater of cover and 2 × aggregate"} = ${L(minEdge)} in.` });
    if (hef > 25) unsupported.push(`hef ${fmt(hef, 1)} in. is past the 25 in. limit of the cast-in breakout equations.`);
    const osha = Math.min(a.phiNsa, a.phiNpn, a.phiNcbg / 2);
    add({ key: "osha_rods", group: "erection", label: "Rods under the OSHA erection load", set: null, demand: oshaRodTension, capacity: osha, quantity: "force", utilisation: oshaRodTension / osha, methods: ["osha_erection", "aci17_steel_tension", "aci17_pullout", "aci17_breakout_tension"], words: (w) => w`${measure(300, "lb", 0)} lb at ${L(18, 0)} in. past the column face: ${k(oshaRodTension)} kip per rod vs min(φNsa ${k(a.phiNsa)} kip, φNpn ${k(a.phiNpn)} kip, φNcbg/2 ${k(a.phiNcbg / 2)} kip)` });

    for (const s of strength.filter(supportedSet)) {
      const nua = s.t;
      const v = shearOf(s);
      const ratios: { t: number; v: number } = { t: 0, v: 0 };
      if (nua > 0) {
        const per = nua / 4;
        const rs = per / a.phiNsa;
        const rb = nua / a.phiNcbg;
        const rp = per / a.phiNpn;
        ratios.t = Math.max(rs, rb, rp);
        add({ key: `rod_tension:${s.id}`, group: "anchors", label: `Rod steel in tension, ${s.id}`, set: s.id, demand: per, capacity: a.phiNsa, quantity: "force", utilisation: rs, methods: ["aci17_steel_tension", "rod_material", "thread_area"], words: (w) => w`Nua ${k(per)} kip per rod vs φNsa = 0.75 × Ase ${measure(a.ase, "in²", 3)} in² × futa ${measure(a.futa / 1000, "ksi", 1)} ksi = ${k(a.phiNsa)} kip` });
        const j3 = aiscRod(norm, g.rod.da);
        add({ key: `rod_tension_aisc:${s.id}`, group: "anchors", label: `Rod tension, AISC J3, ${s.id}`, set: s.id, demand: per, capacity: j3.phiRnt, quantity: "force", utilisation: per / j3.phiRnt, methods: ["aisc_j3_rod", "rod_material"], words: (w) => w`T ${k(per)} kip per rod vs φRn = 0.75 × 0.75Fu ${measure(norm.mat.rodFu / 1000, "ksi", 1)} ksi × Ab ${measure(j3.ab, "in²", 3)} in² = ${k(j3.phiRnt)} kip` });
        add({ key: `breakout_tension:${s.id}`, group: "anchors", label: `Concrete breakout in tension (group), ${s.id}`, set: s.id, demand: nua, capacity: a.phiNcbg, quantity: "force", utilisation: rb, methods: a.hefUsed < hef ? ["aci17_breakout_tension", "aci17_three_edges"] : ["aci17_breakout_tension"], words: (w) => w`Nua,g ${k(nua)} kip vs φNcbg = 0.70 × (ANc ${measure(a.anc, "in²", 0)} in² / ANco ${measure(a.anco, "in²", 0)} in²) × ψed ${fmt(a.psiEdN, 3)} × ψc ${norm.mat.cracked ? "1.0 (cracked)" : "1.25"} × Nb (hef ${L(a.hefUsed)} in.) = ${k(a.phiNcbg)} kip` });
        add({ key: `pullout:${s.id}`, group: "anchors", label: `Pullout, ${s.id}`, set: s.id, demand: per, capacity: a.phiNpn, quantity: "force", utilisation: rp, methods: ["aci17_pullout", "thread_area"], words: (w) => w`Nua ${k(per)} kip per rod vs φNpn = 0.70 × ψc,P × 8·Abrg ${measure(a.abrg, "in²", 3)} in²·f'c = ${k(a.phiNpn)} kip` });
        for (const [dir, ca1, ca2, sAlong] of [["x", a.edgeX, a.edgeY, ry], ["y", a.edgeY, a.edgeX, rx]] as const) {
          if (ca1 >= 0.4 * hef) continue;
          // 17.6.4.1.1: the corner factor applies to a single anchor; 17.6.4.2: a pair along the edge closer than 6ca1 uses Nsb without it.
          const corner = ca2 < 3 * ca1 ? (1 + Math.min(Math.max(ca2 / ca1, 1), 3)) / 4 : 1;
          const nsb0 = 160 * ca1 * Math.sqrt(a.abrg) * norm.mat.lambda * Math.sqrt(Math.min(fc, 10_000));
          const nsbg = sAlong < 6 * ca1 ? (1 + sAlong / (6 * ca1)) * nsb0 : 2 * nsb0 * corner;
          const rsf = nua / 2 / (PHI_CONCRETE_B * nsbg);
          ratios.t = Math.max(ratios.t, rsf);
          add({ key: `side_face_${dir}:${s.id}`, group: "anchors", label: `Side-face blowout at the ${dir} edge, ${s.id}`, set: s.id, demand: nua / 2, capacity: PHI_CONCRETE_B * nsbg, quantity: "force", utilisation: rsf, methods: ["aci17_side_face", "thread_area"], words: (w) => w`ca1 ${L(ca1)} in. < 0.4hef: two rods ${k(nua / 2)} kip vs φNsbg ${k(PHI_CONCRETE_B * nsbg)} kip` });
        }
      }
      if (v > 0 && norm.anchors.shearTransfer === "friction") {
        const a1 = g.n * g.b;
        const fric = PHI_FRICTION * norm.anchors.plateMu * s.p;
        const limit = 0.75 * Math.min(0.2 * fc, 800) * a1;
        const cap = Math.min(fric, limit);
        add({ key: `shear_friction:${s.id}`, group: "shear_transfer", label: `Shear by friction under the plate, ${s.id}`, set: s.id, demand: v, capacity: cap, quantity: "force", utilisation: cap > 0 ? v / cap : Infinity, methods: ["shear_friction_plate"], words: (w) => w`Vu ${k(v)} kip vs φ·μ·Pu = 0.65 × ${fmt(norm.anchors.plateMu, 2)} × ${k(s.p)} kip = ${k(fric)} kip, not more than 0.75·min(0.2f'c, ${measure(800, "psi", 0)} psi)·A1 = ${k(limit)} kip (the same set's compression; the rods are not counted)` });
      }
      if (v > 0 && norm.anchors.shearTransfer === "anchor_rods") {
        const nEff = norm.anchors.washersWelded ? 4 : 2;
        const per = v / nEff;
        const rsv = per / a.phiVsa;
        add({ key: `rod_shear:${s.id}`, group: "anchors", label: `Rod steel in shear, ${s.id}`, set: s.id, demand: per, capacity: a.phiVsa, quantity: "force", utilisation: rsv, methods: ["aci17_steel_shear", "shear_rods_two", "rod_material", "thread_area"], words: (w) => w`Vu ${k(v)} kip over ${nEff} rods${norm.anchors.washersWelded ? " (plate washers welded)" : " (only two in oversized holes)"} = ${k(per)} kip vs φVsa = 0.65 × 0.6·Ase·futa${norm.plate.grout > 0 ? " × 0.80 (grout pad)" : ""} = ${k(a.phiVsa)} kip` });
        const j3v = aiscRod(norm, g.rod.da);
        add({ key: `rod_shear_aisc:${s.id}`, group: "anchors", label: `Rod shear, AISC J3, ${s.id}`, set: s.id, demand: per, capacity: j3v.phiRnv, quantity: "force", utilisation: per / j3v.phiRnv, methods: ["aisc_j3_rod", "shear_rods_two", "rod_material"], words: (w) => w`V ${k(per)} kip per rod vs φRn = 0.75 × 0.450Fu${norm.plate.grout > 0 ? " × 0.80 (grout pad)" : ""} = ${measure(j3v.fnv / 1000, "ksi", 2)} ksi × Ab ${measure(j3v.ab, "in²", 3)} in² = ${k(j3v.phiRnv)} kip` });
        if (nua > 0) {
          const frv = per / j3v.ab;
          const fntPrime = Math.max(0, Math.min(j3v.fnt, 1.3 * j3v.fnt - (j3v.fnt / (PHI_AISC_ROD * j3v.fnv)) * frv));
          const capT = PHI_AISC_ROD * fntPrime * j3v.ab;
          add({ key: `rod_combined_aisc:${s.id}`, group: "anchors", label: `Rod tension with shear, AISC J3.8, ${s.id}`, set: s.id, demand: nua / 4, capacity: capT, quantity: "force", utilisation: capT > 0 ? nua / 4 / capT : Infinity, methods: ["aisc_j3_rod", "aisc_j3_combined"], words: (w) => w`frv = ${measure(frv / 1000, "ksi", 2)} ksi; F'nt = 1.3Fnt − Fnt·frv/(φFnv) = ${measure(fntPrime / 1000, "ksi", 2)} ksi ≤ Fnt; T ${k(nua / 4)} kip per rod vs φF'nt·Ab = ${k(capT)} kip` });
        }
        let rbr = 0;
        const parts: ((w: Words) => string)[] = [];
        for (const [dir, vv, ca1, ca2, sPerp, sAlong] of [["x", Math.abs(s.vx), a.edgeX, a.edgeY, ry, rx], ["y", Math.abs(s.vy), a.edgeY, a.edgeX, rx, ry]] as const) {
          if (vv === 0) continue;
          const front = shearBreakout(norm, ca1, ca2, sPerp, g.h, g.rod.da, hef, fc);
          let r = (norm.anchors.washersWelded ? vv / 2 : vv) / front.phiVcb;
          parts.push((w) => w`${dir}: front row ${k(norm.anchors.washersWelded ? vv / 2 : vv)} kip vs φVcbg ${k(front.phiVcb)} kip (ca1 ${L(front.c1, 1)} in.)`);
          if (norm.anchors.washersWelded) {
            const back = shearBreakout(norm, ca1 + sAlong, ca2, sPerp, g.h, g.rod.da, hef, fc);
            r = Math.max(r, vv / back.phiVcb);
            parts.push((w) => w`back row ${k(vv)} kip vs ${k(back.phiVcb)} kip`);
          }
          rbr += r;
        }
        add({ key: `breakout_shear:${s.id}`, group: "anchors", label: `Concrete breakout in shear, ${s.id}`, set: s.id, demand: rbr, capacity: 1, quantity: "ratio", utilisation: rbr, methods: ["aci17_breakout_shear"], words: (w) => `${parts.map((part) => part(w)).join("; ")}; the x and y ratios are added (a conservative combination)` });
        const kcp = hef >= 2.5 ? 2 : 1;
        const pry = PHI_CONCRETE_B * kcp * a.ncbg;
        add({ key: `pryout:${s.id}`, group: "anchors", label: `Pryout, ${s.id}`, set: s.id, demand: v, capacity: pry, quantity: "force", utilisation: v / pry, methods: ["aci17_pryout", "aci17_breakout_tension"], words: (w) => w`Vu ${k(v)} kip vs φVcpg = 0.70 × ${kcp} × Ncbg ${k(a.ncbg)} kip = ${k(pry)} kip` });
        ratios.v = Math.max(rsv, rbr, v / pry);
      }
      if (ratios.t > 0 && ratios.v > 0) {
        const util = ratios.t <= 0.2 ? ratios.v : ratios.v <= 0.2 ? ratios.t : (ratios.t + ratios.v) / 1.2;
        add({ key: `interaction:${s.id}`, group: "anchors", label: `Tension and shear interaction, ${s.id}`, set: s.id, demand: ratios.t + ratios.v, capacity: 1.2, quantity: "ratio", utilisation: util, methods: ["aci17_interaction"], words: () => `N ratio ${fmt(ratios.t, 3)}, V ratio ${fmt(ratios.v, 3)}: ${ratios.t <= 0.2 || ratios.v <= 0.2 ? "one ratio ≤ 0.2, the other alone governs" : `sum ${fmt(ratios.t + ratios.v, 3)} vs 1.2`}` });
      }
    }
  }
  return { checks, unsupported, footing, governingStrengthSet: governing, puEffective: puEff, anchor, bearing, dg1, weights: wt, tensionPlateRequired, weldRequired, oshaRodTension };
}
