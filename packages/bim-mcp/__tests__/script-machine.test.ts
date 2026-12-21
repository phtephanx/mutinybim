/**
 * @jest-environment node
 *
 * A script machine: the hosted app's sealed script runs happen in the box on
 * a machine of their own, so a heavy script (a clash check across a large
 * model) never drains the shared processors the editor needs. The app sends
 * one script and the slice it cut; the machine runs it in its box and the
 * answer comes back exactly as the app's own box would have given it, read
 * again with the same checks.
 *
 * Only the script, its values and the slice reach the box: never limits or
 * flags from the wire. Only a request signed with the shared secret (or the
 * previous one, while a new one rolls in) is taken, and only an answer
 * signed back is believed. A machine that can't be reached, a full machine,
 * a body too large, another build and a clock far off are refused in words.
 */
import { createHash, createHmac, randomUUID } from "node:crypto";
import { createServer as createHttpServer } from "node:http";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { DEFAULT_SETTINGS } from "@permitzip/bim-kernel";
import { KIT_ENTRIES, SLICE_FORMAT, type DiscoveryRequest, type ModelSlice, type ScriptRunRequest, type ScriptRunResult } from "@permitzip/bim-script";
import { MIN_MACHINE_SECRET_CHARS } from "../src/machine/signing";
import { SCRIPT_MACHINE_LIMITS, scriptMachineOptionsFromEnv, scriptMachineRunner, startScriptMachine, type ScriptMachineBox, type ScriptMachineRequest, type StartedScriptMachine } from "../src/machine/scripts";
import { withSuiteRunner } from "../testing/local-runner";

const REPO_ROOT = resolve(__dirname, "../../..");
const runner = withSuiteRunner(REPO_ROOT);

/** Test-only shared secrets: long enough, and plainly not real. */
const SECRET = "script-machine-test-secret-".padEnd(48, "0");
const PREVIOUS = "script-machine-previous-secret-".padEnd(48, "2");
const OTHER_SECRET = "script-machine-other-secret-".padEnd(48, "1");

const EMPTY: ModelSlice = { format: SLICE_FORMAT, version: 1, modelId: "none", revision: 0, reads: {}, selection: [], elements: {}, connections: [], settings: DEFAULT_SETTINGS, features: [], addOns: [] };
const PART = KIT_ENTRIES.find((e) => e.name === "PartBuilder.connector")?.example ?? "";
const THROWS = `import { defineScript } from "@permitzip/bim-script";
export default defineScript({ kind: "layout", reads: {}, parameters: {}, run() { throw new Error("no wall named W-9 on this level"); } });`;

/** A script's output that edits nothing, in the kit's shape. */
const NOTHING = { kind: "edits", label: "Nothing", batches: [], steps: 0 };

/** The local runner as the machine's box (CI has no bubblewrap): the very runner the box starts. */
const LOCAL_BOX: ScriptMachineBox = { run: (request) => ("discover" in request ? runner.discover(request) : runner.run(request)) };

const without = (result: ScriptRunResult) => {
  const { ms: _ms, ...rest } = result;
  return rest;
};

/** A port nothing listens on. */
async function closedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const { port } = server.address() as { port: number };
  await new Promise<void>((r) => server.close(() => r()));
  return port;
}

const machines: StartedScriptMachine[] = [];
afterEach(async () => {
  await Promise.all(machines.splice(0).map((m) => m.close()));
});

async function machine(options: Partial<Parameters<typeof startScriptMachine>[0]> = {}): Promise<StartedScriptMachine> {
  const started = await startScriptMachine({ secret: SECRET, host: "127.0.0.1", port: 0, box: LOCAL_BOX, ...options });
  machines.push(started);
  return started;
}

