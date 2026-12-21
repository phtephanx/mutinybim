/**
 * @jest-environment node
 *
 * A ceiling imported from IFC keeps the file's thickness (`Ceiling.thicknessMm`), with its underside at the
 * file's height. Before, every ceiling was drawn and exported 20 mm thick whatever the file said, so its top was
 * off by the file's thickness less 20 mm. Boards that round to zero thickness or exceed 2 m stay linked with the reason.
 *
 * Fails on main: no thickness is stored, and IFC export writes every ceiling 20 mm thick.
 */
import { DEFAULT_SETTINGS, asRevision, ceilingThicknessMm, landImport, type BimElement, type Ceiling, type ModelState } from "@permitzip/bim-kernel";
import { exportIfc, importIfc } from "../src";
import { Log } from "../../bim-kernel/__tests__/a13a-fixtures";
import { IfcText, hostModel } from "./i9-fixtures";

const ROOM = [[0, 0], [4000, 0], [4000, 3000], [0, 3000]] as const;

function ceilings(text: string, model: ModelState = hostModel()) {
  const plan = importIfc(text, { model, referenceId: "ref", sourceKey: "v1", sourceId: "v1", label: "Ceilings", disciplines: ["architecture"] });
  const all = plan.records.filter((r): r is Ceiling => r.kind === "ceiling");
  const line = plan.report.classes.find((c) => c.classId === "arch.ceiling");
  return { plan, all, line };
}

/** A flat ceiling board `thick` thick whose underside is `underside` above its storey. */
function board(t: IfcText, storey: string, name: string, underside: number, thick: number, at: readonly [number, number, number] = [0, 0, 0], profile?: number): void {
  t.product(storey, "IFCCOVERING", name, at, t.body([t.extrude(profile ?? t.polygon(ROOM), thick, t.axis3([0, 0, underside]))]), ".CEILING.");
}

describe("an imported ceiling keeps the file's thickness, its underside where the file puts it", () => {
  it("stores the board's thickness and the underside's height", () => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    board(t, "Level 1", "Tile", 2700, 52);
    board(t, "Level 1", "Tile and grid", 2700, 57, [5000, 0, 0]);
    const { all } = ceilings(t.text());
    expect(all.map((c) => [c.heightMm, c.thicknessMm])).toEqual([[2700, 52], [2700, 57]]);
    expect(ceilingThicknessMm(all[0]!)).toBe(52);
  });

  it("measures from the ceiling's own storey on an upper floor, and far from the origin", () => {
    const t = IfcText.start();
    t.storey("Level 2", 3657.6);
    board(t, "Level 2", "Far", 2743.2, 52, [20_000_000, -35_000_000, 0]);
    const { all } = ceilings(t.text(), hostModel([{ id: "L2", name: "Level 2", elevationMm: 3657.6 }]));
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ heightMm: 2743.2, thicknessMm: 52 });
  });

  it("reads a file in feet", () => {
    const t = IfcText.start("ft");
    t.storey("Level 1", 0);
    // 9 ft up, 1/6 ft (2 in) thick.
    board(t, "Level 1", "Feet", 9, 1 / 6, [0, 0, 0], t.polygon([[0, 0], [12, 0], [12, 10], [0, 10]]));
    const [c] = ceilings(t.text()).all;
    expect(c?.heightMm).toBeCloseTo(2743.2, 1);
    expect(c?.thicknessMm).toBeCloseTo(50.8, 1);
  });

  it("keeps a board extruded downwards standing on its underside", () => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    t.product("Level 1", "IFCCOVERING", "Hung", [0, 0, 0], t.body([t.extrude(t.polygon(ROOM), 52, t.axis3([0, 0, 2752]), [0, 0, -1])]), ".CEILING.");
    const [c] = ceilings(t.text()).all;
    expect(c).toMatchObject({ heightMm: 2700, thicknessMm: 52 });
  });

  it.each([65, 1000])("keeps a %i mm square hole with its thickness", (size) => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    const line = (points: readonly (readonly [number, number])[]) => t.add("IFCPOLYLINE", `(${[...points, points[0] ?? [0, 0]].map(([x, y]) => `#${t.pt(x, y)}`).join(",")})`);
    const holed = t.add("IFCARBITRARYPROFILEDEFWITHVOIDS", `.AREA.,$,#${line(ROOM)},(#${line([[1000, 1000], [1000 + size, 1000], [1000 + size, 1000 + size], [1000, 1000 + size]])})`);
    board(t, "Level 1", "Atrium", 2700, 40, [0, 0, 0], holed);
    const [c] = ceilings(t.text()).all;
    expect(c?.holes).toHaveLength(1);
    expect(c).toMatchObject({ heightMm: 2700, thicknessMm: 40 });
  });

  it("keeps a very thin board's thickness, to a tenth of a millimetre", () => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    board(t, "Level 1", "Foil", 2700, 0.5);
    board(t, "Level 1", "Thick", 2700, 2000, [5000, 0, 0]);
    expect(ceilings(t.text()).all.map((c) => c.thicknessMm)).toEqual([0.5, 2000]);
  });

  it("keeps a layer that rounds to zero linked instead of inflating it to 20 mm", () => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    board(t, "Level 1", "Face", 2700, 0.03);
    const { all, line } = ceilings(t.text());
    expect(all).toEqual([]);
    expect(line?.linked).toEqual([{ reason: "its thickness rounds to zero at the model's precision", count: 1 }]);
  });

  it("preserves a half-step at the lower limit after subtracting the underside", () => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    board(t, "Level 1", "Foil", 2700, 0.05);
    expect(ceilings(t.text()).all.map((c) => c.thicknessMm)).toEqual([0.1]);
  });

  it.each([2000.01, 2500])("leaves a %s mm ceiling above the limit linked before rounding", (thickness) => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    board(t, "Level 1", "Block", 2700, thickness);
    const { all, line } = ceilings(t.text());
    expect(all).toEqual([]);
    expect(line?.linked).toEqual([{ reason: "it is thicker than a ceiling may be (over 2 m)", count: 1 }]);
  });

  it("still leaves a sloped ceiling linked, as before", () => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    t.product("Level 1", "IFCCOVERING", "Sloped", [0, 0, 0], t.body([t.extrude(t.polygon(ROOM), 52, t.axis3([0, 0, 2700], [0, Math.sin(0.2), Math.cos(0.2)]))]), ".CEILING.");
    const { all, line } = ceilings(t.text());
    expect(all).toEqual([]);
    expect(line?.linked.map((l) => l.reason).join("|")).toMatch(/isn't flat/);
  });
});

