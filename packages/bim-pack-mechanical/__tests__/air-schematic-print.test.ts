// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * How an air schematic prints, on a small synthetic system (a rooftop unit into a
 * two-outlet fitting; a main with a damper in every diffuser branch; capped ends):
 *
 *  - it fits the width asked (`maxWidthMm`), tightens with `compact`, wraps onto rows and
 *    splits onto sheets (`sheetIndex` / `sheetCount`), with the shared continuation words;
 *  - `title` prints over it and `notes` under it as a numbered block;
 *  - a part on the line is one station with one mark, and a part that splits the air one
 *    station its outlets branch from;
 *  - a capped end is a cap, never a terminal with "0 CFM", and never the critical end;
 *  - no two blocks of text overlap.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { evaluateDiagram, layoutNote, unitSystemOf, type DiagramHints, type DiagramNode, type ModelState, type OneLineItem } from "@permitzip/bim-kernel";
import { airSchematicGraph, layoutAirSchematic } from "../src/diagrams/air-schematic";
import { systemPressure } from "../src/routing/pressure";
import { SUPPLY, airSchematicView, cappedStub, printSystem, withView } from "./air-schematic-print-fixtures";

installFirstPartyAddOns();

const BASE: DiagramHints = { highlightCriticalPath: true, systemKinds: ["supply_air"] };
const small = printSystem({ steps: 4 });
/** About the 14 takeoffs that printed wider than its sheet. */
const long = printSystem({ steps: 14 });

function evaluate(model: ModelState, hints: DiagramHints) {
  const m = withView(model, airSchematicView("v-air", hints));
  const view = m.elements["v-air"];
  if (view?.kind !== "view") throw new Error("no view");
  const ev = evaluateDiagram(m.elements, view, unitSystemOf(m));
  if (!ev) throw new Error("the air schematic did not draw");
  return ev;
}

function layout(model: ModelState, hints: DiagramHints) {
  const graph = airSchematicGraph(model.elements, hints);
  return layoutAirSchematic(graph.roots, { elements: model.elements, ...hints });
}

const widthOf = (r: { extent: { min: { x: number }; max: { x: number } } }) => r.extent.max.x - r.extent.min.x;
const flatten = (roots: readonly DiagramNode[]): DiagramNode[] => roots.flatMap((n) => [n, ...flatten(n.children)]);
const textsOf = (items: readonly OneLineItem[]): string[] => items.flatMap((it) => (it.shape === "text" ? it.lines.map((l) => l.text) : []));

/** Pairs of text blocks whose boxes overlap by more than a hair. */
function overlaps(ev: ReturnType<typeof evaluate>): string[] {
  const out: string[] = [];
  const t = ev.texts;
  for (let i = 0; i < t.length; i++) {
    for (let j = i + 1; j < t.length; j++) {
      const a = t[i]!;
      const b = t[j]!;
      const x = Math.min(a.max.x, b.max.x) - Math.max(a.min.x, b.min.x);
      const y = Math.min(a.max.y, b.max.y) - Math.max(a.min.y, b.min.y);
      if (x > 0.2 && y > 0.2) out.push(`${a.text} | ${b.text}`);
    }
  }
  return out;
}

describe("air schematic: model units", () => {
  const metric: ModelState = { ...small.model, settings: { ...small.model.settings, unitSystem: "metric" } };
  const ev = evaluate(metric, BASE);
  // The selection boxes expose only the first line. Read every line printed in the drawing.
  const texts = ev.items.flatMap((it) => it.shape === "text" && it.note ? it.note.paragraphs.map((p) => p.runs.map((r) => r.text).join("")) : []);

  it("uses pascals for both the fan summary and the governing terminal on the printed sheet", () => {
    const report = systemPressure(metric, SUPPLY.id);
    if (!report?.totalPa) throw new Error("Expected a routed supply path");
    const pressure = `${report.totalPa.toFixed(1)} Pa`;
    expect(texts).toContain(`CRIT · ΔP ${pressure}`);
    expect(texts.some(t => t.endsWith(`ESP ${pressure}`))).toBe(true);
    expect(texts.some(t => t.includes("in.w.g."))).toBe(false);
  });

  it("prints metric airflow at the unit, along the duct and at each diffuser", () => {
    // Six diffusers at 195 CFM each. The main beyond the first tap carries three.
    expect(texts).toContain("SA 552 L/s");
    expect(texts.some((t) => t.endsWith(" · 276 L/s"))).toBe(true);
    expect(texts.filter((t) => t === "92 L/s")).toHaveLength(6);
    expect(texts.filter((t) => t.includes("CFM"))).toEqual([]);
    expect(overlaps(ev)).toEqual([]);
    expect(evaluate(small.model, BASE).texts.map((t) => t.text)).toContain("SA 1,170 CFM");
  });
});

