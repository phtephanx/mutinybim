import { canonicalBytes, sha384Digest } from "@permitzip/bim-kernel";
import { defineCalc, type CalcOutput } from "@permitzip/bim-pack/runtime";
import { LICENSED_REVIEW_NOTICE, bar, type BarSize, type CalcIssue, type CalcStep, type CalcValue, type Citation } from "./aci-concrete";
import { PAD_METHODS, ROD_TABLE, SMALLEST_ROD, methodCite, type MethodEvidence, type PadMethodId, type PadMethodRegistry } from "./pad-assembly-basis";
import { checkPasses, criteria, evaluatePad, inFooting, minFilletWeld, type PadCheck, type PadEvaluation, type PadGeom, type Quantity } from "./pad-assembly-checks";
import { normalisePadInput, padFootingAssemblyInputSchema, type PadFootingAssemblyInput, type PadNorm, type PadParsed } from "./pad-assembly-input";
import { spreadFooting, spreadFootingInputSchema } from "./spread-footing";

/**
 * `struct.pad_footing_assembly`: one isolated rectangular pad footing under
 * one steel wide-flange (W) or rectangular or square HSS column on a base plate with four cast-in anchor rods,
 * designed or checked together from reaction sets the engineer supplies.
 *
 * Modes. auto: anything the input gives is a lock; the rest is sized in the
 * order a pad base designer works (plan size for bearing and stability,
 * thickness for shear, punching and rod embedment, bars for flexure and
 * minimum steel, plate size for concrete bearing and fit, plate thickness,
 * weld, rod diameter). check: the geometry is checked as given. Recheck is
 * check mode on the geometry as it stands: a design changed by hand is
 * checked again from scratch and never inherits an earlier status.
 *
 * Status, in this order: FAIL (a supported check fails), INCOMPLETE INPUTS
 * (a check needs an input that is missing), UNSUPPORTED (a condition this
 * calc does not design, such as a base moment), UNVERIFIED (every check
 * passes but a method or an input row is not yet confirmed), PASS.
 */

export const PAD_ASSEMBLY_CALC_ID = "struct.pad_footing_assembly";
export const PAD_ASSEMBLY_CALC_VERSION = "1.0.0";

export type PadStatus = "PASS" | "FAIL" | "INCOMPLETE INPUTS" | "UNSUPPORTED" | "UNVERIFIED";

export interface PadDesign {
  readonly footing: { readonly widthX: number; readonly widthY: number; readonly thickness: number; readonly barsX: { readonly size: BarSize; readonly count: number }; readonly barsY: { readonly size: BarSize; readonly count: number }; readonly cover: number };
  readonly plate: { readonly n: number; readonly b: number; readonly thickness: number; readonly grout: number; readonly weld: number; readonly grade: string };
  readonly anchors: { readonly diameter: number; readonly label: string; readonly grade: string; readonly embedment: number | null; readonly spacingN: number; readonly spacingB: number; readonly hole: number; readonly washer: number; readonly washerThickness: number; readonly count: number; readonly shearTransfer: string | null };
  /** Rod centres in the footing's own axes from its centre (in or mm, the input's units). */
  readonly rodCoordinates: readonly { readonly x: number; readonly y: number }[];
  /** Which values were locked by the input (manual overrides). */
  readonly locked: readonly string[];
}

export interface PadCheckRow {
  readonly key: string;
  readonly group: string;
  readonly label: string;
  readonly set: string | null;
  readonly demand: number;
  readonly capacity: number;
  readonly unit: string;
  readonly utilisation: number;
  readonly status: "pass" | "fail";
  readonly methods: readonly { readonly id: string; readonly reference: string; readonly evidence: MethodEvidence }[];
  /** The equation with its numbers, in US customary units (the units of the ACI and AISC equations). */
  readonly words: string;
  /** The same equation in SI units (mm, kN, kN·m, MPa, kPa); coefficients and ratios unchanged. A metric model's sheet prints this. */
  readonly wordsMetric: string;
}

/** A numeric pass under an unconfirmed method is still unverified in the editor and on paper. */
export function padCheckStatus(row: PadCheckRow): "pass" | "fail" | "unverified" {
  return row.status === "pass" && row.methods.some((method) => method.evidence === "unconfirmed") ? "unverified" : row.status;
}

export interface PadAssemblyDetail {
  readonly status: PadStatus;
  readonly statusReasons: readonly string[];
  readonly mode: "auto" | "check";
  readonly designId: string;
  readonly revision: string;
  readonly project: string | null;
  readonly units: "imperial" | "si";
  readonly source: PadParsed["source"];
  /** sha384 of the calc id, version and the canonical parsed input: the run's revision id for stale checks. */
  readonly fingerprint: string;
  readonly calcVersion: string;
  readonly design: PadDesign | null;
  readonly checks: readonly PadCheckRow[];
  readonly governing: { readonly key: string; readonly label: string; readonly set: string | null; readonly utilisation: number } | null;
  readonly failures: readonly string[];
  readonly missing: readonly string[];
  readonly unsupported: readonly string[];
  readonly unverified: readonly { readonly method: string; readonly reference: string; readonly toConfirm: string }[];
  readonly unverifiedInputs: readonly string[];
  readonly governingStrengthSet: string | null;
  readonly iterations: number;
  readonly designLog: readonly string[];
  readonly notes: readonly string[];
  readonly reactions: readonly { readonly id: string; readonly label: string; readonly level: string; readonly compression: number; readonly uplift: number; readonly vx: number; readonly vy: number; readonly mx: number; readonly my: number; readonly torsion: number }[];
  readonly input: PadParsed;
}

