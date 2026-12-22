/**
 * @jest-environment node
 *
 * `bim_print_sheet_pdf`, `bim_print_set_pdf`, `bim_set_issue_status` and
 * `bim_issue_set` draw in a process apart on a server (`savedDrawingsApart`):
 * every PDF, digest, manifest, Verify code and frozen block is the one the
 * server's own process makes, a drawing past a limit writes and records
 * nothing, a cancelled print stops and an approved issue doesn't.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { asRevision, buildCategoryRegistry, builtinRegistry, documentIndex, executeCommand, setOrder, type ModelState, type ViewBackgrounds } from "@permitzip/bim-kernel";
import { savedDrawingsApart, savedDrawingsHere, ViewRenderers, type BimCaller, type SavedDrawings } from "@permitzip/bim-mcp";
import { startInMemoryModelServer } from "@permitzip/bim-mcp/local";
import { AgentSession } from "@permitzip/bim-sync";
import { checkDrawingSetIssue } from "../src/drawings/set-printing";
import { memoryBlockSnapshotStore } from "../src/drawings/block-snapshots";
import type { RecordSheetsInput } from "../src/drawings/capabilities";
import { registerBimDrawingSetTools } from "../src/drawings/drawing-set";
import { localDrawingSetToolsHost, memoryDrawingSetFiles } from "../src/drawings/local";
import { localViewToolsHost } from "../src/views/local";
import { registerBimViewTools } from "../src/views/views";
import { loadSolidEngine } from "../../bim-mcp/src/render/solid-engine";

const PROJECT = "00000000-0000-4000-8000-000000000001";
const MODEL = "sets";
/** A 1 x 1 white PNG. */
const PNG = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC", "base64"));
/** Out of binding order: a placed picture on M-101, live blocks on all three. */
const SHEETS = ["M-301", "M-101", "P-101"];
const ROW = { number: "1", date: "2026-12-21", description: "ISSUED FOR PERMIT" };
/** A linked model's wall across the first-floor mechanical plan, which M-101 shows. */
const LINKED: ViewBackgrounds = {
  "view-mech-l1": [{
    pen: "heavy", tone: "ink",
    plan: {
      id: "link", source: { file: "fixture.ifc", sha256: "abc" }, level: { name: "Level 1", elevationMm: 0 }, cutHeightMm: 1200,
      bounds: { min: { x: 0, y: 0 }, max: { x: 20000, y: 15000 } },
      layers: [{ id: "wall", discipline: "architecture", kind: "cut", category: "wall", segments: [0, 7500, 20000, 7500] }],
      labels: [],
    },
  }],
};
type Handler = (args: Record<string, unknown>, extra: unknown) => Promise<{ isError?: boolean; content: { text: string }[] }>;

const firmClasses = builtinRegistry().extend()
  .addClass({ id: "firm.diffuser", label: "Firm diffuser", discipline: "mechanical", parent: "mep.air_terminal", recognize: { partCategories: ["air_terminal"] }, source: "library:firm@1" })
  .build();

/** The Showcase with a picture only the host can load on M-101, and a firm class hidden in that sheet's plan. */
function drawnModel(): ModelState {
  const made = executeCommand(createShowcaseDemoModel(MODEL), {
    type: "add_drawing_item", itemId: "fig-logo", ownerId: "sheet-m101", shape: "figure", points: [{ x: 40, y: 40 }, { x: 100, y: 70 }],
    figure: { kind: "image", image: { fileId: "f-logo", name: "Firm logo.png", mime: "image/png" } },
  });
  if (!made.ok) throw new Error(made.error.message);
  const view = made.model.elements["view-mech-l1"];
  if (view?.kind !== "view") throw new Error("The Showcase has no mechanical plan");
  // Its view template would decide the categories otherwise.
  const { viewTemplateId: _template, ...props } = view.props ?? {};
  return { ...made.model, elements: { ...made.model.elements, [view.id]: { ...view, props: { ...props, categoryOverrides: { "firm.diffuser": { visible: false } } } } } };
}