describe("air schematic: one station per part", () => {
  const graph = airSchematicGraph(small.model.elements, BASE);
  const nodes = flatten(graph.roots);

  it("draws a damper cut into a branch once, with one mark and no airflow of its own", () => {
    for (const id of small.damperIds) {
      const stations = nodes.filter((n) => n.elementId === id);
      expect(stations).toHaveLength(1);
      expect(stations[0]?.kind).toBe("damper");
      // Its mark alone: the airflow is on the duct either side of it.
      expect(stations[0]?.lines.map((l) => l.text)).toEqual([expect.stringMatching(/^VD-\d+$/)]);
      expect(stations[0]?.children).toHaveLength(1);
    }
    const marks = textsOf(layout(small.model, BASE).items).filter((t) => /^VD-\d+$/.test(t));
    expect(marks.sort()).toEqual(["VD-1", "VD-2", "VD-3", "VD-4"]);
  });

  it("draws a part with one inlet and two outlets once, as a station both outlets branch from", () => {
    const stations = nodes.filter((n) => n.elementId === small.splitterId);
    expect(stations).toHaveLength(1);
    expect(stations[0]?.children).toHaveLength(2);
    expect(stations[0]?.lines.map((l) => l.text)).toEqual(["Y-1"]);
    expect(textsOf(layout(small.model, BASE).items).filter((t) => t === "Y-1")).toHaveLength(1);
    // The unit feeds it and nothing else.
    expect(graph.roots).toHaveLength(1);
    expect(graph.roots[0]?.children.map((c) => c.elementId)).toEqual([small.splitterId]);
  });

  it("keeps every diffuser, each once, downstream of the parts on its branch", () => {
    for (const id of small.diffuserIds) expect(nodes.filter((n) => n.elementId === id)).toHaveLength(1);
    const damper = nodes.find((n) => n.elementId === small.damperIds[0]);
    expect(damper?.children[0]?.elementId).toBe(small.diffuserIds[0]);
  });
});

describe("air schematic: a cap is not a terminal", () => {
  const graph = airSchematicGraph(small.model.elements, BASE);
  const nodes = flatten(graph.roots);

  it("ends a capped duct with a cap: no terminal box, no airflow", () => {
    expect(small.capIds).toHaveLength(3);
    for (const id of small.capIds) {
      const cap = nodes.find((n) => n.elementId === id);
      expect(cap?.kind).toBe("cap");
      expect(cap?.lines).toEqual([]);
      expect(cap?.feed?.load).toBeUndefined();
    }
    const drawn = layout(small.model, BASE);
    expect(textsOf(drawn.items).filter((t) => /\b0 CFM\b/.test(t))).toEqual([]);
    for (const id of small.capIds) {
      const [from, to] = drawn.ranges?.[id] ?? [0, 0];
      const own = drawn.items.slice(from, to).filter((it) => it.nodeId === id);
      // One heavy bar across the line, nothing closed around it.
      expect(drawn.items.some((it) => it.nodeId === `piece:${id}` && it.shape === "polyline")).toBe(false);
      expect(own).toHaveLength(1);
      expect(own[0]).toMatchObject({ shape: "line", weight: "heavy" });
    }
  });

  it("has no critical path when the only end is a cap", () => {
    const model = cappedStub();
    const report = systemPressure(model, SUPPLY.id);
    expect(report?.ends).toHaveLength(1);
    expect(report).toMatchObject({ criticalPath: [], criticalEndId: null, totalPa: 0, requiredEspPa: null, requiredEspInWc: null, calculable: false });
  });

  it("never names a cap as the critical end, and leaves the pressure numbers as they were", () => {
    const system = Object.values(small.model.elements).find((e) => e.kind === "mep_system" && e.id === SUPPLY.id);
    if (!system) throw new Error("no supply system");
    const report = systemPressure(small.model, system.id);
    expect(report).not.toBeNull();
    expect(report!.criticalEndId).not.toBeNull();
    expect(small.capIds).not.toContain(report!.criticalEndId);
    expect(small.diffuserIds).toContain(report!.criticalEndId);
    // The worst end's loss is the system's, as before: a cap's path is never longer than the terminal past it.
    expect(report!.totalPa).toBeCloseTo(Math.max(...report!.ends.map((e) => e.pathPa)), 6);
    const rings = layout(small.model, BASE).items.filter((it) => it.nodeId.endsWith(":crit-ring"));
    expect(rings).toHaveLength(1);
    expect(small.capIds.some((id) => rings[0]?.nodeId.startsWith(id))).toBe(false);
  });
});

