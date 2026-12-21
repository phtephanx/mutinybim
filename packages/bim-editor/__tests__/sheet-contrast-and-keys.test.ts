/**
 * @jest-environment node
 *
 * Every Showcase sheet, drawn as it prints: text reads against whatever is under it, and a key's colours
 * are the colours the drawing uses. Sheets are white in light and dark, so one pass covers both schemes.
 */
import { TEXT_TONE_GREY, TONE_GREY, buildSheetSceneFor, fillGrey, sheetProof, type Primitive, type Vec2 } from "@permitzip/bim-kernel";
import { contrastRatio } from "@permitzip/bim-ui";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";

type Of<K extends Primitive["kind"]> = Extract<Primitive, { kind: K }>;
const TEXT_MIN = 4.5;

const greyHex = (g: number) => `#${Math.round(g * 255).toString(16).padStart(2, "0").repeat(3)}`;
const textInk = (p: Of<"text">) => (p.href ? "#1d4ed8" : p.tone && p.tone !== "ink" ? greyHex(TEXT_TONE_GREY[p.tone]) : (p.color ?? "#000000"));
const fillInk = (p: Of<"fill">) => p.color ?? greyHex(fillGrey(p.grey, p.tone));
const lineInk = (p: { readonly color?: string; readonly tone?: "ink" | "halftone" | "screened" }) =>
  (p.tone && p.tone !== "ink" ? greyHex(TONE_GREY[p.tone]) : (p.color ?? "#000000")).toLowerCase();

