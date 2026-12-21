/**
 * @jest-environment node
 *
 * End-to-end MCP tests for script-first linked-IFC clash detection:
 * - `bim_run_script` auto-hydrates `linkedSurfaces` for in-script
 *   `checks.clashes(ctx)` / `checks.clashReport(ctx)` without `reads.linked`.
 * - `bim_run_script(..., clashes: true)` and `clashes: { include_linked: false }`
 *   wire host `linkedSurfaces` into post-run clash evaluation (and support
 *   read-only `clashes: { scope: "all" }`).
 * - `boundLinkedSources` preserves `column`, `beam`, `stair`, and `mep` clash
 *   obstacles ahead of low-priority elements when exceeding the 20,000-element cap.
 * - `output_hash` stays identical between `bim_run_script` and `bim_apply_output`
 *   for scripts that call `checks.clashes(ctx)`, so approval landing succeeds.
 * - Core tool budget (<= 10) and `bim_script_reference({})` index budget (< 7,000 chars) stay green.
 */
import { assertBudget, indexBudget } from "../scripts/budgets";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import type { LinkedSurfaceElement, LinkedSurfaceSource } from "@permitzip/bim-kernel";
import { CORE_TOOL_BUDGET, LOCAL_SCHEMAS, createBimToolServer } from "@permitzip/bim-mcp";
import {
  LOCAL_RUNS_WHERE,
  createLocalHost,
  startInMemoryModelServer,
  starterModel,
  type LocalModelServer,
} from "@permitzip/bim-mcp/local";
import { boundLinkedSources } from "../src/scripts/tools";

const REPO_ROOT = resolve(__dirname, "../../..");

type Body = Record<string, unknown>;

function bodyOf(result: unknown): Body {
  const content = (result as { content?: { type: string; text?: string }[] }).content ?? [];
  const text = content[0]?.text ?? "";
  return text.trimStart().startsWith("{") ? (JSON.parse(text) as Body) : { message: text };
}

const SYNTHETIC_HOST_LINKED: readonly LinkedSurfaceSource[] = [
  {
    modelId: "ifc-struct-01",
    label: "Synthetic Core Structure.ifc",
    revision: "rev-2026-01",
    discipline: "structure",
    storeys: [{ name: "Level 1", elevationMm: 0 }],
    elements: [
      {
        globalId: "host-wall-1",
        name: "North Core Wall",
        ifcClass: "IfcWallStandardCase",
        kind: "wall",
        storey: "Level 1",
        box: [4000, 0, 0, 4200, 8000, 3600],
      },
      {
        globalId: "host-beam-1",
        name: "W14x22 Beam",
        ifcClass: "IfcBeam",
        kind: "beam",
        storey: "Level 1",
        box: [6000, 0, 2900, 6300, 8000, 3300],
      },
      {
        globalId: "host-col-1",
        name: "W10x33 Column",
        ifcClass: "IfcColumn",
        kind: "column",
        storey: "Level 1",
        box: [1850, 1500, 0, 2150, 1800, 3600],
      },
    ],
  },
];

