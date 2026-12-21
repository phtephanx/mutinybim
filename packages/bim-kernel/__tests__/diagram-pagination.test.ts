// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * The rules every paginated diagram shares: how many sheets a wide diagram takes, which sheet an
 * index names, how a row is cut into balanced slices, what a continuation callout says, and where
 * the title and the numbered notes block print.
 */
import {
  appendDiagramTitleAndNotes,
  diagramContinuationText,
  diagramNotesLines,
  diagramSheetCount,
  diagramSheetIndex,
  diagramSheetLabel,
  diagramSheetNotes,
  diagramSheetTitle,
  diagramWantsSheets,
  oneLineItemsExtent,
  partitionBalanced,
  type OneLineItem,
} from "../src";

describe("diagram pagination rules", () => {
  it("counts sheets from an explicit count, else from the width asked", () => {
    expect(diagramSheetCount(1000, {})).toBe(1);
    expect(diagramSheetCount(1000, { sheetCount: 3 })).toBe(3);
    expect(diagramSheetCount(1000, { sheetCount: 99 })).toBe(20);
    expect(diagramSheetCount(1000, { sheetCount: 0 })).toBe(1);
    expect(diagramSheetCount(700, { maxWidthMm: 774 })).toBe(1);
    expect(diagramSheetCount(868, { maxWidthMm: 774 })).toBe(2);
    expect(diagramSheetCount(2000, { maxWidthMm: 774 })).toBe(3);
    // An explicit count wins over the width.
    expect(diagramSheetCount(2000, { maxWidthMm: 774, sheetCount: 2 })).toBe(2);
  });

  it("names a sheet by index: absent the first, past the end the last", () => {
    expect(diagramSheetIndex(undefined, 3)).toBe(1);
    expect(diagramSheetIndex(2, 3)).toBe(2);
    expect(diagramSheetIndex(9, 3)).toBe(3);
    expect(diagramSheetIndex(0, 3)).toBe(1);
    expect(diagramWantsSheets({})).toBe(false);
    expect(diagramWantsSheets({ sheetCount: 1 })).toBe(false);
    expect(diagramWantsSheets({ sheetCount: 2 })).toBe(true);
    expect(diagramWantsSheets({ sheetIndex: 1 })).toBe(true);
  });

  it("labels a sheet by its own number when given, and words the callouts once for every diagram", () => {
    expect(diagramSheetLabel(2)).toBe("2");
    expect(diagramSheetLabel(2, ["M-501", "M-502"])).toBe("M-502");
    expect(diagramSheetLabel(3, ["M-501", " "])).toBe("3");
    expect(diagramContinuationText("on", "M-502")).toBe("CONT. ON SHEET M-502");
    expect(diagramContinuationText("from", "1")).toBe("CONT. FROM SHEET 1");
    expect(diagramSheetTitle("Air schematic", 2, 3)).toBe("Air schematic (SHEET 2 OF 3)");
    expect(diagramSheetTitle("Air schematic", 1, 1)).toBe("Air schematic");
    expect(diagramSheetTitle(undefined, 2, 3)).toBeUndefined();
    expect(diagramSheetNotes(["a"], 1, 2)).toBeUndefined();
    expect(diagramSheetNotes(["a"], 2, 2)).toEqual(["a"]);
  });

  it("cuts a row into contiguous, non-empty slices of about the same width", () => {
    const items = ["a", "b", "c", "d", "e", "f"];
    const slices = partitionBalanced(items, [10, 10, 10, 10, 10, 10], 3);
    expect(slices).toEqual([["a", "b"], ["c", "d"], ["e", "f"]]);
    expect(partitionBalanced(items, [50, 5, 5, 5, 5, 5], 2).flat()).toEqual(items);
    for (const slice of partitionBalanced(items, [50, 5, 5, 5, 5, 5], 4)) expect(slice.length).toBeGreaterThan(0);
    // Never more slices than items.
    expect(partitionBalanced(["a", "b"], [1, 1], 5)).toEqual([["a"], ["b"]]);
  });

  it("prints the title over the drawing and the notes under it as a numbered block", () => {
    const items: OneLineItem[] = [{ shape: "line", points: [{ x: 0, y: 0 }, { x: 200, y: -50 }], weight: "medium", nodeId: "n" }];
    const before = oneLineItemsExtent(items);
    appendDiagramTitleAndNotes(items, { title: "Air schematic", notes: ["Balance every damper.", "Verify sizes."] });
    const title = items.find((it) => it.nodeId === "title");
    const notes = items.find((it) => it.nodeId === "notes");
    if (title?.shape !== "text" || notes?.shape !== "text") throw new Error("no title or notes");
    expect(title.lines).toEqual([{ text: "AIR SCHEMATIC", bold: true }]);
    expect(title.at).toEqual({ x: before.min.x, y: before.max.y + 10 });
    expect(notes.lines).toEqual([{ text: "NOTES:", bold: true }, { text: "1. BALANCE EVERY DAMPER." }, { text: "2. VERIFY SIZES." }]);
    expect(notes.at).toEqual({ x: before.min.x, y: before.min.y - 8 });
    expect(diagramNotesLines(["x"])).toEqual([{ text: "NOTES:", bold: true }, { text: "1. X" }]);
  });

  it("adds nothing when there is no title and there are no notes", () => {
    const items: OneLineItem[] = [{ shape: "line", points: [{ x: 0, y: 0 }, { x: 200, y: -50 }], weight: "medium", nodeId: "n" }];
    appendDiagramTitleAndNotes(items, {});
    appendDiagramTitleAndNotes(items, { notes: [] });
    expect(items).toHaveLength(1);
  });

  it("keeps the title and the notes inside the width asked", () => {
    const items: OneLineItem[] = [{ shape: "line", points: [{ x: 0, y: 0 }, { x: 90, y: -50 }], weight: "medium", nodeId: "n" }];
    appendDiagramTitleAndNotes(items, { title: "A long title for a narrow drawing", notes: ["A long note for a narrow drawing that wraps."], maxWidthMm: 90 });
    const ext = oneLineItemsExtent(items);
    expect(ext.max.x - ext.min.x).toBeLessThanOrEqual(90);
  });
});
