import type { ServiceCatalogElement } from "../catalog/types";
import { MATERIAL_EXTERIOR_SIDE_KEY, MATERIAL_LAYER_SET_KEY } from "../materials/contract";
import {
  MAX_PROJECT_LAYERS,
  PROJECT_ASSET_ID_MAX_LENGTH,
  PROJECT_LAYER_SET_ENTRY_TYPE,
  PROJECT_MATERIAL_ENTRY_TYPE,
  projectLayerSetEntrySchema,
  projectLayerSetRecordId,
  projectLayerSets,
  projectMaterialEntrySchema,
  projectMaterialRecordId,
  projectMaterials,
} from "../materials/project";
import { fineLengthText, type UnitSystem } from "../display-units";
import { allMaterials, materialLayerSetCatalogue } from "../materials/registry";
import { GLOBAL_PARTITION } from "../partition";
import { KNOWN_MATERIAL_LAYER_FUNCTIONS, type BimElement, type ElementId, type MaterialLayer, type ParamValue } from "../types";
import type { ImportMaterialLayer, ImportMaterialLayers, ImportProduct } from "./types";

/**
 * An imported wall, slab or roof keeps the material layer build-up its file gives it (IFC import roadmap step 12b).
 * The layers become a native layer set (`materials/project.ts`) the element names by its `material.layer_set`
 * value, exterior (or top) layer first; a wall also says which of its faces that is (`material.exterior_side`).
 * Materials and layer sets the model already has are named, not copied (see `ImportLayerPlanner`).
 *
 * The layers come in only when they fit the element: when they add up to its thickness and lie where its body is,
 * each to `layerToleranceMm`, and the file says which way they run (`IfcMaterialLayerSetUsage`). Otherwise the
 * element converts as it would without them and the plan says why in a note: a build-up that contradicts the body
 * would be a guess.
 */

/** Layers fit an element when they and it differ by at most this, mm… */
export const LAYER_TOLERANCE_MM = 10;
/** …or this share of its thickness, whichever is more. */
export const LAYER_TOLERANCE_SHARE = 0.02;

/** How far an element's layers may be from its body: 10 mm, or 2 % of its thickness when that is more. */
export function layerToleranceMm(thicknessMm: number): number {
  return Math.max(LAYER_TOLERANCE_MM, LAYER_TOLERANCE_SHARE * Math.abs(thicknessMm));
}

/** A direction counts as across a wall (or straight up a slab) to this cosine: about half a degree. */
const SQUARE = 0.99996;
/** The colour of a material made from a file's: neutral, as the file's surface colour isn't read. */
export const IMPORTED_MATERIAL_COLOR = "#a6a6a6";
/** The name of a material the file leaves unnamed. */
export const UNNAMED_MATERIAL = "Unnamed material";

/**
 * Which way an element's layers run: across a wall, up a slab, or up a roof. A roof converts to an add-on's kind, so
 * it is known by its file's entity (`IfcRoof`, or an `IfcSlab` of type `ROOF`), not by the kind the kernel can't name.
 */
function layerHost(product: ImportProduct, own: BimElement): { readonly host: "across" | "up"; readonly what: string } | null {
  if (own.kind === "wall") return { host: "across", what: "wall" };
  if (own.kind === "slab") return { host: "up", what: "slab" };
  const entity = product.entity.toUpperCase();
  if (entity.startsWith("IFCROOF") || (entity.startsWith("IFCSLAB") && product.predefinedType?.toUpperCase() === "ROOF")) return { host: "up", what: "roof" };
  return null;
}

function thicknessOf(el: BimElement): number | null {
  const r = el as unknown as { readonly thickness?: unknown; readonly thicknessMm?: unknown };
  const t = el.kind === "wall" || el.kind === "slab" ? r.thickness : r.thicknessMm;
  return typeof t === "number" && Number.isFinite(t) && t > 0 ? t : null;
}

/** Whole hundredths of a millimetre, as a layer's thickness is kept. */
const hundredths = (mm: number): number => Math.round(mm * 100) / 100;

/** A layer's role matters even if its material and thickness match another layer. */
function layerKey(layers: readonly MaterialLayer[]): string {
  return JSON.stringify(layers.map((l) => [l.materialId, hundredths(l.thicknessMm), l.function]));
}

const IFC_CATEGORY_FUNCTIONS: Readonly<Record<string, string>> = { loadbearing: "structure", insulation: "insulation", finish: "finish" };

