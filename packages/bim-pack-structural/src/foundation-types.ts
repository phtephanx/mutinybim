import { canonicalJson, elementsOfKind, elementValueSource, fineLengthText, instancesOfType, MAX_ELEMENT_IDS_PER_EDIT, measureElement, type Command, paperLengthText, type BimElement, type ElementId, type FieldProvider, type ScheduleColumnDef, type ScheduleDefinitionV2, type UnitSystem } from "@permitzip/bim-kernel";
import { elementTypeValue, type FieldResolverDef } from "@permitzip/bim-pack/runtime";
import { concreteMaterial } from "./slab-types";
import { footingThicknessMm } from "./bodies";
import { FOOTING_STEPS_KEY, FOOTING_OUTLINE_KEY, outlineExtent, outlineText } from "./footing-outline";

/**
 * Foundation construction types: the one set of data the Pad, Continuous,
 * Pedestal and Pier schedules, the plan marks and the concrete quantity
 * summary read.
 *
 * A foundation type is an element type (`create_element_type`, `forKinds:
 * ["component"]`) that names the class `struct.foundation_type`. A schedule row
 * is one type, however many footings, pedestals or piers name it (`typeId`).
 * The type's id never changes; its MARK is what the engineer reads and may edit.
 *
 * The family (pad, continuous, pedestal, pier) is what the engineer says the
 * type is. It is stored on the type and never forces a change to an element's
 * geometry, connectivity or analysis class: an isolated rectangular footing that
 * the owner marks `CF…` is still the same `struct.footing` element.
 *
 * Reinforcement is text the engineer typed. It is stored, shown and exported
 * exactly as typed. Nothing here designs, completes or reformats it.
 *
 * The type's thickness (`struct.footing_thickness_mm`) and pedestal height
 * (`struct.pedestal_height_mm`) are the existing parameters the bodies, the
 * quantities and the calcs already read through the instance's type, so an
 * instance that names the type picks them up unchanged.
 */

export const FOUNDATION_TYPE_CLASS = "struct.foundation_type";

export const FND_KEYS = {
  family: "struct.fnd_family",
  mark: "struct.fnd_mark",
  /** Pad: length. Continuous: strip width. Pedestal: plan width. Pier: diameter. Millimetres. */
  widthMm: "struct.fnd_width_mm",
  /** Pad and pedestal: breadth. Millimetres. Not used by a continuous footing (its run length comes from the model) or a pier. */
  depthMm: "struct.fnd_depth_mm",
  topReinf: "struct.fnd_top_reinf",
  bottomReinf: "struct.fnd_bottom_reinf",
  vertReinf: "struct.fnd_vert_reinf",
  ties: "struct.fnd_ties",
  /** Pier penetration below the reference, millimetres. */
  penetrationMm: "struct.fnd_penetration_mm",
  notes: "struct.fnd_notes",
  /** `manual`, `design` or `model`: who authored the type's values. Never changed by a read. */
  source: "struct.fnd_source",
  /** On a slab or its type: the engineer says this is slab on grade, so the quantity summary counts it there. */
  slabOnGrade: "struct.fnd_slab_on_grade",
} as const;

/** Optional structured entries. Only the spacing carries a unit. A literal
 * reinforcement cell always takes precedence and is never parsed or rewritten. */
export const FND_BARS = {
  top: { bar: "struct.fnd_top_bar", spacing: "struct.fnd_top_spacing_mm", layout: "struct.fnd_top_layout" },
  bottom: { bar: "struct.fnd_bottom_bar", spacing: "struct.fnd_bottom_spacing_mm", layout: "struct.fnd_bottom_layout" },
  ties: { bar: "struct.fnd_tie_bar", spacing: "struct.fnd_tie_spacing_mm", layout: "struct.fnd_tie_layout" },
} as const;

export const FND_THICKNESS_KEY = "struct.footing_thickness_mm";
export const FND_HEIGHT_KEY = "struct.pedestal_height_mm";
export const FND_SHAPE_KEY = "struct.pedestal_shape";

export type FoundationFamily = "pad" | "continuous" | "pedestal" | "pier";
export const FOUNDATION_FAMILIES: readonly FoundationFamily[] = ["pad", "continuous", "pedestal", "pier"];
export type FoundationSource = "manual" | "design" | "model";

type Elements = Readonly<Record<string, BimElement>>;
const MM_PER_FT = 304.8;

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);
const own = (el: BimElement, key: string): unknown => (el as { readonly values?: Readonly<Record<string, unknown>> }).values?.[key];

export function isFoundationType(el: BimElement | undefined): el is Extract<BimElement, { kind: "element_type" }> {
  return el?.kind === "element_type" && (el as { classId?: unknown }).classId === FOUNDATION_TYPE_CLASS;
}

export function foundationTypes(els: Elements): Extract<BimElement, { kind: "element_type" }>[] {
  return elementsOfKind(els, "element_type").filter(isFoundationType);
}

const typeText = (t: BimElement, key: string): string | null => text(own(t, key));
export const foundationFamilyOf = (t: BimElement): FoundationFamily | null => {
  const v = typeText(t, FND_KEYS.family);
  return v === "pad" || v === "continuous" || v === "pedestal" || v === "pier" ? v : null;
};
export const foundationMarkOf = (t: BimElement): string | null => typeText(t, FND_KEYS.mark);

// ------------------------------------------------------------------ marks

