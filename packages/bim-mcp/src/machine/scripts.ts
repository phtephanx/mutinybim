// SPDX-License-Identifier: Apache-2.0
import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { promisify } from "node:util";
import { gunzip, gzip } from "node:zlib";
import { RUNNER_CONTRACT, type DiscoveryRequest, type ScriptRunRequest, type ScriptRunResult } from "@permitzip/bim-script";
import { RUNNER_RESULT_SCHEMA, toDiscoveryResult, toScriptRunResult } from "@permitzip/bim-script-runner/result";
import { MAX_MACHINE_CLOCK_SKEW_MS, mac, reasonOf, sameMac, secretIssue, sha384, signingSecret, sizeWords, sleep } from "./signing";

/**
 * A script machine: the hosted app's script runs (`bim_run_script` previews,
 * the re-run `bim_apply_output` makes, clash and other check scripts, part
 * previews and catalog lookups) happen in the sealed script box on a
 * machine of their own, so a heavy script never takes the shared processor
 * time the editor and everyone else need on the app's machine, and never
 * runs slow because that machine's burst balance ran out.
 *
 * The seam is where the app already hands one script and the model slice it
 * cut to its box. The app still decides who may run what, reads the model,
 * cuts the slice (only what the script's manifest declares and the caller
 * may read), queues one run per person and checks the answer; the script
 * machine only does what the box did on the app's machine:
 *
 * - **Only the slice.** A run carries the script's source, its hash, its
 *   values and the slice the app cut; nothing else is read from a request
 *   (no limits, no flags). The machine has no model store, no database, no
 *   volume and no setting but its secret, so a script on it can never read
 *   more of a model than the app sent.
 * - **The same box.** The same image's sealed box (`ScriptSandbox`: no
 *   network, an empty file system and environment, nobody's user) with the
 *   runner contract's caps, 1 GB, 30 s and 2 MB, set by the machine itself.
 * - **The answer is checked again.** The app reads the machine's answer as
 *   it reads its own box's line: the runner's result shape, then the kit's
 *   `parseScriptOutput`. A forged or damaged answer is a refusal, never output.
 * - **Who may ask.** Each request is signed with HMAC-SHA-384 under a secret
 *   both machines share (never sent) over the method, path, time and the
 *   body's SHA-384, compared in constant time; a request more than two
 *   minutes off is refused. Each answer is signed back, bound to the
 *   request's signature. During a rotation the machine also takes the
 *   previous secret. No public-key cryptography is used.
 * - **Runs.** `PUT /v1/runs/<id>` hands a run over (the same id again reads
 *   it; a retried send never runs twice), `GET /v1/runs/<id>?wait=<ms>`
 *   waits for its answer, `DELETE` forgets it. A few run at once, a few
 *   wait (each at most `maxQueueWaitMs` for a turn), and any more are refused
 *   in words. Status reads stay open while a run lasts, so a proxy that
 *   stops an idle machine never stops it mid-run.
 * - **Nothing of the model or the script is logged:** a line names a run by
 *   the start of its id, with sizes and times only.
 */

/** The wire's version; a client and machine that differ refuse in words. */
export const SCRIPT_MACHINE_PROTOCOL = 1;

export const SCRIPT_MACHINE_LIMITS = {
  /** Request body, gzipped. */
  maxBodyBytes: 64 * 1024 * 1024,
  /** The request's JSON once inflated. */
  maxInflatedBytes: 256 * 1024 * 1024,
  /** How long a handed-over run may wait for a turn before it is refused as busy. */
  maxQueueWaitMs: RUNNER_CONTRACT.wallMs,
  /**
   * The longest one run takes in the box: the runner's wall-clock cap and the
   * box's own allowance to start and answer (`ScriptSandbox` waits this long).
   */
  maxRunMs: RUNNER_CONTRACT.wallMs + 20_000,
  /** How long a finished run's answer waits for its client to read it. */
  keepResultMs: 120_000,
  /** Longest a status read waits for news. */
  maxWaitMs: 20_000,
} as const;

const RUN_PATH = /^\/v1\/runs\/([A-Za-z0-9_-]{16,64})$/;
const H = {
  time: "x-mutinybim-script-time",
  body: "x-mutinybim-script-body",
  signature: "x-mutinybim-script-signature",
  build: "x-mutinybim-script-build",
} as const;

const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);

