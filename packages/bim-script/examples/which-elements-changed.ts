/** Name the added elements that changed a lighting result: rerun it with each group taken out, in memory. */
import { building, checks, defineScript, electrical, equipment, units } from "@permitzip/bim-script";

const { ft, in: inch } = units;
const corner = (x: number, y: number) => ({ x: ft(x - 50), y: ft(y - 50) });

export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Add a sample landing to compare how a VAV box and a receptacle affect floor lighting." });
    const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
    const outline = [corner(0, 0), corner(16, 0), corner(16, 8), corner(0, 8)];
    building.walls(ctx, { level, points: outline, closed: true, thickness: inch(6), height: ft(10) });
    const landing = building.room(ctx, { level, number: "S0", name: "Stair 0 landing", outline });
    equipment.place(ctx, { level, type: "builtin:troffer-2x4-led@1", at: corner(8, 4), height: ft(9), mark: "L-1" });

    // The lighting result: floor illuminance on a 2 ft grid, with parts shading the light (detailed mode).
    const lighting = () => {
      const out = electrical.runPhotometrics<{ run: { values: readonly { key: string; value: unknown }[] } }>(ctx, {
        spaceIds: [landing], gridSpacing: ft(2), workplaneHeight: inch(0), calculationMode: "detailed",
      });
      const fc = (key: string) => out.run.values.find((v) => v.key === key)?.value ?? null;
      return { avgFc: fc("overall_avg_fc"), minFc: fc("overall_min_fc") };
    };
    const before = lighting();

    // Added since: a VAV box hung under the light, and a wall receptacle.
    const vav = equipment.place(ctx, { level, type: "builtin:vav-8@2", at: corner(8, 4), height: ft(7), mark: "VAV-1" });
    const outlet = equipment.place(ctx, { level, type: "builtin:duplex-receptacle@1", at: corner(0.5, 4), height: inch(18), mark: "R-1" });

    const found = checks.whichChanged(ctx, { groups: { mechanical: [vav.id], devices: [outlet.id] }, result: lighting, before, tolerance: 0.01 });
    ctx.report("Before", before);
    ctx.report("Now", found.now);
    ctx.report("Without each group", found.groups.map((g) => ({ group: g.group, value: g.value ?? null, changes: g.changes, restores: g.restores })));
    ctx.report("Which changed it", found.summary);
    ctx.label(found.restoredBy.length > 0 ? `${found.restoredBy.join(", ")} changed the landing lighting` : "No single added group changed the landing lighting");
  },
});
