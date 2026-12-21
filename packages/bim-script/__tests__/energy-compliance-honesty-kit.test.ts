// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * Script-kit reads that used to report a number they could not support:
 * - rendering.layerSets / building.inspectAssembly: no R from a partial set; name what is missing.
 * - checks.clashReport({ types: ["connectors"] }) agrees with checks.openEnds.
 * - checks.clashReport({ types: ["junctions"] }) says "not checked" for walls with no named attachment.
 * - parts.setConnectorDisposition refuses a duct/pipe run end in words.
 * - thermal.compileEpJson's digest follows the annual weather.
 */
import {
  DEFAULT_SETTINGS,
  DEFAULT_SITE,
  SITE_ID,
  asElementId,
  builtinPartType,
  executeCommand,
  type BimElement,
  type ModelState,
  type Revision,
  type SiteElement,
  type Wall,
} from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { PROTOCOL_FEATURES } from "@permitzip/bim-sync";
import {
  building,
  checks,
  defineScript,
  parts,
  rendering,
  routes,
  runScript,
  sliceModel,
  thermal,
  units,
  type AssemblyThermalInspection,
  type ClashReport,
  type OpenEndsReport,
  type RenderingLayerSetInfo,
  type ScriptContext,
} from "../src";

const FEATURES = Object.values(PROTOCOL_FEATURES);

beforeAll(() => installFirstPartyAddOns());

function level(): BimElement {
  return { id: "L1", version: 1, authoredRev: {}, kind: "level", name: "Level 1", elevationMm: 0, buildingStory: true } as unknown as BimElement;
}

function site(): SiteElement {
  return {
    ...DEFAULT_SITE,
    id: asElementId(SITE_ID),
    version: 1,
    authoredRev: {},
    trueNorthDeg: 0,
    location: { latitudeDeg: 25.8, longitudeDeg: -80.3, elevationMm: 2_000, timeZoneOffsetHours: -5, label: "Sample Site" },
    climate: { climateZone: "1A" },
  } as SiteElement;
}

function wall(id: string, x0: number, y0: number, x1: number, y1: number, values?: Readonly<Record<string, string | number | boolean>>): Wall {
  const start = { x: x0, y: y0 };
  const end = { x: x1, y: y1 };
  return {
    id: asElementId(id),
    kind: "wall",
    version: 1,
    authoredRev: {},
    partition: { level: "L1", zone: "Z1", discipline: "architecture" },
    start,
    end,
    thickness: 278,
    height: 3000,
    wallType: "Exterior Wall",
    placement: { kind: "line", levelId: asElementId("L1"), start, end, startOffsetMm: 0, endOffsetMm: 0, lateral: "center", vertical: "bottom" },
    ...(values ? { values } : {}),
  };
}

function model(elements: readonly BimElement[]): ModelState {
  const out: Record<string, BimElement> = {};
  for (const el of [level(), site(), ...elements]) out[el.id] = el;
  return { modelId: "honesty-kit", revision: 1 as Revision, elements: out, connections: [], settings: DEFAULT_SETTINGS };
}

async function runReads<T>(m: ModelState, read: (ctx: ScriptContext) => T): Promise<T> {
  let captured: T | undefined;
  const script = defineScript({
    kind: "layout",
    reads: { all: true },
    parameters: {},
    run(ctx) {
      captured = read(ctx);
      ctx.report("read", "done");
    },
  });
  const out = await runScript(script, { slice: sliceModel(m, { all: true }, [], FEATURES), values: {}, scriptHash: "sha256:honesty-kit" });
  if (out.kind !== "edits") throw new Error(`unexpected ${out.kind}`);
  return captured as T;
}

const STUCCO = "architecture.ext_wall_stucco_r20";

describe("assembly thermal reads never make up an R-value", () => {
  it("rendering.layerSets reports R/U only for complete sets and names the missing layers otherwise", async () => {
    const sets = await runReads(model([]), (ctx) => rendering.layerSets(ctx)) as readonly RenderingLayerSetInfo[];
    expect(sets.length).toBeGreaterThan(0);
    for (const s of sets) {
      expect(s.thermalComplete).toBe(s.rImperial !== null);
      expect(s.thermalComplete).toBe(s.uValueImperial !== null);
      expect(s.missingThermal.length === 0).toBe(s.thermalComplete);
    }
    const stucco = sets.find((s) => s.id === STUCCO);
    expect(stucco?.thermalComplete).toBe(true);
    expect(stucco?.missingThermal).toEqual([]);
    // 140 mm batt (R ≈ 21) dominates: R-22 to R-24 air film to air film.
    expect(stucco?.rImperial).toBeGreaterThan(22);
    expect(stucco?.rImperial).toBeLessThan(24);
  });

  it("building.inspectAssembly gives the effective U from the layer set, and lists what is missing on a bare wall", async () => {
    const m = model([wall("w-stucco", 0, 0, 10_000, 0, { "material.layer_set": STUCCO }), wall("w-bare", 10_000, 0, 10_000, 6_000)]);
    const [layered, bare] = await runReads(m, (ctx) => [building.inspectAssembly(ctx, "w-stucco"), building.inspectAssembly(ctx, "w-bare")]) as AssemblyThermalInspection[];

    expect(layered?.uValue.source).toBe("missing");
    expect(layered?.layerSetThermal?.complete).toBe(true);
    expect(layered?.effective?.source).toBe("layer_set");
    expect(layered?.effective?.constructionName.startsWith(`Const_LayerSet_${STUCCO}`)).toBe(true);
    expect(layered?.effective?.uValueWPerM2K).toBeCloseTo(layered!.layerSetThermal!.uValueWPerM2K!, 2);

    expect(bare?.effective?.source).toBe("default");
    expect(bare?.incompleteFields.length).toBeGreaterThan(0);
    expect(bare?.incompleteFields.join(" ")).toMatch(/uValue\/rValue/);
  });
});