/** Feet to one decimal: 1524 -> "5.0", 762 -> "2.5". */
export const feetText = (mm: number): string => (Math.round((mm / MM_PER_FT) * 10) / 10).toFixed(1);

/**
 * The compact mark a type starts from. Pad: `F5.0` (square plan, side in feet). Continuous:
 * `CF5.0-2.5` (width, depth in feet). Pedestal `PD1`, pier `P0` count up. Null when what the mark
 * needs is missing: no mark is invented.
 */
export function foundationMarkBase(family: FoundationFamily, dims: { readonly widthMm?: number | null; readonly depthMm?: number | null; readonly thicknessMm?: number | null }, existing: Iterable<string> = []): string | null {
  const w = num(dims.widthMm);
  if (family === "pad") return w === null ? null : `F${feetText(w)}`;
  if (family === "continuous") {
    const t = num(dims.thicknessMm);
    return w === null || t === null ? null : `CF${feetText(w)}-${feetText(t)}`;
  }
  const prefix = family === "pedestal" ? "PD" : "P";
  const used = new Set([...existing].map((m) => m.trim().toUpperCase()));
  for (let n = family === "pedestal" ? 1 : 0; n < 10_000; n++) if (!used.has(`${prefix}${n}`)) return `${prefix}${n}`;
  return null;
}

/** A, B, … Z, AA, AB, … */
export function alphaSuffix(n: number): string {
  let out = "";
  for (let i = n + 1; i > 0; i = Math.floor((i - 1) / 26)) out = String.fromCharCode(65 + ((i - 1) % 26)) + out;
  return out;
}

/** The first free mark: the base, else the base with `A`, `B`, … (no hyphen). Marks compare without regard to case. */
export function nextFoundationMark(existing: Iterable<string>, base: string): string {
  const used = new Set([...existing].map((m) => m.trim().toUpperCase()));
  if (!used.has(base.toUpperCase())) return base;
  for (let n = 0; n < 100_000; n++) {
    const candidate = `${base}${alphaSuffix(n)}`;
    if (!used.has(candidate.toUpperCase())) return candidate;
  }
  throw new Error(`No free alternate for ${base}.`);
}

/** The marks the foundation types already use, optionally leaving one type out (the one being renamed). */
export function usedFoundationMarks(els: Elements, except?: string): string[] {
  return foundationTypes(els)
    .filter((t) => t.id !== except)
    .map(foundationMarkOf)
    .filter((m): m is string => m !== null);
}

const markNamespace = (family: FoundationFamily | null) => family === "pad" || family === "continuous" ? "footing" : family;

/** One mark policy for schedule edits and BIMScript renames. */
function markRefusal(elements: Elements, typeId: string, family: FoundationFamily | null, mark: string | null): string | null {
  if (!mark) return "A mark can't be empty.";
  return foundationTypes(elements).some((t) => t.id !== typeId && markNamespace(foundationFamilyOf(t)) === markNamespace(family) && foundationMarkOf(t)?.toUpperCase() === mark.toUpperCase())
    ? `${mark} is already the mark of another type in this schedule.`
    : null;
}

/** Types that share a mark (case-insensitive). Marks are unique within a schedule; this is what breaks that. */
export function duplicateFoundationMarks(els: Elements): ReadonlyMap<string, readonly ElementId[]> {
  const by = new Map<string, ElementId[]>();
  for (const t of foundationTypes(els)) {
    const m = foundationMarkOf(t);
    const family = foundationFamilyOf(t);
    if (m === null || family === null) continue;
    // Pier and pedestal marks are a different schedule from the footing marks.
    const key = `${markNamespace(family)}:${m.toUpperCase()}`;
    by.set(key, [...(by.get(key) ?? []), t.id as ElementId]);
  }
  return new Map([...by].filter(([, ids]) => ids.length > 1));
}

// ---------------------------------------------------------- reinforcement

/**
 * What an engineer typed is shown as typed. This only joins parts the engineer entered in
 * structured form: `(2) #5 T&B EW`, `#5 @ 12" OC EW`. A part that is missing leaves its words
 * out. Nothing is inferred: no spacing, direction or bar count is added.
 */
export interface ReinforcementParts {
  readonly count?: number;
  readonly bar: string;
  readonly spacingMm?: number;
  readonly at?: "@" | "AT";
  readonly layer?: string;
  readonly direction?: string;
  /** Pad footings read `#6 @ 12" OC EW`; a continuous footing reads `#6 @ 12" T&B EW`, where T&B stands in for OC. Set it for the second. Never chosen for you. */
  readonly omitOC?: boolean;
}
export function formatReinforcement(parts: ReinforcementParts, units: UnitSystem = "imperial"): string {
  const bar = parts.bar.trim();
  if (bar === "") return "";
  const head = [parts.count !== undefined && parts.count > 0 ? `(${parts.count})` : null, bar].filter(Boolean).join(" ");
  // Preserve a 12 inch spacing as 304.8 mm when switching the drawing units.
  const length = units === "metric" ? fineLengthText : paperLengthText;
  const at = parts.spacingMm !== undefined && parts.spacingMm > 0 ? `${parts.at ?? "@"} ${length(parts.spacingMm, units)}${parts.omitOC ? "" : " OC"}` : null;
  return [head, at, parts.layer?.trim() || null, parts.direction?.trim() || null].filter(Boolean).join(" ");
}

// ------------------------------------------------------------------ reads

