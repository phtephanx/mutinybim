import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, executeCommand, type ModelState } from "@permitzip/bim-kernel";
import { RUNNER_CONTRACT } from "@permitzip/bim-script";
import { ContainerScriptRunner } from "@permitzip/bim-script-runner/container";
import { CONTAINER_RUNS_WHERE, createLocalHost, LOCAL_RUNS_WHERE, type LocalHost, type LocalHostOptions } from "./local/host";
import { installLocalOptInAddOns } from "./local/opt-in";
import { remoteModelServer, startInMemoryModelServer, type LocalModelServer } from "./local/model-server";
import { renderServiceRenderer } from "./render/service";
import { LOCAL_SCHEMAS } from "./schemas";
import { createBimToolServer, familySlug, TOOL_FAMILIES, type BimToolPack } from "./server";
import { serveHttp, serveStdio } from "./transports";

/**
 * `mutinybim-mcp`: the MutinyBIM tool server on your own computer.
 *
 *   mutinybim-mcp                                  stdio, an in-memory model "demo", approvals asked in your client
 *   mutinybim-mcp --http --port 3333               streamable HTTP at http://127.0.0.1:3333/mcp
 *   mutinybim-mcp --model-server ws://127.0.0.1:3095/sync --model f-a-demo
 *                                                  the models of a running dev server (npm run demo)
 *   mutinybim-mcp --approve auto                   a local demo: changes without exports land without asking
 *   mutinybim-mcp --read-only                      reads and previews only
 *   mutinybim-mcp --no-scripts                     scripts refused
 *   mutinybim-mcp --runner container               each script in a fresh sealed Docker container (no network)
 *   MUTINYBIM_RENDER_SECRET=… mutinybim-mcp --render-url http://127.0.0.1:3200
 *                                                  presentation renders on a render machine (its secret from the environment)
 *   mutinybim-mcp --packs drafting,electrical       [DEPRECATED] the core plus those legacy tool families from the start
 *   mutinybim-mcp --packs all --files ./mutinybim-files
 *                                                  [DEPRECATED] the core plus every legacy add-on tool family; prefer @permitzip/bim-script
 *
 * The default is the core MCP server only (`/mcp`, at most 10 tools; scripts do
 * the rest). All non-core MCP servers (`/packs/<family>/mcp`) and legacy
 * `--packs` tool families are deprecated in favor of `@permitzip/bim-script`.
 */

export interface CliOptions {
  readonly transport: "stdio" | "http";
  readonly port: number;
  readonly host: string;
  readonly modelServer: string | null;
  readonly models: readonly string[];
  readonly approve: "ask" | "auto";
  readonly readOnly: boolean;
  readonly scripts: boolean;
  /** Where scripts run: "local", a fresh process on this computer (the default), or "container", a fresh sealed Docker container per script. */
  readonly runner: "local" | "container";
  /** The container runner's image (default `mutinybim-script-runner`); only with `--runner container`. */
  readonly runnerImage: string | null;
  /** "none": the core only (the default: scripts do the rest). "all": every add-on tool family too. Or the families listed from the start. */
  readonly packs: "none" | "all" | readonly string[];
  /** Where printed sheets, issued sets and saved pictures are written. */
  readonly files: string;
  /** A render machine for presentation renders (its secret: MUTINYBIM_RENDER_SECRET); null renders on this computer. */
  readonly renderUrl: string | null;
}

export const USAGE =
  "usage: mutinybim-mcp [--http [--port 3333] [--host 127.0.0.1]] [--model-server ws://host:port/sync] [--model <id> ...] [--approve ask|auto] [--read-only] [--no-scripts] [--runner local|container [--runner-image <tag>]] [--packs none|all|<family,…>] [--files <dir>] [--render-url <url>]";