function contains(points: readonly Vec2[], at: Vec2): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i]!;
    const b = points[j]!;
    if (a.y > at.y !== b.y > at.y && at.x < ((b.x - a.x) * (at.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Three points along a text's middle line, turned with it. */
function samples(p: Of<"text">): Vec2[] {
  const width = p.text.length * p.size * 0.6;
  const start = p.anchor === "start" ? 0 : p.anchor === "end" ? -width : -width / 2;
  const lift = p.vAlign === "middle" ? 0 : -p.size / 2;
  const a = ((p.rotate ?? 0) * Math.PI) / 180;
  return [0.15, 0.5, 0.85].map((t) => {
    const dx = start + width * t;
    return { x: p.at.x + dx * Math.cos(a) - lift * Math.sin(a), y: p.at.y + dx * Math.sin(a) + lift * Math.cos(a) };
  });
}

/** Text below 4.5:1, scored on the topmost fill painted before it. */
function weakText(prims: readonly Primitive[]): { text: string; pair: string; ratio: number }[] {
  const under: Of<"fill">[] = [];
  const weak: { text: string; pair: string; ratio: number }[] = [];
  for (const p of prims) {
    if (p.kind === "fill") under.push(p);
    if (p.kind !== "text" || !p.text.trim()) continue;
    const ink = textInk(p);
    const grounds = p.mask ? ["#ffffff"] : samples(p).map((at) => { const f = under.findLast((u) => contains(u.points, at)); return f ? fillInk(f) : "#ffffff"; });
    const scored = grounds.map((ground) => ({ ground, ratio: contrastRatio(ink, ground) ?? 0 })).sort((a, b) => a.ratio - b.ratio)[0]!;
    if (scored.ratio < TEXT_MIN) weak.push({ text: p.text, pair: `${ink} on ${scored.ground}`, ratio: scored.ratio });
  }
  return weak;
}

/** Colours a key's samples use that the rest of the sheet never draws. */
function orphanKeyInks(prims: readonly Primitive[]): string[] {
  const orphans: string[] = [];
  for (const title of prims) {
    if (title.kind !== "text" || !title.text.endsWith("LEGEND")) continue;
    const box = prims.find((p): p is Of<"rect"> => p.kind === "rect" && Math.abs(p.at.x - (title.at.x - 2)) < 0.01 && Math.abs(p.at.y - (title.at.y - 3.4)) < 0.01);
    if (!box) continue;
    const within = (q: Vec2) => q.x >= box.at.x && q.x <= box.at.x + box.size.x && q.y >= box.at.y && q.y <= box.at.y + box.size.y;
    const at = (p: Primitive) => (p.kind === "line" ? p.a : p.kind === "fill" ? p.points[0] : p.kind === "text" || p.kind === "circle" ? p.at : undefined);
    const strokes = prims.filter((p): p is Of<"line"> | Of<"circle"> | Of<"text"> => p.kind === "line" || p.kind === "circle" || p.kind === "text");
    const drawn = new Set(strokes.filter((p) => !within(at(p)!)).map(lineInk));
    const rows = strokes.filter((p): p is Of<"line"> => p.kind === "line" && within(p.a) && p.a.y > title.at.y + 2);
    for (const row of rows) {
      if (drawn.has(lineInk(row))) continue;
      const label = strokes.find((p) => p.kind === "text" && within(p.at) && p.anchor === "start" && Math.abs(p.at.y - row.a.y) < 1.5);
      orphans.push(`${title.text}: ${label?.kind === "text" ? label.text : "?"} ${lineInk(row)}`);
    }
  }
  return orphans;
}

describe("Showcase sheets", () => {
  const model = createShowcaseDemoModel("sheet-contrast");
  const sheets = Object.values(model.elements).filter((e) => e.kind === "sheet" && !e.deleted);
  const weak: string[] = [];
  const orphans: string[] = [];
  let keys = 0;
  beforeAll(() => {
    for (const sheet of sheets) {
      const { primitives } = buildSheetSceneFor(model, sheet.id, { projectName: "Showcase" });
      keys += primitives.filter((p) => p.kind === "text" && p.text.endsWith(" LEGEND")).length;
      for (const w of weakText(primitives)) weak.push(`${sheet.id} "${w.text}" ${w.pair}`);
      for (const o of orphanKeyInks(primitives)) orphans.push(`${sheet.id} ${o}`);
    }
  }, 300_000);

  it("prints text at 4.5:1 or better on whatever is under it", () => {
    expect(sheets.length).toBeGreaterThan(100);
    expect([...new Set(weak)].sort()).toEqual([]);
  });

  it("uses no colour in a key that the drawing doesn't", () => {
    expect(keys).toBeGreaterThan(3);
    expect(orphans).toEqual([]);
  });

  it("gives each erosion measure its own code in the key", () => {
    const sheet = sheets.find((e) => e.kind === "sheet" && e.number === "C-103")!;
    const { primitives } = buildSheetSceneFor(model, sheet.id, { projectName: "Showcase" });
    const texts = primitives.filter((p): p is Of<"text"> => p.kind === "text");
    const title = texts.find((p) => p.text === "E&SC BMP LEGEND")!;
    const codes = texts.filter((p) => p.mask && Math.abs(p.at.x - title.at.x - 5.5) < 0.01 && p.at.y > title.at.y && p.at.y < title.at.y + 40).map((p) => p.text);
    expect(codes).toEqual(expect.arrayContaining(["TS-SP", "TS"]));
    expect(new Set(codes).size).toBe(codes.length);
    expect(texts.filter((p) => p.text === "LOD").length).toBeGreaterThan(1);
    expect(texts.filter((p) => p.text === "SF").length).toBeGreaterThan(1);
    expect(texts.map((p) => p.text)).toEqual(expect.arrayContaining(["SMH-1 STORM MH", "OF-1 OUTFALL / RIPRAP"]));
    expect(sheetProof(model, sheet.id).counts.collision).toBe(0);
  });

  it("notices weak text and an orphan key colour", () => {
    const box: Primitive[] = [
      { kind: "rect", at: { x: 0, y: 0 }, size: { x: 48, y: 12 }, pen: "medium" },
      { kind: "text", at: { x: 2, y: 3.4 }, text: "TEST LEGEND", size: 1.6, anchor: "start" },
      { kind: "line", a: { x: 2, y: 7 }, b: { x: 13, y: 7 }, pen: "medium", color: "#0284c7" },
    ];
    expect(orphanKeyInks(box)).toHaveLength(1);
    expect(orphanKeyInks([...box, { kind: "line", a: { x: 80, y: 80 }, b: { x: 90, y: 80 }, pen: "medium", color: "#0284c7" }])).toEqual([]);
    const label: Primitive = { kind: "text", at: { x: 5, y: 5 }, text: "ROOM", size: 2, anchor: "middle", tone: "halftone" };
    const poche: Primitive = { kind: "fill", points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }], grey: 0.5 };
    expect(weakText([label])).toEqual([]);
    expect(weakText([poche, label])).toHaveLength(1);
  });
});
