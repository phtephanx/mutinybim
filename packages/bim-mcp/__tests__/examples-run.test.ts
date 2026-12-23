/**
 * @jest-environment node
 *
 * The showcase scripts in packages/bim-script/examples never rot: each one
 * runs the way an agent runs it, through the core tools only
 * (bim_check_output → bim_run_script → bim_apply_output), against a fresh
 * empty model, with the real local script runner, and the model it leaves
 * has what the example says it builds. Every file in the folder is in the
 * catalogue the reference serves, and the catalogue's sources are the files.
 */
import { execFile } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { withShowcaseFixture } from "../../bim-first-party/testing/showcase";
import { danglingReferences, entityCounts, exportIfc, importIfc, readStep, type StepToken } from "@permitzip/bim-ifc";
import { buildSheetSceneFor, buildViewScene, builtinPartType, dimensionLabels, elementsAabb, executeCommand, fieldText, landImport, lengthText, measureElement, partConnector, ringPoint, runNeighbours, sceneToSvg, segmentRings, sheetDrawingArea, withUpgradePolicy, type BimElement, type DrawingItem, type ModelState } from "@permitzip/bim-kernel";
import { openScheduleWithFallback } from "@permitzip/bim-kernel/schedules";
import { renderLoadReportTable } from "@permitzip/bim-pack-mechanical";
import { structuralLoadPath } from "../../bim-pack-structural/src/load-path";
import { evaluateClashReport, KIT_EXAMPLES, KIT_EXAMPLE_SOURCES, referenceTopic, searchReference, sliceModel, units, type ClashReport } from "@permitzip/bim-script";
import { OPT_IN_EXAMPLE_SOURCES } from "../../bim-script/src/examples.generated";
import { runExample as runExampleWith, runScriptThroughCoreTools as runScriptWith, type ExampleRun } from "../src/examples";
import { starterModel } from "../src/cli";
import { withSuiteRunner } from "../testing/local-runner";
import { decodePng, readZip } from "../testing/render-files";
import { requireCurrentExamples } from "./example-sources";

const freshShowcase = withShowcaseFixture();
const REPO_ROOT = resolve(__dirname, "../../..");

// Every run below uses one runner, bundled once; each script still runs in a fresh process.
const runner = withSuiteRunner(REPO_ROOT);
const runExample: typeof runExampleWith = (source, options) => runExampleWith(source, { ...options, runner });
const runScriptThroughCoreTools: typeof runScriptWith = (start, source, options) => runScriptWith(start, source, { ...options, runner });
const DIR = resolve(__dirname, "../../bim-script/examples");
const EXAMPLE_CLI = resolve(__dirname, "../bin/mutinybim-example.mjs");
const runExampleCli = promisify(execFile);

const ofKind = (m: ModelState, kind: string): BimElement[] => Object.values(m.elements).filter((e) => e.kind === kind);
const field = <T>(e: BimElement | undefined, key: string): T | undefined => (e && key in e ? (e as unknown as Record<string, T>)[key] : undefined);

const run = (name: string): Promise<ExampleRun> => runExample(KIT_EXAMPLE_SOURCES[name] ?? "", { repoRoot: REPO_ROOT, modelId: name });

