/**
 * @jest-environment node
 *
 * A room brought in from IFC keeps its height and its floor's offset from its storey, as its space's body draws them
 * (the extrusion depth, and where it sits relative to the storey), and an export sweeps it back to the same body. A
 * stated height in its quantity set that disagrees by more than 10 mm or 2 % is noted; the body wins. A room whose
 * outline has more corners than a room keeps comes in cut to fewer when every corner stays within 10 mm and its area
 * within 2 %, with a note; else it stays linked and says the limit and the count. Synthetic STEP only.
 *
 * Fails on main: every imported room came in on its level with no height (an export then swept it to the next storey
 * or 9 ft), a room over the point limit came in uneditable, and a room drawn with more faces than the reader searches
 * stayed linked as "faces that aren't one upright prism".
 */
import { asRevision, DEFAULT_SETTINGS, landImport, roomBody, ROOM_OUTLINE_MAX_POINTS, type BimElement, type ModelState, type Room } from "@permitzip/bim-kernel";
import { exportIfc, importIfc, readStep } from "../src";
import { Log } from "../../bim-kernel/__tests__/a13a-fixtures";
import { num, ofType, ref, refs } from "./a13a-ifc-support";
import { hostModel, IfcText } from "./i9-fixtures";

type P2 = readonly [number, number];
type P3 = readonly [number, number, number];

const PROJECT = { id: "2c9a7e14-5b3d-4f86-a1e0-7d4c3b2a1f09", name: "Synthetic rooms" };
const LEVELS = [{ id: "L1", name: "Level 1", elevationMm: 3000 }, { id: "L2", name: "Level 2", elevationMm: 6000 }];
const opts = (levels = LEVELS) => ({ model: hostModel(levels), referenceId: "ref", sourceKey: "v1", sourceId: "ver-1", label: "Rooms", disciplines: ["architecture"] });

function optsIn(unitSystem: "metric" | "imperial") {
  const options = opts();
  return { ...options, model: { ...options.model, settings: { ...options.model.settings, unitSystem } } };
}

const RECT: P2[] = [[0, 0], [4000, 0], [4000, 3000], [0, 3000]];
const SHAFT: P2[] = [[500, 500], [1500, 500], [1500, 1500], [500, 1500]];

interface Spec {
  readonly outline?: readonly P2[];
  readonly holes?: readonly (readonly P2[])[];
  /** Extrusion depth, mm. */
  readonly height?: number;
  /** Where the space's placement sits in its storey, mm. */
  readonly z?: number;
  /** The quantity set's stated heights, mm, by name. */
  readonly stated?: Readonly<Record<string, number>>;
  readonly schema?: "IFC4" | "IFC2X3";
  /** The storey's placement turned this many degrees about the vertical. */
  readonly storeyTurnDeg?: number;
  /** The extrusion's direction; absent: straight up. */
  readonly along?: P3;
}

