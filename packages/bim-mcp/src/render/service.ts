// SPDX-License-Identifier: Apache-2.0
import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { availableParallelism } from "node:os";
import { promisify } from "node:util";
import { gunzip, gzip } from "node:zlib";
import type { ModelState } from "@permitzip/bim-kernel";
import { PRESENTATION_RENDER_LIMITS, type ScriptExportRequest } from "@permitzip/bim-script";
import { renderPresentation, type PresentationRenderArtifact, type PresentationRenderOptions, type PresentationRenderer } from "./job";
import { MAX_MACHINE_CLOCK_SKEW_MS, MIN_MACHINE_SECRET_CHARS, mac, reasonOf, sameMac, secretIssue, sha384, signingSecret, sizeWords, sleep } from "../machine/signing";
import { RenderJobError, ranPastWords } from "./words";

export { loadSolidEngine } from "./solid-engine";

/**
 * A render machine: presentation renders (`rendering.renderStill`,
 * `renderFlythrough`) run on a computer of their own, so a large render
 * never takes the processor time the editor and other people's scripts need
 * on the app's machine.
 *
 * The app sends the saved revision it would render (the outside-reader
 * projection `exportScriptRequests` renders) and the request; the render
 * machine runs the very same render job (`renderPresentation`: scene,
 * tracer, threads and files) and answers with the same artifact, byte for
 * byte. The model travels as the JSON the sync protocol already carries, gzipped:
 * Showcase (6,000 elements, 1.2 million triangles) is 4.6 MB of JSON and
 * 0.7 MB on the wire, against 50 MB of triangles (7 MB gzipped) if the app
 * extracted the mesh itself.
 *
 * - **Jobs and progress.** `PUT /v1/jobs/<id>` starts a job; the same id
 *   again reads it rather than starting a second (a retried send never
 *   renders twice). `GET /v1/jobs/<id>?wait=<ms>&seen=<permille>` waits for
 *   progress past `seen` and answers how far it is, or the file once it is
 *   made, or the refusal in words. `DELETE` stops it and forgets it.
 * - **Who may ask.** Every request is signed with HMAC-SHA-384 under a
 *   secret both machines share (never sent), over the method, path, time,
 *   the time left of the render limit and the body's SHA-384; the
 *   signature is compared in constant time and a
 *   request more than two minutes off is refused. Every answer is signed
 *   back, bound to the request's signature, so the app knows the file came
 *   from its render machine. No public-key cryptography is used.
 * - **Bounds.** A request body of at most 64 MB gzipped and 256 MB of JSON;
 *   `maxRunning` jobs at once with `maxQueued` waiting, and any more refused
 *   in words; each job ends by the time its app still had left of the render
 *   limit (180 s).
 * - **Nothing of the model is logged:** a log line names a job by the start
 *   of its id, with sizes and times only.
 */

/** The wire's version; a client and machine that differ refuse in words. */
export const RENDER_SERVICE_PROTOCOL = 1;

export const RENDER_SERVICE_LIMITS = {
  /** Request body, gzipped. */
  maxBodyBytes: 64 * 1024 * 1024,
  /** The request's JSON once inflated. */
  maxInflatedBytes: 256 * 1024 * 1024,
  /** How far apart the two machines' clocks may be on a signed request. */
  maxClockSkewMs: MAX_MACHINE_CLOCK_SKEW_MS,
  /** How long a finished job's file waits for its client to read it. */
  keepResultMs: 120_000,
  /** Longest a status read waits for news. */
  maxWaitMs: 20_000,
  /** The shortest shared secret either side accepts. */
  minSecretChars: MIN_MACHINE_SECRET_CHARS,
} as const;

const MAX_RUNTIME_MS = PRESENTATION_RENDER_LIMITS.maxRuntimeSec * 1000;
const RESULT_TYPE = "application/vnd.mutinybim.render-result";
const JOB_PATH = /^\/v1\/jobs\/([A-Za-z0-9_-]{16,64})$/;
const H = {
  time: "x-mutinybim-render-time",
  body: "x-mutinybim-render-body",
  signature: "x-mutinybim-render-signature",
  build: "x-mutinybim-render-build",
  /** Milliseconds the app still has of the render limit as it sends (signed): the job ends by then. */
  left: "x-mutinybim-render-left",
} as const;
/** A job ends this long before its app would give up on it, so its own refusal reaches the app. */
const DEADLINE_MARGIN_MS = 250;

const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);

// ---------------------------------------------------------------- signing (HMAC-SHA-384: ../machine/signing)

