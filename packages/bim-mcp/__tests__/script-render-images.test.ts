/**
 * @jest-environment node
 */
import { withShowcaseFixture } from "../../bim-first-party/testing/showcase";
import { buildSheetSceneFor, DEFAULT_SETTINGS, executeCommand, withUpgradePolicy, type Command, type ModelState, type Revision, sheetViewports, type SheetReference, type ViewBackgrounds, type ViewElement } from "@permitzip/bim-kernel";
import { defineScript, documents, markups, parseScriptOutput, runScript, sliceModel } from "@permitzip/bim-script";
import { renderCoveragePlan, renderScriptRequests, resolveRenderFontFiles } from "../src/scripts/render-images";

const freshShowcase = withShowcaseFixture();

it("locates a 0.40 m² gap in a 10 m² plan and distinguishes an intentional exclusion", async () => {
  const strip = (y: number, height: number) => [{ x: 0, y }, { x: 5000, y }, { x: 5000, y: y + height }, { x: 0, y: y + height }];
  const outline = strip(0, 2000), south = strip(0, 80), north = strip(1920, 80);
  const preview = (gaps: typeof outline[], exclusions: typeof outline[] = []) => renderCoveragePlan({ outline, gaps, exclusions }, 7);
  const gap = await preview([south]);
  expect(gap?.revision).toBe(7);
  expect(gap?.png.subarray(1, 4).toString("ascii")).toBe("PNG");
  expect(gap!.png.equals((await preview([north]))!.png)).toBe(false);
  const excluded = await preview([], [south]);
  expect(gap!.png.equals(excluded!.png)).toBe(false);
  expect(excluded!.png.equals((await preview([]))!.png)).toBe(false);
});