/** The type an element names, when it is a foundation type. */
export function foundationTypeOf(els: Elements, el: BimElement): Extract<BimElement, { kind: "element_type" }> | null {
  const id = (el as { readonly typeId?: string }).typeId;
  if (id === undefined) return null;
  const t = els[id];
  return isFoundationType(t) ? t : null;
}

/** Elements that name a foundation type (what editing it reaches). */
export function foundationInstances(els: Elements, typeId: string): BimElement[] {
  return instancesOfType(els, typeId).filter((e) => e.kind === "component");
}

/**
 * The mark a plan tag and the column key print: the type's mark, else the mark typed on the element.
 * An old model's own marks stay exactly as they are until someone assigns a type.
 */
export function foundationDisplayMark(els: Elements, el: BimElement): string | null {
  const t = foundationTypeOf(els, el);
  return (t && foundationMarkOf(t)) ?? text(own(el, "mark")) ?? text((el as { mark?: unknown }).mark);
}

export interface FoundationDifference {
  readonly what: string;
  readonly instance: string;
  readonly type: string;
}

/** How an instance differs from the type it names: plan size and own values that override the type's. Empty means it matches. */
export function foundationDifferences(els: Elements, el: BimElement, units: UnitSystem = "imperial"): FoundationDifference[] {
  const t = foundationTypeOf(els, el);
  if (!t || el.kind !== "component") return [];
  const out: FoundationDifference[] = [];
  const family = foundationFamilyOf(t);
  const extent = outlineExtent(el.values, el.size);
  const w = num(own(t, FND_KEYS.widthMm));
  const d = num(own(t, FND_KEYS.depthMm));
  const same = (a: number, b: number): boolean => Math.abs(a - b) < 1;
  const L = (mm: number) => paperLengthText(mm, units);
  // A strip's width is its short side; its run length is the model's and is never compared.
  const planWidth = family === "continuous" ? Math.min(extent.x, extent.y) : extent.x;
  if (w !== null && !same(planWidth, w)) out.push({ what: family === "pier" ? "diameter" : "width", instance: L(planWidth), type: L(w) });
  if (d !== null && family !== "continuous" && family !== "pier" && !same(extent.y, d)) out.push({ what: "depth", instance: L(extent.y), type: L(d) });
  for (const [key, what] of [
    [FND_THICKNESS_KEY, "thickness"],
    [FND_HEIGHT_KEY, "height"],
  ] as const) {
    const ownV = own(el, key);
    const typeV = own(t, key);
    if (typeof ownV === "number" && typeof typeV === "number" && !same(ownV, typeV)) out.push({ what, instance: L(ownV), type: L(typeV) });
  }
  return out;
}

/** What a footing or pedestal with no type would be called, by the owner's convention: a square pad is `pad`, a nonsquare footing `continuous`, a round pedestal a pier. */
export function suggestFoundationFamily(els: Elements, el: BimElement): FoundationFamily | null {
  if (el.kind !== "component") return null;
  const cls = (el as { classId?: string }).classId;
  const category = (el as { category?: string }).category;
  if (category === "pedestal" || cls === "struct.pedestal") return elementTypeValue(els, el, FND_SHAPE_KEY) === "round" ? "pier" : "pedestal";
  if (cls === "struct.pile_cap") return null;
  if (category === "footing" || cls === "struct.footing" || cls === "struct.footing_pad") {
    const e = outlineExtent(el.values, el.size);
    return Math.abs(e.x - e.y) < 1 ? "pad" : "continuous";
  }
  return null;
}

// -------------------------------------------------------- the type's cells

const lengthOrNull = (mm: unknown, units: UnitSystem): string | null => {
  const n = num(mm);
  return n === null ? null : paperLengthText(n, units);
};

/** `5'-0" X 5'-0"`, the schedule's L × B cell. Both sides or nothing. */
export function foundationPlanText(t: BimElement, units: UnitSystem): string | null {
  const family = foundationFamilyOf(t);
  const w = lengthOrNull(own(t, FND_KEYS.widthMm), units);
  const d = lengthOrNull(own(t, FND_KEYS.depthMm), units);
  if (family === "pad" || family === "pedestal") return w !== null && d !== null ? `${w} X ${d}` : null;
  return w;
}

const instanceCount = (els: Elements, typeId: string): number => foundationInstances(els, typeId).length;

type Field = NonNullable<FieldProvider["fields"]>[number];
const CLASSES = [FOUNDATION_TYPE_CLASS] as const;
const READS = { elementKinds: ["component", "element_type", "slab"] } as const;

const typeField = (path: string, label: string, key: string | null, read: (t: BimElement, els: Elements, units: UnitSystem) => string | number | null, opts: { readonly quantity?: boolean } = {}): Field => ({
  path,
  label,
  classes: CLASSES,
  valueType: opts.quantity ? "quantity" : key === FND_KEYS.family ? "choice" : "text",
  ...(key === FND_KEYS.family ? { choices: FOUNDATION_FAMILIES } : {}),
  ...(key === FND_KEYS.mark || key === FND_KEYS.family ? {
    prepareTypeEdit: ({ elements }, ids, value) => {
      if (ids.length !== 1 || !ids[0]) return { reason: "Change one foundation type at a time." };
      const t = elements[ids[0]];
      if (!isFoundationType(t)) return { reason: "This row no longer names a foundation type." };
      const family = key === FND_KEYS.family ? FOUNDATION_FAMILIES.find((f) => f === value) : foundationFamilyOf(t);
      if (!family) return { reason: "Choose a foundation family." };
      const mark = key === FND_KEYS.mark ? text(value) : foundationMarkOf(t);
      const reason = markRefusal(elements, t.id, family, mark);
      return reason ? { reason } : { value: key === FND_KEYS.mark ? mark : family };
    },
  } : {}),
  ...(opts.quantity ? { kind: "count" as const, unit: "ea" as const } : {}),
  group: "Foundation type",
  deps: READS,
  // A cell that is a stored text value edits that value on the type, so one undo restores it.
  writer: key === null ? { kind: "none", reason: "Read from the model: change the instances or the type's dimensions." } : { kind: "command", command: "set_element_values", argument: key, scope: "type" },
  read: (el, ctx) => (isFoundationType(el) ? (read(el, ctx.elements, ctx.unitSystem ?? "imperial") as never) : null),
});

