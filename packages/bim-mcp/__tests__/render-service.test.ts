/**
 * @jest-environment node
 *
 * A render machine: presentation renders run on a computer of their own,
 * so a large render never takes the processor time the editor and other
 * people's scripts need. The app sends the saved revision and the request;
 * the render machine runs the same render job and the file comes back byte
 * for byte as a render on the app's own machine would make it, with its
 * timings, its progress and its refusals in the same words.
 *
 * Only a request signed with the shared secret is taken. A request too large,
 * one past a full queue, and one to a machine that can't be reached are
 * refused in words. The render limit (180 s) holds from the moment the app
 * asks, however long the machine takes to wake. A retried send renders once.
 * With no render machine set, nothing changes.
 */
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { partGeometryReady, setPartMeshProvider, type CameraPath, type ModelState } from "@permitzip/bim-kernel";
import { KIT_EXAMPLE_SOURCES, type ScriptExportRequest } from "@permitzip/bim-script";
import { LOCAL_SCHEMAS, createBimToolServer, type BimToolHost } from "../src";
import { parseArgs, type CliOptions } from "../src/cli";
import { runExample } from "../src/examples";
import { createLocalHost, startInMemoryModelServer } from "../src/local";
import { RenderJobError, renderPresentation, type PresentationRenderOptions, type PresentationRenderer } from "../src/render/job";
import { RENDER_SERVICE_LIMITS, renderServiceOptionsFromEnv, renderServiceRenderer, startRenderService, type StartedRenderService } from "../src/render/service";
import { exportScriptRequests } from "../src/scripts/export-files";
import { withSuiteRunner } from "../testing/local-runner";
import { modeledPartModel } from "../testing/modeled-part";
import { readZip } from "../testing/render-files";

const REPO_ROOT = resolve(__dirname, "../../..");
const runner = withSuiteRunner(REPO_ROOT);

/** Test-only shared secrets: long enough, and plainly not real. */
const SECRET = "render-machine-test-secret-".padEnd(48, "0");
const OTHER_SECRET = "render-machine-other-secret-".padEnd(48, "1");

let model: ModelState;
let viewId: string;

beforeAll(async () => {
  // The worked example's pavilion, saved, as the render job tests use it.
  const run = await runExample(KIT_EXAMPLE_SOURCES["presentation-render"] ?? "", { repoRoot: REPO_ROOT, modelId: "render-service", runner });
  model = run.model;
  const view = Object.values(model.elements).find((e) => e.kind === "view" && (e as { name?: string }).name === "Pavilion entry");
  if (!view) throw new Error("the example saved no Pavilion entry view");
  viewId = view.id;
}, 120_000);

const still = (render: Partial<Extract<ScriptExportRequest["render"], { kind: "still" }>> = {}): ScriptExportRequest => ({
  target: "still",
  scope: { kind: "view", viewId },
  label: "Entry",
  fileName: "entry.png",
  render: { kind: "still", width: 96, height: 54, samples: 4, bounces: 1, ...render },
});

const PATH: CameraPath = {
  id: "approach",
  name: "Approach",
  fps: 30,
  loop: false,
  keyframes: [
    { timeSec: 0, eyeMm: { x: -18000, y: -21000, z: 7000 }, targetMm: { x: 6000, y: 3600, z: 1800 }, fovDeg: 45 },
    { timeSec: 1, eyeMm: { x: -6700, y: -10400, z: 1800 }, targetMm: { x: 6000, y: 2400, z: 2100 }, fovDeg: 45 },
  ],
};

const same = (a: Uint8Array, b: Uint8Array) => Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;

/** A port nothing listens on. */
async function closedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const { port } = server.address() as { port: number };
  await new Promise<void>((r) => server.close(() => r()));
  return port;
}

/** A render that waits until released (or stopped), as a long trace would. */
function heldRender() {
  const calls: PresentationRenderOptions[] = [];
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const render: PresentationRenderer = async (m, r, o = {}) => {
    calls.push(o);
    o.onProgress?.(0);
    o.onProgress?.(0.25);
    await new Promise<void>((done, fail) => {
      void gate.then(done);
      o.signal?.addEventListener("abort", () => fail(o.signal!.reason), { once: true });
    });
    return renderPresentation(m, r, { ...o, threads: 1 });
  };
  return { calls, render, release: () => release() };
}

