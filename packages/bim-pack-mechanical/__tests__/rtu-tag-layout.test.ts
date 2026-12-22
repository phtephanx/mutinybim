// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { emForCapHeight, layoutNote, textWidth, type ModelState, type OneLineItem } from "@permitzip/bim-kernel";
import { RTU_GRAPHS, RTU_LAYOUTS } from "../src/automation/drawings";
import { spread } from "../src/automation/drawing-tags";
import { controlsIndexOf } from "../src/controls/resolve";
import { isHardwarePoint, POINT } from "../src/controls/points";
import { hvacSystemSchematicGraph, layoutHvacSystemSchematic } from "../src/diagrams/hvac-system-schematic";

const model = createShowcaseDemoModel("rtu-tag-layout");

interface Mark { readonly what: string; readonly kind: "box" | "circle" | "text" | "stroke"; readonly x1: number; readonly y1: number; readonly x2: number; readonly y2: number }

function flowItems(state: ModelState, unitId: string): readonly OneLineItem[] {
  const flow = RTU_LAYOUTS.find((l) => l.kind === "mechanical.rtu_flow");
  const graph = RTU_GRAPHS.find((g) => g.kind === "mechanical.rtu_flow")?.build(state.elements, { roots: [unitId] }, { units: "imperial" });
  const drawn = graph && flow?.layoutGraph?.({ elements: state.elements, roots: graph.roots, hints: { roots: [unitId], sheetNumbers: ["BA-101", "BA-102", "BA-103", "BA-104", "BA-105"] }, units: "imperial" } as never);
  if (!drawn || !("items" in drawn)) throw new Error("The control flow drawing was refused");
  return drawn.items;
}

/** Tags, circles, motors, words and the heavy strokes (duct walls and damper blades), as boxes in sheet millimetres. */
function marksOf(items: readonly OneLineItem[]): Mark[] {
  const marks: Mark[] = [];
  const around = (what: string, kind: Mark["kind"], points: readonly { x: number; y: number }[], grow = 0) => {
    const [xs, ys] = [points.map((p) => p.x), points.map((p) => p.y)];
    marks.push({ what, kind, x1: Math.min(...xs) - grow, y1: Math.min(...ys) - grow, x2: Math.max(...xs) + grow, y2: Math.max(...ys) + grow });
  };
  for (const item of items) {
    if (item.shape === "text") {
      const { textSizeMm: size = 3.5 } = item;
      const [line] = item.lines;
      if (!line) continue;
      const long = textWidth(line.bold ? "bold" : "regular", line.text, emForCapHeight(size));
      const { baseline = 0 } = layoutNote([{ runs: [line] }], { width: item.widthMm, height: null, size }).lines[0] ?? {};
      const x = item.at.x + (item.align === "center" ? (item.widthMm - long) / 2 : 0);
      const y = item.at.y - baseline;
      around(line.text, "text", [{ x, y }, { x: x + long, y: y + size }]);
    } else if (item.shape === "circle" && item.radiusMm > 3) {
      const { center: c, radiusMm: r } = item;
      around(`circle at ${c.x.toFixed(0)}, ${c.y.toFixed(0)}`, "circle", [{ x: c.x - r, y: c.y - r }, { x: c.x + r, y: c.y + r }]);
    } else if (item.shape === "line" || item.shape === "polyline") {
      const xs = new Set(item.points.map((p) => p.x.toFixed(2)));
      const ys = new Set(item.points.map((p) => p.y.toFixed(2)));
      const closed = item.points.length === 5 || (item.points.length === 4 && "closed" in item && item.closed);
      const w = Math.max(...item.points.map((p) => p.x)) - Math.min(...item.points.map((p) => p.x));
      if (closed && xs.size === 2 && ys.size === 2 && w < 40) around(`box at ${[...xs].join("-")}, ${[...ys].join("-")}`, "box", item.points);
      else if (item.weight === "heavy") item.points.slice(1).forEach((p, i) => around("heavy line", "stroke", [item.points[i] ?? p, p]));
    }
  }
  return marks;
}

const inside = (a: Mark, b: Mark) => a.x1 >= b.x1 && a.x2 <= b.x2 && a.y1 >= b.y1 && a.y2 <= b.y2;
/** A circle is round: what only crosses the corner of its box is clear of it. */
const clearOf = (c: Mark, m: Mark) => {
  const [x, y, r] = [(c.x1 + c.x2) / 2, (c.y1 + c.y2) / 2, (c.x2 - c.x1) / 2];
  return c.kind === "circle" && Math.hypot(Math.max(m.x1 - x, 0, x - m.x2), Math.max(m.y1 - y, 0, y - m.y2)) >= r;
};
const over = (a: Mark, b: Mark) => a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2 && !clearOf(a, b) && !clearOf(b, a);

function overlaps(items: readonly OneLineItem[]): string[] {
  const marks = marksOf(items);
  const found: string[] = [];
  marks.forEach((a, i) => {
    for (const b of marks.slice(i + 1)) {
      // Duct walls meet at corners, and a fan's hub is inside it. Words belong in their own box or circle.
      if (a.kind === "stroke" && b.kind === "stroke") continue;
      if (!over(a, b) || inside(a, b) || inside(b, a)) continue;
      found.push(`${a.what} is on ${b.what}`);
    }
  });
  return found;
}

