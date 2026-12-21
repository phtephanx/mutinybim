// SPDX-License-Identifier: Apache-2.0
/**
 * A supply trunk that steps down three sizes with the top of duct held level,
 * the way it runs tight under structure: every reducer is eccentric, flat on
 * top, and the smaller duct beyond each one sits on the reducer's shifted
 * centreline. Shows the three ways to ask for one:
 *
 * 1. `fittings: { transition }` on `routes.along` when the trunk continues at a new size;
 * 2. `swap_fitting` on a reducer already drawn concentric (what is beyond it moves with it);
 * 3. `transition` on `routes.resize` when a stretch of a piece takes a new size.
 *
 * `flat` is read looking from the duct that stays to the duct that moves:
 * `top` / `bottom` keep that face level, `left` / `right` keep that side straight.
 */
import { building, checks, defineScript, routes, units } from "@permitzip/bim-script";

const FLAT_TOP = { family: "duct.transition.eccentric", params: { flat: "top" } } as const;

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["mep_system", "run_segment", "run_fitting"] },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Synthetic flat-top trunk. Sizes, taps and pressure losses are for illustration; confirm them for a real system." });
    const { ft, in: inch } = units;
    const level = ctx.model.levels()[0]?.id ?? building.level(ctx, { name: "Level 1", elevation: ft(0) });
    const at = (x: number, y: number) => ({ x: ft(x + 1500), y: ft(y + 900) });
    const run = { level, domain: "duct", system: { id: "ftop-sa", kind: "supply_air", name: "Flat-top supply trunk" } } as const;
    const tap = (id: string, trunk: string, x: number) =>
      routes.branch(ctx, { ...run, id, trunk, size: routes.rect(inch(10), inch(6)), points: [at(x, 0), at(x, 5)] });

    // 30x16 with its centreline at 10 ft: the top of duct is at 10'-8" and stays there.
    const a = routes.along(ctx, { ...run, id: "ftop-a", size: routes.rect(inch(30), inch(16)), height: ft(10), points: [at(0, 0), at(20, 0)] });
    tap("ftop-t1", a.segment(1), 12);

    // 1. Continue at 24x14 and ask for the reducer: the new run goes 1 in. up, onto the reducer's small end.
    const b = routes.along(ctx, { ...run, id: "ftop-b", size: routes.rect(inch(24), inch(14)), from: routes.atRunEnd(a.segment(1), "end"), fittings: { transition: FLAT_TOP }, points: [at(20, 0), at(40, 0)] });
    tap("ftop-t2", b.segment(1), 32);

    // 2. Continue at 18x12 with the system's own (concentric) reducer, tap it, then swap the reducer:
    //    the 18x12 run and its tap rise 1 in. with the reducer's small end.
    const c = routes.along(ctx, { ...run, id: "ftop-c", size: routes.rect(inch(18), inch(12)), from: routes.atRunEnd(b.segment(1), "end"), points: [at(40, 0), at(70, 0)] });
    tap("ftop-t3", c.segment(1), 50);
    // The kit declares model fields as unknown. Read just the coordinates and links this example uses.
    type Point = { y: number; z: number };
    type Port = { position: Point; link?: { elementId: string } };
    const reducers = () => ctx.model.ofKind("run_fitting")
      .filter((f) => f.systemId === "ftop-sa" && f.fittingType === "transition")
      .map((f) => ({ id: f.id, ports: f.ports as readonly Port[], flat: (f.params as { flat?: string } | undefined)?.flat }));
    const drawnConcentric = reducers().find((f) => f.ports.some((p) => p.link?.elementId === c.segment(1)));
    if (!drawnConcentric) throw new Error("Expected a reducer where the 18x12 run starts.");
    ctx.edit({ type: "swap_fitting", fittingId: drawnConcentric.id, ...FLAT_TOP });

    // 3. The last 12 ft of that piece drops to 12x10, flat on top again.
    routes.resize(ctx, { segments: [c.segment(1)], from: ft(18), size: routes.rect(inch(12), inch(10)), transition: FLAT_TOP });

    // The top of duct never moves: every trunk piece's centreline height plus half its depth is 10'-8".
    const trunk = ctx.model.ofKind("run_segment")
      .filter((s) => s.systemId === "ftop-sa" && Math.abs((s.start as Point).y - (s.end as Point).y) < 0.5)
      .map((s) => {
        const size = s.size;
        if (!size || typeof size !== "object" || !("shape" in size) || size.shape !== "rect" ||
            !("width" in size) || typeof size.width !== "number" || !("height" in size) || typeof size.height !== "number") {
          throw new Error(`Expected a rectangular trunk at ${s.id}.`);
        }
        return { id: s.id, start: s.start as Point, width: size.width, height: size.height };
      });
    const tops = trunk.map((s) => s.start.z + s.height / 2);
    const sizes = [...new Set(trunk.map((s) => `${Math.round(s.width / 25.4)}x${Math.round(s.height / 25.4)}`))];
    if (sizes.length !== 4) throw new Error(`Expected four trunk sizes, found ${sizes.join(", ")}.`);
    if (tops.some((z) => Math.abs(z - tops[0]!) > 0.5)) throw new Error(`The top of duct moved: ${tops.map((z) => Math.round(z)).join(", ")} mm.`);

    // Each joint is closed: both ends of every reducer are joined, and each end sits on the centreline of the duct joined there.
    const made = reducers();
    if (made.length !== 3) throw new Error(`Expected three reducers, found ${made.length}.`);
    for (const f of made) {
      for (const port of f.ports) {
        const piece = trunk.find((s) => s.id === port.link?.elementId);
        if (!piece) throw new Error(`${f.id} has an end joined to no duct.`);
        const off = Math.hypot(port.position.y - piece.start.y, port.position.z - piece.start.z);
        if (off > 0.5) throw new Error(`${f.id} sits ${off.toFixed(1)} mm off the ${piece.id} centreline.`);
      }
    }
    // Only the trunk's two ends and the three tap stubs are left open.
    const open = checks.openEnds(ctx, { ids: ctx.model.ofKind("run_segment").filter((s) => s.systemId === "ftop-sa").map((s) => s.id) }).runEnds;
    if (open.length !== 5) throw new Error(`Expected five open ends (the trunk's two and three tap stubs), found ${open.length}.`);
    ctx.report("Flat-top trunk", { sizes, topOfDuctMm: Math.round(tops[0]!), reducers: made.map((f) => ({ id: f.id, flat: f.flat })), openEnds: open.length });
    ctx.label("Supply trunk stepping down three sizes, flat on top, taps on one side");
  },
});
