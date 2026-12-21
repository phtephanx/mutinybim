import { compareSourcePair } from "./source-pair";
import { hssFormOf, isSteelFamily, normalizeDesignation, parseAngleDesignation, parseDoubleAngle } from "./designation";
import {
  STEEL_FAMILIES,
  STEEL_FAMILY_SPECS,
  STEEL_PROPERTY_BY_HEADER,
  STEEL_PROPERTY_BY_KEY,
  HSS_FORM_SPECS,
  type SteelFamily,
} from "./properties";
import {
  STEEL_CATALOGUE_FORMAT,
  STEEL_CATALOGUE_FORMAT_VERSION,
  type SteelCatalogueFile,
  type SteelCatalogueShape,
  type SteelCatalogueSource,
} from "./file";

/**
 * Turns the rows of a shapes spreadsheet into a catalogue file, checking as it
 * goes. This module works on text cells and needs no spreadsheet reader, so it
 * runs anywhere; `tools/import-aisc-shapes.mjs` reads the workbook and calls it.
 *
 * Rules:
 * - the header row must match the source's column glossary exactly (no
 *   unknown column, none missing, the metric block repeating the same
 *   properties as the customary block);
 * - an en dash means "does not apply to this shape"; it is never a zero. A
 *   blank cell is an error, because the source never leaves one;
 * - each family's rows must carry exactly the properties the family uses;
 * - the customary and metric blocks describe one shape and are compared, not
 *   imported twice;
 * - nothing is skipped silently: every refusal is a problem with its row.
 */

export interface ShapesTable {
  /** The header row, in column order. */
  readonly headers: readonly string[];
  /** Data rows; a cell the workbook leaves empty is `undefined`. */
  readonly rows: readonly (readonly (string | undefined)[])[];
  /** The sheet's row number of the first data row (for messages). */
  readonly firstRowNumber?: number;
}

export interface ImportOptions {
  readonly source: SteelCatalogueSource;
}

export interface ImportProblem {
  readonly severity: "error" | "warning";
  readonly code: string;
  readonly message: string;
  readonly row?: number;
  readonly designation?: string;
}

export interface CheckStat {
  readonly compared: number;
  /** Cells whose two values differ by more than rounding in the third significant digit explains. */
  readonly outsideRounding: number;
  /** Largest difference, in units of the third significant digit. */
  readonly maxUnits: number;
}

export interface ImportSummary {
  readonly recordCount: number;
  readonly blankRows: number;
  readonly byFamily: Readonly<Record<string, number>>;
  readonly uniqueManualDesignations: number;
  readonly uniqueEdiDesignations: number;
  readonly uniqueMetricDesignations: number;
  /** Designations (any naming system) that name more than one shape once normalised. */
  readonly ambiguousAliases: readonly { readonly alias: string; readonly shapes: readonly string[] }[];
  readonly hssForms: Readonly<Record<string, number>>;
  readonly doubleAngleConfigurations: Readonly<Record<string, number>>;
  readonly specialNoteCounts: Readonly<Record<string, number>>;
  readonly notApplicableCells: number;
  readonly numericCells: number;
  readonly metricAgainstCustomary: CheckStat;
  readonly identities: Readonly<Record<string, CheckStat>>;
  readonly errors: number;
  readonly warnings: number;
}

export interface ImportResult {
  /** The catalogue file; null when there is any error. */
  readonly file: SteelCatalogueFile | null;
  readonly summary: ImportSummary;
  readonly problems: readonly ImportProblem[];
}

const NOT_APPLICABLE = "–";
const NUMBER = /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/;

/** Rounds away floating-point noise in a spreadsheet's number text ("0.34499999999999997" → "0.345") without changing what a person would read. */
export function cleanNumberText(text: string): string {
  const n = Number(text);
  if (!Number.isFinite(n)) return text;
  return String(Number(n.toPrecision(12)));
}

