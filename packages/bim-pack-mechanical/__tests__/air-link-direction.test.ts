// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * A service link names what a unit serves, not which way the air runs. The
 * drawing reads each member's own duct connector: supply leaves the unit,
 * return and exhaust come back to it. All equipment here is made up.
 */
import { asElementId, type BimElement, type PartConnector, type PartInstance, type PartTypeDefinition, type PartTypeElement, type ServiceLink } from "@permitzip/bim-kernel";
import { mechanicalLogicalLinks } from "../src/connections/couplings";
import { hvacSystemSchematicGraph, layoutHvacSystemSchematic } from "../src/diagrams/hvac-system-schematic";

type Port = readonly [id: string, systemKind: string, flowDirection?: "in" | "out"];

const connector = ([id, systemKind, flowDirection]: Port): PartConnector => ({
  id, label: id, domain: "duct", systemKind, position: [0, 0, 0], direction: [0, 0, 1], shape: "round", diameter: 200, ...(flowDirection ? { flowDirection } : {}),
});

function type(id: string, category: PartTypeDefinition["category"], ports: readonly Port[]): PartTypeElement {
  return {
    id: asElementId(id), version: 1, authoredRev: {}, kind: "part_type",
    definition: {
      familyName: id, typeName: "Example", category, typeParams: [], typeValues: {}, instanceParams: [], connectors: ports.map(connector),
      geometry: [{ kind: "box", center: [0, 0, 100], size: [600, 600, 200] }], symbol: [{ kind: "rect", center: [0, 0], size: [600, 600] }],
      tagFields: ["mark"], source: { kind: "builtin", libraryVersion: "1.0.0" },
    },
  };
}

function part(id: string, typeId: string): PartInstance {
  return { id: asElementId(id), version: 1, authoredRev: {}, kind: "part", typeId: asElementId(typeId), levelId: asElementId("lvl-1"), position: { x: 0, y: 0 }, offsetMm: 0, rotationDeg: 0, mark: id.toUpperCase(), values: {} };
}

function link(id: string, source: string, port: string, members: readonly (readonly [string, string])[], extra: Partial<ServiceLink> = {}): ServiceLink {
  return {
    id: asElementId(id), version: 1, authoredRev: {}, kind: "service_link", trade: "mechanical", adapter: "mechanical", role: "branch", description: "",
    source: { elementId: asElementId(source), port, positions: [] }, members: members.map(([elementId, c]) => ({ elementId: asElementId(elementId), connector: c })), ...extra,
  };
}

const TYPES = [
  type("t-unit", "mechanical_equipment", [["sa", "supply_air", "out"], ["ra", "return_air", "in"]]),
  type("t-erv", "mechanical_equipment", [["sa_out", "supply_air", "out"], ["ea_in", "exhaust_air", "in"], ["ea_out", "exhaust_air", "out"], ["oa_in", "outside_air", "in"]]),
  type("t-fan", "mechanical_equipment", [["inlet", "exhaust_air", "in"], ["outlet", "exhaust_air", "out"]]),
  type("t-supply", "air_terminal", [["neck", "supply_air", "in"]]),
  type("t-return", "air_terminal", [["neck", "return_air", "out"]]),
  type("t-exhaust", "air_terminal", [["neck", "exhaust_air", "out"]]),
  type("t-plain-exhaust", "air_terminal", [["neck", "exhaust_air"]]),
  type("t-plain-return", "air_terminal", [["neck", "return_air"]]),
  type("t-cap", "air_terminal", [["inlet", "exhaust_air", "in"]]),
  type("t-hood", "air_terminal", [["outlet", "outside_air", "out"]]),
];

const model = (...els: readonly BimElement[]): Record<string, BimElement> => Object.fromEntries([...TYPES, ...els].map((el) => [el.id, el]));

/** "from#port → to#port service/kind" for every line drawn. */
const lines = (elements: Record<string, BimElement>) =>
  (hvacSystemSchematicGraph(elements).edges ?? []).map((e) => `${e.fromNodeId}#${e.fromPortId ?? "-"} → ${e.toNodeId}#${e.toPortId ?? "-"} ${e.service}/${e.kind}`).sort();

