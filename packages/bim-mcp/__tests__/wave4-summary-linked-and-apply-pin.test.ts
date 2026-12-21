/**
 * @jest-environment node
 *
 * Wave 4 Slice 1 MCP & Script tests:
 * - (B) `bim_model_summary` returns compact `linked_models` from host-provided
 *   `linkedSurfaces` AND model-embedded references, and `ctx.model.linkedModels()`
 *   exposes them inside `bim_run_script` (with automatic linked-surface hydration).
 * - (C) Issue #827:
 *   1. Retrying unpinned `bim_apply_output` with identical `apply_with.args` after it
 *      already landed is idempotent and never applies a relative edit twice.
 *   2. Rebasing an unpinned preview behind HEAD refuses with `stale_preview` naming the
 *      conflicting element IDs when another actor modified a target element in between,
 *      instead of silently overwriting their edit.
 *   3. Disjoint unpinned rebases (#669) continue to land cleanly onto HEAD.
 */
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import type { LinkedSurfaceSource } from "@permitzip/bim-kernel";
import { CORE_TOOL_BUDGET, LOCAL_SCHEMAS, createBimToolServer } from "@permitzip/bim-mcp";
import {
  LOCAL_RUNS_WHERE,
  createLocalHost,
  startInMemoryModelServer,
  starterModel,
  type LocalModelServer,
} from "@permitzip/bim-mcp/local";
import { outputHash } from "../src/scripts/change-summary";

const REPO_ROOT = resolve(__dirname, "../../..");

type Body = Record<string, unknown>;

function bodyOf(result: unknown): Body {
  const content = (result as { content?: { type: string; text?: string }[] }).content ?? [];
  const text = content[0]?.text ?? "";
  return text.trimStart().startsWith("{") ? (JSON.parse(text) as Body) : { message: text };
}

const SAMPLE_LINKED_SOURCES: readonly LinkedSurfaceSource[] = [
  {
    modelId: "ifc-arch-01",
    label: "Architectural Shell.ifc",
    revision: "rev-2026-12-01",
    elements: [
      { globalId: "g-storey-1", name: "Level 1", ifcClass: "IfcBuildingStorey", kind: "storey", box: [0, 0, 0, 10000, 8000, 0] },
      { globalId: "g-storey-2", name: "Level 2", ifcClass: "IfcBuildingStorey", kind: "storey", box: [0, 0, 3600, 10000, 8000, 3600] },
      { globalId: "g-wall-1", name: "North Wall", ifcClass: "IfcWallStandardCase", kind: "wall", box: [0, 0, 0, 10000, 200, 3600] },
      { globalId: "g-wall-2", name: "South Wall", ifcClass: "IfcWall", kind: "wall", box: [0, 7800, 0, 10000, 8000, 3600] },
      { globalId: "g-door-1", name: "Entry Door", ifcClass: "IfcDoor", kind: "door", box: [4500, 0, 0, 5400, 200, 2100] },
      // Older indexes can report only the IFC class, without a normalized kind.
      { globalId: "g-wall-3", name: "Partition", ifcClass: "IfcWallElementedCase", kind: "other", box: [0, 200, 0, 200, 7800, 3600] },
      { globalId: "g-door-2", name: "Service Door", ifcClass: "IfcDoorStandardCase", kind: "other", box: [0, 400, 0, 200, 1300, 2100] },
      { globalId: "g-window", name: "Window", ifcClass: "IfcWindowStandardCase", kind: "other", box: [0, 2000, 900, 200, 3000, 2200] },
      { globalId: "g-void", name: "Vent", ifcClass: "IfcOpeningStandardCase", kind: "other", box: [0, 3300, 2100, 200, 3600, 2400] },
      { globalId: "g-space-1", name: "Lobby 101", ifcClass: "IfcSpace", kind: "space", box: [200, 200, 0, 9800, 7800, 3000] },
    ],
  },
];