export interface PadEngineOptions {
  /** The method registry (tests pass one with every method confirmed, to reach PASS). */
  readonly methods?: PadMethodRegistry;
}

const ceilTo = (v: number, inc: number) => Math.ceil(v / inc - 1e-9) * inc;

/** Bars along one direction, the smallest preferred size that passes flexure, minimum steel, spacing and development. */
function designBars(norm: PadNorm, g: PadGeom, dir: "x" | "y", pu: number): { readonly size: BarSize; readonly count: number } | null {
  const { px, py, cx, cy } = inFooting(norm, g);
  const width = dir === "x" ? g.by : g.bx;
  for (const size of norm.footing.barSizes) {
    const db = bar(size).db;
    const minCount = Math.max(2, Math.ceil((width - 2 * norm.footing.cover - db) / Math.min(2 * g.h, 18) - 1e-9) + 1);
    for (let count = minCount; count <= 200; count++) {
      const trial = dir === "x" ? { ...g, barsX: { size, count } } : { ...g, barsY: { size, count } };
      const parsed = spreadFootingInputSchema.safeParse({
        width_x_ft: trial.bx / 12,
        width_y_ft: trial.by / 12,
        thickness_in: trial.h,
        column_x_in: cx,
        column_y_in: cy,
        column_type: "steel_base_plate",
        base_plate_x_in: px,
        base_plate_y_in: py,
        dead_kip: 0,
        pu_kip: Math.max(pu, 1) / 1000,
        allowable_bearing_psf: 1,
        fc_psi: norm.mat.fc ?? 4000,
        fy_psi: norm.mat.fy ?? 60_000,
        lambda: norm.mat.lambda,
        cover_in: norm.footing.cover,
        bars_x: trial.barsX,
        bars_y: trial.barsY,
        lower_layer: norm.footing.lowerLayer,
        aggregate_in: norm.mat.aggregate,
        critical_section: norm.code.criticalSection === "column_face" ? "column_face" : "code",
        size_effect: norm.code.sizeEffect,
      });
      if (!parsed.success) return null;
      const r = spreadFooting(parsed.data);
      // A check the footing calc did not give counts as failed.
      const ok = (key: string) => (r.checks.find((x) => x.key === `${key}_${dir}`)?.utilisation ?? Infinity) <= 1;
      if (!(ok("flexure") && ok("steel"))) continue;
      if (ok("spacing") && ok("development")) return { size, count };
      break;
    }
  }
  return null;
}

function hefOrZero(norm: PadNorm) {
  return norm.anchors.hef ?? 0;
}

/** A first trial geometry, from the locks and the design-criteria minimums. */
function firstGeometry(norm: PadNorm): PadGeom | null {
  const { d, bf, tf } = norm.column;
  if (d === null || bf === null || tf === null) return null;
  const rod = norm.anchors.rod.value ?? SMALLEST_ROD;
  const crit = criteria(norm, rod);
  const half = 0.5;
  const sN = norm.anchors.sN.value ?? ceilTo(d + 2 * crit.clearance, half);
  const sB = norm.anchors.sB.value ?? ceilTo(Math.max(bf, 4 * rod.da), half);
  const n = norm.plate.n.value ?? ceilTo(sN + 2 * crit.plateEdge, norm.plate.planInc);
  const b = norm.plate.b.value ?? ceilTo(sB + 2 * crit.plateEdge, norm.plate.planInc);
  const tp = norm.plate.t.value ?? ceilTo(norm.plate.tMin, norm.plate.tInc);
  const weld = norm.plate.weld.value ?? minFilletWeld(Math.min(tf, tp));
  const db0 = bar(norm.footing.barSizes[0] ?? "#5").db;
  const hFit = hefOrZero(norm) > 0 ? hefOrZero(norm) + norm.footing.cover + 2 * db0 : 0;
  const h = norm.footing.h.value ?? ceilTo(Math.max(norm.footing.hMin, hFit), norm.footing.hInc);
  const px = norm.column.orientation === 0 ? n : b;
  const py = norm.column.orientation === 0 ? b : n;
  const service = norm.sets.filter((s) => s.level === "service");
  const pMax = Math.max(0, ...service.map((s) => s.p));
  const qa = norm.soil.qa ?? 0;
  const estimate = qa > 0 && pMax > 0 ? Math.sqrt((pMax / qa) * 144) : 0;
  const start = ceilTo(Math.max(estimate, Math.max(px, py) + 24), norm.footing.planInc);
  const bx = norm.footing.bx.value ?? start;
  const by = norm.footing.by.value ?? (norm.footing.keepSquare ? bx : start);
  const barsX = norm.footing.barsX.value ?? { size: norm.footing.barSizes[0] ?? "#5", count: 2 };
  const barsY = norm.footing.barsY.value ?? norm.footing.barsX.value ?? barsX;
  return { bx, by, h, barsX, barsY, n, b, tp, rod, sN, sB, weld };
}

