/**
 * @jest-environment node
 *
 * A frame drawn as parts, classed as structure with `equipment.setClass`.
 *
 * Before: a supplier's frame brought in as `generic` part types was read by
 * the coordination check as services, so every column standing in its wall
 * and every plate or rod bolted to the next piece was `clash-hard`, and a
 * script had no kit call to say what the parts are.
 *
 * One primitive answers everywhere: the part's class. With the Structural
 * add-on's `struct.framing_part` the part lists under that class, draws
 * under Structure and takes the structure role in the clash check.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, activeClassRegistry, buildClassIndex, elementClass, elementViewCategory, executeCommand, withUpgradePolicy, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { building, checks, defineScript, equipment, parts, runScript, searchReference, sliceModel, units, type ClashReport, type ScriptContext, type ScriptDefinition, type ScriptOutput } from "@permitzip/bim-script";
import { serverProtocol } from "@permitzip/bim-sync";
import frameExample from "../examples/structural-frame-parts";

installFirstPartyAddOns();

const { ft, in: inch } = units;
const CLASS = "struct.framing_part";
const READS = { levels: true, kinds: ["beam", "column", "wall", "slab", "part", "part_type", "run_segment", "run_fitting", "mep_system"] };

function runCmds(model: ModelState, cmds: readonly Command[]): ModelState {
  let cur = model;
  withUpgradePolicy(() => true, () => {
    for (const cmd of cmds) {
      const res = executeCommand(cur, cmd);
      if (!res.ok) throw new Error(`Command ${cmd.type} failed: ${res.error.message}`);
      cur = { ...res.model, revision: (cur.revision + 1) as Revision };
    }
  });
  return cur;
}

const empty = (): ModelState => ({ modelId: "frame-parts", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS });

async function exec(model: ModelState, script: ScriptDefinition): Promise<{ readonly output: ScriptOutput; readonly model: ModelState }> {
  const slice = sliceModel(model, script.manifest.reads, [], serverProtocol().features);
  const output = await withUpgradePolicy(() => true, () => runScript(script, { slice, values: {}, scriptHash: "sha256:frame-parts" }));
  return { output, model: output.kind === "edits" ? runCmds(model, output.batches) : model };
}

const report = <T>(output: ScriptOutput, label: string): T => {
  const row = output.report?.find((r) => r.label === label);
  if (!row) throw new Error(`Missing report row '${label}'`);
  return row.value as T;
};

type Finding = NonNullable<ClashReport["findings"]>[number];
const brief = (r: ClashReport) => (r.findings ?? []).map((f: Finding) => `${f.rule}: ${f.message}`).sort();

/** A 6 in. square post 16 ft high, category generic, saved as `test.post`. */
function savePost(ctx: ScriptContext): void {
  const post = parts.part("Frame post", { type: "6 x 6 in.", category: "generic", hosting: "free" });
  post.box({ length: inch(6), width: inch(6), height: ft(16) });
  ctx.edit({ type: "save_part_types", label: "Frame post", types: [{ typeId: "test.post", definition: post.build() }] });
}