const requestText = (method: string, path: string, time: string, bodyHash: string) => `mutinybim-script/${SCRIPT_MACHINE_PROTOCOL} request\n${method}\n${path}\n${time}\n${bodyHash}`;
const responseText = (requestSignature: string, status: number, time: string, bodyHash: string) => `mutinybim-script/${SCRIPT_MACHINE_PROTOCOL} response\n${requestSignature}\n${status}\n${time}\n${bodyHash}`;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** One script run or catalog lookup, as the box takes it. */
export type ScriptMachineRequest = ScriptRunRequest | DiscoveryRequest;

/** The box on the script machine: `ScriptSandbox.runHere` (tests use the local runner). */
export interface ScriptMachineBox {
  run(request: ScriptMachineRequest): Promise<ScriptRunResult>;
}

/**
 * Exactly the fields the box reads, and nothing else from the request. The
 * runner's limits are never taken from a request: the machine's box sets its
 * own (`RUNNER_CONTRACT`), as the app's box does.
 */
function requestFrom(body: unknown): { readonly request: ScriptMachineRequest } | { readonly issue: string } {
  if (!isRecord(body)) return { issue: "The script request isn't a JSON object." };
  if (body.protocol !== SCRIPT_MACHINE_PROTOCOL) return { issue: `This script machine speaks protocol ${SCRIPT_MACHINE_PROTOCOL}, and the request is protocol ${JSON.stringify(body.protocol)}. Deploy the app and its script machine from the same commit.` };
  const run = body.run;
  const lookup = body.discover;
  if ((run === undefined) === (lookup === undefined)) return { issue: "The script request carries neither one script run nor one catalog lookup." };
  if (run !== undefined) {
    if (!isRecord(run) || typeof run.source !== "string" || typeof run.scriptHash !== "string" || !isRecord(run.values) || !isRecord(run.slice)) return { issue: "The script request carries no script, values and model slice." };
    if (!Object.values(run.values).every((v) => typeof v === "string" || typeof v === "number" || typeof v === "boolean")) return { issue: "The script request's values aren't text, numbers or yes/no." };
    // The child checks the slice again with the kit's own schema.
    return { request: { source: run.source, scriptHash: run.scriptHash, values: run.values as ScriptRunRequest["values"], slice: run.slice as unknown as ScriptRunRequest["slice"] } };
  }
  if (!isRecord(lookup) || typeof lookup.discover !== "string" || !Number.isInteger(lookup.offset) || (lookup.offset as number) < 0 || !Array.isArray(lookup.addOns)) return { issue: "The catalog lookup carries no query, page and add-ons." };
  if (!lookup.addOns.every((a) => isRecord(a) && typeof a.id === "string" && typeof a.version === "string")) return { issue: "The catalog lookup's add-ons aren't named with id and version." };
  return { request: { discover: lookup.discover, offset: lookup.offset as number, addOns: (lookup.addOns as { id: string; version: string }[]).map(({ id, version }) => ({ id, version })) } };
}

// ---------------------------------------------------------------- the script machine

export interface ScriptMachineServiceOptions {
  /** The secret both machines share. At least 32 characters. */
  readonly secret: string;
  /** The outgoing secret, still taken while a new one rolls in (at least 32 characters). */
  readonly previousSecret?: string;
  /** Where each run happens: the sealed box on this machine. */
  readonly box: ScriptMachineBox;
  /** Runs at once (default 2, as `MUTINYBIM_WEB_SCRIPT_RUNS` on the app). */
  readonly maxRunning?: number;
  /** Runs waiting for a turn (default `maxRunning`); any more are refused in words. */
  readonly maxQueued?: number;
  /** This build's id (a commit); a request from a different build is refused. Absent: not checked. */
  readonly build?: string;
  readonly maxBodyBytes?: number;
  readonly maxInflatedBytes?: number;
  /** How long a run may wait for a turn (default `SCRIPT_MACHINE_LIMITS.maxQueueWaitMs`). */
  readonly maxQueueWaitMs?: number;
  /** One line per run event. Never given the script or model data. */
  readonly log?: (line: string) => void;
  readonly now?: () => number;
}

interface Run {
  readonly id: string;
  status: "receiving" | "queued" | "running" | "done";
  request?: ScriptMachineRequest;
  result?: ScriptRunResult;
  queuedAt: number;
  inBytes: number;
  readonly waiters: Set<() => void>;
  forget?: NodeJS.Timeout;
  expire?: NodeJS.Timeout;
}

export interface ScriptMachineService {
  /** The request listener: give it to `http.createServer`. */
  readonly handle: (req: IncomingMessage, res: ServerResponse) => void;
  /** Runs in the box, waiting, and kept for their clients. */
  stats(): { readonly running: number; readonly queued: number; readonly kept: number };
  /** Forgets every run (a run already in the box ends by its own caps). */
  close(): void;
}

