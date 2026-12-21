/**
 * An equipment detail drawn as an annotated isometric: a rooftop unit on its
 * curb, seen from the south-west, with its four parts tagged, two notes on
 * leaders and two dimensions, placed on a sheet.
 *
 * A saved 3D view takes notes, tags and dimensions once it is locked
 * (`documents.setView(ctx, view, { locked: true })`). The lock freezes its
 * camera, projection and crop box, so text placed in the picture stays beside
 * what it describes; the scale stays free. Each leader, tag and dimension is
 * tied to the model, not to the paper:
 *
 * - `documents.autoTag` tags what the view draws, each tag beside its part,
 *   clear of the notes and dimensions already there.
 * - `drafting.note` takes a leader `to: { element, at }`; the arrow follows
 *   the part. `documents.pointIn3dView` gives a place in the picture for the
 *   note's text, a paper distance from a model point.
 * - `documents.dimension` with `along: { element, edge }` reads the true
 *   length of that edge in the model, not its shortened length on paper.
 *
 * The annotation belongs to the view, so it prints wherever the view is
 * placed. The script places the view at 1/2" = 1'-0", takes it off the sheet
 * and places it again at 3/4" = 1'-0": the tags, notes and dimensions come
 * back with it at the new scale, the same size on paper. The host renders a
 * sheet after the script ends, so the one render shows the second placement.
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * ("run this script"), or `npm run example -- annotated-3d-detail`.
 */
import { building, defineScript, documents, drafting, equipment, parts, units } from "@permitzip/bim-script";

const { ft, in: inch, mm } = units;
// Keep the example clear of the Showcase campus. Move the parts and the
// view's crop box together if using a different demonstration site.
const originFt = { x: 2100, y: 1900 };
const at = (x: number, y: number) => ({ x: ft(originFt.x + x), y: ft(originFt.y + y) });

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["part", "part_type", "slab"] },
  parameters: {},
  run(ctx) {
    const roof = building.level(ctx, { name: "Detail roof", elevation: ft(14) });
    building.floor(ctx, { level: roof, points: [at(0, 0), at(24, 0), at(24, 16), at(0, 16)], thickness: inch(6), id: "detail-roof-deck" });

    // Four parts: the unit, the curb it sits on, its disconnect and its condensate trap.
    const box = (name: string, type: string, category: "mechanical_equipment" | "electrical_equipment" | "pipe_accessory" | "generic", l: number, w: number, h: number) => {
      const p = parts.part(name, { type, category });
      p.box({ length: inch(l), width: inch(w), height: inch(h) });
      return p.build();
    };
    ctx.edit({
      type: "save_part_types",
      label: "Rooftop unit detail parts",
      types: [
        { typeId: "example.detail.rtu", definition: box("Rooftop unit", "10 ton", "mechanical_equipment", 120, 60, 48) },
        { typeId: "example.detail.curb", definition: box("Roof curb", "14 in insulated", "generic", 124, 64, 14) },
        { typeId: "example.detail.disconnect", definition: box("Disconnect switch", "60 A fused", "electrical_equipment", 6, 12, 18) },
        { typeId: "example.detail.trap", definition: box("Condensate trap", "3/4 in", "pipe_accessory", 8, 4, 6) },
      ],
    });
    const curb = equipment.place(ctx, { level: roof, type: "example.detail.curb", at: at(12, 8), height: inch(0), mark: "RC-1" });
    const unit = equipment.place(ctx, { level: roof, type: "example.detail.rtu", at: at(12, 8), height: inch(14), mark: "RTU-1" });
    const disconnect = equipment.place(ctx, { level: roof, type: "example.detail.disconnect", at: at(6.75, 9.2), height: inch(30), mark: "DS-1" });
    const trap = equipment.place(ctx, { level: roof, type: "example.detail.trap", at: at(14.5, 5.33), height: inch(14), mark: "CT-1" });

    // The isometric: parallel projection from the south-west, cropped to the unit and a little roof.
    const iso = documents.view3d(ctx, {
      name: "Rooftop unit on curb", lookFrom: "south_west", projection: "orthographic", id: "view-3d-rtu-detail",
      cropBox: { center: { ...at(12, 8), z: ft(16.5) }, halfSize: { x: ft(9), y: ft(6), z: ft(3.5) } },
    });
    documents.setView(ctx, iso, { scale: 24 });
    // Locked: its camera, projection and crop box are frozen, so it takes annotation.
    documents.setView(ctx, iso, { locked: true });

    // Dimensions: the unit's length and the curb's height, true in the model though the view shortens them.
    const length = documents.dimension(ctx, { view: iso, along: { element: unit.id, edge: "length" }, offset: mm(22) });
    const curbHeight = documents.dimension(ctx, { view: iso, along: { element: curb.id, edge: "height" }, offset: mm(10) });

    // Notes: text in the picture, a paper distance from a model point; each arrow follows its part.
    const curbNote = drafting.note(ctx, {
      view: iso,
      at: documents.pointIn3dView(ctx, iso, { element: curb.id, at: "bottom" }, { right: mm(-120), up: mm(-17) }),
      text: "FLASH AND COUNTERFLASH CURB.\nSEAL TO ROOF MEMBRANE.",
      width: inch(2.2),
      leaders: [{ to: { element: curb.id, at: { ...at(6.833, 6.6), z: ft(14.6) } } }],
    });
    const serviceNote = drafting.note(ctx, {
      view: iso,
      at: documents.pointIn3dView(ctx, iso, { element: disconnect.id }, { right: mm(-70), up: mm(19) }),
      text: "KEEP 3 FT CLEAR IN FRONT OF DISCONNECT.",
      width: inch(1.8),
      leaders: [{ to: { element: disconnect.id } }],
    });

    // Tags last, so each lands clear of the dimensions and notes: one for each part, on a leader.
    const tags = documents.autoTag(ctx, { view: iso, categories: ["equipment", "part"], only: [unit.id, curb.id, disconnect.id, trap.id] });

    // On a sheet at 1/2" = 1'-0"; then off it, and back at 3/4" = 1'-0". The annotation goes with the view.
    const sheet = documents.sheet(ctx, { number: "M-502", name: "Rooftop unit detail" });
    const first = documents.place(ctx, sheet, iso, { x: mm(330), y: mm(260) }, 24);
    documents.removeViewport(ctx, first);
    const second = documents.place(ctx, sheet, iso, { x: mm(400), y: mm(290) }, 16);
    // Renders are drawn once the script ends, so this shows the sheet as it is left: the view at 3/4" = 1'-0".
    documents.renderSheet(ctx, sheet, { label: "The view placed again at 3/4 in = 1 ft, with its annotation", maxPx: 1600 });

    ctx.report("Annotated isometric", {
      view: iso, sheet, viewport: second, parts: { unit: unit.id, curb: curb.id, disconnect: disconnect.id, trap: trap.id },
      tagged: tags.tagged, skipped: tags.skipped, notes: [curbNote, serviceNote], dimensions: { length, curbHeight },
    });
    ctx.note({ publicNote: "A rooftop unit on its curb as a locked isometric with four tags, two notes on leaders and two true-length dimensions, placed on a sheet at two scales." });
    ctx.label("Annotated isometric: rooftop unit on its curb");
  },
});