async function failure(run: (ctx: ScriptContext, level: string) => void): Promise<string> {
  const script = defineScript({
    kind: "layout", parameters: {}, reads: READS,
    run(ctx) {
      run(ctx, building.level(ctx, { name: "Level 1", elevation: ft(0) }));
    },
  });
  try {
    await exec(empty(), script);
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
  return "";
}

describe("the structural-frame-parts example", () => {
  it("reports 22 hard clashes as generic parts and one, the duct through the rod, once classed", async () => {
    const { output, model } = await exec(empty(), frameExample);
    expect(report(output, "Frame as generic parts")).toEqual({ hardClashes: 22, againstWalls: 12 });
    const after = report<{ classId: string; classed: string[]; hardClashes: { between: string[]; message: string }[]; clear: string[] }>(output, "Frame classed as structure");
    expect(after.classId).toBe(CLASS);
    expect(after.classed).toEqual(["BP-1", "BP-2", "BP-3", "BP-4", "BR-1", "BR-2", "FC-1", "FC-2", "FC-3", "FC-4"]);
    expect(after.hardClashes).toEqual([{ between: ["BR-1", "SA-HIGH"], message: expect.stringMatching(/^SA-HIGH .* passes .* into BR-1/) }]);
    expect(after.clear).toEqual(["BP-1", "BP-2", "BP-3", "BP-4", "BR-2", "FC-1", "FC-2", "FC-3", "FC-4", "SA-LOW"]);

    // One answer, three readers: the part's own class, the class list and the view category.
    const placed = Object.values(model.elements).filter((el) => el.kind === "part");
    expect(placed).toHaveLength(10);
    const index = buildClassIndex(activeClassRegistry(), model);
    for (const el of placed) {
      expect(elementClass(model.elements, el)).toBe(CLASS);
      expect(index.classesOf(el.id)).toEqual(expect.arrayContaining([CLASS, "gen.generic_model"]));
      expect(elementViewCategory(model.elements, el)).toBe("structure");
    }
    // The part types are what they were: the class is each placed part's own.
    for (const type of Object.values(model.elements)) if (type.kind === "part_type") expect(type.definition.category).toBe("generic");
  });
});

describe("equipment.setClass", () => {
  it.each([false, true])("keeps steel gaps as errors near a nominated part (explicit support: %s)", async (explicit) => {
    const { output } = await exec(empty(), defineScript({
      kind: "layout", parameters: {}, reads: READS,
      run(ctx) {
        const l1 = building.level(ctx, { name: "Level 1", elevation: ft(0) });
        const l2 = building.level(ctx, { name: "Level 2", elevation: ft(17) });
        // Wall face 8 in. short of the steel end. The part reaches the underside exactly.
        const wall = building.wall(ctx, { level: l1, from: { x: ft(-1), y: ft(-3) }, to: { x: ft(-1), y: ft(3) }, height: ft(17), thickness: inch(8) });
        const beam = building.beam(ctx, { level: l2, from: { x: ft(0), y: ft(0) }, to: { x: ft(20), y: ft(0) }, width: inch(8), depth: inch(12), mark: "B",
          values: { "material.id": "steel", ...(explicit ? { "struct.start_support": wall } : {}) } });
        savePost(ctx);
        const post = equipment.place(ctx, { level: l1, type: "test.post", at: { x: ft(0), y: ft(0) }, mark: "P1" });
        const run = (ids: string[]) => checks.clashes(ctx, { onlyRules: ["struct.steel_connectivity"],
          ruleParams: { "struct.beam_end_unsupported": { candidate_part_ids: ids } } });
        ctx.report("ids", [beam, wall].sort());
        ctx.report("ordinary", run([]));
        ctx.report("review", run([post.id]));
      },
    }));
    const before = report<Finding[]>(output, "ordinary");
    const after = report<Finding[]>(output, "review");
    expect(before).toHaveLength(1);
    expect(before[0]?.message).toContain("centerline connects to nothing");
    expect(before[0]?.message).not.toContain("Candidate part");
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ rule: "struct.steel_connectivity", severity: "error", subject: "start", elementIds: report(output, "ids") });
    if (explicit) expect(after).toEqual(before);
    else expect(after[0]?.message).toContain("Candidate part P1");
  });

  it("flags a frame part near a free end for review without crediting it with bearing", async () => {
    const script = defineScript({
      kind: "layout", parameters: {}, reads: READS,
      run(ctx) {
        const l1 = building.level(ctx, { name: "Level 1", elevation: ft(0) });
        const l2 = building.level(ctx, { name: "Level 2", elevation: inch(205) });
        // Soffit at 192.5 in. A sloped rafter reaches about 192 in. at the start.
        building.beam(ctx, { level: l2, from: { x: ft(0), y: ft(0) }, to: { x: ft(20), y: ft(0) }, width: inch(8), depth: inch(12.5), mark: "B" });
        savePost(ctx);
        const post = (mark: string, x: number, y = 0, rotationDeg = 0) =>
          equipment.place(ctx, { level: l1, type: "test.post", at: { x: inch(x), y: inch(y) }, mark, rotationDeg });
        const rafter = parts.pieceAlong(
          { x: ft(0), y: ft(-3), z: inch(188) }, { x: ft(0), y: ft(3), z: inch(190) },
          [[-76.2, -76.2], [76.2, -76.2], [76.2, 76.2], [-76.2, 76.2]],
        );
        ctx.edit({ type: "save_part_types", label: "Sloping frame", types: [{
          typeId: "test.rafter",
          definition: {
            familyName: "Frame", typeName: "Sloping", category: "generic", typeParams: [], typeValues: {},
            instanceParams: [], connectors: [], tagFields: ["mark"], geometry: [rafter],
            symbol: [{ kind: "line", from: [0, -914.4], to: [0, 914.4] }], source: { kind: "script", key: "frame" },
          },
        }] });
        const start = equipment.place(ctx, { level: l1, type: "test.rafter", at: { x: ft(0), y: ft(0) }, mark: "F1" });
        post("GENERIC", 240);
        // The rotated post's bounding box clips the far corner but its solid misses.
        const corner = post("MISS", 244, 8, 45);
        const mid = post("MID", 120);
        const check = (gap: number) => checks.clashReport(ctx, { types: ["structure"], detail: "full", ruleParams: { "struct.bearing_length": { seat_gap_in: gap } } });
        ctx.report("unclassified", check(1));
        // A generic part through this wall must still be a hard clash after opting into review.
        building.wall(ctx, { level: l1, from: { x: ft(10), y: ft(-3) }, to: { x: ft(10), y: ft(3) }, height: ft(10), thickness: inch(8) });
        const review = (ids: string[]) => checks.clashReport(ctx, { types: ["structure", "hard"], detail: "full",
          ruleParams: { "struct.beam_end_unsupported": { candidate_part_ids: ids } } });
        ctx.report("baseline", review([]));
        ctx.report("candidate", review([start.id, mid.id, corner.id, "test.post"]));
        ctx.report("after", review([]));
        equipment.setClass(ctx, { parts: [start.id, corner.id, mid.id], classId: CLASS });
        ctx.report("normal", check(1));
        ctx.report("tight", check(0.25));
      },
    });
    const { output } = await exec(empty(), script);
    const normal = report<ClashReport>(output, "normal");
    expect(brief(normal)).toEqual([
      "struct.beam_end_unsupported: B has no verified support at its end. Check for a missing seat, connection or cantilever.",
      "struct.beam_end_unsupported: B has no verified support at its start. Candidate part F1 is near the underside. Verify the connection and load path.",
    ]);
    expect(normal.findings?.map((f) => f.severity)).toEqual(["warning", "warning"]);
    const before = report<ClashReport>(output, "baseline").findings ?? [];
    const review = report<ClashReport>(output, "candidate").findings ?? [];
    const hard = (rows: readonly Finding[]) => rows.filter((f) => f.rule === "clash-hard");
    expect(hard(before).length).toBeGreaterThan(0);
    expect(hard(review)).toEqual(hard(before));
    expect(review.filter((f) => f.rule === "struct.beam_end_unsupported").map((f) => f.message).sort())
      .toEqual(normal.findings?.map((f) => f.message).sort());
    expect(report<ClashReport>(output, "after").findings).toEqual(before);
    const tight = brief(report<ClashReport>(output, "tight"));
    expect(brief(report<ClashReport>(output, "unclassified"))).toEqual(tight);
    expect(tight).toHaveLength(2);
    expect(tight.join(" ")).not.toContain("Candidate part");
  });

  it("a part classed as structure starts no clash and is not read by struct.member_clash; native members and unclassed parts are checked as before", async () => {
    const script = defineScript({
      kind: "layout", parameters: {}, reads: READS,
      run(ctx) {
        const l1 = building.level(ctx, { name: "Level 1", elevation: ft(0) });
        const l2 = building.level(ctx, { name: "Level 2", elevation: ft(12) });
        const l3 = building.level(ctx, { name: "Level 3", elevation: ft(23) });
        const col = (mark: string, x: number, top = l2) => building.column(ctx, { level: l1, topLevel: top, at: { x: ft(x), y: ft(0) }, width: inch(34), depth: inch(34), columnMaterial: "concrete", mark });
        // C-2 runs on up through B-1 at mid-span: a native member clash.
        col("C-1", 0); col("C-3", 40); col("C-2", 20, l3);
        building.beam(ctx, { level: l2, from: { x: ft(0), y: ft(0) }, to: { x: ft(40), y: ft(0) }, width: inch(16), depth: inch(30), mark: "B-1" });
        savePost(ctx);
        // Two posts up through the same beam, either side of C-2.
        const classed = equipment.place(ctx, { level: l1, type: "test.post", at: { x: ft(10), y: ft(0) }, mark: "POST-S" });
        equipment.place(ctx, { level: l1, type: "test.post", at: { x: ft(30), y: ft(0) }, mark: "POST-G" });
        ctx.report("classed", equipment.setClass(ctx, { parts: classed, classId: CLASS }));
        ctx.report("hard", checks.clashReport(ctx, { scope: "all", types: ["hard"], detail: "full", maxFindings: 100 }));
        ctx.report("structure", checks.clashReport(ctx, { types: ["structure"], detail: "full", maxFindings: 100 }));
        // Cleared, the post is a service again.
        equipment.setClass(ctx, { parts: [classed.id], classId: null });
        ctx.report("cleared", checks.clashReport(ctx, { scope: "all", types: ["hard"], detail: "full", maxFindings: 100 }));
      },
    });
    const { output } = await exec(empty(), script);
    expect(report<string[]>(output, "classed")).toHaveLength(1);
    const member = "struct.member_clash: B-1 and C-2 overlap 1'-4\", away from either one's end: not a joint";
    expect(brief(report<ClashReport>(output, "hard"))).toEqual([expect.stringMatching(/^clash-hard: POST-G passes .* into beam-/), member]);
    expect(brief(report<ClashReport>(output, "structure"))).toEqual([member]);
    expect(brief(report<ClashReport>(output, "cleared"))).toEqual([expect.stringMatching(/^clash-hard: POST-G passes .* into beam-/), expect.stringMatching(/^clash-hard: POST-S passes .* into beam-/), member]);
  });

  it("classes every placed part of a part type, and sends one set_element_class edit", async () => {
    const script = defineScript({
      kind: "layout", parameters: {}, reads: READS,
      run(ctx) {
        const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
        savePost(ctx);
        const ids = [0, 10, 20].map((x) => equipment.place(ctx, { level, type: "test.post", at: { x: ft(x), y: ft(0) }, mark: `P-${x}` }).id);
        ctx.report("placed", ids);
        ctx.report("classed", equipment.setClass(ctx, { type: "test.post", classId: CLASS }));
      },
    });
    const { output, model } = await exec(empty(), script);
    expect(report<string[]>(output, "classed")).toEqual(report<string[]>(output, "placed"));
    if (output.kind !== "edits") throw new Error("expected edits");
    const sent = output.batches.flatMap<Command>((c) => (c.type === "batch_edits" ? c.commands : [c]));
    expect(sent.filter((c) => c.type === "set_element_class")).toEqual([{ type: "set_element_class", elementIds: report<string[]>(output, "placed"), classId: CLASS }]);
    expect(Object.values(model.elements).filter((el) => el.kind === "part" && el.classId === CLASS)).toHaveLength(3);
  });

  it("refuses a type-wide edit on a partial set, while named parts can still be classed", async () => {
    const seed = defineScript({
      kind: "layout", parameters: {}, reads: READS,
      run(ctx) {
        const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
        savePost(ctx);
        for (const x of [0, 10]) equipment.place(ctx, { level, type: "test.post", id: `post-${x}`, at: { x: ft(x), y: ft(0) } });
      },
    });
    const { model } = await exec(empty(), seed);
    const selected = (byType: boolean, reads: { ids?: string[]; kinds?: string[] } = { ids: ["test.post", "post-0"] }) => defineScript({
      kind: "layout", parameters: {}, reads: { levels: true, ...reads },
      run(ctx) {
        const ids = equipment.setClass(ctx, { ...(byType ? { type: "test.post" } : { parts: "post-0" }), classId: CLASS });
        ctx.report("classed", ids);
      },
    });
    await expect(exec(model, selected(true))).rejects.toThrow(/part.*reads.kinds/);
    // Reading all parts also brings the type referenced by each one.
    const all = await exec(model, selected(true, { kinds: ["part"] }));
    expect([...report<string[]>(all.output, "classed")].sort()).toEqual(["post-0", "post-10"]);
    const { output } = await exec(model, selected(false));
    expect(report(output, "classed")).toEqual(["post-0"]);
  });

  it("says in plain words what it can't class", async () => {
    expect(await failure((ctx) => equipment.setClass(ctx, { classId: CLASS }))).toContain("equipment.setClass needs `parts` (placed part ids) or `type`");
    expect(await failure((ctx) => equipment.setClass(ctx, { parts: "nothing-here", classId: CLASS }))).toContain("\"nothing-here\" isn't in the model");
    expect(await failure((ctx, level) => {
      const wall = building.wall(ctx, { level, from: { x: ft(0), y: ft(0) }, to: { x: ft(10), y: ft(0) }, thickness: inch(8), height: ft(10) });
      equipment.setClass(ctx, { parts: wall, classId: CLASS });
    })).toMatch(/is a wall, not a placed part\. Class another kind of element with ctx\.edit\(\{ type: "set_element_class"/);
    expect(await failure((ctx) => equipment.setClass(ctx, { type: "test.missing", classId: CLASS }))).toContain("part type \"test.missing\" isn't in this model");
    expect(await failure((ctx) => {
      savePost(ctx);
      equipment.setClass(ctx, { type: "test.post", classId: CLASS });
    })).toContain("no part of type \"test.post\" is placed yet");
    expect(await failure((ctx) => equipment.setClass(ctx, { parts: "x", classId: undefined as unknown as string }))).toContain("equipment.setClass needs `classId`");
    expect(await failure((ctx) => equipment.setClass(ctx, { parts: "x", classId: CLASS, structure: true } as unknown as Parameters<typeof equipment.setClass>[1]))).toContain("structure");
  });

  it("the kernel refuses the class on anything but a part, and a class the model doesn't know", () => {
    const base = runCmds(empty(), [
      { type: "create_level", levelId: "l1", name: "Level 1", elevationMm: 0 },
      { type: "create_element", elementId: "w1", levelId: "l1", kind: "wall", placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 3000, y: 0 } }, size: { thicknessMm: 200, heightMm: 3000 } },
    ] as Command[]);
    const onWall = withUpgradePolicy(() => true, () => executeCommand(base, { type: "set_element_class", elementIds: ["w1"], classId: CLASS } as Command));
    expect(onWall.ok).toBe(false);
    const cls = activeClassRegistry().getClass(CLASS);
    expect(cls).toMatchObject({ discipline: "structure", parent: "gen.generic_model", drawsUnder: "structure" });
    expect(cls?.recognize).toEqual({ elementKinds: ["part"], where: [{ path: "classId", op: "equals", value: CLASS }] });
    // Explicit only: written to IFC, never claimed from one, so no imported product lands in it by guessing.
    expect(cls?.ifc).toMatchObject({ entity: "IfcBuildingElementProxy", exportOnly: true });
  });

  it("the reference finds it from the words a person uses for the problem", () => {
    const top = (q: string) => searchReference(q).slice(0, 6).map((h) => `${h.kind}:${h.name}`);
    for (const q of [
      "steel frame imported as parts clashes with the wall it stands in",
      "mark a part as structure",
      "base plate and brace rod reported as hard clash",
      "set the class of a placed part",
    ]) {
      expect(top(q)).toEqual(expect.arrayContaining([expect.stringMatching(/^(function:equipment\.setClass|example:structural-frame-parts)$/)]));
    }
  });
});
