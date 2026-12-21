import { ifcLayerCategoryOf, layerToleranceMm, type MaterialLayerSet } from "@permitzip/bim-kernel";
import { $, bool, en, list, real, str, type StepGraph, type StepRef, type StepValue } from "./step";

/**
 * A wall's, slab's or roof's material layer set, written back as the import reads it
 * (`import/material-layers.ts`): `IfcMaterialLayerSet` with each layer's material, thickness, ventilation and
 * category, and an `IfcMaterialLayerSetUsage` that says which way the layers run from which face, in the product's
 * own placement. Each set is written once, each usage once per placement, however many elements share them.
 */

/** Where an element's layers lie in its own placement: the axis they run across, the way they are built up, and the first layer's face. */
export interface LayerPlace {
  readonly direction: "AXIS2" | "AXIS3";
  readonly sense: "POSITIVE" | "NEGATIVE";
  readonly offsetMm: number;
}

/**
 * A wall's layers in its placement (x along its line, y to its left, its body centred on its line): exterior
 * (first) layer on `side`. Null when the side isn't known.
 */
export function wallLayerPlace(thicknessMm: number, side: unknown): LayerPlace | null {
  if (side === "left") return { direction: "AXIS2", sense: "NEGATIVE", offsetMm: thicknessMm / 2 };
  if (side === "right") return { direction: "AXIS2", sense: "POSITIVE", offsetMm: -thicknessMm / 2 };
  return null;
}

/** A flat slab's or roof's layers, top layer first, built down from its top face at `topMm` in its placement. */
export function flatLayerPlace(topMm: number): LayerPlace {
  return { direction: "AXIS3", sense: "NEGATIVE", offsetMm: topMm };
}

export function layersTotalMm(set: MaterialLayerSet): number {
  return set.layers.reduce((s, l) => s + l.thicknessMm, 0);
}

export class MaterialLayerWriter {
  private readonly sets = new Map<string, StepRef>();
  private readonly uses = new Map<string, { readonly set: MaterialLayerSet; readonly place: LayerPlace | null; readonly members: StepRef[] }>();
  /** Elements from an IFC file whose layers went out without a usage, by why. */
  readonly unplaced = { side: 0, shape: 0, thickness: 0 };

  constructor(
    private readonly g: StepGraph,
    /** The one `IfcMaterial` of a name. */
    private readonly material: (name: string) => StepRef,
    /** A layer's material's name. */
    private readonly materialName: (id: string) => string,
  ) {}

  /**
   * `product`'s layers. `place` is where they lie, or why that can't be said; a usage is written only when the
   * layers add up to `thicknessMm` (within the import's tolerance), so a usage never contradicts its body.
   * `fromIfc`: the element came in from an IFC file, so a usage left out loses layers it had; only those are counted
   * in `unplaced`. A model's own element whose usage is left out still writes its set, which is more than before.
   */
  add(product: StepRef, set: MaterialLayerSet, thicknessMm: number, place: LayerPlace | "side" | "shape", fromIfc: boolean): void {
    let where: LayerPlace | null = null;
    let why: "side" | "shape" | "thickness" | null = null;
    if (place === "side" || place === "shape") why = place;
    else if (Math.abs(layersTotalMm(set) - thicknessMm) > layerToleranceMm(thicknessMm)) why = "thickness";
    else where = place;
    if (why && fromIfc) this.unplaced[why] += 1;
    const key = where ? `${set.id}|${where.direction}|${where.sense}|${Math.round(where.offsetMm * 1000) / 1000}` : `${set.id}|`;
    const use = this.uses.get(key) ?? { set, place: where, members: [] };
    use.members.push(product);
    this.uses.set(key, use);
  }

  /** Write the sets, usages and associations; `guid` names each association by its key. */
  finish(guid: (key: string) => string): void {
    for (const [key, use] of [...this.uses].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
      const set = this.layerSet(use.set);
      const material = use.place
        ? this.g.add("IFCMATERIALLAYERSETUSAGE", [set, en(use.place.direction), en(use.place.sense), real(use.place.offsetMm), $])
        : set;
      this.g.add("IFCRELASSOCIATESMATERIAL", [str(guid(key)), $, $, $, list(use.members), material]);
    }
  }

  /** Each layer written as IFC4 has it: Material, LayerThickness, IsVentilated, Name, Description, Category, Priority. */
  private layerSet(set: MaterialLayerSet): StepRef {
    const known = this.sets.get(set.id);
    if (known) return known;
    const layers = set.layers.map((l) => {
      const category = ifcLayerCategoryOf(l.function);
      const attrs: StepValue[] = [this.material(this.materialName(l.materialId)), real(l.thicknessMm), bool(l.function === "air_gap"), $, $, category ? str(category) : $, $];
      return this.g.add("IFCMATERIALLAYER", attrs);
    });
    const ref = this.g.add("IFCMATERIALLAYERSET", [list(layers), str((set.name ?? set.id).slice(0, 255)), $]);
    this.sets.set(set.id, ref);
    return ref;
  }
}
