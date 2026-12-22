/** Two seat origins, two finite faces. Only selected panel bodies are checked for obstructions. */
import { acoustics, building, defineScript, equipment, parts, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["wall", "part_type", "part"] },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Compare two equal-size panels on the same mounts." });
    const mm = units.mm;
    const level = building.level(ctx, { name: "Level 1", elevation: mm(0) });
    const wall = building.walls(ctx, { level, points: [{ x: mm(0), y: mm(0) }, { x: mm(3600), y: mm(0) }],
      thickness: mm(100), height: mm(2700) }).element(1);
    const seat = parts.part("Listening position", { type: "Seat", category: "generic" });
    seat.box({ length: mm(400), width: mm(400), height: mm(450) });
    const stock = { width: mm(600), length: mm(1200), thickness: mm(50), mount: "wall" } as const;
    ctx.edit({ type: "save_part_types", types: [
      { typeId: "sample.seat", definition: seat.build() },
      { typeId: "sample.soft", definition: acoustics.panel({ ...stock, product: "Fabric", role: "absorber" }) },
      { typeId: "sample.hard", definition: acoustics.panel({ ...stock, product: "Wood", role: "reflector" }) },
    ] });
    const seats = [700, 1700].map((x, i) => equipment.place(ctx, {
      level, type: "sample.seat", at: { x: mm(x), y: mm(1625) }, mark: "S" + (i + 1),
    }).id);
    const panelIds = ["sample.soft", "sample.hard"].map((type, i) => equipment.place(ctx, {
      level, type, mark: "W" + (i + 1), height: mm(800), onWall: { wall, along: mm(1200 + 1000 * i), side: 1 },
      values: { ac_gap: 25, ac_backing: "Board" },
    }).id);
    ctx.edit({ type: "create_group", groupId: "path.group", name: "Panel study" });
    ctx.edit({ type: "assign_elements_to_group", groupId: "path.group", ids: [...seats, ...panelIds] });
    const study = { speakerId: seats[0]!, listenerId: seats[1]!, height: mm(1200), panelIds };
    const seating = { seatIds: seats, height: mm(1200), panelIds };
    const pinned = acoustics.listeningMap(ctx, seating);
    const baseline = acoustics.response(ctx, study);
    const before = acoustics.paths(ctx, study);
    const cuts = () => acoustics.takeoff(ctx, panelIds).cuts.sort((a, b) => a.product.localeCompare(b.product));
    const order = cuts();
    acoustics.exchange(ctx, panelIds[0]!, panelIds[1]!);
    const after = acoustics.paths(ctx, study);
    if (before.status !== "Geometry only" || after.status !== "Geometry only" ||
      before.reflections[0]?.role !== "absorber" || after.reflections[0]?.role !== "reflector" ||
      JSON.stringify(cuts()) !== JSON.stringify(order)) throw new Error("Check the hit panel and stock order.");
    const comparison = acoustics.compareMaps(pinned, acoustics.listeningMap(ctx, seating));
    if (comparison.status !== "Compared" || comparison.directions.unknown !== 2) throw new Error("No absorption reports.");
    ctx.report("Seat map", comparison);
    const changed = acoustics.response(ctx, study);
    if (baseline.status !== "Simulation" || changed.status !== "Simulation" || baseline.setup === changed.setup ||
      changed.arrivals[0]?.gains !== null) throw new Error("Missing coefficients must stay unknown.");
    const decay = acoustics.decay("band_hz,edt_s,t20_s,t30_s\n500,0.36,0.39,");
    const trace = acoustics.trace([0, 0.5, 0, -0.7], 8000, 1);
    // Simulated summary records with explicit dummy digests. Never put a private export in a shared script.
    const run = (simulation: typeof baseline, rows: typeof decay, token: string) => JSON.stringify({
      version: 1, simulation, decay: rows, revision: 1, fileDigest: "sha256:" + token.repeat(64),
      source: "Synthetic", air: "Air on", controls: "demo", notes: "", status: "Unverified operator association",
    });
    const a = run(baseline, decay, "a");
    const b = run(changed, acoustics.decay("band_hz,edt_s,t20_s,t30_s\n500,0.34,0.35,"), "b");
    const stale = acoustics.reviewReading(ctx, study, a);
    const current = acoustics.reviewReading(ctx, study, b);
    const difference = acoustics.compareDecay(a, b);
    if (stale.status !== "Not proven" || current.status !== "Same setup" || difference.status !== "Reported B minus A") {
      throw new Error("Check panel association and acquisition settings.");
    }
    ctx.report("Synthetic field exercise", { stale, current, difference });
    ctx.report("Synthetic samples only", { baseline, changed, decay, firstBins: trace.peaks.slice(0, 3) });
    ctx.report("Same stock, different surface", { before, after, order });
  },
});