/** A layer's function from what the file says of it: its category (IFC4's three, or a function's own name), else an air gap when ventilated. */
export function layerFunctionOf(layer: Pick<ImportMaterialLayer, "category" | "ventilated">): string | undefined {
  const c = layer.category?.trim().toLowerCase().replace(/[\s-]+/g, "");
  if (c && IFC_CATEGORY_FUNCTIONS[c]) return IFC_CATEGORY_FUNCTIONS[c];
  const named = layer.category?.trim().toLowerCase();
  if (named && (KNOWN_MATERIAL_LAYER_FUNCTIONS as readonly string[]).includes(named)) return named;
  return layer.ventilated ? "air_gap" : undefined;
}

/** What words for an IFC layer's category a function writes back (`LoadBearing`, `Insulation`, `Finish`, or its own name). */
export function ifcLayerCategoryOf(fn: string | undefined): string | null {
  if (!fn) return null;
  if (fn === "structure") return "LoadBearing";
  if (fn === "insulation") return "Insulation";
  if (fn === "finish") return "Finish";
  return fn;
}

/** A `project.<word>` id from a name: lower case letters, digits and underscores. */
function slug(name: string, fallback: string): string {
  const word = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  const s = word && /^[a-z0-9]/.test(word) ? word : fallback;
  return s.slice(0, PROJECT_ASSET_ID_MAX_LENGTH - "project.".length - 4).replace(/_+$/, "") || fallback;
}

/** Why a build-up isn't brought in, for the plan's notes: grouped, so a file of many walls gives one line each. */
type LeftOff =
  | "no_usage"
  | "unread"
  | "thickness"
  | "place"
  | "direction_wall"
  | "direction_up"
  | "no_body"
  | "all_zero"
  | "too_many";

const LEFT_OFF_WORDS: Readonly<Record<Exclude<LeftOff, "thickness">, string>> = {
  no_usage: "the file gives the layers without saying which way they run (no IfcMaterialLayerSetUsage), so which face each is on is unknown",
  unread: "the file's layer set can't be read",
  place: "the layers don't lie where the element's body is (the file's offset puts them beside it)",
  direction_wall: "the layers don't run straight across the wall",
  direction_up: "the layers don't run straight up and down (a sloped or turned element)",
  no_body: "the element has no body to check the layers against",
  all_zero: "every layer is 0 mm thick",
  too_many: `the file gives more than the ${MAX_PROJECT_LAYERS} layers a layer set holds`,
};

/** Why layers that add up to another thickness are left off, the tolerance in the model's units. */
function thicknessWords(units: UnitSystem): string {
  return `the layers add up to a different thickness than the element is (by more than ${fineLengthText(LAYER_TOLERANCE_MM, units)}, or ${LAYER_TOLERANCE_SHARE * 100} % of a thicker one)`;
}

/** What the planner needs from the plan around it. */
export interface ImportLayerPlannerContext {
  /** The model the import lands in. */
  readonly elements: Readonly<Record<string, BimElement>>;
  /** A record planned so far by its id. */
  readonly planned: (id: ElementId) => BimElement | undefined;
  /** Every record planned so far (scanned for project materials and layer sets). */
  readonly records: () => readonly BimElement[];
  /** Add a record to the plan (a material or a layer set), ahead of the element that names it. */
  readonly push: (r: BimElement) => void;
  /** The model's unit system, for lengths in the notes. */
  readonly units: UnitSystem;
}

/**
 * Lands the build-ups of one import's elements. Each of the file's materials becomes one native material (one the
 * model or an add-on already has by that name, else a new project material) and each distinct build-up one native
 * layer set (one already there with the same layers, else a new one named from the file), however many elements
 * share it. Records are planned ahead of the first element that names them.
 */
export class ImportLayerPlanner {
  private readonly materials = new Map<string, string>();
  private sets: Map<string, string> | null = null;
  private readonly nextSuffix = new Map<string, number>();
  private indexedRecords = 0;
  private readonly leftOff = new Map<LeftOff, Map<string, number>>();
  private readonly addOnMaterials: ReadonlyMap<string, string>;
  private readonly addOnIds: ReadonlySet<string>;
  private existingMaterials: Map<string, string> | null = null;

  constructor(private readonly ctx: ImportLayerPlannerContext) {
    const byName = new Map<string, string>();
    const ids = new Set<string>();
    for (const m of allMaterials()) {
      ids.add(m.id.toLowerCase());
      const n = m.name.trim().toLowerCase();
      if (n && !byName.has(n)) byName.set(n, m.id);
    }
    this.addOnMaterials = byName;
    this.addOnIds = ids;
  }

