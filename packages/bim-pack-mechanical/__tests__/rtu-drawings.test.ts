// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { diagramItemsOf, executeCommand, sheetProof, type ModelState } from "@permitzip/bim-kernel";
import { planRtuDrawings, POINT, reviewRtu, sequenceProgramOf } from "../src";
import { RTU_GRAPHS } from "../src/automation/drawings";

const initial = createShowcaseDemoModel("rtu-drawings");

function notes(model: ModelState, page: number) {
  const view = model.elements["view-ba" + page];
  if (view?.kind !== "view") throw new Error("Missing native controls view");
  return diagramItemsOf(model.elements, view, "imperial").flatMap(item =>
    item.note?.paragraphs.flatMap(p => p.runs.map(r => r.text)) ?? []);
}

it("limits drawing dependencies to the connected air networks", () => {
  const duct = initial.elements["ra-loft-s1"];
  const grille = initial.elements["rg-3"];
  if (duct?.kind !== "run_segment" || grille?.kind !== "part") throw Error("Missing return network");
  for (const graph of RTU_GRAPHS) {
    const { reads } = graph.build(initial.elements, { roots: ["rtu-1"] }, { units: "imperial" });
    expect(reads).toEqual(expect.arrayContaining([duct.id, duct.systemId, grille.id, grille.typeId, "sd-1", "eg-1", "eg-2", "ea-disch-s1", "gv-1"]));
    expect(reads).not.toContain("dhw-main-s5");
  }
});

it("uses the four connected outlets of RTU-81 without leaving the main open", () => {
  const duct = initial.elements["ba201-main-s2"];
  if (duct?.kind !== "run_segment" || !duct.links.end) throw Error("Missing supply trunk end");
  expect(initial.elements[duct.links.end.elementId]).toMatchObject({ kind: "run_fitting", fittingType: "cap" });
  expect(reviewRtu(initial.elements, "ba201-rtu")?.airflow).toMatchObject({ connectedCfm: 1600, returnCfm: 1300 });
  expect(notes(initial, 201).join(" ")).toContain("1,600 CFM at 4 supply outlets");
});

it("prints connected exhaust on BA-101 but retains the design case when the discharge is missing", () => {
  const elements = { ...initial.elements };
  delete elements["ea-disch-s1"];
  const displayed = (model: ModelState, sheet = 101) => {
    const words = notes(model, sheet);
    const at = words.indexOf("EA");
    expect(at).toBeGreaterThanOrEqual(0);
    return words[at + 1];
  };
  expect(displayed(initial)).toBe("300");
  expect(displayed({ ...initial, elements })).toBe("MISSING");
  expect(notes({ ...initial, elements }, 102).join(" ")).toContain("EF-1 300 CFM");
  // The other unit controls a roof fan with an integral discharge. Only its intake has a duct.
  expect(displayed({ ...initial, elements }, 201)).toBe("300");
  const roof = { ...initial.elements };
  delete roof["ba201-exhaust-s1"];
  expect(displayed({ ...initial, elements: roof }, 201)).toBe("MISSING");
  expect(displayed({ ...initial, elements: roof })).toBe("300");
});

it("shows wired terminals on the control flow sheet while BACnet addressing is open", () => {
  const current = initial.elements["bas:rtu-1"];
  if (!current) throw Error("Missing controls record");
  const legacy = { ...current, bacnet: undefined };
  const model = { ...initial, elements: { ...initial.elements, [current.id]: legacy } };
  const r = reviewRtu(model.elements, "rtu-1");
  if (!r) throw Error("Missing RTU-1");
  expect(r.bacnet.deviceId).toBeNull();
  expect(notes(model, 101)).toEqual(expect.arrayContaining(r.points.map(point => point.channel)));
  expect(notes(model, 104).join(" ")).toContain("DEVICE OPEN");
  // An instance that no record gives prints open, never a made-up number.
  const co2 = initial.elements["seq-rtu-1-space.co2"];
  if (!co2 || !("values" in co2)) throw Error("Missing CO2 point");
  const bare = { ...co2, values: Object.fromEntries(Object.entries(co2.values as object).filter(([key]) => key !== POINT.network)) };
  expect(notes(initial, 104)).not.toContain("OPEN");
  expect(notes({ ...initial, elements: { ...initial.elements, [co2.id]: bare } as ModelState["elements"] }, 104)).toContain("OPEN");
});