describe("air schematic: fits the sheet", () => {
  it("is wider than a sheet at the standard spacing, and fits the width asked", () => {
    const natural = layout(long.model, BASE);
    expect(widthOf(natural)).toBeGreaterThan(774);
    const fitted = layout(long.model, { ...BASE, maxWidthMm: 774 });
    expect(widthOf(fitted)).toBeLessThanOrEqual(774);
    // Tightened, not cut: every diffuser and damper is still there, on one row of stations.
    const texts = textsOf(fitted.items);
    for (let k = 1; k <= 16; k++) expect(texts).toContain(`SD-${k}`);
    expect(texts.some((t) => t.startsWith("CONT."))).toBe(false);
  });

  it("leaves a drawing that already fits exactly as it was", () => {
    const natural = layout(small.model, BASE);
    expect(layout(small.model, { ...BASE, maxWidthMm: 2000 }).items).toEqual(natural.items);
  });

  it("compact puts the size over the airflow and takes about half the width", () => {
    const natural = layout(small.model, BASE);
    const compact = layout(small.model, { ...BASE, compact: true });
    expect(widthOf(compact)).toBeLessThan(widthOf(natural) * 0.6);
    expect(natural.items.some((it) => it.shape === "text" && it.lines.length === 1 && it.lines[0]?.text === '18"x12" · 585 CFM')).toBe(true);
    expect(compact.items.some((it) => it.shape === "text" && it.lines.map((l) => l.text).join("|") === '18"x12"|585 CFM')).toBe(true);
  });

  it("compact: false keeps the size and airflow on one line and still fits by tightening, then wrapping", () => {
    const fitted = layout(long.model, { ...BASE, compact: false, maxWidthMm: 774 });
    expect(widthOf(fitted)).toBeLessThanOrEqual(774);
    expect(fitted.items.some((it) => it.shape === "text" && it.lines.length === 1 && / · [\d,]+ CFM$/.test(it.lines[0]?.text ?? ""))).toBe(true);
  });

  it("wraps onto rows joined by lettered marks when tightening is not enough", () => {
    const wrapped = layout(long.model, { ...BASE, maxWidthMm: 400 });
    expect(widthOf(wrapped)).toBeLessThanOrEqual(400);
    const texts = textsOf(wrapped.items);
    const below = texts.filter((t) => t === "CONT. BELOW");
    const above = texts.filter((t) => t === "CONT. FROM ABOVE");
    expect(below.length).toBeGreaterThan(0);
    // Every line that leaves a row is picked up on the next, by the same letter.
    expect(above).toHaveLength(below.length);
    const letters = wrapped.items.flatMap((it) => (it.shape === "oval" ? [it.text] : []));
    expect(letters.filter((l) => l === "A")).toHaveLength(2);
    // Nothing is drawn twice and nothing is lost.
    for (let k = 1; k <= 16; k++) expect(texts.filter((t) => t === `SD-${k}`)).toHaveLength(1);
    for (let k = 1; k <= 14; k++) expect(texts.filter((t) => t === `VD-${k}`)).toHaveLength(1);
  });

  it("splits onto sheets with the shared continuation words, sheet numbers and titles", () => {
    const hints: DiagramHints = { ...BASE, maxWidthMm: 400, sheetNumbers: ["M-501", "M-502", "M-503", "M-504"], title: "Supply air schematic", notes: ["Balance every damper."] };
    const first = layout(long.model, { ...hints, sheetIndex: 1 });
    const second = layout(long.model, { ...hints, sheetIndex: 2 });
    const last = layout(long.model, { ...hints, sheetIndex: 4 });
    for (const sheet of [first, second, last]) expect(widthOf(sheet)).toBeLessThanOrEqual(400);
    expect(textsOf(first.items)).toContain("SUPPLY AIR SCHEMATIC (SHEET 1 OF 4)");
    expect(textsOf(first.items)).toContain("CONT. ON SHEET M-502");
    expect(textsOf(first.items).some((t) => t.startsWith("CONT. FROM"))).toBe(false);
    expect(textsOf(second.items)).toContain("SUPPLY AIR SCHEMATIC (SHEET 2 OF 4)");
    expect(textsOf(second.items)).toContain("CONT. FROM SHEET M-501");
    expect(textsOf(second.items)).toContain("CONT. ON SHEET M-503");
    // The unit is on the first sheet only; the notes on the last only.
    expect(textsOf(first.items)).toContain("RTU-1");
    expect(textsOf(second.items)).not.toContain("RTU-1");
    expect(textsOf(first.items)).not.toContain("NOTES:");
    expect(textsOf(last.items)).toContain("NOTES:");
    expect(textsOf(last.items)).toContain("1. BALANCE EVERY DAMPER.");
    // Every diffuser is on exactly one sheet.
    const all = [1, 2, 3, 4].flatMap((sheetIndex) => textsOf(layout(long.model, { ...hints, sheetIndex }).items));
    for (let k = 1; k <= 16; k++) expect(all.filter((t) => t === `SD-${k}`)).toHaveLength(1);
  });

  it.each([true, false])("fits each sheet including its callouts, wrapping within a sheet when compact is %s", (compact) => {
    const pages = [1, 2].map((sheetIndex) => layout(long.model, { ...BASE, compact, maxWidthMm: 400, sheetCount: 2, sheetIndex }));
    for (const page of pages) {
      expect(widthOf(page)).toBeLessThanOrEqual(400);
      // A row break uses a pair of letters. A reference to another sheet uses one of its own.
      const marks = page.items.flatMap((item) => item.shape === "oval" ? [item.text] : []);
      const calls = textsOf(page.items).filter((text) => /CONT\. (FROM|ON) SHEET/.test(text));
      expect(marks.filter((mark) => marks.indexOf(mark) === marks.lastIndexOf(mark))).toHaveLength(calls.length);
    }
    const texts = pages.flatMap((page) => textsOf(page.items));
    expect(texts).toContain("CONT. BELOW");
    expect(texts).toContain("CONT. ON SHEET 2");
    expect(texts).toContain("CONT. FROM SHEET 1");
    for (let k = 1; k <= 16; k++) expect(texts.filter((t) => t === `SD-${k}`)).toHaveLength(1);
  });

  it("an explicit sheet count splits into that many, and a sheet past the last is the last", () => {
    const two = layout(small.model, { ...BASE, sheetCount: 2, sheetIndex: 2, title: "Air" });
    expect(textsOf(two.items)).toContain("AIR (SHEET 2 OF 2)");
    expect(textsOf(two.items)).toContain("CONT. FROM SHEET 1");
    expect(layout(small.model, { ...BASE, sheetCount: 2, sheetIndex: 9, title: "Air" }).items).toEqual(two.items);
  });
});