/** Half a unit in the last printed decimal place. Fractional angle labels are exact rationals. */
function halfPrintedUnit(text: string): number {
  if (/^\d+(?:-\d+)?\/\d+$/.test(text)) return 0;
  const match = /^[-+]?(?:\d+)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(text);
  if (!match) return 0;
  const decimalPlaces = (match[1]?.length ?? 0) - Number(match[2] ?? 0);
  return 0.5 * 10 ** -decimalPlaces;
}

function dimensionsOfAngle(angle: NonNullable<ReturnType<typeof parseAngleDesignation>>): Record<"d" | "b" | "t", { value: number; token: string }> {
  // The AISC table's d and b columns are the section's leg dimensions. They
  // do not describe the total width across a double angle: spacing is not
  // added and either leg is not doubled. For unequal double angles, the
  // designation suffix determines which leg is d and which is b.
  if (angle.family === "L") {
    return {
      d: { value: angle.leg2, token: angle.tokens.leg2 },
      b: { value: angle.leg1, token: angle.tokens.leg1 },
      t: { value: angle.thickness, token: angle.tokens.thickness },
    };
  }
  if (angle.orientation === "LLBB") {
    return {
      d: { value: angle.leg1, token: angle.tokens.leg1 },
      b: { value: angle.leg2, token: angle.tokens.leg2 },
      t: { value: angle.thickness, token: angle.tokens.thickness },
    };
  }
  if (angle.orientation === "SLBB") {
    return {
      d: { value: angle.leg2, token: angle.tokens.leg2 },
      b: { value: angle.leg1, token: angle.tokens.leg1 },
      t: { value: angle.thickness, token: angle.tokens.thickness },
    };
  }
  // Equal-leg double angles have no orientation suffix.
  return {
    d: { value: angle.leg1, token: angle.tokens.leg1 },
    b: { value: angle.leg1, token: angle.tokens.leg1 },
    t: { value: angle.thickness, token: angle.tokens.thickness },
  };
}

function withinPrintedRounding(a: number, toleranceA: number, b: number, toleranceB: number): boolean {
  return Math.abs(a - b) <= toleranceA + toleranceB + Math.max(Math.abs(a), Math.abs(b), 1) * Number.EPSILON * 8;
}

class Stat {
  compared = 0;
  outside = 0;
  max = 0;
  add(units: number, allowed: number): boolean {
    this.compared++;
    this.max = Math.max(this.max, units);
    if (units > allowed) {
      this.outside++;
      return true;
    }
    return false;
  }
  done(): CheckStat {
    return { compared: this.compared, outsideRounding: this.outside, maxUnits: Math.round(this.max * 100) / 100 };
  }
}

