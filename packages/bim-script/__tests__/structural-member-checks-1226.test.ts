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
    expect(report<ClashReport>(output, "After: structure against structure").total).toBe(0);
    const rules = report<{ id: string; severity: string; parameters: string[]; limits?: string }[]>(output, "The rules and their settings");
    expect(rules.map((r) => r.id)).toEqual(["struct.member_clash", "struct.bearing_length", "struct.beam_end_unsupported"]);
    expect(rules.map((r) => r.severity)).toEqual(["error", "error", "warning"]);
    expect(rules[1]!.parameters).toEqual(expect.arrayContaining(["min_bearing_in = 3 in", "span_ratio = 180 ratio", "seat_gap_in = 1 in"]));
    // The free-end rule has no settings of its own: what counts as a seat is set on struct.bearing_length.
    expect(rules[2]!.parameters).toEqual([]);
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
      "struct.beam_end_unsupported: B-2 bears on nothing at its end: no seat, no member it frames into, no column under it",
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
      "struct.beam_end_unsupported: B-1 bears on nothing at its end: no seat, no member it frames into, no column under it",
      "struct.beam_end_unsupported: B-1 bears on nothing at its start: no seat, no member it frames into, no column under it",
    ]);
    expect(report<string[]>((await exec(empty(), raised(2))).output, "found")).toEqual([]);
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
    expect(report<ClashReport>(output, "steel").findings?.map((f: Finding) => f.message)).toEqual(expect.arrayContaining([expect.stringMatching(/^B-1 bears .* on G-1 at its start/)]));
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
