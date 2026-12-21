import { building, defineScript, documents, units } from "@permitzip/bim-script";

/**
 * Structural tag styles: tag steel beams with their section and, when one is set, their camber.
 *
 * Beams, columns and footings take tag styles like any other element. This script draws two beams, one with a
 * 3/4 in. camber and one with none, starts a style from the structural preset "Beam size and camber"
 * (`documents.tagStylePresets(ctx)` lists the presets), and tags both beams with it. The cambered beam prints
 * `W14X22 C=3/4"`; the other prints `W16X26`. Nothing prints for the camber that isn't set: no dash, no gap, and no
 * zero guessed in its place. A camber of 0 stays in the model and prints nothing either.
 *
 * The style is assigned to these two tags only. A project's other tags, and every tag already drawn, keep their look.
 */
export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["beam", "view", "drawing_item", "organization"] },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Tag two steel beams with a structural tag style: section, then camber only when it is set." });
    const p = (x: number, y: number) => ({ x: units.ft(x), y: units.ft(y) });
    const level = building.level(ctx, { name: "Level 1", elevation: units.ft(0) });
    const b1 = building.beam(ctx, { level, from: p(0, 0), to: p(30, 0), section: "W14X22", camber: units.in(0.75), mark: "B1" });
    const b2 = building.beam(ctx, { level, from: p(0, 20), to: p(30, 20), section: "W16X26", mark: "B2" });
    const plan = documents.planView(ctx, { level, name: "Framing plan", scale: 96 });
    const style = documents.tagStyle(ctx, { preset: "structural.beam_size_camber" });
    const t1 = documents.tag(ctx, { view: plan, element: b1, at: p(15, 3), leader: false });
    const t2 = documents.tag(ctx, { view: plan, element: b2, at: p(15, 23), leader: false });
    documents.assignTagStyle(ctx, [t1, t2], style);
    ctx.report("Beam tags", { style, tags: [t1, t2] });
    ctx.label("Tag beams with section and camber");
  },
});
