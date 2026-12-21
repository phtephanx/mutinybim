/**
 * @jest-environment node
 *
 * A continuous column up through the joint between two double tees. Drawn
 * through two whole tees, `struct.member_clash` reports it against each tee
 * ("overlap … away from either one's end: not a joint"). With each tee's
 * flange blocked out round it (`building.setBeamBlockouts`, or `blockouts` on
 * `building.beam`), the same check reads no clash: the blocked-out solids no
 * longer overlap, with no name-based special case. The kit refuses a
 * blockout that would fall outside the member, cut a stem away or cut the
 * member through, in words.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, executeCommand, withUpgradePolicy, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { BLOCKOUTS_KEY } from "@permitzip/bim-pack-structural";
import { building, checks, defineScript, runScript, searchReference, sliceModel, units, type BeamBlockout, type ClashReport, type ScriptContext, type ScriptDefinition, type ScriptOutput } from "@permitzip/bim-script";
import { serverProtocol } from "@permitzip/bim-sync";
import blockoutExample from "../examples/double-tee-column-blockout";

installFirstPartyAddOns();

const { ft, in: inch } = units;
const READS = { levels: true, kinds: ["beam", "column", "wall", "slab", "component"] };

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

const empty = (): ModelState => ({ modelId: "dt-blockouts", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS });

async function exec(model: ModelState, script: ScriptDefinition): Promise<{ readonly output: ScriptOutput; readonly model: ModelState }> {
  const slice = sliceModel(model, script.manifest.reads, [], serverProtocol().features);
  const output = await withUpgradePolicy(() => true, () => runScript(script, { slice, values: {}, scriptHash: "sha256:dt-blockouts" }));
  return { output, model: output.kind === "edits" ? runCmds(model, output.batches) : model };
}

const report = <T>(output: ScriptOutput, label: string): T => {
  const row = output.report?.find((r) => r.label === label);
  if (!row) throw new Error(`Missing report row '${label}': ${JSON.stringify(output.report ?? [])}`);
  return row.value as T;
};

type Finding = NonNullable<ClashReport["findings"]>[number];
const brief = (r: ClashReport) => (r.findings ?? []).map((f: Finding) => `${f.rule}: ${f.message}`).sort();

/** Two 12DT34 tees 12 ft on centre on Level 2, a continuous 18 in. column at their joint to Level 3, then `after` (blockouts), then the structure check against the column. */
async function joint(after: (ctx: ScriptContext, tees: { dtA: string; dtB: string }) => void, blockouts?: { dtA?: readonly BeamBlockout[]; dtB?: readonly BeamBlockout[] }) {
  const script = defineScript({
    kind: "layout", parameters: {}, reads: READS,
    run(ctx) {
      const l1 = building.level(ctx, { name: "Level 1", elevation: ft(0) });
      const l2 = building.level(ctx, { name: "Level 2", elevation: ft(11) });
      const l3 = building.level(ctx, { name: "Level 3", elevation: ft(22) });
      const at = (xIn: number, yFt: number) => ({ x: inch(xIn), y: ft(yFt) });
      const dtA = building.beam(ctx, { level: l2, from: at(0, 0), to: at(0, 40), section: "12DT34", mark: "DT-A", ...(blockouts?.dtA ? { blockouts: blockouts.dtA } : {}) });
      const dtB = building.beam(ctx, { level: l2, from: at(144, 0), to: at(144, 40), section: "12DT34", mark: "DT-B", ...(blockouts?.dtB ? { blockouts: blockouts.dtB } : {}) });
      building.footing(ctx, { level: l1, at: at(72, 30), width: ft(5), thickness: inch(18), mark: "F-5" });
      const column = building.column(ctx, { level: l1, topLevel: l3, at: at(72, 30), section: "PC18X18", mark: "PC-5" });
      after(ctx, { dtA, dtB });
      ctx.report("structure", checks.clashReport(ctx, { ids: [column], involving: true, types: ["structure", "hard"], detail: "full", maxFindings: 20 }));
    },
  });
  const { output, model } = await exec(empty(), script);
  return { structure: report<ClashReport>(output, "structure"), model, output };
}

/** 1 in. clear of the 18 in. column all round: 20 in. long, 10 in. in from the flange edge at the joint. */
const round = (side: "left" | "right"): BeamBlockout => ({ along: ft(30), side, length: inch(20), depth: inch(10) });