const BUSY_WORDS = (running: number, queued: number) =>
  `The script machine is busy: ${running} script${running === 1 ? "" : "s"} running and ${queued} waiting, as many as it takes. Run the script again in a minute. Nothing was run.`;

export function createScriptMachineService(options: ScriptMachineServiceOptions): ScriptMachineService {
  const issue = secretIssue(options.secret, "The script machine's secret");
  if (issue) throw new Error(issue);
  const secret = options.secret;
  const previousSecret = options.previousSecret?.trim() || undefined;
  if (previousSecret) {
    const prevIssue = secretIssue(previousSecret, "The script machine's previous secret");
    if (prevIssue) throw new Error(prevIssue);
  }
  const maxRunning = Math.max(1, Math.floor(options.maxRunning ?? 2));
  const maxQueued = Math.max(0, Math.floor(options.maxQueued ?? maxRunning));
  const maxBodyBytes = options.maxBodyBytes ?? SCRIPT_MACHINE_LIMITS.maxBodyBytes;
  const maxInflatedBytes = options.maxInflatedBytes ?? SCRIPT_MACHINE_LIMITS.maxInflatedBytes;
  const maxQueueWaitMs = options.maxQueueWaitMs ?? SCRIPT_MACHINE_LIMITS.maxQueueWaitMs;
  const log = options.log ?? (() => {});
  const now = options.now ?? Date.now;
  const runs = new Map<string, Run>();
  const queue: Run[] = [];
  let running = 0;

  const short = (id: string) => id.slice(0, 8);
  const taken = () => [...runs.values()].filter((r) => r.status !== "done").length;
  const waiting = () => queue.filter((r) => r.status === "queued").length;
  const notify = (run: Run) => {
    for (const wake of [...run.waiters]) wake();
  };
  const settle = (run: Run, result: ScriptRunResult) => {
    if (run.status === "done") return;
    clearTimeout(run.expire);
    run.status = "done";
    run.result = result;
    delete run.request;
    notify(run);
    run.forget = setTimeout(() => {
      if (runs.get(run.id) === run) runs.delete(run.id);
    }, SCRIPT_MACHINE_LIMITS.keepResultMs);
    run.forget.unref();
  };

  const pump = () => {
    while (running < maxRunning && queue.length > 0) {
      const run = queue.shift()!;
      if (run.status !== "queued" || runs.get(run.id) !== run) continue;
      start(run);
    }
  };

  const start = (run: Run) => {
    const request = run.request!;
    clearTimeout(run.expire);
    run.status = "running";
    running += 1;
    const startedAt = now();
    notify(run);
    void (async () => {
      let result: ScriptRunResult;
      try {
        result = await options.box.run(request);
      } catch (err) {
        result = { ok: false, code: "runner_error", message: `The script machine couldn't run the script: ${err instanceof Error ? err.message : String(err)}`, ms: now() - startedAt };
      }
      settle(run, result);
      log(`run ${short(run.id)} ${"discover" in request ? "lookup" : "script"} ${result.ok ? "done" : `stopped (${result.code})`} in ${now() - startedAt} ms after ${startedAt - run.queuedAt} ms waiting: ${run.inBytes} bytes in`);
      running -= 1;
      pump();
    })();
  };

  async function readBody(req: IncomingMessage): Promise<Buffer | "too_large"> {
    const declared = Number(req.headers["content-length"] ?? NaN);
    if (Number.isFinite(declared) && declared > maxBodyBytes) return "too_large";
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of req as AsyncIterable<Buffer>) {
      total += chunk.length;
      if (total > maxBodyBytes) return "too_large";
      chunks.push(chunk);
    }
    return Buffer.concat(chunks, total);
  }

  const tooLargeWords = () => `The model slice is too large to send to the script machine: it takes at most ${sizeWords(maxBodyBytes)} packed and ${sizeWords(maxInflatedBytes)} of slice data. Nothing was run. Read less of the model in one script (a level, a zone or a selection).`;

  interface Reply {
    json(status: number, body: unknown): void;
    refuse(status: number, code: string, message: string): void;
    empty(status: number): void;
  }

  const answerOf = (run: Run) => (run.status === "done" ? { status: "done", result: run.result } : { status: run.status === "running" ? "running" : "queued" });

  async function put(id: string, req: IncomingMessage, bodyHash: string, reply: Reply): Promise<void> {
    const existing = runs.get(id);
    if (existing) {
      req.resume();
      return reply.json(existing.status === "done" ? 200 : 202, answerOf(existing));
    }
    if (taken() >= maxRunning + maxQueued) {
      req.resume();
      log(`run ${short(id)} refused: busy (${running} running, ${waiting()} waiting)`);
      return reply.refuse(503, "busy", BUSY_WORDS(running, waiting()));
    }
    const run: Run = { id, status: "receiving", queuedAt: now(), inBytes: 0, waiters: new Set() };
    runs.set(id, run);
    const drop = () => {
      if (runs.get(id) === run && run.status === "receiving") runs.delete(id);
    };
    try {
      const body = await readBody(req);
      if (body === "too_large") {
        drop();
        req.resume();
        return reply.refuse(413, "too_large", tooLargeWords());
      }
      if (sha384(body) !== bodyHash) {
        drop();
        return reply.refuse(400, "bad_request", "The request's body doesn't match its signature. Nothing was run.");
      }
      let inflated: Buffer;
      try {
        inflated = await gunzipAsync(body, { maxOutputLength: maxInflatedBytes });
      } catch (err) {
        drop();
        const tooLarge = err instanceof RangeError || (err as { code?: string }).code === "ERR_BUFFER_TOO_LARGE";
        return tooLarge ? reply.refuse(413, "too_large", tooLargeWords()) : reply.refuse(400, "bad_request", "The request's body isn't gzipped JSON. Nothing was run.");
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(inflated.toString("utf8"));
      } catch {
        drop();
        return reply.refuse(400, "bad_request", "The request's body isn't gzipped JSON. Nothing was run.");
      }
      const read = requestFrom(parsed);
      if ("issue" in read) {
        drop();
        return reply.refuse(400, "bad_request", `${read.issue} Nothing was run.`);
      }
      if (runs.get(id) !== run) return reply.refuse(409, "stopped", "The run was stopped before it started. Nothing was run.");
      run.request = read.request;
      run.inBytes = body.length;
      run.queuedAt = now();
      run.status = "queued";
      queue.push(run);
      // A run that can't get a turn soon is refused as busy rather than left waiting past its client.
      run.expire = setTimeout(() => {
        if (run.status !== "queued") return;
        settle(run, { ok: false, code: "runner_error", message: BUSY_WORDS(running, waiting() - 1), ms: 0 });
        log(`run ${short(id)} waited ${maxQueueWaitMs} ms for a turn; refused as busy`);
      }, maxQueueWaitMs);
      run.expire.unref();
      log(`run ${short(id)} accepted: ${body.length} bytes (${inflated.length} unpacked), ${running} running, ${waiting()} waiting`);
      pump();
      return reply.json(202, answerOf(run));
    } catch (err) {
      drop();
      throw err;
    }
  }

  async function status(id: string, url: URL, req: IncomingMessage, reply: Reply): Promise<void> {
    const run = runs.get(id);
    if (!run) return reply.refuse(404, "not_found", "The script machine has no such run: it ended over two minutes ago, or the machine restarted. Nothing was saved. Run the script again.");
    const wait = Math.max(0, Math.min(SCRIPT_MACHINE_LIMITS.maxWaitMs, Number(url.searchParams.get("wait") ?? 0) || 0));
    if (run.status !== "done" && wait > 0) {
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          run.waiters.delete(check);
          req.off("close", done);
          resolve();
        };
        const check = () => {
          if (run.status === "done") done();
        };
        const timer = setTimeout(done, wait);
        run.waiters.add(check);
        req.on("close", done);
      });
    }
    return reply.json(run.status === "done" ? 200 : 202, answerOf(run));
  }

  function forget(id: string, reply: Reply): void {
    const run = runs.get(id);
    if (run) {
      clearTimeout(run.forget);
      clearTimeout(run.expire);
      runs.delete(id);
      if (run.status !== "done") log(`run ${short(id)} forgotten by its client`);
    }
    reply.empty(204);
  }

  const plain = (res: ServerResponse, status: number, code: string, message: string) => {
    if (res.headersSent) return;
    res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify({ code, message }));
  };

  const signedReply = (res: ServerResponse, requestSignature: string, signingKey: string): Reply => {
    const send = (status: number, type: string | null, body: Buffer) => {
      if (res.headersSent || res.destroyed) return;
      const time = String(now());
      res.writeHead(status, {
        "cache-control": "no-store",
        [H.time]: time,
        [H.signature]: mac(signingKey, responseText(requestSignature, status, time, sha384(body))).toString("base64url"),
        ...(type ? { "content-type": type } : {}),
        ...(options.build ? { [H.build]: options.build } : {}),
      });
      res.end(body);
    };
    return {
      json: (status, body) => send(status, "application/json", Buffer.from(JSON.stringify(body))),
      refuse: (status, code, message) => send(status, "application/json", Buffer.from(JSON.stringify({ code, message }))),
      empty: (status) => send(status, null, Buffer.alloc(0)),
    };
  };

  async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://script-machine.invalid");
    if (url.pathname === "/healthz" && (req.method === "GET" || req.method === "HEAD")) {
      res.writeHead(200, { "content-type": "text/plain", "cache-control": "no-store" });
      res.end("ok");
      return;
    }
    const match = RUN_PATH.exec(url.pathname);
    if (!match) {
      req.resume();
      return plain(res, 404, "not_found", "Nothing here.");
    }
    const header = (name: string) => {
      const v = req.headers[name];
      return typeof v === "string" ? v : undefined;
    };
    const time = header(H.time);
    const bodyHash = header(H.body);
    const signature = header(H.signature);
    const textToVerify = time && bodyHash ? requestText(req.method ?? "", url.pathname + url.search, time, bodyHash) : null;
    const matchedSecret = signingSecret(textToVerify, signature, secret, previousSecret);
    if (!matchedSecret) {
      req.resume();
      log("request refused: its signature doesn't match this machine's secret");
      return plain(res, 401, "unauthorized", "The script machine refused the request: its signature doesn't match the script machine's secret. Nothing was run.");
    }
    if (!(Math.abs(now() - Number(time)) <= MAX_MACHINE_CLOCK_SKEW_MS)) {
      req.resume();
      return plain(res, 401, "stale", "The script machine refused the request: it was signed more than two minutes before it arrived, so the two machines' clocks disagree or it was sent again. Nothing was run.");
    }
    const reply = signedReply(res, signature!, matchedSecret);
    const theirBuild = header(H.build);
    if (options.build && theirBuild && theirBuild !== options.build) {
      req.resume();
      return reply.refuse(409, "build", `The script machine runs build ${options.build.slice(0, 12)} and the app build ${theirBuild.slice(0, 12)}. Deploy both from the same commit. Nothing was run.`);
    }
    const id = match[1]!;
    if (req.method === "PUT") return put(id, req, bodyHash!, reply);
    req.resume();
    if (req.method === "GET") return status(id, url, req, reply);
    if (req.method === "DELETE") return forget(id, reply);
    return reply.refuse(405, "method", "PUT, GET or DELETE a script run.");
  }

  return {
    handle(req, res) {
      route(req, res).catch((err: unknown) => {
        log(`request failed (${err instanceof Error ? err.name : "error"})`);
        plain(res, 500, "failed", "The script machine couldn't answer. Nothing was saved.");
      });
    },
    stats: () => ({ running, queued: waiting(), kept: runs.size }),
    close() {
      for (const run of runs.values()) {
        clearTimeout(run.forget);
        clearTimeout(run.expire);
      }
      runs.clear();
      queue.length = 0;
    },
  };
}

