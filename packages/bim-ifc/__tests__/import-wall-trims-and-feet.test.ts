/**
 * @jest-environment node
 *
 * Revit clips a wall with half-spaces not only along its top. A plane square to the wall that takes a slab off it
 * right across (an end shortened, its foot raised, a layer taken off one face along its whole length and height)
 * leaves a smaller box, and the wall converts as that box. A plane cutting its foot (a wall standing on a stair or a
 * ramp) is kept as the foot of its body profile, as a wall bound to a sloped slab keeps it. A cut that leaves a step
 * or a notch, or a foot that isn't the same across the wall's thickness, still stays linked and says why. Synthetic
 * STEP only, shaped as the Medical-Dental Clinic sample writes these walls.
 *
 * Fails on main: every such wall stayed linked as "its shape is cut by another shape".
 */
import { executeCommand, landImport, measuredValue, OPENING_SILL_KEY, openingBottomOffsetMm, planGapsOf, withUpgradePolicy, type Wall } from "@permitzip/bim-kernel";
import { danglingReferences, exportIfc, importIfc, readStep } from "../src";
import { hostModel, IfcText } from "./i9-fixtures";

type P2 = readonly [number, number];
type P3 = readonly [number, number, number];

const opts = { model: hostModel(), referenceId: "ref", sourceKey: "v1", sourceId: "ver-1", label: "Trims", disciplines: ["architecture"] };

/**
 * A half-space through `at` whose normal `n` points into the part removed (AgreementFlag FALSE), bounded, when
 * `bound` is given, to the prism of a polygon in the plane of the frame `bound.at`/`bound.z`/`bound.x`.
 */
interface Cut {
  readonly at: P3;
  readonly n: P3;
  readonly bound?: { readonly at: P3; readonly z: P3; readonly x: P3; readonly poly: readonly P2[] };
}

/** A wall `length` x `thickness` (centred on its line, which runs along +x from the origin), `height` tall, clipped by `cuts` in turn. */
function clippedWall(t: IfcText, name: string, length: number, thickness: number, height: number, cuts: readonly Cut[]): number {
  let solid = t.extrude(t.rect(length, thickness, [length / 2, 0]), height);
  for (const cut of cuts) {
    const plane = t.add("IFCPLANE", `#${t.axis3(cut.at, cut.n)}`);
    const b = cut.bound;
    const half = b
      ? t.add("IFCPOLYGONALBOUNDEDHALFSPACE", `#${plane},.F.,#${t.axis3(b.at, b.z, b.x)},#${t.add("IFCPOLYLINE", `(${[...b.poly, b.poly[0] as P2].map(([x, y]) => `#${t.pt(x, y)}`).join(",")})`)}`)
      : t.add("IFCHALFSPACESOLID", `#${plane},.F.`);
    solid = t.add("IFCBOOLEANCLIPPINGRESULT", `.DIFFERENCE.,#${solid},#${half}`);
  }
  return t.product("Level 1", "IFCWALL", name, [0, 0, 0], t.body([solid], "Body", "Clipping"), ".STANDARD.", { axis: [1, 0, 0] });
}

/** A bound standing upright over the plan polygon `poly` (the frame's z up). */
const inPlan = (poly: readonly P2[]) => ({ at: [0, 0, 0] as P3, z: [0, 0, 1] as P3, x: [1, 0, 0] as P3, poly });

const wallsOf = (plan: ReturnType<typeof importIfc>) => plan.records.filter((r): r is Wall => r.kind === "wall");
const wallClass = (plan: ReturnType<typeof importIfc>) => plan.report.classes.find((c) => c.classId === "arch.wall");
/** A wall's body profile as [x, base, top] along +x, whichever end the wall starts from. */
const profile = (w: Wall | undefined) => {
  const rows = w?.bodyProfile?.map((p) => [w.start.x < w.end.x ? w.start.x + p.atMm : w.start.x - p.atMm, p.baseMm, p.topMm]);
  return rows && w && w.start.x > w.end.x ? rows.reverse() : rows;
};
const offsets = (w: Wall | undefined) => {
  const p = w?.placement?.kind === "line" ? w.placement : null;
  if (!p || !w) return null;
  return w.start.x < w.end.x ? [p.startOffsetMm, p.endOffsetMm] : [p.endOffsetMm, p.startOffsetMm];
};