const lengthCell = (key: string) => (t: BimElement, _e: Elements, u: UnitSystem) => lengthOrNull(own(t, key), u);
const textCell = (key: string) => (t: BimElement) => typeText(t, key);

const reinforcementCell = (key: string, row: keyof typeof FND_BARS) => (type: BimElement, _e: Elements, units: UnitSystem) => {
  const literal = typeText(type, key);
  if (literal !== null) return literal;
  const fields = FND_BARS[row];
  const bar = typeText(type, fields.bar);
  const spacingMm = num(own(type, fields.spacing));
  if (!bar || !spacingMm) return null;
  const layout = typeText(type, fields.layout);
  return formatReinforcement({ bar, spacingMm, at: row === "ties" ? "AT" : "@", omitOC: true, ...(layout ? { layer: layout } : {}) }, units);
};

export const FOUNDATION_TYPE_FIELDS: readonly Field[] = [
  typeField("fnd.mark", "Mark", FND_KEYS.mark, textCell(FND_KEYS.mark)),
  typeField("fnd.family", "Family", FND_KEYS.family, (t) => foundationFamilyOf(t)),
  typeField("fnd.plan", "L × B", null, (t, _e, u) => foundationPlanText(t, u)),
  typeField("fnd.width", "Width", null, lengthCell(FND_KEYS.widthMm)),
  typeField("fnd.diameter", "Pier diameter", null, lengthCell(FND_KEYS.widthMm)),
  typeField("fnd.thickness", "Thickness", null, lengthCell(FND_THICKNESS_KEY)),
  typeField("fnd.height", "Height", null, lengthCell(FND_HEIGHT_KEY)),
  typeField("fnd.penetration", "Penetration", null, lengthCell(FND_KEYS.penetrationMm)),
  typeField("fnd.top_reinf", "Top reinforcement", FND_KEYS.topReinf, reinforcementCell(FND_KEYS.topReinf, "top")),
  typeField("fnd.bottom_reinf", "Bottom reinforcement", FND_KEYS.bottomReinf, reinforcementCell(FND_KEYS.bottomReinf, "bottom")),
  typeField("fnd.vert_reinf", "Vertical reinforcement", FND_KEYS.vertReinf, textCell(FND_KEYS.vertReinf)),
  typeField("fnd.ties", "Ties / hoops", FND_KEYS.ties, reinforcementCell(FND_KEYS.ties, "ties")),
  typeField("fnd.notes", "Notes", FND_KEYS.notes, textCell(FND_KEYS.notes)),
  typeField("fnd.count", "Instances", null, (t, e) => instanceCount(e, t.id), { quantity: true }),
  typeField("fnd.status", "Check", null, (t, e, u) => {
    const dup = duplicateFoundationMarks(e);
    const family = foundationFamilyOf(t);
    const mark = foundationMarkOf(t);
    if (mark === null) return "NO MARK";
    if (family === null) return "NO FAMILY";
    if ([...dup.values()].some((ids) => ids.includes(t.id as ElementId))) return "DUPLICATE MARK";
    const differs = foundationInstances(e, t.id).filter((i) => foundationDifferences(e, i, u).length > 0).length;
    return differs > 0 ? `${differs} DIFFER` : null;
  }),
];

// -------------------------------------------------- instance (plan) fields

/** Where an instance's own quantities are summed from. Slab on grade is only what the engineer flagged. */
export type ConcreteGroup = "Pad Footings" | "Continuous Footings" | "Pedestals" | "Piers" | "Slab on Grade";
export const CONCRETE_GROUPS: readonly ConcreteGroup[] = ["Pad Footings", "Continuous Footings", "Pedestals", "Piers", "Slab on Grade"];
const GROUP_OF: Readonly<Record<FoundationFamily, ConcreteGroup>> = { pad: "Pad Footings", continuous: "Continuous Footings", pedestal: "Pedestals", pier: "Piers" };

/** The concrete group of an instance: its type's family, else the owner's convention for an element with no type. */
export function concreteGroupOf(els: Elements, el: BimElement): ConcreteGroup | null {
  if (el.kind === "slab") return elementTypeValue(els, el, FND_KEYS.slabOnGrade) === true && concreteMaterial(els, el) ? "Slab on Grade" : null;
  const t = foundationTypeOf(els, el);
  const actual = suggestFoundationFamily(els, el);
  if (!actual) return null;
  const family = t && foundationFamilyOf(t);
  if ((actual === "pad" || actual === "continuous") && (family === "pad" || family === "continuous")) return GROUP_OF[family];
  return GROUP_OF[actual];
}

