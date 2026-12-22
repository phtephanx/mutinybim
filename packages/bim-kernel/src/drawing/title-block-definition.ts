import { z } from "zod";
import type { Vec2 } from "../types";
import { TITLE_BLOCK_IMAGE_MAX_URI_CHARS, TITLE_BLOCK_SLOT_IMAGES_MAX, readInlinePicture } from "./inline-picture";

/**
 * A title block as a library row (`title_block`, round 15): the paper, the
 * border with its binding margin, a strip along the right edge (default,
 * vertical) or bottom edge (horizontal), and the slots stacked in it. Any
 * firm's title block is one of these rows; the kernel draws every row with the
 * same code (`title-block.ts`) and ships no firm's content. Colours are ink
 * only: the strip must read in full when plotted in pure black, so no slot
 * carries information in colour.
 *
 * Composable `"graphic"` slots draw vector lines, rectangles, polygons, and
 * dynamic field-bound text in millimetres relative to the slot's top-left
 * origin `(0, 0)` (y down).
 *
 * Readers are tolerant (unknown keys inside a slot are kept, an unknown slot
 * kind draws nothing); writers are strict (`titleBlockDefinitionSchema`).
 */

const HEX = /^#[0-9a-fA-F]{6}$/;
const hex = z.string().regex(HEX, "a colour such as #161E2C");
const mm = (max: number) => z.number().finite().min(0).max(max);
const unit = z.number().finite().min(0).max(1);
const label = z.string().trim().min(1).max(120);

export const titleBlockOrientationSchema = z.enum(["right", "bottom"]);
export type TitleBlockOrientation = z.infer<typeof titleBlockOrientationSchema>;

export const titleBlockFontSchema = z
  .object({
    family: z.string().trim().min(1).max(60),
    weight: z.number().int().min(100).max(900),
    /** The file the writers load, as the firm library names it (a served path, a library file id). */
    file: z.string().trim().min(1).max(300),
    /** Cap height as a fraction of the em; sizes text by its cap height. */
    capHeight: z.number().finite().min(0.4).max(0.95),
  })
  .strict();

/** A logo drawn as vector: filled shapes and words in a box, coordinates 0–1 of the box (y down). */
export const titleBlockLogoSchema = z
  .object({
    widthMm: mm(300),
    heightMm: mm(200),
    shapes: z.array(z.object({ points: z.array(z.object({ x: unit, y: unit }).strict()).min(3).max(400), color: hex }).strict()).max(40),
    words: z
      .array(
        z
          .object({
            text: z.string().min(1).max(40),
            /** Baseline point, 0–1 of the box. */
            x: unit,
            y: unit,
            /** Cap height as a fraction of the box height. */
            cap: unit,
            anchor: z.enum(["start", "middle", "end"]),
            font: z.enum(["display", "displayBold", "body"]),
            color: hex,
          })
          .strict(),
      )
      .max(10),
  })
  .strict();

/** Vector line inside a `"graphic"` slot, coordinates in mm relative to slot top-left `(0, 0)` (y down). */
export const titleBlockGraphicLineSchema = z
  .object({
    x1: mm(3000),
    y1: mm(3000),
    x2: mm(3000),
    y2: mm(3000),
    weightMm: z.number().finite().min(0.05).max(5).optional(),
    color: hex.optional(),
    dashed: z.boolean().optional(),
  })
  .strict();

/** Vector rectangle inside a `"graphic"` slot, coordinates in mm relative to slot top-left `(0, 0)` (y down). */
export const titleBlockGraphicRectSchema = z
  .object({
    x: mm(3000),
    y: mm(3000),
    width: mm(3000),
    height: mm(3000),
    fill: hex.optional(),
    stroke: hex.optional(),
    weightMm: z.number().finite().min(0.05).max(5).optional(),
  })
  .strict();