const has = (fails: readonly PadCheck[], ...prefixes: string[]) => fails.some((c) => prefixes.some((p) => c.key === p || c.key.startsWith(`${p}:`) || c.key.startsWith(`${p}_`)));

/** Auto-design: grow what fails, in the order a pad base designer works, until every check passes or a lock or limit stops it. */
function autoDesign(norm: PadNorm, start: PadGeom): { readonly geom: PadGeom; readonly evaluation: PadEvaluation; readonly iterations: number; readonly log: readonly string[] } {
  let g = start;
  const log: string[] = [];
  const locked = {
    plan: norm.footing.bx.locked || norm.footing.by.locked,
    h: norm.footing.h.locked,
    barsX: norm.footing.barsX.locked,
    barsY: norm.footing.barsY.locked || norm.footing.barsX.locked,
    plate: norm.plate.n.locked || norm.plate.b.locked,
    tp: norm.plate.t.locked,
    weld: norm.plate.weld.locked,
    rod: norm.anchors.rod.locked,
    sN: norm.anchors.sN.locked,
    sB: norm.anchors.sB.locked,
  };
  const redoBars = (geom: PadGeom, pu: number): PadGeom | null => {
    let next = geom;
    for (let pass = 0; pass < 2; pass++) {
      if (!locked.barsX) {
        const bx = designBars(norm, next, "x", pu);
        if (!bx) return null;
        next = { ...next, barsX: bx };
      }
      if (!locked.barsY) {
        const by = designBars(norm, next, "y", pu);
        if (!by) return null;
        next = { ...next, barsY: by };
      }
    }
    return next;
  };
  let evaluation = evaluatePad(norm, g);
  let iterations = 0;
  for (; iterations < norm.maxIterations; iterations++) {
    const fails = evaluation.checks.filter((c) => !checkPasses(c));
    if (fails.length === 0) break;
    let next: PadGeom = g;
    const why: string[] = [];
    const crit = criteria(norm, g.rod);
    const { d, bf, tf } = norm.column;

    // Rods: steel and pullout want a larger rod (a larger nut).
    if (!locked.rod && has(fails, "rod_tension", "rod_shear", "pullout", "osha_rods", "plate_hole")) {
      const idx = ROD_TABLE.indexOf(g.rod);
      const bigger = ROD_TABLE[idx + 1];
      if (bigger) {
        next = { ...next, rod: bigger };
        why.push(`rod ${g.rod.label} → ${bigger.label} in. (steel or pullout)`);
      }
    }
    // Rod layout and plate fit.
    if (!locked.sN && has(fails, "rod_column_clearance") && d !== null) {
      next = { ...next, sN: ceilTo(d + 2 * crit.clearance, 0.5) + 0.5 };
      why.push("wider rod spacing along N (column clearance)");
    }
    if (has(fails, "anchor_spacing")) {
      const min = (norm.anchors.torqued ? 6 : 4) * next.rod.da;
      if (!locked.sB && next.sB < min) next = { ...next, sB: ceilTo(min, 0.5) };
      if (!locked.sN && next.sN < min) next = { ...next, sN: ceilTo(min, 0.5) };
      why.push("rod spacing to the Table 17.9.2(a) minimum");
    }
    const edgeNeeded = criteria(norm, next.rod).plateEdge;
    const nFit = ceilTo(next.sN + 2 * edgeNeeded, norm.plate.planInc);
    const bFit = ceilTo(next.sB + 2 * edgeNeeded, norm.plate.planInc);
    if (!locked.plate && (next.n < nFit || next.b < bFit)) {
      next = { ...next, n: Math.max(next.n, nFit), b: Math.max(next.b, bFit) };
      why.push("plate grown to fit the rods");
    }
    if (!locked.plate && has(fails, "plate_bearing")) {
      next = { ...next, n: next.n + norm.plate.planInc, b: next.b + norm.plate.planInc };
      why.push("larger plate (concrete bearing)");
    }
    if (!locked.tp && has(fails, "plate_thickness", "plate_tension", "osha_plate", "plate_min_thickness")) {
      const need = Math.max(evaluation.dg1?.t ?? 0, evaluation.tensionPlateRequired, norm.plate.tMin);
      const t = Math.max(ceilTo(need, norm.plate.tInc), next.tp + norm.plate.tInc);
      next = { ...next, tp: t };
      why.push(`plate thickness → ${t.toFixed(3)} in.`);
    }
    if (!locked.weld && has(fails, "weld_min_size", "weld_strength") && tf !== null && bf !== null) {
      const need = Math.max(minFilletWeld(Math.min(tf, next.tp)), evaluation.weldRequired);
      const w = Math.max(ceilTo(need, 0.0625), has(fails, "weld_strength") ? next.weld + 0.0625 : 0);
      next = { ...next, weld: w };
      why.push(`weld → ${w.toFixed(4)} in.`);
    }
    // Plan size: bearing, stability and the edge-governed anchor checks.
    const thickCanGrow = !locked.h && next.h + norm.footing.hInc <= norm.footing.hMax;
    if (!locked.plan && (has(fails, "bearing", "overturning_x", "overturning_y", "uplift", "anchor_edge", "side_face_x", "side_face_y", "breakout_shear", "breakout_tension", "pryout", "interaction") || (!thickCanGrow && has(fails, "sliding")))) {
      const inc = norm.footing.planInc;
      const bx = next.bx + inc;
      const by = norm.footing.keepSquare ? bx : next.by + inc;
      if (bx <= norm.footing.widthMax && by <= norm.footing.widthMax) {
        next = { ...next, bx, by };
        why.push("larger footing plan (bearing, stability or anchor edge distance)");
      }
    }
    // Thickness: shear, punching, depth, bearing under the plate, rod heads.
    // Tekla's order: sliding grows the depth (more weight on the soil) before the plan.
    if (!locked.h && has(fails, "footing.two_way_shear", "footing.one_way_shear_x", "footing.one_way_shear_y", "footing.min_depth", "footing.column_bearing", "embedment_fit", "sliding")) {
      const h = next.h + norm.footing.hInc;
      if (h <= norm.footing.hMax) {
        next = { ...next, h };
        why.push(`footing thicker → ${h.toFixed(1)} in. (shear, punching, sliding or rod embedment)`);
      }
    }
    // Bars for flexure, minimum steel, spacing and development; thicker if no bar works.
    const barFail = has(fails, "footing.flexure_x", "footing.flexure_y", "footing.steel_x", "footing.steel_y", "footing.spacing_x", "footing.spacing_y", "footing.development_x", "footing.development_y");
    if (barFail || next !== g) {
      const redone = redoBars(next, evaluation.puEffective);
      if (redone) {
        if (redone.barsX !== next.barsX || redone.barsY !== next.barsY) why.push(`bars x ${redone.barsX.count} ${redone.barsX.size}, y ${redone.barsY.count} ${redone.barsY.size}`);
        next = redone;
      } else if (!locked.h && next.h + norm.footing.hInc <= norm.footing.hMax) {
        next = { ...next, h: next.h + norm.footing.hInc };
        why.push("no preferred bar fits: footing thicker");
      }
    }
    if (next === g || JSON.stringify(next) === JSON.stringify(g)) {
      log.push(`Stopped: ${fails.map((c) => c.label).join("; ")} still fail${fails.length === 1 ? "s" : ""}, and every value that could change it is locked or at its limit.`);
      break;
    }
    log.push(`Step ${iterations + 1}: ${why.join("; ")}.`);
    g = next;
    evaluation = evaluatePad(norm, g);
  }
  if (iterations >= norm.maxIterations) log.push(`Stopped after ${norm.maxIterations} steps without every check passing.`);
  return { geom: g, evaluation, iterations, log };
}

