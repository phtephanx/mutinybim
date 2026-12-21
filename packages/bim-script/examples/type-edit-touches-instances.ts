// SPDX-License-Identifier: Apache-2.0
/**
 * Lower a part type's beam and check every part of that type.
 *
 * On Showcase G-911, PG-1 and PG-2 are two pergola frames of one type; a
 * cornice, CR-1, is 100 mm under PG-1's beam end. Saving the type with its
 * beam lower redraws both frames, though only the type record changes. A
 * clash check scoped to what the script touched reads every placed part of
 * an edited type, so `checks.clashes(ctx, { scope: "touched" })` finds PG-1's
 * beam in the cornice and nothing on PG-2. `bim_run_script` with
 * `clashes: { scope: "touched" }` reports the same, and applied, the save's
 * verification counts it as introduced; run it again with `lower_mm: -300`
 * and it counts it as resolved.
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * with the Showcase model open ("run this script"), or
 * `npm run example -- type-edit-touches-instances`.
 */
import { checks, defineScript } from "@permitzip/bim-script";

const TYPE = "g911-pergola-type";

export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: {
    lower_mm: { type: "number", label: "Lower the pergola beam by, mm (negative raises it)", default: 300 },
  },
  run(ctx, { lower_mm }) {
    const type = ctx.model.find(TYPE);
    if (type?.kind !== "part_type") {
      ctx.report("Open Showcase", "Use Showcase sheet G-911: its pergola frames PG-1 and PG-2 share the type this edits.");
      return;
    }
    // A box standing on the base (a post) gets shorter; one above it (the beam) moves down.
    const geometry = type.definition.geometry.map((g) => {
      if (g.kind !== "box") return g;
      const [x, y, z] = g.center as [number, number, number];
      const [w, d, h] = g.size as [number, number, number];
      return z - h / 2 <= 0
        ? { ...g, center: [x, y, (h - lower_mm) / 2] as [number, number, number], size: [w, d, h - lower_mm] as [number, number, number] }
        : { ...g, center: [x, y, z - lower_mm] as [number, number, number] };
    });
    const move = `${lower_mm >= 0 ? "Lower" : "Raise"} the pergola frames' beam ${Math.abs(lower_mm)} mm`;
    ctx.note({ publicNote: `${move}: the pergola frame type is saved, and every frame of the type redraws.` });
    ctx.edit({ type: "save_part_types", label: move, types: [{ typeId: TYPE, definition: { ...type.definition, geometry } }] });

    // The type is all the script edited; the touched scope still reads PG-1 and PG-2.
    const found = checks.clashes(ctx, { scope: "touched", types: ["hard"] });
    ctx.report("G-911 | touched-scope clashes", found.map((f) => [...f.elementIds].sort()));
    ctx.label(move);
  },
});
