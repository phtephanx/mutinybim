import { z } from "zod";
import type { TrackedReader } from "../model";
import { asElementId, type ElementId } from "../types";
import type { KeynotesTableSpec } from "../annotation/keynotes";
import { cleanSheetTableGraphics, keynoteBadgeShapeSchema, sheetTableGraphicsSchema, type SheetTableGraphics } from "../drawing/table-graphics";
import { ELEMENT_ID_MAX_LENGTH } from "../ids";
/**
 * Computed tables on a field block (r2-ventilation §4): a field block is one
 * subject's text template and can't repeat a line per space or per fan, so a
 * table names which computed table it is. One discriminated union; each kind's
 * renderer (table-block.ts) returns a `RenderedBlock`, so hashing,
 * freeze-at-issue and "changed since" are unchanged. The block's template is
 * then its caption for the editor. Blocks without `table` render exactly as
 * before (same text, same hash). This file holds the spec only (no renderer
 * imports), so the command schemas stay light.
 */

/** The outdoor-air and pressurization tables' specs: stored on a field block whether or not Mechanical is loaded, so the kernel owns their shape. */
export type AirTableScope = { readonly kind: "model" } | { readonly kind: "level"; readonly levelId: ElementId } | { readonly kind: "zone"; readonly zoneId: ElementId };

export interface VentilationTableSpec {
  readonly kind: "ventilation";
  readonly scope: AirTableScope;
}

export interface PressurizationTableSpec {
  readonly kind: "pressurization";
  readonly scope: AirTableScope;
}

export interface ThermalLoadsTableSpec {
  readonly kind: "mech.thermal_loads_table";
  readonly scope: AirTableScope;
}

export interface PsychrometricCoilTableSpec {
  readonly kind: "mech.psychrometric_coil_table";
  readonly scope: AirTableScope;
}

export interface BuildingEnvelopeTableSpec {
  readonly kind: "mech.building_envelope_table";
  readonly scope: AirTableScope;
}

export interface LoadAssumptionsTableSpec {
  readonly kind: "mech.load_assumptions_table";
  readonly scope: AirTableScope;
}

/** The parts of a load calculation report, in the order they are printed. */
export const LOAD_REPORT_SECTIONS = ["summary", "rooms", "assumptions"] as const;
export type LoadReportSection = (typeof LOAD_REPORT_SECTIONS)[number];

/** One part of the load calculation report. A long room list goes on over several blocks, each with the next `page`. */
export interface LoadReportTableSpec {
  readonly kind: "mech.load_report_table";
  readonly scope: AirTableScope;
  readonly section: LoadReportSection;
  /** Which page of the section, from 1 (absent: the first). */
  readonly page?: number;
}

/** The gas schedule's spec: stored on a field block whether or not Plumbing and gas is loaded, so the kernel owns its shape. */
export type GasTableScope = { readonly kind: "model" } | { readonly kind: "level"; readonly levelId: ElementId } | { readonly kind: "zone"; readonly zoneId: ElementId };

export interface GasTableSpec {
  readonly kind: "gas";
  readonly scope: GasTableScope;
}

/** Live model-driven legend (active routed systems + placed part symbols), discipline-neutral and fully configurable. */
export type LegendGroupBy = "section" | "category" | "system" | "none";
export type LegendSortBy = "name" | "mark" | "category" | "quantity";
export type LegendLineSeparator = "solid" | "hairline" | "none";
export type LegendRiseDropKind = "elbow_up" | "elbow_down" | "tee_up" | "tee_down" | "up_and_down";
export type LegendRiseDropDetail = "auto" | "single_line" | "double_line";