describe("a continuous column through the joint between two double tees", () => {
  it("is a member clash with each whole tee, and none once both flanges are blocked out", async () => {
    const whole = await joint(() => {});
    expect(brief(whole.structure)).toEqual([
      "struct.member_clash: DT-A and PC-5 overlap 4\", away from either one's end: not a joint",
      "struct.member_clash: DT-B and PC-5 overlap 4\", away from either one's end: not a joint",
    ]);
    // Blocked out by building.setBeamBlockouts on the drawn tees.
    const set = await joint((ctx, { dtA, dtB }) => {
      building.setBeamBlockouts(ctx, dtA, [round("right")]);
      building.setBeamBlockouts(ctx, dtB, [round("left")]);
    });
    expect(brief(set.structure)).toEqual([]);
    // The same, given to building.beam.
    const given = await joint(() => {}, { dtA: [round("right")], dtB: [round("left")] });
    expect(brief(given.structure)).toEqual([]);
    // Only one tee blocked out: the other still clashes.
    const one = await joint(() => {}, { dtA: [round("right")] });
    expect(brief(one.structure)).toEqual(["struct.member_clash: DT-B and PC-5 overlap 4\", away from either one's end: not a joint"]);
    // A blockout on the wrong side of DT-A (away from the joint) leaves the clash.
    const wrong = await joint(() => {}, { dtA: [round("left")], dtB: [round("left")] });
    expect(brief(wrong.structure)).toEqual(["struct.member_clash: DT-A and PC-5 overlap 4\", away from either one's end: not a joint"]);
  });

  it("keeps the cuts and column clearance when re-sectioned to another tee of the same width", async () => {
    const changed = await joint((ctx, { dtA, dtB }) => {
      building.setSection(ctx, [dtA, dtB], "12DT30");
      expect(building.beamBlockouts(ctx, dtA)).toHaveLength(1);
      expect(building.beamBlockouts(ctx, dtB)).toHaveLength(1);
    }, { dtA: [round("right")], dtB: [round("left")] });
    expect(brief(changed.structure)).toEqual([]);
  });

  it("stores the blockouts on the beam, reads them back and clears them", async () => {
    let read: readonly BeamBlockout[] = [];
    let cleared: readonly BeamBlockout[] = [{ ...round("left") }];
    const { model } = await joint((ctx, { dtA, dtB }) => {
      building.setBeamBlockouts(ctx, dtA, [round("right"), { along: ft(10), side: "left", length: inch(12), depth: inch(6) }]);
      read = building.beamBlockouts(ctx, dtA);
      building.setBeamBlockouts(ctx, dtB, [round("left")]);
      building.setBeamBlockouts(ctx, dtB, null);
      cleared = building.beamBlockouts(ctx, dtB);
    });
    expect(read.map((b) => [units.in_(b.along, "ft"), b.side, units.in_(b.length, "in"), units.in_(b.depth, "in")])).toEqual([
      [10, "left", 12, 6],
      [30, "right", 20, 10],
    ].map(([a, s, l, d]) => [expect.closeTo(a as number, 9), s, expect.closeTo(l as number, 9), expect.closeTo(d as number, 9)]));
    expect(cleared).toEqual([]);
    const beams = Object.values(model.elements).filter((e) => e.kind === "beam");
    const stored = beams.map((b) => (b as { values?: Record<string, unknown> }).values?.[BLOCKOUTS_KEY]);
    expect(stored.filter((v) => v !== undefined && v !== null)).toEqual(['[{"along":3048,"side":"left","length":304.8,"depth":152.4},{"along":9144,"side":"right","length":508,"depth":254}]']);
  });

  it("refuses, in words, blockouts that don't fit, on a beam that can't take them, or given as raw values", async () => {
    const refusal = async (fn: (ctx: ScriptContext, tees: { dtA: string; dtB: string }) => void) => {
      const script = defineScript({
        kind: "layout", parameters: {}, reads: READS,
        run(ctx) {
          const l2 = building.level(ctx, { name: "Level 2", elevation: ft(11) });
          const dtA = building.beam(ctx, { level: l2, from: { x: ft(0), y: ft(0) }, to: { x: ft(0), y: ft(40) }, section: "12DT34", mark: "DT-A" });
          const dtB = building.beam(ctx, { level: l2, from: { x: ft(12), y: ft(0) }, to: { x: ft(12), y: ft(40) }, width: inch(12), depth: inch(24), mark: "B-1" });
          fn(ctx, { dtA, dtB });
        },
      });
      try {
        await exec(empty(), script);
      } catch (err) {
        return err instanceof Error ? err.message : String(err);
      }
      throw new Error("expected a refusal");
    };
    expect(await refusal((ctx, { dtA }) => building.setBeamBlockouts(ctx, dtA, [{ ...round("right"), along: ft(39.5) }]))).toMatch(/building\.setBeamBlockouts: Blockout 1 falls outside DT-A: it runs from 38'-8" to 40'-4" along it, and DT-A is 40'-0" long\./);
    expect(await refusal((ctx, { dtA }) => building.setBeamBlockouts(ctx, dtA, [{ ...round("right"), depth: inch(41) }]))).toMatch(/would cut 12DT34's right stem away entirely: make it less than 3'-4 3\/8" deep/);
    expect(await refusal((ctx, { dtA }) => building.setBeamBlockouts(ctx, dtA, [round("right"), { ...round("right"), along: ft(31) }]))).toMatch(/Blockouts 1 and 2 overlap on the right side of DT-A: make them one blockout/);
    expect(await refusal((ctx, { dtA }) => building.setBeamBlockouts(ctx, dtA, [{ ...round("right"), side: "east" as "left" }]))).toMatch(/side must be "left" or "right"/);
    expect(await refusal((ctx, { dtA }) => building.setBeamBlockouts(ctx, dtA, [{ ...round("right"), width: inch(3) } as BeamBlockout]))).toMatch(/blockout 1 has no option "width"/);
    expect(await refusal((ctx, { dtB }) => building.setBeamBlockouts(ctx, dtB, [round("right")]))).toMatch(/isn't a precast beam/);
    expect(await refusal((ctx) => building.beam(ctx, { level: "Level 2", from: { x: ft(30), y: ft(0) }, to: { x: ft(30), y: ft(40) }, section: "W16X26", blockouts: [round("right")] }))).toMatch(/only a precast beam takes blockouts/);
    expect(await refusal((ctx) => building.beam(ctx, { level: "Level 2", from: { x: ft(30), y: ft(0) }, to: { x: ft(30), y: ft(40) }, section: "12DT34", values: { [BLOCKOUTS_KEY]: "[]" } }))).toMatch(/give a precast beam's blockouts as blockouts/);
    const beam = { level: "Level 2", from: { x: ft(30), y: ft(0) }, to: { x: ft(30), y: ft(40) }, section: "12DT34", blockouts: [round("right")] };
    const outline = [{ x: ft(-6), y: inch(0) }, { x: ft(-6), y: inch(-34) }, { x: ft(6), y: inch(-34) }, { x: ft(6), y: inch(0) }];
    expect(await refusal((ctx) => building.beam(ctx, { ...beam, outline }))).toMatch(/only a catalogue precast beam takes blockouts/);
    expect(await refusal((ctx) => {
      const id = building.beam(ctx, { ...beam, outline, blockouts: [] });
      building.setBeamBlockouts(ctx, id, [round("right")]);
    })).toMatch(/has its own section outline/);
    expect(await refusal((ctx, { dtA }) => {
      building.setBeamBlockouts(ctx, dtA, [round("right")]);
      building.setSection(ctx, dtA, "SP60/8");
    })).toMatch(/SP60\/8.*blockouts.*cut it through/);
    // A list stored straight on the beam that no longer fits it (past its end) is refused on read, and the tee is drawn whole.
    expect(await refusal((ctx, { dtA }) => {
      ctx.edit({ type: "set_element_values", elementIds: [dtA], values: { [BLOCKOUTS_KEY]: '[{"along":13000,"side":"right","length":508,"depth":254}]' } });
      building.beamBlockouts(ctx, dtA);
    })).toMatch(/DT-A's blockouts no longer fit it \(Blockout 1 falls outside DT-A.*\), so it is drawn whole\. Set them again with building\.setBeamBlockouts\./);
  });

  it("is found in the script reference", () => {
    const top = (q: string) => searchReference(q).slice(0, 6).map((h) => `${h.kind}:${h.name}`);
    expect(top("column through double tee joint blockout")).toEqual(expect.arrayContaining(["example:double-tee-column-blockout"]));
    expect(top("block out a double tee flange round a column")).toEqual(expect.arrayContaining(["function:building.setBeamBlockouts"]));
  });

  it("runs the example: two clashes before, none after, 0.93 ft3 less concrete and a refusal", async () => {
    const { output } = await exec(empty(), blockoutExample);
    expect(brief(report<ClashReport>(output, "Before: the column through two whole tees"))).toEqual([
      "struct.member_clash: DT-A and PC-5 overlap 4\", away from either one's end: not a joint",
      "struct.member_clash: DT-B and PC-5 overlap 4\", away from either one's end: not a joint",
    ]);
    expect(brief(report<ClashReport>(output, "After: the column through the blocked-out tees"))).toEqual([]);
    expect(report<{ ft3: number }>(output, "Precast concrete the blockouts took out").ft3).toBeCloseTo(1600 / 1728, 2);
    expect(report<string>(output, "Refused")).toMatch(/would cut 12DT34's left stem away entirely/);
  });
});
