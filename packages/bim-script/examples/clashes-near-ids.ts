/**
 * Check only the clashes near the pipes a script drew, at the default scope.
 * Two pipes cross at the west end, an unrelated pair crosses 30 m east, and a
 * third new pipe runs clear 60 m east. Checking the two new pipes by id finds
 * the west crossing only: each id is checked within the scope radius around
 * it, never across the span between scattered ids. `involving: true` keeps
 * only the findings that name one of the ids, not every finding near them.
 *
 * Run locally with `npm run example -- clashes-near-ids`.
 */
import { building, checks, defineScript, routes, units } from "@permitzip/bim-script";

const { mm, in: inch } = units;

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["run_segment", "run_fitting", "mep_system"] },
  parameters: {},
  run(ctx) {
    const level = building.level(ctx, { id: "clash-ids-level", name: "Clash check level", elevation: mm(0) });
    const pipe = (name: string, from: { x: number; y: number }, to: { x: number; y: number }) =>
      routes.along(ctx, {
        level, domain: "pipe", size: routes.pipe(inch(2), "copper"), height: mm(2600),
        system: { id: `clash-ids-${name}`, kind: "domestic_cold_water", name: `DCW ${name}` },
        points: [{ x: mm(from.x), y: mm(from.y) }, { x: mm(to.x), y: mm(to.y) }],
      });

    // The new work: one pipe that crosses an existing pipe, one that runs clear far away.
    const west = pipe("west", { x: 300000, y: 1000 }, { x: 302000, y: 1000 });
    // The catalogue lacks this drain's outside diameter. The clash is still
    // reported, with the nominal diameter assumption in the message.
    const drop = { x: mm(301000), y: mm(1000) };
    routes.along(ctx, {
      level, domain: "pipe", size: routes.pipe(inch(1), "pvc"), height: mm(3200),
      system: { id: "clash-ids-west-existing", kind: "condensate", name: "Existing drain" },
      points: [drop, { ...drop, height: mm(2000) }],
    });
    // An unrelated crossing between the two new pipes.
    pipe("middle-a", { x: 330000, y: 1000 }, { x: 332000, y: 1000 });
    pipe("middle-b", { x: 331000, y: 0 }, { x: 331000, y: 2000 });
    const east = pipe("east", { x: 360000, y: 1000 }, { x: 362000, y: 1000 });

    const ids = [west.segment(1), east.segment(1)];
    ctx.report("New pipes", ids);
    const near = checks.clashes(ctx, { ids, types: ["hard", "clearance"] });
    ctx.report("Clashes near the new pipes", near.map((f) => ({ rule: f.rule, elements: f.elementIds, message: f.message })));
    ctx.report("Report near the new pipes", checks.clashReport(ctx, { scope: "all", ids, types: ["hard", "clearance"], detail: "summary" }));
    // Near is not naming: `involving: true` keeps only findings that name one of the ids.
    ctx.report("Clashes the new pipes are in", checks.clashes(ctx, { ids, involving: true, types: ["hard", "clearance"] }).map((f) => f.elementIds));
    ctx.report("Whole model", checks.clashReport(ctx, { scope: "all", types: ["hard", "clearance"], detail: "summary" }));
    if (ctx.decisions.storybook({ limit: 1 }).strictProvenance) {
      ctx.note({ publicNote: "Drew test pipes and checked only the clashes near the new ones." });
    }
    ctx.label("Check clashes near new pipes");
  },
});
