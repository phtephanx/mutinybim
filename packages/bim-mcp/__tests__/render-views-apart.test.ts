/**
 * @jest-environment node
 *
 * A server's sheet and view pictures are drawn in a process apart
 * (`src/render/views.ts`): the server answers other requests while a heavy
 * view draws, a picture past its time or memory is refused in words with the
 * finished ones still returned, a job nobody waits for stops, and every
 * picture is byte for byte the one drawn in the server's own process.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import { PassThrough } from "node:stream";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { executeCommand, type LinkedSurfaceSource, type ModelState } from "@permitzip/bim-kernel";
import { LOCAL_SCHEMAS, createBimToolServer, renderScriptRequests, ViewRenderers, VIEW_RENDER_LIMITS, type BimToolHost } from "@permitzip/bim-mcp";
import { createLocalHost, startInMemoryModelServer, starterModel } from "@permitzip/bim-mcp/local";
import type { ScriptRenderRequest } from "@permitzip/bim-script";
import { loadSolidEngine } from "../src/render/solid-engine";
import { startRenderProcess } from "../src/render/thread";
import { viewStderr } from "../src/render/view-stderr";

const REPO_ROOT = resolve(__dirname, "../../..");
const view = (targetId: string, label = targetId): ScriptRenderRequest => ({ kind: "view", targetId, label, maxPx: 700 });
const sheet = (targetId: string): ScriptRenderRequest => ({ kind: "sheet", targetId, label: targetId, maxPx: 700 });
const until = async (ready: () => boolean) => {
  while (!ready()) await new Promise((next) => setTimeout(next, 10));
};

describe("renderer diagnostics", () => {
  it("streams long lines before EOF and preserves a final unterminated diagnostic", async () => {
    const stream = new PassThrough();
    const written = jest.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      const report = viewStderr(stream, 120);
      const long = "a".repeat(8192);
      stream.write(long);
      expect(written).toHaveBeenCalledWith(long);
      // The beginning of a new chunk is not necessarily the beginning of a line.
      stream.end("FATAL ERROR: Reached heap limit\nlast warning");
      await new Promise<void>((done) => stream.once("close", done));
      expect(written.mock.calls.map(([text]) => String(text)).join("")).toBe(long + "FATAL ERROR: Reached heap limit\nlast warning");
      expect(report.exhausted).toBe(false);
    } finally {
      written.mockRestore();
    }
  });

  it("recognizes a fragmented heap failure even after a long stack and logs it once", async () => {
    const stream = new PassThrough();
    const logged = jest.spyOn(console, "error").mockImplementation(() => {});
    const written = jest.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      const report = viewStderr(stream, 120);
      stream.write("loading view\n<--- Last few");
      stream.write(" GCs --->\ncollection details\nFATAL ER");
      stream.write("ROR: Allocation failed - JavaScript heap out of mem");
      stream.end("ory\n" + "address\n".repeat(2000));
      await new Promise<void>((done) => stream.once("close", done));
      expect(report.exhausted).toBe(true);
      expect(written.mock.calls).toEqual([["loading view\n"]]);
      expect(logged).toHaveBeenCalledTimes(1);
    } finally {
      written.mockRestore();
      logged.mockRestore();
    }
  });
});

describe("limits, with a stand-in for the renderer", () => {
  const small = starterModel("limits");
  const pools: ViewRenderers[] = [];
  const children: ChildProcess[] = [];

  /** A renderer that answers the first picture and then does `then`, as code in its own process. */
  const pool = (then: string, limits: Partial<ConstructorParameters<typeof ViewRenderers>[0]> = {}) => {
    const made = new ViewRenderers({ timeoutMs: 15_000, ...limits }, () => {
      const child = spawn(process.execPath, ["-e", `
        const image = { kind: "view", targetId: "a", label: "a", width: 1, height: 1, png: Buffer.from("png") };
        process.on("message", (m) => { if (m.draw) process.send({ image, index: 0 }, () => { ${then} }); });
        process.on("disconnect", () => process.exit(0));
      `], { stdio: ["ignore", "ignore", "pipe", "ipc"], serialization: "advanced" });
      children.push(child);
      return child;
    });
    pools.push(made);
    return made;
  };
  const gone = (child: ChildProcess) => until(() => child.exitCode !== null || child.signalCode !== null);

  afterEach(() => {
    for (const p of pools.splice(0)) p.close();
    for (const c of children.splice(0)) c.kill("SIGKILL");
  });

  it("returns the finished pictures and names the rest when the time is up, and ends the renderer", async () => {
    const notes: string[] = [];
    const images = await pool("", { timeoutMs: 1500 }).render(small, [view("a"), view("b", "Whole site"), view("c", "Roof")], { onNote: (w) => notes.push(w) });
    expect(images.map((i) => i.label)).toEqual(["a"]);
    expect(Buffer.isBuffer(images[0]!.png)).toBe(true);
    expect(notes).toEqual(["The drawing ran past 1.5 s and was stopped. Draw less in one picture: a tighter 3D crop box, linkedModels: false, or fewer elements in the view. Not drawn: Whole site, Roof."]);
    await gone(children[0]!);
  });

  it("survives a renderer the system killed, and one that crashed, and starts a new one", async () => {
    const notes: string[] = [];
    const renderers = pool('process.kill(process.pid, "SIGKILL")');
    for (let i = 0; i < 2; i++) await renderers.render(small, [view("a"), view("b")], { onNote: (w) => notes.push(w) });
    expect(children).toHaveLength(2);
    expect(notes[0]).toContain("SIGKILL");
    expect(notes[0]).not.toContain("ran out of memory");
    expect(notes[1]).toContain("Not drawn: b.");
    const crash = await pool('process.kill(process.pid, "SIGSEGV")').render(small, [view("a"), view("b")], { onNote: (w) => notes.push(w) });
    expect(crash).toHaveLength(1);
    expect(notes[2]).toContain("stopped early (SIGSEGV)");
    expect(renderers.stats()).toEqual({ running: 0, waiting: 0, idle: 0 });
  });

  it("keeps a different fatal error intact instead of calling it a heap failure", async () => {
    const logged = jest.spyOn(console, "error").mockImplementation(() => {});
    const written = jest.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      const notes: string[] = [];
      const message = "FATAL ERROR: invalid renderer state";
      const crash = pool(`process.stderr.write(${JSON.stringify(message)}, () => process.exit(1))`);
      await crash.render(small, [view("a"), view("b")], { onNote: (w) => notes.push(w) });
      expect(notes[0]).toContain("stopped early (exit 1)");
      expect(written).toHaveBeenCalledWith(message);
      expect(logged).not.toHaveBeenCalled();
    } finally {
      written.mockRestore();
      logged.mockRestore();
    }
  });

  (process.platform === "linux" ? it : it.skip)("stops a renderer that takes too much memory outside JavaScript's own", async () => {
    // Buffers live outside the JavaScript heap, as the rasterizer's do: a heap limit alone never sees them.
    const grow = "const kept = []; setInterval(() => kept.push(Buffer.alloc(40e6, 1)), 20);";
    const notes: string[] = [];
    await pool(grow, { memoryMb: 300 }).render(small, [view("a"), view("b")], { onNote: (w) => notes.push(w) });
    expect(notes[0]).toContain("used more than 300 MB of memory and was stopped");
  });

  it("refuses in words when nothing was drawn", async () => {
    await expect(pool("", { timeoutMs: 1 }).render(small, [view("a")])).rejects.toThrow(/ran past 0 s and was stopped|busy/);
  });

  it("does not blame other scripts when an immediate grant resumes late", async () => {
    const asked = Date.now();
    const clock = jest.spyOn(Date, "now");
    try {
      clock.mockReturnValue(asked);
      const result = pool("", { timeoutMs: 1500 }).render(small, [view("a")]);
      clock.mockReturnValue(asked + 1600);
      await expect(result).rejects.toThrow("The drawing ran past 1.5 s and was stopped");
    } finally {
      clock.mockRestore();
    }
  });

  it("runs a few at once, keeps a few waiting, and refuses the rest", async () => {
    const renderers = pool("setTimeout(() => process.send({ done: true }), 400)", { maxRunning: 1, maxQueued: 1 });
    const first = renderers.render(small, [view("a")]);
    const second = renderers.render(small, [view("a")]);
    await until(() => renderers.stats().waiting === 1);
    await expect(renderers.render(small, [view("a")])).rejects.toThrow("The server is drawing 1 other scripts' pictures and 1 more are waiting, as many as it takes. Run the script again in a minute.");
    expect((await first).length + (await second).length).toBe(2);
    // The second went to the first's renderer, still loaded.
    expect(children).toHaveLength(1);
    expect(renderers.stats()).toEqual({ running: 0, waiting: 0, idle: 1 });
  });

  it("says so when the time went on waiting for other scripts' pictures", async () => {
    const renderers = pool("", { maxRunning: 1, timeoutMs: 1500 });
    // Real process startup can consume most of the budget under load. Control
    // the two arrival times and both deadlines independently of IPC delivery.
    jest.useFakeTimers();
    try {
      const draw = async () => {
        const notes: string[] = [];
        await renderers.render(small, [view("a"), view("b")], { onNote: (w) => notes.push(w) })
          .catch((err: Error) => notes.push(err.message));
        return notes;
      };
      const first = draw();
      await jest.advanceTimersByTimeAsync(400);
      const second = draw();
      expect(renderers.stats()).toMatchObject({ running: 1, waiting: 1 });
      await jest.advanceTimersByTimeAsync(1100);
      expect((await first)[0]).toContain("The drawing ran past 1.5 s");
      expect(renderers.stats()).toMatchObject({ running: 1, waiting: 0 });
      await jest.advanceTimersByTimeAsync(400);
      expect((await second)[0]).toContain("These pictures waited 1.1 s of their 1.5 s for other scripts and were stopped. Run the script again in a minute.");
      expect(renderers.stats()).toMatchObject({ running: 0, waiting: 0 });
    } finally {
      jest.useRealTimers();
    }
  });

  function withPlan() {
    const result = executeCommand(small, { type: "create_view", viewId: "a", name: "Plan", viewType: "floor_plan", props: { level: "level-1" } });
    if (!result.ok) throw new Error(result.error.message);
    return result.model;
  }

  it("admits linked plan loads only after taking a turn and stops them on cancellation", async () => {
    const model = withPlan();
    const renderers = pool("process.send({ done: true })", { maxRunning: 1, maxQueued: 0 });
    const controller = new AbortController();
    const load = jest.fn(async () => ({}));
    controller.abort();
    await expect(renderers.render(model, [view("a")], { loadBackgrounds: load, signal: controller.signal })).rejects.toThrow("nobody was waiting");
    expect(load).not.toHaveBeenCalled();

    const during = new AbortController();
    let loading: AbortSignal | undefined;
    const pending = renderers.render(model, [view("a")], {
      signal: during.signal,
      loadBackgrounds: async (_, signal) => {
        loading = signal;
        during.abort();
        return new Promise<never>(() => {});
      },
    });
    await expect(pending).rejects.toThrow("nobody was waiting");
    expect(loading?.aborted).toBe(true);
    expect(children).toHaveLength(0);
    expect(renderers.stats().running).toBe(0);
  });

  it("counts linked plan loading against the same queue and deadline as drawing", async () => {
    const model = withPlan();
    const renderers = pool("process.send({ done: true })", { maxRunning: 1, maxQueued: 0, timeoutMs: 150 });
    const load = jest.fn(async () => ({}));
    const pending = renderers.render(model, [view("a")], { loadBackgrounds: async () => new Promise<never>(() => {}) });
    await expect(renderers.render(model, [view("a")], { loadBackgrounds: load })).rejects.toThrow("other scripts");
    expect(load).not.toHaveBeenCalled();
    await expect(pending).rejects.toThrow("ran past");
    expect(renderers.stats().running).toBe(0);
    expect(children).toHaveLength(0);
  });

  it("stops at once when nobody waits any more, drawing or queued", async () => {
    const renderers = pool("", { maxRunning: 1 });
    const drawing = new AbortController();
    const queued = new AbortController();
    const first = renderers.render(small, [view("a"), view("b")], { signal: drawing.signal });
    const second = renderers.render(small, [view("a")], { signal: queued.signal });
    await until(() => renderers.stats().waiting === 1);
    queued.abort();
    await expect(second).rejects.toThrow("nobody was waiting");
    drawing.abort();
    await expect(first).rejects.toThrow("nobody was waiting");
    await gone(children[0]!);
    expect(renderers.stats()).toEqual({ running: 0, waiting: 0, idle: 0 });
  });

  it("passes the words on as render_note beside the script's own results", async () => {
    const models = await startInMemoryModelServer();
    const c = new Client({ name: "views-apart", version: "1.0.0" });
    try {
      await models.seed(starterModel("demo"));
      const renderers = pool("", { timeoutMs: 1500 });
      const host: BimToolHost = {
        ...createLocalHost({ server: models, repoRoot: REPO_ROOT, approve: "auto" }),
        renderImages: (_extra, _args, model, requests, context) => renderers.render(model, requests, { signal: context?.signal, onNote: context?.onNote }),
      };
      const [a, b] = InMemoryTransport.createLinkedPair();
      await Promise.all([createBimToolServer({ host, schemas: LOCAL_SCHEMAS }).connect(b), c.connect(a)]);
      const source = `import { defineScript, documents } from "@permitzip/bim-script";
export default defineScript({ kind: "layout", reads: { levels: true, kinds: ["view"] }, parameters: {}, run(ctx) {
  const level = ctx.model.levels()[0]!;
  const plan = documents.planView(ctx, { name: "Plan", level: level.id });
  documents.renderView(ctx, plan, { label: "First" });
  documents.renderView(ctx, plan, { label: "Second" });
  ctx.report("Levels", [level.name]);
} });`;
      const raw = await c.callTool({ name: "bim_run_script", arguments: { model_id: "demo", script: { source, reads: { levels: true, kinds: ["view"] } } } }) as { content: { type: string; text?: string }[] };
      const body = JSON.parse(raw.content.find((p) => p.type === "text")!.text!) as { status?: string; render_note?: string; rendered_images?: unknown[] };
      if (body.status !== "previewed") throw new Error(JSON.stringify(body));
      expect(body.rendered_images).toHaveLength(1);
      expect(body.render_note).toContain("Not drawn: Second.");
      expect(raw.content.filter((p) => p.type === "image")).toHaveLength(1);
      expect(JSON.stringify(body)).toContain("Levels");
    } finally {
      await c.close();
      await models.close();
    }
  }, 60_000);

  it("gives a client's 60 s room to spare, and leaves the server its memory", () => {
    expect(VIEW_RENDER_LIMITS.timeoutMs).toBeLessThanOrEqual(30_000);
    // The hosted app's machine has 8 GB and gives its own heap 3 GB (apps/mutinybim-web/fly.toml).
    expect(VIEW_RENDER_LIMITS.maxRunning * VIEW_RENDER_LIMITS.memoryMb).toBeLessThanOrEqual(4096);
  });
});