/** Values in the input's unit system. */
function displayer(units: "imperial" | "si") {
  const si = units === "si";
  const r = (v: number, p: number) => Math.round(v * 10 ** p) / 10 ** p;
  return {
    q(quantity: Quantity, v: number): { readonly value: number; readonly unit: string } {
      switch (quantity) {
        case "force":
          return si ? { value: r((v / 1000) * 4.4482216152605, 2), unit: "kN" } : { value: r(v / 1000, 2), unit: "kip" };
        case "moment":
          return si ? { value: r((v / 12_000) * 1.3558179483314, 2), unit: "kN.m" } : { value: r(v / 12_000, 2), unit: "kip.ft" };
        case "soil_pressure":
          return si ? { value: r(v * 0.04788025898, 1), unit: "kPa" } : { value: r(v, 0), unit: "psf" };
        case "stress":
          return si ? { value: r(v * 0.00689475729, 2), unit: "MPa" } : { value: r(v, 0), unit: "psi" };
        case "length":
          return si ? { value: r(v * 25.4, 3), unit: "mm" } : { value: r(v, 4), unit: "in" };
        default:
          return { value: r(v, 3), unit: "1" };
      }
    },
    large: (inches: number) => (si ? { value: r((inches / 12) * 0.3048, 3), unit: "m" } : { value: r(inches / 12, 3), unit: "ft" }),
  };
}

function fingerprintOf(input: PadParsed): string {
  return sha384Digest(canonicalBytes({ calc: PAD_ASSEMBLY_CALC_ID, version: PAD_ASSEMBLY_CALC_VERSION, input }));
}