const requestText = (method: string, path: string, time: string, left: string, bodyHash: string) => `mutinybim-render/${RENDER_SERVICE_PROTOCOL} request\n${method}\n${path}\n${time}\n${left}\n${bodyHash}`;
const responseText = (requestSignature: string, status: number, time: string, bodyHash: string) => `mutinybim-render/${RENDER_SERVICE_PROTOCOL} response\n${requestSignature}\n${status}\n${time}\n${bodyHash}`;

// ---------------------------------------------------------------- wire

interface JobRequest {
  readonly protocol: number;
  readonly request: ScriptExportRequest;
  readonly model: ModelState;
  /** The render limit the words name, ms. */
  readonly timeout_ms: number;
  readonly max_triangles?: number;
}

type JobState =
  | { readonly status: "queued" | "running"; readonly progress: number }
  | { readonly status: "failed"; readonly message: string };

/** A finished render on the wire: a 4-byte length, its description as JSON, then the file. */
function encodeResult(artifact: PresentationRenderArtifact): Buffer {
  const { bytes, ...meta } = artifact;
  const head = Buffer.from(JSON.stringify(meta), "utf8");
  const out = Buffer.alloc(4 + head.length + bytes.byteLength);
  out.writeUInt32BE(head.length, 0);
  head.copy(out, 4);
  Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).copy(out, 4 + head.length);
  return out;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === "string");

function decodeResult(body: Buffer): PresentationRenderArtifact | null {
  if (body.length < 4) return null;
  const n = body.readUInt32BE(0);
  if (4 + n > body.length) return null;
  let meta: unknown;
  try {
    meta = JSON.parse(body.subarray(4, 4 + n).toString("utf8"));
  } catch {
    return null;
  }
  if (!isRecord(meta) || typeof meta.summary !== "string" || !isStrings(meta.warnings) || !isRecord(meta.counts) || !isRecord(meta.metadata)) return null;
  const kind = meta.mime === "image/png" && meta.extension === ".png" ? "png" : meta.mime === "application/zip" && meta.extension === ".zip" ? "zip" : null;
  if (!kind) return null;
  const bytes = new Uint8Array(body.length - 4 - n);
  bytes.set(body.subarray(4 + n));
  return {
    bytes,
    mime: kind === "png" ? "image/png" : "application/zip",
    extension: kind === "png" ? ".png" : ".zip",
    summary: meta.summary,
    warnings: meta.warnings,
    counts: meta.counts as Record<string, number>,
    metadata: meta.metadata,
  };
}

function jobRequestIssue(body: unknown): string | null {
  if (!isRecord(body)) return "The render request isn't a JSON object.";
  if (body.protocol !== RENDER_SERVICE_PROTOCOL) return `This render machine speaks protocol ${RENDER_SERVICE_PROTOCOL}, and the request is protocol ${JSON.stringify(body.protocol)}. Deploy the app and its render machine from the same commit.`;
  const model = body.model;
  if (!isRecord(model) || typeof model.modelId !== "string" || !Number.isInteger(model.revision) || !isRecord(model.elements) || !Array.isArray(model.connections) || !isRecord(model.settings)) return "The render request carries no saved model.";
  const request = body.request;
  if (!isRecord(request) || !isRecord(request.render) || !isRecord(request.scope) || (request.scope.kind !== "model" && request.scope.kind !== "view")) return "The render request names no render of the whole model or a saved view.";
  if (typeof body.timeout_ms !== "number" || !(body.timeout_ms > 0)) return "The render request gives no time limit.";
  if (body.max_triangles !== undefined && !(typeof body.max_triangles === "number" && body.max_triangles > 0)) return "The render request's triangle limit isn't a positive number.";
  return null;
}

// ---------------------------------------------------------------- the render machine

export interface RenderServiceOptions {
  /** The secret both machines share. At least 32 characters. */
  readonly secret: string;
  /** Optional outgoing shared secret accepted during zero-downtime key rotation (at least 32 characters). */
  readonly previousSecret?: string;
  /** Renders at once (default 2, as `MUTINYBIM_WEB_SCRIPT_RUNS`). */
  readonly maxRunning?: number;
  /** Renders waiting for a turn (default `maxRunning`); any more are refused in words. */
  readonly maxQueued?: number;
  /** Threads one render uses (default: this machine's processors shared between `maxRunning` renders). */
  readonly threads?: number;
  /** This build's id (a commit); a request from a different build is refused. Absent: not checked. */
  readonly build?: string;
  readonly maxBodyBytes?: number;
  readonly maxInflatedBytes?: number;
  /** The render job (tests replace it); default `renderPresentation`. */
  readonly render?: PresentationRenderer;
  /** One line per job event. Never given model data. */
  readonly log?: (line: string) => void;
  readonly now?: () => number;
}

