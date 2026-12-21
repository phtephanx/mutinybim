import { branches, defineScript, equipment, units } from "@permitzip/bim-script";

// Run on Main or on an open proposal, made from Main or from another open proposal.
// reads.linked reads the linked models Main registers. On a proposal the preview
// returns linked_revisions, and bim_apply_output refuses and names the current
// revisions once a linked file or its placement changes. To hold a run to one
// registration, add the complete array as reads.linkedRevisions
// (branch-ifc-revisions reports it on Main).
export default defineScript({
  kind: "layout",
  reads: { levels: true, linked: true, kinds: ["part_type"] },
  parameters: {},
  run(ctx) {
    const level = ctx.model.ofKind("level")[0];
    const wall = level && ctx.model.linkedWalls({ levelId: level.id })[0];
    if (!level || !wall) {
      ctx.report("Linked wall", "Load a linked IFC with a wall on the first level.");
      return;
    }
    // Three quarters along the wall, clear of the Showcase receptacles on the same partition.
    const at = { x: wall.start.x + (wall.end.x - wall.start.x) * 0.75, y: wall.start.y + (wall.end.y - wall.start.y) * 0.75 };
    const toward = { x: at.x + wall.normalLeft.x * 500, y: at.y + wall.normalLeft.y * 500 };
    const snap = ctx.model.snapToLinkedWall(at, { levelId: level.id, modelId: wall.linkedModelId, preferRoomSidePoint: toward });
    if (!snap) throw new Error("No finish face within reach.");
    ctx.note({ publicNote: "Host a sidewall register on the first linked partition." });
    const part = equipment.place(ctx, { level: level.id, type: "builtin:sidewall-register-10x6@1",
      at: { x: units.mm(snap.pointOnFace.x), y: units.mm(snap.pointOnFace.y) }, height: units.ft(7), values: { airflow: 75 } });
    ctx.edit({ type: "set_part_host", ids: [part.id], host: snap.host });
    ctx.label("Sidewall register on the linked wall");
    ctx.report("Linked wall", {
      branch: branches.current(ctx)?.name ?? "Main", partId: part.id, globalId: snap.host.globalId, stationMm: snap.stationMm,
      linkedRevisions: ctx.model.linkedModels().filter(m => m.source === "host").map(m => m.revision ?? null),
    });
  },
});
