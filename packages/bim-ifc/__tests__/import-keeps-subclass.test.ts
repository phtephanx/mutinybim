/**
 * @jest-environment node
 *
 * An imported element keeps the add-on class it came in as (#286). The
 * importer chose the right class (a steel column, a pad footing, a roof or
 * floor deck, a receptacle), but its rule wrote the class on the record only
 * for a class a firm library adds. These come with MutinyBIM, so nothing was
 * written, and recognition alone gave the parent: a steel column landed as a
 * plain column with a 254 mm box for a body, a pad footing with no body, a
 * deck as a plain slab, and a receptacle (recognised by "receptacle" in its
 * family, which an imported type is named from the file) as a plain
 * electrical device. The plan now names the class on the record whenever
 * recognition alone wouldn't give it.
 */
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { BUILTIN_PART_TYPES, DEFAULT_SETTINGS, asRevision, elementClass, elementTypeValue, elementsAabb, gatedRecordFeatures, landImport, planIfcImport, withUpgradePolicy, type BimElement, type ImportSource, type ModelState } from "@permitzip/bim-kernel";
import { runScript, sliceModel } from "@permitzip/bim-script";
import { PROTOCOL_FEATURES } from "@permitzip/bim-sync";
import { to } from "@permitzip/bim-units";
import { withModelStatePacks } from "../../bim-kernel/src/packs/scope";
import { parseHssDesignation } from "../../bim-pack-structural/src/hss-designation";
import { Log, twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { sectionById, steelSectionNamed } from "../../bim-pack-structural/src/sections";
import electricalRoom from "../../bim-script/examples/electrical-room";
import { exportIfc, importIfc, readIfcSource } from "../src";
import { IfcText } from "./i9-fixtures";

const PROJECT = { id: "3f4e2a10-8b6c-4d71-9e05-c1b2a3d4e5f7", name: "Synthetic subclasses" };
const READ = { sourceId: "rt", label: "Round trip", disciplines: ["architecture", "structure", "mechanical", "plumbing", "electrical", "civil", "fire"] } as const;
const FEATURES = [...new Set([...Object.values(PROTOCOL_FEATURES), ...gatedRecordFeatures()])];
const SUBCLASSES = ["struct.column_steel", "struct.footing_pad", "struct.roof_deck", "struct.floor_deck", "electrical.receptacle"];
const emptyModel = (): ModelState => ({ modelId: "readback", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS });
const classOf = (m: ModelState, el: BimElement) => withModelStatePacks(m, () => elementClass(m.elements, el));
const named = (el: BimElement | undefined) => (el && "classId" in el && typeof el.classId === "string" ? el.classId : null);

/** A built-in part type's definition, to send with its first placement. */
function builtin(id: string) {
  const entry = BUILTIN_PART_TYPES.find((e) => e.id === id);
  if (!entry) throw new Error(`no built-in part type ${id}`);
  return entry.definition;
}

/** One of each subclass, a plain column and a light fixture, on two levels. */
function synthetic(): ModelState {
  const m = twoLevels("import-keeps-subclass");
  withUpgradePolicy(
    () => true,
    () => {
      m.ok({ type: "create_element", elementId: "col-steel", levelId: "L1", kind: "column", classId: "struct.column_steel", material: "steel", placement: { kind: "point", position: { x: 0, y: 0 } }, size: { widthMm: 254, depthMm: 254 }, values: { "struct.section": "W10x33", mark: "C1" } });
      m.ok({ type: "create_element", elementId: "col-plain", levelId: "L1", kind: "column", placement: { kind: "point", position: { x: 4000, y: 0 } }, size: { widthMm: 300, depthMm: 300 } });
      m.ok({ type: "create_element", elementId: "ftg-pad", levelId: "L1", kind: "component", category: "footing", classId: "struct.footing_pad", placement: { kind: "point", position: { x: 0, y: 0 } }, size: { widthMm: 1500, depthMm: 1500 }, values: { mark: "F1" } });
      const area = (x: number) => ({ kind: "area" as const, outline: [{ x, y: 0 }, { x: x + 3000, y: 0 }, { x: x + 3000, y: 3000 }, { x, y: 3000 }], spanDirectionDeg: 90 });
      m.ok({ type: "create_element", elementId: "deck-floor", levelId: "L2", kind: "slab", classId: "struct.floor_deck", placement: area(0), size: { thicknessMm: 200 } });
      m.ok({ type: "create_element", elementId: "deck-roof", levelId: "L2", kind: "slab", classId: "struct.roof_deck", placement: area(4000), size: { thicknessMm: 100 } });
      m.ok({ type: "place_part", partId: "recep", typeId: "builtin:duplex-receptacle@1", partType: builtin("builtin:duplex-receptacle@1"), levelId: "L1", position: { x: 1000, y: 3000 }, rotationDeg: 0, mark: "R1" });
      m.ok({ type: "place_part", partId: "light", typeId: "builtin:troffer-2x4-led@1", partType: builtin("builtin:troffer-2x4-led@1"), levelId: "L1", position: { x: 2000, y: 1500 }, rotationDeg: 0, mark: "L1" });
    },
  );
  return m.head;
}

/** Plans the import of the model's file (its products changed by `edit`); each original's planned record, by the original's id. */
function planned(model: ModelState, edit: (source: ImportSource) => ImportSource = (s) => s) {
  const out = exportIfc({ model, project: PROJECT, timeStamp: "2026-12-01T00:00:00" });
  const plan = planIfcImport(edit(readIfcSource(out.text, READ)), { model: emptyModel(), referenceId: "ref", sourceKey: "rt" });
  const byGuid = new Map<string, BimElement>();
  for (const r of plan.records) if ("provenance" in r && r.provenance?.ifcGlobalId) byGuid.set(r.provenance.ifcGlobalId, r);
  return { plan, of: (id: string) => byGuid.get(out.report.globalIds[id] ?? "") };
}

/** Exports the model, imports the file and lands it; each original's landed record, by the original's id. */
function roundTrip(model: ModelState) {
  const out = exportIfc({ model, project: PROJECT, timeStamp: "2026-12-01T00:00:00" });
  const back = importIfc(out.text, { model: emptyModel(), referenceId: "ref", sourceKey: "rt", ...READ });
  const after = withUpgradePolicy(() => true, () => landImport(emptyModel(), back.records)).model;
  const byGuid = new Map<string, BimElement>();
  for (const r of Object.values(after.elements)) if ("provenance" in r && r.provenance?.ifcGlobalId) byGuid.set(r.provenance.ifcGlobalId, r);
  return { after, of: (id: string) => byGuid.get(out.report.globalIds[id] ?? "") };
}

describe("an imported element keeps the add-on class it came in as (#286)", () => {
  const model = synthetic();

  it.each([
    ["col-steel", "struct.column_steel"],
    ["ftg-pad", "struct.footing_pad"],
    ["deck-floor", "struct.floor_deck"],
    ["deck-roof", "struct.roof_deck"],
  ])("plans %s with its class written on it (%s)", (id, cls) => {
    const { of } = planned(model);
    expect(named(of(id))).toBe(cls);
  });

  it.each([undefined, "Wall outlet"])("writes the receptacle class when neither the type name nor the family (%s) identifies it", (typeFamily) => {
    const { of } = planned(model, (s) => ({ ...s, products: s.products.map((p) => (p.entity === "IfcOutlet" ? { ...p, typeName: "Wall outlet 20A", typeFamily } : p)) }));
    expect(named(of("recep"))).toBe("electrical.receptacle");
  });

  it("keeps the exported family and recognizes the receptacle even with a generic type name", () => {
    const { plan, of } = planned(model, (s) => ({ ...s, products: s.products.map((p) => (p.entity === "IfcOutlet" ? { ...p, typeName: "Wall outlet 20A" } : p)) }));
    const outlet = of("recep");
    if (outlet?.kind !== "part") throw new Error("Missing receptacle");
    const type = plan.records.find((r) => r.id === outlet.typeId);
    expect(type).toMatchObject({ kind: "part_type", definition: { familyName: "Receptacle, duplex", typeName: "Wall outlet 20A" } });
    expect(named(outlet)).toBeNull();
    const landed = withUpgradePolicy(() => true, () => landImport(emptyModel(), plan.records));
    expect(landed.dropped).toEqual([]);
    expect(classOf(landed.model, landed.model.elements[outlet.id]!)).toBe("electrical.receptacle");
  });

  it("writes no class on a record recognition already gives it: a plain column, a light fixture", () => {
    const { of } = planned(model);
    expect(of("col-plain")?.kind).toBe("column");
    expect(named(of("col-plain"))).toBeNull();
    expect(of("light")?.kind).toBe("part");
    expect(named(of("light"))).toBeNull();
  });

  it("lands each one as its original's class, the plain ones too", () => {
    const { after, of } = roundTrip(model);
    for (const id of ["col-steel", "col-plain", "ftg-pad", "deck-floor", "deck-roof", "recep", "light"]) {
      const got = of(id);
      expect([id, got ? classOf(after, got) : null]).toEqual([id, classOf(model, model.elements[id] as BimElement)]);
    }
  });

  it("lands every showcase and electrical-room column, footing, deck and receptacle as its original's class, a steel column with its section's body and a pad footing with a body", async () => {
    const room = new Log(emptyModel());
    const out = await runScript(electricalRoom, { slice: sliceModel(room.head, electricalRoom.manifest.reads, [], FEATURES), values: {}, scriptHash: "sha256:import-keeps-subclass" });
    if (out.kind !== "edits") throw new Error(`expected edits, got ${out.kind}`);
    for (const batch of out.batches) room.ok(batch);

    const seen = new Map<string, number>();
    const left: string[] = [];
    let sized = 0;
    for (const source of [createShowcaseDemoModel("import-keeps-subclass-showcase"), room.head]) {
      const { after, of } = roundTrip(source);
      for (const el of Object.values(source.elements)) {
        const cls = classOf(source, el);
        if (!cls || !SUBCLASSES.includes(cls)) continue;
        seen.set(cls, (seen.get(cls) ?? 0) + 1);
        const got = of(el.id);
        if (!got) {
          left.push(el.id);
          continue;
        }
        expect([el.id, classOf(after, got)]).toEqual([el.id, cls]);
        if (cls === "struct.column_steel" && el.kind === "column" && !el.sectionOutline) {
          const tube = parseHssDesignation(String(elementTypeValue(source.elements, el, "struct.section")));
          if (tube?.shape === "HSS_RECT") {
            const box = elementsAabb(after, [got.id]);
            if (!box || got.kind !== "column") throw new Error("Missing hollow column");
            expect(elementTypeValue(after.elements, got, "struct.section")).toBe(tube.designation);
            const angle = ((got.placement?.kind === "point" ? got.placement.rotationDeg : 0) ?? 0) * Math.PI / 180;
            const cos = Math.abs(Math.cos(angle));
            const sin = Math.abs(Math.sin(angle));
            expect(box.max.x - box.min.x).toBeCloseTo((tube.bf * cos + tube.d * sin) * 25.4, 2);
            expect(box.max.y - box.min.y).toBeCloseTo((tube.bf * sin + tube.d * cos) * 25.4, 2);
            sized += 1;
            continue;
          }
        }
        if (cls === "struct.column_steel" && el.kind === "column" && el.sectionOutline) {
          // S-506's columns with their own section (#923) come back with it: the same outline, the same box.
          expect(got.kind === "column" ? got.sectionOutline?.length : null).toBe(el.sectionOutline.length);
          expect(got.kind === "column" ? got.size : null).toEqual(el.size);
          sized += 1;
          continue;
        }
        if (cls === "struct.column_steel") {
          // S-533's columns carry their own dimensions beside a section name the catalogue lacks.
          const section = steelSectionNamed(String(elementTypeValue(source.elements, el, "struct.section")), elementTypeValue(source.elements, el, "struct.section_definition"));
          const box = elementsAabb(after, [got.id]);
          const turn = got.kind === "column" && got.placement?.kind === "point" ? (got.placement.rotationDeg ?? 0) : 0;
          expect(section).not.toBeNull();
          expect(box).not.toBeNull();
          if (!section || !box || turn % 90 !== 0) continue;
          const plan = [box.max.x - box.min.x, box.max.y - box.min.y].sort((a, b) => a - b);
          const want = [to(section.flangeWidth, "mm"), to(section.depth, "mm")].sort((a, b) => a - b);
          expect(plan[0]).toBeCloseTo(want[0] ?? 0, 0);
          expect(plan[1]).toBeCloseTo(want[1] ?? 0, 0);
          sized += 1;
        }
        if (cls === "struct.footing_pad") {
          const box = elementsAabb(after, [got.id]);
          expect(box).not.toBeNull();
          if (box) expect(box.max.z - box.min.z).toBeGreaterThan(0);
        }
      }
    }
    // Every subclass is in one model or the other.
    expect([...seen.keys()].sort()).toEqual([...SUBCLASSES].sort());
    // Every one comes back, the showcase's level 2 floor deck too, with its stairwell as a hole (#867).
    expect(left).toEqual([]);
    expect(sized).toBe(seen.get("struct.column_steel"));
  }, 180_000);
});

/**
 * A subclass can share its parent's IFC home with a predefined type other tools write for any of them: a steel
 * column is IfcColumn COLUMN, a floor deck IfcSlab FLOOR, a roof deck IfcSlab ROOF, a pad footing IfcFooting
 * PAD_FOOTING. The plan writes the subclass only when the file says the product is one: the class the export names
 * on it, or a value only that class has (a steel column's section). A file from another tool says neither, so a
 * concrete column, a floor or roof slab, and a footing come in as the class recognition gives them.
 */
describe("an imported element takes a subclass only when the file says it is one (#291 review)", () => {
  /** A concrete column, a plain slab and a plain footing, and a steel column with its section. */
  function plain(): ModelState {
    const m = twoLevels("import-keeps-subclass-plain");
    withUpgradePolicy(
      () => true,
      () => {
        m.ok({ type: "create_element", elementId: "col-concrete", levelId: "L1", kind: "column", material: "concrete", placement: { kind: "point", position: { x: 0, y: 0 } }, size: { widthMm: 400, depthMm: 400 } });
        m.ok({ type: "create_element", elementId: "col-steel", levelId: "L1", kind: "column", classId: "struct.column_steel", material: "steel", placement: { kind: "point", position: { x: 4000, y: 0 } }, size: { widthMm: 254, depthMm: 254 }, values: { "struct.section": "W10x33" } });
        // Model the plain block explicitly so the foreign file has a body to classify.
        m.ok({ type: "create_element", elementId: "ftg-plain", levelId: "L1", kind: "component", category: "footing", placement: { kind: "point", position: { x: 0, y: 3000 } }, size: { widthMm: 1500, depthMm: 1500 }, values: { "struct.footing_thickness_mm": 450 } });
        m.ok({ type: "create_element", elementId: "slab-plain", levelId: "L2", kind: "slab", placement: { kind: "area", outline: [{ x: 0, y: 0 }, { x: 3000, y: 0 }, { x: 3000, y: 3000 }, { x: 0, y: 3000 }] }, size: { thicknessMm: 200 } });
      },
    );
    return m.head;
  }

  /** The file as another tool would write it: no class named on any product, and the predefined type such a tool gives each entity. */
  const otherTool = (slabType: string) => (s: ImportSource): ImportSource => ({
    ...s,
    products: s.products.map(({ statedClassId: _drop, ...p }) => ({ ...p, predefinedType: p.entity === "IfcColumn" ? "COLUMN" : p.entity === "IfcSlab" ? slabType : p.entity === "IfcFooting" ? "PAD_FOOTING" : p.predefinedType })),
  });

  /** Plans the edited file and lands it; each original's landed record, and the plan. */
  function landed(model: ModelState, edit: (source: ImportSource) => ImportSource) {
    const out = exportIfc({ model, project: PROJECT, timeStamp: "2026-12-02T00:00:00" });
    const plan = planIfcImport(edit(readIfcSource(out.text, READ)), { model: emptyModel(), referenceId: "ref", sourceKey: "rt" });
    const after = withUpgradePolicy(() => true, () => landImport(emptyModel(), plan.records)).model;
    const byGuid = new Map<string, BimElement>();
    for (const r of Object.values(after.elements)) if ("provenance" in r && r.provenance?.ifcGlobalId) byGuid.set(r.provenance.ifcGlobalId, r);
    return { plan, after, of: (id: string) => byGuid.get(out.report.globalIds[id] ?? "") };
  }

  const model = plain();

  it("names the class in a MutinyBIM_Element set only on an element that names one", () => {
    const { text } = exportIfc({ model, project: PROJECT, timeStamp: "2026-12-02T00:00:00" });
    expect(text.match(/IFCPROPERTYSINGLEVALUE\('Class',\$,IFCLABEL\('[^']*'\),\$\)/g)).toEqual(["IFCPROPERTYSINGLEVALUE('Class',$,IFCLABEL('struct.column_steel'),$)"]);
  });

  it("lands a concrete IfcColumn COLUMN from another tool as a plain column with its rectangular body, and counts it as one", () => {
    const { plan, after, of } = landed(model, otherTool("FLOOR"));
    const got = of("col-concrete");
    expect(got ? classOf(after, got) : null).toBe("struct.column");
    const box = got ? elementsAabb(after, [got.id]) : null;
    expect(box ? [Math.round(box.max.x - box.min.x), Math.round(box.max.y - box.min.y)] : null).toEqual([400, 400]);
    expect(plan.report.classes.find((c) => c.classId === "struct.column")?.converted).toBe(1);
    expect(plan.report.classes.find((c) => c.classId === "struct.column_steel")?.converted).toBe(1);
  });

  it("keeps a steel column whose file names no class but carries its section", () => {
    const { after, of } = landed(model, otherTool("FLOOR"));
    const got = of("col-steel");
    expect(got ? classOf(after, got) : null).toBe("struct.column_steel");
  });

  it.each(["FLOOR", "ROOF"])("lands a plain IfcSlab %s from another tool as a slab, not a deck", (slabType) => {
    const { after, of } = landed(model, otherTool(slabType));
    const got = of("slab-plain");
    expect(got ? classOf(after, got) : null).toBe("arch.slab");
  });

  it("lands a plain IfcFooting PAD_FOOTING from another tool as a footing", () => {
    const { after, of } = landed(model, otherTool("FLOOR"));
    const got = of("ftg-plain");
    expect(got ? classOf(after, got) : null).toBe("struct.footing");
  });

  /**
   * A steel beam is IfcBeam BEAM, which other tools write for every beam. The beam rule wrote the steel class on
   * every one, so a concrete beam took a steel body from a section it doesn't name, failed the depth check and stayed
   * on the linked model instead of landing as a plain beam.
   */
  describe("beams", () => {
    /** On Level 2: a beam with no class (the kernel's own rectangular body) and a steel beam with its section. */
    function framing(): ModelState {
      const m = twoLevels("import-keeps-subclass-beams");
      withUpgradePolicy(
        () => true,
        () => {
          m.ok({ type: "create_element", elementId: "beam-concrete", levelId: "L2", kind: "beam", label: "Concrete beam", placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 6000, y: 0 } } });
          m.ok({ type: "create_element", elementId: "beam-steel", levelId: "L2", kind: "beam", classId: "struct.beam_steel", values: { "struct.section": "W16x26" }, label: "W16x26", placement: { kind: "line", start: { x: 0, y: 3000 }, end: { x: 6000, y: 3000 } } });
        },
      );
      return m.head;
    }
    const beams = framing();
    /** Another tool's file: no class named, and BEAM on every IfcBeam (what such a tool writes for any beam). */
    const otherToolBeams = (s: ImportSource): ImportSource => ({
      ...s,
      products: s.products.map(({ statedClassId: _drop, ...p }) => ({ ...p, predefinedType: p.entity === "IfcBeam" ? "BEAM" : p.predefinedType })),
    });
    /** Each beam's body as drawn, across and up: [width, depth] in mm. */
    const body = (m: ModelState, id: string) => {
      const box = elementsAabb(m, [id]);
      return box ? [Math.round(box.max.y - box.min.y), Math.round(box.max.z - box.min.z)] : null;
    };

    it("lands a concrete IfcBeam BEAM from another tool as a plain beam with its rectangular body, and counts it as one", () => {
      const { plan, after, of } = landed(beams, otherToolBeams);
      const got = of("beam-concrete");
      expect(got ? classOf(after, got) : null).toBe("struct.beam");
      expect(got ? body(after, got.id) : null).toEqual(body(beams, "beam-concrete"));
      expect(plan.report.classes.find((c) => c.classId === "struct.beam")?.converted).toBe(1);
      expect(plan.report.classes.find((c) => c.classId === "struct.beam_steel")?.converted).toBe(1);
    });

    it("keeps a steel beam whose file names no class but carries its section, with its section's body", () => {
      const { after, of } = landed(beams, otherToolBeams);
      const got = of("beam-steel");
      expect(got ? classOf(after, got) : null).toBe("struct.beam_steel");
      expect(got ? body(after, got.id) : null).toEqual(body(beams, "beam-steel"));
    });

    it("keeps a steel beam the file names as one, with its section's body", () => {
      const { after, of } = landed(beams, (s) => s);
      const got = of("beam-steel");
      expect(got ? classOf(after, got) : null).toBe("struct.beam_steel");
      expect(got ? body(after, got.id) : null).toEqual(body(beams, "beam-steel"));
    });

    it("re-exports a steel beam by its stated section, not the measured dimensions", () => {
      const { after, of } = landed(beams, (s) => s);
      const got = of("beam-steel");
      expect(got?.kind === "beam" ? got.sectionName : null).toBe("W16x26");
      const second = exportIfc({ model: after, project: PROJECT, timeStamp: "2026-12-01T00:00:00" });
      const product = readIfcSource(second.text, READ).products.find((p) => p.sourceId === second.report.globalIds[got!.id]);
      expect(product).toMatchObject({ entity: "IfcBeam", name: "W16x26", sectionName: "W16x26" });
    });

    it.each(["type name", "object type"])("recognizes a catalogue section in the IFC %s without MutinyBIM property sets", (home) => {
      const file = IfcText.start();
      file.storey("Level 1", 0);
      const section = sectionById("W12x26")!;
      const depth = to(section.depth, "mm");
      const profile = file.rect(to(section.flangeWidth, "mm"), depth);
      const solid = file.extrude(profile, 6000, file.axis3([0, 0, 0], [1, 0, 0], [0, 1, 0]));
      const member = file.product("Level 1", "IFCBEAM", "Beam B-1", [0, 0, 3000], file.body([solid]), ".BEAM.",
        home === "object type" ? { objectType: "W12x26" } : {});
      if (home === "type name") file.type("IFCBEAMTYPE", "W12x26", [member], "BEAM");
      const plan = importIfc(file.text(), { model: emptyModel(), referenceId: "ref", sourceKey: "outside", ...READ });
      const after = withUpgradePolicy(() => true, () => landImport(emptyModel(), plan.records)).model;
      const got = Object.values(after.elements).find((r) => r.kind === "beam");
      expect(got).toMatchObject({ classId: "struct.beam_steel", sectionName: "W12x26" });
      const box = elementsAabb(after, [got!.id])!;
      expect(box.max.z - box.min.z).toBeCloseTo(depth, 1);
    });
  });
});
