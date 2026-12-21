/**
 * @jest-environment node
 *
 * Facade trim at a window, as two wall-face parts on the outside face of an
 * exterior wall: a stone surround that stands out from the face (y >= 0),
 * and an install kit (sill pan, sealant joint, frame anchors) seated back
 * from the face inside the window's rough opening (y <= 0).
 *
 * Fails before the fix:
 * - `outside-building` read the surround's centre, past the slab's edge
 *   outside the wall, as equipment outside the building. A part mounted on a
 *   face of a wall that is there is held up by that wall, on either face.
 * - The kit was `clash-hard` with its wall ("passes 0'-1 9/16" into wall"):
 *   only an opening nothing fills cleared a part seated in it. For a part
 *   mounted on the wall, a window or door cuts the same void, so the kit
 *   inside it meets no wall.
 * - The surround touching its host wall's face was `clash-soft`.
 *
 * Still found: a kit 100 mm wider than the opening runs into the jambs; the
 * same kit standing loose in the opening, and a duct across it, hit the
 * window (#847: a run through a door hits the leaf); and a part standing in
 * mid-air outside, on nothing, is outside the building.
 */
import { asElementId, builtinPartType, OPENING_ACCESSORY_PARAM, OPENING_SILL_KEY, withUpgradePolicy, type BimElement, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { config, engineFor, Model } from "./fixtures";

const meta = { version: 0, authoredRev: {} };
/** The window: 900 x 1200 mm, its sill 900 mm up, 2000 mm along a 4 m, 200 mm wall along x. Outdoors is -y, the wall's right (side -1). */
const WINDOW = { along: 2000, width: 900, height: 1200, sill: 900 };
const WALL = 200;
const OUTSIDE = -1 as const;

type Box = readonly [readonly [number, number, number], readonly [number, number, number]];

/** A wall-face part of boxes: [centre, size], x along the face, y out from it, z up from the part's base. */
function faceType(name: string, boxes: readonly Box[], hosting: "wall_face" | undefined = "wall_face"): PartTypeDefinition {
  return {
    familyName: name, typeName: "Test", category: "generic", ...(hosting ? { hosting } : {}),
    typeParams: [], typeValues: {}, instanceParams: [], connectors: [], tagFields: ["mark"],
    geometry: boxes.map(([center, size]) => ({ kind: "box" as const, center: [...center] as [number, number, number], size: [...size] as [number, number, number] })),
    symbol: [{ kind: "rect", center: [0, 0], size: [boxes[0]![1][0], boxes[0]![1][1]] }],
    source: { kind: "builtin", libraryVersion: "test" },
  };
}

/** A 100 mm stone band round the window, 50 mm proud of the face; its base 100 mm under the sill. */
const SURROUND = (() => {
  const [b, d, w, h] = [100, 50, WINDOW.width, WINDOW.height];
  return faceType("Stone window surround", [
    [[0, d / 2, b / 2], [w + 2 * b, d, b]],
    [[0, d / 2, h + 1.5 * b], [w + 2 * b, d, b]],
    [[-(w + b) / 2, d / 2, b + h / 2], [b, d, h]],
    [[(w + b) / 2, d / 2, b + h / 2], [b, d, h]],
  ]);
})();

/** Sill pan on the rough sill, a sealant joint and two frame anchors, all inside the face; base on the sill. */
const kit = (width: number): PartTypeDefinition => ({
  ...faceType("Window install kit", [
    [[0, -105, 5], [width, 150, 10]],
    [[0, -40, WINDOW.height / 2], [width, 20, 20]],
    [[-(width / 2 - 20), -100, WINDOW.height / 2], [40, 60, 80]],
    [[width / 2 - 20, -100, WINDOW.height / 2], [40, 60, 80]],
  ]),
  typeParams: [OPENING_ACCESSORY_PARAM],
  typeValues: { [OPENING_ACCESSORY_PARAM.name]: true },
});

/** A room 4 m x 3 m: its slab runs to the walls' outside faces; the window in its south wall. */
function facade(): Model {
  const m = new Model();
  withUpgradePolicy(() => true, () => {
    m.ok({ type: "create_element", elementId: "w", kind: "wall", levelId: "lvl-1", size: { thicknessMm: WALL, heightMm: 3000 }, placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 4000, y: 0 } } });
    m.ok({ type: "create_hosted", elementId: "w1", kind: "opening", openingType: "window", mark: "W-1", hostId: "w", s: WINDOW.along, side: 1, size: { widthMm: WINDOW.width, heightMm: WINDOW.height }, values: { [OPENING_SILL_KEY]: WINDOW.sill } });
  });
  const h = WALL / 2;
  m.put({ ...meta, id: asElementId("slab-1"), kind: "slab", outline: [{ x: -h, y: -h }, { x: 4000 + h, y: -h }, { x: 4000 + h, y: 3000 + h }, { x: -h, y: 3000 + h }], thickness: 150, partition: { level: "Level 1", zone: "Z1", discipline: "architecture" } } as BimElement);
  return m;
}