describe("the renderer itself", () => {
  let model: ModelState;
  let linked: LinkedSurfaceSource;
  const renderers = new ViewRenderers({ timeoutMs: 110_000 });

  beforeAll(async () => {
    await loadSolidEngine();
    model = createShowcaseDemoModel("views-apart");
    linked = {
      linkId: "arch", modelId: "arch.ifc", label: "Architect", discipline: "architecture",
      elements: Array.from({ length: 200 }, (_, i) => {
        const x = (i % 20) * 3000;
        const y = Math.floor(i / 20) * 3000;
        return { globalId: `Linked${String(i).padStart(16, "0")}`, name: `Box ${i}`, ifcClass: "IfcBuildingElementProxy", kind: "proxy", box: [x, y, 0, x + 1500, y + 1500, 3000] as const };
      }),
    };
  }, 120_000);
  afterAll(() => renderers.close());

  it("draws the pictures the server would, byte for byte", async () => {
    // A 3D view with a linked model, a plan, a table, and a sheet of parts whose shapes are mesh files kept beside the model.
    const requests = [view("view-3d-studio-table"), view("view-g921-ifc-mesh-plan"), sheet("sheet-g921-ifc-mesh"), sheet("sheet-a201"), view("no-such-view")];
    const apart = await renderers.render(model, requests, { linked3d: [linked] });
    const here = await renderScriptRequests(model, requests, { linked3d: [linked] });
    expect(here).toHaveLength(4);
    expect(apart.map(({ png: _, ...rest }) => rest)).toEqual(here.map(({ png: _, ...rest }) => rest));
    for (const [i, image] of here.entries()) expect(apart[i]!.png.equals(image.png)).toBe(true);
  }, 120_000);

  it("leaves the server free to answer while a heavy view draws", async () => {
    const server = createServer((_req, res) => res.end("ok"));
    await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    try {
      let drawing = true;
      const heavy = renderers.render(model, [view("view-3d-hero")], { linked3d: [linked] }).finally(() => { drawing = false; });
      const waits: number[] = [];
      while (drawing) {
        const asked = performance.now();
        expect(await (await fetch(url)).text()).toBe("ok");
        waits.push(performance.now() - asked);
        await new Promise((next) => setTimeout(next, 20));
      }
      expect(await heavy).toHaveLength(1);
      // Drawn in the server's own process, one request would have waited for all of it.
      expect(waits.length).toBeGreaterThan(20);
      waits.sort((a, b) => a - b);
      expect(waits[Math.floor(waits.length * 0.9)]).toBeLessThan(250);
    } finally {
      server.close();
    }
  }, 120_000);

  it("refuses a view past the JavaScript memory limit in words, and the server carries on", async () => {
    const tight = new ViewRenderers({ timeoutMs: 110_000, heapMb: 120 });
    const logged = jest.spyOn(console, "error").mockImplementation(() => {});
    const written = jest.spyOn(process.stderr, "write");
    try {
      await expect(tight.render(model, [view("view-3d-hero")])).rejects.toThrow("ran out of memory and was stopped");
      // One line for the operator, not Node's pages of addresses.
      expect(logged).toHaveBeenCalledTimes(1);
      expect(logged).toHaveBeenCalledWith("[bim-mcp] a view renderer reached its 120 MB JavaScript limit and was stopped");
      expect(written.mock.calls.map(([text]) => String(text)).join("")).not.toMatch(/Last few GCs|FATAL ERROR|native stack/i);
    } finally {
      written.mockRestore();
      logged.mockRestore();
      tight.close();
    }
  }, 120_000);

  it("never hands the renderer the server's secrets", async () => {
    const before = process.env.BIM_TEST_SECRET;
    process.env.BIM_TEST_SECRET = "not for the renderer";
    const child = startRenderProcess(64);
    try {
      if (process.platform !== "linux") return;
      expect(readFileSync(`/proc/${child.pid}/environ`, "utf8")).not.toContain("BIM_TEST_SECRET");
    } finally {
      child.kill("SIGKILL");
      if (before === undefined) delete process.env.BIM_TEST_SECRET;
      else process.env.BIM_TEST_SECRET = before;
    }
  });
});
