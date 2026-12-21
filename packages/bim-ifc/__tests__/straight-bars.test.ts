/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { straightBarMat } from "@permitzip/bim-pack-structural";
import { measure } from "@permitzip/bim-units";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { danglingReferences, type ReadEntity } from "../src";
import { exported, num, ofType, ref, refs, text } from "./a13a-ifc-support";

it("exports each mat bar as a round solid centered at its actual elevation and orientation", () => {
  installFirstPartyAddOns();
  const m = twoLevels("rebar-mat");
  const mm = (v: number) => measure("length", v, "mm");
  for (const c of straightBarMat("L1", {
    at: { x: mm(100), y: mm(200) }, xLength: mm(800), yLength: mm(600), xCount: 1, yCount: 1,
    diameter: mm(16), spacing: mm(100), bottomCenter: mm(-200), clearGap: mm(5), lower: "x", mark: "M",
  }, suffix => "bar-" + suffix)) m.ok(c);
  const { file } = exported(m.head);
  expect(danglingReferences(file)).toEqual([]);
  const bars = ofType(file, "IFCREINFORCINGBAR");
  expect(ofType(file, "IFCFURNISHINGELEMENT")).toEqual([]);
  expect(bars).toHaveLength(2);
  const entity = (id: number) => {
    const item = file.entities.get(id);
    if (!item) throw new Error("Missing entity " + id);
    return item;
  };
  const coords = (point: ReadEntity) => {
    const xyz = point.args[0];
    return xyz?.kind === "list" ? xyz.items.map(n => n.kind === "number" ? n.value : null) : [];
  };
  for (const [name, depth, z] of [["M-x-1", 800, -200], ["M-y-1", 600, -179]] as const) {
    const bar = bars.find(b => text(b, 2) === name);
    if (!bar) throw new Error("Missing " + name);
    expect(num(bar, 9)).toBe(16);
    expect(num(bar, 11)).toBe(depth);
    const axis = entity(ref(entity(ref(bar, 5)), 1));
    expect(coords(entity(ref(axis, 0)))).toEqual([100, 200, z]);
    if (name === "M-y-1") expect(coords(entity(ref(axis, 2)))).toEqual([expect.closeTo(0), 1, 0]);
    const representation = entity(refs(entity(ref(bar, 6)), 2)[0] ?? -1);
    const sweep = entity(refs(representation, 3)[0] ?? -1);
    expect(sweep.type).toBe("IFCEXTRUDEDAREASOLID");
    expect(num(sweep, 3)).toBe(depth);
    const profile = entity(ref(sweep, 0));
    expect(profile.type).toBe("IFCCIRCLEPROFILEDEF");
    expect(num(profile, 3)).toBe(8);
    expect(coords(entity(ref(entity(ref(sweep, 1)), 0)))).toEqual([-depth / 2, 0, 0]);
  }
});
