// SPDX-License-Identifier: Apache-2.0
/**
 * Re-section a column and a beam in place.
 *
 * Two precast columns are drawn PC24X24 with an IT32/20 inverted tee between
 * them. Then `building.setSection` re-sections C2 to PC24X36 and the tee to
 * IT42/24. Each member is redrawn from the catalogue in that one edit (a
 * column's plan size, a beam's width, depth and section name) and keeps its
 * id, mark, placement, phase and construction stage: no delete and redraw.
 * A section the member can't take is refused in words listing the families
 * it can; the script reports that refusal for a made-up PC99X99.
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * ("run this script"), or `npm run example -- column-resection`.
 */
import { building, defineScript, units } from "@permitzip/bim-script";

const ft = units.ft;
// Far outside the Showcase campus and the other precast examples.
const X0 = 860;
const Y0 = 760;
const at = (x: number, y: number) => ({ x: ft(X0 + x), y: ft(Y0 + y) });
const inches = (mm: unknown) => {
  if (typeof mm !== "number" || !Number.isFinite(mm)) throw new Error("Expected a member dimension in millimetres.");
  return Math.round((mm / 25.4) * 10) / 10;
};
function designation(values: unknown) {
  if (!values || typeof values !== "object" || !("mark" in values) || !("struct.section" in values)) throw new Error("The member needs a mark and section.");
  return { mark: values.mark, section: values["struct.section"] };
}

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["column", "beam"] },
  run(ctx) {
    const named = (name: string) => ctx.model.levels().find((l) => l.kind === "level" && l.name === name)?.id;
    const l1 = named("Level 1") ?? building.level(ctx, { name: "Level 1", elevation: ft(0) });
    const l2 = named("Level 2") ?? building.level(ctx, { name: "Level 2", elevation: ft(11) });

    const c1 = building.column(ctx, { level: l1, at: at(0, 0), topLevel: l2, topOffset: units.in(-42), section: "PC24X24", mark: "C1" });
    const c2 = building.column(ctx, { level: l1, at: at(24, 0), topLevel: l2, topOffset: units.in(-42), section: "PC24X24", mark: "C2" });
    const tee = building.beam(ctx, { level: l2, from: at(0, 0), to: at(24, 0), section: "IT32/20", mark: "IT-1" });

    // The load went up: re-section C2 and the tee in place.
    building.setSection(ctx, c2, "PC24X36");
    building.setSection(ctx, tee, "IT42/24");

    let refused = "";
    try {
      building.setSection(ctx, c1, "PC99X99");
    } catch (e) {
      refused = (e as Error).message;
    }

    const column = (id: string) => {
      const c = ctx.model.get(id);
      if (c.kind !== "column") throw new Error(`${id} is not a column`);
      const size = c.size;
      if (!size || typeof size !== "object" || !("x" in size) || !("y" in size)) throw new Error("Expected a column with a plan size.");
      return { id, ...designation(c.values), sizeIn: [inches(size.x), inches(size.y)] };
    };
    const b = ctx.model.get(tee);
    if (b.kind !== "beam") throw new Error(`${tee} is not a beam`);
    ctx.report("Re-sectioned in place", {
      columns: [column(c1), column(c2)],
      beam: { id: tee, ...designation(b.values), sectionName: b.sectionName, widthIn: inches(b.widthMm), depthIn: inches(b.depthMm) },
      refused,
    });
    ctx.note({ publicNote: "Re-section a precast column and an inverted tee in place; each is redrawn from the catalogue and keeps its id and mark." });
    ctx.label("Re-section column C2 to PC24X36 and tee IT-1 to IT42/24");
  },
});
