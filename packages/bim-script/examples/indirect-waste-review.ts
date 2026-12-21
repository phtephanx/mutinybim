// SPDX-License-Identifier: Apache-2.0
// Two open outlets, two possible floor sinks and an unverified selection.
// The dimensions and limits are study inputs. Confirm actual openings, rim,
// discharge direction, splash, flow and local requirements separately.
import { building, defineScript, equipment, plumbing, routes, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["part", "part_type", "run_segment", "mep_system", "load_point"] },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Compare an open pipe with two candidate receptors before selecting its discharge location." });
    const inch = units.in;
    const level = building.level(ctx, { name: "Discharge study", elevation: inch(0) });
    const at = (x: number) => ({ x: inch(x), y: inch(0) });
    const place = (mark: string, x: number) => equipment.place(ctx, {
      level, mark, type: "builtin:plumbing-floor-sink@1", at: at(x), height: inch(-8),
    }).id;
    const near = place("FS-1", 0), far = place("FS-2", 36);
    const pipe = routes.along(ctx, {
      level, domain: "pipe", size: routes.pipe(inch(1.5), "pvc"),
      system: { id: "study-iw", name: "Indirect waste", kind: "indirect_waste" },
      height: inch(36), points: [at(0), { ...at(0), height: inch(6) }],
    });
    const end = { segment: pipe.segment(1), end: "end" } as const;
    const opening = { width: inch(10), depth: inch(10), rimOffset: inch(8) };
    const review = { ...end, opening, minimumGap: inch(3), maximumGap: inch(9) };
    ctx.report("Centred", plumbing.reviewIndirectWaste(ctx, { ...review, receptor: near }));
    ctx.report("Misses FS-2", plumbing.reviewIndirectWaste(ctx, { ...review, receptor: far }));
    ctx.report("No receptor", plumbing.reviewIndirectWaste(ctx, end));
    // This 1 in PVC size lacks a listed OD. Its downward drop still has a
    // known elevation gap, but the edge clearance remains unverified.
    const drain = routes.along(ctx, {
      level, domain: "pipe", size: routes.pipe(inch(1), "pvc"),
      system: { id: "study-cd", name: "Condensate", kind: "condensate" },
      height: inch(36), points: [at(36), { ...at(36), height: inch(6) }],
    });
    const outlet = { segment: drain.segment(1), end: "end", opening, receptor: far } as const;
    ctx.report("Condensate", plumbing.reviewIndirectWaste(ctx, outlet));
    // A synthetic field measurement, never inferred from the nominal size.
    ctx.report("Condensate with measured OD", plumbing.reviewIndirectWaste(ctx, {
      ...outlet, outsideDiameter: units.mm(33.4),
    }));
    ctx.label("Review indirect waste and condensate outlets over floor sinks");
  },
});