interface Job {
  readonly id: string;
  status: "receiving" | "queued" | "running" | "done" | "failed";
  progress: number;
  input?: JobRequest;
  deadlineAt: number;
  limitMs: number;
  result?: Buffer;
  message?: string;
  inBytes: number;
  readonly controller: AbortController;
  readonly waiters: Set<() => void>;
  forget?: NodeJS.Timeout;
}

export interface RenderService {
  /** The request listener: give it to `http.createServer`. */
  readonly handle: (req: IncomingMessage, res: ServerResponse) => void;
  /** Renders running, waiting, and kept for their clients. */
  stats(): { readonly running: number; readonly queued: number; readonly kept: number; readonly threads: number };
  /** Stops every render and forgets every job. */
  close(): void;
}

export function createRenderService(options: RenderServiceOptions): RenderService {
  const issue = secretIssue(options.secret, "The render machine's secret");
  if (issue) throw new Error(issue);
  const secret = options.secret;
  const previousSecret = options.previousSecret?.trim() || undefined;
  if (previousSecret) {
    const prevIssue = secretIssue(previousSecret, "The render machine's previous secret");
    if (prevIssue) throw new Error(prevIssue);
  }
  const maxRunning = Math.max(1, Math.floor(options.maxRunning ?? 2));
  const maxQueued = Math.max(0, Math.floor(options.maxQueued ?? maxRunning));
  const threads = Math.max(1, Math.min(16, Math.floor(options.threads ?? availableParallelism() / maxRunning)));
  const maxBodyBytes = options.maxBodyBytes ?? RENDER_SERVICE_LIMITS.maxBodyBytes;
  const maxInflatedBytes = options.maxInflatedBytes ?? RENDER_SERVICE_LIMITS.maxInflatedBytes;
  const render = options.render ?? renderPresentation;
  const log = options.log ?? (() => {});
  const now = options.now ?? Date.now;
  const jobs = new Map<string, Job>();
  const queue: Job[] = [];
  let running = 0;

  const short = (id: string) => id.slice(0, 8);
  const taken = () => [...jobs.values()].filter((j) => j.status === "receiving" || j.status === "queued" || j.status === "running").length;
  const notify = (job: Job) => {
    for (const wake of [...job.waiters]) wake();
  };
  const keep = (job: Job) => {
    job.forget = setTimeout(() => jobs.delete(job.id), RENDER_SERVICE_LIMITS.keepResultMs);
    job.forget.unref();
  };
  const settle = (job: Job, outcome: { readonly result: Buffer } | { readonly message: string }) => {
    if (job.status === "done" || job.status === "failed") return;
    if ("result" in outcome) {
      job.status = "done";
      job.result = outcome.result;
    } else {
      job.status = "failed";
      job.message = outcome.message;
    }
    delete job.input;
    notify(job);
    keep(job);
  };

  const pump = () => {
    while (running < maxRunning && queue.length > 0) {
      const job = queue.shift()!;
      if (job.status !== "queued") continue;
      start(job);
    }
  };

  const start = (job: Job) => {
    const input = job.input!;
    const flythrough = input.request.render?.kind === "flythrough";
    if (job.deadlineAt <= now()) {
      settle(job, { message: ranPastWords(job.limitMs, flythrough) });
      log(`job ${short(job.id)} ran out of time waiting for a turn`);
      return;
    }
    job.status = "running";
    running += 1;
    const startedAt = now();
    notify(job);
    const opts: PresentationRenderOptions = {
      threads,
      timeoutMs: job.limitMs,
      deadlineAt: job.deadlineAt,
      signal: job.controller.signal,
      onProgress: (fraction) => {
        if (job.status !== "running") return;
        job.progress = Math.max(job.progress, Math.max(0, Math.min(1, fraction)));
        notify(job);
      },
      ...(input.max_triangles !== undefined ? { maxTriangles: input.max_triangles } : {}),
    };
    void (async () => {
      try {
        // The extraction runs on this thread; let a status read answer "running" first.
        await new Promise((r) => setImmediate(r));
        const artifact = await render(input.model, input.request, opts);
        const result = encodeResult(artifact);
        settle(job, { result });
        const meta = (artifact.metadata as { render?: { trace_ms?: unknown; trace_cpu_ms?: unknown } }).render;
        log(`job ${short(job.id)} done in ${now() - startedAt} ms: ${job.inBytes} bytes in, ${result.length} out, trace ${String(meta?.trace_ms ?? "?")} ms, trace cpu ${String(meta?.trace_cpu_ms ?? "?")} ms, ${threads} thread(s)`);
      } catch (err) {
        settle(job, { message: err instanceof RenderJobError ? err.message : `The render failed on the render machine: ${err instanceof Error ? err.message : String(err)} Nothing was saved.` });
        log(`job ${short(job.id)} ${err instanceof RenderJobError ? "refused or stopped" : `failed (${err instanceof Error ? err.name : "error"})`} after ${now() - startedAt} ms`);
      } finally {
        running -= 1;
        pump();
      }
    })();
  };

  const stateOf = (job: Job): JobState =>
    job.status === "failed" ? { status: "failed", message: job.message ?? "The render failed. Nothing was saved." }
      : { status: job.status === "running" ? "running" : "queued", progress: job.progress };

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

  const tooLargeWords = () => `The model is too large to send to the render machine: it takes at most ${sizeWords(maxBodyBytes)} packed and ${sizeWords(maxInflatedBytes)} of model data. Nothing was rendered.`;

  async function put(id: string, req: IncomingMessage, bodyHash: string, leftMs: number, reply: Reply): Promise<void> {
    const existing = jobs.get(id);
    if (existing) {
      req.resume();
      return existing.status === "done" ? reply.result(existing.result!) : reply.json(200, stateOf(existing));
    }
    if (taken() >= maxRunning + maxQueued) {
      req.resume();
      const queued = queue.filter((j) => j.status === "queued").length;
      log(`job ${short(id)} refused: busy (${running} running, ${queued} waiting)`);
      return reply.refuse(503, "busy", `The render machine is busy: ${running} render${running === 1 ? "" : "s"} running and ${queued} waiting, as many as it takes. Render again in a minute. Nothing was rendered.`);
    }
    const job: Job = { id, status: "receiving", progress: 0, deadlineAt: 0, limitMs: MAX_RUNTIME_MS, inBytes: 0, controller: new AbortController(), waiters: new Set() };
    jobs.set(id, job);
    const receivedAt = now();
    const drop = () => {
      if (jobs.get(id) === job && job.status === "receiving") jobs.delete(id);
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
        return reply.refuse(400, "bad_request", "The request's body doesn't match its signature. Nothing was rendered.");
      }
      let inflated: Buffer;
      try {
        inflated = await gunzipAsync(body, { maxOutputLength: maxInflatedBytes });
      } catch (err) {
        drop();
        const tooLarge = err instanceof RangeError || (err as { code?: string }).code === "ERR_BUFFER_TOO_LARGE";
        return tooLarge ? reply.refuse(413, "too_large", tooLargeWords()) : reply.refuse(400, "bad_request", "The request's body isn't gzipped JSON. Nothing was rendered.");
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(inflated.toString("utf8"));
      } catch {
        drop();
        return reply.refuse(400, "bad_request", "The request's body isn't gzipped JSON. Nothing was rendered.");
      }
      const issue = jobRequestIssue(parsed);
      if (issue) {
        drop();
        return reply.refuse(400, "bad_request", `${issue} Nothing was rendered.`);
      }
      const input = parsed as JobRequest;
      if (jobs.get(id) !== job) return reply.refuse(409, "stopped", "The render was stopped before it started. Nothing was saved.");
      job.input = input;
      job.inBytes = body.length;
      job.limitMs = Math.min(input.timeout_ms, MAX_RUNTIME_MS);
      // The job ends a little before its app gives up, so the app hears the job's own words.
      job.deadlineAt = receivedAt + Math.min(leftMs - DEADLINE_MARGIN_MS, job.limitMs);
      job.status = "queued";
      queue.push(job);
      log(`job ${short(id)} accepted: ${body.length} bytes (${inflated.length} unpacked), ${running} running, ${queue.length} waiting`);
      pump();
      return reply.json(202, stateOf(job));
    } catch (err) {
      drop();
      throw err;
    }
  }

  async function status(id: string, url: URL, req: IncomingMessage, reply: Reply): Promise<void> {
    const job = jobs.get(id);
    if (!job) return reply.refuse(404, "not_found", "The render machine has no such render: it ended over two minutes ago, or the machine restarted. Nothing was saved. Render again.");
    const seen = Number(url.searchParams.get("seen") ?? -1);
    const wait = Math.max(0, Math.min(RENDER_SERVICE_LIMITS.maxWaitMs, Number(url.searchParams.get("wait") ?? 0) || 0));
    const news = () => job.status === "done" || job.status === "failed" || Math.floor(job.progress * 1000) > seen || (job.status === "running" && seen < 0);
    if (!news() && wait > 0) {
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          job.waiters.delete(check);
          req.off("close", done);
          resolve();
        };
        const check = () => {
          if (news()) done();
        };
        const timer = setTimeout(done, wait);
        job.waiters.add(check);
        req.on("close", done);
      });
    }
    return job.status === "done" ? reply.result(job.result!) : reply.json(200, stateOf(job));
  }

  function cancel(id: string, reply: Reply): void {
    const job = jobs.get(id);
    if (job) {
      clearTimeout(job.forget);
      jobs.delete(id);
      if (job.status === "queued" || job.status === "running" || job.status === "receiving") {
        job.controller.abort(new RenderJobError("The render was stopped: the app stopped waiting for it. Nothing was saved."));
        settle(job, { message: "The render was stopped. Nothing was saved." });
        clearTimeout(job.forget);
        log(`job ${short(id)} stopped by its client`);
      }
    }
    reply.empty(204);
  }

  interface Reply {
    json(status: number, body: unknown): void;
    refuse(status: number, code: string, message: string): void;
    result(body: Buffer): void;
    empty(status: number): void;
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
      const headers: Record<string, string> = {
        "cache-control": "no-store",
        [H.time]: time,
        [H.signature]: mac(signingKey, responseText(requestSignature, status, time, sha384(body))).toString("base64url"),
        ...(type ? { "content-type": type } : {}),
        ...(options.build ? { [H.build]: options.build } : {}),
      };
      res.writeHead(status, headers);
      res.end(body);
    };
    return {
      json: (status, body) => send(status, "application/json", Buffer.from(JSON.stringify(body))),
      refuse: (status, code, message) => send(status, "application/json", Buffer.from(JSON.stringify({ code, message }))),
      result: (body) => send(200, RESULT_TYPE, body),
      empty: (status) => send(status, null, Buffer.alloc(0)),
    };
  };

  async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://render-machine.invalid");
    if (url.pathname === "/healthz" && (req.method === "GET" || req.method === "HEAD")) {
      res.writeHead(200, { "content-type": "text/plain", "cache-control": "no-store" });
      res.end("ok");
      return;
    }
    const match = JOB_PATH.exec(url.pathname);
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
    const skew = Math.abs(now() - Number(time));
    const left = header(H.left) ?? "";
    const textToVerify = time && bodyHash ? requestText(req.method ?? "", url.pathname + url.search, time, left, bodyHash) : null;
    const matchedSecret = signingSecret(textToVerify, signature, secret, previousSecret);
    if (!matchedSecret) {
      req.resume();
      log(`request refused: its signature doesn't match this machine's secret`);
      return plain(res, 401, "unauthorized", "The render machine refused the request: its signature doesn't match the render machine's secret. Nothing was rendered.");
    }
    if (!(skew <= RENDER_SERVICE_LIMITS.maxClockSkewMs)) {
      req.resume();
      return plain(res, 401, "stale", "The render machine refused the request: it was signed more than two minutes before it arrived, so the two machines' clocks disagree or it was sent again. Nothing was rendered.");
    }
    const reply = signedReply(res, signature!, matchedSecret);
    const theirBuild = header(H.build);
    if (options.build && theirBuild && theirBuild !== options.build) {
      req.resume();
      return reply.refuse(409, "build", `The render machine runs build ${options.build.slice(0, 12)} and the app build ${theirBuild.slice(0, 12)}. Deploy both from the same commit. Nothing was rendered.`);
    }
    const id = match[1]!;
    if (req.method === "PUT") {
      const leftMs = Number(left);
      if (!(leftMs > 0)) {
        req.resume();
        return reply.refuse(400, "bad_request", "The request gives no time left to render. Nothing was rendered.");
      }
      return put(id, req, bodyHash!, leftMs, reply);
    }
    req.resume();
    if (req.method === "GET") return status(id, url, req, reply);
    if (req.method === "DELETE") return cancel(id, reply);
    return reply.refuse(405, "method", "PUT, GET or DELETE a render job.");
  }

  return {
    handle(req, res) {
      route(req, res).catch((err: unknown) => {
        log(`request failed (${err instanceof Error ? err.name : "error"})`);
        plain(res, 500, "failed", "The render machine couldn't answer. Nothing was saved.");
      });
    },
    stats: () => ({ running, queued: queue.filter((j) => j.status === "queued").length, kept: jobs.size, threads }),
    close() {
      for (const job of jobs.values()) {
        clearTimeout(job.forget);
        job.controller.abort(new RenderJobError("The render machine stopped. Nothing was saved."));
      }
      jobs.clear();
      queue.length = 0;
    },
  };
}

