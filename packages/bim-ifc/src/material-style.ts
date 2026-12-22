import { parseHexColor, type MaterialDef } from "@permitzip/bim-kernel";
import { transparencyFromOpacity } from "./material-opacity";
import { $, en, list, real, str, type StepGraph, type StepRef } from "./step";

/**
 * A model's own material written with its colour, as the import reads it back (`import/material-style.ts`):
 * `IfcMaterial` ← `IfcMaterialDefinitionRepresentation` → `IfcStyledRepresentation` → `IfcStyledItem` →
 * `IfcSurfaceStyle` → `IfcSurfaceStyleShading` → `IfcColourRgb`, the shading holding its transparency. Each look of a
 * name is written once, so two materials of one name and different colours stay two.
 */
export class StyledMaterialWriter {
  private readonly refs = new Map<string, StepRef>();
  private readonly whole = new Map<string, { readonly def: MaterialDef; readonly members: StepRef[] }>();

  constructor(
    private readonly g: StepGraph,
    private readonly context: StepRef,
    /** A name as an `IfcLabel` holds it. */
    private readonly label: (name: string) => ReturnType<typeof str>,
  ) {}

  /** The `IfcMaterial` of a model's own material, with its colour. */
  ref(def: MaterialDef): StepRef {
    const opacity = def.opacity ?? 1;
    const key = `${def.name}\u0000${def.color.toLowerCase()} ${opacity}`;
    const known = this.refs.get(key);
    if (known) return known;
    const material = this.g.add("IFCMATERIAL", [this.label(def.name), $, $]);
    this.refs.set(key, material);
    const rgb = parseHexColor(def.color);
    if (rgb === null) return material;
    const channel = (shift: number) => real(((rgb >> shift) & 0xff) / 255);
    const colour = this.g.add("IFCCOLOURRGB", [$, channel(16), channel(8), channel(0)]);
    const shading = this.g.add("IFCSURFACESTYLESHADING", [colour, real(transparencyFromOpacity(opacity))]);
    const style = this.g.add("IFCSURFACESTYLE", [this.label(def.name), en("BOTH"), list([shading])]);
    const item = this.g.add("IFCSTYLEDITEM", [$, list([style]), $]);
    const styled = this.g.add("IFCSTYLEDREPRESENTATION", [this.context, str("Style"), str("Material"), list([item])]);
    this.g.add("IFCMATERIALDEFINITIONREPRESENTATION", [$, $, list([styled]), material]);
    return material;
  }

  /** `product` is all of `def`. */
  add(product: StepRef, def: MaterialDef): void {
    const use = this.whole.get(def.id) ?? { def, members: [] };
    use.members.push(product);
    this.whole.set(def.id, use);
  }

  /** Write the materials of whole products; `guid` names each association by its material's id. */
  finish(guid: (id: string) => string): void {
    for (const [id, { def, members }] of [...this.whole].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
      this.g.add("IFCRELASSOCIATESMATERIAL", [str(guid(id)), $, $, $, list(members), this.ref(def)]);
    }
  }
}
