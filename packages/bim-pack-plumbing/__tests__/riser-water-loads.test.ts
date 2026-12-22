import { diagramNodes, evaluateDiagram } from "@permitzip/bim-kernel";
import { pipeSystemReportOf, plumbingDiagramGraph } from "../src";
import { COPPER, FT, K15Model } from "../../bim-kernel/__tests__/k15-fixtures";
import { CW, HW, partType } from "../../bim-kernel/__tests__/fixtures/sample-market-risers";

interface Basin {
  system: typeof CW | typeof HW;
  values?: Record<string, number>;
  flow?: number;
  table?: number;
  expected: number;
}

const cases: Basin[] = [
  { system: CW, values: { wsfu_cold: 2.5, wsfu_hot: 1.5 }, expected: 2.5 },
  { system: HW, values: { wsfu_cold: 2.5, wsfu_hot: 1.5 }, expected: 1.5 },
  { system: CW, values: { wsfu: 4 }, expected: 4 },
  { system: HW, values: { water_fixture_units: 3 }, expected: 3 },
  { system: CW, values: { wsfu_cold: 2 }, table: 3, expected: 3 },
  { system: CW, values: { wsfu_cold: 2 }, table: 3, flow: 0, expected: 0 },
  { system: CW, expected: 0 },
  { system: HW, expected: 0 },
];

it.each(cases)("prints the basin's water supply units on its drop, case $# ($system.name)", ({ system, values, flow, table, expected }) => {
  const m = new K15Model();
  const base = partType("Basin", "plumbing_fixture", [{ id: "tap", kind: system.kind, dir: [-1, 0, 0], diameterIn: 1, ...(flow !== undefined ? { flow } : {}) }]);
  const typeValues = { fixture_units: 1, ...values };
  const typeParams = Object.keys(typeValues).map(name => ({ name, label: name, kind: "number" as const, unit: "count" as const }));
  m.ok({ type: "place_part", partId: "basin", typeId: "pt-basin", partType: { ...base, typeValues, typeParams },
    levelId: "lvl-1", position: { x: 8 * FT, y: 0 }, mark: "L-1" });
  m.ok({ type: "route_run", idPrefix: "stub", levelId: "lvl-1", domain: "pipe", size: COPPER(1), system,
    to: { kind: "part", partId: "basin", connectorId: "tap" }, points: [{ x: 0, y: 0 }] });
  if (table !== undefined) m.ok({ type: "set_system_design", systemId: system.id, design: { pipe: { fixtureTable: [{ fixture: "Basin", wsfu: table }] } } });
  const hints = { systemKinds: [system.kind] };
  m.ok({ type: "create_view", viewId: "riser", name: "Riser", viewType: "detail", props: { diagram: { kind: "plumbing_riser", hints } } });
  const view = m.el("riser");
  if (view.kind !== "view") throw new Error("missing riser");

  const report = pipeSystemReportOf(m.head.elements, system.id);
  expect(report).toMatchObject({ kind: "water", totalFixtureUnits: expected });
  if (!values) {
    expect(report?.warnings).toContainEqual(expect.objectContaining({ elementId: "basin", message: expect.stringContaining("no water supply fixture units") }));
    expect(m.seg("stub-s1").flow).toBe(1); // The legacy stored flow is independent of the report.
  }
  const drop = diagramNodes(plumbingDiagramGraph(m.head.elements, hints)).find(n => n.elementId === "basin");
  expect(drop?.lines.map(l => l.text)).toEqual(expected ? ["L-1", expected + " WFU"] : ["L-1"]);
  const diagram = evaluateDiagram(m.head.elements, view, "imperial");
  const words = diagram?.items.flatMap(i => i.shape === "text" ? (i.note?.paragraphs ?? []).map(p => p.runs.map(r => r.text).join("")) : []);
  expect(words).toContain("L-1");
  if (expected) expect(words).toContain(expected + " WFU");
  else expect(words?.join(" ")).not.toContain("WFU");
});
