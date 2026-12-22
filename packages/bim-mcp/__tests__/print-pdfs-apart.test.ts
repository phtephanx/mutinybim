/**
 * @jest-environment node
 *
 * A script's PDFs are drawn in a process apart (`printPdfsApart`,
 * `src/render/views.ts`): the server answers other requests while a full
 * 32-sheet set prints, a print past its time or memory is refused in words
 * with nothing written, one nobody waits for stops, an approved one doesn't,
 * and every PDF is byte for byte the one printed in the server's own process.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { documentIndex, executeCommand, setOrder, type ModelState, type ViewBackgrounds, type ViewElement } from "@permitzip/bim-kernel";
import { LOCAL_SCHEMAS, createBimToolServer, exportScriptRequests, ViewRenderers, VIEW_RENDER_LIMITS, type BimToolHost, type ExportArtifactToPersist, type ExportScriptRequestsOptions } from "@permitzip/bim-mcp";
import { createLocalHost, startInMemoryModelServer, starterModel } from "@permitzip/bim-mcp/local";
import type { ScriptExportRequest, ScriptRenderRequest } from "@permitzip/bim-script";
import { writeScriptExports } from "../src/scripts/deferred-export";
import { printPdfsHere } from "../src/scripts/print-pdf";
import { loadSolidEngine } from "../src/render/solid-engine";

const REPO_ROOT = resolve(__dirname, "../../..");
const sheetPdf = (sheetId: string): ScriptExportRequest => ({ target: "pdf", label: sheetId, scope: { kind: "sheet", sheetId } });
const setPdf = (...sheetIds: string[]): ScriptExportRequest => ({ target: "pdf", label: "set", scope: { kind: "sheets", sheetIds } });
const picture: ScriptRenderRequest = { kind: "view", targetId: "a", label: "a" };
const until = async (ready: () => boolean) => {
  while (!ready()) await new Promise((next) => setTimeout(next, 10));
};

function withSheets(id: string, ...numbers: string[]): ModelState {
  return numbers.reduce((model, number) => {
    const made = executeCommand(model, { type: "create_sheet", sheetId: number.toLowerCase(), number, name: `Sheet ${number}` });
    if (!made.ok) throw new Error(made.error.message);
    return made.model;
  }, starterModel(id));
}

describe("limits, with a stand-in for the renderer", () => {
  const model = withSheets("limits", "a", "b");
  const pools: ViewRenderers[] = [];
  const children: ChildProcess[] = [];

  /** A renderer that answers the first PDF (and a picture) and then does `then`, as code in its own process. */
  const pool = (then: string, limits: Partial<ConstructorParameters<typeof ViewRenderers>[0]> = {}, onFirst?: () => void) => {
    const made = new ViewRenderers({ timeoutMs: 15_000, printTimeoutMs: 15_000, ...limits }, () => {
      const child = spawn(process.execPath, ["-e", `
        const row = { target: "pdf", mediaType: "application/pdf", fileName: "a.pdf", summary: "", counts: {}, warnings: [] };
        const image = { kind: "view", targetId: "a", label: "a", width: 1, height: 1, png: Buffer.from("png") };
        let pdfs = false;
        process.on("message", (m) => {
          if (m.job) pdfs = "pdfs" in m.job.task;
          if (m.draw) process.send(pdfs ? { pdf: { bytes: new Uint8Array([37]), row }, index: 0 } : { image, index: 0 }, () => { if (pdfs) { ${then} } else process.send({ done: true }); });
        });
        process.on("disconnect", () => process.exit(0));
      `], { stdio: ["ignore", "ignore", "pipe", "ipc"], serialization: "advanced" });
      if (onFirst) child.once("message", onFirst);
      children.push(child);
      return child;
    });
    pools.push(made);
    return made;
  };
  const gone = (child: ChildProcess) => until(() => child.exitCode !== null || child.signalCode !== null);
  /** Exports two PDFs through the pool, as a host does, counting what reaches storage. */
  const exporting = (renderers: ViewRenderers, opts: ExportScriptRequestsOptions = {}) => {
    const persist = jest.fn(async () => {});
    return { persist, files: exportScriptRequests(model, [sheetPdf("a"), sheetPdf("b")], { pdfPrinter: (...args) => renderers.print(...args), persist, ...opts }) };
  };

  afterEach(() => {
    for (const p of pools.splice(0)) p.close();
    for (const c of children.splice(0)) c.kill("SIGKILL");
  });

  it("writes nothing when the time is up, even with one PDF finished, and ends the renderer", async () => {
    const { files, persist } = exporting(pool("", { printTimeoutMs: 1500 }));
    await expect(files).rejects.toThrow("Printing the PDF ran past 1.5 s and was stopped. Nothing was written. Print fewer sheets in one run, or give the 3D views on them a tighter crop box.");
    expect(persist).not.toHaveBeenCalled();
    await gone(children[0]!);
  });

  it("writes nothing when the renderer runs out of memory, crashes or leaves a PDF out, and a later print gets a new one", async () => {
    const killed = pool('process.kill(process.pid, "SIGKILL")');
    for (let i = 0; i < 2; i++) {
      const { files, persist } = exporting(killed);
      await expect(files).rejects.toThrow("The system stopped the view renderer (SIGKILL), possibly because of memory pressure. Nothing was written.");
      expect(persist).not.toHaveBeenCalled();
    }
    expect(children).toHaveLength(2);
    expect(killed.stats()).toEqual({ running: 0, waiting: 0, idle: 0 });
    for (const [then, words] of [
      ['process.kill(process.pid, "SIGSEGV")', "stopped early (SIGSEGV). Nothing was written."],
      ["process.send({ done: true })", "left a drawing out"],
      ['process.send({ index: 1, refused: "Choose existing sheets. Nothing was written." }, () => process.send({ done: true }))', /^Choose existing sheets\. Nothing was written\.$/],
    ] as const) {
      const { files, persist } = exporting(pool(then));
      await expect(files).rejects.toThrow(words);
      expect(persist).not.toHaveBeenCalled();
    }
  });

  (process.platform === "linux" ? it : it.skip)("stops a print that takes too much memory outside JavaScript's own", async () => {
    const { files, persist } = exporting(pool("const kept = []; setInterval(() => kept.push(Buffer.alloc(40e6, 1)), 20);", { memoryMb: 300 }));
    await expect(files).rejects.toThrow("Printing the PDF used more than 300 MB of memory and was stopped. Nothing was written.");
    expect(persist).not.toHaveBeenCalled();
  });

  it("prints one set at a time, and pictures pass a waiting print", async () => {
    const renderers = pool("setTimeout(() => process.send({ pdf: { bytes: new Uint8Array([37]), row }, index: 1 }, () => process.send({ done: true })), 600)");
    const order: string[] = [];
    const first = exporting(renderers).files.then(() => order.push("first print"));
    const second = exporting(renderers).files.then(() => order.push("second print"));
    await until(() => renderers.stats().waiting === 1);
    expect(renderers.stats().running).toBe(1);
    const images = renderers.render(model, [picture]).then((made) => order.push(`${made.length} picture`));
    await Promise.all([first, second, images]);
    expect(order).toEqual(["1 picture", "first print", "second print"]);
    expect(renderers.stats()).toMatchObject({ running: 0, waiting: 0 });
  });

  it("says so when the time went on waiting", async () => {
    const renderers = pool("", { printTimeoutMs: 1500 });
    // Control arrivals as in render-views-apart. Worker startup varies under CI load.
    jest.useFakeTimers();
    try {
      const run = () => exporting(renderers).files.catch((err: Error) => err.message);
      const first = run();
      await jest.advanceTimersByTimeAsync(400);
      const second = run();
      expect(renderers.stats()).toMatchObject({ running: 1, waiting: 1 });
      await jest.advanceTimersByTimeAsync(1100);
      expect(await first).toContain("Printing the PDF ran past 1.5 s");
      expect(renderers.stats()).toMatchObject({ running: 1, waiting: 0 });
      await jest.advanceTimersByTimeAsync(400);
      expect(await second).toBe("The PDF waited 1.1 s of its 1.5 s for other scripts' drawings and was stopped. Nothing was written. Run the script again in a minute.");
      expect(renderers.stats()).toMatchObject({ running: 0, waiting: 0 });
    } finally {
      jest.useRealTimers();
    }
  });

  it("rejects a completed PDF if the worker answers after the deadline before the timer runs", async () => {
    const now = Date.now();
    const clock = jest.spyOn(Date, "now").mockReturnValue(now);
    const persist = jest.fn(async () => {});
    try {
      const renderers = pool("process.send({ done: true })", {}, () => { clock.mockReturnValue(now + 15_001); });
      const files = exportScriptRequests(model, [sheetPdf("a")], { pdfPrinter: (...args) => renderers.print(...args), persist });
      await expect(files).rejects.toThrow("Printing the PDF ran past 15 s");
      expect(persist).not.toHaveBeenCalled();
    } finally {
      clock.mockRestore();
    }
  });

  it("does not start another linked read after a cancelled loader eventually returns", async () => {
    const cancel = new AbortController();
    let resume!: () => void;
    const waiting = new Promise<void>((resolve) => { resume = resolve; });
    const load = jest.fn(async () => {
      cancel.abort();
      await waiting;
      return {};
    });
    const { files, persist } = exporting(pool(""), { signal: cancel.signal, loadBackgrounds: load });
    await expect(files).rejects.toThrow("nobody was waiting");
    resume();
    await new Promise<void>((done) => setImmediate(done));
    expect(load).toHaveBeenCalledTimes(1);
    expect(children).toHaveLength(0);
    expect(persist).not.toHaveBeenCalled();
  });

  it("discards completed PDFs when cancelled before publication", async () => {
    const cancel = new AbortController();
    const persist = jest.fn(async () => {});
    const files = exportScriptRequests(model, [sheetPdf("a"), sheetPdf("b")], {
      signal: cancel.signal, persist,
      pdfPrinter: async (...args) => {
        const built = await printPdfsHere(...args);
        expect(built).toHaveLength(2);
        expect(Buffer.from(built[0]!.bytes).subarray(0, 5).toString()).toBe("%PDF-");
        cancel.abort();
        return built;
      },
    });
    await expect(files).rejects.toThrow("Nothing was written");
    expect(persist).not.toHaveBeenCalled();
  });

  it("stops at once when nobody waits any more: reading linked plans, printing or queued", async () => {
    const renderers = pool("");
    const persist = jest.fn(async () => {});
    const reading = new AbortController();
    let loading: AbortSignal | undefined;
    await expect(exporting(renderers, { persist, signal: reading.signal, loadBackgrounds: (_, signal) => {
      loading = signal;
      reading.abort();
      return new Promise<never>(() => {});
    } }).files).rejects.toThrow("The PDF was stopped: nobody was waiting for it any more. Nothing was written.");
    expect(loading?.aborted).toBe(true);
    expect(children).toHaveLength(0);

    const printing = new AbortController();
    const queued = new AbortController();
    const first = exporting(renderers, { persist, signal: printing.signal }).files;
    const second = exporting(renderers, { persist, signal: queued.signal }).files;
    await until(() => renderers.stats().waiting === 1);
    queued.abort();
    await expect(second).rejects.toThrow("nobody was waiting");
    printing.abort();
    await expect(first).rejects.toThrow("nobody was waiting");
    await gone(children[0]!);
    expect(persist).not.toHaveBeenCalled();
    expect(renderers.stats()).toEqual({ running: 0, waiting: 0, idle: 0 });
  });

  it("asks for the linked plans here, so an access check that fails stops the print before a renderer starts", async () => {
    const { files, persist } = exporting(pool(""), { loadBackgrounds: async () => { throw new Error("The model is no longer available."); } });
    await expect(files).rejects.toThrow("The model is no longer available.");
    expect(children).toHaveLength(0);
    expect(persist).not.toHaveBeenCalled();
  });

  it("gives the host a way to cancel a run's files, and never an approved export's", async () => {
    const seen: unknown[] = [];
    const host = { exportFiles: async (...args: Parameters<NonNullable<BimToolHost["exportFiles"]>>) => { seen.push(args[4]); return []; } } as unknown as BimToolHost;
    const { signal } = new AbortController();
    await writeScriptExports(host, {}, { project_id: "p", model_id: "limits" }, model, [sheetPdf("a")], false, { signal });
    await writeScriptExports(host, {}, { project_id: "p", model_id: "limits" }, model, [sheetPdf("a")], true, { signal });
    expect(seen).toEqual([{ approvedWrite: false, signal }, { approvedWrite: true }]);
  });

  /** A server whose one tool call prints through `renderers`; answers the client, and what was written where. */
  async function serving(renderers: ViewRenderers, approve: "auto" | "ask") {
    const dir = mkdtempSync(join(tmpdir(), "print-apart-"));
    const models = startInMemoryModelServer();
    await models.seed(withSheets("demo", "A-1"));
    const written: string[] = [];
    let ended: string | undefined;
    const host: BimToolHost = {
      ...createLocalHost({ server: models, repoRoot: REPO_ROOT, approve, exportsDir: dir }),
      exportFiles: (_extra, _args, saved, requests, context) => exportScriptRequests(saved, requests, {
        pdfPrinter: (...args) => renderers.print(...args), signal: context?.signal,
        persist: async (file) => { written.push(file.fileName); },
      }).catch((err: Error) => { ended = err.message; throw err; }),
    };
    const client = new Client({ name: "print-apart", version: "1.0.0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([createBimToolServer({ host, schemas: LOCAL_SCHEMAS }).connect(b), client.connect(a)]);
    return { client, written, ended: () => ended, close: async () => { await client.close(); await models.close(); expect(readdirSync(dir)).toEqual([]); rmSync(dir, { recursive: true, force: true }); } };
  }
  const script = { source: `import { defineScript, documents } from "@permitzip/bim-script";
export default defineScript({ kind: "layout", reads: { kinds: ["sheet"] }, parameters: {}, run(ctx) {
  documents.exportModel(ctx, { format: "pdf", scope: { sheet: "A-1" }, label: "Review" });
  ctx.report("Sheets", ["A-1"]);
} });`, reads: { kinds: ["sheet"] } };

  it("answers a run whose print was stopped with its results and the reason in export_note", async () => {
    const server = await serving(pool('process.kill(process.pid, "SIGKILL")', {}), "auto");
    try {
      const raw = await server.client.callTool({ name: "bim_run_script", arguments: { model_id: "demo", script } }) as { content: { type: string; text?: string }[] };
      const text = raw.content.find((p) => p.type === "text")!.text!;
      expect(text).toContain("The system stopped the view renderer (SIGKILL), possibly because of memory pressure. Nothing was written.");
      expect(text).toContain("Sheets");
      expect(server.written).toEqual([]);
    } finally {
      await server.close();
    }
  }, 60_000);

  it("stops the print when the client cancels the run", async () => {
    const renderers = pool("");
    const server = await serving(renderers, "auto");
    try {
      const cancel = new AbortController();
      const call = server.client.callTool({ name: "bim_run_script", arguments: { model_id: "demo", script } }, undefined, { signal: cancel.signal });
      const settled = call.catch((err: Error) => err);
      await until(() => children.length === 1);
      cancel.abort();
      expect(await settled).toBeInstanceOf(Error);
      await until(() => server.ended() !== undefined);
      expect(server.ended()).toContain("nobody was waiting for it any more");
      await gone(children[0]!);
      expect(server.written).toEqual([]);
    } finally {
      await server.close();
    }
  }, 60_000);

  it("gives a set several times what the heaviest Showcase one takes (19 s), and pictures a renderer of their own", () => {
    expect(VIEW_RENDER_LIMITS.printTimeoutMs).toBeGreaterThanOrEqual(120_000);
    expect(VIEW_RENDER_LIMITS.maxPrinting).toBeLessThan(VIEW_RENDER_LIMITS.maxRunning);
  });
});

