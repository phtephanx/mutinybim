/**
 * `mutiny agent "<task>"`: an LLM works on a model on a running model server,
 * through the core tools in this process (@permitzip/bim-agent). It adds no
 * tool and no capability: the LLM writes kit scripts; the core tools check,
 * preview and apply them.
 *
 * - The AI endpoint comes from a config file (`--endpoint`, or the path in
 *   MUTINYBIM_AI_ENDPOINT), or for one locked OpenAI-compatible address from
 *   MUTINYBIM_AI_BASE_URL and MUTINYBIM_AI_MODEL. Keys come from environment variables named in it
 *   (`"secretRef": "env:NAME"`), never from the command line or the file.
 * - Approval: `--approve ask` (the default) asks you at the terminal before
 *   each edit lands; with no terminal nothing lands. `--approve checks` lands
 *   an edit only when MutinyBIM's own check of a rehearsal says "verified".
 * - Progress goes to stderr; the summary, with every LLM call's receipt, to
 *   stdout (`--json` for one JSON answer).
 */

import { endpointProblems } from "@permitzip/bim-ai";
import type { AiClientOptions, AiEndpoint, AiPriceTable, AiRouterConfig, Receipt } from "@permitzip/bim-ai";
import type { AgentResult } from "@permitzip/bim-agent";
import type { MutinyIo } from "./cli";

export const AGENT_USAGE =
  'mutiny agent "<task>" --model-server ws://host:port/sync --model <model id> [--endpoint <ai-endpoint.json>] [--approve ask|checks] [--max-steps n] [--json]';

/** The command was not understood. */
export class AgentUsageError extends Error {}
/** Understood, and can't be done as asked: the message says why and what to do. */
export class AgentRefusal extends Error {}

const KEY_FLAGS = new Set(["key", "api-key", "apikey", "token", "secret", "password", "auth"]);
const KEY_FIELD = /^((x-)?api[_-]?key|key|token|secret|password|authorization)$/i;

/** What an endpoint file holds: endpoints, and optionally routes by task class, budgets and prices. */
export interface AgentEndpointFile {
  readonly endpoints: readonly AiEndpoint[];
  readonly routes?: AiRouterConfig["routes"];
  readonly budget?: AiRouterConfig["budget"];
  readonly dataPolicy?: AiRouterConfig["dataPolicy"];
  readonly prices?: AiPriceTable;
}

function parse(rest: readonly string[]) {
  const positional: string[] = [];
  const named = new Map<string, string>();
  let json = false;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i] ?? "";
    if (!a.startsWith("--")) { positional.push(a); continue; }
    const name = a.slice(2).split("=")[0] ?? "";
    if (KEY_FLAGS.has(name.toLowerCase())) {
      throw new AgentRefusal(`A key is never taken on the command line (it would stay in your shell history). Put it in an environment variable and name it in the endpoint file: "auth": { "scheme": "bearer", "secretRef": "env:MUTINYBIM_AI_KEY" }.`);
    }
    if (name === "json") { json = true; continue; }
    const value = rest[i + 1];
    if (value === undefined || value.startsWith("--")) throw new AgentUsageError(`--${name} needs a value.`);
    named.set(name, value);
    i++;
  }
  return { positional, named, json };
}

function keysIn(value: unknown, path: string, out: string[]): string[] {
  if (Array.isArray(value)) value.forEach((v, i) => keysIn(v, `${path}[${i}]`, out));
  else if (typeof value === "object" && value !== null) {
    for (const [k, v] of Object.entries(value)) {
      if (KEY_FIELD.test(k) && typeof v === "string" && v.length > 0) out.push(`${path}.${k}`);
      else keysIn(v, `${path}.${k}`, out);
    }
  } else if (typeof value === "string" && /^(sk-[A-Za-z0-9_-]{8,}|Bearer\s+\S{8,})/.test(value)) out.push(path);
  return out;
}