export interface StartedRenderService {
  readonly url: string;
  readonly service: RenderService;
  close(): Promise<void>;
}

/** Listen for render jobs at `host:port` (port 0: any free port). */
export async function startRenderService(options: RenderServiceOptions & { readonly host: string; readonly port: number }): Promise<StartedRenderService> {
  const service = createRenderService(options);
  // Long status reads stay open up to 20 s; a request's head must arrive within 10 s and its body within a minute.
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

/**
 * The render machine's settings from its environment:
 *
 *   MUTINYBIM_RENDER_SECRET           the secret it shares with the app (required; at least 32 characters; a Fly secret)
 *   MUTINYBIM_RENDER_SECRET_PREVIOUS  optional outgoing secret accepted during zero-downtime secret rotation (at least 32 characters)
 *   MUTINYBIM_RENDER_HOST     listen address (default 127.0.0.1; 0.0.0.0 on Fly, behind its private proxy)
 *   MUTINYBIM_RENDER_PORT     port (default 3200)
 *   MUTINYBIM_RENDER_JOBS     renders at once (default 2)
 *   MUTINYBIM_RENDER_QUEUE    renders waiting for a turn (default MUTINYBIM_RENDER_JOBS)
 *   MUTINYBIM_RENDER_THREADS  threads per render (default: the processors shared between the renders at once)
 *   MUTINYBIM_BUILD           this build's commit; a request from another build is refused (optional)
 */
export function renderServiceOptionsFromEnv(env: NodeJS.ProcessEnv): RenderServiceOptions & { readonly host: string; readonly port: number } {
  const issue = secretIssue(env.MUTINYBIM_RENDER_SECRET, "MUTINYBIM_RENDER_SECRET");
  if (issue) throw new Error(`[mutinybim-render] ${issue}`);
  const previousSecret = env.MUTINYBIM_RENDER_SECRET_PREVIOUS?.trim() || undefined;
  if (previousSecret) {
    const prevIssue = secretIssue(previousSecret, "MUTINYBIM_RENDER_SECRET_PREVIOUS");
    if (prevIssue) throw new Error(`[mutinybim-render] ${prevIssue}`);
  }
  const count = (name: string, min: number): number | undefined => {
    const raw = env[name]?.trim();
    if (!raw) return undefined;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < min) throw new Error(`[mutinybim-render] ${name}="${raw}" is not a whole number of at least ${min}.`);
    return n;
  };
  const port = count("MUTINYBIM_RENDER_PORT", 0) ?? 3200;
  if (port > 65535) throw new Error(`[mutinybim-render] MUTINYBIM_RENDER_PORT="${port}" is not a port.`);
  const maxRunning = count("MUTINYBIM_RENDER_JOBS", 1);
  const maxQueued = count("MUTINYBIM_RENDER_QUEUE", 0);
  const threads = count("MUTINYBIM_RENDER_THREADS", 1);
  const build = env.MUTINYBIM_BUILD?.trim();
  return {
    secret: env.MUTINYBIM_RENDER_SECRET!,
    ...(previousSecret ? { previousSecret } : {}),
    host: env.MUTINYBIM_RENDER_HOST?.trim() || "127.0.0.1",
    port,
    ...(maxRunning !== undefined ? { maxRunning } : {}),
    ...(maxQueued !== undefined ? { maxQueued } : {}),
    ...(threads !== undefined ? { threads } : {}),
    ...(build ? { build } : {}),
  };
}

