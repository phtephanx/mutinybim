/**
 * @jest-environment node
 *
 * A level beam keeps its height through an IFC round trip (#258, PR #282
 * review). Once a level beam's body was swept along the beam, the importer
 * took it as a beam, but wrote only its plan line: no placement, so its
 * offsets above the storey read 0 and its alignment `top`. A top-aligned beam
 * 1,000 mm above its storey came back 1,000 mm lower, and a centre- or
 * bottom-aligned one moved too. The importer now places the beam from the
 * sweep's height above its storey, and the exporter states which face of the
 * section the beam's line is (`MutinyBIM_Placement.Vertical`) so the
 * alignment comes back as well. A file that doesn't say is placed by the top
 * of its section; a section turned about the beam's own length stays linked.
 *
 * Its section came back as a name only: the importer didn't read the add-ons'
 * parameters (`struct.section` in `MutinyBIM_Structural`), so a steel beam
 * landed with the 400 mm fallback body, up to 90 mm off at the bottom on the
 * showcase. It now reads them. A beam with an unknown section or a verified
 * depth different from the file's stays linked.
 */
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { DEFAULT_SETTINGS, asRevision, elementTypeValue, elementsAabb, landImport, planIfcImport, type Beam, type BimElement, type ImportProduct, type ImportSource, type Level, type ModelState } from "@permitzip/bim-kernel";
import { exportIfc, importIfc, readIfcSource } from "../src";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { showcaseBeamInventory } from "./showcase-beams-support";

const PROJECT = { id: "6c1f0a52-7d3e-4b89-9a60-1e2d3c4b5a69", name: "Synthetic beam heights" };
const READ = { sourceId: "rt", label: "Round trip", disciplines: ["architecture", "structure"] } as const;
const emptyModel = (): ModelState => ({ modelId: "readback", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS });

type Vertical = "top" | "center" | "bottom";

/** On Level 2 (4 m): level steel beams at the given offsets and alignments, and one with no class (the kernel's own body). */
function framing(): ModelState {
  const m = twoLevels("beam-height-round-trip");
  const beam = (id: string, y: number, offsetMm: number, vertical: Vertical, steel = true, section = "W16x26") => {
    const start = { x: 0, y };
    const end = { x: 6000, y };
    m.ok({ type: "create_element", elementId: id, levelId: "L2", kind: "beam", ...(steel ? { classId: "struct.beam_steel", values: { "struct.section": section, mark: id.toUpperCase() } } : {}), label: section, placement: { kind: "line", start, end } });
    m.ok({ type: "set_element_placement", elementId: id, placement: { kind: "line", levelId: "L2", start, end, startOffsetMm: offsetMm, endOffsetMm: offsetMm, lateral: "center", vertical } });
  };
  beam("top1000", 0, 1000, "top");
  beam("centre750", 2000, 750, "center");
  beam("bottom-300", 4000, -300, "bottom");
  beam("plain500", 6000, 500, "top", false);
  beam("w12", 8000, 0, "top", true, "W12x26");
  return m.head;
}

const beamOf = (m: ModelState, id: string): Beam => {
  const el = m.elements[id];
  if (el?.kind !== "beam") throw new Error(`no beam ${id}`);
  return el;
};

function levelOf(m: ModelState, el: Beam): Level {
  const p = el.placement?.kind === "line" ? el.placement : null;
  const level = p ? m.elements[p.levelId] : undefined;
  if (level?.kind !== "level") throw new Error(`${el.id} has no level`);
  return level;
}

/** Each end of the beam's line in 3D, above project zero, and which face of the section the line is. */
function line3d(m: ModelState, el: Beam) {
  const p = el.placement?.kind === "line" ? el.placement : null;
  const floor = p ? levelOf(m, el).elevationMm : 0;
  return {
    start: { ...el.start, z: floor + (p?.startOffsetMm ?? 0) },
    end: { ...el.end, z: floor + (p?.endOffsetMm ?? 0) },
    vertical: p?.vertical ?? "top",
  };
}

/** The bottom and top of the beam's body as the 3D view draws it, above project zero. */
function bodyHeights(m: ModelState, el: Beam): { readonly bottom: number; readonly top: number } {
  const box = elementsAabb(m, [el.id]);
  if (!box) throw new Error(`${el.id} has no body`);
  return { bottom: box.min.z, top: box.max.z };
}

