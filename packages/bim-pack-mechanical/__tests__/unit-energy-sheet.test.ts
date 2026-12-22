// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * The state point sheet of a packaged unit prints the saved EnergyPlus result
 * and nothing it does not have: a missing number prints as its reason, and a
 * result from before a change says so. The unit and its numbers are made up.
 */
import { analysisInputDigest, asElementId, executeCommand, withUpgradePolicy, type BimElement, type ModelState, type PartInstance, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { UNIT_AIR_ANALYSIS } from "@permitzip/bim-pack-thermal";
import { drawEnergy, unitEnergyReport } from "../src/automation/drawing-energy";
import { Drawing } from "../src/automation/drawing-paper";

const core = { version: 1, authoredRev: {} };
const definition = {
  familyName: "Unit", typeName: "Made up", category: "mechanical_equipment", geometry: [], symbol: [], tagFields: [], typeParams: [], instanceParams: [], connectors: [],
  sections: [{ id: "mixing_box", name: "Mixing box", role: "mixing_box" }, { id: "cooling_coil", name: "DX coil", role: "cooling_coil" }, { id: "supply_fan", name: "Supply fan", role: "supply_fan" }],
  sectionLinks: [["mixing_box", "cooling_coil"], ["cooling_coil", "supply_fan"]].map(([a, b], i) => ({ id: `l${i}`, from: { kind: "section", sectionId: a }, to: { kind: "section", sectionId: b }, kind: "flow" })),
  typeValues: { supply_airflow_cfm: 2000 },
} as unknown as PartTypeDefinition;
const elements = [
  { ...core, id: "L1", kind: "level", name: "L1", elevationMm: 0, buildingStory: true },
  { ...core, id: "pt", kind: "part_type", definition },
  { ...core, id: "rtu", kind: "part", typeId: "pt", levelId: "L1", mark: "RTU-1", values: {}, position: { x: 1000, y: 1000 }, rotation: 0 },
];
const model = { modelId: "sheet", revision: 1, connections: [], settings: {}, elements: Object.fromEntries(elements.map((e) => [asElementId(e.id), e as unknown as BimElement])) } as unknown as ModelState;
const NO_REHEAT = "Hot gas reheat did not run in this simulation.";
const NO_NODE = "EnergyPlus reports no air between these coils.";

function saved(): ModelState {
  const watch = { watchedIds: ["pt", "rtu"], watchedKinds: ["space"] };
  const done = withUpgradePolicy(() => true, () => executeCommand(model, {
    type: "save_analysis_result", subjectId: asElementId("rtu"), analysis: UNIT_AIR_ANALYSIS, source: "simulation", engine: "EnergyPlus", engineVersion: "26.1.0",
    ranAt: "2026-01-15T12:00:00.000Z", ...watch, ranOnInputs: analysisInputDigest(model, watch),
    values: [
      { key: "mixing_box", mode: "cooling", quantity: "dry_bulb", value: 25, unit: "degC" },
      { key: "mixing_box", mode: "cooling", quantity: "airflow", value: 0.944, unit: "m3/s" },
      { key: "cooling_coil", mode: "cooling", quantity: "dry_bulb", value: null, unit: "degC", reason: NO_NODE },
      { key: "cooling_coil", mode: "cooling", quantity: "coil_total", value: 9000, unit: "W" },
      { key: "mixing_box", mode: "hot_gas_reheat", quantity: "dry_bulb", value: null, unit: "degC", reason: NO_REHEAT },
      { key: "cooling_coil", mode: "hot_gas_reheat", quantity: "dry_bulb", value: null, unit: "degC", reason: NO_REHEAT },
    ],
    parts: [
      { sectionId: null, objectType: "AirLoopHVAC", objectName: "AHU_RTU-1" },
      { sectionId: "supply_fan", objectType: "Fan:OnOff", objectName: "AHU_RTU-1_FAN" },
      { sectionId: "cooling_coil", objectType: "Coil:Cooling:DX", objectName: "AHU_RTU-1_COIL" },
    ],
    notes: ["Filter is not simulated."],
  } as never));
  if (!done.ok) throw new Error(done.error.message);
  return done.model;
}
const report = (m: ModelState) => {
  const type = m.elements[asElementId("pt")] as unknown as { definition: PartTypeDefinition };
  return unitEnergyReport(m.elements, m.elements[asElementId("rtu")] as PartInstance, type.definition);
};
const printed = (m: ModelState): string[] => {
  const p = new Drawing("rtu");
  drawEnergy(p, report(m));
  return p.items.flatMap((i) => (i.shape === "text" ? i.lines.map((l) => l.text) : []));
};

describe("the state point sheet", () => {
  it("prints the run's numbers in airstream order, numbered as on the unit's other drawings, with their source", () => {
    const got = report(saved());
    expect(got.status).toBe("current");
    expect(got.run).toMatch(/EnergyPlus 26\.1\.0/);
    const [cooling] = got.groups;
    expect(cooling).toMatchObject({ source: "EnergyPlus run" });
    expect(cooling!.rows.map((r) => r.label)).toEqual(["1  Mixed air", "2  Leaving cooling coil"]);
    expect(cooling!.rows[0]!.cells!.slice(0, 2)).toEqual(["2,000", "77.0"]);
    expect(cooling!.rows[1]!.cells![5]).toBe("30.7"); // 9 kW
    expect(got.parts.map((p) => p.section)).toEqual(["DX coil", "Supply fan", "Air loop"]);
  });

  it("prints the reason, never a zero, for a number or a mode the run did not give", () => {
    const got = report(saved());
    expect(got.groups[0]!.rows[1]!.cells![1]).toBe("NOTE 1");
    expect(got.notes[0]).toBe(`Note 1. ${NO_NODE}`);
    expect(got.groups[1]!.rows).toEqual([{ label: "", sectionId: null, reason: NO_REHEAT }]);
    expect(printed(saved())).toContain(NO_REHEAT);
  });

  it("says out of date once the unit's type changes, and keeps the run's numbers", () => {
    const before = saved();
    const changed = { ...before, elements: { ...before.elements, pt: { ...before.elements[asElementId("pt")], definition: { ...definition, typeValues: { supply_airflow_cfm: 1500 } } } } } as unknown as ModelState;
    expect(report(changed)).toMatchObject({ status: "out_of_date", groups: [{ source: "EnergyPlus, OUT OF DATE" }, {}] });
    expect(printed(changed)).toContain("OUT OF DATE");
    expect(printed(before)).not.toContain("OUT OF DATE");
    expect(report(changed).groups[0]!.rows).toEqual(report(before).groups[0]!.rows);
  });

  it("says not simulated, with no numbers, when no run is saved", () => {
    expect(report(model)).toMatchObject({ status: "not_simulated", run: null, groups: [], parts: [] });
    expect(printed(model)).toContain("Not simulated");
  });

  it("keeps every line of text clear of the next", () => {
    const p = new Drawing("rtu");
    drawEnergy(p, report(saved()));
    const texts = p.items.flatMap((i) => (i.shape === "text" ? [{ text: i.lines.map((l) => l.text).join(" "), x: i.at.x, y: i.at.y, w: i.widthMm, h: (i.textSizeMm ?? 0) * 1.5 }] : []));
    const over = texts.flatMap((a, i) => texts.slice(i + 1).filter((b) => a.x < b.x + b.w && b.x < a.x + a.w && Math.abs(a.y - b.y) < Math.max(a.h, b.h)).map((b) => [a.text, b.text]));
    expect(over).toEqual([]);
  });

  it("stays inside the plate", () => {
    const p = new Drawing("rtu");
    drawEnergy(p, report(saved()));
    const xs = p.items.flatMap((i) => (i.shape === "line" ? i.points.map((q) => q.x) : i.shape === "text" ? [i.at.x, i.at.x + i.widthMm] : []));
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...xs)).toBeLessThanOrEqual(770 * 0.97 + 0.01);
  });
});
