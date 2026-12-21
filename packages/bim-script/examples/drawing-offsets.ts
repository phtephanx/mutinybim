// Compare one wall with two independent, synthetic background drawings.
// Set showcase to true for a read-only review of the drawings already in Showcase.
import { building, checks, defineScript, documents, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["wall", "column", "drawing_underlay", "reference_plane", "view"] },
  parameters: {
    showcase: { type: "boolean", label: "Review existing Showcase links only", default: false },
    aligned: { type: "boolean", label: "Put the sample wall on the line", default: false },
  },
  run(ctx, { showcase, aligned }) {
    if (!showcase) {
      ctx.note({ publicNote: "Compare a test wall with synthetic DWG and PDF backgrounds." });
      const level = ctx.model.levels()[0]?.id ?? building.level(ctx, { name: "Level 1", elevation: units.ft(0) });
      const y = units.in(aligned ? 0 : -10);
      building.walls(ctx, { level, thickness: units.in(6), height: units.ft(10),
        points: [{ x: units.ft(300), y }, { x: units.ft(320), y }] });
      for (const format of ["dwg", "pdf"] as const) {
        // At 1:72 one PDF point represents one model inch.
        documents.linkCad(ctx, {
          name: "Synthetic plan." + format, format, host: { kind: "level", level },
          ...(format === "pdf" ? { page: 2, paperScale: "1:72" } : { cadUnit: "in" as const }),
          modelAt: { x: units.ft(300), y: units.ft(0) },
          vectors: { unit: "in", layers: [{ name: "A-WALL" }],
            segments: [3, -3].map(offset => ({ x1: 0, y1: offset, x2: 240, y2: offset, layer: "A-WALL" })) },
        });
      }
    }
    const items = checks.clashes(ctx, { types: ["drawings"], maxFindings: 100 });
    ctx.report("Shifted walls and columns, first 100", items.map(f => ({ id: f.id, message: f.message })));
  },
});
