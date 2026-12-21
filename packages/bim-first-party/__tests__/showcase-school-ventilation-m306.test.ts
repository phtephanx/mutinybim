/**
 * @jest-environment node
 *
 * M-306: a classroom for ages 5 to 8, an art room and a gym on RTU-S1. Each
 * room's people, outdoor air and exhaust come from its space use (IMC 2021
 * Table 403.3.1.1), and the art room's use limits how much of its air may
 * return to a unit it shares with other rooms. The rooms are drawn in a copy
 * of the Showcase; the sheet prints what the ventilation engine says of them.
 */
import { buildSheetSceneFor, commandSchema, executeCommand, sceneToSvg, sheetProof, withUpgradePolicy, type Command, type ElementId, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { evaluateMultiZoneSystemFromModel, renderPressurizationTable, renderVentilationTable } from "@permitzip/bim-pack-mechanical";
import { createShowcaseDemoModel } from "../src/seed";
import { SCHOOL_VENTILATION as S, schoolVentilationStudy } from "../src/seed/showcase-school-ventilation";

function run(model: ModelState, commands: readonly Command[]): ModelState {
  let state = model;
  withUpgradePolicy(
    () => true,
    () => {
      for (const command of commands) {
        const res = executeCommand(state, command);
        if (!res.ok) throw new Error(`${command.type}: ${res.error.message}`);
        state = { ...res.model, revision: (state.revision + 1) as Revision };
      }
    },
  );
  return state;
}

describe("Showcase M-306 school ventilation by space use", () => {
  const model = createShowcaseDemoModel("showcase-school-ventilation");
  // The sheet's words in reading order: text notes print with non-breaking spaces, one element per wrapped line.
  const sheet = sceneToSvg(buildSheetSceneFor(model, S.sheetId, { projectName: "Showcase" }))
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/[\u00a0\s]+/g, " ");

  it("prints each room's people, outdoor air and exhaust as its use sets them", () => {
    // The pipe-separated lines of the engine's table print as a table: one cell per column.
    expect(sheet).toContain("SPACE USE AREA FT² PEOPLE RP CFM/PERSON RA CFM/FT² VBZ CFM EZ VOZ CFM EXHAUST CFM VOZ BY STANDARD");
    expect(sheet).toContain("S101 CLASSROOM (AGES 5-8) Classrooms (ages 5 to 8) 900 23 Rp 10 Ra 0.12 Vbz 338 Ez 1 Voz 338 Exh — IMC 338 / 62.1 338");
    expect(sheet).toContain("S102 ART ROOM Art classrooms 1,000 20 Rp 10 Ra 0.18 Vbz 380 Ez 1 Voz 380 Exh 700 IMC 380 / 62.1 380");
    expect(sheet).toContain("S103 GYM Gym, stadium and arena play areas 5,000 35 Rp 20 Ra 0.18 Vbz 1,600 Ez 1 Voz 1,600 Exh — IMC 1,600 / 62.1 1,600");
  });

  it("cites the table row each rate comes from and says the rates are not verified", () => {
    expect(sheet).toContain("S101: IMC 2021 Table 403.3.1.1 (Education: Classrooms (ages 5-8)).");
    expect(sheet).toContain("S102: IMC 2021 Table 403.3.1.1 (Education: Art classroom).");
    expect(sheet).toContain("S103: IMC 2021 Table 403.3.1.1 (Sports and amusement: Gym, stadium, arena (play area)).");
    expect(sheet).toContain("(IMC 2021 Table 403.3.1.1 note g; 403.2.1 item 4)");
    expect(sheet).toContain("None is verified against a code library record");
  });

  it("prints the recirculation check with the required exhaust and with the fan raised", () => {
    expect(sheet).toContain("With EF-S1 at 700 cfm, the exhaust the use requires: RTU-S1: up to 10.8% of its supply air can be air recirculated from S102 ART ROOM; the limit is 10%");
    expect(sheet).toContain("With EF-S1 raised to 900 cfm: RTU-S1: within the limit. Up to 8.1% of its supply air can be air recirculated from the art room (1,500 cfm supplied, less 900 cfm of exhaust); the limit is 10%.");
    expect(sheet).toContain("RTU-S1 outdoor air: 3,000 cfm against a required intake of 2,472 cfm (meets).");
  });

  it("fits the sheet", () => {
    expect(sheet).toContain("M-306");
    const { counts } = sheetProof(model, S.sheetId, { projectName: "Showcase" });
    expect(counts.viewport_overhang).toBe(0);
    expect(counts.title_block_overflow).toBe(0);
    expect(counts.collision).toBe(0);
  });

  it("prints no measurement a metric model would take for one of its own in feet", () => {
    // The study is stored words in the units it was drawn in; the area's unit is in the column head.
    const metric = executeCommand(model, commandSchema.parse({ type: "set_model_unit_system", unitSystem: "metric", expected: "imperial" }));
    if (!metric.ok) throw new Error(metric.error.message);
    const leaks = sheetProof(metric.model, S.sheetId, { projectName: "Showcase" }).findings.filter((f) => f.kind === "unit_leak" && f.source === "generated");
    expect(leaks).toEqual([]);
  });

  it("saves none of the study's rooms, zones or equipment in the campus", () => {
    for (const id of [...Object.values(S.spaces), ...Object.values(S.zones), S.unitId, S.fanId]) expect(model.elements[id]).toBeUndefined();
  });

  describe("the study, drawn in a copy", () => {
    const { asDrawn, fanRaised } = schoolVentilationStudy(model, run);
    const unit = S.unitId as ElementId;

    it("pins each room's use from the library", () => {
      const useOf = (id: string) => {
        const space = asDrawn.elements[id];
        return space?.kind === "space" ? space.use?.useId : undefined;
      };
      expect(useOf(S.spaces.classroom)).toBe("classroom_5_8");
      expect(useOf(S.spaces.art)).toBe("art_classroom");
      expect(useOf(S.spaces.gym)).toBe("gym_play_area");
    });

    it("reads the art room's table and its required exhaust against the fan drawn in it", () => {
      expect(renderVentilationTable(asDrawn, { kind: "ventilation", scope: { kind: "zone", zoneId: S.zones.art as ElementId } }).text).toContain("Total outdoor air 380 cfm; exhaust 700 cfm (IMC 2021).");
      const balance = renderPressurizationTable(asDrawn, { kind: "pressurization", scope: { kind: "zone", zoneId: S.zones.art as ElementId } }).text;
      expect(balance).toContain("EF-S1 | Exhaust | School · Art room | −700");
      expect(balance).toContain("exhaust required 700 cfm");
    });

    it("warns that too much of the art room's air can return to the shared unit, until the fan is raised", () => {
      const before = evaluateMultiZoneSystemFromModel(asDrawn.elements, unit, { standard: "imc" });
      expect(before.unitComparison).toBe("meets");
      expect(before.recirculation).toMatchObject({ status: "over", groups: [{ maxSupplyFraction: 0.1, spaceIds: [S.spaces.art], suppliedCfm: 1500, exhaustCfm: 700, returnedCfm: 800, within: false }] });
      const warnings = before.issues.filter((i) => i.severity === "warning");
      expect(warnings).toHaveLength(1);
      expect(warnings[0]?.cite?.map((c) => c.clause)).toEqual(["Table 403.3.1.1 note g; 403.2.1 item 4"]);

      const after = evaluateMultiZoneSystemFromModel(fanRaised.elements, unit, { standard: "imc" });
      expect(after.recirculation).toMatchObject({ status: "within", groups: [{ exhaustCfm: 900, returnedCfm: 600, within: true }] });
      expect(after.issues.filter((i) => i.severity === "warning")).toHaveLength(0);
    });
  });
});
