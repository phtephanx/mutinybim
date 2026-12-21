// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * `documents.diagram({ kind: "air_schematic", maxWidthMm })` fits the schematic, and
 * `documents.printedSize` reports the fitted size: the drawing plus its 8 mm margin each side.
 * `compact`, `sheetCount` / `sheetIndex`, `hints.title` and `hints.notes` all reach the drawing.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import { defineScript, documents, runScript, searchReference, sliceModel, KIT_EXAMPLES, type PrintedSize } from "../src";

installFirstPartyAddOns();
const showcase = createShowcaseDemoModel("air-fit-printed-size");
/** Showcase sheet M-217's own supply system: every other air system is hidden. */
const SYSTEM = "sys-m217-supply";
const hidden = Object.values(showcase.elements).filter((el) => el.kind === "mep_system" && el.domain === "duct" && el.id !== SYSTEM).map((el) => el.id);
const hints = { systemKinds: ["supply_air"], hidden };

async function runOn(run: (ctx: Parameters<Parameters<typeof defineScript>[0]["run"]>[0]) => void) {
  const script = defineScript({ kind: "layout", reads: { all: true }, parameters: {}, notes: { publicNote: "Measure the supply air schematic fitted to a sheet." }, run });
  // The slice carries what a current model server stores, so the run may save a diagram view.
  return runScript(script, { slice: sliceModel(showcase, script.manifest.reads, [], SERVER_FEATURES), values: {}, scriptHash: "air-fit-printed-size" });
}

describe("documents.printedSize on a fitted air schematic", () => {
  it("reports the fitted size: the width asked plus the margin, where the same drawing is wider as drawn", async () => {
    let asDrawn: PrintedSize | undefined;
    let fitted: PrintedSize | undefined;
    let compact: PrintedSize | undefined;
    let second: PrintedSize | undefined;
    let titled: PrintedSize | undefined;
    const out = await runOn((ctx) => {
      asDrawn = documents.printedSize(ctx, documents.diagram(ctx, { name: "As drawn", kind: "air_schematic", hints }));
      fitted = documents.printedSize(ctx, documents.diagram(ctx, { name: "Fitted", kind: "air_schematic", maxWidthMm: 300, hints }));
      compact = documents.printedSize(ctx, documents.diagram(ctx, { name: "Compact", kind: "air_schematic", compact: true, hints }));
      second = documents.printedSize(ctx, documents.diagram(ctx, { name: "Sheet 2", kind: "air_schematic", sheetCount: 2, sheetIndex: 2, hints }));
      titled = documents.printedSize(ctx, documents.diagram(ctx, { name: "Titled", kind: "air_schematic", hints: { ...hints, title: "Supply air", notes: ["Balance every damper."] } }));
    });
    expect(out.kind).not.toBe("error");
    expect(asDrawn?.scale).toBeNull();
    expect(asDrawn!.widthMm).toBeGreaterThan(600);
    // The drawing is at most 300 mm; its frame adds 8 mm on each side.
    expect(fitted!.widthMm).toBeLessThanOrEqual(316);
    expect(fitted!.widthMm).toBeGreaterThan(150);
    expect(compact!.widthMm).toBeLessThan(asDrawn!.widthMm * 0.7);
    expect(second!.widthMm).toBeLessThan(asDrawn!.widthMm);
    // A title over it and two lines of notes under it make the frame taller, not wider.
    expect(titled!.heightMm).toBeGreaterThan(asDrawn!.heightMm + 15);
    expect(titled!.widthMm).toBeCloseTo(asDrawn!.widthMm, 1);
  });

  it("is found by a search for fitting an air schematic to a sheet", () => {
    for (const query of ["air schematic too wide for the sheet", "air schematic maxWidthMm", "air schematic title and notes"]) {
      const hits = searchReference(query);
      expect(JSON.stringify(hits)).toMatch(/air-schematic-fit|documents\.diagram/);
    }
    expect(KIT_EXAMPLES.some((x) => x.name === "air-schematic-fit")).toBe(true);
  });
});
