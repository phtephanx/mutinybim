/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { FIRE_RESISTANCE_KEY, SMOKE_BARRIER_KEY } from "@permitzip/bim-pack-architecture";
import { checkRouteSpan, checkRouteLegs, type RouteSpan } from "@permitzip/bim-kernel/rated-routes";
import { isPackRefusal, withPackSet } from "@permitzip/bim-kernel/packs";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { M14_SET } from "./m14-fixtures";

const air: RouteSpan = { kind: "run_segment", serviceId: "supply_air", levelId: "L1", start: { x: 0, y: 0 }, end: { x: 8000, y: 0 },
  bottomMm: 2700, topMm: 3000, widthMm: 400 };

function fixture() {
  const m = twoLevels();
  for (const [id, x, key, value] of [["fire", 2000, FIRE_RESISTANCE_KEY, 1], ["smoke", 6000, SMOKE_BARRIER_KEY, true]] as const) {
    m.ok({ type: "create_element", kind: "wall", elementId: id, levelId: "L1", size: { heightMm: 3200, thicknessMm: 100 },
      placement: { kind: "line", start: { x, y: -2000 }, end: { x, y: 2000 } }, values: { [key]: value } });
  }
  return m;
}

it("keeps fire and smoke crossings at the same physical height when the route datum changes", () => {
  withPackSet(M14_SET, () => {
    const m = fixture();
    const hosts = (props: Partial<RouteSpan>) => {
      const answer = checkRouteSpan(m.head, { ...air, ...props });
      if (isPackRefusal(answer)) throw new Error(answer.refused);
      return answer.map(h => h.hostId);
    };
    expect(hosts({})).toEqual(["fire", "smoke"]);
    expect(hosts({ levelId: "L2", bottomMm: -1300, topMm: -1000 })).toEqual(["fire", "smoke"]);
    expect(hosts({ levelId: "L2" })).toEqual([]);
    expect(hosts({ bottomMm: 3500, topMm: 3800 })).toEqual([]);
    expect(hosts({ bottomMm: -500, topMm: -50 })).toEqual([]);
    expect(hosts({ bottomMm: 3150, topMm: 3450 })).toEqual(["fire", "smoke"]);
    m.ok({ type: "delete_elements", ids: ["fire"], policy: "disconnect" });
    expect(hosts({ levelId: "L2", bottomMm: -1300, topMm: -1000 })).toEqual(["smoke"]);
  });
});

it("checks a persisted run referenced to the upper floor against the lower wall", () => {
  withPackSet(M14_SET, () => {
    const m = fixture();
    m.ok({ type: "route_run", idPrefix: "branch", domain: "duct", levelId: "L2", elevationMm: -1150, size: { shape: "rect", width: 400, height: 300 },
      system: { id: "supply", kind: "supply_air", name: "Supply" }, points: [air.start, air.end] });
    expect(checkRouteLegs(m.head, ["branch-s1"])[0]?.hits.map(h => h.hostId)).toEqual(["fire", "smoke"]);
  });
});

it("samples the wall base and the sloping leg at each crossing", () => {
  withPackSet(M14_SET, () => {
    const m = fixture();
    m.ok({ type: "route_run", idPrefix: "slope", domain: "duct", levelId: "L1", elevationMm: 2500, size: { shape: "rect", width: 400, height: 300 },
      system: { id: "supply", kind: "supply_air", name: "Supply" }, points: [air.start, air.end] });
    const run = m.head.elements["slope-s1"];
    if (run?.kind !== "run_segment") throw new Error("Missing sloped test leg");
    const sloped = { ...run, end: { ...run.end, z: 3700 } };
    // At 2 m the centre is 2.8 m high. At 6 m even the underside clears 3.2 m.
    for (const reverse of [false, true]) {
      const leg = reverse ? { ...sloped, start: sloped.end, end: sloped.start } : sloped;
      const stored = { ...m.head, elements: { ...m.head.elements, [run.id]: leg } };
      expect(checkRouteLegs(stored, [run.id])[0]?.hits.map(h => h.hostId)).toEqual(["fire"]);
      // No stored run while drawing. The same line on either datum must agree.
      for (const [levelId, shift] of [["L1", 0], ["L2", 4000]] as const) {
        const preview = checkRouteSpan(m.head, {
          ...air, levelId, start: leg.start, end: leg.end, riseMm: leg.end.z - leg.start.z,
          bottomMm: 2350 - shift, topMm: 3850 - shift,
        });
        if (isPackRefusal(preview)) throw new Error(preview.refused);
        expect(preview.map(hit => hit.hostId)).toEqual(["fire"]);
      }
    }
    m.ok({ type: "create_element", kind: "wall", elementId: "raised", levelId: "L1", size: { heightMm: 500, thicknessMm: 100 },
      placement: { kind: "line", start: { x: 4000, y: -2000 }, end: { x: 4000, y: 2000 } }, baseOffsetMm: 3200,
      values: { [FIRE_RESISTANCE_KEY]: 1 } });
    const hosts = (bottomMm: number) => {
      const answer = checkRouteSpan(m.head, { ...air, bottomMm, topMm: bottomMm + 300 });
      if (isPackRefusal(answer)) throw new Error(answer.refused);
      return answer.map(h => h.hostId);
    };
    expect(hosts(2900)).toEqual(["fire", "smoke"]);
    expect(hosts(3200)).toEqual(["raised"]);
  });
});
