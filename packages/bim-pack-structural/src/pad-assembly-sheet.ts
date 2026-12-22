import type { CalcSheetInput, CalcSheetSpec, CalcSheetTemplateRow } from "@permitzip/bim-kernel/calc-sheets";
import { printableCalcText } from "./calc-words";
import { statedFootingThicknessMm } from "./bodies";
import { padStaleOf } from "./pad-model";
import { padCalcRecordFor } from "./pad-calc-record";
import { unitSystemOf, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { readAnchorAssembly } from "./anchorage";
import { fmt } from "./aci-concrete";
import { PAD_ASSEMBLY_CALC_ID, designPadAssembly, padCheckStatus } from "./pad-assembly";
import { padFootingAssemblyInputSchema } from "./pad-assembly-input";

/**
 * The pad footing assembly as a live calculation sheet (`CALC_SHEET_POINT`),
 * placed for a footing that `structural.applyPadFootingAssembly` designed.
 *
 * What the model does not hold comes from the block's options, as the spread
 * footing sheet takes its allowable bearing pressure: `options.input` is the
 * engineer's `struct.pad_footing_assembly` input (reactions, soil, materials,
 * column, grout, rod embedment, shear transfer), the same object the script
 * passed. Every size comes from the model as it is now: the footing's plan
 * size and thickness, its stored bottom bars, and the plate, rods and weld of
 * the anchor assembly the design wrote. The sheet always runs check mode, so a
 * hand edit after the design shows as a recheck on its own checks, never as
 * the stored status. It marks the design STALE where the model's sizes differ
 * from the sizes the design stored (`struct.pad_design_sizes`).
 *
 * Column position and orientation are taken from the input. After moving or
 * turning the column, rerun `structural.padFootingAssemblyFromModel` in a
 * script for a full recheck.
 */

export const PAD_ASSEMBLY_SHEET_ID = PAD_ASSEMBLY_CALC_ID;
const IN_MM = 25.4;
const FT_MM = 304.8;

const valueOf = (el: BimElement, key: string): unknown => (el as { values?: Readonly<Record<string, unknown>> }).values?.[key];
const textOf = (el: BimElement, key: string): string | null => {
  const v = valueOf(el, key);
  return typeof v === "string" && v.trim() !== "" ? v.trim() : null;
};
const positive = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function padAssemblySheetSpec(model: ModelState, request: { readonly subjectId?: string; readonly options?: Readonly<Record<string, unknown>> }): CalcSheetSpec | { readonly refused: string } {
  if (!request.subjectId) return { refused: "Pick the pad footing this sheet checks." };
  const ftg = model.elements[request.subjectId];
  if (!ftg || ftg.kind !== "component" || !(ftg.category === "footing" || ftg.classId === "struct.footing_pad")) return { refused: `${request.subjectId} is not a pad footing.` };
  // The engineer's input: given directly, or the footing's stored calc record (the editor's path: block options are flat).
  const calcRecord = padCalcRecordFor(model, ftg.id);
  const given = isObject(request.options?.["input"]) ? request.options?.["input"] : calcRecord?.input;
  if (!isObject(given)) return { refused: "This footing has no stored pad footing assembly calculation. Run Design pad footing… on it (or give the struct.pad_footing_assembly input as the sheet's input option): the model holds the sizes, the calc record holds the loads, soil and materials." };
  const anchorId = textOf(ftg, "struct.pad_design_anchor_assembly");
  const anchorEl = anchorId ? model.elements[anchorId] : undefined;
  const assembly = anchorEl ? readAnchorAssembly(anchorEl) : null;
  if (!assembly) return { refused: `${ftg.id} has no base plate assembly from a pad footing assembly design. Design it with structural.padFootingAssembly and structural.applyPadFootingAssembly first.` };
  const si = given["units"] === "si";
  // Check wording follows the model's unit system (a metric model prints mm, kN and MPa), or SI input on any model.
  const metricWords = si || unitSystemOf(model) === "metric";
  const large = (mm: number) => Math.round((si ? mm / 1000 : mm / FT_MM) * 10_000) / 10_000;
  const small = (mm: number) => Math.round((si ? mm : mm / IN_MM) * 10_000) / 10_000;
  const lenUnit = si ? "mm" : "in.";
  const planUnit = si ? "m" : "ft";

  // Every size from the model as it is now.
  const size = (ftg as { size?: { x?: unknown; y?: unknown } }).size;
  const mx = positive(size?.x);
  const my = positive(size?.y);
  const mt = statedFootingThicknessMm(model.elements, ftg);
  const gaps: string[] = [];
  if (mx === null || my === null) gaps.push(`${ftg.id} has no plan size.`);
  if (mt === null) gaps.push(`${ftg.id} has no stated thickness (struct.footing_thickness_mm).`);
  const bars = textOf(ftg, "struct.pad_design_bars");
  const m = bars ? /^x (\d+) (#\d+); y (\d+) (#\d+)$/.exec(bars) : null;
  if (!m) gaps.push(`${ftg.id} holds no bottom bars (struct.pad_design_bars).`);
  const rods = assembly.rods ?? [];
  const xs = [...new Set(rods.map((p) => Math.round(p.x * 10) / 10))].sort((p, q) => p - q);
  const ys = [...new Set(rods.map((p) => Math.round(p.y * 10) / 10))].sort((p, q) => p - q);
  const grid = rods.length === 4 && xs.length === 2 && ys.length === 2;
  const weld = anchorEl ? positive(valueOf(anchorEl, "struct.pad_design_weld_mm")) : null;
  const sm = (v: unknown): number | undefined => {
    const p = positive(v);
    return p === null ? undefined : small(p);
  };
  const span = (vs: readonly number[]): number | undefined => (vs.length === 2 ? small(Math.abs((vs[1] ?? 0) - (vs[0] ?? 0))) : undefined);
  const model_ = {
    bx: mx === null ? undefined : large(mx),
    by: my === null ? undefined : large(my),
    h: mt === null ? undefined : small(mt),
    n: sm(assembly.plateDepthMm),
    b: sm(assembly.plateWidthMm),
    tp: sm(assembly.plateThicknessMm),
    da: sm(assembly.rodDiameterMm),
    hole: sm(assembly.holeDiameterMm),
    sn: grid ? span(ys) : undefined,
    sb: grid ? span(xs) : undefined,
    w: weld === null ? undefined : small(weld),
  };
  const footing = isObject(given["footing"]) ? given["footing"] : {};
  const plate = isObject(given["plate"]) ? given["plate"] : {};
  const anchors = isObject(given["anchors"]) ? given["anchors"] : {};
  const input = {
    ...given,
    mode: "check",
    footing: { ...footing, width_x: model_.bx, width_y: model_.by, thickness: model_.h, ...(m ? { bars_x: { size: m[2], count: Number(m[1]) }, bars_y: { size: m[4], count: Number(m[3]) } } : {}) },
    plate: { ...plate, n: model_.n, b: model_.b, thickness: model_.tp, weld_size: model_.w },
    anchors: { ...anchors, diameter: model_.da, hole_diameter: model_.hole, count: rods.length || undefined, ...(grid ? { spacing_n: model_.sn, spacing_b: model_.sb } : { pattern: `model layout of ${rods.length} rods` }) },
  };
  const parsed = padFootingAssemblyInputSchema.safeParse(input);
  if (!parsed.success) return { refused: `${ftg.id} can't be checked as modeled: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}` };
  const r = designPadAssembly(parsed.data);

  // A hand edit since the design: the model's sizes against the stored ones.
  const changed: string[] = [];
  const storedText = textOf(ftg, "struct.pad_design_sizes");
  let stored: Record<string, unknown> | null = null;
  try {
    const raw: unknown = storedText ? JSON.parse(storedText) : null;
    stored = isObject(raw) ? raw : null;
  } catch {
    stored = null;
  }
  if (stored && stored["u"] === given["units"]) {
    const names: [keyof typeof model_, string, string][] = [
      ["bx", "footing width x", planUnit],
      ["by", "footing width y", planUnit],
      ["h", "footing thickness", lenUnit],
      ["n", "plate N", lenUnit],
      ["b", "plate B", lenUnit],
      ["tp", "plate thickness", lenUnit],
      ["da", "rod diameter", lenUnit],
      ["sn", "rod spacing along N", lenUnit],
      ["sb", "rod spacing across B", lenUnit],
      ["w", "weld size", lenUnit],
    ];
    for (const [key, label, unit] of names) {
      const was = stored[key];
      const now = model_[key];
      if (typeof was !== "number" || now === undefined) continue;
      const tol = unit === planUnit ? (si ? 0.002 : 0.005) : si ? 0.5 : 0.02;
      if (Math.abs(was - now) > tol) changed.push(`${label} designed ${fmt(was, 3)} ${unit}, model now ${fmt(now, 3)} ${unit}`);
    }
  } else if (stored === null) {
    gaps.push(`${ftg.id} holds no stored design sizes (struct.pad_design_sizes): a hand edit since the design can't be told apart.`);
  }
  const state = padStaleOf((id) => model.elements[id], ftg.id);
  if (state.stale) changed.push(...state.reasons);
  const stale = changed.length > 0;
  const storedStatus = textOf(ftg, "struct.pad_design_status");
  const typed = (key: string, label: string, unit: string, value: number, basis: string): CalcSheetInput => ({ key, label, unit, bind: { from: "typed", value }, basis });
  const d = r.design;
  const inputs: CalcSheetInput[] = d
    ? [
        typed("width_x", "Footing size, x", planUnit, d.footing.widthX, `${ftg.id} (model)`),
        typed("width_y", "Footing size, y", planUnit, d.footing.widthY, `${ftg.id} (model)`),
        typed("thickness", "Footing thickness", lenUnit, d.footing.thickness, `${ftg.id} (model)`),
        typed("plate_n", "Base plate N", lenUnit, d.plate.n, `${anchorId} (model)`),
        typed("plate_b", "Base plate B", lenUnit, d.plate.b, `${anchorId} (model)`),
        typed("plate_t", "Base plate thickness", lenUnit, d.plate.thickness, `${anchorId} (model)`),
        typed("rod", "Anchor rod diameter", lenUnit, d.anchors.diameter, `${anchorId} (model)`),
        ...(r.governing ? [typed("max_utilisation", "Largest demand ÷ capacity", "1", Math.round(r.governing.utilisation * 1000) / 1000, `governs: ${r.governing.label}`)] : []),
      ]
    : [];
  const statusRows: string[][] = [
    [r.status, r.statusReasons.length ? r.statusReasons.slice(0, 6).join(" ") : "Every required check ran and passed on confirmed methods."],
    ...(stale ? [["STALE", `The model changed since design ${r.designId} rev ${r.revision} was applied (stored status ${storedStatus ?? "none"}). Recheck the model and connections before use: ${changed.join("; ")}.`]] : []),
    ...gaps.map((g) => ["INCOMPLETE INPUTS", g]),
    ...r.missing.map((x) => ["INCOMPLETE INPUTS", x]),
    ...r.unsupported.map((x) => ["UNSUPPORTED", x]),
    ...r.unverified.map((x) => ["UNVERIFIED", `${x.reference}: ${x.toConfirm}`]),
    ["SCOPE", calcRecord && !isObject(request.options?.["input"]) ? `Loads, soil and materials are the engineer's, from the stored calc record (saved ${calcRecord.savedAt}, ${calcRecord.status}); sizes are the model's as it stands. A licensed engineer reviews every check.` : "Loads, soil and materials are the sheet's input option, not the model's. Column position and orientation are as that input states. A licensed engineer reviews every check."],
  ];
  return {
    template: PAD_ASSEMBLY_SHEET_ID,
    title: `Pad footing assembly ${r.designId} rev ${r.revision} (${stale ? `${r.status}, STALE design` : r.status})`,
    inputs,
    lookups: [],
    steps: [],
    checks: [],
    citations: [
      { section: "ACI 318-19 Ch. 13, 17 and 22; AISC 360-22 J2, J8; AISC Design Guide 1; OSHA 1926.755", note: "Each check names its methods. Any method not yet confirmed against the licensed text keeps the status at UNVERIFIED." },
    ],
    sections: [
      { title: `Design status: ${r.status}${stale ? " (STALE design)" : ""}`, headers: ["Status", "Reason"], rows: statusRows },
      {
        title: "Checks",
        headers: ["Check", "Set", "Demand vs capacity", "D/C", "", "Method"],
        // Sheet fonts carry no Greek letters, √ or ℓ: spell them out on paper.
        rows: r.checks.map((c) => [printableCalcText(c.label), c.set ?? "", printableCalcText(metricWords ? c.wordsMetric : c.words), fmt(c.utilisation, 2), ({ pass: "OK", fail: "NG", unverified: "UNVERIFIED" })[padCheckStatus(c)], printableCalcText(c.methods.map((x) => x.reference).join("; "))]),
      },
    ],
    result: { key: "max_utilisation", label: `Largest D/C (${r.status}${stale ? ", stale design rechecked" : ""})` },
  };
}

export const PAD_ASSEMBLY_SHEET: CalcSheetTemplateRow = {
  id: PAD_ASSEMBLY_SHEET_ID,
  label: "Pad footing, base plate and anchors",
  discipline: "structure",
  subjectKinds: ["component"],
  build: (model, request) => padAssemblySheetSpec(model, request),
};