/** Vector polygon inside a `"graphic"` slot, vertices in mm relative to slot top-left `(0, 0)` (y down). */
export const titleBlockGraphicPolygonSchema = z
  .object({
    points: z.array(z.object({ x: mm(3000), y: mm(3000) }).strict()).min(3).max(400),
    fill: hex.optional(),
    stroke: hex.optional(),
    weightMm: z.number().finite().min(0.05).max(5).optional(),
  })
  .strict();

/**
 * Vector text inside a `"graphic"` slot, baseline `(x, y)` in mm relative to
 * slot top-left `(0, 0)` (y down). Supports static `text`, dynamic `field`
 * binding (any sheet/project field such as `"sheet_number"`, `"sheet_title"`,
 * `"project_name"`, `"date"`, `"scale"`, `"checked_by"`, or custom field keys),
 * and `{field}` interpolation via `template` or `text`.
 */
export const titleBlockGraphicTextSchema = z
  .object({
    /** Static text, fallback text when `field` is empty, or a `{field}` interpolation string. */
    text: z.string().max(400).optional(),
    /** Dynamic sheet/project field key (lower_snake_case, e.g. `"sheet_number"`, `"project_name"`). */
    field: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/, "field key must be lower_snake_case").optional(),
    /** Explicit template string with `{field}` placeholders (takes precedence over `field` and `text`). */
    template: z.string().max(400).optional(),
    x: mm(3000),
    y: mm(3000),
    /** Cap height in paper mm. */
    capMm: z.number().finite().min(0.5).max(80),
    anchor: z.enum(["start", "middle", "end"]).optional(),
    font: z.enum(["display", "displayBold", "body"]).optional(),
    color: hex.optional(),
    bold: z.boolean().optional(),
    /** Maximum printed width in mm; long values fit cleanly without overflowing adjacent boxes. */
    maxWidthMm: z.number().finite().min(1).max(3000).optional(),
    /** Force uppercase rendering on the resolved text. */
    uppercase: z.boolean().optional(),
  })
  .strict()
  .refine((t) => t.text !== undefined || t.field !== undefined || t.template !== undefined, "A graphic text item needs text, field, or template");

/**
 * A picture inside a `"graphic"` slot (a logo, a stamp graphic): its frame in mm relative to the
 * slot's top-left `(0, 0)` (y down), and the picture as a `data:image/png|jpeg;base64,…` URI
 * (`inline-picture.ts`, at most `TITLE_BLOCK_IMAGE_MAX_URI_CHARS`). It fills the frame as given;
 * the script kit sizes the frame to the picture's shape. It prints under the slot's linework,
 * in its own colours (greyed on a black-only print).
 */
export const titleBlockGraphicImageSchema = z
  .object({
    x: mm(3000),
    y: mm(3000),
    width: z.number().finite().min(1).max(3000),
    height: z.number().finite().min(1).max(3000),
    uri: z.string().min(1).max(TITLE_BLOCK_IMAGE_MAX_URI_CHARS),
    /** What it is, for inspectors and a picture that can't be read. */
    name: label.optional(),
  })
  .strict()
  .superRefine((image, ctx) => {
    const read = readInlinePicture(image.uri, TITLE_BLOCK_IMAGE_MAX_URI_CHARS);
    if ("problem" in read) ctx.addIssue({ code: "custom", path: ["uri"], message: read.problem });
  });

const slotBase = {
  /** Height along a right-edge vertical strip, mm (required on non-flex right-edge slots). */
  heightMm: mm(800).optional(),
  /** Width along a bottom-edge horizontal strip, mm (optional: omitted slots share remaining strip width). */
  widthMm: mm(3000).optional(),
};

