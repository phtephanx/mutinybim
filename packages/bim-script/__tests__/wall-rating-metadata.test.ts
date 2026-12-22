/** @jest-environment node */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { evaluateClashes, sliceAsModel, sliceModel } from "../src";

installFirstPartyAddOns();

test("partial checks need only the type referenced by the selected wall", () => {
  const m = twoLevels();
  m.ok({ type: "create_element_type", typeId: "shaft", name: "2-hour shaft wall", forKinds: ["wall"] });
  for (const [elementId, y] of [["plain", 0], ["typed", 3000]] as const) {
    m.ok({ type: "create_element", elementId, kind: "wall", levelId: "L1",
      ...(elementId === "typed" ? { typeId: "shaft" } : {}),
      placement: { kind: "line", start: { x: 0, y }, end: { x: 4000, y } } });
  }
  const check = (wall: string, ids: string[] = []) => {
    const slice = sliceModel(m.head, { levels: true, kinds: ["wall"], ids });
    return evaluateClashes(sliceAsModel(slice), { ids: [wall], onlyRules: ["architecture.wall_rating_metadata"] }, [], slice);
  };
  expect(check("plain")).toEqual([]);
  expect(() => check("typed")).toThrow(/wall type "shaft".*reads.ids/);
  expect(check("typed", ["shaft"])).toMatchObject([{ elementIds: ["typed"] }]);
  m.ok({ type: "set_element_values", elementIds: ["shaft"], values: { "arch.fire_resistance": 2 } });
  expect(check("typed", ["shaft"])).toEqual([]);
});

test("only walls claiming a rating without usable structured data need review", () => {
  const m = twoLevels();
  const names = ["2-HOUR RATED SHAFT WALL", "Fire rated partition", "90 min barrier", "2 hr shaft",
    "Partition", "Non-fire-rated", "0 hour", "1 HR", "1 hr"];
  names.forEach((name, i) => {
    const typeId = `type-${i}`;
    m.ok({ type: "create_element_type", typeId, name, forKinds: ["wall"],
      ...(i === 3 ? { values: { "arch.fire_resistance": 2 } } : {}) });
    m.ok({ type: "create_element", elementId: `wall-${i}`, levelId: "L1", kind: "wall", typeId,
      placement: { kind: "line", start: { x: 0, y: i * 3000 }, end: { x: 4000, y: i * 3000 } },
      size: { heightMm: 3000, thicknessMm: 100 },
      ...(i === 7 ? { values: { "arch.fire_resistance": 1 } } : {}),
      ...(i === 8 ? { values: { "arch.fire_rating": "60 min" } } : {}) });
  });
  const found = evaluateClashes(m.head, { onlyRules: ["architecture.wall_rating_metadata"] });
  expect(found.map(f => f.elementIds[0]).sort()).toEqual(["wall-0", "wall-1", "wall-2"]);
  expect(found[0]?.message).toContain("arch.fire_resistance");
});

test("duration labels and fire claims prompt review, dimensions and unrated labels do not", () => {
  const m = twoLevels();
  const claims = ["2-HR", "2h", "2 h", "2-H", "FRL 30/60/90", "1½ hr", "½ hour", "30/60/90 min", "Fire-rated", "Fire resistance rated"];
  const controls = ["10 H", "10H", "4 in min", "8-min thickness", "Nonrated", "not fire resistance rated",
    "Fire-rated 0 hr", "0-minute", "30/60/90", "No fire rating"];
  [...claims, ...controls].forEach((name, i) => {
    m.ok({ type: "create_element_type", typeId: `t${i}`, name, forKinds: ["wall"] });
    m.ok({ type: "create_element", elementId: `w${i}`, typeId: `t${i}`, levelId: "L2", kind: "wall",
      placement: { kind: "line", start: { x: 0, y: i * 3000 }, end: { x: 4000, y: i * 3000 } },
      baseOffsetMm: 200,
      size: { heightMm: 3000, thicknessMm: 100 } });
  });
  const found = evaluateClashes(m.head, { onlyRules: ["architecture.wall_rating_metadata"] });
  expect(found.map(f => f.elementIds[0]).sort()).toEqual(claims.map((_, i) => `w${i}`));
  expect(found[0]?.at.z_ft).toBeCloseTo(4200 / 304.8, 2);
});

test("an invalid duration or explicit zero cannot satisfy a positive claim", () => {
  const m = twoLevels();
  m.ok({ type: "create_element_type", typeId: "type", name: "1-hour wall", forKinds: ["wall"],
    values: { "arch.fire_resistance": 1 } });
  m.ok({ type: "create_element", elementId: "wall", levelId: "L1", kind: "wall", typeId: "type",
    placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 4000, y: 0 } },
    size: { heightMm: 3000, thicknessMm: 100 }, values: { "arch.fire_resistance": 0 } });
  const findings = () => evaluateClashes(m.head, { onlyRules: ["architecture.wall_rating_metadata"] });
  expect(findings()).toHaveLength(1);
  m.ok({ type: "set_element_values", elementIds: ["wall"], values: { "arch.fire_rating": "1-1/0 hr" } });
  expect(findings()).toHaveLength(1);
  m.ok({ type: "set_element_values", elementIds: ["wall"], values: { "arch.fire_resistance": null } });
  expect(findings()).toHaveLength(0);
});