export interface LegendTableSpec {
  readonly kind: "legend";
  /** Optional discipline filter (e.g. a registered discipline id); absent includes all disciplines. */
  readonly discipline?: string;
  /** Include active routed systems: `true` (default), `false` (hide), or an array of system ids / service kinds to include. */
  readonly includeSystems?: boolean | readonly string[];
  /** Include vertical run rise/drop/tee transition symbols: `true` (default — auto-detected from active runs/fittings), `false` (hide), or an explicit list of symbol kinds. */
  readonly includeRiseDrop?: boolean | readonly LegendRiseDropKind[];
  /** Line representation for rise/drop symbols (`"auto"` detects single-line vs double-line and round vs rectangular from model runs). */
  readonly riseDropDetail?: LegendRiseDropDetail;
  /** Include placed part symbols (default true). */
  readonly includeParts?: boolean;
  /** Optional allowlist of part or view category ids to include in the symbol list. */
  readonly includeCategories?: readonly string[];
  /** Optional denylist of part or view category ids to exclude from the symbol list. */
  readonly excludeCategories?: readonly string[];
  /** Show live instance quantity column on placed symbols (default false). */
  readonly showQuantities?: boolean;
  /** Grouping mode for legend entries (default "section"). */
  readonly groupBy?: LegendGroupBy;
  /** Sort key within each group (default "name"). */
  readonly sortBy?: LegendSortBy;
  /** Show descriptive type names alongside marks/symbols (default true). */
  readonly showDescriptions?: boolean;
  /** Row divider style between entries (default "hairline"). */
  readonly lineSeparator?: LegendLineSeparator;
  /** Layout column count: 1 (stacked) or 2 (side-by-side when both sections are active). */
  readonly columns?: 1 | 2;
  /** Render system line samples in black ink matching monochrome drawings (default: uses explicit colour overrides only). */
  readonly monochromeLines?: boolean;
  /** Optional shared sheet table graphics overrides. */
  readonly graphics?: SheetTableGraphics;
}

/** One CSI or general-notes section in a multi-column specification sheet block. */
export interface SpecSheetSection {
  /** Optional CSI or note section code prefix (e.g. "01 10 00" or "PART 1"). */
  readonly code?: string;
  readonly heading: string;
  readonly paragraphs: readonly string[];
}

/** Multi-column CSI specification / general notes sheet block (trade-neutral). */
export interface SpecSheetTableSpec {
  readonly kind: "spec_sheet";
  readonly title: string;
  readonly columns: 2 | 3 | 4;
  /** Horizontal gap between adjacent columns, paper mm (default 6). */
  readonly columnGapMm?: number;
  /** Maximum total block height before overflow, paper mm (absent: auto-balanced across columns). */
  readonly maxHeightMm?: number;
  /** Total outer width of the spec sheet block, paper mm (default 760). */
  readonly widthMm?: number;
  readonly sections: readonly SpecSheetSection[];
  /** Optional shared sheet table graphics overrides. */
  readonly graphics?: SheetTableGraphics;
}

export type BlockTableSpec =
  | VentilationTableSpec
  | PressurizationTableSpec
  | ThermalLoadsTableSpec
  | PsychrometricCoilTableSpec
  | BuildingEnvelopeTableSpec
  | LoadAssumptionsTableSpec
  | LoadReportTableSpec
  | GasTableSpec
  | KeynotesTableSpec
  | LegendTableSpec
  | SpecSheetTableSpec;
export type BlockTableKind = BlockTableSpec["kind"];

/** Gas loads standing on devices have no zone to read, so a gas schedule lists the model or a level. */
export const GAS_TABLE_ZONE_REFUSAL = "A gas schedule lists the whole model or one level. Pick one of those.";

const id = z.string().min(1).max(ELEMENT_ID_MAX_LENGTH);
const scope = z.discriminatedUnion("kind", [z.object({ kind: z.literal("model") }).strict(), z.object({ kind: z.literal("level"), levelId: id }).strict(), z.object({ kind: z.literal("zone"), zoneId: id }).strict()]);

/** A table as commands take it and undo restores it (ids as plain strings). */
const keynoteTable = z
  .object({
    id: z.string().trim().min(1).max(200),
    revision: z.number().int().min(1),
    name: z.string().trim().min(1).max(200),
    keynotes: z.array(z.object({ key: z.string().trim().min(1).max(24), text: z.string().trim().min(1).max(1000), group: z.string().trim().min(1).max(120).optional() }).strict()).max(5000),
  })
  .strict();

const scopedTableKind = z.enum([
  "ventilation",
  "pressurization",
  "mech.thermal_loads_table",
  "mech.psychrometric_coil_table",
  "mech.building_envelope_table",
  "mech.load_assumptions_table",
  "gas",
]);

/** Every computed table kind a field block may hold. */
export const blockTableKindSchema = z.enum([...scopedTableKind.options, "mech.load_report_table", "keynotes", "legend", "spec_sheet"]);

const specSheetSectionSchema = z
  .object({
    code: z.string().trim().min(1).max(40).optional(),
    heading: z.string().trim().min(1).max(200),
    paragraphs: z.array(z.string().trim().min(1).max(4000)).min(1).max(200).readonly(),
  })
  .strict();

