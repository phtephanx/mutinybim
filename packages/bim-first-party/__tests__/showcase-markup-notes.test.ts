/**
 * @jest-environment node
 *
 * The showcase's seeded review markups carry written notes, so an agent reading a
 * sheet (`markups.list`) and a person holding the printed check set can both see what
 * the reviewer asked for. Each note sits on an open stroke, on a sheet that exists,
 * over the thing it names, and prints once beside its mark.
 */
import { buildSheetSceneFor, documentIndex, markupBounds, markupViewportContext, sceneToSvg, type DrawingItem, type MarkupLabel, type ModelState } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed";

const FT = 304.8;

/** The stroke of each mark that names one change: the sheet it is on, the element it asks to change and words its note must use. */
const NOTED: Record<string, { sheet: string; target: string; says: string[] }> = {
  "markup-bccf2c3f-3c91-4cd0-9327-47b4ff4f6141": { sheet: "M-101", target: "ra-main-s5", says: ["return main", "16x8", "940 CFM", "630 CFM"] },
  "markup-f1a4cf80-0739-4100-a74f-cc68dbd5a7d6": { sheet: "M-101", target: "rg-2", says: ["return grille", "RG-2"] },
  "markup-ea3733c3-4bba-4282-b338-00040b0f6b82": { sheet: "M-101", target: "sheet-m101", says: ["M-101", "LEVEL 1 MECHANICAL HVAC PLAN & SCHEDULES"] },
  "markup-ce624818-9b74-459e-8b1c-6005cdfe73d5": { sheet: "E-102", target: "lt-18", says: ["F1-9", "D105"] },
  "markup-7246a93e-85c1-466c-a236-a0d48ff4371c": { sheet: "E-102", target: "lt-19", says: ["F1-10", "EX-2"] },
};

/** The other strokes of those hand-drawn marks (second stroke of an X, a slash, a leader): each repeats its mark's note. */
const SAME_MARK: Record<string, string> = {
  "markup-de1100bc-68c8-48a2-8866-0f5902df08d5": "markup-bccf2c3f-3c91-4cd0-9327-47b4ff4f6141",
  "markup-90659882-37bb-4bde-83ee-c2285acf26b0": "markup-f1a4cf80-0739-4100-a74f-cc68dbd5a7d6",
  "markup-a25e7ca1-db20-4767-a9e9-0350d67a2981": "markup-f1a4cf80-0739-4100-a74f-cc68dbd5a7d6",
  "markup-6d583dcf-f654-47ca-957d-521ee569030b": "markup-ce624818-9b74-459e-8b1c-6005cdfe73d5",
  "markup-603691c7-087b-4662-8323-fa6e6ad343d0": "markup-7246a93e-85c1-466c-a236-a0d48ff4371c",
};

/** The handwritten "EF?" and its arrow on M-101: nine strokes, one question about the room the arrow ends in. */
const EF_QUESTION = [
  "markup-bfaa4764-b4ff-42ab-b876-b4d05a382e6a",
  "markup-19487d64-bbb9-4368-9f46-bddbf4a9df6f",
  "markup-bc503b1b-57e8-4ca1-acde-1649fc3d1bb4",
  "markup-00166b3e-40bc-419a-84d3-5c695e64ae3b",
  "markup-aeacf000-7ad3-4934-8de4-923390df5db6",
  "markup-ffe60080-d166-4135-943b-3b5aae23cf59",
  "markup-1458dd8e-8d01-4d02-ac62-089285bf87ed",
  "markup-714433fd-fc58-4a78-9c69-bd93e8e67610",
  "markup-f6aabee4-980f-41f7-bf23-4478cb0fa2ae",
];

const oneLine = (text: string) => text.trim().replace(/\s+/g, " ");
const xml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function live(model: ModelState, id: string) {
  const el = model.elements[id];
  return el && !("deleted" in el && el.deleted) ? el : undefined;
}

