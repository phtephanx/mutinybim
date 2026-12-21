/**
 * @jest-environment node
 *
 * A part standing on a slab (`host: { kind: "slab" }`) over one of that
 * slab's holes: an exhaust fan curb-mounted over a shaft opening in a
 * concrete cap slab. The host's top was read at the insertion point only, so
 * a point over the hole read as no host at all and the check said "its host
 * slab … is gone" while the slab stood there. The footprint decides now: a
 * curb whose edge bears on the slab round the hole stands on it; a part with
 * none of the slab under it is over an opening, said so; a deleted slab is
 * still gone.
 */
import { asElementId, footprintOverOpening, hostState, partFloorMm, slabsUnder, surfacesAt, type PartInstance, type PartTypeDefinition, type Slab } from "@permitzip/bim-kernel";
import { config, engineFor, Model, ROOF_ELEVATION } from "./fixtures";

const SLAB = "cap-1";
const THICK = 200;
/** A 3.6 m x 1.8 m concrete cap with a 1.2 m square shaft opening, its centre at (900, 900). */
const OUTLINE = [{ x: 0, y: 0 }, { x: 3600, y: 0 }, { x: 3600, y: 1800 }, { x: 0, y: 1800 }];
const square = (cx: number, cy: number, side: number) => [
  { x: cx - side / 2, y: cy - side / 2 }, { x: cx + side / 2, y: cy - side / 2 }, { x: cx + side / 2, y: cy + side / 2 }, { x: cx - side / 2, y: cy + side / 2 },
];
const HOLE = square(900, 900, 1200);

/** A curb-mounted exhaust fan: a plain box `side` mm square. */
function fanType(side: number): PartTypeDefinition {
  return {
    familyName: "Exhaust fan",
    typeName: `Curb-mounted, ${side} mm`,
    category: "mechanical_equipment",
    typeParams: [{ name: "mounting", label: "Mounting", kind: "text" }],
    typeValues: { mounting: "roof" },
    instanceParams: [],
    connectors: [],
    geometry: [{ kind: "box", center: [0, 0, 300], size: [side, side, 600] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [side, side] }],
    tagFields: ["mark"],
    source: { kind: "builtin", libraryVersion: "test" },
  };
}

function capSlab(): Model {
  const m = new Model();
  const cap: Slab = {
    id: SLAB as Slab["id"], kind: "slab", version: 0, authoredRev: {}, partition: { level: "ROOF", zone: "Z1", discipline: "architecture" }, outline: OUTLINE, thickness: THICK,
    placement: { kind: "area", levelId: asElementId("lvl-roof"), outline: OUTLINE, holes: [HOLE], offsetMm: 0, vertical: "top" },
  };
  m.put(cap);
  return m;
}

/** A fan `side` mm square placed at `at`, standing on the cap (on a 300 mm curb) by its stated host. */
function placeFan(m: Model, id: string, side: number, at: { x: number; y: number }): void {
  m.ok({ type: "place_part", partId: id, typeId: `test:ef-${side}@1`, partType: fanType(side), levelId: "lvl-roof", position: at, offsetMm: 300, mark: id.toUpperCase(), host: { kind: "slab", elementId: SLAB }, curbMm: 300 });
}

const part = (m: Model, id: string) => m.head.elements[id] as PartInstance;
const floating = (m: Model) => engineFor(m.head).check({ config: config({ ruleset: "issue" }), onlyRules: ["floating-equipment", "buried-equipment"] });