describe("air schematic: title, notes and text that never collides", () => {
  it("prints the title over the drawing and the notes under it as a numbered block", () => {
    const plain = layout(small.model, BASE);
    const drawn = layout(small.model, { ...BASE, title: "Supply air schematic", notes: ["Balance every damper to the airflow shown.", "Field verify duct sizes."] });
    const title = drawn.items.find((it) => it.shape === "text" && it.nodeId === "title");
    const notes = drawn.items.find((it) => it.shape === "text" && it.nodeId === "notes");
    if (title?.shape !== "text" || notes?.shape !== "text") throw new Error("no title or notes");
    expect(title.lines).toEqual([{ text: "SUPPLY AIR SCHEMATIC", bold: true }]);
    expect(title.at.y).toBeGreaterThan(plain.extent.max.y);
    expect(notes.lines.map((l) => l.text)).toEqual(["NOTES:", "1. BALANCE EVERY DAMPER TO THE AIRFLOW SHOWN.", "2. FIELD VERIFY DUCT SIZES."]);
    expect(notes.at.y).toBeLessThan(plain.extent.min.y);
    // The drawing itself is untouched.
    expect(drawn.items.slice(0, plain.items.length)).toEqual(plain.items);
  });

  it.each<[string, ModelState, DiagramHints]>([
    ["standard", small.model, BASE],
    ["compact", small.model, { ...BASE, compact: true }],
    ["fitted with title and notes", long.model, { ...BASE, maxWidthMm: 774, title: "Supply air schematic", notes: ["Balance every damper."] }],
    ["wrapped", long.model, { ...BASE, maxWidthMm: 400 }],
    ["second sheet", long.model, { ...BASE, maxWidthMm: 400, sheetIndex: 2 }],
  ])("no two blocks of text overlap (%s)", (_name, model, hints) => {
    const ev = evaluate(model, hints);
    expect(ev.texts.length).toBeGreaterThan(5);
    expect(overlaps(ev)).toEqual([]);
  });

  it("a mark is never printed across the airflow of the duct it sits on", () => {
    const ev = evaluate(small.model, BASE);
    for (const mark of ev.texts.filter((t) => /^VD-\d+$/.test(t.text))) {
      // Under the line; the duct's size and airflow are over it.
      const feeds = ev.texts.filter((t) => / CFM$/.test(t.text) && t.min.x < mark.max.x && t.max.x > mark.min.x && Math.abs(t.min.y - mark.max.y) < 12);
      for (const feed of feeds) expect(feed.min.y).toBeGreaterThanOrEqual(mark.max.y);
    }
  });

  it("the printed frame is the fitted drawing plus its margin", () => {
    const ev = evaluate(long.model, { ...BASE, maxWidthMm: 774 });
    expect(ev.extent.max.x - ev.extent.min.x).toBeLessThanOrEqual(774);
  });
});