describe("printed sheets and sets, apart", () => {
  const renderers = new ViewRenderers({ timeoutMs: 110_000 });
  const quick = new ViewRenderers({ timeoutMs: 1, printTimeoutMs: 1, printSheetMs: 0 });
  let model: ModelState;
  let dir: string;

  beforeAll(async () => {
    await loadSolidEngine();
    model = drawnModel();
    dir = mkdtempSync(join(tmpdir(), "sets-apart-"));
  }, 120_000);
  afterAll(() => {
    renderers.close();
    quick.close();
    rmSync(dir, { recursive: true, force: true });
  });
  afterEach(() => jest.restoreAllMocks());

  it("checks the committed head again after rendering through an asynchronous host", async () => {
    const files = memoryDrawingSetFiles();
    const { backgrounds, sheetImages } = localDrawingSetToolsHost(dir);
    const current = { ...model, revision: asRevision(model.revision + 1) };
    const head = jest.fn(async () => current).mockResolvedValueOnce(model);
    const check = () => checkDrawingSetIssue({
      projectId: PROJECT, modelId: MODEL, extra: {}, byName: "Test", who: { userId: "u", runId: "r" },
      files, backgrounds, images: sheetImages({}, PROJECT), renderer: "test", noteFontsDir: dir,
      title: { projectName: "Test", projectNumber: "", firmName: "" },
    }, (read) => read({ model: head }), { sheets: ["P-101"] });
    expect(await check()).toMatchObject({ status: "refused", message: expect.stringContaining("saved changes") });
    expect(await check()).toMatchObject({ status: "ready", revision: current.revision });
    expect(files.files.size).toBe(0);
  });

  /** A host of its own, drawing with `drawings`, and what reached its storage. */
  async function host(drawings: SavedDrawings, images: (fileId: string) => Promise<Uint8Array> = async () => PNG, dropAt?: "reserve" | "firmClasses") {
    const models = startInMemoryModelServer();
    await models.seed(model);
    const files = memoryDrawingSetFiles();
    const blocks = memoryBlockSnapshotStore();
    const recorded: Omit<RecordSheetsInput, "model">[] = [];
    const reserved: Record<string, string>[] = [];
    const sheetPdfs: Buffer[] = [];
    const pictures: string[] = [];
    let drop: (() => void) | undefined;
    const session = (id: string) => AgentSession.open({
      url: models.url, token: "local", modelId: MODEL, actor: { kind: "agent", id, name: "Agent" },
      socketFactory: (url, on) => {
        drop = () => on.onClose("access removed");
        return models.socketFactory(url, on);
      },
    });
    const caller = { userId: "u", runId: "run", agentName: "Agent", open: () => session("a") } as unknown as BimCaller;
    const handlers = new Map<string, Handler>();
    const server = { registerTool: (id: string, _config: unknown, handler: Handler) => handlers.set(id, handler) } as unknown as McpServer;
    const sheetImages = () => ({ load: (fileId: string) => { pictures.push(fileId); return images(fileId); } });
    registerBimViewTools(server, async () => caller, {
      ...localViewToolsHost(dir), drawings, sheetImages, firmClasses: async () => {
        if (dropAt === "firmClasses") drop?.();
        return { registry: firmClasses };
      },
      storeSheetPdf: async (_extra, _project, _path, bytes) => { sheetPdfs.push(Buffer.from(bytes)); return { downloadUrl: "file:///sheet.pdf", expiresInSeconds: 300 }; },
    });
    registerBimDrawingSetTools(server, async () => caller, {
      ...localDrawingSetToolsHost(dir), drawings, sheetImages, backgrounds: async () => ({ backgrounds: LINKED, missing: [] }), setFiles: () => files, blockSnapshots: async () => blocks,
      verify: async () => ({
        reserve: async ({ issueId, sheets }) => {
          const codes = Object.fromEntries(sheets.map((s) => [s.sheetId, `https://verify.test/${issueId.slice(0, 8)}/${s.sheetId}`]));
          reserved.push(codes);
          if (dropAt === "reserve") drop?.();
          return codes;
        },
        record: async ({ model: _model, ...input }) => { recorded.push(input); return input.sheets.length; },
      }),
    });
    const call = async (name: string, args: Record<string, unknown> = {}, signal: AbortSignal = new AbortController().signal) => {
      const answer = await handlers.get(name)!({ project_id: PROJECT, model_id: MODEL, ...args }, { signal });
      const [{ text }] = answer.content as [{ text: string }];
      return answer.isError ? { refused: text } : JSON.parse(text) as Record<string, unknown>;
    };
    const head = async () => { const s = await session("reader"); try { return s.model(); } finally { s.close(); } };
    const revisionsOf = async (sheetId: string) => { const sheet = (await head()).elements[sheetId]; return sheet?.kind === "sheet" ? sheet.props?.revisions ?? [] : []; };
    return { call, files, blocks, recorded, reserved, sheetPdfs, pictures, session, head, revisionsOf, drop: () => drop?.(), close: () => models.close() };
  }
  /** What a print or an issue leaves behind. */
  const left = (h: Awaited<ReturnType<typeof host>>) => ({ files: [...h.files.files.keys()], filed: [...h.files.filed.keys()], recorded: h.recorded, blocks: h.blocks.rows, sheetPdfs: h.sheetPdfs });
  const NOTHING = { files: [], filed: [], recorded: [], blocks: [], sheetPdfs: [] };

  it("draws apart unless the host says otherwise", () => {
    expect(localViewToolsHost(dir).drawings).toBe(savedDrawingsApart);
    expect(localDrawingSetToolsHost(dir).drawings).toBe(savedDrawingsApart);
  });

  it("prints, checks and issues the same, byte for byte, with pictures, linked plans, firm classes, Verify codes and live blocks", async () => {
    // One clock for both, so the records they name by time compare too.
    jest.spyOn(Date.prototype, "toISOString").mockReturnValue("2026-12-21T12:00:00.000Z");
    const run = async (drawings: SavedDrawings) => {
      const h = await host(drawings);
      const sheet = await h.call("bim_print_sheet_pdf", { sheet: "M-101" });
      const printed = await h.call("bim_print_set_pdf", { sheets: SHEETS });
      const status = await h.call("bim_set_issue_status", { sheets: SHEETS });
      const issued = await h.call("bim_issue_set", { name: "Permit", sheets: SHEETS, expected_revision: printed.revision, add_revision: ROW });
      const retried = await h.call("bim_issue_set", { name: "Permit", sheets: SHEETS, expected_revision: printed.revision, add_revision: ROW });
      await h.close();
      return { answers: { sheet, printed, status, issued, retried }, ...left(h), pictures: h.pictures, reserved: h.reserved, bytes: [...h.files.files.values(), ...h.sheetPdfs].map((b) => Buffer.from(b)) };
    };
    const here = await run(savedDrawingsHere);
    const apart = await run(renderers);
    expect(here.answers).toMatchObject({
      sheet: { status: "printed", sheet: "M-101" },
      printed: { status: "printed", sheets: SHEETS.map((number, i) => expect.objectContaining({ number, page: i + 1 })) },
      status: { print_check: "matches_print" },
      issued: { status: "issued", print_check: "matches_print" },
      retried: { status: "already_issued" },
    });
    expect(here.recorded[0]!.sheets).toHaveLength(3);
    expect(here.blocks.length).toBeGreaterThan(2);
    // The sheet, the set, the issue and its retry: each picture asked of the host, never of the renderer.
    expect(here.pictures).toEqual(["f-logo", "f-logo", "f-logo", "f-logo"]);
    const { bytes: hereBytes, sheetPdfs: _here, ...hereRest } = here;
    const { bytes: apartBytes, sheetPdfs: _apart, ...apartRest } = apart;
    expect(apartRest).toEqual(hereRest);
    expect(apartBytes).toHaveLength(hereBytes.length);
    for (const [i, bytes] of hereBytes.entries()) expect(apartBytes[i]!.equals(bytes)).toBe(true);

    // The linked wall is part of the set: without it M-101 draws differently.
    const sheetIds = ["sheet-m101"];
    const linked = await renderers.sheetDigests(model, { sheetIds, sheet: { projectName: "", backgrounds: LINKED } }, {});
    expect(linked).toEqual(await savedDrawingsHere.sheetDigests(model, { sheetIds, sheet: { projectName: "", backgrounds: LINKED } }, {}));
    expect(await renderers.sheetDigests(model, { sheetIds, sheet: { projectName: "" } }, {})).not.toEqual(linked);

    // The firm's own class decided the single sheet: the built-in categories draw another one.
    const drawing = { sheetId: "sheet-m101", title: "M-101", sheet: { projectName: "" }, snapshotSha256: "x", renderer: "r", fontDir: join(__dirname, "../../bim-sheets/fonts") };
    const images = { load: async () => PNG };
    const firm = await renderers.sheetPdf(model, drawing, { categories: buildCategoryRegistry({ classes: firmClasses }), images });
    const builtIn = await renderers.sheetPdf(model, drawing, { categories: buildCategoryRegistry({ classes: builtinRegistry() }), images });
    expect(Buffer.from(firm.bytes).equals(Buffer.from(builtIn.bytes))).toBe(false);
  }, 120_000);

  it("refuses a picture the host can't load in the same words", async () => {
    const gone = async () => { throw new Error("No picture is stored here."); };
    for (const [name, args] of [["bim_print_sheet_pdf", { sheet: "M-101" }], ["bim_print_set_pdf", { sheets: ["M-101"] }]] as const) {
      const [here, apart] = [await host(savedDrawingsHere, gone), await host(renderers, gone)];
      const words = { refused: "The picture Firm logo.png couldn't be loaded for printing: No picture is stored here." };
      expect(await here.call(name, args)).toEqual(words);
      expect(await apart.call(name, args)).toEqual(words);
      expect(left(apart)).toEqual(NOTHING);
      await Promise.all([here.close(), apart.close()]);
    }
  }, 60_000);

  it("writes and records nothing past a limit, and says so in plain words", async () => {
    const h = await host(quick);
    expect(await h.call("bim_print_sheet_pdf", { sheet: "M-101" })).toEqual({ refused: expect.stringMatching(/^Printing the sheet ran past 0 s and was stopped\. Nothing was printed\. Show less in the sheet's views/) });
    const smaller = "Choose fewer sheets at a time, or give the 3D views on them a tighter crop box.";
    const check = `Checking how the sheets draw now ran past 0 s and was stopped. ${smaller}`;
    expect(await h.call("bim_print_set_pdf", { sheets: SHEETS })).toEqual({ refused: `Printing the set ran past 0 s and was stopped. Nothing was printed. ${smaller}` });
    expect(await h.call("bim_set_issue_status", { sheets: SHEETS })).toEqual({ refused: check });
    // Its print check comes first, so not even the revision row is saved.
    const { revision } = await h.head();
    const issued = await h.call("bim_issue_set", { name: "Permit", sheets: SHEETS, expected_revision: revision, add_revision: ROW, accept_changes_since_print: true });
    expect(issued).toEqual({ refused: `Not issued: ${check}` });
    expect((await h.head()).revision).toBe(revision);
    expect(h.reserved).toEqual([]);
    expect(left(h)).toEqual(NOTHING);
    await h.close();
  }, 60_000);

  it("refuses a different snapshot at the same revision before filing an issue", async () => {
    const h = await host({
      ...savedDrawingsHere,
      drawingSet: (current, drawing, options) => {
        const changed = executeCommand(current, { type: "set_sheet_properties", sheetId: "sheet-p101", name: "Changed in transit" });
        if (!changed.ok) throw new Error(changed.error.message);
        expect(changed.model.revision).toBe(current.revision);
        return renderers.drawingSet(changed.model, drawing, options);
      },
    });
    try {
      const { revision } = await h.head();
      const result = await h.call("bim_issue_set", { name: "Permit", sheets: ["P-101"], expected_revision: revision, accept_changes_since_print: true });
      expect(result.refused).toMatch(/does not match the captured model/);
      expect(left(h)).toEqual(NOTHING);
    } finally { await h.close(); }
  }, 120_000);

  it("does not dispatch a sheet when access ends during the firm class lookup", async () => {
    const sheetPdf = jest.fn(savedDrawingsHere.sheetPdf);
    const h = await host({ ...savedDrawingsHere, sheetPdf }, undefined, "firmClasses");
    try {
      expect(await h.call("bim_print_sheet_pdf", { sheet: "M-101" })).toEqual({ refused: expect.stringContaining("access removed") });
      expect(sheetPdf).not.toHaveBeenCalled();
      expect(left(h)).toEqual(NOTHING);
    } finally { await h.close(); }
  }, 60_000);

  it("does not dispatch an issue when access ends during Verify reservation", async () => {
    const drawingSet = jest.fn(savedDrawingsHere.drawingSet);
    const h = await host({ ...savedDrawingsHere, drawingSet }, undefined, "reserve");
    try {
      const { revision } = await h.head();
      const result = await h.call("bim_issue_set", { name: "Permit", sheets: ["P-101"], expected_revision: revision, accept_changes_since_print: true });
      expect(result.refused).toMatch(/access removed/);
      expect(drawingSet).not.toHaveBeenCalled();
      expect(left(h)).toEqual(NOTHING);
    } finally { await h.close(); }
  }, 60_000);

  it("stores nothing when the issue itself is stopped, says the revision row is saved, and finishes when asked again", async () => {
    let stop = true;
    const h = await host({
      ...savedDrawingsHere,
      sheetDigests: (...args) => renderers.sheetDigests(...args),
      drawingSet: (...args) => (stop ? quick : renderers).drawingSet(...args),
    });
    const { revision } = await h.head();
    const issue = () => h.call("bim_issue_set", { name: "Permit", sheets: SHEETS, expected_revision: revision, add_revision: ROW, accept_changes_since_print: true });
    expect(await issue()).toEqual({ refused: `Not issued: Drawing the set to issue ran past 0 s and was stopped. Nothing was written. Choose fewer sheets at a time, or give the 3D views on them a tighter crop box. Revision 1 is already saved on the sheets at Rev ${revision + 1}. To finish, issue again with the same details; it won't be added twice.` });
    expect(left(h)).toEqual(NOTHING);
    stop = false;
    const issued = await issue();
    expect(issued).toMatchObject({ status: "issued", revision: revision + 1 });
    expect(h.reserved[1]).toEqual(h.reserved[0]);
    expect(h.recorded).toHaveLength(1);
    expect((await h.revisionsOf("sheet-m101")).filter((r) => r.number === ROW.number)).toEqual([ROW]);
    expect(await issue()).toMatchObject({ status: "already_issued", issue_id: issued.issue_id, revision: revision + 1 });
    expect(h.files.filed.size).toBe(1);
    await h.close();
  }, 120_000);

  it("stops a cancelled print or check, and carries on with an approved issue", async () => {
    const h = await host(renderers);
    const gone = new AbortController();
    gone.abort();
    for (const [name, args] of [["bim_print_sheet_pdf", { sheet: "M-101" }], ["bim_print_set_pdf", { sheets: SHEETS }], ["bim_set_issue_status", { sheets: SHEETS }]] as const) {
      expect(await h.call(name, args, gone.signal)).toEqual({ refused: expect.stringMatching(/ was stopped: nobody was waiting for it any more\./) });
    }
    expect(left(h)).toEqual(NOTHING);
    const { revision } = await h.head();
    expect(await h.call("bim_issue_set", { name: "Permit", sheets: ["P-101"], expected_revision: revision, accept_changes_since_print: true }, gone.signal)).toMatchObject({ status: "issued" });
    await h.close();
  }, 60_000);

  it("checks cancellation before reading print history and keeps an issue approved through its check", async () => {
    const gone = new AbortController();
    const approved: boolean[] = [];
    const h = await host({
      ...savedDrawingsHere,
      sheetDigests: async (...args) => {
        approved.push(Boolean(args[2].approved));
        gone.abort();
        return savedDrawingsHere.sheetDigests(...args);
      },
    });
    try {
      const list = jest.spyOn(h.files, "list");
      expect(await h.call("bim_set_issue_status", { sheets: ["P-101"] }, gone.signal)).toEqual({ refused: expect.stringContaining("was waiting") });
      expect(list).not.toHaveBeenCalled();
      const { revision } = await h.head();
      expect(await h.call("bim_issue_set", { name: "Permit", sheets: ["P-101"], expected_revision: revision, accept_changes_since_print: true }, gone.signal)).toMatchObject({ status: "issued" });
      expect(approved).toEqual([false, true]);
    } finally { await h.close(); }
  }, 60_000);

  it("does not fetch pictures when the session ended while the renderer waited", async () => {
    const h = await host({
      ...savedDrawingsHere,
      drawingSet: async (...args) => {
        h.drop();
        await args[2].images?.load("f-logo");
        return savedDrawingsHere.drawingSet(...args);
      },
    });
    try {
      expect(await h.call("bim_print_set_pdf", { sheets: ["M-101"] })).toEqual({ refused: expect.stringContaining("access removed") });
      expect(h.pictures).toEqual([]);
      expect(left(h)).toEqual(NOTHING);
    } finally { await h.close(); }
  }, 60_000);

  it("stores nothing when a print is cancelled as its drawing finishes", async () => {
    const gone = new AbortController();
    const cancelling = <A extends unknown[], R>(draw: (...args: A) => Promise<R>) => async (...args: A) => { const drawn = await draw(...args); gone.abort(); return drawn; };
    const h = await host({ ...savedDrawingsHere, sheetPdf: cancelling(savedDrawingsHere.sheetPdf), drawingSet: cancelling(savedDrawingsHere.drawingSet) });
    expect(await h.call("bim_print_sheet_pdf", { sheet: "P-101" }, gone.signal)).toEqual({ refused: "Printing the sheet was stopped: nobody was waiting for it any more. Nothing was printed." });
    expect(await h.call("bim_print_set_pdf", { sheets: ["P-101"] }, gone.signal)).toEqual({ refused: "Printing the set was stopped: nobody was waiting for it any more. Nothing was printed." });
    expect(left(h)).toEqual(NOTHING);
    await h.close();
  }, 60_000);

  it("stores nothing when the caller's access ended while it was drawn", async () => {
    const closing = <A extends unknown[], R>(draw: (...args: A) => Promise<R>) => async (...args: A) => { const drawn = await draw(...args); h.drop(); return drawn; };
    const h = await host({ ...savedDrawingsHere, sheetPdf: closing(savedDrawingsHere.sheetPdf), drawingSet: closing(savedDrawingsHere.drawingSet) });
    const { revision } = await h.head();
    for (const [name, args] of [
      ["bim_print_sheet_pdf", { sheet: "P-101" }],
      ["bim_print_set_pdf", { sheets: ["P-101"] }],
      ["bim_issue_set", { name: "Permit", sheets: ["P-101"], expected_revision: revision, accept_changes_since_print: true }],
    ] as const) expect(await h.call(name, args)).toEqual({ refused: expect.stringContaining("access removed") });
    expect(left(h)).toEqual(NOTHING);
    await h.close();
  }, 60_000);

  it.each([true, false])("refuses a check or an issue when someone saves while the sheets are being checked (adding row: %s)", async (addRow) => {
    let saves = 0;
    const h = await host({
      ...savedDrawingsHere,
      sheetDigests: async (...args) => {
        const digests = await savedDrawingsHere.sheetDigests(...args);
        const other = await h.session("b");
        const saved = await other.edit({ type: "set_sheet_properties", sheetId: "sheet-p102", name: `Changed meanwhile ${++saves}` }, { idempotencyKey: `00000000-0000-4000-8000-00000000000${saves}`, baseRevision: other.model().revision });
        if (saved.status !== "saved") throw new Error(saved.message);
        other.close();
        // The save reaches every open session a moment later.
        await new Promise((next) => setTimeout(next, 100));
        return digests;
      },
    });
    expect(await h.call("bim_set_issue_status", { sheets: ["P-101"] })).toEqual({ refused: "Someone saved changes while the sheets were being checked. Check the set again." });
    const { revision } = await h.head();
    expect(await h.call("bim_issue_set", { name: "Permit", sheets: ["P-101"], expected_revision: revision, ...(addRow ? { add_revision: ROW } : {}), accept_changes_since_print: true }))
      .toEqual({ refused: `Not issued: someone saved changes while the sheets were being checked (now Rev ${revision + 1}, checked at Rev ${revision}). Review them, print again, then issue at the new revision.` });
    expect((await h.revisionsOf("sheet-p101")).filter((r) => r.number === ROW.number)).toEqual([]);
    expect(left(h)).toEqual(NOTHING);
    await h.close();
  }, 60_000);

  it("leaves the server free to answer while a set past 32 sheets prints", async () => {
    const h = await host(renderers);
    const server = createServer((_req, res) => res.end("ok"));
    await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    try {
      const sheets = setOrder(documentIndex(model).sheets).slice(0, 40).map((s) => s.number);
      let printing = true;
      const printed = h.call("bim_print_set_pdf", { sheets }).finally(() => { printing = false; });
      const waits: number[] = [];
      while (printing) {
        const asked = performance.now();
        expect(await (await fetch(url)).text()).toBe("ok");
        waits.push(performance.now() - asked);
        await new Promise((next) => setTimeout(next, 20));
      }
      expect((await printed).sheets).toHaveLength(40);
      expect(waits.length).toBeGreaterThan(50);
      // Drawn in the server's own process, one request waited for the whole set.
      expect(Math.max(...waits)).toBeLessThan(2500);
    } finally {
      server.close();
      await h.close();
    }
  }, 120_000);
});
