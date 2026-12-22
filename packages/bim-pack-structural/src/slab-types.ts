import { assignedMaterialId, lengthText, paperLengthText, slabTop, type BimElement, type ElementId, type FieldProvider, type ScheduleDefinitionV2, type Slab, type UnitSystem } from "@permitzip/bim-kernel";
import { elementTypeValue, type FieldResolverDef } from "@permitzip/bim-pack/runtime";

/**
 * Slab types: the one set of slab data the plan notes, the type key, the slab
 * type legend and the concrete quantities all read.
 *
 * A slab type is an element type for slabs (`create_element_type`, `forKinds:
 * ["slab"]`) whose thickness is its `size` and whose construction data are
 * its values below. Thickness and typical reinforcement belong to the TYPE.
 * The top-of-structural-concrete elevation belongs to each SLAB: it is read
 * from the slab's own level and placement, so two S1 slabs keep their own
 * elevations and nothing here duplicates a type per elevation.
 *
 * Reinforcement is whatever the engineer entered. Nothing is designed or
 * inferred from the thickness; a missing size or spacing leaves the
 * reinforcement out of every output rather than guessing it.
 *
 * A slab's own value of the same key (`set_element_values`) overrides its
 * type's, as every other type value does (`elementTypeValue`).
 */

export const SLAB_TYPE_KEYS = {
  mark: "struct.slab_mark",
  /** For a custom solid concrete product, declare its material ID. A later material override must still match. */
  concreteMaterialId: "struct.slab_concrete_material",
  rebarSize: "struct.slab_rebar_size",
  /** Bar spacing, millimetres. */
  rebarSpacingMm: "struct.slab_rebar_spacing",
  /** `EW` (each way), `NS` or `E-W` / `N-S` for bars in one direction. */
  rebarDirection: "struct.slab_rebar_direction",
  /** `top`, `bottom` or `both`. */
  rebarLayer: "struct.slab_rebar_layer",
  /** Construction notes of the type ("ON PREPARED SUBGRADE"). */
  notes: "struct.slab_notes",
  /** A slab's own added instruction, written after the model-linked text of its note. */
  customNote: "struct.slab_custom_note",
  /** How a plan tag names the slab: `note` (direct note, the default) or `mark` (type key and legend). On the type, or on one slab to override its type. */
  annotation: "struct.slab_annotation",
} as const;

export type SlabAnnotationStyle = "note" | "mark";
export const SLAB_ANNOTATION_STYLES: readonly SlabAnnotationStyle[] = ["note", "mark"];
/** Direct notes are the default. */
export const DEFAULT_SLAB_ANNOTATION: SlabAnnotationStyle = "note";

type Elements = Readonly<Record<string, BimElement>>;

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);
const value = (els: Elements, el: BimElement, key: string): unknown => elementTypeValue(els, el, key);

/** The slab's type mark (`S1`), or null when it has no type or its type names no mark. */
export function slabTypeMark(els: Elements, slab: BimElement): string | null {
  const mark = text(value(els, slab, SLAB_TYPE_KEYS.mark));
  return mark === null ? null : mark.toUpperCase();
}

/**
 * QTO measures the whole slab. Only describe that volume as concrete for a
 * known solid concrete material. A composite assembly needs a layer takeoff.
 * Do not infer material from a rendering pattern, reinforcement or thickness.
 */
export function concreteMaterial(els: Elements, slab: Slab): string | null {
  if (text(value(els, slab, "material.layer_set"))) return null;
  // Even an unregistered instance material must override a concrete type default.
  const id = text(assignedMaterialId(els, slab));
  return id === "architecture.concrete_slab" || id === "architecture.concrete" || id === text(value(els, slab, SLAB_TYPE_KEYS.concreteMaterialId)) ? id : null;
}

/** The thickness as drafted: `8"` or `200 mm`. */
export function slabThicknessText(slab: Slab, units: UnitSystem): string {
  return paperLengthText(slab.thickness, units);
}

