// SPDX-License-Identifier: Apache-2.0
// An indirect waste line stops 100 mm above a floor sink on purpose. Marking that
// end open as designed takes it off the open-run-end list. The mark is not a
// verdict: the review below still measures the air gap and the opening, and an
// end that is open by accident stays listed. The dimensions are study inputs.
import { building, checks, defineScript, equipment, plumbing, routes, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["part", "part_type", "run_segment", "mep_system", "load_point"] },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Mark the discharge end that is meant to stay open, then check what is still open and what the air gap measures." });
    const inch = units.in;
    const level = building.level(ctx, { name: "Discharge study", elevation: inch(0) });
    const at = (x: number) => ({ x: inch(x), y: inch(0) });
    const sink = equipment.place(ctx, { level, mark: "FS-1", type: "builtin:plumbing-floor-sink@1", at: at(0), height: inch(-8) }).id;
    const pipe = routes.along(ctx, {
      level, domain: "pipe", size: routes.pipe(inch(1.5), "pvc"),
      system: { id: "study-iw", name: "Indirect waste", kind: "indirect_waste" },
      height: inch(36), points: [at(0), { ...at(0), height: inch(6) }],
    });
    // The pipe's top end is a stub left open by accident; its lower end is the air gap.
    plumbing.markOpenEnd(ctx, { segment: pipe.segment(1), end: "end", reason: "Air gap over FS-1" });
    ctx.report("Still open", checks.openEnds(ctx, { domains: ["pipe"] }));
    ctx.report("Open on purpose", checks.openEnds(ctx, { domains: ["pipe"], includeIntentional: true }));
    ctx.report("Air gap", plumbing.reviewIndirectWaste(ctx, {
      segment: pipe.segment(1), end: "end", receptor: sink,
      opening: { width: inch(10), depth: inch(10), rimOffset: inch(8) }, minimumGap: inch(3), maximumGap: inch(9),
    }));
    ctx.label("Mark an indirect discharge end open on purpose");
  },
});
