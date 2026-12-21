/**
 * @jest-environment node
 *
 * set_opening_size: give a door or window its scheduled width or height in
 * place. Before it, set_element_values refused a `width` (a key that shadows
 * the opening's own field) and the only way left was to delete the door and
 * draw it again, which resets its version and drops what points at it.
 * Fails before the change: the command doesn't exist.
 */
import { asElementId, commandSchema, hostedIds, hostVoidsOf, planCommit, withUpgradePolicy, type Opening } from "../src";
import { voidsOf } from "../src/hosting/void-point";
import { element, twoLevels } from "./a13a-fixtures";

function opening(m: ReturnType<typeof twoLevels>, id: string): Opening {
  const el = element(m.head, id);
  if (el.kind !== "opening") throw new Error(`${id} is not an opening`);
  return el;
}

/** A 6 m wall, 3 m tall, with door D1 (900 x 2100) at 1500 and window W1 (1200 x 1200, sill 900) at 3000. */
function wall() {
  const m = twoLevels();
  m.ok({ type: "create_element", elementId: "w", kind: "wall", levelId: "L1", size: { thicknessMm: 200, heightMm: 3000 }, placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 6000, y: 0 } } });
  m.ok({ type: "create_hosted", elementId: "d1", kind: "opening", openingType: "door", mark: "D1", hostId: "w", s: 1500, side: 1, size: { widthMm: 900, heightMm: 2100 }, values: { "arch.fire_rating": "20 min" } });
  m.ok({ type: "create_hosted", elementId: "w1", kind: "opening", openingType: "window", mark: "W1", hostId: "w", s: 3000, side: 1, size: { widthMm: 1200, heightMm: 1200 }, values: { "opening.sill_mm": 900 } });
  return m;
}

