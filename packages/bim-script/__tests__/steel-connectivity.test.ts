/**
 * @jest-environment node
 *
 * Steel beams connect on their analytical centerlines, not by sitting on a
 * seat: the precast minimum bearing (ACI 318-19 16.2.6.2) is not theirs.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, executeCommand, withUpgradePolicy, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { building, checks, defineScript, runScript, sliceModel, units, type ClashReport, type ScriptContext, type ScriptDefinition, type ScriptOutput } from "@permitzip/bim-script";
import { serverProtocol } from "@permitzip/bim-sync";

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

const empty = (): ModelState => ({ modelId: "steel-connectivity", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS });

async function exec(model: ModelState, script: ScriptDefinition): Promise<{ readonly output: ScriptOutput; readonly model: ModelState }> {
  const slice = sliceModel(model, script.manifest.reads, [], serverProtocol().features);
  const output = await withUpgradePolicy(() => true, () => runScript(script, { slice, values: {}, scriptHash: "sha256:steel-connectivity" }));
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

type Levels = { l1: string; l2: string };
type Values = Record<string, number | string>;
type Pt = [number, number];

/** A conceptual 6 x 16 in. beam whose only statement of steel is its material. Coordinates in inches. */
const beam = (ctx: ScriptContext, l: Levels, mark: string, from: Pt, to: Pt, more: { values?: Values; z?: number; z2?: number; label?: string; classId?: string; section?: string } = {}) =>
  building.beam(ctx, {
    id: mark, level: l.l2, from: { x: inch(from[0]), y: inch(from[1]) }, to: { x: inch(to[0]), y: inch(to[1]) }, mark,
    ...(more.section ? { section: more.section } : { width: inch(6), depth: inch(16), values: { "material.id": "steel", ...more.values } }),
    ...(more.z !== undefined ? { startOffset: inch(more.z) } : {}),
    ...(more.z2 !== undefined ? { endOffset: inch(more.z2) } : {}),
    ...(more.label ? { label: more.label } : {}),
    ...(more.classId ? { classId: more.classId } : {}),
  });
const column = (ctx: ScriptContext, l: Levels, mark: string, x: number, y: number, more: { values?: Values } = {}) =>
  building.column(ctx, { id: mark, level: l.l1, topLevel: l.l2, at: { x: inch(x), y: inch(y) }, width: inch(10), depth: inch(10), columnMaterial: "steel", mark, ...more });
/** Two 10 in. columns 20 ft apart. */
const posts = (ctx: ScriptContext, l: Levels) => {
  column(ctx, l, "C-1", 0, 0);
  column(ctx, l, "C-2", 240, 0);
};
const run = async (build: (ctx: ScriptContext, l: Levels) => void) => brief((await check(build))());

const free = (mark: string, end: "start" | "end") => `struct.beam_end_unsupported: ${mark} has no verified support at its ${end}. Check for a missing seat, connection or cantilever.`;

