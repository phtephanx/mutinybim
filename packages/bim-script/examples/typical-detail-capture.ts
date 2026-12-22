/**
 * Save a drawn detail as a reusable drawing, then place it on another detail
 * view. `documents.captureDetailAssembly` reads the drawing in local
 * coordinates and refuses, naming the items, when the view holds something a
 * reusable detail cannot carry. The editor's "Save as reusable detail" uses
 * the same function, so a library detail and a scripted one are identical.
 * `documents.detailAssemblyPreview` draws it as a picture without placing it.
 */
import { defineScript, units, documents, drafting } from "@permitzip/bim-script";

const mm = units.mm;
const pt = (x: number, y: number) => ({ x: mm(x), y: mm(y) });

export default defineScript({
  kind: "layout",
  reads: {},
  parameters: {},
  run(ctx) {
    const source = drafting.view(ctx, { name: "Typical pad footing", scale: 20, discipline: "structure" });
    drafting.rect(ctx, { view: source, at: pt(2000, 1000), width: mm(900), height: mm(300), lineStyle: "hidden" });
    drafting.rect(ctx, { view: source, at: pt(2200, 1300), width: mm(500), height: mm(500), lineStyle: "hidden" });

    const captured = documents.captureDetailAssembly(ctx, source, {
      id: "typ-pad-footing",
      name: "Typical pad footing",
      discipline: "structure",
      category: "Footings",
      defaultScale: 20,
    });
    if (!captured.ok || !captured.definition) throw new Error(captured.message ?? "Nothing was captured.");

    const copy = drafting.view(ctx, { name: "Pad footing at grid B", scale: 20, discipline: "structure" });
    const placed = documents.placeDetailAssembly(ctx, copy, captured.definition, { origin: pt(0, 0) });
    const picture = documents.detailAssemblyPreview(ctx, captured.definition);
    ctx.report("Detail preview", { widthMm: picture.widthMm, heightMm: picture.heightMm });
    ctx.label(`Captured ${captured.itemCount} items and placed ${placed.length} on a second view`);
  },
});