describe("which way the air runs on a service link", () => {
  const unit = part("unit-1", "t-unit");
  const [sd, rg1, rg2] = [part("sd-1", "t-supply"), part("rg-1", "t-return"), part("rg-2", "t-return")];

  it("draws return grilles into the unit's return, also when one link serves supply and return", () => {
    const elements = model(unit, sd, rg1, rg2, link("lnk-1", "unit-1", "sa", [["sd-1", "neck"], ["rg-1", "neck"], ["rg-2", "neck"]]));
    expect(lines(elements)).toEqual([
      "rg-1#neck → unit-1#ra return_air/return",
      "rg-2#neck → unit-1#ra return_air/return",
      "unit-1#sa → sd-1#neck supply_air/flow",
    ]);
    expect(hvacSystemSchematicGraph(elements).edges?.filter((e) => e.service === "return_air").every((e) => e.dashed && e.label?.startsWith("RA"))).toBe(true);
  });

  it("matches each member to the unit's own port for that air", () => {
    const parts = [part("erv-1", "t-erv"), part("bath", "t-exhaust"), part("bed", "t-supply"), part("cap", "t-cap"), part("hood", "t-hood")];
    const elements = model(...parts, link("lnk-1", "erv-1", "sa_out", [["bath", "neck"], ["bed", "neck"], ["cap", "inlet"], ["hood", "outlet"]]));
    expect(lines(elements)).toEqual([
      "bath#neck → erv-1#ea_in exhaust_air/return",
      "erv-1#ea_out → cap#inlet exhaust_air/return",
      "erv-1#sa_out → bed#neck supply_air/flow",
      "hood#outlet → erv-1#oa_in outside_air/flow",
    ]);
  });

  it("keeps outdoor and room exhaust drops separate at their two inlet ports", () => {
    const elements = model(part("erv-1", "t-erv"), part("bath", "t-exhaust"), part("hood", "t-hood"),
      link("lnk-1", "erv-1", "sa_out", [["bath", "neck"], ["hood", "outlet"]]));
    const graph = hvacSystemSchematicGraph(elements);
    const drawing = layoutHvacSystemSchematic({ elements, graph, roots: graph.roots, hints: {} });
    const drops = drawing.items.flatMap((item) => {
      if (item.shape !== "polyline" || !item.nodeId?.startsWith("piece:")) return [];
      const lastVertical = item.points.filter((p, i) => p.x === item.points[i + 1]?.x).at(-1);
      return lastVertical ? [lastVertical.x] : [];
    });
    expect(drops).toHaveLength(2);
    expect(new Set(drops).size).toBe(2);
  });

  it("runs exhaust into a fan, whichever fan port the link was made from", () => {
    const elements = model(part("fan-1", "t-fan"), part("eg-1", "t-exhaust"), link("lnk-1", "fan-1", "outlet", [["eg-1", "neck"]]));
    expect(lines(elements)).toEqual(["eg-1#neck → fan-1#inlet exhaust_air/return"]);
  });

  it("uses the named fan port when intake and discharge share a service and the terminal has no direction", () => {
    const linesAt = (port: string) => lines(model(part("fan-1", "t-fan"), part("eg-1", "t-plain-exhaust"), link("lnk-1", "fan-1", port, [["eg-1", "neck"]])));
    expect(linesAt("inlet")).toEqual(["eg-1#neck → fan-1#inlet exhaust_air/return"]);
    expect(linesAt("outlet")).toEqual(["fan-1#outlet → eg-1#neck exhaust_air/return"]);
  });

  it("prints an authored return flow in the same units as the routed lines", () => {
    const elements = model(unit, rg1, link("lnk-1", "unit-1", "sa", [["rg-1", "neck"]], { design: { mechanical: { flowCfm: 450 } } }));
    expect(hvacSystemSchematicGraph(elements).edges?.[0]?.load).toBe("450 CFM");
    expect(hvacSystemSchematicGraph(elements, {}, { units: "metric" }).edges?.[0]?.load).toBe("212 L/s");
  });

  it("uses the unit's port when a grille does not say which way it runs", () => {
    const elements = model(unit, part("rg-9", "t-plain-return"), link("lnk-1", "unit-1", "sa", [["rg-9", "neck"]]));
    expect(lines(elements)).toEqual(["rg-9#neck → unit-1#ra return_air/return"]);
  });

  it("ends at the unit itself, not at a supply port, when it has no port for that air", () => {
    const elements = model(part("erv-1", "t-erv"), rg1, link("lnk-1", "erv-1", "sa_out", [["rg-1", "neck"]]));
    expect(lines(elements)).toEqual(["rg-1#neck → erv-1#- return_air/return"]);
  });

  it("prints the service and an authored label, never the link's description on every line", () => {
    const description = "UNIT-1 supply to the open office and return from the ceiling";
    const members = [["sd-1", "neck"], ["rg-1", "neck"]] as const;
    const labels = (extra: Partial<ServiceLink>) => (hvacSystemSchematicGraph(model(unit, sd, rg1, link("lnk-1", "unit-1", "sa", members, extra))).edges ?? []).map((e) => e.label).sort();
    expect(labels({ description })).toEqual(["RA", "SA"]);
    expect(labels({ description, design: { mechanical: { label: "Zone 1" } } })).toEqual(["RA Zone 1", "SA Zone 1"]);
  });

  it("keeps the link's own source and members, which the coil check and the control points read", () => {
    const found = mechanicalLogicalLinks(model(unit, rg1, link("lnk-1", "unit-1", "sa", [["rg-1", "neck"]])));
    expect(found).toMatchObject([{ sourceId: "unit-1", sourcePort: "sa", targetId: "rg-1", targetPort: "neck", service: "return_air", kind: "return" }]);
  });

  it("does not infer a BAS control from the word basement", () => {
    const described = (description: string) => model(unit, rg1, link("lnk-1", "unit-1", "sa", [["rg-1", "neck"]], { description }));
    expect(lines(described("Basement return air"))).toEqual(["rg-1#neck → unit-1#ra return_air/return"]);
    expect(mechanicalLogicalLinks(described("BAS-1"))[0]?.kind).toBe("control");
  });

  it("keeps a controls adapter independent of the return grille's air direction without a design hint", () => {
    const elements = model(unit, rg1, link("lnk-1", "unit-1", "sa", [["rg-1", "neck"]], { adapter: "controls" }));
    expect(lines(elements)).toEqual(["unit-1#sa → rg-1#neck supply_air/control"]);
  });

  it("leaves a control link as it was drawn", () => {
    const elements = model(unit, rg1, link("lnk-1", "unit-1", "sa", [["rg-1", "neck"]], { description: "Start interlock", design: { mechanical: { kind: "control", label: "Start" } } }));
    expect(lines(elements)).toEqual(["unit-1#sa → rg-1#neck supply_air/control"]);
  });
});