function one(cuts: readonly Cut[], size: P3 = [4000, 200, 3500]) {
  const t = IfcText.start();
  t.storey("Level 1", 0);
  clippedWall(t, "Clipped", size[0], size[1], size[2], cuts);
  const plan = importIfc(t.text(), opts);
  return { plan, wall: wallsOf(plan)[0] };
}

/** A door `width` x `height` in the wall `wallId` (its line along +x from the origin), centred `along` it, its bottom `z` up. */
function doorAt(t: IfcText, wallId: number, along: number, z: number, width: number, height: number, leafWidth = width, cutWidth = width): void {
  const opening = t.add("IFCOPENINGELEMENT", `${t.guid()},$,'Opening',$,$,#${t.place(t.storeyPlacements.get("Level 1") ?? null, t.axis3([along, 0, z]))},#${t.body([t.extrude(t.rect(cutWidth, 400), height)])},$,.OPENING.`);
  t.add("IFCRELVOIDSELEMENT", `${t.guid()},$,$,$,#${wallId},#${opening}`);
  const door = t.product("Level 1", "IFCDOOR", "Door", [along, 0, z], t.body([t.extrude(t.rect(leafWidth, 50), height)]), `${height}.,${width}.,.DOOR.,.SINGLE_SWING_LEFT.,$`, { tag: "D1" });
  t.add("IFCRELFILLSELEMENT", `${t.guid()},$,$,$,#${opening},#${door}`);
}

/** `one`, with a 900 x 2100 door centred `along` the wall and its bottom `z` up. */
function withDoor(cuts: readonly Cut[], along: number, z: number, size: P3 = [6000, 200, 3000]) {
  const t = IfcText.start();
  t.storey("Level 1", 0);
  doorAt(t, clippedWall(t, "Clipped", size[0], size[1], size[2], cuts), along, z, 900, 2100);
  const plan = importIfc(t.text(), opts);
  const door = plan.records.find((r) => r.kind === "opening");
  return { plan, wall: wallsOf(plan)[0], door, doors: plan.report.classes.find((c) => c.classId === "arch.door") };
}

describe("a wall clipped so a smaller box is left", () => {
  it("a level cut under it raises its foot", () => {
    const { plan, wall } = one([{ at: [1000, 0, 1000], n: [0, 0, -1] }]);
    expect(wallClass(plan)).toMatchObject({ converted: 1, linked: [] });
    expect(wall).toMatchObject({ thickness: 200, height: 2500 });
    expect(wall?.bodyProfile).toBeUndefined();
    expect(offsets(wall)).toEqual([1000, 1000]);
  });

  it("a cut square to its line shortens an end", () => {
    const { plan, wall } = one([{ at: [3500, 0, 0], n: [1, 0, 0] }]);
    expect(wallClass(plan)).toMatchObject({ converted: 1, linked: [] });
    expect(wall).toMatchObject({ thickness: 200, height: 3500 });
    expect([wall?.start.x, wall?.end.x].sort((a, b) => (a ?? 0) - (b ?? 0))).toEqual([0, 3500]);
  });

  it("a bounded cut taking a layer off one face along its whole length and height makes it thinner, its line moved", () => {
    // The plane 50 mm off the line, removing what lies beyond it; the bound covers the wall's whole face.
    const face = { at: [0, 50, 0] as P3, z: [0, 1, 0] as P3, x: [1, 0, 0] as P3, poly: [[0, 0], [4000, 0], [4000, -3500], [0, -3500]] as const };
    const { plan, wall } = one([{ at: [0, 50, 0], n: [0, 1, 0], bound: face }]);
    expect(wallClass(plan)).toMatchObject({ converted: 1, linked: [] });
    expect(wall).toMatchObject({ thickness: 150, height: 3500 });
    expect(wall?.start.y).toBeCloseTo(-25, 6);
    expect(wall?.end.y).toBeCloseTo(-25, 6);
  });

  it("the same cut bounded to part of the face leaves a step, and the wall stays linked", () => {
    const part = { at: [0, 50, 0] as P3, z: [0, 1, 0] as P3, x: [1, 0, 0] as P3, poly: [[0, 0], [1500, 0], [1500, -3500], [0, -3500]] as const };
    const { plan, wall } = one([{ at: [0, 50, 0], n: [0, 1, 0], bound: part }]);
    expect(wall).toBeUndefined();
    expect(wallClass(plan)?.linked).toEqual([expect.objectContaining({ reason: "its shape is cut by another shape" })]);
  });

  it("keeps a tapered face linked even when its cutting plane is nearly parallel", () => {
    // The end thicknesses are 150 and 144 mm. A 150 mm box would add 0.54 m³ to this 60 m wall.
    const size: P3 = [60000, 200, 3000];
    const { wall } = one([{ at: [0, 50, 0], n: [0.0001, 1, 0] }], size);
    expect(wall).toBeUndefined();
    expect(one([{ at: [0, 50, 0], n: [0, 1, 0] }], size).wall?.thickness).toBe(150);
  });

  it("a notch out of one end, part of the way up, stays linked", () => {
    // Off the last 150 mm of the wall, between 1000 and 1600 up, right through.
    const notch = { at: [3850, 0, 0] as P3, z: [1, 0, 0] as P3, x: [0, 1, 0] as P3, poly: [[-100, 1000], [100, 1000], [100, 1600], [-100, 1600]] as const };
    const { plan, wall } = one([{ at: [3850, 0, 0], n: [1, 0, 0], bound: notch }]);
    expect(wall).toBeUndefined();
    expect(wallClass(plan)?.linked).toEqual([expect.objectContaining({ reason: "its shape is cut by another shape" })]);
  });
});

