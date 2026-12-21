/**
 * @jest-environment node
 *
 * Coordination findings against a linked discipline drawing: a wall that sits
 * off the line the architect's DXF shows for it is a finding in the same
 * register as the clashes (Manage › Coordination, checks.clashes, the
 * agent's post-edit lint), with the drawing named, accepted per drawing
 * revision, and gone once the wall is moved onto the line.
 */
import { withUpgradePolicy, type Command } from "@permitzip/bim-kernel";
import { DEFAULT_LINT_CONFIG, LintEngine, activeLintRules, lintEdit } from "../src";
import { Model } from "./fixtures";

const options = { config: DEFAULT_LINT_CONFIG };
const RULE = "off-linked-drawing";
type Seg = readonly [number, number, number, number, number];

/** A 3 m wall, 200 mm thick, centred on y = 0 (its faces are at y = ±100). */
function wall(y = 0): Command {
  return { type: "create_element", elementId: "w1", kind: "wall", levelId: "lvl-1", placement: { kind: "line", start: { x: 0, y }, end: { x: 3000, y } }, size: { thicknessMm: 200, heightMm: 3000 } };
}

function drawing(segments: readonly Seg[], extra: Record<string, unknown> = {}): Command {
  return {
    type: "place_underlay",
    underlayId: "cad",
    levelId: "lvl-1",
    source: { format: "dxf", provider: "local.cad", ref: "synthetic/A-101.dxf", name: "A-101.dxf" },
    placement: { kind: "level", levelId: "lvl-1" },
    calibration: { method: "cad_units", unit: "mm" },
    vectors: { cadUnit: "mm", layers: [{ name: "A-WALL", visible: true }], segments, bounds: { minX: -500, minY: -2000, maxX: 3500, maxY: 2000 } },
    ...extra,
  } as Command;
}

/** The drawing's wall face, `off` mm beyond the modelled wall's +y face. */
const faceAt = (off: number): Seg => [-500, 100 + off, 3500, 100 + off, 0];

/** Commits with drawn elements and 3D underlays allowed: the fixture's sequencer is an older server otherwise, as in the CAD tests. */
function ok(model: Model, command: Command): string[] {
  return withUpgradePolicy(() => true, () => model.ok(command));
}

function check(model: Model, accepted: readonly string[] = []) {
  const engine = new LintEngine();
  engine.build(model.head);
  return engine.check({ ...options, accepted: new Set(accepted) }).filter((f) => f.rule === RULE);
}