/**
 * The engineer's reinforcement, in drafting words (`#5 @ 12" OC EW TOP & BOT`),
 * or null unless a bar size and a spacing were both entered. `joiner` is how
 * both layers are written ("&" in a legend, "AND" in a sentence); `at` is "@" or "AT".
 */
export function slabReinforcementText(els: Elements, slab: BimElement, units: UnitSystem, style: "legend" | "note"): string | null {
  const size = text(value(els, slab, SLAB_TYPE_KEYS.rebarSize));
  const spacing = num(value(els, slab, SLAB_TYPE_KEYS.rebarSpacingMm));
  if (size === null || spacing === null) return null;
  const direction = text(value(els, slab, SLAB_TYPE_KEYS.rebarDirection));
  const layer = text(value(els, slab, SLAB_TYPE_KEYS.rebarLayer))?.toLowerCase();
  const layerWords = layer === "top" ? "TOP" : layer === "bottom" ? "BOT" : layer === "both" ? (style === "legend" ? "TOP & BOT" : "TOP AND BOT") : null;
  return [`${size.toUpperCase()} ${style === "legend" ? "@" : "AT"} ${paperLengthText(spacing, units)} OC`, direction?.toUpperCase() ?? null, layerWords].filter((p) => p !== null).join(" ");
}

/** The type's construction notes, upper case, or null. */
export function slabTypeNotes(els: Elements, slab: BimElement): string | null {
  return text(value(els, slab, SLAB_TYPE_KEYS.notes))?.toUpperCase() ?? null;
}

/** The slab's own added instruction, upper case, or null. */
export function slabCustomNote(_els: Elements, slab: BimElement): string | null {
  const own = slab.kind === "slab" ? slab.values?.[SLAB_TYPE_KEYS.customNote] : null;
  return text(own)?.toUpperCase() ?? null;
}

/**
 * `TOSC EL = 100'-0"` from the slab's own level and top face, or null for a
 * slab with no level, or a sloped one (its top is not one elevation, and none is invented).
 */
export function slabToscText(els: Elements, slab: Slab, units: UnitSystem): string | null {
  const p = slab.placement;
  if (p?.kind !== "area" || !concreteMaterial(els, slab)) return null;
  if (p.slope && p.slope.rise !== 0) return null;
  const level = els[p.levelId];
  if (level?.kind !== "level") return null;
  return `TOSC EL = ${lengthText(level.elevationMm + slabTop(slab).topMm, units)}`;
}

/** The direct note: `8" CONC SLAB REINF WITH #5 AT 12" OC EW TOP AND BOT ON PREPARED SUBGRADE.` Reinforcement and notes appear only when entered. */
export function slabNoteText(els: Elements, slab: Slab, units: UnitSystem): string {
  if (!concreteMaterial(els, slab)) return `${slabThicknessText(slab, units)} SLAB.`;
  const reinf = slabReinforcementText(els, slab, units, "note");
  const parts = [`${slabThicknessText(slab, units)} CONC SLAB`, reinf === null ? null : `REINF WITH ${reinf}`, slabTypeNotes(els, slab)].filter((p) => p !== null);
  return `${parts.join(" ").replace(/\.$/, "")}.`;
}

/** How this slab's plan tag reads: its own choice, else its type's, else the direct note. */
export function slabAnnotationStyle(els: Elements, slab: BimElement): SlabAnnotationStyle {
  const v = text(value(els, slab, SLAB_TYPE_KEYS.annotation))?.toLowerCase();
  return v === "mark" && slabTypeMark(els, slab) !== null ? "mark" : DEFAULT_SLAB_ANNOTATION;
}

const isSlab = (el: BimElement): el is Slab => el.kind === "slab";
const NO_TYPE = "NO TYPE";

type Field = NonNullable<FieldProvider["fields"]>[number];
const READS = { elementKinds: ["level", "element_type"] } as const;
const locked = { kind: "none", reason: "Set the slab type's values (struct.slab_*) on its type, or on the slab to override." } as const;