/** A profile with holes, as IfcArbitraryProfileDefWithVoids. */
function holed(f: IfcText, outline: readonly P2[], holes: readonly (readonly P2[])[]): number {
  const curve = (pts: readonly P2[]) => f.add("IFCPOLYLINE", `(${[...pts, pts[0]!].map(([x, y]) => `#${f.pt(x, y)}`).join(",")})`);
  return f.add("IFCARBITRARYPROFILEDEFWITHVOIDS", `.AREA.,$,#${curve(outline)},(${holes.map((h) => `#${curve(h)}`).join(",")})`);
}

/** A file with Level 1 at 3 m and Level 2 at 6 m, and one space "101" in Level 1. */
function file(spec: Spec = {}): string {
  const f = IfcText.start();
  const schema = spec.schema ?? "IFC4";
  const turn = ((spec.storeyTurnDeg ?? 0) * Math.PI) / 180;
  for (const lv of LEVELS) {
    const p = f.place(null, f.axis3([0, 0, lv.elevationMm], [0, 0, 1], [Math.cos(turn), Math.sin(turn), 0]));
    const s = f.add("IFCBUILDINGSTOREY", `${f.guid()},$,'${lv.name}',$,$,#${p},$,$,.ELEMENT.,${lv.elevationMm}.`);
    f.storeyPlacements.set(lv.name, p);
    f.storeys.set(lv.name, s);
    f.add("IFCRELAGGREGATES", `${f.guid()},$,$,$,#${f.project},(#${s})`);
  }
  const outline = spec.outline ?? RECT;
  const profile = spec.holes?.length ? holed(f, outline, spec.holes) : f.polygon(outline);
  const sp = f.product("Level 1", "IFCSPACE", "101", [0, 0, spec.z ?? 0], f.body([f.extrude(profile, spec.height ?? 2700, null, spec.along ?? [0, 0, 1])]), ".ELEMENT.,.INTERNAL.,$", { tag: "Office" });
  if (spec.stated) {
    const qs = Object.entries(spec.stated).map(([name, mm]) => `#${f.add("IFCQUANTITYLENGTH", schema === "IFC2X3" ? `'${name}',$,$,${mm}.` : `'${name}',$,$,${mm}.,$`)}`);
    const set = f.add("IFCELEMENTQUANTITY", `${f.guid()},$,'${schema === "IFC2X3" ? "BaseQuantities" : "Qto_SpaceBaseQuantities"}',$,$,(${qs.join(",")})`);
    f.add("IFCRELDEFINESBYPROPERTIES", `${f.guid()},$,$,$,(#${sp}),#${set}`);
  }
  const text = f.text();
  return schema === "IFC2X3" ? text.replace("FILE_SCHEMA(('IFC4'))", "FILE_SCHEMA(('IFC2X3'))") : text;
}

const rooms = (plan: ReturnType<typeof importIfc>) => plan.records.filter((r): r is Room => r.kind === "room");
const reasons = (plan: ReturnType<typeof importIfc>) => plan.report.classes.flatMap((c) => c.linked.map((l) => l.reason));
const only = (plan: ReturnType<typeof importIfc>): Room => {
  const [r, ...rest] = rooms(plan);
  if (!r || rest.length > 0) throw new Error(`expected one room, got ${rooms(plan).length}: ${reasons(plan).join("; ")}`);
  return r;
};
const ngon = (n: number, r = 5000): P2[] => Array.from({ length: n }, (_, i) => [Math.round(r * Math.cos((2 * Math.PI * i) / n) * 1000) / 1000, Math.round(r * Math.sin((2 * Math.PI * i) / n) * 1000) / 1000] as P2);

describe("an imported room keeps its height and its floor's offset from the storey", () => {
  it("keeps a floor 450 mm above its storey and a 2.7 m body", () => {
    const room = only(importIfc(file({ z: 450, height: 2700 }), opts()));
    expect(roomBody(room)).toEqual({ floorOffsetMm: 450, heightMm: 2700 });
    expect(room.placement).toMatchObject({ kind: "area", levelId: "L1", offsetMm: 450, vertical: "bottom" });
  });

  it.each([-1, 1])("keeps only editable floor offsets in direction %i", (sign) => {
    const z = sign * 1_000_000;
    expect(roomBody(only(importIfc(file({ z }), opts()))).floorOffsetMm).toBe(z);
    const beyond = importIfc(file({ z: z + sign }), opts());
    expect(rooms(beyond)).toEqual([]);
    expect(reasons(beyond)).toEqual([expect.stringMatching(/floor.*offset/i)]);
  });

  it("keeps a floor below its storey (a sunken room)", () => {
    expect(roomBody(only(importIfc(file({ z: -400, height: 3200 }), opts())))).toEqual({ floorOffsetMm: -400, heightMm: 3200 });
  });

  it("keeps a room that rises through the storey above at its full height", () => {
    expect(roomBody(only(importIfc(file({ height: 6500 }), opts())))).toEqual({ floorOffsetMm: 0, heightMm: 6500 });
  });

  it("leaves a room on its storey with no placement of its own, as before", () => {
    const room = only(importIfc(file(), opts()));
    expect(room.placement).toBeUndefined();
    expect(room.heightMm).toBe(2700);
  });

  it("keeps height and offset under a storey turned 30°, its outline turned with it", () => {
    const room = only(importIfc(file({ z: 300, height: 2500, storeyTurnDeg: 30 }), opts()));
    expect(roomBody(room)).toEqual({ floorOffsetMm: 300, heightMm: 2500 });
    const c = Math.cos(Math.PI / 6);
    const s = Math.sin(Math.PI / 6);
    expect(room.outline).toContainEqual({ x: Math.round(4000 * c * 10) / 10, y: Math.round(4000 * s * 10) / 10 });
    expect(room.areaSqM).toBe(12);
  });

  it("keeps a room with a shaft, its hole and its body", () => {
    const room = only(importIfc(file({ holes: [SHAFT], z: 200, height: 2800 }), opts()));
    expect(roomBody(room)).toEqual({ floorOffsetMm: 200, heightMm: 2800 });
    expect(room.placement).toMatchObject({ offsetMm: 200, holes: [expect.any(Array)] });
    expect(room.areaSqM).toBe(11);
  });

  it("keeps a room whose body is a hair tall (0.1 mm), and stays linked on a 0 mm body with a true reason", () => {
    expect(only(importIfc(file({ height: 0.1 }), opts())).heightMm).toBe(0.1);
    const flat = importIfc(file({ height: 0 }), opts());
    expect(rooms(flat)).toEqual([]);
    expect(reasons(flat).join("; ")).toMatch(/0 mm|no height|flat/);
  });

  it.each(["IFC4", "IFC2X3"] as const)("%s: a stated height within 10 mm or 2 % of the body's adds no note; one past both is noted and the body wins", (schema) => {
    // 3 m body: 2 % is 60 mm, the wider of the two.
    const inside = importIfc(file({ schema, height: 3000, stated: { Height: 3059, FinishCeilingHeight: 2941 } }), opts());
    expect(roomBody(only(inside))).toEqual({ floorOffsetMm: 0, heightMm: 3000 });
    expect(inside.report.notes.filter((n) => /Height/.test(n))).toEqual([]);
    const outside = importIfc(file({ schema, height: 3000, stated: { Height: 3061 } }), opts());
    expect(only(outside).heightMm).toBe(3000);
    expect(outside.report.notes.filter((n) => /Height/.test(n))).toEqual([expect.stringMatching(/^101: its (Qto_SpaceBase|Base)Quantities Height is .*, but its body is .* tall; the body's height is kept$/)]);
  });

  it("uses 10 mm, not 2 %, on a low body: 400 mm agrees with 409 and not with 411", () => {
    expect(importIfc(file({ height: 400, stated: { FinishCeilingHeight: 409 } }), opts()).report.notes.filter((n) => /FinishCeilingHeight/.test(n))).toEqual([]);
    expect(importIfc(file({ height: 400, stated: { FinishCeilingHeight: 411 } }), opts()).report.notes.filter((n) => /FinishCeilingHeight/.test(n))).toHaveLength(1);
  });

  it("adds no note for a finish ceiling below the body (a false ceiling), on import or after a round trip", () => {
    const plan = importIfc(file({ height: 2700, stated: { FinishCeilingHeight: 2400 } }), opts());
    expect(only(plan).heightMm).toBe(2700);
    expect(plan.report.notes.filter((n) => /Height/.test(n))).toEqual([]);
    const model = landImport(hostModel(LEVELS), plan.records).model;
    const again = importIfc(exportIfc({ model, project: PROJECT, timeStamp: "2026-12-19T00:00:00" }).text, opts());
    expect(only(again).heightMm).toBe(2700);
    expect(again.report.notes.filter((n) => /Height/.test(n))).toEqual([]);
    // A finish ceiling above the body is still a disagreement.
    expect(importIfc(file({ height: 2700, stated: { FinishCeilingHeight: 3000 } }), opts()).report.notes.filter((n) => /FinishCeilingHeight/.test(n))).toHaveLength(1);
  });

  it("notes a negative extrusion depth, which IFC doesn't allow, and keeps the body as drawn, running down", () => {
    const plan = importIfc(file({ height: -2700 }), opts());
    expect(roomBody(only(plan))).toEqual({ floorOffsetMm: -2700, heightMm: 2700 });
    expect(plan.report.notes.filter((n) => /negative depth/.test(n))).toEqual(["101: its body is extruded by a negative depth, which IFC doesn't allow; it is read as drawn, running the other way from its profile"]);
    // A positive depth along a downward direction is valid IFC and says nothing.
    const down = importIfc(file({ z: 2700, height: 2700, along: [0, 0, -1] }), opts());
    expect(roomBody(only(down))).toEqual({ floorOffsetMm: 0, heightMm: 2700 });
    expect(down.report.notes.filter((n) => /negative depth/.test(n))).toEqual([]);
  });

  it("names the 100 m limit in the same units as the body's height", () => {
    const why = reasons(importIfc(file({ height: 100_001 }), opts())).join("; ");
    expect(why).toMatch(/^its body is .* tall, and a room here is at most .* tall$/);
    expect(why).not.toMatch(/\d m tall/);
  });

  it("keeps the height of a body extruded a hair off plumb (0.0000012, 0, 1)", () => {
    expect(roomBody(only(importIfc(file({ z: 100, height: 2700, along: [0.0000012, 0, 1] }), opts())))).toEqual({ floorOffsetMm: 100, heightMm: 2700 });
  });

  it("no longer says a room off its level sits on its level", () => {
    const plan = importIfc(file({ z: 450 }), opts());
    expect(plan.report.notes.filter((n) => /sits on its level/.test(n))).toEqual([]);
  });
});

describe("export, import, export keeps a room's height, floor offset and outline", () => {
  const landed = (text: string, levels = LEVELS): ModelState => {
    const plan = importIfc(text, opts(levels));
    return landImport(hostModel(levels), plan.records).model;
  };
  const roomsOf = (m: ModelState) => Object.values(m.elements).filter((e): e is Room => e.kind === "room");
  const shapeOf = (r: Room) => ({ outline: r.outline, areaSqM: r.areaSqM, body: roomBody(r), holes: r.placement?.kind === "area" ? r.placement.holes : undefined });
  /** Each IfcSpace's body: its extrusion's depth and its position's z, in mm. */
  function bodies(text: string): { depth: number; z: number }[] {
    const step = readStep(text);
    const at = (id: number) => step.entities.get(id)!;
    return ofType(step, "IFCSPACE").map((sp) => {
      const rep = at(refs(at(ref(sp, 6)), 2)[0]!);
      const solid = at(refs(rep, 3)[0]!);
      const origin = at(ref(at(ref(solid, 1)), 0));
      const coords = origin.args[0];
      const z = coords?.kind === "list" && coords.items[2]?.kind === "number" ? coords.items[2].value : 0;
      return { depth: num(solid, 3) ?? NaN, z };
    });
  }

  it.each([
    ["above its storey, with a shaft", { z: 450, height: 2700, holes: [SHAFT] }],
    ["below its storey", { z: -400, height: 3200 }],
    ["through the storey above", { height: 6500 }],
  ] as const)("%s", (_, spec) => {
    const first = landed(file(spec));
    const out1 = exportIfc({ model: first, project: PROJECT, timeStamp: "2026-12-19T00:00:00" });
    const again = landed(out1.text);
    expect(roomsOf(again).map(shapeOf)).toEqual(roomsOf(first).map(shapeOf));
    const out2 = exportIfc({ model: again, project: PROJECT, timeStamp: "2026-12-19T00:00:00" });
    expect(bodies(out2.text)).toEqual(bodies(out1.text));
    expect(bodies(out1.text)).toEqual([{ depth: spec.height, z: "z" in spec ? spec.z : 0 }]);
    expect(out1.report.warnings.filter((w) => /assumed 9 ft/.test(w))).toEqual([]);
  });

  it("a room drawn here, with no height stated, still sweeps level to level", () => {
    const m = landed(file());
    const id = roomsOf(m)[0]!.id;
    const { heightMm: _drop, ...drawn } = m.elements[id] as Room;
    const out = exportIfc({ model: { ...m, elements: { ...m.elements, [id]: drawn as BimElement } }, project: PROJECT, timeStamp: "2026-12-19T00:00:00" });
    expect(bodies(out.text)).toEqual([{ depth: 3000, z: 0 }]);
  });
});

describe("an edit after import, and undo", () => {
  it.each([
    { followed: false, omitted: false },
    { followed: true, omitted: false },
    { followed: false, omitted: true },
  ])("exports the edited room floor (space follows room: $followed, storey omitted: $omitted)", ({ followed, omitted }) => {
    const plan = importIfc(file({ z: 450, height: 2700 }), opts());
    const start = landImport({ ...hostModel(LEVELS), revision: asRevision(1), settings: DEFAULT_SETTINGS }, plan.records).model;
    const log = new Log(start);
    const room = only(plan);
    if (followed) log.ok({ type: "make_spaces_from_rooms", roomIds: [room.id] });
    log.ok({ type: "set_element_placement", elementId: room.id, placement: { kind: "area", levelId: "L2", outline: room.outline, offsetMm: 450, vertical: "bottom" } });

    // The writer leaves out a malformed storey, but it still has a known elevation.
    const model = omitted ? { ...log.head, elements: { ...log.head.elements, L2: { ...log.head.elements.L2, name: null } as unknown as BimElement } } : log.head;
    const consoleError = omitted ? jest.spyOn(console, "error").mockImplementation(() => {}) : null;
    const out = (() => {
      try {
        const result = exportIfc({ model, project: PROJECT, timeStamp: "2026-12-19T00:00:00" });
        if (consoleError) expect(consoleError).toHaveBeenCalled();
        return result;
      } finally {
        consoleError?.mockRestore();
      }
    })();
    const step = readStep(out.text);
    const at = (id: number) => step.entities.get(id)!;
    const guid = room.provenance?.ifcGlobalId;
    const space = ofType(step, "IFCSPACE").find((e) => e.args[0]?.kind === "string" && e.args[0].value === guid)!;
    const parent = ofType(step, "IFCRELAGGREGATES").find((e) => refs(e, 5).includes(space.id))!;
    const storey = at(ref(parent, 4));
    expect(storey.type).toBe(omitted ? "IFCBUILDING" : "IFCBUILDINGSTOREY");
    if (!omitted) expect(storey.args[2]).toMatchObject({ kind: "string", value: "Level 2" });
    if (followed) {
      const oldSpace = ofType(step, "IFCSPACE").find((e) => e.id !== space.id)!;
      expect(oldSpace.args[6]?.kind).toBe("null");
      const oldSets = ofType(step, "IFCRELDEFINESBYPROPERTIES").filter((e) => refs(e, 4).includes(oldSpace.id));
      expect(oldSets.map((e) => at(ref(e, 5)).type)).not.toContain("IFCELEMENTQUANTITY");
    }
    const { z, solid } = sweptBody(step, space);
    expect(z).toBe(6450);
    expect(num(solid, 3)).toBe(2700);

    if (omitted) return; // No exported storey to match this room to on a reimport.
    const again = rooms(importIfc(out.text, opts())).find((r) => r.provenance?.ifcGlobalId === guid)!;
    expect(again.placement).toMatchObject({ kind: "area", levelId: "L2", offsetMm: 450 });
    expect(roomBody(again)).toEqual({ floorOffsetMm: 450, heightMm: 2700 });
  });

  function sweptBody(step: ReturnType<typeof readStep>, space: ReturnType<typeof ofType>[number]) {
    const at = (id: number) => {
      const entity = step.entities.get(id);
      if (!entity) throw new Error(`Missing STEP entity #${id}`);
      return entity;
    };
    const zOfAxis = (axisId: number) => {
      const coords = at(ref(at(axisId), 0)).args[0];
      return coords?.kind === "list" && coords.items[2]?.kind === "number" ? coords.items[2].value : 0;
    };
    function zOfPlacement(id: number): number {
      if (id < 0) return 0;
      const p = at(id);
      return zOfAxis(ref(p, 1)) + zOfPlacement(ref(p, 0));
    }
    const rep = at(refs(at(ref(space, 6)), 2)[0] ?? -1);
    const solid = at(refs(rep, 3)[0] ?? -1);
    return { solid, z: zOfPlacement(ref(space, 5)) + zOfAxis(ref(solid, 1)) };
  }

  /** Each exported IfcSpace by its GlobalId: what it is grouped under, whether it has a body, and its stated floor area. */
  function spacesOf(text: string) {
    const step = readStep(text);
    const at = (id: number) => step.entities.get(id)!;
    const textAt = (e: ReturnType<typeof at>, i: number) => { const a = e.args[i]; return a?.kind === "string" ? a.value : null; };
    return new Map(ofType(step, "IFCSPACE").map((sp) => {
      const parent = at(ref(ofType(step, "IFCRELAGGREGATES").find((e) => refs(e, 5).includes(sp.id))!, 4));
      const areas = ofType(step, "IFCRELDEFINESBYPROPERTIES").filter((e) => refs(e, 4).includes(sp.id)).map((e) => at(ref(e, 5)))
        .filter((e) => e.type === "IFCELEMENTQUANTITY").flatMap((e) => refs(e, 5).map(at)).filter((e) => e.type === "IFCQUANTITYAREA");
      return [textAt(sp, 0), { under: textAt(parent, 2) ?? parent.type, body: sp.args[6]?.kind !== "null", areaSqM: areas[0] ? num(areas[0], 3) : null }];
    }));
  }
  const guidOf = (text: string, name: string) => {
    const sp = ofType(readStep(text), "IFCSPACE").find((e) => e.args[7]?.kind === "string" && e.args[7].value === name)!;
    return sp.args[0]?.kind === "string" ? sp.args[0].value : null;
  };
  /** Two 3 x 4 m rooms on Level 1, "a" 450 mm above it with an area placement and "b" drawn here, and spaces over them. */
  function twoRooms(spaces: readonly { readonly id: string; readonly roomIds: readonly string[]; readonly levelId?: string }[], withShaft = false): ModelState {
    const start = landImport({ ...hostModel(LEVELS), revision: asRevision(1), settings: DEFAULT_SETTINGS }, importIfc(file({ z: 450, ...(withShaft ? { holes: [SHAFT] } : {}) }), opts()).records).model;
    const a = Object.values(start.elements).find((e): e is Room => e.kind === "room")!;
    const { placement: _placement, heightMm: _height, provenance: _provenance, ...plain } = a;
    const b = { ...plain, id: "b" as Room["id"], number: "102", name: "Room b", outline: a.outline.map(({ x, y }) => ({ x: x + 5000, y })) };
    const made = spaces.map(({ id, roomIds, levelId }) => ({
      id, kind: "space", partition: a.partition, number: id, name: `Space ${id}`, ...(levelId ? { levelId } : {}),
      bounds: { kind: "rooms", roomIds: roomIds.map((r) => (r === "a" ? a.id : r)) }, origin: { kind: "manual" },
    } as unknown as BimElement));
    return { ...start, elements: { ...start.elements, [a.id]: { ...a, name: "Room a" }, b, ...Object.fromEntries(made.map((s) => [s.id, s])) } };
  }
  const written = (model: ModelState) => {
    const text = exportIfc({ model, project: PROJECT, timeStamp: "2026-12-21T00:00:00" }).text;
    const all = spacesOf(text);
    return (name: string) => all.get(guidOf(text, name));
  };

  it("leaves only the rooms still on its storey in a space whose rooms are on different storeys", () => {
    const start = twoRooms([{ id: "s", roomIds: ["a", "b"], levelId: "L1" }]);
    const before = written(start);
    expect(before("Space s")).toEqual({ under: "Level 1", body: false, areaSqM: 24 });
    expect([before("Room a")?.under, before("Room b")?.under]).toEqual(["s", "s"]);
    const log = new Log(start);
    const a = Object.values(start.elements).find((e): e is Room => e.kind === "room" && e.name === "Room a")!;
    log.ok({ type: "set_element_placement", elementId: a.id, placement: { kind: "area", levelId: "L2", outline: a.outline, offsetMm: 450, vertical: "bottom" } });
    const after = written(log.head);
    // One room left, so the space takes that room's outline as its body, and its area alone.
    expect(after("Space s")).toEqual({ under: "Level 1", body: true, areaSqM: 12 });
    expect(after("Room a")?.under).toBe("Level 2");
    expect(after("Room b")?.under).toBe("s");
  });

  it("keeps a room that never moved in its space, and the space's body and area", () => {
    const same = written(twoRooms([{ id: "s", roomIds: ["a"], levelId: "L1" }]));
    expect(same("Space s")).toEqual({ under: "Level 1", body: true, areaSqM: 12 });
    expect(same("Room a")?.under).toBe("s");
    // A space typed into a table has no level of its own to disagree with its room's.
    const unlevelled = written(twoRooms([{ id: "s", roomIds: ["a"] }]));
    expect(unlevelled("Space s")).toMatchObject({ body: true, areaSqM: 12 });
    expect(unlevelled("Room a")?.under).toBe("s");
  });

  it("places a space without a level at its only room's actual floor, keeping its shaft", () => {
    const start = twoRooms([{ id: "s", roomIds: ["a"] }], true);
    const text = exportIfc({ model: start, project: PROJECT, timeStamp: "2026-12-21T00:00:00" }).text;
    const step = readStep(text);
    const guid = guidOf(text, "Space s");
    const parent = ofType(step, "IFCSPACE").find((e) => e.args[0]?.kind === "string" && e.args[0].value === guid);
    if (!parent) throw new Error("Missing parent space");
    const { solid, z } = sweptBody(step, parent);
    expect(z).toBe(3450);
    const profile = step.entities.get(ref(solid, 0));
    expect(profile?.type).toBe("IFCARBITRARYPROFILEDEFWITHVOIDS");
    expect(profile && refs(profile, 3)).toHaveLength(1);
    expect(spacesOf(text).get(guid)).toEqual({ under: "Level 1", body: true, areaSqM: 11 });
  });

  it("keeps the area of each space that follows the same room, though the room is grouped under one", () => {
    const shared = written(twoRooms([{ id: "s", roomIds: ["b"], levelId: "L1" }, { id: "t", roomIds: ["b"], levelId: "L1" }]));
    expect(shared("Space s")).toEqual({ under: "Level 1", body: true, areaSqM: 12 });
    expect(shared("Space t")).toEqual({ under: "Level 1", body: true, areaSqM: 12 });
  });

  it("keeps a room in its space when their storey is left out of the file", () => {
    const model = twoRooms([{ id: "s", roomIds: ["a"], levelId: "L1" }]);
    const quiet = jest.spyOn(console, "error").mockImplementation(() => {});
    try {
      const out = written({ ...model, elements: { ...model.elements, L1: { ...model.elements.L1, name: null } as unknown as BimElement } });
      expect(out("Space s")).toMatchObject({ body: true, areaSqM: 12 });
      expect(out("Room a")?.under).toBe("s");
    } finally {
      quiet.mockRestore();
    }
  });

  it("keeps the height through a move of its floor and outline, and undo brings the imported room back", () => {
    const plan = importIfc(file({ z: 450, height: 2700 }), opts());
    const start = landImport({ ...hostModel(LEVELS), revision: asRevision(1), settings: DEFAULT_SETTINGS }, plan.records).model;
    const log = new Log(start);
    const room = Object.values(start.elements).find((e): e is Room => e.kind === "room")!;
    const moved = RECT.map(([x, y]) => ({ x: x + 1000, y }));
    const cs = log.ok({ type: "set_element_placement", elementId: room.id, placement: { kind: "area", levelId: "L1", outline: moved, offsetMm: -150, vertical: "bottom" } });
    const after = log.head.elements[room.id] as Room;
    expect(roomBody(after)).toEqual({ floorOffsetMm: -150, heightMm: 2700 });
    expect(after.outline[0]).toEqual({ x: 1000, y: 0 });
    log.ok({ type: "undo", revision: cs.revision });
    expect(log.head.elements[room.id]).toMatchObject({ heightMm: 2700, outline: room.outline, placement: room.placement });
  });
});

describe("a room over the point limit gets a true reason, or comes in cut to fewer corners within tolerance", () => {
  const max = ROOM_OUTLINE_MAX_POINTS;

  it(`converts an outline of exactly ${max} corners as drawn, with no note`, () => {
    const plan = importIfc(file({ outline: ngon(max) }), opts());
    expect(only(plan).outline).toHaveLength(max);
    expect(plan.report.notes.filter((n) => /corners/.test(n))).toEqual([]);
  });

  it.each([max + 1, 3000, 12_000])("cuts an outline of %i corners to at most the limit, within 10 mm and 2 %, with a note", (n) => {
    const plan = importIfc(file({ outline: ngon(n), z: 100 }), optsIn("metric"));
    const room = only(plan);
    expect(room.outline.length).toBeLessThanOrEqual(max);
    expect(room.outline.length).toBeGreaterThan(8);
    expect(roomBody(room)).toEqual({ floorOffsetMm: 100, heightMm: 2700 });
    const circle = Math.PI * 25;
    expect(Math.abs(room.areaSqM - circle) / circle).toBeLessThan(0.02);
    expect(plan.report.notes.filter((n2) => /corners/.test(n2))).toEqual([expect.stringMatching(new RegExp(`^101: its outline had ${n.toLocaleString("en-US")} corners, more than the ${max.toLocaleString("en-US")} a room here takes; it came in with [\\d,]+, every corner of the file's within [\\d.]+ mm of it and its area within [\\d.]+ %$`))]);
  });

  it("lands a cut room that its placement edit takes back unchanged", () => {
    const plan = importIfc(file({ outline: ngon(3000) }), optsIn("imperial"));
    expect(plan.report.notes).toContainEqual(expect.stringMatching(/every corner of the file's within [\d.]+" of it/));
    const room = only(plan);
    const log = new Log(landImport({ ...hostModel(LEVELS), revision: asRevision(1), settings: DEFAULT_SETTINGS }, plan.records).model);
    log.ok({ type: "set_element_placement", elementId: room.id, placement: { kind: "area", levelId: "L1", outline: room.outline, offsetMm: 0, vertical: "bottom" } });
    expect((log.head.elements[room.id] as Room).outline).toEqual(room.outline);
  });

  it.each([["metric", "10 mm"], ["imperial", '0.394"']] as const)("keeps an unsimplifiable room linked and names the count and limit in %s units", (units, limit) => {
    // A saw-tooth edge, 50 mm teeth: no corner is within 10 mm of a straighter line.
    const teeth = 2600;
    const saw: P2[] = [[0, -1000], ...Array.from({ length: teeth }, (_, i): P2 => [i * 10, i % 2 === 0 ? 0 : 50]), [teeth * 10, -1000]];
    const plan = importIfc(file({ outline: saw }), optsIn(units));
    expect(rooms(plan)).toEqual([]);
    expect(reasons(plan)).toEqual([`its outline has ${(teeth + 2).toLocaleString("en-US")} corners, and a room here takes ${max.toLocaleString("en-US")} at most; it can't be cut to that while keeping every corner within ${limit} and its area within 2 %`]);
  });

  it("cuts a hole with too many corners the same way", () => {
    const hole = ngon(2500, 800).map(([x, y]): P2 => [x + 2000, y + 1500]).reverse();
    const room = only(importIfc(file({ holes: [hole] }), opts()));
    const kept = room.placement?.kind === "area" ? room.placement.holes ?? [] : [];
    expect(kept).toHaveLength(1);
    expect(kept[0]!.length).toBeLessThanOrEqual(max);
  });

  it("mends a near-duplicate corner that turns back on itself, within tolerance, with a note", () => {
    // Up the east side to 3000, back 3 mm, then west: as drawn the outline touches itself.
    const plan = importIfc(file({ outline: [[0, 0], [4000, 0], [4000, 3000], [4000, 2997], [0, 3000]] }), opts());
    const room = only(plan);
    expect(room.outline).toHaveLength(4);
    expect(plan.report.notes).toContainEqual(expect.stringMatching(/^101: its outline had 5 corners, some on a straight line or a hair from one another; it came in with 4/));
  });

  it("still says an outline crosses itself when no cut within 10 mm mends it", () => {
    const plan = importIfc(file({ outline: [[0, 0], [4000, 3000], [4000, 0], [0, 3000]] }), opts());
    expect(reasons(plan)).toEqual(["its outline crosses itself"]);
  });
});

describe("a room drawn as more faces than the reader searches says the count and the limit", () => {
  /** A faceted brep of `outline` pushed up 2.5 m. */
  function brepRoom(outline: readonly P2[]): string {
    const f = IfcText.start();
    f.storey("Level 1", 3000);
    const n = outline.length;
    const faces: P3[][] = [[...outline].reverse().map(([x, y]): P3 => [x, y, 0]), outline.map(([x, y]): P3 => [x, y, 2500]), ...outline.map(([x, y], i): P3[] => {
      const [nx, ny] = outline[(i + 1) % n]!;
      return [[x, y, 0], [nx, ny, 0], [nx, ny, 2500], [x, y, 2500]];
    })];
    const ids = faces.map((pts) => f.add("IFCFACE", `(#${f.add("IFCFACEOUTERBOUND", `#${f.add("IFCPOLYLOOP", `(${pts.map(([x, y, z]) => `#${f.pt(x, y, z)}`).join(",")})`)},.T.`)})`));
    const b = f.add("IFCFACETEDBREP", `#${f.add("IFCCLOSEDSHELL", `(${ids.map((id) => `#${id}`).join(",")})`)}`);
    f.product("Level 1", "IFCSPACE", "101", [0, 0, 0], f.body([b], "Body", "Brep"), ".ELEMENT.,.INTERNAL.,$");
    return f.text();
  }

  it("converts a brep room of 254 sides (256 faces), at the limit", () => {
    expect(only(importIfc(brepRoom(ngon(254)), opts())).heightMm).toBe(2500);
  });

  it("keeps a brep room of 255 sides (257 faces) linked, naming 257 and 256", () => {
    expect(reasons(importIfc(brepRoom(ngon(255)), opts()))).toEqual(["its shape is a body of 257 faces, more than the 256 searched for a prism"]);
  });

  it("names thousands of faces the same way", () => {
    expect(reasons(importIfc(brepRoom(ngon(3000)), opts()))).toEqual(["its shape is a body of 3,002 faces, more than the 256 searched for a prism"]);
  });
});
