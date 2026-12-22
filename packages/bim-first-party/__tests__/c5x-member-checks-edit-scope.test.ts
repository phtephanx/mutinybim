/**
 * @jest-environment node
 *
 * Incremental edit scope for structure-against-structure checks (#1226) and
 * building-code scene reads (#1299):
 * - Moving an unrelated MEP part must not re-run `struct.member_clash`,
 *   `struct.bearing_length` or `struct.beam_end_unsupported` on unchanged
 *   structural members in the edit radius.
 * - Moving a structural obstacle (beam or column) must still wake nearby
 *   structural members (for bearing/member-clash deltas) AND nearby MEP runs
 *   (for `clash-hard` deltas) in `lintEdit`.
 * - Cutting a beam pocket (a wall opening, which has no solid of its own)
 *   rechecks the girder through it, and filling it brings the clash back.
 */
import { asElementId, asRevision, type Beam, type Column, type MepSystem, type ModelState, type RunSegment } from "@permitzip/bim-kernel/types";
import { DEFAULT_SETTINGS, executeCommand, OPENING_SILL_KEY, withUpgradePolicy, type Command } from "@permitzip/bim-kernel";
import { showcasePrecastBeam } from "../src/seed/showcase-precast";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_LINT_CONFIG, lintEdit, LintEngine } from "@permitzip/bim-lint";
import { FT, ROOF, twoBayFrame } from "../../bim-pack-structural/__tests__/two-bay-frame";

installFirstPartyAddOns();

// Check the findings independently of cold-start and shared CI timing.
// The lint benchmark and deadline tests cover the production budget.
const budgetMs = 5_000;

function moveColumn(model: ModelState, id: string, dxMm: number): ModelState {
  const col = model.elements[id] as Column;
  const x = col.position.x + dxMm;
  const p = col.placement;
  const moved: Column = {
    ...col,
    position: { ...col.position, x },
    placement: p?.kind === "line" ? { ...p, start: { ...p.start, x }, end: { ...p.end, x } } : p,
  };
  return { ...model, revision: asRevision(model.revision + 1), elements: { ...model.elements, [id]: moved } };
}

function moveBeam(model: ModelState, id: string, dyMm: number): ModelState {
  const beam = model.elements[id] as Beam;
  const p = beam.placement;
  const moved: Beam = {
    ...beam,
    start: { ...beam.start, y: beam.start.y + dyMm },
    end: { ...beam.end, y: beam.end.y + dyMm },
    placement: p?.kind === "line" ? { ...p, start: { ...p.start, y: p.start.y + dyMm }, end: { ...p.end, y: p.end.y + dyMm } } : p,
  };
  return { ...model, revision: asRevision(model.revision + 1), elements: { ...model.elements, [id]: moved } };
}