describe("a wall whose foot is cut", () => {
  it("a foot sloping along its length is kept as its body profile", () => {
    // The foot rises from 0 at x = 2500 to 1500 at x = 0 (a wall over a stair's flight).
    const l = Math.hypot(0.6, 1);
    const { plan, wall } = one([{ at: [0, 0, 1500], n: [-0.6 / l, 0, -1 / l] }], [6000, 200, 3000]);
    expect(wallClass(plan)).toMatchObject({ converted: 1, linked: [] });
    expect(wall).toMatchObject({ thickness: 200, height: 3000 });
    expect(profile(wall)).toEqual([[0, 1500, 3000], [2500, 0, 3000], [6000, 0, 3000]]);
    expect(offsets(wall)).toEqual([1500, 0]);
    // 18 m² less a 2.5 × 1.5 m triangular cut at the foot, 200 mm thick.
    if (!wall) throw new Error("Expected a native wall");
    expect(measuredValue({ [wall.id]: wall }, wall.id, "qto.volume")).toBeCloseTo(3.225, 6);
  });

  it("a foot stepped up under part of it, and a top sloping along it, are both kept", () => {
    // Top from 3000 at x = 0 to 3600 at x = 6000; foot raised to 500 over x 0..2000.
    const up = Math.hypot(600, 6000);
    const { plan, wall } = one(
      [
        { at: [0, 0, 3000], n: [-600 / up, 0, 6000 / up] },
        { at: [0, 0, 500], n: [0, 0, -1], bound: inPlan([[0, -100], [2000, -100], [2000, 100], [0, 100]]) },
      ],
      [6000, 200, 3600],
    );
    expect(wallClass(plan)).toMatchObject({ converted: 1, linked: [] });
    expect(profile(wall)).toEqual([[0, 500, 3000], [2000, 500, 3200], [2000, 0, 3200], [6000, 0, 3600]]);
    expect(wall?.height).toBe(3600);
  });

  it("a foot cut bounded to a strip inside its thickness stays linked, though no probe across it lies in the strip", () => {
    // 300 thick; raised 300 over y 50..120 only, between the lines the foot is read along.
    const { plan, wall } = one([{ at: [0, 0, 300], n: [0, 0, -1], bound: inPlan([[500, 50], [3500, 50], [3500, 120], [500, 120]]) }], [4000, 300, 3000]);
    expect(wall).toBeUndefined();
    expect(wallClass(plan)?.linked).toEqual([expect.objectContaining({ reason: "its foot isn't the same across its thickness (sloped across it, or cut under part of it)" })]);
  });

  it("two cuts that spare a strip between them leave a rib, unlike two cuts that meet", () => {
    // All four probe lines fall inside the cuts. Only the middle 20 mm keeps the original foot or top.
    for (const side of [-1, 1]) {
      const strip = (y0: number, y1: number): Cut => ({
        at: [0, 0, side < 0 ? 500 : 2700],
        n: [0, 0, side],
        bound: inPlan([[0, y0], [4000, y0], [4000, y1], [0, y1]]),
      });
      const { plan, wall } = one([strip(-120, -10), strip(10, 120)]);
      expect(wall).toBeUndefined();
      const reason = side < 0
        ? "its foot isn't the same across its thickness (sloped across it, or cut under part of it)"
        : "its top isn't the same across its thickness (sloped across it, or cut over part of it)";
      expect(wallClass(plan)?.linked).toEqual([expect.objectContaining({ reason })]);
      expect(one([strip(-120, 0), strip(0, 120)]).wall).toBeDefined();
    }
  });

  it("a thin middle layer lower than the layers cut to the roof beside it stays linked", () => {
    // Three layer solids; the outer two cut by a sloping plane, the middle 40 mm one stopping at 2000.
    const t = IfcText.start();
    t.storey("Level 1", 0);
    const layer = (y0: number, y1: number, h: number, cut: boolean) => {
      const solid = t.extrude(t.rect(4000, y1 - y0, [2000, (y0 + y1) / 2]), h);
      if (!cut) return solid;
      const plane = t.add("IFCPLANE", `#${t.axis3([0, 0, 2800], [0.1, 0, 0.995])}`);
      return t.add("IFCBOOLEANCLIPPINGRESULT", `.DIFFERENCE.,#${solid},#${t.add("IFCHALFSPACESOLID", `#${plane},.F.`)}`);
    };
    const body = t.body([layer(-150, -20, 3000, true), layer(-20, 20, 2000, false), layer(20, 150, 3000, true)], "Body", "Clipping");
    t.product("Level 1", "IFCWALL", "Layers", [0, 0, 0], body, ".STANDARD.", { axis: [1, 0, 0] });
    const plan = importIfc(t.text(), opts);
    expect(wallsOf(plan)).toEqual([]);
    expect(wallClass(plan)?.linked).toEqual([expect.objectContaining({ reason: "its top isn't the same across its thickness (sloped across it, or cut over part of it)" })]);
  });

  it("a foot sloping across its thickness stays linked and says why", () => {
    const l = Math.hypot(0.5, 1);
    const { plan, wall } = one([{ at: [0, 0, 100], n: [0, -0.5 / l, -1 / l] }]);
    expect(wall).toBeUndefined();
    expect(wallClass(plan)?.linked).toEqual([expect.objectContaining({ reason: "its foot isn't the same across its thickness (sloped across it, or cut under part of it)" })]);
  });
});

describe("a door or window under a foot the file cuts", () => {
  const raised = "its foot is cut above the bottom of a door or window in it";

  it("a level cut raising the whole foot above a door's bottom keeps the wall linked, and the door with it", () => {
    // Everything below 1000 taken off; the door stands at 0. Converted, the door would land on the raised foot.
    const { plan, wall, door, doors } = withDoor([{ at: [0, 0, 1000], n: [0, 0, -1] }], 3000, 0);
    expect(wall).toBeUndefined();
    expect(door).toBeUndefined();
    expect(wallClass(plan)?.linked).toEqual([expect.objectContaining({ reason: raised })]);
    expect(doors).toMatchObject({ converted: 0 });
  });

  it("a level cut raising the foot below a door's bottom converts both, the door's sill over the new foot", () => {
    const { plan, wall, door, doors } = withDoor([{ at: [0, 0, 500], n: [0, 0, -1] }], 3000, 600);
    expect(wallClass(plan)).toMatchObject({ converted: 1, linked: [] });
    expect(offsets(wall)).toEqual([500, 500]);
    expect(doors).toMatchObject({ converted: 1, linked: [] });
    expect(door).toMatchObject({ kind: "opening", values: { [OPENING_SILL_KEY]: 100 } });
  });

  it.each([
    [1500, 1.89], // The door fits below the sloping top.
    [3000, 1.89 - 0.45 * 0.135 / 2], // The top crosses the middle of the door head.
    [4500, 0.9 * 1.65], // The whole door head projects above the wall.
  ])("takes off only the part of a door inside a raised, sloping wall at %i mm", (along, cutArea) => {
    const { wall, door } = withDoor([
      { at: [0, 0, 500], n: [0, 0, -1] },
      { at: [0, 0, 3500], n: [0.3, 0, 1] },
    ], along, 500, [6000, 200, 4000]);
    if (!wall || !door) throw new Error("Expected a native wall and door");
    const elements = { [wall.id]: wall, [door.id]: door };
    const gross = 6 * (3 + 1.2) / 2;
    expect(measuredValue(elements, wall.id, "qto.area_gross")).toBeCloseTo(gross, 6);
    expect(measuredValue(elements, wall.id, "qto.area_net")).toBeCloseTo(gross - cutArea, 6);
    expect(measuredValue(elements, wall.id, "qto.volume")).toBeCloseTo((gross - cutArea) * 0.2, 6);
  });

  it("a sloping foot cut that rises over a door's bottom keeps the wall linked", () => {
    // The foot rises from 0 at x = 2500 to 1500 at x = 0; the door spans 1050 to 1950, where the foot is 330 to 870.
    const l = Math.hypot(0.6, 1);
    const { plan, wall } = withDoor([{ at: [0, 0, 1500], n: [-0.6 / l, 0, -1 / l] }], 1500, 0);
    expect(wall).toBeUndefined();
    expect(wallClass(plan)?.linked).toEqual([expect.objectContaining({ reason: "its foot steps up or slopes under a door or window in it" })]);
  });

  it.each([-1, 1])("keeps the level opening above a sloped foot through export in either direction (%i)", (sign) => {
    // The base is at 300 at the door centre and 255 / 345 at the jambs.
    const { plan } = withDoor([{ at: [3000, 0, 300], n: [0.1 * sign, 0, -1] }], 3000, 700);
    for (const imported of [plan, roundTrip(plan)]) {
      const wall = wallsOf(imported)[0];
      const door = imported.records.find(r => r.kind === "opening");
      if (!wall || !door) throw new Error("Expected an editable wall and door over the slope");
      expect(profile(wall)).toEqual([[0, 300 - 300 * sign, 3000], [6000, 300 + 300 * sign, 3000]]);
      expect(door).toMatchObject({ hostId: wall.id, width: 900, height: 2100, offset: 3000 });
      const elements = { [wall.id]: wall, [door.id]: door };
      expect(openingBottomOffsetMm(door, elements)).toBeCloseTo(700, 6);
      expect(planGapsOf(elements, wall.id, 699)).toEqual([]);
      expect(planGapsOf(elements, wall.id, 1200)).toEqual([{ a: 2550, b: 3450 }]);
      expect(planGapsOf(elements, wall.id, 2801)).toEqual([]);
      expect(measuredValue(elements, wall.id, "qto.volume")).toBeCloseTo((6 * 2.7 - 0.9 * 2.1) * 0.2, 6);
    }
  });

  it("moves a landed opening uphill, restoring the old cut and preserving the relative sill", () => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    const id = clippedWall(t, "Clipped", 6000, 200, 3000, [{ at: [3000, 0, 300], n: [0.1, 0, -1] }]);
    doorAt(t, id, 3000, 700, 900, 2100, 700);
    const plan = importIfc(t.text(), opts);
    const wall = wallsOf(plan)[0];
    const door = plan.records.find(r => r.kind === "opening");
    if (!wall || !door) throw new Error("Expected a native wall and door");
    const { model } = landImport(opts.model, plan.records);
    const edit = withUpgradePolicy(() => true, () => executeCommand(model, { type: "move_elements", ids: [door.id], delta: { x: 1000, y: 0 } }));
    if (!edit.ok) throw new Error(JSON.stringify(edit.error));
    const elements = edit.model.elements;
    const moved = elements[door.id];
    if (moved?.kind !== "opening") throw new Error("Expected the opening after the move");
    expect(openingBottomOffsetMm(moved, elements)).toBeCloseTo(800, 6);
    expect(planGapsOf(elements, wall.id, 1200)).toEqual([{ a: 3550, b: 4450 }]);
    expect(measuredValue(elements, wall.id, "qto.volume")).toBeCloseTo(2.862, 6);
  });

  it("does not infer the hole from a door when the sloped wall has a different cut", () => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    const id = clippedWall(t, "Clipped", 6000, 200, 3000, [{ at: [3000, 0, 300], n: [0.1, 0, -1] }]);
    doorAt(t, id, 3000, 700, 900, 2100, 700, 800);
    const plan = importIfc(t.text(), opts);
    expect(wallsOf(plan)).toEqual([]);
    expect(plan.records.some(r => r.kind === "opening")).toBe(false);
  });

  it("keeps a step inside the opening linked even when both sides clear the sill", () => {
    const { wall, door } = withDoor([{ at: [0, 0, 600], n: [0, 0, -1], bound: inPlan([[0, -100], [3000, -100], [3000, 100], [0, 100]]) }], 3000, 700);
    expect(wall).toBeUndefined();
    expect(door).toBeUndefined();
  });

  it.each([-1, 1])("keeps a slope through the edge of a wider cut linked (%i)", (sign) => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    const id = clippedWall(t, "Clipped", 6000, 200, 3000, [{ at: [3000, 0, 300], n: [0.1 * sign, 0, -1] }]);
    // The leaf clears the slope at 335. The 900 mm cut hits the foot at 345.
    doorAt(t, id, 3000, 340, 900, 2100, 700);
    const plan = importIfc(t.text(), opts);
    expect(wallsOf(plan)).toEqual([]);
    expect(plan.records.some(r => r.kind === "opening")).toBe(false);
  });

  it("the same sloping cut with the door on the level stretch leaves both converting", () => {
    const l = Math.hypot(0.6, 1);
    const { plan, doors } = withDoor([{ at: [0, 0, 1500], n: [-0.6 / l, 0, -1 / l] }], 4000, 0);
    expect(wallClass(plan)).toMatchObject({ converted: 1, linked: [] });
    expect(doors).toMatchObject({ converted: 1, linked: [] });
  });

  it("a raised foot is kept when an end is then trimmed off, and still checked against a door", () => {
    const cuts: Cut[] = [{ at: [0, 0, 1000], n: [0, 0, -1] }, { at: [5000, 0, 0], n: [1, 0, 0] }];
    const ok = one(cuts, [6000, 200, 3000]);
    expect(wallClass(ok.plan)).toMatchObject({ converted: 1, linked: [] });
    expect(offsets(ok.wall)).toEqual([1000, 1000]);
    expect([ok.wall?.start.x, ok.wall?.end.x].sort((a, b) => (a ?? 0) - (b ?? 0))).toEqual([0, 5000]);
    const { plan, wall } = withDoor(cuts, 2500, 0);
    expect(wall).toBeUndefined();
    expect(wallClass(plan)?.linked).toEqual([expect.objectContaining({ reason: raised })]);
  });

  it("a level cut bounded by a boundary standing on edge, read as a trimmed box, is checked against a door the same way", () => {
    // The boundary's plane is the wall's face, not its plan, so the cut isn't read as a foot cut but as a box trimmed
    // from below; it covers the whole wall.
    const edgeOn = { at: [0, -500, 0] as P3, z: [0, 1, 0] as P3, x: [1, 0, 0] as P3, poly: [[-100, 100], [6100, 100], [6100, -3100], [-100, -3100]] as const };
    const cuts: Cut[] = [{ at: [0, 0, 1000], n: [0, 0, -1], bound: edgeOn }];
    const ok = one(cuts, [6000, 200, 3000]);
    expect(wallClass(ok.plan)).toMatchObject({ converted: 1, linked: [] });
    expect(offsets(ok.wall)).toEqual([1000, 1000]);
    const { plan, wall } = withDoor(cuts, 3000, 0);
    expect(wall).toBeUndefined();
    expect(wallClass(plan)?.linked).toEqual([expect.objectContaining({ reason: raised })]);
  });

  it("a wall whose foot isn't cut keeps a door below its base as before, standing on the base with a note", () => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    const id = t.product("Level 1", "IFCWALL", "Raised", [0, 0, 0], t.body([t.extrude(t.rect(6000, 200, [3000, 0]), 2000, t.axis3([0, 0, 1000]))]), ".STANDARD.", { axis: [1, 0, 0] });
    doorAt(t, id, 3000, 0, 900, 2100);
    const plan = importIfc(t.text(), opts);
    expect(wallClass(plan)).toMatchObject({ converted: 1, linked: [] });
    expect(plan.report.classes.find((c) => c.classId === "arch.door")).toMatchObject({ converted: 1, linked: [] });
  });
});

