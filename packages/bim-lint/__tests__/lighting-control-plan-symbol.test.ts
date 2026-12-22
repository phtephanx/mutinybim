/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import {
  activeSymbolRegistry, buildCategoryRegistry, builtinPartType, builtinRegistry,
  withCategoryRegistry, withSymbolRegistry, withSymbolRows, withUpgradePolicy,
  type PartModel2, type PartTypeDefinition,
} from "@permitzip/bim-kernel";
import { mergeProposalChecks } from "../src";
import { config, engineFor, Model } from "./fixtures";

const rule = "lighting-control-plan-symbol";
const box: PartTypeDefinition = {
  familyName: "Scene station", typeName: "Button", category: "electrical_device",
  typeParams: [], typeValues: {},
  instanceParams: [{ name: "device_role", label: "Device role", kind: "text" }],
  geometry: [{ kind: "box", center: [0, 0, 30], size: [50, 25, 60] }],
  connectors: [], symbol: [], tagFields: ["mark"], source: { kind: "script" },
};

function station(symbols: PartModel2["symbols"] = []): PartTypeDefinition {
  return { ...box, geometry: [], model: {
    schema: 2, id: "station", referencePlanes: [], types: [],
    sketches: [{ id: "base_ring", name: "Footprint", plane: "base", points: [{ id: "p", u: 0, v: 0 }],
      entities: [{ kind: "circle", id: "ring", center: "p", radius: 25 }], constraints: [] }],
    profiles: [{ id: "outline", name: "Outline", sketch: "base_ring", outer: { edges: ["ring"] } }],
    features: [{ kind: "extrude", id: "solid", name: "Body", operation: "join", profile: "outline", start: 0, end: 60 }],
    symbols, planDisplay: symbols.length ? "symbol" : "model",
  } };
}

function place(partType: PartTypeDefinition, values: Record<string, string> = { device_role: "lighting_control" }) {
  const m = new Model();
  withUpgradePolicy(() => true, () => m.ok({
    type: "place_part", partId: "control", typeId: "station", partType, mark: "SC-1",
    levelId: "lvl-1", position: { x: 1500, y: 1000 }, offsetMm: 1200, values,
  }));
  return m;
}

const hits = (m: Model) => engineFor(m.head).check({ config: config() }).filter(f => f.rule === rule);

it("warns on a solid-only control in model and proposal checks", () => {
  const m = place(station());
  expect(hits(m)).toMatchObject([{ severity: "warning", elementIds: ["control"], message: expect.stringContaining("SC-1") }]);
  for (const id of ["control", "station"]) {
    expect(mergeProposalChecks(m.head, [id]).top).toEqual(expect.arrayContaining([expect.objectContaining({ rule, elementIds: ["control"] })]));
  }
});

it("ignores unrelated geometry and accepts native, custom and detail-specific controls", () => {
  expect(() => place(box)).toThrow("The part has no plan symbol");
  expect(hits(place(station(), { device_role: "receptacle" }))).toEqual([]);
  const dimmer = builtinPartType("builtin:switch-dimmer@1")!.definition;
  expect(hits(place(dimmer, {}))).toEqual([]);
  expect(hits(place({ ...dimmer, symbol: dimmer.symbol.map(s => ({ ...s, when: { param: "device_role", equals: "other" } })) }, {}))).toHaveLength(1);
  expect(hits(place({ ...box, symbol: dimmer.symbol }))).toEqual([]);
  expect(hits(place(station([{ id: "tag", name: "Tag", view: "plan", detailLevels: ["fine"],
    texts: [{ at: [0, 0], text: "S", heightMm: 2 }] }])))).toEqual([]);
});

it("uses a registered class symbol even when the type supplies none", () => {
  const m = place(station());
  const classes = builtinRegistry().extend().addClass({
    id: "firm.station", label: "Scene station", discipline: "electrical", parent: "mep.electrical_device",
    symbolId: "firm:station", recognize: { partCategories: ["electrical_device"], where: [{ path: "family", op: "contains", value: "Scene" }, { path: "param.device_role", op: "equals", value: "lighting_control" }] },
    source: "library:station@1",
  }).build();
  const symbols = withSymbolRows(activeSymbolRegistry(), [{ id: "firm:station", label: "Station",
    primitives: [{ kind: "circle", center: [0, 0], radius: 100 }], connectionPoint: [0, 0] }]);
  withCategoryRegistry(buildCategoryRegistry({ classes }), () => {
    expect(hits(m)).toHaveLength(1);
    withSymbolRegistry(symbols, () => expect(hits(m)).toEqual([]));
  });
});

it("warns on an invisible symbol after resolving its plan geometry", () => {
  const blank: PartTypeDefinition["symbol"] = [
    { kind: "text", at: [0, 0], text: "  ", heightMm: 2 },
    { kind: "line", from: [0, 0], to: [0, 0] },
    { kind: "polyline", points: [[5, 1], [5, 1]], closed: false },
    { kind: "rect", center: [0, 0], size: [0, 0] },
    { kind: "circle", center: [0, 0], radius: 0 },
    { kind: "arc", center: [0, 0], radius: 3, startDeg: 0, sweepDeg: 0 },
  ];
  expect(hits(place({ ...box, symbol: blank }))).toHaveLength(1);
  expect(hits(place({ ...box, symbol: [...blank, { kind: "line", from: [0, 0], to: [10, 0] }] }))).toEqual([]);
});