export const specSheetTableInputSchema = z
  .object({
    kind: z.literal("spec_sheet"),
    title: z.string().trim().min(1).max(200),
    columns: z.union([z.literal(2), z.literal(3), z.literal(4)]),
    columnGapMm: z.number().finite().min(2).max(40).optional(),
    maxHeightMm: z.number().finite().min(40).max(1200).optional(),
    widthMm: z.number().finite().min(80).max(1200).optional(),
    sections: z.array(specSheetSectionSchema).min(1).max(100).readonly(),
    graphics: sheetTableGraphicsSchema.optional(),
  })
  .strict();

export const blockTableInputSchema = z.union([
  z.object({ kind: scopedTableKind, scope }).strict(),
  /** One part of the load calculation report. */
  z
    .object({
      kind: z.literal("mech.load_report_table"),
      scope,
      section: z.enum(LOAD_REPORT_SECTIONS),
      page: z.number().int().min(1).max(200).optional(),
    })
    .strict(),
  /** A sheet's keynote list: the keynotes on its placed views, worded by the keynote table it was given (copied). */
  z
    .object({
      kind: z.literal("keynotes"),
      sheetId: id,
      table: keynoteTable,
      keyBadge: keynoteBadgeShapeSchema.optional(),
      showGroups: z.boolean().optional(),
      showColumnHeaders: z.boolean().optional(),
      graphics: sheetTableGraphicsSchema.optional(),
    })
    .strict(),
  /** Live model-driven legend: active routed systems and placed part symbols for a discipline or the whole model. */
  z
    .object({
      kind: z.literal("legend"),
      discipline: z.string().trim().min(1).max(80).optional(),
      includeSystems: z.union([z.boolean(), z.array(z.string().trim().min(1).max(80)).max(60)]).optional(),
      includeRiseDrop: z
        .union([z.boolean(), z.array(z.enum(["elbow_up", "elbow_down", "tee_up", "tee_down", "up_and_down"])).max(10)])
        .optional(),
      riseDropDetail: z.enum(["auto", "single_line", "double_line"]).optional(),
      includeParts: z.boolean().optional(),
      includeCategories: z.array(z.string().trim().min(1).max(80)).max(60).optional(),
      excludeCategories: z.array(z.string().trim().min(1).max(80)).max(60).optional(),
      showQuantities: z.boolean().optional(),
      groupBy: z.enum(["section", "category", "system", "none"]).optional(),
      sortBy: z.enum(["name", "mark", "category", "quantity"]).optional(),
      showDescriptions: z.boolean().optional(),
      lineSeparator: z.enum(["solid", "hairline", "none"]).optional(),
      columns: z.union([z.literal(1), z.literal(2)]).optional(),
      monochromeLines: z.boolean().optional(),
      graphics: sheetTableGraphicsSchema.optional(),
    })
    .strict(),
  specSheetTableInputSchema,
]);
export type BlockTableInput = z.infer<typeof blockTableInputSchema>;


