// SPDX-License-Identifier: Apache-2.0
/**
 * Run with npm run example -- ifc-kept --showcase
 *
 * Reads what an imported wall kept from its IFC file. Showcase sheet G-912 has
 * a partition that came in from another tool's file and converted to a native
 * wall. It keeps every property set and quantity set the file gave it, its
 * type's merged under its own: single values, a list, a range, a choice, a
 * table, a group of properties and its base quantities.
 *
 * `ifc.keptSets` lists them; `ifc.keptValue` reads one by set and name.
 * `quantitiesCurrent` says whether the kept quantities still describe the
 * wall: once it is edited or gets a new door, an IFC export leaves them out,
 * and the sizes in its property sets too. On an empty model
 * the wall isn't there, so the script reports that and stops. Makes no edits.
 */
import { defineScript, ifc } from "@permitzip/bim-script";

const WALL = "imp.showcase-ifc.2kEpT0dQX3x8vUa1Lr5wQe";

export default defineScript({
  kind: "layout",
  reads: { ids: ["imp.showcase-ifc.2kEpT0dQX3x8vUa1Lr5wQe"] },
  parameters: {},
  run(ctx) {
    let kept;
    try {
      kept = ifc.keptSets(ctx, WALL);
    } catch {
      ctx.report("No imported wall", "This model has no imported partition W-IFC-1. Run with --showcase.");
      return;
    }
    ctx.report("Kept sets", kept.sets.map((s) => ({ set: s.name, kind: s.kind, properties: s.properties.map((p) => p.name) })));
    ctx.report("Fire rating", ifc.keptValue(ctx, WALL, "Pset_WallCommon", "FireRating"));
    ctx.report("Finishes (a list)", ifc.keptValue(ctx, WALL, "Pset_FieldData", "Finishes"));
    ctx.report("Transmission loss (a table)", ifc.keptValue(ctx, WALL, "Pset_FieldData", "TransmissionLoss"));
    ctx.report("Net side area", ifc.keptValue(ctx, WALL, "Qto_WallBaseQuantities", "NetSideArea"));
    ctx.report("Quantities still describe the wall", kept.quantitiesCurrent);
  },
});