const REQUIRED_CHECKS: readonly { readonly key: string; readonly what: string; readonly when: (n: PadNorm) => boolean }[] = [
  { key: "bearing:", what: "soil bearing (a service set with compression)", when: (n) => n.sets.some((s) => s.level === "service" && s.p > 0) },
  { key: "footing.two_way_shear", what: "the footing concrete checks (a strength set with compression)", when: (n) => n.sets.some((s) => s.level === "strength" && s.p > 0) },
  { key: "plate_bearing", what: "concrete bearing under the plate", when: (n) => n.sets.some((s) => s.level === "strength" && s.p > 0) },
  { key: "plate_thickness", what: "the plate thickness", when: (n) => n.sets.some((s) => s.level === "strength" && s.p > 0) },
  { key: "weld_min_size", what: "the column-to-plate weld", when: () => true },
  { key: "anchor_edge", what: "the anchor rod minimums", when: () => true },
  { key: "osha_rods", what: "the OSHA erection load on the rods", when: () => true },
];

/** The whole design or check on a parsed input. */
export function designPadAssembly(input: PadParsed, options: PadEngineOptions = {}): PadAssemblyDetail {
  const registry = options.methods ?? PAD_METHODS;
  const norm = normalisePadInput(input);
  const start = firstGeometry(norm);
  const missing = [...norm.missing];
  let geom: PadGeom | null = null;
  let evaluation: PadEvaluation | null = null;
  let iterations = 0;
  const log: string[] = [];
  const geometryComplete = norm.mode === "auto" || !norm.missing.some((m) => m.includes("check mode"));
  if (start && geometryComplete) {
    if (norm.mode === "auto") {
      const pu = evaluatePad(norm, start).puEffective;
      const withBars = (() => {
        let g = start;
        if (!norm.footing.barsX.locked) {
          const bx = designBars(norm, g, "x", pu);
          if (bx) g = { ...g, barsX: bx };
        }
        if (!norm.footing.barsY.locked && !norm.footing.barsX.locked) {
          const by = designBars(norm, g, "y", pu);
          if (by) g = { ...g, barsY: by };
        }
        return g;
      })();
      const result = autoDesign(norm, withBars);
      geom = result.geom;
      evaluation = result.evaluation;
      iterations = result.iterations;
      log.push(...result.log);
    } else {
      geom = start;
      evaluation = evaluatePad(norm, geom);
      log.push("Check mode: the geometry is checked as given; nothing is resized.");
    }
  }
  const checks = evaluation?.checks ?? [];
  const inputGaps = missing.length > 0;
  const outOfScope = norm.unsupported.length > 0 || (evaluation?.unsupported.length ?? 0) > 0;
  const notRun: string[] = [];
  for (const req of REQUIRED_CHECKS) {
    if (!req.when(norm)) continue;
    if (checks.some((c) => (req.key.endsWith(":") ? c.key.startsWith(req.key) : c.key === req.key))) continue;
    // A required check that did not run is never silently dropped: it is a missing input, or it is out of scope with the condition that stopped it.
    if (inputGaps) missing.push(`required check not run: ${req.what}`);
    else if (outOfScope) notRun.push(`required check not run for the unsupported condition: ${req.what}`);
    else missing.push(`${req.what} could not be checked`);
  }
  const unsupported = [...norm.unsupported, ...(evaluation?.unsupported ?? []), ...notRun];
  const show = displayer(norm.units);
  const rows: PadCheckRow[] = checks.map((c) => {
    const dq = c.quantity;
    const dem = show.q(dq, c.demand);
    const cap = show.q(dq, c.capacity);
    return {
      key: c.key,
      group: c.group,
      label: c.label,
      set: c.set,
      demand: dem.value,
      capacity: cap.value,
      unit: dem.unit,
      utilisation: Math.round(c.utilisation * 1000) / 1000,
      status: checkPasses(c) ? "pass" : "fail",
      methods: c.methods.map((id) => ({ id, reference: `${registry[id].standard} ${registry[id].clause}`, evidence: registry[id].evidence })),
      words: c.words,
      wordsMetric: c.wordsMetric,
    };
  });
  const usedMethods = [...new Set(checks.flatMap((c) => c.methods))];
  const unverified = usedMethods.filter((id) => registry[id].evidence === "unconfirmed").map((id) => ({ method: id, reference: `${registry[id].standard} ${registry[id].clause}`, toConfirm: registry[id].toConfirm ?? "Confirm against the licensed text." }));
  const unverifiedInputs = [...norm.unverifiedInputs];
  if (geom && norm.anchors.hole === null && !geom.rod.holeRowConfirmed && registry.hole_table.evidence !== "primary") unverifiedInputs.push(`The hole and plate washer row for the ${geom.rod.label} in. rod (${geom.rod.hole} in. hole, ${geom.rod.washer} × ${geom.rod.washerThickness} in. washer) is from memory; give anchors.hole_diameter from the checked table to clear this.`);
  const failures = checks.filter((c) => !checkPasses(c)).map((c) => `${c.label}: ${c.words}`);
  const status: PadStatus = failures.length > 0 ? "FAIL" : missing.length > 0 ? "INCOMPLETE INPUTS" : unsupported.length > 0 ? "UNSUPPORTED" : unverified.length > 0 || unverifiedInputs.length > 0 ? "UNVERIFIED" : "PASS";
  const statusReasons =
    status === "PASS"
      ? ["Every applicable supported check passes, every method used is confirmed, and no input is missing."]
      : status === "FAIL"
        ? failures
        : status === "INCOMPLETE INPUTS"
          ? missing.map((m) => `Missing: ${m}`)
          : status === "UNSUPPORTED"
            ? unsupported
            : [...unverified.map((u) => `Not yet confirmed: ${u.reference}. ${u.toConfirm}`), ...unverifiedInputs];
  const worst = checks.length ? checks.reduce((a, b) => (b.utilisation > a.utilisation ? b : a)) : null;
  const sm = (v: number) => show.q("length", v).value;
  let design: PadDesign | null = null;
  if (geom) {
    const { rx, ry } = inFooting(norm, geom);
    const crit = criteria(norm, geom.rod);
    const locked = [
      ...(norm.footing.bx.locked ? ["footing.width_x"] : []),
      ...(norm.footing.by.locked ? ["footing.width_y"] : []),
      ...(norm.footing.h.locked ? ["footing.thickness"] : []),
      ...(norm.footing.barsX.locked ? ["footing.bars_x"] : []),
      ...(norm.footing.barsY.locked && norm.mode === "auto" ? ["footing.bars_y"] : []),
      ...(norm.plate.n.locked ? ["plate.n"] : []),
      ...(norm.plate.b.locked ? ["plate.b"] : []),
      ...(norm.plate.t.locked ? ["plate.thickness"] : []),
      ...(norm.plate.weld.locked ? ["plate.weld_size"] : []),
      ...(norm.anchors.rod.locked ? ["anchors.diameter"] : []),
      ...(norm.anchors.sN.locked ? ["anchors.spacing_n"] : []),
      ...(norm.anchors.sB.locked ? ["anchors.spacing_b"] : []),
    ];
    design = {
      footing: { widthX: show.large(geom.bx).value, widthY: show.large(geom.by).value, thickness: sm(geom.h), barsX: geom.barsX, barsY: geom.barsY, cover: sm(norm.footing.cover) },
      plate: { n: sm(geom.n), b: sm(geom.b), thickness: sm(geom.tp), grout: sm(norm.plate.grout), weld: sm(geom.weld), grade: norm.mat.plateGrade },
      anchors: {
        diameter: sm(geom.rod.da),
        label: geom.rod.label,
        grade: norm.mat.rodGrade,
        embedment: norm.anchors.hef === null ? null : sm(norm.anchors.hef),
        spacingN: sm(geom.sN),
        spacingB: sm(geom.sB),
        hole: sm(crit.hole),
        washer: sm(geom.rod.washer),
        washerThickness: sm(geom.rod.washerThickness),
        count: norm.anchors.count,
        shearTransfer: norm.anchors.shearTransfer,
      },
      rodCoordinates: [
        { x: sm(-rx / 2), y: sm(-ry / 2) },
        { x: sm(rx / 2), y: sm(-ry / 2) },
        { x: sm(rx / 2), y: sm(ry / 2) },
        { x: sm(-rx / 2), y: sm(ry / 2) },
      ],
      locked,
    };
  }
  return {
    status,
    statusReasons,
    mode: norm.mode,
    designId: norm.designId,
    revision: norm.revision,
    project: norm.project,
    units: norm.units,
    source: norm.source,
    fingerprint: fingerprintOf(input),
    calcVersion: PAD_ASSEMBLY_CALC_VERSION,
    design,
    checks: rows,
    governing: worst ? { key: worst.key, label: worst.label, set: worst.set, utilisation: Math.round(worst.utilisation * 1000) / 1000 } : null,
    failures,
    missing,
    unsupported,
    unverified,
    unverifiedInputs,
    governingStrengthSet: evaluation?.governingStrengthSet ?? null,
    iterations,
    designLog: log,
    notes: norm.notes,
    reactions: input.reactions.map((r) => ({ id: r.id, label: r.label ?? r.id, level: r.level, compression: r.compression, uplift: r.uplift, vx: r.vx, vy: r.vy, mx: r.mx, my: r.my, torsion: r.torsion })),
    input,
  };
}

