/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
/**
 * The D102 resize note and the fire rating note on Showcase sheet A-103 print in
 * clear space: off every view and schedule frame, and off everything else the
 * sheet prints.
 *
 * Fails at the notes' first positions, (55, 529) and (347, 400), across the door schedule.
 */
import { buildSheetSceneFor, frameForViewport, sheetViewports, type Primitive } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel, showcaseInUnits } from "../src/seed";

interface Box { readonly minX: number; readonly minY: number; readonly maxX: number; readonly maxY: number }

const GAP_MM = 2;

/** What a primitive covers on paper. Text is read as wide as its letters can be, so a near miss counts as a hit. */
function inkBox(p: Primitive): Box {
  if (p.kind === "circle") return { minX: p.at.x - p.r, minY: p.at.y - p.r, maxX: p.at.x + p.r, maxY: p.at.y + p.r };
  if (p.kind === "text") {
    const w = p.text.length * p.size;
    const left = p.anchor === "start" ? 0 : p.anchor === "middle" ? w / 2 : w;
    return p.rotate
      ? { minX: p.at.x - w, minY: p.at.y - w, maxX: p.at.x + w, maxY: p.at.y + w }
      : { minX: p.at.x - left, minY: p.at.y - p.size, maxX: p.at.x - left + w, maxY: p.at.y + p.size };
  }
  const points = p.kind === "line" ? [p.a, p.b] : p.kind === "rect" ? [p.at, { x: p.at.x + p.size.x, y: p.at.y + p.size.y }] : p.points;
  return {
    minX: Math.min(...points.map((q) => q.x)), minY: Math.min(...points.map((q) => q.y)),
    maxX: Math.max(...points.map((q) => q.x)), maxY: Math.max(...points.map((q) => q.y)),
  };
}

const showcase = createShowcaseDemoModel("showcase-a103-resize-note");

it.each([
  ["note-a103-resize", "imperial"], ["note-a103-resize", "metric"],
  ["note-a103-rating-durations", "imperial"], ["note-a103-rating-durations", "metric"],
] as const)("%s is clear of everything else on A-103 in %s", (noteId, units) => {
  const model = showcaseInUnits(showcase, units);
  const sheet = model.elements["sheet-a103"];
  if (sheet?.kind !== "sheet") throw new Error("Missing sheet A-103");
  const scene = buildSheetSceneFor(model, sheet.id, { projectName: "Showcase" });
  const printed = (scene.textBlocks ?? []).find((b) => b.itemId === noteId);
  if (!printed) throw new Error(`${noteId} does not print on A-103`);
  const note: Box = {
    minX: printed.origin.x, minY: printed.origin.y,
    maxX: printed.origin.x + printed.layout.width, maxY: printed.origin.y + printed.layout.height,
  };
  const hits = (b: Box) => b.minX < note.maxX + GAP_MM && b.maxX > note.minX - GAP_MM && b.minY < note.maxY + GAP_MM && b.maxY > note.minY - GAP_MM;

  const frames = sheetViewports(model, sheet).map(({ viewport, view }) => {
    const f = frameForViewport(model, viewport, view);
    return { id: viewport.id, box: { minX: f.center.x - f.size.x / 2, minY: f.center.y - f.size.y / 2, maxX: f.center.x + f.size.x / 2, maxY: f.center.y + f.size.y / 2 } };
  });
  expect(frames.length).toBeGreaterThan(3);
  expect(frames.filter((f) => hits(f.box)).map((f) => f.id)).toEqual([]);

  // Titles, tags, leaders, tables and the title block. A rect around the note (the sheet border) holds it and does not cross it.
  const around = (p: Primitive, b: Box) => p.kind === "rect" && b.minX < note.minX && b.maxX > note.maxX && b.minY < note.minY && b.maxY > note.maxY;
  expect(scene.primitives.length).toBeGreaterThan(100);
  expect(scene.primitives.filter((p) => { const b = inkBox(p); return hits(b) && !around(p, b); })).toEqual([]);
  const otherNotes = (scene.textBlocks ?? []).filter((b) => b !== printed)
    .filter((b) => hits({ minX: b.origin.x, minY: b.origin.y, maxX: b.origin.x + b.layout.width, maxY: b.origin.y + b.layout.height }));
  expect(otherNotes.map((b) => b.itemId)).toEqual([]);
});
