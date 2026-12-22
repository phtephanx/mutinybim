/**
 * @jest-environment node
 *
 * Structural concrete walls and stem walls. Before: a concrete wall on a footing was an architectural wall with a base
 * typed in by hand, no structural class, no record of the footing it stands on, no follow when the footing's top moved,
 * and no word when the footing was deleted.
 *
 * Fails on the code before it: the classes, their values, the footing's top face, the planners and the lint rule did not exist.
 */
import { DEFAULT_SETTINGS, asElementId, executeCommand, measureElement, surfaceFaceKinds, surfaceFaceRow, takeoffTotals, withUpgradePolicy, type BimElement, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { buildClassIndex, activeClassRegistry } from "@permitzip/bim-kernel/registry";
import { installedFirstPartyPacks, PackSet, runPackLint, withPackSet } from "@permitzip/bim-pack";
import {
  STRUCTURAL_CLASSES, STRUCT_PARAMETER_SET, planStemWall, planStemWallPerimeter, planWallAlignment, planWallSupport, wallSupportStatus, footingRun, isStructuralWall,
  type StemWallInput,
} from "../src";

const FT = 304.8;
const IN = 25.4;
const SET = PackSet.create([...installedFirstPartyPacks()]);
const inPack = <R>(fn: () => R): R => withPackSet(SET, fn);

function run(commands: readonly Command[], from?: ModelState): ModelState {
  return withUpgradePolicy(
    () => true,
    () => {
      let model: ModelState = from ?? { modelId: "walls", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
      for (const command of commands) {
        const res = executeCommand(model, command);
        if (!res.ok) throw new Error(`${command.type} failed: ${res.error.message}`);
        model = { ...res.model, revision: (model.revision + 1) as Revision };
      }
      return model;
    },
  );
}

const strip = (id: string, x: number, y: number, length: number, width: number, rotationDeg = 0, topOffsetIn = -8): Command => ({
  type: "create_element", elementId: id, levelId: "L1", kind: "component", category: "footing", classId: "struct.footing",
  placement: { kind: "point", position: { x, y }, rotationDeg }, baseOffsetMm: topOffsetIn * IN,
  size: { widthMm: length, depthMm: width }, values: { mark: id.toUpperCase(), "struct.footing_thickness_mm": 12 * IN },
});

/** Level 1 at 0. A 20 ft by 24 in strip footing with its top 8 in down, a 4 ft square pad, and an architectural wall. */
const base: Command[] = [
  { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
  { type: "create_level", levelId: "L2", name: "Level 2", elevationMm: 10 * FT },
  strip("cf1", 10 * FT, 0, 20 * FT, 24 * IN),
  { type: "create_element", elementId: "pad", levelId: "L1", kind: "component", category: "footing", classId: "struct.footing_pad", placement: { kind: "point", position: { x: 40 * FT, y: 0 } }, baseOffsetMm: -8 * IN, size: { widthMm: 4 * FT, depthMm: 4 * FT }, values: { "struct.footing_thickness_mm": 12 * IN } },
  { type: "create_element", elementId: "arch1", levelId: "L1", kind: "wall", placement: { kind: "line", start: { x: 0, y: 20 * FT }, end: { x: 20 * FT, y: 20 * FT } }, size: { thicknessMm: 8 * IN, heightMm: 9 * FT } },
];
const model = run(base);

const el = (id: string, m: ModelState = model): BimElement => {
  const e = m.elements[id];
  if (!e) throw new Error(`${id} missing`);
  return e;
};
const input = (over: Partial<StemWallInput> = {}): StemWallInput => ({ wallId: "w1", footingId: "cf1", thicknessMm: 10 * IN, heightMm: 3 * FT, ...over });
const planned = (over: Partial<StemWallInput> = {}, m: ModelState = model) => {
  const plan = planStemWall(m.elements, input(over));
  if (!plan.ok) throw new Error(plan.reason);
  return plan;
};
const withWall = (over: Partial<StemWallInput> = {}, m: ModelState = model): ModelState => run([planned(over, m).command as Command], m);
const FOOTING_TOP = -8 * IN;

describe("structural wall classes", () => {
  it("are explicit classes of the structural pack, written as IfcWall, and never recognized by guessing", () => {
    const wall = STRUCTURAL_CLASSES.find((c) => c.id === "struct.wall");
    const stem = STRUCTURAL_CLASSES.find((c) => c.id === "struct.stem_wall");
    expect(wall).toMatchObject({ discipline: "structure", parent: "arch.wall", ifc: { entity: "IfcWall", predefinedType: "USERDEFINED", objectType: "STRUCTURAL_CONCRETE_WALL" } });
    expect(stem).toMatchObject({ parent: "struct.wall", ifc: { entity: "IfcWall", predefinedType: "USERDEFINED", objectType: "STEM_WALL" } });
    inPack(() => {
      const m = withWall();
      const index = buildClassIndex(activeClassRegistry(), m);
      expect(index.classesOf(asElementId("w1"))).toContain("struct.stem_wall");
      expect(activeClassRegistry().ancestors("struct.stem_wall")).toContain("struct.wall");
      // An architectural wall stays architectural.
      expect(index.classesOf(asElementId("arch1"))).toContain("arch.wall");
      expect(index.classesOf(asElementId("arch1"))).not.toContain("struct.wall");
    });
  });

  it("carry the engineer's own values: mark, footing, relationship, alignment, f'c and notes", () => {
    const keys = STRUCT_PARAMETER_SET.parameters.filter((p) => p.classes?.includes("struct.wall")).map((p) => p.key);
    expect(keys).toEqual(expect.arrayContaining(["struct.wall_mark", "struct.wall_support_id", "struct.wall_support_mode", "struct.wall_alignment", "struct.wall_fc", "struct.wall_reinf_notes"]));
    const fc = STRUCT_PARAMETER_SET.parameters.find((p) => p.key === "struct.wall_fc");
    expect(fc).toMatchObject({ valueType: "quantity", kind: "stress" });
  });
});

describe("a stem wall over a continuous footing", () => {
  it("runs along the footing, its base on the footing top, narrower than the footing", () => {
    inPack(() => {
      const m = withWall();
      const w = el("w1", m);
      if (w.kind !== "wall" || w.placement?.kind !== "line") throw new Error("not a wall");
      expect(w.classId).toBe("struct.stem_wall");
      // A named support can carry this wall without turning every component into a building floor.
      expect(surfaceFaceKinds()).not.toContain(el("cf1", m).kind);
      expect(surfaceFaceRow(el("cf1", m).kind)).toBeNull();
      expect(surfaceFaceKinds()).toContain("slab");
      expect(w.thickness).toBeCloseTo(10 * IN, 6);
      expect(w.thickness).toBeLessThan(24 * IN);
      expect(w.height).toBeCloseTo(3 * FT, 6);
      // Down the footing's 20 ft axis, centered on it.
      expect(w.start.x).toBeCloseTo(0, 6);
      expect(w.end.x).toBeCloseTo(20 * FT, 6);
      expect(w.start.y).toBeCloseTo(0, 6);
      expect(w.end.y).toBeCloseTo(0, 6);
      // Base at the footing's top, not at the level.
      expect(w.placement.startOffsetMm).toBeCloseTo(FOOTING_TOP, 6);
      expect(w.placement.baseSurface).toMatchObject({ to: "floor", elementId: "cf1", face: "top" });
      expect(w.values?.["struct.wall_support_id"]).toBe("cf1");
      expect(w.values?.["struct.wall_support_mode"]).toBe("associative");
      expect(w.values?.["material.id"]).toBe("architecture.concrete");
    });
  });

  it("takes the wall's size from what is given and nothing else", () => {
    inPack(() => {
      const a = planned({ thicknessMm: 8 * IN, heightMm: 40 * IN });
      expect(a.command.size).toEqual({ thicknessMm: 8 * IN, heightMm: 40 * IN });
      // A top elevation is a height over the footing top: -8 in to 28 in is 36 in.
      const b = planned({ heightMm: undefined, topElevationMm: 28 * IN });
      expect(b.heightMm).toBeCloseTo(36 * IN, 6);
      expect(planStemWall(model.elements, input({ heightMm: undefined })).ok).toBe(false);
      expect(planStemWall(model.elements, input({ heightMm: 100, topElevationMm: 500 })).ok).toBe(false);
      const below = planStemWall(model.elements, input({ heightMm: undefined, topElevationMm: FOOTING_TOP - 10 }));
      expect(below).toMatchObject({ ok: false });
    });
  });

  it("places a wall off-center by any distance that keeps it over the footing, either side, and records it", () => {
    inPack(() => {
      const t = 10 * IN;
      const room = (24 * IN) / 2 - t / 2;
      for (const offset of [2 * IN, -3.5 * IN, 0.4 * IN, room]) {
        const w = el("w1", withWall({ offsetMm: offset }));
        if (w.kind !== "wall") throw new Error("not a wall");
        expect(w.start.y).toBeCloseTo(offset, 0);
        expect(w.end.y).toBeCloseTo(offset, 0);
        expect(w.values?.["struct.wall_alignment"]).toBe("offset");
        expect(w.values?.["struct.wall_offset_mm"]).toBeCloseTo(offset, 0);
        expect(wallSupportStatus(withWall({ offsetMm: offset }).elements, w).state).toBe("ok");
      }
      // Past the edge, and mixed with an alignment or with ends: refused in words, nothing created.
      const over = planStemWall(model.elements, input({ offsetMm: room + 2 * IN }));
      expect(over).toMatchObject({ ok: false });
      if (!over.ok) expect(over.reason).toMatch(/past the edge of a .* footing; the most it can be offset is/);
      expect(planStemWall(model.elements, input({ offsetMm: 1 * IN, alignment: "left" }))).toMatchObject({ ok: false });
      expect(planStemWall(model.elements, input({ offsetMm: Number.NaN }))).toMatchObject({ ok: false });
    });
  });

  it("moves an existing wall across its footing, keeping its length and base, and never moves the footing", () => {
    inPack(() => {
      const m = withWall({ from: undefined });
      const footingBefore = JSON.stringify(m.elements.cf1);
      const plan = planWallAlignment(m.elements, "w1", { offsetMm: -2 * IN });
      if (!plan.ok) throw new Error(plan.reason);
      const moved = run(plan.commands as Command[], m);
      const w = el("w1", moved);
      if (w.kind !== "wall") throw new Error("not a wall");
      expect(w.start.y).toBeCloseTo(-2 * IN, 0);
      expect(w.end.x - w.start.x).toBeCloseTo(20 * FT, 0);
      expect(w.placement?.kind === "line" ? w.placement.baseSurface : undefined).toMatchObject({ elementId: "cf1" });
      expect(w.values?.["struct.wall_alignment"]).toBe("offset");
      expect(JSON.stringify(moved.elements.cf1)).toBe(footingBefore);
      // Back to an edge: the offset value goes away.
      const edge = planWallAlignment(moved.elements, "w1", { alignment: "right" });
      if (!edge.ok) throw new Error(edge.reason);
      const flush = el("w1", run(edge.commands as Command[], moved));
      if (flush.kind !== "wall") throw new Error("not a wall");
      expect(flush.start.y).toBeCloseTo(-((24 * IN) / 2 - (10 * IN) / 2), 0);
      expect(flush.values?.["struct.wall_offset_mm"]).toBeUndefined();
      expect(planWallAlignment(moved.elements, "w1", { offsetMm: 20 * IN })).toMatchObject({ ok: false });
      expect(planWallAlignment(moved.elements, "w1", {})).toMatchObject({ ok: false });
    });
  });

  it("offers center and face alignment, flush with the footing's edge", () => {
    inPack(() => {
      const t = 10 * IN;
      const shift = (24 * IN) / 2 - t / 2;
      const left = withWall({ alignment: "left" });
      const right = withWall({ alignment: "right" });
      const lw = el("w1", left);
      const rw = el("w1", right);
      if (lw.kind !== "wall" || rw.kind !== "wall") throw new Error("not walls");
      expect(lw.start.y).toBeCloseTo(shift, 6);
      expect(rw.start.y).toBeCloseTo(-shift, 6);
      // The wall's outer face is on the footing's edge: 12 in from the footing's centerline.
      expect(lw.start.y + t / 2).toBeCloseTo(12 * IN, 6);
      expect(lw.values?.["struct.wall_alignment"]).toBe("left");
    });
  });

  it("refuses what it would have to guess, and says why", () => {
    inPack(() => {
      const pad = planStemWall(model.elements, input({ footingId: "pad" }));
      expect(pad).toMatchObject({ ok: false });
      expect((pad as { reason: string }).reason).toMatch(/pad|start and end/i);
      expect(planStemWall(model.elements, input({ footingId: "arch1" }))).toMatchObject({ ok: false, reason: expect.stringMatching(/not a footing/) });
      expect(planStemWall(model.elements, input({ footingId: "nope" }))).toMatchObject({ ok: false, reason: expect.stringMatching(/isn't in this model/) });
      expect(planStemWall(model.elements, input({ thicknessMm: 30 * IN }))).toMatchObject({ ok: false, reason: expect.stringMatching(/wider than/) });
      expect(planStemWall(model.elements, input({ wallId: "arch1" }))).toMatchObject({ ok: false, reason: expect.stringMatching(/already exists/) });
      expect(planStemWall(model.elements, input({ from: { x: 0, y: 0 } }))).toMatchObject({ ok: false });
    });
  });

  it("can cover part of a footing, or a pad, when its two ends are given and lie over it", () => {
    inPack(() => {
      const part = planned({ from: { x: 2 * FT, y: 0 }, to: { x: 8 * FT, y: 0 } });
      expect(part.command.placement).toMatchObject({ kind: "line", start: { x: 2 * FT, y: 0 }, end: { x: 8 * FT, y: 0 } });
      const onPad = planStemWall(model.elements, input({ footingId: "pad", from: { x: 39 * FT, y: 0 }, to: { x: 41 * FT, y: 0 } }));
      expect(onPad.ok).toBe(true);
      expect(planStemWall(model.elements, input({ from: { x: -5 * FT, y: 0 }, to: { x: 8 * FT, y: 0 } }))).toMatchObject({ ok: false, reason: expect.stringMatching(/isn't over footing/) });
    });
  });

  it("works for a footing drawn at an angle", () => {
    inPack(() => {
      const m = run([strip("diag", 0, 0, 10 * FT, 24 * IN, 90)], model);
      const run1 = footingRun(m.elements, el("diag", m));
      if ("reason" in run1) throw new Error(run1.reason);
      expect(run1.lengthMm).toBeCloseTo(10 * FT, 6);
      expect(run1.widthMm).toBeCloseTo(24 * IN, 6);
      expect(Math.abs(run1.end.x - run1.start.x)).toBeLessThan(1e-6);
      expect(run1.end.y).toBeGreaterThan(run1.start.y);
    });
  });
});

describe("the footing is only read", () => {
  it("is not changed by placing, moving the wall, or deleting the wall", () => {
    inPack(() => {
      const before = JSON.stringify(el("cf1"));
      const m = withWall();
      expect(JSON.stringify(el("cf1", m))).toBe(before);
      const moved = run([{ type: "set_element_placement", elementId: "w1", placement: { ...(el("w1", m) as { placement: object }).placement, startOffsetMm: 0, endOffsetMm: 0 } as never }], m);
      expect(JSON.stringify(el("cf1", moved))).toBe(before);
      const gone = run([{ type: "delete_elements", ids: ["w1"], policy: "disconnect" } as Command], m);
      expect(JSON.stringify(el("cf1", gone))).toBe(before);
    });
  });
});

describe("associative and fixed bases", () => {
  const lift = (m: ModelState, inches: number) => run([{ type: "set_element_placement", elementId: "cf1", placement: { ...(el("cf1", m) as { placement: object }).placement, offsetMm: FOOTING_TOP + inches * IN } as never }], m);

  it("an associative wall follows the footing top", () => {
    inPack(() => {
      const m = withWall();
      const raised = lift(m, 6);
      const w = el("w1", raised);
      if (w.kind !== "wall" || w.placement?.kind !== "line") throw new Error("not a wall");
      expect(w.placement.startOffsetMm).toBeCloseTo(FOOTING_TOP + 6 * IN, 6);
      expect(w.height).toBeCloseTo(3 * FT, 6);
      expect(wallSupportStatus(raised.elements, w).state).toBe("ok");
    });
  });

  it("a fixed wall stays put, records the footing, and says when the footing top has moved", () => {
    inPack(() => {
      const m = withWall({ mode: "fixed" });
      const w0 = el("w1", m);
      if (w0.kind !== "wall" || w0.placement?.kind !== "line") throw new Error("not a wall");
      expect(w0.placement.baseSurface).toBeUndefined();
      expect(w0.placement.startOffsetMm).toBeCloseTo(FOOTING_TOP, 6);
      expect(wallSupportStatus(m.elements, w0)).toMatchObject({ state: "ok", mode: "fixed" });
      const raised = lift(m, 6);
      const w = el("w1", raised);
      if (w.kind !== "wall" || w.placement?.kind !== "line") throw new Error("not a wall");
      expect(w.placement.startOffsetMm).toBeCloseTo(FOOTING_TOP, 6);
      const status = wallSupportStatus(raised.elements, w);
      expect(status.state).toBe("moved");
      expect(status.message).toMatch(/fixed/);
      expect(status.message).toMatch(/152\.4 mm below/);
    });
  });
});

describe("a broken or incompatible footing", () => {
  it("reports a deleted footing instead of moving the wall silently", () => {
    inPack(() => {
      const m = withWall();
      const gone = run([{ type: "delete_elements", ids: ["cf1"], policy: "disconnect" } as Command], m);
      const w = el("w1", gone);
      if (w.kind !== "wall" || w.placement?.kind !== "line") throw new Error("not a wall");
      // Where it was.
      expect(w.placement.startOffsetMm).toBeCloseTo(FOOTING_TOP, 6);
      const status = wallSupportStatus(gone.elements, w);
      expect(status.state).toBe("broken");
      expect(status.message).toMatch(/no longer in the model/);
      const findings = runPackLint(gone, SET).filter((f) => f.rule === "struct.stem_wall_support");
      expect(findings).toHaveLength(1);
      expect(findings[0]?.elementIds).toContain("w1");
    });
  });

  it("reports a record that names something that is not a footing", () => {
    inPack(() => {
      const m = run([{ type: "set_element_values", elementIds: ["w1"], values: { "struct.wall_support_id": "arch1" } } as Command], withWall());
      expect(wallSupportStatus(m.elements, el("w1", m)).state).toBe("incompatible");
    });
  });

  it("reports a wall left behind when its footing is moved away", () => {
    inPack(() => {
      const m = withWall({ mode: "fixed" });
      const moved = run([{ type: "set_element_placement", elementId: "cf1", placement: { ...(el("cf1", m) as { placement: object }).placement, position: { x: 10 * FT, y: 4 * FT } } as never }], m);
      expect(wallSupportStatus(moved.elements, el("w1", moved)).state).toBe("off_footing");
    });
  });

  it("raises no finding for a healthy wall, an architectural wall, or a structural wall with no footing", () => {
    inPack(() => {
      const healthy = withWall();
      expect(runPackLint(healthy, SET).filter((f) => f.rule === "struct.stem_wall_support")).toEqual([]);
      const free = run([{ type: "create_element", elementId: "free", levelId: "L1", kind: "wall", classId: "struct.wall", placement: { kind: "line", start: { x: 0, y: 30 * FT }, end: { x: 10 * FT, y: 30 * FT } }, size: { thicknessMm: 8 * IN, heightMm: 8 * FT } }], healthy);
      expect(wallSupportStatus(free.elements, el("free", free)).state).toBe("unlinked");
      expect(runPackLint(free, SET).filter((f) => f.rule === "struct.stem_wall_support")).toEqual([]);
    });
  });
});

describe("associating and disassociating", () => {
  it("stands a free wall on a footing, and frees it again without moving it", () => {
    inPack(() => {
      const free = run([{ type: "create_element", elementId: "free", levelId: "L1", kind: "wall", classId: "struct.wall", placement: { kind: "line", start: { x: 2 * FT, y: 0 }, end: { x: 9 * FT, y: 0 } }, size: { thicknessMm: 8 * IN, heightMm: 4 * FT } }], model);
      const on = planWallSupport(free.elements, "free", "cf1", "associative");
      if (!on.ok) throw new Error(on.reason);
      const stood = run(on.commands as Command[], free);
      const w = el("free", stood);
      if (w.kind !== "wall" || w.placement?.kind !== "line") throw new Error("not a wall");
      expect(w.placement.baseSurface).toMatchObject({ elementId: "cf1" });
      expect(w.placement.startOffsetMm).toBeCloseTo(FOOTING_TOP, 6);
      expect(wallSupportStatus(stood.elements, w).state).toBe("ok");
      const off = planWallSupport(stood.elements, "free", null, "associative");
      if (!off.ok) throw new Error(off.reason);
      const loose = run(off.commands as Command[], stood);
      const l = el("free", loose);
      if (l.kind !== "wall" || l.placement?.kind !== "line") throw new Error("not a wall");
      expect(l.placement.baseSurface).toBeUndefined();
      expect(l.placement.startOffsetMm).toBeCloseTo(FOOTING_TOP, 6);
      expect((l.values ?? {})["struct.wall_support_id"]).toBeUndefined();
      expect(wallSupportStatus(loose.elements, l).state).toBe("unlinked");
    });
  });

  it("refuses a footing the wall isn't over, a non-footing, and an architectural wall", () => {
    inPack(() => {
      expect(planWallSupport(model.elements, "arch1", "cf1", "associative")).toMatchObject({ ok: false, reason: expect.stringMatching(/not a structural wall/) });
      const m = withWall();
      expect(planWallSupport(m.elements, "w1", "pad", "associative")).toMatchObject({ ok: false, reason: expect.stringMatching(/isn't over footing/) });
      expect(planWallSupport(m.elements, "w1", "arch1", "associative")).toMatchObject({ ok: false, reason: expect.stringMatching(/not a footing/) });
    });
  });
});

describe("a connected perimeter", () => {
  /** A 20 ft by 12 ft rectangle of four 24 in continuous footings, each running corner to corner on the centerline of its wall. */
  const ring = (): ModelState => run([
    strip("fs", 10 * FT, 0, 20 * FT + 24 * IN, 24 * IN),
    strip("fe", 20 * FT, 6 * FT, 12 * FT + 24 * IN, 24 * IN, 90),
    strip("fn", 10 * FT, 12 * FT, 20 * FT + 24 * IN, 24 * IN),
    strip("fw", 0, 6 * FT, 12 * FT + 24 * IN, 24 * IN, 90),
  ], run(base.slice(0, 2)));

  it("meets at one shared point per corner, so the kernel joins it", () => {
    inPack(() => {
      const m = ring();
      const plan = planStemWallPerimeter(m.elements, { footingIds: ["fs", "fe", "fn", "fw"], closed: true, idPrefix: "sw", thicknessMm: 10 * IN, heightMm: 3 * FT });
      if (!plan.ok) throw new Error(plan.reason);
      expect(plan.walls.map((w) => w.wallId)).toEqual(["sw-1", "sw-2", "sw-3", "sw-4"]);
      const lines = plan.walls.map((w) => (w.command.placement as { start: { x: number; y: number }; end: { x: number; y: number } }));
      for (let i = 0; i < 4; i++) {
        expect(lines[i]?.end).toEqual(lines[(i + 1) % 4]?.start);
      }
      const built = run(plan.walls.map((w) => w.command as Command), m);
      // Each wall stands on its own footing.
      expect(plan.walls.map((w) => (el(w.wallId, built).kind === "wall" ? (el(w.wallId, built) as { values: Record<string, unknown> }).values["struct.wall_support_id"] : null))).toEqual(["fs", "fe", "fn", "fw"]);
    });
  });

  it("counts the concrete once: the run's volume is the centerline length times thickness times height", () => {
    inPack(() => {
      const m = ring();
      const plan = planStemWallPerimeter(m.elements, { footingIds: ["fs", "fe", "fn", "fw"], closed: true, idPrefix: "sw", thicknessMm: 10 * IN, heightMm: 3 * FT });
      if (!plan.ok) throw new Error(plan.reason);
      const built = run(plan.walls.map((w) => w.command as Command), m);
      let volume = 0;
      let length = 0;
      for (const w of plan.walls) {
        const values = measureElement(built.elements, el(w.wallId, built))?.values ?? {};
        volume += values["qto.volume"] ?? 0;
        length += values["qto.length"] ?? 0;
      }
      const perimeter = 2 * (20 * FT + 12 * FT);
      // The wall's stored height is whole millimetres (914 for 36 in.), so the exact volume is the measured one.
      const storedHeight = (el(plan.walls[0]?.wallId ?? "", built) as { height: number }).height;
      const exact = (perimeter / 1000) * ((10 * IN) / 1000) * (storedHeight / 1000);
      expect(volume).toBeCloseTo(exact, 6);
      expect(length).toBeCloseTo(perimeter / 1000, 6);
    });
  });

  it("refuses footings that don't make a corner, and a closed run of two", () => {
    inPack(() => {
      const m = run([strip("fa", 10 * FT, 0, 20 * FT, 24 * IN), strip("fb", 10 * FT, 5 * FT, 20 * FT, 24 * IN)], run(base.slice(0, 2)));
      expect(planStemWallPerimeter(m.elements, { footingIds: ["fa", "fb"], idPrefix: "sw", thicknessMm: 10 * IN, heightMm: 3 * FT })).toMatchObject({ ok: false, reason: expect.stringMatching(/parallel/) });
      expect(planStemWallPerimeter(m.elements, { footingIds: ["fa", "fb"], closed: true, idPrefix: "sw", thicknessMm: 10 * IN, heightMm: 3 * FT })).toMatchObject({ ok: false });
    });
  });
});

describe("quantities and architectural walls", () => {
  it("measure a stem wall from its geometry, apart from the footing's concrete", () => {
    inPack(() => {
      const m = withWall();
      const values = measureElement(m.elements, el("w1", m))?.values ?? {};
      expect(values["qto.length"]).toBeCloseTo(20 * FT / 1000, 6);
      expect(values["qto.volume"]).toBeCloseTo((20 * FT / 1000) * (10 * IN / 1000) * ((el("w1", m) as { height: number }).height / 1000), 6);
      expect(values["qto.area_gross"]).toBeCloseTo((20 * FT / 1000) * ((el("w1", m) as { height: number }).height / 1000), 6);
      const footing = measureElement(m.elements, el("cf1", m))?.values ?? {};
      expect(footing["qto.volume"]).toBeCloseTo((20 * FT / 1000) * (24 * IN / 1000) * (12 * IN / 1000), 6);
      const totals = takeoffTotals(m.elements);
      expect(totals).toBeDefined();
    });
  });

  it("leave architectural walls exactly as they were", () => {
    inPack(() => {
      const arch = el("arch1");
      expect(isStructuralWall(arch)).toBe(false);
      expect(wallSupportStatus(model.elements, arch).state).toBe("unlinked");
      const withStem = withWall();
      expect(JSON.stringify(el("arch1", withStem))).toBe(JSON.stringify(arch));
      expect(measureElement(withStem.elements, el("arch1", withStem))?.values["qto.volume"]).toBeCloseTo((20 * FT / 1000) * (8 * IN / 1000) * (9 * FT / 1000), 6);
    });
  });
});

describe("the whole bearing strip", () => {
  it("rejects an overhanging edge or a notch between two supported ends", () => inPack(() => {
    const ends = { from: { x: FT, y: 0 }, to: { x: 19 * FT, y: 0 } };
    expect(planStemWall(model.elements, input({ ...ends, thicknessMm: 30 * IN }))).toMatchObject({ ok: false });
    const outline = [[-3048, -304.8], [3048, -304.8], [3048, 304.8], [100, 304.8], [100, 50], [-100, 50], [-100, 304.8], [-3048, 304.8]];
    const m = run([{ type: "set_element_values", elementIds: ["cf1"], values: { "struct.footing_outline": JSON.stringify(outline) } }], withWall());
    expect(wallSupportStatus(m.elements, el("w1", m)).state).toBe("off_footing");
    expect(planStemWall(m.elements, input({ wallId: "new", ...ends }))).toMatchObject({ ok: false });
    expect(planWallSupport(m.elements, "w1", "cf1", "associative").ok).toBe(false);
  }));

  it("does not extend disconnected footings to an imaginary corner", () => inPack(() => {
    const m = run([strip("far", 40 * FT, 10 * FT, 20 * FT, 24 * IN, 90)], model);
    expect(planStemWallPerimeter(m.elements, { footingIds: ["cf1", "far"], idPrefix: "run", thicknessMm: 10 * IN, heightMm: 3 * FT }).ok).toBe(false);
  }));

  it("a nonzero base offset still leaves a gap above the support", () => inPack(() => {
    const m = withWall();
    const w = el("w1", m);
    if (w.kind !== "wall" || w.placement?.kind !== "line" || !w.placement.baseSurface) throw new Error("Expected the bound wall");
    const p = w.placement;
    const raised = { ...w, placement: { ...p, startOffsetMm: FOOTING_TOP + IN, endOffsetMm: FOOTING_TOP + IN, baseSurface: { ...w.placement.baseSurface, offsetMm: IN } } };
    expect(wallSupportStatus(m.elements, raised).state).toBe("stale");
  }));
});

it("reports a new support below an older wall and refuses to relink it", () => inPack(() => {
  const m = withWall();
  const earlier = { ...el("w1", m), phaseCreated: "phase-existing" };
  const elements = { ...m.elements, w1: earlier };
  expect(wallSupportStatus(elements, earlier)).toMatchObject({ state: "incompatible", message: expect.stringMatching(/phases/) });
  expect(planWallSupport(elements, "w1", "cf1", "associative").ok).toBe(false);
}));