export const titleBlockSlotSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("firm"),
      ...slotBase,
      logo: titleBlockLogoSchema.optional(),
      /** Name (when there is no logo), discipline line, address, phone, web: one printed line each. */
      lines: z.array(z.string().trim().min(1).max(120)).max(8),
      /** Registration / certificate-of-authorization number by project state (two-letter code): printed when the project's state has one. */
      registrations: z.record(z.string().regex(/^[A-Z]{2}$/), z.string().trim().min(1).max(80)).optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("consultants"),
      ...slotBase,
      /** The roles listed, as sheet fields name them (`owner` → the sheet's `owner` field, else the project's). */
      roles: z.array(z.object({ key: z.string().regex(/^[a-z][a-z0-9_]*$/), label }).strict()).min(1).max(8),
    })
    .strict(),
  z.object({ kind: z.literal("project"), ...slotBase }).strict(),
  z
    .object({
      kind: z.literal("key_plan"),
      ...slotBase,
      boxMm: z.object({ x: mm(300), y: mm(300) }).strict(),
      /** Print the key plan's north beside it. */
      northArrow: z.boolean().optional(),
    })
    .strict(),
  z.object({ kind: z.literal("seal"), ...slotBase, squareMm: mm(200) }).strict(),
  /** The issue / revision table and issue purpose. Takes whatever space the other slots leave. */
  z.object({ kind: z.literal("revisions"), ...slotBase }).strict(),
  z.object({ kind: z.literal("sheet_data"), ...slotBase }).strict(),
  z.object({ kind: z.literal("qr"), ...slotBase }).strict(),
  z.object({ kind: z.literal("sheet_id"), ...slotBase, titleCapMm: mm(20), numberCapMm: mm(40) }).strict(),
  z.object({ kind: z.literal("footer"), ...slotBase, text: z.string().trim().min(1).max(300) }).strict(),
  /**
   * Composable vector graphic slot: lines, rectangles, polygons, and
   * field-bound text authored in millimetres relative to the slot's top-left
   * corner `(0, 0)` (y down). Works in both right-edge and bottom-edge strips.
   */
  z
    .object({
      kind: z.literal("graphic"),
      ...slotBase,
      /** Optional label shown in title-block inspectors and editors. */
      label: z.string().trim().min(1).max(120).optional(),
      lines: z.array(titleBlockGraphicLineSchema).max(200).optional(),
      rects: z.array(titleBlockGraphicRectSchema).max(200).optional(),
      polygons: z.array(titleBlockGraphicPolygonSchema).max(100).optional(),
      texts: z.array(titleBlockGraphicTextSchema).max(200).optional(),
      /** Pictures (PNG or JPEG kept in the model), drawn under the slot's linework. */
      images: z.array(titleBlockGraphicImageSchema).max(TITLE_BLOCK_SLOT_IMAGES_MAX).optional(),
    })
    .strict(),
]);

export const TITLE_BLOCK_BORDERS_FEATURE = "documents:title_block_borders";
const borderStyle = z.enum(["solid", "dashed", "hidden"]).optional();
const borderStyles = z.object({
  left: borderStyle, top: borderStyle, right: borderStyle, bottom: borderStyle, strip: borderStyle,
}).strict();

export const ALIGNMENT_GUIDES_FEATURE = "documents:alignment_guides";
export const alignmentGuidesSchema = z.object({
  columns: z.number().int().min(1).max(24),
  rows: z.number().int().min(1).max(24),
  centerlines: z.boolean(),
  /** Optional horizontal guide below the top of each row, in paper mm. */
  headerOffsetMm: z.number().finite().positive().max(3000).optional(),
}).strict();
export const DEFAULT_ALIGNMENT_GUIDES: z.infer<typeof alignmentGuidesSchema> = { columns: 4, rows: 2, centerlines: true };

