/**
 * @jest-environment node
 *
 * Showcase sheet M-215: two wings' roof equipment drawn on the Roof. Wing B's
 * roof was lowered to Level 2 and its equipment moved down with
 * `set_part_level`: the exhaust fan onto the new cap slab, the heat pump on its
 * stand with the refrigerant line set it feeds, and the exhaust fan whose riser
 * from a Level 1 ceiling grille shrank to follow. Wing A is the control, as
 * drawn.
 */
import { createShowcaseDemoModel, showcaseInUnits } from "@permitzip/bim-first-party/seed";
import { buildSheetSceneFor, executeCommand, hostState, levelElevationOf, sceneToSvg, sheetProof, validateModel, withUpgradePolicy, type BimElement, type PartInstance, type RunSegment, type ServiceLink } from "@permitzip/bim-kernel";
import { PART_LEVEL_ELEVATION, PART_LEVEL_FAN_STAND_MM, PART_LEVEL_SCHEDULE, PART_LEVEL_SHEET, PART_LEVEL_STAND_MM, PART_LEVEL_WINGS, partLevelId } from "../src/seed/showcase-part-level";

describe("Showcase M-215: move roof equipment to a lowered roof (set_part_level)", () => {
  const m = createShowcaseDemoModel();
  const get = <T extends BimElement>(id: string): T => {
    const el = m.elements[id];
    if (!el) throw new Error(`missing ${id}`);
    return el as T;
  };
  const a = (s: string) => partLevelId(PART_LEVEL_WINGS.asDrawn, s);
  const b = (s: string) => partLevelId(PART_LEVEL_WINGS.lowered, s);
  const drop = levelElevationOf(m.elements, "ROOF") - levelElevationOf(m.elements, "L2");

  it("wing A stays on the Roof; wing B's units are on Level 2 at the same height above it, with their ids, marks, types and turns", () => {
    expect(drop).toBeCloseTo(10 * 304.8, 3);
    for (const s of ["ef-1", "hp-1", "ef-2"]) {
      const pa = get<PartInstance>(a(s));
      const pb = get<PartInstance>(b(s));
      expect(pa.levelId).toBe("ROOF");
      expect(pb).toMatchObject({ levelId: "L2", typeId: pa.typeId, offsetMm: pa.offsetMm, rotationDeg: pa.rotationDeg, mark: pa.mark.replace(/^A-/, "B-") });
      expect(pb.partition?.level).toBe("Level 2");
    }
    expect(get<PartInstance>(b("hp-1")).offsetMm).toBe(PART_LEVEL_STAND_MM);
  });

  it("B's EF-1 stands on the new roof's cap slab; its old cap slab is gone", () => {
    const fan = get<PartInstance>(b("ef-1"));
    expect(fan.host).toEqual({ kind: "slab", elementId: b("cap-l2") });
    expect(hostState(m, fan).status).toBe("seated");
    expect(hostState(m, get<PartInstance>(a("ef-1"))).status).toBe("seated");
    expect(m.elements[b("cap-roof")]).toBeUndefined();
  });

  it("B's HP-1 still feeds AH-1 through its line set", () => {
    expect(get<PartInstance>(b("hp-1")).feeds).toEqual([b("ls-1")]);
    expect(get<ServiceLink>(b("ls-1"))).toMatchObject({ source: { elementId: b("hp-1") }, members: [expect.objectContaining({ elementId: b("ah-1") })] });
  });

  it("B's riser, split where it passes Level 2, is 10 ft shorter in its top piece and still joined to EF-2 and the grille", () => {
    const pieces = (w: (s: string) => string) => Object.values(m.elements).filter((el): el is RunSegment => el.kind === "run_segment" && el.id.startsWith(w("ex-riser"))).sort((p, q) => p.id.localeCompare(q.id));
    const [a1, a2] = pieces(a);
    const [b1, b2] = pieces(b);
    expect(pieces(b)).toHaveLength(2);
    expect(b1!.levelId).toBe(a1!.levelId);
    expect([b1!.start.z, b1!.end.z]).toEqual([a1!.start.z, a1!.end.z]);
    expect(b2!.start.z).toBeCloseTo(a2!.start.z, 3);
    expect(b2!.end.z).toBeCloseTo(a2!.end.z - drop, 3);
    expect(b2!.end.z - b2!.start.z).toBeCloseTo(PART_LEVEL_FAN_STAND_MM, 3);
    expect(b1!.links.start).toEqual({ elementId: b("eg-1"), port: "neck" });
    expect(b2!.links.end).toEqual({ elementId: b("ef-2"), port: "inlet" });
    expect(get<PartInstance>(b("ef-2")).links).toEqual({ inlet: { elementId: b2!.id, port: "end" } });
  });

  it("wing A's EF-1, moved without naming the slab at the new level, is refused in words: it would be buried in its old cap slab", () => {
    const r = withUpgradePolicy(() => true, () => executeCommand(m, { type: "set_part_level", ids: [a("ef-1")], levelId: "L2" }));
    expect(r.ok ? "" : r.error.message).toMatch(/^A-EF-1 stands on slab m215-a-cap-roof .*it would be 10'-0" below the top of slab m215-a-cap-roof/);
  });

  it("adds no error to the model", () => {
    const ids = new Set(Object.keys(m.elements).filter((id) => id.startsWith("m215-")));
    expect(ids.size).toBeGreaterThanOrEqual(18);
    expect(validateModel(m).filter((i) => i.elementIds.some((id) => ids.has(id)))).toEqual([]);
  });

  it("keeps both the elevation and its notes in the drawing units", () => {
    for (const model of [m, showcaseInUnits(m, "metric")]) {
      expect(sheetProof(model, PART_LEVEL_SHEET, { projectName: "Showcase" }).counts.unit_leak).toBe(0);
    }
  });

  it("M-215 prints the elevation and the schedule with each unit's level, and the wings stay off the building sheets", () => {
    expect(m.elements[PART_LEVEL_SHEET]).toMatchObject({ kind: "sheet", number: "M-215" });
    for (const view of [PART_LEVEL_ELEVATION, PART_LEVEL_SCHEDULE]) {
      expect(Object.values(m.elements).some((el) => el.kind === "viewport" && (el as { sheetId?: string }).sheetId === PART_LEVEL_SHEET && (el as { viewId?: string }).viewId === view)).toBe(true);
    }
    const print = (id: string) => sceneToSvg(buildSheetSceneFor(m, id, { projectName: "Showcase" })).replace(/\u00a0/g, " ");
    const sheet = print(PART_LEVEL_SHEET);
    expect(sheet).toContain("MOVE EQUIPMENT TO ANOTHER LEVEL");
    expect(sheet).toContain("ROOF EQUIPMENT BY LEVEL");
    for (const mark of ["A-EF-1", "A-HP-1", "B-EF-1", "B-HP-1", "B-EF-2"]) expect(sheet).toContain(mark);
    expect(sheet).toContain("Level 2");
    // The demo's grilles and equipment stay out of the building schedules and schematics.
    const plan = print("sheet-m101");
    expect(plan).toContain(">EF-1<");
    expect(plan).not.toContain("M-215 demo");
    const schematic = print("sheet-m202");
    for (const wing of ["A", "B"]) {
      for (const unit of ["EF-1", "EF-2", "HP-1", "AH-1", "EG-1"]) {
        const mark = `>${wing}-${unit}<`;
        expect(plan).not.toContain(mark);
        expect(schematic).not.toContain(mark);
      }
    }
  });
});
