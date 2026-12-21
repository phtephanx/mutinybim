import { lookupTable, lookupTableProblems, lookupTableSchema, type LookupTable } from "@permitzip/bim-kernel/policy";
import { HSS_FORM_SPECS, STEEL_FAMILIES, STEEL_FAMILY_SPECS, STEEL_PROPERTY_DEFS, STEEL_PROPERTY_BY_KEY, type SteelFamily } from "./properties";
import {
  STEEL_CATALOGUE_FORMAT_VERSION,
  legacySteelPropertyVerificationSchema,
  steelCatalogueFileSchema,
  steelPropertyVerificationSchema,
  type SteelCatalogueFile,
  type SteelCatalogueShape,
  type SteelPropertyVerification,
  type LegacySteelPropertyVerification,
} from "./file";
import { SteelCatalogue } from "./catalogue";
import { hssFormOf, parseAngleDesignation } from "./designation";

/** The firm/project lookup-table slot used by structural section-property consumers. */
export const STEEL_SECTIONS_TABLE_SLOT = "struct.steel_sections";

const BASE_COLUMNS = [
  { key: "record", label: "Record" },
  { key: "family", label: "Shape family" },
  { key: "manual", label: "Manual designation" },
  { key: "edi", label: "EDI designation" },
  { key: "metric_manual", label: "Metric manual designation" },
  { key: "metric_edi", label: "Metric EDI designation" },
  { key: "special_note", label: "Special note" },
  { key: "source_publication", label: "Source publication" },
  { key: "source_release", label: "Source release" },
  { key: "source_consistent_with", label: "Consistent with" },
  { key: "source_release_date", label: "Source release date" },
  { key: "source_notice", label: "Source notice" },
  { key: "verification_state", label: "Verification model" },
  { key: "verification_note", label: "Legacy verification note" },
] as const;

const NUMBER_TEXT = /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/;

export interface SteelCatalogueLookupTableOptions {
  readonly id?: string;
  readonly name?: string;
  readonly stages?: readonly string[];
}

export type SteelCatalogueScope = "inline" | "project" | "firm";

export type SteelCatalogueSelection =
  | { readonly ok: true; readonly table: LookupTable; readonly catalogue: SteelCatalogue; readonly scope: SteelCatalogueScope }
  | { readonly ok: false; readonly message: string };

export interface SteelCatalogueSources {
  /** Explicit payload takes precedence; malformed or unverified inline data never falls back. */
  readonly inline?: unknown;
  readonly project?: readonly LookupTable[];
  readonly firm?: readonly LookupTable[];
  readonly stage?: string;
}

function propertyColumns(keys: readonly string[], includeLegacyEvidence: boolean): LookupTable["columns"] {
  const columns: LookupTable["columns"][number][] = [];
  for (const key of keys) {
    const def = STEEL_PROPERTY_BY_KEY.get(key);
    if (!def) throw new Error(`The steel catalogue contains unknown property "${key}".`);
    columns.push(
      { key: `customary:${key}`, label: `${def.header} (customary)`, unit: def.unit },
      { key: `metric:${key}`, label: `${def.header} (metric)`, unit: def.metric?.unit ?? "kg/m" },
      { key: `verification:${key}`, label: `${def.header} property verification evidence` },
    );
    if (includeLegacyEvidence) columns.push({ key: `legacy-verification:${key}`, label: `${def.header} legacy verification evidence` });
  }
  return columns;
}

function orderedPropertyKeys(file: SteelCatalogueFile): string[] {
  const present = new Set<string>();
  for (const shape of file.shapes) {
    if (!STEEL_FAMILIES.includes(shape.type as SteelFamily)) throw new Error(`${shape.manual}: unknown steel shape family ${shape.type}.`);
    for (const key of Object.keys(shape.values)) present.add(key);
    for (const key of Object.keys(shape.metricValues)) present.add(key);
  }
  return STEEL_PROPERTY_DEFS.map((p) => p.key).filter((key) => present.has(key));
}

/**
 * Encode the imported catalogue as the existing `lookup_table` item shape.
 * One metadata row preserves source and legacy notes; each shape row preserves
 * every designation, raw customary/metric value and property-level evidence.
 * Units live on the property's columns, as required by the lookup-table contract.
 */
