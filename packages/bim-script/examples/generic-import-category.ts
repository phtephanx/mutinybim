// SPDX-License-Identifier: Apache-2.0
/**
 * Keep unclassified imported geometry separate from equipment in a 3D view.
 *
 * The first box carries synthetic IFC-proxy provenance and deliberately has
 * no reliable structural class. It is stored as a generic model. The second
 * box has an explicit mechanical-equipment category. A structural 3D view
 * hides Equipment; the generic proxy remains available as a generic class,
 * and its line can be hidden explicitly with the `gen.generic_model`
 * category override. Names and geometry are not used to infer a beam.
 *
 * This script uses fabricated boxes, not an imported model or real product.
 * Run it with `npm run example -- generic-import-category`.
 */
import { building, defineScript, documents, equipment, parts, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["part", "part_type", "view"] },
  parameters: {},
  run(ctx) {
    const level = building.level(ctx, { name: "Generic category example", elevation: units.ft(0) });
    const genericId = "example.generic-import.proxy";
    const equipmentId = "example.generic-import.rtu";
    const generic = parts.part("Unclassified imported steel proxy", { type: "W12x26 proxy box", category: "generic" })
      .box({ length: units.ft(12), width: units.in(12), height: units.in(12) })
      .build();
    const rtu = parts.part("Synthetic packaged unit", { type: "5 ton", category: "mechanical_equipment" })
      .box({ length: units.ft(5), width: units.ft(4), height: units.ft(3) })
      .build();
    const importedProxy = {
      ...generic,
      source: { kind: "ifc", entity: "IfcBuildingElementProxy", typeName: "Synthetic W12x26 proxy", boundingBoxGeometry: true } as const,
    };
    ctx.edit({ type: "save_part_types", label: "Synthetic generic and equipment types", types: [
      { typeId: genericId, definition: importedProxy },
      { typeId: equipmentId, definition: rtu },
    ] });
    const steelProxy = equipment.place(ctx, { level, type: genericId, at: { x: units.ft(0), y: units.ft(0) }, height: units.ft(10), mark: "GEN-1" });
    const unit = equipment.place(ctx, { level, type: equipmentId, at: { x: units.ft(16), y: units.ft(0) }, height: units.ft(10), mark: "EQ-1" });

    const view = documents.view3d(ctx, { name: "Equipment hidden, generic proxy retained", projection: "orthographic", lookFrom: "south_west" });
    documents.setView(ctx, view, { discipline: "structure", hide: ["equipment"] });
    const classOnly = documents.view3d(ctx, { name: "Generic class hidden", projection: "orthographic", lookFrom: "south_west" });
    documents.setView(ctx, classOnly, { categoryOverrides: { "gen.generic_model": { visible: false } } });

    ctx.report("Generic versus equipment visibility", {
      genericProxy: steelProxy.id,
      explicitEquipment: unit.id,
      equipmentHiddenView: documents.viewSettings(ctx, view),
      genericHiddenView: documents.viewSettings(ctx, classOnly),
      note: "Synthetic category demonstration only; a generic proxy is not a steel member or design input.",
    });
    ctx.label("Hide equipment without hiding generic imported geometry");
  },
});