const slabField = (path: string, label: string, read: (slab: Slab, els: Elements, units: UnitSystem) => string | null): Field => ({
  path,
  label,
  classes: ["arch.slab"],
  valueType: "text",
  writer: locked,
  group: "Slab type",
  deps: READS,
  read: (el, ctx) => (isSlab(el) ? read(el, ctx.elements, ctx.unitSystem ?? "imperial") : null),
});

/**
 * Slab-type fields, for schedules, the legend and tags. The `struct.slab_tag_*`
 * fields are what the one slab tag style prints: each is empty unless this
 * slab's annotation style asks for it, so a slab never shows a full note and
 * a type key together.
 */
export const SLAB_TYPE_FIELDS: readonly Field[] = [
  slabField("struct.slab_concrete_id", "Solid concrete material", (s, e) => concreteMaterial(e, s)),
  slabField("struct.slab_type", "Slab type", (s, e) => slabTypeMark(e, s)),
  slabField("struct.slab_type_label", "Slab type (or NO TYPE)", (s, e) => slabTypeMark(e, s) ?? NO_TYPE),
  slabField("struct.slab_thickness", "Slab thickness", (s, _e, u) => slabThicknessText(s, u)),
  slabField("struct.slab_reinforcement", "Slab reinforcement", (s, e, u) => slabReinforcementText(e, s, u, "legend")),
  slabField("struct.slab_type_notes", "Slab type notes", (s, e) => slabTypeNotes(e, s)),
  slabField("struct.slab_tosc", "Top of structural concrete", (s, e, u) => slabToscText(e, s, u)),
  slabField("struct.slab_note", "Slab direct note", (s, e, u) => slabNoteText(e, s, u)),
  slabField("struct.slab_custom_note", "Slab added instruction", (s, e) => slabCustomNote(e, s)),
  slabField("struct.slab_tag_mark", "Slab tag: type key", (s, e) => (slabAnnotationStyle(e, s) === "mark" ? slabTypeMark(e, s) : null)),
  slabField("struct.slab_tag_tosc", "Slab tag: TOSC line", (s, e, u) => (slabAnnotationStyle(e, s) === "note" ? slabToscText(e, s, u) : null)),
  slabField("struct.slab_tag_note", "Slab tag: direct note", (s, e, u) => (slabAnnotationStyle(e, s) === "note" ? slabNoteText(e, s, u) : null)),
  slabField("struct.slab_tag_custom", "Slab tag: added instruction", (s, e) => (slabAnnotationStyle(e, s) === "note" ? slabCustomNote(e, s) : null)),
];

/** The lines the slab tag style prints, in order; a line with no value drops out. */
export const SLAB_TAG_LINES: readonly string[] = ["{struct.slab_tag_mark}", "{struct.slab_tag_tosc}", "{struct.slab_tag_note}", "{struct.slab_tag_custom}"];

/** Who a slab schedule covers: all slabs, or those on named levels or in one group (a sheet's drawing). */
export interface SlabScheduleScope {
  readonly levels?: readonly string[];
  readonly groupId?: string;
}

const base = (name: string, scope: SlabScheduleScope): Pick<ScheduleDefinitionV2, "name" | "source" | "sort" | "groups" | "itemize" | "presentation" | "display"> => ({
  name,
  source: { kind: "classes", classes: ["arch.slab"], includeSubclasses: true, ...(scope.levels ? { scope: { levels: scope.levels } } : {}) },
  sort: [{ path: "struct.slab_type_label", direction: "asc" }],
  groups: [],
  itemize: false,
  presentation: { kind: "list" },
  display: { textSizeMm: 2.3, emptyText: "NONE" },
});

/**
 * The slab type legend: one row per type on the sheet, whatever the number of
 * slabs. Mark, thickness, reinforcement and the type's notes; no elevation,
 * because slabs of one type do not share one. Slabs with no type are left out.
 */