/** A request signed by hand, as the wire carries it: the protocol's own text, HMAC-SHA-384. */
async function signedPut(url: string, id: string, payload: unknown, secret = SECRET, time = Date.now()): Promise<{ status: number; body: Record<string, unknown> }> {
  const body = gzipSync(Buffer.from(JSON.stringify(payload)));
  const bodyHash = createHash("sha384").update(body).digest("base64url");
  const path = `/v1/runs/${id}`;
  const signature = createHmac("sha384", secret).update(`mutinybim-script/1 request\nPUT\n${path}\n${time}\n${bodyHash}`).digest("base64url");
  const res = await fetch(`${url}${path}`, { method: "PUT", headers: { "x-mutinybim-script-time": String(time), "x-mutinybim-script-body": bodyHash, "x-mutinybim-script-signature": signature }, body });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

describe("a script on the script machine", () => {
  it("answers exactly as the box on this machine: a part, a script's own error and a catalog lookup", async () => {
    const started = await machine();
    const client = scriptMachineRunner({ url: started.url, secret: SECRET });
    const part: ScriptRunRequest = { source: PART, scriptHash: "sha256:machine-part", values: {}, slice: EMPTY };
    const failing: ScriptRunRequest = { source: THROWS, scriptHash: "sha256:machine-throws", values: {}, slice: EMPTY };
    const lookup: DiscoveryRequest = { discover: 'kit => kit.list("building.wall").names.slice(0, 3)', offset: 0, addOns: [] };

    const there = await client.run(part);
    expect(there).toMatchObject({ ok: true, output: { kind: "part_types" } });
    expect(without(there)).toEqual(without(await runner.run(part)));

    const thrown = await client.run(failing);
    expect(thrown).toMatchObject({ ok: false, code: "script_error", message: expect.stringContaining("no wall named W-9 on this level") });
    expect(without(thrown)).toEqual(without(await runner.run(failing)));

    const found = await client.run(lookup);
    expect(found.ok).toBe(true);
    expect(without(found)).toEqual(without(await runner.discover(lookup)));
  }, 120_000);

  it("passes a stopped run's cap and words through unchanged", async () => {
    const capped: ScriptRunResult = { ok: false, code: "cap_time", message: "the script ran past 30 s", ms: 30_012 };
    const started = await machine({ box: { run: async () => capped } });
    expect(await scriptMachineRunner({ url: started.url, secret: SECRET }).run({ source: PART, scriptHash: "sha256:cap", values: {}, slice: EMPTY })).toEqual(capped);
  });

  it("hands the box only the script, its values and the slice: no limits or flags from the wire", async () => {
    const seen: ScriptMachineRequest[] = [];
    const started = await machine({ box: { run: async (request) => (seen.push(request), { ok: true, output: NOTHING, bytes: 2, ms: 1 }) } });
    const id = randomUUID().replace(/-/g, "");
    const put = await signedPut(started.url, id, {
      protocol: 1,
      limits: { wallMs: 600_000, memoryMb: 16_384 },
      run: { source: PART, scriptHash: "sha256:only", values: { width: 2 }, slice: EMPTY, limits: { wallMs: 600_000 }, failOnSelfClash: false, modelStore: "/data" },
    });
    expect(put.status).toBe(202);
    await new Promise((r) => setTimeout(r, 50));
    expect(seen).toEqual([{ source: PART, scriptHash: "sha256:only", values: { width: 2 }, slice: EMPTY }]);
    // The same id sent again (a retried send) reads the run rather than running it twice.
    expect((await signedPut(started.url, id, { protocol: 1, run: { source: PART, scriptHash: "sha256:only", values: {}, slice: EMPTY } })).status).toBe(200);
    expect(seen).toHaveLength(1);
  });

  it("re-reads the machine's answer with the kit's own checks: output that isn't a script's is refused", async () => {
    const started = await machine({ box: { run: async () => ({ ok: true, output: { kind: "edits", batches: "everything" }, bytes: 9, ms: 1 }) as unknown as ScriptRunResult } });
    const result = await scriptMachineRunner({ url: started.url, secret: SECRET }).run({ source: PART, scriptHash: "sha256:junk", values: {}, slice: EMPTY });
    expect(result).toMatchObject({ ok: false, code: "script_error" });
  });

  it("takes only requests signed with its secret, or the previous one while a new one rolls in", async () => {
    const started = await machine({ previousSecret: PREVIOUS });
    const request: ScriptRunRequest = { source: PART, scriptHash: "sha256:keys", values: {}, slice: EMPTY };
    expect(await scriptMachineRunner({ url: started.url, secret: PREVIOUS }).run(request)).toMatchObject({ ok: true });
    const lines: string[] = [];
    expect(await scriptMachineRunner({ url: started.url, secret: OTHER_SECRET, log: (l) => lines.push(l) }).run(request)).toMatchObject({
      ok: false,
      code: "runner_error",
      message: "The script machine refused this server's requests: the two machines don't share the same secret. Nothing was run. Ask the server's operator to set MUTINYBIM_WEB_SCRIPT_SECRET here and MUTINYBIM_SCRIPT_SECRET there to the same value.",
    });
    expect(lines.join("\n")).not.toContain(OTHER_SECRET);
    expect(() => scriptMachineRunner({ url: started.url, secret: "short" })).toThrow(`use at least ${MIN_MACHINE_SECRET_CHARS} random ones`);
  }, 60_000);

  it("refuses a request signed long ago, or for another build, in words", async () => {
    const later = await machine({ now: () => Date.now() + 10 * 60_000 });
    expect(await scriptMachineRunner({ url: later.url, secret: SECRET }).run({ source: PART, scriptHash: "sha256:clock", values: {}, slice: EMPTY }))
      .toMatchObject({ ok: false, message: expect.stringContaining("the two machines' clocks disagree") });
    const built = await machine({ build: "aaaaaaaaaaaa1111" });
    expect(await scriptMachineRunner({ url: built.url, secret: SECRET, build: "bbbbbbbbbbbb2222" }).run({ source: PART, scriptHash: "sha256:build", values: {}, slice: EMPTY }))
      .toMatchObject({ ok: false, message: "The script machine runs build aaaaaaaaaaaa and the app build bbbbbbbbbbbb. Deploy both from the same commit. Nothing was run." });
  });

  it("refuses a slice too large in words", async () => {
    const started = await machine({ maxInflatedBytes: 1024 });
    const big: ModelSlice = { ...EMPTY, elements: Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`e${i}`, { id: `e${i}`, kind: "note" }])) as unknown as ModelSlice["elements"] };
    expect(await scriptMachineRunner({ url: started.url, secret: SECRET }).run({ source: PART, scriptHash: "sha256:big", values: {}, slice: big }))
      .toMatchObject({ ok: false, code: "runner_error", message: expect.stringContaining("The model slice is too large to send to the script machine") });
  });

  it("refuses a run past a full machine, and one that waits too long for a turn, as busy", async () => {
    const held = Promise.withResolvers<void>();
    const running = Promise.withResolvers<void>();
    const queued = Promise.withResolvers<void>();
    const started = await machine({
      maxRunning: 1, maxQueued: 1, maxQueueWaitMs: 300,
      box: { run: async () => {
        running.resolve();
        await held.promise;
        return { ok: true, output: NOTHING, bytes: 2, ms: 1 };
      } },
      log: () => {
        const state = started.service.stats();
        if (state.running === 1 && state.queued === 1) queued.resolve();
      },
    });
    const client = scriptMachineRunner({ url: started.url, secret: SECRET });
    const request = (n: number): ScriptRunRequest => ({ source: PART, scriptHash: `sha256:busy-${n}`, values: {}, slice: EMPTY });
    const first = client.run(request(1));
    await running.promise;
    // Keep the HTTP requests real, but don't let scheduling consume the queue
    // deadline before the third request reaches the full machine.
    jest.useFakeTimers({ doNotFake: ["Date", "nextTick", "queueMicrotask", "setImmediate", "clearImmediate"] });
    try {
      const second = client.run(request(2));
      await queued.promise;
      expect(await client.run(request(3))).toMatchObject({ ok: false, message: "The script machine is busy: 1 script running and 1 waiting, as many as it takes. Run the script again in a minute. Nothing was run." });
      jest.advanceTimersByTime(299);
      expect(started.service.stats()).toMatchObject({ running: 1, queued: 1 });
      jest.advanceTimersByTime(1);
      expect(await second).toMatchObject({ ok: false, message: "The script machine is busy: 1 script running and 0 waiting, as many as it takes. Run the script again in a minute. Nothing was run." });
    } finally {
      jest.useRealTimers();
      held.resolve();
    }
    expect(await first).toMatchObject({ ok: true });
  }, 30_000);

  it("refuses in words when the machine can't be reached, and runs here only when the operator chose that", async () => {
    const port = await closedPort();
    const lines: string[] = [];
    const request: ScriptRunRequest = { source: PART, scriptHash: "sha256:down", values: {}, slice: EMPTY };
    expect(await scriptMachineRunner({ url: `http://127.0.0.1:${port}`, secret: SECRET, wakeMs: 300, log: (l) => lines.push(l) }).run(request)).toMatchObject({
      ok: false,
      code: "runner_error",
      message: `The script machine (127.0.0.1:${port}) can't be reached: ECONNREFUSED. The script didn't run. This server runs scripts there and not on its own processors, so the editor stays quick. Run it again in a minute; if it keeps failing, ask the server's operator to check the script machine.`,
    });
    expect(lines).toEqual([`script machine at 127.0.0.1:${port} unreachable (ECONNREFUSED); script refused`]);

    const here: ScriptMachineRequest[] = [];
    const local: ScriptMachineBox = { run: async (r) => (here.push(r), { ok: true, output: NOTHING, bytes: 2, ms: 1 }) };
    lines.length = 0;
    expect(await scriptMachineRunner({ url: `http://127.0.0.1:${port}`, secret: SECRET, wakeMs: 300, fallback: "local", local, log: (l) => lines.push(l) }).run(request)).toMatchObject({ ok: true });
    expect(here).toEqual([request]);
    expect(lines).toEqual([`script machine at 127.0.0.1:${port} unreachable (ECONNREFUSED); running on this machine (MUTINYBIM_WEB_SCRIPT_FALLBACK=local)`]);
  }, 30_000);

  it("keeps handing the run over while a stopped machine starts, and runs it once", async () => {
    const port = await closedPort();
    let runs = 0;
    const box: ScriptMachineBox = { run: async () => (runs++, { ok: true, output: NOTHING, bytes: 2, ms: 1 }) };
    const late = new Promise<StartedScriptMachine>((r) => setTimeout(() => void machine({ port, box }).then(r), 700));
    const result = await scriptMachineRunner({ url: `http://127.0.0.1:${port}`, secret: SECRET, wakeMs: 10_000 }).run({ source: PART, scriptHash: "sha256:wake", values: {}, slice: EMPTY });
    await late;
    expect(result).toMatchObject({ ok: true, output: NOTHING });
    expect(runs).toBe(1);
  }, 30_000);

  it("never believes an answer the machine didn't sign", async () => {
    // Something else at the machine's address answers "done" with output of its own.
    const imposter = createHttpServer((req, res) => {
      req.resume();
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ status: "done", result: { ok: true, output: NOTHING, bytes: 2, ms: 1 } }));
    });
    await new Promise<void>((r) => imposter.listen(0, "127.0.0.1", () => r()));
    const { port } = imposter.address() as { port: number };
    try {
      expect(await scriptMachineRunner({ url: `http://127.0.0.1:${port}`, secret: SECRET, wakeMs: 300 }).run({ source: PART, scriptHash: "sha256:imposter", values: {}, slice: EMPTY }))
        .toMatchObject({ ok: false, code: "runner_error", message: expect.stringContaining("it answered HTTP 200 without the script machine's signature") });
    } finally {
      await new Promise<void>((r) => imposter.close(() => r()));
    }
  });

  it("refuses an unsigned request and has nothing to say to a stranger", async () => {
    const started = await machine();
    const res = await fetch(`${started.url}/v1/runs/${"a".repeat(32)}`, { method: "PUT", body: "{}" });
    expect([res.status, ((await res.json()) as { code: string }).code]).toEqual([401, "unauthorized"]);
    expect(started.service.stats()).toEqual({ running: 0, queued: 0, kept: 0 });
    expect((await fetch(`${started.url}/healthz`)).status).toBe(200);
  });

  it("reads its settings from the environment", () => {
    expect(() => scriptMachineOptionsFromEnv({})).toThrow("[mutinybim-scripts] MUTINYBIM_SCRIPT_SECRET is not set.");
    expect(() => scriptMachineOptionsFromEnv({ MUTINYBIM_SCRIPT_SECRET: "short" })).toThrow(/at least 32 random ones/);
    expect(() => scriptMachineOptionsFromEnv({ MUTINYBIM_SCRIPT_SECRET: SECRET, MUTINYBIM_SCRIPT_SECRET_PREVIOUS: "short" })).toThrow(/MUTINYBIM_SCRIPT_SECRET_PREVIOUS/);
    expect(() => scriptMachineOptionsFromEnv({ MUTINYBIM_SCRIPT_SECRET: SECRET, MUTINYBIM_SCRIPT_RUNS: "0" })).toThrow('MUTINYBIM_SCRIPT_RUNS="0" is not a whole number of at least 1.');
    expect(scriptMachineOptionsFromEnv({ MUTINYBIM_SCRIPT_SECRET: SECRET })).toEqual({ secret: SECRET, host: "127.0.0.1", port: 3300 });
    expect(scriptMachineOptionsFromEnv({ MUTINYBIM_SCRIPT_SECRET: SECRET, MUTINYBIM_SCRIPT_SECRET_PREVIOUS: PREVIOUS, MUTINYBIM_SCRIPT_HOST: "0.0.0.0", MUTINYBIM_SCRIPT_PORT: "3301", MUTINYBIM_SCRIPT_RUNS: "3", MUTINYBIM_SCRIPT_QUEUE: "1", MUTINYBIM_SCRIPT_RUNNER: "/opt/runner", MUTINYBIM_BUILD: "abc123" }))
      .toEqual({ secret: SECRET, previousSecret: PREVIOUS, host: "0.0.0.0", port: 3301, maxRunning: 3, maxQueued: 1, runnerDir: "/opt/runner", build: "abc123" });
  });

  it("keeps the box's limits: the queue wait and the run's own caps bound how long the app waits", () => {
    expect(SCRIPT_MACHINE_LIMITS.maxQueueWaitMs).toBe(30_000);
    expect(SCRIPT_MACHINE_LIMITS.maxRunMs).toBe(50_000);
  });
});
