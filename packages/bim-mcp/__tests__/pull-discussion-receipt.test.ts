/**
 * @jest-environment node
 */
import type { ScriptPullRequest } from "@permitzip/bim-script";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { LOCAL_SCHEMAS, createBimToolServer } from "@permitzip/bim-mcp";
import { LOCAL_RUNS_WHERE, createLocalHost, startInMemoryModelServer, starterModel } from "@permitzip/bim-mcp/local";

const REPO_ROOT = resolve(__dirname, "../../..");
type Body = Record<string, unknown>;

function bodyOf(result: unknown): Body {
  const text = ((result as { content?: { text?: string }[] }).content ?? [])[0]?.text ?? "";
  return text.trimStart().startsWith("{") ? (JSON.parse(text) as Body) : { message: text };
}

test("a saved review comment names the discussion without claiming a model landing", async () => {
  installFirstPartyAddOns();
  const models = startInMemoryModelServer({ branches: true, seededModelsOnly: true });
  const model_id = "discussion-demo";
  const client = new Client({ name: "pull-discussion", version: "1.0.0" });
  const pull: ScriptPullRequest = {
    id: "00000000-0000-4000-8000-000000000001", number: 1, version: 4, title: "Check level", body: "",
    status: "open", author: { id: "author", name: "Alex" }, createdAt: "", updatedAt: "",
    branchId: "upper", branchName: "Upper", targetId: null, targetName: "Main", branchHead: 3, mainHead: 2, baseRevision: 2,
    elementIds: ["level"], blockers: [], canComment: true, reviewers: [{ id: "reviewer", name: "Chris", state: "pending" }],
    checks: null, threads: [], events: [],
  };
  try {
    await models.seed(starterModel(model_id));
    const local = createLocalHost({ server: models, repoRoot: REPO_ROOT, approve: "auto" });
    const host = {
      ...local,
      pullRequests: {
        read: async () => [pull],
        comment: async () => ({ id: pull.id, version: pull.version + 1 }),
      },
    };
    const server = createBimToolServer({ host, schemas: LOCAL_SCHEMAS, runsWhere: LOCAL_RUNS_WHERE });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
    const source = `import { defineScript, pullRequests } from "@permitzip/bim-script";
export default defineScript({
  kind: "layout", reads: { pullRequests: "${pull.id}" }, parameters: {},
  run(ctx) { pullRequests.requestReview(ctx, { body: "Check the upper level." }); },
});
`;
    const preview = bodyOf(await client.callTool({ name: "bim_run_script", arguments: { model_id, script: { source } } }));
    expect(preview).toMatchObject({ status: "previewed" });
    const saved = bodyOf(await client.callTool({ name: "bim_apply_output", arguments: (preview.apply_with as { args: Body }).args }));
    expect(saved).toMatchObject({ status: "saved", action: "pull_comment", pull_id: pull.id, version: 5 });
    expect(saved).not.toHaveProperty("landed_on");
  } finally {
    await client.close();
    await models.close();
  }
}, 120_000);