export function slabLegendSchedule(scope: SlabScheduleScope = {}): ScheduleDefinitionV2 {
  return {
    ...base("SLAB TYPES", scope),
    columns: [
      { id: "mark", kind: "field", path: "struct.slab_type", heading: "MARK" },
      { id: "thickness", kind: "field", path: "struct.slab_thickness", heading: "THICKNESS" },
      { id: "reinforcement", kind: "field", path: "struct.slab_reinforcement", heading: "REINFORCEMENT" },
      { id: "notes", kind: "field", path: "struct.slab_type_notes", heading: "NOTES" },
    ],
    filters: [{ path: "struct.slab_type", op: "present" }, ...(scope.groupId ? [{ path: "group_id", op: "equals" as const, value: scope.groupId }] : [])],
    groups: [{ path: "struct.slab_type", header: false, footer: false, totals: false }],
    grandTotals: false,
  };
}

/**
 * The takeoff and the itemized edge detail share quantities and exclusions.
 * Group by the raw mark so an absent mark stays separate even if someone
 * names a type "NO TYPE". Total volume already includes turned-down edges.
 */
export function slabQuantitySchedule(scope: SlabScheduleScope & { readonly itemize?: boolean } = {}): ScheduleDefinitionV2 {
  const itemize = scope.itemize ?? false;
  const defaults = base(itemize ? "SLAB EDGE CONCRETE TAKEOFF" : "SLAB CONCRETE BY TYPE", scope);
  return {
    ...defaults,
    columns: [
      ...(itemize ? [{ id: "mark", kind: "field" as const, path: "mark", heading: "MARK" }] : []),
      { id: "slab_type", kind: "field", path: "struct.slab_type_label", heading: "SLAB TYPE" },
      { id: "thickness", kind: "field", path: "thickness", heading: "SLAB THICKNESS" },
      { id: "qto.area", kind: "field", path: "qto.area", heading: "AREA", total: true },
      { id: "qto.volume_edge_thickening", kind: "field", path: "qto.volume_edge_thickening", heading: "EDGE CONCRETE", total: true },
      { id: "qto.volume", kind: "field", path: "qto.volume", heading: "TOTAL CONCRETE", total: true },
    ],
    filters: [...(scope.groupId ? [{ path: "group_id", op: "equals" as const, value: scope.groupId }] : []), { path: "struct.slab_concrete_id", op: "present" }],
    sort: itemize ? [{ path: "mark", direction: "asc" }] : defaults.sort,
    groups: itemize ? [] : [{ path: "struct.slab_type", header: false, footer: false, totals: false }],
    grandTotals: true,
    itemize,
  };
}

const SLAB_FIELD_BY_PATH = new Map(SLAB_TYPE_FIELDS.map((f) => [f.path, f] as const));

/** Lets a tag style print the slab fields (`{struct.slab_tag_note}`); the same readers feed schedules. */
export const SLAB_TAG_FIELD_RESOLVER: FieldResolverDef = {
  id: "struct.slab",
  resolveRank: 4,
  listRank: 31,
  paths: SLAB_TYPE_FIELDS.map((f) => ({ path: f.path, label: f.label, on: "class" as const, classes: ["arch.slab"], example: f.path === "struct.slab_tag_mark" ? "S1" : "8\" CONC SLAB" })),
  resolve: (elements, elementId, path, opts) => {
    const f = SLAB_FIELD_BY_PATH.get(path);
    const el = elements[elementId];
    if (!f || !el || !isSlab(el) || !f.read) return null;
    const v = f.read(el, { elements, unitSystem: opts.unitSystem ?? "imperial" });
    return typeof v === "string" && v !== "" ? { value: v, text: v } : null;
  },
  reads: (elements, elementId) => {
    const el = elements[elementId];
    if (el?.kind !== "slab") return [];
    const ids: ElementId[] = [];
    if (el.typeId) ids.push(el.typeId);
    if (el.placement?.kind === "area") ids.push(el.placement.levelId);
    return ids;
  },
};