describe("Wave 4 (B) & (C): bim_model_summary linked_models, ctx.model.linkedModels(), and #827 unpinned apply safety", () => {
  let models: LocalModelServer;
  let client: Client;
  let analysisRuns = 0;
  let failAnalysis = false;
  let revoked: "read" | "script" | null = null;
  let disposeHost: (() => void) | undefined;

  async function call(name: string, args: Body): Promise<Body> {
    return bodyOf(await client.callTool({ name, arguments: args }));
  }

  beforeAll(async () => {
    installFirstPartyAddOns();
    models = startInMemoryModelServer();
    await models.seed(starterModel("demo"));
    const host = createLocalHost({
      server: models,
      repoRoot: REPO_ROOT,
      approve: "auto",
      runAnalyses: async ({ dryRun }) => !dryRun && failAnalysis ? [
        { engine: "mock-energy", status: "failed", error: "Analysis unavailable" },
      ] : [{
        engine: "mock-energy",
        status: "completed",
        writebackCommands: [{ type: "update_level", levelId: "level-1", name: `Analyzed-${dryRun ? 1 : ++analysisRuns}` }],
      }],
      linkedSurfaces: async (_extra, _project, modelId) => ({
        sources: modelId === "demo" ? SAMPLE_LINKED_SOURCES : [], note: "Viewer bounds only.",
      }),
    });
    disposeHost = () => host.dispose();
    const server = createBimToolServer({ host: {
      ...host,
      withModel: async (extra, args, work) => {
        if (revoked === "read") throw new Error("No access");
        return host.withModel(extra, args, work);
      },
      authorize: async (extra, ask) => revoked === "script" ? { ok: false as const, reason: "Scripts disabled" } : host.authorize(extra, ask),
    }, schemas: LOCAL_SCHEMAS, runsWhere: LOCAL_RUNS_WHERE });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    client = new Client({ name: "wave4-test-client", version: "0.1.0" });
    await client.connect(clientTransport);
  }, 60_000);

  afterAll(async () => {
    await client.close();
    disposeHost?.();
    await models.close();
  });

  it("exposes linked_models in bim_model_summary and ctx.model.linkedModels() in scripts without growing the core tool budget", async () => {
    const listed = await client.listTools();
    expect(listed.tools.length).toBeLessThanOrEqual(CORE_TOOL_BUDGET);

    const summary = await call("bim_model_summary", { model_id: "demo" });
    expect(summary.linked_note).toBe("Viewer bounds only.");
    expect(summary.linked_models).toEqual([
      {
        id: "ifc-arch-01",
        name: "Architectural Shell.ifc",
        format: "ifc",
        source: "host",
        revision: "rev-2026-12-01",
        element_count: 10,
        level_count: 2,
        wall_count: 3,
        opening_count: 4,
        space_count: 1,
      },
    ]);

    // Script calling ctx.model.linkedModels() without explicitly setting reads.linked
    // still triggers linked surface loading automatically via LINKED_SCRIPT_USAGE_RE.
    const script = [
      'import { defineScript } from "@permitzip/bim-script";',
      "export default defineScript({",
      '  kind: "report",',
      "  reads: { levels: true },",
      "  parameters: {},",
      "  run(ctx) {",
      "    const linked = ctx.model.linkedModels();",
      '    ctx.report("Linked models", { count: linked.length, models: linked });',
      "  },",
      "});",
      "",
    ].join("\n");

    const run = await call("bim_run_script", {
      model_id: "demo",
      script: { source: script, reads: { levels: true } },
    });
    expect(run.status).toBe("reported");
    const reports = run.report as Array<{ label: string; value: { count: number; models: Array<Record<string, unknown>> } }>;
    const report = reports.find((r) => r.label === "Linked models");
    expect(report?.value.count).toBe(1);
    expect(report?.value.models[0]).toMatchObject({
      id: "ifc-arch-01",
      name: "Architectural Shell.ifc",
      format: "ifc",
      source: "host",
      revision: "rev-2026-12-01",
      elementCount: 10,
      levelCount: 2,
      wallCount: 3,
      openingCount: 4,
      spaceCount: 1,
    });
  }, 120_000);

  async function previewWriteback(model_id: string) {
    analysisRuns = 0;
    await models.seed(starterModel(model_id));
    const source = `import { defineScript } from "@permitzip/bim-script";
      export default defineScript({ kind: "layout", reads: { levels: true }, parameters: {}, run(ctx) {
        ctx.analyze({ engine: "mock-energy", writeback: true });
      } });`;
    const preview = await call("bim_run_script", { model_id, script: { source } });
    return (preview.apply_with as { args: Body }).args;
  }

  it("releases the pending analysis when no writeback was saved (#1186)", async () => {
    const model_id = "failed-writeback";
    const args = await previewWriteback(model_id);
    failAnalysis = true;
    try {
      expect(await call("bim_apply_output", args)).toMatchObject({ status: "has_issues", nothing_changed: true });
      expect((await models.head(model_id))?.revision).toBe(0);
    } finally {
      failAnalysis = false;
    }
    expect(await call("bim_apply_output", args)).toMatchObject({ status: "saved", revision: 1 });
  }, 60_000);

  it("shares a zero-step writeback across concurrent and sequential retries (#1186)", async () => {
    const model_id = "writeback";
    const args = await previewWriteback(model_id);
    const [saved, concurrent] = await Promise.all([call("bim_apply_output", args), call("bim_apply_output", args)]);
    expect(analysisRuns).toBe(1);
    expect(concurrent).toEqual(saved);
    expect(saved).toMatchObject({ status: "saved", revision: 1, written_back_count: 1 });
    expect(await call("bim_apply_output", args)).toEqual(saved);
    try {
      for (const permission of ["read", "script"] as const) {
        revoked = permission;
        const denied = await call("bim_apply_output", args);
        expect(denied).toMatchObject({ status: "refused", nothing_changed: true });
        expect(denied).not.toHaveProperty("analyses");
        expect(denied).not.toHaveProperty("revision");
      }
    } finally {
      revoked = null;
    }
    expect(await call("bim_apply_output", args)).toEqual(saved);
    expect(analysisRuns).toBe(1);
    expect(await models.head(model_id)).toMatchObject({ revision: 1, elements: { "level-1": { name: "Analyzed-1" } } });
  }, 60_000);

  it.each([
    { change: "selected", command: { type: "update_level", levelId: "level-1", name: "Lobby" } },
    { change: "unrelated", command: { type: "create_level", levelId: "other", name: "Other", elevationMm: 4000 } },
  ])("checks unpinned selection reads after editing a level ($change) with unchanged output (#1186)", async ({ change, command }) => {
    const model_id = `selection-${change}`;
    await models.seed(starterModel(model_id));
    const source = `import { defineScript } from "@permitzip/bim-script";
      export default defineScript({ kind: "layout", reads: { ids: "selection" }, parameters: {}, run(ctx) {
        if (!ctx.model.selection()[0]) throw new Error("Missing selection");
        ctx.edit({ type: "create_level", levelId: "new-level", name: "Upper", elevationMm: 9000 });
      } });`;
    const preview = await call("bim_run_script", { model_id, selection: ["level-1"], script: { source } });
    const edit = `import { defineScript } from "@permitzip/bim-script";
      export default defineScript({ kind: "layout", reads: { levels: true }, parameters: {}, run(ctx) {
        ctx.edit(${JSON.stringify(command)});
      } });`;
    const other = await call("bim_run_script", { model_id, script: { source: edit } });
    expect(await call("bim_apply_output", (other.apply_with as { args: Body }).args)).toMatchObject({ status: "saved" });
    const result = await call("bim_apply_output", (preview.apply_with as { args: Body }).args);
    if (change === "selected") {
      expect(result).toMatchObject({ status: "stale_preview", conflicting_element_ids: ["level-1"], nothing_changed: true });
      expect((await models.head(model_id))?.revision).toBe(1);
    } else {
      expect(result).toMatchObject({ status: "saved", revision: 2, rebased_from_revision: 0 });
      expect((await models.head(model_id))?.elements["new-level"]).toBeDefined();
    }
  }, 60_000);

  it("makes retrying an unpinned bim_apply_output idempotent (never double-applies a relative move) and blocks stale target overwrites (#827)", async () => {
    // 1. Seed a wall on the starter model's first level.
    const seedScript = [
      'import { defineScript } from "@permitzip/bim-script";',
      "export default defineScript({",
      '  kind: "layout",',
      "  reads: { levels: true },",
      "  parameters: {},",
      "  run(ctx) {",
      "    const lvl = ctx.model.levels()[0];",
      '    ctx.edit({ type: "create_element", elementId: "w-827", kind: "wall", levelId: lvl.id, size: { thicknessMm: 200, heightMm: 3000 }, placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 4000, y: 0 } } });',
      '    ctx.label("Create wall w-827");',
      "  },",
      "});",
      "",
    ].join("\n");
    const seedPreview = await call("bim_run_script", {
      model_id: "demo",
      script: { source: seedScript, reads: { levels: true } },
    });
    const seedApplied = await call("bim_apply_output", (seedPreview.apply_with as { args: Body }).args);
    expect(seedApplied.status).toBe("saved");

    // 2. Preview a relative move (+1000 mm in X) on w-827.
    const moveWallScript = (dx: number) =>
      [
        'import { defineScript } from "@permitzip/bim-script";',
        "export default defineScript({",
        '  kind: "layout",',
        '  reads: { ids: ["w-827"] },',
        "  parameters: {},",
        "  run(ctx) {",
        `    ctx.edit({ type: "move_elements", ids: ["w-827"], delta: { x: ${dx}, y: 0 } });`,
        `    ctx.label("Move w-827 by ${dx}mm");`,
        "  },",
        "});",
        "",
      ].join("\n");

    const movePreview = await call("bim_run_script", {
      model_id: "demo",
      script: { source: moveWallScript(1000), reads: { ids: ["w-827"] } },
    });
    const moveArgs = (movePreview.apply_with as { args: Body }).args;

    // Land once -> wall moves from x=0 to x=1000.
    const firstApply = await call("bim_apply_output", moveArgs);
    expect(firstApply.status).toBe("saved");
    const revAfterFirst = Number(firstApply.revision);
    const headAfterFirst = await models.head("demo");
    const wallAfterFirst = headAfterFirst?.elements["w-827"];
    expect(wallAfterFirst?.kind === "wall" ? wallAfterFirst.start.x : null).toBe(1000);

    // Retry the exact same unpinned apply_with.args -> idempotent, wall stays at x=1000 (NOT x=2000)!
    const retryApply = await call("bim_apply_output", moveArgs);
    expect(retryApply.status).toBe("saved");
    expect(Number(retryApply.revision)).toBe(revAfterFirst);
    const headAfterRetry = await models.head("demo");
    expect(headAfterRetry?.revision).toBe(revAfterFirst);
    const wallAfterRetry = headAfterRetry?.elements["w-827"];
    expect(wallAfterRetry?.kind === "wall" ? wallAfterRetry.start.x : null).toBe(1000);

    // 3. Stale target overwrite check: preview edit A on w-827 at current rev,
    //    then land edit B on w-827 first, then attempt unpinned apply of edit A -> stale_preview naming w-827!
    const previewA = await call("bim_run_script", {
      model_id: "demo",
      script: { source: moveWallScript(500), reads: { ids: ["w-827"] } },
    });
    const argsA = (previewA.apply_with as { args: Body }).args;

    const previewB = await call("bim_run_script", {
      model_id: "demo",
      script: { source: moveWallScript(250), reads: { ids: ["w-827"] } },
    });
    const appliedB = await call("bim_apply_output", (previewB.apply_with as { args: Body }).args);
    expect(appliedB.status).toBe("saved");
    const wallAfterB = (await models.head("demo"))?.elements["w-827"];
    expect(wallAfterB?.kind === "wall" ? wallAfterB.start.x : null).toBe(1250);

    const staleA = await call("bim_apply_output", argsA);
    expect(staleA).toMatchObject({ status: "stale_preview", nothing_changed: true });
    expect(staleA.conflicting_element_ids).toContain("w-827");
    expect(String(staleA.message)).toContain("w-827");
    // Wall stays at Actor B's position (1250), not overwritten/stacked to 1750.
    const wallFinal = (await models.head("demo"))?.elements["w-827"];
    expect(wallFinal?.kind === "wall" ? wallFinal.start.x : null).toBe(1250);

    // 4. Outside output stale target overwrite + retry idempotency.
    const baseRevBeforeOutside = (await models.head("demo"))!.revision;
    const outsideMove = {
      kind: "edits" as const,
      label: "Outside move w-827",
      steps: 1,
      batches: [
        {
          type: "batch_edits" as const,
          label: "Outside move w-827",
          commands: [{ type: "move_elements" as const, ids: ["w-827"], delta: { x: 300, y: 0 } }],
        },
      ],
    };
    const outsideArgs = {
      model_id: "demo",
      base_revision: baseRevBeforeOutside,
      output: outsideMove,
      provenance: { script_hash: `sha256:${"b".repeat(64)}`, kit_version: "0.1.0", client: "wave4-outside" },
      output_hash: outputHash(outsideMove),
      label: "Outside move w-827",
      steps: 1,
      changes: { creates: 0, edits: 1, deletes: 0 },
      approval: "ask_every_time",
    };
    const outsideFirst = await call("bim_apply_output", outsideArgs);
    expect(outsideFirst.status).toBe("saved");
    const outsideRetry = await call("bim_apply_output", outsideArgs);
    expect(outsideRetry.status).toBe("saved");
    expect(Number(outsideRetry.revision)).toBe(Number(outsideFirst.revision));
    const wallAfterOutside = (await models.head("demo"))?.elements["w-827"];
    expect(wallAfterOutside?.kind === "wall" ? wallAfterOutside.start.x : null).toBe(1550);
  }, 180_000);
});