describe("a part over an opening in its host slab", () => {
  it("the reported case: a ~1.0 m fan centred over the 1.2 m opening is not said to have lost its host", () => {
    const m = capSlab();
    placeFan(m, "ef-1", 1000, { x: 900, y: 900 });
    const found = floating(m);
    expect(found.map((f) => f.message).join(" ")).not.toMatch(/is gone/);
    // A 1.0 m footprint fits inside the 1.2 m opening: nothing of the slab is under it, and that is what it says.
    expect(found.map((f) => [f.rule, f.severity, f.message])).toEqual([
      ["floating-equipment", "warning", "EF-1 has nothing under it: it is over an opening in its host slab cap-1 on ROOF, with none of the slab under its footprint"],
    ]);
    expect(hostState(m.head, part(m, "ef-1"))).toMatchObject({ status: "over_opening", opening: "clear", label: "Over an opening in slab cap-1 on ROOF, with none of the slab under it" });
  });

  it("a fan whose curb bears on the slab round the opening stands on the slab: no finding", () => {
    const m = capSlab();
    placeFan(m, "ef-2", 1500, { x: 900, y: 900 });
    expect(floating(m)).toEqual([]);
    const state = hostState(m.head, part(m, "ef-2"));
    expect(state).toMatchObject({ status: "seated", opening: "spans", topMm: ROOF_ELEVATION, label: `Stands on slab cap-1 on ROOF on a 0'-11 13/16" curb, over an opening in it` });
    // Its floor (where floor-measured clearances start) and building.surfacesAt read the slab, as the host check does.
    expect(partFloorMm(m.head, part(m, "ef-2"))).toBe(ROOF_ELEVATION);
    const at = surfacesAt(m.head, { elementId: part(m, "ef-2").id });
    expect(at.ok && at.floor?.elevationMm).toBe(ROOF_ELEVATION);
  });

  it("a curb that bears with the opening running out past it gets an info note, not a warning", () => {
    const m = capSlab();
    // 1.0 m square centred 0.5 m west of the opening's centre: its insertion point is over the opening, its west edge on the slab.
    placeFan(m, "ef-3", 1000, { x: 400, y: 900 });
    expect(floating(m).map((f) => [f.severity, f.message])).toEqual([
      ["info", "EF-3 stands partly over an opening in its host slab cap-1 on ROOF: check its curb bears on the slab round it"],
    ]);
  });

  it("a small part wholly inside the opening is still flagged, worded as over an opening", () => {
    const m = capSlab();
    placeFan(m, "ef-4", 600, { x: 900, y: 900 });
    const [only, ...rest] = floating(m);
    expect(rest).toEqual([]);
    expect(only).toMatchObject({ rule: "floating-equipment", severity: "warning" });
    expect(only?.message).toMatch(/^EF-4 has nothing under it: it is over an opening in its host slab cap-1/);
    expect(only?.message).not.toMatch(/is gone/);
  });

  it("delete the slab: the host is gone, and it says so", () => {
    const m = capSlab();
    placeFan(m, "ef-2", 1500, { x: 900, y: 900 });
    m.ok({ type: "delete_elements", ids: [SLAB], policy: "refuse" });
    expect(floating(m).map((f) => f.message)).toEqual(["EF-2 has nothing under it: its host slab cap-1 (deleted) is gone"]);
    expect(hostState(m.head, part(m, "ef-2")).status).toBe("missing");
  });

  it("set_part_host seats a bearing curb on the slab and refuses one wholly over the opening, in those words", () => {
    const m = capSlab();
    m.ok({ type: "place_part", partId: "ef-5", typeId: "test:ef-1500@1", partType: fanType(1500), levelId: "lvl-roof", position: { x: 900, y: 900 }, offsetMm: 900, mark: "EF-5" });
    m.ok({ type: "set_part_host", ids: ["ef-5"], host: { kind: "slab", elementId: SLAB }, curbMm: 350 });
    expect(part(m, "ef-5").offsetMm).toBe(350);
    m.ok({ type: "place_part", partId: "ef-6", typeId: "test:ef-600@1", partType: fanType(600), levelId: "lvl-roof", position: { x: 900, y: 900 }, offsetMm: 900, mark: "EF-6" });
    expect(m.try({ type: "set_part_host", ids: ["ef-6"], host: { kind: "slab", elementId: SLAB } })).toBe(
      "EF-6 is over an opening in slab cap-1 on ROOF, with none of the slab under it; move it so its curb bears on the slab round the opening",
    );
  });

  it("offers the same slab in the picker and the host command, while a bare point is still in the hole", () => {
    const m = capSlab();
    placeFan(m, "wide", 1500, { x: 900, y: 900 });
    placeFan(m, "narrow", 600, { x: 900, y: 900 });
    expect(slabsUnder(m.head, part(m, "wide").position)).toEqual([]);
    expect(slabsUnder(m.head, part(m, "wide")).map((s) => s.id)).toEqual([SLAB]);
    expect(slabsUnder(m.head, part(m, "narrow"))).toEqual([]);
  });

  it("reports partial contact even when the insertion point misses the hole or a side just meets it", () => {
    const m = capSlab();
    placeFan(m, "off-center", 600, { x: 1600, y: 900 });
    expect(hostState(m.head, part(m, "off-center")).opening).toBe("partly");
    const slab = m.head.elements[SLAB] as Slab;
    // Only the last 3 mm of a 600 mm square overlap the cap.
    expect(footprintOverOpening(slab, { x: 1203, y: 900 }, square(1203, 900, 600))).toBe("partly");
    // The opening touches the footprint on one edge; no contact on that edge.
    expect(footprintOverOpening(slab, { x: 1050, y: 900 }, square(1050, 900, 1500))).toBe("partly");
    // An overhanging footprint, and a second opening through one side.
    expect(footprintOverOpening(slab, { x: 900, y: 900 }, square(900, 900, 2000))).toBe("partly");
    if (slab.placement?.kind !== "area") throw new Error("Expected area");
    const two = { ...slab, placement: { ...slab.placement, holes: [HOLE, square(1650, 900, 100)] } };
    expect(footprintOverOpening(two, { x: 900, y: 900 }, square(900, 900, 1500))).toBe("partly");
  });

  it("the shared primitive reads the footprint against the openings, turned or not", () => {
    const slab = capSlab().head.elements[SLAB] as Slab;
    expect(footprintOverOpening(slab, { x: 2500, y: 900 }, square(2500, 900, 1000))).toBeNull();
    expect(footprintOverOpening(slab, { x: 900, y: 900 }, square(900, 900, 1500))).toBe("spans");
    expect(footprintOverOpening(slab, { x: 900, y: 900 }, square(900, 900, 1000))).toBe("clear");
    expect(footprintOverOpening(slab, { x: 900, y: 900 }, [...square(900, 900, 1500)].reverse())).toBe("spans");
    expect(footprintOverOpening(slab, { x: 900, y: 900 }, [])).toBe("clear");
    // A 1.0 m square turned 45°: its corners reach 707 mm from the centre, past the opening's 600 mm half-width, onto the slab.
    const diamond = [{ x: 900, y: 193 }, { x: 1607, y: 900 }, { x: 900, y: 1607 }, { x: 193, y: 900 }];
    expect(footprintOverOpening(slab, { x: 900, y: 900 }, diamond)).toBe("partly");
  });
});
