// SPDX-License-Identifier: Apache-2.0
/**
 * Read the material layers walls and slabs kept from an IFC file.
 *
 * An IFC import brings in a wall's, slab's or roof's layer build-up when the
 * file places it (IfcMaterialLayerSetUsage) and it fits the element: each
 * layer's material, thickness and order, and for a wall the face its first
 * layer is on. A material it makes has the surface colour and transparency the
 * file states, or neutral grey (#a6a6a6) when the file states no one colour;
 * a material this model already has keeps its own. Layers that would contradict the element are left off, with a
 * note in the import report. `building.layers` reads them back, exterior (or
 * top) layer first, and says whether they add up to the element's thickness
 * (`fits`), the same check the import and the IFC export make.
 *
 * Run it on the Showcase model: `npm run example -- ifc-layers --showcase`.
 */
import { building, defineScript } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["wall", "slab", "architecture.roof", "element_type"] },
  parameters: {},
  notes: { publicNote: "Read the material layers imported walls and slabs kept from their IFC file." },
  run(ctx) {
    // Every wall and slab that names a layer set: on Showcase, G-917's came in from an IFC file (their ids start `imp.`).
    const rows = [...ctx.model.ofKind("wall"), ...ctx.model.ofKind("slab")].flatMap((el) => {
      const layers = building.layers(ctx, el.id);
      if (!layers || !el.id.startsWith("imp.")) return [];
      return [{
        id: el.id,
        kind: el.kind,
        layerSet: layers.name ?? layers.layerSet,
        firstLayerOn: layers.exteriorSide ?? (el.kind === "wall" ? "not set" : "top"),
        layers: layers.layers.map((l) => `${l.material ?? l.materialId} ${l.thicknessMm} mm${l.function ? ` (${l.function})` : ""}`),
        colors: layers.layers.map((l) => `${l.color ?? "unknown"}${l.opacity !== null && l.opacity < 1 ? ` at ${Math.round(l.opacity * 100)} % opaque` : ""}`),
        totalMm: layers.totalMm,
        thicknessMm: layers.thicknessMm,
        fits: layers.fits,
      }];
    });
    ctx.report("Layers kept from IFC", rows);
    ctx.label(`${rows.length} imported wall${rows.length === 1 ? "" : "s"} and slabs with their file's layers`);
  },
});
