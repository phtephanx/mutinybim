// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { withUpgradePolicy } from "@permitzip/bim-kernel";
import { IndexState } from "../src/index-state";
import { LintEngine, lintEdit } from "../src";
import { config, FT, Model, SUPPLY } from "./fixtures";

function pad() {
  const m = new Model();
  withUpgradePolicy(() => true, () => m.ok({
    type: "create_element", elementId: "pad", kind: "component", category: "footing", classId: "struct.footing_pad",
    levelId: "lvl-1", placement: { kind: "point", position: { x: 0, y: 0 } },
    size: { widthMm: 900, depthMm: 1200 }, baseOffsetMm: -100, values: { "struct.footing_thickness_mm": 400 },
  }));
  return m;
}

it("updates structural component bodies after moving their level", () => {
  const m = pad();
  const index = new IndexState(m.head.elements);
  index.buildAll();
  expect(index.body("pad")?.box.min.z).toBe(-500);
  const ids = m.ok({ type: "update_level", levelId: "lvl-1", elevationMm: 250 });
  index.apply(m.head.elements, ids);
  expect(index.body("pad")?.box.min.z).toBe(-250);
  expect(index.body("pad")?.box.max.z).toBe(150);
});

it("rechecks the unmoved service when a pad enters and leaves the path", () => {
  const m = pad();
  m.duct("duct", SUPPLY, [[-3, 5], [3, 5]], -1, { shape: "round", diameter: 100 });
  const engine = new LintEngine();
  const move = (y: number) => {
    const before = m.head;
    const changedIds = withUpgradePolicy(() => true, () => m.ok({ type: "move_elements", ids: ["pad"], delta: { x: 0, y } }));
    return lintEdit(engine, { before, after: m.head, changedIds, options: { config: config() }, budgetMs: Infinity });
  };
  const hits = move(5 * FT).new.filter(f => f.rule === "clash-hard");
  expect(hits).toHaveLength(1);
  expect([...hits[0]!.ids].sort()).toEqual(["duct-s1", "pad"]);
  expect(move(-5 * FT).resolved.filter(id => id.startsWith("clash-hard:"))).toHaveLength(1);
});
