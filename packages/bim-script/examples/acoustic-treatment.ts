/** A neutral panel bay. Coefficients are invented to exercise the review, never room measurements. */
import { acoustics, building, defineScript, documents, equipment, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["wall", "part_type", "part", "mounting_plane", "opening", "element_type", "view"] },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Compare an acoustic panel remount with a stock change." });
    const level = building.level(ctx, { name: "Level 1", elevation: units.mm(0) });
    const wall = building.walls(ctx, { level, points: [{ x: units.mm(0), y: units.mm(0) }, { x: units.mm(3600), y: units.mm(0) }],
      thickness: units.mm(120), height: units.mm(2700) }).element(1);
    const size = { width: units.mm(600), length: units.mm(1200), thickness: units.mm(50) };
    const fabric = { ...size, product: "Fabric 50", role: "absorber", mount: "wall" } as const;
    ctx.edit({ type: "save_part_types", types: [
      { typeId: "ac.fabric", definition: acoustics.panel({ ...fabric, reports: [{
        product: fabric.product, role: fabric.role, mount: fabric.mount, thicknessMm: 50,
        source: "Synthetic example", revision: "A", basis: "assumed", backing: "Board", gapMm: 25,
        bands: [0.15, 0.45, 0.72, 0.81, 0.86, 0.75],
      }] }) },
      { typeId: "ac.timber", definition: acoustics.panel({ ...size, product: "Timber", role: "reflector", mount: "wall" }) },
      { typeId: "ac.cloud", definition: acoustics.panel({ ...size, product: "Cloud", role: "absorber", mount: "cloud" }) },
    ] });
    const ids = ["ac.fabric", "ac.timber", "ac.timber"].map((type, i) => equipment.place(ctx, {
      level, type, mark: "W0" + (i + 1), height: units.mm(800),
      onWall: { wall, along: units.mm(900 + i * 800), side: 1 }, values: { ac_gap: 25, ac_backing: "Board" },
    }).id);
    ctx.edit({ type: "create_mounting_plane", planeId: "ac.plane", levelId: level, name: "Cloud backing",
      heightMm: 2600, corner1: { x: 0, y: 0 }, corner2: { x: 3600, y: 3000 } });
    ctx.edit({ type: "place_part", partId: "ac.c01", typeId: "ac.cloud", levelId: level,
      planeId: "ac.plane", position: { x: 1800, y: 1500 }, mark: "C01", values: { ac_gap: 80, ac_backing: "Board" } });
    ids.push("ac.c01");
    const view = acoustics.schedule(ctx, "ac.schedule", "Panel bay treatment");
    const before = acoustics.takeoff(ctx, ids);
    ctx.edit({ type: "set_parameters", id: ids[0]!, scope: "instance", values: { ac_gap: 75 } });
    const moved = acoustics.takeoff(ctx, ids);
    if (before.rows[0]?.basis !== "Assumed" || moved.rows[0]?.bands !== null || JSON.stringify(before.cuts) !== JSON.stringify(moved.cuts))
      throw new Error("A remount should invalidate the source and preserve stock.");
    equipment.changeType(ctx, { parts: ids[1]!, type: "ac.fabric" });
    const final = acoustics.takeoff(ctx, ids);
    if (final.cuts.find((c) => c.typeId === "ac.fabric")?.count !== 2 || final.rows[1]?.basis !== "Assumed")
      throw new Error("The swap should retain the mount and change the stock count.");
    const rows = documents.scheduleRows(ctx, view).rows;
    if (!final.rows.every((p) => rows.some((r) => r.element === p.id && r.cells.treatment_basis === p.basis)))
      throw new Error("The treatment schedule disagrees with the edited panels.");
    ctx.report("Acoustic treatment", { before: before.cuts, remount: moved.rows[0], afterSwap: final });
  },
});