it.each([2600, 2400])("checks the native opening width against a foot step ending at %i mm", (end) => {
  const t = IfcText.start();
  t.storey("Level 1", 0);
  const wall = clippedWall(t, "Step", 6000, 200, 3000, [{
    at: [0, 0, 600], n: [0, 0, -1], bound: inPlan([[0, -100], [end, -100], [end, 100], [0, 100]]),
  }]);
  // The leaf begins at 2650, but the stated opening begins at 2550.
  doorAt(t, wall, 3000, 0, 900, 2100, 700);
  const plan = importIfc(t.text(), opts);
  const door = plan.records.find(r => r.kind === "opening");
  if (end === 2600) {
    expect(wallsOf(plan)).toEqual([]);
    expect(door).toBeUndefined();
    expect(wallClass(plan)?.linked).toMatchObject([{ reason: "its foot steps up or slopes under a door or window in it" }]);
  } else {
    expect(wallsOf(plan)).toHaveLength(1);
    expect(door).toMatchObject({ width: 900 });
  }
});

function roundTrip(plan: ReturnType<typeof importIfc>) {
  const model = { ...opts.model, elements: { ...opts.model.elements, ...Object.fromEntries(plan.records.map(r => [r.id, r])) } };
  const { text, report } = exportIfc({ model, project: { id: "wall-profile", name: "Wall profile" }, timeStamp: "2026-12-01T00:00:00" });
  expect(report.warnings).toEqual([]);
  expect(danglingReferences(readStep(text))).toEqual([]);
  return importIfc(text, opts);
}

