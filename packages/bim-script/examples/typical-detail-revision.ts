/**
 * A placed typical detail remembers which library item and revision it was
 * copied from, and whether it was changed here since. Updating to a newer
 * revision is a deliberate edit: it replaces the copy's drawing in one step
 * and refuses, naming what would be lost, when the copy was changed unless
 * `replaceLocalChanges: true` says to replace those changes too.
 * The library item itself is never read or changed by these functions.
 */
import { defineScript, units, documents, drafting } from "@permitzip/bim-script";

const mm = units.mm;

const FOOTING = {
  id: "typ-footing",
  name: "Typical pad footing",
  discipline: "structure",
  category: "Footings",
  defaultScale: 20,
  widthMm: 900,
  heightMm: 300,
  items: [
    { id: "pad", kind: "rect", points: [{ x: 0, y: 0 }, { x: 900, y: 300 }] },
    { id: "bars", kind: "line", points: [{ x: 60, y: 60 }, { x: 840, y: 60 }], lineStyle: { weight: "thin", pattern: "dashed" } },
  ],
} as const;
// Revision 2 of the same detail: one more bar.
const FOOTING_R2 = { ...FOOTING, items: [...FOOTING.items, { id: "bars-top", kind: "line", points: [{ x: 60, y: 240 }, { x: 840, y: 240 }], lineStyle: { weight: "thin", pattern: "dashed" } }] } as const;

export default defineScript({
  kind: "layout",
  reads: {},
  parameters: {},
  run(ctx) {
    const rev1 = { itemId: "typ-footing", scope: "firm:local", scopeName: "My library", revision: 1, contentHash: `sha256:${"1".repeat(64)}` };
    const rev2 = { ...rev1, revision: 2, contentHash: `sha256:${"2".repeat(64)}` };

    const view = drafting.view(ctx, { name: "Pad footing at grid B", scale: 20, discipline: "structure" });
    documents.placeDetailAssembly(ctx, view, FOOTING, { origin: { x: mm(0), y: mm(0) }, source: rev1 });
    const placed = documents.placedDetailState(ctx, view);

    // Draw on the copy: it no longer matches revision 1, and updating now refuses to discard that.
    drafting.line(ctx, { view, from: { x: mm(0), y: mm(500) }, to: { x: mm(900), y: mm(500) }, lineStyle: "hidden" });
    const edited = documents.placedDetailState(ctx, view);
    let refused = "";
    try {
      documents.updatePlacedDetail(ctx, view, FOOTING_R2, rev2);
    } catch (err) {
      refused = err instanceof Error ? err.message : String(err);
    }

    documents.updatePlacedDetail(ctx, view, FOOTING_R2, rev2, { replaceLocalChanges: true });
    const updated = documents.placedDetailState(ctx, view);
    ctx.label(`${placed.state} -> ${edited.state} (${refused ? "update refused" : "no refusal"}) -> ${updated.state} at revision ${updated.source?.revision ?? "?"}`);
  },
});