describe("air schematic: a size with a fraction the sheet font lacks", () => {
  it("prints 13-7/8, never 13?", () => {
    const system = printSystem({ steps: 2, westWidthIn: 13.875 });
    const ev = evaluate(system.model, BASE);
    // What the sheet draws: every block of text, laid out in the sheet font.
    const printed = ev.items.flatMap((it) => (it.shape === "text" && it.note ? [layoutNote(it.note.paragraphs, { width: it.note.box.width, height: null, size: it.textSize ?? 2.4 }).lines.map((l) => l.pieces.map((p) => p.text).join("")).join(" ")] : []));
    expect(printed.some((t) => t.includes('13-7/8"x10"'))).toBe(true);
    expect(printed.filter((t) => t.includes("?"))).toEqual([]);
  });
});

describe("air schematic: roots names what to draw", () => {
  const all = airSchematicGraph(small.model.elements, BASE);
  it("a unit's id, or its duct system's, draws that tree and nothing else", () => {
    expect(all.roots).toHaveLength(1);
    expect(airSchematicGraph(small.model.elements, { ...BASE, roots: [small.unitId] }).roots).toEqual(all.roots);
    expect(airSchematicGraph(small.model.elements, { ...BASE, roots: [SUPPLY.id] }).roots).toEqual(all.roots);
    // An id that is neither leaves every tree off, as a system added after the view was made would be.
    expect(airSchematicGraph(small.model.elements, { ...BASE, roots: ["rtu-elsewhere"] }).roots).toEqual([]);
  });
});