describe("off-linked-drawing: walls off a linked CAD drawing are coordination findings", () => {
  it("is a built-in coordination rule", () => {
    expect(activeLintRules().find((r) => r.id === RULE)).toMatchObject({ pack: "coordination", severity: "warning", reads: ["drawing_underlay", "level", "view", "reference_plane"] });
  });

  it("flags a wall 120 mm off the drawing, naming the wall, the drawing and its layer", () => {
    const m = new Model();
    ok(m, drawing([faceAt(120)]));
    ok(m, wall());
    const found = check(m);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ severity: "warning", elementIds: ["cad", "w1"], at: { level: "Level 1" }, fix: { tool: "bim_move_elements" } });
    expect(found[0]?.fix?.hint).toContain("matching faces");
    expect(found[0]?.message).toMatch(/ off A-101\.dxf \(A-WALL\)$/);
    expect(found[0]?.subject).toMatch(/^drawing:synthetic\/A-101\.dxf@/);
  });

  it("says nothing for a wall on the drawing's line, or one the drawing doesn't show", () => {
    const on = new Model();
    ok(on, drawing([faceAt(0)]));
    ok(on, wall());
    expect(check(on)).toEqual([]);

    const notDrawn = new Model();
    ok(notDrawn, drawing([faceAt(2000)]));
    ok(notDrawn, wall());
    expect(check(notDrawn)).toEqual([]);
  });

  it("compares a plan linked on a level with that level's walls only, not the floor above", () => {
    const m = new Model();
    ok(m, { type: "create_level", levelId: "lvl-2", name: "Level 2", elevationMm: 2000 });
    ok(m, drawing([faceAt(120)]));
    ok(m, { ...wall(), levelId: "lvl-2" } as Command);
    expect(check(m)).toEqual([]);
  });

  it("uses the wall's placed level even if its legacy partition stores the level ID", () => {
    const m = new Model();
    ok(m, drawing([faceAt(120)]));
    ok(m, wall());
    const w = m.head.elements.w1;
    if (w?.kind !== "wall" || !w.partition) throw new Error("Fixture wall missing");
    m.put({ ...w, partition: { ...w.partition, level: "lvl-1" } });
    expect(check(m)).toHaveLength(1);
  });

  it("follows a rehosted plan's placement instead of its original level", () => {
    const m = new Model();
    ok(m, { type: "create_level", levelId: "lvl-2", name: "Level 2", elevationMm: 2000 });
    ok(m, drawing([faceAt(120)]));
    ok(m, { ...wall(), levelId: "lvl-2" } as Command);
    expect(check(m)).toEqual([]);
    ok(m, { type: "edit_underlay", underlayId: "cad", placement: { kind: "level", levelId: "lvl-2" } });
    expect(check(m)).toMatchObject([{ at: { level: "Level 2" } }]);
  });

  it("measures only nearby walls and reuses the drawing grid across scoped checks", () => {
    const m = new Model();
    ok(m, drawing([faceAt(120)]));
    ok(m, wall());
    ok(m, { ...wall(50000), elementId: "distant" } as Command);
    const far = m.head.elements.distant;
    const cad = m.head.elements.cad;
    if (far?.kind !== "wall" || cad?.kind !== "drawing_underlay" || !cad.vectors) throw new Error("Fixture missing");
    let distantReads = 0, segmentReads = 0;
    const vectors = cad.vectors;
    m.put({ ...far, get start() { distantReads++; return far.start; } },
      { ...cad, vectors: { ...vectors, get segments() { segmentReads++; return vectors.segments; } } });
    const engine = new LintEngine();
    engine.build(m.head);
    distantReads = 0;
    const scoped = () => engine.check({ ...options, onlyRules: [RULE], ids: ["w1"] });
    expect(scoped()).toHaveLength(1);
    const initial = segmentReads;
    expect(initial).toBeGreaterThan(0);
    expect(scoped()).toHaveLength(1);
    expect(segmentReads).toBe(initial);
    expect(distantReads).toBe(0);
  });

  it("does not run on a hidden or unscaled drawing", () => {
    const hidden = new Model();
    ok(hidden, drawing([faceAt(120)]));
    ok(hidden, wall());
    expect(check(hidden)).toHaveLength(1);
    ok(hidden, { type: "edit_underlay", underlayId: "cad", hidden: true } as Command);
    expect(check(hidden)).toEqual([]);

    const unscaled = new Model();
    ok(unscaled, drawing([faceAt(120)], { calibration: undefined }));
    ok(unscaled, wall());
    expect(check(unscaled)).toEqual([]);
  });

  it("keeps an acceptance for that drawing revision only: a new revision brings the finding back", () => {
    const m = new Model();
    ok(m, drawing([faceAt(120)], { source: { format: "dxf", provider: "local.cad", ref: "synthetic/A-101.dxf", name: "A-101.dxf", sourceDigest: `sha256:${"a".repeat(64)}` } }));
    ok(m, wall());
    const [first] = check(m);
    expect(first?.subject).toContain(`drawing:synthetic/A-101.dxf@sha256:${"a".repeat(64)}@frame:`);
    expect(check(m, [first?.id ?? ""])).toEqual([]);

    ok(m, { type: "delete_underlays", underlayIds: ["cad"] } as Command);
    ok(m, drawing([faceAt(150)], { source: { format: "dxf", provider: "local.cad", ref: "synthetic/A-101.dxf", name: "A-101.dxf", sourceDigest: `sha256:${"b".repeat(64)}` } }));
    const after = check(m, [first?.id ?? ""]);
    expect(after).toHaveLength(1);
    expect(after[0]?.subject).toContain(`drawing:synthetic/A-101.dxf@sha256:${"b".repeat(64)}@frame:`);
  });

  it("names the revision by the original file's digest when the host recorded one", () => {
    const m = new Model();
    ok(m, drawing([faceAt(120)], { source: { format: "dxf", provider: "local.cad", ref: "synthetic/A-101.dxf", name: "A-101.dxf", sourceDigest: `sha256:${"a".repeat(64)}`, sourceFileDigest: `sha256:${"c".repeat(64)}` } }));
    ok(m, wall());
    expect(check(m)[0]?.subject).toContain(`drawing:synthetic/A-101.dxf@sha256:${"c".repeat(64)}@frame:`);
  });

  it("reopens a vector PDF finding on recalibration but keeps acceptance after a display-only edit", () => {
    const m = new Model();
    const scale = 25.4 * 100 / 72;
    ok(m, drawing([[-500 / scale, 220 / scale, 3500 / scale, 220 / scale, 0]], {
      source: { format: "pdf", provider: "local.cad", ref: "sample.pdf", name: "sample.pdf", page: 2 },
      calibration: { method: "stated_scale", scale: "1:100" },
    }));
    ok(m, wall());
    const first = check(m)[0]!;
    expect(first.subject).toContain("sample.pdf#p2@");
    ok(m, { type: "edit_underlay", underlayId: "cad", opacityPct: 60 });
    expect(check(m, [first.id])).toEqual([]);
    ok(m, { type: "calibrate_underlay", underlayId: "cad", calibration: { method: "stated_scale", scale: "1:100" }, modelAt: { x: 0, y: 100 } });
    expect(check(m, [first.id])).toHaveLength(1);
  });

  it("without a content digest, a change to the drawing's linework is a new revision", () => {
    const a = new Model();
    ok(a, drawing([faceAt(120)]));
    ok(a, wall());
    const b = new Model();
    ok(b, drawing([faceAt(120), [5000, 0, 6000, 0, 0]]));
    ok(b, wall());
    expect(check(a)[0]?.id).not.toBe(check(b)[0]?.id);
  });

  it("reopens an accepted finding when only a 3D segment of the reference drawing changes", () => {
    const shifted = (y: number) => {
      const m = new Model();
      ok(m, drawing([], {
        vectors: {
          cadUnit: "mm", layers: [{ name: "A-WALL" }], segments: [],
          segments3d: [[-500, y, 0, 3500, y, 0, 0]],
          bounds: { minX: -500, minY: -2000, maxX: 3500, maxY: 2000 },
        },
      }));
      ok(m, wall());
      return m;
    };
    const first = check(shifted(220))[0]!;
    expect(first).toBeDefined();
    expect(check(shifted(320), [first.id])).toHaveLength(1);
  });

  it("refreshes the finding after only its section host moves", () => {
    const m = new Model();
    const section = (y: number) => ({ start: { x: 0, y }, end: { x: 3000, y }, direction: 1 as const, depthMm: 3000 });
    ok(m, { type: "create_view", viewId: "sec", name: "Section", viewType: "section", props: { scale: 48, section: section(3000) } });
    ok(m, drawing([[-500, 1720, 3500, 1720, 0]], { placement: { kind: "view_plane", viewId: "sec" } }));
    ok(m, wall());
    expect(check(m)).toEqual([]);
    const before = m.head;
    const changedIds = ok(m, { type: "set_view_properties", viewId: "sec", props: { section: section(0) } });
    expect(check(m)).toMatchObject([{ dependencyIds: ["sec"] }]);
    const result = lintEdit(new LintEngine(), { before, after: m.head, changedIds, options, budgetMs: Infinity });
    expect(result.new.filter(f => f.rule === RULE)).toHaveLength(1);
  });

  it("tells the agent after an edit moves a wall off the drawing, and clears when it moves back", () => {
    const m = new Model();
    ok(m, drawing([faceAt(0)]));
    ok(m, wall());
    const engine = new LintEngine();
    engine.build(m.head);
    expect(engine.check(options).filter((f) => f.rule === RULE)).toEqual([]);

    const before = m.head;
    const moved = ok(m, { type: "move_elements", ids: ["w1"], delta: { x: 0, y: -150 } } as Command);
    const off = lintEdit(engine, { before, after: m.head, changedIds: moved, options, budgetMs: Infinity });
    expect(off.status).toBe("ok");
    expect(off.new.filter((f) => f.rule === RULE).map((f) => f.msg)).toEqual([expect.stringMatching(/ off A-101\.dxf \(A-WALL\)$/)]);

    const offHead = m.head;
    const back = ok(m, { type: "move_elements", ids: ["w1"], delta: { x: 0, y: 150 } } as Command);
    const on = lintEdit(engine, { before: offHead, after: m.head, changedIds: back, options, budgetMs: Infinity });
    expect(on.new.filter((f) => f.rule === RULE)).toEqual([]);
    expect(on.resolved.some((id) => id.startsWith(`${RULE}:`))).toBe(true);
  });
});