describe("bim_run_script sheet markup PNG rendering", () => {
  it("keeps a displaced note inside a partial-read auto crop and leaves a manual crop untouched", async () => {
    let model: ModelState = { modelId: "review", revision: 0 as Revision, connections: [], elements: {}, settings: DEFAULT_SETTINGS };
    function add(command: Command) {
      const result = withUpgradePolicy(() => true, () => executeCommand(model, command));
      if (!result.ok) throw new Error(result.error.message);
      model = result.model;
    }
    add({ type: "create_sheet", sheetId: "s", number: "A-1", name: "Notes" });
    add({ type: "create_text_note", ownerId: "s", itemId: "note", at: { x: 350, y: 185 }, width: 230,
      paragraphs: Array.from({ length: 55 }, () => ({ runs: [{ text: "W".repeat(80) }] })) });
    add({ type: "add_sheet_markup", itemId: "a", sheetId: "s",
      points: [{ x: 440, y: 246 }, { x: 424, y: 246 }, { x: 400, y: 262 }],
      markup: { tool: "marker", status: "open", markupKind: "callout", note: "Verify" } });
    const script = defineScript({
      kind: "layout", reads: { kinds: ["sheet"] }, parameters: {},
      run(ctx) {
        const auto = markups.renderSheet(ctx, "s", { focusMarkupIds: ["a"], padMm: 5 });
        markups.renderSheet(ctx, "s", { regionMm: auto.regionMm! });
      },
    });
    const slice = sliceModel(model, script.manifest.reads);
    expect(slice.elements.note).toBeUndefined();
    const output = parseScriptOutput(await runScript(script, { slice, values: {}, scriptHash: "partial-crop" }));
    if (output.kind !== "edits") throw new Error("Expected sheet renders");
    const [auto, manual] = await renderScriptRequests(model, output.renders!);
    const scene = buildSheetSceneFor(model, "s", { projectName: model.modelId, includeMarkups: true });
    const [label] = scene.primitives.flatMap(p => p.kind === "stroke" && p.markupLabel ? [p.markupLabel] : []);
    expect(manual!.regionMm).toEqual(output.renders![0]!.regionMm);
    expect(auto!.regionMm).not.toEqual(manual!.regionMm);
    expect(auto!.regionMm.min.x).toBeLessThan(label!.at.x);
    expect(auto!.regionMm.min.y).toBeLessThan(label!.at.y);
    expect(auto!.regionMm.max.x).toBeGreaterThan(label!.at.x + label!.width);
    expect(auto!.regionMm.max.y).toBeGreaterThan(label!.at.y + label!.height);
    expect(auto!.regionMm.max.x - auto!.regionMm.min.x).toBeLessThan(scene.paper.x / 2);
  });

  it("renders marked showcase sheet M-101 to valid PNG buffers for agent inspection", async () => {
    const model = freshShowcase("showcase-markup-render-test");
    const script = defineScript({
      kind: "layout",
      reads: { kinds: ["sheet", "viewport", "view", "drawing_item"] },
      parameters: {},
      run(ctx) {
        const sheets = markups.sheetsWithMarkups(ctx);
        markups.renderSheet(ctx, "M-101", { focusStatus: "open", monochromeSheet: true, dpi: 96, maxPx: 1200 });
        markups.renderSheet(ctx, "M-101", { monochromeSheet: true, dpi: 72, maxPx: 1000 });
        ctx.report("sheets", sheets);
      },
    });
    const output = await runScript(script, { slice: sliceModel(model, script.manifest.reads), values: {}, scriptHash: "render-test" });
    expect(output.kind).toBe("edits");
    if (output.kind !== "edits") return;
    expect(output.renders).toHaveLength(2);

    const images = await renderScriptRequests(model, output.renders!);
    expect(images).toHaveLength(2);
    for (const img of images) {
      // Valid PNG signature: 89 50 4E 47
      expect(img.png.subarray(0, 4).toString("hex")).toBe("89504e47");
      expect(img.widthPx).toBeGreaterThan(100);
      expect(img.heightPx).toBeGreaterThan(100);
      expect(img.targetId).toBe("sheet-m101");
    }
    // Focused markup crop should have tighter region than full sheet
    const cropW = images[0]!.regionMm.max.x - images[0]!.regionMm.min.x;
    const fullW = images[1]!.regionMm.max.x - images[1]!.regionMm.min.x;
    expect(cropW).toBeLessThan(fullW);
  });

  it("honors highlightIds for model elements on both sheet and view renders", async () => {
    const model = freshShowcase("showcase-highlight-render-test");
    const firstPart = Object.values(model.elements).find((e) => e.kind === "part");
    const firstPlan = Object.values(model.elements).find((e) => e.kind === "view" && !e.deleted && e.viewType === "floor_plan");
    expect(firstPart).toBeDefined();
    expect(firstPlan).toBeDefined();
    const script = defineScript({
      kind: "layout",
      reads: { kinds: ["sheet", "viewport", "view", "drawing_item", "part"] },
      parameters: {},
      run(ctx) {
        documents.renderSheet(ctx, "M-101", { highlightIds: [firstPart!.id], dpi: 72, maxPx: 800 });
        documents.renderView(ctx, firstPlan!.id, { highlightIds: [firstPart!.id], dpi: 72, maxPx: 800 });
      },
    });
    const output = await runScript(script, { slice: sliceModel(model, script.manifest.reads), values: {}, scriptHash: "highlight-test" });
    expect(output.kind).toBe("edits");
    if (output.kind !== "edits") return;
    const images = await renderScriptRequests(model, output.renders!);
    expect(images).toHaveLength(2);
    expect(images[0]!.kind).toBe("sheet");
    expect(images[1]!.kind).toBe("view");
    for (const img of images) {
      expect(img.png.subarray(0, 4).toString("hex")).toBe("89504e47");
    }
  });

  it("loads and renders linked architectural backgrounds for both sheet viewports and standalone views", async () => {
    const model = freshShowcase("showcase-linked-bg-render-test");
    const sheet = model.elements["sheet-m101"];
    expect(sheet?.kind).toBe("sheet");
    if (!sheet || sheet.kind !== "sheet") return;
    const sheetViews = sheetViewports(model, sheet).map((v) => v.view);
    const planView = sheetViews.find((v) => v.viewType === "floor_plan") ?? sheetViews[0];
    expect(planView).toBeDefined();
    if (!planView) return;

    const makeBackground = (view: ViewElement): SheetReference => ({
      plan: {
        id: `bg-${view.id}`,
        source: { file: "Architecture.ifc", sha256: "abc123" },
        level: { name: view.props?.level ?? "L1", elevationMm: view.props?.levelElevationMm ?? 0 },
        cutHeightMm: 1200,
        bounds: { min: { x: 0, y: 0 }, max: { x: 20000, y: 15000 } },
        layers: [
          {
            id: "arch-walls",
            discipline: "architecture",
            kind: "cut",
            category: "wall",
            segments: [
              0, 0, 20000, 0,
              20000, 0, 20000, 15000,
              20000, 15000, 0, 15000,
              0, 15000, 0, 0,
              0, 7500, 20000, 7500,
              10000, 0, 10000, 15000,
            ],
          },
        ],
        labels: [{ text: "LINKED ARCH BACKGROUND", at: { x: 5000, y: 5000 } }],
      },
      pen: "heavy",
      tone: "ink",
    });

    const requests = [
      { kind: "sheet" as const, targetId: sheet.id, label: "M-101 with linked bg", dpi: 72, maxPx: 800 },
      { kind: "view" as const, targetId: planView.id, label: "Plan view with linked bg", dpi: 72, maxPx: 800 },
    ];

    const plainImages = await renderScriptRequests(model, requests);

    const requestedViewIds: string[] = [];
    const loadBackgrounds = jest.fn(async (views: readonly ViewElement[]): Promise<ViewBackgrounds> => {
      requestedViewIds.push(...views.map((v) => v.id));
      const out: Record<string, readonly SheetReference[]> = {};
      for (const v of views) out[v.id] = [makeBackground(v)];
      return out;
    });

    const bgImages = await renderScriptRequests(model, requests, { loadBackgrounds });

    // Loader called once with deduplicated views across both the sheet viewports and standalone view request
    expect(loadBackgrounds).toHaveBeenCalledTimes(1);
    expect(requestedViewIds).toContain(planView.id);
    expect(new Set(requestedViewIds).size).toBe(requestedViewIds.length);
    for (const sv of sheetViews) expect(requestedViewIds).toContain(sv.id);

    expect(bgImages).toHaveLength(2);
    expect(bgImages[0]!.png.subarray(0, 4).toString("hex")).toBe("89504e47");
    expect(bgImages[1]!.png.subarray(0, 4).toString("hex")).toBe("89504e47");
    // Background linework must produce visibly different rasterized PNG bytes for both sheet and view renders
    expect(Buffer.compare(plainImages[0]!.png, bgImages[0]!.png)).not.toBe(0);
    expect(Buffer.compare(plainImages[1]!.png, bgImages[1]!.png)).not.toBe(0);

    const hidden = requests.map(r => ({ ...r, linkedModels: false }));
    const mixed = await renderScriptRequests(model, [...requests, ...hidden], { loadBackgrounds });
    expect(mixed[2]!.png.equals(plainImages[0]!.png)).toBe(true);
    expect(mixed[3]!.png.equals(plainImages[1]!.png)).toBe(true);
    const unused = jest.fn(async () => ({}));
    await renderScriptRequests(model, hidden, { loadBackgrounds: unused });
    expect(unused).not.toHaveBeenCalled();

    // Direct `backgrounds` option also works without `loadBackgrounds`
    const directImages = await renderScriptRequests(model, [requests[1]!], {
      backgrounds: { [planView.id]: [makeBackground(planView)] },
    });
    expect(Buffer.compare(directImages[0]!.png, bgImages[1]!.png)).toBe(0);
  });

  it("auto-discovers bundled Liberation Sans fontFiles so sheet text renders without system fontconfig", async () => {
    const fonts = resolveRenderFontFiles();
    expect(fonts.length).toBeGreaterThanOrEqual(4);
    expect(fonts.some((f) => f.endsWith("LiberationSans-Regular.ttf"))).toBe(true);
    expect(fonts.some((f) => f.endsWith("LiberationSans-Bold.ttf"))).toBe(true);

    // Prove that changing a sheet's text produces visibly different PNG bytes
    // (if fonts failed to load, both renders would drop every glyph to blank and be byte-identical).
    const model = freshShowcase("showcase-font-glyph-test");
    const sheet = model.elements["sheet-m101"];
    expect(sheet && sheet.kind === "sheet").toBe(true);
    if (!sheet || sheet.kind !== "sheet") return;
    const renamedModel = {
      ...model,
      elements: {
        ...model.elements,
        "sheet-m101": { ...sheet, number: "Z-999", title: "FONT GLYPH VERIFICATION TITLE" },
      },
    };
    const req = [{ kind: "sheet" as const, targetId: "sheet-m101", label: "Title check", dpi: 96, maxPx: 1200 }];
    const [orig] = await renderScriptRequests(model, req);
    const [renamed] = await renderScriptRequests(renamedModel, req);
    expect(orig).toBeDefined();
    expect(renamed).toBeDefined();
    expect(Buffer.compare(orig!.png, renamed!.png)).not.toBe(0);
  });
});
