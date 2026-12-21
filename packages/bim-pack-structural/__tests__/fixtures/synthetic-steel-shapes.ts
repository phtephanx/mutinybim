import { STEEL_FAMILY_SPECS, HSS_FORM_SPECS, STEEL_PROPERTY_BY_KEY, STEEL_PROPERTY_DEFS, type HssForm, type SteelFamily } from "../../src/steel-catalogue/properties";
import { convert } from "@permitzip/bim-units";
import type { ShapesTable } from "../../src/steel-catalogue/import";

/**
 * A synthetic shapes table for the catalogue tests: invented designations and
 * invented numbers, laid out like the source workbook (a customary block, then
 * a metric block), and nothing taken from any published table.
 *
 * The metric block is derived from the customary one so the two agree to the
 * printed precision, which is what a faithful source looks like.
 */

export const SYNTH_LEAD = ["Type", "EDI_Std_Nomenclature", "AISC_Manual_Label", "T_F"] as const;
export const SYNTH_HEADERS: readonly string[] = [
  ...SYNTH_LEAD,
  ...STEEL_PROPERTY_DEFS.map((d) => d.header),
  "EDI_Std_Nomenclature",
  "AISC_Manual_Label",
  ...STEEL_PROPERTY_DEFS.map((d) => d.header),
];

export interface SynthShape {
  readonly type: SteelFamily;
  readonly manual: string;
  readonly edi: string;
  readonly metricManual: string;
  readonly metricEdi: string;
  readonly flag?: "T" | "F";
  readonly form?: HssForm;
  /** Overrides, keyed by property key; `null` drops the property (an en dash). */
  readonly values?: Readonly<Record<string, number | null>>;
}

const sig3 = (n: number) => String(Number(n.toPrecision(3)));

/** Invented but internally consistent: Ix = A·rx², Iy = A·ry², ho = d − tf, rts² = √(Iy·Cw)/Sx. */
function baseValues(type: SteelFamily, form: HssForm | undefined): Record<string, number> {
  const v: Record<string, number> = {};
  const spec = STEEL_FAMILY_SPECS[type];
  const keys = [...spec.required, ...(form ? HSS_FORM_SPECS[form].required : [])];
  keys.forEach((k, i) => {
    v[k] = Math.round((2 + ((i * 7) % 23) * 0.5) * 100) / 100;
  });
  if (v.A !== undefined && v.rx !== undefined) v.Ix = Number((v.A * v.rx ** 2).toPrecision(3));
  if (v.A !== undefined && v.ry !== undefined) v.Iy = Number((v.A * v.ry ** 2).toPrecision(3));
  if (v.d !== undefined && v.tf !== undefined && "ho" in v) v.ho = Number((v.d - v.tf).toPrecision(3));
  if ("rts" in v && v.Iy && v.Cw && v.Sx) v.rts = Number(Math.sqrt(Math.sqrt(v.Iy * v.Cw) / v.Sx).toPrecision(3));
  if (form === "square" && v.Ht !== undefined) v.B = v.Ht;
  if (form === "rectangular" && v.Ht !== undefined) v.B = Number((v.Ht / 2).toPrecision(3));
  return v;
}

export function synthRow(s: SynthShape): (string | undefined)[] {
  const values = baseValues(s.type, s.form);
  for (const [k, n] of Object.entries(s.values ?? {})) {
    if (n === null) delete values[k];
    else values[k] = n;
  }
  const us: string[] = [];
  const metric: string[] = [];
  for (const def of STEEL_PROPERTY_DEFS) {
    const n = values[def.key];
    if (n === undefined) {
      us.push("–");
      metric.push("–");
      continue;
    }
    us.push(sig3(n));
    if (def.metric === null) metric.push(sig3(convert(Number(sig3(n)), "plf", "N/m") / 9.80665));
    else {
      const inMetric = def.unit === def.metric.unit ? Number(sig3(n)) : convert(Number(sig3(n)), def.unit as never, def.metric.unit as never);
      metric.push(sig3(inMetric / def.metric.scale));
    }
  }
  return [s.type, s.edi, s.manual, s.flag ?? "–", ...us, s.metricEdi, s.metricManual, ...metric];
}