  /** `own` with the build-up `product` gives it, or `own` as it is (with a reason kept for the notes). */
  attach(product: ImportProduct, own: BimElement | undefined): BimElement | undefined {
    const layers = product.materialLayers;
    if (!own || !layers) return own;
    const hosted = layerHost(product, own);
    if (!hosted) return own;
    const { host, what } = hosted;
    const thickness = thicknessOf(own);
    if (thickness === null) return own;
    const fit = this.fit(layers, own, host, thickness);
    if (typeof fit === "string") {
      this.leave(fit, what);
      return own;
    }
    const setId = this.layerSet(layers, fit.order, product);
    if (typeof setId !== "string") {
      this.leave(setId.why, what);
      return own;
    }
    const values: Record<string, ParamValue> = { ...((own as { readonly values?: Readonly<Record<string, ParamValue>> }).values ?? {}), [MATERIAL_LAYER_SET_KEY]: setId };
    if (fit.side) values[MATERIAL_EXTERIOR_SIDE_KEY] = fit.side;
    return { ...own, values } as BimElement;
  }

  /** One note per reason, counting the elements of each kind it left without their layers. */
  notes(): string[] {
    const out: string[] = [];
    for (const [why, kinds] of this.leftOff) {
      const counts = [...kinds].map(([k, n]) => `${n} ${k}${n === 1 ? "" : "s"}`).join(", ");
      out.push(`Material layers left off ${counts}: ${why === "thickness" ? thicknessWords(this.ctx.units) : LEFT_OFF_WORDS[why]}; each came in without them`);
    }
    return out;
  }

  private leave(why: LeftOff, what: string): void {
    const kinds = this.leftOff.get(why) ?? new Map<string, number>();
    kinds.set(what, (kinds.get(what) ?? 0) + 1);
    this.leftOff.set(why, kinds);
  }

  /** Whether the layers fit the element, and if so their native order (exterior or top first) and a wall's side. */
  private fit(layers: ImportMaterialLayers, own: BimElement, host: "across" | "up", thickness: number): { order: readonly ImportMaterialLayer[]; side?: "left" | "right" } | LeftOff {
    if (layers.unread) return "unread";
    if (layers.layers.length > MAX_PROJECT_LAYERS) return "too_many";
    if (!layers.layers.some((l) => hundredths(l.thicknessMm) > 0)) return "all_zero";
    const usage = layers.usage;
    if (!usage) return "no_usage";
    const tol = layerToleranceMm(thickness);
    const sum = layers.layers.reduce((s, l) => s + l.thicknessMm, 0);
    if (Math.abs(sum - thickness) > tol) return "thickness";
    const t = usage.towards;
    if (host === "across") {
      if (own.kind !== "wall") return "direction_wall";
      const dx = own.end.x - own.start.x;
      const dy = own.end.y - own.start.y;
      const len = Math.hypot(dx, dy);
      // Its left, looking from its start to its end.
      const across = len > 0 ? (t.x * -dy + t.y * dx) / len : 0;
      if (Math.abs(t.z) > 1 - SQUARE || Math.abs(across) < SQUARE) return "direction_wall";
      if (!usage.body) return "no_body";
      if (Math.abs(usage.startMm - usage.body.lo) > tol || Math.abs(usage.startMm + sum - usage.body.hi) > tol) return "place";
      // The first layer is on the face the layers are built up from: the one against `towards`.
      return { order: layers.layers, side: across > 0 ? "right" : "left" };
    }
    if (Math.abs(t.z) < SQUARE) return "direction_up";
    if (!usage.body) return "no_body";
    const body = usage.body;
    const fitsFrom = (start: number) => Math.abs(start - body.lo) <= tol && Math.abs(start + sum - body.hi) <= tol;
    // Some exporters write a slab's layers as AXIS3 NEGATIVE with the offset +their total, the body one thickness
    // under the reference plane: the layers start at that plane and run down. Read by the IFC rule they would sit
    // above the plane, beside the body. Taken that way only when the offset is the layers' total and they then fill
    // the body exactly; any other offset beside the body is still left off.
    const fromPlane = usage.direction === "AXIS3" && usage.sense === -1 && Math.abs(usage.offsetMm - sum) <= tol && fitsFrom(usage.startMm - usage.offsetMm * usage.sense);
    if (!fitsFrom(usage.startMm) && !fromPlane) return "place";
    // Built up from the underside: the first layer is the bottom one, and a native set is top first.
    return { order: t.z > 0 ? [...layers.layers].reverse() : layers.layers };
  }

