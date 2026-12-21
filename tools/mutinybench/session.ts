import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { DEFAULT_SETTINGS, type ModelState } from "@permitzip/bim-kernel";
import { LOCAL_SCHEMAS, TOOL_FAMILIES, createBimToolServer } from "@permitzip/bim-mcp";
import { LOCAL_RUNS_WHERE, createLocalHost, serveHttp, startInMemoryModelServer } from "@permitzip/bim-mcp/local";
import { localToolPacks } from "@permitzip/bim-mcp-packs";
import { readFileSync } from "node:fs";
import path from "node:path";
import { HEALTH_SCRIPT, runnerHealthVerdict } from "./attribution";
import { declaredReads, runScriptThroughTools, toolBody, type ToolBody } from "./script-flow";
import type { WireMessage } from "./wire";

/**
 * The MutinyBIM tool server for one run: an in-memory model server holding a
 * fresh copy of the request's model, the open local host, the core pack as
 * the default tool list (the add-on families are there and off, as
 * `mutinybim-mcp` serves them), over streamable HTTP on this computer. Every
 * MCP message is passed to `onWire` at the server, whatever the agent is.
 */

export interface Session {
  /** Streamable HTTP endpoint: http://127.0.0.1:<port>/mcp. */
  readonly url: string;
  /** The model as committed right now. */
  head(): Promise<ModelState>;
  /**
   * Previews a trivial read-only script on the run's model through a
   * connection the trace doesn't record, to prove the script runner starts.
   * Changes nothing.
   */
  checkRunner(): Promise<RunnerHealth>;
  close(): Promise<void>;
}

export interface RunnerHealth {
  readonly ok: boolean;
  readonly status: string;
  readonly message: string;
  readonly ms: number;
}

export interface SessionOptions {
  readonly model: ModelState;
  readonly repoRoot: string;
  readonly approve: "auto" | "ask";
  /** Where add-on tools write printed sheets and pictures (inside the run's workspace). */
  readonly filesDir: string;
  readonly onWire?: (message: WireMessage) => void;
}

/** What the server tells the agent about itself, in the words `mutinybim-mcp` uses. */
function instructionsFor(modelId: string, approve: "auto" | "ask"): string {
  return (
    `Models here: ${modelId} (on an in-memory model server (nothing is kept after it stops)); project_id may be left out. ` +
    `Scripts run ${LOCAL_RUNS_WHERE}. ` +
    (approve === "auto" ? "Approvals: --approve auto, so changes land without asking (a local demo). " : "Approvals: every change asks the person in their client before it lands. ")
  );
}

type Transport = Parameters<McpServer["connect"]>[0];

/** Passes every message this server receives and sends to `onWire`. */
function tapped(server: McpServer, session: number, onWire: (message: WireMessage) => void): McpServer {
  const connect = server.connect.bind(server);
  server.connect = async (transport: Transport) => {
    const send = transport.send.bind(transport);
    transport.send = (message, options) => {
      onWire({ dir: "out", session, message });
      return send(message, options);
    };
    await connect(transport);
    const deliver = transport.onmessage;
    transport.onmessage = (message, extra) => {
      onWire({ dir: "in", session, message });
      deliver?.(message, extra);
    };
  };
  return server;
}

function makeServers(options: SessionOptions) {
  // The kernel carries no trade: duct, pipe and wire are first-party add-ons, installed before any model is decided.
  installFirstPartyAddOns();
  const models = startInMemoryModelServer();
  const host = createLocalHost({ server: models, repoRoot: options.repoRoot, approve: options.approve });
  const instructions = instructionsFor(options.model.modelId, options.approve);
  let sessions = 0;
  const untapped = (families: readonly string[] = []): McpServer =>
    createBimToolServer({ host, schemas: LOCAL_SCHEMAS, runsWhere: LOCAL_RUNS_WHERE, instructions, families, packs: [localToolPacks(host, options.filesDir)] });
  const make = (families: readonly string[] = []): McpServer => {
    const server = untapped(families);
    return options.onWire ? tapped(server, ++sessions, options.onWire) : server;
  };
  return { models, host, make, untapped };
}

/** A client joined in this process (no HTTP) to a server that `onWire` doesn't see. */
async function withClient<T>(server: McpServer, work: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ name: "mutinybench-runner", version: "1.0.0" });
  try {
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(b), client.connect(a)]);
    return await work(client);
  } finally {
    await client.close();
  }
}

