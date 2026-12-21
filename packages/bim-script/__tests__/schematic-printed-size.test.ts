// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * `documents.printedSize` tells a script the size a view prints at before it is placed, and the
 * frame it prints in after. A live schematic isn't drawn to a scale: it reports `scale: null` and
 * the same size at any scale asked, and `documents.place` refuses a drawing scale for it in words.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { frameForViewport, type Viewport, type ViewElement } from "@permitzip/bim-kernel";
import { defineScript, documents, runScript, searchReference, sliceModel, units, type PrintedSize } from "../src";

installFirstPartyAddOns();
const showcase = createShowcaseDemoModel("printed-size");

async function runOn(run: (ctx: Parameters<Parameters<typeof defineScript>[0]["run"]>[0]) => void) {
  const script = defineScript({ kind: "layout", reads: { all: true }, parameters: {}, run });
  return runScript(script, { slice: sliceModel(showcase, script.manifest.reads, []), values: {}, scriptHash: "printed-size" });
}

describe("documents.printedSize", () => {
  it("reports a placed schematic's printed frame with no scale, and the same size at any scale asked", async () => {
    let placed: PrintedSize | undefined;
    let at8: PrintedSize | undefined;
    let plan48: PrintedSize | undefined;
    let plan96: PrintedSize | undefined;
    const out = await runOn((ctx) => {
      placed = documents.printedSize(ctx, "view-diag-hvac-system");
      at8 = documents.printedSize(ctx, "HVAC System Schematic", 8);
      plan48 = documents.printedSize(ctx, "view-plan-l1", 48);
      plan96 = documents.printedSize(ctx, "view-plan-l1", 96);
      ctx.report("printed sizes", { placed, at8, plan48, plan96 });
    });
    expect(out.kind).not.toBe("error");
    const vp = showcase.elements["vp-diag-hvac-system"] as Viewport;
    const frame = frameForViewport(showcase, vp, showcase.elements["view-diag-hvac-system"] as ViewElement);
    expect(placed).toMatchObject({ viewId: "view-diag-hvac-system", scale: null, widthMm: 462.4, heightMm: 420.89 });
    expect(placed?.placed).toEqual({
      viewportId: "vp-diag-hvac-system",
      sheetId: "sheet-m202",
      box: { xMm: Math.round((frame.center.x - frame.size.x / 2) * 100) / 100, yMm: Math.round((frame.center.y - frame.size.y / 2) * 100) / 100, widthMm: 462.4, heightMm: 420.89 },
    });
    expect(at8).toMatchObject({ scale: null, widthMm: 462.4, heightMm: 420.89 });
    expect(plan48?.scale).toBe(48);
    expect(plan96?.scale).toBe(96);
    expect(plan96!.widthMm).toBeCloseTo(plan48!.widthMm / 2, 0);
  });

  it("documents.place refuses a drawing scale for a live schematic, naming the size it prints at", async () => {
    await expect(
      runOn((ctx) => {
        const sheet = documents.sheet(ctx, { number: "T-904", name: "Scale refusal" });
        documents.place(ctx, sheet, "view-m213-unit-a-schematic", { x: units.mm(300), y: units.mm(200) }, 8);
      }),
    ).rejects.toThrow(/live diagram: it isn't drawn to a scale, so it can't print at 1 1\/2" = 1'-0"\. It prints at its own size, 12 7\/8" x 5 9\/16"/);
  });

  it("is found by a search for fitting a schematic to a sheet", () => {
    for (const query of ["fit a schematic to a sheet", "diagram scale", "schematic printed size"]) {
      const hits = searchReference(query, 5).map((h) => h.name);
      expect(hits).toContain("documents.printedSize");
    }
  });
});
