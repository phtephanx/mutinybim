// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * The `controls` namespace, through real scripts on a model the control-points
 * example built: what a script changes shows in the next script's read of the
 * points, and in the schedule and schematic they print through.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { asRevision, DEFAULT_SETTINGS, evaluateDiagram, executeCommand, withUpgradePolicy, type Command, type ModelState, type ViewElement } from "@permitzip/bim-kernel";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import { controls, defineScript, documents, mechanical, runScript, sliceModel, type ControlPointsReport, type ScriptContext } from "../src";
import example from "../examples/control-points";

installFirstPartyAddOns();

function commit(start: ModelState, commands: readonly Command[]): ModelState {
  return commands.reduce((model, command) => {
    const res = withUpgradePolicy(() => true, () => executeCommand(model, command));
    if (!res.ok) throw new Error(`${command.type}: ${res.error.message}`);
    return { ...res.model, revision: asRevision(model.revision + 1) };
  }, start);
}

async function run(model: ModelState, body: (ctx: ScriptContext) => void, reads: Parameters<typeof defineScript>[0]["reads"] = { all: true }): Promise<ModelState> {
  const script = defineScript({ kind: "route", reads, parameters: {}, notes: { publicNote: "Control points kit test." }, run: (ctx) => { body(ctx); ctx.report("Ran", true); } });
  const out = await runScript(script, { slice: sliceModel(model, script.manifest.reads, [], SERVER_FEATURES), values: {}, scriptHash: "control-points-kit" });
  return out.kind === "edits" ? commit(model, out.batches.flatMap((b) => ("commands" in b ? (b.commands as readonly Command[]) : [b as unknown as Command]))) : model;
}

async function report(model: ModelState): Promise<ControlPointsReport> {
  let found: ControlPointsReport | null = null;
  await run(model, (ctx) => void (found = controls.points(ctx)));
  if (!found) throw new Error("no report");
  return found;
}
const byTag = (r: ControlPointsReport, tag: string) => r.points.filter((p) => p.tag === tag);

let base: ModelState;
beforeAll(async () => {
  const empty = { modelId: "controls", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS } as ModelState;
  const out = await runScript(example, { slice: sliceModel(empty, example.manifest.reads, [], SERVER_FEATURES), values: {}, scriptHash: "control-points-example" });
  if (out.kind !== "edits") throw new Error(JSON.stringify(out));
  base = commit(empty, out.batches.flatMap((b) => ("commands" in b ? (b.commands as readonly Command[]) : [b as unknown as Command])));
}, 60_000);

