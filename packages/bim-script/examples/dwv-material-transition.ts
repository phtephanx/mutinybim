// SPDX-License-Identifier: Apache-2.0
// Change the material of part of a drain: a 2" PVC sanitary line whose middle
// stretch becomes cast iron, joined at each end by a named no-hub transition
// coupling. The router never picks a material-change fitting for you: leave
// `coupling` off to read the refusal, which says what to name.
import { building, defineScript, routes, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["run_segment", "run_fitting", "mep_system"] },
  parameters: {
    coupling: { type: "boolean", label: "Name the transition coupling (else the edit is refused and says what to name)", default: true },
  },
  run(ctx, { coupling }) {
    const level = building.level(ctx, { name: "Level 1", elevation: units.mm(0) });
    // Outside the building in the Showcase demo, on a separate synthetic system.
    const X = 215_000;
    const Y = 215_000;
    const pt = (x: number, y: number) => ({ x: units.mm(X + x), y: units.mm(Y + y) });
    const system = { id: ctx.id("dwv-material-sanitary"), kind: "sanitary" as const, name: "Material change exercise" };

    // A straight 2" PVC drain, 2 m long.
    const run = routes.along(ctx, { level, domain: "pipe", system, id: "demo-dwv-mat", size: routes.pipe(units.in(2), "pvc"), height: units.mm(1000), points: [pt(0, 0), pt(2000, 0)] });

    // The middle 800 mm becomes cast iron at the same 2" size. With the coupling named, a transition coupling
    // goes at each end of the stretch; without it the edit is refused. Each piece keeps its own material.
    routes.resize(ctx, {
      id: "demo-dwv-mat-ci",
      segments: [run.segment(1)],
      from: units.mm(600),
      to: units.mm(1400),
      size: routes.pipe(units.in(2), "cast_iron"),
      ...(coupling ? { transition: { family: "dwv.transition_coupling" } } : {}),
    });

    ctx.note({ publicNote: "A cast iron stretch in a PVC drain, joined at each end by a named no-hub transition coupling. Check the coupling's listing and both pipe standards." });
    ctx.label("PVC drain with a cast iron stretch and two transition couplings");
  },
});
