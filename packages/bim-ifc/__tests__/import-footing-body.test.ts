/**
 * @jest-environment node
 *
 * A footing from another tool comes in drawn at the file's size and place. The
 * importer wrote a footing's plan box and top but not its depth, and only a pad
 * footing had a body (at an assumed 18 in.), so a strip footing or one of no
 * predefined type converted and then disappeared from 3D and sections, and a
 * pad came in at the wrong depth. Now a footing converts only when its shape
 * is one proven level block; its depth comes in as its thickness, every
 * footing draws from a stated thickness, and anything else stays linked with
 * the reason.
 */
import { DEFAULT_SETTINGS, asRevision, elementsAabb, landImport, measuredValue, withUpgradePolicy, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { exportIfc, importIfc } from "../src";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { IfcText } from "./i9-fixtures";

const READ = { referenceId: "ref", sourceKey: "ftg", sourceId: "v1", label: "Other tool", disciplines: ["architecture", "structure"] } as const;
const PROJECT = { id: "0f3c2b1a-4d5e-4f60-8a7b-9c0d1e2f3a4b", name: "Footings" };
const emptyModel = (): ModelState => ({ modelId: "ftg", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS });

function land(text: string) {
  const plan = importIfc(text, { model: emptyModel(), ...READ });
  const model = withUpgradePolicy(() => true, () => landImport(emptyModel(), plan.records)).model;
  const footings = Object.values(model.elements).filter((e): e is Footing => e.kind === "component" && e.category === "footing");
  const linked: Record<string, number> = {};
  for (const line of plan.report.classes) for (const l of line.linked) linked[l.reason] = (linked[l.reason] ?? 0) + l.count;
  return { plan, model, footings, linked };
}

/** The box the model draws an element in, to 0.1 mm: [minX, minY, minZ, maxX, maxY, maxZ]. */
function drawn(model: ModelState, id: string) {
  const box = elementsAabb(model, [id]);
  const r = (n: number) => Math.round(n * 10) / 10 + 0;
  return box ? [box.min.x, box.min.y, box.min.z, box.max.x, box.max.y, box.max.z].map(r) : null;
}

type Footing = Extract<BimElement, { kind: "component" }>;
const named = (footings: readonly Footing[], mark: string): Footing | undefined => footings.find((f) => f.values?.mark === mark);

describe("an imported footing is drawn at the file's size and place", () => {
  /** A pad, a strip and a footing of no predefined type, each set 600 mm below Level 1 at its top. */
  function three(units: "mm" | "ft" = "mm") {
    const k = units === "mm" ? 1 : 1 / 304.8;
    const f = IfcText.start(units);
    f.storey("Level 1", 0);
    f.product("Level 1", "IFCFOOTING", "Pad", [1000 * k, 2000 * k, -1200 * k], f.body([f.extrude(f.rect(1500 * k, 1000 * k), 600 * k)]), ".PAD_FOOTING.", { tag: "F-1" });
    f.product("Level 1", "IFCFOOTING", "Strip", [5000 * k, 0, -1000 * k], f.body([f.extrude(f.rect(6000 * k, 600 * k), 400 * k)]), ".STRIP_FOOTING.", { tag: "SF-1" });
    f.product("Level 1", "IFCFOOTING", "Other", [9000 * k, 0, -1100 * k], f.body([f.extrude(f.rect(900 * k, 900 * k), 500 * k)]), ".NOTDEFINED.", { tag: "F-2" });
    return f.text();
  }

  it.each(["mm", "ft"] as const)("draws a pad, a strip and an untyped footing at their true size, depth and place (%s file)", (units) => {
    const { model, footings, linked } = land(three(units));
    expect(linked).toEqual({});
    // A predefined type alone doesn't make a pad footing here (the file must name the class, as our own export does): each is a footing.
    expect(footings.map((f) => [f.values?.mark, f.classId, f.values?.["struct.footing_thickness_mm"]])).toEqual([
      ["F-1", "struct.footing", 600],
      ["SF-1", "struct.footing", 400],
      ["F-2", "struct.footing", 500],
    ]);
    expect(drawn(model, named(footings, "F-1")!.id)).toEqual([250, 1500, -1200, 1750, 2500, -600]);
    expect(drawn(model, named(footings, "SF-1")!.id)).toEqual([2000, -300, -1000, 8000, 300, -600]);
    expect(drawn(model, named(footings, "F-2")!.id)).toEqual([8550, -450, -1100, 9450, 450, -600]);
  });

  it("counts each footing's concrete from its true depth", () => {
    const { model, footings } = land(three());
    const volume = (mark: string) => measuredValue(model.elements, named(footings, mark)!.id, "qto.volume");
    expect([volume("F-1"), volume("SF-1"), volume("F-2")].map((v) => (v === null ? null : Math.round(v * 1e4) / 1e4))).toEqual([0.9, 1.44, 0.405]);
  });

  it("keeps a footing's turn, and places one far from the origin exactly", () => {
    const f = IfcText.start();
    f.storey("Level 1", 3000);
    const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6);
    f.product("Level 1", "IFCFOOTING", "Turned", [0, 0, -500], f.body([f.extrude(f.rect(2000, 800), 500)]), ".STRIP_FOOTING.", { tag: "T-1", axis: [c, s, 0] });
    f.product("Level 1", "IFCFOOTING", "Far", [4_812_345.6, 2_345_678.9, -450], f.body([f.extrude(f.rect(1200, 1200), 450)]), ".PAD_FOOTING.", { tag: "FAR" });
    const { model, footings, linked } = land(f.text());
    expect(linked).toEqual({});
    const turned = named(footings, "T-1");
    expect(turned?.kind === "component" ? [turned.rotationDeg, turned.size, turned.placement?.kind === "point" ? turned.placement.offsetMm : null] : null).toEqual([30, { x: 2000, y: 800 }, 0]);
    const hx = 1000 * c + 400 * s, hy = 1000 * s + 400 * c;
    expect(drawn(model, turned!.id)).toEqual([-hx, -hy, 2500, hx, hy, 3000].map((n) => Math.round(n * 10) / 10 + 0));
    expect(drawn(model, named(footings, "FAR")!.id)).toEqual([4_811_745.6, 2_345_078.9, 2550, 4_812_945.6, 2_346_278.9, 3000]);
  });

  it("leaves a stepped, sloped, notched, flat or shapeless footing linked, saying why", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    // Stepped: two blocks, one on the other.
    const lower = f.extrude(f.rect(2000, 2000), 300);
    const upper = f.extrude(f.rect(1000, 1000), 300, f.axis3([0, 0, 300]));
    f.product("Level 1", "IFCFOOTING", "Stepped", [0, 0, -600], f.body([lower, upper]), ".PAD_FOOTING.", { tag: "STEP" });
    // Sloped: pushed up at a slant, so its top and bottom slide past each other.
    f.product("Level 1", "IFCFOOTING", "Sloped", [5000, 0, -400], f.body([f.extrude(f.rect(1500, 1500), 400, null, [0.3, 0, 1])]), ".PAD_FOOTING.", { tag: "SLOPE" });
    // Notched: an L in plan.
    f.product("Level 1", "IFCFOOTING", "Notched", [10000, 0, -500], f.body([f.extrude(f.polygon([[0, 0], [3000, 0], [3000, 600], [600, 600], [600, 3000], [0, 3000]]), 500)]), ".STRIP_FOOTING.", { tag: "ELL" });
    // Flat: no depth at all.
    f.product("Level 1", "IFCFOOTING", "Flat", [15000, 0, 0], f.body([f.extrude(f.rect(1000, 1000), 0)]), ".PAD_FOOTING.", { tag: "FLAT" });
    // Shapeless: no body in the file.
    f.product("Level 1", "IFCFOOTING", "Shapeless", [20000, 0, -500], null, ".PAD_FOOTING.", { tag: "NONE" });
    const { footings, linked } = land(f.text());
    expect(footings).toEqual([]);
    expect(Object.values(linked).reduce((a, b) => a + b, 0)).toBe(5);
    expect(Object.keys(linked).join("\n")).toMatch(/level rectangular block/);
  });

  it("keeps the pad default but never converts an unknown strip thickness into concrete on export", () => {
    const m = twoLevels("footing-export");
    withUpgradePolicy(() => true, () => {
      m.ok({ type: "create_element", elementId: "pad", levelId: "L1", kind: "component", category: "footing", classId: "struct.footing_pad", placement: { kind: "point", position: { x: 0, y: 0 } }, baseOffsetMm: -200, size: { widthMm: 1200, depthMm: 1200 }, values: { mark: "P" } });
      m.ok({ type: "create_element", elementId: "strip", levelId: "L1", kind: "component", category: "footing", classId: "struct.footing", placement: { kind: "point", position: { x: 5000, y: 0 } }, baseOffsetMm: -200, size: { widthMm: 4000, depthMm: 600 }, values: { mark: "S" } });
    });
    const model = m.head;
    // A pad footing assumes 18 in.; any other footing draws only from a stated thickness, so this one has no body (its box is its point).
    expect(drawn(model, "pad")).toEqual([-600, -600, -657.2, 600, 600, -200]);
    const strip = drawn(model, "strip");
    expect(strip === null || (strip[2] === strip[5] && strip[0] === strip[3])).toBe(true);
    expect(measuredValue(model.elements, "strip", "qto.volume")).toBeNull();
    const out = exportIfc({ model, project: PROJECT, timeStamp: "2026-12-17T00:00:00" });
    const again = land(out.text);
    expect(again.footings.map((f) => [f.values?.mark, f.values?.["struct.footing_thickness_mm"]])).toEqual([["P", 457.2]]);
    expect(Object.values(again.linked)).toEqual([1]);
    expect(out.report.warnings).toContainEqual(expect.stringMatching(/strip:.*thickness/i));
  });

  it("comes back from its own export at the same size, depth and place", () => {
    const first = land(three());
    const out = exportIfc({ model: first.model, project: PROJECT, timeStamp: "2026-12-17T00:00:00" });
    const again = land(out.text);
    expect(again.linked).toEqual({});
    for (const mark of ["F-1", "SF-1", "F-2"]) {
      const a = named(first.footings, mark)!, b = named(again.footings, mark)!;
      expect([mark, drawn(again.model, b.id), b.values?.["struct.footing_thickness_mm"]]).toEqual([mark, drawn(first.model, a.id), a.values?.["struct.footing_thickness_mm"]]);
    }
  });
});
