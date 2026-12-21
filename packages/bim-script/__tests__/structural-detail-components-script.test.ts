/**
 * @jest-environment node
 *
 * Structural detail components through the script kit: `drafting.catalog`
 * lists the `structural.*` ids with their options; `drafting.component`
 * stores options (lengths from Measures, choices as text) and refuses bad
 * ones in plain words before anything is staged; the reference finds the
 * new components; and the `precast-connection-details` example runs clean,
 * draws its weld labels and prints black on white on S-505.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import {
  DEFAULT_SETTINGS,
  buildSheetSceneFor,
  buildViewScene,
  executeCommand,
  sceneToSvg,
  withUpgradePolicy,
  type Command,
  type DrawingItem,
  type ModelState,
  type Revision,
  type Sheet,
} from "@permitzip/bim-kernel";
import { PROTOCOL_FEATURES } from "@permitzip/bim-sync";
import { KIT_ENTRIES, checkScriptSource, defineScript, drafting, kitExample, runScript, searchReference, sliceModel, units } from "../src";
import precastScript from "../examples/precast-connection-details";

installFirstPartyAddOns();

const FEATURES = Object.values(PROTOCOL_FEATURES);

function emptyModel(): ModelState {
  return { modelId: "structural-details-test", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
}

function applyOutput(base: ModelState, output: Awaited<ReturnType<typeof runScript>>): ModelState {
  if (output.kind !== "edits") throw new Error("Expected edits output");
  const features = new Set<string>(FEATURES);
  let cur = base;
  for (const batch of output.batches) {
    const r = withUpgradePolicy((f) => features.has(f), () => executeCommand(cur, batch as Command));
    if (!r.ok) throw new Error(`Batch failed: ${r.error.message}`);
    cur = r.model;
  }
  return cur;
}

const run = (body: Parameters<typeof defineScript>[0]["run"], model = emptyModel()) =>
  runScript(defineScript({ kind: "layout", reads: {}, parameters: {}, run: body }), { slice: sliceModel(model, {}, [], FEATURES), values: {}, scriptHash: "structural-components" });

describe("structural detail components in the script kit", () => {
  it("catalog lists every structural component with its options (lengths in inches)", async () => {
    const out = await run((ctx) => {
      const cat = drafting.catalog(ctx);
      ctx.report("cat", cat.components.filter((c) => c.id.startsWith("structural.")));
    });
    const rows = out.report?.find((r) => r.label === "cat")?.value as { id: string; options?: { name: string; kind: string; default: unknown; minIn?: number; values?: string[] }[] }[];
    expect(rows).toHaveLength(14);
    expect(rows.find((r) => r.id === "structural.step_symbol")?.options).toMatchObject([
      { name: "label", kind: "text", default: "STEP" },
      { name: "crossLine", kind: "flag", default: true },
    ]);
    const hss = rows.find((r) => r.id === "structural.hss_section");
    expect(hss?.options?.find((o) => o.name === "wall")).toMatchObject({ kind: "length", default: 0.25, minIn: 0.125 });
    expect(rows.find((r) => r.id === "structural.rebar_hook")?.options?.find((o) => o.name === "hook")).toMatchObject({ kind: "choice", values: ["90", "180"], default: "90" });
    expect(rows.every((r) => (r.options?.length ?? 0) > 0)).toBe(true);
  });

  it("stores options: a Measure as mm, a number for a choice as its text", async () => {
    const out = await run((ctx) => {
      const v = drafting.view(ctx, { name: "Options", scale: 8 });
      drafting.component(ctx, { view: v, symbol: "structural.hss_section", at: { x: units.in(0), y: units.in(0) }, options: { wall: units.in(0.375) }, id: "hss" });
      drafting.component(ctx, { view: v, symbol: "structural.rebar_hook", at: { x: units.in(0), y: units.in(10) }, options: { bar: "#6", hook: 180 }, id: "hook" });
      drafting.component(ctx, { view: v, symbol: "structural.embed_plate", at: { x: units.in(20), y: units.in(0) }, options: { studs: 3 }, id: "embed" });
    });
    const model = applyOutput(emptyModel(), out);
    expect((model.elements.hss as DrawingItem).component?.options).toEqual({ wall: 9.525 });
    expect((model.elements.hook as DrawingItem).component?.options).toEqual({ bar: "#6", hook: "180" });
    expect((model.elements.embed as DrawingItem).component?.options).toEqual({ studs: 3 });
  });

  it.each([
    ["metric", "1 mm; give a length from 4 mm to 25 mm"],
    ["imperial", '0.039"; give a length from 0\'-0 1/8" to 0\'-1"'],
  ] as const)("uses the model's %s units for length refusals before staging", async (unitSystem, message) => {
    const model = emptyModel();
    await expect(run((ctx) => {
      const view = drafting.view(ctx, { name: "Thickness", scale: 8 });
      drafting.component(ctx, { view, symbol: "structural.hss_section", at: { x: units.in(0), y: units.in(0) }, options: { wall: units.mm(1) } });
    }, { ...model, settings: { ...model.settings, unitSystem } })).rejects.toThrow(message);
  });

  it("refuses bad options in plain words before anything is staged", async () => {
    const place = (options: Record<string, unknown>) =>
      run((ctx) => {
        const v = drafting.view(ctx, { name: "Bad", scale: 8 });
        drafting.component(ctx, { view: v, symbol: "structural.embed_plate", at: { x: units.in(0), y: units.in(0) }, options: options as never });
      });
    await expect(place({ studs: 12 })).rejects.toThrow('Option "studs" (Studs in this row) of "structural.embed_plate" can\'t be 12; give a whole number from 1 to 8.');
    await expect(place({ thickness: 0.5 })).rejects.toThrow('option "thickness" of "structural.embed_plate" is a length; pass units.in(…) or units.mm(…), not 0.5.');
    await expect(place({ studs: units.in(2) })).rejects.toThrow("is not a length; pass a whole number");
    await expect(place({ colour: "red" })).rejects.toThrow('has no option "colour"');
    await expect(
      run((ctx) => {
        const v = drafting.view(ctx, { name: "Bad", scale: 8 });
        drafting.component(ctx, { view: v, symbol: "flow_arrow", at: { x: units.in(0), y: units.in(0) }, options: { bar: "#5" } });
      }),
    ).rejects.toThrow('Detail component "flow_arrow" takes no options');
  });

  it("the reference finds the structural components and the example, and its example checks clean", () => {
    const entry = KIT_ENTRIES.find((e) => e.name === "drafting.component");
    expect(entry?.signature).toContain("options?:");
    expect(checkScriptSource(entry!.example)).toEqual([]);
    for (const q of ["weld symbol", "bearing pad precast", "rebar hook", "embed plate headed stud"]) expect([q, searchReference(q).slice(0, 5).some((h) => h.name === "drafting.component")]).toEqual([q, true]);
    expect(kitExample("precast-connection-details")?.source).toContain("structural.weld_symbol");
  });

  it("runs precast-connection-details clean: QA passes, the weld labels draw, the sheet prints black on white", async () => {
    const slice = sliceModel(emptyModel(), precastScript.manifest.reads, [], FEATURES);
    const out = await runScript(precastScript, { slice, values: {}, scriptHash: "precast-details" });
    const report = out.report?.find((r) => r.label === "Precast connection detail")?.value as { structuralComponents: number; qa: { ok: boolean; issues: string[] } };
    expect(report.structuralComponents).toBe(14);
    expect(report.qa.issues).toEqual([]);
    expect(report.qa.ok).toBe(true);
    const model = applyOutput(emptyModel(), out);
    const view = Object.values(model.elements).find((e) => e.kind === "view" && e.name === "TYP. DT STEM BEARING AT IT LEDGE");
    const prims = buildViewScene(model, view!.id).scene.primitives;
    const texts = prims.flatMap((p) => (p.kind === "text" ? [p.text] : []));
    expect(texts).toEqual(expect.arrayContaining(["1/4", "3", "TYP."]));
    const sheet = Object.values(model.elements).find((e): e is Sheet => e.kind === "sheet" && e.number === "S-505");
    const svg = sceneToSvg(buildSheetSceneFor(model, sheet!.id, { projectName: "Precast" }), { monochrome: true });
    expect(svg).toContain("PRECAST CONNECTION DETAILS");
    const colours = new Set([...svg.matchAll(/(?:fill|stroke)="(#[0-9a-fA-F]{3,6})"/g)].map((m) => m[1]!.toLowerCase()));
    // Paper stays black on white (greys for tone and poché are allowed; no theme colour).
    for (const c of colours) expect([c, /^#([0-9a-f]{2})\1\1$|^#([0-9a-f])\2\2$/.test(c)]).toEqual([c, true]);
  });
});