/** One or more invented shapes of every family (HSS in all three forms; double angles in all three configurations). */
export const SYNTH_SHAPES: readonly SynthShape[] = [
  { type: "W", manual: "W99X1", edi: "W99X1", metricManual: "W2500X1.5", metricEdi: "W2500X1.5", flag: "F" },
  { type: "W", manual: "W99X2", edi: "W99X2", metricManual: "W2500X3", metricEdi: "W2500X3", flag: "T", values: { WGo: 3.5 } },
  { type: "M", manual: "M99X1", edi: "M99X1", metricManual: "M2500X1.5", metricEdi: "M2500X1.5", flag: "F" },
  { type: "S", manual: "S99X1", edi: "S99X1", metricManual: "S2500X1.5", metricEdi: "S2500X1.5" },
  { type: "HP", manual: "HP99X1", edi: "HP99X1", metricManual: "HP2500X1.5", metricEdi: "HP2500X1.5" },
  { type: "C", manual: "C99X1", edi: "C99X1", metricManual: "C2500X1.5", metricEdi: "C2500X1.5" },
  { type: "MC", manual: "MC99X1", edi: "MC99X1", metricManual: "MC2500X1.5", metricEdi: "MC2500X1.5" },
  { type: "L", manual: "L4X3X1/4", edi: "L4X3X.250", metricManual: "L102X76X6.4", metricEdi: "L102X76X6.4", values: { d: 3, b: 4, t: 0.25 } },
  { type: "L", manual: "L4X4X1/4", edi: "L4X4X.250", metricManual: "L102X102X6.4", metricEdi: "L102X102X6.4", values: { d: 4, b: 4, t: 0.25, H: 0.8, SwB: 4.4 } },
  { type: "2L", manual: "2L4X4X1/4", edi: "2L4X4X.250", metricManual: "2L102X102X6.4", metricEdi: "2L102X102X6.4", values: { d: 4, b: 4, t: 0.25 } },
  { type: "2L", manual: "2L4X4X1/4X3/8", edi: "2L4X4X.250X.375", metricManual: "2L102X102X6.4X9", metricEdi: "2L102X102X6.4X9", values: { d: 4, b: 4, t: 0.25 } },
  { type: "2L", manual: "2L4X3X1/4LLBB", edi: "2L4X3X.250LLBB", metricManual: "2L102X76X6.4LLBB", metricEdi: "2L102X76X6.4LLBB", values: { d: 4, b: 3, t: 0.25 } },
  { type: "2L", manual: "2L4X3X1/4SLBB", edi: "2L4X3X.250SLBB", metricManual: "2L102X76X6.4SLBB", metricEdi: "2L102X76X6.4SLBB", values: { d: 3, b: 4, t: 0.25 } },
  { type: "2L", manual: "2L4X3X1/4X3/8LLBB", edi: "2L4X3X.250X.375LLBB", metricManual: "2L102X76X6.4X9LLBB", metricEdi: "2L102X76X6.4X9LLBB", values: { d: 4, b: 3, t: 0.25 } },
  { type: "WT", manual: "WT99X1", edi: "WT99X1", metricManual: "WT2500X1.5", metricEdi: "WT2500X1.5", flag: "F" },
  { type: "MT", manual: "MT99X1", edi: "MT99X1", metricManual: "MT2500X1.5", metricEdi: "MT2500X1.5", flag: "F" },
  { type: "ST", manual: "ST99X1", edi: "ST99X1", metricManual: "ST2500X1.5", metricEdi: "ST2500X1.5" },
  { type: "HSS", form: "rectangular", manual: "HSS99X55X1/4", edi: "HSS99X55X.250", metricManual: "HSS2500X1400X6.4", metricEdi: "HSS2500X1400X6.4" },
  { type: "HSS", form: "square", manual: "HSS99X99X1/4", edi: "HSS99X99X.250", metricManual: "HSS2500X2500X6.4", metricEdi: "HSS2500X2500X6.4" },
  { type: "HSS", form: "round", manual: "HSS99.000X0.250", edi: "HSS99X.250", metricManual: "HSS2500X6.4", metricEdi: "HSS2500X6.4" },
  { type: "PIPE", manual: "Pipe99STD", edi: "Pipe99SCH40", metricManual: "Pipe2500STD", metricEdi: "Pipe2500STD" },
];

export function synthTable(shapes: readonly SynthShape[] = SYNTH_SHAPES, extraRows: readonly (readonly (string | undefined)[])[] = []): ShapesTable {
  return { headers: SYNTH_HEADERS, rows: [...shapes.map(synthRow), ...extraRows], firstRowNumber: 2 };
}

export { STEEL_PROPERTY_BY_KEY };
