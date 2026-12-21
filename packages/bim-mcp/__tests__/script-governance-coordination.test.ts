/**
 * @jest-environment node
 *
 * End-to-end coordination checks for the scripting API's governance,
 * strictProvenance blocking_decisions, reference index, and linked-detail
 * staleness paths across bim-mcp + bim-script + bim-kernel.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { withShowcaseFixture } from "../../bim-first-party/testing/showcase";
import { createBimToolServer, LOCAL_SCHEMAS } from "../src/index";
import { createLocalHost, LOCAL_RUNS_WHERE, startInMemoryModelServer } from "../src/local/index";
import { outputHash } from "../src/scripts/change-summary";
import { parseScriptOutput, type ScriptOutput } from "@permitzip/bim-script";

installFirstPartyAddOns();

type JsonObject = Record<string, unknown>;

async function callJson(client: Client, name: string, args: JsonObject): Promise<{ text: string; body: JsonObject }> {
  const result = await client.callTool({ name, arguments: args });
  const content = Array.isArray(result.content) ? result.content : [];
  const first = content[0] as { type?: string; text?: string } | undefined;
  const text = typeof first?.text === "string" ? first.text : "";
  return { text, body: JSON.parse(text) as JsonObject };
}

describe("script governance coordination (MCP + bim-script + bim-kernel)", () => {
  const FULL_KINDS = [
    "part",
    "part_type",
    "run_segment",
    "run_fitting",
    "mep_system",
    "service_link",
    "view",
    "sheet",
    "viewport",
    "determination",
  ];

  const freshShowcase = withShowcaseFixture();

  async function openShowcaseClient() {
    const models = startInMemoryModelServer();
    const showcase = freshShowcase();
    await models.seed(showcase);
    const host = createLocalHost({ server: models, repoRoot: process.cwd(), approve: "auto" });
    const server = createBimToolServer({ host, schemas: LOCAL_SCHEMAS, runsWhere: LOCAL_RUNS_WHERE });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "script-governance-test", version: "1.0.0" });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    return {
      modelId: showcase.modelId,
      revision: showcase.revision,
      client,
      models,
      close: async () => {
        host.dispose();
        await client.close();
        await models.close();
      },
    };
  }

  it("exposes provenance rules and worked recipe in bim_script_reference within the core tool budget", async () => {
    const env = await openShowcaseClient();
    try {
      const { tools } = await env.client.listTools();
      expect(tools.length).toBeLessThanOrEqual(10);

      const { body: index } = await callJson(env.client, "bim_script_reference", {});
      const rules = index.rules as Record<string, string>;
      expect(rules.provenance).toContain("strictProvenance");
      expect(rules.provenance).toContain("blocking_decisions");
      expect(rules.provenance).toContain("ctx.decisions.supersede");

      const tasks = index.tasks as Record<string, string>;
      // The index may advertise a shorter lookup topic to fit the tool budget.
      const lookup = tasks["provenance and decisions"];
      expect(lookup).toEqual(expect.any(String));
      const { body: topic } = await callJson(env.client, "bim_script_reference", { topic: lookup });
      const name = "Provenance, locked decisions and detail staleness";
      expect(topic).toMatchObject({ kind: "recipe", name, task: "provenance and decisions" });
      const { body: canonical } = await callJson(env.client, "bim_script_reference", { topic: name });
      expect(topic).toEqual(canonical);
      expect(JSON.stringify(topic)).toContain("ctx.decisions.supersede");
      expect(JSON.stringify(topic)).toContain("documents.linkedDetails");
    } finally {
      await env.close();
    }
  });

  it("returns blocking_decisions without leaking privateNote on locked edit refusal and applyOutsideOutput", async () => {
    const env = await openShowcaseClient();
    try {
      const { text, body } = await callJson(env.client, "bim_run_script", {
        model_id: env.modelId,
        script: {
          reads: { levels: true, kinds: FULL_KINDS },
          source: `import { defineScript } from "@permitzip/bim-script";
export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ${JSON.stringify(FULL_KINDS)} },
  parameters: {},
  run(ctx) {
    ctx.edit({ type: "move_elements", ids: ["rpz-1"], delta: { x: 10, y: 0, z: 0 } });
    ctx.note({ publicNote: "Attempted move on locked RPZ without superseding determination." });
    ctx.label("Attempt move on rpz-1");
  },
});`,
        },
      });
      expect(body.status).toBe("stopped");
      expect(body.nothing_changed).toBe(true);
      const blocking = body.blocking_decisions as Array<{ id: string; subjectId: string; publicNote?: string }>;
      expect(Array.isArray(blocking)).toBe(true);
      expect(blocking.some((d) => d.id === "det-rpz-selection" && d.subjectId === "rpz-1")).toBe(true);
      expect(typeof body.guidance).toBe("string");
      expect(text).not.toContain("privateNote");

      // Outside-client apply path must also surface blocking_decisions when strictProvenance refuses.
      const outsideOutput: ScriptOutput = parseScriptOutput({
        kind: "edits",
        label: "Outside edit on locked rpz-1",
        steps: 1,
        batches: [
          {
            type: "batch_edits",
            label: "Outside edit on locked rpz-1",
            commands: [
              { type: "move_elements", ids: ["rpz-1"], delta: { x: 10, y: 0, z: 0 } },
            ],
          },
        ],
      });
      if (outsideOutput.kind !== "edits") throw new Error("expected edits ScriptOutput");
      const { text: outsideText, body: outsideBody } = await callJson(env.client, "bim_apply_output", {
        model_id: env.modelId,
        base_revision: env.revision,
        output: outsideOutput,
        output_hash: outputHash(outsideOutput),
        label: outsideOutput.label,
        steps: outsideOutput.steps,
        changes: { creates: 0, edits: 1, deletes: 0 },
        approval: "ask_every_time",
        provenance: { script_hash: `sha256:${"0".repeat(64)}`, kit_version: "0.2.0", client: "jest" },
      });
      expect(outsideBody.status).toBe("refused");
      const outsideBlocking = outsideBody.blocking_decisions as Array<{ id: string; subjectId: string }>;
      expect(Array.isArray(outsideBlocking)).toBe(true);
      expect(outsideBlocking.some((d) => d.id === "det-rpz-selection" && d.subjectId === "rpz-1")).toBe(true);
      expect(typeof outsideBody.guidance).toBe("string");
      expect(outsideText).not.toContain("privateNote");
    } finally {
      await env.close();
    }
  });

  it("previews and applies atomic supersede + linked detail staleness cleanly without privateNote leakage", async () => {
    const env = await openShowcaseClient();
    try {
      const { text: prevText, body: prev } = await callJson(env.client, "bim_run_script", {
        model_id: env.modelId,
        script: {
          reads: { levels: true, kinds: FULL_KINDS },
          source: `import { defineScript, documents } from "@permitzip/bim-script";
export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ${JSON.stringify(FULL_KINDS)} },
  parameters: {},
  run(ctx) {
    const linked = documents.linkedDetails(ctx, "fco-1");
    ctx.report("linked_details", linked);
    ctx.edit({ type: "set_parameters", id: "fco-1", scope: "instance", values: { riser_height: 700 } });
    ctx.note({
      publicNote: "Raised exterior cleanout riser height for traffic-rated cover.",
      privateNote: "INTERNAL-QA-SECRET-9941: confirm cast-iron rim rating",
    });
    ctx.label("Update GCO-1 riser height");
  },
});`,
        },
      });
      expect(prev.status).toBe("previewed");
      expect(prevText).not.toContain("INTERNAL-QA-SECRET-9941");
      const detailImpacts = prev.detail_impacts as Array<{ viewId: string; matchedElementIds: string[] }>;
      expect(detailImpacts.some((d) => d.viewId === "view-detail-fco" && d.matchedElementIds.includes("fco-1"))).toBe(true);

      const applyWith = prev.apply_with as { tool: string; args: JsonObject };
      expect(applyWith.tool).toBe("bim_apply_output");
      const { body: applied } = await callJson(env.client, "bim_apply_output", applyWith.args);
      expect(applied.status).toBe("saved");
      expect(applied.revision).toBe(env.revision + 1);
    } finally {
      await env.close();
    }
  });
});