it("prints complete native controls sheets within the drawing area", () => {
  const review = reviewRtu(initial.elements, "rtu-1")!;
  for (const n of [101,102,103,104]) {
    expect(sheetProof(initial, "sheet-ba" + n).findings).toEqual([]);
    expect(notes(initial,n).join(" ")).not.toMatch(/undefined|NaN|…/);
  }
  // A second unit, with electric heat and hot gas reheat, prints from the same steps.
  for (const n of [201,202,203,204]) expect(sheetProof(initial, "sheet-ba" + n).findings).toEqual([]);
  const flow = notes(initial,101);
  // The picture, the panels and the BACnet list all print the unit's own points.
  expect(flow).toEqual(expect.arrayContaining(review.points.flatMap(p => [p.tag, p.channel])));
  expect(notes(initial,204)).toEqual(expect.arrayContaining(reviewRtu(initial.elements, "ba201-rtu")!.bacnet.points.map(p => p.tag)));
  expect(notes(initial,204).join(" ")).not.toMatch(/gas heat/i);
  const sequence = notes(initial,102).join(" ");
  const program = sequenceProgramOf(initial.elements, "rtu-1")!;
  expect(program.steps.length).toBeGreaterThan(9);
  for (const { step } of program.steps) expect(sequence).toContain(step.title.toUpperCase());
  expect(notes(initial,103)).toEqual(expect.arrayContaining(program.alarms.map(a => a.tag)));
  expect(notes(initial,104)).toEqual(expect.arrayContaining(review.bacnet.points.map(p => p.tag)));
  expect(program.tests.every(t => t.status === "pending")).toBe(true);
});

it("redraws proof symbols, terminals and cross-references from the current elements", () => {
  const changed = executeCommand(initial, {
    type: "mechanical.configure_rtu", equipmentId: "rtu-1", controllerId: "ddc-1",
    changes: { fanProof: "airflow-switch", channels: { "SF-STS":"BI21" }, bacnet: { instances: { "SF-STS": 142 } } },
  });
  if (!changed.ok) throw new Error(changed.error.message);
  const flow = notes(changed.model,101);
  // A differential pressure switch has a tap either side of the fan; an airflow switch has one probe.
  const taps = (words: string[]) => words.filter(t => t === "+").length;
  expect(taps(notes(initial,101)) - taps(flow)).toBe(1);
  expect(notes(initial,101)).toEqual(expect.arrayContaining(["DIFFERENTIAL", "PRESSURE SWITCH"]));
  expect(flow.join(" ")).toContain("AIRFLOW SWITCH");
  expect(flow.join(" ")).not.toContain("DIFFERENTIAL");
  expect(flow).toContain("BI21");
  expect(notes(changed.model,104)).toEqual(expect.arrayContaining(["BI21","142"]));
  const sheet = initial.elements["sheet-ba104"];
  if (sheet?.kind !== "sheet") throw new Error("Missing sheet");
  const renumbered = { ...initial, elements: { ...initial.elements, [sheet.id]: { ...sheet, number: "BA-410" } } };
  expect(notes(renumbered,101)).toContain("BA-410");
  expect(notes(renumbered,101).join(" ")).not.toContain("BA-104");
  expect(planRtuDrawings(renumbered.elements,"rtu-1")).toHaveProperty("refused");
});

it("requires a physical proof method, independent exhaust and a single authority", () => {
  const cmd = { type: "mechanical.configure_rtu" as const, equipmentId: "rtu-1", controllerId: "ddc-1" };
  expect(executeCommand(initial, { ...cmd, changes: { exhaustId: "zts-1" } }).ok).toBe(false);
  expect(executeCommand(initial, { ...cmd, changes: { channels: { "SF-STS":"BI2" } } }).ok).toBe(false);
  const current = initial.elements["bas:rtu-1"]!;
  const proof = initial.elements["seq-rtu-1-supply_fan.proof"]!;
  // The method is stated on the proof point. Without one, neither the record nor the wiring proves airflow.
  const unstated = { ...proof, values: Object.fromEntries(Object.entries((proof as unknown as { values: object }).values).filter(([key]) => key !== POINT.signal)) };
  const elements = { ...initial.elements, [current.id]: { ...current, fanProof: undefined, exhaustId: undefined }, [proof.id]: unstated } as ModelState["elements"];
  const r = reviewRtu(elements,"rtu-1",{request:true,feedback:"on",delayElapsed:true})!;
  expect(r.proof).toBe("inconclusive");
  expect(r.issues.join(" ")).toMatch(/independent supply fan proof/);
  // The building system writes to values, never to a wired output.
  expect(r.bacnet.points.filter(p => p.wired).every(p => p.access === "Read")).toBe(true);
  expect(r.points.find(p => p.tag === "SF-P")?.mapped).toBe(false);
});