describe("controls kit", () => {
  it("the example leaves every point wired and nothing off the list", async () => {
    const r = await report(base);
    expect(r.points).toHaveLength(41);
    expect(r.points.flatMap((p) => p.problems)).toEqual([]);
    expect(r.devicesWithoutPoints).toEqual([]);
    expect(byTag(r, "EF1-C")[0]).toMatchObject({ system: "EF-1", controller: "RP-1", interlock: "Any of RTU-1 SF1-R, RTU-2 SF2-R" });
  });

  it("a script that deletes a device says in its preview which points went or stayed, and never stops to ask", async () => {
    const sensor = byTag(await report(base), "OCC-T")[0]!.hostId;
    const reported = async (policy: "refuse" | "disconnect" | "cascade") => {
      const script = defineScript({ kind: "route", reads: { all: true }, parameters: {}, notes: { publicNote: "Delete a sensor." }, run: (ctx) => void ctx.edit({ type: "delete_elements", ids: [sensor], policy }) });
      return JSON.stringify(await runScript(script, { slice: sliceModel(base, script.manifest.reads, [], SERVER_FEATURES), values: {}, scriptHash: `delete-${policy}` }));
    };
    expect(await reported("cascade")).toContain('"deletedToo":["control point OCC-T BI"],"keptWithoutIt":[]');
    expect(await reported("disconnect")).toContain('"deletedToo":[],"keptWithoutIt":["control point OCC-T BI"]');
    await expect(reported("refuse")).rejects.toThrow(/control point OCC-T BI/);
  });

  it("setPoint, moveLink and removePoints show in the next read", async () => {
    const r = await report(base);
    const [start, proof, occupied] = ["EF1-C", "SF2-R", "OCC-T"].map((t) => byTag(r, t)[0]!);
    const unit = r.points.find((p) => p.system === "RTU-1")!.systemId;
    const after = await report(await run(base, (ctx) => {
      controls.setPoint(ctx, start!.id, { tag: "EF1-S", terminal: "OUT-4", setpoint: "On with either unit", notes: "Shared fan" });
      controls.setPoint(ctx, occupied!.id, { terminal: null });
      controls.moveLink(ctx, start!.linkId!, unit);
      controls.removePoints(ctx, proof!.id);
    }));
    expect(byTag(after, "EF1-S")[0]).toMatchObject({ terminal: "OUT-4", setpoint: "On with either unit", notes: "Shared fan", controller: "RTU-1", interlock: "Any of RTU-1 SF1-R, MISSING POINT", problems: [{ kind: "interlock_missing" }] });
    expect(byTag(after, "OCC-T")[0]).toMatchObject({ terminal: "", controller: "RTU-1" });
    expect(byTag(after, "SF2-R")).toEqual([]);
  });

  it("a point moved to another device drops the old device's section and link", async () => {
    const start = byTag(await report(base), "EF1-C")[0]!;
    const other = byTag(await report(base), "EF2-C")[0]!.hostId;
    const moved = byTag(await report(await run(base, (ctx) => controls.setPoint(ctx, start.id, { device: other, interlock: null }))), "EF1-C")[0]!;
    expect(moved).toMatchObject({ hostId: other, system: "EF-2", interlock: "" });
    expect(moved.sectionId).toBeUndefined();
  });

  it("a cell of the points list edits the point, and the schematic follows", async () => {
    const start = byTag(await report(base), "EF1-C")[0]!;
    const next = await run(base, (ctx) => {
      const view = ctx.model.ofKind("view").find((v) => v.viewType === "schedule")!;
      const rows = documents.scheduleRows(ctx, view.id);
      const row = rows.rows.find((x) => x.element === start.id)!;
      documents.editScheduleCells(ctx, view.id, [{ row: row.key, column: "MARK", value: "EF-SS" }]);
    });
    const schematic = Object.values(next.elements).find((e): e is ViewElement => e.kind === "view" && e.props?.diagram?.kind === "hvac_system_schematic")!;
    const drawn = JSON.stringify(evaluateDiagram(next.elements, schematic, "imperial")!.items);
    expect(drawn).toContain("EF-SS");
    expect(drawn).not.toContain("EF1-C");
  });

  it("split by system: a list for each, and one for any system added later", async () => {
    let made: { viewIds: readonly string[]; otherSystemsViewId?: string } | null = null;
    let rows: number[] = [];
    await run(base, (ctx) => {
      made = controls.pointsList(ctx, { split: "system", omit: ["NOTES"] });
      rows = [...made.viewIds, made.otherSystemsViewId!].map((v) => documents.scheduleRows(ctx, v).rows.filter((r) => r.element).length);
    });
    expect(made!.viewIds).toHaveLength(4);
    expect(rows).toEqual([1, 2, 19, 19, 0]);
    await expect(run(base, (ctx) => void controls.pointsList(ctx, { omit: ["SETTING"] }))).rejects.toThrow(/no column \\?"SETTING/);
  });

  it("starterPoints names an unknown key and what it has instead", async () => {
    const unit = (await report(base)).points.find((p) => p.system === "RTU-1")!.systemId;
    await expect(run(base, (ctx) => void controls.starterPoints(ctx, unit, { skip: ["humidifier"] }))).rejects.toThrow(/no starter point .*humidifier.*oa_damper\.command/);
  });

  it("refuses to read points on part of a model, where a device left out would look deleted", async () => {
    await expect(run(base, (ctx) => void controls.points(ctx), { levels: true, kinds: ["part"] })).rejects.toThrow(/reads\.kinds/);
  });

  it("mechanical.linkSystems carries a control signal from an air handler, which needs no duct connector", async () => {
    const r = await report(base);
    const [unit, sensor] = [r.points.find((p) => p.system === "RTU-2")!.systemId, byTag(r, "OCC-T")[0]!.hostId];
    let adapter = "";
    const next = await run(base, (ctx) => {
      adapter = mechanical.linkSystems(ctx, { sourceId: unit, members: [{ elementId: sensor, connector: "controls_2" }], design: { kind: "control" }, id: "second" }).adapter;
      controls.addPoints(ctx, { device: sensor, link: "second", points: [{ name: "Occupancy to unit", type: "BI" }] });
    });
    expect(adapter).toBe("controls");
    expect((await report(next)).points.find((p) => p.name === "Occupancy to unit")).toMatchObject({ controller: "RTU-2", tag: "OTU", problems: [] });
  });
});