describe("whole sets, with a stand-in for the renderer", () => {
  const model = withSheets("sets", "a", "b", "c", "d");
  const pools: ViewRenderers[] = [];
  const children: ChildProcess[] = [];
  /** Draws a set titled "quick" at once, dies on one titled "crash" or "killed", and never finishes any other. */
  const pool = (limits: ConstructorParameters<typeof ViewRenderers>[0]) => {
    const made = new ViewRenderers(limits, () => {
      const child = spawn(process.execPath, ["-e", `
        let title;
        process.on("message", (m) => {
          if (m.job) title = m.job.task.drawingSet?.set.title ?? (m.job.task.digests.sheetIds[0] === "slow" ? "slow" : "digests");
          if (m.draw && title === "crash") process.exit(7);
          if (m.draw && title === "killed") process.kill(process.pid, "SIGKILL");
          if (m.draw && title === "digests") process.send({ digests: [], index: 0 }, () => process.send({ done: true }));
          if (m.draw && title === "quick") process.send({ drawnSet: { set: { pdf: { bytes: new Uint8Array([37]), pages: [] }, sheets: [], references: [], printNotes: [], sheetPdfs: [] }, digests: [] }, index: 0 }, () => process.send({ done: true }));
        });
        process.on("disconnect", () => process.exit(0));
      `], { stdio: ["ignore", "ignore", "pipe", "ipc"], serialization: "advanced" });
      children.push(child);
      return child;
    });
    pools.push(made);
    return made;
  };
  const set = (title: string, sheets: readonly string[]) => ({ purpose: "print", fontDir: "", set: { title, sheets, projectName: "", renderer: "r", snapshotSha256: "x" } }) as const;

  afterEach(() => {
    for (const p of pools.splice(0)) p.close();
    for (const c of children.splice(0)) c.kill("SIGKILL");
  });

  it("gives a bigger set more time, up to a most", async () => {
    const renderers = pool({ printTimeoutMs: 200, printSheets: 1, printSheetMs: 200, printMaxMs: 500 });
    for (const [sheets, words] of [[["a"], "0.2 s"], [["a", "b"], "0.4 s"], [["a", "b", "c", "d"], "0.5 s"]] as const) {
      await expect(renderers.drawingSet(model, set("slow", sheets), {})).rejects.toThrow(`Printing the set ran past ${words} and was stopped. Nothing was printed. Choose fewer sheets at a time, or give the 3D views on them a tighter crop box.`);
    }
    // The whole Showcase (175 sheets) has taken 67 s on the slowest machine measured.
    const { printTimeoutMs, printSheets, printSheetMs, printMaxMs } = VIEW_RENDER_LIMITS;
    expect(printTimeoutMs + (175 - printSheets) * printSheetMs).toBeGreaterThan(67_000 * 5);
    expect(printMaxMs).toBeGreaterThan(printTimeoutMs);
  });

  it("names the job it stopped, and what that left undone", async () => {
    const renderers = pool({ printTimeoutMs: 300, printMaxMs: 300 });
    const smaller = "Choose fewer sheets at a time, or give the 3D views on them a tighter crop box.";
    await expect(renderers.drawingSet(model, { ...set("slow", ["a"]), purpose: "issue" }, {})).rejects.toThrow(`Drawing the set to issue ran past 0.3 s and was stopped. Nothing was written. ${smaller}`);
    await expect(renderers.drawingSet(model, set("killed", ["a"]), {})).rejects.toThrow(`The system stopped the view renderer (SIGKILL), possibly because of memory pressure. Nothing was printed. ${smaller}`);
    await expect(renderers.drawingSet(model, set("crash", ["a"]), {})).rejects.toThrow("The view renderer stopped early (exit 7). Nothing was printed.");
    // The stand-in never answers a check of a sheet called "slow".
    await expect(renderers.sheetDigests(model, { sheetIds: ["slow"], sheet: { projectName: "" } }, {})).rejects.toThrow(`Checking how the sheets draw now ran past 0.3 s and was stopped. ${smaller}`);
    const gone = new AbortController();
    const waiting = renderers.drawingSet(model, set("slow", ["a"]), { signal: gone.signal });
    await until(() => renderers.stats().running === 1);
    gone.abort();
    await expect(waiting).rejects.toThrow("Printing the set was stopped: nobody was waiting for it any more. Nothing was printed.");
  });

  it("waits out other drawings for an approved issue, whose own time starts with its turn, and refuses a print in words", async () => {
    const renderers = pool({ printTimeoutMs: 1000, printMaxMs: 1000, maxQueued: 0 });
    const ahead = renderers.drawingSet(model, set("slow", ["a"]), {}).catch((err: Error) => err.message);
    await until(() => renderers.stats().running === 1);
    await expect(renderers.drawingSet(model, set("quick", ["a"]), {})).rejects.toThrow("The server is making 1 other drawings and 0 more are waiting, as many as it takes. Nothing was printed. Try again in a minute.");
    const first = renderers.drawingSet(model, set("slow", ["a"]), { approved: true }).catch((err: Error) => err.message);
    const second = renderers.drawingSet(model, set("quick", ["a"]), { approved: true });
    expect(await ahead).toContain("ran past 1 s");
    // Two seconds after it was asked for, past its own one.
    expect(await first).toContain("ran past 1 s");
    expect((await second).set.pdf.bytes).toHaveLength(1);
    expect(renderers.stats()).toMatchObject({ running: 0, waiting: 0 });
  });

  it("keeps approved issue checks queued across a crashed worker and lets the next job run", async () => {
    const renderers = pool({ maxQueued: 0 });
    const failed = renderers.drawingSet(model, set("crash", ["a"]), {});
    const check = { sheetIds: ["a"], sheet: { projectName: "" } };
    const approved = renderers.sheetDigests(model, check, { approved: true });
    await expect(renderers.sheetDigests(model, check, {})).rejects.toThrow("as many as it takes");
    await expect(failed).rejects.toThrow("stopped early (exit 7)");
    await expect(approved).resolves.toEqual([]);
    expect((await renderers.drawingSet(model, set("quick", ["a"]), {})).set.pdf.bytes).toHaveLength(1);
    expect(renderers.stats()).toMatchObject({ running: 0, waiting: 0 });
  });

  it("refuses an issue whose sheets didn't all come back", async () => {
    await expect(pool({}).drawingSet(model, { ...set("quick", ["a"]), purpose: "issue" }, {})).rejects.toThrow("The view renderer left a sheet out. Nothing was written. Try again.");
  });
});