describe("set_opening_size resizes an opening in place", () => {
  it("keeps a hole that reaches past its door clear of the next opening", () => {
    const m = wall();
    // D1 ends at 1950 and its hole at 2250; W1 starts at 2400, so a 1300 door fits but its 2450 hole does not.
    m.ok({ type: "set_element_values", elementIds: ["d1"], values: { "opening.cut_end_mm": 300 } });
    expect(m.refused({ type: "set_opening_size", elementIds: ["d1"], widthMm: 1300 })).toMatch(/would overlap window W1 in this wall/);
    expect(opening(m, "d1").width).toBe(900);
    m.ok({ type: "set_opening_size", elementIds: ["d1"], widthMm: 1000 });
    expect(opening(m, "d1").width).toBe(1000);
  });

  it("widens a door about its centre and keeps its id, host, mark and values; the wall's void follows", () => {
    const m = wall();
    const before = opening(m, "d1");
    m.ok({ type: "set_opening_size", elementIds: ["d1"], widthMm: 1000, heightMm: 2400 });
    const after = opening(m, "d1");
    expect(after).toMatchObject({ id: "d1", hostId: "w", mark: "D1", offset: 1500, position: before.position, width: 1000, height: 2400, values: before.values });
    expect(voidsOf(m.head, asElementId("w"))).toContainEqual(
      expect.objectContaining({
        elementId: "d1",
        profile: [
          { x: 1000, y: 0 },
          { x: 2000, y: 0 },
          { x: 2000, y: 2400 },
          { x: 1000, y: 2400 },
        ],
      }),
    );
  });

  it("refuses a missing host or a negative stored sill instead of using a default fit", () => {
    const m = wall();
    const door = opening(m, "d1");
    const resize = { type: "set_opening_size", elementIds: ["d1"], widthMm: 1000 };
    m.head = { ...m.head, elements: { ...m.head.elements, d1: { ...door, hostId: asElementId("missing") } } };
    expect(m.refused(resize)).toMatch(/wall/);
    m.head = { ...m.head, elements: { ...m.head.elements, d1: { ...door, values: { "opening.sill_mm": -100 } } } };
    expect(m.refused(resize)).toMatch(/sill height can't be below/);
  });

  it("keeps the inherited sill and tracks the type, host and other openings that determine clearance", () => {
    const m = wall();
    m.ok({ type: "create_element_type", typeId: "high", forKinds: ["opening"], name: "High sill", values: { "opening.sill_mm": 1500 } });
    m.ok({ type: "create_hosted", elementId: "w2", kind: "opening", openingType: "window", typeId: "high", hostId: "w", s: 5000, side: 1, size: { widthMm: 900, heightMm: 1100 } });
    const change = { type: "set_opening_size", elementIds: ["w2"] };
    expect(m.refused({ ...change, heightMm: 1600 })).toMatch(/above the top/);
    const previous = m.head;
    const edit = m.ok({ ...change, heightMm: 1500 });
    for (const id of ["w", "w2", "high", "w1", "d1"]) expect(edit.readSet[id]).toBe(element(previous, id).version);
    expect(opening(m, "w2")).toMatchObject({ typeId: "high", height: 1500 });
    expect(hostVoidsOf(m.head.elements, "w").find((v) => v.elementId === "w2")?.profile.map((p) => p.y)).toEqual([1500, 1500, 3000, 3000]);
  });

  it("checks the final pair of openings and leaves both untouched on overlap or a lock", () => {
    const m = wall();
    const resize = { type: "set_opening_size", elementIds: ["d1", "w1"] };
    // Each fits beside the original neighbour. Resized together the pair overlaps by 100 mm.
    const before = m.head;
    expect(m.refused({ ...resize, widthMm: 1600 })).toMatch(/overlap/);
    expect(m.head).toBe(before);
    m.ok({ type: "lock_elements", elementIds: ["w1"], state: "existing", reason: "Field survey" });
    const locked = m.head;
    expect(m.refused({ ...resize, widthMm: 1000 })).toMatch(/Field survey/);
    expect(m.head).toBe(locked);
  });

  it("checks the top of the entire hole when a frame extends above the door", () => {
    const m = wall();
    m.ok({ type: "set_element_values", elementIds: ["d1"], values: { "opening.cut_above_mm": 100 } });
    const resize = { type: "set_opening_size", elementIds: ["d1"] };
    expect(m.refused({ ...resize, heightMm: 2950 })).toMatch(/hole.*above the top/);
    m.ok({ ...resize, heightMm: 2900 });
  });

  it("conflicts on competing width changes and allows matching widths or independent height edits", () => {
    const m = wall();
    const baseRevision = m.head.revision;
    const resize = { type: "set_opening_size", elementIds: ["d1"] };
    const edit = m.ok({ ...resize, widthMm: 1000 });
    const applyFromBase = (size: { widthMm?: number; heightMm?: number }) => withUpgradePolicy(() => true, () => planCommit(m.head, [edit], {
      actor: { id: "another-user", kind: "human", name: "Another user" }, baseRevision, idempotencyKey: "resize-concurrent",
      command: commandSchema.parse({ ...resize, ...size }),
    }));
    expect(applyFromBase({ widthMm: 1100 })).toMatchObject({ ok: false, error: { code: "conflict" }, conflict: { reason: "competing_authored_value" } });
    expect(applyFromBase({ widthMm: 1000 })).toMatchObject({ ok: true });
    const height = applyFromBase({ heightMm: 2400 });
    expect(height).toMatchObject({ ok: true, model: { elements: { d1: { width: 1000, height: 2400 } } } });
    const widthWrite = { elementId: "d1", field: "width", value: 1000 };
    const heightWrite = { elementId: "d1", field: "height", value: 2400 };
    expect(edit.authored).toEqual([widthWrite]);
    expect(edit.intents).toEqual([{ kind: "field_equals", ...widthWrite }]);
    if (height.ok) {
      expect(height.changeset.authored).toEqual([heightWrite]);
      expect(height.changeset.intents).toEqual([{ kind: "field_equals", ...heightWrite }]);
    }
  });

  it("checks the whole cut against the local wall top, including a low point between jambs", () => {
    const m = wall();
    const host = element(m.head, "w");
    if (host.kind !== "wall") throw new Error("Missing wall");
    const bodyProfile = [
      { atMm: 0, baseMm: 200, topMm: 4200 },
      { atMm: 1200, baseMm: 200, topMm: 3000 },
      { atMm: 2400, baseMm: 200, topMm: 4200 },
      { atMm: 6000, baseMm: 200, topMm: 4200 },
    ];
    m.head = { ...m.head, elements: { ...m.head.elements, w: { ...host, bodyProfile, height: 4000 } } };
    const resize = { type: "set_opening_size", elementIds: ["d1"] };
    expect(m.refused({ ...resize, heightMm: 2900 })).toMatch(/above the top/);
    m.ok({ ...resize, heightMm: 2800 });
    // Narrowing the door puts both jambs on the rising stretch, its left jamb exactly at 2900.
    m.ok({ ...resize, widthMm: 400, heightMm: 2900 });
    expect(m.refused({ ...resize, widthMm: 500 })).toMatch(/above the top/);
    expect(opening(m, "d1")).toMatchObject({ width: 400, height: 2900 });
  });

  it("reuses the warm hosted index for successive resizes", () => {
    const m = wall();
    // Count a full rebuild by observing an unrelated record's host lookup.
    let reads = 0;
    const unrelated = Object.defineProperty({ ...element(m.head, "L2") }, "hostId", { get: () => { reads++; return undefined; } });
    m.head = { ...m.head, elements: { ...m.head.elements, L2: unrelated } };
    expect(hostedIds(m.head.elements, "w")).toContain("d1");
    expect(reads).toBe(1);
    for (const widthMm of [1000, 1100, 900]) m.ok({ type: "set_opening_size", elementIds: ["d1"], widthMm });
    expect(reads).toBe(1);
  });

  it("changes only the size it is given", () => {
    const m = wall();
    m.ok({ type: "set_opening_size", elementIds: ["w1"], heightMm: 1500 });
    expect(opening(m, "w1")).toMatchObject({ width: 1200, height: 1500 });
  });

  it("widens a door under a high window beside it, when their heights don't meet", () => {
    const m = wall();
    m.ok({ type: "create_hosted", elementId: "t1", kind: "opening", openingType: "window", mark: "T1", hostId: "w", s: 2300, side: 1, size: { widthMm: 600, heightMm: 500 }, values: { "opening.sill_mm": 2300 } });
    m.ok({ type: "set_opening_size", elementIds: ["d1"], widthMm: 1100 });
    expect(opening(m, "d1").width).toBe(1100);
  });

  it("refuses a size that won't fit, and changes nothing", () => {
    const m = wall();
    const revision = m.head.revision;
    expect(m.refused({ type: "set_opening_size", elementIds: ["d1"], widthMm: 3200 })).toBe("The door D1 would be 10'-6\" wide, which runs past the end of Wall w (19'-8 1/4\" long). Move it along the wall first or make it narrower");
    expect(m.refused({ type: "set_opening_size", elementIds: ["d1"], widthMm: 2000 })).toBe("At 6'-6 3/4\" wide the door D1 would overlap the window W1 beside it; move one along the wall first or make it narrower");
    expect(m.refused({ type: "set_opening_size", elementIds: ["w1"], heightMm: 2400 })).toMatch(/^The window W1 is .+ tall, so a .+ sill puts its head at .+, above the top of Wall w/);
    expect(m.refused({ type: "set_opening_size", elementIds: ["w"], widthMm: 900 })).toMatch(/isn't a door, window or opening; set_opening_size only resizes those$/);
    expect(m.refused({ type: "set_opening_size", elementIds: ["d1"] })).toBe("Give the new width, the new height, or both");
    expect(m.head.revision).toBe(revision);
    expect(opening(m, "d1")).toMatchObject({ width: 900, height: 2100 });
  });

  it("keeps a round penetration circular and rejects a partial diameter edit", () => {
    const m = wall();
    m.ok({ type: "create_hosted", elementId: "bore", kind: "opening", openingType: "opening", hostId: "w", s: 4500, side: 1, size: { widthMm: 200, heightMm: 200 }, values: { "opening.shape": "round" } });
    expect(m.refused({ type: "set_opening_size", elementIds: ["bore"], widthMm: 200 })).toMatch(/diameter/);
    expect(m.refused({ type: "set_opening_size", elementIds: ["bore"], widthMm: 300 })).toMatch(/diameter/);
    expect(opening(m, "bore")).toMatchObject({ width: 200, height: 200 });
    m.ok({ type: "set_opening_size", elementIds: ["bore"], widthMm: 300, heightMm: 300 });
    expect(opening(m, "bore")).toMatchObject({ width: 300, height: 300 });
  });

  it("still refuses a width sent as a value, and says which command to use", () => {
    const m = wall();
    expect(m.refused({ type: "set_element_values", elementIds: ["d1"], values: { width: 800 } })).toBe("width is a geometry field on an opening, not a stored value — set_element_values will not resize it; use set_opening_size with widthMm");
    expect(m.refused({ type: "set_element_values", elementIds: ["d1"], values: { "opening.height": 2400 } })).toBe("opening.height is a geometry field on an opening, not a stored value — set_element_values will not resize it; use set_opening_size with heightMm");
    expect(opening(m, "d1").width).toBe(900);
  });
});
