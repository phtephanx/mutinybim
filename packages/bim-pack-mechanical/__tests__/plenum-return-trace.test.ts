// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * A unit whose return opens to the ceiling plenum has no return duct to trace. Its return airflow is the
 * total of the open-necked return grilles in the rooms it serves: 900 + 800 = 1,700 CFM here.
 */
import {
  asElementId, asRevision, DEFAULT_SETTINGS, executeCommand, withUpgradePolicy,
  type Command, type ModelState, type PartConnector, type PartTypeDefinition,
} from "@permitzip/bim-kernel";
import { supplyReview, traceAirflow } from "../src/automation/airflow";

const port = (id: string, systemKind: string, flowDirection: "in" | "out", cfm: number): PartConnector => ({
  id, label: id, domain: "duct", systemKind, flowDirection, flow: cfm,
  position: [0, 0, 0], direction: [0, 0, 1], shape: "round", diameter: 300,
});

const type = (typeName: string, category: PartTypeDefinition["category"], connectors: PartConnector[]): PartTypeDefinition => ({
  familyName: "Synthetic", typeName, category, typeParams: [], typeValues: {}, instanceParams: [], geometry: [{ kind: "box", size: [300, 300, 300], center: [0, 0, 150] }], symbol: [{ kind: "circle", center: [0, 0], radius: 150 }], tagFields: [],
  source: { kind: "builtin", libraryVersion: "test" }, connectors,
});

const unit = type("Unit", "mechanical_equipment", [port("supply", "supply_air", "out", 2000), port("return", "return_air", "in", 1700)]);
const grille = (cfm: number) => type(`Grille ${cfm}`, "air_terminal", [port("neck", "return_air", "in", cfm)]);
const rect = (x: number) => [{ x, y: 0 }, { x: x + 8000, y: 0 }, { x: x + 8000, y: 8000 }, { x, y: 8000 }];
const place = (partId: string, typeId: string, partType: PartTypeDefinition, x: number): Command =>
  ({ type: "place_part", partId, typeId, partType, levelId: "L1", position: { x, y: 4000 }, offsetMm: 2700, mark: partId });

function run(start: ModelState, commands: readonly Command[]): ModelState {
  return commands.reduce((model, command) => {
    const result = withUpgradePolicy(() => true, () => executeCommand(model, command));
    if (!result.ok) throw new Error(result.error.message);
    return result.model;
  }, start);
}

const asPlaced = run({ modelId: "plenum-trace", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS }, [
  { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
  { type: "create_space", spaces: ["a", "b", "c"].map((id, i) => ({ spaceId: `sp-${id}`, levelId: "L1", number: `10${i + 1}`, name: `Room ${id}`, ceilingHeightMm: 2700, outline: rect(i * 10_000) })) },
  place("rtu", "test:unit@1", unit, 4000),
  place("rg-a", "test:grille-900@1", grille(900), 4000),
  place("rg-b", "test:grille-800@1", grille(800), 14_000),
  // Not served by the unit, so its air is not this unit's.
  place("rg-c", "test:grille-500@1", grille(500), 24_000),
  { type: "create_zone", zoneId: "zone-1", name: "Zone 1", purpose: "thermal", spaceIds: ["sp-a", "sp-b"], servedBy: "rtu" },
]);
const open = run(asPlaced, [
  { type: "set_parameters", id: "rtu", scope: "instance", connectorDispositions: { return: { status: "open_as_designed", reason: "Open to the ceiling plenum" } } },
]);

function review(model: ModelState) {
  const part = model.elements[asElementId("rtu")];
  if (part?.kind !== "part") throw new Error("no unit");
  const trace = traceAirflow(model.elements, part, unit);
  return { ...supplyReview(model.elements, part, unit, trace), reads: trace.reads };
}

describe("return airflow through a ceiling plenum", () => {
  it("adds up the grilles in the rooms the unit serves, and watches them", () => {
    const { returnCfm, grilles, reads } = review(open);
    expect(returnCfm).toBeCloseTo(1700, 6);
    expect(grilles.map((g) => g.id).sort()).toEqual(["rg-a", "rg-b"]);
    for (const id of ["rg-a", "rg-b", "zone-1", "sp-a"]) expect(reads.has(asElementId(id))).toBe(true);
    expect(reads.has(asElementId("rg-c"))).toBe(false);
  });

  it("gives no total for a return port that is only unconnected", () => {
    expect(review(asPlaced).returnCfm).toBeNull();
  });

  it("gives no total when a second unit serves one of the rooms", () => {
    const shared = run(open, [
      place("rtu-2", "test:unit@1", unit, 16_000),
      { type: "create_zone", zoneId: "zone-2", name: "Zone 2", purpose: "ventilation", spaceIds: ["sp-b"], servedBy: "rtu-2" },
    ]);
    expect(review(shared).returnCfm).toBeNull();
  });

  it("gives no total when a grille's airflow is not known", () => {
    const { flow: _flow, ...neck } = port("neck", "return_air", "in", 0);
    const unknown = run(open, [place("rg-d", "test:grille-open@1", type("Grille open", "air_terminal", [neck]), 6000)]);
    expect(review(unknown).returnCfm).toBeNull();
  });
});