const words = (items: readonly OneLineItem[]) => items.flatMap((i) => (i.shape === "text" ? i.lines.map((l) => l.text) : []));
const wiredTo = (state: ModelState, unitId: string, controllerId: string) =>
  controlsIndexOf(state.elements).points.filter((p) => p.controller?.id === controllerId && p.systemId === unitId && isHardwarePoint(p.point.type));

for (const [unitId, controllerId] of [["rtu-1", "ddc-1"], ["ba201-rtu", "ba201-rtu"]] as const) {
  it(`keeps every tag, terminal, motor and word on ${unitId}'s flow sheet clear of the others`, () => {
    const items = flowItems(model, unitId);
    expect(marksOf(items).filter((m) => m.kind === "box").length).toBeGreaterThan(12);
    expect(overlaps(items)).toEqual([]);
    // Terminals read as separate circles, not a chain.
    const circles = marksOf(items).filter((m) => m.kind === "circle").map((m) => ({ what: m.what, x: (m.x1 + m.x2) / 2, y: (m.y1 + m.y2) / 2, r: (m.x2 - m.x1) / 2 }));
    expect(circles.flatMap((c, i) => circles.slice(i + 1).filter((o) => { const d = Math.hypot(c.x - o.x, c.y - o.y); return d > c.r && d - c.r - o.r < 3; }).map((o) => `${c.what} nearly touches ${o.what}`))).toEqual([]);
    const printed = words(items);
    expect(printed.join(" ")).not.toMatch(/…|ALSO/);
    const wired = wiredTo(model, unitId, controllerId);
    expect(wired.length).toBeGreaterThan(9);
    // Each wired point has its own tag and its own terminal on the picture, not a line in a list.
    for (const { point } of wired) expect(printed).toEqual(expect.arrayContaining([point.tag, point.terminal]));
  });
}

it("hangs a reading on no section where its air is on the system schematic, as the flow sheet does", () => {
  const graph = hvacSystemSchematicGraph(model.elements, {});
  const { items } = layoutHvacSystemSchematic({ elements: model.elements, graph, roots: graph.roots, hints: {} });
  const at = (purpose: string) => {
    const box = items.find((i) => i.shape === "polyline" && i.closed && i.nodeId === `piece:point:seq-rtu-1-${purpose}`);
    if (box?.shape !== "polyline") throw new Error(`No tag for ${purpose}`);
    return Math.max(...box.points.map((p) => p.x)) / 2 + Math.min(...box.points.map((p) => p.x)) / 2;
  };
  expect(at("supply.temperature")).toBeGreaterThan(at("supply_fan.start"));
  expect(at("outdoor.temperature")).toBeLessThan(at("supply_fan.start"));
});

it("keeps a crowded unit clear too, and lists a point it has no room for", () => {
  const extra = (tag: string, source: string) => {
    const el = model.elements[source];
    if (!el || !("values" in el)) throw new Error("Missing " + source);
    return { ...el, id: "crowd-" + tag, values: { ...(el.values as object), [POINT.tag]: tag, [POINT.terminal]: "X-" + tag, [POINT.network]: "" } };
  };
  const point = (purpose: string) => {
    const found = controlsIndexOf(model.elements).points.find((p) => p.systemId === "ba201-rtu" && p.point.purpose === purpose);
    if (!found) throw new Error("Missing " + purpose);
    return found.point.id;
  };
  const crowd = (names: readonly (readonly [string, string])[]): ModelState => ({ ...model, elements: {
    ...model.elements, ...Object.fromEntries(names.map(([tag, purpose]) => { const el = extra(tag, point(purpose)); return [el.id, el]; })),
  } as ModelState["elements"] });
  const some = [["SF-A", "supply_fan.proof"], ["SF-S", "supply_fan.start"], ["CO2-B", "co2.value"], ["RAD-X", "ra_damper.position"]] as const;
  const items = flowItems(crowd(some), "ba201-rtu");
  expect(overlaps(items)).toEqual([]);
  expect(words(items)).toEqual(expect.arrayContaining(some.map(([tag]) => tag)));
  const many = Array.from({ length: 6 }, (_, i) => [`RAD-${i}`, "ra_damper.position"] as const);
  const full = flowItems(crowd(many), "ba201-rtu");
  expect(overlaps(full)).toEqual([]);
  const printed = words(full).join(" ");
  for (const [tag] of many) expect(printed).toContain(tag);
});

it("moves tags the least that keeps them apart, around what already stands there", () => {
  expect(spread([100, 200], [0, 300], 40, 18)).toEqual([100, 200]);
  expect(spread([100, 100], [0, 300], 40, 18)).toEqual([80, 120]);
  expect(spread([5, 10], [0, 300], 40, 18)).toEqual([18, 58]);
  const [first = 0, second = 0] = spread([100, 150], [0, 300], 40, 18, [[90, 140]]) ?? [];
  expect(first).toBeLessThanOrEqual(72);
  expect(second).toBeGreaterThanOrEqual(158);
  expect(spread([10, 20, 30], [0, 100], 40, 18)).toBeNull();
});