export function steelCatalogueToLookupTable(input: unknown, options: SteelCatalogueLookupTableOptions = {}): LookupTable {
  const file = steelCatalogueFileSchema.parse(input);
  if (file.shapes.length === 0) throw new Error("The steel catalogue has no shapes to store in the lookup table.");
  // Also applies the catalogue's duplicate manual-label check before data is published.
  new SteelCatalogue(file);
  const keys = orderedPropertyKeys(file);
  if (keys.length === 0) throw new Error("The steel catalogue has no tabulated properties to store.");
  const includeLegacyEvidence = file.shapes.some((shape) => Object.keys(shape.legacyPropertyVerification).length > 0);
  for (const shape of file.shapes) {
    for (const key of keys) {
      const hasCustomary = Object.hasOwn(shape.values, key);
      const hasMetric = Object.hasOwn(shape.metricValues, key);
      if (hasCustomary !== hasMetric) throw new Error(`${shape.manual}: ${key} must have both customary and metric values, or neither.`);
      for (const raw of [shape.values[key], shape.metricValues[key]]) {
        if (raw !== undefined && (!NUMBER_TEXT.test(raw) || !Number.isFinite(Number(raw)))) {
          throw new Error(`${shape.manual}: ${key} has a non-numeric catalogue value "${raw}".`);
        }
      }
    }
  }

  const columns: LookupTable["columns"] = [...BASE_COLUMNS, ...propertyColumns(keys, includeLegacyEvidence)];
  const metadata = new Map<string, string | null>([
    ["record", "catalogue"],
    ["source_publication", file.source.publication],
    ["source_release", file.source.release],
    ["source_consistent_with", file.source.consistentWith ?? null],
    ["source_release_date", file.source.releaseDate ?? null],
    ["source_notice", file.source.notice ?? null],
    ["verification_state", "property-level"],
    ["verification_note", file.legacyVerificationNote ?? null],
  ]);
  const rows: (string | number | null)[][] = [columns.map((column) => metadata.get(column.key) ?? null)];
  for (const shape of file.shapes) {
    const row: (string | number | null)[] = columns.map(() => null);
    const set = (key: string, value: string | null) => {
      const index = columns.findIndex((column) => column.key === key);
      if (index >= 0) row[index] = value;
    };
    set("record", "shape");
    set("family", shape.type);
    set("manual", shape.manual);
    set("edi", shape.edi);
    set("metric_manual", shape.metricManual);
    set("metric_edi", shape.metricEdi);
    set("special_note", shape.specialNote);
    for (const key of keys) {
      set(`customary:${key}`, shape.values[key] ?? null);
      set(`metric:${key}`, shape.metricValues[key] ?? null);
      set(`verification:${key}`, shape.propertyVerification[key] ? JSON.stringify(shape.propertyVerification[key]) : null);
      if (includeLegacyEvidence) set(`legacy-verification:${key}`, shape.legacyPropertyVerification[key] ? JSON.stringify(shape.legacyPropertyVerification[key]) : null);
    }
    rows.push(row);
  }
  return lookupTableSchema.parse({
    id: options.id ?? STEEL_SECTIONS_TABLE_SLOT,
    slot: STEEL_SECTIONS_TABLE_SLOT,
    name: options.name ?? "Structural steel sections",
    columns,
    rows,
    citation: {
      source: file.source.publication,
      ...(file.source.consistentWith ? { section: file.source.consistentWith } : {}),
      edition: file.source.release,
    },
    ...(options.stages ? { stages: [...options.stages] } : {}),
  });
}

