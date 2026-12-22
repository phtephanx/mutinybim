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
    // The north entrance projects 2.5 ft beyond the room. Mark the envelope wall and door as external.
    const perimeter = [at(0, 0), at(40, 0), at(40, 8), at(12, 8), at(12, 10.5), at(4, 10.5), at(4, 8), at(0, 8)];
    const walls = building.walls(ctx, { level, points: perimeter, closed: true, thickness: units.in(6), height: units.ft(10), values: { "architecture.is_external": true } });
    building.room(ctx, { level, number: "EX-68", name: "Main Corridor", outline });
    // A buried slab clips the corner of D3's discharge in plan. Its highest face is below the room floor's underside.
    building.floor(ctx, { level, points: outline, thickness: units.in(6) });
    building.floor(ctx, { level, points: [at(10, 7), at(14, 7), at(14, 13), at(10, 13)], thickness: units.in(12), baseOffset: units.ft(-2) });
    // Two exterior doors in the south wall: D1 is the designated exit, D2 is an ordinary door.
    const exit = building.door(ctx, { wall: walls.element(1), along: units.ft(8), width: units.in(36), mark: "D1" });
    building.door(ctx, { wall: walls.element(1), along: units.ft(30), width: units.in(36), mark: "D2" });
    const projected = building.door(ctx, { wall: walls.element(5), along: units.ft(4), width: units.in(36), external: true, mark: "D3" });
    const em = equipment.place(ctx, { level, type: "builtin:troffer-2x4-led-em@1", at: at(8, 4), height: units.ft(9), mark: "EM1" });
    electrical.setLuminaireIes(ctx, em, { profile: "troffer_2x4_led", emergencyMode: "battery_pack", emergencyLumens: 1400, egressFixture: true });

    // On a model with the Openings add-on, exitDoors: "designated" picks the doors whose Designated exit is Yes.
    type Path = { name: string; kind: string; gridPoints: unknown[]; minFc: number; minFc90Min: number; evidence: { status: string } };
    type Detail = { paths: Path[]; coverage: { exitDoors: unknown; uncheckedRoutes: unknown } };
    const check = (exitDoors?: string[]) => {
      const result = electrical.runEgressLightingCheck<{ ok: true; run: { detail: Detail } } | { ok: false; reason: string }>(
        ctx, { gridSpacing: units.ft(2), ...(exitDoors ? { exitDoors } : {}) },
      );
      if (!result.ok) throw new Error(result.reason);
      return result.run.detail;
    };
    const pads = (r: Detail) => r.paths.filter((p) => p.kind === "exit_discharge").map((p) => p.name);
    // Sampling a door does not mean the emergency light reaches it.
    const lighting = (r: Detail) => r.paths.filter((p) => p.kind === "exit_discharge").map((p) => ({
      name: p.name, samples: p.gridPoints.length, status: p.evidence.status,
      ...(p.evidence.status === "not_checked" ? {} : { minimumFc: p.minFc, minimumFc90Min: p.minFc90Min }),
    }));
    const all = check();
    const designated = check([exit]);
    const entrance = check([projected]);
    ctx.report("Projecting exit D3 only", { pads: pads(entrance), lighting: lighting(entrance), exitDoors: entrance.coverage.exitDoors, unchecked: entrance.coverage.uncheckedRoutes });
    ctx.report("Automatic exit discharge without designations", pads(all));
    ctx.report("Exit discharge sampled at the designated exit only", { pads: pads(designated), lighting: lighting(designated), exitDoors: designated.coverage.exitDoors, unchecked: designated.coverage.uncheckedRoutes });
  },
});
