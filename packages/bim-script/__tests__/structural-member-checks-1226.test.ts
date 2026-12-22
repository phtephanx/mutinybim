/**
 * @jest-environment node
 *
 * #1226: the coordination check never measured structure against structure.
 * `clash-hard` starts only from services, so a beam run through a column
 * reported nothing, and no rule measured how far a precast tee sits on its
 * girder's ledge. `struct.member_clash`, `struct.bearing_length` and
 * `struct.beam_end_unsupported` (the Structural add-on) run under
 * `types: ["structure"]`; the member clash also runs under `"hard"`. Joints (a seat, a framed end, a beam over a column's
 * top, a topping over its tees) are read from geometry and stay quiet.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, executeCommand, withUpgradePolicy, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { building, checks, defineScript, runScript, searchReference, sliceModel, units, type ClashReport, type ScriptContext, type ScriptDefinition, type ScriptOutput } from "@permitzip/bim-script";
import { serverProtocol } from "@permitzip/bim-sync";
import pocketExample from "../examples/beam-pocket-check";
import blockoutExample from "../examples/double-tee-column-blockout";
import steelExample from "../examples/steel-connectivity-check";
import rollExample from "../examples/beam-roll";
import precastExample from "../examples/precast-bearing-check";

installFirstPartyAddOns();

const { ft, in: inch } = units;
const READS = { levels: true, kinds: ["beam", "column", "wall", "slab"] };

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

const empty = (): ModelState => ({ modelId: "issue-1226", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS });

async function exec(model: ModelState, script: ScriptDefinition): Promise<{ readonly output: ScriptOutput; readonly model: ModelState }> {
  const slice = sliceModel(model, script.manifest.reads, [], serverProtocol().features);
  const output = await withUpgradePolicy(() => true, () => runScript(script, { slice, values: {}, scriptHash: "sha256:issue-1226" }));
  return { output, model: output.kind === "edits" ? runCmds(model, output.batches) : model };
}

const report = <T>(output: ScriptOutput, label: string): T => {
  const row = output.report?.find((r) => r.label === label);
  if (!row) throw new Error(`Missing report row '${label}'`);
  return row.value as T;
};

type Finding = NonNullable<ClashReport["findings"]>[number];
const brief = (r: ClashReport) => (r.findings ?? []).map((f: Finding) => `${f.rule}: ${f.message}`).sort();

/** Builds a frame with `build`, then reports the structure check (and any other spec) on it. */
async function check(build: (ctx: ScriptContext, l: { l1: string; l2: string; l3: string }) => void, extra: Record<string, Parameters<typeof checks.clashReport>[1]> = {}) {
  const script = defineScript({
    kind: "layout", parameters: {}, reads: READS,
    run(ctx) {
      const l1 = building.level(ctx, { name: "Level 1", elevation: ft(0) });
      const l2 = building.level(ctx, { name: "Level 2", elevation: ft(12) });
      const l3 = building.level(ctx, { name: "Level 3", elevation: ft(23) });
      build(ctx, { l1, l2, l3 });
      ctx.report("structure", checks.clashReport(ctx, { types: ["structure"], detail: "full", maxFindings: 100 }));
      for (const [label, spec] of Object.entries(extra)) ctx.report(label, checks.clashReport(ctx, spec));
    },
  });
  const { output } = await exec(empty(), script);
  return (label = "structure") => report<ClashReport>(output, label);
}

const col = (ctx: ScriptContext, l: { l1: string; l2: string }, mark: string, x: number, y: number, top = l.l2) =>
  building.column(ctx, { level: l.l1, topLevel: top, at: { x: ft(x), y: ft(y) }, width: inch(34), depth: inch(34), columnMaterial: "concrete", mark });

// The structure rules also read nearby members. A blank test model hides a
// missing element_type read that would stop the same example on the Showcase.
it.each([
  ["beam roll", rollExample],
  ["beam pocket", pocketExample],
  ["double-tee blockout", blockoutExample],
  ["steel connections", steelExample],
  ["precast bearing", precastExample],
] as const)("runs the %s example alongside a type-defined steel beam", async (_, example) => {
  const { model } = await exec(empty(), defineScript({ kind: "layout", parameters: {}, reads: { all: true }, run(ctx) {
    const level = building.level(ctx, { name: "Existing", elevation: ft(0) });
    ctx.edit({ type: "create_element_type", typeId: "type-bm-w16x26", name: "Steel Beam — W16×26", forKinds: ["beam"], values: { "struct.section": "W16x26" } });
    ctx.edit({ type: "create_element", elementId: "existing", levelId: level, kind: "beam", classId: "struct.beam_steel", typeId: "type-bm-w16x26",
      placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 6000, y: 0 } } });
  } }));
  const after = await exec(model, example);
  expect(after.output.kind).toBe("edits");
  expect(after.model.elements.existing).toEqual(model.elements.existing);
  expect(after.output.report?.length).toBeGreaterThan(0);
});