export interface StartedScriptMachine {
  readonly url: string;
  readonly service: ScriptMachineService;
  close(): Promise<void>;
}

/** Listen for script runs at `host:port` (port 0: any free port). */
export async function startScriptMachine(options: ScriptMachineServiceOptions & { readonly host: string; readonly port: number }): Promise<StartedScriptMachine> {
  const service = createScriptMachineService(options);
  // Status reads stay open up to 20 s; a request's head must arrive within 10 s and its body within a minute.
  const server = createServer({ headersTimeout: 10_000, requestTimeout: 60_000 }, service.handle);
  server.keepAliveTimeout = 30_000;
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, options.host, () => {
      server.off("error", reject);
      resolve();
    });
  });
  const { port } = server.address() as AddressInfo;
  const shown = options.host.includes(":") ? `[${options.host}]` : options.host;
  return {
    url: `http://${shown === "0.0.0.0" || shown === "[::]" ? "127.0.0.1" : shown}:${port}`,
    service,
    close: () => new Promise<void>((resolve) => {
      service.close();
      server.closeAllConnections();
      server.close(() => resolve());
    }),
  };
}

/** The script machine's settings, from its environment. */
export interface ScriptMachineEnvOptions {
  readonly secret: string;
  readonly previousSecret?: string;
  readonly host: string;
  readonly port: number;
  readonly maxRunning?: number;
  readonly maxQueued?: number;
  /** The folder holding the runner's two built files (default: the image's). */
  readonly runnerDir?: string;
  readonly build?: string;
}