describe("c5x structural member checks edit scope (pairsOnly + obstacle wake-up)", () => {
  it("an MEP equipment move skips struct.member_clash and bearing rules on unchanged beams", () => {
    // Move C2A away so B2 has a real unsupported-end finding on a full check.
    const base = moveColumn(twoBayFrame(), "C2A", -10 * FT);
    const engine = new LintEngine();
    engine.build(base, []);
    const structRules = new Set(["struct.member_clash", "struct.bearing_length", "struct.beam_end_unsupported"]);
    expect(engine.check({ config: DEFAULT_LINT_CONFIG }).some((f) => structRules.has(f.rule) && f.elementIds.includes("B2"))).toBe(true);

    const rtu = base.elements["RTU-1"];
    if (rtu?.kind !== "part") throw new Error("RTU-1 missing");
    const after: ModelState = {
      ...base,
      revision: asRevision(base.revision + 1),
      elements: {
        ...base.elements,
        "RTU-1": { ...rtu, position: { x: rtu.position.x + FT, y: rtu.position.y } },
      },
    };
    const radius = DEFAULT_LINT_CONFIG.scope_radius_ft * 304.8;
    const changed = ["RTU-1"];
    const scope = {
      ...engine.scopeFor(changed, engine.boxesIn(base, changed), engine.boxesIn(after, changed), radius),
      pairsFrom: changed,
    };
    // Unchanged B2 sits inside the edit radius of RTU-1, yet structural pair rules must not fire for an equipment move.
    const findings = engine.run(scope, { config: DEFAULT_LINT_CONFIG });
    expect(findings.filter((f) => structRules.has(f.rule))).toEqual([]);
  });

  it("moving a column out from under a seated beam still reports the unsupported beam end in lintEdit", () => {
    const before = twoBayFrame();
    const after = moveColumn(before, "C1A", -10 * FT);
    const engine = new LintEngine();
    engine.build(before, []);
    const block = lintEdit(engine, { budgetMs, before, after, changedIds: ["C1A"], options: { config: DEFAULT_LINT_CONFIG } });
    expect(block.status).toBe("ok");
    const structNew = block.new.filter((f) => f.rule === "struct.beam_end_unsupported" || f.rule === "struct.bearing_length");
    expect(structNew.some((f) => f.ids.includes("B1"))).toBe(true);
  });

  it("rechecks a load-path column below the seat search distance in both directions", () => {
    const frame = twoBayFrame();
    const column = frame.elements["C1A"] as Column;
    if (column.placement?.kind !== "line") throw new Error("C1A has no line placement");
    // Its top level still ties this short column to the roof in the load path.
    // The beam's actual gap is larger than any allowed bearing pad.
    const short = { ...column, placement: { ...column.placement, topOffsetMm: -4 * FT } };
    const before: ModelState = { ...frame, elements: { ...frame.elements, C1A: short } };
    const after = moveColumn(before, "C1A", -10 * FT);
    const engine = new LintEngine();
    engine.build(before);
    // The frame is steel, so its gap is struct.steel_connectivity's.
    const options = { config: DEFAULT_LINT_CONFIG, onlyRules: ["struct.steel_connectivity", "struct.beam_end_unsupported"] };
    const gap = engine.check(options).find((f) => f.rule === "struct.steel_connectivity" && f.elementIds.includes("B1"));
    if (!gap) throw new Error("Expected a load-path gap at B1");
    expect(engine.check({ ...options, ids: ["C1A", "C1A"] }).map((f) => f.id)).toEqual([gap.id]);
    const lost = lintEdit(engine, { budgetMs, before, after, changedIds: ["C1A"], options });
    expect(lost.resolved).toContain(gap.id);
    expect(lost.new).toContainEqual(expect.objectContaining({ rule: "struct.beam_end_unsupported", ids: ["B1"] }));
    const restored = lintEdit(engine, { budgetMs, before: after, after: { ...before, revision: asRevision(after.revision + 1) }, changedIds: ["C1A"], options });
    expect(restored.new).toContainEqual(expect.objectContaining({ rule: "struct.steel_connectivity", ids: expect.arrayContaining(["B1", "C1A"]) }));
  });

  it("moving a beam into an existing MEP duct still reports clash-hard in lintEdit", () => {
    const base = twoBayFrame();
    const beam = base.elements["B1"] as Beam;
    const ductX = (beam.start.x + beam.end.x) / 2;
    const ductY = beam.start.y + 3 * FT;
    const ductZ = -200;
    const system: MepSystem = {
      id: asElementId("sys-supply-1"),
      kind: "mep_system",
      systemKind: "supply_air",
      domain: "duct",
      name: "Supply Air 1",
      version: 1,
      authoredRev: {},
    };
    const duct: RunSegment = {
      id: asElementId("duct-test-1"),
      kind: "run_segment",
      levelId: ROOF,
      systemId: system.id,
      domain: "duct",
      start: { x: ductX, y: ductY - FT, z: ductZ },
      end: { x: ductX, y: ductY + FT, z: ductZ },
      size: { shape: "rect", width: 600, height: 400 },
      links: {},
      branches: [],
      flow: 0,
      version: 1,
      authoredRev: {},
    };
    const before: ModelState = { ...base, elements: { ...base.elements, [system.id]: system, [duct.id]: duct } };
    const after = moveBeam(before, "B1", 3 * FT);
    const engine = new LintEngine();
    engine.build(before, []);
    const block = lintEdit(engine, { budgetMs, before, after, changedIds: ["B1"], options: { config: { ...DEFAULT_LINT_CONFIG, tolerance_in: 0.1 } } });
    expect(block.status).toBe("ok");
    expect(block.new.some((f) => f.rule === "clash-hard" && f.ids.includes("duct-test-1") && f.ids.includes("B1"))).toBe(true);
  });

  it("cutting a beam pocket alone rechecks the girder through it, and filling it brings the clash back", () => {
    const IN = 25.4;
    const run = (cmds: readonly Command[], from?: ModelState): ModelState => withUpgradePolicy(() => true, () => {
      let m: ModelState = from ?? { modelId: "pocket-edit", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
      for (const cmd of cmds) {
        const res = executeCommand(m, cmd);
        if (!res.ok) throw new Error(`${cmd.type}: ${res.error.message}`);
        m = { ...res.model, revision: asRevision(m.revision + 1) };
      }
      return m;
    });
    // An 8 in. CMU wall 1 ft taller than an IT42/24 girder that crosses it at mid-length.
    const wallHeight = Math.round(13 * FT);
    const without = run([
      { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
      { type: "create_level", levelId: "L2", name: "Level 2", elevationMm: Math.round(12 * FT) },
      { type: "create_element", elementId: "cmu-1", levelId: "L1", kind: "wall", label: "CMU-1", placement: { kind: "line", start: { x: 20 * FT, y: -20_000 }, end: { x: 20 * FT, y: 20_000 } }, size: { thicknessMm: Math.round(8 * IN), heightMm: wallHeight }, values: { mark: "CMU-1" } },
      showcasePrecastBeam("it-1", "IT42/24", "IT-1", { x: 0, y: 0 }, { x: 40 * FT, y: 0 }),
    ]);
    const withPocket = run([{
      type: "create_hosted", elementId: "bp-1", kind: "opening", openingType: "opening", mark: "BP-1", hostId: "cmu-1",
      s: 20_000, side: 1, size: { widthMm: Math.round(36 * IN), heightMm: wallHeight }, values: { [OPENING_SILL_KEY]: 0 },
    }], without);
    const options = { config: DEFAULT_LINT_CONFIG, onlyRules: ["struct.member_clash"] };
    const engine = new LintEngine();
    engine.build(without, []);
    const clash = engine.check(options);
    expect(clash.map((f) => f.message)).toEqual(["CMU-1 and IT-1 overlap 8\", away from either one's end: not a joint"]);
    // Only the opening changes: it has no solid of its own, but its void is the edit's box.
    const cut = lintEdit(engine, { budgetMs, before: without, after: withPocket, changedIds: ["bp-1"], options });
    expect(cut.status).toBe("ok");
    expect(cut.resolved).toEqual([clash[0]!.id]);
    expect(cut.new).toEqual([]);
    const filled = lintEdit(engine, { budgetMs, before: withPocket, after: { ...without, revision: asRevision(withPocket.revision + 1) }, changedIds: ["bp-1"], options });
    expect(filled.new).toEqual([expect.objectContaining({ rule: "struct.member_clash", ids: expect.arrayContaining(["cmu-1", "it-1"]) })]);
  });
});