/** The kernel's spec from the command's plain form. */
export function blockTableSpec(input: BlockTableInput): BlockTableSpec {
  if (input.kind === "keynotes") {
    const graphics = cleanSheetTableGraphics(input.graphics);
    return {
      kind: "keynotes",
      sheetId: asElementId(input.sheetId),
      table: input.table,
      ...(input.keyBadge !== undefined ? { keyBadge: input.keyBadge } : {}),
      ...(input.showGroups !== undefined ? { showGroups: input.showGroups } : {}),
      ...(input.showColumnHeaders !== undefined ? { showColumnHeaders: input.showColumnHeaders } : {}),
      ...(graphics ? { graphics } : {}),
    };
  }
  if (input.kind === "legend") {
    const graphics = cleanSheetTableGraphics(input.graphics);
    return {
      kind: "legend",
      ...(input.discipline !== undefined ? { discipline: input.discipline } : {}),
      ...(input.includeSystems !== undefined ? { includeSystems: Array.isArray(input.includeSystems) ? [...input.includeSystems] : input.includeSystems } : {}),
      ...(input.includeRiseDrop !== undefined ? { includeRiseDrop: Array.isArray(input.includeRiseDrop) ? [...input.includeRiseDrop] : input.includeRiseDrop } : {}),
      ...(input.riseDropDetail !== undefined ? { riseDropDetail: input.riseDropDetail } : {}),
      ...(input.includeParts !== undefined ? { includeParts: input.includeParts } : {}),
      ...(input.includeCategories !== undefined ? { includeCategories: [...input.includeCategories] } : {}),
      ...(input.excludeCategories !== undefined ? { excludeCategories: [...input.excludeCategories] } : {}),
      ...(input.showQuantities !== undefined ? { showQuantities: input.showQuantities } : {}),
      ...(input.groupBy !== undefined ? { groupBy: input.groupBy } : {}),
      ...(input.sortBy !== undefined ? { sortBy: input.sortBy } : {}),
      ...(input.showDescriptions !== undefined ? { showDescriptions: input.showDescriptions } : {}),
      ...(input.lineSeparator !== undefined ? { lineSeparator: input.lineSeparator } : {}),
      ...(input.columns !== undefined ? { columns: input.columns } : {}),
      ...(input.monochromeLines !== undefined ? { monochromeLines: input.monochromeLines } : {}),
      ...(graphics ? { graphics } : {}),
    };
  }
  if (input.kind === "spec_sheet") {
    const graphics = cleanSheetTableGraphics(input.graphics);
    return {
      kind: "spec_sheet",
      title: input.title,
      columns: input.columns,
      ...(input.columnGapMm !== undefined ? { columnGapMm: input.columnGapMm } : {}),
      ...(input.maxHeightMm !== undefined ? { maxHeightMm: input.maxHeightMm } : {}),
      ...(input.widthMm !== undefined ? { widthMm: input.widthMm } : {}),
      sections: input.sections.map((s) => ({
        ...(s.code !== undefined ? { code: s.code } : {}),
        heading: s.heading,
        paragraphs: [...s.paragraphs],
      })),
      ...(graphics ? { graphics } : {}),
    };
  }
  const s = input.scope;
  const typed = s.kind === "model" ? ({ kind: "model" } as const) : s.kind === "level" ? ({ kind: "level", levelId: asElementId(s.levelId) } as const) : ({ kind: "zone", zoneId: asElementId(s.zoneId) } as const);
  switch (input.kind) {
    case "ventilation":
      return { kind: "ventilation", scope: typed };
    case "pressurization":
      return { kind: "pressurization", scope: typed };
    case "mech.thermal_loads_table":
      return { kind: "mech.thermal_loads_table", scope: typed };
    case "mech.psychrometric_coil_table":
      return { kind: "mech.psychrometric_coil_table", scope: typed };
    case "mech.building_envelope_table":
      return { kind: "mech.building_envelope_table", scope: typed };
    case "mech.load_assumptions_table":
      return { kind: "mech.load_assumptions_table", scope: typed };
    case "mech.load_report_table":
      return { kind: "mech.load_report_table", scope: typed, section: input.section, ...(input.page !== undefined ? { page: input.page } : {}) };
    case "gas":
      return { kind: "gas", scope: typed };
  }
}

/** The element a table's scope names, if any (a level or a zone). */
export function blockTableScopeId(table: BlockTableSpec): ElementId | null {
  if (table.kind === "keynotes" || table.kind === "legend" || table.kind === "spec_sheet") return null;
  return table.scope.kind === "level" ? table.scope.levelId : table.scope.kind === "zone" ? table.scope.zoneId : null;
}

/** Why a table can't be placed, in words, or null. */
export function blockTableProblem(reader: Pick<TrackedReader, "find">, table: BlockTableSpec): string | null {
  if (table.kind === "legend" || table.kind === "spec_sheet") return null;
  if (table.kind === "keynotes") {
    const sheet = reader.find(table.sheetId);
    return sheet?.kind === "sheet" && !sheet.deleted ? null : "A keynote list reads the sheet it is placed on. Place it on a sheet.";
  }
  if (table.kind === "gas" && table.scope.kind === "zone") return GAS_TABLE_ZONE_REFUSAL;
  const scopeId = blockTableScopeId(table);
  if (scopeId === null) return null;
  const el = reader.find(scopeId);
  const want = table.scope.kind === "level" ? "level" : "zone";
  if (!el || ("deleted" in el && el.deleted)) return `The ${want} this table lists no longer exists. Pick another, or list the whole model.`;
  if (el.kind !== want) return `${scopeId} is not a ${want}.`;
  return null;
}
