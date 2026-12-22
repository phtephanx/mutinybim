/**
 * @jest-environment node
 *
 * A precast double tee is clash-tested by its real section: a flange and two
 * stems. Equipment hung in the trough between the stems (a jet fan, a
 * sprinkler main, a light: the usual way to keep headroom in a precast
 * garage) is clear of the tee, and so is the joint trough between two tees.
 * Equipment that crosses a stem is still a hard clash; equipment wholly below
 * the stems is clear. Before, the clash check read a double tee as a solid
 * box its full width and depth, so everything in a trough was a hard clash.
 * Plain rectangular beams keep their box.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, executeCommand, withUpgradePolicy, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { building, checks, defineScript, routes, runScript, searchReference, sliceModel, units, type ScriptContext, type ScriptOutput } from "@permitzip/bim-script";
import { serverProtocol } from "@permitzip/bim-sync";
import example from "../examples/double-tee-trough-clashes";

installFirstPartyAddOns();

const { ft, in: inch } = units;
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

const empty = (): ModelState => ({ modelId: "double-tee-clash", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS });

async function exec(model: ModelState, script: Parameters<typeof runScript>[0]): Promise<{ readonly output: ScriptOutput; readonly model: ModelState }> {
  const slice = sliceModel(model, script.manifest.reads, [], serverProtocol().features);
  const output = await withUpgradePolicy(() => true, () => runScript(script, { slice, values: {}, scriptHash: "sha256:double-tee-clash" }));
  return { output, model: output.kind === "edits" ? runCmds(model, output.batches) : model };
}

const report = <T,>(output: ScriptOutput, label: string): T => {
  const row = output.report?.find((r) => r.label === label);
  if (!row) throw new Error(`Missing report row '${label}' in ${JSON.stringify(output.report?.map((r) => r.label))}`);
  return row.value as T;
};

type Hit = { readonly marks: readonly string[]; readonly rule: string; readonly message: string };

/**
 * One 60 ft member on Level 2 (its top at the level), with `section` or a plain 12 ft x 34 in. box, and a round
 * 18 in. duct the size of a jet fan running along it at each `x` (in., across the member) and centre `z` (in. below
 * the level). Reports the hard clashes against the member, by duct mark.
 */
async function hardClashes(member: { readonly section?: string; readonly width?: number; readonly depth?: number }, ducts: readonly (readonly [string, number, number])[], extra?: (ctx: ScriptContext, l2: string) => void): Promise<readonly Hit[]> {
  const script = defineScript({
    kind: "layout", parameters: {}, reads: READS,
    run(ctx) {
      const l1 = building.level(ctx, { name: "Level 1", elevation: ft(0) });
      const l2 = building.level(ctx, { name: "Level 2", elevation: ft(12) });
      const beam = building.beam(ctx, {
        level: l2, from: { x: ft(0), y: ft(0) }, to: { x: ft(0), y: ft(60) }, mark: "DT-1",
        ...(member.section ? { section: member.section } : { width: inch(member.width ?? 144), depth: inch(member.depth ?? 34) }),
      });
      const marks = new Map<string, string>([[beam, "DT-1"]]);
      for (const [mark, x, z] of ducts) {
        const run = routes.along(ctx, {
          level: l1, domain: "duct", size: routes.round(inch(18)), height: inch(12 * 12 - z),
          system: { id: `dt-${mark}`, kind: "exhaust_air", name: mark },
          points: [{ x: inch(x), y: ft(20) }, { x: inch(x), y: ft(26) }],
        });
        marks.set(run.segment(1), mark);
      }
      extra?.(ctx, l2);
      const found = checks.clashes(ctx, { types: ["hard"], scope: "all", maxFindings: 100 });
      ctx.report("hits", found.filter((f) => f.elementIds.includes(beam)).map((f) => ({ marks: f.elementIds.map((id) => marks.get(id) ?? id).sort(), rule: f.rule, message: f.message })));
    },
  });
  const { output } = await exec(empty(), script);
  return report<Hit[]>(output, "hits");
}

const hitMarks = (hits: readonly Hit[]) => hits.map((h) => h.marks.find((m) => m !== "DT-1")).sort();

