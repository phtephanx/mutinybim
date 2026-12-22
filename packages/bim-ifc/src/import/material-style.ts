import type { ImportMaterial } from "@permitzip/bim-kernel";
import { opacityFromTransparency } from "../material-opacity";
import type { ReadEntity, StepFile, StepToken } from "../read";

/**
 * The surface colour a file states for its materials (`IfcMaterialDefinitionRepresentation` →
 * `IfcStyledRepresentation` → `IfcStyledItem` → `IfcSurfaceStyle` → `IfcSurfaceStyleShading`, or its subtype
 * `IfcSurfaceStyleRendering`). IFC2X3 puts an `IfcPresentationStyleAssignment` round the styles, and IFC4 may.
 *
 * Only a plain answer counts. Styles that disagree, or one that can't be read, give no colour (`unclear`): the
 * importer never picks between them. Curve, hatch and text styles, and a surface style of lighting or textures alone,
 * say nothing of the colour and are passed over.
 */

/** A colour as a material keeps it: `#rrggbb`, and how opaque it is (0 to 1; the file states transparency). */
export interface StatedLook {
  readonly color: string;
  readonly opacity: number;
}

/** What the file says of one material's look: one colour, nothing, or something that can't be taken as one colour. */
export type MaterialLook = StatedLook | "none" | "unclear";

/** What a layer's material brings with it: its look, and the key that tells it from the file's other materials. */
export interface NamedLook {
  readonly key: string;
  readonly look: MaterialLook;
  /** The file gives other materials of this name another look, so the name alone doesn't say which one this is. */
  readonly sharedName: boolean;
}

/** An assignment of assignments is not IFC; this stops one that points at itself. */
const MAX_DEPTH = 4;

const refs = (t: StepToken | undefined): number[] =>
  !t ? [] : t.kind === "ref" ? [t.id] : t.kind === "list" ? t.items.flatMap((i) => (i.kind === "ref" ? [i.id] : [])) : [];

/** How far outside 0 to 1 a share may be and still count: what writing a float as text can add. */
const ROUNDING = 1e-6;

/** A share from 0 to 1, as `IfcNormalisedRatioMeasure` is. Null: it isn't one. */
const share = (t: StepToken | undefined): number | null =>
  t?.kind === "number" && Number.isFinite(t.value) && t.value >= -ROUNDING && t.value <= 1 + ROUNDING ? Math.min(1, Math.max(0, t.value)) : null;

const channel = (v: number): string => Math.round(v * 255).toString(16).padStart(2, "0");

const sameLook = (a: MaterialLook, b: MaterialLook): boolean =>
  typeof a === "string" || typeof b === "string" ? a === b : a.color === b.color && a.opacity === b.opacity;

/** One look from several: those that say nothing are passed over, and any that disagree make it unclear. */
function agreed(looks: readonly MaterialLook[]): MaterialLook {
  let out: MaterialLook = "none";
  for (const look of looks) {
    if (look === "none") continue;
    if (look === "unclear" || (out !== "none" && !sameLook(out, look))) return "unclear";
    out = look;
  }
  return out;
}

/** The look of a surface shading or rendering: its surface colour and transparency. */
function lookOfShade(file: StepFile, shade: ReadEntity): MaterialLook {
  const colourId = refs(shade.args[0])[0];
  const colour = colourId === undefined ? undefined : file.entities.get(colourId);
  if (colour?.type !== "IFCCOLOURRGB") return "unclear";
  const [red, green, blue] = [share(colour.args[1]), share(colour.args[2]), share(colour.args[3])];
  if (red === null || green === null || blue === null) return "unclear";
  // An IFC2X3 shading has no transparency; an unset one is opaque.
  const t = shade.args[1];
  const transparency = t === undefined || t.kind === "null" ? 0 : share(t);
  if (transparency === null) return "unclear";
  return { color: `#${channel(red)}${channel(green)}${channel(blue)}`, opacity: opacityFromTransparency(transparency) };
}

/**
 * The look of one presentation style, or of an assignment of several. A style already read on this path (an
 * assignment that lists itself) adds nothing, so each is read once however often it is named.
 */
function lookOfStyle(file: StepFile, id: number, depth: number, seen: Set<number> = new Set()): MaterialLook {
  if (seen.has(id)) return "none";
  seen.add(id);
  const style = file.entities.get(id);
  if (!style || depth > MAX_DEPTH) return "unclear";
  if (style.type === "IFCPRESENTATIONSTYLEASSIGNMENT") return agreed(refs(style.args[0]).map((s) => lookOfStyle(file, s, depth + 1, seen)));
  // The colour of the inside of a surface is not what a solid shows.
  if (style.type !== "IFCSURFACESTYLE" || (style.args[1]?.kind === "enum" && style.args[1].value.toUpperCase() === "NEGATIVE")) return "none";
  return agreed(refs(style.args[2]).map((s) => {
    const element = file.entities.get(s);
    if (!element) return "unclear";
    return element.type === "IFCSURFACESTYLESHADING" || element.type === "IFCSURFACESTYLERENDERING" ? lookOfShade(file, element) : "none";
  }));
}

/** The looks of a file's materials, indexed once. */
export class MaterialLooks {
  /** Each material's representations of its look. */
  private readonly definitions = new Map<number, ReadEntity[]>();
  /** The file's materials by lower-case name. */
  private readonly named = new Map<string, number[]>();
  private readonly looks = new Map<number, MaterialLook>();
  private readonly byName = new Map<string, readonly MaterialLook[]>();
  /** The one plain material each object or type is associated with. Null: it has another kind, or several. */
  private readonly ones = new Map<number, ReadEntity | null>();

