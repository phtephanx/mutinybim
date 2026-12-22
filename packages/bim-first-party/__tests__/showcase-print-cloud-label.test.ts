/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
/**
 * The height of the Print 105 finish can be read on every ceiling plan that shows it:
 * clear of troffer F2-9 below it, and of every other word on the sheet.
 *
 * Fails when the height prints at the middle of the finish, under the troffer.
 */
import { asElementId, buildSheetSceneFor, frameForViewport, sheetViewports, type Primitive } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel, showcaseInUnits } from "../src/seed";

interface Box { readonly minX: number; readonly minY: number; readonly maxX: number; readonly maxY: number }
type Text = Extract<Primitive, { kind: "text" }>;

const GAP_MM = 0.5;
const words = (t: Text) => t.text.replace(/\s/gu, " ");

/** Text size is the height of a capital. A letter is read 0.85 of that wide, a little more than these labels print. */
function textBox(t: Text): Box {
  const w = t.text.length * t.size * 0.85;
  const h = t.size * 0.75;
  const left = t.anchor === "start" ? 0 : t.anchor === "middle" ? w / 2 : w;
  return t.rotate
    ? { minX: t.at.x - h, minY: t.at.y - w, maxX: t.at.x + h, maxY: t.at.y + w }
    : { minX: t.at.x - left, minY: t.at.y - h, maxX: t.at.x - left + w, maxY: t.at.y + h };
}

const near = (a: Box, b: Box) => a.minX < b.maxX + GAP_MM && a.maxX > b.minX - GAP_MM && a.minY < b.maxY + GAP_MM && a.maxY > b.minY - GAP_MM;

const showcase = createShowcaseDemoModel("showcase-print-cloud-label");

describe.each([["imperial", "CLOUD 8'-10\""], ["metric", "CLOUD 2 700 mm"]] as const)("the Print 105 finish height in %s", (units, label) => {
  const model = showcaseInUnits(showcase, units);

  it.each([["A-104", 1], ["E-102", 2], ["E-203", 1]] as const)("is clear of F2-9 and other labels on %s", (number, plans) => {
    const sheet = Object.values(model.elements).find((el) => el.kind === "sheet" && !el.deleted && el.number === number);
    const troffer = model.elements[asElementId("lt-8")];
    if (sheet?.kind !== "sheet" || troffer?.kind !== "part") throw new Error(`Missing ${number} or F2-9`);
    const texts = buildSheetSceneFor(model, sheet.id, { projectName: "Showcase" }).primitives.filter((p): p is Text => p.kind === "text");
    const labels = texts.filter((t) => words(t) === label);
    expect(labels).toHaveLength(plans);
    if (number === "A-104") {
      const studio = texts.filter((t) => words(t) === (units === "imperial" ? "CLOUD 9'-6\"" : "CLOUD 2 896 mm"));
      expect(studio).toHaveLength(1);
      for (const word of ["DESIGN STUDIO", "104", "PRINT / PLOTTER", "105"]) {
        const room = texts.filter((t) => words(t) === word);
        expect(room).toHaveLength(1);
        expect(near(textBox(room[0]!), textBox(studio[0]!))).toBe(false);
      }
    }

    // A 2 ft by 4 ft troffer, as each plan on the sheet draws it.
    const troffers = sheetViewports(model, sheet).filter(({ view }) => view.viewType === "ceiling_plan").map(({ viewport, view }): Box => {
      const f = frameForViewport(model, viewport, view);
      const x = f.center.x + (troffer.position.x - f.modelCenter.x) / f.scale;
      const y = f.center.y - (troffer.position.y - f.modelCenter.y) / f.scale;
      return { minX: x - 609.6 / f.scale, maxX: x + 609.6 / f.scale, minY: y - 304.8 / f.scale, maxY: y + 304.8 / f.scale };
    });
    expect(troffers).toHaveLength(plans);

    for (const t of labels) {
      const box = textBox(t);
      expect(troffers.filter((b) => near(box, b))).toEqual([]);
      expect(texts.filter((o) => o !== t && near(box, textBox(o))).map(words)).toEqual([]);
      // It stays with its own ceiling: within 15 mm of the troffer under it.
      expect(Math.min(...troffers.map((b) => Math.hypot(t.at.x - (b.minX + b.maxX) / 2, t.at.y - (b.minY + b.maxY) / 2)))).toBeLessThan(15);
    }
  });
});