/** Reads an endpoint file: one endpoint, or `{ endpoints, routes?, budget?, dataPolicy?, prices? }`. */
export function parseEndpointFile(text: string, where: string): AgentEndpointFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new AgentRefusal(`${where} is not valid JSON.`);
  }
  const leaks = keysIn(raw, "", []);
  if (leaks.length) {
    throw new AgentRefusal(`${where} seems to hold a key (${leaks.slice(0, 3).join(", ")}). Keys never go in the endpoint file: put the key in an environment variable and point to it with "secretRef": "env:NAME".`);
  }
  const file = (typeof raw === "object" && raw !== null && "endpoints" in raw ? raw : { endpoints: [raw] }) as AgentEndpointFile;
  if (!Array.isArray(file.endpoints) || file.endpoints.length === 0) throw new AgentRefusal(`${where} names no AI endpoint.`);
  for (const e of file.endpoints) {
    if (typeof e !== "object" || e === null || typeof e.id !== "string" || typeof e.baseUrl !== "string" || typeof e.auth !== "object" || !e.auth ||
        !["none", "header", "x-api-key", "bearer"].includes(e.auth.scheme) || typeof e.stack !== "string" ||
        !Array.isArray(e.dialects) || !e.models || typeof e.models !== "object" || Array.isArray(e.models) ||
        Object.values(e.models).some((m) => !m || typeof (m as { upstreamId?: unknown }).upstreamId !== "string")) {
      throw new AgentRefusal(`${where}: each endpoint needs at least "id", "stack", "dialects", "baseUrl", "auth" and "models".`);
    }
    const url = URL.canParse(e.baseUrl) ? new URL(e.baseUrl) : null;
    if (!url || url.username || url.password || url.search || url.hash) {
      throw new AgentRefusal("Use a plain AI endpoint address without credentials, query parameters or fragments.");
    }
    const ref = e.auth.secretRef;
    if (e.auth.scheme !== "none" && !(typeof ref === "string" && /^env:[A-Za-z_][A-Za-z0-9_]*$/.test(ref))) {
      throw new AgentRefusal(`${where}: endpoint "${e.id}" must name its key as an environment variable here: "secretRef": "env:NAME".`);
    }
    const problems = endpointProblems(e);
    if (problems.length) throw new AgentRefusal(problems.join(". "));
  }
  return file;
}

/**
 * One locked OpenAI-compatible endpoint from the environment, for a single allowed address (a firm proxy, a local
 * server): MUTINYBIM_AI_BASE_URL and MUTINYBIM_AI_MODEL, with the key in MUTINYBIM_AI_KEY when it needs one, and
 * MUTINYBIM_AI_STACK naming its profile family (default "openai-compatible"). Nothing falls back elsewhere.
 * null when MUTINYBIM_AI_BASE_URL is not set.
 */
export function endpointFromEnv(env: Readonly<Record<string, string | undefined>>): AgentEndpointFile | null {
  const baseUrl = env.MUTINYBIM_AI_BASE_URL?.trim();
  if (!baseUrl) return null;
  const model = env.MUTINYBIM_AI_MODEL?.trim();
  if (!model) throw new AgentRefusal("MUTINYBIM_AI_BASE_URL is set; also set MUTINYBIM_AI_MODEL to the model name that address serves.");
  const stack = env.MUTINYBIM_AI_STACK?.trim() || "openai-compatible";
  if (stack === "anthropic") throw new AgentRefusal("MUTINYBIM_AI_BASE_URL is for OpenAI-compatible addresses. For Anthropic's own API, use an endpoint file (--endpoint).");
  const endpoint = {
    id: "env", label: "MUTINYBIM_AI_BASE_URL", stack, dialects: ["openai-chat"], baseUrl,
    auth: env.MUTINYBIM_AI_KEY ? { scheme: "bearer", secretRef: "env:MUTINYBIM_AI_KEY" } : { scheme: "none" },
    models: { main: { upstreamId: model } }, locked: true,
  };
  return parseEndpointFile(JSON.stringify(endpoint), "MUTINYBIM_AI_BASE_URL");
}

