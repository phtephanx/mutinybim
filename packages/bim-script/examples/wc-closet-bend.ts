// SPDX-License-Identifier: Apache-2.0
/**
 * A water closet's 3 in. waste on a closet bend (#1253).
 *
 * A floor-mounted water closet drains straight down. Its 3 in. PVC waste
 * drops to 2 ft below the floor, turns level, runs 16 in., and turns again.
 * The system's default for a vertical drop turning level is a long sweep.
 * Two long sweeps need 1'-8 13/16" of that 16 in. leg, so the kernel refuses
 * the route, names the family whose take-out it used, and names a shorter
 * family that fits in the words a route takes (`fittings: { drain_turn_vh:
 * { family: "dwv.quarter_bend_short_sweep" } }`).
 *
 * A closet bend under the outlet takes far less. `fittings: { drain_turn_vh:
 * { family: "dwv.closet_bend" } }` names it for the drop-to-level turn only.
 * The level-to-level turn keeps the long sweep, because a 3 in. short sweep
 * or 1/4 bend is not made for that turn. `pipe_elbow_90` would do the same:
 * on a drain it names one family for every 90° turn the family is made for.
 * A family's id alone is shorthand for `{ family }` at its default
 * parameters, as this script writes it.
 *
 * `routes.fittingSlots` lists the slots a run fills. A slot it doesn't fill
 * (`elbow_round` is a duct and conduit slot) is refused by name rather than
 * ignored.
 *
 * Set `closet_bend` off to read the refusal. Run it: `npm run example --
 * wc-closet-bend`, or paste it to an assistant connected to the MutinyBIM
 * tool server.
 */
import { building, defineScript, equipment, routes, units } from "@permitzip/bim-script";

const ft = units.ft;
const inch = units.in;
// Clear of the building in the Showcase demo, beside the P-107 sheet's own copy.
const X = 330_000;
const Y = 250_000;
const at = (dx: number, dy: number) => ({ x: units.mm(X + dx), y: units.mm(Y + dy) });

export default defineScript({
  kind: "route",
  reads: { levels: true, kinds: ["part", "part_type", "mep_system", "run_segment", "run_fitting"] },
  parameters: {
    closet_bend: { type: "boolean", label: "Use a closet bend under the outlet (off: the default long sweep, refused)", default: true },
  },
  run(ctx, { closet_bend }) {
    const level = building.level(ctx, { name: "Level 1", elevation: units.mm(0) });
    const sanitary = { id: ctx.id("wc-closet-bend-san"), kind: "sanitary", name: "Sanitary (closet bend example)" } as const;

    // The slots a 3" sanitary run fills: drain_turn_vh is a vertical drop turning level.
    ctx.report("Slots a sanitary pipe run fills", routes.fittingSlots(ctx, { domain: "pipe", systemKind: "sanitary" }));
    const bends = routes.fittingTypes(ctx, { domain: "pipe", service: "drainage" }).filter((f) => f.fittingTypes.includes("elbow"));
    ctx.report("Drainage bends", bends.map((f) => ({ id: f.id, name: f.name })));

    const wc = equipment.place(ctx, { id: "wc-1a", level, type: "builtin:water-closet-floor@1", at: at(0, 0), mark: "WC-1A" });
    // The waste connector is 150 mm behind the closet's centre: the leg starts straight below it.
    const legStart = at(-150, -Math.round(16 * 25.4));
    const run = routes.along(ctx, {
      id: "wc-1a-waste",
      level,
      domain: "pipe",
      size: routes.pipe(inch(3), "pvc"),
      system: sanitary,
      height: ft(-2),
      from: routes.atConnector(wc.id, "waste"),
      points: [legStart, at(-150 + Math.round(5 * 304.8), -Math.round(16 * 25.4))],
      capEnd: true,
      // Shorthand for { drain_turn_vh: { family: "dwv.closet_bend" } }.
      ...(closet_bend ? { fittings: { drain_turn_vh: "dwv.closet_bend" } } : {}),
    });

    const placed = ctx.model.ofKind("run_fitting").filter((f) => f.id.startsWith(run.prefix) && f.fittingType === "elbow").map((f) => ({ id: f.id, family: f.family, label: f.label }));
    ctx.report("Elbows placed", placed);
    ctx.note({ publicNote: "Route a water closet's 3 in. waste on a closet bend where a long sweep doesn't fit." });
    ctx.label(closet_bend ? "WC-1A waste: closet bend under the outlet, long sweep at the level turn" : "WC-1A waste on the default long sweeps");
  },
});
