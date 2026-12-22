/**
 * @jest-environment node
 *
 * The opt-in drawing tools (`bim_render_view_image`, `bim_render_sheet_image`,
 * `bim_print_view_pdf`) draw in a process apart on a server
 * (`savedDrawingsApart`), with the same answers byte for byte, the same limits
 * as a script's pictures, and nothing handed over once the model server has
 * closed the caller's connection.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { builtinCategoryRegistry, builtinRegistry, buildCategoryRegistry, type ModelState } from "@permitzip/bim-kernel";
import { savedDrawingsApart, savedDrawingsHere, ViewRenderers, type BimCaller, type SavedDrawings } from "@permitzip/bim-mcp";
import { startInMemoryModelServer } from "@permitzip/bim-mcp/local";
import { AgentSession } from "@permitzip/bim-sync";
import { localRenderToolsHost } from "../src/drawings/local";
import { registerBimRenderTools } from "../src/drawings/render";
import { NOTE_FONTS_DIR } from "../src/views/views";
import { loadSolidEngine } from "../../bim-mcp/src/render/solid-engine";

const PROJECT = "00000000-0000-4000-8000-000000000001";
type Handler = (args: Record<string, unknown>, extra: unknown) => Promise<{ isError?: boolean; content: { type: string; text?: string; data?: string }[] }>;

describe("the opt-in drawing tools, apart", () => {
  const renderers = new ViewRenderers({ timeoutMs: 110_000 });
  const models = startInMemoryModelServer();
  let model: ModelState;
  let dir: string;
  let drop: (() => void) | undefined;
  const stored: Buffer[] = [];

  beforeAll(async () => {
    await loadSolidEngine();
    model = createShowcaseDemoModel("drawings");
    await models.seed(model);
    dir = mkdtempSync(join(tmpdir(), "drawings-apart-"));
  }, 120_000);
  afterAll(() => {
    renderers.close();
    rmSync(dir, { recursive: true, force: true });
  });

  /** One tool as a host with these `drawings` registers it. */
  const tool = (name: string, drawings: SavedDrawings | undefined, signal: AbortSignal = new AbortController().signal) => {
    const handlers = new Map<string, Handler>();
    const server = { registerTool: (id: string, _config: unknown, handler: Handler) => handlers.set(id, handler) } as unknown as McpServer;
    const caller: BimCaller = {
      open: (modelId: string) => AgentSession.open({
        url: models.url, token: "local", modelId,
        actor: { kind: "agent", id: "a", name: "Agent" },
        socketFactory: (url, handlersOf) => {
          drop = () => handlersOf.onClose("access removed");
          return models.socketFactory(url, handlersOf);
        },
      }),
    } as unknown as BimCaller;
    registerBimRenderTools(server, async () => caller, {
      ...localRenderToolsHost(dir), drawings,
      storeSheetPdf: async (_extra, _project, _path, bytes) => { stored.push(Buffer.from(bytes)); return { downloadUrl: "file:///view.pdf", expiresInSeconds: 300 }; },
    });
    return (args: Record<string, unknown>) => handlers.get(name)!({ project_id: PROJECT, model_id: "drawings", ...args }, { signal });
  };

  it("draws apart unless the host says otherwise", () => {
    expect(localRenderToolsHost(dir).drawings).toBe(savedDrawingsApart);
  });

  it("answers the same, picture for picture and byte for byte", async () => {
    const someParts = Object.values(model.elements).filter((e) => e.kind === "part").slice(0, 3).map((e) => String(e.id));
    for (const [name, args] of [
      ["bim_render_view_image", { view: "view-mech-l1", highlight_ids: [...someParts, "nothing"], focus_ids: someParts }],
      ["bim_render_view_image", { view: "view-mech-l1", region_ft: { min: { x: 0, y: 0 }, max: { x: 30, y: 20 } }, focus_ids: someParts }],
      ["bim_render_view_image", { view: "view-3d-studio-table", max_px: 700 }],
      ["bim_render_sheet_image", { sheet: "M-101", highlight_ids: someParts, monochrome: true }],
      ["bim_render_sheet_image", { sheet: "M-101", region_in: { min: { x: 1, y: 1 }, max: { x: 12, y: 9 } } }],
    ] as const) {
      const here = await tool(name, savedDrawingsHere)(args);
      const apart = await tool(name, renderers)(args);
      expect(here.content.map((c) => c.type)).toEqual(["text", "image"]);
      expect(apart).toEqual(here);
    }
    stored.length = 0;
    const here = await tool("bim_print_view_pdf", savedDrawingsHere)({ view: "view-mech-l1" });
    const apart = await tool("bim_print_view_pdf", renderers)({ view: "view-mech-l1" });
    expect(JSON.parse(here.content[0]!.text!)).toMatchObject({ status: "printed", view: "Level 1 — Mechanical HVAC Plan" });
    expect(apart).toEqual(here);
    expect(stored).toHaveLength(2);
    expect(stored[1]!.equals(stored[0]!)).toBe(true);
  }, 120_000);

  it("draws a firm's own classes the same", async () => {
    // A firm class hidden in one view: the built-in categories don't know it, so only a renderer given the firm's classes hides it.
    const classes = builtinRegistry().extend()
      .addClass({ id: "firm.diffuser", label: "Firm diffuser", discipline: "mechanical", parent: "mep.air_terminal", recognize: { partCategories: ["air_terminal"] }, source: "library:firm@1" })
      .build();
    const categories = buildCategoryRegistry({ classes });
    const view = model.elements["view-mech-l1"];
    if (view?.kind !== "view") throw new Error("The Showcase has no mechanical plan");
    // Its view template would decide the categories otherwise.
    const { viewTemplateId: _template, ...props } = view.props ?? {};
    const styled: ModelState = { ...model, elements: { ...model.elements, [view.id]: { ...view, props: { ...props, categoryOverrides: { "firm.diffuser": { visible: false } } } } } };
    const drawing = { kind: "view", viewId: "view-mech-l1", backgrounds: [], dpi: 100, maxPx: 900, fontDir: NOTE_FONTS_DIR, highlightIds: [], focusIds: [] } as const;
    const here = await savedDrawingsHere.image(styled, drawing, { categories });
    const apart = await renderers.image(styled, drawing, { categories });
    const builtIn = await renderers.image(styled, drawing, { categories: builtinCategoryRegistry() });
    expect(apart.image.png.equals(here.image.png)).toBe(true);
    expect(builtIn.image.png.equals(here.image.png)).toBe(false);
  }, 120_000);

  it("says a limit or a cancelled call in plain words", async () => {
    const quick = new ViewRenderers({ timeoutMs: 1 });
    const late = await tool("bim_render_sheet_image", quick)({ sheet: "M-101" });
    expect(late.isError).toBe(true);
    expect(late.content[0]!.text).toMatch(/The drawing ran past 0 s and was stopped\. Show less in the view: a tighter crop box, or fewer elements\.|busy with other drawings/);
    const gone = new AbortController();
    gone.abort();
    const stopped = await tool("bim_print_view_pdf", renderers, gone.signal)({ view: "view-mech-l1" });
    expect(stopped.isError).toBe(true);
    expect(stopped.content[0]!.text).toContain("nobody was waiting for it any more");
    quick.close();
  }, 60_000);

  it("hands nothing over when the caller's access ended while it was drawn", async () => {
    const drawings: SavedDrawings = {
      ...savedDrawingsHere,
      image: async (...args) => {
        const drawn = await savedDrawingsHere.image(...args);
        drop?.();
        return drawn;
      },
      viewPdf: async (...args) => {
        const drawn = await savedDrawingsHere.viewPdf(...args);
        drop?.();
        return drawn;
      },
    };
    for (const [name, args] of [["bim_render_view_image", { view: "view-mech-l1" }], ["bim_render_sheet_image", { sheet: "M-101" }], ["bim_print_view_pdf", { view: "view-mech-l1" }]] as const) {
      const answer = await tool(name, drawings)(args);
      expect(answer.isError).toBe(true);
      expect(answer.content).toHaveLength(1);
      expect(answer.content[0]!.text).toContain("access removed");
    }
  }, 60_000);
});