const INSTANCE_CLASSES = ["struct.footing", "struct.pedestal", "arch.slab"] as const;
const instanceField = (path: string, label: string, read: (el: BimElement, els: Elements, units: UnitSystem) => string | null): Field => ({
  path,
  label,
  classes: INSTANCE_CLASSES,
  valueType: "text",
  group: "Foundation type",
  deps: READS,
  writer: { kind: "none", reason: "Set the type's values on the type, or assign a type to the element." },
  read: (el, ctx) => read(el, ctx.elements, ctx.unitSystem ?? "imperial"),
});

const quantity = (path: string, label: string, kind: "area" | "volume", unit: "m2" | "m3", key: "qto.area" | "qto.volume", dropFor: readonly ConcreteGroup[] = []): Field => ({
  path,
  label,
  classes: INSTANCE_CLASSES,
  valueType: "quantity",
  kind,
  unit,
  aggregation: "sum",
  group: "Concrete summary",
  deps: READS,
  writer: { kind: "none", reason: "Measured from the model's geometry." },
  read: (el, ctx) => {
    const group = concreteGroupOf(ctx.elements, el);
    if (group === null || dropFor.includes(group)) return null;
    return measureElement(ctx.elements, el)?.values[key] ?? null;
  },
});

export const FOUNDATION_INSTANCE_FIELDS: readonly Field[] = [
  instanceField("fnd.type_mark", "Foundation type mark", (el, e) => {
    const t = foundationTypeOf(e, el);
    return t ? foundationMarkOf(t) : null;
  }),
  instanceField("fnd.tag_mark", "Foundation mark (type mark, else the mark typed on the element)", (el, e) => foundationDisplayMark(e, el)),
  instanceField("fnd.mismatch", "Differs from its type", (el, e, u) => {
    const d = foundationDifferences(e, el, u);
    return d.length === 0 ? null : d.map((x) => `${x.what.toUpperCase()} ${x.instance} (TYPE ${x.type})`).join("; ");
  }),
  instanceField("fnd.concrete_group", "Concrete type", (el, e) => concreteGroupOf(e, el)),
  // A pedestal or pier's footprint is not a quantity the summary reports: an area has no meaning there.
  quantity("fnd.sum_area", "Footprint area", "area", "m2", "qto.area", ["Pedestals", "Piers"]),
  quantity("fnd.sum_volume", "Concrete volume", "volume", "m3", "qto.volume"),
];

// ---------------------------------------------------------------- tags

const TAG_PATHS = ["fnd.type_mark", "fnd.tag_mark"] as const;

/** Lets a tag style print `{fnd.tag_mark}`: the same readers feed the schedules. */
export const FOUNDATION_TAG_FIELD_RESOLVER: FieldResolverDef = {
  id: "struct.foundation",
  resolveRank: 5,
  listRank: 32,
  paths: TAG_PATHS.map((path) => ({ path, label: path === "fnd.tag_mark" ? "Foundation mark" : "Foundation type mark", on: "class" as const, classes: ["struct.footing", "struct.pedestal"], example: "F5.0A" })),
  resolve: (elements, elementId, path) => {
    const el = elements[elementId];
    if (!el || !(TAG_PATHS as readonly string[]).includes(path)) return null;
    const v = path === "fnd.tag_mark" ? foundationDisplayMark(elements, el) : (() => { const t = foundationTypeOf(elements, el); return t ? foundationMarkOf(t) : null; })();
    return v ? { value: v, text: v } : null;
  },
  reads: (elements, elementId) => {
    const el = elements[elementId];
    const id = el ? (el as { typeId?: ElementId }).typeId : undefined;
    return id ? [id] : [];
  },
};

// ------------------------------------------------------------ schedules

const col = (id: string, path: string, heading: string, widthMm?: number): ScheduleColumnDef => ({ id, kind: "field", path, heading, ...(widthMm ? { widthMm } : {}) });

const typeList = (name: string, family: FoundationFamily, columns: readonly ScheduleColumnDef[], footerNotes?: readonly string[]): ScheduleDefinitionV2 => ({
  name,
  source: { kind: "classes", classes: [FOUNDATION_TYPE_CLASS], includeSubclasses: false },
  columns,
  filters: [{ path: "fnd.family", op: "equals", value: family }],
  sort: [{ path: "fnd.mark", direction: "asc" }],
  groups: [],
  grandTotals: false,
  itemize: true,
  presentation: { kind: "list" },
  display: { textSizeMm: 2.3, emptyText: "NONE" },
  ...(footerNotes ? { footerNotes: [...footerNotes] } : {}),
});

export const PAD_FOOTING_SCHEDULE = typeList("PAD FOOTING SCHEDULE", "pad", [
  col("mark", "fnd.mark", "MARK"),
  col("plan", "fnd.plan", "L × B"),
  col("thickness", "fnd.thickness", "THICKNESS"),
  col("top", "fnd.top_reinf", "TOP REINF."),
  col("bottom", "fnd.bottom_reinf", "BOTTOM REINF."),
]);

export const CONTINUOUS_FOOTING_SCHEDULE = typeList("CONTINUOUS FOOTING SCHEDULE", "continuous", [
  col("mark", "fnd.mark", "MARK"),
  col("width", "fnd.width", "WIDTH"),
  col("depth", "fnd.thickness", "DEPTH"),
  col("top", "fnd.top_reinf", "TOP REINF."),
  col("bottom", "fnd.bottom_reinf", "BOTTOM REINF."),
]);

