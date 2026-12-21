/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { flexCurve, insulationEnvelope, type RunPoint } from "@permitzip/bim-kernel";
import { config, engineFor, IN, Model, SUPPLY, RETURN } from "./fixtures";

const diameter = 6 * IN;
const height = 3600;
const point = (y: number, drop = 0): RunPoint => ({ x: 0, y, z: height - drop });

function crossing(path: readonly RunPoint[], end: RunPoint, wrap: number, other = false) {
  const m = new Model();
  for (const [id, points] of [
    ["flex", [{ x: 0, y: -1500 }, { x: 0, y: end.y }]],
    ["main", [{ x: -1000, y: 0 }, { x: 1000, y: 0 }]],
  ] as const) {
    m.ok({ type: "route_run", idPrefix: id, levelId: "lvl-roof", domain: "duct", system: other && id === "main" ? RETURN : SUPPLY,
      elevationMm: height, size: { shape: "round", diameter }, points: [...points],
      ...(wrap ? { insulation: { kind: "wrap" as const, thicknessMm: wrap } } : {}),
    });
  }
  const flex = m.head.elements["flex-s1"];
  if (flex?.kind !== "run_segment") throw new Error("Missing flex fixture.");
  const curved = { ...flex, end, flex: { path } };
  m.put(curved);
  const findings = engineFor(m.head).check({ config: config({ ruleset: "coordination" }) });
  return { clashes: findings.filter(f => f.rule.startsWith("clash-")).map(f => f.rule), envelope: insulationEnvelope(m.head, curved) };
}

describe("flex duct clashes follow the stored path", () => {
  const end = point(0, 460);
  const path = flexCurve(point(-1500), { x: 0, y: 1, z: 0 }, end, { x: 0, y: 0, z: 1 }, diameter);

  it("an insulated drop crosses the main at the bend while bare ducts stay clear", () => {
    expect(crossing(path, end, 0).clashes).toEqual([]);
    expect(crossing(path, end, 1.25 * IN).clashes).toEqual(["clash-soft"]);
    expect(crossing(path, end, 2 * IN).clashes).toEqual(["clash-self"]);
    expect(crossing(path, end, 2 * IN, true).clashes).toEqual(["clash-hard"]);
  });

  it("the drawn wrap follows the same bend", () => {
    const { envelope } = crossing(path, end, 2 * IN);
    expect(envelope[0]?.rings.map(r => r.center)).toEqual([point(-1500), ...path, end]);
  });

  it("a bend outside the endpoint box can clash, but the empty chord cannot", () => {
    expect(crossing([point(-500), point(0), point(-300, 500)], point(-750, 800), 0).clashes).toEqual(["clash-self"]);
    expect(crossing([point(-700, 450), point(0, 600), point(700, 450)], point(1500), 0).clashes).toEqual([]);
  });
});