export function parseArgs(argv: readonly string[]): CliOptions | { readonly error: string } {
  let transport: CliOptions["transport"] = "stdio";
  let port = 3333;
  let host = "127.0.0.1";
  let modelServer: string | null = null;
  const models: string[] = [];
  let approve: CliOptions["approve"] = "ask";
  let readOnly = false;
  let scripts = true;
  let runner: CliOptions["runner"] = "local";
  let runnerImage: string | null = null;
  let packs: CliOptions["packs"] = "none";
  let files = "mutinybim-files";
  let renderUrl: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = () => {
      const v = argv[++i];
      if (v === undefined || v.startsWith("--")) throw new Error(`${arg} needs a value.`);
      return v;
    };
    try {
      if (arg === "--http") transport = "http";
      else if (arg === "--stdio") transport = "stdio";
      else if (arg === "--port") port = Number(value());
      else if (arg === "--host") host = value();
      else if (arg === "--model-server") modelServer = value();
      else if (arg === "--model") models.push(value());
      else if (arg === "--approve") {
        const v = value();
        if (v !== "ask" && v !== "auto") throw new Error(`--approve is ask or auto, not ${v}.`);
        approve = v;
      } else if (arg === "--read-only") readOnly = true;
      else if (arg === "--no-scripts") scripts = false;
      else if (arg === "--runner") {
        const v = value();
        if (v !== "local" && v !== "container") throw new Error(`--runner is local or container, not ${v}.`);
        runner = v;
      } else if (arg === "--runner-image") runnerImage = value();
      else if (arg === "--packs") {
        const v = value();
        if (v === "none" || v === "all") packs = v;
        else {
          const names = v.split(",").map((s) => s.trim()).filter(Boolean);
          const unknown = names.filter((n) => !familySlug(n));
          if (names.length === 0 || unknown.length > 0) throw new Error(`--packs is none, all or a comma list of families (${TOOL_FAMILIES.join(", ")}), not ${v}.`);
          packs = names.map((n) => familySlug(n) ?? n);
        }
      } else if (arg === "--files") files = value();
      else if (arg === "--render-url") renderUrl = value();
      else return { error: `Unknown option ${arg}. ${USAGE}` };
    } catch (err) {
      return { error: `${err instanceof Error ? err.message : String(err)} ${USAGE}` };
    }
  }
  if (!Number.isInteger(port) || port < 0 || port > 65535) return { error: `--port is a port number. ${USAGE}` };
  if (runnerImage !== null && runner !== "container") return { error: `--runner-image needs --runner container. ${USAGE}` };
  return { transport, port, host, modelServer, models: models.length > 0 ? models : ["demo"], approve, readOnly, scripts, runner, runnerImage, packs, files, renderUrl };
}