function exported(model: ModelState): string {
  return exportIfc({ model, project: PROJECT, timeStamp: "2026-12-01T00:00:00" }).text;
}

/** Imports the file and lands what comes in; each original beam's landed copy, by its id. */
function landed(model: ModelState, text: string) {
  const out = exportIfc({ model, project: PROJECT, timeStamp: "2026-12-01T00:00:00" });
  const back = importIfc(text, { model: emptyModel(), referenceId: "ref", sourceKey: "rt", ...READ });
  const after = landImport(emptyModel(), back.records).model;
  const byGuid = new Map<string, BimElement>();
  for (const r of Object.values(after.elements)) if ("provenance" in r && r.provenance?.ifcGlobalId) byGuid.set(r.provenance.ifcGlobalId, r);
  return { back, after, isLinked: (id: string) => !byGuid.has(out.report.globalIds[id] ?? ""), of: (id: string) => beamOf(after, byGuid.get(out.report.globalIds[id] ?? "")?.id ?? "") };
}

describe("a level beam keeps its height through an IFC round trip (#258)", () => {
  const model = framing();

  it.each(["top1000", "centre750", "bottom-300", "plain500"])("lands %s at the same 3D line, with the same alignment", (id) => {
    const { after, of } = landed(model, exported(model));
    const before = beamOf(model, id);
    const got = line3d(after, of(id));
    const want = line3d(model, before);
    expect(got.vertical).toBe(want.vertical);
    for (const end of ["start", "end"] as const) {
      expect(got[end].x).toBeCloseTo(want[end].x, 1);
      expect(got[end].y).toBeCloseTo(want[end].y, 1);
      expect(got[end].z).toBeCloseTo(want[end].z, 1);
    }
  });

  it.each(["top1000", "centre750", "bottom-300", "plain500", "w12"])("draws %s's body at the same heights after landing, with the same section", (id) => {
    const { after, of } = landed(model, exported(model));
    const got = of(id);
    const before = beamOf(model, id);
    expect(Math.abs(bodyHeights(after, got).top - bodyHeights(model, before).top)).toBeLessThan(1);
    expect(Math.abs(bodyHeights(after, got).bottom - bodyHeights(model, before).bottom)).toBeLessThan(1);
    expect(elementTypeValue(after.elements, got, "struct.section")).toBe(elementTypeValue(model.elements, before, "struct.section"));
  });

  it("places a beam whose file doesn't say its alignment by the top of its section", () => {
    // As another tool writes it: no MutinyBIM placement set.
    const text = exported(model).replace(/IFCPROPERTYSINGLEVALUE\('Vertical'/g, "IFCPROPERTYSINGLEVALUE('Unread'");
    const { after, of } = landed(model, text);
    const got = of("centre750");
    expect(line3d(after, got).vertical).toBe("top");
    const want = bodyHeights(model, beamOf(model, "centre750"));
    expect(line3d(after, got).start.z).toBeCloseTo(want.top, 1);
    expect(Math.abs(bodyHeights(after, got).top - want.top)).toBeLessThan(1);
    expect(Math.abs(bodyHeights(after, got).bottom - want.bottom)).toBeLessThan(1);
  });

  it.each(["X12x99", "W16x26"])("keeps a beam whose section is labelled %s on the linked model, and says why", (section) => {
    // Keep the W12x26 corners. Both unknown and incorrectly named profiles fail before depth comparison.
    const original = exported(model);
    const text = original.replace(/IFCLABEL\('W12x26'\)/g, `IFCLABEL('${section}')`);
    expect(text).not.toBe(original);
    const { back, after } = landed(model, text);
    const line = back.report.classes.find((c) => c.label === "Steel beams");
    expect(line?.converted).toBe(3);
    expect(line?.linked).toEqual([{ reason: "its drawn section does not match the stated catalogue profile", count: 1 }]);
    // The other three steel beams and the plain beam still land.
    expect(Object.values(after.elements).filter((e) => e.kind === "beam")).toHaveLength(4);
  });

  it.each([
    ["X12x99", "this model cannot verify its section depth"],
    ["W16x26", `its section would be 1'-3 11/16" deep here instead of 1'-0 3/16"`],
  ])("checks the depth of a legacy rectangular steel sweep marked %s", (section, reason) => {
    const source = readIfcSource(exported(model).replace(/IFCLABEL\('W12x26'\)/g, `IFCLABEL('${section}')`), READ);
    // Older files carried the name and swept rectangle without an exact catalogue outline.
    const base = [{ x: 0, y: 7925, z: 3690 }, { x: 0, y: 8075, z: 3690 }, { x: 0, y: 8075, z: 4000 }, { x: 0, y: 7925, z: 4000 }];
    const products = source.products.map((p): ImportProduct => p.entity === "IfcBeam" && p.tag === "W12"
      ? { ...p, catalogueProfile: false, geometry: { ...p.geometry, extrusions: [{ base, along: { x: 6000, y: 0, z: 0 } }] } }
      : p);
    const plan = planIfcImport({ ...source, products }, { model: emptyModel(), referenceId: "ref", sourceKey: "rt" });
    const line = plan.report.classes.find((c) => c.label === "Steel beams");
    expect(line?.converted).toBe(3);
    expect(line?.linked).toEqual([{ reason, count: 1 }]);
  });

  it("keeps a beam whose section is turned about its own length on the linked model, and says why", () => {
    const source = readIfcSource(exported(model), READ);
    // Turn the top1000 beam's section 30 degrees about its axis (along x): its profile's points rotate in y and z.
    const turned = source.products.map((p): ImportProduct => {
      if (p.entity !== "IfcBeam" || p.tag !== "TOP1000") return p;
      const [only] = p.geometry.extrusions;
      if (!only) throw new Error("no body");
      const n = only.base.length;
      const c = { y: only.base.reduce((s, q) => s + q.y, 0) / n, z: only.base.reduce((s, q) => s + q.z, 0) / n };
      const cos = Math.cos(Math.PI / 6);
      const sin = Math.sin(Math.PI / 6);
      const base = only.base.map((q) => ({ x: q.x, y: c.y + (q.y - c.y) * cos - (q.z - c.z) * sin, z: c.z + (q.y - c.y) * sin + (q.z - c.z) * cos }));
      return { ...p, geometry: { ...p.geometry, extrusions: [{ ...only, base }] } };
    });
    expect(turned).not.toEqual(source.products);
    const plan = planIfcImport({ ...source, products: turned } satisfies ImportSource, { model: emptyModel(), referenceId: "ref", sourceKey: "rt" });
    const line = plan.report.classes.find((c) => c.label === "Steel beams");
    expect(line?.converted).toBe(3);
    expect(line?.linked).toEqual([{ reason: "its drawn section does not match the stated catalogue profile", count: 1 }]);
  });

  it("lands each level showcase beam at its original heights and keeps the sloped edge linked", () => {
    const showcase = createShowcaseDemoModel("beam-height-showcase");
    // Sixteen precast beams keep their profiles as linked meshes (#1217), including the S-507 tee and S-601 pocket girder.
    const originals = Object.values(showcase.elements).filter((e): e is Beam => e.kind === "beam" && e.classId !== "struct.beam_precast");
    // S-503's two RB24/16 tie beams are plain beams whose type names the section; they go out as boxes and come back
    // as precast beams, since the importer reads the catalogue section they name.
    const { steelCount, moved, stretched, connectivity, bay, timber, statedBay } = showcaseBeamInventory(originals);
    const { back, after, of, isLinked } = landed(showcase, exported(showcase));
    expect(back.report.classes.find((c) => c.label === "Steel beams")).toMatchObject({ converted: steelCount, linked: [] });
    expect(back.report.classes.find((c) => c.label === "Precast concrete beams")).toMatchObject({ converted: 2, linked: [{ reason: "its shape is a mesh", count: 16 }, { reason: "it slopes", count: 1 }] });
    for (const before of originals) {
      if (before.id === "pc-edge") {
        const edge = line3d(showcase, before);
        expect(edge.end.z - edge.start.z).toBe(-305);
        expect(isLinked(before.id)).toBe(true);
        continue;
      }
      const got = of(before.id);
      if (stretched.includes(before) || moved.includes(before)) {
        const want = line3d(showcase, before);
        const actual = line3d(after, got);
        const girder = moved.includes(before) || before.id === "s522-girder";
        if (before.id === "s522-joist-short") {
          // At 30° the 305 mm section occupies 340.1 mm vertically.
          expect(got.placement).toMatchObject({ kind: "line", rollDeg: 30 });
        }
        expect([got.widthMm, got.depthMm]).toEqual(girder ? [305, 610] : [152, 305]);
        expect(Math.hypot(got.end.x - got.start.x, got.end.y - got.start.y)).toBeCloseTo((before.id === "s522-girder" ? 24 : 20) * 304.8, 1);
        if (moved.includes(before)) expect(actual.start.z).toBeCloseTo(10 * 304.8, 1);
        expect(actual.vertical).toBe(want.vertical);
        for (const end of ["start", "end"] as const) {
          expect(actual[end].x).toBeCloseTo(want[end].x, 1);
          expect(actual[end].y).toBeCloseTo(want[end].y, 1);
          expect(actual[end].z).toBeCloseTo(want[end].z, 1);
        }
      }
      if (connectivity.includes(before)) {
        expect([got.widthMm, got.depthMm]).toEqual([152, 406]);
        expect(line3d(after, got)).toEqual(line3d(showcase, before));
      }
      if (statedBay.includes(before)) {
        expect(got.values?.["struct.section_definition"]).toBe(before.values?.["struct.section_definition"]);
        expect(got.sectionOutline).toBeUndefined();
      }
      if (bay.includes(before)) {
        expect(got.widthMm).toBe(before.widthMm);
        expect(got.depthMm).toBe(before.depthMm);
      }
      if (timber.includes(before)) {
        // 7 1/2 x 11 1/4 in. is 190.5 x 285.75 mm, and the importer keeps sizes to 0.1 mm.
        expect([got.widthMm, got.depthMm]).toEqual([190.5, 285.8]);
      }
      if (before.id.startsWith("s501-tb")) {
        // Plain tie beams return as catalogue meshes. Verify placement as well as both body heights.
        expect(got.placement).toMatchObject({ kind: "line", startOffsetMm: expect.closeTo(3 * 304.8, 3), endOffsetMm: expect.closeTo(3 * 304.8, 3) });
        expect(elementTypeValue(after.elements, got, "struct.section")).toBe("RB24/16");
      }
      expect(elementTypeValue(after.elements, got, "struct.section")).toBe(elementTypeValue(showcase.elements, before, "struct.section"));
      expect(Math.abs(bodyHeights(after, got).top - bodyHeights(showcase, before).top)).toBeLessThan(1);
      expect(Math.abs(bodyHeights(after, got).bottom - bodyHeights(showcase, before).bottom)).toBeLessThan(1);
    }
  }, 120_000);
});

describe("sloped beam IFC geometry", () => {
  it.each([900, -900, 0])("keeps both ends plumb and the full vertical depth with a rise of %i mm", rise => {
    const m = twoLevels("plumb-beam");
    m.ok({
      type: "create_element", elementId: "ramp", levelId: "L2", kind: "beam",
      placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 18000, y: 0 } },
      size: { widthMm: 300, depthMm: 760 }, baseOffsetMm: 100, endOffsetMm: 100 + rise,
    });
    const source = readIfcSource(exported(m.head), READ);
    const beam = source.products.find(p => p.entity === "IfcBeam")!;
    const extrusion = beam.geometry.extrusions[0]!;
    expect(extrusion.base).toHaveLength(4);
    for (const q of extrusion.base) {
      expect(q.x).toBeCloseTo(0, 3);
      expect(q.x + extrusion.along.x).toBeCloseTo(18000, 3);
      expect(Math.abs(q.y)).toBeCloseTo(150, 3);
    }
    // Level 2 is at 4000 mm. The 760 mm plumb section hangs below the 4100 mm top.
    const z = extrusion.base.map(q => q.z);
    expect(Math.min(...z)).toBeCloseTo(3340, 3);
    expect(Math.max(...z)).toBeCloseTo(4100, 3);
    expect(extrusion.along.z).toBeCloseTo(rise, 3);
  });
});