/**
 * The script machine's settings from its environment:
 *
 *   MUTINYBIM_SCRIPT_SECRET           the secret it shares with the app (required; at least 32 characters; a Fly secret)
 *   MUTINYBIM_SCRIPT_SECRET_PREVIOUS  optional outgoing secret still taken during a rotation (at least 32 characters)
 *   MUTINYBIM_SCRIPT_HOST     listen address (default 127.0.0.1; 0.0.0.0 on Fly, behind its private proxy)
 *   MUTINYBIM_SCRIPT_PORT     port (default 3300)
 *   MUTINYBIM_SCRIPT_RUNS     scripts at once (default 2)
 *   MUTINYBIM_SCRIPT_QUEUE    scripts waiting for a turn (default MUTINYBIM_SCRIPT_RUNS)
 *   MUTINYBIM_SCRIPT_RUNNER   folder holding the runner's two built files (default: the image's)
 *   MUTINYBIM_BUILD           this build's commit; a request from another build is refused (optional)
 */
export function scriptMachineOptionsFromEnv(env: NodeJS.ProcessEnv): ScriptMachineEnvOptions {
  const issue = secretIssue(env.MUTINYBIM_SCRIPT_SECRET, "MUTINYBIM_SCRIPT_SECRET");
  if (issue) throw new Error(`[mutinybim-scripts] ${issue}`);
  const previousSecret = env.MUTINYBIM_SCRIPT_SECRET_PREVIOUS?.trim() || undefined;
  if (previousSecret) {
    const prevIssue = secretIssue(previousSecret, "MUTINYBIM_SCRIPT_SECRET_PREVIOUS");
    if (prevIssue) throw new Error(`[mutinybim-scripts] ${prevIssue}`);
  }
  const count = (name: string, min: number): number | undefined => {
    const raw = env[name]?.trim();
    if (!raw) return undefined;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < min) throw new Error(`[mutinybim-scripts] ${name}="${raw}" is not a whole number of at least ${min}.`);
    return n;
  };
  const port = count("MUTINYBIM_SCRIPT_PORT", 0) ?? 3300;
  if (port > 65535) throw new Error(`[mutinybim-scripts] MUTINYBIM_SCRIPT_PORT="${port}" is not a port.`);
  const maxRunning = count("MUTINYBIM_SCRIPT_RUNS", 1);
  const maxQueued = count("MUTINYBIM_SCRIPT_QUEUE", 0);
  const runnerDir = env.MUTINYBIM_SCRIPT_RUNNER?.trim();
  const build = env.MUTINYBIM_BUILD?.trim();
  return {
    secret: env.MUTINYBIM_SCRIPT_SECRET!,
    ...(previousSecret ? { previousSecret } : {}),
    host: env.MUTINYBIM_SCRIPT_HOST?.trim() || "127.0.0.1",
    port,
    ...(maxRunning !== undefined ? { maxRunning } : {}),
    ...(maxQueued !== undefined ? { maxQueued } : {}),
    ...(runnerDir ? { runnerDir } : {}),
    ...(build ? { build } : {}),
  };
}

