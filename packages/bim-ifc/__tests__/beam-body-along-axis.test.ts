/**
 * @jest-environment node
 *
 * A level beam's body runs along the beam (#258 item 11). exportIfc wrote it
 * as a rectangle in plan pushed up by the beam's depth, so a reader that
 * takes a swept body's direction as the member's axis (ours, and most tools
 * read IfcBeam that way) saw a short upright piece, and importIfc kept every
 * showcase beam on the linked model with "it slopes". The body is now the
 * beam's section (width across, depth up) swept along its axis, filling the
 * same box as before; a sloped beam was already written that way.
 */
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { DEFAULT_SETTINGS, asRevision, landImport, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { exportIfc, importIfc, readStep, type ReadEntity, type StepFile } from "../src";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { showcaseBeamInventory } from "./showcase-beams-support";
import { num, ofType, ref, refs, text } from "./a13a-ifc-support";

const PROJECT = { id: "3f6b2d18-9c4e-4a71-8e05-b2d7c9a1e640", name: "Synthetic beams" };
const emptyModel = (): ModelState => ({ modelId: "readback", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS });
const beams = (els: ModelState | readonly BimElement[]) => ("elements" in els ? Object.values(els.elements) : els).filter((e): e is Extract<BimElement, { kind: "beam" }> => e.kind === "beam");

/** Level 1 at 0 and Level 2 at 4 m; on Level 2 a level steel beam along x, a level one at an angle, and a sloped one. */
function framing(): ModelState {
  const m = twoLevels("beam-body-along-axis");
  const beam = (id: string, start: { x: number; y: number }, end: { x: number; y: number }) =>
    m.ok({ type: "create_element", elementId: id, levelId: "L2", kind: "beam", classId: "struct.beam_steel", label: "W16x26", placement: { kind: "line", start, end }, values: { "struct.section": "W16x26", mark: id.toUpperCase() } });
  beam("b1", { x: 0, y: 0 }, { x: 6000, y: 0 });
  beam("b2", { x: 1000, y: 2000 }, { x: 4000, y: 6000 });
  beam("b3", { x: 0, y: 8000 }, { x: 6000, y: 8000 });
  // b3 rises 600 mm from its start to its end.
  m.ok({ type: "set_element_placement", elementId: "b3", placement: { kind: "line", levelId: "L2", start: { x: 0, y: 8000 }, end: { x: 6000, y: 8000 }, startOffsetMm: 0, endOffsetMm: 600, lateral: "center", vertical: "top" } });
  return m.head;
}

function roundTrip(model: ModelState) {
  const out = exportIfc({ model, project: PROJECT, timeStamp: "2026-12-01T00:00:00" });
  const back = importIfc(out.text, { model: emptyModel(), referenceId: "ref", sourceKey: "rt", sourceId: "rt", label: "Round trip", disciplines: ["architecture", "structure"] });
  const byGuid = new Map<string, BimElement>();
  for (const r of back.records) if ("provenance" in r && r.provenance?.ifcGlobalId) byGuid.set(r.provenance.ifcGlobalId, r);
  return { out, back, file: readStep(out.text), of: (el: BimElement) => byGuid.get(out.report.globalIds[el.id] ?? "") };
}

function bodyItems(file: StepFile, product: ReadEntity): ReadEntity[] {
  const shape = file.entities.get(ref(product, 6)) as ReadEntity;
  const [rep] = refs(shape, 2).map((id) => file.entities.get(id) as ReadEntity);
  return refs(rep as ReadEntity, 3).map((id) => file.entities.get(id) as ReadEntity);
}

/** The one extrusion in a product's body. */
function extrusionOf(file: StepFile, product: ReadEntity): ReadEntity {
  const items = bodyItems(file, product);
  expect(items.map((i) => i.type)).toEqual(["IFCEXTRUDEDAREASOLID"]);
  return items[0] as ReadEntity;
}

describe("exportIfc: a level beam's body runs along the beam (#258 item 11)", () => {
  it("sweeps a level beam's section along its length, not its plan outline upward", () => {
    const model = framing();
    const { out, file } = roundTrip(model);
    for (const id of ["b1", "b2"]) {
      const el = model.elements[id];
      if (el?.kind !== "beam") throw new Error(`no beam ${id}`);
      const product = ofType(file, "IFCBEAM").find((b) => text(b, 0) === out.report.globalIds[id]);
      if (!product) throw new Error(`${id} was not written`);
      const solid = extrusionOf(file, product);
      // Pushed as far as the beam is long.
      expect(num(solid, 3)).toBeCloseTo(Math.hypot(el.end.x - el.start.x, el.end.y - el.start.y), 3);
      // W16x26: actual flange and web widths, depth and flange thickness in the swept end plane.
      const profile = file.entities.get(ref(solid, 0)) as ReadEntity;
      expect(profile.type).toBe("IFCARBITRARYCLOSEDPROFILEDEF");
      const polyline = file.entities.get(ref(profile, 2))!;
      const points = refs(polyline, 0).map((key) => {
        const coords = file.entities.get(key)?.args[0];
        if (coords?.kind !== "list") throw new Error("missing profile point");
        return coords.items.map((v) => v.kind === "number" ? v.value : NaN);
      });
      expect(points).toHaveLength(13);
      expect(points[0]).toEqual(points[12]);
      expect([...new Set(points.map(([x]) => x))].sort((a, b) => a! - b!)).toEqual([-69.85, -3.175, 3.175, 69.85]);
      expect([...new Set(points.map(([, y]) => y))].sort((a, b) => a! - b!)).toEqual([-398.78, -390.017, -8.763, 0]);
    }
  });

  it("keeps both ends plumb and the full vertical depth on a falling diagonal beam", () => {
    const m = twoLevels("beam-falling-diagonal");
    const start = { x: 1000, y: 500 }, end = { x: 2200, y: 2100 };
    m.ok({ type: "create_element", elementId: "beam", levelId: "L2", kind: "beam", size: { widthMm: 80, depthMm: 250 },
      placement: { kind: "line", start, end } });
    m.ok({ type: "set_element_placement", elementId: "beam", placement: { kind: "line", levelId: "L2", start, end,
      startOffsetMm: 1700, endOffsetMm: 200, lateral: "center", vertical: "top" } });
    const { file } = roundTrip(m.head);
    const solid = extrusionOf(file, ofType(file, "IFCBEAM")[0]!);
    const profile = file.entities.get(ref(solid, 0))!;
    const frame = file.entities.get(ref(solid, 1))!;
    const xyz = (id: number) => {
      const args = file.entities.get(id)?.args[0];
      if (args?.kind !== "list") throw new Error("Expected three coordinates");
      return args.items.map(t => t.kind === "number" ? t.value : null);
    };
    // The end plane is normal to the 2 m plan run. The 1.5 m fall is in the sweep only.
    expect([num(profile, 3), num(profile, 4)]).toEqual([80, 250]);
    expect(xyz(ref(frame, 0))).toEqual([1000, 500, 1575]);
    expect(xyz(ref(frame, 1))).toEqual([0.6, 0.8, 0]);
    expect(xyz(ref(frame, 2))).toEqual([-0.8, 0.6, 0]);
    expect(xyz(ref(solid, 2))).toEqual([0, -0.6, 0.8]);
    expect(num(solid, 3)).toBe(2500);
  });

  it("brings level beams back as beams on their line, and a sloped one stays linked because it slopes", () => {
    const model = framing();
    const { back, of } = roundTrip(model);
    for (const id of ["b1", "b2"]) {
      const el = model.elements[id];
      if (el?.kind !== "beam") throw new Error(`no beam ${id}`);
      const got = of(el);
      if (got?.kind !== "beam") throw new Error(`${id} did not come back as a beam`);
      expect(got.start).toEqual(el.start);
      expect(got.end).toEqual(el.end);
    }
    const line = back.report.classes.find((c) => c.label === "Steel beams");
    expect(line?.converted).toBe(2);
    expect(line?.linked).toEqual([{ reason: "it slopes", count: 1 }]);
    expect(beams(landImport(emptyModel(), back.records).model)).toHaveLength(2);
  });

  it("preserves the edited S-522 ends and all level beam axes, including S-509, S-532 and S-605", () => {
    const model = createShowcaseDemoModel("beam-body-showcase");
    // Sixteen precast beams keep their profiles as linked meshes (#1217), including the S-507 tee and S-601 pocket girder.
    // S-503's two RB24/16 tie beams are plain beams (a type that names the section) and go out as boxes.
    const originals = beams(model).filter((b) => b.classId !== "struct.beam_precast");
    const { edge, level, steelCount, moved, stretched } = showcaseBeamInventory(originals);
    const { back, of, out, file } = roundTrip(model);
    // Match by GlobalId. A tee that vanished or was replaced by a box must fail even if another mesh took its place.
    const meshes = beams(model).filter((b) => b.classId === "struct.beam_precast");
    expect(meshes.map((b) => b.id).sort()).toEqual([
      "a202-dt", // A-202's 12DT34 over a partition.
      "pc-bp-it-3", // S-601's IT42/24 through the beam pocket in CMU-1.
      "ramp-dt-1", "ramp-dt-2", "ramp-sp-n", "ramp-sp-s",
      "s501-dt1", "s501-dt2", "s501-dt3", "s501-it1", "s501-lb1", "s501-sp1", "s501-sp2",
      "s507-it1", "s603-dt-a", "s603-dt-b",
    ]);
    const products = new Map(ofType(file, "IFCBEAM").map((beam) => [text(beam, 0), beam]));
    // Inspect the actual swept bodies as well as the importer’s reconstructed axes.
    // The S-601 sloped edge is a swept rectangle, retained on the reference instead of flattened.
    const edgeProduct = products.get(out.report.globalIds[edge.id] ?? "");
    if (!edgeProduct) throw new Error("Missing S-601 edge extrusion");
    const sweep = extrusionOf(file, edgeProduct);
    const profile = file.entities.get(ref(sweep, 0))!;
    expect([num(profile, 3), num(profile, 4)]).toEqual([305, 457]);
    const sweepLength = num(sweep, 3);
    if (sweepLength === null) throw new Error("Missing S-601 extrusion length");
    expect(sweepLength).toBeCloseTo(Math.hypot(edge.end.y - edge.start.y, 305), 3);
    const ratios = file.entities.get(ref(sweep, 2))?.args[0];
    if (ratios?.kind !== "list" || ratios.items[1]?.kind !== "number") throw new Error("Missing fall direction");
    expect(ratios.items[1].value * sweepLength).toBeCloseTo(-305, 2);
    expect(of(edge)).toBeUndefined();
    for (const beam of [...stretched, ...moved]) {
      const product = products.get(out.report.globalIds[beam.id] ?? "");
      if (!product) throw new Error(`${beam.id} was not written`);
      const solid = extrusionOf(file, product);
      const profile = file.entities.get(ref(solid, 0));
      if (profile?.type !== "IFCRECTANGLEPROFILEDEF") throw new Error(`${beam.id} lost its rectangular profile`);
      expect([num(profile, 3), num(profile, 4)]).toEqual([beam.widthMm, beam.depthMm]);
      expect(num(solid, 3)).toBeCloseTo(Math.hypot(beam.end.x - beam.start.x, beam.end.y - beam.start.y), 3);
    }
    for (const beam of meshes) {
      const product = products.get(out.report.globalIds[beam.id] ?? "");
      if (!product) throw new Error(`${beam.id} was not written`);
      expect(bodyItems(file, product).map((item) => item.type)).toEqual(["IFCTRIANGULATEDFACESET"]);
      expect(of(beam)).toBeUndefined();
    }
    expect(back.report.classes.find((c) => c.label === "Steel beams")).toMatchObject({ converted: steelCount, linked: [] });
    // The tie beams come back as precast beams: the importer reads the catalogue section they name.
    expect(back.report.classes.find((c) => c.label === "Precast concrete beams")).toMatchObject({ converted: 2, linked: [{ reason: "its shape is a mesh", count: 16 }, { reason: "it slopes", count: 1 }] });
    for (const el of level) {
      const got = of(el);
      if (got?.kind !== "beam") throw new Error(`${el.id} did not come back as a beam`);
      expect(Math.hypot(got.start.x - el.start.x, got.start.y - el.start.y)).toBeLessThan(1);
      expect(Math.hypot(got.end.x - el.end.x, got.end.y - el.end.y)).toBeLessThan(1);
    }
    expect(beams(landImport(emptyModel(), back.records).model)).toHaveLength(level.length);
  }, 120_000);
});