export async function startSession(options: SessionOptions): Promise<Session> {
  const { models, host, make, untapped } = makeServers(options);
  await models.seed(JSON.parse(JSON.stringify(options.model)) as ModelState);
  const http = await serveHttp(make, { port: 0, host: "127.0.0.1", families: TOOL_FAMILIES });
  const modelId = options.model.modelId;
  return {
    url: http.url,
    async head() {
      const model = await models.head(modelId);
      if (!model) throw new Error(`The model server has no model ${modelId}.`);
      return model;
    },
    async checkRunner() {
      const t0 = Date.now();
      const body = await withClient(untapped(), async (client) =>
        toolBody(await client.callTool({ name: "bim_run_script", arguments: { model_id: modelId, script: { source: HEALTH_SCRIPT, reads: declaredReads(HEALTH_SCRIPT) } } }, undefined, { timeout: 120_000 })),
      );
      return { ...runnerHealthVerdict(body), ms: Date.now() - t0 };
    },
    async close() {
      await http.close();
      host.dispose();
      await models.close();
    },
  };
}

/** A client joined to a fresh server in this process (no HTTP), for the runner's own calls. */
async function withLocalClient<T>(options: SessionOptions, work: (client: Client, head: () => Promise<ModelState | null>) => Promise<T>): Promise<T> {
  const { models, host, make } = makeServers(options);
  await models.seed(JSON.parse(JSON.stringify(options.model)) as ModelState);
  try {
    return await withClient(make(), (client) => work(client, () => models.head(options.model.modelId)));
  } finally {
    host.dispose();
    await models.close();
  }
}

export interface ServedTool {
  readonly name: string;
  readonly description: string;
}

/** The default tool list an agent gets from this server, and the server's instructions. */
export async function servedTools(repoRoot: string, approve: "auto" | "ask", filesDir: string): Promise<{ readonly tools: ServedTool[]; readonly instructions: string }> {
  const model: ModelState = { modelId: "probe", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  return withLocalClient({ model, repoRoot, approve, filesDir }, async (client) => {
    const listed = await client.listTools();
    return { tools: listed.tools.map((t) => ({ name: t.name, description: t.description ?? "" })), instructions: client.getInstructions() ?? "" };
  });
}

export class ModelBuildError extends Error {}

/** Runs one script on `model` through the core tools and returns the model after it was applied. */
export async function applyScript(model: ModelState, source: string, repoRoot: string, filesDir: string, what: string): Promise<ModelState> {
  return withLocalClient({ model, repoRoot, approve: "auto", filesDir }, async (client, head) => {
    const call = async (name: string, args: ToolBody) => toolBody(await client.callTool({ name, arguments: args }));
    const run = await runScriptThroughTools(call, model.modelId, source);
    if (run.findings.length > 0) throw new ModelBuildError(`${what}: bim_check_output found ${JSON.stringify(run.findings).slice(0, 800)}`);
    if (run.applied !== "saved") throw new ModelBuildError(`${what}: the script wasn't applied (${JSON.stringify(run.apply ?? run.preview).slice(0, 800)})`);
    const after = await head();
    if (!after) throw new ModelBuildError(`${what}: the model server has no model after the apply.`);
    return after;
  });
}

function emptyModel(modelId: string): ModelState {
  return { modelId, revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
}

/**
 * The model a request starts from, built from nothing: "empty" (no elements,
 * no level), "showcase" (the seeded demo model), or an example script
 * (packages/bim-script/examples/<name>.ts) run through the core tools on an
 * empty model; then the request's setup script, when it has one.
 */
export async function buildModel(name: string, setupSource: string | null, repoRoot: string, filesDir: string): Promise<ModelState> {
  installFirstPartyAddOns();
  let model: ModelState;
  if (name === "empty") model = emptyModel(name);
  else if (name === "showcase") model = createShowcaseDemoModel(name);
  else {
    if (!/^[a-z0-9-]+$/.test(name)) throw new ModelBuildError(`"${name}" isn't a model name (an example script's name, "empty" or "showcase").`);
    let source: string;
    try {
      source = readFileSync(path.join(repoRoot, "packages/bim-script/examples", `${name}.ts`), "utf8");
    } catch {
      throw new ModelBuildError(`No example script "${name}" in packages/bim-script/examples.`);
    }
    model = await applyScript(emptyModel(name), source, repoRoot, filesDir, `example ${name}`);
  }
  return setupSource === null ? model : applyScript(model, setupSource, repoRoot, filesDir, `setup script on ${name}`);
}
