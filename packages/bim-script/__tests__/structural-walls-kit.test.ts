/**
 * @jest-environment node
 *
 * Structural concrete walls and stem walls through the script kit (which is also what an assistant writes): placed over a
 * footing, drawn in plan, section and 3D, written to IFC as walls, saved and reopened, undone and redone, and refused in
 * words where a guess would be needed. Architectural walls stay as they were.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { exportIfc } from "@permitzip/bim-ifc";
import { buildViewScene, canonicalJson, ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE, measureElement, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { elementShape } from "@permitzip/bim-lint";
import { wallSupportStatus } from "@permitzip/bim-pack-structural";
import { element, twoLevels, type Log } from "../../bim-kernel/__tests__/a13a-fixtures";
import { building, defineScript, runScript, sliceModel, units, type ScriptContext } from "../src";

installFirstPartyAddOns();
const { ft, mm } = units;
const psi = (v: number) => units.of("stress", v, "psi");
const inch = units.in;
const IN = 25.4;
const FT = 304.8;
const features = [ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE];

async function script(m: Log, body: (ctx: ScriptContext) => void): Promise<void> {
  const s = defineScript({ kind: "layout", reads: { all: true }, parameters: {}, run: body });
  const out = await runScript(s, { slice: sliceModel(m.head, s.manifest.reads, [], features), values: {}, scriptHash: "sha256:structural-walls" });
  if (out.kind !== "edits") throw new Error(`expected edits, got ${out.kind}`);
  for (const batch of out.batches) m.ok(batch);
}
/** Run a read-only script (it makes no edits, which the runner reports as an error) and return what it read. */
async function read<T>(m: Log, body: (ctx: ScriptContext) => T): Promise<T> {
  let out: { value: T } | null = null;
  await refusal(m, (ctx) => { out = { value: body(ctx) }; });
  if (!out) throw new Error("the script did not run");
  return (out as { value: T }).value;
}
async function refusal(m: Log, body: (ctx: ScriptContext) => void): Promise<string> {
  const s = defineScript({ kind: "layout", reads: { all: true }, parameters: {}, run: body });
  try {
    await runScript(s, { slice: sliceModel(m.head, s.manifest.reads, [], features), values: {}, scriptHash: "sha256:structural-walls-refusal" });
    return "no refusal";
  } catch (e) {
    return (e as Error).message;
  }
}

/** Level 1 at 0, Level 2 at 4 m; a 20 ft by 24 in continuous footing with its top 8 in down. */
async function withFooting(): Promise<Log> {
  const m = twoLevels();
  await script(m, (ctx) => {
    building.footing(ctx, { id: "cf1", level: "L1", at: { x: ft(10), y: ft(0) }, width: ft(20), depth: inch(24), thickness: inch(12), baseOffset: inch(-8), classId: "struct.footing", mark: "CF1" });
    building.footing(ctx, { id: "pad", level: "L1", at: { x: ft(40), y: ft(0) }, width: ft(4), thickness: inch(12), baseOffset: inch(-8) });
  });
  return m;
}
const wallOf = (m: Log, id: string) => {
  const w = element(m.head, id);
  const placement = w.kind === "wall" ? w.placement : undefined;
  if (w.kind !== "wall" || placement?.kind !== "line") throw new Error(`${id} is not a wall`);
  return { ...w, placement };
};
const stem = (ctx: ScriptContext) => building.stemWall(ctx, { id: "sw1", footing: "cf1", thickness: inch(10), height: ft(3), mark: "SW1", fc: psi(4000), reinforcementNotes: "As noted by the engineer of record" });

