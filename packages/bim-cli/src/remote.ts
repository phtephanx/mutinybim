import { remoteFiles } from "./remote-files";
import { queryOptions } from "./options";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { z } from "zod";
import type { ModelState } from "@permitzip/bim-kernel";
import { LOCAL_PROJECT_ID } from "@permitzip/bim-mcp";
import { callCore, runConnectedScript } from "@permitzip/bim-mcp/examples";
import type { MutinyIo, Out, Parsed } from "./cli";
import { credential, failure, hosted, openBrowser, serverOrigin } from "./login";
import { nativeModel } from "./native";
import { parseModelFile } from "./model-file";

type Script = { source: string; values?: Record<string, string | number | boolean>; apply: boolean };

function modelTarget(origin: string, value?: string, branch?: string) {
  let id = value;
  if (value?.includes("://")) {
    const url = URL.parse(value);
    if (!url || url.origin !== origin || url.username || url.password || url.search || url.hash)
      return failure("usage", "Use a model link on the selected server without query parameters.");
    id = /^\/(?:m|models)\/([^/]+)\/?$/.exec(url.pathname)?.[1] ?? "";
  }
  if (id !== undefined && (!/^[a-z0-9-]{1,100}$/.test(id) || id === "list"))
    return failure("usage", "Give a model ID from mutiny model list.");
  if (branch !== undefined && (!id || !/^[A-Za-z0-9_-]{1,64}$/.test(branch)))
    return failure("usage", "Give --model and an existing --branch ID.");
  return branch ? id + "~" + branch : id;
}