/** An empty model with one level, so a first script has somewhere to put things. */
export function starterModel(modelId: string): ModelState {
  const empty: ModelState = { modelId, revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const made = executeCommand(empty, { type: "create_level", levelId: "level-1", name: "Level 1", elevationMm: 0 });
  if (!made.ok) throw new Error(`The starter model couldn't be made: ${made.error.message}`);
  return { ...made.model, revision: 0 as ModelState["revision"] };
}

export interface CliScriptRunner {
  /** The runner for the host; undefined keeps the host's local process runner. */
  readonly runner: LocalHostOptions["runner"];
  /** Where scripts run, in the words the server's instructions and tools use. */
  readonly runsWhere: string;
}

/** The script runner `--runner` asks for. The container runner checks its container before the first script and refuses scripts, saying why, if it isn't sealed. */
export function cliScriptRunner(options: Pick<CliOptions, "runner" | "runnerImage">): CliScriptRunner {
  if (options.runner === "local") return { runner: undefined, runsWhere: LOCAL_RUNS_WHERE };
  return { runner: new ContainerScriptRunner({ limits: RUNNER_CONTRACT, ...(options.runnerImage !== null ? { image: options.runnerImage } : {}) }), runsWhere: CONTAINER_RUNS_WHERE };
}

/** A model server address as the log shows it: a hosted server takes an access key in the address, and the log never shows it. */
export function redactAddress(address: string): string {
  return address.replace(/([?&](?:key|token)=)[^&#]*/gi, "$1…");
}

export interface Started {
  readonly server: LocalModelServer;
  readonly url?: string;
  close(): Promise<void>;
}

/** Starts the server; logs go to stderr (stdout carries the protocol in stdio mode). */
/** Builds the add-on packs for a local host (the bin entry passes `localToolPacks` from @permitzip/bim-mcp-packs). */
export type LocalPacksFactory = (host: LocalHost, filesDir: string) => readonly BimToolPack[];

/** A model server the caller already made and seeded (`mutiny mcp` gives one that saves to a model file), and how the log names it. */
export interface GivenModelServer {
  readonly server: LocalModelServer;
  readonly where: string;
  /** Only the launching host can supply geometry for its own model server. */
  readonly linkedSurfaces?: LocalHostOptions["linkedSurfaces"];
}

/** Optional transport overrides for in-process testing without mutating ESM exports. */
export interface CliTransportOverrides {
  readonly serveStdio?: typeof serveStdio;
}

export async function startCli(
  options: CliOptions,
  repoRoot: string,
  packsFor?: LocalPacksFactory,
  given?: GivenModelServer,
  transportsOverride?: CliTransportOverrides,
): Promise<Started> {
  const undo = await installLocalOptInAddOns();
  try {
    const started = await serveLocal(options, repoRoot, packsFor, given, transportsOverride);
    if (!undo) return started;
    return { ...started, async close() {
      try { await started.close(); } finally { undo(); }
    } };
  } catch (err) {
    undo?.();
    throw err;
  }
}

async function serveLocal(
  options: CliOptions,
  repoRoot: string,
  packsFor?: LocalPacksFactory,
  given?: GivenModelServer,
  transportsOverride?: CliTransportOverrides,
): Promise<Started> {
  // The kernel carries no trade: duct, pipe and wire are first-party add-ons, installed before any model is decided.
  installFirstPartyAddOns();
  const server = given ? given.server : options.modelServer ? remoteModelServer(options.modelServer, options.models) : startInMemoryModelServer();
  if (!given && !options.modelServer) for (const id of options.models) await server.seed(starterModel(id));
  const scriptRunner = cliScriptRunner(options);
  // The secret comes from the environment, never the command line (which other users of the computer can read).
  const renderer = options.renderUrl ? renderServiceRenderer({ url: options.renderUrl, secret: process.env.MUTINYBIM_RENDER_SECRET ?? "", log: (line) => process.stderr.write(`[mutinybim-mcp] ${line}\n`) }) : undefined;
  const host = createLocalHost({
    server, repoRoot, approve: options.approve, readOnly: options.readOnly, scripts: options.scripts,
    ...(given?.linkedSurfaces ? { linkedSurfaces: given.linkedSurfaces } : {}),
    ...(scriptRunner.runner ? { runner: scriptRunner.runner } : {}),
    ...(renderer ? { renderer } : {}),
  });
  const where = given ? given.where : options.modelServer ? `the model server at ${redactAddress(options.modelServer)}` : "an in-memory model server (nothing is kept after it stops)";
  const instructions =
    `Models here: ${options.models.join(", ")} (on ${where}); project_id may be left out. ` +
    `Scripts run ${scriptRunner.runsWhere}. ` +
    (options.approve === "auto" ? "Approvals: --approve auto, so changes without exports land without asking (a local demo). " : "Approvals: every change asks the person in their client before it lands. ") +
    (options.readOnly ? "This server is read-only. " : "");
  if (options.packs !== "none" && !packsFor) throw new Error("--packs needs the add-on packs (@permitzip/bim-mcp-packs); start the server with packages/bim-mcp/bin/mutinybim-mcp.mjs.");
  const startFamilies = options.packs === "none" ? [] : options.packs;
  const make = (families: readonly string[] | "all" = startFamilies) =>
    createBimToolServer({ host, schemas: LOCAL_SCHEMAS, runsWhere: scriptRunner.runsWhere, instructions, families, ...(packsFor ? { packs: packsFor(host, options.files) } : {}) });
  const log = (line: string) => process.stderr.write(`[mutinybim-mcp] ${line}\n`);
  if (options.packs !== "none") log("Deprecation notice: --packs and non-core MCP tool families are deprecated in favor of the core MCP server (/mcp) + @permitzip/bim-script.");
  if (options.approve === "auto") log("--approve auto: changes without exports land without asking. Use this only for a local demo.");
  if (scriptRunner.runner?.availability && options.scripts) {
    // The container check takes a second or two; the server starts meanwhile, and a script waits for the same check.
    void scriptRunner.runner.availability().then((a) => {
      if (!a.ok) log(`--runner container: scripts are refused until this is fixed: ${a.reason}`);
    });
  }
  if (options.transport === "stdio") {
    const startStdio = transportsOverride?.serveStdio ?? serveStdio;
    const mcp = await startStdio(() => make());
    log(`serving on stdio; models ${options.models.join(", ")} on ${where}`);
    return { server, close: async () => { host.dispose(); await mcp.close(); await server.close(); } };
  }
  const http = await serveHttp(make, { port: options.port, host: options.host, families: TOOL_FAMILIES });
  log(`serving streamable HTTP at ${http.url}; models ${options.models.join(", ")} on ${where}`);
  return { server, url: http.url, close: async () => { host.dispose(); await http.close(); await server.close(); } };
}