describe("ceiling thickness through an IFC round trip", () => {
  const PROJECT = { id: "6b2e9c41-7a3d-4f58-9e10-2c4d8b7a5f13", name: "Synthetic ceiling thickness" };
  const emptyModel = (): ModelState => ({ modelId: "readback", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS });

  function drawn(): ModelState {
    const m = new Log({ modelId: "ceiling-thickness-rt", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS });
    m.ok({ type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
    m.ok({ type: "create_level", levelId: "L2", name: "Level 2", elevationMm: 4000 });
    const at = (x: number) => [{ x, y: 0 }, { x: x + 4000, y: 0 }, { x: x + 4000, y: 3000 }, { x, y: 3000 }];
    m.ok({
      type: "create_ceiling",
      ceilings: [
        { ceilingId: "tile", levelId: "L1", outline: at(0), heightMm: 2700, thicknessMm: 52 },
        { ceilingId: "upstairs", levelId: "L2", outline: at(5000), heightMm: 2600, thicknessMm: 31.8, holes: [[{ x: 6000, y: 1000 }, { x: 7000, y: 1000 }, { x: 7000, y: 2000 }, { x: 6000, y: 2000 }]] },
        { ceilingId: "open", levelId: "L1", outline: at(15_000), heightMm: 3000, form: "open_to_structure" },
        { ceilingId: "old", levelId: "L1", outline: at(10_000), heightMm: 2400 },
      ],
    });
    return m.head;
  }

  function back(model: ModelState) {
    const out = exportIfc({ model, project: PROJECT, timeStamp: "2026-12-01T00:00:00" });
    const plan = importIfc(out.text, { model: emptyModel(), referenceId: "ref", sourceKey: "rt", sourceId: "rt", label: "Round trip", disciplines: ["architecture"] });
    const after = landImport(emptyModel(), plan.records).model;
    const byGuid = new Map<string, BimElement>();
    for (const r of Object.values(after.elements)) if ("provenance" in r && r.provenance?.ifcGlobalId) byGuid.set(r.provenance.ifcGlobalId, r);
    return (id: string): Ceiling => {
      const el = byGuid.get(out.report.globalIds[id] ?? "");
      if (el?.kind !== "ceiling") throw new Error(`${id} did not come back as a ceiling`);
      return el;
    };
  }

  const model = drawn();

  it.each([
    ["tile", 2700, 52],
    ["upstairs", 2600, 31.8],
    // No thickness of its own: written as the 20 mm board it is drawn as, and read back as that board.
    ["old", 2400, 20],
  ])("brings %s back with its underside at %d mm and %d mm thick", (id, height, thick) => {
    const c = back(model)(id);
    expect(c.heightMm).toBeCloseTo(height, 1);
    expect(ceilingThicknessMm(c)).toBeCloseTo(thick, 1);
  });

  it("writes only the three physical coverings and no product for exposed structure", () => {
    const out = exportIfc({ model, project: PROJECT, timeStamp: "2026-12-01T00:00:00" });
    expect(out.text.match(/IFCCOVERING\(/g)).toHaveLength(3);
    expect(out.report.globalIds.open).toBeUndefined();
  });

  it("keeps the holes of a thick ceiling", () => {
    expect(back(model)("upstairs").holes).toHaveLength(1);
  });
});
