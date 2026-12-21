// SPDX-License-Identifier: Apache-2.0
/**
 * Total floor area net of stairwells, shafts and floor openings.
 *
 * A slab keeps its holes in `placement.holes`, not beside `outline` on the
 * element a script reads. A total summed from `outline` alone counts every
 * stairwell and shaft as floor. `building.planArea` reads the outline with
 * its holes and gives gross, hole and net area as area measures; the net is
 * the slab's `qto.area` in schedules and Properties.
 *
 * This script draws two floors: a 60 x 40 ft floor with a 10 x 20 ft
 * stairwell drawn with it and a 4 x 6 ft shaft cut later with
 * `building.floorOpening`, and a 30 x 20 ft mezzanine with no holes. It
 * reports each floor's gross, hole and net area in square feet and the
 * totals: 3,000 SF gross, 224 SF of holes, 2,776 SF net.
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * ("run this script"), or `npm run example -- slab-net-area`.
 */
import { building, defineScript, units } from "@permitzip/bim-script";

const ft = units.ft;
// Far outside the Showcase campus and the other examples.
const X0 = 900;
const Y0 = 820;
const at = (x: number, y: number) => ({ x: ft(X0 + x), y: ft(Y0 + y) });
const rect = (x0: number, y0: number, x1: number, y1: number) => [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)];

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["slab"] },
  run(ctx) {
    const named = (name: string) => ctx.model.levels().find((l) => l.kind === "level" && l.name === name)?.id;
    const level = named("Level 1") ?? building.level(ctx, { name: "Level 1", elevation: ft(0) });

    const floor = building.floor(ctx, { level, points: rect(0, 0, 60, 40), holes: [rect(5, 5, 15, 25)], thickness: units.in(8), mark: "NET-1" });
    building.floorOpening(ctx, { floor, center: at(45, 30), width: ft(4), depth: ft(6) });
    const mezzanine = building.floor(ctx, { level, points: rect(70, 0, 100, 20), thickness: units.in(6), mark: "NET-2" });

    const sf = (m: Parameters<typeof units.in_>[0]) => Math.round(units.in_(m, "ft2") * 100) / 100;
    const rows = [floor, mezzanine].map((id) => {
      const a = building.planArea(ctx, id);
      return { id, holes: a.holes.length, grossSf: sf(a.grossArea), holesSf: sf(a.holesArea), netSf: sf(a.netArea) };
    });
    const total = (key: "grossSf" | "holesSf" | "netSf") => Math.round(rows.reduce((s, r) => s + r[key], 0) * 100) / 100;
    ctx.report("Floor area less holes", { rows, grossSf: total("grossSf"), holesSf: total("holesSf"), netSf: total("netSf") });
    ctx.note({ publicNote: "Total floor area net of its stairwell and shaft with building.planArea." });
    ctx.label("Floor area net of holes: a floor with a stairwell and a shaft, and a mezzanine");
  },
});