describe("a render machine", () => {
  let started: StartedRenderService;
  let renders = 0;
  const lines: string[] = [];

  beforeAll(async () => {
    started = await startRenderService({
      secret: SECRET,
      host: "127.0.0.1",
      port: 0,
      threads: 2,
      log: (line) => lines.push(line),
      render: (m, r, o) => {
        renders += 1;
        return renderPresentation(m, r, o);
      },
    });
  });
  afterAll(() => started.close());

  it("makes the same PNG, byte for byte, as a render job on this machine, with its timings and its progress", async () => {
    const machine = renderServiceRenderer({ url: started.url, secret: SECRET });
    const progress: number[] = [];
    const before = renders;
    const remote = await machine(model, still(), { onProgress: (f) => progress.push(f) });
    const local = await renderPresentation(model, still(), { threads: 2 });
    expect(renders - before).toBe(1);
    expect(remote.mime).toBe("image/png");
    expect(same(remote.bytes, local.bytes)).toBe(true);
    expect(remote.summary).toBe(local.summary);
    expect(remote.warnings).toEqual(local.warnings);
    expect(remote.counts).toEqual(local.counts);
    const r = (remote.metadata as { render: Record<string, unknown> }).render;
    const l = (local.metadata as { render: Record<string, unknown> }).render;
    const { build_ms: _b, trace_ms: _t, trace_cpu_ms: _c, ...rest } = r;
    const { build_ms: _lb, trace_ms: _lt, trace_cpu_ms: _lc, ...localRest } = l;
    expect(rest).toEqual(localRest);
    expect(r).toMatchObject({ threads: 2, glowing_triangles: l.glowing_triangles, build_ms: expect.any(Number), trace_ms: expect.any(Number) });
    if (l.trace_cpu_ms !== undefined) expect(r.trace_cpu_ms).toEqual(expect.any(Number));
    // Pending from the start (0), rising, and done (1).
    expect(progress[0]).toBe(0);
    expect(progress[progress.length - 1]).toBe(1);
    expect(progress.every((p, i) => i === 0 || p >= progress[i - 1]!)).toBe(true);
  }, 60_000);

  it("writes the same export file through the app's export path, hashed and described as a local render is", async () => {
    const [remote] = await exportScriptRequests(model, [still()], { renderer: renderServiceRenderer({ url: started.url, secret: SECRET }) });
    const [local] = await exportScriptRequests(model, [still()], { render: { threads: 1 } });
    expect(remote).toMatchObject({ target: "still", fileName: "entry.png", mime: "image/png", sha256: local!.sha256, sizeBytes: local!.sizeBytes, revision: model.revision });
  }, 60_000);

  it("renders a flythrough's ZIP byte for byte, frames and flythrough.json", async () => {
    const fly: ScriptExportRequest = { target: "flythrough", scope: { kind: "view", viewId }, label: "Approach", render: { kind: "flythrough", path: PATH, fps: 2, width: 48, height: 32, samples: 2, bounces: 1 } };
    const remote = await renderServiceRenderer({ url: started.url, secret: SECRET })(model, fly);
    const local = await renderPresentation(model, fly, { threads: 1 });
    expect(remote.mime).toBe("application/zip");
    expect(same(remote.bytes, local.bytes)).toBe(true);
    expect([...readZip(remote.bytes).keys()]).toEqual(expect.arrayContaining(["frame-0001.png", "frame-0003.png", "flythrough.json"]));
  }, 60_000);

  it("keeps the render job's pins: one thread and three give the same PNG there as here", async () => {
    const three = await startRenderService({ secret: SECRET, host: "127.0.0.1", port: 0, threads: 3 });
    const one = await startRenderService({ secret: SECRET, host: "127.0.0.1", port: 0, threads: 1 });
    try {
      const a = await renderServiceRenderer({ url: three.url, secret: SECRET })(model, still({ samples: 6 }));
      const b = await renderServiceRenderer({ url: one.url, secret: SECRET })(model, still({ samples: 6 }));
      const here = await renderPresentation(model, still({ samples: 6 }), { threads: 1 });
      expect((a.metadata as { render: { threads: number } }).render.threads).toBe(3);
      expect(same(a.bytes, b.bytes)).toBe(true);
      expect(same(a.bytes, here.bytes)).toBe(true);
    } finally {
      await three.close();
      await one.close();
    }
  }, 60_000);

  it("refuses in the render job's own words, from the machine", async () => {
    await expect(renderServiceRenderer({ url: started.url, secret: SECRET })(model, { ...still(), scope: { kind: "view", viewId: "no-such-view" } }))
      .rejects.toThrow(new RenderJobError(`"no-such-view" isn't a saved 3D view in revision ${model.revision}. Save the view, then render again. Nothing was rendered.`));
  }, 60_000);

  it("never logs the model: a job is its id's start, sizes and times", () => {
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line).not.toContain(model.modelId);
      expect(line).not.toContain(viewId);
      expect(line).not.toContain("Pavilion");
      expect(line).not.toContain(SECRET);
    }
  });
});