export const FOUNDATION_PEDESTAL_TYPE_SCHEDULE = typeList("PEDESTAL SCHEDULE", "pedestal", [
  col("mark", "fnd.mark", "MARK"),
  col("plan", "fnd.plan", "L × B"),
  col("height", "fnd.height", "HEIGHT"),
  col("vert", "fnd.vert_reinf", "VERT. REINF."),
  col("ties", "fnd.ties", "TIES"),
  col("notes", "fnd.notes", "NOTES"),
]);

export const PIER_SCHEDULE = typeList("PIER SCHEDULE", "pier", [
  col("mark", "fnd.mark", "MARK"),
  col("diameter", "fnd.diameter", "PIER DIAMETER"),
  col("penetration", "fnd.penetration", "PENETR"),
  col("vert", "fnd.vert_reinf", "VERT REINF"),
  col("ties", "fnd.ties", "HOOP TIES"),
]);

/**
 * Concrete quantity summary: one row per concrete type, summing every ACTUAL instance (not every
 * type). Volumes and areas are the model's gross `qto.*` measures; nothing is deducted where
 * concrete meets concrete, since a pedestal stands on the footing's top and a pier is not
 * a footing. Area is not reported for pedestals or piers.
 */
export const CONCRETE_QUANTITY_SUMMARY: ScheduleDefinitionV2 = {
  name: "CONCRETE QUANTITY SUMMARY",
  source: { kind: "classes", classes: [...INSTANCE_CLASSES], includeSubclasses: true },
  columns: [
    { id: "type", kind: "field", path: "fnd.concrete_group", heading: "CONCRETE TYPE" },
    { id: "area", kind: "field", path: "fnd.sum_area", heading: "TOTAL AREA", total: true },
    { id: "volume", kind: "field", path: "fnd.sum_volume", heading: "TOTAL VOLUME", total: true },
  ],
  filters: [{ path: "fnd.concrete_group", op: "present" }],
  sort: [{ path: "fnd.concrete_group", direction: "asc" }],
  // One printed row per concrete type; the engine adds an instance COUNT column to a combined row.
  groups: [{ path: "fnd.concrete_group", header: false, footer: false, totals: false }],
  grandTotals: true,
  itemize: false,
  presentation: { kind: "list" },
  display: { textSizeMm: 2.3, emptyText: "NO CONCRETE MODELED" },
};

/** The pier schedule's general notes: the engineer's own, numbered as typed. A new schedule starts with none. */
export function numberedNotes(raw: string | null | undefined): string[] {
  if (!raw) return [];
  return raw.split(/\r?\n/).filter((l) => l.trim() !== "");
}

// ------------------------------------------------------------ planners
//
// Each planner returns ordinary kernel commands (`create_element_type`, `set_element_type`,
// `set_element_values`, `delete_elements`) and changes nothing itself. The caller shows the impact, asks
// for confirmation, and submits them as one undoable change. Nothing here overwrites a type silently.

export interface FoundationCommands {
  readonly commands: readonly Record<string, unknown>[];
  /** What the change reaches, in words for the confirmation. */
  readonly summary: string;
  readonly instanceIds: readonly string[];
}

/** The footings, pedestals and piers a type edit would reach. */
export function foundationTypeImpact(els: Elements, typeId: string): { readonly instanceIds: string[]; readonly differing: string[] } {
  const inst = foundationInstances(els, typeId);
  return { instanceIds: inst.map((e) => e.id), differing: inst.filter((e) => foundationDifferences(els, e).length > 0).map((e) => e.id) };
}

const refuse = (why: string): never => {
  throw new Error(why);
};

const freshTypeId = (els: Elements, base: string): string => {
  for (let n = 1; ; n++) {
    const id = n === 1 ? base : `${base}-${n}`;
    if (!els[id]) return id;
  }
};

/** Copies a type under the next alternate mark (F5.0 -> F5.0A). The original is untouched; the copy has no instances. */
export function planDuplicateFoundationType(els: Elements, typeId: string): FoundationCommands {
  const t = els[typeId];
  if (!isFoundationType(t)) return refuse(`${typeId} is not a foundation type.`);
  const mark = foundationMarkOf(t) ?? refuse(`${typeId} has no mark to build an alternate from.`);
  const family = foundationFamilyOf(t);
  const base = mark.replace(/(\d)[A-Z]+$/, "$1");
  const used = usedFoundationMarks(els);
  const next = family === "pier" || family === "pedestal" ? (foundationMarkBase(family, {}, used) ?? refuse("Give this type a new mark before making a copy.")) : nextFoundationMark(used, base);
  const id = freshTypeId(els, `${typeId}-alt`);
  return {
    commands: [{ type: "create_element_type", typeId: id, name: next, classId: FOUNDATION_TYPE_CLASS, forKinds: ["component"], values: { ...((t as { values?: Record<string, unknown> }).values ?? {}), [FND_KEYS.mark]: next } }],
    summary: `Adds the type ${next} as a copy of ${mark}. ${mark} and its ${foundationInstances(els, typeId).length} instance(s) are unchanged.`,
    instanceIds: [],
  };
}

