/**
 * Ducts through openings made for them in an exterior wall. A 6 in. round
 * outside-air duct ends inside the wall at a 7 in. round opening (where its
 * wall cap goes), and a 12 x 8 in. exhaust duct passes through a 13 x 9 in.
 * louver opening: each is listed as a `penetration` to sleeve and seal, not a
 * `clash-hard`. A third 6 in. duct meets a 5 in. opening, so it is still a
 * hard clash, and the message says the opening is too small for it.
 *
 * Run locally with `npm run example -- duct-through-wall-opening`.
 */
import { building, checks, defineScript, routes, units } from "@permitzip/bim-script";

const { ft, in: inch } = units;

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["wall", "opening", "run_segment", "run_fitting", "mep_system"] },
  parameters: {},
  run(ctx) {
    const p = (x: number, y: number) => ({ x: ft(400 + x), y: ft(y) });
    const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
    const wall = building.wall(ctx, { level, from: p(0, 0), to: p(30, 0), thickness: inch(8), height: ft(12) });
    // Centre each opening on its duct: `sill` is the opening's bottom above the wall's base.
    const centreIn = 10.85 * 12;
    const centre = inch(centreIn);
    const sill = (height: number) => inch(centreIn - height / 2);
    const intake = building.wallOpening(ctx, { wall, along: ft(5), diameter: inch(7), sill: sill(7), mark: "OA-1" });
    const louver = building.wallOpening(ctx, { wall, along: ft(12), width: inch(13), height: inch(9), sill: sill(9), mark: "L-1" });
    const small = building.wallOpening(ctx, { wall, along: ft(20), diameter: inch(5), sill: sill(5), mark: "OA-2" });

    const duct = (name: string, kind: "outside_air" | "exhaust_air", size: ReturnType<typeof routes.round>, x: number, endY: number) =>
      routes.along(ctx, {
        level, domain: "duct", size, height: centre,
        system: { id: `wall-opening-${name}`, kind, name: `${name} duct` },
        points: [p(x, -6), p(x, endY)],
      }).segment(1);
    // Ends 2 in. past the wall line, inside the 8 in. wall, where the wall cap goes.
    const outsideAir = duct("Outside air", "outside_air", routes.round(inch(6)), 5, 2 / 12);
    const exhaust = duct("Exhaust", "exhaust_air", routes.rect(inch(12), inch(8)), 12, 3);
    const tooBig = duct("Undersized", "outside_air", routes.round(inch(6)), 20, 3);

    const found = checks.clashes(ctx, { ids: [outsideAir, exhaust, tooBig], onlyRules: ["clash-hard", "penetration"], scope: "all" })
      .map((f) => ({ rule: f.rule, elements: f.elementIds, message: f.message, ...(f.fix?.hint ? { hint: f.fix.hint } : {}) }));
    ctx.report("Openings", { intake, louver, small });
    ctx.report("Ducts", { outsideAir, exhaust, tooBig });
    ctx.report("Wall findings", found);
    ctx.label(`Ducts through wall openings: ${found.filter((f) => f.rule === "penetration").length} penetration(s), ${found.filter((f) => f.rule === "clash-hard").length} hard clash(es)`);
  },
});