export const PAD_ASSEMBLY_EXAMPLE: PadFootingAssemblyInput = {
  units: "imperial",
  mode: "auto",
  design_id: "C3-PAD",
  revision: "A",
  reactions: [
    { id: "D+L", label: "Service, dead plus live", level: "service", compression: 120 },
    { id: "1.2D+1.6L", label: "Strength, 1.2D + 1.6L", level: "strength", compression: 168 },
  ],
  soil: { allowable_bearing: 3000, bearing_basis: "gross", friction_coefficient: 0.35, unit_weight: 120, embedment_depth: 4, groundwater: "none" },
  materials: { fc: 4000, fy: 60000, plate_grade: "A36", rod_grade: "F1554-36" },
  column: { section: "W10X33", d: 9.73, bf: 7.96, tf: 0.435, tw: 0.29, orientation_deg: 0 },
  plate: { grout_thickness: 1.5 },
  anchors: { diameter: 0.75, embedment: 12, hole_diameter: 1.3125 },
};

/** The calc point form: values with units and citations, steps, issues. */
export function runPadAssembly(input: PadParsed, options: PadEngineOptions = {}): CalcOutput<PadAssemblyDetail> {
  const registry = options.methods ?? PAD_METHODS;
  const r = designPadAssembly(input, options);
  const cites = (ids: readonly string[]): Citation[] => ids.map((id) => methodCite(id as PadMethodId, registry));
  const allIds = [...new Set(r.checks.flatMap((c) => c.methods.map((m) => m.id)))];
  const statusCite: Citation[] = allIds.length ? cites(allIds) : [{ source: "method", code: "MutinyBIM pad assembly status policy", edition: null, clause: "status order", text: "FAIL, INCOMPLETE INPUTS, UNSUPPORTED, UNVERIFIED, PASS" }];
  const inputCite: Citation = { source: "design_criteria", code: "Calc inputs", edition: null, clause: "engineer-supplied", text: "Engineer-supplied inputs (reactions, soil, materials, locks)" };
  const values: CalcValue[] = [
    { key: "status", label: "Status", value: r.status, unit: null, cite: statusCite },
    { key: "design_id", label: "Design id", value: r.designId, unit: null, cite: [inputCite] },
    { key: "revision", label: "Input revision", value: r.revision, unit: null, cite: [inputCite] },
    { key: "fingerprint", label: "Run fingerprint (sha384 of the inputs and calc version)", value: r.fingerprint, unit: null, cite: [inputCite] },
  ];
  const d = r.design;
  if (d) {
    const lu = r.units === "si" ? "m" : "ft";
    const su = r.units === "si" ? "mm" : "in";
    values.push(
      { key: "footing_width_x", label: "Footing width along x", value: d.footing.widthX, unit: lu, cite: cites(["soil_bearing", "stability"]) },
      { key: "footing_width_y", label: "Footing width along y", value: d.footing.widthY, unit: lu, cite: cites(["soil_bearing", "stability"]) },
      { key: "footing_thickness", label: "Footing thickness", value: d.footing.thickness, unit: su, cite: cites(["footing_structural", "embedment_fit"]) },
      { key: "bars_x", label: "Bottom bars along x", value: `${d.footing.barsX.count} ${d.footing.barsX.size}`, unit: null, cite: cites(["footing_structural"]) },
      { key: "bars_y", label: "Bottom bars along y", value: `${d.footing.barsY.count} ${d.footing.barsY.size}`, unit: null, cite: cites(["footing_structural"]) },
      { key: "plate_n", label: "Base plate N (along d)", value: d.plate.n, unit: su, cite: cites(["aisc_j8_bearing", "plate_fit"]) },
      { key: "plate_b", label: "Base plate B (along bf)", value: d.plate.b, unit: su, cite: cites(["aisc_j8_bearing", "plate_fit"]) },
      { key: "plate_thickness", label: "Base plate thickness", value: d.plate.thickness, unit: su, cite: cites(["dg1_thickness"]) },
      { key: "weld_size", label: "Fillet weld, column to plate", value: d.plate.weld, unit: su, cite: cites(["aisc_weld_min", "aisc_weld_strength"]) },
      { key: "rod_diameter", label: `Anchor rod diameter (${d.anchors.label} in. ${d.anchors.grade})`, value: d.anchors.diameter, unit: su, cite: cites(["rod_material", "aci17_steel_tension"]) },
      { key: "rod_spacing_n", label: "Rod spacing along N", value: d.anchors.spacingN, unit: su, cite: cites(["plate_fit", "aci17_detailing"]) },
      { key: "rod_spacing_b", label: "Rod spacing along B", value: d.anchors.spacingB, unit: su, cite: cites(["plate_fit", "aci17_detailing"]) },
      { key: "rod_embedment", label: "Rod embedment hef (input)", value: d.anchors.embedment, unit: su, cite: [inputCite] },
    );
  }
  for (const c of r.checks) values.push({ key: `u.${c.key}`, label: `${c.label}: demand ÷ capacity`, value: c.utilisation, unit: "1", cite: cites(c.methods.map((m) => m.id)) });
  if (r.governing) values.push({ key: "governing", label: "Governing check", value: r.governing.label, unit: null, cite: cites(r.checks.find((c) => c.key === r.governing?.key)?.methods.map((m) => m.id) ?? []) }, { key: "max_utilisation", label: "Largest demand ÷ capacity", value: r.governing.utilisation, unit: "1", cite: statusCite });

  const steps: CalcStep[] = [];
  steps.push({ label: "Mode", detail: r.mode === "auto" ? `Auto-design: ${r.iterations} resizing step(s). Given values are locks: ${d?.locked.length ? d.locked.join(", ") : "none"}.` : "Check only: the geometry as given.", cite: [inputCite] });
  for (const line of r.designLog) steps.push({ label: "Auto-design", detail: line, cite: [inputCite] });
  for (const c of r.checks) steps.push({ label: `${c.status === "pass" ? "✓" : "✗"} ${c.label}`, detail: `${c.words} → ${c.utilisation.toFixed(3)}`, cite: cites(c.methods.map((m) => m.id)) });

  const issues: CalcIssue[] = [{ severity: "info", message: LICENSED_REVIEW_NOTICE, cite: [] }];
  for (const fl of r.failures) issues.push({ severity: "error", message: fl, cite: [] });
  for (const m of r.missing) issues.push({ severity: "error", message: `Missing input: ${m}`, cite: [] });
  for (const u of r.unsupported) issues.push({ severity: "error", message: `Unsupported: ${u}`, cite: [] });
  for (const u of r.unverified) issues.push({ severity: "warning", message: `Not yet confirmed: ${u.reference}. ${u.toConfirm}`, cite: [] });
  for (const u of r.unverifiedInputs) issues.push({ severity: "warning", message: u, cite: [] });
  for (const n of r.notes) issues.push({ severity: "info", message: n, cite: [] });
  issues.push({
    severity: "info",
    message:
      "Scope: one concentric pad, one W or rectangular HSS column square to it, a 2 × 2 cast-in rod group, gravity reaction sets with shear. Not designed: base moments, torsion, footing flexure under uplift (top bars), pedestals, shear lugs, seismic detailing, partial soil contact, combined or strap footings. The plate is checked with the rigid-plate DG1 method; rod tension bending of the plate uses an effective-width model.",
    cite: [],
  });
  return { values, steps, issues, detail: r };
}

