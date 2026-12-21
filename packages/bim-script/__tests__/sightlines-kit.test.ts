/**
 * @jest-environment node
 *
 * `sightlines`: a line-of-sight study from a script. The sightline-study
 * example tests a rooftop unit and an exhaust fan behind a 3'-0" parapet
 * from three eye-level viewpoints, saves a view from each, cuts two sightline
 * sections and puts them on a sheet with a verdict table. A sightline is
 * blocked by anything in the model, so a script that reads less than the
 * whole model is refused rather than answered from a partial slice.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, executeCommand, withUpgradePolicy, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { building, defineScript, equipment, parts, runScript, sightlines, sliceModel, units, type ScriptDefinition, type ScriptOutput } from "@permitzip/bim-script";
import { serverProtocol } from "@permitzip/bim-sync";
import sightlineStudy from "../examples/sightline-study";

installFirstPartyAddOns();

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

async function run(model: ModelState, script: ScriptDefinition): Promise<ScriptOutput> {
  const slice = sliceModel(model, script.manifest.reads, [], serverProtocol().features);
  return withUpgradePolicy(() => true, () => runScript(script, { slice, values: {}, scriptHash: "sha256:sightlines-kit" }));
}

const empty = (): ModelState => ({ modelId: "sightlines-kit", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS });

const report = <T>(output: ScriptOutput, label: string): T => {
  if (output.kind !== "edits") throw new Error(`Script failed: ${JSON.stringify(output)}`);
  const row = output.report?.find((r) => r.label === label);
  if (!row) throw new Error(`Missing report row '${label}'`);
  return row.value as T;
};

describe("sightlines kit", () => {
  let studied: { output: ScriptOutput; model: ModelState };

  beforeAll(async () => {
    const output = await run(empty(), sightlineStudy);
    if (output.kind !== "edits") throw new Error(`Script failed: ${JSON.stringify(output)}`);
    studied = { output, model: runCmds(empty(), output.batches) };
  }, 120_000);

  it("finds the unit hidden from the sidewalk, its top over the parapet from across the street, and the fan from the alley", () => {
    const study = report<{ rows: Array<{ viewpoint: string; target: string; verdict: string; screen: string | null; clearanceText: string }>; summary: Record<string, number> }>(studied.output, "Line-of-sight study");
    const row = (vp: string, target: string) => study.rows.find((r) => r.viewpoint.startsWith(vp) && r.target === target);
    expect(row("VP-1", "ST-RTU-1")).toMatchObject({ verdict: "hidden", screen: "Wall", clearanceText: expect.stringMatching(/below the sightline$/) });
    expect(row("VP-2", "ST-RTU-1")).toMatchObject({ verdict: "partly_visible", clearanceText: expect.stringMatching(/above the sightline$/) });
    expect(row("VP-3", "ST-EF-1")?.verdict).not.toBe("hidden");
    expect((study.summary.hidden ?? 0) + (study.summary.partly_visible ?? 0) + (study.summary.visible ?? 0)).toBe(6);
  });

  it("saves three eye-level perspective views, two sightline sections and a table, all placed on A-801", () => {
    const els = Object.values(studied.model.elements);
    const views = els.filter((e) => e.kind === "view");
    const perspective = views.filter((v) => v.kind === "view" && v.viewType === "three_d" && v.props?.projection === "perspective");
    expect(perspective.map((v) => (v.kind === "view" ? v.name : "")).sort()).toEqual(["VP-1 South sidewalk eye level", "VP-2 Across the street eye level", "VP-3 North alley eye level"]);
    const sections = views.filter((v) => v.kind === "view" && v.viewType === "section");
    expect(sections.map((v) => (v.kind === "view" ? v.name : "")).sort()).toEqual(["VP-1 South sidewalk sightline to ST-RTU-1", "VP-2 Across the street sightline to ST-RTU-1"]);
    const sheet = els.find((e) => e.kind === "sheet");
    expect(sheet).toMatchObject({ number: "A-801" });
    const placed = els.filter((e) => e.kind === "viewport" && e.sheetId === sheet!.id).map((e) => (e.kind === "viewport" ? e.viewId : ""));
    expect(placed).toHaveLength(6);
    for (const v of [...perspective, ...sections]) {
      expect(placed).toContain(v.id);
      expect(v).toMatchObject({ props: { phaseId: "phase-new", phaseFilterId: "pf-complete" } });
    }
  });

  it("finds a wide screen even when its insertion point is well outside the sightline", async () => {
    const fixture = defineScript({
      kind: "layout", reads: { all: true }, parameters: {},
      run(ctx) {
        const mm = units.mm;
        const level = building.level(ctx, { name: "Ground", elevation: mm(0) });
        const screen = parts.part("Screen", { type: "Wide", category: "mechanical_equipment" });
        screen.box({ length: mm(12000), width: mm(100), height: mm(5000) });
        const unit = parts.part("Unit", { type: "Small", category: "mechanical_equipment" });
        unit.box({ length: mm(900), width: mm(900), height: mm(1000) });
        ctx.edit({ type: "save_part_types", types: [{ typeId: "test.wide", definition: screen.build() }, { typeId: "test.small", definition: unit.build() }] });
        const barrier = equipment.place(ctx, { level, type: "test.wide", at: { x: mm(4500), y: mm(5000) }, height: mm(0), mark: "S1" });
        const target = equipment.place(ctx, { level, type: "test.small", at: { x: mm(0), y: mm(10000) }, height: mm(0), mark: "T1" });
        const spec = { viewpoint: { name: "Eye", at: { x: mm(0), y: mm(0) } }, targets: { ids: [target.id] } };
        ctx.report("wide", [sightlines.visibility(ctx, spec).verdict, sightlines.visibility(ctx, { ...spec, occluders: [barrier.id] }).verdict]);
      },
    });
    expect(report(await run(empty(), fixture), "wide")).toEqual(["hidden", "hidden"]);
  });

  it("resolves a named level and preserves the requested order of distinct target marks", async () => {
    const byMark = defineScript({
      kind: "layout", reads: { all: true }, parameters: {},
      run(ctx) {
        const result = sightlines.visibility(ctx, {
          viewpoint: { name: "Sidewalk", level: "level 1", at: { x: units.ft(2030), y: units.ft(1975) } },
          targets: { marks: ["ST-EF-1", "ST-RTU-1", "ST-EF-1"] },
        });
        ctx.report("marks", result.targets.map((t) => t.mark));
      },
    });
    expect(report(await run(studied.model, byMark), "marks")).toEqual(["ST-EF-1", "ST-RTU-1"]);
  });

  it("refuses a partial study when a requested target has no measurable body", async () => {
    const invalid = defineScript({
      kind: "layout", reads: { all: true }, parameters: {},
      run(ctx) {
        sightlines.study(ctx, { viewpoints: [{ name: "VP", at: { x: units.ft(0), y: units.ft(-30) } }], targets: { category: "level", marks: ["ST-RTU-1"] } });
      },
    });
    await expect(run(studied.model, invalid)).rejects.toThrow("Cannot draw a complete study");
  });

  it("refuses to answer from a partial read: anything in the model can block the line", async () => {
    const partial = defineScript({
      kind: "layout",
      reads: { levels: true },
      parameters: {},
      run(ctx) {
        sightlines.visibility(ctx, { viewpoint: { name: "VP-1", at: { x: units.ft(0), y: units.ft(-30) } }, targets: { marks: ["ST-RTU-1"] } });
      },
    });
    await expect(run(studied.model, partial)).rejects.toThrow(/reads: \{ all: true \}/);
  });

  it("names a target it cannot find instead of guessing, and refuses two viewpoints with one name", async () => {
    const missing = defineScript({
      kind: "layout",
      reads: { all: true },
      parameters: {},
      run(ctx) {
        sightlines.visibility(ctx, { viewpoint: { name: "VP-1", at: { x: units.ft(0), y: units.ft(-30) } }, targets: { marks: ["RTU-9"] } });
      },
    });
    await expect(run(studied.model, missing)).rejects.toThrow('No element is marked "RTU-9"');
    const twice = defineScript({
      kind: "layout",
      reads: { all: true },
      parameters: {},
      run(ctx) {
        const vp = { name: "VP-1", at: { x: units.ft(0), y: units.ft(-30) } };
        sightlines.study(ctx, { viewpoints: [vp, vp], targets: { marks: ["ST-RTU-1"] } });
      },
    });
    await expect(run(studied.model, twice)).rejects.toThrow('Two viewpoints are named "VP-1"');
  });
});
