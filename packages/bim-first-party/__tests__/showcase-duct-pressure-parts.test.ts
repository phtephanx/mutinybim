// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * M-404: the fan's external static pressure counts the sound attenuator, the
 * balancing damper and the diffuser on the critical path from the pressure
 * drop entered for each, names the diffuser that has none, and the sheet's
 * note and air schematic show the same total. Expected losses are worked by
 * hand from the entries.
 */
import { buildSheetSceneFor, sceneToSvg, sheetProof } from "@permitzip/bim-kernel";
import { PA_PER_IN_WC, airSchematicGraph, systemPressure } from "@permitzip/bim-pack-mechanical";
import { createShowcaseDemoModel } from "../src/seed";
import {
  DUCT_PRESSURE_ATTENUATOR,
  DUCT_PRESSURE_DAMPER,
  DUCT_PRESSURE_DIFFUSER,
  DUCT_PRESSURE_DIFFUSER_OPEN,
  DUCT_PRESSURE_ENTRIES,
  DUCT_PRESSURE_FAN,
  DUCT_PRESSURE_NOTE,
  DUCT_PRESSURE_SCHEMATIC,
  DUCT_PRESSURE_SHEET,
  DUCT_PRESSURE_SYSTEM,
} from "../src/seed/showcase-duct-pressure-parts";

