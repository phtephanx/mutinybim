/**
 * @jest-environment node
 *
 * An imported column or footing keeps its height, its turn and its height
 * above its level (#286, "also seen"). The column rule wrote only a plan
 * position and size, and the component rule the same with no turn, so a
 * column came back at its level's default height and unturned, and a pad
 * footing at its level's floor instead of below it. Both rules now read the
 * file's own placement: a column's height is its body's, its base and turn
 * are the file's; a component's height above its level and turn are the
 * file's, and its size is along its own axes.
 */
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { DEFAULT_SETTINGS, asRevision, elementTypeValue, elementsAabb, elementsOfKind, landImport, planIfcImport, withUpgradePolicy, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { exportIfc, importIfc, readIfcSource } from "../src";
import { IfcText } from "./i9-fixtures";

const PROJECT = { id: "6b1d0c2e-3f4a-4b5c-8d9e-0a1b2c3d4e5f", name: "Synthetic placements" };
const READ = { sourceId: "rt", label: "Round trip", disciplines: ["architecture", "structure", "mechanical", "plumbing", "electrical", "civil", "fire"] } as const;
const emptyModel = (): ModelState => ({ modelId: "readback", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS });

/** A plain column turned a quarter and lifted, a steel column turned a quarter, and a pad footing turned and set below its level. */
function synthetic(): ModelState {
  const m = twoLevels("import-column-footing-placement");
  withUpgradePolicy(
    () => true,
    () => {
      m.ok({ type: "create_element", elementId: "col-turned", levelId: "L1", kind: "column", placement: { kind: "point", position: { x: 4000, y: 0 }, rotationDeg: 90 }, baseOffsetMm: 300, size: { widthMm: 300, depthMm: 500, heightMm: 3000 } });
      m.ok({ type: "create_element", elementId: "col-steel", levelId: "L1", kind: "column", classId: "struct.column_steel", material: "steel", placement: { kind: "point", position: { x: 0, y: 0 }, rotationDeg: 90 }, size: { widthMm: 254, depthMm: 254 }, topLevelId: "L2", topOffsetMm: -125, values: { "struct.section": "W10x33", mark: "C-1" } });
      m.ok({ type: "create_element_type", typeId: "ftg-type", name: "Deep footing", forKinds: ["component"], classId: "struct.footing_pad", values: { "struct.footing_thickness_mm": 600, "material.id": "architecture.concrete_slab" } });
      m.ok({ type: "create_element", elementId: "ftg-pad", levelId: "L1", kind: "component", category: "footing", classId: "struct.footing_pad", typeId: "ftg-type", placement: { kind: "point", position: { x: 8000, y: 2000 }, rotationDeg: 30 }, baseOffsetMm: -203, size: { widthMm: 1500, depthMm: 1000 }, values: { mark: "F-1" } });
      m.ok({ type: "create_element", elementId: "beam", levelId: "L2", kind: "beam", classId: "struct.beam_steel", placement: { kind: "line", start: { x: 0, y: 3000 }, end: { x: 6000, y: 3000 } }, values: { "struct.section": "W16X26", "material.id": "architecture.charcoal_metal", mark: "B-1" } });
    },
  );
  return m.head;
}

/** Exports the model, imports the file and lands it; each original's landed record, by the original's id. */
function roundTrip(model: ModelState) {
  const out = exportIfc({ model, project: PROJECT, timeStamp: "2026-12-02T00:00:00" });
  const back = importIfc(out.text, { model: emptyModel(), referenceId: "ref", sourceKey: "rt", ...READ });
  const after = withUpgradePolicy(() => true, () => landImport(emptyModel(), back.records)).model;
  const byGuid = new Map<string, BimElement>();
  for (const r of Object.values(after.elements)) if ("provenance" in r && r.provenance?.ifcGlobalId) byGuid.set(r.provenance.ifcGlobalId, r);
  return { after, of: (id: string) => byGuid.get(out.report.globalIds[id] ?? "") };
}

const pointOf = (el: BimElement | undefined) => (el && (el.kind === "column" || el.kind === "component") && el.placement?.kind === "point" ? el.placement : null);

/** The box the model draws an element in, to the millimetre. */
function drawn(model: ModelState, id: string) {
  const box = elementsAabb(model, [id]);
  if (!box) return null;
  const r = (n: number) => Math.round(n);
  return [r(box.min.x), r(box.min.y), r(box.min.z), r(box.max.x), r(box.max.y), r(box.max.z)];
}

describe("an imported column or footing keeps its height, turn and height above its level (#286)", () => {
  const model = synthetic();

  it("plans a column with its body's height, its base above its level and its turn, its size along its own axes", () => {
    const out = exportIfc({ model, project: PROJECT, timeStamp: "2026-12-02T00:00:00" });
    const plan = planIfcImport(readIfcSource(out.text, READ), { model: emptyModel(), referenceId: "ref", sourceKey: "rt" });
    const got = plan.records.find((r) => r.kind === "column" && r.provenance?.ifcGlobalId === out.report.globalIds["col-turned"]);
    expect(got?.kind === "column" ? { height: got.height, size: got.size } : null).toEqual({ height: 3000, size: { x: 300, y: 500 } });
    expect(pointOf(got)).toMatchObject({ offsetMm: 300, rotationDeg: 90 });
  });

  it("lands each column and footing with its original's height, turn and offset, drawn where its original is", () => {
    const { after, of } = roundTrip(model);
    for (const id of ["col-turned", "col-steel", "ftg-pad"]) {
      const want = pointOf(model.elements[id]);
      const got = pointOf(of(id));
      expect([id, got?.offsetMm, got?.rotationDeg]).toEqual([id, want?.offsetMm, want?.rotationDeg]);
      const landed = of(id);
      expect([id, landed ? drawn(after, landed.id) : null]).toEqual([id, drawn(model, id)]);
    }
    const ftg = of("ftg-pad");
    expect(ftg?.kind === "component" ? { rotationDeg: ftg.rotationDeg, size: ftg.size } : null).toEqual({ rotationDeg: 30, size: { x: 1500, y: 1000 } });
  });

  it("keeps the fractional elevations of a pad, a raised column base and its level-tied top", () => {
    const m = twoLevels("fractional-steel-seat");
    withUpgradePolicy(() => true, () => {
      const placement = { kind: "point", position: { x: 0, y: 0 } } as const;
      m.ok({ type: "create_element", elementId: "steel", levelId: "L1", kind: "column", classId: "struct.column_steel", material: "steel", placement, size: { widthMm: 254, depthMm: 254 }, baseOffsetMm: 5.125, topLevelId: "L2", topOffsetMm: -125.375, values: { "struct.section": "W10x33" } });
      m.ok({ type: "create_element", elementId: "pad", levelId: "L1", kind: "component", category: "footing", classId: "struct.footing_pad", placement, baseOffsetMm: -60.325, size: { widthMm: 1500, depthMm: 1000 }, values: { "struct.footing_thickness_mm": 600 } });
    });
    const { of } = roundTrip(m.head);
    expect(pointOf(of("steel"))).toMatchObject({ offsetMm: 5.125, topOffsetMm: -125.375 });
    expect(pointOf(of("pad"))).toMatchObject({ offsetMm: -60.325 });
  });

  it("uses a column's section axes when the profile and product placement turn in opposite directions", () => {
    const file = IfcText.start();
    file.storey("Level 1", 0);
    const profile = file.rect(300, 500, [0, 0], [1, -1]);
    file.product("Level 1", "IFCCOLUMN", "Outside column", [0, 0, 0],
      file.body([file.extrude(profile, 3000)]), ".COLUMN.", { axis: [1, 1, 0] });
    const plan = importIfc(file.text(), { model: emptyModel(), referenceId: "ref", sourceKey: "outside", ...READ });
    const got = plan.records.find((r) => r.kind === "column");
    expect(got).toMatchObject({ size: { x: 300, y: 500 }, height: 3000, placement: { rotationDeg: 0 } });
  });

  it("anchors a footing at its top face when the IFC placement is at the bottom", () => {
    const file = IfcText.start();
    file.storey("Level 1", 0);
    file.product("Level 1", "IFCFOOTING", "Outside footing", [0, 0, -600],
      file.body([file.extrude(file.rect(1500, 1000), 600)]), ".PAD_FOOTING.");
    const plan = importIfc(file.text(), { model: emptyModel(), referenceId: "ref", sourceKey: "outside", ...READ });
    const got = plan.records.find((r) => r.kind === "component" && r.category === "footing");
    expect(pointOf(got)).toMatchObject({ offsetMm: 0 });
  });

  it("keeps the explicit column top-storey tie, footing thickness, material and mark values", () => {
    const { after, of } = roundTrip(model);
    const col = of("col-steel");
    const top = after.elements[pointOf(col)?.topLevelId ?? ""];
    expect(top).toMatchObject({ kind: "level", name: "Level 2" });
    expect(pointOf(col)?.topOffsetMm).toBe(-125);
    expect(pointOf(of("col-turned"))?.topLevelId).toBeUndefined();
    expect(col).toMatchObject({ kind: "column", material: "steel", values: { mark: "C-1" } });
    expect(of("ftg-pad")).toMatchObject({ values: { mark: "F-1", "material.id": "architecture.concrete_slab", "struct.footing_thickness_mm": 600 } });
    expect(of("beam")).toMatchObject({ values: { mark: "B-1", "material.id": "architecture.charcoal_metal" } });
    const second = exportIfc({ model: after, project: PROJECT, timeStamp: "2026-12-02T00:00:00" });
    const products = readIfcSource(second.text, READ).products;
    for (const id of ["beam", "ftg-pad"]) {
      const el = of(id)!;
      const p = products.find((p) => p.sourceId === second.report.globalIds[el.id]);
      expect(p?.material).toBeTruthy();
      expect(p?.materialId).toBe(elementTypeValue(after.elements, el, "material.id"));
    }
  });

  it("reads length properties generically for any entity and add-on property set, and caps long column materials", () => {
    const file = IfcText.start("ft");
    file.storey("Level 1", 0);
    const col = file.product("Level 1", "IFCCOLUMN", "Custom column", [0, 0, 0],
      file.body([file.extrude(file.rect(1, 1), 10)]), ".COLUMN.");
    const lengthProp = file.add("IFCPROPERTYSINGLEVALUE", "'AnchorEmbedment',$,IFCLENGTHMEASURE(2.),$");
    const plainProp = file.add("IFCPROPERTYSINGLEVALUE", "'PlainNumber',$,IFCREAL(42.),$");
    const set = file.add("IFCPROPERTYSET", `${file.guid()},$,'OutsideAddon_Props',$,(#${lengthProp},#${plainProp})`);
    file.add("IFCRELDEFINESBYPROPERTIES", `${file.guid()},$,$,$,(#${col}),#${set}`);
    const longMat = "A".repeat(120);
    const mat = file.add("IFCMATERIAL", `'${longMat}',$,$`);
    file.add("IFCRELASSOCIATESMATERIAL", `${file.guid()},$,$,$,(#${col}),#${mat}`);
    const src = readIfcSource(file.text(), READ);
    const prod = src.products.find((p) => p.entity === "IfcColumn");
    expect(prod?.lengths?.OutsideAddon_Props?.AnchorEmbedment).toBeCloseTo(0.6096, 6);
    expect(prod?.lengths?.OutsideAddon_Props?.PlainNumber).toBeUndefined();
    const plan = planIfcImport(src, { model: emptyModel(), referenceId: "ref", sourceKey: "outside" });
    const got = plan.records.find((r) => r.kind === "column");
    expect(got?.kind === "column" ? got.material : "").toBe("A".repeat(80));
  });

  it("lands every showcase column and footing at its original's height and turn, drawn where its original is", () => {
    const source = createShowcaseDemoModel("import-column-footing-placement-showcase");
    const { after, of } = roundTrip(source);
    const landedIds = new Set<string>();
    const expected = elementsOfKind(source.elements, "column", "component")
      .filter(el => el.kind === "column" || (el.category === "footing" && el.id !== "s505-stepped"))
      .map(el => el.id);
    const checked = new Set<string>();
    for (const el of Object.values(source.elements)) {
      if (el.kind !== "column" && !(el.kind === "component" && el.category === "footing")) continue;
      // A footing with a stepped bottom (S-505's FB-J1) is written as stacked solids and comes back linked, not native: documented in import-polygon-footing.test.ts.
      if (el.id === "s505-stepped") {
        expect(el.kind === "component" && el.values?.["struct.footing_steps"]).toEqual(expect.any(String));
        expect(of(el.id)).toBeUndefined();
        continue;
      }
      const got = of(el.id);
      if (!got) throw new Error(`Missing IFC placement for ${el.id}`);
      if (landedIds.has(got.id)) throw new Error(`${el.id} reused IFC placement ${got.id}`);
      landedIds.add(got.id);
      const want = pointOf(el);
      expect([el.id, pointOf(got)?.offsetMm, pointOf(got)?.rotationDeg ?? 0]).toEqual([el.id, want?.offsetMm ?? 0, want?.rotationDeg ?? 0]);
      expect([el.id, drawn(after, got.id)]).toEqual([el.id, drawn(source, el.id)]);
      // A strip's butt link names element ids, which re-import replaces: it is not written, and the trimmed body stands alone.
      if (el.kind === "component" && el.values?.["struct.footing_butts_to"] !== undefined) expect(got.kind === "component" ? got.values?.["struct.footing_butts_to"] : undefined).toBeUndefined();
      checked.add(el.id);
    }
    // 48 steel columns (24 Building A + 24 Building B) and 39 pad footings (15 Building A + 24 Building B),
    // S-501's four precast columns on their four pads (#1209), the S-601 precast bearing bay's 4 columns and 4 pad footings (#1226)
    // and its beam pocket's PC24X36 column on its pad,
    // S-505's pad, strip, turned and polygon (L) footings, and S-603's PC-6 on its pad.
    // S-506 adds two steel columns with their own section outline.
    // The two precast columns on S-507 keep their placement after re-sectioning.
    // S-508 adds nine timber posts on four pad footings (#1513).
    // Pin those original 127 IDs even when a new study adds more placements.
    const numbered = (prefix: string, count: number) => Array.from({ length: count }, (_, i) => prefix + (i + 1));
    const dataHall = numbered("dh-D", 6).flatMap(grid => ["A", "B", "C", "D"].map(letter => grid + "-D" + letter));
    const pads = "1a 1b 1c 2a 2b 2c 2s 3a 3b 3c 3s 4a 4b 4c".split(" ");
    const original = [
      ...dataHall.flatMap(id => ["col-" + id, "ftg-" + id]),
      "col-l1-1", "ftg-25b", ...pads.flatMap(id => ["col-l1-" + id, "ftg-" + id]),
      ...pads.filter(id => !id.endsWith("s") && !id.startsWith("4")).map(id => "col-l2-" + id),
      ...["col", "ftg"].flatMap(kind => ["pc-bp-" + kind + "-5", ...numbered("pc-" + kind + "-", 4), ...numbered("s501-" + kind + "-c", 4)]),
      "s505-pad", "s505-strip", "s505-turned", "s506-cross", "s506-h", "s507-col-rc1", "s507-col-rc2",
      ...numbered("s508-ftg-", 4), ...numbered("s508-post-", 9), "s603-ftg-5", "s603-pc-5",
    ];
    expect(new Set(original).size).toBe(127);
    expect(original.filter(id => !checked.has(id))).toEqual([]);
    for (const id of ["s505-lshape", "s505-butt-pad", "s505-butt-strip"]) expect(checked.has(id)).toBe(true);
    expect(checked).toEqual(new Set(expected));
    expect(landedIds.size).toBe(expected.length);
  }, 180_000);
});