// ---------------------------------------------------------------- the app's client

export interface RenderServiceClientOptions {
  /** The render machine, e.g. http://mutinybim-render.flycast (Fly's private network). */
  readonly url: string;
  /** The secret both machines share. At least 32 characters. */
  readonly secret: string;
  /** This build's id (a commit); the render machine refuses a different one. */
  readonly build?: string;
  /**
   * When the render machine can't be reached: "refuse" (default) says so in
   * words and renders nothing; "local" renders on this machine instead.
   */
  readonly fallback?: "refuse" | "local";
  /** How long to keep trying while a stopped render machine starts (default 60 s; never past the render limit). */
  readonly wakeMs?: number;
  /** How long a render may go unheard from before it counts as lost (default 20 s). */
  readonly lostMs?: number;
  /** How long one status read waits for news (default 15 s). */
  readonly pollWaitMs?: number;
  /** The renderer used when `fallback` is "local" (default `renderPresentation`). */
  readonly local?: PresentationRenderer;
  readonly fetch?: typeof fetch;
  /** A line for the operator's log; never given model data. */
  readonly log?: (line: string) => void;
}

type Heard =
  | { readonly kind: "answer"; readonly status: number; readonly type: string; readonly body: Buffer }
  | { readonly kind: "unverified"; readonly status: number; readonly body: Buffer }
  | { readonly kind: "unreachable"; readonly reason: string };