describe("Showcase M-404 duct pressure with parts and terminals counted", () => {
  const model = createShowcaseDemoModel("showcase-duct-pressure-parts");
  const report = systemPressure(model, DUCT_PRESSURE_SYSTEM);
  if (!report || report.requiredEspInWc === null) throw new Error("no M-404 pressure report");
  const requiredEspInWc = report.requiredEspInWc;
  const loss = (id: string) => report.elements[id]?.lossPa ?? NaN;

  it("counts each part from its entry: the type's on SA-1, the placed part's on VD-1 and S-101", () => {
    const { attenuator, damper, diffuser } = DUCT_PRESSURE_ENTRIES;
    // SA-1 and VD-1 are upstream of the branch: both carry 600 + 200 = 800 CFM.
    expect(report.elements[DUCT_PRESSURE_ATTENUATOR]).toMatchObject({ kind: "part", label: "SA-1 sound attenuator", position: "inline", flowCfm: 800, source: "type" });
    expect(loss(DUCT_PRESSURE_ATTENUATOR)).toBeCloseTo(attenuator.inWc * (800 / attenuator.atCfm) ** 2 * PA_PER_IN_WC, 3); // 0.0768 in. w.g.
    expect(report.elements[DUCT_PRESSURE_DAMPER]).toMatchObject({ kind: "part", label: "VD-1 volume damper", position: "inline", flowCfm: 800, source: "instance" });
    expect(loss(DUCT_PRESSURE_DAMPER)).toBeCloseTo(damper.inWc * (800 / damper.atCfm) ** 2 * PA_PER_IN_WC, 3); // 0.032 in. w.g.
    expect(report.elements[DUCT_PRESSURE_DIFFUSER]).toMatchObject({ kind: "part", label: "S-101 ceiling diffuser", position: "terminal", flowCfm: 600, source: "instance" });
    expect(loss(DUCT_PRESSURE_DIFFUSER)).toBeCloseTo(diffuser.inWc * PA_PER_IN_WC, 3);
  });

  it("the critical path ends on S-101 with all three parts as steps, and the total is their sum with the duct and fittings", () => {
    const parts = report.criticalPath.filter((s) => report.elements[s.elementId]?.kind === "part");
    expect(parts.map((s) => s.label)).toEqual(["SA-1 sound attenuator", "VD-1 volume damper", "S-101 ceiling diffuser"]);
    expect(report.criticalPath[report.criticalPath.length - 1]?.elementId).toBe(DUCT_PRESSURE_DIFFUSER);
    expect(report.criticalPath.reduce((sum, s) => sum + s.lossPa, 0)).toBeCloseTo(report.totalPa, 2);
    const partsInWc = (0.12 * 0.8 ** 2 + 0.05 * 0.8 ** 2 + 0.08);
    expect(parts.reduce((sum, s) => sum + s.lossPa, 0) / PA_PER_IN_WC).toBeCloseTo(partsInWc, 3); // 0.1888 in. w.g.
    expect(report.requiredEspInWc).toBeGreaterThan(partsInWc);
  });

  it("names S-102, which has nothing entered, instead of counting it", () => {
    expect(report.partsWithoutDrop).toEqual([{ elementId: DUCT_PRESSURE_DIFFUSER_OPEN, label: "S-102" }]);
    expect(report.warnings.filter((w) => w.includes("no pressure drop"))).toEqual([expect.stringMatching(/^1 part on Supply Air \(M-404 demo\) carries no pressure drop: S-102, so the total leaves it out\./)]);
  });

  it("shows the known pressure but withholds OK when S-102 has no entry", () => {
    const view = model.elements[DUCT_PRESSURE_SCHEMATIC];
    if (view?.kind !== "view" || view.props?.diagram?.kind !== "air_schematic") throw new Error("no M-404 air schematic");
    const graph = airSchematicGraph(model.elements, view.props.diagram.hints);
    expect(graph.roots.map((r) => r.name)).toEqual(["SF-1"]);
    expect(graph.roots[0]?.lines.map((l) => l.text).join(" ")).toContain(`ESP ${requiredEspInWc.toFixed(2)} / 0.50 in.w.g. VERIFY`);
  });

  it("compares the complete pressure before rounding it for the printed label", () => {
    const view = model.elements[DUCT_PRESSURE_SCHEMATIC];
    const fan = model.elements[DUCT_PRESSURE_FAN];
    const device = model.elements[DUCT_PRESSURE_DIFFUSER_OPEN];
    if (view?.kind !== "view" || view.props?.diagram?.kind !== "air_schematic" || fan?.kind !== "part" || device?.kind !== "part") throw new Error("missing M-404 equipment");
    const hints = view.props.diagram.hints;
    const label = (rating: number) => {
      const elements = {
        ...model.elements,
        [device.id]: { ...device, values: { ...device.values, "mechanical.pressure_drop": 0.01 } },
        [fan.id]: { ...fan, values: { ...fan.values, static_pressure: rating } },
      };
      return airSchematicGraph(elements, hints).roots[0]?.lines.map((l) => l.text).join(" ");
    };
    expect(label(0.5)).toContain("in.w.g. OK");
    expect(label(0.25)).toContain("in.w.g. OVER");
  });

  it("keeps the demo out of both building schematics", () => {
    for (const id of ["view-diag-air", "view-diag-hvac-system"]) {
      const view = model.elements[id];
      expect(view?.kind === "view" && view.props?.diagram?.hints?.hidden).toContain(DUCT_PRESSURE_SYSTEM);
    }
  });

  it("prints the note's numbers from the live report, inside the sheet", () => {
    const note = model.elements[DUCT_PRESSURE_NOTE];
    const text = JSON.stringify(note);
    expect(text).toContain(`SF-1 needs ${requiredEspInWc.toFixed(2)} in. w.g.`);
    for (const label of ["SA-1 sound attenuator: 0.077 in. w.g.", "VD-1 volume damper: 0.032 in. w.g.", "S-101 ceiling diffuser: 0.080 in. w.g."]) expect(text).toContain(label);
    expect(text).toContain("carries no pressure drop: S-102");
    const svg = sceneToSvg(buildSheetSceneFor(model, DUCT_PRESSURE_SHEET, { projectName: "Showcase" }));
    for (const mark of ["SF-1", "S-101", "VERIFY"]) expect(svg).toContain(mark);
    expect(sheetProof(model, DUCT_PRESSURE_SHEET, { projectName: "Showcase" }).counts.viewport_overhang).toBe(0);
  });
});