function rowsToFile(table: LookupTable): { readonly file: SteelCatalogueFile | null; readonly problems: readonly string[] } {
  const problems = [...lookupTableProblems(table)];
  if (table.slot !== STEEL_SECTIONS_TABLE_SLOT) problems.push(`The table slot must be ${STEEL_SECTIONS_TABLE_SLOT}.`);
  const base = BASE_COLUMNS.map((c) => c.key);
  if (table.columns.length < base.length) problems.push("The steel section table is missing its metadata or designation columns.");
  for (let i = 0; i < base.length; i++) {
    if (table.columns[i]?.key !== base[i]) problems.push(`Column ${i + 1} must be ${base[i]}.`);
  }
  const propertyKeys = new Set<string>();
  const propertyColumnIndexes = new Map<string, { customary?: number; metric?: number; verification?: number; legacyVerification?: number }>();
  table.columns.slice(base.length).forEach((column, offset) => {
    const match = /^(customary|metric|verification|legacy-verification):(.+)$/.exec(column.key);
    const index = base.length + offset;
    if (!match) {
      problems.push(`Unknown steel section table column ${column.key}.`);
      return;
    }
    const def = STEEL_PROPERTY_BY_KEY.get(match[2] ?? "");
    if (!def) {
      problems.push(`Unknown steel section property ${match[2] ?? ""}.`);
      return;
    }
    const expectedUnit = match[1] === "customary" ? def.unit : def.metric?.unit ?? "kg/m";
    if ((match[1] === "customary" || match[1] === "metric") && column.unit !== expectedUnit) problems.push(`${column.key} must use ${expectedUnit}.`);
    if ((match[1] === "verification" || match[1] === "legacy-verification") && column.unit !== undefined) problems.push(`${column.key} must not declare a physical unit.`);
    const entry = propertyColumnIndexes.get(def.key) ?? {};
    if (match[1] === "customary") entry.customary = index;
    else if (match[1] === "metric") entry.metric = index;
    else if (match[1] === "verification") entry.verification = index;
    else entry.legacyVerification = index;
    propertyColumnIndexes.set(def.key, entry);
    propertyKeys.add(def.key);
  });
  for (const [key, columns] of propertyColumnIndexes) {
    if (columns.customary === undefined || columns.metric === undefined) problems.push(`${key} must have both customary and metric columns.`);
  }
  if (table.rows.length < 2) problems.push("The steel section table needs one metadata row and at least one shape row.");
  if (problems.length > 0) return { file: null, problems };

  const columnIndex = new Map(table.columns.map((column, index) => [column.key, index]));
  const cell = (row: readonly (string | number | null)[], key: string) => row[columnIndex.get(key) ?? -1] ?? null;
  const metadataRow = table.rows[0] ?? [];
  if (cell(metadataRow, "record") !== "catalogue") problems.push("The first row must be the catalogue metadata row.");
  for (const key of ["family", "manual", "edi", "metric_manual", "metric_edi", "special_note"]) {
    if (cell(metadataRow, key) !== null) problems.push(`The metadata row must leave ${key} empty.`);
  }
  const stringCell = (row: readonly (string | number | null)[], key: string, required = false): string | undefined => {
    const value = cell(row, key);
    if (value === null && !required) return undefined;
    if (typeof value !== "string" || (required && value.trim() === "")) {
      problems.push(`${key} must be ${required ? "a non-empty string" : "a string or empty"}.`);
      return undefined;
    }
    return value;
  };
  const publication = stringCell(metadataRow, "source_publication", true);
  const release = stringCell(metadataRow, "source_release", true);
  const consistentWith = stringCell(metadataRow, "source_consistent_with");
  const releaseDate = stringCell(metadataRow, "source_release_date");
  const notice = stringCell(metadataRow, "source_notice");
  const verificationState = stringCell(metadataRow, "verification_state", true);
  const verificationNote = stringCell(metadataRow, "verification_note");
  if (verificationState !== "property-level" && verificationState !== "unverified" && verificationState !== "attested") {
    problems.push("verification_state must be property-level, unverified or a legacy attested marker.");
  }
  if (table.citation.source !== publication || table.citation.edition !== release || table.citation.section !== consistentWith) {
    problems.push("The table citation does not match its source metadata row.");
  }

  const shapes: SteelCatalogueShape[] = [];
  for (const row of table.rows.slice(1)) {
    if (cell(row, "record") !== "shape") {
      problems.push("Every row after the metadata row must be a shape row.");
      continue;
    }
    for (const key of ["source_publication", "source_release", "source_consistent_with", "source_release_date", "source_notice", "verification_state", "verification_note"]) {
      if (cell(row, key) !== null) problems.push(`Shape rows must leave ${key} empty.`);
    }
    const family = stringCell(row, "family", true);
    const manual = stringCell(row, "manual", true);
    const edi = stringCell(row, "edi", true);
    const metricManual = stringCell(row, "metric_manual", true);
    const metricEdi = stringCell(row, "metric_edi", true);
    const specialNoteValue = cell(row, "special_note");
    if (specialNoteValue !== null && specialNoteValue !== "T" && specialNoteValue !== "F") problems.push(`${manual ?? "Shape row"}: special_note must be T, F or empty.`);
    if (!family || !manual || !edi || !metricManual || !metricEdi || !STEEL_FAMILIES.includes(family as SteelFamily)) {
      if (family && !STEEL_FAMILIES.includes(family as SteelFamily)) problems.push(`${manual ?? "Shape row"}: unknown shape family ${family}.`);
      continue;
    }
    const values: Record<string, string> = {};
    const metricValues: Record<string, string> = {};
    const propertyVerification: Record<string, SteelPropertyVerification> = {};
    const legacyPropertyVerification: Record<string, LegacySteelPropertyVerification> = {};
    let allowed = [...STEEL_FAMILY_SPECS[family as SteelFamily].required, ...STEEL_FAMILY_SPECS[family as SteelFamily].optional];
    for (const key of propertyKeys) {
      const columns = propertyColumnIndexes.get(key);
      if (columns?.customary === undefined || columns.metric === undefined) continue;
      const raw = row[columns.customary] ?? null;
      const metricRaw = row[columns.metric] ?? null;
      if ((raw === null) !== (metricRaw === null)) {
        problems.push(`${manual}: ${key} must have both customary and metric values, or neither.`);
        continue;
      }
      if (raw === null) continue;
      if ((typeof raw !== "string" && typeof raw !== "number") || (typeof metricRaw !== "string" && typeof metricRaw !== "number")) {
        problems.push(`${manual}: ${key} values must be numeric text or numbers.`);
        continue;
      }
      const rawText = String(raw);
      const metricText = String(metricRaw);
      if (!NUMBER_TEXT.test(rawText) || !Number.isFinite(Number(rawText)) || !NUMBER_TEXT.test(metricText) || !Number.isFinite(Number(metricText))) {
        problems.push(`${manual}: ${key} values must be finite numbers.`);
        continue;
      }
      values[key] = rawText;
      metricValues[key] = metricText;
      const evidenceCell = columns.verification === undefined ? null : row[columns.verification] ?? null;
      if (evidenceCell !== null) {
        if (typeof evidenceCell !== "string") {
          problems.push(`${manual}: ${key} verification evidence must be JSON text.`);
          continue;
        }
        let evidenceJson: unknown;
        try {
          evidenceJson = JSON.parse(evidenceCell);
        } catch {
          problems.push(`${manual}: ${key} verification evidence is not valid JSON.`);
          continue;
        }
        const evidence = steelPropertyVerificationSchema.safeParse(evidenceJson);
        if (!evidence.success) {
          problems.push(`${manual}: ${key} verification evidence is invalid: ${evidence.error.issues.map((issue) => issue.message).join("; ")}`);
          continue;
        }
        propertyVerification[key] = evidence.data;
      }
      const legacyCell = columns.legacyVerification === undefined ? null : row[columns.legacyVerification] ?? null;
      if (legacyCell !== null) {
        if (typeof legacyCell !== "string") {
          problems.push(`${manual}: ${key} legacy verification evidence must be JSON text.`);
          continue;
        }
        let legacyJson: unknown;
        try {
          legacyJson = JSON.parse(legacyCell);
        } catch {
          problems.push(`${manual}: ${key} legacy verification evidence is not valid JSON.`);
          continue;
        }
        const legacyEvidence = legacySteelPropertyVerificationSchema.safeParse(legacyJson);
        if (!legacyEvidence.success) {
          problems.push(`${manual}: ${key} legacy verification evidence is invalid: ${legacyEvidence.error.issues.map((issue) => issue.message).join("; ")}`);
          continue;
        }
        legacyPropertyVerification[key] = legacyEvidence.data;
      }
    }
    if (family === "HSS") {
      const numeric = Object.fromEntries(Object.entries(values).map(([key, raw]) => [key, Number(raw)]));
      const form = hssFormOf({ OD: numeric.OD, Ht: numeric.Ht, B: numeric.B });
      if (form) allowed = [...allowed, ...HSS_FORM_SPECS[form].required, ...HSS_FORM_SPECS[form].optional];
    }
    for (const key of Object.keys(values)) if (!allowed.includes(key)) problems.push(`${manual}: ${key} does not apply to family ${family}.`);
    if (family === "L" || family === "2L") {
      const customaryAngle = parseAngleDesignation(manual);
      const metricAngle = parseAngleDesignation(metricManual);
      if (!customaryAngle || customaryAngle.family !== family) problems.push(`${manual}: invalid ${family} customary angle designation.`);
      if (!metricAngle || metricAngle.family !== family) problems.push(`${manual}: invalid ${family} metric angle designation.`);
      if (family === "2L" && customaryAngle?.family === "2L" && metricAngle?.family === "2L" && customaryAngle.orientation !== metricAngle.orientation) {
        problems.push(`${manual}: customary and metric double-angle orientations do not match.`);
      }
    }
    shapes.push({
      type: family,
      manual,
      edi,
      metricManual,
      metricEdi,
      specialNote: specialNoteValue as "T" | "F" | null,
      values,
      metricValues,
      propertyVerification,
      legacyPropertyVerification,
    });
  }
  if (!publication || !release || !verificationState) problems.push("The catalogue metadata row is incomplete.");
  if (problems.length > 0) return { file: null, problems };
  const parsed = steelCatalogueFileSchema.safeParse({
    format: "mutinybim.steel-shapes",
    version: STEEL_CATALOGUE_FORMAT_VERSION,
    source: { publication, release, ...(consistentWith ? { consistentWith } : {}), ...(releaseDate ? { releaseDate } : {}), ...(notice ? { notice } : {}) },
    ...(verificationNote ? { legacyVerificationNote: verificationNote } : {}),
    shapes,
  });
  if (!parsed.success) return { file: null, problems: parsed.error.issues.map((issue) => `${issue.path.join(".") || "catalogue"}: ${issue.message}`) };
  try {
    new SteelCatalogue(parsed.data);
  } catch (err) {
    return { file: null, problems: [err instanceof Error ? err.message : String(err)] };
  }
  return { file: parsed.data, problems: [] };
}

