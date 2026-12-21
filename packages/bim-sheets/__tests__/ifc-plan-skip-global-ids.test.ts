/**
 * @jest-environment node
 *
 * A printed plan's linked background leaves out the elements the view hides
 * one by one (`ReferenceDisplay.hiddenElements` → `skipGlobalIds`) before the
 * cut merges linework by category: Wall A goes, Wall B (the same IFC class)
 * still draws, and the parts of a hidden assembly go with it. Sections too.
 */
import * as WebIFC from "web-ifc";
import type { ReferencePlan } from "@permitzip/bim-kernel";
import { cutIfcPlan, cutIfcSection, skippedExpressIds } from "../src/ifc-plan";
import { FIRST_PARTY_LINKED_DISPLAY } from "./fixtures/linked-display";
import { IDENTITY4 } from "../src/plan-geometry";
import { furnitureIfc } from "./fixtures/furniture-ifc";

const FT = 304.8;
const text = furnitureIfc();
const bytes = new TextEncoder().encode(text);

/** The GlobalId the fixture gives the element named `name`. */
function globalIdOf(name: string): string {
  const m = new RegExp(`IFC[A-Z]+\\('([^']+)',#\\d+,'${name}'`).exec(text);
  if (!m?.[1]) throw new Error(`No ${name} in the fixture`);
  return m[1];
}

/** Every IFCWALL cut segment as "x1,y1,x2,y2", rounded. */
function wallCuts(plan: ReferencePlan): string[] {
  const out: string[] = [];
  for (const l of plan.layers.filter((l) => l.kind === "cut" && l.category === "IFCWALL")) {
    for (let i = 0; i + 3 < l.segments.length; i += 4) out.push(l.segments.slice(i, i + 4).map((v) => Math.round(v)).join(","));
  }
  return out.sort();
}

describe("cutIfcPlan / cutIfcSection: skipGlobalIds", () => {
  let api: WebIFC.IfcAPI;
  let modelId: number;
  const plan = (skipGlobalIds?: readonly string[]) =>
    cutIfcPlan(api, modelId, { id: "arch", file: "furniture.ifc", bytes, discipline: "architecture", ifcToHostMetres: IDENTITY4, storeyName: "Level 1", cutAboveLevelMm: 4 * FT, display: FIRST_PARTY_LINKED_DISPLAY, ...(skipGlobalIds ? { skipGlobalIds } : {}) }).plan;

  beforeAll(async () => {
    api = new WebIFC.IfcAPI();
    await api.Init();
    modelId = api.OpenModel(bytes, { COORDINATE_TO_ORIGIN: false });
  });
  afterAll(() => api.CloseModel(modelId));

  it("leaves out Wall A and keeps Wall B, the same IFC class", () => {
    const all = wallCuts(plan());
    const withoutA = wallCuts(plan([globalIdOf("Wall A")]));
    const withoutB = wallCuts(plan([globalIdOf("Wall B")]));
    expect(withoutA.length).toBeGreaterThan(0);
    expect(withoutA.length).toBeLessThan(all.length);
    // What is left is exactly Wall B's cut, and the two partitions add up to the whole.
    expect([...withoutA, ...withoutB].sort()).toEqual(all);
    expect(withoutA.some((s) => withoutB.includes(s))).toBe(false);
  });

  it("changes nothing for an unknown GlobalId or an empty list", () => {
    const all = plan();
    expect(plan([])).toEqual(all);
    expect(plan(["0000000000000000000000"])).toEqual(all);
    expect(skippedExpressIds(api, modelId, [])).toBeNull();
  });

  it("hides the parts of a hidden assembly with it, nested", () => {
    // An assembly #10 of #11 and #12, where #12 is itself made of #13; #20 aggregates #21, unrelated.
    const rels = new Map<number, { RelatingObject: unknown; RelatedObjects: unknown[] }>([
      [100, { RelatingObject: { type: 5, value: 10 }, RelatedObjects: [{ type: 5, value: 11 }, { type: 5, value: 12 }] }],
      [101, { RelatingObject: { type: 5, value: 12 }, RelatedObjects: [{ type: 5, value: 13 }] }],
      [102, { RelatingObject: { type: 5, value: 20 }, RelatedObjects: [{ type: 5, value: 21 }] }],
    ]);
    // Reversed relation order and a malformed cycle must not lose descendants.
    rels.set(103, { RelatingObject: { type: 5, value: 13 }, RelatedObjects: [{ type: 5, value: 10 }] });
    const ids = [...rels.keys()].reverse();
    const fake = {
      GetExpressIdFromGuid: (_m: number, g: string) => (g === "assembly" ? 10 : undefined),
      GetLineIDsWithType: () => ({ size: () => ids.length, get: (i: number) => ids[i] }),
      GetLine: (_m: number, id: number) => rels.get(id),
    } as unknown as WebIFC.IfcAPI;
    expect([...(skippedExpressIds(fake, 0, ["assembly"]) ?? [])].sort((a, b) => a - b)).toEqual([10, 11, 12, 13]);
    expect([...(skippedExpressIds(fake, 0, ["missing"]) ?? [])]).toEqual([]);
  });

  it("leaves Wall A out of a section through both walls", () => {
    const section = (skipGlobalIds?: readonly string[]) => cutIfcSection(api, modelId, {
      id: "arch", file: "furniture.ifc", bytes, discipline: "architecture", ifcToHostMetres: IDENTITY4,
      cut: { start: { x: 5 * FT, y: -5 * FT }, end: { x: 5 * FT, y: 20 * FT }, direction: 1, depthMm: 20 * FT },
      ...(skipGlobalIds ? { skipGlobalIds } : {}),
    }).plan;
    const count = (p: ReferencePlan) => p.layers.filter((l) => l.category === "IFCWALL").reduce((n, l) => n + l.segments.length, 0);
    const all = count(section());
    expect(all).toBeGreaterThan(0);
    const without = count(section([globalIdOf("Wall A")]));
    expect(without).toBeGreaterThan(0);
    expect(without).toBeLessThan(all);
  });
});
