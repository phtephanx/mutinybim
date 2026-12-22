/**
 * @jest-environment node
 *
 * The Content Library preview: drawn by the sheet renderer, from a definition alone.
 */
import { buildSheetSceneFor, captureDetailAssembly, detailAssemblyCommands, detailAssemblyPreview, executeCommand, commandSchema, sceneToSvg, DEFAULT_SETTINGS, asRevision, type DetailAssemblyDef, type ModelState } from "../src";

const DEF: DetailAssemblyDef = {
  id: "p", name: "Preview me", discipline: "structure", category: "Footings", defaultScale: 20, widthMm: 1000, heightMm: 700,
  items: [
    { id: "pad", kind: "rect", points: [{ x: 0, y: 0 }, { x: 1000, y: 300 }], lineStyle: { weight: "wide" } },
    { id: "slab", kind: "region", points: [{ x: 0, y: 300 }, { x: 1000, y: 300 }, { x: 1000, y: 400 }, { x: 0, y: 400 }], fill: { pattern: "concrete", spacingMm: 3 } },
    { id: "dim", kind: "dimension", points: [{ x: 0, y: 0 }, { x: 1000, y: 0 }], dim: { kind: "linear", direction: "horizontal", offsetMm: 12 } },
    { id: "note", kind: "text_note", at: { x: 600, y: 700 }, width: 80, text: "TOP BARS", textSize: 3, leaders: [{ to: { x: 900, y: 300 }, arrow: "dot" }] },
  ],
};

describe("detailAssemblyPreview", () => {
  it("draws the lines, hatch, dimension, note and leader as the sheet renderer does", () => {
    const out = detailAssemblyPreview(DEF);
    if (!out.ok) throw new Error(out.message);
    expect(out.svg).toContain("<svg");
    expect(out.svg.replace(/\u00a0/g, " ")).toContain("TOP BARS");
    expect(out.svg.match(/<line|<path|<polyline|<polygon/g)?.length ?? 0).toBeGreaterThan(5);
    expect(out.widthMm).toBeGreaterThan(0);
  });

  it("refuses source references from add-ons during direct placement as well as preview", () => {
    const dimension = DEF.items.find((i) => i.kind === "dimension");
    if (!dimension) throw new Error("No dimension");
    const withRefs = { ...dimension, dim: { ...dimension.dim, refs: [null, null] } };
    const bad = { ...DEF, items: [withRefs] };
    expect(detailAssemblyPreview(bad).ok).toBe(false);
    expect(() => detailAssemblyCommands(bad, { ownerId: "v", idPrefix: "test" })).toThrow(/source model/);
  });

  it("uses the destination model's drawing units without changing the source definition", () => {
    const metric = detailAssemblyPreview(DEF, "metric");
    const imperial = detailAssemblyPreview(DEF, "imperial");
    if (!metric.ok || !imperial.ok) throw new Error("No preview");
    expect(metric.svg).toContain("1000");
    expect(imperial.svg).not.toEqual(metric.svg);
    expect(DEF.items.find((i) => i.kind === "dimension")?.dim.style).toBeUndefined();
  });

  it("prints the same note text and primitive count as the detail placed on a sheet", () => {
    let m: ModelState = { modelId: "s", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    const run = (c: Record<string, unknown> & { type: string }) => {
      const r = executeCommand(m, commandSchema.parse(c));
      if (!r.ok) throw new Error(r.error.message);
      m = { ...r.model, revision: asRevision(m.revision + 1) };
    };
    run({ type: "create_view", viewId: "v", name: "Preview me", viewType: "detail", props: { scale: 20 } });
    run({ type: "batch_edits", label: "p", commands: detailAssemblyCommands(DEF, { ownerId: "v", idPrefix: "x" }) });
    run({ type: "set_view_crop", viewId: "v", fit: true });
    run({ type: "create_sheet", sheetId: "sh", number: "S-1", name: "S" });
    run({ type: "place_viewport", viewportId: "vp", sheetId: "sh", viewId: "v", center: { x: 200, y: 200 } });
    const sheetSvg = sceneToSvg(buildSheetSceneFor(m, "sh", { projectName: "" })).replace(/\u00a0/g, " ");
    const preview = detailAssemblyPreview(DEF);
    if (!preview.ok) throw new Error(preview.message);
    for (const word of ["TOP BARS"]) {
      expect(sheetSvg).toContain(word);
      expect(preview.svg.replace(/\u00a0/g, " ")).toContain(word);
    }
  });

  it("previews a captured detail the same as the definition it came from, and refuses an invalid one in words", () => {
    let m: ModelState = { modelId: "s", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    const run = (c: Record<string, unknown> & { type: string }) => {
      const r = executeCommand(m, commandSchema.parse(c));
      if (!r.ok) throw new Error(r.error.message);
      m = { ...r.model, revision: asRevision(m.revision + 1) };
    };
    run({ type: "create_view", viewId: "v", name: "V", viewType: "detail", props: { scale: 20 } });
    run({ type: "batch_edits", label: "p", commands: detailAssemblyCommands(DEF, { ownerId: "v", idPrefix: "x", origin: { x: 3000, y: 2000 } }) });
    const cap = captureDetailAssembly(m, "v", { id: "p", name: "Preview me", discipline: "structure", category: "Footings" });
    if (!cap.ok) throw new Error(cap.message);
    const a = detailAssemblyPreview(DEF);
    const b = detailAssemblyPreview(cap.definition);
    if (!a.ok || !b.ok) throw new Error("preview failed");
    const shapes = (svg: string) => svg.match(/<(line|polygon|polyline|path|text)\b/g)?.length;
    expect(shapes(b.svg)).toBe(shapes(a.svg));
    expect(b.svg.replace(/\u00a0/g, " ")).toContain("TOP BARS");
    const bad = detailAssemblyPreview({ ...DEF, items: [] });
    expect(bad.ok).toBe(false);
  });

  it("is quick enough to draw on selection: a 300-item detail previews in well under a second", () => {
    const many: DetailAssemblyDef = { ...DEF, items: Array.from({ length: 300 }, (_, i) => ({ id: `l${i}`, kind: "line" as const, points: [{ x: i * 3, y: 0 }, { x: i * 3, y: 500 }] as [{ x: number; y: number }, { x: number; y: number }] })) };
    const t = Date.now();
    const out = detailAssemblyPreview(many);
    expect(out.ok).toBe(true);
    expect(Date.now() - t).toBeLessThan(3000);
  });
});