describe("steel is not precast", () => {
  it("a conceptual steel beam set back 1 in. from each column face has no bearing error", async () => {
    expect(await run((ctx, l) => {
      posts(ctx, l);
      beam(ctx, l, "B-1", [6, 0], [234, 0]);
    })).toEqual([]);
  });

  it("a conceptual steel beam lapping 1 in. onto a girder's top is not held to the precast minimum", async () => {
    expect(await run((ctx, l) => {
      posts(ctx, l); column(ctx, l, "C-3", 0, 240); column(ctx, l, "C-4", 240, 240);
      beam(ctx, l, "G-1", [0, 0], [240, 0]);
      beam(ctx, l, "G-2", [0, 240], [240, 240]);
      beam(ctx, l, "J-1", [120, 2], [120, 238], { z: 16 });
    })).toEqual([
      expect.stringMatching(/struct.steel_connectivity: J-1 bears 1" on G-1 at its start. Review the steel connection/),
      expect.stringMatching(/struct.steel_connectivity: J-1 bears 1" on G-2 at its end. Review the steel connection/),
    ]);
  });

  it("preserves a class-only beam's missing section warning without measuring a fictional seat", async () => {
    expect(await run((ctx, l) => {
      posts(ctx, l);
      beam(ctx, l, "B-1", [6, 0], [234, 0], { values: { "material.id": "" }, classId: "struct.beam_steel" });
    })).toEqual([expect.stringMatching(/^struct\.beam_section_unresolved: Beam B-1 .*clash geometry is omitted/)]);
  });

  it.each([
    ["catalogue section", { section: "W16X26" }],
    ["HSS designation", { values: { "material.id": "" }, label: "HSS8X4X1/4" }],
    ["C designation", { values: { "material.id": "" }, label: "C12X20.7" }],
    ["Z purlin designation", { values: { "material.id": "" }, label: "8Z2.5X14" }],
    ["tapered designation", { values: { "material.id": "" }, label: "TAPERED 24-12" }],
    ["registered material", { values: { "material.id": "struct.steel_a992" } }],
  ] as const)("recognises steel by %s: a setback is a connection, not a short seat", async (_, more) => {
    expect(await run((ctx, l) => {
      posts(ctx, l);
      beam(ctx, l, "B-1", [6, 0], [234, 0], more);
    })).toEqual([]);
  });
});

describe("struct.steel_connectivity", () => {
  it("connects a beam to a girder's centerline at any station, stopping at its face", async () => {
    expect(await run((ctx, l) => {
      posts(ctx, l); column(ctx, l, "C-3", 0, 240); column(ctx, l, "C-4", 240, 240);
      beam(ctx, l, "G-1", [0, 0], [240, 0]);
      beam(ctx, l, "G-2", [0, 240], [240, 240]);
      // 6 in. girders: faces 3 in. off the centerline, ends 1 in. clear of them, at an arbitrary station.
      beam(ctx, l, "B-1", [77, 4], [77, 236]);
    })).toEqual([]);
  });

  it("connects a sloped beam by its own end elevations, and a beam dropped below the girder's top", async () => {
    expect(await run((ctx, l) => {
      posts(ctx, l);
      beam(ctx, l, "B-1", [6, 0], [234, 0], { z: -48, z2: 0 });
      beam(ctx, l, "G-1", [0, 0], [240, 0], { z: -60 });
      column(ctx, l, "C-3", 0, 240); column(ctx, l, "C-4", 240, 240);
      beam(ctx, l, "G-2", [0, 240], [240, 240], { z: -60 });
      beam(ctx, l, "B-2", [120, 4], [120, 236], { z: -66 });
    })).toEqual([]);
  });

  it("reports an end that stops well short, and the tolerance is a setting in inches", async () => {
    const short = (ctx: ScriptContext, l: Levels) => {
      posts(ctx, l);
      beam(ctx, l, "B-1", [6, 0], [228, 0]);
    };
    expect(await run(short)).toEqual(["struct.steel_connectivity: B-1's end stops 7\" from the face of C-2: its centerline connects to nothing"]);
    expect(await run((ctx, l) => {
      short(ctx, l);
      checks.configureRules(ctx, { layer: "project", rules: { "struct.steel_connectivity": { params: { connection_tolerance_in: 8 } } }, note: "Extended shear tabs" });
      ctx.note({ publicNote: "Tolerance" });
    })).toEqual([]);
  });

  it("with the rule turned off the same miss is still an unsupported end", async () => {
    expect(await run((ctx, l) => {
      posts(ctx, l);
      beam(ctx, l, "B-1", [6, 0], [228, 0]);
      checks.configureRules(ctx, { layer: "project", rules: { "struct.steel_connectivity": { enabled: false } }, note: "Off" });
      ctx.note({ publicNote: "Off" });
    })).toEqual([free("B-1", "end")]);
  });

  it("states the distance in millimetres in a metric project", async () => {
    const found = await run((ctx, l) => {
      ctx.edit({ type: "set_model_unit_system", unitSystem: "metric", expected: "imperial" } as never);
      posts(ctx, l);
      beam(ctx, l, "B-1", [6, 0], [228, 0]);
    });
    expect(found).toEqual([expect.stringMatching(/stops 178 mm from the face of C-2/)]);
  });

  it("never connects lines that only cross in plan: the wrong elevation is named or unsupported", async () => {
    expect(await run((ctx, l) => {
      posts(ctx, l);
      beam(ctx, l, "B-1", [6, 0], [234, 0], { z: 34 });
    })).toEqual([
      "struct.steel_connectivity: B-1's end passes 1'-6\" clear of C-2 in height: its centerline connects to nothing",
      "struct.steel_connectivity: B-1's start passes 1'-6\" clear of C-1 in height: its centerline connects to nothing",
    ]);
    // Far above the columns the load path still counts under it: still named, as an error.
    expect(await run((ctx, l) => {
      posts(ctx, l);
      beam(ctx, l, "B-1", [6, 0], [234, 0], { z: 120 });
    })).toEqual([
      "struct.steel_connectivity: B-1's end passes 8'-8\" clear of C-2 in height: its centerline connects to nothing",
      "struct.steel_connectivity: B-1's start passes 8'-8\" clear of C-1 in height: its centerline connects to nothing",
    ]);
  });

  it("ignores nearby members that are not on the beam's line", async () => {
    expect(await run((ctx, l) => {
      column(ctx, l, "C-1", 0, 30); column(ctx, l, "C-2", 240, 30);
      beam(ctx, l, "P-1", [6, 30], [234, 30]);
      beam(ctx, l, "B-1", [6, 0], [234, 0]);
    })).toEqual([free("B-1", "end"), free("B-1", "start")]);
  });

  it("does not join across a building separation", async () => {
    const at = (group: string) => (ctx: ScriptContext, l: Levels) => {
      column(ctx, l, "C-1", 0, 0, { values: { "struct.separation_group": "A" } });
      column(ctx, l, "C-2", 240, 0, { values: { "struct.separation_group": group } });
      beam(ctx, l, "B-1", [6, 0], [234, 0], { values: { "struct.separation_group": "A" } });
    };
    expect(await run(at("B"))).toEqual([free("B-1", "end")]);
    expect(await run(at("A"))).toEqual([]);
  });

  it("leaves an end said to be free, and one end of a cantilever, alone", async () => {
    const out = (values: Values) => (ctx: ScriptContext, l: Levels) => {
      column(ctx, l, "C-1", 0, 0);
      beam(ctx, l, "B-1", [6, 0], [96, 0], { values });
    };
    expect(await run(out({}))).toEqual([free("B-1", "end")]);
    expect(await run(out({ "struct.end_condition_end": "free" }))).toEqual([]);
    expect(await run(out({ "struct.boundary_condition": "Cantilever" }))).toEqual([]);
    for (const start of ["free", undefined]) {
      expect(await run((ctx, l) => {
        beam(ctx, l, "B-1", [6, 0], [96, 0], { values: { "struct.boundary_condition": "Cantilever", "struct.end_condition_end": "free", ...(start ? { "struct.end_condition_start": start } : {}) } });
      })).toEqual(start ? [free("B-1", "end"), free("B-1", "start")] : [free("B-1", "start")]);
    }
    // A cantilever holds on somewhere: both ends on nothing are both reported.
    expect(await run((ctx, l) => {
      beam(ctx, l, "B-1", [6, 0], [96, 0], { values: { "struct.boundary_condition": "Cantilever" } });
    })).toEqual([free("B-1", "end"), free("B-1", "start")]);
  });

  it("two beams meeting at a corner hold nothing; a girder spliced at the station does, and so does a free tip", async () => {
    expect(await run((ctx, l) => {
      beam(ctx, l, "A", [0, 0], [120, 0], { values: { "struct.end_condition_start": "free" } });
      beam(ctx, l, "B", [120, 0], [120, 120], { values: { "struct.end_condition_end": "free" } });
    })).toEqual([free("A", "end"), free("B", "start")]);
    expect(await run((ctx, l) => {
      posts(ctx, l);
      beam(ctx, l, "G-1", [0, 0], [120, 0]);
      beam(ctx, l, "G-2", [120, 0], [240, 0]);
      beam(ctx, l, "B-1", [120, 4], [120, 120], { values: { "struct.end_condition_end": "free" } });
      // An edge beam carried by the tip of an outrigger.
      column(ctx, l, "C-3", 0, 240);
      beam(ctx, l, "O-1", [0, 240], [48, 240], { values: { "struct.end_condition_end": "free" } });
      beam(ctx, l, "E-1", [48, 240], [48, 360], { values: { "struct.end_condition_end": "free" } });
    })).toEqual([]);
  });

  it("reports rival supports as ambiguous until the model names one", async () => {
    const two = (values: Values) => (ctx: ScriptContext, l: Levels) => {
      posts(ctx, l); column(ctx, l, "C-3", 0, 8); column(ctx, l, "C-4", 240, 8);
      beam(ctx, l, "G-1", [0, 0], [240, 0]);
      beam(ctx, l, "G-2", [0, 8], [240, 8]);
      beam(ctx, l, "B-1", [120, 4], [120, 96], { values: { "struct.end_condition_end": "free", ...values } });
    };
    const rivals = await run(two({}));
    expect(rivals.filter((m) => m.startsWith("struct.steel_connectivity: B-1"))).toEqual(["struct.steel_connectivity: B-1's start could connect to G-1 or G-2"]);
    expect((await run(two({ "struct.start_support": "G-1" }))).filter((m) => m.startsWith("struct.steel_connectivity: B-1"))).toEqual([]);
  });

  it("checks an explicit link rather than trusting it", async () => {
    const linked = (to: string) => (ctx: ScriptContext, l: Levels) => {
      posts(ctx, l);
      beam(ctx, l, "B-1", [6, 0], [216, 0], { values: { "struct.end_support": to } });
    };
    // A named support resolves identity, never the 19 in. separation from its face.
    expect(await run(linked("C-2"))).toEqual([expect.stringMatching(/end stops 1.-7" from the face of C-2/)]);
    expect(await run(linked("C-1"))).toEqual([expect.stringMatching(/end stops .* from the face of C-1/)]);
    expect(await run(linked("nope"))).toEqual(["struct.steel_connectivity: B-1's end is linked to \"nope\", which isn't a beam, column or wall in this check: its centerline connects to nothing"]);
  });

  it("takes a wall as a support, at its end or along its top", async () => {
    expect(await run((ctx, l) => {
      building.wall(ctx, { level: l.l1, from: { x: inch(0), y: inch(-60) }, to: { x: inch(0), y: inch(60) }, thickness: inch(8), height: inch(144), id: "W-1" });
      column(ctx, l, "C-2", 240, 0);
      beam(ctx, l, "B-1", [5, 0], [234, 0]);
      building.wall(ctx, { level: l.l1, from: { x: inch(0), y: inch(200) }, to: { x: inch(240), y: inch(200) }, thickness: inch(8), height: inch(128), id: "W-2" });
      beam(ctx, l, "B-2", [0, 200], [240, 200]);
    })).toEqual([]);
  });

  it("says when a beam's material statements conflict", async () => {
    expect(await run((ctx, l) => {
      posts(ctx, l);
      beam(ctx, l, "B-1", [6, 0], [234, 0], { values: { "material.id": "struct.cast_concrete" }, classId: "struct.beam_steel" });
    })).toEqual([
      expect.stringMatching(/^struct\.beam_section_unresolved: Beam B-1 .*clash geometry is omitted/),
      expect.stringMatching(/struct\.steel_connectivity: B-1's material conflicts \(class struct\.beam_steel; material Cast-in-Place.*resolve the section/),
    ]);
  });
});

describe("struct.bearing_length applicability", () => {
  /** A beam whose ends stop `lap` in. inside the faces of two 8 in. walls, sitting on their tops. */
  const onWalls = (lap: number, values: Values) => (ctx: ScriptContext, l: Levels) => {
    for (const [id, x] of [["W-1", 0], ["W-2", 240]] as const) building.wall(ctx, { level: l.l1, from: { x: inch(x), y: inch(-60) }, to: { x: inch(x), y: inch(60) }, thickness: inch(8), height: inch(128), id });
    beam(ctx, l, "B-1", [4 - lap, 0], [236 + lap, 0], { values });
  };
  const short = (values: Values) => run(onWalls(1, values)).then((m) => m.filter((x) => x.startsWith("struct.bearing_length")).length);

  it("measures precast and unstated beams, never steel, timber or cast-in-place ones", async () => {
    expect(await short({ "material.id": "struct.precast_concrete" })).toBe(2);
    expect(await short({ "material.id": "" })).toBe(2);
    expect(await short({ "material.id": "concrete" })).toBe(2);
    expect(await short({ "material.id": "struct.cast_concrete" })).toBe(0);
    expect(await short({ "material.id": "struct.glulam_timber" })).toBe(0);
    expect(await short({ "material.id": "steel" })).toBe(0);
    expect(await run(onWalls(4, { "material.id": "struct.precast_concrete" }))).toEqual([]);
  });

  it("can leave beams of unstated material out", async () => {
    expect(await run((ctx, l) => {
      onWalls(1, { "material.id": "" })(ctx, l);
      checks.configureRules(ctx, { layer: "project", rules: { "struct.bearing_length": { params: { unstated_material: "skip" } } }, note: "Only stated precast" });
      ctx.note({ publicNote: "Only stated precast" });
    })).toEqual([]);
  });

  it("measures a steel end said to be seated, at that end only", async () => {
    expect(await run(onWalls(1, { "struct.end_condition_start": "seated" }))).toEqual([
      'struct.bearing_length: B-1 bears 1" on wall Wall at its start. Below screening threshold 3". Review the steel connection.',
      'struct.steel_connectivity: B-1 bears 1" on wall Wall at its end. Review the steel connection.',
    ]);
    expect(await run(onWalls(4, { "struct.end_condition_start": "seated", "struct.end_condition_end": "seated" }))).toEqual([]);
  });
});