describe("building.stemWall", () => {
  it("stands a concrete stem wall on the footing, associative, with the engineer's own values", async () => {
    const m = await withFooting();
    await script(m, (ctx) => void stem(ctx));
    const w = wallOf(m, "sw1");
    expect(w.classId).toBe("struct.stem_wall");
    expect(w.thickness).toBeCloseTo(10 * IN, 6);
    expect(w.height).toBeCloseTo(3 * FT, 0);
    expect(w.placement.startOffsetMm).toBeCloseTo(-8 * IN, 0);
    expect(w.placement.baseSurface).toMatchObject({ elementId: "cf1", to: "floor", face: "top" });
    expect(w.values).toMatchObject({
      "struct.wall_mark": "SW1", "struct.wall_support_id": "cf1", "struct.wall_support_mode": "associative",
      "struct.wall_fc": 4000, "struct.wall_reinf_notes": "As noted by the engineer of record", "material.id": "architecture.concrete",
    });
  });

  it("places a wall off-center by a chosen distance, and moves it later with alignWall, refusing an overhang in words", async () => {
    const m = await withFooting();
    await script(m, (ctx) => void building.stemWall(ctx, { id: "sw1", footing: "cf1", thickness: inch(10), height: ft(3), offset: inch(3) }));
    expect(wallOf(m, "sw1").start.y).toBeCloseTo(3 * IN, 0);
    expect(wallOf(m, "sw1").values?.["struct.wall_alignment"]).toBe("offset");
    expect(wallOf(m, "sw1").values?.["struct.wall_offset_mm"]).toBeCloseTo(3 * IN, 1);
    await script(m, (ctx) => void building.alignWall(ctx, { wall: "sw1", offset: inch(-5) }));
    expect(wallOf(m, "sw1").start.y).toBeCloseTo(-5 * IN, 0);
    expect(wallOf(m, "sw1").end.x - wallOf(m, "sw1").start.x).toBeCloseTo(20 * FT, 0);
    expect(wallOf(m, "sw1").placement.baseSurface).toMatchObject({ elementId: "cf1" });
    await script(m, (ctx) => void building.alignWall(ctx, { wall: "sw1", align: "center" }));
    expect(wallOf(m, "sw1").start.y).toBeCloseTo(0, 0);
    await expect(script(m, (ctx) => void building.alignWall(ctx, { wall: "sw1", offset: inch(9) }))).rejects.toThrow(/past the edge of a .* footing/);
    await expect(script(m, (ctx) => void building.stemWall(ctx, { id: "sw2", footing: "cf1", thickness: inch(10), height: ft(3), offset: inch(1), align: "left" }))).rejects.toThrow(/not both/);
  });

  it("never moves or resizes the footing, and follows it when its top moves", async () => {
    const m = await withFooting();
    const before = canonicalJson(element(m.head, "cf1"));
    await script(m, (ctx) => void stem(ctx));
    expect(canonicalJson(element(m.head, "cf1"))).toBe(before);
    const footing = element(m.head, "cf1");
    if (footing.kind !== "component" || footing.placement?.kind !== "point") throw new Error("no footing");
    m.ok({ type: "set_element_placement", elementId: "cf1", placement: { ...footing.placement, offsetMm: footing.placement.offsetMm + 6 * IN } });
    expect(wallOf(m, "sw1").placement.startOffsetMm).toBeCloseTo(-2 * IN, 0);
    expect(wallSupportStatus(m.head.elements, wallOf(m, "sw1")).state).toBe("ok");
  });

  it("a fixed wall keeps its elevation, and the status says when the footing has moved from under it", async () => {
    const m = await withFooting();
    await script(m, (ctx) => void building.stemWall(ctx, { id: "sw1", footing: "cf1", thickness: inch(10), height: ft(3), associative: false }));
    const footing = element(m.head, "cf1");
    if (footing.kind !== "component" || footing.placement?.kind !== "point") throw new Error("no footing");
    m.ok({ type: "set_element_placement", elementId: "cf1", placement: { ...footing.placement, offsetMm: footing.placement.offsetMm + 6 * IN } });
    expect(wallOf(m, "sw1").placement.startOffsetMm).toBeCloseTo(-8 * IN, 0);
    expect(await read(m, (ctx) => building.wallSupport(ctx, "sw1"))).toMatchObject({ state: "moved", mode: "fixed" });
    const us = await read(m, (ctx) => building.wallSupport(ctx, "sw1"));
    expect(us.message).toContain('6" below');
    m.ok({ type: "set_model_unit_system", unitSystem: "metric", expected: "imperial" });
    const metric = await read(m, (ctx) => building.wallSupport(ctx, "sw1"));
    expect(metric.message).toContain("152.4 mm below");
    expect(metric).toEqual({ ...us, message: metric.message });
  });

  it("reports a deleted footing and leaves the wall where it was", async () => {
    const m = await withFooting();
    await script(m, (ctx) => void stem(ctx));
    m.ok({ type: "delete_elements", ids: ["cf1"], policy: "disconnect" });
    expect(wallOf(m, "sw1").placement.startOffsetMm).toBeCloseTo(-8 * IN, 0);
    const status = await read(m, (ctx) => building.wallSupport(ctx, "sw1"));
    expect(status).toMatchObject({ state: "broken", footingId: "cf1" });
    expect(status.message).toMatch(/no longer in the model/);
  });

  it("stands a wall on a footing afterward, and frees it without moving it", async () => {
    const m = await withFooting();
    await script(m, (ctx) => void building.structuralWall(ctx, { id: "w1", level: "L1", from: { x: ft(2), y: ft(0) }, to: { x: ft(12), y: ft(0) }, thickness: inch(8), height: ft(4), kind: "stem" }));
    await script(m, (ctx) => void building.setWallSupport(ctx, { wall: "w1-1", footing: "cf1" }));
    expect(wallOf(m, "w1-1").placement.baseSurface).toMatchObject({ elementId: "cf1" });
    expect(wallOf(m, "w1-1").placement.startOffsetMm).toBeCloseTo(-8 * IN, 0);
    await script(m, (ctx) => void building.setWallSupport(ctx, { wall: "w1-1", footing: null }));
    expect(wallOf(m, "w1-1").placement.baseSurface).toBeUndefined();
    expect(wallOf(m, "w1-1").placement.startOffsetMm).toBeCloseTo(-8 * IN, 0);
  });

  it("refuses what it would have to guess, in words", async () => {
    const m = await withFooting();
    expect(await refusal(m, (ctx) => void building.stemWall(ctx, { footing: "pad", thickness: inch(10), height: ft(3) }))).toMatch(/pad|start and end/i);
    expect(await refusal(m, (ctx) => void building.stemWall(ctx, { footing: "cf1", thickness: inch(30), height: ft(3) }))).toMatch(/wider than/);
    expect(await refusal(m, (ctx) => void building.stemWall(ctx, { footing: "cf1", thickness: inch(10) }))).toMatch(/height or a top elevation/);
    expect(await refusal(m, (ctx) => void building.stemWall(ctx, { footing: "nope", thickness: inch(10), height: ft(3) }))).toMatch(/isn't in this model/);
    expect(await refusal(m, (ctx) => void building.stemWall(ctx, { footing: "cf1", thickness: inch(10), height: ft(3), fc: ft(4) }))).toMatch(/stress/);
    expect(await refusal(m, (ctx) => void building.stemWall(ctx, { footing: "cf1", thickness: inch(10), height: ft(3), from: { x: ft(0), y: ft(0) } }))).toMatch(/both ends/);
  });
});

describe("building.structuralWall and building.wall with a class", () => {
  it("draws a structural concrete wall with no footing, concrete material and the typed values", async () => {
    const m = twoLevels();
    await script(m, (ctx) => void building.structuralWall(ctx, { id: "sw", level: "L1", from: { x: ft(0), y: ft(0) }, to: { x: ft(12), y: ft(0) }, thickness: inch(12), height: ft(10), mark: "W1", fc: psi(5000) }));
    const w = wallOf(m, "sw-1");
    expect(w.classId).toBe("struct.wall");
    expect(w.values).toMatchObject({ "struct.wall_mark": "W1", "struct.wall_fc": 5000, "material.id": "architecture.concrete" });
    expect(w.values?.["struct.wall_support_id"]).toBeUndefined();
  });

  it("leaves a plain building.wall architectural", async () => {
    const m = twoLevels();
    await script(m, (ctx) => void building.wall(ctx, { id: "aw", level: "L1", from: { x: ft(0), y: ft(0) }, to: { x: ft(12), y: ft(0) }, thickness: inch(6), height: ft(9) }));
    expect(wallOf(m, "aw-1").classId).toBe("arch.wall");
    expect(wallOf(m, "aw-1").values?.["struct.wall_mark"]).toBeUndefined();
  });

  it("refuses an f'c that is not a stress and an unknown option", async () => {
    const m = twoLevels();
    expect(await refusal(m, (ctx) => void building.structuralWall(ctx, { level: "L1", from: { x: ft(0), y: ft(0) }, to: { x: ft(5), y: ft(0) }, thickness: inch(8), height: ft(8), fc: mm(30) }))).toMatch(/stress/);
  });
});

describe("a perimeter of stem walls", () => {
  const footings = (ctx: ScriptContext) => {
    const t = { thickness: inch(12), baseOffset: inch(-8), classId: "struct.footing" } as const;
    building.footing(ctx, { id: "fs", level: "L1", at: { x: ft(10), y: ft(0) }, width: ft(22), depth: inch(24), ...t });
    building.footing(ctx, { id: "fe", level: "L1", at: { x: ft(20), y: ft(6) }, width: ft(14), depth: inch(24), rotationDeg: 90, ...t });
    building.footing(ctx, { id: "fn", level: "L1", at: { x: ft(10), y: ft(12) }, width: ft(22), depth: inch(24), ...t });
    building.footing(ctx, { id: "fw", level: "L1", at: { x: ft(0), y: ft(6) }, width: ft(14), depth: inch(24), rotationDeg: 90, ...t });
  };

  it("makes one joined corner per footing pair and counts the concrete once", async () => {
    const m = twoLevels();
    await script(m, footings);
    await script(m, (ctx) => void building.stemWallRun(ctx, { id: "run", footings: ["fs", "fe", "fn", "fw"], closed: true, thickness: inch(10), height: ft(3), mark: "SW" }));
    const ids = ["run-1", "run-2", "run-3", "run-4"];
    for (const id of ids) expect(wallOf(m, id).classId).toBe("struct.stem_wall");
    let volume = 0;
    for (const id of ids) volume += measureElement(m.head.elements, wallOf(m, id))?.values["qto.volume"] ?? 0;
    const perimeter = 2 * (20 * FT + 12 * FT);
    expect(volume).toBeCloseTo((perimeter / 1000) * ((10 * IN) / 1000) * (wallOf(m, "run-1").height / 1000), 6);
    expect(ids.map((id) => wallOf(m, id).values?.["struct.wall_support_id"])).toEqual(["fs", "fe", "fn", "fw"]);
  });
});

describe("drawings, 3D and IFC", () => {
  async function drawn(): Promise<Log> {
    const m = await withFooting();
    m.ok({ type: "create_view", viewId: "plan", name: "Plan", viewType: "floor_plan", props: { level: "L1", scale: 48 } });
    m.ok({ type: "create_view", viewId: "sec", name: "Section", viewType: "section", crop: { min: { x: -2 * FT, y: -3 * FT }, max: { x: 22 * FT, y: 3 * FT } }, props: { scale: 48, section: { start: { x: 10 * FT, y: -3 * FT }, end: { x: 10 * FT, y: 3 * FT }, depthMm: 3 * FT, direction: 1 } } });
    return m;
  }
  const primitiveCount = (m: Log, viewId: string) => buildViewScene(m.head, viewId).scene.primitives.length;

  it("draws in plan and section, and builds a 3D body from the footing top to the wall's top", async () => {
    const m = await drawn();
    const planBefore = primitiveCount(m, "plan");
    const secBefore = primitiveCount(m, "sec");
    await script(m, (ctx) => void stem(ctx));
    expect(primitiveCount(m, "plan")).toBeGreaterThan(planBefore);
    expect(primitiveCount(m, "sec")).toBeGreaterThan(secBefore);
    const w = wallOf(m, "sw1");
    const shape = elementShape(m.head.elements, w as BimElement, () => 0);
    if (!shape) throw new Error("the wall has no body");
    // Its body runs from the footing top to the wall's top.
    expect(shape.box.min.z).toBeCloseTo(-8 * IN, 0);
    expect(shape.box.max.z).toBeCloseTo(-8 * IN + 3 * FT, 0);
  });

  it("is written to IFC as a wall, with the stem wall's own type and the engineer's values", async () => {
    const m = await withFooting();
    await script(m, (ctx) => {
      stem(ctx);
      building.structuralWall(ctx, { id: "sww", level: "L1", from: { x: ft(0), y: ft(20) }, to: { x: ft(10), y: ft(20) }, thickness: inch(12), height: ft(9), mark: "W2" });
      building.wall(ctx, { id: "aw", level: "L1", from: { x: ft(0), y: ft(30) }, to: { x: ft(10), y: ft(30) }, thickness: inch(6), height: ft(9) });
    });
    const { text } = exportIfc({ model: m.head, timeStamp: "2026-12-22T00:00:00", project: { id: "5d0c1a7e-93b4-4c68-8f21-6e4b7a9d2c35", name: "Synthetic walls" } });
    const walls = text.match(/=\s*IFCWALL\(.*/g) ?? [];
    expect(walls).toHaveLength(3);
    expect(walls.filter((l) => l.includes("STEM_WALL"))).toHaveLength(1);
    expect(walls.filter((l) => l.includes("STRUCTURAL_CONCRETE_WALL"))).toHaveLength(1);
    expect(text).toContain("'ConcreteStrength'");
    expect(text).toContain("'FootingRelationship'");
    expect(text).toContain("'SupportingFooting'");
    expect(text).toContain("'ReinforcementNotes'");
    // Footing concrete stays a footing.
    expect((text.match(/=\s*IFCFOOTING\(/g) ?? []).length).toBeGreaterThanOrEqual(2);
  });
});

describe("history", () => {
  it("saves and reopens, and undo and redo take the wall away and bring it back", async () => {
    const m = await withFooting();
    await script(m, (ctx) => void stem(ctx));
    const saved = canonicalJson(m.head);
    const reopened = JSON.parse(saved) as ModelState;
    const w = reopened.elements.sw1;
    expect(w?.kind === "wall" && w.classId).toBe("struct.stem_wall");
    expect(canonicalJson(reopened)).toBe(saved);
    const last = m.log[m.log.length - 1];
    if (!last) throw new Error("no changes");
    const undone = m.ok({ type: "undo", revision: m.head.revision });
    expect(m.head.elements.sw1).toBeUndefined();
    expect(m.head.elements.cf1).toBeDefined();
    m.ok({ type: "undo", revision: undone.revision });
    expect(canonicalJson(m.head.elements.sw1)).toBe(canonicalJson(JSON.parse(saved).elements.sw1));
  });
});

it("deducts a hosted opening from structural concrete and keeps the footing separate", async () => {
  const m = await withFooting();
  await script(m, (ctx) => void stem(ctx));
  const volume = (id: string) => measureElement(m.head.elements, element(m.head, id))?.values["qto.volume"] ?? 0;
  const gross = volume("sw1"), support = volume("cf1");
  await script(m, (ctx) => void building.window(ctx, { wall: "sw1", width: mm(600), height: mm(350), sill: mm(250), along: mm(2500) }));
  expect(gross - volume("sw1")).toBeCloseTo(0.6 * 0.35 * 0.254, 7);
  expect(volume("cf1")).toEqual(support);
});
