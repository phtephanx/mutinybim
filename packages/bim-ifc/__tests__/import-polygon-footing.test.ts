/**
 * @jest-environment node
 *
 * A polygon footing (`struct.footing_outline`) leaves in an IFC file as its outline extruded, and comes back as the
 * editable native footing it was: same corners, depth, turn, level offset, mark, material and IFC identity. Only a
 * footing that states its own outline AND whose drawn body is exactly that outline converts. A footing from another
 * tool (no statement) or one whose statement disagrees with its body stays linked, with the reason.
 */
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { DEFAULT_SETTINGS, asRevision, elementsAabb, landImport, withUpgradePolicy, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { exportIfc, importIfc } from "../src";

const PROJECT = { id: "6b1d0c2e-3f4a-4b5c-8d9e-0a1b2c3d4e5f", name: "Synthetic polygon footing" };
const READ = { referenceId: "ref", sourceKey: "rt", sourceId: "rt", label: "Round trip", disciplines: ["structure"] } as const;
const emptyModel = (): ModelState => ({ modelId: "readback", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS });
type Footing = Extract<BimElement, { kind: "component" }>;

const source = createShowcaseDemoModel("import-polygon-footing");
const exported = exportIfc({ model: source, project: PROJECT, timeStamp: "2026-12-02T00:00:00" });
const lShape = source.elements["s505-lshape"] as Footing;

function bringBack(text: string) {
  const plan = importIfc(text, { model: emptyModel(), ...READ });
  const model = withUpgradePolicy(() => true, () => landImport(emptyModel(), plan.records)).model;
  const guid = exported.report.globalIds["s505-lshape"]!;
  const back = Object.values(model.elements).find((e): e is Footing => e.kind === "component" && e.category === "footing" && "provenance" in e && e.provenance?.ifcGlobalId === guid);
  const linked = plan.report.classes.flatMap((c) => c.linked.map((l) => l.reason));
  return { plan, model, back, linked };
}
const box = (m: ModelState, id: string) => {
  const b = elementsAabb(m, [id]);
  return b ? [b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z].map((n) => Math.round(n)) : null;
};

describe("an exported polygon footing comes back native and editable", () => {
  it("is a stated-outline footing before export (the premise)", () => {
    expect(typeof lShape.values?.["struct.footing_outline"]).toBe("string");
  });

  const result = bringBack(exported.text);

  it("lands as a native footing, not linked, with its original's IFC identity", () => {
    expect(result.back).toBeDefined();
    expect(result.linked.filter((r) => /rectangular block/.test(r))).toHaveLength(0);
  });

  it("keeps its outline, thickness, mark, material, turn and place", () => {
    const back = result.back!;
    expect(JSON.parse(back.values?.["struct.footing_outline"] as string)).toEqual(JSON.parse(lShape.values?.["struct.footing_outline"] as string));
    expect(back.values?.["struct.footing_thickness_mm"]).toBe(lShape.values?.["struct.footing_thickness_mm"] ?? back.values?.["struct.footing_thickness_mm"]);
    expect(back.values?.mark).toBe(lShape.values?.mark);
    expect(back.values?.["material.id"]).toBe(lShape.values?.["material.id"]);
    expect(back.rotationDeg).toBeCloseTo(lShape.rotationDeg, 2);
    expect(back.position.x).toBeCloseTo(lShape.position.x, 0);
    expect(back.position.y).toBeCloseTo(lShape.position.y, 0);
    expect(back.placement?.kind === "point" && lShape.placement?.kind === "point" ? back.placement.offsetMm : null).toBeCloseTo(lShape.placement?.kind === "point" ? lShape.placement.offsetMm : NaN, 0);
  });

  it("is drawn exactly where its original is", () => {
    expect(box(result.model, result.back!.id)).toEqual(box(source, "s505-lshape"));
  });

  it("can be edited and written out again: the second round trip is stable", () => {
    const back = result.back!;
    const again = exportIfc({ model: result.model, project: PROJECT, timeStamp: "2026-12-02T00:00:00" });
    const plan = importIfc(again.text, { model: emptyModel(), ...READ });
    const landed = withUpgradePolicy(() => true, () => landImport(emptyModel(), plan.records)).model;
    const twice = Object.values(landed.elements).find((e): e is Footing => e.kind === "component" && e.category === "footing" && e.values?.mark === back.values?.mark);
    expect(twice?.values?.["struct.footing_outline"]).toBe(back.values?.["struct.footing_outline"]);
  });
});

describe("a footing that does not prove its outline stays linked", () => {
  const pset = /('FootingOutline',\$,IFCLABEL\(')([^']*)('\))/g;

  it("another tool's L-shaped footing (no stated outline) is not converted on its shape alone", () => {
    const stripped = exported.text.replace(pset, "'OtherNote',$,IFCLABEL('$2$3");
    expect(stripped).not.toBe(exported.text);
    const { back, linked } = bringBack(stripped);
    expect(back).toBeUndefined();
    expect(linked.some((r) => /rectangular block/.test(r))).toBe(true);
  });

  it("a stated outline that disagrees with its body is refused, naming the disagreement", () => {
    const tampered = exported.text.replace(pset, (_m, a: string, text: string, z: string) => `${a}${text.replace("-609.6", "-100.6")}${z}`);
    expect(tampered).not.toBe(exported.text);
    const { back, linked } = bringBack(tampered);
    expect(back).toBeUndefined();
    expect(linked.some((r) => /statement and the body disagree|different shapes|corners/.test(r))).toBe(true);
  });

  it("a statement that is not an outline at all is refused", () => {
    const junk = exported.text.replace(pset, (_m, a: string, _t: string, z: string) => `${a}not json${z}`);
    const { back, linked } = bringBack(junk);
    expect(back).toBeUndefined();
    expect(linked.some((r) => /not valid JSON/.test(r))).toBe(true);
  });
});

describe("a footing with a stepped bottom (different thickness joined)", () => {
  const t1 = (lShape.values?.["struct.footing_thickness_mm"] as number | undefined) ?? 457.2;
  const rect = (x0: number, y0: number, x1: number, y1: number) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  const steppedModel = (): ModelState => {
    const stepped: Footing = {
      ...lShape,
      id: "stepped-1" as Footing["id"],
      values: {
        ...lShape.values,
        mark: "FS1",
        "struct.footing_outline": JSON.stringify(rect(-1000, -500, 1000, 500)),
        "struct.footing_steps": JSON.stringify([
          { thicknessMm: t1, outlines: [rect(-1000, -500, 1000, 500)] },
          { thicknessMm: t1 + 200, outlines: [rect(-500, -500, 500, 500)] },
        ]),
        "struct.footing_thickness_mm": t1 + 200,
      },
    };
    return { ...source, elements: { ...source.elements, [stepped.id]: stepped } };
  };
  const steppedExport = exportIfc({ model: steppedModel(), project: PROJECT, timeStamp: "2026-12-21T00:00:00" });

  it("is written with its steps stated and as two stacked solids, not one uniform block", () => {
    expect(steppedExport.text).toContain("FootingSteps");
    const guid = steppedExport.report.globalIds["stepped-1"]!;
    expect(guid).toBeDefined();
    // Two extruded solids of the one product, 457.2 + 200 mm deep in all.
    const body = steppedExport.text.match(/IFCEXTRUDEDAREASOLID/g)?.length ?? 0;
    const plain = exported.text.match(/IFCEXTRUDEDAREASOLID/g)?.length ?? 0;
    expect(body - plain).toBeGreaterThanOrEqual(2);
  });

  it("does not come back as a one-thickness footing: it stays linked (stepped bottoms are not re-imported as native yet)", () => {
    const plan = importIfc(steppedExport.text, { model: emptyModel(), ...READ });
    const model = withUpgradePolicy(() => true, () => landImport(emptyModel(), plan.records)).model;
    const guid = steppedExport.report.globalIds["stepped-1"]!;
    const back = Object.values(model.elements).find((e): e is Footing => e.kind === "component" && e.category === "footing" && "provenance" in e && e.provenance?.ifcGlobalId === guid);
    expect(back).toBeUndefined();
    expect(plan.report.classes.flatMap((c) => c.linked.map((l) => l.reason))).toContainEqual(expect.stringMatching(/one straight piece with a constant section/));
  });
});
