/**
 * @jest-environment node
 *
 * A part whose one solid is an extrusion, stood on its side, is written as that prism lying along the part's x: its
 * outline the cross-section in the part's y-z plane, pushed along x. Fails on the old code, which wrote any mounted part
 * as the box of its solids as drawn, upright.
 */
import { planCommit, withUpgradePolicy, type ModelState, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { danglingReferences, exportIfc, readStep, type ReadEntity, type StepToken } from "../src";
import { hostModel } from "./i9-fixtures";

const WEDGE: [number, number][] = [[0, 0], [1000, 0], [0, 1000]];
const definition: PartTypeDefinition = {
  familyName: "Bracket", typeName: "Wedge", category: "generic", typeParams: [], typeValues: {}, instanceParams: [], connectors: [],
  geometry: [{ kind: "extrusion", profile: WEDGE, z: 50, height: 100 }], symbol: [{ kind: "polyline", points: WEDGE, closed: true }], tagFields: ["mark"], source: { kind: "script" },
};

function placed(mount?: "on_side"): ModelState {
  const m = hostModel();
  const d = planCommit(m, [], { idempotencyKey: `lying-${mount ?? "upright"}`, baseRevision: m.revision, actor: { id: "a", name: "A", kind: "human" }, command: { type: "place_part", partId: "w-1", typeId: "wedge", partType: definition, levelId: "L1", position: { x: 3000, y: 4000 }, mark: "W-1", ...(mount ? { mount } : {}) } }, () => "2026-12-17T00:00:00.000Z");
  if (!d.ok) throw new Error(d.error.message);
  return d.model;
}

function solidOf(text: string): { position: number[][]; direction: number[]; depth: number; profile: number[][] } {
  const step = readStep(text);
  expect(danglingReferences(step)).toEqual([]);
  const at = (t: StepToken | undefined): ReadEntity => {
    if (t?.kind !== "ref") throw new Error("expected a reference");
    return step.entities.get(t.id)!;
  };
  const nums = (t: StepToken | undefined): number[] => (t?.kind === "list" ? t.items.map((i) => (i.kind === "number" ? i.value : NaN)) : []);
  const point = (t: StepToken | undefined) => nums(at(t).args[0]);
  const solids = [...step.entities.values()].filter((e) => e.type === "IFCEXTRUDEDAREASOLID");
  expect(solids).toHaveLength(1);
  const [solid] = solids as [ReadEntity];
  const place = at(solid.args[1]);
  const curve = at(at(solid.args[0]).args[2]);
  const pts = curve.args[0]?.kind === "list" ? curve.args[0].items.map((i) => point(i)) : [];
  return {
    position: [point(place.args[0]), place.args[1]?.kind === "ref" ? point(place.args[1]) : [], place.args[2]?.kind === "ref" ? point(place.args[2]) : []],
    direction: point(solid.args[2]),
    depth: solid.args[3]?.kind === "number" ? solid.args[3].value : NaN,
    profile: pts.slice(0, -1),
  };
}

describe("exportIfc: an extrusion stood on its side", () => {
  it("is written as its outline lying along the part's x, not as a box", () => {
    const out = withUpgradePolicy(() => true, () => exportIfc({ model: placed("on_side"), project: { id: "p", name: "Lying" }, timeStamp: "2026-12-17T00:00:00" }));
    expect(out.text).not.toMatch(/IFCRECTANGLEPROFILEDEF/);
    const s = solidOf(out.text);
    // On its side (x, y, z) -> (-z, y, x): it runs in x from -(50 + 100) for 100, its outline in (y, z).
    expect(s.position).toEqual([[-150, 0, 0], [1, 0, 0], [0, 1, 0]]);
    expect(s.direction).toEqual([0, 0, 1]);
    expect(s.depth).toBe(100);
    // Profile x is the part's y, profile y its z: the outline's (u, v) became (y = v, z = u).
    expect(s.profile).toEqual(WEDGE.map(([u, v]) => [v, u]));
  });

  it("upright, it is written as its outline pushed up, as before", () => {
    const out = withUpgradePolicy(() => true, () => exportIfc({ model: placed(), project: { id: "p", name: "Upright" }, timeStamp: "2026-12-17T00:00:00" }));
    const s = solidOf(out.text);
    expect(s.position[0]).toEqual([0, 0, 50]);
    expect(s.profile).toEqual(WEDGE);
  });
});

describe("exportIfc: a box part mounted on its side or turned over", () => {
  const box: PartTypeDefinition = {
    familyName: "Block", typeName: "200 x 400 x 1000", category: "generic", typeParams: [], typeValues: {}, instanceParams: [], connectors: [],
    geometry: [{ kind: "box", center: [0, 0, 500], size: [200, 400, 1000] }], symbol: [{ kind: "rect", center: [0, 0], size: [200, 400] }], tagFields: ["mark"], source: { kind: "script" },
  };
  const written = (mount?: "on_side" | "turned_over") => {
    const m = hostModel();
    const d = withUpgradePolicy(() => true, () => planCommit(m, [], { idempotencyKey: `box-${mount ?? "upright"}`, baseRevision: m.revision, actor: { id: "a", name: "A", kind: "human" }, command: { type: "place_part", partId: "b-1", typeId: "block", partType: box, levelId: "L1", position: { x: 0, y: 0 }, mark: "B-1", ...(mount ? { mount } : {}) } }, () => "2026-12-17T00:00:00.000Z"));
    if (!d.ok) throw new Error(d.error.message);
    const out = withUpgradePolicy(() => true, () => exportIfc({ model: d.model, project: { id: "p", name: "Box" }, timeStamp: "2026-12-17T00:00:00" }));
    const step = readStep(out.text);
    const rect = [...step.entities.values()].find((e) => e.type === "IFCRECTANGLEPROFILEDEF")!;
    const solid = [...step.entities.values()].find((e) => e.type === "IFCEXTRUDEDAREASOLID")!;
    const num = (t: StepToken | undefined) => (t?.kind === "number" ? t.value : NaN);
    const place = solid.args[1]?.kind === "ref" ? step.entities.get(solid.args[1].id)! : null;
    const origin = place?.args[0]?.kind === "ref" ? step.entities.get(place.args[0].id)! : null;
    const at = origin?.args[0]?.kind === "list" ? origin.args[0].items.map(num) : [];
    // The box's x and y sizes, its height, and its bottom corner's height.
    return { size: [num(rect.args[3]), num(rect.args[4]), num(solid.args[3])], bottom: at[2] };
  };

  it("as drawn, upright: 200 x 400, 1000 high, from its point up (as before)", () => {
    expect(written()).toEqual({ size: [200, 400, 1000], bottom: 0 });
  });

  it("on its side: lying 1000 along x, 200 high (before: written standing up, as drawn)", () => {
    expect(written("on_side")).toEqual({ size: [1000, 400, 200], bottom: -100 });
  });

  it("turned over: hanging 1000 below its point (before: written standing on it)", () => {
    expect(written("turned_over")).toEqual({ size: [200, 400, 1000], bottom: -1000 });
  });
});