describe("MCP script-first linked-IFC clash detection", () => {
  let models: LocalModelServer;
  let client: Client;
  let disposeHost: (() => void) | undefined;
  let linkedFetchCount = 0;
  let hostSources = SYNTHETIC_HOST_LINKED;

  async function call(name: string, args: Body): Promise<{ text: string; body: Body }> {
    const res = (await client.callTool({ name, arguments: args })) as { content?: { type: string; text?: string }[] };
    const text = res.content?.[0]?.text ?? "";
    return { text, body: bodyOf(res) };
  }

  beforeAll(async () => {
    installFirstPartyAddOns();
    models = startInMemoryModelServer();
    await models.seed(starterModel("linked-clash-demo"));
    const host = createLocalHost({
      server: models,
      repoRoot: REPO_ROOT,
      approve: "auto",
      linkedSurfaces: async (_extra, _project, modelId) => {
        expect(modelId).toBe("linked-clash-demo");
        linkedFetchCount += 1;
        return { sources: hostSources, note: null };
      },
    });
    disposeHost = () => host.dispose();
    const server = createBimToolServer({ host, schemas: LOCAL_SCHEMAS, runsWhere: LOCAL_RUNS_WHERE });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    client = new Client({ name: "script-linked-clashes-test", version: "0.1.0" });
    await client.connect(clientTransport);
  }, 60_000);

  afterAll(async () => {
    await client.close();
    disposeHost?.();
    await models.close();
  });

  it("preserves column, beam, stair, and mep obstacles in boundLinkedSources when linked elements exceed the cap", () => {
    const filler: LinkedSurfaceElement[] = [];
    for (let i = 0; i < 20_500; i++) {
      filler.push({
        globalId: `furn-${i}`,
        name: `Desk ${i}`,
        ifcClass: "IfcFurnishingElement",
        kind: "furniture",
        box: [i * 100, 0, 0, i * 100 + 50, 50, 750],
      });
    }
    const obstacles: LinkedSurfaceElement[] = [
      { globalId: "obs-col", name: "Col C1", ifcClass: "IfcColumn", kind: "column", box: [0, 0, 0, 300, 300, 3600] },
      { globalId: "obs-beam", name: "Beam B1", ifcClass: "IfcBeam", kind: "beam", box: [0, 0, 2900, 4000, 300, 3300] },
      { globalId: "obs-stair", name: "Stair S1", ifcClass: "IfcStair", kind: "stair", box: [5000, 0, 0, 7000, 1200, 3600] },
      { globalId: "obs-mep", name: "Linked Duct D1", ifcClass: "IfcDuctSegment", kind: "mep", box: [0, 2000, 2600, 4000, 2400, 2900] },
    ];
    const bounded = boundLinkedSources([
      {
        modelId: "big-ifc",
        label: "Large Model.ifc",
        discipline: "structure",
        elements: [...filler, ...obstacles],
      },
    ]);
    expect(bounded).toHaveLength(1);
    const ids = new Set(bounded[0]!.elements.map((e) => e.globalId));
    expect(bounded[0]!.elements.length).toBe(20_000);
    expect(ids.has("obs-col")).toBe(true);
    expect(ids.has("obs-beam")).toBe(true);
    expect(ids.has("obs-stair")).toBe(true);
    expect(ids.has("obs-mep")).toBe(true);
  });

  it("reserves room for a second model's beam even when the first has 20,000 priority walls", () => {
    const [wall, beam] = SYNTHETIC_HOST_LINKED[0]!.elements;
    const shell = {
      modelId: "shell", label: "Shell",
      elements: Array.from({ length: 20_000 }, (_, i) => ({ ...wall!, globalId: `wall-${i}` })),
    };
    const frame = { modelId: "frame", label: "Frame", elements: [beam!] };
    for (const pair of [[shell, frame], [frame, shell]]) {
      const bounded = boundLinkedSources(pair);
      expect(bounded.map((s) => s.modelId)).toEqual(pair.map((s) => s.modelId));
      expect(bounded.find((s) => s.modelId === "frame")?.elements).toEqual([beam]);
      expect(bounded.find((s) => s.modelId === "shell")?.elements).toHaveLength(19_999);
    }
  });

  it("reports partial in-script coverage separately from the full host clash report", async () => {
    hostSources = Array.from({ length: 33 }, (_, i) => ({
      modelId: `source-${i}`, label: `Source ${i}`,
      elements: [{ ...SYNTHETIC_HOST_LINKED[0]!.elements[1]!, globalId: `beam-${i}` }],
    }));
    try {
      const source = [
        'import { defineScript, checks } from "@permitzip/bim-script";',
        'export default defineScript({ kind: "report", reads: { levels: true }, parameters: {},',
        '  run(ctx) { ctx.report("count", checks.clashReport(ctx, { scope: "all" }).linked_models); }',
        '});',
      ].join("\n");
      const { body } = await call("bim_run_script", {
        model_id: "linked-clash-demo", script: { source, reads: { levels: true } }, clashes: { scope: "all" },
      });
      expect(body.status).toBe("reported");
      expect(body.report).toContainEqual(expect.objectContaining({ label: "count", value: 32 }));
      expect(body.clashes).toMatchObject({ linked_models: 33 });
      expect(body.linked_slice_coverage).toEqual({
        partial: true, models_used: 32, models_available: 33, elements_used: 32, elements_available: 33,
      });
      expect(body.linked_note).toMatch(/partial/i);
    } finally {
      hostSources = SYNTHETIC_HOST_LINKED;
    }
  }, 120_000);

  it("stays within core tool budget (<= 10) and bim_script_reference({}) index budget (< 7,000 chars)", async () => {
    const listed = await client.listTools();
    expect(listed.tools.length).toBeLessThanOrEqual(CORE_TOOL_BUDGET);

    const { text: indexText } = await call("bim_script_reference", {});
    assertBudget("Reference index", indexBudget(JSON.parse(indexText), indexText.length));
  });

  it("reports the same linked roof overlap in a script and its host preview", async () => {
    hostSources = [{
      modelId: "arch", label: "Synthetic roof", discipline: "architecture",
      elements: [{ globalId: "deck", name: "Deck", ifcClass: "IfcRoof", kind: "roof", box: [0, 0, 2800, 8000, 8000, 3100] }],
    }];
    try {
      const source = [
        'import { checks, defineScript, equipment, units } from "@permitzip/bim-script";',
        'export default defineScript({ kind: "layout", reads: { levels: true }, parameters: {}, run(ctx) {',
        '  equipment.place(ctx, { level: ctx.model.levels()[0].id, type: "builtin:rtu-5-ton@2", id: "unit",',
        '    at: { x: units.mm(4000), y: units.mm(4000) }, height: units.mm(3000), mark: "Unit" });',
        '  ctx.report("hits", checks.clashReport(ctx, { scope: "touched", types: ["hard"] }).total);',
        '}});',
      ].join("\n");
      const { body } = await call("bim_run_script", {
        model_id: "linked-clash-demo", script: { source, reads: { levels: true } }, clashes: { scope: "touched", types: ["hard"] },
      });
      expect(body.status).toBe("previewed");
      expect(body.report).toContainEqual({ label: "hits", value: 1 });
      expect(body.clashes).toMatchObject({ total: 1, by_rule: { "clash-hard": 1 } });
    } finally {
      hostSources = SYNTHETIC_HOST_LINKED;
    }
  }, 120_000);

  it("checks a linked door landing for a low duct without explicit reads.linked", async () => {
    hostSources = [{
      modelId: "arch", label: "Synthetic entry", discipline: "architecture",
      elements: [{ globalId: "entry", name: "Entry", ifcClass: "IfcDoor", kind: "door", storey: "Level 1", box: [3000, 0, 0, 3900, 150, 2100] }],
    }];
    try {
      const source = [
        'import { checks, defineScript, routes, units } from "@permitzip/bim-script";',
        'export default defineScript({ kind: "layout", reads: { levels: true }, parameters: {}, run(ctx) {',
        '  routes.along(ctx, { level: ctx.model.levels()[0].id, domain: "duct", size: routes.round(units.mm(150)),',
        '    system: { id: "test-sa", name: "Supply", kind: "supply_air" }, height: units.mm(500),',
        '    points: [2000, 5000].map(x => ({ x: units.mm(x), y: units.mm(500) })) });',
        '  ctx.report("doors", checks.doorClearance(ctx).flatMap(hit => (hit.linked ?? []).map(ref => ref.globalId)));',
        '  ctx.report("native", checks.doorClearance(ctx, { includeLinked: false }).length);',
        '}});',
      ].join("\n");
      const { body } = await call("bim_run_script", { model_id: "linked-clash-demo", script: { source, reads: { levels: true } } });
      expect(body.status).toBe("previewed");
      expect(body.report).toEqual([{ label: "doors", value: ["entry"] }, { label: "native", value: 0 }]);
      expect(body.linked_note).toBeUndefined();
    } finally {
      hostSources = SYNTHETIC_HOST_LINKED;
    }
  }, 120_000);

  it("distinguishes unavailable linked geometry from an explicit native-only report", async () => {
    const host = createLocalHost({ server: models, repoRoot: REPO_ROOT });
    const server = createBimToolServer({ host, schemas: LOCAL_SCHEMAS, runsWhere: LOCAL_RUNS_WHERE });
    const [readerTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const reader = new Client({ name: "no-linked-provider", version: "1" });
    try {
      await server.connect(serverTransport);
      await reader.connect(readerTransport);
      const report = async (expression: string, clashes?: Body) => {
        const source = [
          'import { checks, defineScript } from "@permitzip/bim-script";',
          'export default defineScript({ kind: "layout", reads: { levels: true }, parameters: {},',
          '  run(ctx) { ctx.report("test", ' + expression + '); }',
          '});',
        ].join("\n");
        return bodyOf(await reader.callTool({ name: "bim_run_script", arguments: {
          model_id: "linked-clash-demo", script: { source, reads: { levels: true } }, ...(clashes ? { clashes } : {}),
        } }));
      };
      const result = await report("checks.doorClearance(ctx).length");
      expect(result.status).toBe("reported");
      expect(result.linked_note).toMatch(/linked geometry/i);
      const hostReport = await report("1", { scope: "all" });
      expect(hostReport.clashes).toMatchObject({ include_linked: false, linked_models: 0 });
      expect(hostReport.linked_note).toMatch(/linked geometry/i);
      const native = await report("1", { scope: "all", include_linked: false });
      expect(native.status).toBe("reported");
      expect(native.linked_note).toBeUndefined();
    } finally {
      await reader.close();
      host.dispose();
    }
  }, 120_000);

  it("auto-hydrates linkedSurfaces for in-script checks.clashes without reads.linked and keeps output_hash identical on bim_apply_output", async () => {
    // Script intentionally omits `reads.linked: true`; LINKED_SCRIPT_USAGE_RE matches `checks.clashes`.
    const script = [
      'import { checks, defineScript, routes, units } from "@permitzip/bim-script";',
      "export default defineScript({",
      '  kind: "layout",',
      "  reads: { levels: true },",
      "  parameters: {},",
      "  run(ctx) {",
      "    const lvl = ctx.model.levels()[0];",
      "    routes.along(ctx, {",
      "      level: lvl.id,",
      '      domain: "pipe",',
      '      size: routes.pipe(units.in(2), "copper"),',
      '      system: { id: "sys-dcw-1", kind: "domestic_cold_water", name: "Cold Water" },',
      "      height: units.mm(2600),",
      "      points: [{ x: units.mm(1000), y: units.mm(4000) }, { x: units.mm(5500), y: units.mm(4000) }],",
      "    });",
      '    const hits = checks.clashes(ctx, { types: ["hard"], scope: "all" });',
      '    const linkedHits = hits.filter((f) => f.linked && f.linked.length > 0);',
      '    ctx.report("in_script_clashes", { total: hits.length, linkedCount: linkedHits.length, linkedGlobalIds: linkedHits.flatMap((f) => (f.linked ?? []).map((l) => l.globalId)) });',
      '    ctx.label(`Routed pipe (${linkedHits.length} linked clash)`);',
      "  },",
      "});",
      "",
    ].join("\n");

    const preview = (await call("bim_run_script", {
      model_id: "linked-clash-demo",
      script: { source: script, reads: { levels: true } },
    })).body;

    expect(preview.status).toBe("previewed");
    const reports = preview.report as Array<{ label: string; value: { total: number; linkedCount: number; linkedGlobalIds: string[] } }>;
    const inScript = reports.find((r) => r.label === "in_script_clashes")?.value;
    expect(inScript?.linkedCount).toBeGreaterThanOrEqual(1);
    expect(inScript?.linkedGlobalIds).toContain("host-wall-1");

    // Re-running inside bim_apply_output must auto-hydrate the same linked sources,
    // producing the identical label/report/output_hash and saving cleanly.
    const applyArgs = (preview.apply_with as { args: Body }).args;
    const applied = (await call("bim_apply_output", applyArgs)).body;
    expect(applied.status).toBe("saved");
    // The saved revision is checked against the same linked models the preview saw.
    const verification = applied.verification as { verdict: string; findings: { introduced: { id: string; rule: string }[]; note?: string } };
    expect(verification.findings.note).toBeUndefined();
    expect(verification.findings.introduced.some((f) => f.rule === "clash-hard" && f.id.includes("host-wall-1"))).toBe(true);
    expect(verification.verdict).toBe("verified with new findings");
  }, 120_000);

  it("passes host linkedSurfaces to bim_run_script(..., clashes: true), respects clashes.include_linked: false, and supports read-only scope: all", async () => {
    // Plain edit script that does NOT mention `linked` or `checks` at all.
    const conduitScript = [
      'import { defineScript, routes, units } from "@permitzip/bim-script";',
      "export default defineScript({",
      '  kind: "layout",',
      "  reads: { levels: true },",
      "  parameters: {},",
      "  run(ctx) {",
      "    const lvl = ctx.model.levels()[0];",
      "    routes.along(ctx, {",
      "      level: lvl.id,",
      '      domain: "conduit",',
      '      size: routes.conduit(units.in(2), "emt"),',
      '      system: { id: "sys-pwr-1", kind: "power", name: "Power Conduit" },',
      "      height: units.mm(3050),",
      "      points: [{ x: units.mm(5000), y: units.mm(6000) }, { x: units.mm(7500), y: units.mm(6000) }],",
      "    });",
      '    ctx.label("Route conduit through linked beam");',
      "  },",
      "});",
      "",
    ].join("\n");

    const fetchesBefore = linkedFetchCount;
    const withLinked = (await call("bim_run_script", {
      model_id: "linked-clash-demo",
      script: { source: conduitScript, reads: { levels: true } },
      clashes: true,
    })).body;
    expect(withLinked.status).toBe("previewed");
    expect(linkedFetchCount).toBeGreaterThan(fetchesBefore);

    const clashesOn = withLinked.clashes as {
      include_linked?: boolean;
      linked_models?: number;
      total: number;
      findings?: Array<{ rule: string; linked?: Array<{ globalId: string; modelId: string }> }>;
    };
    expect(clashesOn.include_linked).toBe(true);
    expect(clashesOn.linked_models).toBe(1);
    expect(clashesOn.total).toBeGreaterThanOrEqual(1);
    expect(
      clashesOn.findings?.some((f) => f.rule === "clash-hard" && f.linked?.some((l) => l.globalId === "host-beam-1")),
    ).toBe(true);

    // Explicit include_linked: false suppresses linked clashes cleanly.
    const withoutLinked = (await call("bim_run_script", {
      model_id: "linked-clash-demo",
      script: { source: conduitScript, reads: { levels: true } },
      clashes: { include_linked: false, types: ["hard"] },
    })).body;
    expect(withoutLinked.status).toBe("previewed");
    const clashesOff = withoutLinked.clashes as {
      include_linked?: boolean;
      linked_models?: number;
      total: number;
      findings?: unknown[];
    };
    expect(clashesOff.include_linked).toBe(false);
    expect(clashesOff.linked_models).toBe(0);
    expect(clashesOff.total).toBe(0);
    expect(clashesOff.findings).toEqual([]);

    // Read-only script (steps === 0) with clashes: { scope: "all" } checks the saved model
    // (which already has the pipe saved by the previous test clashing with host-wall-1).
    const readOnlyScript = [
      'import { defineScript } from "@permitzip/bim-script";',
      "export default defineScript({",
      '  kind: "report",',
      "  reads: { levels: true },",
      "  parameters: {},",
      "  run(ctx) {",
      '    ctx.report("level_count", ctx.model.levels().length);',
      "  },",
      "});",
      "",
    ].join("\n");

    const readOnlyRun = (await call("bim_run_script", {
      model_id: "linked-clash-demo",
      script: { source: readOnlyScript, reads: { levels: true } },
      clashes: { scope: "all", types: ["hard"] },
    })).body;
    expect(readOnlyRun.status).toBe("reported");
    const readOnlyClashes = readOnlyRun.clashes as {
      scope: string;
      include_linked?: boolean;
      linked_models?: number;
      total: number;
      findings?: Array<{ rule: string; linked?: Array<{ globalId: string }> }>;
    };
    expect(readOnlyClashes.scope).toBe("all");
    expect(readOnlyClashes.include_linked).toBe(true);
    expect(readOnlyClashes.linked_models).toBe(1);
    expect(readOnlyClashes.total).toBeGreaterThanOrEqual(1);
    expect(
      readOnlyClashes.findings?.some((f) => f.rule === "clash-hard" && f.linked?.some((l) => l.globalId === "host-wall-1")),
    ).toBe(true);
  }, 120_000);
});
