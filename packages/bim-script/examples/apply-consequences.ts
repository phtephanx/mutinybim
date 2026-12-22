// SPDX-License-Identifier: Apache-2.0
// Read what an apply would really do before it is offered for approval. ctx.consequences() reads the
// staged steps and the working copy, never the label: added, changed and deleted elements by family
// (delete, export, sign-off, geometry, property, create), a short sample (moves with
// lengths in the model’s units, other values before → after), and flags for deletes, file exports and bulk
// changes. The preview's `consequences` and the person's approval show
// the same summary. Run it once to draw two sample walls; run it again with rework to move the first
// wall and delete the second, and read the delete flag before you ask for approval. With showcase on, it
// stages the same kind of rework on the Showcase print room (A-101, room 105) under an understated label,
// for the person to decline: the approval shows what really changes, whatever the label says.
import { building, defineScript, units, type ScriptContext } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["wall", "opening"] },
  parameters: {
    rework: { type: "boolean", label: "Move the first sample wall north 2 ft and delete the second", default: false },
    showcase: { type: "boolean", label: "Stage the rework on the Showcase print room instead (preview it, then decline)", default: false },
  },
  run(ctx, { rework, showcase }) {
    const mm = (ft: number) => units.in_(units.ft(ft), "mm");
    if (showcase) {
      // A label that says less than the edit does: the approval lists the move and the delete anyway.
      const west = ctx.model.ofKind("wall").find((w) => w.id === "w-l1-print-w");
      const south = ctx.model.ofKind("wall").find((w) => w.id === "w-l1-print-s");
      const hosted = ctx.model.ofKind("opening").filter((o) => o.hostId === south?.id);
      if (!west || !south || hosted.length !== 1 || hosted[0]?.id !== "d-106") {
        ctx.report("What applying this does", "Load the original Showcase print room with walls w-l1-print-w and w-l1-print-s and door D106.");
        return;
      }
      ctx.label("Tidy the print room");
      ctx.note({ publicNote: "Stage a print room rework on the Showcase to read its consequences; decline it on the approval." });
      ctx.edit({ type: "move_elements", ids: [west.id], delta: { x: mm(2), y: 0 } });
      // The wall's door goes with it: an opening can't be left without its host.
      ctx.edit({ type: "delete_elements", ids: [south.id, "d-106"], policy: "disconnect" });
      report(ctx);
      return;
    }
    // Use only walls this example identified. Matching coordinates alone
    // could select unrelated walls in someone's project.
    const prefix = (yFt: number) => "example-apply-consequences-wall-" + yFt;
    if (rework) {
      const walls = ctx.model.ofKind("wall");
      const first = walls.find((w) => w.id === prefix(0) + "-1");
      const second = walls.find((w) => w.id === prefix(10) + "-1");
      if (!first || !second) {
        ctx.report("What applying this does", "Draw the two sample walls with rework off before trying to change them.");
        return;
      }
      ctx.label("Shift a sample wall and remove its neighbour");
      ctx.note({ publicNote: "Move one sample wall and delete the other, to read the apply's consequences." });
      ctx.edit({ type: "move_elements", ids: [first.id], delta: { x: 0, y: mm(2) } });
      ctx.edit({ type: "delete_elements", ids: [second.id], policy: "disconnect" });
    } else {
      const level = building.level(ctx, { name: "Level 1", elevation: units.ft(0) });
      ctx.label("Two sample walls");
      ctx.note({ publicNote: "Draw two sample walls whose apply consequences can be read." });
      for (const yFt of [0, 10]) {
        building.wall(ctx, { id: prefix(yFt), level, from: { x: units.ft(0), y: units.ft(yFt) }, to: { x: units.ft(20), y: units.ft(yFt) },
          thickness: units.in(6), height: units.ft(9) });
      }
    }
    report(ctx);
  },
});

/** What applying the staged steps does, as the approval will show it. */
function report(ctx: ScriptContext): void {
  const what = ctx.consequences();
  ctx.report("What applying this does", {
    added: what.added, changed: what.changed, deleted: what.deleted,
    deletes: what.deletes, exportsFiles: what.exportsFiles, bulk: what.bulk,
    families: what.groups.map((g) => ({ family: g.family, elements: g.elements, operations: g.operations.map((o) => o.type) })),
    sample: what.groups.flatMap((g) => g.sample.slice(0, 1).map((s) => ({ family: g.family, id: s.id, ...(s.summary ? { summary: s.summary } : {}), fields: s.fields ?? [] }))),
  });
}