it("exports the stepped foot beside a door without raising the rest of the wall", () => {
  const { plan } = withDoor([{ at: [0, 0, 600], n: [0, 0, -1], bound: inPlan([[0, -100], [2400, -100], [2400, 100], [0, 100]]) }],
    3000, 0, [6000, 200, 3000]);
  const again = roundTrip(plan);
  const wall = wallsOf(again)[0];
  expect(profile(wall)).toEqual([[0, 600, 3000], [2400, 600, 3000], [2400, 0, 3000], [6000, 0, 3000]]);
  const door = again.records.find(r => r.kind === "opening");
  if (!wall || !door) throw new Error("Expected the wall and opening after export");
  expect(door).toMatchObject({ width: 900, height: 2100, position: { x: 3000, y: 0 } });
  // The void is deducted once, by IfcRelVoidsElement.
  expect(measuredValue({ [wall.id]: wall, [door.id]: door }, wall.id, "qto.volume")).toBeCloseTo((6 * 3 - 2.4 * 0.6 - 0.9 * 2.1) * 0.2, 6);
});

it("exports both the rising foot and the sloping head relative to the wall's level", () => {
  const { plan, wall } = one([{ at: [0, 0, 100], n: [0.1, 0, -1] }, { at: [0, 0, 3000], n: [0.2, 0, 1] }]);
  expect(profile(wall)).toEqual([[0, 100, 3000], [4000, 500, 2200]]);
  expect(profile(wallsOf(roundTrip(plan))[0])).toEqual(profile(wall));
});