/** The bim-ai client options for an endpoint file: routes default to the first endpoint's first model for every task. */
export function aiOptionsFor(file: AgentEndpointFile, env: Readonly<Record<string, string | undefined>>): AiClientOptions {
  const first = file.endpoints[0] as AiEndpoint;
  const firstModel = Object.keys(first.models ?? {})[0] ?? "";
  const routes = file.routes ?? { default: [{ endpointId: first.id, logicalId: firstModel }] };
  return {
    endpoints: file.endpoints,
    router: { routes, ...(file.budget ? { budget: file.budget } : {}), ...(file.dataPolicy ? { dataPolicy: file.dataPolicy } : {}) },
    ...(file.prices ? { prices: file.prices } : {}),
    resolveSecret: (ref) => (ref.startsWith("env:") ? env[ref.slice(4)] || undefined : undefined),
  };
}

// Generated labels and model replies must not rewrite the terminal approval prompt.
function terminalText(text: string): string {
  return Array.from(text, (c) => c !== "\n" && /[\p{Cc}\p{Cf}]/u.test(c) ? " " : c).join("");
}

const usd = (r: Receipt) => (r.cost.usd === null ? "cost unknown" : `$${r.cost.usd.toFixed(4)} (${r.cost.source})`);

function receiptLine(r: Receipt, i: number): string {
  const u = r.usage;
  const tokens = `${u.inputTokens ?? "?"} in / ${u.outputTokens ?? "?"} out${u.cacheReadTokens ? ` / ${u.cacheReadTokens} cached` : ""}`;
  return `  ${String(i + 1).padStart(2)}. ${(r.task ?? "-").padEnd(6)} ${r.endpointId}/${r.llmModel ?? r.upstreamId}  ${r.outcome === "ok" ? r.finish ?? "ok" : `failed: ${r.errorKind}`}  ${tokens}  ${usd(r)}  ${r.ms} ms`;
}

/** The summary a person reads at the end of a run. */
export function agentSummary(result: AgentResult): string {
  const run = result.agentRun;
  const head = { done: "Done", stopped: "Stopped", failed: "Failed" }[result.status];
  const landed = result.applies.filter((a) => a.landed);
  const applies = result.applies.length === 0 ? "no apply was asked for"
    : result.applies.map((a) => (a.landed
      ? `saved${a.revision !== null ? ` at Rev ${a.revision}` : ""} (approved by ${a.approvedBy ?? "the host"}${a.verdict ? `, verdict ${a.verdict}` : ""})`
      : `${a.status}${a.message ? `: ${a.message.replace(/\.\s*$/, "")}` : ""}`)).join("; ");
  const cost = run.cost.usd === null ? `cost unknown (${run.cost.unpricedCalls} call${run.cost.unpricedCalls === 1 ? "" : "s"} without a price)` : `$${run.cost.usd.toFixed(4)} (${run.cost.source})`;
  return [
    `${head} after ${result.steps} AI call${result.steps === 1 ? "" : "s"}${result.status === "done" ? "" : ` (${result.reason})`}.`,
    "",
    result.message,
    "",
    `Edits: ${landed.length} landed of ${result.applies.length} asked for: ${applies}.`,
    `AI: ${run.calls} answered call${run.calls === 1 ? "" : "s"}, last by ${run.endpointId ?? "-"}/${run.llmModel ?? run.upstreamId ?? "-"} (${run.aiVendor ?? "-"}); ${run.tokens.input} tokens in, ${run.tokens.output} out; ${cost}.`,
    "Receipts:",
    ...(result.receipts.length ? result.receipts.map(receiptLine) : ["  (none)"]),
    `Run: ${run.runId}`,
  ].join("\n");
}

