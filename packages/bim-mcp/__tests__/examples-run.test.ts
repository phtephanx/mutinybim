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
import { danglingReferences, entityCounts, exportIfc, readStep, type StepToken } from "@permitzip/bim-ifc";
import { lengthText, runNeighbours, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { KIT_EXAMPLES, KIT_EXAMPLE_SOURCES, type ClashReport } from "@permitzip/bim-script";
import { runExample, type ExampleRun } from "../src/examples";

const REPO_ROOT = resolve(__dirname, "../../..");
const DIR = resolve(__dirname, "../../bim-script/examples");
const EXAMPLE_CLI = resolve(__dirname, "../bin/mutinybim-example.mjs");
const runExampleCli = promisify(execFile);

const ofKind = (m: ModelState, kind: string): BimElement[] => Object.values(m.elements).filter((e) => e.kind === kind);
const field = <T>(e: BimElement | undefined, key: string): T | undefined => (e && key in e ? (e as unknown as Record<string, T>)[key] : undefined);

const run = (name: string): Promise<ExampleRun> => runExample(KIT_EXAMPLE_SOURCES[name] ?? "", { repoRoot: REPO_ROOT, modelId: name });

describe("examples: every showcase script runs through the core tools", () => {
  it("every file in the examples folder is in the catalogue, with its source", () => {
    const files = readdirSync(DIR).filter((f) => f.endsWith(".ts")).map((f) => f.replace(/\.ts$/, "")).sort();
    expect(KIT_EXAMPLES.map((x) => x.name).sort()).toEqual(files);
    // examples.generated.ts is stale: run `node packages/bim-script/scripts/write-examples.mjs`.
    // LF line endings: a Windows checkout (core.autocrlf) has CRLF on disk.
    for (const f of files) expect(KIT_EXAMPLE_SOURCES[f]).toBe(readFileSync(resolve(DIR, `${f}.ts`), "utf8").replace(/\r\n/g, "\n"));
  });

  // A new model starts with "Level 1" (starterModel, as the tool server and the hosted app make it).
  // Each example makes a "Level 1" at the same height: it uses the one there rather than making a second,
  // which the kernel refuses ("There is already a level named Level 1").
  it.each(KIT_EXAMPLES.map((x) => x.name))("%s also runs on a new model, using the Level 1 it starts with", async (name) => {
    const { model: m } = await runExample(KIT_EXAMPLE_SOURCES[name] ?? "", { repoRoot: REPO_ROOT, modelId: name, start: "starter" });
    const named = ofKind(m, "level").filter((l) => field<string>(l, "name") === "Level 1");
    expect(named.map((l) => l.id)).toEqual(["level-1"]);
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

  it("deliverable-matrix: reports and places only a synthetic review sheet through the core tools", async () => {
    const result = await run("deliverable-matrix");
    expect(result.steps).toBe(3);
    expect(ofKind(result.model, "sheet").map((row) => field<string>(row, "number"))).toEqual(["G-992"]);
    expect(result.label).toBe("Show the synthetic deliverable matrix");
  }, 120_000);

  it("wall-junctions CLI reports plan coverage and gable clearance, then saves both repairs", async () => {
    const out = await mkdtemp(resolve(tmpdir(), "mutinybim-example-out-"));
    try {
      const { stdout } = await runExampleCli(process.execPath, [EXAMPLE_CLI, "wall-junctions", "--out", out], { cwd: REPO_ROOT, timeout: 60_000 });
      const saved = resolve(out, "wall-junctions.model.json");
      const model = JSON.parse(await readFile(saved, "utf8")) as ModelState;
      expect(stdout).toContain(`saved: ${saved}`);
      const json = stdout.match(/^wall-junctions: report [^\n]+\n([\s\S]*)$/m)?.[1];
      expect(json).toBeDefined();
      const report = JSON.parse(json!) as { label: string; value: ClashReport }[];
      expect(report).toEqual([
        { label: "Before roof extension", value: expect.objectContaining({ total: 1, by_rule: { "wall-junction-coverage": 1 } }) },
        { label: "After roof extension", value: expect.objectContaining({ total: 0 }) },
        { label: "Before binding each side of the ridge", value: expect.objectContaining({ total: 1, by_rule: { "wall-junction-clearance": 1 } }) },
        { label: "After binding each side of the ridge", value: expect.objectContaining({ total: 0 }) },
      ]);

      expect(ofKind(model, "wall").map(({ id }) => id).sort()).toEqual(["wall-1", "wall-gable", "wall-gable-east"]);
      expect(ofKind(model, "architecture.roof").map(({ id }) => id).sort()).toEqual(["roof-full", "roof-gable"]);
      expect(ofKind(model, "determination")).toHaveLength(0);
      expect(model.elements["wall-1"]).toMatchObject({ placement: { topSurface: { to: "roof", elementId: "roof-full" } } });
      expect(report[0]?.value.findings?.[0]).toMatchObject({
        elementIds: ["roof-1", "wall-1"], message: expect.stringContaining(lengthText(8 * 304.8, "imperial")),
      });
      expect(model.elements["roof-gable"]).toMatchObject({ form: "gable" });
      expect(model.elements["wall-gable"]).toMatchObject({
        end: { x: 1500, y: 10000 }, placement: { topSurface: { to: "roof", elementId: "roof-gable" } },
        bodyProfile: expect.arrayContaining([expect.objectContaining({ atMm: 1500, topMm: 4550 })]),
      });
      expect(model.elements["wall-gable-east"]).toMatchObject({
        start: { x: 1500, y: 10000 }, placement: { topSurface: { to: "roof", elementId: "roof-gable" } },
        bodyProfile: expect.arrayContaining([expect.objectContaining({ atMm: 0, topMm: 4550 })]),
      });
      const clearance = report[2]?.value.findings?.[0];
      if (!clearance || !("at" in clearance)) throw new Error("Expected the full gable clearance finding");
      expect(clearance.elementIds).toEqual(["roof-gable", "wall-gable"]);
      expect(clearance.message).toContain(`${lengthText(150, "imperial")} below at station ${lengthText(1500, "imperial")}`);
      expect(clearance.at.x_ft * 304.8).toBeCloseTo(1500, 2);
      expect(clearance.at.z_ft * 304.8).toBeCloseTo(4400, 2);
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  }, 120_000);

  it("wall-junctions adds a work note when Showcase requires strict provenance", async () => {
    const { model, report } = await runExample(KIT_EXAMPLE_SOURCES["wall-junctions"] ?? "", {
      repoRoot: REPO_ROOT, modelId: "wall-junctions-showcase", start: "showcase",
    });
    expect(model.settings.strictProvenance).toBe(true);
    expect(ofKind(model, "determination")).toContainEqual(expect.objectContaining({
      determination: expect.objectContaining({
        key: "script.change_note",
        publicNote: "Demonstrated and verified repairs for roof coverage in plan and clearance at an off-center gable ridge.",
      }),
    }));
    expect(report?.map(({ value }) => (value as ClashReport).total)).toEqual([1, 0, 1, 0]);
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

  it("door-schedule-handing: flips the saved door and puts its editable add-on field on A-103", async () => {
    const { model, label } = await run("door-schedule-handing");
    const door = ofKind(model, "opening").find((e) => field(e, "mark") === "DEMO-1");
    expect(door).toMatchObject({ values: { "architecture.door_handing": "RHR" } });
    expect(ofKind(model, "view").find((e) => field(e, "name") === "Door Schedule")).toMatchObject({ props: { scheduleV2: {
      columns: expect.arrayContaining([expect.objectContaining({ id: "handing", path: "architecture.door_handing" })]),
    } } });
    expect(ofKind(model, "sheet")).toEqual(expect.arrayContaining([expect.objectContaining({ number: "A-103" })]));
    expect(label).toBe("Flip DEMO-1 and verify the Door Schedule handing");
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
    expect(field<{ fields?: string[] }>(tag, "tag")?.fields).toEqual(["pipe.size", "pipe.slope", "pipe.carries.dfu"]);
    expect(label).toBe("Riser: 20 DFU, 3 in branches, 3 in stack, 3 in building drain at 1/4 in per ft, 9 gpm water demand");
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
});