/** A JSON answer's fields the client reads: a refusal's code and words, or a job's status and progress. */
function answerOf(body: Buffer): { readonly code?: string; readonly message?: string; readonly status?: string; readonly progress?: number } {
  try {
    const parsed = JSON.parse(body.toString("utf8")) as unknown;
    if (!isRecord(parsed)) return {};
    return {
      ...(typeof parsed.code === "string" ? { code: parsed.code } : {}),
      ...(typeof parsed.message === "string" ? { message: parsed.message } : {}),
      ...(typeof parsed.status === "string" ? { status: parsed.status } : {}),
      ...(typeof parsed.progress === "number" && Number.isFinite(parsed.progress) ? { progress: parsed.progress } : {}),
    };
  } catch {
    return {};
  }
}

/** The app's side: a `PresentationRenderer` that has the render machine make each render. */
export function renderServiceRenderer(options: RenderServiceClientOptions): PresentationRenderer {
  const issue = secretIssue(options.secret, "The render machine's secret");
  if (issue) throw new Error(issue);
  let base: URL;
  try {
    base = new URL(options.url);
  } catch {
    throw new Error(`The render machine's address "${options.url}" isn't a URL.`);
  }
  if (base.protocol !== "http:" && base.protocol !== "https:") throw new Error(`The render machine's address "${options.url}" isn't http or https.`);
  const where = base.host;
  const doFetch = options.fetch ?? fetch;
  const wakeMs = options.wakeMs ?? 60_000;
  const lostMs = options.lostMs ?? 20_000;
  const pollWaitMs = Math.min(options.pollWaitMs ?? 15_000, RENDER_SERVICE_LIMITS.maxWaitMs);
  const log = options.log ?? (() => {});
  const secret = options.secret;

  async function call(method: "PUT" | "GET" | "DELETE", path: string, body: Buffer | null, timeoutMs: number, leftMs: number, signal?: AbortSignal): Promise<Heard> {
    const time = String(Date.now());
    const bodyHash = sha384(body ?? Buffer.alloc(0));
    const leftWords = String(Math.max(0, Math.round(leftMs)));
    const signature = mac(secret, requestText(method, path, time, leftWords, bodyHash)).toString("base64url");
    const signals = [AbortSignal.timeout(Math.max(1, timeoutMs)), ...(signal ? [signal] : [])];
    try {
      const res = await doFetch(new URL(path, base), {
        method,
        headers: {
          [H.time]: time,
          [H.body]: bodyHash,
          [H.signature]: signature,
          [H.left]: leftWords,
          ...(options.build ? { [H.build]: options.build } : {}),
          ...(body ? { "content-type": "application/gzip" } : {}),
        },
        ...(body ? { body: new Uint8Array(body.buffer, body.byteOffset, body.byteLength) as Uint8Array<ArrayBuffer> } : {}),
        signal: AbortSignal.any(signals),
      });
      const got = Buffer.from(await res.arrayBuffer());
      const theirTime = res.headers.get(H.time) ?? "";
      const verified = sameMac(mac(secret, responseText(signature, res.status, theirTime, sha384(got))), res.headers.get(H.signature) ?? undefined);
      return verified ? { kind: "answer", status: res.status, type: res.headers.get("content-type") ?? "", body: got } : { kind: "unverified", status: res.status, body: got };
    } catch (err) {
      return { kind: "unreachable", reason: reasonOf(err) };
    }
  }

  const unreachableWords = (reason: string) =>
    `The render machine (${where}) can't be reached: ${reason}. Nothing was rendered. This server sends its renders there and does not render them itself, so the editor and other people's scripts stay quick. Render again in a minute; if it keeps failing, ask the server's operator to check the render machine.`;

  return async (model, request, opts = {}) => {
    const limitMs = Math.min(opts.timeoutMs ?? MAX_RUNTIME_MS, MAX_RUNTIME_MS);
    const startedAt = Date.now();
    const deadlineAt = Math.min(opts.deadlineAt ?? Infinity, startedAt + limitMs);
    const flythrough = request.render?.kind === "flythrough";
    const signal = opts.signal;
    const id = randomUUID().replace(/-/g, "");
    const path = `/v1/jobs/${id}`;
    const left = () => deadlineAt - Date.now();
    const stopRemote = () => {
      void call("DELETE", path, null, 5_000, 0).catch(() => {});
    };
    const stoppedWords = () => (signal?.reason instanceof RenderJobError ? signal.reason : new RenderJobError("The render was stopped before it finished. Nothing was saved."));
    // Pending from here on: a long call answers pending while the render machine wakes, sends and renders.
    opts.onProgress?.(0);
    const json = JSON.stringify({
      protocol: RENDER_SERVICE_PROTOCOL,
      request,
      model,
      timeout_ms: limitMs,
      ...(opts.maxTriangles !== undefined ? { max_triangles: opts.maxTriangles } : {}),
    } satisfies JobRequest);
    const body = await gzipAsync(Buffer.from(json, "utf8"));
    if (body.length > RENDER_SERVICE_LIMITS.maxBodyBytes) {
      throw new RenderJobError(`The model is too large to send to the render machine: ${sizeWords(body.length)} packed, and it takes at most ${sizeWords(RENDER_SERVICE_LIMITS.maxBodyBytes)}. Nothing was rendered.`);
    }

    // Send the job. A stopped render machine starts on this request; until it listens, keep sending the
    // same id, which renders at most once however many times it arrives.
    let lastReason = "no answer";
    let attempt = 0;
    let accepted = false;
    let first: Heard | undefined;
    while (!accepted) {
      if (signal?.aborted) {
        stopRemote();
        throw stoppedWords();
      }
      if (left() <= 0) {
        stopRemote();
        throw new RenderJobError(ranPastWords(limitMs, flythrough));
      }
      const heard = await call("PUT", path, body, Math.min(30_000, left()), left(), signal);
      if (heard.kind === "answer") {
        if (heard.status === 200 || heard.status === 202) {
          accepted = true;
          first = heard;
          break;
        }
        const { message } = answerOf(heard.body);
        throw new RenderJobError(message ?? `The render machine refused the render (HTTP ${heard.status}). Nothing was rendered.`);
      }
      if (heard.kind === "unverified") {
        if (heard.status === 401 && answerOf(heard.body).code === "stale") {
          log(`render machine at ${where} refused this server's request as signed too long ago: check both machines' clocks`);
          throw new RenderJobError("The render machine refused this server's requests as signed more than two minutes before they arrived: the two machines' clocks disagree. Nothing was rendered. Ask the server's operator to check both machines' clocks.");
        }
        if (heard.status === 401 && answerOf(heard.body).code === "unauthorized") {
          log(`render machine at ${where} refused this server's signature: the two secrets differ`);
          throw new RenderJobError("The render machine refused this server's requests: the two machines don't share the same secret. Nothing was rendered. Ask the server's operator to set MUTINYBIM_WEB_RENDER_SECRET here and MUTINYBIM_RENDER_SECRET there to the same value.");
        }
        lastReason = `it answered HTTP ${heard.status} without the render machine's signature`;
      } else {
        lastReason = heard.reason;
      }
      if (Date.now() - startedAt >= Math.min(wakeMs, limitMs)) {
        if (options.fallback === "local") {
          log(`render machine at ${where} unreachable (${lastReason}); rendering on this machine (MUTINYBIM_WEB_RENDER_FALLBACK=local)`);
          return (options.local ?? renderPresentation)(model, request, { ...opts, deadlineAt });
        }
        log(`render machine at ${where} unreachable (${lastReason}); render refused`);
        throw new RenderJobError(unreachableWords(lastReason));
      }
      attempt += 1;
      await sleep(Math.min(2_000, 200 * attempt, Math.max(0, left())), signal);
    }

    // Read its progress until it ends.
    let seen = -1;
    let lastHeard = Date.now();
    let heard: Heard = first!;
    for (;;) {
      if (heard.kind === "answer") {
        lastHeard = Date.now();
        if (heard.status === 200 && heard.type.startsWith(RESULT_TYPE)) {
          const artifact = decodeResult(heard.body);
          stopRemote();
          if (!artifact) throw new RenderJobError("The render machine's file couldn't be read. Nothing was saved. Render again.");
          opts.onProgress?.(1);
          return artifact;
        }
        const state = answerOf(heard.body);
        if (state.status === "failed") throw new RenderJobError(state.message ?? "The render failed. Nothing was saved.");
        if (heard.status >= 400) throw new RenderJobError(state.message ?? `The render machine stopped the render (HTTP ${heard.status}). Nothing was saved.`);
        if (state.progress !== undefined) {
          const permille = Math.floor(Math.max(0, Math.min(1, state.progress)) * 1000);
          if (permille > seen) {
            seen = permille;
            opts.onProgress?.(permille / 1000);
          }
        }
      } else if (Date.now() - lastHeard > lostMs) {
        stopRemote();
        const reason = heard.kind === "unreachable" ? heard.reason : `it answered HTTP ${heard.status} without the render machine's signature`;
        log(`lost the render machine at ${where} mid-render (${reason})`);
        throw new RenderJobError(`The render machine (${where}) stopped answering while it rendered: ${reason}. Nothing was saved. Render again in a minute.`);
      } else {
        await sleep(Math.min(500, Math.max(0, left())), signal);
      }
      if (signal?.aborted) {
        stopRemote();
        throw stoppedWords();
      }
      if (left() <= 0) {
        stopRemote();
        throw new RenderJobError(ranPastWords(limitMs, flythrough));
      }
      const wait = Math.max(0, Math.min(pollWaitMs, left() - 500));
      const askedAt = Date.now();
      heard = await call("GET", `${path}?wait=${wait}&seen=${seen}`, null, Math.min(wait + 10_000, Math.max(1, left())), left(), signal);
      // A read that came straight back with nothing new (its wait ran out): pause before the next.
      if (heard.kind === "answer" && heard.type.startsWith("application/json") && Date.now() - askedAt < 100) await sleep(100, signal);
    }
  };
}
