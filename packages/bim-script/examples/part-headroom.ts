/** Inspect a part before saving it. On Showcase use the wheel on E-001. */
import { defineScript, parts, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { kinds: ["drawing_item", "sheet"] },
  parameters: {},
  run(ctx) {
    const outline = ctx.model.find("e001-part-outline");
    if (outline && (outline.kind !== "drawing_item" || outline.shape !== "polyline" || !outline.closed || outline.ownerId !== "sheet-e001")) {
      throw new Error("Use a closed wheel outline on E-001.");
    }
    const builder = parts.part("Profile sample", { type: "5 mm plate", category: "generic" });
    if (outline) {
      // The detail is full size. Convert paper millimetres to lengths around the wheel centre.
      const points = outline.points as readonly { x: number; y: number }[];
      const profile = parts.polygon(points.map(({ x, y }) => [units.mm(x - 70), units.mm(y - 520)]));
      builder.extrude(profile, { on: "plan", to: units.mm(5) });
    } else {
      if (ctx.model.find("sheet-e001")) throw new Error("Restore the wheel outline on E-001 before checking it.");
      builder.box({ length: units.mm(48), width: units.mm(48), height: units.mm(5) });
    }
    const { headroom } = builder.check();
    ctx.report("Part limits", { source: outline?.id ?? "sample box", ...headroom });
  },
});