describe("#1226 structure against structure: the precast bay example", () => {
  it("reports the 1 in. tee seats and the beam through C-5, and nothing for the joints; clean after the fix", async () => {
    const { output } = await exec(empty(), precastExample);
    const before = report<ClashReport>(output, "Before: structure against structure");
    expect(brief(before)).toEqual([
      "struct.bearing_length: DT-2 bears 1\" on IT-1 at its start; it needs 3\" (clear span/180, at least 3\")",
      "struct.bearing_length: DT-2 bears 1\" on IT-2 at its end; it needs 3\" (clear span/180, at least 3\")",
      "struct.member_clash: B-1 and C-5 overlap 1'-4\", away from either one's end: not a joint",
    ]);
    // Each finding names its members and carries a marker point at the joint.
    const seat = before.findings?.find((f: Finding) => f.message.includes("IT-1"));
    expect(seat).toMatchObject({ severity: "error", at: { level: "PC Level 2", x_ft: 622, y_ft: 0.9 } });
    expect(report<string[][]>(output, "Steel connection review")).toEqual([
      ["steel_connection:start", expect.stringContaining('HSS-1 bears 1" on C-6'), expect.stringContaining("Verify the steel connection")],
    ]);
    expect(report<ClashReport>(output, "After: structure against structure").total).toBe(0);
    const rules = report<{ id: string; severity: string; parameters: string[]; limits?: string }[]>(output, "The rules and their settings");
    expect(rules.map((r) => r.id)).toEqual(["struct.member_clash", "struct.bearing_length", "struct.beam_end_unsupported"]);
    expect(rules.map((r) => r.severity)).toEqual(["error", "error", "warning"]);
    expect(rules[1]!.parameters).toEqual(expect.arrayContaining(["min_bearing_in = 3 in", "span_ratio = 180 ratio", "seat_gap_in = 1 in"]));
    // Only the review list lives here. Seat settings remain on struct.bearing_length.
    expect(rules[2]!.parameters).toEqual(["candidate_part_ids = "]);
    expect(rules[2]!.limits).toMatch(/set on struct\.bearing_length \(seat_gap_in, end_zone_in, check_steel\)/);
  });

  it("the reference finds the example and the clash type from a reviewer's words", () => {
    const top = (q: string) => searchReference(q).slice(0, 6).map((h) => `${h.kind}:${h.name}`);
    expect(top("precast double tee bearing length on ledge")).toEqual(expect.arrayContaining(["example:precast-bearing-check"]));
    expect(top("post standing on a beam")).toEqual(expect.arrayContaining(["example:timber-post-and-beam-stages"]));
    expect(top("what does this upper floor post stand on")).toEqual(expect.arrayContaining(["example:timber-post-and-beam-stages"]));
    expect(top("beam through column clash structure")).toEqual(expect.arrayContaining(["example:precast-bearing-check"]));
    expect(top("beam through a column")).toContain("example:precast-bearing-check");
    expect(top("precast beam column clash")).toContain("example:precast-bearing-check");
  });
});