/** Runs `mutiny agent`; resolves with the exit code (0 the agent finished, 1 stopped or failed, 2 not understood). */
export async function runAgentCommand(rest: readonly string[], io: MutinyIo): Promise<number> {
  const env = io.env ?? {};
  const { positional, named, json } = parse(rest);
  const task = positional.join(" ").trim();
  const url = named.get("model-server");
  const modelId = named.get("model");
  for (const name of named.keys()) {
    if (!["model-server", "model", "endpoint", "approve", "max-steps"].includes(name)) throw new AgentUsageError(`mutiny agent has no --${name}.`);
  }
  if (!task || !url || !modelId) throw new AgentUsageError(AGENT_USAGE);
  const serverUrl = URL.canParse(url) ? new URL(url) : null;
  if (!serverUrl || !["ws:", "wss:"].includes(serverUrl.protocol) || serverUrl.username || serverUrl.password || serverUrl.search || serverUrl.hash) {
    throw new AgentUsageError("--model-server needs a sync address (ws://host:port/sync) without credentials, query parameters or fragments.");
  }
  const approve = named.get("approve") ?? "ask";
  if (approve !== "ask" && approve !== "checks") throw new AgentUsageError(`--approve is ask or checks, not ${approve}. An agent never approves its own edits.`);
  const maxStepsText = named.get("max-steps");
  const maxSteps = maxStepsText === undefined ? undefined : Number(maxStepsText);
  if (maxSteps !== undefined && (!Number.isSafeInteger(maxSteps) || maxSteps < 1)) throw new AgentUsageError(`--max-steps is a whole number of 1 or more, not ${maxStepsText}.`);
  const endpointPath = named.get("endpoint") ?? env.MUTINYBIM_AI_ENDPOINT;
  let file: AgentEndpointFile;
  if (endpointPath) {
    const bytes = await io.readFileIfExists(endpointPath);
    if (!bytes) throw new AgentRefusal(`There is no endpoint file ${endpointPath}.`);
    file = parseEndpointFile(new TextDecoder().decode(bytes), endpointPath);
  } else {
    const fromEnv = endpointFromEnv(env);
    if (!fromEnv) {
      throw new AgentRefusal("Name the AI endpoint file with --endpoint <file.json> or MUTINYBIM_AI_ENDPOINT. It holds the address and models, and names the key's environment variable; never the key. For one OpenAI-compatible address, set MUTINYBIM_AI_BASE_URL and MUTINYBIM_AI_MODEL instead (and MUTINYBIM_AI_KEY if it needs a key).");
    }
    file = fromEnv;
  }

  const { askPerson, checksGated, localRehearsal, runAgent, startLocalAgent, agentAiClient } = await import("@permitzip/bim-agent");
  const { remoteModelServer } = await import("@permitzip/bim-mcp/local");
  let streaming = false;
  const progress = (line: string) => {
    if (streaming) io.agentText?.("\n");
    streaming = false;
    io.stderr(terminalText(`[agent] ${line}`));
  };
  progress(`model ${modelId} on ${url.replace(/\/\/[^@/]*@/, "//")}; AI ${file.endpoints.map((e) => e.id).join(", ")}; approve: ${approve}`);
  const agent = await startLocalAgent({
    server: remoteModelServer(url, [modelId]),
    repoRoot: io.repoRoot,
    ...(env.USER || env.USERNAME ? { person: env.USER || env.USERNAME } : {}),
    agentName: "mutiny agent",
    approval: (host) => {
      const ask = io.ask?.bind(io);
      const gate = approve === "checks" ? checksGated(localRehearsal(host)) : askPerson(ask ? (question) => ask(terminalText(question)) : undefined);
      return {
        mode: gate.mode,
        async decide(review) {
          const decision = io.agentSignal?.aborted ? undefined : await gate.decide(review);
          return !decision || io.agentSignal?.aborted ? { approved: false, message: "Cancelled before approval." } : decision;
        },
      };
    },
  });
  let result: AgentResult;
  try {
    const ai = agentAiClient(aiOptionsFor(file, env), agent.state);
    result = await runAgent({
      task, modelId, ai, tools: agent.tools, state: agent.state,
      ...(maxSteps !== undefined ? { maxSteps } : {}),
      ...(io.agentSignal ? { signal: io.agentSignal } : {}),
      ...(io.agentText ? { onText: (delta: string) => {
        io.agentText?.((streaming ? "" : "[agent] ") + terminalText(delta).replaceAll("\n", "\n[agent] "));
        streaming = true;
      } } : {}),
      onEvent: (e) => {
        if (io.agentText && e.type === "text") return;
        progress(e.type === "text" ? `says: ${e.line.split("\n")[0]?.slice(0, 200)}` : e.line);
      },
    });
  } finally {
    await agent.close();
  }
  io.stdout(json ? JSON.stringify(result, null, 2) : terminalText(agentSummary(result)));
  return result.status === "done" ? 0 : 1;
}
