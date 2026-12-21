/**
 * Hide one stale element of a linked IFC in a view, by its GlobalId, while
 * the rest of its category still draws.
 *
 * An architect's file can carry superseded objects: an old rooftop unit
 * modelled as an IfcBuildingElementProxy, say, beside trees, trim and gutters
 * modelled as proxies too. Hiding the IFC category hides them all. This script
 * finds an IFC class with at least two elements on a linked model (proxies
 * first), makes a 3D view around them, hides the first one by GlobalId and
 * renders the view: the hidden one is gone, its neighbours still print. The
 * editor's canvas and the view's printed plans and sections leave it out too.
 * `documents.showLinkedElements` brings it back.
 *
 * On the Showcase with its linked IFC files (the `showcase-ifc` MCP server)
 * it hides the Classroom's exterior wall of rooms.ifc, as sheet G-918 does.
 * With no linked IFC loaded it says so and changes nothing.
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * ("run this script"), or `npm run example -- hide-linked-elements`.
 */
import { defineScript, documents, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true, linked: true },
  parameters: {},
  run(ctx) {
    // Group the linked elements by model and IFC class; the views draw walls, proxies and the like, not rooms or openings.
    const groups = new Map<string, ReturnType<typeof ctx.model.linkedElements>[number][]>();
    for (const el of ctx.model.linkedElements()) {
      const ifcClass = el.ifcClass.toUpperCase();
      if (ifcClass === "IFCSPACE" || ifcClass === "IFCOPENINGELEMENT") continue;
      const key = `${el.linkedPlacementId ?? el.linkedModelId}|${ifcClass}`;
      const group = groups.get(key);
      if (group) group.push(el);
      else groups.set(key, [el]);
    }
    const pairs = [...groups.values()].filter((g) => g.length >= 2);
    const chosen = pairs.find((g) => g[0]?.ifcClass.toUpperCase() === "IFCBUILDINGELEMENTPROXY")
      ?? pairs.find((g) => g[0]?.ifcClass.toUpperCase() === "IFCWALL")
      ?? pairs[0];
    if (!chosen) {
      ctx.report("Hide a linked element", "No linked IFC with two elements of one class is loaded. Link the architect's file and run it again.");
      return;
    }
    const [stale, ...neighbours] = [...chosen].sort((a, b) => a.globalId.localeCompare(b.globalId));
    if (!stale) return;
    const link = stale.linkedPlacementId ?? stale.linkedModelId;

    // A 3D view around the elements of that class, a little past them.
    const boxes = chosen.map((e) => e.box);
    const pad = 600;
    const min = { x: units.mm(Math.min(...boxes.map((b) => b[0])) - pad), y: units.mm(Math.min(...boxes.map((b) => b[1])) - pad), z: units.mm(Math.min(...boxes.map((b) => b[2])) - pad) };
    const max = { x: units.mm(Math.max(...boxes.map((b) => b[3])) + pad), y: units.mm(Math.max(...boxes.map((b) => b[4])) + pad), z: units.mm(Math.max(...boxes.map((b) => b[5])) + pad) };
    const view = documents.view3d(ctx, { name: `${stale.ifcClass} of ${stale.linkedModelLabel}, one hidden`, fitRegion: { min, max }, lookFrom: "south_west", projection: "orthographic" });

    const hidden = documents.hideLinkedElements(ctx, view, { link, globalIds: [stale.globalId] });
    documents.renderView(ctx, view, { label: "One linked element hidden", maxPx: 1400 });

    ctx.report("Hidden in the view", { view, link, ifcClass: stale.ifcClass, hidden: { globalId: stale.globalId, name: stale.name }, stillShown: neighbours.map((e) => ({ globalId: e.globalId, name: e.name })), viewHides: hidden });
    ctx.note({ publicNote: `Hide ${stale.name} of ${stale.linkedModelLabel} in a 3D view; the rest of its category still shows.` });
    ctx.label(`Hide one ${stale.ifcClass} of ${stale.linkedModelLabel}`);
  },
});