/** Domain-specific validation for a table accepted at a calc or script boundary. */
export function steelCatalogueTableProblems(input: unknown): readonly string[] {
  const parsed = lookupTableSchema.safeParse(input);
  if (!parsed.success) return parsed.error.issues.map((issue) => `${issue.path.join(".") || "table"}: ${issue.message}`);
  return rowsToFile(parsed.data).problems;
}

/** Rebuild the existing typed catalogue contract from a selected lookup table. */
export function steelCatalogueFromLookupTable(input: unknown): SteelCatalogue {
  const parsed = lookupTableSchema.safeParse(input);
  if (!parsed.success) throw new Error(`The steel section table is invalid: ${parsed.error.issues.map((issue) => issue.message).join("; ")}`);
  const converted = rowsToFile(parsed.data);
  if (!converted.file) throw new Error(`The steel section table is invalid: ${converted.problems.join("; ")}`);
  return new SteelCatalogue(converted.file);
}

/** Select inline data first, then use MutinyBIM's normal project-over-firm lookup-table rule. */
export function steelCatalogueFromSources(sources: SteelCatalogueSources): SteelCatalogueSelection {
  if (sources.inline !== undefined) {
    try {
      const table = lookupTableSchema.parse(sources.inline);
      return { ok: true, table, catalogue: steelCatalogueFromLookupTable(table), scope: "inline" };
    } catch (err) {
      return { ok: false, message: `The explicit structural steel catalogue was refused: ${err instanceof Error ? err.message : String(err)}` };
    }
  }
  const table = lookupTable(STEEL_SECTIONS_TABLE_SLOT, sources.stage, sources);
  if (!table) return { ok: false, message: `No ${STEEL_SECTIONS_TABLE_SLOT} table is available in the project or firm library.` };
  try {
    return {
      ok: true,
      table,
      catalogue: steelCatalogueFromLookupTable(table),
      scope: sources.project?.includes(table) ? "project" : "firm",
    };
  } catch (err) {
    return { ok: false, message: `The ${sources.project?.includes(table) ? "project" : "firm"} structural steel catalogue was refused: ${err instanceof Error ? err.message : String(err)}` };
  }
}
