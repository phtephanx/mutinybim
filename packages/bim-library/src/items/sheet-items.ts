import { z } from "zod";
import { detailAssemblyDefProblems, isRegistryIdShape, sheetTableGraphicsSchema } from "@permitzip/bim-kernel";
import { ITEM_ID_PATTERN, itemBase, text } from "../item-base";

/**
 * Sheet library items (round 15 wave 0; lane SH15 fills their content):
 *
 * - `title_block`: a firm's title block for the paper sizes it fits. Its
 *   layout (frames, fields, logo and seal slots, revision table) is the sheet
 *   engine's to read and check; the library only stores it.
 * - `keynote_table`: a firm's keynotes, each a short key and the words it
 *   stands for, grouped as the firm groups them.
 *
 * Firm content (a firm's logo, fonts and title block) lives in the host's
 * library, never in the open-source packages.
 */
export const titleBlockItemSchema = z
  .object({
    ...itemBase,
    key: z.string().regex(ITEM_ID_PATTERN, "a title block id such as firm:standard"),
    name: text(200),
    /** Paper sizes it is drawn for, as sheets name them (`ARCH E1`, `ARCH D`). */
    paperSizes: z.array(text(40)).min(1).max(20),
    /** The layout, as the sheet engine writes it. */
    definition: z.record(z.string(), z.unknown()),
  })
  .strict();
export type TitleBlockItem = z.infer<typeof titleBlockItemSchema>;

export const keynoteSchema = z
  .object({
    /** What the drawing shows in the keynote's tag (`1`, `M-3`, `09 21 16.A1`). */
    key: text(24),
    text: text(1000),
    /** The heading it is listed under; absent: no heading. */
    group: text(120).optional(),
  })
  .strict();

export const keynoteTableItemSchema = z
  .object({
    ...itemBase,
    key: z.string().regex(ITEM_ID_PATTERN, "a keynote table id such as firm:general"),
    name: text(200),
    keynotes: z
      .array(keynoteSchema)
      .max(5000)
      .refine((rows) => new Set(rows.map((r) => r.key)).size === rows.length, "Each keynote key is listed once"),
  })
  .strict();
export type KeynoteTableItem = z.infer<typeof keynoteTableItemSchema>;

const disciplineRef = z.string().refine(isRegistryIdShape, "a discipline id such as mechanical, electrical or firm:low_voltage");

export const legendTableDefinitionSchema = z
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
  .strict();

/**
 * Reusable CSI / discipline specification sheet stored in a built-in, firm, or
 * project library. `definition` is kept as an open record so items remain
 * forward-compatible with structured `spec_sheet` block renderers.
 */
export const specSheetItemSchema = z
  .object({
    ...itemBase,
    key: z.string().regex(ITEM_ID_PATTERN, "a specification sheet id such as aec:spec_sheet:mechanical_div23"),
    name: text(200),
    discipline: disciplineRef.optional(),
    csiDivision: text(40).optional(),
    codeBasis: text(160).optional(),
    definition: z.record(z.string(), z.unknown()),
  })
  .strict();
export type SpecSheetItem = z.infer<typeof specSheetItemSchema>;

/**
 * Reusable 2D detail assembly stored in a library: either references a
 * registered `DETAIL_ASSEMBLY_POINT` id (`assemblyId`) or carries an inline
 * declarative assembly `definition` for firm-authored details.
 */
export const detailAssemblyItemSchema = z
  .object({
    ...itemBase,
    key: z.string().regex(ITEM_ID_PATTERN, "a detail assembly id such as firm:detail_assembly:curb_section"),
    name: text(200),
    discipline: disciplineRef.optional(),
    category: text(80).optional(),
    assemblyId: z.string().refine(isRegistryIdShape, "a registered detail assembly id such as mechanical.duct_branch_takeoff_45").optional(),
    defaultScale: z.number().positive().max(100000).optional(),
    definition: z.record(z.string(), z.unknown()).optional(),
  })
  .strict()
  .refine((row) => row.assemblyId !== undefined || row.definition !== undefined, "A detail assembly item requires either assemblyId or an inline definition")
  .superRefine((row, ctx) => {
    // An inline definition must be one the sheet can draw, so a bad one is refused when saved, not when placed.
    if (row.definition === undefined) return;
    const problems = detailAssemblyDefProblems(row.definition);
    if (problems.length > 0) ctx.addIssue({ code: "custom", path: ["definition"], message: `The detail drawing is not valid: ${problems[0]}` });
  });
export type DetailAssemblyItem = z.infer<typeof detailAssemblyItemSchema>;

/**
 * Reusable live-legend sheet preset (`LegendTableSpec`) stored in a built-in,
 * firm, or project library for one-click placement on construction sheets.
 */
export const standardLegendItemSchema = z
  .object({
    ...itemBase,
    key: z.string().regex(ITEM_ID_PATTERN, "a standard legend id such as aec:legend:mechanical"),
    name: text(200),
    discipline: disciplineRef.optional(),
    title: text(120).optional(),
    definition: legendTableDefinitionSchema,
  })
  .strict();
export type StandardLegendItem = z.infer<typeof standardLegendItemSchema>;