/** Renames a type's mark, refusing one another type of the same schedule already uses. Every tag that reads the type follows. */
export function planRenameFoundationType(els: Elements, typeId: string, mark: string): FoundationCommands {
  const t = els[typeId];
  if (!isFoundationType(t)) return refuse(`${typeId} is not a foundation type.`);
  const clean = mark.trim();
  const reason = markRefusal(els, typeId, foundationFamilyOf(t), clean);
  if (reason) return refuse(reason);
  const instances = foundationInstances(els, typeId);
  return { commands: [{ type: "set_element_values", elementIds: [typeId], values: { [FND_KEYS.mark]: clean } }], summary: `Renames ${foundationMarkOf(t) ?? typeId} to ${clean}; ${instances.length} instance(s) follow.`, instanceIds: instances.map((e) => e.id) };
}

/** A type reference supplies real geometry. Keep inherited dimensions that
 * would otherwise change or disappear, without pinning equal type defaults. */
function changeReference(els: Elements, ids: readonly string[], typeId: string | null): Record<string, unknown>[] {
  const target = typeId === null ? null : els[typeId];
  const family = target && foundationFamilyOf(target);
  const groups = new Map<string, { values: Record<string, number | string>; ids: string[] }>();
  for (const id of ids) {
    const el = els[id];
    if (el?.kind !== "component") return refuse(`Choose a footing, pedestal or pier in the model. Check ${id}.`);
    const source = suggestFoundationFamily(els, el);
    const bothFootings = (family === "pad" || family === "continuous") && (source === "pad" || source === "continuous");
    if (!source || (target && family !== source && !bothFootings)) {
      return refuse(`${id} cannot use this foundation type. Check the element and its shape.`);
    }
    if (el.typeId && !els[el.typeId]) return refuse(`Read ${id}'s existing type before changing it. Include element_type in reads.kinds.`);
    const values: Record<string, string | number> = {};
    const keys = source === "pier" || source === "pedestal" ? [FND_HEIGHT_KEY, FND_SHAPE_KEY] : [FND_THICKNESS_KEY];
    for (const key of keys) {
      const { value, from } = elementValueSource(els, el, key);
      if (from === "instance") continue;
      const next = target ? own(target, key) : undefined;
      const current = value ?? (key === FND_THICKNESS_KEY && el.classId === "struct.footing_pad" && next !== undefined ? footingThicknessMm(els, el) : undefined);
      if ((typeof current === "number" || typeof current === "string") && current !== next) values[key] = current;
    }
    if (!Object.keys(values).length) continue;
    const key = JSON.stringify(values);
    const group = groups.get(key) ?? { ids: [], values };
    group.ids.push(id);
    groups.set(key, group);
  }
  const commands: Record<string, unknown>[] = [];
  const edit = (all: readonly string[], command: Record<string, unknown>) => {
    for (let i = 0; i < all.length; i += MAX_ELEMENT_IDS_PER_EDIT) commands.push({ ...command, elementIds: all.slice(i, i + MAX_ELEMENT_IDS_PER_EDIT) });
  };
  for (const group of groups.values()) edit(group.ids, { type: "set_element_values", values: group.values });
  edit(ids, { type: "set_element_type", typeId });
  return commands;
}

/** Assign compatible types without resizing existing bodies. */
export function planAssignFoundationType(els: Elements, elementIds: readonly string[], typeId: string): FoundationCommands {
  const target = els[typeId];
  if (!isFoundationType(target) || !foundationFamilyOf(target)) return refuse(`${typeId} is not a foundation type with a family.`);
  const ids = [...new Set(elementIds)];
  if (!ids.length) return refuse("Choose the elements to assign.");
  return { commands: changeReference(els, ids, typeId), summary: `Assigns ${foundationMarkOf(target) ?? typeId} to ${ids.length} element(s).`, instanceIds: ids };
}

/**
 * Makes pad and continuous footings that name a type match its plan size (an explicit outline value on each, so one undo restores them).
 * Pedestals and piers are never resized. Elements that already match are left out.
 */
export function planApplyFoundationTypeSize(els: Elements, typeId: string): FoundationCommands {
  const t = els[typeId];
  if (!isFoundationType(t)) return refuse(`${typeId} is not a foundation type.`);
  const family = foundationFamilyOf(t);
  const w = num(own(t, FND_KEYS.widthMm));
  const d = num(own(t, FND_KEYS.depthMm));
  if ((family !== "pad" && family !== "continuous") || w === null) return { commands: [], summary: "This type's plan size is not applied to elements: pedestal and pier geometry is left as drawn.", instanceIds: [] };
  const commands: Record<string, unknown>[] = [];
  const ids: string[] = [];
  for (const el of foundationInstances(els, typeId)) {
    if (el.kind !== "component" || !foundationDifferences(els, el).some((x) => x.what === "width" || x.what === "depth")) continue;
    if (el.values?.[FOOTING_OUTLINE_KEY] || el.values?.[FOOTING_STEPS_KEY]) return refuse(`Review ${el.id}'s custom outline or steps before resizing it.`);
    if (family === "pad" && d === null) return refuse("Give the pad both plan dimensions before resizing it.");
    const e = outlineExtent(el.values, el.size);
    const [ex, ey] = family === "pad" ? [w, d ?? w] : e.x >= e.y ? [e.x, w] : [w, e.y];
    commands.push({ type: "set_element_values", elementIds: [el.id], values: { [FOOTING_OUTLINE_KEY]: outlineText([{ x: -ex / 2, y: -ey / 2 }, { x: ex / 2, y: -ey / 2 }, { x: ex / 2, y: ey / 2 }, { x: -ex / 2, y: ey / 2 }]) } });
    ids.push(el.id);
  }
  return { commands, summary: `Resizes ${ids.length} element(s) to the type's plan size.`, instanceIds: ids };
}