  constructor(private readonly file: StepFile) {
    for (const e of file.entities.values()) {
      if (e.type === "IFCMATERIALDEFINITIONREPRESENTATION") {
        const material = refs(e.args[3])[0];
        if (material === undefined) continue;
        const have = this.definitions.get(material);
        if (have) have.push(e);
        else this.definitions.set(material, [e]);
      } else if (e.type === "IFCMATERIAL") {
        const name = materialNameOf(e);
        if (name === null) continue;
        const have = this.named.get(name.toLowerCase());
        if (have) have.push(e.id);
        else this.named.set(name.toLowerCase(), [e.id]);
      } else if (e.type === "IFCRELASSOCIATESMATERIAL") {
        const one = oneMaterialOf(file, refs(e.args[5])[0]);
        for (const o of refs(e.args[4])) this.ones.set(o, this.ones.has(o) && this.ones.get(o) !== one ? null : one);
      }
    }
  }

  /** The one plain material the file makes all of `object` of: its own, else (when it has none of any kind) its type's. */
  one(object: number, type: number | undefined): ReadEntity | null {
    const own = this.ones.get(object);
    return own !== undefined ? own : type === undefined ? null : (this.ones.get(type) ?? null);
  }

  /** What the file says of material `id` itself. */
  private own(id: number): MaterialLook {
    const known = this.looks.get(id);
    if (known !== undefined) return known;
    const look = agreed((this.definitions.get(id) ?? []).flatMap((d) => refs(d.args[2])).map((r) => {
      const rep = this.file.entities.get(r);
      if (!rep) return "unclear";
      if (rep.type !== "IFCSTYLEDREPRESENTATION") return "none";
      return agreed(refs(rep.args[3]).map((i) => {
        const item = this.file.entities.get(i);
        if (!item) return "unclear";
        return item.type === "IFCSTYLEDITEM" ? agreed(refs(item.args[1]).map((s) => lookOfStyle(this.file, s, 0))) : "none";
      }));
    }));
    this.looks.set(id, look);
    return look;
  }

  /**
   * A material's look and key. A named material is the same material wherever its name is, so one that states nothing
   * has the look the others of its name agree on. Where they don't agree they are different materials that share a
   * name, each its own look.
   */
  of(material: ReadEntity): NamedLook {
    const name = materialNameOf(material);
    if (name === null) return { key: `#${material.id}`, look: this.own(material.id), sharedName: false };
    const lower = name.toLowerCase();
    let stated = this.byName.get(lower);
    if (!stated) {
      const distinct: MaterialLook[] = [];
      for (const id of this.named.get(lower) ?? []) {
        const look = this.own(id);
        if (look !== "none" && !distinct.some((d) => sameLook(d, look))) distinct.push(look);
        // Two different looks settle the ambiguity. Read other looks on demand per material.
        if (distinct.length === 2) break;
      }
      this.byName.set(lower, (stated = distinct));
    }
    const key = `name:${lower}`;
    if (stated.length < 2) return { key, look: stated[0] ?? "none", sharedName: false };
    const look = this.own(material.id);
    return { key: `${key}\u0000${typeof look === "string" ? look : `${look.color} ${look.opacity}`}`, look, sharedName: true };
  }
}

/** An `IfcMaterial`'s name, trimmed. Null: it has none. */
export function materialNameOf(material: ReadEntity): string | null {
  const t = material.args[0];
  const text = t?.kind === "typed" ? t.value : t;
  return text?.kind === "string" ? text.value.trim() || null : null;
}

const looksOfFile = new WeakMap<StepFile, MaterialLooks>();

/** The looks of `file`'s materials: indexed the first time a product asks. */
export function materialLooks(file: StepFile): MaterialLooks {
  let looks = looksOfFile.get(file);
  if (!looks) looksOfFile.set(file, (looks = new MaterialLooks(file)));
  return looks;
}

/** The `IfcMaterial` an associated material is: itself, or the one material of a profile set of one. Null: layers, a list, constituents. */
function oneMaterialOf(file: StepFile, id: number | undefined, depth = 0): ReadEntity | null {
  const m = id === undefined ? undefined : file.entities.get(id);
  if (!m || depth > MAX_DEPTH) return null;
  if (m.type === "IFCMATERIAL") return m;
  const within = m.type === "IFCMATERIALPROFILESETUSAGE" ? refs(m.args[0]) : m.type === "IFCMATERIALPROFILESET" || m.type === "IFCMATERIALPROFILE" ? refs(m.args[2]) : [];
  return within.length === 1 ? oneMaterialOf(file, within[0], depth + 1) : null;
}

/** A layer's or an object's material in the importer's neutral words. */
export function importMaterialOf(file: StepFile, material: ReadEntity): ImportMaterial {
  if (material.type !== "IFCMATERIAL") return { material: null, materialKey: `#${material.id}` };
  const { key, look, sharedName } = materialLooks(file).of(material);
  return {
    material: materialNameOf(material),
    materialKey: key,
    ...(typeof look === "string" ? (look === "unclear" ? { lookUnclear: true as const } : {}) : { color: look.color, ...(look.opacity < 1 ? { opacity: look.opacity } : {}) }),
    ...(sharedName ? { sharedName: true as const } : {}),
  };
}

/** The one plain material the file makes all of a product of, its own or its type's. Undefined: it has none, or more than one. */
export function readOneMaterial(file: StepFile, product: number, type: number | undefined): ImportMaterial | undefined {
  const one = materialLooks(file).one(product, type);
  return one ? importMaterialOf(file, one) : undefined;
}