describe("examples: every showcase script runs through the core tools", () => {
  it("previews symbol-less controls once without counting them as duplicates", async () => {
    const source = `import { defineScript, parts, units } from "@permitzip/bim-script";
      export default defineScript({ kind: "layout", reads: { all: true }, parameters: {}, run(ctx) {
        const button = parts.part("Scene control", { type: "Button", category: "electrical_device" });
        button.instanceParam("device_role", { label: "Role", kind: "text" });
        button.box({ length: units.mm(50), width: units.mm(25), height: units.mm(60) });
        for (let i = 0; i < 2; i++) ctx.edit({
          type: "place_part", partId: "ctrl-" + i, typeId: "scene-button",
          ...(i === 0 ? { partType: button.build() } : {}),
          levelId: "level-1", position: { x: 1000 * i, y: 0 }, offsetMm: 1200, rotationDeg: 0,
          mark: "SC-" + i, values: { device_role: "lighting_control" },
        });
      }});`;
    const { preview } = await runScriptThroughCoreTools(starterModel("control-preview"), source, { repoRoot: REPO_ROOT, apply: false });
    expect(preview).toMatchObject({ status: "previewed", duplicates: { total: 0 } });
    expect(preview?.warnings).toMatchObject([{ code: "lighting-control-plan-symbol", count: 2, message: expect.stringContaining("SC-") }]);
  });

  it("duplicate-review surfaces both footprint hits and a reversed pipe overlap automatically", async () => {
    const { report, model } = await run("duplicate-review");
    expect(report?.[0]?.value).toEqual({ "duplicate-footprint": 2, "duplicate-run": 1 });
    expect(report?.[1]?.value).toBe(1);
    expect(evaluateClashReport(model, { onlyRules: ["duplicate-run"] }).by_rule).toEqual({ "duplicate-run": 1 });
    expect(evaluateClashReport(model, { onlyRules: ["nearby-family"] }).by_rule).toEqual({ "nearby-family": 1 });
    const ordinary = evaluateClashReport(model);
    expect(ordinary.by_rule["nearby-family"]).toBeUndefined();
    expect(ordinary.by_rule["duplicate-run"]).toBeUndefined();

    // A later step places a third diffuser near the first. Only pairs touching that step appear.
    const source = `import { defineScript, equipment, units } from "@permitzip/bim-script";
      export default defineScript({ kind: "layout", reads: { all: true }, parameters: {}, run(ctx) {
        equipment.place(ctx, { level: "Level 1", type: "builtin:supply-diffuser-24@1", at: { x: units.mm(-47000), y: units.mm(-39000) }, height: units.mm(2700), mark: "DIFF-3" });
        ctx.note({ publicNote: "Test a later placement at the same spot." });
      } });`;
    const next = await runScriptThroughCoreTools(model, source, { repoRoot: REPO_ROOT, apply: false });
    expect(next.preview?.duplicates).toMatchObject({ scope: "touched", total: 2, by_rule: { "duplicate-footprint": 2 } });

    // Changing just the shared type reaches both diffusers but no slab or pipe.
    const editType = `import { defineScript } from "@permitzip/bim-script";
      export default defineScript({ kind: "layout", reads: { all: true }, parameters: {}, run(ctx) {
        const part = ctx.model.get("sample-diffuser-0");
        const type = ctx.model.get(part.typeId);
        ctx.edit({ type: "save_part_types", types: [{ typeId: type.id, definition: { ...type.definition, description: "Updated sample diffuser" } }] });
        ctx.note({ publicNote: "Update the shared diffuser type." });
      } });`;
    const edit = await runScriptThroughCoreTools(model, editType, { repoRoot: REPO_ROOT, apply: false });
    expect(edit.preview?.duplicates).toMatchObject({ scope: "touched", total: 1, by_rule: { "duplicate-footprint": 1 } });
  });

  it("member-bearing keeps each part and joins just their bearing ports", async () => {
    const { model, report } = await run("member-bearing");
    expect(model.elements["load"]).toMatchObject({ links: { seat: { elementId: "pad", port: "seat" } } });
    expect(model.elements["pad"]).toMatchObject({ links: { seat: { elementId: "load", port: "seat" } } });
    expect(report).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: "Unjoined", value: ["clash-soft"] }),
      expect.objectContaining({ label: "Seated", value: [] }),
    ]));
  });

  it("passage-widths identifies the 900 mm door as the limiting modeled section", async () => {
    const { report } = await run("passage-widths");
    expect(report?.[0]?.value).toMatchObject({
      status: "measured", limitingWidth: units.mm(900), limitingSectionIndexes: [1],
      sections: [{ sourceId: "sample-passage", modeledWidth: units.mm(1200) }, { sourceId: "sample-narrow" }],
    });
  });

  it("every file in the examples folder is in the catalogue, with its source", () => {
    const files = readdirSync(DIR).filter((f) => f.endsWith(".ts")).map((f) => f.replace(/\.ts$/, "")).sort();
    requireCurrentExamples(DIR, files, KIT_EXAMPLE_SOURCES, KIT_EXAMPLES.map((x) => x.name));
    expect(KIT_EXAMPLES.map((x) => x.name).sort()).toEqual(files);
    // LF line endings: a Windows checkout (core.autocrlf) has CRLF on disk.
    for (const f of files) expect(KIT_EXAMPLE_SOURCES[f]).toBe(readFileSync(resolve(DIR, `${f}.ts`), "utf8").replace(/\r\n/g, "\n"));
  });

  // Examples for a model that pins an add-on (examples/opt-in/): a model-scoped reference topic serves them
  // (cli-opt-in-run.test.ts runs the Showcase one through bim_run_script), so they aren't in the catalogue above.
  it("every file in examples/opt-in is generated with its source", () => {
    const optIn = resolve(DIR, "opt-in");
    const files = readdirSync(optIn).filter((f) => f.endsWith(".ts")).map((f) => f.replace(/\.ts$/, "")).sort();
    expect(files.length).toBeGreaterThan(0);
    requireCurrentExamples(optIn, files, OPT_IN_EXAMPLE_SOURCES);
    expect(Object.keys(OPT_IN_EXAMPLE_SOURCES).sort()).toEqual(files);
    for (const f of files) expect(OPT_IN_EXAMPLE_SOURCES[f]).toBe(readFileSync(resolve(optIn, `${f}.ts`), "utf8").replace(/\r\n/g, "\n"));
  });

  it("apply-consequences: the script's ctx.consequences() and the preview's consequences agree, and a delete is flagged", async () => {
    const drawn = await run("apply-consequences");
    expect(ofKind(drawn.model, "wall")).toHaveLength(2);
    expect(drawn.report?.[0]?.value).toMatchObject({ changed: 0, deleted: 0, deletes: false, exportsFiles: false, bulk: false });
    expect((drawn.report?.[0]?.value as { families: { family: string }[] }).families.map((f) => f.family)).toEqual(["create"]);
    const rework = await runScriptThroughCoreTools(drawn.model, KIT_EXAMPLE_SOURCES["apply-consequences"] ?? "", { repoRoot: REPO_ROOT, apply: false, values: { rework: true } });
    // The tool sees what the script's own reading can't yet: the run's work note, recorded as a determination when the output is built.
    expect(rework.preview).toMatchObject({
      status: "previewed",
      consequences: { added: 1, changed: 1, deleted: 1, deletes: true, exportsFiles: false, families: { delete: 1, geometry: 1, create: 1 } },
    });
    const lines = (rework.preview?.consequences as { lines: string[] }).lines;
    expect(lines[0]).toBe("DELETES 1 element (delete_elements)");
    expect(lines).toContain("Moves, reshapes or resizes: 1 element (move_elements)");
    expect(lines).toContain("  - wall example-apply-consequences-wall-0-1 moved 2'-0\" in y");
    expect(lines.join("\n")).not.toContain("{");
    expect(lines).toContain("Creates: 1 element (record_determination)");
    const report = (rework.preview?.report as { value: unknown }[] | undefined)?.[0]?.value;
    expect(report).toMatchObject({ added: 0, changed: 1, deleted: 1, deletes: true, families: [{ family: "delete", elements: 1 }, { family: "geometry", elements: 1 }] });
  }, 120_000);

  it("apply-consequences with showcase: an understated label still shows the move and the delete, and nothing lands", async () => {
    const start = freshShowcase();
    const run = await runScriptThroughCoreTools(start, KIT_EXAMPLE_SOURCES["apply-consequences"] ?? "", { repoRoot: REPO_ROOT, apply: false, values: { showcase: true } });
    expect(run.preview).toMatchObject({ status: "previewed", label: "Tidy Level 1", consequences: { deletes: true, exportsFiles: false } });
    const preview = run.preview?.consequences as { deleted: number; changed: number; families: Record<string, number>; lines: string[] };
    // The label names a tidy-up; the approval says a wall and its door go.
    expect(preview.deleted).toBeGreaterThanOrEqual(2);
    expect(preview.families.geometry).toBeGreaterThanOrEqual(1);
    expect(preview.lines[0]).toMatch(/^DELETES \d+ elements? \(delete_elements\)$/);
    expect(preview.lines).toContain("  - wall w-l1-n-main");
    expect(preview.lines.some((l) => l.startsWith("  - opening d-105"))).toBe(true);
    expect(preview.lines).toContain("  - wall w-l1-print-w moved -2'-0\" in x");
    expect(preview.lines.join("\n")).not.toContain("{");
    // Previewed only: the Showcase keeps both walls where they were.
    expect(run.model.elements["w-l1-n-main"]).toEqual(start.elements["w-l1-n-main"]);
    expect(run.model.elements["w-l1-print-w"]).toEqual(start.elements["w-l1-print-w"]);
    expect(run.model.elements["d-105"]).toEqual(start.elements["d-105"]);
  }, 120_000);

  it("aav-trap-arm refuses to overwrite an existing project library type", async () => {
    const typeId = "example.aav.valve";
    const existing = builtinPartType("builtin:lavatory-wall@1");
    if (!existing) throw new Error("Expected a fixture from the plumbing library");
    const seeded = executeCommand(starterModel("existing-type"), { type: "save_part_types", types: [{ typeId, definition: existing.definition }] });
    if (!seeded.ok) throw new Error(seeded.error.message);
    const result = await runScriptThroughCoreTools(seeded.model, KIT_EXAMPLE_SOURCES["aav-trap-arm"] ?? "", { repoRoot: REPO_ROOT, apply: false });
    expect(result.preview).toMatchObject({ status: "stopped", nothing_changed: true });
    expect(result.preview?.message).toContain(typeId);
    expect(result.preview?.apply_with).toBeUndefined();
  });

  // A new model starts with "Level 1" (starterModel, as the tool server and the hosted app make it).
  // Each example makes a "Level 1" at the same height: it uses the one there rather than making a second,
  // which the kernel refuses ("There is already a level named Level 1").
  it.each(KIT_EXAMPLES.map((x) => x.name))("%s also runs on a new model, using the Level 1 it starts with", async (name) => {
    const { model: m, savedPartIds } = await runExample(KIT_EXAMPLE_SOURCES[name] ?? "", { repoRoot: REPO_ROOT, modelId: name, start: "starter" });
    if (name === "equipment-assembly") {
      expect(savedPartIds).toEqual(["example.supply-cabinet"]);
      expect(ofKind(m, "part_type")).toHaveLength(0);
    }
    const named = ofKind(m, "level").filter((l) => field<string>(l, "name") === "Level 1");
    expect(named.map((l) => l.id)).toEqual(["level-1"]);
  }, 120_000);

  it("pocket-and-casing creates a leafless passage and a pocket door on one wall", async () => {
    const result = await run("pocket-and-casing");
    expect(ofKind(result.model, "wall")).toHaveLength(1);
    expect(ofKind(result.model, "opening").map(e => field<string>(e, "openingType")).sort()).toEqual(["cased_opening", "door"]);
    expect(result.report).toEqual([{ label: "Opening operations", value: expect.arrayContaining([
      { mark: "CO201", operation: "No leaf" }, { mark: "D201", operation: "Pocket, sliding to right" },
    ]) }]);
  }, 120_000);

  it("room-heat-gains with showcase states the heat of two rooms, and load-assumptions reads it back", async () => {
    const example = (name: string, start: ModelState) => runExample(KIT_EXAMPLE_SOURCES[name] ?? "", { repoRoot: REPO_ROOT, start });
    const set = await example("room-heat-gains", freshShowcase());
    expect(set.report).toMatchObject([{ label: "In the EnergyPlus model", value: {
      people: { activity_level_schedule_name: "Activity_95W" },
      lights: { fraction_radiant: 0.32 },
      equipment: { fraction_lost: 0.2, schedule_name: "InternalGains_DesignDay" },
    } }]);
    const read = await example("load-assumptions", set.model);
    const { rooms } = (read.report as unknown as [{ value: { rooms: Record<string, unknown>[] } }])[0].value;
    expect(rooms.find((r) => r.room === "201")).toMatchObject({ wattsPerPerson: 95, toConfirm: [] });
    expect(rooms.find((r) => r.room === "105")).toMatchObject({ equipmentVented: 0.2, equipmentHours: "All day", lightsHours: "06:00–21:00 (20–100%)", toConfirm: ["split of the lights' heat"] });
  }, 120_000);

  it("keep-saved-loads with showcase leaves a typed room load as it was and saves the rooms RTU-1 serves", async () => {
    const result = await runExample(KIT_EXAMPLE_SOURCES["keep-saved-loads"] ?? "", { repoRoot: REPO_ROOT, start: freshShowcase() });
    expect(result.report).toMatchObject([
      { label: "Rooms that kept a saved load (1)" },
      { label: "Quick estimate", value: { roomsSaved: 7, roomsKept: [{ spaceId: "sp-218", keptLoad: "typed", reason: "218 NOC / OPERATIONS CENTER keeps its typed load." }] } },
    ]);
    const loads = Object.values(result.model.elements).filter((e) => e.kind === "load_point" && e.anchor?.kind === "space" && e.anchor.id === "sp-218");
    expect(loads).toMatchObject([{ mark: "TYPED-218", source: { kind: "engineer" }, values: { custom: [{ value: 24_000, unit: "Btu/h" }] } }]);
  }, 120_000);

  it("runs the saved-criteria simple-beam calculation on Showcase through the core script tools without edits", async () => {
    const result = await runExample(KIT_EXAMPLE_SOURCES["structural-load-criteria-simple-beam"] ?? "", {
      repoRoot: REPO_ROOT, start: freshShowcase(),
    });
    expect(result.steps).toBe(0);
    expect(result.report).toMatchObject([{
      label: "User/agent-initiated simple-beam calculation",
      value: {
        beamId: "bm-l2-b2", criterion: "floorLiveLoad", areaLoad: "40 psf", explicitTributaryWidth: "10 ft",
        derivedUniformLoad: "400 plf", span: "8.001968503937007 ft",
        startReaction: { value: 1600.4, unit: "lbf" }, endReaction: { value: 1600.4, unit: "lbf" },
        maximumMoment: { value: 3202, unit: "lbf.ft" },
        assumptions: { loadCombinationApplied: false, structuralSelfWeightIncluded: false, modelMutated: false, deflection: "not_calculated_missing_EI" },
        governingLoadingStandard: {
          status: "recorded", instrument: "ASCE 7", edition: "2022",
          sourceReference: "Synthetic Showcase Data Hall Code Study record; illustrative only",
        },
      },
    }]);
  }, 120_000);

  it("follow-next-step reports the next step each refused edit names on the native Showcase without applying edits", async () => {
    const result = await runExample(KIT_EXAMPLE_SOURCES["follow-next-step"] ?? "", { repoRoot: REPO_ROOT, start: "showcase" });
    expect(result.steps).toBe(0);
    expect(result.report).toEqual([{ label: "Next steps", value: {
      level: "L1",
      steps: [
        { refused: "A level ID already in use", kernel_code: "already_exists", next: 'ctx.id("<prefix>") as the id of a new element' },
        { refused: "A level that isn't there", kernel_code: "element_not_found", next: expect.stringMatching(/^(reads: \{ ids: \["level-not-in-showcase"\] \}|ctx\.model\.find\("level-not-in-showcase"\))$/) },
      ],
      freshId: expect.any(String),
    } }]);
  }, 120_000);

  it("exit-width credits the verified stair and leaves the other stair unknown", async () => {
    const result = await run("exit-width");
    expect(ofKind(result.model, "architecture.stair")).toHaveLength(2);
    expect(result.report?.[0]?.value).toMatchObject({
      scenarios: [
        { name: "Day", status: "unknown", rows: [{ factor: "qualifying stair", status: "met" }, { factor: "unknown", credited: null }] },
        { name: "Event", status: "shortfall", rows: [{ status: "shortfall" }, { credited: null }] },
      ],
    });
  }, 120_000);

  it("refusal-repair-hints reads one scoped hint on the native Showcase without applying edits", async () => {
    const result = await runExample(KIT_EXAMPLE_SOURCES["refusal-repair-hints"] ?? "", { repoRoot: REPO_ROOT, start: "showcase" });
    expect(result.steps).toBe(0);
    expect(result.report).toEqual([{ label: "Refusal repair hint", value: expect.objectContaining({
      sheet: "S-101", kernel_code: "already_exists",
      repair_hint: expect.objectContaining({ action: "use_fresh_id", element_ids: ["L1"], revision: result.model.revision }),
    }) }]);
  }, 120_000);

  // E-201's outage note sends a person here: opening MDP-1,3,5 (the feeder to HP-1) darkens HP-1 and what it feeds.
  it("electrical-outage with showcase opens MDP-1,3,5 on the Showcase, names what goes dark room by room, and changes nothing", async () => {
    const start = freshShowcase();
    const run = await runScriptThroughCoreTools(start, KIT_EXAMPLE_SOURCES["electrical-outage"] ?? "", { repoRoot: REPO_ROOT, apply: false, acceptReports: true, values: { showcase: true } });
    expect(run.preview?.status).toBe("reported");
    expect(run.model.revision).toBe(start.revision);
    const report = run.preview?.report as { label: string; value: unknown }[];
    const value = <T>(label: string) => report.find((r) => r.label === label)?.value as T;
    expect(value<string>("Opened")).toBe("MDP-1,3,5");
    expect(value<{ name: string }[]>("Equipment that loses supply").map((p) => p.name)).toEqual(expect.arrayContaining(["HP-1", "SD-RTU-1"]));
    const lost = value<{ name: string; category: string }[]>("Loads that go dark");
    expect(lost.find((p) => p.name === "RTU-1")?.category).toBe("mechanical_equipment");
    expect(lost.map((p) => p.name)).toContain("WH-1");
    // The Showcase's emergency luminaires and exit signs carry battery packs: they stay on, and say why.
    expect(value<{ why: string }[]>("Stays on").length).toBeGreaterThan(0);
    expect(value<{ room: string }[]>("Rooms that lose service").length).toBeGreaterThan(0);
  }, 120_000);

  it("standby-sources declares a generic inverter without inventing any connected load", async () => {
    const run = await runScriptThroughCoreTools(freshShowcase(), KIT_EXAMPLE_SOURCES["standby-sources"] ?? "", {
      repoRoot: REPO_ROOT, apply: true, values: { declareInverter: true },
    });
    expect(run.preview?.status).toBe("previewed");
    expect(run.preview?.report).toMatchObject([{ label: "Declared inverter", value: {
      source: { kind: "inverter", declared: true }, equipment: [], loads: [], alsoServed: [],
    } }]);
    const inverter = Object.values(run.model.elements).find(el => el.kind === "part" && el.typeId === "example.inverter");
    expect(inverter).toMatchObject({ values: { "electrical.standby_role": "inverter" } });
  }, 120_000);

  // E-201's standby note sends a person here: the data hall has generators and UPS modules, and the emergency lights carry their own batteries.
  it("standby-sources with showcase checks the Showcase's emergency lights and exit signs and changes nothing", async () => {
    const start = freshShowcase();
    const run = await runScriptThroughCoreTools(start, KIT_EXAMPLE_SOURCES["standby-sources"] ?? "", { repoRoot: REPO_ROOT, apply: false, acceptReports: true, values: { showcase: true } });
    expect(run.preview?.status).toBe("reported");
    expect(run.model.revision).toBe(start.revision);
    const report = run.preview?.report as { label: string; value: unknown }[];
    const value = <T>(label: string) => report.find((r) => r.label === label)?.value as T;
    const sources = value<{ id: string; kind: string }[]>("Standby sources");
    expect(sources.find(s => s.id === "dc-ups-a1")).toMatchObject({ kind: "ups", declared: true });
    expect(sources.filter((s) => s.kind === "generator").map((s) => s.id).sort()).toEqual(["dc-gen-a", "dc-gen-b"]);
    expect(sources.filter((s) => s.kind === "ups").map((s) => s.id).sort()).toEqual([
      "dc-ups-a1", "dc-ups-a2", "dc-ups-b1", "dc-ups-b2",
    ]);
    const counts = value<{ traced: number; onOwnBattery: number; untraced: number }>("Emergency loads");
    expect(counts.traced).toBe(0);
    expect(counts.onOwnBattery).toBeGreaterThan(0);
    const details = value<{ sample: unknown[]; omitted: number }>("Not traced to a standby source");
    expect(details.sample).toHaveLength(Math.min(5, counts.untraced));
    expect(details.sample.length + details.omitted).toBe(counts.untraced);
    expect(report.map((r) => r.label)).not.toContain("more");
  }, 120_000);

  it("sprinklered-evidence carries the specified state to both code notes on Showcase", async () => {
    const result = await runExample(KIT_EXAMPLE_SOURCES["sprinklered-evidence"] ?? "", {
      repoRoot: REPO_ROOT, modelId: "showcase-demo", start: "showcase",
    });
    expect(result.report?.[0]?.value).toMatchObject({
      determinationId: "det-station-0-sprinklered", state: "specified",
      notes: [{ printed: "Area review assumption — Sprinklered [specified]" }, { printed: "Egress review assumption — Sprinklered [specified]" }],
    });
    expect(ofKind(result.model, "sheet").some((s) => field<string>(s, "number") === "G-165")).toBe(true);
    const changed = await runExample(`
      import { building, defineScript } from "@permitzip/bim-script";
      export default defineScript({
        kind: "layout", reads: { kinds: ["determination"] }, parameters: {},
        run(ctx) {
          building.setSprinklered(ctx, {
            sprinklered: false, state: "drawn", source: "FP-02",
            decidedBy: "Sample reviewer", reasoning: "The new drawings omit sprinklers."
          }, "det-station-0-sprinklered");
        }
      });
    `, { repoRoot: REPO_ROOT, start: result.model });
    const refreshed = await runExample(KIT_EXAMPLE_SOURCES["sprinklered-evidence"]!, { repoRoot: REPO_ROOT, start: changed.model });
    expect(ofKind(refreshed.model, "sheet").filter((s) => field<string>(s, "number") === "G-165")).toHaveLength(1);
    const note = refreshed.model.elements["note-station-0-sprinkler-review"];
    expect(note?.kind).toBe("drawing_item");
    const printed = JSON.stringify(note);
    expect(printed).toContain("FP-02");
    expect(printed.match(/Not sprinklered \[drawn\]/g)).toHaveLength(2);
    expect(printed).not.toContain("[specified]");
  }, 120_000);

  it("part-headroom checks the E-001 wheel without saving and uses a box on an empty model", async () => {
    const result = await runExample(KIT_EXAMPLE_SOURCES["part-headroom"] ?? "", {
      repoRoot: REPO_ROOT, modelId: "showcase-demo", start: "showcase",
    });
    expect(result.steps).toBe(0);
    expect(result.report).toEqual([{ label: "Part limits", value: expect.objectContaining({
      source: "e001-part-outline", tightest: "polygonCorners",
      limits: expect.arrayContaining([
        { limit: "polygonCorners", used: 120, cap: 120, left: 0 },
        { limit: "loopEdges", used: 120, cap: 400, left: 280 },
        { limit: "sketches", used: 1, cap: 200, left: 199 },
      ]),
    }) }]);
    const control = await run("part-headroom");
    expect(control.steps).toBe(0);
    expect(control.report?.[0]?.value).toMatchObject({ source: "sample box" });
  }, 120_000);

  it("finds, calibrates and reopens the example plan on the starter level without duplicating it", async () => {
    const place = referenceTopic("Imports")!.example;
    const list = referenceTopic("documents.underlays")!.example;
    const placed = await runExample(place, { repoRoot: REPO_ROOT, start: "starter" });
    const drawings = ofKind(placed.model, "drawing_underlay");
    expect(drawings).toMatchObject([{
      levelId: "level-1", source: { format: "pdf", page: 1 }, calibration: { mmPerUnit: 50 },
    }]);
    for (const source of [list, place]) {
      const reopened = await runExample(source, { repoRoot: REPO_ROOT, start: placed.model });
      expect(reopened.steps).toBe(0);
      expect(reopened.report).toMatchObject([{ value: [{ id: drawings[0]?.id, page: 1, calibrated: true }] }]);
    }
    const revised = place.replace('"1".repeat(64)', '"2".repeat(64)');
    const changed = await runScriptThroughCoreTools(placed.model, revised, { repoRoot: REPO_ROOT, apply: false });
    expect(changed.preview).toMatchObject({ status: "stopped", nothing_changed: true });
    expect(changed.preview?.message).toContain("Review the changed page");
    expect(changed.preview?.apply_with).toBeUndefined();
  }, 120_000);

  it("does not reuse a vertical PDF section as a floor plan on its original level", async () => {
    const section = withUpgradePolicy(() => true, () => executeCommand(starterModel("section"), {
      type: "place_underlay", underlayId: "section-page", levelId: "level-1",
      source: { format: "pdf", provider: "example.synthetic", ref: "a101", page: 1, name: "Section", sourceDigest: "sha256:" + "1".repeat(64) },
      placement: {
        kind: "plane", origin: { x: 0, y: 0, z: 0 },
        uAxis: { x: 1, y: 0, z: 0 }, vAxis: { x: 0, y: 0, z: 1 },
      },
    }));
    if (!section.ok) throw new Error(section.error.message);
    const recipe = referenceTopic("Imports")!.example;
    const plan = await runExample(recipe, { repoRoot: REPO_ROOT, start: section.model });
    expect(ofKind(plan.model, "drawing_underlay")).toHaveLength(2);
    const reopened = await runExample(recipe, { repoRoot: REPO_ROOT, start: plan.model });
    expect(reopened.steps).toBe(0);
    expect(reopened.report).toMatchObject([{ value: [{ hostLevelId: "level-1", calibrated: true }] }]);
  }, 120_000);

  it.each([
    ["attach a floor plan PDF", "Imports"],
    ["calibrate a PDF plan", "Imports"],
    ["scale a scanned plan", "Imports"],
    ["trace an existing floor plan", "Imports"],
    ["list linked drawings", "documents.underlays"],
    ["walls off the linked drawing", "drawing-offsets"],
    ["show existing underlays", "documents.underlays"],
    ["which PDF pages are linked", "documents.underlays"],
  ])("finds %s in the first three results", (query, expected) => {
    expect(searchReference(query, 3).map(hit => hit.name)).toContain(expected);
  });

  it("drawing-offsets with showcase reports the same C2S offset as A-103 without editing", async () => {
    const start = freshShowcase();
    const result = await runScriptThroughCoreTools(start, KIT_EXAMPLE_SOURCES["drawing-offsets"]!, {
      repoRoot: REPO_ROOT, apply: false, acceptReports: true, values: { showcase: true },
    });
    expect(result.preview?.status).toBe("reported");
    expect(result.model.revision).toBe(start.revision);
    const rows = (result.preview?.report as { label: string; value: unknown }[] | undefined)?.find(row => row.label === "Shifted walls and columns, first 100")?.value;
    expect(rows).toEqual(expect.arrayContaining([expect.objectContaining({
      message: expect.stringContaining('17.642" off A-101_Arch_Floor_Plan.dwg (A-GRID)'),
    })]));
    // A moved view can change its linked section without touching the A-101 plan.
    const section = evaluateClashReport(start, { scope: "touched", types: ["drawings"] }, ["view-sec-ew"]);
    expect(section.total).toBeGreaterThan(0);
    expect(section.findings?.every(f => f.elementIds.includes("cad-arch-sec-ew"))).toBe(true);
  }, 120_000);

  it("civil-swept-terrain replays preset and custom grades plus four clearance cases without an edit", async () => {
    const result = await runExample(KIT_EXAMPLE_SOURCES["civil-swept-terrain"] ?? "", {
      repoRoot: REPO_ROOT, start: freshShowcase(),
    });
    expect(result.steps).toBe(0);
    expect(result.report).toMatchObject([
      { label: "fl-c107-a", value: { status: "PASS", peakGradePct: 6, firstConflictMm: null } },
      { label: "fl-c107-b", value: { status: "CONFLICT", peakGradePct: 12, firstConflictMm: 8100 } },
      ...["cross_slope_exceeded", "high_centred", "front_overhang_strike", "rear_overhang_strike"].map((kind, i) => ({
        label: "fl-c108-" + ["cross", "crest", "front", "rear"][i],
        value: { status: "CONFLICT", firstConflictMm: 0, findings: [expect.stringContaining(kind)] },
      })),
      { label: "C-107 route B · custom yard truck", value: {
        vehicleId: "yard-18", vehicleSource: "custom", surfaceId: "gs-c107-ramp", maxGradePct: 10,
        status: "CONFLICT", peakGradePct: expect.closeTo(12, 6), firstConflictMm: 7800,
      } },
    ]);
  }, 120_000);

  it("hosted-finish draws the approved patch and the upper slab on the G-915 section", async () => {
    const { model } = await run("hosted-finish");
    const source = KIT_EXAMPLE_SOURCES["hosted-finish"] ?? "";
    const review = await runScriptThroughCoreTools(model, source, {
      repoRoot: REPO_ROOT, apply: false, acceptReports: true, values: { prepare: false },
    });
    const report = review.preview?.report as { value: { status: string; receipt: { digest: string } } }[];
    expect(report[0]?.value.status).toBe("reviewed");
    const confirmed = await runScriptThroughCoreTools(model, source, {
      repoRoot: REPO_ROOT, apply: true, values: { prepare: false, confirm: report[0]!.value.receipt.digest },
    });
    expect(confirmed.ok).toBe(true);
    const { scene, frame } = buildViewScene(confirmed.model, "o38-cut");
    const cuts = scene.primitives.flatMap((p) => p.kind === "line" && p.a.y === p.b.y ? [[
      Math.round((p.b.x - p.a.x) * frame.scale), Math.round(frame.modelCenter.y + (frame.center.y - p.a.y) * frame.scale),
    ]] : []);
    expect(cuts).toContainEqual([3000, 38800]);
    expect(cuts).toContainEqual([10000, 39750]);

    // The ceiling height on the lower plan must clear both the room label and the section marker.
    const sheet = buildSheetSceneFor(confirmed.model, "o38-sheet", { projectName: "Hosted finish" });
    const height = sheet.primitives.find((p) => p.kind === "text" && p.text.startsWith("CLOUD "));
    if (height?.kind !== "text") throw new Error("Missing the G-915 finish height");
    const room = sheet.primitives.find((p) => p.kind === "text" && p.text === "F-38");
    if (room?.kind !== "text") throw new Error("Missing the G-915 room number");
    expect(Math.abs(room.at.y - height.at.y)).toBeGreaterThan(room.size + height.size);
    expect(sheet.primitives.filter((p) => p.kind === "line" && p.a.y === p.b.y &&
      Math.abs(p.a.y - height.at.y) < height.size && Math.min(p.a.x, p.b.x) <= height.at.x &&
      Math.max(p.a.x, p.b.x) >= height.at.x)).toEqual([]);
  }, 120_000);

  it("insulation-fit measures the same Showcase gap against two expectations without an edit", async () => {
    const result = await runExample(KIT_EXAMPLE_SOURCES["insulation-fit"] ?? "", {
      repoRoot: REPO_ROOT, start: freshShowcase(),
    });
    expect(result.steps).toBe(0);
    expect(result.report).toMatchObject([
      { value: { insulationId: "roof-dh-flat", counterpartId: "deck-dh-roof", status: "clear", penetrationMm: 0 } },
      { value: { liningId: "deck-dh-roof", status: "fit", expectedGapMm: 0, minGapMm: 0, maxGapMm: 0 } },
      { value: { liningId: "deck-dh-roof", status: "mismatch", expectedGapMm: 102, minGapMm: 0, maxGapMm: 0 } },
      { value: { insulationId: "roof-east-flat", counterpartId: "deck-roof-east", status: "clear", penetrationMm: 0 } },
    ]);
  }, 120_000);

  it("which-elements-changed isolates the VAV box and keeps both added parts", async () => {
    const result = await run("which-elements-changed");
    const [before, now, groups] = result.report ?? [];
    expect(before?.value).toEqual({ avgFc: expect.any(Number), minFc: expect.any(Number) });
    expect(now?.value).not.toEqual(before?.value);
    expect(groups?.value).toEqual([
      { group: "mechanical", value: before?.value, changes: true, restores: true },
      { group: "devices", value: now?.value, changes: false, restores: false },
    ]);
    expect(ofKind(result.model, "part")).toHaveLength(3);
  }, 120_000);

  it("sheet-values reads G-025 and reports the carried margin separately", async () => {
    const result = await runExample(KIT_EXAMPLE_SOURCES["sheet-values"] ?? "", {
      repoRoot: REPO_ROOT, start: freshShowcase(),
    });
    expect(result.steps).toBe(0);
    expect(result.report).toEqual([{ label: "Sheet values", value: {
      sheet: "G-025", name: "COVER AND DRAWING INDEX", marginMm: 28, source: "ASSUMED draft margin",
    } }]);
  }, 120_000);

  it("verify-saved-edit adds its draft note to G-025 clear of every note already printed there", async () => {
    const { model: m } = await runExample(KIT_EXAMPLE_SOURCES["verify-saved-edit"] ?? "", { repoRoot: REPO_ROOT, start: freshShowcase() });
    const boxes = (buildSheetSceneFor(m, "sheet-g025-title", { projectName: "Showcase" }).textBlocks ?? [])
      .map((b) => ({ id: b.itemId, top: b.origin.y, bottom: b.origin.y + b.layout.height }))
      .sort((a, b) => a.top - b.top);
    expect(boxes.map((b) => b.id)).toEqual(expect.arrayContaining([
      "note-g025-title", "note-g025-sprinklered", "note-g025-which-changed", "note-g025-script-reads", "note-saved-edit-exercise", "note-g025-sheet-values", "note-g025-ai-check",
    ]));
    // The notes share one column, so each must end at least 4 mm above the next one's top.
    const tight = boxes.slice(1).flatMap((b, i) => (b.top - boxes[i]!.bottom < 4 ? [{ above: boxes[i], below: b }] : []));
    expect(tight).toEqual([]);
    // Check both rules of the actual frame, which must itself fit inside the drawing area.
    const sheet = m.elements["sheet-g025-title"];
    const frame = m.elements["g025-frame"];
    if (sheet?.kind !== "sheet" || frame?.kind !== "drawing_item" || frame.shape !== "rect" || frame.ownerId !== sheet.id) {
      throw new Error("Missing G-025 or its drawing frame");
    }
    const { min, max } = sheetDrawingArea(sheet);
    for (const point of frame.points) {
      expect(point.x).toBeGreaterThanOrEqual(min.x);
      expect(point.y).toBeGreaterThanOrEqual(min.y);
      expect(point.x).toBeLessThanOrEqual(max.x);
      expect(point.y).toBeLessThanOrEqual(max.y);
    }
    const ys = frame.points.map((point) => point.y);
    expect(boxes[0]!.top).toBeGreaterThanOrEqual(Math.min(...ys) + 4);
    expect(boxes.at(-1)!.bottom).toBeLessThanOrEqual(Math.max(...ys) - 4);
  }, 120_000);

  it("verify-saved-edit prints all 60 numbers on G-025 when the saved answer lists only 50 ids", async () => {
    const run = await runScriptThroughCoreTools(freshShowcase(), KIT_EXAMPLE_SOURCES["verify-saved-edit"] ?? "", {
      repoRoot: REPO_ROOT, apply: true, values: { largeEdit: true },
    });
    expect(run.ok).toBe(true);
    expect(run.applied?.changedIdCount).toBeGreaterThanOrEqual(60);
    expect(run.applied?.changedIds).toHaveLength(50);
    const blocks = buildSheetSceneFor(run.model, "sheet-g025-title", { projectName: "Showcase" }).textBlocks ?? [];
    const notes = blocks.filter(b => b.itemId.startsWith("note-saved-edit-exercise-")).sort((a, b) => a.origin.x - b.origin.x);
    expect(notes).toHaveLength(60);
    for (const [i, note] of notes.entries()) {
      expect(note.layout.lines).toHaveLength(1);
      const line = note.layout.lines[0]!;
      expect(line.pieces.map(p => p.text).join("")).toBe(String(i + 1).padStart(2, "0"));
      expect(note.origin.x + line.right).toBeLessThan(notes[i + 1]?.origin.x ?? 336);
      expect(note.origin.y + note.layout.height).toBeLessThan(201);
    }
  }, 120_000);

  it("plan-picks creates its own crossing without replacing the Showcase review plan", async () => {
    const result = await runExample(KIT_EXAMPLE_SOURCES["plan-picks"] ?? "", {
      repoRoot: REPO_ROOT, start: freshShowcase(),
    });
    expect(result.model.elements["view-overlap-picks"]).toMatchObject({ name: "Overlapping pick review" });
    expect(result.model.elements["overlap-plan"]).toMatchObject({ name: "Crossing walls example" });
    expect(result.report).toContainEqual({
      label: "Overlapping picks",
      value: expect.arrayContaining([{ id: "overlap-horizontal-1", kind: "wall" }, { id: "overlap-vertical-1", kind: "wall" }]),
    });
  }, 120_000);

  it.each([
    { name: "civil-site-constraints", why: "site constraints" },
    { name: "thermal-design-day-receipt", why: "thermal inputs" },
  ])("$name explains its synthetic site edits on a strict starter model", async ({ name, why }) => {
    const start = starterModel("strict-" + name);
    const strict = { ...start, settings: { ...start.settings, strictProvenance: true } };
    const result = await runScriptThroughCoreTools(strict, KIT_EXAMPLE_SOURCES[name] ?? "", { repoRoot: REPO_ROOT, apply: true });
    expect(result.preview).toMatchObject({ status: "previewed" });
    expect(result.applied).toMatchObject({ status: "saved" });
    expect(result.model.settings.strictProvenance).toBe(true);
    expect(ofKind(result.model, "determination")).toMatchObject([
      { determination: { publicNote: expect.stringContaining(why) } },
    ]);
  }, 120_000);

  it("opening-effective-sill reads the six existing Showcase openings without duplicating either wall", async () => {
    const model = freshShowcase();
    const read = await runScriptThroughCoreTools(model, KIT_EXAMPLE_SOURCES["opening-effective-sill"]!, {
      repoRoot: REPO_ROOT, apply: false, acceptReports: true,
    });
    expect(read.checked.findings).toEqual([]);
    expect(read.applied).toBeNull();
    expect(read.preview).not.toHaveProperty("apply_with");
    expect(read.preview).toMatchObject({ status: "reported", report: [
      { label: "W-SILL-A", value: { bottom: 900 } },
      { label: "W-SILL-B", value: { bottom: 1100 } },
      { label: "W-SILL-C", value: { bottom: 1500, top: 2500 } },
      { label: "D-HOLE-A", value: { width: 930, from: 1035, to: 1965, top: 2100 } },
      { label: "D-HOLE-B", value: { width: 930, from: 3227.5, to: 4272.5, top: 2190 } },
      { label: "D-HOLE-C", value: { width: 930, from: 5515, to: 6645, top: 2100 } },
    ] });
    expect(read.model).toEqual(model);
  }, 120_000);

  it("type-edit-touches-instances checks both placed frames of the edited type, and the save's verification counts the clash both ways", async () => {
    const source = KIT_EXAMPLE_SOURCES["type-edit-touches-instances"]!;
    const clashes = { scope: "touched", types: ["hard"], detail: "compact" };
    const pair = ["g911-cornice", "g911-pergola-1"];
    const sorted = (ids: readonly string[]) => [...ids].sort();
    const lowered = await runScriptThroughCoreTools(freshShowcase("type-edit-reach"), source, { repoRoot: REPO_ROOT, apply: true, clashes });
    expect(lowered.preview).toMatchObject({ status: "previewed", clashes: { scope: "touched", total: 1, by_rule: { "clash-hard": 1 } } });
    expect(lowered.preview?.report).toContainEqual({ label: "G-911 | touched-scope clashes", value: [pair] });
    const shown = (lowered.preview?.clashes as ClashReport).findings ?? [];
    expect(shown.map((f) => sorted("elements" in f ? f.elements : f.elementIds))).toEqual([pair]);
    expect(lowered.applied).toMatchObject({ status: "saved", verification: { verdict: "verified with new findings", findings: { resolved: 0 } } });
    const introduced = (lowered.applied?.verification as { findings: { introduced: { rule: string; element_ids: string[] }[] } }).findings.introduced;
    expect(introduced.map((f) => [f.rule, sorted(f.element_ids)])).toEqual([["clash-hard", pair]]);

    const raised = await runScriptThroughCoreTools(lowered.model, source, { repoRoot: REPO_ROOT, apply: true, clashes, values: { lower_mm: -300 } });
    expect(raised.preview).toMatchObject({ status: "previewed", clashes: { total: 0 } });
    expect(raised.applied).toMatchObject({ status: "saved", verification: { verdict: "verified", findings: { introduced: [], resolved: 1 } } });
  }, 180_000);

  it("footing-clash previews strict Showcase trials separately from existing clashes", async () => {
    const model = freshShowcase("strict-footing");
    const strict = { ...model, settings: { ...model.settings, strictProvenance: true } };
    const result = await runScriptThroughCoreTools(strict, KIT_EXAMPLE_SOURCES["footing-clash"]!, {
      repoRoot: REPO_ROOT, apply: false,
    });
    expect(result.preview).toMatchObject({ status: "previewed", self_clashes: { total: 1 } });
    expect(result.preview?.report).toContainEqual({
      label: "S-101 F2B | trial pipe clashes", value: [expect.arrayContaining(["ftg-2b", "test-inside-s1"])],
    });
    expect(result.preview?.report).toContainEqual({
      label: "S-101 F2B | existing clashes", value: expect.arrayContaining([expect.arrayContaining(["ftg-2b", "san-ks1-s3"])]),
    });
    expect(result.applied).toBeNull();
    expect(result.model).toEqual(strict);
  }, 120_000);

  it("concrete-foundation-design reads F2B in canonical units even when schedules show metric values", async () => {
    const model = freshShowcase("metric-footing");
    // S-101 excludes S-505's separate demonstration by default. Include it
    // in this fixture to exercise the three known cases with no column reaction.
    const view = model.elements["view-sched-footings"];
    if (view?.kind !== "view" || !view.props?.scheduleV2) throw new Error("Missing footing schedule");
    const schedule = view.props.scheduleV2;
    const group = "group-s505-footings";
    const excluded = schedule.filters.find((f) => f.path === "group_id" && f.op === "not_in");
    if (excluded?.op !== "not_in") throw new Error("Missing footing study exclusions");
    const remaining = excluded.value.filter((id) => id !== group);
    expect(remaining).toHaveLength(excluded.value.length - 1);
    expect(remaining).toContain("group-s601-precast-bay");
    const filters = schedule.filters.map((f) => f === excluded ? { ...excluded, value: remaining } : f);
    const metric: ModelState = {
      ...model, settings: { ...model.settings, unitSystem: "metric" },
      elements: {
        ...model.elements,
        [view.id]: { ...view, props: { ...view.props, scheduleV2: { ...schedule, filters } } },
      },
    };
    const result = await runScriptThroughCoreTools(metric, KIT_EXAMPLE_SOURCES["concrete-foundation-design"] ?? "", {
      repoRoot: REPO_ROOT, apply: false, acceptReports: true, values: { showcase: true },
    });
    expect(result.preview).toMatchObject({
      status: "reported",
      report: [{ value: {
        status: expect.stringMatching(/^PRELIMINARY: not a verified design/),
        mark: "F2B",
        largestDemandOverCapacity: 0.842,
        footingsWithoutReactions: expect.arrayContaining(["FB-P1", "FB-S1", "FB-T1"]),
        values: { bearing_pressure: "661 psf", pu: "22.8 kip" },
        notices: expect.arrayContaining([expect.stringContaining("licensed engineer"), expect.stringContaining("Not checked")]),
      } }],
    });
  }, 120_000);

  it("play-4d-schedule follows both C-103 stage links without saving", async () => {
    const result = await runExample(KIT_EXAMPLE_SOURCES["play-4d-schedule"] ?? "", {
      repoRoot: REPO_ROOT, start: freshShowcase(),
    });
    expect(result.steps).toBe(0);
    expect(result.report?.map((row) => row.value)).toEqual([
      expect.objectContaining({ phase: "phase-esc-1", active: expect.arrayContaining(["esc-lod-1"]) }),
      expect.objectContaining({ phase: "phase-esc-2", active: expect.arrayContaining(["esc-ps-1"]) }),
    ]);
  }, 120_000);

  it("wood-header-check draws the shallowest header within its limits and places its live calculation", async () => {
    const result = await run("wood-header-check");
    // By hand, M = 500 x 6² / 8 = 2,250 lb-ft: 5.5 and 7.25 in. fail in bending, 9.25 in. is at 0.738 (fb 631, CL 0.855).
    expect(result.report).toEqual([{
      label: "H-1 wood header sizes tried",
      value: {
        tried: [
          expect.objectContaining({ depth_in: 5.5, within: false, governing: "Bending", demandOverLimit: 1.866 }),
          expect.objectContaining({ depth_in: 7.25, within: false, governing: "Bending", demandOverLimit: 1.114, over: [expect.stringContaining("H-1: Bending is over its limit")] }),
          expect.objectContaining({ depth_in: 9.25, within: true, governing: "Bending", demandOverLimit: 0.738, over: [] }),
          expect.objectContaining({ depth_in: 11.25, within: true, demandOverLimit: 0.558 }),
        ],
        notices: expect.arrayContaining([expect.stringContaining("design aid for a licensed engineer"), expect.stringContaining("Not checked")]),
      },
    }]);
    expect(ofKind(result.model, "beam")).toHaveLength(1);
    const block = Object.values(result.model.elements).find((el) => el.kind === "drawing_item" && el.block?.calc?.template === "struct.wood_beam");
    expect(block).toMatchObject({ block: { subjectId: ofKind(result.model, "beam")[0]?.id } });
  }, 120_000);

  it("wood-header-check runs on the Showcase: it says why it changed the model and its sheet number is free", async () => {
    const start = freshShowcase();
    const result = await runExample(KIT_EXAMPLE_SOURCES["wood-header-check"] ?? "", { repoRoot: REPO_ROOT, start });
    const added = Object.values(result.model.elements).filter((el) => !start.elements[el.id]);
    const header = added.find((el) => el.kind === "beam");
    expect(header?.values?.mark).toBe("H-1");
    expect(added.find((el) => el.kind === "sheet")).toMatchObject({ number: "S-CALC-H1" });
    expect(added.find((el) => el.kind === "drawing_item" && el.block?.calc?.template === "struct.wood_beam")).toMatchObject({ block: { subjectId: header?.id } });
  }, 180_000);

  it("concrete-foundation-design refuses a pile cap at F2B even with the same mark and dimensions", async () => {
    const model = freshShowcase("cap-at-f2b");
    const pad = model.elements["ftg-2b"];
    if (pad?.kind !== "component") throw new Error("Missing F2B");
    const cap = { ...model, elements: { ...model.elements, [pad.id]: { ...pad, classId: "struct.pile_cap" } } };
    const result = await runScriptThroughCoreTools(cap, KIT_EXAMPLE_SOURCES["concrete-foundation-design"] ?? "", {
      repoRoot: REPO_ROOT, apply: false, acceptReports: true, values: { showcase: true },
    });
    expect(result.preview).toMatchObject({ status: "stopped", nothing_changed: true, message: expect.stringContaining("F2B pad footing") });
  }, 120_000);

  it("feeder-schedule checks the active design before editing the shared type", async () => {
    const model = freshShowcase("feeder-schedule-design");
    const link = model.elements["fdr-hp1"];
    if (link?.kind !== "service_link") throw new Error("Missing HP-1 feeder");
    const preview = (active: string, legacy: string) => runScriptThroughCoreTools({
      ...model,
      elements: { ...model.elements, [link.id]: {
        ...link, electrical: { ...link.electrical, feederType: legacy },
        design: { ...link.design, electrical: { ...link.electrical, feederType: active } },
      } },
    }, KIT_EXAMPLE_SOURCES["feeder-schedule"] ?? "", { repoRoot: REPO_ROOT, apply: false, acceptReports: true });

    const changed = await preview("F125", "F225");
    expect(changed.preview).toMatchObject({ status: "reported" });
    expect(changed.preview?.apply_with).toBeUndefined();
    expect(changed.preview?.report).toContainEqual({ label: "Feeders using F225", value: ["fdr-lp1"] });
    const retained = await preview("f225", "F125");
    expect(retained.preview).toMatchObject({ status: "previewed" });
    expect(retained.preview?.report).toContainEqual({
      label: "Feeders using F225", value: expect.arrayContaining(["fdr-hp1", "fdr-lp1"]),
    });
  }, 120_000);

  // S-301's basis note sends a person here: the read gives the Beam Schedule's typed frame its sections and E.
  it("structural-load-path with showcase reads the Showcase frame on S-301 and changes nothing", async () => {
    const start = freshShowcase("showcase-demo");
    const run = await runScriptThroughCoreTools(start, KIT_EXAMPLE_SOURCES["structural-load-path"] ?? "", { repoRoot: REPO_ROOT, apply: false, acceptReports: true, values: { showcase: true } });
    expect(run.preview?.status).toBe("reported");
    expect(run.model.revision).toBe(start.revision);
    const report = run.preview?.report as { label: string; value: unknown }[];
    const beams = report.find((r) => r.label === "Beam reactions (kips)")?.value as { beam: string; id: string; start: number | null; maxDeflectionIn?: number }[];
    // S-501 and S-601 both use IT-1. A reaction must identify the member even when the mark repeats.
    expect(beams.filter((b) => b.beam === "IT-1").map((b) => b.id).sort()).toEqual(["pc-it-1", "s501-it1"]);
    const g2b4 = beams.find((b) => b.beam === "G2-B4");
    expect(g2b4?.start).toBeGreaterThan(0);
    expect(g2b4?.maxDeflectionIn).toBeGreaterThan(0);
    expect(beams.filter((b) => (b.maxDeflectionIn ?? 0) > 0).length).toBeGreaterThanOrEqual(12);
    const footings = report.find((r) => r.label === "Footing loads (kips)")?.value as { id: string }[];
    expect(footings.length).toBeGreaterThan(0);
    for (const footing of footings) expect(start.elements[footing.id]?.kind).toBe("component");
    // Every report fits the run's size limit, and every footing is named once: with its load, or with why it has none.
    expect(report.map((r) => r.label)).toEqual(["Beam reactions (kips)", "Footing loads (kips)", "Footings with no load to report", "Load path notes"]);
    const unloaded = report.find((r) => r.label === "Footings with no load to report")?.value as Record<string, string[]>;
    expect(unloaded["Its column carries no counted load"]).toContain("s508-ftg-1");
    expect([...footings.map((f) => f.id), ...Object.values(unloaded).flat()].sort()).toEqual(structuralLoadPath(start).footings.map((f) => f.id).sort());
    // A beam whose load was never counted gives no reaction, not zero.
    expect(beams.find((b) => b.id === "s508-beam-1")?.start).toBeNull();
  }, 120_000);

  it("service-runs distinguishes an assigned span from an unassigned feeder without claiming coverage", async () => {
    const result = await runExample(KIT_EXAMPLE_SOURCES["service-runs"] ?? "", {
      repoRoot: REPO_ROOT, start: freshShowcase(),
    });
    expect(result.steps).toBe(0);
    expect(result.model.elements["hp1-raceway-s1"]).toMatchObject({ kind: "run_segment", size: { shape: "conduit", conduitType: "emt", tradeSizeMm: 63.5 } });
    expect(result.report).toEqual([{ label: "Assigned spans only", value: { hp1: ["hp1-raceway-s1"], transformer: [] } }]);
  }, 120_000);

  it("slab-net-area totals floor area net of the stairwell and the shaft cut later", async () => {
    const result = await run("slab-net-area");
    expect(result.report).toMatchObject([{ label: "Floor area less holes", value: { grossSf: 3000, holesSf: 224, netSf: 2776 } }]);
    const slabs = ofKind(result.model, "slab");
    expect(slabs.map((s) => field<{ holes?: unknown[] }>(s, "placement")?.holes?.length ?? 0).sort()).toEqual([0, 2]);
  }, 120_000);

  it("slab-edge-thickening turns down convex, reflex and tapered edges and measures the slab and its edges once", async () => {
    const result = await run("slab-edge-thickening");
    // Worked by hand: ts1 is 54 SF x 2 ft (mitred at both ends); ts2 is (24 + 14) x 10 in. + a triangle at its free end, x 20 in.; ts3 tapers 12 to 6 in.
    // over 29.5 / 22.22 / 14.88 SF (underside, middle, bottom) x 2 ft by the prismatoid rule.
    expect(result.report).toMatchObject([{ label: "Turned-down edges", value: {
      slabCf: 432,
      edgesCf: 205.77,
      totalCf: 637.77,
      edges: [
        { id: "ts1", profile: "rectangular", state: "bound", drawnEdges: [0, 1], cf: 108 },
        { id: "ts2", profile: "rectangular", state: "bound", drawnEdges: [2, 3], cf: 53.36 },
        { id: "ts3", profile: "tapered", state: "bound", drawnEdges: [5], cf: 44.42 },
      ],
    } }]);
    const slab = ofKind(result.model, "slab")[0]!;
    expect(slab).toMatchObject({ thickness: 152.4, edgeThickenings: [{ id: "ts1" }, { id: "ts2" }, { id: "ts3" }] });
    // The takeoff reads the same concrete: the slab's own plus the edges, with the edges' alone beside it.
    const q = measureElement(result.model.elements, slab)!.values;
    expect(q["qto.volume"]! - q["qto.volume_edge_thickening"]!).toBeCloseTo(432 * 0.0283168466, 4);
    expect(q["qto.volume"]).toBeCloseTo(637.77 * 0.0283168466, 2);
  }, 120_000);

  it("closed-railing-deck runs one closed railing round the deck and one round its light well", async () => {
    const result = await run("closed-railing-deck");
    expect(result.report).toMatchObject([{ label: "Deck railings", value: {
      fence: { corners: 4, closed: true, lengthFt: 92 }, guard: { corners: 4, closed: true, lengthFt: 32 }, deckNetSf: 444,
    } }]);
    expect(ofKind(result.model, "architecture.railing")).toHaveLength(2);
  }, 120_000);

  it("curved-balcony-railing runs one guard along a 49-point curve and one rail round a 40-corner basin, each sent as plan geometry", async () => {
    const result = await run("curved-balcony-railing");
    expect(result.report).toMatchObject([{ label: "Curved railings", value: {
      guard: { points: 49, closed: false, lengthFt: 31.41 }, rail: { points: 40, closed: true, lengthFt: 18.83 },
    } }]);
    const railings = ofKind(result.model, "architecture.railing");
    expect(railings).toHaveLength(2);
    // Neither path travels as text in a value (which holds at most 400 characters).
    for (const r of railings) expect(field<Record<string, unknown>>(r, "values")?.["architecture.railing_path"]).toBeUndefined();
  }, 120_000);

  it("column-cap-torus sweeps a 96-corner torus and a 128-corner astragal round a pier, each section sent whole as one long value", async () => {
    const result = await run("column-cap-torus");
    expect(result.report).toMatchObject([{ label: "Pier mouldings", value: {
      torus: { corners: 96, sectionIn: [6, 6], lengthFt: 5.33 }, astragal: { corners: 128, sectionIn: [3, 3], lengthFt: 5.33 },
    } }]);
    const sweeps = ofKind(result.model, "architecture.sweep");
    expect(sweeps.map((s) => field<unknown[]>(s, "sectionOutline")?.length).sort()).toEqual([128, 96]);
    // Neither section is kept as text: as text each is longer than the 400 characters an undeclared value holds.
    for (const s of sweeps) expect(field<Record<string, unknown>>(s, "values")?.["architecture.sweep_section"]).toBeUndefined();
  }, 120_000);

  it("hss-tube-members draws tubes hollow and reads their net volume: 828 in3 for the tube beam against 4,608 for the bar, 1,012.5 for the column", async () => {
    const result = await run("hss-tube-members");
    expect(result.report).toMatchObject([{ label: "Tube volumes", value: {
      beams: [{ mark: "S-B1", cubicInches: 4608 }, { mark: "T-B1", cubicInches: 828 }], columns: [{ mark: "T-C1", cubicInches: 1012.5 }],
    } }]);
    const marked = (kind: string) => ofKind(result.model, kind);
    const holes = marked("beam").map((e) => field<unknown[]>(e, "sectionHole")?.length ?? 0).sort();
    expect(holes).toEqual([0, 4]);
    expect(marked("column").map((e) => field<unknown[]>(e, "sectionHole")?.length)).toEqual([4]);
  }, 120_000);

  it("indirect-waste-review distinguishes listed, missing and supplied outlet diameters", async () => {
    const result = await run("indirect-waste-review");
    expect(result.report).toMatchObject([
      { label: "Centred", value: { status: "measured", diameterSource: "catalog" } },
      { label: "Misses FS-2", value: { status: "review", reasons: ["outside_opening"] } },
      { label: "No receptor", value: { status: "unverified" } },
      { label: "Condensate", value: { status: "unverified", gap: { kind: "length", value: expect.closeTo(0.1524, 8) } } },
      { label: "Condensate with measured OD", value: {
        status: "measured", diameterSource: "supplied",
        outsideDiameter: { kind: "length", value: expect.closeTo(0.0334, 8) },
        edgeMargin: { kind: "length", value: expect.closeTo(0.1103, 8) },
        gap: { kind: "length", value: expect.closeTo(0.1524, 8) },
      } },
    ]);
  }, 120_000);

  it("zone-air-balance reads the RTU-1 Level 1 zone on M-301 without saving", async () => {
    const result = await runExample(KIT_EXAMPLE_SOURCES["zone-air-balance"] ?? "", {
      repoRoot: REPO_ROOT, start: freshShowcase(),
    });
    expect(result.steps).toBe(0);
    expect(result.report).toMatchObject([{ label: "Zone air balance", value: {
      ok: true, run: { detail: { zones: [{ zoneId: "zone-thermal-rtu1" }], building: null, heat: [] } },
    } }]);
  }, 120_000);

  it("load-calculation-report puts the same numbers on its sheet as in its report, with what to confirm", async () => {
    const result = await runExample(KIT_EXAMPLE_SOURCES["load-calculation-report"] ?? "", { repoRoot: REPO_ROOT, start: freshShowcase() });
    const value = (label: string) => (result.report as readonly { label: string; value: unknown }[]).find((r) => r.label === label)?.value;
    const building = value("Building") as { rooms: number; heatingBtuh: number };
    const units = value("Units at their own peak hour") as { unit: string; note: string }[];
    expect(units.map((u) => u.unit)).toContain("RTU-1");
    for (const unit of units) expect(unit.note).not.toBe("");
    expect((value("Confirm before use") as unknown[]).length).toBeGreaterThan(0);
    const blocks = Object.values(result.model.elements).flatMap((e) => (e.kind === "drawing_item" && e.block?.table?.kind === "mech.load_report_table" && !e.id.startsWith("blk-m310") ? [e.block.table] : []));
    expect(blocks.map((t) => t.section).sort()).toEqual(["assumptions", "rooms", "summary"]);
    const summary = renderLoadReportTable(result.model, { section: "summary" }).text;
    expect(summary).toContain(`Rooms | ${building.rooms} |`);
    expect(summary).toContain(`Heating | ${building.heatingBtuh.toLocaleString("en-US")} | Btu/h`);
  }, 120_000);

  it("plenum-return-coil-load gives a unit its coil load once the return is open to the plenum", async () => {
    const result = await runExample(KIT_EXAMPLE_SOURCES["plenum-return-coil-load"] ?? "", { repoRoot: REPO_ROOT, start: freshShowcase() });
    const [placed, open] = result.report as readonly { label: string; value: Record<string, unknown> }[];
    expect(placed?.value).toEqual({ stillNeeded: "Connect the return duct, or mark the return port as open if it takes air from the rooms or the ceiling plenum." });
    const { roomsBtuh, outdoorAirBtuh, fanHeatBtuh, coilLoadBtuh } = open?.value as Record<string, number>;
    expect(open?.value).toMatchObject({ returnAirCfm: 1600, reliefAirCfm: 0, recirculatedCfm: 1600, openReturn: true });
    const [, , direct, mixed] = result.report as readonly { value: Record<string, number> }[];
    expect(direct?.value.inletC).toBe(24);
    expect(mixed?.value.inletC).toBeLessThan(24);
    expect(direct?.value.residualW).toBeLessThan(direct!.value.roomW!);
    expect(mixed?.value.residualW).toBe(mixed?.value.roomW);
    expect(direct?.value.netW).toBeCloseTo(mixed!.value.netW!, 5);
    // Sheet M-311 prints this room and unit. By hand: 2,400 ft² at 5 per 1,000 ft² is 12 people. A person gives off 120 W,
    // not the earlier 73 + 59 = 132 W, so 144 W = 491 Btu/h less than the earlier 56,957.
    expect(Math.abs((coilLoadBtuh ?? 0) - 56_466)).toBeLessThanOrEqual(5);
    expect(Math.min(roomsBtuh ?? 0, outdoorAirBtuh ?? 0, fanHeatBtuh ?? 0)).toBeGreaterThan(0);
    expect(Math.abs((coilLoadBtuh ?? 0) - (roomsBtuh ?? 0) - (outdoorAirBtuh ?? 0) - (fanHeatBtuh ?? 0))).toBeLessThanOrEqual(2);
  }, 120_000);

  it("unit-components-once gives one air handler its coil load and its drawing set from one component list", async () => {
    const result = await runExample(KIT_EXAMPLE_SOURCES["unit-components-once"] ?? "", { repoRoot: REPO_ROOT, start: freshShowcase() });
    const [load, set, open] = result.report as readonly { label: string; value: unknown }[];
    expect(load?.value).toMatchObject({ supplyCfm: 2000, outdoorAirCfm: 400, returnAirCfm: 1700, reliefAirCfm: 100, recirculatedCfm: 1600 });
    // The room, airflow and mixed air of sheet M-311, so the same coil load as plenum-return-coil-load, worked there. Relief leaves before the air mixes.
    expect(Math.abs((load?.value as { coilLoadBtuh: number }).coilLoadBtuh - 56_466)).toBeLessThanOrEqual(5);
    expect((set?.value as { number: string }[]).map((s) => s.number)).toEqual(["BA-301", "BA-302", "BA-303", "BA-304", "BA-305"]);
    expect(open?.value).toEqual(expect.arrayContaining(["Connect exactly one DDC to the unit controls port."]));
  }, 120_000);

  it("room-airflow sizes the M-301 rooms from their own loads at two supply air temperatures without saving", async () => {
    const start = freshShowcase();
    const result = await runExample(KIT_EXAMPLE_SOURCES["room-airflow"] ?? "", { repoRoot: REPO_ROOT, start });
    const [rooms, system, unit] = result.report as readonly { label: string; value: unknown }[];
    const rows = rooms?.value as { room: string; sensibleWithRawOutdoorAirBtuh: number; roomSensibleBtuh: number; outdoorAirCfm: number; setBy: string; cfmAssumed: number; cfmSelected: number }[];
    expect(rows).toHaveLength(7);
    const conference = rows.find((r) => r.room === "201 CONFERENCE");
    if (!conference) throw new Error("no 201 Conference");
    expect(conference.setBy).toBe("cooling");
    // The room load excludes the raw outdoor air allowance, and 60 °F supply air needs a third more air than 55 °F.
    expect(conference.roomSensibleBtuh).toBeLessThan(conference.sensibleWithRawOutdoorAirBtuh);
    expect(conference.cfmAssumed).toBeCloseTo(conference.roomSensibleBtuh / (1.05 * 20), -1);
    expect(conference.cfmSelected / conference.cfmAssumed).toBeCloseTo(4 / 3, 1);
    // The saved loads of M-301 are the same calculation.
    const saved = Object.values(start.elements).find((e) => e.id === "lp-thermal-sp-201");
    expect(saved?.kind === "load_point" ? Math.round(saved.values.cfm ?? 0) : null).toBe(conference.cfmAssumed);
    expect(system?.label).toMatch(/one zone per ventilated room/);
    const { assumed, selected } = system?.value as Record<"assumed" | "selected", { supplyCfm: number; ev: number; outdoorAirIntakeCfm: number }>;
    expect(selected.supplyCfm).toBeGreaterThan(assumed.supplyCfm);
    expect(assumed.ev).toBeGreaterThan(0.5);
    // The return connector alone does not establish an outdoor air path through the coil.
    expect(unit?.label).toBe("RTU-1 equipment check incomplete");
    expect(unit?.value).toMatchObject({ reason: expect.stringMatching(/outdoor air/i), roomPeak: { conditionId: expect.any(String), hour: expect.any(Number) } });
    const peak = (unit?.value as { roomPeak: { totalBtuh: number; sensibleBtuh: number; latentBtuh: number } }).roomPeak;
    expect(peak.totalBtuh).toBeGreaterThan(0);
    expect(peak.totalBtuh).toBeCloseTo(peak.sensibleBtuh + peak.latentBtuh, -1);
    expect(unit?.value).not.toHaveProperty("ratedBtuh");
    expect(unit?.value).not.toHaveProperty("totalBtuh");
    expect(result.model.elements).toEqual(start.elements);
  }, 120_000);

  it("school-ventilation draws the M-306 school rooms clear of the Showcase and brings the art room within its recirculation limit", async () => {
    const result = await runExample(KIT_EXAMPLE_SOURCES["school-ventilation"] ?? "", {
      repoRoot: REPO_ROOT, start: freshShowcase(),
    });
    const [uses, asDrawn, raised, balance] = result.report as readonly { label: string; value: unknown }[];
    expect(uses).toMatchObject({ label: "Education space uses" });
    expect(uses?.value).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "classroom_5_8", peoplePer1000Ft2: 25, outdoorAirCfmPerPerson: 10, outdoorAirCfmPerFt2: 0.12, exhaustCfmPerFt2: null, recirculationLimit: null }),
      expect.objectContaining({ id: "art_classroom", peoplePer1000Ft2: 20, outdoorAirCfmPerFt2: 0.18, exhaustCfmPerFt2: 0.7, recirculationLimit: 0.1, cite: "IMC 2021 Table 403.3.1.1 (Education: Art classroom) (not verified)" }),
      expect.objectContaining({ id: "science_laboratory", exhaustCfmPerFt2: 1, recirculationLimit: 0.1 }),
    ]));
    expect(asDrawn).toMatchObject({ label: "Recirculation as drawn", value: { status: "over", groups: [{ suppliedCfm: 1500, exhaustCfm: 700, returnedCfm: 800, within: false }] } });
    expect((asDrawn?.value as { warnings: string[] }).warnings.join(" ")).toContain("up to 10.8% of its supply air can be air recirculated from S102 ART ROOM; the limit is 10%");
    expect(raised).toMatchObject({ label: "Recirculation with the fan raised", value: { status: "within", groups: [{ exhaustCfm: 900, returnedCfm: 600, within: true }], warnings: [] } });
    expect(balance).toMatchObject({ label: "Art room air balance", value: { zones: [{ zoneId: "zone-m306-art" }] } });
    expect(result.model.elements["m306-ef-s1"]).toMatchObject({ values: { exhaust_cfm: 900 } });
    expect(result.model.elements["sp-m306-art"]).toMatchObject({ kind: "space", number: "S102", use: { useId: "art_classroom" } });
    expect(result.model.elements["sp-m306-gym"]).toMatchObject({ kind: "space", number: "S103", use: { useId: "gym_play_area" } });
    // Beside the campus, not on it: every point of the art room lies far east of the Showcase.
    const art = result.model.elements["sp-m306-art"] as unknown as { bounds: { outline: readonly { x: number; y: number }[] } };
    expect(Math.min(...art.bounds.outline.map((p) => p.x))).toBeGreaterThan(500_000);
  }, 120_000);

  it("library-use-loads matches a code table's uses by row name and links the one nothing matched", async () => {
    const result = await runExample(KIT_EXAMPLE_SOURCES["library-use-loads"] ?? "", { repoRoot: REPO_ROOT, start: freshShowcase() });
    const [before, after] = result.report as readonly { label: string; value: unknown }[];
    const matched = [
      { room: "U101", follows: "Gym, stadium and arena play areas (name)", wattsPerPerson: 369 },
      { room: "U102", follows: "Office space (name)", lightsFrom: "space_use", equipmentFrom: "space_use" },
    ];
    expect(before?.value).toMatchObject([...matched, { room: "U103", follows: null, problem: `The use "Seminar room" doesn't match a built-in use.`, lightsFrom: "ashrae_default" }]);
    expect(after?.value).toMatchObject([...matched, { room: "U103", follows: "Classrooms (age 9 and over) (link)", problem: null, lightsWPerFt2: 0.71, equipmentWPerFt2: 0.6, lightsFrom: "space_use" }]);
    // Run again on the result, it finds the linked rooms and draws nothing.
    const again = await runExample(KIT_EXAMPLE_SOURCES["library-use-loads"] ?? "", { repoRoot: REPO_ROOT, start: result.model });
    expect(Object.values(again.model.elements).filter((el) => el.kind === "space")).toHaveLength(Object.values(result.model.elements).filter((el) => el.kind === "space").length);
    expect((again.report as readonly { value: unknown }[])[1]?.value).toMatchObject([...matched, { room: "U103", follows: "Classrooms (age 9 and over) (link)" }]);
  }, 120_000);

  it("check-door-travel finds the Showcase stop without saving", async () => {
    const result = await runExample(KIT_EXAMPLE_SOURCES["check-door-travel"] ?? "", {
      repoRoot: REPO_ROOT, start: freshShowcase(),
    });
    expect(result.steps).toBe(0);
    expect(result.report).toMatchObject([{ label: "HD-1 swing", value: {
      kind: "contact-bracket", obstacleId: "showcase-hinge-stop",
    } }]);
  }, 120_000);

  it("inspect-decision records four Showcase clash decisions across three edits", async () => {
    const result = await runExample(KIT_EXAMPLE_SOURCES["inspect-decision"] ?? "", {
      repoRoot: REPO_ROOT, start: freshShowcase(),
    });
    expect(result.model.elements["review-bollard"]).toMatchObject({ position: { x: 181350 } });
    expect(result.model.elements["review-guide"]).toMatchObject({ position: { x: 178380 } });
    expect(result.model.elements["review-duct"]).toMatchObject({ offsetMm: 3490 });
    expect(result.report).toMatchObject([{ label: "Receiving Hall", value: {
      decisions: [
        { sequence: 0, subjectId: "review-load", obstacleId: "review-bollard", verdict: "blocked" },
        { sequence: 1, subjectId: "review-load", obstacleId: "review-guide", verdict: "blocked" },
        { sequence: 2, subjectId: "review-load", obstacleId: "review-duct", verdict: "blocked" },
        { sequence: 3, subjectId: "review-load", obstacleId: "review-duct", verdict: "clear" },
      ],
      paths: Array.from({ length: 4 }, () => expect.objectContaining({ fps: 30, loop: false, keyframes: expect.any(Array) })),
      remaining: 0,
    } }]);
  }, 120_000);

  it("draco-coffee-table finds the compressed Showcase asset without editing the model", async () => {
    const result = await runExample(KIT_EXAMPLE_SOURCES["draco-coffee-table"] ?? "", {
      repoRoot: REPO_ROOT, start: freshShowcase(),
    });
    expect(result.steps).toBe(0);
    const table = result.model.elements["showcase:coffee-table-marble@1"];
    if (table?.kind !== "part_type" || !table.definition.visualAsset) throw new Error("Missing Showcase coffee table mesh");
    const glb = Buffer.from(table.definition.visualAsset.uri.split(",")[1] ?? "", "base64");
    const json = JSON.parse(glb.toString("utf8", 20, 20 + glb.readUInt32LE(12)));
    expect(json.extensionsRequired).toContain("KHR_draco_mesh_compression");
    expect(result.report).toEqual([{ label: "Coffee table", value: { typeId: table.id, format: "glb", solids: 4 } }]);
  });

  it("ai-summary-check compares against the saved Showcase without any provider", async () => {
    const result = await runExample(KIT_EXAMPLE_SOURCES["ai-summary-check"] ?? "", {
      repoRoot: REPO_ROOT, start: freshShowcase(),
    });
    expect(result.steps).toBe(0);
    expect(result.report).toEqual([{ label: "Check the AI summary", value: {
      levelNames: ofKind(result.model, "level").map((l) => field<string>(l, "name")).sort(),
      walls: ofKind(result.model, "wall").length,
    } }]);
  }, 120_000);

  it("undo-delete-keeps-phase inspects the untouched Showcase fixture without saving", async () => {
    const result = await runExample(KIT_EXAMPLE_SOURCES["undo-delete-keeps-phase"] ?? "", {
      repoRoot: REPO_ROOT, start: freshShowcase(),
    });
    expect(result.steps).toBe(0);
    expect(result.report).toEqual([{ label: "Undo exercise wall membership", value: expect.objectContaining({
      present: true, storedGroup: "bulk-review-target", storedPhase: "phase-esc-1",
    }) }]);
  }, 120_000);

  it("discard-branch-changes inspects the untouched Showcase fixture on Main without saving (#1335)", async () => {
    const result = await runExample(KIT_EXAMPLE_SOURCES["discard-branch-changes"] ?? "", {
      repoRoot: REPO_ROOT, start: freshShowcase(),
    });
    expect(result.steps).toBe(0);
    expect(result.report).toEqual([{ label: "Discard exercise", value: { branch: "Main", wallPresent: true, viewName: "Undo exercise wall", addedLevelPresent: false } }]);
  }, 120_000);

  it("undo-own-revision inspects the untouched Showcase fixture without saving (#1335)", async () => {
    const result = await runExample(KIT_EXAMPLE_SOURCES["undo-own-revision"] ?? "", {
      repoRoot: REPO_ROOT, start: freshShowcase(),
    });
    expect(result.steps).toBe(0);
    expect(result.report).toEqual([{ label: "Undo exercise", value: expect.objectContaining({ wallPresent: true, mine: [] }) }]);
  }, 120_000);

  it("floor-finish-coverage checks the saved pavers on Showcase A-101 without edits", async () => {
    const result = await runExample(KIT_EXAMPLE_SOURCES["floor-finish-coverage"] ?? "", {
      repoRoot: REPO_ROOT, start: freshShowcase(),
    });
    expect(result.steps).toBe(0);
    expect(result.report?.map(r => r.value)).toMatchObject([
      { status: "pass", expectedArea: { value: 3 }, regions: [] },
      { status: "fail", uncoveredArea: { kind: "area", value: 0.3 }, regions: [{ area: { value: 0.3 } }] },
      { status: "pass", coveredArea: { value: expect.closeTo(2.7, 10) }, regions: [] },
    ]);
  }, 120_000);

  it("floor-finish-guard confirms the Showcase A-101 paver strip through the core tools", async () => {
    const start = freshShowcase();
    const result = await runExample(KIT_EXAMPLE_SOURCES["floor-finish-guard"] ?? "", { repoRoot: REPO_ROOT, start });
    expect(result.steps).toBe(2); // Project record and the required Storybook note.
    expect(result.model.elements["etype:finish_coverage:PROJECT"]).toMatchObject({
      entry: { type: "floor_finish_coverage", revision: start.revision, confirmed: true, phaseId: "phase-new", finishIds: ["slab-l1-apron"] },
    });
  }, 120_000);

  it("ifc-kept reads what the imported partition on Showcase G-912 kept from its IFC file, without edits", async () => {
    const result = await runExample(KIT_EXAMPLE_SOURCES["ifc-kept"] ?? "", {
      repoRoot: REPO_ROOT, start: freshShowcase(),
    });
    expect(result.steps).toBe(0);
    const report = Object.fromEntries((result.report ?? []).map((r) => [r.label, r.value]));
    expect(report["Kept sets"]).toEqual([
      { set: "Pset_ManufacturerTypeInformation", kind: "properties", properties: ["Manufacturer", "ModelLabel"] },
      { set: "Pset_WallCommon", kind: "properties", properties: ["FireRating", "AcousticRating", "IsExternal"] },
      { set: "Pset_FieldData", kind: "properties", properties: ["Finishes", "InstallTolerance", "Finish", "TransmissionLoss", "Inspection"] },
      { set: "Qto_WallBaseQuantities", kind: "quantities", properties: ["Length", "Width", "Height", "NetSideArea", "NetVolume"] },
    ]);
    expect(report["Fire rating"]).toEqual({ kind: "single", value: "2 HR", measure: "IFCLABEL" });
    expect(report["Finishes (a list)"]).toEqual({ kind: "list", values: ["Primer", "Two coats latex"], measure: "IFCLABEL" });
    expect(report["Transmission loss (a table)"]).toMatchObject({ kind: "table", defining: [125, 500, 2000], defined: [36, 48, 56] });
    expect(report["Net side area"]).toEqual({ kind: "quantity", quantity: "area", value: 11.148, unit: "m2" });
    expect(report["Quantities still describe the wall"]).toBe(true);
  }, 120_000);

  it("ifc-mesh reads the mesh files of the objects imported as triangles on Showcase G-921, without edits", async () => {
    const result = await runExample(KIT_EXAMPLE_SOURCES["ifc-mesh"] ?? "", {
      repoRoot: REPO_ROOT, start: freshShowcase(),
    });
    expect(result.steps).toBe(0);
    const report = Object.fromEntries((result.report ?? []).map((r) => [r.label, r.value]));
    expect(report["Planter mesh"]).toMatchObject({ triangles: 12, vertices: 8, volumeM3: expect.closeTo(0.399, 9), bounds: { min: [-450, -450, 0], max: [450, 450, 700] } });
    expect(report["Planters share one file"]).toBe(true);
    expect(report["Boulder mesh"]).toMatchObject({ triangles: 8, volumeM3: expect.closeTo((1200 * 800 * 600) / 6 / 1e9, 9) });
    expect(report["Shape editable"]).toBe(false);
  }, 120_000);

  it("ifc-holes lists the holes the imported wall and slab on Showcase G-914 came in with, without edits", async () => {
    const result = await runExample(KIT_EXAMPLE_SOURCES["ifc-holes"] ?? "", {
      repoRoot: REPO_ROOT, start: freshShowcase(),
    });
    expect(result.steps).toBe(0);
    const report = Object.fromEntries((result.report ?? []).map((r) => [r.label, r.value]));
    expect(report["Wall openings"]).toEqual([
      { kind: "opening", globalId: "3hOlEsPaSs0dQX3x8vUa1L", from: 900, to: 2100, bottom: 0, top: 2400 },
      { kind: "opening", globalId: "3hOlEsDuCt0dQX3x8vUa1L", from: 3000, to: 3400, bottom: 1800, top: 2100 },
      { kind: "opening", globalId: "3hOlEsArCh0dQX3x8vUa1L", from: 4900, to: 6000, bottom: 0, top: 2100 },
    ]);
    expect(report["Slab holes"]).toEqual(expect.arrayContaining([{ corners: 4, areaM2: 1.5 }, { corners: 6, areaM2: 3.69 }]));
  }, 120_000);

  it("room-body reads the height and floor offset of the imported rooms on Showcase G-916, without edits", async () => {
    const result = await runExample(KIT_EXAMPLE_SOURCES["room-body"] ?? "", {
      repoRoot: REPO_ROOT, start: freshShowcase(),
    });
    expect(result.steps).toBe(0);
    const report = Object.fromEntries((result.report ?? []).map((r) => [r.label, r.value]));
    expect(report["Room bodies"]).toEqual([
      { room: "imp.showcase-ifc-rooms.0rOoMmEzZaNiNe0fFiCe01", floorOffsetMm: 450, heightMm: 2700 },
      { room: "imp.showcase-ifc-rooms.0rOoMsUnKeNlOuNgE00002", floorOffsetMm: -400, heightMm: 3200 },
      { room: "imp.showcase-ifc-rooms.0rOoMrOuNdReAdInG00003", floorOffsetMm: 0, heightMm: 3000 },
    ]);
    expect(report["Rooms below their level"]).toEqual(["imp.showcase-ifc-rooms.0rOoMsUnKeNlOuNgE00002"]);
  }, 120_000);

  it("beam-concrete-volume schedules plain beams' concrete: rectangles, a named section, and a blank for the unsized beam", async () => {
    const result = await run("beam-concrete-volume");
    expect(result.model.elements).toBeDefined();
    expect(result.report).toEqual([{
      label: "Beam concrete takeoff",
      value: {
        rows: [
          { mark: "CIP-B1", cubicYards: 2.07, measuredFrom: expect.stringContaining("Volume: width × vertical depth × plan length") },
          { mark: "CIP-G1", cubicYards: 4.17, measuredFrom: expect.stringContaining("Volume: width × vertical depth × plan length") },
          { mark: "CIP-G2", cubicYards: 4.17, measuredFrom: expect.stringContaining("Volume: width × vertical depth × plan length") },
          { mark: "CIP-IT1", cubicYards: 10.67, measuredFrom: expect.stringContaining("Volume: section area × length") },
          { mark: "CIP-X1", cubicYards: null, measuredFrom: expect.not.stringContaining("Volume") },
        ],
        // Add the exact volumes before rounding to two decimal places.
        totalCubicYards: Math.round((18 * 30 * 360 * 2 + 14 * 24 * 288 + 1152 * 432) / 46656 * 100) / 100,
      },
    }]);
    expect(ofKind(result.model, "beam")).toHaveLength(5);
    expect(ofKind(result.model, "view").map((v) => field<string>(v, "name"))).toEqual(["Beam Concrete Takeoff"]);
  }, 120_000);

  it("beam-concrete-volume runs on the Showcase beside S-503's own beam concrete schedule, and lists only its own beams", async () => {
    const result = await runExample(KIT_EXAMPLE_SOURCES["beam-concrete-volume"] ?? "", { repoRoot: REPO_ROOT, start: freshShowcase() });
    expect(result.report).toEqual([{
      label: "Beam concrete takeoff",
      value: {
        rows: ["CIP-B1", "CIP-G1", "CIP-G2", "CIP-IT1", "CIP-X1"].map((mark) => expect.objectContaining({ mark })),
        totalCubicYards: 21.07,
      },
    }]);
    expect(ofKind(result.model, "view").filter((v) => /beam concrete takeoff/i.test(field<string>(v, "name") ?? "")).map((v) => field<string>(v, "name")).sort())
      .toEqual(["Beam Concrete Takeoff", "Precast Bay Beam Concrete Takeoff"]);
  }, 180_000);

  it("steel-section-outline draws members with their own section, measured by its area, weighed only when named", async () => {
    const result = await run("steel-section-outline");
    const [report] = result.report as [{ label: string; value: { rows: { mark: string; sectionAreaIn2: number; weightLb: number | null; measuredFrom: string }[] } }];
    expect(report.label).toBe("Steel members with their own section");
    expect(report.value.rows.map((r) => [r.mark, r.sectionAreaIn2])).toEqual([
      ["OS-B1", Math.round((2 * 6.49 * 0.38 + 0.23 * (12.2 - 0.76)) * 100) / 100],
      ["OS-C1", 19.25],
      ["OS-L1", Math.round((3 * 0.375 + 0.375 * 3.625) * 100) / 100],
    ]);
    // Only the W12X26 names a catalogue section: 26 lb/ft over 20 ft.
    expect(report.value.rows.map((r) => r.weightLb)).toEqual([520, null, null]);
    const own = [...ofKind(result.model, "beam"), ...ofKind(result.model, "column")].filter((e) => "sectionOutline" in e && e.sectionOutline);
    expect(own).toHaveLength(3);
    // The exact model sent through the script tools must keep both quantities through STEP.
    const before = own.find((e) => e.kind === "beam" && e.values?.["struct.section"] === "W12X26")!;
    const out = exportIfc({ model: result.model, project: { id: "steel", name: "Steel" }, timeStamp: "2026-01-01T00:00:00Z" });
    const target = starterModel("steel-readback");
    const plan = importIfc(out.text, { model: target, referenceId: "ref", sourceKey: "rt", sourceId: "rt", label: "Steel", disciplines: ["structure"] });
    const back = landImport(target, plan.records).model;
    const after = ofKind(back, "beam").find((e) => "provenance" in e && e.provenance?.ifcGlobalId === out.report.globalIds[before.id])!;
    expect(after).toMatchObject({ values: { "struct.section": "W12X26" } });
    const measured = measureElement(result.model.elements, before)!.values;
    const readback = measureElement(back.elements, after)!.values;
    expect(readback["qto.volume"]).toBeCloseTo(measured["qto.volume"]!, 8);
    expect(readback["qto.mass"]).toBeCloseTo(measured["qto.mass"]!, 6);
  }, 120_000);

  it("steel-section-outline refuses a W12X26 name on a solid block of the same size", async () => {
    const source = (KIT_EXAMPLE_SOURCES["steel-section-outline"] ?? "")
      .replace("outline: iSection(6.49, 12.2, 0.23, 0.38)", "outline: [p(0, 0), p(6.49, 0), p(6.49, -12.2), p(0, -12.2)]");
    expect(source).toContain("p(6.49, -12.2)");
    await expect(runExample(source, { repoRoot: REPO_ROOT })).rejects.toThrow(/outline does not match W12X26/);
  }, 120_000);

  it("steel-section-outline runs on the Showcase beside S-533 and lists only its own members", async () => {
    const result = await runExample(KIT_EXAMPLE_SOURCES["steel-section-outline"] ?? "", { repoRoot: REPO_ROOT, start: freshShowcase() });
    const [report] = result.report as unknown as [{ value: { rows: { mark: string }[] } }];
    expect(report.value.rows.map((r) => r.mark)).toEqual(["OS-B1", "OS-C1", "OS-L1"]);
  }, 180_000);

  it("a script's outline that touches itself is refused in words (a hole cut in through a slit)", async () => {
    const source = (KIT_EXAMPLE_SOURCES["steel-section-outline"] ?? "")
      .replace(/building\.beam\(ctx, \{ level: l1, from: at\(0, 0\)[^\n]*\n/, 'building.beam(ctx, { level: l1, from: at(0, 0), to: at(12, 0), outline: [p(0, 0), p(8, 0), p(8, -8), p(4, -8), p(4, -6), p(6, -6), p(6, -2), p(2, -2), p(2, -6), p(4, -6), p(4, -8), p(0, -8)], mark: "KEY" });\n');
    expect(source).toContain('mark: "KEY"');
    await expect(runExample(source, { repoRoot: REPO_ROOT })).rejects.toThrow(/section outline touches itself/);
  }, 120_000);

  it("footing-concrete-volume schedules a pad's and a strip footing's concrete, and a blank for the strip footing with no thickness", async () => {
    const result = await run("footing-concrete-volume");
    expect(result.report).toEqual([{
      label: "Footing concrete takeoff",
      value: {
        rows: [
          { mark: "FV-P1", cubicYards: 1.85 },
          { mark: "FV-S1", cubicYards: 2.22 },
          { mark: "FV-S2", cubicYards: null },
        ],
        totalCubicYards: Math.round((5 * 5 * 2 + 30 * 2 * 1) / 27 * 100) / 100,
      },
    }]);
    expect(ofKind(result.model, "component").map((c) => field<string>(c, "classId")).sort()).toEqual(["struct.footing", "struct.footing", "struct.footing_pad"]);
  }, 120_000);

  it.each([false, true])("timber-post-and-beam-stages counts four upper posts on posts and one on a beam (on the Showcase: %s)", async (onShowcase) => {
    const result = onShowcase
      ? await runExample(KIT_EXAMPLE_SOURCES["timber-post-and-beam-stages"] ?? "", { repoRoot: REPO_ROOT, start: freshShowcase() })
      : await run("timber-post-and-beam-stages");
    expect(result.report).toEqual([
      // The Showcase holds more kinds than the script reads, and the kit says so.
      ...(onShowcase ? [{ label: "Clash check scope", value: expect.stringContaining("omitted elements") }] : []),
      {
        label: "What each upper post stands on",
        value: {
          stages: [{ stage: "Timber footings", members: 4 }, { stage: "Timber ground posts", members: 4 }, { stage: "Timber floor beams", members: 4 }, { stage: "Timber upper posts", members: 5 }],
          posts: [...["U-1", "U-2", "U-3", "U-4"].map((post) => ({ post, standsOn: "a post" })), { post: "U-5", standsOn: "beam B-S" }],
          onPosts: 4,
          onBeams: 1,
          onNothing: 0,
          findings: ["warning: U-5 stands on B-S, but the load path does not yet carry its load into that beam"],
        },
      },
      // Four beams, two ends each, half a 105 mm post: short by the precast rule the example warns about.
      { label: "Beam seats, by a precast concrete rule (not timber)", value: { findings: 8, messages: expect.arrayContaining([expect.stringContaining('B-S bears 2.063" on P-1')]) } },
    ]);
  }, 180_000);

  it("footing-concrete-volume runs on the Showcase, beside S-505's own footing takeoff", async () => {
    const result = await runExample(KIT_EXAMPLE_SOURCES["footing-concrete-volume"] ?? "", { repoRoot: REPO_ROOT, start: freshShowcase() });
    expect(result.report).toEqual([{
      label: "Footing concrete takeoff",
      value: {
        rows: [
          { mark: "FV-P1", cubicYards: 1.85 },
          { mark: "FV-S1", cubicYards: 2.22 },
          { mark: "FV-S2", cubicYards: null },
        ],
        totalCubicYards: Math.round((5 * 5 * 2 + 30 * 2 * 1) / 27 * 100) / 100,
      },
    }]);
    const schedules = ofKind(result.model, "view").filter((v) => field<string>(v, "viewType") === "schedule").map((v) => field<string>(v, "name"));
    expect(schedules).toEqual(expect.arrayContaining(["Footing Concrete Takeoff", "Footing Concrete Example"]));
  }, 120_000);

  it("part-on-its-side: a pipe in the open corner of an L laid on its side is clear, one through its foot clashes", async () => {
    const result = await run("part-on-its-side");
    expect(result.report).toEqual([{ label: "L unit on its side", value: { "OS-1 in the open corner": 0, "OS-2 through the foot": 1 } }]);
    expect(ofKind(result.model, "part").map((p) => field<string>(p, "mount"))).toEqual(["on_side"]);
  }, 120_000);

  it("rect-duct-transition: the preview draws one trapezoid in plan, no crease across a side", async () => {
    const result = await runScriptThroughCoreTools(starterModel("rect-duct-transition"), KIT_EXAMPLE_SOURCES["rect-duct-transition"] ?? "", { repoRoot: REPO_ROOT, apply: false });
    expect(result.preview).toMatchObject({ types: [{ type_id: "example.rect-duct-transition", name: "Rectangular transition 800x100-350x250", connectors: ["Inlet (duct, rect)", "Outlet (duct, rect)"] }] });
    const plan = field<string>((result.preview?.types as BimElement[] | undefined)?.[0], "plan_svg") ?? "";
    // Every line of the picture, by its two ends. The top and bottom sides fall on each other in plan.
    const lines = new Set([...plan.matchAll(/<line x1="([^"]+)" y1="([^"]+)" x2="([^"]+)" y2="([^"]+)"/g)].map(([, x1, y1, x2, y2]) => [`${x1},${y1}`, `${x2},${y2}`].sort().join(" ")));
    expect(lines.size).toBe(4);
    // The inlet edge is 800 mm and the outlet edge 350 mm, 600 mm apart: the four lines' ends are the trapezoid's four corners.
    expect(new Set([...lines].flatMap((line) => line.split(" "))).size).toBe(4);
    const saved = await run("rect-duct-transition");
    expect(saved.savedPartIds).toEqual(["example.rect-duct-transition"]);
    expect(saved.model.elements).toEqual({});
  }, 120_000);

  it("railing-pieces: a pipe under a sloped stair rail is clear, one through the rail clashes", async () => {
    const result = await run("railing-pieces");
    expect(result.report).toEqual([{ label: "Stair railing of pieces", value: { pieces: 6, "sloped pieces": 1, "SR-1 under the rail": 0, "SR-2 through the rail": 1 } }]);
  }, 120_000);

  it("part-on-its-side runs on the Showcase, beside its own parts on their side", async () => {
    const result = await runExample(KIT_EXAMPLE_SOURCES["part-on-its-side"] ?? "", { repoRoot: REPO_ROOT, start: freshShowcase() });
    expect(result.report?.find((r) => r.label === "L unit on its side")?.value).toEqual({ "OS-1 in the open corner": 0, "OS-2 through the foot": 1 });
  }, 120_000);

  it("budget reconciliation reports pinned line outcomes without applying anything", async () => {
    const result = await run("budget-reconciliation");
    expect(result.steps).toBe(0);
    expect(result.model.revision).toBe(0);
    expect(result.model.elements).toEqual({});
    expect(result.report).toEqual([{ label: "Budget reconciliation", value: expect.objectContaining({
      lines: expect.arrayContaining([
        expect.objectContaining({ line: "Framing", status: "within_rounding" }),
        expect.objectContaining({ line: "Lining", status: "missing_estimate" }),
        expect.objectContaining({ line: "Equipment", status: "material_difference" }),
      ]),
      overall: expect.objectContaining({ netStatus: "incomplete", difference: null }),
    }) }]);
  }, 120_000);

  it("design-option-brief measures existing Showcase outlines without editing", async () => {
    const result = await runExample(KIT_EXAMPLE_SOURCES["design-option-brief"]!, {
      repoRoot: REPO_ROOT, start: freshShowcase("design-option-brief"),
    });
    expect(result.steps).toBe(0);
    expect(result.model.elements["sheet-design-option-brief"]).toMatchObject({ kind: "sheet", number: "G-905" });
    expect(result.model.elements["sheet-design-option-brief-outline-0-0"]).toMatchObject({ shape: "polyline", closed: true });
    expect(result.model.elements["sheet-design-option-brief-outline-1-0"]).toMatchObject({ shape: "polyline", closed: true });
    expect(result.report).toMatchObject([{ label: "Native plan-outline evidence", value: { status: "measured",
      briefDigest: expect.stringMatching(/^sha256:[a-f0-9]{64}$/),
      program: [{ id: "sp-102", status: "met" }, { id: "sp-104", status: "met", shape: { area: { kind: "area", value: 50.958506 } } }],
    } }]);
  }, 120_000);

  it("development-pro-forma works each stage from the drawn floors, units and stalls, and keeps the money out of the model", async () => {
    const result = await run("development-pro-forma");
    const [byStage, sources, warnings] = result.report ?? [];
    // Phase 1, by hand: 3 × 14,400 SF residential × $185 + 120 stalls × $22,000 = $10,632,000 hard.
    // Rent 48 units × $2,600 × 12 + 120 stalls × $90 × 12 = $1,627,200; less 5% and 10% vacancy, less 35% opex: NOI $1,000,584.
    // Phase 2: 9 units and 56 stalls from the assumptions; NOI $266,760 × 0.65 + $54,432 × 0.65 = $208,774.80.
    expect(byStage?.value).toMatchObject([
      { stage: "Phase 1 — Wrap and garage", gsf_sf: 64_800, units: 48, stalls: 120, noi: { minor: 100_058_400, currency: "USD" } },
      { stage: "Phase 2 — Liner and garage", gsf_sf: 18_900, units: 9, stalls: 56, noi: { minor: 20_877_480, currency: "USD" } },
    ]);
    expect(sources?.value).toEqual(expect.arrayContaining([
      "stage-pf-phase-1 residential units: model (48)", "stage-pf-phase-1 parking_garage stalls: model (120)",
      "stage-pf-phase-2 residential units: input (9)", "stage-pf-phase-2 parking_garage stalls: input (56)",
    ]));
    expect(warnings?.value).toEqual([]);
    const note = ofKind(result.model, "drawing_item").find((el) => el.id === "note-schematic-pro-forma");
    expect(JSON.stringify(note)).toContain("PLACEHOLDER ASSUMPTIONS");
    expect(JSON.stringify(note)).toContain("$1,000,584.00");
    // The assumptions live in the script: the saved floors and rooms carry areas, uses and counts, never a rate.
    const saved = JSON.stringify([...ofKind(result.model, "slab"), ...ofKind(result.model, "room")]);
    expect(saved).not.toMatch(/minor|capRate|USD/);
    expect(ofKind(result.model, "room")).toHaveLength(48);
  }, 120_000);

  it("change-order-pricing prices each party's own book and names the unpriced line, without applying anything", async () => {
    const result = await run("change-order-pricing");
    expect(result.steps).toBe(0);
    expect(result.model.revision).toBe(0);
    expect(result.report).toEqual([
      { label: "Owner estimate", value: expect.objectContaining({ coverage: "partial", total: { minor: 21_328_000, currency: "USD" }, noPrice: ["+140 ft of 23 21 13 (CHW header piping)"] }) },
      { label: "GC bid", value: expect.objectContaining({ coverage: "complete", total: { minor: 23_440_000, currency: "USD" }, noPrice: [] }) },
    ]);
  }, 120_000);

  it("blocking-input asks for the pad height every option waits on and ranks none, without applying anything", async () => {
    const result = await run("blocking-input");
    expect(result.steps).toBe(0);
    expect(result.model.revision).toBe(0);
    expect(result.report).toEqual([
      { label: "Ask first", value: 'Every one of the 6 results waits on "pad height". Enter it first: ranking them before it is known would mean nothing.' },
      { label: "Missing inputs", value: [{ input: "pad height", blocks: 6, of: 6 }, { input: "breaker rating", blocks: 2, of: 6 }] },
      { label: "Ranked options", value: "Not ranked: every option is waiting on the same input." },
    ]);
  }, 120_000);

  it("inverse trig part formulas resolve both atan2 quadrants and known values on the model", async () => {
    const result = await run("inverse-trig-part-formulas");
    expect(result.report).toEqual([{
      label: "Resolved inverse trig formulas (degrees)",
      value: {
        "inverse-trig.atan2-q1": { atan2_angle: 45, asin_angle: 30, acos_angle: 60, atan_angle: 45 },
        "inverse-trig.atan2-q2": { atan2_angle: 135, asin_angle: 30, acos_angle: 60, atan_angle: 45 },
      },
    }]);
    const parts = ofKind(result.model, "part");
    expect(parts.map((part) => field<string>(part, "id")).sort()).toEqual(["inverse-trig.atan2-q1", "inverse-trig.atan2-q2"]);
    const type = ofKind(result.model, "part_type").find((element) => field<string>(element, "id") === "example.inverse_trig_angle_marker");
    expect(type).toBeDefined();
    expect(field<{ instanceParams: readonly { name: string; formula?: string }[] }>(type, "definition")?.instanceParams)
      .toEqual(expect.arrayContaining([
        expect.objectContaining({ name: "atan2_angle", formula: "atan2(atan2_y, atan2_x)" }),
        expect.objectContaining({ name: "asin_angle", formula: "asin(asin_input)" }),
        expect.objectContaining({ name: "acos_angle", formula: "acos(acos_input)" }),
        expect.objectContaining({ name: "atan_angle", formula: "atan(atan2_y)" }),
      ]));
    expect(field<{ symbol: readonly { kind: string; to?: readonly unknown[] }[] }>(type, "definition")?.symbol)
      .toContainEqual(expect.objectContaining({ kind: "line", to: [{ formula: "100*cos(atan2_angle)" }, { formula: "100*sin(atan2_angle)" }] }));
  }, 120_000);

  it("deliverable-matrix: reports and places only a synthetic review sheet through the core tools", async () => {
    const result = await run("deliverable-matrix");
    expect(result.steps).toBe(3);
    expect(ofKind(result.model, "sheet").map((row) => field<string>(row, "number"))).toEqual(["G-992"]);
    expect(result.label).toBe("Show the synthetic deliverable matrix");
  }, 120_000);

  it("wall-junctions CLI reports plan coverage and its repair, then a wall clear under an off-centre gable ridge", async () => {
    const out = await mkdtemp(resolve(tmpdir(), "mutinybim-example-out-"));
    try {
      const { stdout } = await runExampleCli(process.execPath, [EXAMPLE_CLI, "wall-junctions", "--out", out], { cwd: REPO_ROOT, timeout: 60_000 });
      const saved = resolve(out, "wall-junctions.model.json");
      const model = JSON.parse(await readFile(saved, "utf8")) as ModelState;
      expect(stdout).toContain(`saved: ${saved}`);
      const json = stdout.match(/^wall-junctions: report [^\n]+\n([\s\S]*)$/m)?.[1];
      expect(json).toBeDefined();
      const report = JSON.parse(json!) as { label: string; value: ClashReport }[];
      const ridgeTop = [{ atMm: 0, baseMm: 0, topMm: 4400 }, { atMm: 1500, baseMm: 0, topMm: 4550 }, { atMm: 6000, baseMm: 0, topMm: 4100 }];
      expect(report).toEqual([
        { label: "Before roof extension", value: expect.objectContaining({ total: 1, by_rule: { "wall-junction-coverage": 1 } }) },
        { label: "After roof extension", value: expect.objectContaining({ total: 0 }) },
        { label: "Wall top under the gable", value: ridgeTop },
        { label: "Off-centre gable ridge", value: expect.objectContaining({ total: 0 }) },
      ]);

      expect(ofKind(model, "wall").map(({ id }) => id).sort()).toEqual(["wall-1", "wall-gable"]);
      expect(ofKind(model, "architecture.roof").map(({ id }) => id).sort()).toEqual(["roof-full", "roof-gable"]);
      expect(ofKind(model, "determination")).toHaveLength(0);
      expect(model.elements["wall-1"]).toMatchObject({ placement: { topSurface: { to: "roof", elementId: "roof-full" } } });
      expect(report[0]?.value.findings?.[0]).toMatchObject({
        elementIds: ["roof-1", "wall-1"], message: expect.stringContaining(lengthText(8 * 304.8, "imperial")),
      });
      expect(model.elements["roof-gable"]).toMatchObject({ form: "gable" });
      expect(model.elements["wall-gable"]).toMatchObject({
        end: { x: 6000, y: 10000 }, placement: { topSurface: { to: "roof", elementId: "roof-gable" } }, bodyProfile: ridgeTop,
      });
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  }, 120_000);

  it("wall-junctions adds a work note when Showcase requires strict provenance", async () => {
    const { model, report } = await runExample(KIT_EXAMPLE_SOURCES["wall-junctions"] ?? "", {
      repoRoot: REPO_ROOT, start: freshShowcase("wall-junctions-showcase"),
    });
    expect(model.settings.strictProvenance).toBe(true);
    expect(ofKind(model, "determination")).toContainEqual(expect.objectContaining({
      determination: expect.objectContaining({
        key: "script.change_note",
        publicNote: "Demonstrated and verified the repair for roof coverage in plan, and clearance at an off-center gable ridge.",
      }),
    }));
    expect(report?.map(({ label, value }) => label === "Wall top under the gable" ? "profile" : (value as ClashReport).total)).toEqual([1, 0, "profile", 0]);
  }, 120_000);

  it("column-head-contact saves a check and reports both edges of the post", async () => {
    const { model, report } = await run("column-head-contact");
    const rule = "struct.column_head_contact";
    const contacts = ofKind(model, rule);
    expect(contacts).toHaveLength(1);
    // Replay the script's exact selection, including its search scope in the saved report.
    const saved = evaluateClashReport(model, { ids: [contacts[0]!.id], types: ["junctions"], detail: "full", toleranceIn: 2 / 25.4 });
    expect(saved.ids).toEqual({ given: 1, match: "near" });
    expect(saved.by_rule).toEqual({ [rule]: 2 });
    expect(report).toEqual([{ label: "Post edges", value: saved }]);
  }, 120_000);

  it("column-resection re-sections a column and a tee in place and reports the refusal in words", async () => {
    const { model, report } = await run("column-resection");
    const value = report?.[0]?.value as { columns: { mark: string; section: string; sizeIn: number[] }[]; beam: { section: string; sectionName: string; widthIn: number; depthIn: number }; refused: string };
    expect(value.columns.map((c) => [c.mark, c.section, c.sizeIn])).toEqual([["C1", "PC24X24", [24, 24]], ["C2", "PC24X36", [24, 36]]]);
    expect(value.beam).toMatchObject({ section: "IT42/24", sectionName: "IT42/24", widthIn: 36, depthIn: 42 });
    expect(value.refused).toContain(`"PC99X99" isn't a section in the Structural catalogue`);
    expect(value.refused).toContain("precast columns (PC18X18");
    // The edit landed on the same element: one column carries mark C2, at its first id.
    const c2 = Object.values(model.elements).filter((el) => el.kind === "column" && (el.values as Record<string, unknown> | undefined)?.["mark"] === "C2");
    expect(c2).toHaveLength(1);
    expect(c2[0]).toMatchObject({ size: { x: 609.6, y: 914.4 } });
  }, 120_000);

  it("own-wide-flange-section draws, weighs and re-sections members from sections given with their own dimensions", async () => {
    const { model, report } = await run("own-wide-flange-section");
    const value = report?.[0]?.value as { columns: { id: string; section: string; sizeIn: number[] }[]; beam: { id: string; section: string; sizeIn: number[] }; weightLb: number; deflection: number | null; missing: string[]; refused: string };
    expect(value.columns.map((c) => [c.section, c.sizeIn])).toEqual([["DW13X58", [10, 13]], ["DW13X58", [10, 13]]]);
    expect(value.beam).toMatchObject({ section: "DW15X39", sizeIn: [7, 15] });
    // Two 9 ft 9 in. columns at 58 lb/ft and a 20 ft beam at 39 lb/ft.
    expect(value.weightLb).toBe(Math.round(2 * 9.75 * 58 + 20 * 39));
    expect(value.deflection).toBeNull();
    expect(value.missing).toEqual([expect.stringContaining('deflection omitted: section "DW15X39" was given without its moment of inertia')]);
    expect(value.refused).toContain("check the dimensions, the weight and their units");
    expect((model.elements[value.columns[1]!.id] as { values?: Record<string, unknown> }).values?.["struct.section_definition"]).toEqual(expect.stringContaining("Made-up demonstration section"));
  }, 120_000);

  it("civil-spot-elevations builds a TIN from three spots and prints them on C-111", async () => {
    const { model, report } = await run("civil-spot-elevations");
    expect(report).toEqual([{ label: "Spot TIN", value: { tin: "gs-spot-demo", spots: ["spot-demo-tc", "spot-demo-fg", "spot-demo-me"], centroidElevationMm: 30653 } }]);
    const spots = Object.values(model.elements).filter((el) => String(el.kind) === "civil.spot_elevation");
    expect(spots.map((el) => (el as unknown as { label: string; basis: string }).label).sort()).toEqual(["FG", "ME", "TC"]);
    const sheet = Object.values(model.elements).find((el) => el.kind === "sheet" && el.number === "C-111");
    if (!sheet) throw new Error("Expected the spot elevation sheet C-111");
    const svg = sceneToSvg(buildSheetSceneFor(model, sheet.id, { projectName: "Spot example" })).replace(/\u00a0/g, " ");
    for (const label of ["TC 100.50'", "FG 101.30'", "ME 99.90'"]) expect(svg).toContain(">" + label + "<");
    expect(svg.toLowerCase()).toContain("project zero");
  }, 120_000);

  it("terrain-wall-contact distinguishes a lateral gap from a low point in the grade", async () => {
    const { model, report } = await run("terrain-wall-contact");
    expect(report).toEqual([
      { label: "Contact along the first 3 m", value: { status: "checked", findings: [expect.objectContaining({
        rule: "civil.terrain_wall_contact",
        span: expect.objectContaining({ kind: "gap", fromMm: 500, toMm: 2500, distanceMm: 50 }),
      })] } },
      { label: "Grade along the last 3 m", value: { status: "checked", findings: [expect.objectContaining({
        rule: "civil.terrain_wall_grade",
        span: expect.objectContaining({ kind: "grade-low", stationMm: 4500, distanceMm: 150 }),
      })] } },
    ]);
    const junctions = evaluateClashReport(model, { types: ["junctions"] });
    expect(junctions.by_rule).toMatchObject({ "civil.terrain_wall_contact": 1, "civil.terrain_wall_grade": 1 });
    const filtered = evaluateClashReport(model, { types: ["junctions"], skipRules: ["civil.terrain_wall_grade"] });
    expect(filtered.by_rule).toHaveProperty(["civil.terrain_wall_contact"], 1);
    expect(filtered.by_rule).not.toHaveProperty(["civil.terrain_wall_grade"]);
    const hard = evaluateClashReport(model, { types: ["hard"] });
    expect(hard.by_rule).not.toHaveProperty(["civil.terrain_wall_contact"]);
    expect(hard.by_rule).not.toHaveProperty(["civil.terrain_wall_grade"]);
    const incomplete = sliceModel(model, { kinds: ["civil.terrain_wall_contact"] });
    expect(() => evaluateClashReport(model, { types: ["junctions"] }, [], incomplete)).toThrow(/reads.kinds/);
  }, 120_000);

  it("site-dem-grid retains the full C-001 fixture and labels the proposed TIN", async () => {
    const { model, report } = await run("site-dem-grid");
    expect(report).toMatchObject([{ value: { pointCount: 441, peakM: 76, coarsePeakM: 54, missedRiseM: 22 } }]);
    const surface = model.elements["dem-ridge-fixture"];
    expect(surface).toMatchObject({ role: "proposed", name: expect.stringContaining("Synthetic DEM") });
    expect(field<unknown[]>(surface!, "points")).toHaveLength(441);
    expect(field<unknown[]>(surface!, "faces")).toHaveLength(800);
  }, 120_000);

  it("site-aerial-drape anchors the credited aerial and switches it on under the C-001 plan", async () => {
    const { model, report } = await run("site-aerial-drape");
    const site = ofKind(model, "site")[0];
    const drape = field<{ imageryDrape?: { uri: string; attribution?: string; license?: string } }>(site, "visualContext");
    expect(drape?.imageryDrape?.uri).toMatch(/^data:image\/jpeg;base64,/);
    expect(drape?.imageryDrape).toMatchObject({ license: "public-domain", attribution: expect.stringContaining("NAIP") });
    const plan = ofKind(model, "view").find((v) => field<string>(v, "name") === "Site Context - Aerial");
    expect(field<Record<string, unknown>>(plan, "props")?.siteImagery).toEqual({ show: true, opacityPct: 70, halftone: true });
    expect(ofKind(model, "sheet").map((s) => field<string>(s, "number"))).toContain("C-001");
    expect(report?.find((r) => r.label === "Plan settings")?.value).toEqual({ opacityPct: 70, halftone: true });
  }, 120_000);

  it("landscape-amenity-deck places the landscape library at real size, lit at dusk, with nothing passing through anything", async () => {
    const { model, report } = await run("landscape-amenity-deck");
    const parts = ofKind(model, "part");
    const types = new Set(parts.map((p) => field<string>(p, "typeId")));
    expect(parts).toHaveLength(23);
    expect([...types].every((t) => t?.startsWith("builtin:civil-"))).toBe(true);
    expect(types.size).toBe(17);
    expect(ofKind(model, "slab").some((s) => field<Record<string, unknown>>(s, "values")?.["material.id"] === "civil.groundcover")).toBe(true);
    const glow = report?.find((r) => r.label === "Dusk materials")?.value as { id: string }[];
    expect(glow.map((m) => m.id)).toEqual(expect.arrayContaining(["civil.uplight_2700k", "civil.uplight_3000k", "civil.string_light_bulb", "civil.pool_light", "civil.fire_glow"]));
    // Crowns clear each other, the seated figure sits on the bench, the pool light stands on the wall face.
    const clashes = evaluateClashReport(model, { types: ["hard", "self"], detail: "full" });
    expect((clashes.findings ?? []).map((f) => f.message)).toEqual([]);
    expect(clashes.total).toBe(0);
  }, 120_000);

  it("water-features puts each water material on a slab whose top is the water line, over its basin floor", async () => {
    const { model, report } = await run("water-features");
    const slabs = ofKind(model, "slab");
    const byMark = (mark: string) => slabs.find((s) => field<Record<string, unknown>>(s, "values")?.mark === mark);
    const top = (s: BimElement | undefined) => field<{ offsetMm: number }>(s, "placement")?.offsetMm;
    const material = (s: BimElement | undefined) => field<Record<string, unknown>>(s, "values")?.["material.id"];
    expect(material(byMark("POOL WATER"))).toBe("civil.water_pool");
    expect(material(byMark("FOUNTAIN WATER"))).toBe("civil.water_fountain");
    expect(material(byMark("POND WATER"))).toBe("civil.water_pond");
    for (const mark of ["POOL WATER", "FOUNTAIN WATER", "POND WATER"]) expect(byMark(mark)).toMatchObject({ classId: "civil.water_body" });
    expect(byMark("POOL DECK")).toMatchObject({ classId: "civil.site_surface" });
    expect(byMark("POOL FLOOR")).toMatchObject({ classId: "civil.basin_base" });
    // Generic site objects with explicit ObjectType labels, never IfcSlab floors.
    const { text } = exportIfc({ model, project: { id: "water", name: "Water", number: "01" }, timeStamp: "2026-01-01T00:00:00Z" });
    const file = readStep(text);
    expect(danglingReferences(file)).toEqual([]);
    expect(entityCounts(file).IFCSLAB ?? 0).toBe(0);
    const objects = [...file.entities.values()].filter((e) => e.type === "IFCGEOGRAPHICELEMENT");
    expect(objects).toHaveLength(8);
    expect(objects.filter((e) => e.args[4]?.kind === "string" && e.args[4].value === "WATER_BODY")).toHaveLength(3);
    // Pool: water line 6 in. under the deck, 4'-6" of water down to the tiled floor 5'-0" down.
    expect(top(byMark("POOL WATER"))).toBeCloseTo(-152.4, 1);
    expect(field<number>(byMark("POOL WATER"), "thickness")).toBeCloseTo(1371.6, 1);
    expect(top(byMark("POOL FLOOR"))).toBeCloseTo(-1524, 1);
    const materials = report?.find((r) => r.label === "Water materials")?.value as { id: string; supportsPlacement: boolean; ripples: string }[];
    expect(materials.every((m) => m.supportsPlacement === false)).toBe(true);
    expect(materials.find((m) => m.id === "civil.water_fountain")?.ripples).toBe("agitated");
    expect(materials.map((m) => m.id).sort())
      .toEqual(["civil.water_fountain", "civil.water_pond", "civil.water_pool", "civil.water_retention"]);
  }, 120_000);

  it("terrain-wall-contact asks for the omitted wall openings in a partial model read", async () => {
    const source = KIT_EXAMPLE_SOURCES["terrain-wall-contact"]!.replace('"wall", "opening"', '"wall"');
    const { report } = await runExample(source, { repoRoot: REPO_ROOT, start: freshShowcase("terrain-wall-partial") });
    for (const { value } of report ?? []) {
      expect(value).toEqual({ status: "unavailable", reason: expect.stringContaining("opening") });
    }
    expect(report).toHaveLength(2);
  }, 120_000);

  it("wall-end-attachments reports a broken tee until its saved attachment is cleared", async () => {
    const { model, report } = await run("wall-end-attachments");
    expect(report).toEqual([
      { label: "Joined tee", value: expect.objectContaining({ total: 0 }) },
      { label: "After thinning the main wall", value: expect.objectContaining({ total: 1, by_rule: { "wall-end-junction": 1 } }) },
      { label: "After accepting the gap", value: expect.objectContaining({ total: 0 }) },
    ]);
    const finding = (report?.[1]?.value as ClashReport).findings?.[0];
    expect(finding).toMatchObject({ elementIds: expect.arrayContaining(["tee-main-1", "tee-partition-1"]) });
    expect(model.elements["tee-partition-1"]).toMatchObject({ start: { x: 2000, y: 100 } });
  }, 120_000);

  it("wall-floor-junctions reports a stale wall base and saves the restored 40 mm slab offset", async () => {
    const { model, report } = await run("wall-floor-junctions");
    expect(report).toEqual([
      { label: "Before raising the slab", value: expect.objectContaining({ total: 0 }) },
      { label: "After raising the slab", value: expect.objectContaining({ total: 1, by_rule: { "wall-floor-junction-clearance": 1 } }) },
      { label: "After correcting the wall head", value: expect.objectContaining({ total: 0 }) },
    ]);
    const mismatch = (report?.[1]?.value as ClashReport).findings?.[0];
    if (!mismatch || !("at" in mismatch)) throw new Error("Expected the full wall-base finding");
    expect(mismatch.elementIds).toEqual(["junction-slab", "junction-slab-wall"]);
    expect(mismatch.message).toContain(`${lengthText(110, "imperial")} below the slab top`);
    expect(mismatch.message).toContain(`planned ${lengthText(40, "imperial")} above`);
    expect(mismatch.at.z_ft * 304.8).toBeCloseTo(1040, 2);
    expect(model.elements["junction-slab-wall"]).toMatchObject({ height: 2810, placement: {
      startOffsetMm: 1190, endOffsetMm: 1190, baseSurface: { to: "floor", elementId: "junction-slab", offsetMm: 40 },
    } });
    expect(model.elements["junction-slab-level"]).toMatchObject({ elevationMm: 1150 });
  }, 120_000);

  it("wall-top-slab-clearance reports the lowered underside and restores the designed head clearance", async () => {
    const { model, report } = await run("wall-top-slab-clearance");
    expect(report).toEqual([
      { label: "Before lowering the slab", value: expect.objectContaining({ total: 0 }) },
      { label: "After lowering the slab", value: expect.objectContaining({ total: 1, by_rule: { "wall-top-slab-clearance": 1 } }) },
      { label: "After restoring the slab", value: expect.objectContaining({ total: 0 }) },
    ]);
    const mismatch = (report?.[1]?.value as ClashReport).findings?.[0];
    if (!mismatch || !("at" in mismatch)) throw new Error("Expected the full wall-top finding");
    expect(mismatch.elementIds).toEqual(["slab-head-slab", "slab-head-wall-1"]);
    expect(mismatch.message).toContain(`${lengthText(100, "imperial")} above the slab underside`);
    expect(mismatch.message).toContain(`${lengthText(120, "imperial")} too high, planned ${lengthText(20, "imperial")} below`);
    expect(mismatch.at.z_ft * 304.8).toBeCloseTo(3780, 2);
    expect(model.elements["slab-head-wall-1"]).toMatchObject({ height: 100, placement: {
      topSurface: { to: "structure", elementId: "slab-head-slab", offsetMm: -20 },
    } });
    expect(model.elements["slab-head-slab-level"]).toMatchObject({ elevationMm: 4000 });
  }, 120_000);

  it("wall-top-structure-gap reports the slots under the slab and the roof, not the wall under the tee, and clears them by attaching the tops", async () => {
    const { model, report } = await run("wall-top-structure-gap");
    const rule = "wall-top-structure-gap";
    expect(report).toEqual([
      { label: "Before: tops tied to Level 2", value: expect.objectContaining({ total: 2, by_rule: { [rule]: 2 } }) },
      { label: "With a 3 in. allowance", value: [expect.stringContaining("Wall P-2 stops")] },
      { label: "After: tops attached to the structure above", value: expect.objectContaining({ total: 0 }) },
    ]);
    // Three stations on each 10 ft wall; the first, 1/6 of the way along, is reported.
    const found = (report?.[0]?.value as ClashReport).findings ?? [];
    expect(found.map((f) => [f.elementIds, f.message])).toEqual([
      [["gap-p-1-1", "gap-slab"], `Wall P-1 stops ${lengthText(2 * 25.4, "imperial")} short of the underside of slab S-1 over it, ${lengthText(10 * 304.8 / 6, "imperial")} from its start. Attach its top to the structure above.`],
      [["gap-p-2-1", "gap-roof"], `Wall P-2 stops ${lengthText(10 * 25.4, "imperial")} short of the underside of roof R-1 over it, ${lengthText(10 * 304.8 / 6, "imperial")} from its start. Attach its top to the structure above.`],
    ]);
    // Attached, each top runs to the underside it was short of: the slab's (Level 2 less 8 in.) and the roof's (Level 2).
    const level2 = Object.values(model.elements).find((e) => e.kind === "level" && e.name === "Level 2");
    if (level2?.kind !== "level") throw new Error("Expected Level 2");
    expect(model.elements["gap-p-1-1"]).toMatchObject({ height: Math.round(level2.elevationMm - 8 * 25.4), placement: { topSurface: { to: "structure" } } });
    expect(model.elements["gap-p-2-1"]).toMatchObject({ height: Math.round(level2.elevationMm), placement: { topSurface: { to: "structure" } } });
    // P-3 under the tee keeps its tied top.
    expect(model.elements["gap-p-3-1"]).toMatchObject({ height: Math.round(level2.elevationMm - 10 * 25.4), placement: { topLevelId: level2.id } });
  }, 120_000);

  it.each(["pipe clearance", "nominal pipe diameter"])("%s finds the coordination check", (query) => {
    expect(searchReference(query, 5).map(hit => hit.name)).toContain("checks.clashes");
  });

  it("shell-crossings reports the ceiling through the roof and the truss through the brick, and nothing once both end inside", async () => {
    const { report } = await run("shell-crossings");
    expect(report).toEqual([
      { label: "As drawn", value: expect.objectContaining({ total: 2, by_rule: { "ceiling-through-roof": 1, "clash-hard": 1 } }) },
      { label: "Ended inside the shell", value: expect.objectContaining({ total: 0 }) },
    ]);
    const messages = ((report?.[0]?.value as ClashReport).findings ?? []).map((f) => f.message).join("\n");
    expect(messages).toContain("Ceiling shell-ceiling comes out through roof R-1");
    expect(messages).toContain(`T-1 runs through exterior wall BRICK, ${lengthText(20 * 25.4, "imperial")} past its outside face`);
  }, 120_000);

  it("structural-frame-parts: a frame of generic parts reports 22 hard clashes, and one once equipment.setClass classes it as structure", async () => {
    const { report, model } = await run("structural-frame-parts");
    expect(report?.[0]).toEqual({ label: "Frame as generic parts", value: { hardClashes: 22, againstWalls: 12 } });
    expect(report?.[1]).toMatchObject({
      label: "Frame classed as structure",
      value: {
        classId: "struct.framing_part",
        classed: ["BP-1", "BP-2", "BP-3", "BP-4", "BR-1", "BR-2", "FC-1", "FC-2", "FC-3", "FC-4"],
        // The duct through the brace rod is still found; the columns and plates in their walls and the frame's own joints are not.
        hardClashes: [{ between: ["BR-1", "SA-HIGH"], message: expect.stringMatching(/^SA-HIGH .* passes .* into BR-1/) }],
        clear: ["BP-1", "BP-2", "BP-3", "BP-4", "BR-2", "FC-1", "FC-2", "FC-3", "FC-4", "SA-LOW"],
      },
    });
    expect(ofKind(model, "part").map((p) => field<string>(p, "classId"))).toEqual(Array(10).fill("struct.framing_part"));
  }, 120_000);

  it("wood-trusses: nine trusses and a two-ply girder from their drawings, and every truss follows a revised web", async () => {
    const { report, model } = await run("wood-trusses");
    expect(report?.find((r) => r.label === "T1")?.value).toMatchObject({ placed: 9, check: [], members: { W2: expect.stringMatching(/^2x6/) } });
    expect(ofKind(model, "part").map((p) => field<string>(p, "classId"))).toEqual(Array(10).fill("struct.wood_truss"));
  }, 120_000);

  it("wood-trusses runs on the Showcase as shipped, and its trusses stay out of the S-606 schedule", async () => {
    const { model } = await runExample(KIT_EXAMPLE_SOURCES["wood-trusses"] ?? "", { repoRoot: REPO_ROOT, start: freshShowcase() });
    const trusses = (name: string) => {
      const view = ofKind(model, "view").find((v) => field<string>(v, "name") === name);
      if (view?.kind !== "view" || !view.props?.scheduleV2) throw new Error(`No schedule named ${name}`);
      const rows = openScheduleWithFallback(model, view.props.scheduleV2, { viewId: view.id, revision: model.revision }).rows();
      return rows.rowElementIds?.map((ids) => ids.length);
    };
    expect(trusses("Wood Truss Schedule")).toEqual([9, 1]);
    expect(trusses("Example truss schedule")).toEqual([9, 1]);
  }, 120_000);

  it.each(["steel frame parts clash with the wall they stand in", "mark a part as structure"])("%s finds equipment.setClass or its example", (query) => {
    expect(searchReference(query, 5).map(hit => hit.name).some((name) => name === "equipment.setClass" || name === "structural-frame-parts")).toBe(true);
  });

  it("clashes-near-ids finds the crossing at the new pipes and not the one between them (#1240)", async () => {
    const { report } = await run("clashes-near-ids");
    const [west, east] = report?.[0]?.value as string[];
    const near = report?.[1]?.value as { rule: string; elements: string[] }[];
    expect(near).toHaveLength(1);
    expect(near[0]).toMatchObject({ rule: "clash-hard", elements: expect.arrayContaining([west]), message: expect.stringContaining("nominal pipe diameter") });
    expect(near[0]?.elements).not.toContain(east);
    expect(report?.slice(2)).toEqual([
      { label: "Report near the new pipes", value: expect.objectContaining({ scope: "all", total: 1, by_rule: { "clash-hard": 1 }, ids: { match: "near", given: 2 } }) },
      { label: "Clashes the new pipes are in", value: [near[0]?.elements] },
      { label: "Whole model", value: expect.objectContaining({ total: 2, by_rule: { "clash-hard": 2 } }) },
    ]);
  }, 120_000);

  it("duct-through-wall-opening: ducts in openings made for them are penetrations; a duct at a too-small opening is still a hard clash", async () => {
    const { report, label } = await run("duct-through-wall-opening");
    const ducts = report?.find((r) => r.label === "Ducts")?.value as { outsideAir: string; exhaust: string; tooBig: string };
    const found = report?.find((r) => r.label === "Wall findings")?.value as { rule: string; elements: string[]; message: string }[];
    const of = (id: string) => found.filter((f) => f.elements.includes(id)).map((f) => f.rule);
    expect(of(ducts.outsideAir)).toEqual(["penetration"]);
    expect(of(ducts.exhaust)).toEqual(["penetration"]);
    expect(of(ducts.tooBig)).toEqual(["clash-hard"]);
    expect(found.find((f) => f.rule === "clash-hard")?.message).toMatch(/opening OA-2 is too small for it/);
    expect(label).toBe("Ducts through wall openings: 2 penetration(s), 1 hard clash(es)");
  }, 120_000);

  it("rooftop-drop-through-curb: a plumb rectangular drop is checked in the section it is drawn with, not turned to plan X", async () => {
    const { report, label } = await run("rooftop-drop-through-curb");
    type Drop = { cap: string; unit: string; duct: string };
    const drops = report?.find((r) => r.label === "Drops")?.value as { clear: Drop; tight: Drop };
    const found = report?.find((r) => r.label === "Hard clashes")?.value as { rule: string; elements: string[]; message: string }[];
    const of = (id: string) => found.filter((f) => f.elements.includes(id)).map((f) => [f.rule, [...f.elements].sort()]);
    // 600 mm north to south in an opening 500 x 800 mm: 100 mm clear all round. Turned to X it read 50 mm into the slab.
    expect(of(drops.clear.duct)).toEqual([]);
    // The opening turned a quarter turn is too small for it. Turned to X the drop read clear.
    expect(of(drops.tight.duct)).toEqual([["clash-hard", [drops.tight.duct, drops.tight.cap].sort()]]);
    expect(label).toBe("Rooftop unit drops through framed openings: 1 hard clash(es)");
  }, 120_000);

  it("rooftop-drop-through-curb reads the same on the Showcase, where a new supply air duct gets a 2 in. wrap", async () => {
    const { report, model } = await runExample(KIT_EXAMPLE_SOURCES["rooftop-drop-through-curb"] ?? "", { repoRoot: REPO_ROOT, start: freshShowcase() });
    type Drop = { cap: string; unit: string; duct: string };
    const drops = report?.find((r) => r.label === "Drops")?.value as { clear: Drop; tight: Drop };
    const found = report?.find((r) => r.label === "Hard clashes")?.value as { rule: string; elements: string[] }[];
    expect(field<{ thicknessMm: number }>(model.elements[drops.clear.duct], "insulation")?.thicknessMm).toBeGreaterThan(0);
    expect(found.map((f) => [f.rule, [...f.elements].sort()])).toEqual([["clash-hard", [drops.tight.duct, drops.tight.cap].sort()]]);
  }, 120_000);

  it("window-trim-on-wall-face: wall-face trim is in the building and clear of its wall; a kit too wide for its window still clashes", async () => {
    const { report, label } = await run("window-trim-on-wall-face");
    const parts = report?.find((r) => r.label === "Parts")?.value as { surround: string; kit: string; tooWide: string; bench: string };
    const found = report?.find((r) => r.label === "Findings")?.value as { rule: string; elements: string[]; message: string }[];
    const of = (id: string) => found.filter((f) => f.elements.includes(id)).map((f) => f.rule);
    expect(of(parts.surround)).toEqual([]);
    expect(of(parts.kit)).toEqual([]);
    expect(of(parts.tooWide)).toEqual(["clash-hard"]);
    expect(found.find((f) => f.rule === "clash-hard")?.message).toMatch(/^IK-2 passes .* into wall .*: window W-2 is too small for it/);
    expect(of(parts.bench)).toEqual(["outside-building"]);
    expect(label).toBe("Window trim on a facade's outside face: 2 finding(s)");
  }, 120_000);

  it("facade-bracket-placement: a free bracket row bearing on a turned facade's outside face is in the building; 300 mm off, it is not", async () => {
    const { report, label } = await run("facade-bracket-placement");
    const parts = report?.find((r) => r.label === "Parts")?.value as { onFace: string; offWall: string; bench: string };
    const found = report?.find((r) => r.label === "Findings")?.value as { rule: string; elements: string[]; message: string }[];
    const of = (id: string) => found.filter((f) => f.elements.includes(id)).map((f) => f.rule);
    expect(of(parts.onFace)).toEqual([]);
    expect(of(parts.offWall)).toEqual(["outside-building"]);
    expect(found.find((f) => f.elements.includes(parts.offWall))?.message).toMatch(/^EB-2 is outside the modeled footprint/);
    expect(of(parts.bench)).toEqual(["outside-building"]);
    expect(label).toBe("Eave bracket row on a facade's outside face: 2 finding(s)");
  }, 120_000);

  it("pipe-iso-in-context fits its 3D view to the branch and leaves the other pipes out (#1279)", async () => {
    const { model, report } = await run("pipe-iso-in-context");
    const { view, fitted, leftOut } = report?.[0]?.value as { view: string; fitted: string[]; leftOut: string[] };
    const v = model.elements[view];
    if (!v || v.kind !== "view") throw new Error("no 3D view");
    const box = v.props!.cropBox3d!;
    const inside = (id: string) => {
      const b = elementsAabb(model, [id])!;
      return b.min.x >= box.center.x - box.halfSize.x - 1 && b.max.x <= box.center.x + box.halfSize.x + 1 &&
        b.min.y >= box.center.y - box.halfSize.y - 1 && b.max.y <= box.center.y + box.halfSize.y + 1 &&
        b.min.z >= box.center.z - box.halfSize.z - 1 && b.max.z <= box.center.z + box.halfSize.z + 1;
    };
    expect(fitted.every(inside)).toBe(true);
    expect(leftOut.some(inside)).toBe(false);
    expect(v.props!.camera3d!.target).toEqual(box.center);
    expect(v.props!.camera3d!.eye.x).toBeGreaterThan(box.center.x);
  }, 120_000);

  it("printed-3d-floors prints the floor, roof and ceiling as solids that hide what is behind them", async () => {
    const { model, report } = await run("printed-3d-floors");
    const ids = report?.[0]?.value as { whole: string; cut: string; floor: string; roof: string; ceiling: string };
    const lines = (viewId: string, m: ModelState = model) => buildViewScene(m, viewId).scene.primitives.filter((p) => p.kind === "line" && !p.dash).length;
    expect(lines(ids.whole)).toBeGreaterThan(30);
    // Each frame must be empty before the example runs on Showcase. A
    // camera at the project origin used to include the campus building.
    const campus = freshShowcase();
    for (const id of [ids.whole, ids.cut]) {
      const camera = model.elements[id]!;
      expect(lines(id, { ...campus, elements: { ...campus.elements, [id]: camera } })).toBe(0);
    }
    // Each of the floor, roof and ceiling changes what the views print: they draw, and they hide.
    for (const id of [ids.floor, ids.roof, ids.ceiling]) {
      const without = executeCommand(model, { type: "delete_elements", ids: [id], policy: "disconnect" });
      if (!without.ok) throw new Error(without.error.message);
      const after = without.model;
      expect([lines(ids.whole, after), lines(ids.cut, after)]).not.toEqual([lines(ids.whole), lines(ids.cut)]);
    }
  }, 120_000);

  it("foundation-anchors keeps plan direction and both footing side references", async () => {
    const { model } = await run("foundation-anchors");
    const dimensions = ofKind(model, "drawing_item").filter(e => field<string>(e, "shape") === "dimension");
    expect(dimensions).toHaveLength(2);
    for (const item of dimensions) expect(item).toMatchObject({ dim: { kind: "linear", direction: "horizontal" } });
    expect(dimensions).toContainEqual(expect.objectContaining({
      dim: expect.objectContaining({ refs: [expect.objectContaining({ anchor: "edge_minx" }), expect.objectContaining({ anchor: "edge_maxx" })] }),
    }));
  }, 120_000);

  it("annotated-3d-detail tags, notes and dimensions a locked isometric, and the annotation follows the view to another scale", async () => {
    const { model, report } = await run("annotated-3d-detail");
    const out = report?.[0]?.value as { view: string; sheet: string; viewport: string; parts: Record<"unit" | "curb" | "disconnect" | "trap", string>; tagged: number; skipped: unknown[]; notes: string[]; dimensions: { length: string; curbHeight: string } };
    const view = model.elements[out.view]!;
    if (view.kind !== "view") throw new Error("no view");
    expect(view.props).toMatchObject({ locked: true, projection: "orthographic" });
    expect({ tagged: out.tagged, skipped: out.skipped }).toEqual({ tagged: 4, skipped: [] });
    // Everything belongs to the view, none of it to the sheet.
    const owned = ofKind(model, "drawing_item").filter((i) => !field<boolean>(i, "deleted"));
    expect(owned.map((i) => field<string>(i, "ownerId"))).toEqual(owned.map(() => out.view));
    expect(owned.map((i) => field<string>(i, "shape")).sort()).toEqual(["dimension", "dimension", "tag", "tag", "tag", "tag", "text", "text"]);
    // The dimensions read the model (a 10 ft unit, a 14 in curb), not the shortened picture.
    const item = (id: string) => model.elements[id] as DrawingItem;
    expect([out.dimensions.length, out.dimensions.curbHeight].map((id) => dimensionLabels(model, view, item(id)))).toEqual([[`10'-0"`], [`1'-2"`]]);
    // One viewport is left, at the second scale, and the sheet prints every tag, note and dimension with it.
    const viewports = ofKind(model, "viewport").filter((v) => !field<boolean>(v, "deleted"));
    expect(viewports.map((v) => [v.id, field<number>(v, "scale")])).toEqual([[out.viewport, 16]]);
    const scene = buildSheetSceneFor(model, out.sheet, { projectName: "Sample" });
    const texts = scene.primitives.flatMap((p) => (p.kind === "text" ? [p.text] : []));
    expect(texts).toEqual(expect.arrayContaining(["RTU-1", "RC-1", "DS-1", "CT-1", `10'-0"`, `1'-2"`]));
    expect((scene.textBlocks ?? []).map((b) => b.itemId).sort()).toEqual([...out.notes].sort());
    // Printed sheets stay black on white: the annotation carries no colour of its own (the only greys are the view's cut roof deck).
    const marks = scene.primitives.filter((p) => (p.kind === "text" && /^(RTU|RC|DS|CT)-1$|^1\d?'-\d"$/.test(p.text)) || "noteId" in p);
    expect(marks.length).toBeGreaterThan(8);
    expect(marks.filter((p) => "color" in p && p.color)).toEqual([]);
    expect(new Set(sceneToSvg(scene).match(/(?:stroke|fill)="#[0-9a-fA-F]+"/g))).toEqual(new Set(['fill="#fff"', 'stroke="#000"', 'fill="#000000"', 'fill="#e0e0e0"', 'stroke="#808080"']));
    // Locked: the camera stays where the annotation was placed for it, and the refusal says how to change it.
    const turned = executeCommand(model, { type: "set_3d_view_camera", viewId: out.view, camera: { ...view.props!.camera3d!, fovDeg: 60 } });
    expect(turned.ok ? "" : turned.error.message).toMatch(/is locked, so its camera can't change: it holds 8 notes, tags or dimensions.*Unlock the view to change it/);
    // Hidden in the view, a part takes its tag off the print; the others stay.
    const hidden = withUpgradePolicy(() => true, () => executeCommand(model, { type: "set_view_properties", viewId: out.view, props: { hiddenElementIds: [out.parts.disconnect] } }));
    if (!hidden.ok) throw new Error(hidden.error.message);
    const after = buildSheetSceneFor(hidden.model, out.sheet, { projectName: "Sample" }).primitives.flatMap((p) => (p.kind === "text" ? [p.text] : []));
    expect(after).not.toContain("DS-1");
    expect(after).toEqual(expect.arrayContaining(["RTU-1", "RC-1", "CT-1"]));
  }, 120_000);

  it("stair-arrival checks the gap across the exit and saves the restored opening", async () => {
    const { model, report } = await run("stair-arrival");
    const flush = { arrival: { status: "valid", arrivalMm: 3000 }, junctions: { total: 0 } };
    expect(report).toMatchObject([
      { label: "Flush arrival", value: flush },
      { label: "Opening extended by 500 mm", value: {
        arrival: { status: "invalid", gapMm: 500, uncoveredWidthMm: 1000 },
        junctions: { total: 1, findings: [{
          rule: "architecture.stair_arrival", elementIds: ["arrival-slab", "arrival-stair"],
        }] },
      } },
      { label: "Opening restored", value: flush },
    ]);
    expect(model.elements["arrival-stair"]).toMatchObject({
      start: { x: 0, y: 0 }, end: { x: 4760, y: 0 }, values: { "architecture.arrival_slab": "arrival-slab" },
    });
    const slab = model.elements["arrival-slab"];
    expect(slab?.kind === "slab" && slab.placement?.kind === "area" && slab.placement.holes?.[0]?.[1]?.x).toBe(4760);
  }, 120_000);

  it("project-materials-assemblies saves project materials and assemblies, assigns them, and reports R/U against its declared targets", async () => {
    const { model, report } = await run("project-materials-assemblies");
    const assemblies = report?.find((r) => r.label === "Assemblies")?.value as { wall: { rImperial: number; missing: string[] }; roof: { rImperial: number; missing: string[] }; checks: Record<string, { meets: boolean }> };
    expect(assemblies.wall.rImperial).toBeGreaterThan(10);
    expect(assemblies.roof.rImperial).toBeGreaterThan(20);
    expect(assemblies.wall.missing).toEqual([]);
    expect(Object.values(assemblies.checks).every((c) => c.meets)).toBe(true);
    const records = ofKind(model, "service_catalog").map((r) => (r as unknown as { entry: { type: string; id: string } }).entry).filter((e) => e.type === "material" || e.type === "material_layer_set");
    expect(records.map((e) => e.id).sort()).toEqual([
      "project.cool_roof_membrane", "project.cool_roof_polyiso", "project.fluid_air_barrier", "project.polyiso_roof", "project.stucco_cmu_ci", "project.white_stucco", "project.xps_ci",
    ]);
    expect(ofKind(model, "wall").every((w) => field<Record<string, unknown>>(w, "values")?.["material.layer_set"] === "project.stucco_cmu_ci")).toBe(true);
    expect(field<Record<string, unknown>>(ofKind(model, "architecture.roof")[0]!, "values")?.["material.layer_set"]).toBe("project.cool_roof_polyiso");
    const entry = report?.find((r) => r.label === "Library entry")?.value as Record<string, unknown>;
    expect(entry).toMatchObject({ scope: "personal", license: "Apache-2.0", author: "Example designer" });
    expect(JSON.stringify(entry)).not.toContain("project-materials-assemblies");
  }, 120_000);

  it("wall-type-swap retypes a partition to the 8 in CMU and the saved wall is 194 mm thick", async () => {
    const { model, report } = await run("wall-type-swap");
    expect(report).toEqual([{ label: "Wall type swap", value: {
      before: { type: 'Interior partition 4 7/8"', thicknessMm: 124 },
      after: { type: 'Exterior 8" CMU', thicknessMm: 194 },
      unchanged: { type: 'Interior partition 4 7/8"', thicknessMm: 124 },
    } }]);
    const walls = ofKind(model, "wall").map((w) => [field<string>(w, "typeId"), field<number>(w, "thickness"), field<string>(w, "wallType")]);
    expect(walls).toHaveLength(2);
    expect(walls).toEqual(expect.arrayContaining([["architecture.type.exterior_cmu_8", 194, 'Exterior 8" CMU'], ["architecture.type.interior_partition", 124, 'Interior partition 4 7/8"']]));
  }, 120_000);

  it("report-only CLI prints the report without saving a model", async () => {
    const out = await mkdtemp(resolve(tmpdir(), "mutinybim-example-report-"));
    try {
      const source = resolve(out, "report-only.ts");
      await writeFile(source, `import { defineScript } from "@permitzip/bim-script";
export default defineScript({ kind: "layout", reads: { levels: true }, parameters: {},
  run(ctx) { ctx.report("Report only", ctx.model.levels().length); },
});\n`);
      const { stdout } = await runExampleCli(process.execPath, [EXAMPLE_CLI, source, "--out", out], { cwd: REPO_ROOT, timeout: 60_000 });
      expect(stdout).toContain('"label": "Report only"');
      expect(await readdir(out)).toEqual(["report-only.ts"]);
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  }, 120_000);

  it("fire-rating-durations preserves the written door ratings and leaves a bare 90 unitless", async () => {
    const { model, report } = await run("fire-rating-durations");
    const doors = ofKind(model, "opening");
    const written = ["60 min", "1 h", "1-hour", "90"];
    for (const [index, source] of written.entries()) {
      expect(doors.find(door => field(door, "mark") === "R" + (index + 1))).toMatchObject({ values: { "arch.fire_rating": source } });
    }
    expect(report?.[0]?.value).toMatchObject([
      ...written.slice(0, 3).map(source => ({ source, s: "minutes", minutes: 60 })),
      { source: "90", s: "no_unit", number: 90 },
    ]);
    expect(report?.[1]?.value).toBe(true);
  }, 120_000);

  it("door-schedule-handing: flips the saved door and puts its editable add-on field on A-103", async () => {
    const { model, label } = await run("door-schedule-handing");
    const door = ofKind(model, "opening").find((e) => field(e, "mark") === "DEMO-1");
    expect(door).toMatchObject({ values: { "architecture.door_handing": "RHR", "architecture.glazed_leaf": true,
      "architecture.glazing_dividers": '{"horizontal":[0.4],"vertical":[0.5]}' } });
    expect(ofKind(model, "view").find((e) => field(e, "name") === "Door Schedule")).toMatchObject({ props: { scheduleV2: {
      columns: expect.arrayContaining([expect.objectContaining({ id: "handing", path: "architecture.door_handing" }),
        expect.objectContaining({ id: "leaf", path: "architecture.glazed_leaf" })]),
    } } });
    expect(ofKind(model, "sheet")).toEqual(expect.arrayContaining([expect.objectContaining({ number: "A-103" })]));
    expect(label).toBe("Flip DEMO-1 and verify the Door Schedule handing");
  }, 120_000);

  it("zone-ceiling-evidence: reads exact native hosts and leaves the saved zone unchanged", async () => {
    const { model } = await run("zone-ceiling-evidence");
    const reviewed = await runScriptThroughCoreTools(model, KIT_EXAMPLE_SOURCES["zone-ceiling-evidence"]!, {
      repoRoot: REPO_ROOT, apply: false, values: { review: true },
    });
    expect(reviewed.preview).toMatchObject({ status: "reported", report: [{ value: {
      status: "reviewed", snapshot: { modelId: model.modelId, revision: model.revision }, zone: { id: "sample-ceiling-zone" },
      rooms: [{ status: "read_at_seed", roomId: "zone-alpha", ceiling: { id: "alpha-ceiling" }, material: { source: { id: "example-ceiling-type" } } },
        { status: "read_at_seed", roomId: "zone-beta", ceiling: { id: "beta-ceiling" } }, { status: "missing", roomId: "zone-gamma" }],
      heightAboveLevel: { status: "partial", groups: [{ value: { value: 2.7 }, roomIds: ["zone-alpha", "zone-beta"] }], notReadRoomIds: ["zone-gamma"] },
    } }] });
    expect(reviewed.preview).not.toHaveProperty("apply_with");
    expect(reviewed.model).toEqual(model);
  }, 120_000);

  it("zone-ceiling-evidence: reads the Studio 104 finish without treating the slab or detached ceiling as its finish", async () => {
    const { createShowcaseDemoModel } = await import("@permitzip/bim-first-party/seed");
    const model = createShowcaseDemoModel("room-assembly-showcase");
    expect(model.elements["sheet-a101"]).toMatchObject({ number: "A-101" });
    expect(model.elements["note-a101-studio-finish"]).toMatchObject({ ownerId: "sheet-a101" });
    const checked = await runScriptThroughCoreTools(model, KIT_EXAMPLE_SOURCES["zone-ceiling-evidence"]!, {
      repoRoot: REPO_ROOT, apply: false, values: { showcase: true },
    });
    expect(checked.preview).toMatchObject({ status: "reported", report: [{ label: "Studio 104 finish at the probe", value: {
      status: "read_at_point", spaceId: "sp-104",
      floorSlab: { status: "measured", material: { value: "architecture.terrazzo" },
        layerSet: { value: "architecture.floor_terrazzo_on_concrete" }, layers: { status: "registered", layerSetId: "architecture.floor_terrazzo_on_concrete" } },
      ceiling: { status: "detached" }, roomFinish: { status: "placed_at_point", sourceId: "studio-finish-sample", origin: { kind: "native" },
        layers: { status: "matched_supplied_catalogue", layerSetId: "showcase:studio-vinyl", layers: [
          { thickness: { value: 0.003 } }, { thickness: { value: 0.025 } },
        ] } },
    } }] });
    expect(checked.preview).not.toHaveProperty("apply_with");
    expect(checked.model).toEqual(model);
  }, 120_000);

  it("room-rejoin-review: saves the setup, then reviews without a new approval or revision", async () => {
    const { model } = await run("room-rejoin-review");
    const room = model.elements["demo-room-rejoin"];
    if (room?.kind !== "space" || room.bounds.kind !== "bounded") throw Error("Expected an enclosed office");
    expect(Math.min(...room.bounds.outline.map(p => p.x))).toBe(100);
    const read = await runScriptThroughCoreTools(model, KIT_EXAMPLE_SOURCES["room-rejoin-review"]!, {
      repoRoot: REPO_ROOT, apply: false, values: { review: true },
    });
    expect(read.checked.findings).toEqual([]);
    expect(read.applied).toBeNull();
    expect(read.preview).not.toHaveProperty("apply_with");
    expect(read.preview).toMatchObject({ status: "reported", report: [{ value: {
      status: "would_rejoin", snapshot: { modelId: model.modelId, revision: model.revision },
      parent: { id: "demo-room-rejoin" }, removedChildren: { total: 2, shown: ["demo-room-east", "demo-room-west"] },
      references: { left: 1, total: 2, shown: [
        { id: "demo-west-ceiling", effect: "would_leave_reference" },
        { id: "demo-east-zone", effect: "would_remove_membership" },
      ] },
    } }] });
    expect(read.model).toEqual(model);
  }, 120_000);

  it("room-rejoin-review previews both restroom deletions and the A-103 split on a fresh Showcase without edits", async () => {
    const model = freshShowcase();
    const read = await runScriptThroughCoreTools(model, KIT_EXAMPLE_SOURCES["room-rejoin-review"]!, {
      repoRoot: REPO_ROOT, values: { showcase: true }, apply: false, acceptReports: true,
    });
    expect(read.checked.findings).toEqual([]);
    expect(read.applied).toBeNull();
    expect(read.preview).not.toHaveProperty("apply_with");
    expect(read.preview).toMatchObject({ status: "reported", report: [
      { value: { status: "refused", spaceId: "sp-102" } },
      { value: { status: "refused", spaceId: "sp-202" } },
      { value: {
        status: "would_rejoin", snapshot: { modelId: model.modelId, revision: model.revision },
        parent: { id: "sp-219", number: "219" }, removedChildren: { total: 2, shown: ["sp-219a", "sp-219b"] },
        references: { left: 0, total: 2, shown: [
          { id: "dc-zone-219-lights", targetId: "sp-219a", effect: "would_remove_membership" },
          { id: "dc-zone-219-lights", targetId: "sp-219b", effect: "would_remove_membership" },
        ] },
      } },
    ] });
    expect(read.model).toEqual(model);
  }, 120_000);

  it("room-rejoin-review adds a work note when Showcase requires strict provenance", async () => {
    const { model } = await runExample(KIT_EXAMPLE_SOURCES["room-rejoin-review"] ?? "", {
      repoRoot: REPO_ROOT, start: freshShowcase("room-rejoin-showcase"),
    });
    expect(model.settings.strictProvenance).toBe(true);
    expect(model.elements["demo-room-rejoin"]).toMatchObject({ kind: "space" });
    expect(ofKind(model, "determination")).toContainEqual(expect.objectContaining({
      determination: expect.objectContaining({
        key: "script.change_note",
        publicNote: "Draw a synthetic room and split it in two, so a second run can review rejoining it.",
      }),
    }));
  }, 120_000);

  it("piece-mark-schedule: one row per mark with the summed length and volume of its pieces, not <varies>", async () => {
    const { model, label, report } = await run("piece-mark-schedule");
    expect(ofKind(model, "column")).toHaveLength(6);
    expect(ofKind(model, "view").find((e) => field(e, "name") === "Precast Piece Marks")).toMatchObject({ props: { scheduleV2: {
      itemize: false, grandTotals: true, groups: [expect.objectContaining({ path: "mark" })],
      columns: [{ id: "mark", kind: "field", path: "mark" }, { id: "qto_length", kind: "field", path: "qto.length", total: true }, { id: "qto_volume", kind: "field", path: "qto.volume", total: true }],
    } } });
    // PC-1 is four 24 x 24 in. pieces, one an inch taller: 4 x 4 sq ft x 12 ft + 4 sq ft x 1/12 ft = 192.3 cu ft.
    expect(report).toEqual([{ label: "Piece marks", value: {
      rows: [{ mark: "PC-1", count: 4, length: "48'-1\"", volume: "192.3 ft³" }, { mark: "PC-2", count: 2, length: "20'-0\"", volume: "80.0 ft³" }],
      totalVolume: expect.closeTo((192 + 1 / 3 + 80) * 0.3048 ** 3, 9),
    } }]);
    expect(label).toBe("Create a precast piece-mark schedule");
  }, 120_000);

  it("guarded-space-redraw reviews Showcase scope without editing", async () => {
    const example = KIT_EXAMPLE_SOURCES["guarded-space-redraw"]!;
    const result = await runExample(example, { repoRoot: REPO_ROOT, start: freshShowcase("guarded-redraw") });
    expect(result.steps).toBe(0);
    expect(result.report).toMatchObject([
      { label: "Out-of-region proposal", value: { state: "refused" } },
      { label: "Selected native redraw", value: { state: "reviewed", changedIds: ["sp-105"], keptIds: ["sp-102"] } },
    ]);
  }, 120_000);

  it("small-office: two floors of walls, doors, windows, rooms from the walls, and a plan sheet each", async () => {
    const { model: m, label } = await run("small-office");
    expect(ofKind(m, "level")).toHaveLength(2);
    expect(ofKind(m, "wall")).toHaveLength(12);
    expect(ofKind(m, "space").map((s) => field<string>(s, "name")).sort()).toEqual(["Conference", "Conference", "Office", "Office", "Open office", "Open office"]);
    for (const s of ofKind(m, "space")) expect(field<{ kind: string }>(s, "bounds")?.kind).toBe("bounded");
    const openings = ofKind(m, "opening");
    expect(openings.filter((o) => field<string>(o, "openingType") === "window")).toHaveLength(6);
    expect(openings.filter((o) => field<string>(o, "openingType") === "door")).toHaveLength(5);
    expect(ofKind(m, "sheet").map((s) => field<string>(s, "number")).sort()).toEqual(["A-101", "A-102"]);
    expect(ofKind(m, "viewport")).toHaveLength(2);
    expect(label).toMatch(/^Small office/);
  }, 120_000);

  it("issue-variants: builds a synthetic review source without issuing either variant", async () => {
    const result = await run("issue-variants");
    expect(ofKind(result.model, "sheet").map((row) => field<string>(row, "number")).sort()).toEqual(["G-993", "G-994"]);
    expect(ofKind(result.model, "wall")).toHaveLength(2);
    expect(result.label).toBe("Build a synthetic source for two issue variants");
  });
  it("phase-readiness: places one synthetic copy of the exact-handoff report", async () => {
    const result = await run("phase-readiness");
    expect(result.steps).toBe(3);
    expect(ofKind(result.model, "sheet").map((row) => field<string>(row, "number"))).toEqual(["G-961"]);
    expect(result.label).toBe("Show the reviewed basis and pending consultant handoff");
    expect(JSON.stringify(result.model.elements)).toContain("Independent field check — ready");
    expect(JSON.stringify(result.model.elements)).toContain("Consultant services — blocked (waiting for exact handoff receipt)");
  }, 120_000);

  it("small-office: IFC 4.3 preserves the storeys, typed walls and room identities", async () => {
    const { model } = await run("small-office");
    const { text } = exportIfc({
      model,
      project: { id: "small-office", name: "Small office", number: "001" },
      timeStamp: "2026-01-01T00:00:00Z",
    });
    const file = readStep(text);
    const entities = [...file.entities.values()];
    const stringValue = (arg: StepToken | undefined) => arg?.kind === "string" ? arg.value : undefined;

    expect(file.schemas).toEqual(["IFC4X3_ADD2"]);
    expect(danglingReferences(file)).toEqual([]);
    expect(entityCounts(file)).toMatchObject({ IFCBUILDINGSTOREY: 2, IFCWALL: 12, IFCSPACE: 6 });

    const storeys = entities.filter((entity) => entity.type === "IFCBUILDINGSTOREY");
    expect(storeys.map((storey) => stringValue(storey.args[2])).sort()).toEqual(["Level 1", "Level 2"]);

    const rooms = entities.filter((entity) => entity.type === "IFCSPACE");
    // IfcSpace uses Name for the room number and LongName for its display name.
    const identities = rooms.map((room) => [stringValue(room.args[2]), stringValue(room.args[7])]);
    expect(identities).toEqual(expect.arrayContaining([
      ["101", "Open office"], ["102", "Conference"], ["103", "Office"],
      ["201", "Open office"], ["202", "Conference"], ["203", "Office"],
    ]));
  }, 120_000);

  it("rfi-drawing-references: an RFI pinned to a footing that names detail 4 on S-RFI-501", async () => {
    const { model: m } = await run("rfi-drawing-references");
    const q = ofKind(m, "question")[0];
    expect(field<string>(q, "number")).toBe("RFI-D12");
    const anchor = field<{ elementIds: string[]; documentRefs?: { kind: string; id: string; detail?: string }[] }>(q, "anchor");
    const footing = ofKind(m, "component").find((part) => field<string>(part, "category") === "footing");
    expect(footing).toBeDefined();
    expect(anchor?.elementIds).toEqual([footing?.id]);
    const sheet = ofKind(m, "sheet").find((s) => field<string>(s, "number") === "S-RFI-501");
    expect(sheet).toBeDefined();
    expect(anchor?.documentRefs).toEqual([{ kind: "detail", id: sheet?.id, detail: "4" }]);
  }, 120_000);

  it("piles-and-pile-caps: a column on a pile cap over four piles, written as IfcFooting PILE_CAP and IfcPile", async () => {
    const { model: m, label } = await run("piles-and-pile-caps");
    const components = ofKind(m, "component");
    expect(components.filter((c) => field<string>(c, "classId") === "struct.pile_cap")).toHaveLength(1);
    expect(components.filter((c) => field<string>(c, "category") === "pile")).toHaveLength(4);
    expect(ofKind(m, "column")).toHaveLength(1);
    const seat = { kind: "point", offsetMm: -8 * 25.4 };
    expect(ofKind(m, "column")[0]).toMatchObject({ placement: seat });
    expect(components.find((c) => field<string>(c, "classId") === "struct.pile_cap")).toMatchObject({ placement: seat });
    expect(label).toBe("Put a column on a pile cap over four piles");
    const file = readStep(exportIfc({ model: m, project: { id: "piles-and-pile-caps", name: "Piles" }, timeStamp: "2026-01-01T00:00:00Z" }).text);
    expect(danglingReferences(file)).toEqual([]);
    expect(entityCounts(file)).toMatchObject({ IFCPILE: 4, IFCFOOTING: 1, IFCCOLUMN: 1 });
    const footing = [...file.entities.values()].find((e) => e.type === "IFCFOOTING");
    expect(footing?.args[8]).toEqual({ kind: "enum", value: "PILE_CAP" });
  }, 120_000);

  it("foundation-pedestals: two pedestals (square and round) on pad footings under columns, written as IfcFooting PEDESTAL", async () => {
    const { model: m, label } = await run("foundation-pedestals");
    const components = ofKind(m, "component");
    const pedestals = components.filter((c) => field<string>(c, "classId") === "struct.pedestal");
    expect(pedestals).toHaveLength(2);
    expect(components.filter((c) => field<string>(c, "classId") === "struct.footing_pad")).toHaveLength(2);
    // One square pedestal (the default: no shape value stored) and one round. Array sort always puts undefined last.
    expect(pedestals.map((p) => field<Record<string, unknown>>(p, "values")?.["struct.pedestal_shape"]).sort()).toEqual(["round", undefined]);
    expect(ofKind(m, "column")).toHaveLength(2);
    expect(label).toBe("Put pedestals on two pad footings under steel columns");
    const file = readStep(exportIfc({ model: m, project: { id: "foundation-pedestals", name: "Pedestals" }, timeStamp: "2026-01-01T00:00:00Z" }).text);
    expect(danglingReferences(file)).toEqual([]);
    expect(entityCounts(file)).toMatchObject({ IFCFOOTING: 4, IFCCOLUMN: 2 });
    const types = [...file.entities.values()].filter((e) => e.type === "IFCFOOTING").map((e) => e.args[8]);
    expect(types.filter((t) => (t as { value?: string })?.value === "USERDEFINED")).toHaveLength(2);
  }, 120_000);

  it("polygon-footings-join: two overlapping footings joined into one L, written as IfcFooting with an L-shaped body", async () => {
    const { model: m } = await run("polygon-footings-join");
    const footings = ofKind(m, "component").filter((c) => field<string>(c, "category") === "footing");
    // The joined footing (F1, absorbing F2), a footing drawn as an L (F3) and a stepped footing (F4, absorbing the 24 in. F5).
    expect(footings).toHaveLength(3);
    for (const f of footings) expect(field<Record<string, unknown>>(f, "values")?.["struct.footing_outline"]).toEqual(expect.any(String));
    expect(footings.map((f) => field<Record<string, unknown>>(f, "values")?.["struct.footing_joined_from"]).filter(Boolean)).toEqual(["F2", "F5"]);
    const stepped = footings.find((f) => field<Record<string, unknown>>(f, "values")?.["struct.footing_steps"] !== undefined);
    expect(field<Record<string, unknown>>(stepped, "values")?.mark).toBe("F4");
    const file = readStep(exportIfc({ model: m, project: { id: "polygon-footings-join", name: "L footing" }, timeStamp: "2026-01-01T00:00:00Z" }).text);
    expect(danglingReferences(file)).toEqual([]);
    expect(entityCounts(file)).toMatchObject({ IFCFOOTING: 3 });
    expect(entityCounts(file).IFCARBITRARYCLOSEDPROFILEDEF ?? 0).toBeGreaterThanOrEqual(1);
  }, 120_000);

  it("strip-to-pad-footing: three strips linked to one pad, each keeping its own footing and none counting the concrete under the pad", async () => {
    const { model: m } = await run("strip-to-pad-footing");
    const footings = ofKind(m, "component").filter((c) => field<string>(c, "category") === "footing");
    expect(footings.map((f) => field<Record<string, unknown>>(f, "values")?.mark).sort()).toEqual(["F1", "WF1", "WF2", "WF3"]);
    const linked = footings.filter((f) => field<Record<string, unknown>>(f, "values")?.["struct.footing_butts_to"] !== undefined);
    expect(linked).toHaveLength(3);
    const file = readStep(exportIfc({ model: m, project: { id: "strip-to-pad-footing", name: "Strip to pad" }, timeStamp: "2026-01-01T00:00:00Z" }).text);
    expect(danglingReferences(file)).toEqual([]);
    expect(entityCounts(file)).toMatchObject({ IFCFOOTING: 4 });
  }, 120_000);

  it("rooftop-unit: the unit on the roof, ducts sized from airflow down into the rooms, tagged, and scheduled", async () => {
    const { model: m, label } = await run("rooftop-unit");
    const unit = ofKind(m, "part").find((p) => field<string>(p, "mark") === "RTU-1");
    expect(unit).toBeDefined();
    const ducts = ofKind(m, "run_segment");
    // Supply and return each start on the unit's connector of the same name.
    const starts = ducts.map((d) => field<{ start?: { elementId: string; port: string } }>(d, "links")?.start).filter((l) => l?.elementId === unit?.id);
    expect(starts.map((l) => l?.port).sort()).toEqual(["return", "supply"]);
    // 4000 CFM at 12 in deep: wider than the 20 in a guess would give.
    for (const d of ducts) expect(field<{ width: number; height: number }>(d, "size")?.width ?? 0).toBeGreaterThan(20 * 25.4);
    const tags = ofKind(m, "drawing_item").filter((i) => field<string>(i, "shape") === "tag");
    expect(tags.length).toBeGreaterThanOrEqual(2);
    expect(ofKind(m, "view").some((v) => field<string>(v, "viewType") === "schedule")).toBe(true);
    expect(ofKind(m, "sheet").map((s) => field<string>(s, "number")).sort()).toEqual(["M-101", "M-601"]);
    expect(label).toMatch(/^RTU-1 \(4000 CFM\) with \d+x12 supply and return ducts at \d+ fpm$/);
  }, 120_000);

  it("plumbing-riser: fixtures on two floors, a code-sized stack and sloped building drain, connected and tagged", async () => {
    const { model: m, label } = await run("plumbing-riser");
    expect(ofKind(m, "part").filter((p) => /plumbing-(wc|lavatory)/.test(String(field<string>(p, "typeId"))))).toHaveLength(8);
    const pipes = ofKind(m, "run_segment") as unknown as { systemId: string; start: { z: number }; end: { z: number }; size: { nominalMm: number } }[];
    const drains = pipes.filter((p) => p.systemId === "san-1");
    // The building drain and branches fall.
    expect(drains.some((p) => p.start.z - p.end.z > 100)).toBe(true);
    // Branch, stack and drain are the 3 in a water closet needs; the arms to each fixture are its own connection
    // size (3 in water closets, 1-1/4 in lavatories), so nothing else appears.
    const sizes = [...new Set(drains.map((p) => Math.round(p.size.nominalMm * 100) / 100))].sort((a, b) => a - b);
    expect(sizes).toEqual([31.75, 76.2]);
    // Every fixture is vented: each one's vent connector has a pipe on it.
    expect(pipes.some((p) => p.systemId === "vent-1")).toBe(true);
    const tag = ofKind(m, "drawing_item").find((i) => field<string>(i, "shape") === "tag");
    const drainTag = tag?.kind === "drawing_item" ? tag.tag : undefined;
    if (!drainTag) throw new Error("Expected a tag on the building drain");
    expect(drainTag.fields).toEqual(["pipe.size", "pipe.slope", "pipe.carries.dfu"]);
    expect(fieldText(m.elements, drainTag.elementId, "pipe.carries.dfu")).toBe("20");
    expect(fieldText(m.elements, drainTag.elementId, "pipe.flow")).toBe("20 DFU");
    expect(label).toBe("Riser: 20 DFU, 3 in branches, 3 in stack, 3 in building drain at 1/4 in per ft, 9 gpm water demand");
  }, 120_000);

  it("riser-datum-taps: the riser runs through the beam datum as one piece and a branch is tapped 6 in. above it (#1251)", async () => {
    const r = await run("riser-datum-taps");
    const value = r.report?.find((x) => x.label === "Riser through the beam datum")?.value as { beamDatumIsStory: boolean; pipeRackIsStory: boolean; riserPieces: number; riserFloors: string[]; branchHostedOn: string } | undefined;
    expect(value).toEqual({ beamDatumIsStory: false, pipeRackIsStory: false, riserPieces: 2, riserFloors: ["Level 1", "Level 2"], branchHostedOn: "demo-riser-datum-s2" });
    const m = r.model;
    expect(field<boolean>(ofKind(m, "level").find((l) => field<string>(l, "name") === "Pipe Rack"), "buildingStory")).toBe(false);
    // The tap sits on the piece through the datum, and nothing about it is out of place.
    const tap = ofKind(m, "run_fitting").find((f) => field<{ segmentId: string }>(f, "host")?.segmentId === "demo-riser-datum-s2");
    expect(tap).toBeDefined();
  }, 120_000);

  it("rated-wall-elevations on Showcase reports the barrier on the tap leg, not the low wall", async () => {
    const start = freshShowcase();
    const r = await runExample(KIT_EXAMPLE_SOURCES["rated-wall-elevations"] ?? "", { repoRoot: REPO_ROOT, start });
    const findings = r.report?.find(row => row.label === "M-204 rated crossings")?.value;
    expect(findings).toEqual([expect.objectContaining({ elements: ["m204-barrier", "m204-tap-1-s1"] })]);
    expect(r.model.revision).toBe(start.revision);
  }, 120_000);

  it("stack-schedule on Showcase: each stack's DFU once, building stories only (#1289, #1290, #1291)", async () => {
    const r = await runExample(KIT_EXAMPLE_SOURCES["stack-schedule"] ?? "", { repoRoot: REPO_ROOT, start: freshShowcase() });
    const stacks = r.report?.find((x) => x.label === "Stacks")?.value as { system: string; levels: string; floors: string; dfu: string; pieces: number }[] | undefined;
    if (!stacks) throw new Error("Expected the stack rows");
    // The Level 1 sanitary stack prints its own 17 DFU; no range reaches the L1 Ceiling or Roof datums.
    expect(stacks).toContainEqual(expect.objectContaining({ system: "Sanitary", levels: "Level 1", floors: "1", dfu: "17.0 DFU" }));
    expect(stacks.some((s) => /Ceiling|Roof/.test(s.levels))).toBe(false);
    expect(r.report?.find((x) => x.label === "DFU total, each stack once")?.value).toBe("19.0 DFU");
    expect(r.report?.find((x) => x.label === "Datum levels (not floors)")?.value).toEqual(["L1 Ceiling", "Roof"]);
    expect(r.model.elements["sched-stack-dfu"]).toMatchObject({ kind: "view", viewType: "schedule" });
  }, 120_000);

  it("schedule-pick-values on Showcase: in keeps the picked stacks, not_in the others (#1296)", async () => {
    const r = await runExample(KIT_EXAMPLE_SOURCES["schedule-pick-values"] ?? "", { repoRoot: REPO_ROOT, start: freshShowcase() });
    expect(r.report?.find((x) => x.label === "Picked stacks")?.value).toEqual(["1", "3"]);
    const others = r.report?.find((x) => x.label === "Other stacks")?.value as string[];
    expect(others).toContain("2");
    expect(others.filter((n) => n === "1" || n === "3" || !n)).toEqual([]);
    const saved = r.model.elements["sched-picked-stacks"];
    expect(saved?.kind === "view" && saved.props?.scheduleV2?.showAutoCount).toBe(false);
    expect(saved?.kind === "view" ? saved.props?.scheduleV2?.filters : null).toEqual([{ path: "stack.number", op: "in", value: ["1", "3"] }]);
  }, 120_000);

  it("schedule-stored-values: a schedule reads the values a script stored on its beams, and follows a change", async () => {
    const r = await run("schedule-stored-values");
    const rows = (label: string) => r.report?.find((x) => x.label === label)?.value;
    expect(rows("As stored")).toEqual([["SB-1", "Shop", 10, true], ["SB-3", "Shop", 8, false], ["SB-2", "Field", 2.5, false]]);
    expect(rows("After SB-2 changed")).toEqual([["SB-2", "Field", 12, true], ["SB-1", "Shop", 10, true], ["SB-3", "Shop", 8, false]]);
    expect(r.model.elements["sched-stored-values"]).toMatchObject({ kind: "view", viewType: "schedule" });
  }, 120_000);

  it("riser-trap-arm: a side branch off a vertical riser with no height takes the waste's height and falls to its tee (#1243)", async () => {
    const r = await run("riser-trap-arm");
    const value = r.report?.find((x) => x.label === "riser-trap-arm")?.value as { tee: { label: string } | null; wasteHeightMm: number; teeHeightMm: number; fallIn: number } | undefined;
    if (!value) throw new Error("Expected the riser-trap-arm report");
    expect(value.tee?.label).toBe("Sanitary tee");
    // The waste of builtin:lavatory-wall@1 placed on the floor; the arm meets it there.
    expect(value.wasteHeightMm).toBeCloseTo(613.6, 1);
    // 4 ft at 1/4 in. per ft, less the riser's half width: about an inch below the waste.
    expect(value.teeHeightMm).toBeLessThan(value.wasteHeightMm);
    expect(value.fallIn).toBeGreaterThan(0.75);
    expect(value.fallIn).toBeLessThanOrEqual(1);
    const lav = ofKind(r.model, "part").find((p) => field<string>(p, "mark") === "LAV-R");
    expect(lav && runNeighbours(r.model.elements, `${lav.id}#waste`).length).toBeGreaterThan(0);
    expect(r.label).toBe("LAV-R's trap arm off the 2 in. riser at the waste's height, falling 1/4 in. per ft to the tee");
  }, 120_000);

  it("commercial-kitchen-dwv-grease: sanitary, grease and clear-water drains kept apart, and every fixture vented", async () => {
    const { model: m } = await run("commercial-kitchen-dwv-grease");
    const pipes = ofKind(m, "run_segment") as unknown as { systemId: string }[];
    expect([...new Set(pipes.map((p) => p.systemId))].sort()).toEqual(["gw-1", "iw-1", "san-1", "vent-1"]);
    // Each of the eight fixtures, the floor sinks and floor drain too, has its vent connector joined.
    const fixtures = ofKind(m, "part").filter((p) => /^(WC|L|SK|FS|MS|FD)-/.test(String(field<string>(p, "mark"))));
    expect(fixtures).toHaveLength(8);
    const unvented = fixtures.filter((f) => !runNeighbours(m.elements, `${f.id}#v`).some((nb) => field<string>(m.elements[nb], "systemId") === "vent-1"));
    expect(unvented.map((f) => field<string>(f, "mark"))).toEqual([]);
  }, 120_000);

  it("cleanout-equivalents: proposes exactly what the cleanout check flags, crediting fixture traps, and the check is then clear (#1301, #1302)", async () => {
    const r = await run("cleanout-equivalents");
    const value = (r.report?.find((x) => x.label === "Cleanouts")?.value ?? {}) as { checkBefore?: string[]; proposed?: string[]; placed?: string[]; checkAfter?: number; rules?: Record<string, unknown> };
    expect(r.label).toBe("2 cleanouts proposed; 0 still flagged");
    expect(value.checkBefore?.join(" | ")).toMatch(/708\.1\.3.*\| .*708\.1\.4/);
    expect(value.proposed?.map((p) => p.split(":")[0]).sort()).toEqual(["direction_change", "sewer_connection"]);
    expect(value.placed?.every((id) => id.endsWith("-part"))).toBe(true);
    expect(value.checkAfter).toBe(0);
    expect(value.rules).toMatchObject({ requireAtStackBase: false, requireAtUpperEnd: false, creditEquivalents: true, directionChangeRunFt: 40 });
    const placed = (value.placed ?? []).map((id) => field<string>(r.model.elements[id], "typeId"));
    expect(placed.sort()).toEqual(["plumbing.cleanout_inline.pvc.0200", "plumbing.cleanout_inline.pvc.0400"]);
  }, 120_000);

  it("plumbing-venting-check: the venting rules run by name; a floor drain 6 ft from its wet vent passes, 10 ft is reported (#1128)", async () => {
    const value = (r: ExampleRun) => (r.report?.find((x) => x.label === "Venting check")?.value ?? {}) as { rules?: string[]; findings?: number; byRule?: Record<string, number>; messages?: string[]; trapToVentMaxFtByTrapIn?: Record<string, number> };
    const pass = await run("plumbing-venting-check");
    expect(pass.label).toBe("Bathroom group on a wet vent: venting rules pass");
    // checks.rules found the venting rules, the new ones among them, and onlyRules ran those alone.
    expect(value(pass).rules).toEqual(expect.arrayContaining(["unvented-fixture-trap", "trap-arm-length", "trap-arm-fall", "fixture-drain-vertical-before-vent", "wet-vent-order", "wet-vent-connections", "dry-vent-rise", "vent-drain-back", "air-admittance-valve-check", "vent-roof-terminal", "vent-header-sizing"]));
    expect(value(pass)).toMatchObject({ findings: 0, byRule: {}, trapToVentMaxFtByTrapIn: { "1.25": 5, "1.5": 6, "2": 8, "3": 12, "4": 16 } });
    // The lavatory's vent is joined, and the water closet and floor drain have none of their own: the branch vents them.
    const joined = (id: string) => runNeighbours(pass.model.elements, `${id}#v`).length > 0;
    expect([joined("venting-check-lav"), joined("venting-check-wc"), joined("venting-check-fd")]).toEqual([true, false, false]);

    // The same script with the floor drain 10 ft from the branch: a 2 in. trap is allowed 8 ft (IPC Table 909.1), and 10 ft at 1/4 in. per ft falls 2-1/2 in.
    const far = await runExample((KIT_EXAMPLE_SOURCES["plumbing-venting-check"] ?? "").replace("default: ft(6)", "default: ft(10)"), { repoRoot: REPO_ROOT, modelId: "plumbing-venting-check-far" });
    expect(far.label).toBe("Bathroom group on a wet vent: 2 venting finding(s)");
    expect(value(far).byRule).toEqual({ "trap-arm-length": 1, "trap-arm-fall": 1 });
    expect(value(far).messages?.join(" | ")).toMatch(/VC-FD1 .*2 in\. trap allows 8 ft \(IPC Table 909\.1\)/);
  }, 120_000);

  it("door-clearance-mep: a drain stack in front of an exterior door is an error; a pipe above the head and a sink beside it are clear", async () => {
    type Out = { findings?: { severity: string; elements: string[]; message: string }[]; ibc?: string[]; landing60in?: string[]; linkedDoors?: number; parameters?: { name: string; value: unknown }[] };
    const r = await run("door-clearance-mep");
    const out = (r.report?.find((x) => x.label === "Door clearance")?.value ?? {}) as Out;
    expect(r.label).toMatch(/^Door DC-1: [1-9]\d* clearance finding\(s\) on the drain stack and one on the low beam\. Overhead pipe and sink clear$/);
    const beam = ofKind(r.model, "beam").find((b) => b.kind === "beam" && b.values?.mark === "DC-B1");
    expect(beam).toBeDefined();
    expect(out.findings?.some(f => f.elements.includes(beam!.id))).toBe(true);
    const door = ofKind(r.model, "opening").find((o) => field<string>(o, "mark") === "DC-1");
    expect(door).toBeDefined();
    expect(out.findings?.length).toBeGreaterThan(0);
    for (const f of out.findings ?? []) {
      expect(f).toMatchObject({ severity: "error" });
      expect(f.elements).toContain(door?.id);
      expect(f.message).toMatch(/Door DC-1 \(exterior\).*landing.*IRC R311\.3\/VRC 36 in\./);
    }
    expect(out.ibc?.join(" | ")).toMatch(/2021 IBC 1010\.1\.5\/VCC 44 in\./);
    expect(out.landing60in?.join(" | ")).toMatch(/60 in\. set/);
    expect(out.linkedDoors).toBe(0);
    expect(out.parameters?.map((p) => p.name)).toEqual(["code_basis", "landing_depth_in", "width_allowance_in"]);
  }, 120_000);

  it("title-block-fit: long values wrap to fit and pass Print Proof; a value too long for any slot and a plan under the title block are reported", async () => {
    const r = await run("title-block-fit");
    expect(r.label).toBe("Fit long title block values and proof the sheets");
    const value = r.report?.find((x) => x.label.startsWith("S-611:"))?.value as { fits: { findings: string[] }; tooLong: { findings: string[]; messages: string[] } };
    expect(value.fits.findings).toEqual([]);
    expect(value.tooLong).toMatchObject({ counts: { title_block_overflow: 1, viewport_overhang: 1 } });
    expect(value.tooLong.findings).toEqual(["title_block_overflow", "viewport_overhang"]);
    expect(value.tooLong.messages[0]).toMatch(/title block client .* does not fit its 3\.701" slot even at 0\.071" text/);
    expect(ofKind(r.model, "sheet").map((s) => field<string>(s, "number")).sort()).toEqual(["S-611", "S-612"]);
  }, 120_000);

  it("sheet-layout-edits: a viewport moved down the sheet (top-left frame), a static table's rows edited, a sheet note, and the custom title block reported", async () => {
    const r = await run("sheet-layout-edits");
    expect(r.label).toBe("Lay out a sheet, move its plan, edit its table and note the frame");
    const sheet = ofKind(r.model, "sheet").find((s) => field<string>(s, "number") === "G-062");
    expect(sheet).toBeDefined();
    const vps = ofKind(r.model, "viewport").filter((v) => field<string>(v, "sheetId") === sheet?.id);
    const plan = vps.find((v) => field<string>(v, "viewId") === ofKind(r.model, "view").find((x) => field<string>(x, "name") === "Level 1 - Key Plan (Sheet Edits)")?.id);
    // Placed at (250, 200) and moved by (+40, +60): y grew, so it sits LOWER on the sheet.
    expect(field<{ x: number; y: number }>(plan, "center")).toEqual({ x: 290, y: 260 });
    const table = ofKind(r.model, "view").find((x) => field<string>(x, "name") === "DESIGN CRITERIA (SHEET EDITS)");
    const rows = field<{ scheduleV2: { source: { rows: Record<string, string>[] } } }>(table, "props")?.scheduleV2.source.rows;
    expect(rows).toEqual([
      { item: "Climate Zone", value: "4A" },
      { item: "Occupancy", value: "B (business)" },
      { item: "Energy Code", value: "IECC 2021" },
    ]);
    const notes = ofKind(r.model, "drawing_item").filter((d) => field<string>(d, "ownerId") === sheet?.id && field<string>(d, "shape") === "text");
    expect(notes).toHaveLength(1);
    const value = r.report?.find((x) => x.label.startsWith("G-062:"))?.value as { sheet: { titleBlock: string; titleBlockSource: string; viewports: number } };
    expect(value.sheet.titleBlockSource).toBe("library");
    expect(value.sheet.titleBlock).not.toBe("arch_d_mutinybim");
    expect(value.sheet.viewports).toBe(2);
  }, 120_000);

  it("duct-riser-opposed-branches: unit exhaust branches leave a shaft riser north and south at one height; an opposed pair on a level main is a warning (#1247)", async () => {
    const r = await run("duct-riser-opposed-branches");
    const value = (r.report?.find((x) => x.label === "routed")?.value ?? {}) as { opposedTakeoffWarnings?: number; messages?: string[] };
    // Three takeoffs at 8'-6" on the riser (north, south, east), none refused, and the riser's takeoffs draw no warning.
    const onRiser = ofKind(r.model, "run_fitting").filter((f) => field<{ segmentId: string }>(f, "host")?.segmentId === "ea-riser-s1");
    expect(onRiser).toHaveLength(3);
    expect(new Set(onRiser.map((f) => field<{ s: number }>(f, "host")?.s)).size).toBe(1);
    expect(value.opposedTakeoffWarnings).toBe(1);
    expect(value.messages?.[0]).toMatch(/^Opposed takeoffs 0'-0" apart on .*12"x8" exhaust air duct/);
    expect(r.label).toBe(`Shaft riser: unit 1 north and unit 2 south at 8'-6"; 1 opposed-takeoff warning(s) on the level main`);
  }, 120_000);

  it("short-leg-elbows: a short round jog on smooth r/D 1 elbows; the system's own elbows are refused naming them; unvaned mitred elbows carry a preview warning", async () => {
    const r = await run("short-leg-elbows");
    const placed = r.report?.find((x) => x.label === "Elbows placed")?.value;
    expect(placed).toEqual([{ id: "oa-jog-f1", family: "duct.elbow.round_smooth", r_over_d: 1 }, { id: "oa-jog-f2", family: "duct.elbow.round_smooth", r_over_d: 1 }]);
    expect(r.report?.some((x) => x.label.startsWith("Warning"))).toBe(false);
    const source = KIT_EXAMPLE_SOURCES["short-leg-elbows"] ?? "";
    const system = await runScriptThroughCoreTools(starterModel("short-leg-system"), source, { repoRoot: REPO_ROOT, apply: false, values: { elbow: "system" } });
    expect(JSON.stringify(system.preview)).toContain(`fittings: { elbow_round: { family: \\"duct.elbow.round_smooth\\", params: { r_over_w: 1 } } } (Smooth round elbow) leaves room.`);
    const mitred = await runScriptThroughCoreTools(starterModel("short-leg-mitred"), source, { repoRoot: REPO_ROOT, apply: false, values: { elbow: "mitred" } });
    expect(mitred.preview).toMatchObject({ status: "previewed" });
    const warning = (mitred.preview?.report as readonly { label: string; value: unknown }[] | undefined)?.find((x) => x.label.startsWith("Warning"));
    expect(warning?.label).toBe("Warning: step 1 (route_run) made a last-resort fitting");
    expect(warning?.value).toMatch(/^Warning: oa-jog-f1 and oa-jog-f2 are Mitred elbow, no vanes, a last resort: an unvaned mitred elbow can have high pressure loss at 90°/);
  }, 120_000);

  it("cap-open-duct-riser: an open riser foot capped in place, a dead leg capped at its tap's end clearance, one trimmed to a height and capped (#1345)", async () => {
    const r = await run("cap-open-duct-riser");
    const value = (r.report?.find((x) => x.label === "capped")?.value ?? {}) as { openFeetBefore?: number; openFeetAfter?: number; footMm?: Record<string, number> };
    expect(value).toEqual({ openFeetBefore: 3, openFeetAfter: 0, footMm: { a: 305, b: 614, c: 610 } });
    const seg = (id: string) => r.model.elements[id] as unknown as { start: { z: number }; end: { z: number }; links: { start?: { elementId: string }; end?: { elementId: string } }; branches: string[] };
    for (const name of ["a", "b", "c"]) {
      const piece = seg(`demo-oa-${name}-s1`);
      const foot = piece.start.z < piece.end.z ? "start" : "end";
      const cap = r.model.elements[piece.links[foot]?.elementId ?? ""];
      expect(field<string>(cap, "fittingType")).toBe("cap");
      // The tap stays on the riser, clear of the capped end.
      expect(piece.branches).toHaveLength(1);
    }
    // A was capped where it was: its foot still at 1 ft. B stops at the tap (3 ft) less the 300 mm end clearance.
    const b = seg("demo-oa-b-s1");
    const tapB = r.model.elements[b.branches[0]!];
    expect(field<{ z: number }>(tapB, "position")!.z - Math.min(b.start.z, b.end.z)).toBeCloseTo(300, 0);
    expect(r.label).toBe("Capped 3 open riser feet: A in place, B at its tap's end clearance, C at the height given");
  }, 120_000);

  it("unit-drop-to-fitting: each rectangular drop between a unit's opening and the box below covers both openings, square and turned 30°", async () => {
    const r = await run("unit-drop-to-fitting");
    const reported = (r.report?.find((x) => x.label === "Drop sections against the unit openings")?.value ?? []) as readonly { unit: string; segment: string; turnedDeg: number; ductWidthAxis: { x: number; y: number }; matches: boolean }[];
    expect(reported.map((d) => [d.unit, d.segment, d.turnedDeg, d.matches])).toEqual([["RTU-1", "sa-drop-1-s1", 0, true], ["RTU-2", "sa-drop-2-s1", 30, true]]);
    expect(reported[0]?.ductWidthAxis).toMatchObject({ x: 1, y: 0 });
    expect(reported[1]?.ductWidthAxis.x).toBeCloseTo(Math.cos(Math.PI / 6), 5);
    expect(reported[1]?.ductWidthAxis.y).toBeCloseTo(Math.sin(Math.PI / 6), 5);
    const plan = (points: readonly { x: number; y: number }[]) => points.map((q) => `${Math.round(q.x)},${Math.round(q.y)}`).sort();
    for (const n of [1, 2]) {
      const seg = r.model.elements[`sa-drop-${n}-s1`];
      if (seg?.kind !== "run_segment") throw new Error(`drop ${n} is missing`);
      // One plumb piece, joined straight to the two connectors: nothing but the openings says which way it lies.
      expect(ofKind(r.model, "run_fitting")).toHaveLength(0);
      expect(seg.widthAxis).toBeUndefined();
      const ring = segmentRings(r.model.elements, seg).start;
      const drawn = [0, 1, 2, 3].map((k) => ringPoint(ring, Math.PI / 4 + (k * Math.PI) / 2));
      for (const [end, connectorId] of [["start", "supply"], ["end", "feed"]] as const) {
        const link = seg.links[end];
        expect(link?.port).toBe(connectorId);
        const part = r.model.elements[link?.elementId ?? ""];
        const type = part?.kind === "part" ? r.model.elements[part.typeId] : undefined;
        if (part?.kind !== "part" || type?.kind !== "part_type") throw new Error(`drop ${n} ${end} joins no part`);
        const at = partConnector(part, type, connectorId)!;
        // The opening's corners from the part alone: 24" along its own +X, 12" across, turned with the part.
        const a = (part.rotationDeg * Math.PI) / 180;
        const [ux, uy] = [Math.cos(a), Math.sin(a)];
        const opening = [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([sw, sh]) => ({ x: at.position.x + sw! * 304.8 * ux - sh! * 152.4 * uy, y: at.position.y + sw! * 304.8 * uy + sh! * 152.4 * ux }));
        expect(plan(drawn)).toEqual(plan(opening));
      }
    }
    expect(r.model.elements["sa-drop-2-s1"]).toMatchObject({ kind: "run_segment", size: { shape: "rect", width: 609.6, height: 304.8 } });
  }, 120_000);

  it("copy-to-typical-floors: unit 1B's runs, tap, diffusers and soffit copied to Levels 2 and 3 with links rewired and the main's end open (#1275); unit 1A rejoined to each floor's air handler (#1372)", async () => {
    const r = await run("copy-to-typical-floors");
    const levelOf = (id: string) => field<string>(r.model.elements[id], "levelId");
    // 13 elements per floor: 2 diffusers, the trunk's 2 segments and 2 fittings, the branch's 3 segments and 3 fittings (its tap included), the soffit.
    for (const [token, level] of [["2b", "Level 2"], ["3b", "Level 3"]] as const) {
      const ids = Object.keys(r.model.elements).filter((id) => id.includes(`-${token}-`));
      expect(ids).toHaveLength(13);
      const levelId = ofKind(r.model, "level").find((l) => field<string>(l, "name") === level)?.id;
      expect(new Set(ids.map(levelOf))).toEqual(new Set([levelId]));
      expect(field<{ segmentId: string }>(r.model.elements[`sa-${token}-br-f3`], "host")?.segmentId).toBe(`sa-${token}-trunk-s1`);
      expect(field<{ neck: { elementId: string } }>(r.model.elements[`sd-${token}-1`], "links")?.neck.elementId).toBe(`sa-${token}-trunk-f2`);
      expect(field<{ start?: unknown }>(r.model.elements[`sa-${token}-trunk-s1`], "links")?.start).toBeUndefined();
      expect(field<number>(r.model.elements[`soffit-${token}-1`], "heightMm")).toBeCloseTo(9 * 304.8, 3);
    }
    expect(field<string>(r.model.elements["sd-2b-1"], "mark")).toBe("2B-SD-1");
    expect(field<{ end: { elementId: string } }>(r.model.elements["sa-typical-main-s1"], "links")?.end.elementId).toBe("sa-1b-trunk-s1");
    // #1372: unit 1A, fed from an air handler on every floor, copies with its trunk rejoined to 2A-AH and 3A-AH: zero open ends.
    for (const token of ["2a", "3a"]) {
      expect(field<{ start?: { elementId: string; port: string } }>(r.model.elements[`sa-${token}-trunk-s1`], "links")?.start).toEqual({ elementId: `ah-${token}`, port: "supply" });
      expect(field<Record<string, { elementId: string; port: string }>>(r.model.elements[`ah-${token}`], "links")).toEqual({ supply: { elementId: `sa-${token}-trunk-s1`, port: "start" } });
      expect(field<string>(r.model.elements[`sd-${token}-1`], "mark")).toBe(`${token.toUpperCase()}-SD-1`);
    }
    expect(field<{ supply: { elementId: string } }>(r.model.elements["ah-1a"], "links")?.supply.elementId).toBe("sa-1a-trunk-s1");
    expect(r.label).toBe("Copied units 1B (13 elements, 2 open ends at the shared main) and 1A (5 elements, rejoined to ah-2a and ah-3a, 0 open ends) to Level 2 and Level 3");
  }, 120_000);

  it("change-height: unit 1C's supply tree lowered 250 mm with its tee and registers while the riser shrinks; the Level 2 copy sits 70 mm lower with its riser stretched (#1377)", async () => {
    const r = await run("change-height");
    const z = (id: string) => field<{ z: number }>(r.model.elements[id], "end")!.z;
    const zStart = (id: string) => field<{ z: number }>(r.model.elements[id], "start")!.z;
    const offset = (id: string) => field<number>(r.model.elements[id], "offsetMm")!;
    // Level 1: the tree at 10'-0" less 250 mm; the riser still starts on 1C-AH's supply, 20" up.
    expect(offset("bt-1c")).toBeCloseTo(10 * 304.8 - 250, 3);
    for (const id of ["sr-1c-n", "sr-1c-s", "sr-1c-ne", "sr-1c-se"]) expect(offset(id)).toBeCloseTo(10 * 304.8 - 250, 3);
    expect(zStart("sa-1c-riser-s1")).toBeCloseTo(20 * 25.4, 3);
    expect(field<{ start: { elementId: string } }>(r.model.elements["sa-1c-riser-s1"], "links")?.start.elementId).toBe("ah-1c");
    expect(offset("ah-1c")).toBe(0);
    // Level 2: the copy joined to 2C-AH and 70 mm lower than the source was; its riser stretched to reach it.
    expect(offset("bt-2c")).toBeCloseTo(10 * 304.8 - 70, 3);
    expect(field<{ start: { elementId: string } }>(r.model.elements["sa-2c-riser-s1"], "links")?.start.elementId).toBe("ah-2c");
    // The source riser was 250 mm longer before it was lowered; the copy's is 70 mm shorter than that.
    expect(z("sa-2c-riser-s1") - zStart("sa-2c-riser-s1")).toBeCloseTo(z("sa-1c-riser-s1") + 250 - zStart("sa-1c-riser-s1") - 70, 3);
    expect(r.label).toBe("Lowered unit 1C 250 mm (15 pieces, 5 of them parts; sa-1c-riser-s1 stretched) and copied it to Level 2 70 mm lower (sa-2c-riser-s1 stretched)");
  }, 120_000);

  it("air-schematic-fit: the supply air schematic fits the width asked, with its title and notes, one station per damper and caps with no airflow", async () => {
    const r = await run("air-schematic-fit");
    const els = r.model.elements;
    // The system: six dampers cut into the branches, three capped ends, eight diffusers.
    const dampers = ofKind(r.model, "part").filter((p) => /^fit-vd\d-part$/.test(p.id));
    expect(dampers.map((p) => field<string>(p, "mark")).sort()).toEqual(["VD-F1", "VD-F2", "VD-F3", "VD-F4", "VD-F5", "VD-F6"]);
    expect(ofKind(r.model, "run_fitting").filter((f) => f.id.startsWith("fit-sa-") && field<string>(f, "fittingType") === "cap")).toHaveLength(3);
    expect(ofKind(r.model, "part").filter((p) => /^fit-sd-\d$/.test(p.id))).toHaveLength(8);
    // Three live schematics of it; two placed, each on its own sheet.
    const views = ofKind(r.model, "view").filter((v) => field<{ diagram?: { kind: string } }>(v, "props")?.diagram?.kind === "air_schematic");
    expect(views.map((v) => field<string>(v, "name")).sort()).toEqual(["Supply air schematic, as drawn", "Supply air schematic, fitted", "Supply air schematic, sheet 2 of 2"]);
    const size = (label: string) => r.report?.find((x) => x.label.startsWith(label))?.value as { widthMm: number; heightMm: number; scale: null; placed: { box: { xMm: number; widthMm: number } } | null };
    // As drawn it is wider than the 400 mm asked; fitted it is inside 400 mm plus the 8 mm margin each side.
    expect(size("As drawn").widthMm).toBeGreaterThan(416);
    expect(size("Fitted to 400 mm").widthMm).toBeLessThanOrEqual(416);
    expect(size("Fitted to 400 mm").placed?.box).toMatchObject({ xMm: 40, widthMm: size("Fitted to 400 mm").widthMm });
    expect(size("Sheet 2 of 2").widthMm).toBeLessThan(size("As drawn").widthMm);
    expect(r.report?.find((x) => x.label.startsWith("Sheet M-602"))?.label).toBe("Sheet M-602: 0 frame finding(s)");
    // What the fitted sheet prints: the title, the notes, each mark once, the fraction in plain digits, and no "0 CFM".
    const sheet = ofKind(r.model, "sheet").find((s) => field<string>(s, "number") === "M-602")!;
    const svg = sceneToSvg(buildSheetSceneFor(r.model, sheet.id, { projectName: "Sample" }), { monochrome: true });
    const text = svg.replace(/<[^>]+>/g, "\u0001");
    const flat = svg.replace(/<[^>]+>/g, "").replace(/[\s\u00a0]+/g, " ");
    expect(flat).toContain("SUPPLY AIR SCHEMATICNOTES:1. BALANCE EVERY VOLUME DAMPER TO THE AIRFLOW SHOWN AT ITS DIFFUSER.2. A CAPPED END CARRIES NO AIR.");
    for (let k = 1; k <= 6; k++) expect(text.split(`\u0001VD-F${k}\u0001`).length - 1).toBe(1);
    expect(text.split("\u0001Y-F\u0001").length - 1).toBe(1);
    expect(flat).toContain("13-7/8&quot;x10&quot;");
    expect(text).not.toMatch(/\u00010 CFM\u0001/);
    expect(flat).not.toContain("?");
    expect(els[sheet.id]).toBeDefined();
    expect(r.label).toMatch(/^Air schematic fitted from \d+ mm to \d+ mm wide on M-602; sheet 2 of 2 on M-603$/);
  }, 120_000);

  it("change-level: roof equipment moved down to the lowered roof keeps its ids, cap slab, line set and riser", async () => {
    const r = await run("change-level");
    const els = r.model.elements;
    const low = ofKind(r.model, "level").find((l) => field<string>(l, "name") === "Low Roof")!;
    const l1 = ofKind(r.model, "level").find((l) => field<string>(l, "name") === "Level 1")!;
    for (const id of ["relevel-ef-1", "relevel-hp-1", "relevel-ef-2"]) expect(field<string>(els[id], "levelId")).toBe(low.id);
    // EF-1 stands on the new roof's cap slab; HP-1 keeps its stand, its rotation and the line set it feeds.
    expect(field(els["relevel-ef-1"], "host")).toEqual({ kind: "slab", elementId: "relevel-cap-low" });
    expect(els["relevel-hp-1"]).toMatchObject({ offsetMm: 711, rotationDeg: 90, mark: "HP-1", feeds: ["relevel-ls-1"] });
    expect(els["relevel-ls-1"]).toMatchObject({ kind: "service_link", source: { elementId: "relevel-hp-1" }, members: [{ elementId: "relevel-ah-1" }] });
    // EF-2's riser from the Level 1 grille is 4'-0" shorter at its top and still joined at both ends.
    const riser = ofKind(r.model, "run_segment");
    expect(riser.map((s) => s.id)).toEqual(["relevel-ex-s1"]);
    expect(field<string>(riser[0], "levelId")).toBe(l1.id);
    expect(field<{ z: number }>(riser[0], "start")!.z).toBeCloseTo(9 * 304.8, 3);
    expect(field<{ z: number }>(riser[0], "end")!.z).toBeCloseTo(26 * 304.8, 3);
    expect(field(els["relevel-ef-2"], "links")).toEqual({ inlet: { elementId: "relevel-ex-s1", port: "end" } });
    expect(r.label).toBe("Moved EF-1, HP-1 and EF-2 down to Low Roof (EF-1 at 7925 mm, HP-1 at 8636 mm, EF-2 at 7925 mm); the line set and EF-2's riser stay joined");
  }, 120_000);

  it("air-terminals-and-wall-caps: built-in diffusers, register, filter grille, wall caps and intake hood; a drawn grille with terminal params; the ERV ducted and linked", async () => {
    const r = await run("air-terminals-and-wall-caps");
    const byMark = (mark: string) => ofKind(r.model, "part").find((p) => field<string>(p, "mark") === mark);
    const typeOf = (mark: string) => field<string>(byMark(mark), "typeId");
    expect(typeOf("SD-1")).toBe("builtin:supply-diffuser-12@1");
    expect(typeOf("SD-3")).toBe("builtin:supply-diffuser-10@1");
    expect(typeOf("SR-1")).toBe("builtin:sidewall-register-10x6@1");
    expect(typeOf("RG-1")).toBe("builtin:return-filter-grille-20@1");
    expect(typeOf("WC-1")).toBe("builtin:wall-cap-6@1");
    expect(typeOf("WC-2")).toBe("builtin:dryer-wall-cap-4@1");
    expect(typeOf("IH-1")).toBe("builtin:intake-hood-6@1");
    expect(field<Record<string, unknown>>(byMark("EG-1"), "values")).toEqual({ airflow: 50, room: "Bath" });
    // The caps and hood hang on the facade's outside face; the hood is 19 ft from the ERV's exhaust cap.
    for (const mark of ["WC-1", "WC-2", "IH-1"]) expect(field<{ kind: string; side: number }>(byMark(mark), "host")).toMatchObject({ kind: "wall_face", side: -1 });
    const x = (mark: string) => field<{ x: number }>(byMark(mark), "position")!.x;
    expect(Math.abs(x("WC-1") - x("IH-1"))).toBeCloseTo(19 * 304.8, 0);
    // Every leg carries its terminal's airflow: 100 CFM outdoor air and exhaust, 50 CFM bath exhaust and bedroom supply.
    const flows = (system: string) => ofKind(r.model, "run_segment").filter((s) => field<string>(s, "systemId") === system).map((s) => field<number>(s, "flow"));
    expect(flows("ta-1")).toEqual([50, 50, 50]);
    expect(r.report?.find((x) => x.label === "transfer")?.value).toMatchObject({
      unitId: byMark("TG-1")?.id, systemKind: "mechanical.transfer_air",
      terminals: [{ partId: byMark("TG-2")?.id, flow: 50 }],
      connectedFlow: 50, scheduledFlow: 50, state: "matches",
    });
    expect(new Set(flows("oa-erv"))).toEqual(new Set([100]));
    expect(new Set(flows("sa-erv"))).toEqual(new Set([50]));
    expect(Math.max(...(flows("ea-erv") as number[]))).toBe(100);
    // The ERV serves the grille, the diffuser, the cap's collar and the hood's collar.
    const link = r.model.elements["erv-1-serves"];
    expect(field<{ connector: string }[]>(link, "members")?.map((m) => m.connector)).toEqual(["neck", "neck", "inlet", "outlet"]);
    // Each cap, hood and register passes its wall through the opening cut for it, and the ducts clear the partitions and each other.
    expect(ofKind(r.model, "opening")).toHaveLength(4);
    expect(r.report?.find((x) => x.label === "clashes")?.value).toEqual([]);
  }, 120_000);

  it("duct-pressure-part-losses: the attenuator's type value, then the damper's and the diffuser's own, are counted in the fan's external static", async () => {
    const r = await run("duct-pressure-part-losses");
    interface Side { requiredEspInWc: number; partsCounted: { part: string; addsInWc: number }[]; partsLeftOut: string[] }
    const value = r.report?.find((x) => x.label === "fanStaticPressure")?.value as { before: Side; after: Side; criticalPath: { step: string; kind: string; addsInWc: number; runningInWc: number }[] };
    // Before: only the attenuator's type carries a drop. 0.12 in. w.g. at 1,000 CFM, carrying 800: 0.12 x 0.8² = 0.0768.
    expect(value.before.partsCounted).toEqual([{ part: "SA-1 sound attenuator", addsInWc: 0.0768 }]);
    expect([...value.before.partsLeftOut].sort()).toEqual(["S-101", "VD-1"]);
    // After: the damper adds 0.05 x 0.8² = 0.032 and the diffuser 0.08 at its own airflow, in path order from the unit.
    expect(value.after.partsCounted).toEqual([
      { part: "SA-1 sound attenuator", addsInWc: 0.0768 },
      { part: "VD-1 volume damper", addsInWc: 0.032 },
      { part: "S-101 ceiling diffuser", addsInWc: 0.08 },
    ]);
    expect(value.after.partsLeftOut).toEqual([]);
    expect(value.after.requiredEspInWc - value.before.requiredEspInWc).toBeCloseTo(0.032 + 0.08, 3);
    // The running total ends at the fan's required external static.
    expect(value.criticalPath[value.criticalPath.length - 1]?.runningInWc).toBeCloseTo(value.after.requiredEspInWc, 3);
    // The values are on the model where a schedule or the Inspector reads them.
    const byMark = (mark: string) => ofKind(r.model, "part").find((p) => field<string>(p, "mark") === mark);
    expect(field<Record<string, unknown>>(byMark("VD-1"), "values")).toMatchObject({ "mechanical.pressure_drop": 0.05, "mechanical.pressure_drop_airflow": 1000 });
    expect(field<Record<string, unknown>>(byMark("S-101"), "values")).toMatchObject({ "mechanical.pressure_drop": 0.08 });
  }, 120_000);

  it("lined-return-elbow-sound: each elbow's attenuation, the unit noise in the office and the speech between offices, read from the ducts drawn", async () => {
    const r = await run("lined-return-elbow-sound");
    const value = <T>(label: string) => r.report?.find((x) => x.label.startsWith(label))?.value as T;
    // 1.5 ft of riser and 4 ft of level leg, 18x18 clear: 5.5 x (3.45 + 0.1) + 4 dB of elbow at 1000 Hz; nothing published for lined duct at 8000 Hz.
    const elbow = value<{ basis: string; attenuation: Record<string, number | string>; pieces: { dB: (number | null)[] }[] }>("One lined return elbow");
    expect(elbow.attenuation["1000 Hz"]).toBeCloseTo(23.5, 1);
    expect(elbow.attenuation["8000 Hz"]).toBe("withheld");
    expect(elbow.pieces).toHaveLength(3);
    expect(elbow.pieces[1]?.dB).toEqual([0, 1, 2, 3, 4, 6, 8, 10]);
    expect(elbow.basis).toMatch(/Not a measurement and not a rating/);
    const noise = value<{ nc: number; target: { verdict: string }; dBAAtMost: number }>("Unit noise in Office A");
    expect(noise).toMatchObject({ nc: 41, target: { verdict: "over" } });
    const talk = value<{ difference: Record<string, number | string>; speechBands: number; issues: string[] }>("Office A to Office B");
    expect(talk.difference["250 Hz"]).toBe("withheld");
    expect(talk.issues.join("\n")).toMatch(/not an STC/);
    expect(talk.issues.join("\n")).toMatch(/they are not what carries sound between these rooms/);
    expect(ofKind(r.model, "run_fitting")).toHaveLength(2);
  }, 120_000);

  it("hvac-zone-map: the ducted split is one air loop with a terminal per room, the PTAC and the VPAK follow their stated heating, and the roof takes a roof type", async () => {
    const r = await run("hvac-zone-map");
    type Row = { unit: string; object: string; zones: string[]; controlZone?: string; controlZoneBasis?: string; heating?: string; capacity?: string; airflow?: string; efficiency?: string; terminals?: string[] };
    const rows = r.report?.find((x) => x.label === "HVAC units in the energy model")?.value as Row[];
    const zoneOf = (number: string) => expect.stringMatching(new RegExp(`_${ofKind(r.model, "space").find((sp) => field<string>(sp, "number") === number)?.id ?? "none"}$`));
    const byUnit = Object.fromEntries(rows.map((row) => [row.unit, row]));
    expect(Object.keys(byUnit).sort()).toEqual(["AHU-1", "PTAC-1", "VPAK-1"]);
    // AHU-1: one unitary system for Living and Bedroom, controlled from the larger room, hard-sized from its ratings.
    expect(byUnit["AHU-1"]).toMatchObject({
      object: "AirLoopHVAC:UnitarySystem",
      zones: [zoneOf("101"), zoneOf("102")],
      controlZone: zoneOf("101"),
      controlZoneBasis: "largest_floor_area",
      heating: "heat_pump",
      capacity: "product_data",
      airflow: "product_data",
      efficiency: "product_data",
    });
    expect(byUnit["AHU-1"]?.terminals).toEqual([expect.stringMatching(/: 600 cfm, the supply diffusers/), expect.stringMatching(/: 200 cfm, the supply diffusers/)]);
    expect(byUnit["PTAC-1"]).toMatchObject({ object: "ZoneHVAC:PackagedTerminalAirConditioner", zones: [zoneOf("103")], heating: "electric_resistance", capacity: "product_data" });
    expect(byUnit["VPAK-1"]).toMatchObject({ object: "ZoneHVAC:PackagedTerminalHeatPump", zones: [zoneOf("104")], heating: "heat_pump", capacity: "product_data" });
    // AHU-1 hangs on the bedroom side: its zones come from what it serves, not where it is.
    const ahu = ofKind(r.model, "part").find((p) => field<string>(p, "mark") === "AHU-1");
    expect(field<{ x: number }>(ahu, "position")!.x).toBeGreaterThan((1800 + 18) * 304.8);
    const roofType = r.model.elements["example.roof.white-membrane"];
    expect(field<string[]>(roofType, "forKinds")).toEqual(["architecture.roof"]);
    expect(field<string>(ofKind(r.model, "architecture.roof")[0], "typeId")).toBe("example.roof.white-membrane");
  }, 120_000);

  it("electrical-room: receptacles by code spacing, a circuit per room, and the panel schedule on a sheet", async () => {
    const { model: m, label } = await run("electrical-room");
    const panel = ofKind(m, "part").find((p) => field<string>(p, "mark") === "LP-1");
    const receptacles = ofKind(m, "part").filter((p) => field<string>(p, "typeId") === "builtin:duplex-receptacle@1");
    expect(receptacles.length).toBeGreaterThanOrEqual(6);
    const circuits = ofKind(m, "service_link").filter((l) => field<{ elementId: string }>(l, "source")?.elementId === panel?.id);
    expect(circuits).toHaveLength(2);
    const schedule = ofKind(m, "view").find((v) => field<{ formSchedule?: { kind: string; elementId: string; rules?: string } }>(v, "props")?.formSchedule);
    const form = field<{ formSchedule: { kind: string; elementId: string; rules?: string } }>(schedule, "props")?.formSchedule;
    expect(form).toMatchObject({ kind: "panel", elementId: panel?.id });
    expect(form?.rules).toBeTruthy();
    expect(ofKind(m, "sheet").map((s) => field<string>(s, "number")).sort()).toEqual(["E-101", "E-601"]);
    expect(label).toMatch(/^\d+ receptacles \(meets NEC 210\.52\), 2 circuits on 1 unit\. LP-1 \d+ VA connected$/);
  }, 120_000);

  it("non-nec-code: a project under CSA C22.1 gets a refusal and connected loads that name it, never NEC demand (#1512)", async () => {
    const { model: m, label, report } = await run("non-nec-code");
    const says = "This project's electrical code is CSA C22.1:24. MutinyBIM has no tables for it.";
    const value = (name: string) => report?.find((r) => r.label === name)?.value;
    expect(value("Feeder calc")).toBe(`${says} Verify the adopted base code and local amendments. Give nec_edition (2020 or 2023) for an explicit NEC comparison.`);
    expect(value("LP-1 loads")).toEqual({ rules: `Connected loads only. ${says}`, connectedVa: 540, demandVa: 540, notes: [`${says} These are connected loads, not a code calculation.`] });
    expect(value("LP-1 under an edition asked for")).toEqual({ rules: "NEC 2023 Article 220", note: "NEC 2023 was asked for. This project's electrical code is CSA C22.1:24, not the NEC." });
    expect(label).toBe(`LP-1: 540 VA connected. Connected loads only. ${says}`);
    const sheet = ofKind(m, "sheet").find((s) => field<string>(s, "number") === "E-601");
    expect(sceneToSvg(buildSheetSceneFor(m, sheet?.id ?? "", { projectName: "Example" })).replace(/<[^>]+>/g, " ").replace(/&apos;|&#39;/g, "'").replace(/\s+/g, " ")).toContain("MutinyBIM has no tables for it.");
  }, 120_000);

  it("dual-rated-voltage: a 208/230 V air handler is circuited from a 120/208 V panel and loads at 208 V", async () => {
    const { model: m, label, report } = await run("dual-rated-voltage");
    const panel = ofKind(m, "part").find((p) => field<string>(p, "mark") === "LP-1A");
    const unit = ofKind(m, "part").find((p) => field<string>(p, "mark") === "1A-AH");
    const link = m.elements["ckt-1a-ah"];
    expect([field<{ elementId: string }>(link, "source")?.elementId, field<readonly { elementId: string }[]>(link, "members")?.[0]?.elementId]).toEqual([panel?.id, unit?.id]);
    const type = m.elements["example.air-handler.208-230"];
    const power = field<{ connectors: readonly { id: string; voltage?: unknown; values?: Record<string, unknown> }[] }>(type, "definition")?.connectors.find((c) => c.id === "power");
    expect(power).toMatchObject({ voltage: 230, values: { "electrical.rated_voltages": "208/230" } });
    expect(fieldText(m.elements, unit?.id ?? "", "voltage_phase")).toBe("208/230 V 1PH");
    expect(report?.[0]?.value).toEqual({ va: 4160, amps: 20, from: "mca" });
    expect(label).toBe("1A-AH (208/230 V) on LP-1A (120/208 V): 4160 VA, 20 A");
  }, 120_000);

  it("prestressed-double-tee: the calc checks the tee through ctx.calc and puts a live block on S-502 that names it (#1224)", async () => {
    const { model: m, label, report } = await run("prestressed-double-tee");
    expect(label).toBe("DT-1 passes with 12 strands");
    const tee = ofKind(m, "beam").find((b) => field<Record<string, unknown>>(b, "values")?.mark === "DT-1");
    expect(tee).toBeDefined();
    const sheet = ofKind(m, "sheet").find((s) => field<string>(s, "number") === "S-502");
    const block = ofKind(m, "drawing_item").find((i) => field<string>(i, "shape") === "field_block");
    const spec = field<{ subjectId?: string; calc?: { template: string; options?: Record<string, unknown> } }>(block, "block");
    expect([field<string>(block, "ownerId") ?? field<string>(block, "sheetId"), spec?.subjectId, spec?.calc?.template]).toEqual([sheet?.id, tee?.id, "struct.prestressed_member"]);
    expect(spec?.calc?.options).toMatchObject({ strand_count: 12, live_plf: 480, topping_in: 3 });
    // The hand-worked 12DT34 (c5x-prestressed-member.test.ts): φMn 1,152.9 vs Mu 932.5 kip-ft at 25.5 ft, Class U.
    expect(report?.[0]?.value).toMatchObject({ phiMnKipFt: 1152.9, muKipFt: 932.5, serviceClass: "U", checksFailed: 0 });
  }, 120_000);
  it("presentation-render saves its view, then the apply returns a path-traced PNG still and a ZIP of 13 frames", async () => {
    const { model: m, exported, report } = await run("presentation-render");
    expect(ofKind(m, "view").map((v) => field<string>(v, "name"))).toContain("Pavilion entry");
    const [still, frames] = exported ?? [];
    expect([still?.target, still?.mime, still?.fileName, frames?.target, frames?.mime]).toEqual(["still", "image/png", "pavilion-entry.png", "flythrough", "application/zip"]);
    const png = decodePng(await readFile(still!.filePath!));
    expect([png.width, png.height, png.text.Software]).toEqual([640, 360, "MutinyBIM CPU path tracer"]);
    expect(still?.metadata).toMatchObject({ render: { quality_tier: "cpu_path_traced", samples: 16, frames: 1 } });
    const zip = readZip(await readFile(frames!.filePath!));
    expect([...zip.keys()].filter((n) => n.endsWith(".png"))).toHaveLength(13);
    expect([decodePng(zip.get("frame-0013.png")!).width, decodePng(zip.get("frame-0013.png")!).height]).toEqual([320, 180]);
    expect(report?.[0]?.value).toMatchObject({ still: { width: 640, height: 360 }, frames: { frames: 13, fps: 6 } });
  }, 120_000);

  it("schedule-footer-notes: sets, patches, and removes list schedule footer notes in one undo step (#1334)", async () => {
    const { model: m, report, label } = await run("schedule-footer-notes");
    const view = m.elements["sched-condensate-footer"];
    expect(view?.kind).toBe("view");
    const footerNotes = view?.kind === "view" ? view.props?.scheduleV2?.footerNotes : undefined;
    const expected = [
      "Route condensate drains to floor sink per IPC 314.2.",
      "Confirmed riser sizes; confirm with equipment submittal.",
    ];
    expect(footerNotes).toEqual(expected);
    expect(report?.find((r) => r.label === "Footer notes")?.value).toEqual(expected);
    expect(label).toBe("Condensate Stack Schedule footer notes updated (2 notes)");
  }, 120_000);
});