export function importSteelShapes(table: ShapesTable, options: ImportOptions): ImportResult {
  const problems: ImportProblem[] = [];
  const err = (code: string, message: string, row?: number, designation?: string) => problems.push({ severity: "error", code, message, row, designation });
  const warn = (code: string, message: string, row?: number, designation?: string) => problems.push({ severity: "warning", code, message, row, designation });
  const headers = table.headers.map((h) => h.trim());

  // ---- columns -------------------------------------------------------------------------
  const lead = ["Type", "EDI_Std_Nomenclature", "AISC_Manual_Label", "T_F"];
  lead.forEach((h, i) => {
    if (headers[i] !== h) err("header_layout", `Column ${i + 1} should be "${h}" and is "${headers[i] ?? ""}".`);
  });
  const secondBlock = headers.indexOf("EDI_Std_Nomenclature", 2);
  if (secondBlock < 0) err("header_layout", "The metric block (a second EDI_Std_Nomenclature column) is missing.");
  const usHeaders = secondBlock > 0 ? headers.slice(4, secondBlock) : [];
  const metricHeaders = secondBlock > 0 ? headers.slice(secondBlock + 2) : [];
  if (secondBlock > 0 && headers[secondBlock + 1] !== "AISC_Manual_Label") err("header_layout", `The metric block's second column should be "AISC_Manual_Label" and is "${headers[secondBlock + 1] ?? ""}".`);
  const seenHeader = new Set<string>();
  for (const h of usHeaders) {
    if (seenHeader.has(h)) err("header_duplicate", `Column "${h}" appears twice in the customary block.`);
    seenHeader.add(h);
    if (!STEEL_PROPERTY_BY_HEADER.has(h)) err("header_unknown", `Column "${h}" is not in the property glossary; add it to the glossary before importing.`);
  }
  for (const def of STEEL_PROPERTY_BY_KEY.values()) if (!seenHeader.has(def.header)) err("header_missing", `The glossary property "${def.header}" has no column in the customary block.`);
  if (usHeaders.length !== metricHeaders.length || usHeaders.some((h, i) => h !== metricHeaders[i])) err("header_layout", "The metric block does not repeat the customary block's property columns in the same order.");
  const layoutOk = problems.every((p) => p.severity !== "error");

  const summaryEmpty = (): ImportSummary => ({
    recordCount: 0,
    blankRows: 0,
    byFamily: {},
    uniqueManualDesignations: 0,
    uniqueEdiDesignations: 0,
    uniqueMetricDesignations: 0,
    ambiguousAliases: [],
    hssForms: {},
    doubleAngleConfigurations: {},
    specialNoteCounts: {},
    notApplicableCells: 0,
    numericCells: 0,
    metricAgainstCustomary: { compared: 0, outsideRounding: 0, maxUnits: 0 },
    identities: {},
    errors: problems.filter((p) => p.severity === "error").length,
    warnings: 0,
  });
  if (!layoutOk) return { file: null, summary: summaryEmpty(), problems };

  const firstRow = table.firstRowNumber ?? 2;
  const metricStart = secondBlock + 2;
  const shapes: SteelCatalogueShape[] = [];
  const byFamily: Record<string, number> = {};
  const hssForms: Record<string, number> = {};
  const daConfigs: Record<string, number> = {};
  const notes: Record<string, number> = {};
  const manualSeen = new Map<string, number>();
  const ediSeen = new Map<string, number>();
  const metricSeen = new Map<string, number>();
  const metricStat = new Stat();
  const ident: Record<string, Stat> = {};
  const identStat = (k: string) => (ident[k] ??= new Stat());
  const aliasOwners = new Map<string, Set<string>>();
  let blankRows = 0;
  let naCells = 0;
  let numCells = 0;

  table.rows.forEach((cells, index) => {
    const row = firstRow + index;
    if (cells.every((c) => c === undefined || c.trim() === "")) {
      blankRows++;
      return;
    }
    const type = (cells[0] ?? "").trim();
    const manual = (cells[2] ?? "").trim();
    const edi = (cells[1] ?? "").trim();
    const metricEdi = (cells[secondBlock] ?? "").trim();
    const metricManual = (cells[secondBlock + 1] ?? "").trim();
    const label = manual || `row ${row}`;
    if (!isSteelFamily(type)) {
      err("family_unknown", `Type "${type}" is not one of ${STEEL_FAMILIES.join(", ")}.`, row, label);
      return;
    }
    if (!manual || !edi || !metricManual || !metricEdi) {
      err("designation_missing", "A designation (manual label, EDI name, or either metric name) is empty.", row, label);
      return;
    }
    const tf = (cells[3] ?? "").trim();
    const specialNote: "T" | "F" | null = tf === "T" || tf === "F" ? tf : tf === NOT_APPLICABLE ? null : null;
    if (tf !== "T" && tf !== "F" && tf !== NOT_APPLICABLE) err("flag_invalid", `T_F is "${tf}"; expected T, F or "${NOT_APPLICABLE}".`, row, label);
    notes[tf || "(blank)"] = (notes[tf || "(blank)"] ?? 0) + 1;

    for (const [map, name] of [[manualSeen, manual], [ediSeen, edi], [metricSeen, metricManual]] as const) {
      if (map.has(name)) err("designation_duplicate", `"${name}" appears on rows ${map.get(name)} and ${row}.`, row, label);
      else map.set(name, row);
    }
    const values: Record<string, string> = {};
    const metricValues: Record<string, string> = {};
    const customaryCells: Record<string, string> = {};
    const metricCells: Record<string, string> = {};
    const usNum: Record<string, number> = {};
    usHeaders.forEach((h, i) => {
      const def = STEEL_PROPERTY_BY_HEADER.get(h);
      if (!def) return;
      const us = cells[4 + i]?.trim();
      const me = cells[metricStart + i]?.trim();
      if (us === undefined || us === "" || me === undefined || me === "") {
        err("cell_blank", `Column "${h}" is blank; the source marks a property that does not apply with "${NOT_APPLICABLE}".`, row, label);
        return;
      }
      if ((us === NOT_APPLICABLE) !== (me === NOT_APPLICABLE)) {
        err("block_mismatch", `Column "${h}" is "${us}" in the customary block and "${me}" in the metric block.`, row, label);
        return;
      }
      if (us === NOT_APPLICABLE) {
        naCells++;
        return;
      }
      if (!NUMBER.test(us) || !NUMBER.test(me)) {
        err("cell_not_numeric", `Column "${h}" is "${us}" / "${me}", not a number.`, row, label);
        return;
      }
      numCells++;
      values[def.key] = cleanNumberText(us);
      metricValues[def.key] = cleanNumberText(me);
      customaryCells[def.key] = us;
      metricCells[def.key] = me;
      usNum[def.key] = Number(values[def.key]);
    });

    // Properties the family uses, and no others.
    const spec = STEEL_FAMILY_SPECS[type];
    let required = [...spec.required];
    let optional = [...spec.optional];
    let form: string | null = null;
    if (type === "HSS") {
      const f = hssFormOf({ OD: usNum.OD, Ht: usNum.Ht, B: usNum.B });
      if (f === null) err("hss_form", "An HSS must carry an outside diameter (round) or overall depth and width (rectangular, square), and not both.", row, label);
      else {
        form = f;
        hssForms[f] = (hssForms[f] ?? 0) + 1;
        required = [...required, ...HSS_FORM_SPECS[f].required];
        optional = [...optional, ...HSS_FORM_SPECS[f].optional];
        if (f === "rectangular" && (usNum.Ht ?? 0) < (usNum.B ?? 0)) err("hss_form", "A rectangular HSS lists its longer wall as Ht.", row, label);
      }
    }
    const allowed = new Set([...required, ...optional]);
    for (const k of required) if (!(k in values)) err("property_missing", `${type} shapes carry "${STEEL_PROPERTY_BY_KEY.get(k)?.header ?? k}" and this row does not.`, row, label);
    for (const k of Object.keys(values)) if (!allowed.has(k)) err("property_unexpected", `${type} shapes do not use "${STEEL_PROPERTY_BY_KEY.get(k)?.header ?? k}" and this row carries it.`, row, label);

    if (type === "L" || type === "2L") {
      const customaryAngle = parseAngleDesignation(manual);
      const metricAngle = parseAngleDesignation(metricManual);
      const expectedFamily = type;
      if (!customaryAngle || customaryAngle.family !== expectedFamily) {
        const code = type === "2L" ? "double_angle_designation" : "angle_designation";
        err(code, `Customary designation "${manual}" is not a valid ${type} designation with ordered legs and thickness${type === "2L" ? ", optional spacing, and the required LLBB/SLBB orientation for unequal legs" : ""}.`, row, label);
      }
      if (!metricAngle || metricAngle.family !== expectedFamily) {
        err("angle_metric_designation", `Metric designation "${metricManual}" is not a valid ${type} designation with compatible dimensions.`, row, label);
      }
      if (customaryAngle?.family === expectedFamily && metricAngle?.family === expectedFamily) {
        if (type === "2L") {
          const da = parseDoubleAngle(manual);
          if (da) daConfigs[da.configuration] = (daConfigs[da.configuration] ?? 0) + 1;
          if (customaryAngle.orientation !== metricAngle.orientation) {
            err("angle_orientation", `The customary designation is ${customaryAngle.orientation ?? "equal-leg/no orientation"} but the metric designation is ${metricAngle.orientation ?? "equal-leg/no orientation"}.`, row, label);
          }
        }

        const compareDesignationDimensions = (name: "leg 1" | "leg 2" | "thickness" | "spacing", customaryValue: number, metricValue: number, metricToken: string | undefined) => {
          const customaryTolerance = 0;
          const metricToleranceInches = metricToken === undefined ? 0 : halfPrintedUnit(metricToken) / 25.4;
          // AISC v16 publishes 9 mm as the metric nominal spacing paired with
          // 3/8 in in its double-angle designations. Keep this alias narrow;
          // it does not permit a general 0.55 mm designation mismatch.
          const nominalThreeEighthSpacing = name === "spacing" && customaryValue === 3 / 8 && metricValue === 9;
          if (!nominalThreeEighthSpacing && !withinPrintedRounding(customaryValue, customaryTolerance, metricValue / 25.4, metricToleranceInches)) {
            err("angle_designation_mismatch", `The inch designation "${manual}" and millimetre designation "${metricManual}" disagree on ${name}.`, row, label);
          }
        };
        compareDesignationDimensions("leg 1", customaryAngle.leg1, metricAngle.leg1, metricAngle.tokens.leg1);
        compareDesignationDimensions("leg 2", customaryAngle.leg2, metricAngle.leg2, metricAngle.tokens.leg2);
        compareDesignationDimensions("thickness", customaryAngle.thickness, metricAngle.thickness, metricAngle.tokens.thickness);
        compareDesignationDimensions("spacing", customaryAngle.spacing, metricAngle.spacing, metricAngle.tokens.spacing);

        const checkTabulatedDimensions = (angle: NonNullable<typeof customaryAngle>, cells: Record<string, string>, isMetric: boolean, unitName: "customary" | "metric") => {
          const expected = dimensionsOfAngle(angle);
          for (const key of ["d", "b", "t"] as const) {
            const rawCell = cells[key];
            if (rawCell === undefined || !NUMBER.test(rawCell)) continue;
            // Workbook XML may serialize a displayed decimal as binary noise
            // (for example 1.1299999999999999). Validate using the same
            // precision-normalized text retained in the catalogue.
            const cell = cleanNumberText(rawCell);
            const dimension = expected[key];
            const value = Number(cell);
            // Thickness in the metric table is the conversion of the printed
            // customary thickness, while the metric designation is nominal.
            // Comparing those two numbers directly rejects valid rows such as
            // 1-1/8 in -> 28.6 mm (table values 1.13 in -> 28.7 mm). The
            // customary thickness is checked against its printed precision;
            // the existing customary/metric reconciliation checks the block.
            if (key === "t" && isMetric) continue;
            const designationTolerance = isMetric ? halfPrintedUnit(dimension.token) : 0;
            if (!withinPrintedRounding(dimension.value, designationTolerance, value, halfPrintedUnit(cell))) {
              err("angle_tabulated_dimension", `The ${unitName} ${key} dimension is ${cell}; the ${angle.orientation ?? "equal/single-angle"} designation implies ${dimension.value.toPrecision(6)} ${isMetric ? "mm" : "in"} after rounding.`, row, label);
            }
          }
        };
        checkTabulatedDimensions(customaryAngle, customaryCells, false, "customary");
        checkTabulatedDimensions(metricAngle, metricCells, true, "metric");
      }
    }

    // Customary against metric, property by property.
    for (const [key, v] of Object.entries(values)) {
      const def = STEEL_PROPERTY_BY_KEY.get(key);
      const mv = metricValues[key];
      if (!def || mv === undefined) continue;
      const { expected, difference, limit } = compareSourcePair(def, v, mv);
      if (metricStat.add(difference, limit)) {
        const unit = def.metric?.unit ?? "kg/m";
        const printed = def.metric ? `${mv} × ${def.metric.scale}` : mv;
        warn("metric_differs", `"${def.header}" ${v} ${def.metric ? def.unit : "lb/ft"} is ${expected.toPrecision(4)} ${unit}; the metric block says ${printed} ${unit}.`, row, label);
      }
    }

    // Identities that must hold within the printing's rounding.
    const rel = (a: number, b: number) => (Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b), 1e-12)) * 100;
    const ident2 = (name: string, a: number | undefined, b: number | undefined, tolPct: number) => {
      if (a === undefined || b === undefined) return;
      if (identStat(name).add(rel(a, b), tolPct)) warn("identity_differs", `${name}: ${a.toPrecision(4)} against ${b.toPrecision(4)} differ by ${rel(a, b).toFixed(1)} %.`, row, label);
    };
    if (usNum.A !== undefined && usNum.Ix !== undefined && usNum.rx !== undefined) ident2("Ix = A·rx²", usNum.Ix, usNum.A * usNum.rx ** 2, 2.5);
    if (type !== "2L" && usNum.A !== undefined && usNum.Iy !== undefined && usNum.ry !== undefined) ident2("Iy = A·ry²", usNum.Iy, usNum.A * usNum.ry ** 2, 2.5);
    if (usNum.ho !== undefined && usNum.d !== undefined && usNum.tf !== undefined) ident2("ho = d − tf", usNum.ho, usNum.d - usNum.tf, 1.5);
    if (usNum.rts !== undefined && usNum.Iy !== undefined && usNum.Cw !== undefined && usNum.Sx !== undefined) ident2("rts² = √(Iy·Cw)/Sx", usNum.rts ** 2, Math.sqrt(usNum.Iy * usNum.Cw) / usNum.Sx, 3);

    byFamily[type] = (byFamily[type] ?? 0) + 1;
    for (const alias of [manual, edi, metricManual, metricEdi]) {
      const k = normalizeDesignation(alias);
      let s = aliasOwners.get(k);
      if (!s) aliasOwners.set(k, (s = new Set()));
      s.add(manual);
    }
    void form;
    shapes.push({ type, manual, edi, metricManual, metricEdi, specialNote, values, metricValues, propertyVerification: {}, legacyPropertyVerification: {} });
  });

  if (shapes.length === 0 && !problems.some((p) => p.severity === "error")) err("no_rows", "The table has no shape rows.");
  const ambiguous = [...aliasOwners.entries()].filter(([, s]) => s.size > 1).map(([alias, s]) => ({ alias, shapes: [...s].sort() })).sort((a, b) => (a.alias < b.alias ? -1 : 1));

  const identities: Record<string, CheckStat> = {};
  for (const [k, v] of Object.entries(ident)) identities[k] = v.done();
  const errors = problems.filter((p) => p.severity === "error").length;
  const summary: ImportSummary = {
    recordCount: shapes.length,
    blankRows,
    byFamily,
    uniqueManualDesignations: manualSeen.size,
    uniqueEdiDesignations: ediSeen.size,
    uniqueMetricDesignations: metricSeen.size,
    ambiguousAliases: ambiguous,
    hssForms,
    doubleAngleConfigurations: daConfigs,
    specialNoteCounts: notes,
    notApplicableCells: naCells,
    numericCells: numCells,
    metricAgainstCustomary: metricStat.done(),
    identities,
    errors,
    warnings: problems.length - errors,
  };
  if (errors > 0) return { file: null, summary, problems };
  const file: SteelCatalogueFile = {
    format: STEEL_CATALOGUE_FORMAT,
    version: STEEL_CATALOGUE_FORMAT_VERSION,
    source: options.source,
    shapes,
  };
  return { file, summary, problems };
}

export type { SteelFamily };