export const titleBlockDefinitionSchema = z
  .object({
    schema: z.literal(1),
    /** The four frame edges and the rule separating the title strip. Omitted edges print solid. */
    borderStyles: borderStyles.optional(),
    alignmentGuides: alignmentGuidesSchema.optional(),
    /** As sheets name it (`ARCH E1`, `ARCH D`). */
    paperName: z.string().trim().min(1).max(40),
    /** Landscape paper size, mm. */
    paperMm: z.object({ x: mm(3000), y: mm(3000) }).strict(),
    /** Border from the paper edge, mm; the left one is the binding margin. */
    marginsMm: z.object({ top: mm(100), right: mm(100), bottom: mm(100), left: mm(100) }).strict(),
    /** Strip edge inside the border: `"right"` (default vertical strip) or `"bottom"` (horizontal strip). */
    orientation: titleBlockOrientationSchema.optional(),
    /** Vertical strip width on the right edge, inside the border (required when orientation is `"right"` or omitted). */
    stripWidthMm: mm(400).optional(),
    /** Horizontal strip height along the bottom edge, inside the border (required when orientation is `"bottom"`). */
    stripHeightMm: mm(400).optional(),
    colors: z.object({ ink: hex, label: hex, accent: hex, tint: hex.optional() }).strict(),
    fonts: z.object({ display: titleBlockFontSchema, displayBold: titleBlockFontSchema, body: titleBlockFontSchema }).strict(),
    lines: z.object({ borderMm: mm(3), dividerMm: mm(2), ruleMm: mm(1), accentRuleMm: mm(2).optional() }).strict(),
    slots: z
      .array(titleBlockSlotSchema)
      .min(1)
      .max(20)
      .refine((slots) => slots.filter((s) => s.kind === "revisions").length <= 1, "A title block has at most one revision table"),
  })
  .strict()
  .superRefine((def, ctx) => {
    const orientation = def.orientation ?? "right";
    // Existing schema-1 rows predate orientations, widths on slots and graphics.
    // Keep those rows replayable. Validate the new layout modes at every writer.
    const graphicLayout = def.orientation !== undefined || def.stripHeightMm !== undefined ||
      def.slots.some((slot) => slot.kind === "graphic" || slot.widthMm !== undefined);
    if (graphicLayout) {
      const innerWidth = def.paperMm.x - def.marginsMm.left - def.marginsMm.right;
      const innerHeight = def.paperMm.y - def.marginsMm.top - def.marginsMm.bottom;
      const bottom = orientation === "bottom";
      const thickness = bottom ? def.stripHeightMm : def.stripWidthMm;
      const span = bottom ? innerWidth : innerHeight;
      const cross = bottom ? innerHeight : innerWidth;
      // sheetDrawingArea reserves 6 mm at both ends of each drawing axis.
      const padding = 2 * 6;
      if (span <= padding || cross <= padding) {
        ctx.addIssue({ code: "custom", path: ["marginsMm"], message: "Reduce the margins to leave room for the drawing inside the border." });
      } else if (thickness !== undefined && (thickness <= 0 || thickness >= cross - padding)) {
        ctx.addIssue({
          code: "custom", path: [bottom ? "stripHeightMm" : "stripWidthMm"],
          message: "Choose a positive strip size that leaves room for the drawing and its 6 mm padding on each side.",
        });
      }
      // The editor keeps the inactive dimension when switching orientations.
      const lengths = def.slots.map((slot) => bottom ? slot.widthMm : slot.heightMm);
      const fixed = lengths.reduce<number>((sum, size) => sum + (size ?? 0), 0);
      const needsSpace = lengths.includes(undefined);
      if (fixed > span + 1e-6 || (needsSpace && fixed >= span - 1e-6)) {
        ctx.addIssue({
          code: "custom", path: ["slots"],
          message: bottom ? "Reduce the slot widths to fit every slot inside the bottom strip." : "Reduce the slot heights to fit every slot inside the right strip.",
        });
      }
    }
    if (orientation === "bottom") {
      if (def.stripHeightMm === undefined) {
        ctx.addIssue({ code: "custom", path: ["stripHeightMm"], message: "A bottom-edge title block requires stripHeightMm" });
      }
      return;
    }
    if (def.stripWidthMm === undefined) {
      ctx.addIssue({ code: "custom", path: ["stripWidthMm"], message: "A right-edge title block requires stripWidthMm" });
    }
    def.slots.forEach((slot, i) => {
      if (slot.kind !== "revisions" && slot.kind !== "graphic" && slot.heightMm === undefined) {
        ctx.addIssue({ code: "custom", path: ["slots", i, "heightMm"], message: `Right-edge "${slot.kind}" slot requires heightMm` });
      }
    });
  });