/** Plan distance (mm) from a point to the element: a part's position or the nearest point on a run segment. */
function planDistance(el: NonNullable<ReturnType<typeof live>>, p: { x: number; y: number }): number {
  if (el.kind === "run_segment") {
    const a = el.start;
    const b = el.end;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
  }
  if (el.kind === "part") return Math.hypot(el.position.x - p.x, el.position.y - p.y);
  throw new Error(`${el.id} has no plan position`);
}

describe("showcase review markup notes", () => {
  const model = createShowcaseDemoModel("showcase-markup-notes");
  const idx = documentIndex(model);
  const noted: Array<{ sheetNumber: string; discipline: string | undefined; item: DrawingItem }> = [];
  for (const sheet of idx.sheets) {
    for (const item of idx.markupsBySheet.get(sheet.id) ?? []) {
      if (item.deleted || !item.markup?.note) continue;
      noted.push({ sheetNumber: sheet.number, discipline: sheet.props?.discipline as string | undefined, item });
    }
  }

  it("seeds written notes on open markups across more than one discipline", () => {
    expect(noted.length).toBeGreaterThanOrEqual(4);
    expect(noted.map((n) => n.item.id).sort()).toEqual([...Object.keys(NOTED), ...Object.keys(SAME_MARK), ...EF_QUESTION].sort());
    for (const { item } of noted) {
      expect(item.markup?.status).toBe("open");
      expect(item.markup?.note?.trim().length).toBeGreaterThan(20);
    }
    expect(new Set(noted.map((n) => n.discipline)).size).toBeGreaterThanOrEqual(2);
  });

  it.each(Object.entries(NOTED))("%s is on its sheet and names a target that exists under it", (itemId, want) => {
    const entry = noted.find((n) => n.item.id === itemId);
    expect(entry?.sheetNumber).toBe(want.sheet);
    const item = entry!.item;
    const sheet = live(model, item.ownerId);
    expect(sheet?.kind).toBe("sheet");
    for (const words of want.says) expect(item.markup?.note).toContain(words);

    const target = live(model, want.target);
    expect(target).toBeDefined();
    if (target!.kind === "sheet") {
      expect(target!.id).toBe(item.ownerId);
      return;
    }
    // The stroke is drawn over the element it asks about, as seen through a viewport on that sheet.
    const hits = markupViewportContext(model, item.ownerId, item);
    expect(hits.length).toBeGreaterThan(0);
    const b = hits[0]!.modelBoundsMm;
    const center = { x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2 };
    expect(planDistance(target!, center)).toBeLessThan(3 * FT);
  });

  it("gives every seeded stroke a note, so no mark prints as a bare arrow or X", () => {
    const all = idx.sheets.flatMap((s) => (idx.markupsBySheet.get(s.id) ?? []).filter((i) => !i.deleted && i.markup));
    expect(all).toHaveLength(19);
    expect(all.filter((i) => !i.markup?.note?.trim())).toEqual([]);
  });

  it.each(Object.entries(SAME_MARK))("%s repeats the note of the mark it is a stroke of", (itemId, markId) => {
    const stroke = noted.find((n) => n.item.id === itemId)!.item;
    const mark = noted.find((n) => n.item.id === markId)!.item;
    expect(stroke.ownerId).toBe(mark.ownerId);
    expect(stroke.markup?.note).toBe(mark.markup?.note);
  });

  it("explains the handwritten EF? by the room its arrow ends in, without adding any figure", () => {
    const room = live(model, "sp-101");
    expect(room).toMatchObject({ kind: "space", number: "101", name: "MEP / ELECTRICAL" });
    const notes = new Set(EF_QUESTION.map((id) => noted.find((n) => n.item.id === id)!.item.markup!.note));
    expect(notes.size).toBe(1);
    const [note] = [...notes];
    expect(note).toContain('"EF?"');
    expect(note).toContain("MEP / ELECTRICAL 101");
    // The room number is the only number in it: a question, not a size, a flow or a rating.
    expect(note!.match(/\d+/g)).toEqual(["101"]);
    // The arrow (the last stroke) ends inside that room on the plan.
    const arrow = noted.find((n) => n.item.id === EF_QUESTION[EF_QUESTION.length - 1])!.item;
    const hit = markupViewportContext(model, arrow.ownerId, arrow)[0]!;
    const tip = hit.modelPointsMm[hit.modelPointsMm.length - 1]!;
    if (room?.kind !== "space" || room.bounds.kind !== "outline") throw new Error("sp-101 has no drawn outline");
    const xs = room.bounds.outline.map((p) => p.x);
    const ys = room.bounds.outline.map((p) => p.y);
    expect(tip.x).toBeGreaterThan(Math.min(...xs));
    expect(tip.x).toBeLessThan(Math.max(...xs));
    expect(tip.y).toBeGreaterThan(Math.min(...ys));
    expect(tip.y).toBeLessThan(Math.max(...ys));
  });

  describe.each([
    ["M-101", 4],
    ["E-102", 2],
  ])("the %s check set", (number, marks) => {
    const sheet = idx.sheets.find((s) => s.number === number)!;
    const items = (idx.markupsBySheet.get(sheet.id) ?? []).filter((i) => !i.deleted && i.markup);
    const scene = buildSheetSceneFor(model, sheet.id, { projectName: "Showcase", includeMarkups: true });
    const labels = scene.primitives.flatMap((p): MarkupLabel[] => (p.kind === "stroke" && p.markupLabel ? [p.markupLabel] : []));

    it("prints every stroke's note in the sheet scene, once per hand-drawn mark", () => {
      expect(labels).toHaveLength(marks);
      expect(labels.filter(label => label.coversText)).toEqual([]);
      const printed = labels.map((l) => l.lines.join(" "));
      for (const item of items) expect(printed).toContain(oneLine(item.markup!.note!));
      // Every stroke is spoken for by exactly one label.
      const spokenFor = labels.flatMap((l) => l.markupIds ?? []);
      expect([...spokenFor].sort()).toEqual(items.map((i) => i.id as string).sort());
      const svg = sceneToSvg(scene);
      // Compared as a list of missing lines so a failure names the line, not the whole sheet.
      const missing = labels.flatMap((l) => l.lines).filter((line) => !svg.includes(`>${xml(line)}</text>`));
      expect(missing).toEqual([]);
    });

    it("keeps each note on the paper, clear of every mark and of the other notes", () => {
      const box = (l: MarkupLabel) => ({ x0: l.at.x, y0: l.at.y, x1: l.at.x + l.width, y1: l.at.y + l.height });
      const touch = (a: ReturnType<typeof box>, b: ReturnType<typeof box>) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
      const inks = items.map((i) => markupBounds(i)!).map((b) => ({ x0: b.min.x, y0: b.min.y, x1: b.max.x, y1: b.max.y }));
      labels.forEach((label, i) => {
        const r = box(label);
        expect(r.x0).toBeGreaterThanOrEqual(0);
        expect(r.y0).toBeGreaterThanOrEqual(0);
        expect(r.x1).toBeLessThanOrEqual(scene.paper.x);
        expect(r.y1).toBeLessThanOrEqual(scene.paper.y);
        for (const ink of inks) expect(touch(r, ink)).toBe(false);
        labels.slice(i + 1).forEach((other) => expect(touch(r, box(other))).toBe(false));
      });
    });

    it("leaves the notes off the issued sheet", () => {
      const issued = buildSheetSceneFor(model, sheet.id, { projectName: "Showcase" });
      expect(issued.primitives.some((p) => p.kind === "stroke" && (p.markupId || p.markupLabel))).toBe(false);
      expect(sceneToSvg(issued).includes(xml(labels[0]!.lines[0]!))).toBe(false);
    });
  });
});
