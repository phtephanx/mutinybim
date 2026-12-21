/** Preview on disposable Showcase. Compare the same duplex in both plans. */
import { defineScript, documents, routes, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: {},
  run(ctx) {
    const device = ctx.model.find("rec-105");
    if (device?.kind !== "part" || device.host?.kind !== "wall_face") {
      ctx.report("Wall symbol", "Open Showcase with the R-01 wall device.");
      return;
    }
    const mm = units.mm, level = device.levelId;
    const p = (x: number, y: number) => ({ x: mm(device.position.x + x), y: mm(device.position.y + y) });
    ctx.note({ publicNote: "Compare the paper symbol for R-01 below a temporary overhead duct on Showcase." });
    routes.along(ctx, {
      level, domain: "duct", size: routes.rect(mm(300), mm(175)), height: mm(2500),
      system: { id: "symbol-test", kind: "supply_air", name: "Symbol test" },
      points: [p(210, -550), p(210, 550)],
    });
    const sheet = documents.sheet(ctx, { number: "E-901", name: "Wall symbol review", discipline: "electrical" });
    for (const high of [false, true]) {
      const view = documents.planView(ctx, {
        level, name: high ? "R-01 with overhead duct" : "R-01 below duct range", scale: 48,
        viewTop: mm(high ? 2700 : 2000), detailLevel: "medium", visualStyle: "hidden_line",
        crop: { from: p(-1800, -850), to: p(1800, 1450) },
        hide: ["tags", "dimensions", "grids", "rooms", "space_labels", "run_labels", "opening_tags"],
      });
      documents.place(ctx, sheet, view, { x: mm(high ? 520 : 280), y: mm(255) }, 48);
    }
    ctx.report("Wall symbol", { id: device.id, mark: device.mark, sheet });
  },
});
