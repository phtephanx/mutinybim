import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { createBimToolServer, LOCAL_SCHEMAS } from "@permitzip/bim-mcp";
import { createLocalHost, LOCAL_RUNS_WHERE, startInMemoryModelServer } from "@permitzip/bim-mcp/local";
import { localToolPacks } from "@permitzip/bim-mcp-packs";
import { KIT_EXAMPLES } from "@permitzip/bim-script";
import { z } from "zod";
import { indexBudget, largest, toolBudget } from "./budgets";

const help = `Measure both default and programmable MCP answers without writing files or opening a model.
On your branch run npm run reference:budget or npm run --silent reference:budget -- --json.
To check the combined result, start with a clean working tree, run git fetch origin
and git merge --no-commit --no-ff origin/main, then run the report again.
If the merge is still in progress, run git merge --abort to restore your branch.
The report prints sizes to stdout. The cap tests enforce the limits.`;

const answerSchema = z.looseObject({
  examples: z.union([
    z.array(z.string()),
    z.object({ count: z.number(), featured: z.array(z.string()) }),
  ]).optional(),
  module: z.string(),
  tasks: z.record(z.string(), z.string()).optional(),
});

async function measure() {
  const models = startInMemoryModelServer();
  const client = new Client({ name: "reference-budget", version: "1" });
  const host = createLocalHost({ server: models, repoRoot: process.cwd(), readOnly: true });
  try {
    const server = createBimToolServer({
      host, schemas: LOCAL_SCHEMAS, runsWhere: LOCAL_RUNS_WHERE, packs: [localToolPacks(host, process.cwd())],
    });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    await client.connect(b);
    const { tools } = await client.listTools();
    const reply = await client.callTool({ name: "bim_script_reference", arguments: {} });
    const [{ text }] = z.tuple([z.object({ text: z.string() })]).parse(reply.content);
    if (reply.isError) throw new Error(text);
    const answer = answerSchema.parse(JSON.parse(text));
    // The index may list a prefix with examples_more, or a featured selection.
    const listed = Array.isArray(answer.examples) ? answer.examples : answer.examples?.featured;
    const total = Array.isArray(answer.examples) ? KIT_EXAMPLES.length : answer.examples?.count;
    const titles = listed?.filter(row => row.includes(": ")).length;
    const aliases = Object.entries(answer.tasks ?? {}).filter(([task, name]) => task === name).length;
    const format = listed
      ? `${answer.module.includes("export default") ? "full" : "short"} hints, ${aliases} task aliases, ${listed.length} of ${total} examples listed, ${titles} titles`
      : "programmable guide";
    return { format, reference: indexBudget(answer, text.length), tools: toolBudget(tools) };
  } finally {
    await client.close();
    host.dispose();
    await models.close();
  }
}

function printReport({ format, reference, tools }: Awaited<ReturnType<typeof measure>>) {
  console.log(`Reference ${reference.used} chars (<${reference.limit}, ${reference.headroom} spare), ${format}`);
  console.log(`Largest sections in characters — ${largest(reference.sections)}`);
  console.log(`tools/list ~${tools.used} tokens (chars/4, cap ${tools.limit}, ${tools.headroom} spare)`);
  console.log("Tool                       Description   Schema   Total (chars)");
  for (const row of tools.sections) {
    console.log(row.name.padEnd(26), ...[row.description, row.schema, row.chars].map(n => String(n).padStart(9)));
  }
}

if (process.argv.includes("--help")) {
  console.log(help);
} else {
  installFirstPartyAddOns();
  // Only this CLI process changes modes. Each server captures its mode on registration.
  delete process.env.MUTINYBIM_REFERENCE_INDEX;
  const standard = await measure();
  process.env.MUTINYBIM_REFERENCE_INDEX = "programmable";
  const report = { standard, programmable: await measure() };
  if (process.argv.includes("--json")) console.log(JSON.stringify(report));
  else for (const entry of Object.values(report)) printReport(entry);
}