describe("the renderer itself", () => {
  let model: ModelState;
  const renderers = new ViewRenderers({ timeoutMs: 110_000 });
  const pdfPrinter: ExportScriptRequestsOptions["pdfPrinter"] = (...args) => renderers.print(...args);

  beforeAll(async () => {
    await loadSolidEngine();
    model = createShowcaseDemoModel("print-apart");
  }, 120_000);
  afterAll(() => renderers.close());

  const cut: ViewBackgrounds[string] = [{
    pen: "heavy", tone: "ink",
    plan: {
      id: "link", source: { file: "fixture.ifc", sha256: "abc" }, level: { name: "Level 1", elevationMm: 0 }, cutHeightMm: 1200,
      bounds: { min: { x: 0, y: 0 }, max: { x: 20000, y: 15000 } },
      layers: [{ id: "wall", discipline: "architecture", kind: "cut", category: "wall", segments: [0, 7500, 20000, 7500] }],
      labels: [],
    },
  }];
  const loadBackgrounds = async (views: readonly ViewElement[]): Promise<ViewBackgrounds> =>
    Object.fromEntries(views.filter((v) => v.viewType === "floor_plan").map((v) => [v.id, cut]));

  it("prints the PDFs the server would, byte for byte, and describes them the same", async () => {
    // A linked plan with schedules, sheets with a 3D view, mesh-file parts and an add-on's charts (P-101) in an ordered set.
    const requests = [sheetPdf("sheet-m101"), setPdf("sheet-g921-ifc-mesh", "sheet-a201", "sheet-p101"), sheetPdf("sheet-a201")];
    const run = async (opts: ExportScriptRequestsOptions) => {
      const saved: ExportArtifactToPersist[] = [];
      const files = await exportScriptRequests(model, requests, { timeStamp: "2026-01-01T00:00:00Z", loadBackgrounds, persist: async (file) => { saved.push(file); }, ...opts });
      return { files, rows: saved.map((s) => s.artifact.row), bytes: saved.map((s) => Buffer.from(s.bytes)) };
    };
    const here = await run({});
    const apart = await run({ pdfPrinter });
    expect(here.files).toHaveLength(3);
    expect(here.files[0]!.metadata).toMatchObject({ counts: { linkedPlans: 1 } });
    expect(apart.files).toEqual(here.files);
    expect(apart.rows).toEqual(here.rows);
    for (const [i, bytes] of here.bytes.entries()) expect(apart.bytes[i]!.equals(bytes)).toBe(true);
  }, 120_000);

  it("leaves the server free to answer while the most sheets one run may print are drawn", async () => {
    const server = createServer((_req, res) => res.end("ok"));
    await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    try {
      const sheets = setOrder(documentIndex(model).sheets).slice(0, 32).map((s) => String(s.id));
      let printing = true;
      const set = exportScriptRequests(model, [setPdf(...sheets)], { pdfPrinter }).finally(() => { printing = false; });
      const waits: number[] = [];
      while (printing) {
        const asked = performance.now();
        expect(await (await fetch(url)).text()).toBe("ok");
        waits.push(performance.now() - asked);
        await new Promise((next) => setTimeout(next, 20));
      }
      expect((await set)[0]!.metadata).toMatchObject({ counts: { sheets: 32 } });
      expect(waits.length).toBeGreaterThan(50);
      waits.sort((a, b) => a - b);
      expect(waits[Math.floor(waits.length * 0.9)]).toBeLessThan(250);
      // Printed in the server's own process, one request waited 6 s, past the hosted health check's 5.
      expect(waits.at(-1)).toBeLessThan(2500);
    } finally {
      server.close();
    }
  }, 120_000);

  it("refuses a sheet that isn't there in the same words, and one past the JavaScript memory limit", async () => {
    await expect(exportScriptRequests(model, [sheetPdf("missing")], { pdfPrinter })).rejects.toThrow("Choose an existing sheet. Nothing was written.");
    const tight = new ViewRenderers({ heapMb: 120 });
    try {
      await expect(tight.print(model, [{ input: { project: { id: "p", name: "P" }, timeStamp: "2026-01-01T00:00:00Z", scope: { kind: "model" }, options: {} }, sheetIds: ["sheet-a201"] }])).rejects.toThrow("ran out of memory and was stopped. Nothing was written.");
    } finally {
      tight.close();
    }
  }, 120_000);
});