describe("modeled parts on the render machine", () => {
  afterAll(() => setPartMeshProvider(null));

  it("are traced from their solids by its own render job, though no model was ever opened there", async () => {
    // The machine as it starts: no engine loaded, and the default render job (no test renderer).
    setPartMeshProvider(null);
    const started = await startRenderService({ secret: SECRET, host: "127.0.0.1", port: 0, threads: 1 });
    try {
      const request: ScriptExportRequest = { target: "still", scope: { kind: "model" }, label: "Tank", render: { kind: "still", width: 48, height: 32, samples: 1, bounces: 1 } };
      const remote = await renderServiceRenderer({ url: started.url, secret: SECRET })(modeledPartModel(), request);
      expect(partGeometryReady()).toBe(true);
      expect(remote.warnings.join("\n")).not.toMatch(/solid geometry engine/);
      expect(remote.counts.triangles).toBeGreaterThan(12);
    } finally {
      await started.close();
    }
  }, 60_000);
});

describe("who may ask the render machine", () => {
  let started: StartedRenderService;
  let renders = 0;
  beforeAll(async () => {
    started = await startRenderService({ secret: SECRET, host: "127.0.0.1", port: 0, threads: 1, render: async (m, r, o) => {
      renders += 1;
      return renderPresentation(m, r, o);
    } });
  });
  afterAll(() => started.close());

  it("refuses an app with a different secret, in words that name what to set, and renders nothing", async () => {
    await expect(renderServiceRenderer({ url: started.url, secret: OTHER_SECRET })(model, still()))
      .rejects.toThrow(/don't share the same secret\. Nothing was rendered\. Ask the server's operator to set MUTINYBIM_WEB_RENDER_SECRET here and MUTINYBIM_RENDER_SECRET there/);
    expect(renders).toBe(0);
  });

  it("refuses an unsigned request, a stale one and one whose body isn't the one signed", async () => {
    const path = `${started.url}/v1/jobs/${"a".repeat(32)}`;
    const unsigned = await fetch(path, { method: "PUT", body: "{}" });
    expect(unsigned.status).toBe(401);
    expect(await unsigned.json()).toMatchObject({ code: "unauthorized" });
    // A signature from a client whose body the fetch then changes: the signed body hash no longer matches.
    const swapped = renderServiceRenderer({ url: started.url, secret: SECRET, wakeMs: 0, fetch: (input, init) => fetch(input, { ...init, ...(init?.method === "PUT" ? { body: new Uint8Array([1, 2, 3]) } : {}) }) });
    await expect(swapped(model, still())).rejects.toThrow("The request's body doesn't match its signature. Nothing was rendered.");
    // A signed request replayed long after: its time is outside two minutes.
    const old = renderServiceRenderer({ url: started.url, secret: SECRET, wakeMs: 0 });
    const realNow = Date.now;
    const spy = jest.spyOn(Date, "now").mockImplementation(() => realNow() - RENDER_SERVICE_LIMITS.maxClockSkewMs - 60_000);
    try {
      await expect(old(model, still())).rejects.toThrow("The render machine refused this server's requests as signed more than two minutes before they arrived: the two machines' clocks disagree. Nothing was rendered. Ask the server's operator to check both machines' clocks.");
    } finally {
      spy.mockRestore();
    }
    expect(renders).toBe(0);
  });

  it("refuses a request over its size, before rendering", async () => {
    const small = await startRenderService({ secret: SECRET, host: "127.0.0.1", port: 0, maxBodyBytes: 1024, render: async () => {
      throw new Error("must not render");
    } });
    try {
      await expect(renderServiceRenderer({ url: small.url, secret: SECRET })(model, still()))
        .rejects.toThrow(/^The model is too large to send to the render machine: it takes at most 1 KB packed and 256 MB of model data\. Nothing was rendered\.$/);
      const raw = await fetch(`${small.url}/v1/jobs/${"b".repeat(32)}`, { method: "PUT", headers: { "content-length": "2048" }, body: new Uint8Array(2048) });
      expect(raw.status).toBe(401);
    } finally {
      await small.close();
    }
  });

  it("refuses a render past a full queue in words, and takes it again once there is room", async () => {
    const held = heldRender();
    const busy = await startRenderService({ secret: SECRET, host: "127.0.0.1", port: 0, maxRunning: 1, maxQueued: 0, render: held.render });
    try {
      const machine = renderServiceRenderer({ url: busy.url, secret: SECRET });
      const first = machine(model, still());
      while (held.calls.length === 0) await new Promise((r) => setTimeout(r, 10));
      await expect(machine(model, still())).rejects.toThrow("The render machine is busy: 1 render running and 0 waiting, as many as it takes. Render again in a minute. Nothing was rendered.");
      held.release();
      expect((await first).mime).toBe("image/png");
      expect((await machine(model, still())).mime).toBe("image/png");
    } finally {
      await busy.close();
    }
  }, 60_000);
});