export const PAD_ASSEMBLY_CALC = defineCalc({
  id: PAD_ASSEMBLY_CALC_ID,
  version: PAD_ASSEMBLY_CALC_VERSION,
  domain: "struct",
  title: "Pad footing, base plate and anchor rods (ACI 318-19, AISC 360-22 / DG1)",
  summary:
    "One isolated pad footing under a steel W or rectangular/square HSS column on a base plate with four cast-in anchor rods, designed (auto) or checked together from engineer-supplied service and strength reaction sets: gross or net soil bearing with self-weight, soil cover and dead and live surcharge, sliding, uplift and overturning, punching, one-way shear and flexure both ways, reinforcement, J8 concrete bearing, DG1 plate thickness, welds, friction or rod shear transfer (DG1-3 Eq. 4-30), AISC J3.7–J3.8 rod tension and shear, and the ACI 318-19 Chapter 17 rod checks. Defaults follow Tekla Structural Designer 2026 (US): moment and shear sections at the column face, λs applied, soil over the footing less the column; `code` selects the ACI 318-19 13.2.7 plate-midway section or neglects λs. Status PASS, FAIL, INCOMPLETE INPUTS, UNSUPPORTED or UNVERIFIED; never PASS with a missing, unsupported or unconfirmed check.",
  codeFamily: null,
  needsModel: false,
  input: padFootingAssemblyInputSchema,
  example: PAD_ASSEMBLY_EXAMPLE,
  run: (input) => runPadAssembly(input),
});