// ---------------------------------------------------------------- the app's client

export interface ScriptMachineClientOptions {
  /** The script machine, e.g. http://mutinybim-scripts.flycast (Fly's private network). */
  readonly url: string;
  /** The secret both machines share. At least 32 characters. */
  readonly secret: string;
  /** This build's id (a commit); the script machine refuses a different one. */
  readonly build?: string;
  /**
   * When the script machine can't be reached: "refuse" (default) says so in
   * words and runs nothing; "local" runs in `local` (this machine's box) instead.
   */
  readonly fallback?: "refuse" | "local";
  /** This machine's own box, used only when `fallback` is "local". */
  readonly local?: ScriptMachineBox;
  /** How long to keep trying while a stopped script machine starts (default 60 s). */
  readonly wakeMs?: number;
  /** How long a run may go unheard from before it counts as lost (default 20 s). */
  readonly lostMs?: number;
  /** How long one status read waits for news (default 15 s). */
  readonly pollWaitMs?: number;
  readonly fetch?: typeof fetch;
  /** A line for the operator's log; never given the script or model data. */
  readonly log?: (line: string) => void;
}

/** The app's side of a script machine: runs and lookups, answered as this machine's box answers them. */
export interface ScriptMachineRunner {
  /** The machine's host, for words and logs. */
  readonly where: string;
  run(request: ScriptMachineRequest): Promise<ScriptRunResult>;
}