describe("double tees are clash-tested by their flange and stems", () => {
  // 12DT34: 4 in. flange, stems 6 ft apart (x = ±36 in.), 5.75 in. at the bottom and 8.75 in. under the flange.
  it("clears a jet-fan-sized duct in the trough between the stems and flags one through a stem", async () => {
    const hits = await hardClashes({ section: "12DT34" }, [
      ["IN-TROUGH", 0, 4 + 9 + 1], // top 1 in. under the flange, in the trough
      ["THROUGH-STEM", 36, 20], // centred on the east stem, inside its depth
      ["BELOW-STEMS", 36, 34 + 9 + 1], // under the east stem, 1 in. below its bottom
      ["SKIMS-STEM", 36 - 4.375 - 9 + 2, 20], // its east side about 1 1/2 in. into the stem's inner face
    ]);
    expect(hitMarks(hits)).toEqual(["SKIMS-STEM", "THROUGH-STEM"]);
    expect(hits.every((h) => h.rule === "clash-hard")).toBe(true);
  });

  it("clears the joint trough between two tees, stem to stem", async () => {
    const hits = await hardClashes({ section: "12DT34" }, [["JOINT", 72, 4 + 9 + 1]], (ctx, l2) => {
      building.beam(ctx, { level: l2, from: { x: ft(12), y: ft(0) }, to: { x: ft(12), y: ft(60) }, section: "12DT34", mark: "DT-2" });
    });
    expect(hitMarks(hits)).toEqual([]);
  });

  it("field-topped and cut-down tees keep their troughs open too", async () => {
    const hits = await hardClashes({ section: "12DT34+3" }, [
      ["IN-TROUGH", 0, 2 + 9 + 0.5],
      ["THROUGH-STEM", -36, 20],
    ]);
    expect(hitMarks(hits)).toEqual(["THROUGH-STEM"]);
  });

  it("an inverted tee's ledge band is the section's: a duct beside the web above the ledge clears", async () => {
    // IT32/20: a 20 in. web and a 6 x 12 in. ledge each side (32 in. overall), the ledge's top 20 in. under the beam's top.
    const hits = await hardClashes({ section: "IT32/20" }, [
      ["BESIDE-WEB", 10 + 0.5 + 9, 9 + 1], // west of the web's face, above the ledge
      ["ON-LEDGE", 10 + 3, 20 - 2], // in the ledge
    ]);
    expect(hitMarks(hits)).toEqual(["ON-LEDGE"]);
  });

  it("a jet fan part (equipment) in the trough is clear; one across a stem is the tee's hard clash", async () => {
    const fanType = {
      familyName: "Jet fan envelope", typeName: "24 x 18 x 72", category: "mechanical_equipment" as const,
      typeParams: [], typeValues: {}, instanceParams: [], connectors: [], tagFields: ["mark"],
      geometry: [{ kind: "box" as const, center: [0, 0, 0] as [number, number, number], size: [24 * 25.4, 72 * 25.4, 18 * 25.4] as [number, number, number] }],
      symbol: [{ kind: "rect" as const, center: [0, 0] as [number, number], size: [24 * 25.4, 72 * 25.4] as [number, number] }],
      source: { kind: "builtin" as const, libraryVersion: "test" },
    };
    const hits = await hardClashes({ section: "12DT34" }, [], (ctx) => {
      const l1 = ctx.model.levels().find((l) => l.name === "Level 1")!.id;
      // Centred 1 in. + 9 in. under the 4 in. flange: its top 1 in. under the flange.
      const place = (partId: string, mark: string, xIn: number) =>
        ctx.edit({ type: "place_part", partId, typeId: "jet-fan-type", partType: fanType, levelId: l1, position: { x: xIn * 25.4, y: 23 * 304.8 }, offsetMm: (144 - 14) * 25.4, mark } as never);
      place("jf-trough", "JF-TROUGH", 0);
      place("jf-stem", "JF-STEM", 36);
    });
    expect(hits.map((h) => h.marks.find((m) => m !== "DT-1"))).toEqual(["jf-stem"]);
  });

  it("a plain rectangular beam is still its box", async () => {
    const hits = await hardClashes({ width: 144, depth: 34 }, [["IN-BOX", 0, 4 + 9 + 1]]);
    expect(hitMarks(hits)).toEqual(["IN-BOX"]);
  });
});

describe("two tees flange edge to flange edge", () => {
  it("neither frames into the other: each end on nothing is reported", async () => {
    const script = defineScript({
      kind: "layout", parameters: {}, reads: READS,
      run(ctx) {
        const l2 = building.level(ctx, { name: "Level 2", elevation: ft(12) });
        // Two 12DT34s side by side, their flange edges drawn 0.03 in. into each other (a rounding's worth): nothing under any end.
        building.beam(ctx, { level: l2, from: { x: inch(0), y: ft(0) }, to: { x: inch(0), y: ft(40) }, section: "12DT34", mark: "DT-1" });
        building.beam(ctx, { level: l2, from: { x: inch(144 - 0.03), y: ft(0) }, to: { x: inch(144 - 0.03), y: ft(40) }, section: "12DT34", mark: "DT-2" });
        ctx.report("structure", checks.clashes(ctx, { types: ["structure"], scope: "all", maxFindings: 50 }).map((f) => `${f.rule}: ${f.message}`).sort());
      },
    });
    const { output } = await exec(empty(), script);
    const free = (m: string) => [`struct.beam_end_unsupported: ${m} has no verified support at its end. Check for a missing seat, connection or cantilever.`, `struct.beam_end_unsupported: ${m} has no verified support at its start. Check for a missing seat, connection or cantilever.`];
    expect(report<string[]>(output, "structure")).toEqual([...free("DT-1"), ...free("DT-2")].sort());
  });
});

describe("double-tee-trough-clashes example", () => {
  it("reports the stem clash only, and the reference finds it", async () => {
    const { output } = await exec(empty(), example);
    const result = report<{ readonly hard: readonly { readonly between: readonly string[] }[]; readonly clearanceWarnings: readonly string[]; readonly clear: readonly string[] }>(output, "Hard clashes against the double tees");
    expect(result.hard.map((h) => [...h.between].sort())).toEqual([["DT-A", "JF-3"]]);
    expect(result.clearanceWarnings).toEqual([]);
    expect([...result.clear].sort()).toEqual(["JF-1", "JF-2", "JF-4"]);
    for (const q of ["double tee clash", "jet fan between double tee stems", "precast tee trough clash"]) {
      expect(searchReference(q).slice(0, 3).map((h) => `${h.kind}:${h.name}`)).toEqual(expect.arrayContaining(["example:double-tee-trough-clashes"]));
    }
  });
});