/**
 * The check-only input that rechecks a design as built: the run's own input
 * with mode "check" and every size the design chose written in as a given
 * value, in the input's units. Stored on the footing by the kit's apply step,
 * it is what the editor's calc sheet reruns against the footing's current
 * size and thickness.
 */
export function padCheckInputOf(detail: PadAssemblyDetail): PadFootingAssemblyInput | null {
  const d = detail.design;
  if (!d) return null;
  const i = detail.input;
  return {
    ...i,
    mode: "check",
    footing: { ...i.footing, width_x: d.footing.widthX, width_y: d.footing.widthY, thickness: d.footing.thickness, bars_x: { ...d.footing.barsX }, bars_y: { ...d.footing.barsY } },
    plate: { ...i.plate, n: d.plate.n, b: d.plate.b, thickness: d.plate.thickness, weld_size: d.plate.weld },
    anchors: { ...i.anchors, diameter: d.anchors.diameter, spacing_n: d.anchors.spacingN, spacing_b: d.anchors.spacingB, hole_diameter: d.anchors.hole },
  } as PadFootingAssemblyInput;
}

/** The chosen sizes as compact JSON (under 240 characters), stored on the footing so a calc sheet can tell a hand edit from the design. */
export function padDesignSizesOf(detail: PadAssemblyDetail): string | null {
  const d = detail.design;
  if (!d) return null;
  return JSON.stringify({ u: detail.units, bx: d.footing.widthX, by: d.footing.widthY, h: d.footing.thickness, n: d.plate.n, b: d.plate.b, tp: d.plate.thickness, da: d.anchors.diameter, sn: d.anchors.spacingN, sb: d.anchors.spacingB, w: d.plate.weld });
}
