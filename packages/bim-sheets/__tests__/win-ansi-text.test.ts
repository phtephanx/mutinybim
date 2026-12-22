/**
 * @jest-environment node
 *
 * Sheet text drawn in the PDF's standard Helvetica (WinAnsi) must never fail
 * the print for a character that font can't encode (the reference building 7352, bug log #42:
 * a plan with an auto-sized 3/8" pipe tag failed `WinAnsi cannot encode "⅜"`).
 * The screen keeps "1⅜""; the PDF prints "1-3/8"" and says it substituted.
 */
import { PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from "pdf-lib";
import { layoutMarkupLabels, type DrawingItem, sceneToSvg, markupToPrimitives, asElementId, type Primitive, type SheetScene } from "@permitzip/bim-kernel";
import { renderSheetPdfWith } from "../src/pdf-core";
import { winAnsiText } from "../src/text/win-ansi";

const META = { title: "P-101", modelRevision: 1, snapshotSha256: "0".repeat(64), renderer: "test" } as const;

function scene(texts: readonly string[]): SheetScene {
  const primitives: Primitive[] = texts.map((text, i) => ({ kind: "text", at: { x: 50, y: 50 + i * 10 }, text, size: 2.5, anchor: "start" }));
  return { paper: { x: 914.4, y: 609.6 }, revision: 1, primitives, tags: [], dimensions: [], details: [], schedule: [] };
}

/** The page's standard-font strings, decoded from their WinAnsi hex. */
async function pageStrings(bytes: Uint8Array, streams?: string[]): Promise<string[]> {
  const doc = await PDFDocument.load(bytes);
  const contents = doc.getPage(0).node.Contents();
  const refs = contents && "asArray" in contents ? contents.asArray() : contents ? [contents] : [];
  const out: string[] = [];
  for (const r of refs) {
    const stream = r instanceof PDFRawStream ? r : doc.context.lookup(r);
    if (!(stream instanceof PDFRawStream)) continue;
    const text = new TextDecoder("latin1").decode(decodePDFRawStream(stream).decode());
    streams?.push(text);
    for (const m of text.matchAll(/<([0-9A-Fa-f]*)> Tj/g)) {
      const hex = m[1] ?? "";
      out.push(String.fromCharCode(...(hex.match(/../g) ?? []).map((h) => parseInt(h, 16))));
    }
  }
  expect(doc.getPage(0).node.Resources()?.lookup(PDFName.of("Font"))).toBeDefined();
  return out;
}

describe("standard-font text in a sheet PDF", () => {
  it("prints each adjacent callout once and paints the shelf extensions beneath their masks (#1154)", async () => {
    const paper = { x: 210, y: 100 };
    const notes = ["Verify demand before release", "Check existing service"];
    const marks: DrawingItem[] = notes.map((note, i) => ({
      id: asElementId("callout-" + i), ownerId: asElementId("sheet"), version: 1, authoredRev: {},
      kind: "drawing_item", shape: "markup", points: [{ x: 60, y: 45 }, { x: 44, y: 45 }, { x: 20, y: 61 }].map(({ x, y }) => ({ x: x + i * 3, y: y + i * 3 })),
      markup: { tool: "marker", status: "open", widthMm: 1.8, color: "#dc2626", note, markupKind: "callout" },
    }));
    const labels = layoutMarkupLabels(marks, paper);
    const primitives = marks.flatMap((mark, i) => markupToPrimitives(mark, { label: labels[i]! }));
    const sheet = { ...scene([]), paper, primitives };
    const svg = sceneToSvg(sheet, {});
    const lastLeader = svg.indexOf('<line x1="63" y1="48"');
    expect(lastLeader).toBeGreaterThan(0);
    expect(svg.indexOf(notes[0]!)).toBeGreaterThan(lastLeader);
    const pdf = await renderSheetPdfWith(sheet, META, null);
    expect(await pageStrings(pdf.bytes)).toEqual(notes);
  });

  it("draws both shelf extensions before a shared note in SVG and PDF", async () => {
    const paper = { x: 210, y: 100 };
    const marks: DrawingItem[] = [0, 3].map((d) => ({
      id: asElementId("shelf-" + d), ownerId: asElementId("sheet"), version: 1, authoredRev: {},
      kind: "drawing_item", shape: "markup", points: [{ x: 60 + d, y: 45 + d }, { x: 44 + d, y: 45 + d }, { x: 20 + d, y: 61 + d }],
      markup: { tool: "marker", status: "open", widthMm: 1.8, color: "#dc2626", note: "Verify", markupKind: "callout" },
    }));
    const [label] = layoutMarkupLabels(marks, paper);
    const primitives = marks.flatMap((m, i) => markupToPrimitives(m, i ? {} : { label: label! }));
    const sheet = { ...scene([]), paper, primitives };
    const svg = sceneToSvg(sheet, {});
    const streams: string[] = [];
    const pdf = await renderSheetPdfWith(sheet, META, null);
    expect(await pageStrings(pdf.bytes, streams)).toEqual(["Verify"]);
    const content = streams.join("\n");
    // A line runs from the shelf to the left edge of the shared mask. PDF points run up the page.
    const paths = [...content.matchAll(/([\d.]+) ([\d.]+) m\s+([\d.]+) ([\d.]+) l/g)];
    for (const d of [0, 3]) {
      const start = svg.indexOf(`<line x1="${60 + d}" y1="${45 + d}"`);
      expect(start).toBeGreaterThan(0);
      expect(start).toBeLessThan(svg.indexOf("Verify"));
      const path = paths.find((m) => Math.abs(Number(m[1]) * 25.4 / 72 - (60 + d)) < 0.01 &&
        Math.abs(Number(m[2]) * 25.4 / 72 - (55 - d)) < 0.01 && Math.abs(Number(m[3]) * 25.4 / 72 - label!.at.x) < 0.01);
      expect(path?.index).toBeLessThan(content.indexOf(" Tj"));
    }
  });

  it("prints the full wrapped review note once for an addressed callout near the page edge (#830)", async () => {
    const paper = { x: 210, y: 297 };
    const note = "Verify the existing demand for both services before releasing the main panel";
    const primitives = markupToPrimitives({
      id: asElementId("audit"), ownerId: asElementId("sheet"), version: 1, authoredRev: {},
      kind: "drawing_item", shape: "markup", points: [{ x: 207, y: 3 }, { x: 190, y: 3 }, { x: 165, y: 20 }],
      markup: { tool: "marker", status: "addressed", widthMm: 1.8, color: "#dc2626", note, markupKind: "callout" },
    }, { paper });
    const labels = primitives.flatMap(p => p.kind === "stroke" && p.markupLabel ? [p.markupLabel] : []);
    expect(labels).toHaveLength(1);
    const label = labels[0]!;
    expect(label.lines.length).toBeGreaterThan(1);
    expect(label.at.x + label.width).toBeLessThan(paper.x);
    expect(label.at.y).toBeGreaterThan(0);
    const pdf = await renderSheetPdfWith({ ...scene([]), paper, primitives }, META, null);
    expect((await pageStrings(pdf.bytes)).join(" ")).toBe(note);
  });

  it("prints a 1⅜\" pipe tag as 1-3/8\" instead of failing the print, and reports the substitution", async () => {
    // Old code: renderSheetPdfWith threw `WinAnsi cannot encode "⅜" (0x215c)`.
    const pdf = await renderSheetPdfWith(scene(['1⅜" CW', '⅜" HW', '¾" CW', "1½\" G", "480V Δ − 208Y/120V"]), META, null);
    const strings = await pageStrings(pdf.bytes);
    expect(strings).toEqual(expect.arrayContaining(['1-3/8" CW', '3/8" HW']));
    // ¼ ½ ¾ are WinAnsi characters: they print as themselves (0xBE, 0xBD).
    expect(strings).toEqual(expect.arrayContaining(['\u00be" CW', '1\u00bd" G']));
    expect(strings).toContain("480V DELTA - 208Y/120V");
    expect(pdf.substitutedText).toEqual([
      { text: '1⅜" CW', printed: '1-3/8" CW' },
      { text: '⅜" HW', printed: '3/8" HW' },
      { text: "480V Δ − 208Y/120V", printed: "480V DELTA - 208Y/120V" },
    ]);
  });

  it("maps every vulgar fraction to ASCII, hyphenated after a whole number, and anything else unknown to ?", () => {
    const supported = new Set<number>([...Array.from({ length: 95 }, (_, i) => 0x20 + i), 0xbc, 0xbd, 0xbe]);
    expect(winAnsiText('2⅝"', supported)).toBe('2-5/8"');
    expect(winAnsiText("⅞ ⅛ ⅓ ⅔ ⅕", supported)).toBe("7/8 1/8 1/3 2/3 1/5");
    expect(winAnsiText("½ ¾", supported)).toBe("\u00bd \u00be");
    expect(winAnsiText("≤ 4 ≥ 2 → ok", supported)).toBe("<= 4 >= 2 -> ok");
    expect(winAnsiText("漢", supported)).toBe("?");
    const standard = new Set([...supported, 0xb5]);
    expect(winAnsiText("μ = 0.40, 5 μm", standard)).toBe("µ = 0.40, 5 µm");
    expect(winAnsiText("μ", new Set([...standard, 0x3bc]))).toBe("μ");
    expect(winAnsiText("plain", supported)).toBe("plain");
  });
});