describe("coordination checks say when they could not check", () => {
  it("clashReport connectors counts the same open ends as checks.openEnds", async () => {
    const rtu = builtinPartType("builtin:rtu-5-ton@2");
    if (!rtu) throw new Error("missing builtin:rtu-5-ton@2");
    const placed = executeCommand(model([]), { type: "place_part", partId: "rtu-1", typeId: rtu.id, partType: rtu.definition, levelId: "L1", position: { x: 0, y: 0 }, mark: "RTU-1" });
    if (!placed.ok) throw new Error("place_part failed");

    let report: ClashReport | undefined;
    let named: ClashReport | undefined;
    let ends: OpenEndsReport | undefined;
    let refusal = "";
    const script = defineScript({
      kind: "layout",
      reads: { all: true },
      parameters: {},
      run(ctx) {
        routes.along(ctx, {
          level: "L1",
          domain: "duct",
          size: routes.rect(units.in(20), units.in(12)),
          system: { id: "sa-1", kind: "supply_air" },
          height: units.ft(10),
          points: [{ x: units.ft(10), y: units.ft(0) }, { x: units.ft(30), y: units.ft(0) }],
        });
        ends = checks.openEnds(ctx, { scope: "all" });
        report = checks.clashReport(ctx, { scope: "all", types: ["connectors"] });
        named = checks.clashReport(ctx, { scope: "all", types: ["connectors"], onlyRules: ["connector-shape-size-mismatch"] });
        const runEnd = ends.runEnds[0]!;
        try {
          parts.setConnectorDisposition(ctx, `${runEnd.elementId}:${runEnd.port}`, runEnd.port, { status: "capped", reason: "test" });
        } catch (e) {
          refusal = e instanceof Error ? e.message : String(e);
        }
      },
    });
    const out = await runScript(script, { slice: sliceModel(placed.model, { all: true }, [], FEATURES), values: {}, scriptHash: "sha256:honesty-connectors" });
    expect(out.kind).toBe("edits");

    expect(ends!.total).toBeGreaterThan(0);
    const openCount = ends!.runEnds.length + ends!.partConnectors.length;
    // Old code: by_rule had no open-end entry and total was 0 while openEnds listed every one.
    expect(report!.by_rule["connector-open-end"]).toBe(openCount);
    expect(report!.total).toBeGreaterThanOrEqual(openCount);
    expect(named!.by_rule["connector-open-end"]).toBeUndefined();
    expect(named!.total).toBe(0);

    expect(refusal).toMatch(/is a duct\/pipe run end, not a placed part/);
    expect(refusal).toMatch(/routes\.capEnd/);
  });

  it("clashReport junctions reports 'not checked' for walls with no named top/base attachment", async () => {
    const m = model([wall("w-1", 0, 0, 10_000, 0), wall("w-2", 10_000, 0, 10_000, 6_000)]);
    const report = await runReads(m, (ctx) => checks.clashReport(ctx, { scope: "all", types: ["junctions"] }));
    expect(report.total).toBe(0);
    expect(report.not_checked).toHaveLength(1);
    expect(report.not_checked?.[0]?.message).toContain("Other junction findings still apply.");
    const named = await runReads(m, (ctx) => checks.clashReport(ctx, { types: ["junctions"], onlyRules: ["wall-junction-target"] }));
    expect(named.not_checked?.[0]?.count).toBe(2);
    const unrelated = await runReads(m, (ctx) => checks.clashReport(ctx, { types: ["junctions", "hard"], onlyRules: ["clash-hard"] }));
    expect(unrelated.not_checked).toBeUndefined();
    expect(report.not_checked?.[0]).toMatchObject({ type: "junctions", count: 2, elementIds: ["w-1", "w-2"] });
    expect(report.not_checked?.[0]?.message).toMatch(/^not checked: 2 walls have no named top\/base attachment/);
  });
});

describe("thermal.compileEpJson annual digest", () => {
  it("changes with the annual weather station and run period, and keeps the sha256: form", async () => {
    const m = model([wall("w-1", 0, 0, 10_000, 0, { "material.layer_set": STUCCO })]);
    const digests = await runReads(m, (ctx) => ({
      designDay: thermal.compileEpJson(ctx, { includeEpJson: false }).summary.digest,
      miami: thermal.compileEpJson(ctx, { includeEpJson: false, annual: { weatherRef: "tmyx:1A:miami" } }).summary,
      newYork: thermal.compileEpJson(ctx, { includeEpJson: false, annual: { weatherRef: "tmyx:4A:new_york" } }).summary.digest,
      summer: thermal.compileEpJson(ctx, { includeEpJson: false, annual: { weatherRef: "tmyx:1A:miami", beginMonth: 6, endMonth: 8 } }).summary.digest,
    }));
    expect(digests.miami.digest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(digests.miami.annualWeather).toEqual({ ref: "tmyx:1A:miami", climateZone: "1A", chosenBy: "weatherRef" });
    const all = [digests.designDay, digests.miami.digest, digests.newYork, digests.summer];
    expect(new Set(all).size).toBe(4);
  });
});
