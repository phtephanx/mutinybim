// SPDX-License-Identifier: Apache-2.0
// Egress lighting sampled only at the doors designated as exits. Creates a synthetic corridor in a new model for review.
import { building, defineScript, electrical, equipment, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["opening"], calc: ["electrical.photometrics_egress"] },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Model a synthetic corridor to compare egress lighting sampled at every exterior door and at the designated exit only." });
    const level = ctx.model.levels()[0]?.id ?? building.level(ctx, { name: "Level 1", elevation: units.ft(0) });
    // Put the example clear of the Showcase building so its rooms cannot mask the outdoor side of either door.
    const at = (x: number, y: number) => ({ x: units.ft(730 + x), y: units.ft(730 + y) });
    const outline = [at(0, 0), at(40, 0), at(40, 8), at(0, 8)];
    const walls = building.walls(ctx, { level, points: outline, closed: true, thickness: units.in(6), height: units.ft(10) });
    building.room(ctx, { level, number: "EX-68", name: "Main Corridor", outline });
    // Two exterior doors in the south wall: D1 is the designated exit, D2 is an ordinary door.
    const exit = building.door(ctx, { wall: walls.element(1), along: units.ft(8), width: units.in(36), mark: "D1" });
    building.door(ctx, { wall: walls.element(1), along: units.ft(30), width: units.in(36), mark: "D2" });
    const em = equipment.place(ctx, { level, type: "builtin:troffer-2x4-led-em@1", at: at(8, 4), height: units.ft(9), mark: "EM1" });
    electrical.setLuminaireIes(ctx, em, { profile: "troffer_2x4_led", emergencyMode: "battery_pack", emergencyLumens: 1400, egressFixture: true });

    // On a model with the Openings add-on, exitDoors: "designated" picks the doors whose Designated exit is Yes.
    type Detail = { paths: { name: string; kind: string }[]; coverage: { exitDoors: unknown; uncheckedRoutes: unknown } };
    const check = (exitDoors?: string[]) => {
      const result = electrical.runEgressLightingCheck<{ ok: true; run: { detail: Detail } } | { ok: false; reason: string }>(
        ctx, { gridSpacing: units.ft(2), ...(exitDoors ? { exitDoors } : {}) },
      );
      if (!result.ok) throw new Error(result.reason);
      return result.run.detail;
    };
    const pads = (r: Detail) => r.paths.filter((p) => p.kind === "exit_discharge").map((p) => p.name);
    const all = check();
    const designated = check([exit]);
    ctx.report("Exit discharge sampled at every exterior door", pads(all));
    ctx.report("Exit discharge sampled at the designated exit only", { pads: pads(designated), exitDoors: designated.coverage.exitDoors, unchecked: designated.coverage.uncheckedRoutes });
  },
});
