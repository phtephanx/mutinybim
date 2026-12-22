/** @jest-environment node */
/**
 * A beam or column with a void in its section is exported as the outline with that one inner curve
 * (IFCARBITRARYPROFILEDEFWITHVOIDS), so a reader sees a tube, not a bar. A member without a void is written as before.
 *
 * Fails on the old code: the export wrote the outline alone, so every hollow section came out solid.
 */
import { exportIfc, readIfcSource } from "../src";
import { landImport, planIfcImport, type ImportSource } from "@permitzip/bim-kernel";
import { memberSectionAreaMm2 } from "@permitzip/bim-kernel/elements";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";

const PROJECT = { id: "2b7e3c10-4f1a-4d8e-9b55-0c6f7a8e9d21", name: "Hollow member sections" };
const READ = { sourceId: "rt", label: "Round trip", disciplines: ["architecture", "structure"] } as const;
const OUTER = [{ x: -100, y: 0 }, { x: 100, y: 0 }, { x: 100, y: -100 }, { x: -100, y: -100 }];
const HOLE = [{ x: -80, y: -20 }, { x: 80, y: -20 }, { x: 80, y: -80 }, { x: -80, y: -80 }];
const C_OUTER = [{ x: -100, y: -50 }, { x: 100, y: -50 }, { x: 100, y: 50 }, { x: -100, y: 50 }];
const C_HOLE = [{ x: -80, y: -30 }, { x: 80, y: -30 }, { x: 80, y: 30 }, { x: -80, y: 30 }];

function exported() {
  const m = twoLevels("hollow-export");
  m.ok({ type: "create_element", elementId: "tube-beam", levelId: "L1", kind: "beam", placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 6000, y: 0 } }, baseOffsetMm: 3000, sectionOutline: OUTER, sectionHole: HOLE });
  m.ok({ type: "create_element", elementId: "tube-post", levelId: "L1", kind: "column", placement: { kind: "point", position: { x: 9000, y: 0 }, rotationDeg: 0 }, size: { heightMm: 3000 }, sectionOutline: C_OUTER, sectionHole: C_HOLE });
  m.ok({ type: "create_element", elementId: "bar", levelId: "L1", kind: "beam", placement: { kind: "line", start: { x: 0, y: 5000 }, end: { x: 6000, y: 5000 } }, baseOffsetMm: 3000, sectionOutline: OUTER });
  const out = exportIfc({ model: m.head, project: PROJECT, timeStamp: "2026-12-01T00:00:00" });
  return { out, source: readIfcSource(out.text, READ) };
}

const area = (ring: readonly { x: number; y: number }[]) => Math.abs(ring.reduce((sum, q, i) => { const n = ring[(i + 1) % ring.length]!; return sum + (q.x * n.y - n.x * q.y); }, 0)) / 2;

describe("IFC export of a member section with a void", () => {
  it("writes the void as the profile's one inner curve for a beam and a column", () => {
    const { out, source } = exported();
    expect(out.text.match(/IFCARBITRARYPROFILEDEFWITHVOIDS/g)).toHaveLength(2);
    for (const id of ["tube-beam", "tube-post"]) {
      const member = source.products.find((p) => p.sourceId === out.report.globalIds[id]);
      const run = member?.geometry.extrusions[0];
      expect(run).toBeDefined();
      expect(run?.holes).toHaveLength(1);
    }
  });

  it("writes the void in the same frame as the outline, so the profile's net area is the section's", () => {
    const { out, source } = exported();
    const post = source.products.find((p) => p.sourceId === out.report.globalIds["tube-post"])?.geometry.extrusions[0];
    const plan = (ring: readonly { x: number; y: number }[]) => ring.map((q) => ({ x: q.x, y: q.y }));
    expect(area(plan(post!.base)) - area(plan(post!.holes![0]!))).toBeCloseTo(200 * 100 - 160 * 60, 3);
    const beam = source.products.find((p) => p.sourceId === out.report.globalIds["tube-beam"])?.geometry.extrusions[0];
    const side = (ring: readonly { x: number; y: number; z: number }[]) => ring.map((q) => ({ x: q.y, y: q.z }));
    expect(area(side(beam!.base)) - area(side(beam!.holes![0]!))).toBeCloseTo(200 * 100 - 160 * 60, 3);
  });

  it("leaves a member without a void as it was: no void profile for it", () => {
    const { out, source } = exported();
    const bar = source.products.find((p) => p.sourceId === out.report.globalIds["bar"])?.geometry.extrusions[0];
    expect(bar?.holes).toBeUndefined();
  });
});

function imported(source: ImportSource) {
  const model = twoLevels("hollow-readback").head;
  const plan = planIfcImport(source, { model, referenceId: "ref", sourceKey: "rt" });
  return Object.values(landImport(model, plan.records).model.elements)
    .filter(el => el.kind === "beam" || el.kind === "column");
}

it("lands both tube voids with net areas and leaves the adjacent bar solid", () => {
  const members = imported(exported().source);
  expect(members).toHaveLength(3);
  expect(members.filter(m => m.sectionHole)).toHaveLength(2);
  expect(members.map(m => {
    const net = memberSectionAreaMm2(m);
    const box = m.kind === "beam" ? (m.widthMm ?? 0) * (m.depthMm ?? 0) : m.size.x * m.size.y;
    return m.kind + ":" + (net ?? box);
  }).sort())
    .toEqual(["beam:10400", "beam:20000", "column:10400"]);
});

it("never fills a second void or an inner boundary that crosses the outside edge", () => {
  const { source } = exported();
  for (const duplicate of [true, false]) {
    const products = source.products.map(p => ({
      ...p, geometry: { ...p.geometry, extrusions: p.geometry.extrusions.map(body => {
        const ring = body.holes?.[0];
        if (!ring) return body;
        const holes = duplicate ? [ring, ring] : [ring.map(q => ({ ...q, y: q.y + 1000 }))];
        return { ...body, holes };
      }) },
    }));
    const members = imported({ ...source, products });
    expect(members).toHaveLength(1);
    expect(members[0]?.kind).toBe("beam");
    expect(members[0]?.sectionHole).toBeUndefined();
  }
});