type Heard =
  | { readonly kind: "answer"; readonly status: number; readonly body: Buffer }
  | { readonly kind: "unverified"; readonly status: number; readonly body: Buffer }
  | { readonly kind: "unreachable"; readonly reason: string };

function jsonOf(body: Buffer): Record<string, unknown> {
  try {
    const parsed = JSON.parse(body.toString("utf8")) as unknown;
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/** What the app sends: only the fields the box reads. */
function wireOf(request: ScriptMachineRequest) {
  if ("discover" in request) {
    const { discover, offset, addOns } = request;
    return { protocol: SCRIPT_MACHINE_PROTOCOL, discover: { discover, offset, addOns: addOns.map(({ id, version }) => ({ id, version })) } };
  }
  const { source, scriptHash, values, slice } = request;
  return { protocol: SCRIPT_MACHINE_PROTOCOL, run: { source, scriptHash, values, slice } };
}

export function scriptMachineRunner(options: ScriptMachineClientOptions): ScriptMachineRunner {
  const issue = secretIssue(options.secret, "The script machine's secret");
  if (issue) throw new Error(issue);
  let base: URL;
  try {
    base = new URL(options.url);
  } catch {
    throw new Error(`The script machine's address "${options.url}" isn't a URL.`);
  }
  if (base.protocol !== "http:" && base.protocol !== "https:") throw new Error(`The script machine's address "${options.url}" isn't http or https.`);
  if (options.fallback === "local" && !options.local) throw new Error("The script machine's local fallback needs this machine's box.");
  const where = base.host;
  const doFetch = options.fetch ?? fetch;
  const wakeMs = options.wakeMs ?? 60_000;
  const lostMs = options.lostMs ?? 20_000;
  const pollWaitMs = Math.min(options.pollWaitMs ?? 15_000, SCRIPT_MACHINE_LIMITS.maxWaitMs);
  const log = options.log ?? (() => {});
  const secret = options.secret;

  async function call(method: "PUT" | "GET" | "DELETE", path: string, body: Buffer | null, timeoutMs: number): Promise<Heard> {
    const time = String(Date.now());
    const bodyHash = sha384(body ?? Buffer.alloc(0));
    const signature = mac(secret, requestText(method, path, time, bodyHash)).toString("base64url");
    try {
      const res = await doFetch(new URL(path, base), {
        method,
        headers: {
          [H.time]: time,
          [H.body]: bodyHash,
          [H.signature]: signature,
          ...(options.build ? { [H.build]: options.build } : {}),
          ...(body ? { "content-type": "application/gzip" } : {}),
        },
        ...(body ? { body: new Uint8Array(body.buffer, body.byteOffset, body.byteLength) as Uint8Array<ArrayBuffer> } : {}),
        signal: AbortSignal.timeout(Math.max(1, timeoutMs)),
      });
      const got = Buffer.from(await res.arrayBuffer());
      const theirTime = res.headers.get(H.time) ?? "";
      const verified = sameMac(mac(secret, responseText(signature, res.status, theirTime, sha384(got))), res.headers.get(H.signature));
      return verified ? { kind: "answer", status: res.status, body: got } : { kind: "unverified", status: res.status, body: got };
    } catch (err) {
      return { kind: "unreachable", reason: reasonOf(err) };
    }
  }

  const refused = (message: string, startedAt: number): ScriptRunResult => ({ ok: false, code: "runner_error", message, ms: Date.now() - startedAt });

  const unreachableWords = (reason: string) =>
    `The script machine (${where}) can't be reached: ${reason}. The script didn't run. This server runs scripts there and not on its own processors, so the editor stays quick. Run it again in a minute; if it keeps failing, ask the server's operator to check the script machine.`;

  /** The machine's answer, read as this machine reads its own box's line: the result's shape, then the kit's output parser. */
  function resultOf(request: ScriptMachineRequest, answer: Record<string, unknown>, startedAt: number): ScriptRunResult {
    const line = RUNNER_RESULT_SCHEMA.safeParse(answer.result);
    if (!line.success) return refused("The script machine's answer isn't a run result. Nothing was saved. Run the script again.", startedAt);
    if ("discover" in request) return toDiscoveryResult(line.data);
    return toScriptRunResult(line.data, () => Date.now() - startedAt);
  }

  async function run(request: ScriptMachineRequest): Promise<ScriptRunResult> {
    const startedAt = Date.now();
    const id = randomUUID().replace(/-/g, "");
    const path = `/v1/runs/${id}`;
    const forget = () => {
      void call("DELETE", path, null, 5_000).catch(() => {});
    };
    const body = await gzipAsync(Buffer.from(JSON.stringify(wireOf(request)), "utf8"));
    if (body.length > SCRIPT_MACHINE_LIMITS.maxBodyBytes) {
      return refused(`The model slice is too large to send to the script machine: ${sizeWords(body.length)} packed, and it takes at most ${sizeWords(SCRIPT_MACHINE_LIMITS.maxBodyBytes)}. Nothing was run. Read less of the model in one script (a level, a zone or a selection).`, startedAt);
    }

    // Hand the run over. A stopped script machine starts on this request; until it listens, keep sending
    // the same id, which runs at most once however many times it arrives.
    let lastReason = "no answer";
    let attempt = 0;
    let heard: Heard;
    for (;;) {
      heard = await call("PUT", path, body, 30_000);
      if (heard.kind === "answer") {
        if (heard.status === 200 || heard.status === 202) break;
        const message = jsonOf(heard.body).message;
        return refused(typeof message === "string" ? message : `The script machine refused the script (HTTP ${heard.status}). Nothing was run.`, startedAt);
      }
      if (heard.kind === "unverified") {
        const code = jsonOf(heard.body).code;
        if (heard.status === 401 && code === "stale") {
          log(`script machine at ${where} refused this server's request as signed too long ago: check both machines' clocks`);
          return refused("The script machine refused this server's requests as signed more than two minutes before they arrived: the two machines' clocks disagree. Nothing was run. Ask the server's operator to check both machines' clocks.", startedAt);
        }
        if (heard.status === 401 && code === "unauthorized") {
          log(`script machine at ${where} refused this server's signature: the two secrets differ`);
          return refused("The script machine refused this server's requests: the two machines don't share the same secret. Nothing was run. Ask the server's operator to set MUTINYBIM_WEB_SCRIPT_SECRET here and MUTINYBIM_SCRIPT_SECRET there to the same value.", startedAt);
        }
        lastReason = `it answered HTTP ${heard.status} without the script machine's signature`;
      } else {
        lastReason = heard.reason;
      }
      if (Date.now() - startedAt >= wakeMs) {
        if (options.fallback === "local" && options.local) {
          log(`script machine at ${where} unreachable (${lastReason}); running on this machine (MUTINYBIM_WEB_SCRIPT_FALLBACK=local)`);
          return options.local.run(request);
        }
        log(`script machine at ${where} unreachable (${lastReason}); script refused`);
        return refused(unreachableWords(lastReason), startedAt);
      }
      attempt += 1;
      await sleep(Math.min(2_000, 200 * attempt, Math.max(0, wakeMs - (Date.now() - startedAt))));
    }

    // Wait for its answer. The machine refuses a run that can't get a turn and the box ends a run by its
    // own caps, so a run that outlasts both has lost its machine.
    const acceptedAt = Date.now();
    const giveUpAt = acceptedAt + SCRIPT_MACHINE_LIMITS.maxQueueWaitMs + SCRIPT_MACHINE_LIMITS.maxRunMs + 10_000;
    let lastHeard = acceptedAt;
    for (;;) {
      if (heard.kind === "answer") {
        lastHeard = Date.now();
        const answer = jsonOf(heard.body);
        if (heard.status === 200 && answer.status === "done") {
          forget();
          return resultOf(request, answer, startedAt);
        }
        if (heard.status >= 400) {
          const message = answer.message;
          return refused(typeof message === "string" ? message : `The script machine stopped the script (HTTP ${heard.status}). Nothing was saved.`, startedAt);
        }
      } else if (Date.now() - lastHeard > lostMs) {
        forget();
        const reason = heard.kind === "unreachable" ? heard.reason : `it answered HTTP ${heard.status} without the script machine's signature`;
        log(`lost the script machine at ${where} mid-run (${reason})`);
        return refused(`The script machine (${where}) stopped answering while the script ran: ${reason}. Nothing was saved. Run the script again in a minute.`, startedAt);
      } else {
        await sleep(500);
      }
      if (Date.now() >= giveUpAt) {
        forget();
        log(`script machine at ${where} gave no answer within ${Math.round((giveUpAt - acceptedAt) / 1000)} s`);
        return refused(`The script machine (${where}) gave no answer in time. Nothing was saved. Run the script again in a minute.`, startedAt);
      }
      const wait = Math.max(0, Math.min(pollWaitMs, giveUpAt - Date.now()));
      heard = await call("GET", `${path}?wait=${wait}`, null, wait + 10_000);
    }
  }

  return { where, run };
}