export type TitleBlockFont = z.infer<typeof titleBlockFontSchema>;
export type TitleBlockLogo = z.infer<typeof titleBlockLogoSchema>;
export type TitleBlockGraphicLine = z.infer<typeof titleBlockGraphicLineSchema>;
export type TitleBlockGraphicRect = z.infer<typeof titleBlockGraphicRectSchema>;
export type TitleBlockGraphicPolygon = z.infer<typeof titleBlockGraphicPolygonSchema>;
export type TitleBlockGraphicText = z.infer<typeof titleBlockGraphicTextSchema>;
export type TitleBlockGraphicImage = z.infer<typeof titleBlockGraphicImageSchema>;
export type TitleBlockSlot = z.infer<typeof titleBlockSlotSchema>;
export type TitleBlockGraphicSlot = Extract<TitleBlockSlot, { readonly kind: "graphic" }>;
export type TitleBlockDefinition = z.infer<typeof titleBlockDefinitionSchema>;

/** A library title block as a sheet keeps it: the row's id and revision, and the definition copied when it was chosen. */
export interface TitleBlockRow {
  readonly id: string;
  readonly revision: number;
  readonly name: string;
  readonly definition: TitleBlockDefinition;
}

export const titleBlockRowSchema = z
  .object({
    id: z.string().trim().min(1).max(200),
    revision: z.number().int().min(1),
    name: z.string().trim().min(1).max(200),
    definition: titleBlockDefinitionSchema,
  })
  .strict();

/** Effective strip orientation (`"right"` when omitted on schema v1 rows). */
export function titleBlockOrientationOf(def: TitleBlockDefinition): TitleBlockOrientation {
  return def.orientation ?? "right";
}

/** The strip's frame on paper, mm (y down). */
export function titleBlockStripFrame(def: TitleBlockDefinition): { readonly left: number; readonly right: number; readonly top: number; readonly bottom: number } {
  const leftEdge = def.marginsMm.left;
  const right = def.paperMm.x - def.marginsMm.right;
  const topEdge = def.marginsMm.top;
  const bottom = def.paperMm.y - def.marginsMm.bottom;
  if (titleBlockOrientationOf(def) === "bottom") {
    const height = def.stripHeightMm ?? def.stripWidthMm ?? 0;
    return { left: leftEdge, right, top: bottom - height, bottom };
  }
  const width = def.stripWidthMm ?? 0;
  return { left: right - width, right, top: topEdge, bottom };
}

/** The usable drawing area inside the border and outside the title block strip (mm). */
export function titleBlockDrawingArea(def: TitleBlockDefinition): { readonly min: Vec2; readonly max: Vec2 } {
  const strip = titleBlockStripFrame(def);
  if (titleBlockOrientationOf(def) === "bottom") {
    return { min: { x: def.marginsMm.left, y: def.marginsMm.top }, max: { x: strip.right, y: strip.top } };
  }
  return { min: { x: def.marginsMm.left, y: def.marginsMm.top }, max: { x: strip.left, y: strip.bottom } };
}

/** Whether a title block keeps pictures in the model (a graphic slot's `images`, gated behind `SHEET_INLINE_IMAGES_FEATURE`). */
export function titleBlockNeedsInlineImages(def: TitleBlockDefinition | undefined | null): boolean {
  return !!def && def.slots.some((slot) => slot.kind === "graphic" && (slot.images?.length ?? 0) > 0);
}