describe("#1226 struct.member_clash", () => {
  it("clears a purlin rolled flush with a sloped beam and still catches penetration", async () => {
    const { output } = await exec(empty(), rollExample);
    expect(report(output, "Member clashes")).toEqual({ flat: 1, lowered: 1, seated: 0 });
  });

  it("a beam through a column mid-span is a hard clash: the reviewer's own call now finds it (it found 0 before)", async () => {
    const result = await check((ctx, l) => {
      col(ctx, l, "C-1", 0, 0); col(ctx, l, "C-3", 40, 0); col(ctx, l, "C-2", 20, 0, l.l3);
      building.beam(ctx, { level: l.l2, from: { x: ft(0), y: ft(0) }, to: { x: ft(40), y: ft(0) }, width: inch(16), depth: inch(30), mark: "B-1" });
    }, { review: { scope: "all", types: ["hard", "clearance", "junctions"], detail: "compact" } });
    expect(brief(result())).toEqual(["struct.member_clash: B-1 and C-2 overlap 1'-4\", away from either one's end: not a joint"]);
    expect(brief(result("review"))).toEqual(["struct.member_clash: B-1 and C-2 overlap 1'-4\", away from either one's end: not a joint"]);
  });

  it("joints are not clashes: beam ends in columns, a continuous beam over a column's top, a column on a beam, a wall ending in a column", async () => {
    const result = await check((ctx, l) => {
      col(ctx, l, "C-1", 0, 0); col(ctx, l, "C-2", 20, 0); col(ctx, l, "C-3", 40, 0);
      // Continuous over C-2, whose top is the beam's top.
      building.beam(ctx, { level: l.l2, from: { x: ft(0), y: ft(0) }, to: { x: ft(40), y: ft(0) }, width: inch(16), depth: inch(30), mark: "B-1" });
      // A column standing on the beam.
      building.column(ctx, { level: l.l2, topLevel: l.l3, at: { x: ft(30), y: ft(0) }, width: inch(12), depth: inch(12), mark: "C-4" });
      // A wall from C-1's centre to C-5's.
      col(ctx, l, "C-5", 0, 30);
      building.wall(ctx, { level: l.l1, from: { x: ft(0), y: ft(0) }, to: { x: ft(0), y: ft(30) }, thickness: inch(8), height: ft(10) });
    });
    expect(brief(result())).toEqual([]);
  });

  it("a beam through a wall mid-span is a clash; a beam pocketed into the wall at its end is a seat", async () => {
    const result = await check((ctx, l) => {
      building.wall(ctx, { level: l.l1, from: { x: ft(20), y: ft(-10) }, to: { x: ft(20), y: ft(10) }, thickness: inch(8), height: ft(20), id: "wall-w1" });
      col(ctx, l, "C-1", 0, 0); col(ctx, l, "C-3", 40, 0);
      building.beam(ctx, { level: l.l2, from: { x: ft(0), y: ft(0) }, to: { x: ft(40), y: ft(0) }, width: inch(16), depth: inch(30), mark: "B-1" });
      building.wall(ctx, { level: l.l1, from: { x: ft(0), y: ft(20) }, to: { x: ft(40), y: ft(20) }, thickness: inch(8), height: ft(20), id: "wall-w2" });
      col(ctx, l, "C-6", 20, 40);
      building.beam(ctx, { level: l.l2, from: { x: ft(20), y: ft(20) }, to: { x: ft(20), y: ft(40) }, width: inch(16), depth: inch(30), mark: "B-2" });
    });
    expect(brief(result())).toEqual([expect.stringMatching(/^struct\.member_clash: B-1 and wall .* overlap 8", away from either one's end: not a joint$/)]);
  });

  it.each([
    ["before", "early", "phase-new", 1],
    ["after", "phase-new", "early", 0],
  ] as const)("a beam installed %s demolition agrees on full and partial script reads", async (_, built, demolished, expected) => {
    const setup = defineScript({
      kind: "layout", parameters: {}, reads: READS,
      run(ctx) {
        const l1 = building.level(ctx, { name: "Level 1", elevation: ft(0) });
        const l2 = building.level(ctx, { name: "Level 2", elevation: ft(12) });
        const wall = building.wall(ctx, { level: l1, from: { x: ft(20), y: ft(-10) }, to: { x: ft(20), y: ft(10) }, thickness: inch(8), height: ft(20) });
        const beam = building.beam(ctx, { level: l2, from: { x: ft(0), y: ft(0) }, to: { x: ft(40), y: ft(0) }, width: inch(16), depth: inch(30), mark: "B-1" });
        ctx.edit({ type: "create_phase", phaseId: "early", name: "Early work", after: "phase-existing" });
        ctx.edit({ type: "create_phase", phaseId: "unrelated", name: "Future work" });
        ctx.edit({ type: "set_element_phases", ids: [wall], phaseCreated: "phase-existing", phaseDemolished: demolished });
        ctx.edit({ type: "set_element_phases", ids: [beam], phaseCreated: built });
      },
    });
    const { model } = await exec(empty(), setup);
    const count = async (all: boolean) => {
      const { output } = await exec(model, defineScript({
        kind: "layout", parameters: {}, reads: all ? { all: true } : READS,
        run(ctx) {
          ctx.report("clashes", checks.clashReport(ctx, { scope: "all", onlyRules: ["struct.member_clash"], types: ["structure"] }));
        },
      }));
      return report<ClashReport>(output, "clashes").total;
    };
    expect(await count(true)).toBe(expected);
    expect(await count(false)).toBe(expected);
    const slice = sliceModel(model, READS);
    expect(slice.elements.early?.kind).toBe("organization");
    expect(slice.elements.unrelated).toBeUndefined();
  });

  it.each([
    ["an existing wall that stays", { phaseCreated: "phase-existing" }, 1],
    ["an existing wall demolished in the phase that builds the beam", { phaseCreated: "phase-existing", phaseDemolished: "phase-new" }, 0],
    ["an existing wall demolished only in a later phase", { phaseCreated: "phase-existing", phaseDemolished: "phase-later" }, 1],
  ] as const)("phases: new framing through %s (%s clash)", async (_name, wallPhases, expected) => {
    const result = await check((ctx, l) => {
      ctx.edit({ type: "create_phase", phaseId: "phase-later", name: "Later" });
      const wall = building.wall(ctx, { level: l.l1, from: { x: ft(20), y: ft(-10) }, to: { x: ft(20), y: ft(10) }, thickness: inch(8), height: ft(20), id: "wall-existing" });
      ctx.edit({ type: "set_element_phases", ids: [wall], ...wallPhases });
      col(ctx, l, "C-1", 0, 0); col(ctx, l, "C-3", 40, 0);
      // New framing, in the model's active phase (New construction).
      building.beam(ctx, { level: l.l2, from: { x: ft(0), y: ft(0) }, to: { x: ft(40), y: ft(0) }, width: inch(16), depth: inch(30), mark: "B-1" });
      ctx.note({ publicNote: "Phased frame" });
    }, { hard: { scope: "all", types: ["hard"], detail: "compact" } });
    const memberClashes = (label?: string) => brief(result(label)).filter((line) => line.startsWith("struct.member_clash: B-1 and wall"));
    expect(memberClashes()).toHaveLength(expected);
    // The same pair under types: ["hard"].
    expect(memberClashes("hard")).toHaveLength(expected);
  });

  it("a topping on its tees is not a clash; a beam rising above the top of a slab is", async () => {
    const result = await check((ctx, l) => {
      col(ctx, l, "C-1", 0, 0); col(ctx, l, "C-2", 30, 0); col(ctx, l, "C-3", 0, 40); col(ctx, l, "C-4", 30, 40);
      building.floor(ctx, { level: l.l2, thickness: inch(3), points: [{ x: ft(0), y: ft(0) }, { x: ft(30), y: ft(0) }, { x: ft(30), y: ft(40) }, { x: ft(0), y: ft(40) }], mark: "TOPPING" });
      building.beam(ctx, { level: l.l2, from: { x: ft(0), y: ft(0) }, to: { x: ft(30), y: ft(0) }, width: inch(24), depth: inch(46), mark: "IT-1" });
      building.beam(ctx, { level: l.l2, from: { x: ft(0), y: ft(40) }, to: { x: ft(30), y: ft(40) }, width: inch(24), depth: inch(46), mark: "IT-2", baseOffset: inch(6) });
    });
    expect(brief(result())).toEqual(["struct.member_clash: IT-2 rises 6\" above the top of TOPPING"]);
  });
});

describe("#1226 struct.bearing_length", () => {
  const bay = (seatIn: number) => (ctx: ScriptContext, l: { l1: string; l2: string }) => {
    col(ctx, l, "C-1", 0, 0); col(ctx, l, "C-2", 30, 0); col(ctx, l, "C-3", 0, 40); col(ctx, l, "C-4", 30, 40);
    building.beam(ctx, { level: l.l2, from: { x: ft(0), y: ft(0) }, to: { x: ft(30), y: ft(0) }, width: inch(24), depth: inch(46), mark: "IT-1" });
    building.beam(ctx, { level: l.l2, from: { x: ft(0), y: ft(40) }, to: { x: ft(30), y: ft(40) }, width: inch(24), depth: inch(46), mark: "IT-2" });
    building.beam(ctx, { level: l.l2, from: { x: ft(15), y: ft(1 - seatIn / 12) }, to: { x: ft(15), y: ft(39 + seatIn / 12) }, width: ft(12), depth: inch(34), mark: "DT-1" });
  };

  it("explains an omitted steel beam in the structural coordination report", async () => {
    const result = await check((ctx, l) => {
      building.beam(ctx, {
        id: "missing-section", classId: "struct.beam_steel", level: l.l2,
        from: { x: ft(0), y: ft(0) }, to: { x: ft(30), y: ft(0) },
      });
    });
    expect(brief(result())).toEqual([expect.stringMatching(/^struct\.beam_section_unresolved: .*missing-section.*clash geometry is omitted/)]);
  });

  it("requires the beam type for a named section check on a partial script read", async () => {
    const seeded = (await exec(empty(), defineScript({ kind: "layout", parameters: {}, reads: READS, run(ctx) {
      const level = building.level(ctx, { name: "Roof", elevation: ft(15) });
      building.beam(ctx, { id: "steel", level, from: { x: ft(0), y: ft(0) }, to: { x: ft(30), y: ft(0) }, section: "W14X22" });
    } }))).model;
    const model = runCmds(seeded, [{
      type: "create_element_type", typeId: "steel-type", name: "Steel", forKinds: ["beam"], values: { "struct.section": "UNKNOWN" },
    }]);
    const beam = model.elements.steel;
    const type = model.elements["steel-type"];
    if (beam?.kind !== "beam" || type?.kind !== "element_type") throw new Error("Missing steel beam or type");
    const typed = { ...model, elements: { ...model.elements, steel: { ...beam, values: {}, typeId: type.id } } };
    const inspect = (kinds: string[]) => defineScript({ kind: "check", parameters: {}, reads: { levels: true, kinds }, run(ctx) {
      ctx.report("sections", checks.clashReport(ctx, { onlyRules: ["struct.beam_section_unresolved"], detail: "full" }));
    } });
    await expect(exec(typed, inspect(["beam"]))).rejects.toThrow(/steel-type.*element_type/);
    const { output } = await exec(typed, inspect(["beam", "element_type"]));
    expect(brief(report<ClashReport>(output, "sections"))).toEqual([expect.stringContaining("UNKNOWN")]);

    // The repair suggested by the warning is an instance change, never a silent type edit.
    const fixed = await exec(typed, defineScript({ kind: "layout", parameters: {}, reads: { levels: true, kinds: ["beam", "element_type"] }, run(ctx) {
      building.setSection(ctx, "steel", "W14X22");
    } }));
    expect(fixed.model.elements["steel-type"]).toEqual(type);
    const checked = await exec(fixed.model, inspect(["beam", "element_type"]));
    expect(brief(report<ClashReport>(checked.output, "sections"))).toEqual([]);
  });

  it("uses the tee type ahead of a stale steel name for both seats, and requires a partial read to carry that type", async () => {
    const seeded = (await exec(empty(), defineScript({ kind: "layout", parameters: {}, reads: READS, run(ctx) {
      const l1 = building.level(ctx, { name: "Level 1", elevation: ft(0) });
      const l2 = building.level(ctx, { name: "Level 2", elevation: ft(12) });
      bay(1)(ctx, { l1, l2 });
    } }))).model;
    const typeId = "tee-type";
    const model = runCmds(seeded, [{
      type: "create_element_type", typeId, name: "Double tee", forKinds: ["beam"], values: { "struct.section": "12DT34" },
    }]);
    const tee = Object.values(model.elements).find(el => el.kind === "beam" && el.values?.mark === "DT-1");
    if (tee?.kind !== "beam") throw new Error("Missing tee");
    const type = model.elements[typeId];
    if (type?.kind !== "element_type") throw new Error("Missing tee type");
    const legacy = { ...tee, classId: "struct.beam_precast", typeId: type.id, sectionName: "W16X26" };
    const typed = { ...model, elements: { ...model.elements, [tee.id]: legacy } };
    const inspect = (kinds: string[]) => defineScript({ kind: "check", parameters: {}, reads: { levels: true, kinds }, run(ctx) {
      ctx.report("seats", checks.clashReport(ctx, { types: ["structure"], detail: "full" }));
    } });
    const { output } = await exec(typed, inspect([...READS.kinds, "element_type"]));
    expect(brief(report<ClashReport>(output, "seats"))).toEqual([
      expect.stringMatching(/^struct\.bearing_length: DT-1 bears 1" on IT-1 at its start/),
      expect.stringMatching(/^struct\.bearing_length: DT-1 bears 1" on IT-2 at its end/),
    ]);
    await expect(exec(typed, inspect(READS.kinds))).rejects.toThrow(/tee-type.*element_type/);
  });

  it("a 12DT34 seated 4 in. on each inverted-tee ledge passes; 1 in. is flagged at both ends", async () => {
    expect(brief((await check(bay(4)))())).toEqual([]);
    expect(brief((await check(bay(1)))())).toEqual([
      "struct.bearing_length: DT-1 bears 1\" on IT-1 at its start; it needs 3\" (clear span/180, at least 3\")",
      "struct.bearing_length: DT-1 bears 1\" on IT-2 at its end; it needs 3\" (clear span/180, at least 3\")",
    ]);
  });

  it("takes the larger of the span / 180 and the minimum: a 60 ft tee needs 3 7/8 in.", async () => {
    const result = await check((ctx, l) => {
      col(ctx, l, "C-1", 0, 0); col(ctx, l, "C-2", 30, 0); col(ctx, l, "C-3", 0, 60); col(ctx, l, "C-4", 30, 60);
      building.beam(ctx, { level: l.l2, from: { x: ft(0), y: ft(0) }, to: { x: ft(30), y: ft(0) }, width: inch(24), depth: inch(46), mark: "IT-1" });
      building.beam(ctx, { level: l.l2, from: { x: ft(0), y: ft(60) }, to: { x: ft(30), y: ft(60) }, width: inch(24), depth: inch(46), mark: "IT-2" });
      building.beam(ctx, { level: l.l2, from: { x: ft(15), y: inch(9) }, to: { x: ft(15), y: ft(60 - 9 / 12) }, width: ft(12), depth: inch(34), mark: "DT-1" });
    });
    // Seats of 3 in.; the clear span is 60 ft - 2 x 9 in. - 2 x 3 in. = 58 ft: 696 in. / 180 = 3.87 in., 3 7/8 in. rounded up
    expect(brief(result())).toEqual([
      "struct.bearing_length: DT-1 bears 3\" on IT-1 at its start; it needs 3.875\" (clear span/180, at least 3\")",
      "struct.bearing_length: DT-1 bears 3\" on IT-2 at its end; it needs 3.875\" (clear span/180, at least 3\")",
    ]);
  });

  it("checks.configureRules sets the minimum (2 in. for a slab member) for every check of the model", async () => {
    const script = defineScript({
      kind: "layout", parameters: {}, reads: READS,
      run(ctx) {
        const l1 = building.level(ctx, { name: "Level 1", elevation: ft(0) });
        const l2 = building.level(ctx, { name: "Level 2", elevation: ft(12) });
        bay(2)(ctx, { l1, l2 });
        ctx.report("shipped", checks.clashReport(ctx, { types: ["structure"] }).total);
        checks.configureRules(ctx, { layer: "project", rules: { "struct.bearing_length": { params: { min_bearing_in: 2, span_ratio: 0 } } }, note: "Hollow-core members: 2 in. minimum seat" });
        ctx.report("configured", checks.clashReport(ctx, { types: ["structure"] }).total);
        ctx.note({ publicNote: "Hollow-core seats" });
      },
    });
    const { output } = await exec(empty(), script);
    expect(report<number>(output, "shipped")).toBe(2);
    expect(report<number>(output, "configured")).toBe(0);
  });

  it("reports only the project minimum on a short seat when the span check is off", async () => {
    const result = await check((ctx, l) => {
      bay(1)(ctx, l);
      checks.configureRules(ctx, { layer: "project", rules: { "struct.bearing_length": { params: { min_bearing_in: 2, span_ratio: 0 } } }, note: "Check the fixed project minimum only" });
      ctx.note({ publicNote: "Fixed bearing minimum" });
    });
    expect(brief(result())).toEqual([
      'struct.bearing_length: DT-1 bears 1" on IT-1 at its start; it needs 2"',
      'struct.bearing_length: DT-1 bears 1" on IT-2 at its end; it needs 2"',
    ]);
  });

  const shortAndFree = (ctx: ScriptContext, l: { l1: string; l2: string }) => {
    col(ctx, l, "C-1", 0, 0); col(ctx, l, "C-2", 30, 0);
    // 18 in. from C-2's centre: 1 in. short of its face, within the load path's bearing reach.
    building.beam(ctx, { level: l.l2, from: { x: ft(0), y: ft(0) }, to: { x: ft(30 - 1.5), y: ft(0) }, width: inch(16), depth: inch(30), mark: "B-1" });
    building.beam(ctx, { level: l.l2, from: { x: ft(0), y: ft(0) }, to: { x: ft(0), y: ft(20) }, width: inch(16), depth: inch(30), mark: "B-2" });
  };

  it("one short of the column the load path counts is a bearing error; an end on nothing is a warning under its own rule id", async () => {
    const result = await check(shortAndFree);
    expect(brief(result())).toEqual([
      "struct.beam_end_unsupported: B-2 has no verified support at its end. Check for a missing seat, connection or cantilever.",
      "struct.bearing_length: B-1 stops 1\" short of C-2 at its end: the load path counts it, but nothing carries it",
    ]);
    // One severity per rule id: accepting the free end's warning can never hide a bearing error at the same end.
    const severities = Object.fromEntries((result().findings ?? []).map((f: Finding) => [f.rule, f.severity]));
    expect(severities).toEqual({ "struct.bearing_length": "error", "struct.beam_end_unsupported": "warning" });
  });

  it("turning the free-end rule off keeps the bearing errors; the seat settings on struct.bearing_length govern both rules", async () => {
    const script = defineScript({
      kind: "layout", parameters: {}, reads: READS,
      run(ctx) {
        const l1 = building.level(ctx, { name: "Level 1", elevation: ft(0) });
        const l2 = building.level(ctx, { name: "Level 2", elevation: ft(12) });
        shortAndFree(ctx, { l1, l2 });
        checks.configureRules(ctx, { layer: "project", rules: { "struct.beam_end_unsupported": { enabled: false } }, note: "Cantilevers are drawn on purpose here" });
        ctx.report("off", brief(checks.clashReport(ctx, { types: ["structure"], detail: "full" })));
        ctx.note({ publicNote: "Cantilevers are drawn on purpose" });
      },
    });
    const { output } = await exec(empty(), script);
    expect(report<string[]>(output, "off")).toEqual(["struct.bearing_length: B-1 stops 1\" short of C-2 at its end: the load path counts it, but nothing carries it"]);

    // A beam 1 1/2 in. over two bearing walls' tops: past the default 1 in. pad gap it bears on nothing at both ends;
    // once struct.bearing_length allows a 2 in. pad, both rules read the wall tops as its seats.
    const raised = (gapIn: number | null) => defineScript({
      kind: "layout", parameters: {}, reads: READS,
      run(ctx) {
        const l1 = building.level(ctx, { name: "Level 1", elevation: ft(0) });
        const l2 = building.level(ctx, { name: "Level 2", elevation: ft(12) });
        building.wall(ctx, { level: l1, from: { x: ft(0), y: ft(-10) }, to: { x: ft(0), y: ft(10) }, thickness: inch(8), height: ft(10), id: "wall-w1" });
        building.wall(ctx, { level: l1, from: { x: ft(20), y: ft(-10) }, to: { x: ft(20), y: ft(10) }, thickness: inch(8), height: ft(10), id: "wall-w2" });
        building.beam(ctx, { level: l2, from: { x: ft(0), y: ft(0) }, to: { x: ft(20), y: ft(0) }, width: inch(16), depth: inch(22.5), mark: "B-1" });
        if (gapIn !== null) checks.configureRules(ctx, { layer: "project", rules: { "struct.bearing_length": { params: { seat_gap_in: gapIn } } }, note: "Thick bearing pads" });
        ctx.report("found", brief(checks.clashReport(ctx, { types: ["structure"], detail: "full" })));
        if (gapIn !== null) ctx.note({ publicNote: "Thick bearing pads" });
      },
    });
    expect(report<string[]>((await exec(empty(), raised(null))).output, "found")).toEqual([
      "struct.beam_end_unsupported: B-1 has no verified support at its end. Check for a missing seat, connection or cantilever.",
      "struct.beam_end_unsupported: B-1 has no verified support at its start. Check for a missing seat, connection or cantilever.",
    ]);
    expect(report<string[]>((await exec(empty(), raised(2))).output, "found")).toEqual([]);
  });

  it("holds a steel end to the seat rule only when it is said to be seated, and then asks for a steel connection check", async () => {
    const frame = (material?: string, values?: Record<string, string>, label = "HSS8x5") => (ctx: ScriptContext, l: { l1: string; l2: string }) => {
      col(ctx, l, "C-1", 0, 0);
      building.beam(ctx, { level: l.l2, from: { x: inch(16), y: ft(0) }, to: { x: ft(12), y: ft(0) },
        width: inch(5), depth: inch(8), baseOffset: inch(8), label, material, values, mark: "B-7" });
    };
    for (const material of ["steel", "architecture.steel", "struct.steel_a992", "struct.steel_primer"]) {
      // Not said to be seated: a connection on its centerline, never a precast seat.
      expect(brief((await check(frame(material)))()).join(" ")).not.toContain("struct.bearing_length");
      const result = (await check(frame(material, { "struct.end_condition_start": "seated" })))();
      expect(result.findings).toEqual(expect.arrayContaining([
        expect.objectContaining({ rule: "struct.bearing_length", severity: "error",
          message: expect.stringContaining('B-7 bears 1" on C-1 at its start'),
          fix: expect.objectContaining({ hint: expect.stringMatching(/steel connection/i) }) }),
      ]));
      expect(brief(result).join(" ")).toContain('screening threshold 3"');
      expect(brief(result).join(" ")).not.toMatch(/it needs|ACI/);
    }
    // A finish containing the word steel does not establish material, and nor does a label that is no steel designation.
    for (const material of [undefined, "steel_paint", "concrete"]) {
      expect(brief((await check(frame(material, undefined, "Beam")))()).join(" ")).toContain('it needs 3"');
    }
    // A hollow-section designation is steel without a catalogue entry: no precast seat.
    expect(brief((await check(frame(undefined)))()).join(" ")).not.toContain("struct.bearing_length");
  });

  it("keeps connection reviews distinct from seat sizing at the same two supports", async () => {
    // Both 34 in. columns extend 17 in. past their centre. Each end engages 1 in.
    const bay = (material: string, inset = 16, values?: Record<string, string>) => check((ctx, l) => {
      for (const x of [0, 12]) {
        building.column(ctx, { id: `column-${x}`, level: l.l1, topLevel: l.l2, at: { x: ft(x), y: ft(0) },
          width: inch(34), depth: inch(34), columnMaterial: "concrete" });
      }
      building.beam(ctx, { id: "beam", level: l.l2, from: { x: inch(inset), y: ft(0) }, to: { x: inch(144 - inset), y: ft(0) },
        width: inch(5), depth: inch(8), baseOffset: inch(8), material, values });
    }, { compact: { onlyRules: ["struct.bearing_length"], detail: "compact" } });
    // A short physical overlap needs review even though the centerline reaches the support.
    const connected = await bay("steel");
    for (const detail of ["structure", "compact"]) expect(connected(detail).by_severity.error).toBe(0);
    expect(connected().findings?.map((f) => [f.rule, f.severity, f.subject]).sort()).toEqual([
      ["struct.steel_connectivity", "warning", "steel_connection:end"],
      ["struct.steel_connectivity", "warning", "steel_connection:start"],
    ]);
    const steel = await bay("steel", 16, { "struct.end_condition_start": "seated", "struct.end_condition_end": "seated" });
    const concrete = await bay("concrete");
    for (const detail of ["structure", "compact"]) {
      expect(steel(detail).by_severity.error).toBe(2);
      expect(steel(detail).findings?.map(f => f.subject).sort()).toEqual(["steel_connection:end", "steel_connection:start"]);
    }
    const ids = (r: ClashReport) => r.findings?.map(f => "id" in f ? f.id : "");
    expect(ids(steel())).toEqual([
      expect.stringContaining("subject:steel_connection:"),
      expect.stringContaining("subject:steel_connection:"),
    ]);
    // Same member and supports, but shorten both ends to leave a 1 in. gap.
    // The old "start"/"end" acceptances are ambiguous for all three cases.
    const gap = await bay("concrete", 18);
    expect(concrete().findings?.map(f => f.subject).sort()).toEqual(["bearing_seat:end", "bearing_seat:start"]);
    expect(gap().findings?.map(f => f.subject).sort()).toEqual(["support_gap:end", "support_gap:start"]);
    const allIds = [steel, concrete, gap].flatMap(result => ids(result()) ?? []);
    expect(new Set(allIds).size).toBe(6);
    for (const id of allIds) expect(id).not.toMatch(/subject:(start|end)$/);
  });

  it("keeps a project steel material in a partial read without treating the connection as a precast seat", async () => {
    const frame = await exec(empty(), defineScript({ kind: "layout", parameters: {}, reads: { all: true }, run(ctx) {
      const l1 = building.level(ctx, { name: "Level 1", elevation: ft(0) });
      const l2 = building.level(ctx, { name: "Level 2", elevation: ft(12) });
      col(ctx, { l1, l2 }, "C-1", 0, 0);
      ctx.edit({ type: "save_catalog_entry", entry: { type: "material", id: "project.frame", name: "Structural steel", color: "#808080" } });
      building.beam(ctx, { id: "sample", level: l2, from: { x: inch(16), y: ft(0) }, to: { x: ft(12), y: ft(0) },
        width: inch(5), depth: inch(8), baseOffset: inch(8), material: "project.frame" });
    } }));
    const inspect = (kinds: string[]) => defineScript({ kind: "check", parameters: {}, reads: { levels: true, kinds }, run(ctx) {
      ctx.report("seats", checks.clashes(ctx, { ids: ["sample"], onlyRules: ["struct.bearing_length"] }));
    } });
    // The script slice always includes project assets. Both reads must use the same material.
    const partial = await exec(frame.model, inspect(READS.kinds));
    expect(report<Finding[]>(partial.output, "seats")).toEqual([]);
    const { output } = await exec(frame.model, inspect([...READS.kinds, "service_catalog"]));
    expect(report<Finding[]>(output, "seats")).toEqual([]);
  });

  it("reads a steel type, respects instance overrides and withholds extension advice if the beam type is missing", async () => {
    const seated = { "struct.end_condition_start": "seated" };
    const frame = async (type: Record<string, string>, values?: Record<string, string>) => {
      const script = defineScript({ kind: "layout", parameters: {}, reads: { all: true }, run(ctx) {
        const l1 = building.level(ctx, { name: "Level 1", elevation: ft(0) });
        const l2 = building.level(ctx, { name: "Level 2", elevation: ft(12) });
        col(ctx, { l1, l2 }, "C-1", 0, 0);
        ctx.edit({ type: "create_element_type", typeId: "member-type", name: "Member", forKinds: ["beam"], values: type });
        building.beam(ctx, { id: "sample", level: l2, typeId: "member-type", from: { x: inch(16), y: ft(0) }, to: { x: ft(12), y: ft(0) },
          width: inch(5), depth: inch(8), baseOffset: inch(8), label: "HSS8x5", mark: "B".repeat(95), values });
      } });
      return (await exec(empty(), script)).model;
    };
    const findings = async (model: ModelState, includeType = true) => {
      const script = defineScript({ kind: "check", parameters: {}, reads: includeType ? { all: true } : READS, run(ctx) {
        ctx.report("seats", checks.clashes(ctx, { ids: ["sample"], onlyRules: ["struct.bearing_length"] }));
      } });
      return report<Finding[]>((await exec(model, script)).output, "seats");
    };
    const type = { "material.id": "struct.steel_a992" };
    const beam = await frame(type, seated);
    expect(await findings(beam)).toMatchObject([{ severity: "error", message: expect.stringMatching(/bears 1" on C-1 at its start.*Review the steel connection\.$/) }]);
    // Not said to be seated, a steel type's end is a connection and this rule reports nothing.
    expect(await findings(await frame(type))).toEqual([]);
    // Refuse an incomplete script read. A genuinely missing type in a full read still needs a warning.
    await expect(findings(beam, false)).rejects.toThrow(/member-type.*element_type/);
    const elements = { ...beam.elements };
    delete elements["member-type"];
    expect(await findings({ ...beam, elements })).toMatchObject([{ severity: "error", subject: "beam_type:start", fix: { hint: expect.stringContaining("element_type") } }]);
    // The stored type name "Member" takes precedence over the free label.
    // A concrete or unresolved instance assignment replaces the type's steel.
    for (const model of [
      await frame(type, { "material.id": "concrete" }),
      await frame(type, { material_id: "unregistered_paint" }),
    ]) expect(await findings(model)).toMatchObject([{ message: expect.stringContaining('it needs 3"') }]);
    const conflict = await findings(await frame({ "struct.section": "12DT30" }, { "material.id": "steel" }));
    expect(conflict).toMatchObject([{ message: expect.stringContaining("Resolve the material conflict.") }]);
    expect(JSON.stringify(conflict)).not.toMatch(/lengthen|it needs/);
  });

  it("a rolled steel filler framed into a girder's web is a connection, not a seat, unless check_steel asks", async () => {
    const steel = (ctx: ScriptContext, l: { l1: string; l2: string }) => {
      col(ctx, l, "C-1", 0, 0); col(ctx, l, "C-2", 30, 0); col(ctx, l, "C-3", 0, 30); col(ctx, l, "C-4", 30, 30);
      building.beam(ctx, { level: l.l2, from: { x: ft(0), y: ft(0) }, to: { x: ft(30), y: ft(0) }, section: "W18X35", mark: "G-1" });
      building.beam(ctx, { level: l.l2, from: { x: ft(0), y: ft(30) }, to: { x: ft(30), y: ft(30) }, section: "W18X35", mark: "G-2" });
      building.beam(ctx, { level: l.l2, from: { x: ft(15), y: ft(0) }, to: { x: ft(15), y: ft(30) }, section: "W16X26", mark: "B-1" });
    };
    expect(brief((await check(steel))())).toEqual([]);
    const script = defineScript({
      kind: "layout", parameters: {}, reads: READS,
      run(ctx) {
        const l1 = building.level(ctx, { name: "Level 1", elevation: ft(0) });
        const l2 = building.level(ctx, { name: "Level 2", elevation: ft(12) });
        steel(ctx, { l1, l2 });
        checks.configureRules(ctx, { layer: "project", rules: { "struct.bearing_length": { params: { check_steel: true } } }, note: "Measure steel seats" });
        ctx.report("steel", checks.clashReport(ctx, { types: ["structure"] }));
        ctx.note({ publicNote: "Measure steel seats" });
      },
    });
    const { output } = await exec(empty(), script);
    expect(report<ClashReport>(output, "steel").findings?.map((f: Finding) => f.message)).toEqual(expect.arrayContaining([expect.stringMatching(/^B-1 bears .* on G-1 at its start.*steel connection/)]));
  });

  it("a partial read without the supports is refused in words that say what to add", async () => {
    const seeded = (await exec(empty(), defineScript({ kind: "layout", parameters: {}, reads: READS, run(ctx) {
      const l1 = building.level(ctx, { name: "Level 1", elevation: ft(0) });
      const l2 = building.level(ctx, { name: "Level 2", elevation: ft(12) });
      bay(4)(ctx, { l1, l2 });
    } }))).model;
    const beamsOnly = defineScript({ kind: "check", parameters: {}, reads: { levels: true, kinds: ["beam"] }, run(ctx) {
      ctx.report("n", checks.clashReport(ctx, { types: ["structure"] }).total);
    } });
    await expect(exec(seeded, beamsOnly)).rejects.toThrow(/struct\.bearing_length, include column, wall, slab in reads\.kinds/);
  });
});

describe("sloped beams with plumb ends", () => {
  const { mm } = units;
  const at = (x: number, y = 0) => ({ x: mm(x), y: mm(y) });
  const inspect = async (rise: number, seatMm: number, gapMm = 0, girderDepthMm = 200) => {
    const result = await check((ctx, { l2 }) => {
      building.beam(ctx, { id: "joist", level: l2, from: at(0), to: at(3000), width: mm(75), depth: mm(200), endOffset: mm(rise), mark: "J" });
      const girder = (x: number, z: number, mark: string) =>
        building.beam(ctx, { level: l2, from: at(x, -500), to: at(x, 500), width: mm(64), depth: mm(girderDepthMm), baseOffset: mm(z), mark });
      girder(-32 + seatMm, -gapMm, "A");
      girder(3032 - seatMm, rise - gapMm, "B");
    }, { joist: { types: ["structure"], ids: ["joist"], involving: true } });
    return brief(result("joist"));
  };

  it.each([-50, -100, 100, -1500, 1500, 0])("frames flush into both girder faces with %i mm rise", async (rise) => {
    expect(await inspect(rise, 0)).toEqual([]);
  });

  it.each([0.125, 1])("still measures %i inch seats below both plumb cuts", async (inches) => {
    expect(await inspect(-100, inches * 25.4, 210)).toEqual([
      `struct.bearing_length: J bears ${inches}" on A at its start; it needs 3" (clear span/180, at least 3")`,
      `struct.bearing_length: J bears ${inches}" on B at its end; it needs 3" (clear span/180, at least 3")`,
    ]);
  });

  it("counts the 64 mm of bearing without the 16 mm of overhang inside the end zone", async () => {
    // A 64 mm ledge from 16 to 80 mm within the beam is shorter than 3 in., even on the slope.
    expect(await inspect(-100, 80, 210)).toEqual([
      'struct.bearing_length: J bears 2.5" on A at its start; it needs 3" (clear span/180, at least 3")',
      'struct.bearing_length: J bears 2.5" on B at its end; it needs 3" (clear span/180, at least 3")',
    ]);
  });

  it("a shallow girder cannot borrow depth from beyond a sloping end", async () => {
    // Each flush girder stops 30 mm above the joist bottom. Its far edge is 64 mm beyond the cut.
    expect(await inspect(-1500, 0, 0, 170)).toEqual([
      "struct.beam_end_unsupported: J has no verified support at its end. Check for a missing seat, connection or cantilever.",
      "struct.beam_end_unsupported: J has no verified support at its start. Check for a missing seat, connection or cantilever.",
    ]);
  });

  it("still warns when neither girder meets the beam", async () => {
    expect(await inspect(-100, -50)).toEqual([
      "struct.beam_end_unsupported: J has no verified support at its end. Check for a missing seat, connection or cantilever.",
      "struct.beam_end_unsupported: J has no verified support at its start. Check for a missing seat, connection or cantilever.",
    ]);
  });
});