describe("the app's side of the render machine", () => {
  it("refuses in plain words when the render machine can't be reached, and renders nothing here", async () => {
    const port = await closedPort();
    const local = jest.fn(renderPresentation);
    const machine = renderServiceRenderer({ url: `http://127.0.0.1:${port}`, secret: SECRET, wakeMs: 300, local });
    await expect(machine(model, still())).rejects.toThrow(
      `The render machine (127.0.0.1:${port}) can't be reached: ECONNREFUSED. Nothing was rendered. This server sends its renders there and does not render them itself, so the editor and other people's scripts stay quick. Render again in a minute; if it keeps failing, ask the server's operator to check the render machine.`,
    );
    expect(local).not.toHaveBeenCalled();
  });

  it("renders here instead only when the operator chose MUTINYBIM_WEB_RENDER_FALLBACK=local", async () => {
    const port = await closedPort();
    const lines: string[] = [];
    const machine = renderServiceRenderer({ url: `http://127.0.0.1:${port}`, secret: SECRET, wakeMs: 300, fallback: "local", log: (l) => lines.push(l) });
    const here = await machine(model, still());
    expect(same(here.bytes, (await renderPresentation(model, still(), { threads: 1 })).bytes)).toBe(true);
    expect(lines).toEqual([`render machine at 127.0.0.1:${port} unreachable (ECONNREFUSED); rendering on this machine (MUTINYBIM_WEB_RENDER_FALLBACK=local)`]);
  }, 60_000);

  it("waits while a stopped render machine starts: a proxy's unsigned answers are retried, and the job runs once", async () => {
    let renders = 0;
    const started = await startRenderService({ secret: SECRET, host: "127.0.0.1", port: 0, threads: 1, render: (m, r, o) => {
      renders += 1;
      return renderPresentation(m, r, o);
    } });
    try {
      let puts = 0;
      // Fly's proxy answers 502 while the machine boots; then every send arrives twice (a retry after a lost answer).
      const waking: typeof fetch = async (input, init) => {
        if (init?.method === "PUT") {
          puts += 1;
          if (puts <= 2) return new Response("machine starting", { status: 502 });
          await fetch(input, init);
        }
        return fetch(input, init);
      };
      const progress: number[] = [];
      const file = await renderServiceRenderer({ url: started.url, secret: SECRET, fetch: waking })(model, still(), { onProgress: (f) => progress.push(f) });
      expect(file.mime).toBe("image/png");
      expect(puts).toBe(3);
      expect(renders).toBe(1);
      expect(progress[0]).toBe(0);
    } finally {
      await started.close();
    }
  }, 60_000);

  it("keeps the render limit from the moment it asks, stops the machine's job and says so in the job's words", async () => {
    const held = heldRender();
    const started = await startRenderService({ secret: SECRET, host: "127.0.0.1", port: 0, render: held.render });
    try {
      const asked = Date.now();
      await expect(renderServiceRenderer({ url: started.url, secret: SECRET })(model, still(), { timeoutMs: 400 }))
        .rejects.toThrow(new RenderJobError("The render ran past 0.4 s and was stopped. Nothing was saved. Lower samples, size or bounces, and render again."));
      expect(Date.now() - asked).toBeLessThan(3_000);
      expect(held.calls[0]!.timeoutMs).toBe(400);
      expect(held.calls[0]!.deadlineAt!).toBeLessThanOrEqual(asked + 400);
      // The machine was told to stop: its job's signal ended.
      for (let i = 0; i < 100 && !held.calls[0]!.signal!.aborted; i++) await new Promise((r) => setTimeout(r, 10));
      expect(held.calls[0]!.signal!.aborted).toBe(true);
      expect(started.service.stats().running).toBe(0);
    } finally {
      held.release();
      await started.close();
    }
  }, 30_000);

  it("never asks for more than 180 s, whatever the host passes", async () => {
    const held = heldRender();
    const started = await startRenderService({ secret: SECRET, host: "127.0.0.1", port: 0, render: held.render });
    try {
      const asked = Date.now();
      const pending = renderServiceRenderer({ url: started.url, secret: SECRET })(model, still(), { timeoutMs: 10 * 60_000 });
      while (held.calls.length === 0) await new Promise((r) => setTimeout(r, 10));
      expect(held.calls[0]!.timeoutMs).toBe(180_000);
      expect(held.calls[0]!.deadlineAt!).toBeLessThanOrEqual(asked + 180_000);
      held.release();
      expect((await pending).mime).toBe("image/png");
    } finally {
      await started.close();
    }
  }, 30_000);

  it("stops the machine's own trace at the time the app has left, in the job's words", async () => {
    const started = await startRenderService({ secret: SECRET, host: "127.0.0.1", port: 0, threads: 1 });
    try {
      await expect(renderServiceRenderer({ url: started.url, secret: SECRET })(model, still({ width: 1280, height: 720, samples: 64, bounces: 4 }), { timeoutMs: 1_500 }))
        .rejects.toThrow(/^The render ran past 1\.5 s and was stopped\. Nothing was saved\. Lower samples, size or bounces, and render again\./);
    } finally {
      await started.close();
    }
  }, 30_000);

  it("won't start without a secret long enough, and reads its settings from the environment", () => {
    expect(() => renderServiceRenderer({ url: "http://127.0.0.1:3200", secret: "short" })).toThrow(/at least 32/);
    expect(() => renderServiceOptionsFromEnv({})).toThrow("[mutinybim-render] MUTINYBIM_RENDER_SECRET is not set.");
    expect(() => renderServiceOptionsFromEnv({ MUTINYBIM_RENDER_SECRET: "short" })).toThrow(/at least 32 random ones/);
    expect(() => renderServiceOptionsFromEnv({ MUTINYBIM_RENDER_SECRET: SECRET, MUTINYBIM_RENDER_JOBS: "0" })).toThrow('MUTINYBIM_RENDER_JOBS="0" is not a whole number of at least 1.');
    expect(renderServiceOptionsFromEnv({ MUTINYBIM_RENDER_SECRET: SECRET })).toEqual({ secret: SECRET, host: "127.0.0.1", port: 3200 });
    expect(renderServiceOptionsFromEnv({ MUTINYBIM_RENDER_SECRET: SECRET, MUTINYBIM_RENDER_HOST: "0.0.0.0", MUTINYBIM_RENDER_PORT: "3201", MUTINYBIM_RENDER_JOBS: "2", MUTINYBIM_RENDER_QUEUE: "2", MUTINYBIM_RENDER_THREADS: "4", MUTINYBIM_BUILD: "abc123" }))
      .toEqual({ secret: SECRET, host: "0.0.0.0", port: 3201, maxRunning: 2, maxQueued: 2, threads: 4, build: "abc123" });
  });

  it("accepts requests signed with previousSecret during zero-downtime rotation and signs back with the matched secret", async () => {
    const OLD_SECRET = "o".repeat(64);
    const started = await startRenderService({ secret: SECRET, previousSecret: OLD_SECRET, host: "127.0.0.1", port: 0, threads: 1 });
    try {
      const withOld = await renderServiceRenderer({ url: started.url, secret: OLD_SECRET })(model, still());
      expect(withOld.mime).toBe("image/png");
      const withNew = await renderServiceRenderer({ url: started.url, secret: SECRET })(model, still());
      expect(withNew.mime).toBe("image/png");
      await expect(renderServiceRenderer({ url: started.url, secret: "x".repeat(64) })(model, still()))
        .rejects.toThrow(/don't share the same secret/);
    } finally {
      await started.close();
    }
  });

  it("reads optional MUTINYBIM_RENDER_SECRET_PREVIOUS and rejects one shorter than 32 characters", () => {
    const prev = "p".repeat(64);
    expect(renderServiceOptionsFromEnv({ MUTINYBIM_RENDER_SECRET: SECRET, MUTINYBIM_RENDER_SECRET_PREVIOUS: prev }).previousSecret).toBe(prev);
    expect(renderServiceOptionsFromEnv({ MUTINYBIM_RENDER_SECRET: SECRET, MUTINYBIM_RENDER_SECRET_PREVIOUS: "   " }).previousSecret).toBeUndefined();
    expect(() => renderServiceOptionsFromEnv({ MUTINYBIM_RENDER_SECRET: SECRET, MUTINYBIM_RENDER_SECRET_PREVIOUS: "short" }))
      .toThrow(/MUTINYBIM_RENDER_SECRET_PREVIOUS/);
  });

  it("refuses an app from a different build when both say theirs", async () => {
    const started = await startRenderService({ secret: SECRET, host: "127.0.0.1", port: 0, build: "1111111111111111" });
    try {
      await expect(renderServiceRenderer({ url: started.url, secret: SECRET, build: "2222222222222222" })(model, still()))
        .rejects.toThrow("The render machine runs build 111111111111 and the app build 222222222222. Deploy both from the same commit. Nothing was rendered.");
    } finally {
      await started.close();
    }
  });

  it("changes nothing when no render machine is set: the local host renders here", () => {
    expect((parseArgs([]) as CliOptions).renderUrl).toBeNull();
    expect((parseArgs(["--render-url", "http://127.0.0.1:3200"]) as CliOptions).renderUrl).toBe("http://127.0.0.1:3200");
  });
});

describe("bim_run_script on the render machine", () => {
  const RENDER = `import { defineScript, rendering, units } from "@permitzip/bim-script";
const { ft } = units;
export default defineScript({ kind: "layout", reads: {}, parameters: {}, run(ctx) {
  rendering.renderStill(ctx, { eye: [ft(-24), ft(-26), ft(14)], target: [ft(10), ft(6), ft(4)], fovDeg: 50, width: 320, height: 200, samples: 32, timeOfDay: 14, label: "Pavilion", fileName: "pavilion.png" });
  ctx.label("Render the pavilion");
} });`;

  it("answers pending with its progress while the machine renders, then reads the file back once", async () => {
    let renders = 0;
    const started = await startRenderService({ secret: SECRET, host: "127.0.0.1", port: 0, threads: 1, render: (m, r, o) => {
      renders += 1;
      return renderPresentation(m, r, o);
    } });
    const models = startInMemoryModelServer();
    await models.seed({ ...model, modelId: "render-machine-demo" });
    const exportsDir = mkdtempSync(join(tmpdir(), "render-machine-"));
    const base = createLocalHost({ server: models, repoRoot: REPO_ROOT, runner, exportsDir, renderer: renderServiceRenderer({ url: started.url, secret: SECRET }) });
    const host: BimToolHost = { ...base, applyAnswerMs: 150 };
    const server = createBimToolServer({ schemas: LOCAL_SCHEMAS, host });
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "render-machine-test", version: "1.0.0" });
    try {
      await Promise.all([server.connect(b), client.connect(a)]);
      const call = async () => {
        const read = await client.callTool({ name: "bim_run_script", arguments: { model_id: "render-machine-demo", script: { source: RENDER } } });
        return JSON.parse((read.content as { text: string }[])[0]!.text) as Record<string, unknown>;
      };
      const first = await call();
      expect(first).toMatchObject({ status: "pending", waiting_for: "rendering", model_id: "render-machine-demo" });
      expect(first.run_id).toMatch(/^run_[0-9a-f]{24}$/);
      expect(first.progress_percent).toEqual(expect.any(Number));
      let read = first;
      for (let i = 0; i < 200 && read.status === "pending"; i++) {
        await new Promise((r) => setTimeout(r, 50));
        read = await call();
        if (read.status === "pending") expect(read.run_id).toBe(first.run_id);
      }
      expect(read.run_id).toBe(first.run_id);
      const files = read.exported_files as { mime: string; metadata: { render: Record<string, unknown> } }[];
      expect(files).toHaveLength(1);
      expect(files[0]).toMatchObject({ mime: "image/png", metadata: { render: { width: 320, height: 200, trace_ms: expect.any(Number), build_ms: expect.any(Number) } } });
      expect(readdirSync(join(exportsDir, "render-machine-demo")).filter((f) => f.endsWith(".png"))).toHaveLength(1);
      expect(renders).toBe(1);
    } finally {
      await client.close();
      await models.close();
      await started.close();
      rmSync(exportsDir, { recursive: true, force: true });
    }
  }, 120_000);
});