  /** The id of a native material for a file's, made on first use. */
  private material(layer: ImportMaterialLayer): string {
    const known = this.materials.get(layer.materialKey);
    if (known) return known;
    let id: string | undefined;
    if (layer.material !== null) {
      const lower = layer.material.toLowerCase();
      id = this.projectMaterialsByName().get(lower) ?? this.addOnMaterials.get(lower);
    }
    if (!id) {
      const name = (layer.material ?? UNNAMED_MATERIAL).slice(0, 120);
      id = this.freeId(slug(name, "imported_material"), "material");
      const entry = { type: PROJECT_MATERIAL_ENTRY_TYPE, id, name, color: IMPORTED_MATERIAL_COLOR };
      projectMaterialEntrySchema.parse(entry);
      this.ctx.push(catalogRecord(projectMaterialRecordId(id), entry));
    }
    this.materials.set(layer.materialKey, id);
    return id;
  }

  /** Project materials the model has, and those this import made, by lower-case name. */
  private projectMaterialsByName(): ReadonlyMap<string, string> {
    if (!this.existingMaterials) {
      const byName = new Map<string, string>();
      for (const m of projectMaterials({ elements: this.ctx.elements })) {
        const n = m.name.trim().toLowerCase();
        if (n && !byName.has(n)) byName.set(n, m.id);
      }
      this.existingMaterials = byName;
    }
    // The plan only appends records. Visit each one once across all material lookups.
    const out = this.existingMaterials;
    const records = this.ctx.records();
    while (this.indexedRecords < records.length) {
      const r = records[this.indexedRecords++]!;
      if (r.kind !== "service_catalog") continue;
      const entry = r.entry as unknown as Readonly<Record<string, unknown>>;
      if (entry.type === PROJECT_MATERIAL_ENTRY_TYPE && typeof entry.name === "string" && typeof entry.id === "string" && entry.name !== UNNAMED_MATERIAL) {
        const n = entry.name.trim().toLowerCase();
        if (!out.has(n)) out.set(n, entry.id);
      }
    }
    return out;
  }

  private materialTaken(id: string): boolean {
    const rid = projectMaterialRecordId(id);
    return this.addOnIds.has(id) || this.ctx.elements[rid] !== undefined || this.ctx.planned(rid) !== undefined;
  }

  private setTaken(id: string): boolean {
    const rid = projectLayerSetRecordId(id);
    return materialLayerSetCatalogue().has(id) || this.ctx.elements[rid] !== undefined || this.ctx.planned(rid) !== undefined;
  }

  private freeId(word: string, kind: "material" | "set"): string {
    const key = kind + ":" + word;
    const base = "project." + word;
    for (let n = this.nextSuffix.get(key) ?? 1; ; n++) {
      const suffix = n === 1 ? "" : "_" + n;
      const id = base.slice(0, PROJECT_ASSET_ID_MAX_LENGTH - suffix.length) + suffix;
      if (kind === "material" ? this.materialTaken(id) : this.setTaken(id)) continue;
      this.nextSuffix.set(key, n + 1);
      return id;
    }
  }

  /** The id of a native layer set with these layers, one already there or one made from the file's. */
  private layerSet(layers: ImportMaterialLayers, order: readonly ImportMaterialLayer[], product: ImportProduct): string | { why: LeftOff } {
    const native: MaterialLayer[] = order.map((l) => {
      const fn = layerFunctionOf(l);
      return { materialId: this.material(l), thicknessMm: hundredths(l.thicknessMm), ...(fn ? { function: fn } : {}) };
    });
    if (!this.sets) {
      // Index once, retaining the existing priority of add-on sets over project sets.
      this.sets = new Map();
      for (const s of [...materialLayerSetCatalogue().values(), ...projectLayerSets({ elements: this.ctx.elements })]) {
        const existing = layerKey(s.layers);
        if (!this.sets.has(existing)) this.sets.set(existing, s.id);
      }
    }
    const key = layerKey(native);
    let id = this.sets.get(key);
    if (!id) {
      const name = (layers.name ?? (product.typeName?.trim() ? `${product.typeName.trim()} layers` : "Imported layer set")).slice(0, 120);
      id = this.freeId(slug(name, "imported_layers"), "set");
      const entry = { type: PROJECT_LAYER_SET_ENTRY_TYPE, id, name, layers: native };
      if (!projectLayerSetEntrySchema.safeParse(entry).success) return { why: "unread" };
      this.ctx.push(catalogRecord(projectLayerSetRecordId(id), entry));
    }
    this.sets.set(key, id);
    return id;
  }
}

function catalogRecord(id: ElementId, entry: object): ServiceCatalogElement {
  return { id, version: 0, authoredRev: {}, partition: GLOBAL_PARTITION, kind: "service_catalog", trade: "general", entry } as unknown as ServiceCatalogElement;
}