/**
 * Deletes a type. A type with instances is refused unless `detach` is true; then the instances keep their geometry and
 * lose only the reference, so they print the mark typed on them (or none), and the type is deleted in the same change.
 */
export function planDeleteFoundationType(els: Elements, typeId: string, detach = false): FoundationCommands {
  const target = els[typeId];
  if (!isFoundationType(target)) return refuse(`${typeId} is not a foundation type.`);
  const inst = foundationInstances(els, typeId).map((e) => e.id);
  if (inst.length > 0 && !detach) return refuse(`${foundationMarkOf(target) ?? typeId} is assigned to ${inst.length} element(s). Reassign them, or confirm that they should lose the type.`);
  return {
    commands: [...changeReference(els, inst, null), { type: "delete_elements", ids: [typeId], policy: "disconnect" }],
    summary: inst.length > 0 ? `Removes the type and detaches ${inst.length} element(s); their geometry is unchanged.` : "Removes the unused type.",
    instanceIds: inst,
  };
}

export interface FoundationTypeProposal {
  readonly family: FoundationFamily;
  readonly mark: string;
  readonly values: Readonly<Record<string, string | number>>;
  readonly instanceIds: readonly string[];
  /** The marks these elements print today, which stay until the proposal is accepted. */
  readonly currentMarks: readonly string[];
}

/**
 * A migration preview for a model made before types: untyped footings, pedestals and piers grouped by the family the
 * owner's convention gives them, plan size and stated thickness or height. Nothing is changed or written. Reinforcement
 * is never proposed. Elements with no stated thickness or height are left out rather than guessed.
 */
export function proposeFoundationTypes(els: Elements): FoundationTypeProposal[] {
  const groups = new Map<string, { family: FoundationFamily; w: number; d: number; t: number | null; ids: string[]; marks: Set<string> }>();
  for (const el of elementsOfKind(els, "component")) {
    if (el.typeId !== undefined) continue;
    const family = suggestFoundationFamily(els, el);
    if (!family) continue;
    const e = outlineExtent(el.values, el.size);
    const depthKey = family === "pedestal" || family === "pier" ? FND_HEIGHT_KEY : FND_THICKNESS_KEY;
    const t = num(elementTypeValue(els, el, depthKey));
    if (t === null) continue;
    const w = family === "continuous" ? Math.min(e.x, e.y) : e.x;
    const d = family === "pad" || family === "pedestal" ? e.y : w;
    const key = [family, Math.round(w), Math.round(d), Math.round(t)].join("|");
    const g = groups.get(key) ?? { family, w, d, t, ids: [], marks: new Set<string>() };
    g.ids.push(el.id);
    const m = text(own(el, "mark"));
    if (m) g.marks.add(m);
    groups.set(key, g);
  }
  const used = usedFoundationMarks(els);
  const out: FoundationTypeProposal[] = [];
  for (const g of [...groups.values()].sort((a, b) => a.w - b.w || (a.t ?? 0) - (b.t ?? 0))) {
    const base = foundationMarkBase(g.family, { widthMm: g.w, depthMm: g.d, thicknessMm: g.family === "continuous" ? g.t : undefined }, used);
    if (base === null) continue;
    const mark = g.family === "pad" || g.family === "continuous" ? nextFoundationMark(used, base) : base;
    used.push(mark);
    const values: Record<string, string | number> = { [FND_KEYS.family]: g.family, [FND_KEYS.mark]: mark, [FND_KEYS.widthMm]: g.w, [FND_KEYS.source]: "model" };
    if (g.family === "pad" || g.family === "pedestal") values[FND_KEYS.depthMm] = g.d;
    if (g.t !== null) values[g.family === "pedestal" || g.family === "pier" ? FND_HEIGHT_KEY : FND_THICKNESS_KEY] = g.t;
    out.push({ family: g.family, mark, values, instanceIds: g.ids.sort(), currentMarks: [...g.marks].sort() });
  }
  return out;
}

/** The commands that accept one proposal: the type, then the assignment. Marks typed on the elements are left in place. */
export function planAcceptFoundationProposal(els: Elements, proposal: FoundationTypeProposal): FoundationCommands {
  const current = proposeFoundationTypes(els).find((row) => row.mark === proposal.mark);
  if (!current || canonicalJson(current) !== canonicalJson(proposal)) return refuse("Foundation data changed. Preview the proposed types again before assigning them.");
  const id = freshTypeId(els, `fnd-type-${proposal.mark.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`);
  return {
    commands: [
      { type: "create_element_type", typeId: id, name: proposal.mark, classId: FOUNDATION_TYPE_CLASS, forKinds: ["component"], values: { ...proposal.values } },
      ...changeReference(els, proposal.instanceIds, id),
    ],
    summary: `Adds the type ${proposal.mark} and assigns it to ${proposal.instanceIds.length} element(s)${proposal.currentMarks.length ? `, which now print ${proposal.mark} instead of ${proposal.currentMarks.join(", ")}` : ""}.`,
    instanceIds: [...proposal.instanceIds],
  };
}

/** A plan's commands as kernel commands, for `ctx.edit` or a command submit. */
export const foundationCommands = (plan: FoundationCommands): Command[] => plan.commands.map((c) => c as Command);