export async function runRemote(command: string, p: Parsed, io: MutinyIo, print: Out, readScript: () => Promise<Script>) {
  const origin = serverOrigin(p.named.get("server") ?? process.env.MUTINYBIM_SERVER ?? hosted);
  if (typeof origin !== "string") return origin;
  const native = p.on.has("native");
  const member = p.on.has("member");
  const main = p.on.has("main");
  const branch = p.named.get("branch");
  const target = modelTarget(origin, p.named.get("model"), branch);
  if (typeof target === "object") return target;
  const action = command === "auth" ? (p.positional[0] ?? "") : "";
  if (command === "auth" && !["login", "logout", "status", "token"].includes(action))
    return failure("usage", "Use auth login, status, token or logout.");
  if (command === "model" && p.positional[0] !== "list") return failure("usage", "Use model list.");
  if (command === "export" && p.positional[0] !== "ifc") return failure("usage", "Remote export supports IFC.");
  const links = p.on.has("links") || (command === "files" && p.positional[0] !== "ifc-list" && p.positional[0]?.startsWith("ifc-"));
  const files = links || command === "files" || p.on.has("files");
  if (files && (!target || branch || native || member || main || (command !== "files" && !["login", "token"].includes(action))))
    return failure("usage", "File access requires one hosted Main model.");
  if (command !== "files" && p.positional.length !== (command === "render" ? 2 : ["auth", "model", "run", "export"].includes(command) ? 1 : 0))
    return failure("usage", "Select a single remote target. Do not combine a local file and a remote model.");
  const options: Record<string, string[]> = {
    login: ["model", "branch", "member", "files", "links"], token: ["model", "branch", "files", "links"],
    info: ["model", "branch"], check: ["model", "branch"],
    query: ["model", "branch", "kind", "level", "ids", "limit"],
    run: ["model", "branch", "main", "apply", "values"],
    export: ["model", "branch", "out", "name", "time", "schema"],
    render: ["model", "branch", "out", "dpi"],
  };
  const allowed = ["server", "native", "json", ...(options[action || command] ?? [])];
  for (const key of [...p.named.keys(), ...p.on]) {
    if (command !== "files" && !allowed.includes(key)) return failure("usage", `Unsupported remote option --${key}.`);
  }
  if (native && (action === "token" || (action === "login" && (!member || target))))
    return failure("usage", "Standalone sign-in uses auth login --native --member without a model.");
  if (member && !native && (!target || branch)) return failure("usage", "Use --member with one Main model.");
  if (command === "run" && Boolean(branch) === main) return failure("usage", "Choose one --branch ID or explicitly select --main.");
  if (!action && command !== "model" && !target) return failure("usage", "Give --model for this server.");
  const query = command === "query" ? queryOptions(p.named) : undefined;
  const scope = links ? "cli:links:" + target : files ? "cli:files:" + target : native ? "native:member" : member || main ? "cli:member:" + target :
    branch ? "cli:branch:" + target : target ? "cli:read:" + target : "cli:read";
  const token = await credential(origin, action || command, scope, (url) => {
    io.stderr("Complete sign-in in your browser at " + url);
    openBrowser(url);
  });
  if (typeof token !== "string") return token;
  if (action === "token") {
    print({ access_token: token }, token);
    return 0;
  }
  if (action === "logout") {
    print({ server: origin, signed_in: false }, "Signed out of " + origin);
    return 0;
  }
  const headers = { authorization: "Bearer " + token };
  const response = await fetch(origin + "/cli/account", { headers, redirect: "error", signal: AbortSignal.timeout(15000) });
  if (!response.ok) return failure("denied", `Cannot read the CLI account (${response.status}). Check the server and sign in again.`);
  const account = z.object({
    name: z.string(), scope: z.string(), project_id: z.string().optional(),
    models: z.array(z.object({ id: z.string(), name: z.string(), access: z.string() })),
  }).parse(await response.json());
  if (native !== (account.scope === "native:member")) return failure("usage", "Check --native and the server address.");
  if (command === "auth") {
    print({ server: origin, name: account.name, scope: account.scope }, `${account.name} on ${origin} (${account.scope})`);
    return 0;
  }
  if (command === "model") {
    print(account.models, account.models.map((m) => [m.id, m.name, m.access].join("\t")).join("\n") || "No accessible models.");
    return 0;
  }
  if (!target) return failure("usage", "Give --model for this server.");
  const granted = /^cli:(?:read|member|branch|files|links):([a-zA-Z0-9_~-]+)$/.exec(account.scope)?.[1];
  if (granted && granted !== target) return failure("denied", `This login only covers ${granted}. Use a login for the requested model or copy.`);
  let prepared: Script | undefined;
  if (command === "files") {
    if (account.scope !== scope && account.scope !== "cli:links:" + target) return failure("denied", "Sign in with auth login " + (links ? "--links" : "--files") + " --model " + target);
    const result = await remoteFiles(origin, target, token, p, io, print);
    if (typeof result === "number" || !("source" in result)) return result;
    prepared = result;
  }
  if (command === "run" && account.scope !== scope && !(main && ["cli:files:" + target, "cli:links:" + target].includes(account.scope))) return failure("denied", "Sign in for the requested model and edit scope.");
  const standalone = native ? nativeModel(origin, token, account.name, target) : null;
  if (command === "export" || command === "render") {
    let model: ModelState;
    if (standalone) model = await standalone.snapshot();
    else {
      const result = await fetch(origin + "/cli/snapshot?model=" + encodeURIComponent(target), { headers, redirect: "error", signal: AbortSignal.timeout(60000) });
      if (!result.ok) return failure("denied", "Cannot export this model. Check your access.");
      model = parseModelFile(await result.text(), target);
    }
    if (model.modelId !== target) return failure("response", "Server returned a different model.");
    return model;
  }
  const client = new Client({ name: "mutiny-cli", version: "1" }, { capabilities: native ? { elicitation: {} } : {} });
  const transport = standalone ? null : new StreamableHTTPClientTransport(new URL("/mcp", origin), { requestInit: { headers, redirect: "error" } });
  const args = { project_id: native ? LOCAL_PROJECT_ID : account.project_id, model_id: target };
  let dispose: (() => void) | undefined;
  try {
    if (standalone) dispose = await standalone.connect(client, io.repoRoot, p.on.has("apply"));
    if (transport) await client.connect(transport);
    if (command === "run" || prepared) {
      const { source, values, apply } = prepared ?? await readScript();
      const run = await runConnectedScript(client, args, source, {
        values, apply, acceptReports: true,
        beforeApply: () => { if (!native) io.stderr("Review the proposed change at " + origin + "/approvals"); },
      });
      print(run.applied ?? run.preview ?? run.checked);
      return run.ok ? 0 : 1;
    }
    const body =
      command === "query"
        ? await callCore(client, "bim_query_elements", {
            ...args,
            ...query,
          })
        : await callCore(client, command === "check" ? "bim_validation_issues" : "bim_model_summary", args);
    print(body);
    return body.status === "refused" || (command === "check" && body.total !== 0) ? 1 : 0;
  } finally {
    dispose?.();
    await transport?.terminateSession().catch(() => {});
    await client.close();
  }
}