function onFace(m: Model, id: string, type: PartTypeDefinition, offsetMm: number, side: 1 | -1 = OUTSIDE, typeId = `type-${id}`): void {
  withUpgradePolicy(() => true, () => m.ok({ type: "place_part", partId: id, typeId, partType: type, levelId: "lvl-1", position: { x: 0, y: 0 }, offsetMm, mark: id.toUpperCase(), host: { kind: "wall_face", elementId: "w", stationMm: WINDOW.along, side } }));
}

/** The findings that name `id`: rule and message. */
function findingsOf(m: Model, id: string): string[] {
  return engineFor(m.head)
    .check({ config: config({ ruleset: "issue" }) })
    .filter((f) => f.elementIds.includes(asElementId(id)))
    .map((f) => `${f.rule}: ${f.message}`);
}

const COORDINATION = /^(outside-building|floating-equipment|buried-equipment|clash-hard|clash-soft)/;

describe("wall-face trim at a window", () => {
  it("a surround on the exterior face is in the building and clear of its wall", () => {
    const m = facade();
    onFace(m, "sr-1", SURROUND, WINDOW.sill - 100);
    // Its centre is 25 mm outside the wall, past the slab's edge.
    expect(findingsOf(m, "sr-1").filter((f) => COORDINATION.test(f))).toEqual([]);
  });

  it("on the interior face too, the same surround is neither outside nor floating", () => {
    const m = facade();
    onFace(m, "sr-2", SURROUND, WINDOW.sill - 100, 1);
    expect(findingsOf(m, "sr-2").filter((f) => COORDINATION.test(f))).toEqual([]);
  });

  it("an install kit inside the window's rough opening meets no wall", () => {
    const m = facade();
    onFace(m, "ik-1", kit(WINDOW.width - 10), WINDOW.sill);
    expect(findingsOf(m, "ik-1").filter((f) => COORDINATION.test(f))).toEqual([]);
  });

  it("wall mounting alone cannot clear a sleeve through glass", () => {
    const m = facade();
    const sleeve = faceType("Wall sleeve", [[[0, -100, 100], [100, 260, 200]]]);
    onFace(m, "sleeve", sleeve, WINDOW.sill + 400);
    expect(findingsOf(m, "sleeve").filter((f) => f.startsWith("clash-hard"))).toHaveLength(1);
  });

  it("a declared accessory cannot clear an adjacent window away from its mount", () => {
    const m = facade();
    withUpgradePolicy(() => true, () => m.ok({ type: "create_hosted", elementId: "w2", kind: "opening", openingType: "window", hostId: "w", s: 800, side: 1, size: { widthMm: 900, heightMm: 1200 }, values: { [OPENING_SILL_KEY]: WINDOW.sill } }));
    // Its mount is at W-1, but the offset body passes entirely through W-2.
    const offset = faceType("Offset body", [[[1200, -100, 100], [100, 260, 200]]]);
    onFace(m, "offset", { ...kit(890), geometry: offset.geometry }, WINDOW.sill + 400);
    expect(findingsOf(m, "offset").filter((f) => f.startsWith("clash-hard"))).toHaveLength(1);
  });

  it("a kit 100 mm wider than the opening runs into the jambs: a hard clash that names the window", () => {
    const m = facade();
    onFace(m, "ik-2", kit(WINDOW.width + 100), WINDOW.sill);
    const hard = findingsOf(m, "ik-2").filter((f) => f.startsWith("clash-hard"));
    expect(hard).toHaveLength(1);
    expect(hard[0]).toMatch(/IK-2 passes .* into wall.*W-1 is too small for it/);
  });

  it("the same kit standing loose in the opening, mounted on nothing, still hits the window: a hard clash", () => {
    const m = facade();
    // Where the mounted kit would be: on the outside face (y = -100), turned to face outdoors.
    withUpgradePolicy(() => true, () => m.ok({ type: "place_part", partId: "ik-9", typeId: "type-ik-9", partType: kit(WINDOW.width - 10), levelId: "lvl-1", position: { x: WINDOW.along, y: -WALL / 2 }, rotationDeg: 180, offsetMm: WINDOW.sill, mark: "IK-9" }));
    expect(findingsOf(m, "ik-9").filter((f) => f.startsWith("clash-hard")).length).toBeGreaterThan(0);
  });

  it("a surround and a kit together: each clear, and clear of each other", () => {
    const m = facade();
    onFace(m, "sr-1", SURROUND, WINDOW.sill - 100);
    onFace(m, "ik-1", kit(WINDOW.width - 10), WINDOW.sill);
    expect([...findingsOf(m, "sr-1"), ...findingsOf(m, "ik-1")].filter((f) => COORDINATION.test(f))).toEqual([]);
  });

  it("the kit in a door's opening is clear as in a window's; a duct through the window still crosses the wall", () => {
    const m = facade();
    withUpgradePolicy(() => true, () => m.ok({ type: "create_hosted", elementId: "d1", kind: "opening", openingType: "door", mark: "D-1", hostId: "w", s: 800, side: 1, size: { widthMm: 900, heightMm: 2100 } }));
    withUpgradePolicy(() => true, () => m.ok({ type: "place_part", partId: "ik-3", typeId: "kit-door", partType: kit(880), levelId: "lvl-1", position: { x: 0, y: 0 }, offsetMm: 0, mark: "IK-3", host: { kind: "wall_face", elementId: "w", stationMm: 800, side: OUTSIDE } }));
    expect(findingsOf(m, "ik-3").filter((f) => COORDINATION.test(f))).toEqual([]);
    // A run is not seated in a window: it goes through the glass. Only an opening nothing fills clears it.
    m.ok({ type: "route_run", idPrefix: "sa", levelId: "lvl-1", domain: "duct", size: { shape: "rect", width: 200, height: 150 }, elevationMm: WINDOW.sill + WINDOW.height / 2, system: { id: "sys-sa", kind: "supply_air", name: "Supply" }, points: [{ x: WINDOW.along, y: -1000 }, { x: WINDOW.along, y: 1000 }] });
    const duct = Object.values(m.head.elements).find((e) => e.kind === "run_segment");
    expect(findingsOf(m, duct!.id).filter((f) => f.startsWith("clash-hard")).length).toBeGreaterThan(0);
  });

  it("a built-in wall cap on the exterior face, past the slab's edge, is in the building", () => {
    const cap = builtinPartType("builtin:wall-cap-4@1");
    if (!cap) throw new Error("the mechanical library is missing the wall cap");
    const m = facade();
    withUpgradePolicy(() => true, () => m.ok({ type: "place_part", partId: "wc-1", typeId: cap.id, partType: cap.definition, levelId: "lvl-1", position: { x: 0, y: 0 }, offsetMm: 2400, mark: "WC-1", host: { kind: "wall_face", elementId: "w", stationMm: 3500, side: OUTSIDE }, values: { airflow: 50 } }));
    expect(findingsOf(m, "wc-1").filter((f) => f.startsWith("outside-building"))).toEqual([]);
  });

  it("a part standing in mid-air outside, on nothing, is still outside the building", () => {
    const m = facade();
    const bench = faceType("Bench", [[[0, 0, 225], [1200, 400, 450]]], undefined);
    withUpgradePolicy(() => true, () => m.ok({ type: "place_part", partId: "bn-1", typeId: "bench", partType: bench, levelId: "lvl-1", position: { x: 1000, y: -3000 }, offsetMm: 1000, mark: "BN-1" }));
    expect(findingsOf(m, "bn-1").filter((f) => f.startsWith("outside-building"))).toEqual([expect.stringMatching(/BN-1 is outside the modeled footprint/)]);
  });
});
