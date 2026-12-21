/** @jest-environment node */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { evaluateEgressPhotometrics } from "@permitzip/bim-pack-electrical";
import { DEFAULT_SETTINGS, builtinPartType, executeCommand, withUpgradePolicy, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { buildPhotometricsHeatmap } from "../src/editor/electrical/photometrics-heatmap";

it("does not paint an unchecked corridor as measured dark cells", () => {
  const commands: Command[] = [
    { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
    { type: "add_architecture", levelId: "L1", walls: [], openings: [], casework: [],
      rooms: [{ roomId: "corridor", number: "01", name: "Egress Corridor",
        outline: [{ x: 0, y: 0 }, { x: 3000, y: 0 }, { x: 3000, y: 1500 }, { x: 0, y: 1500 }] }] },
  ];
  let model: ModelState = { modelId: "dark-corridor", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  for (const command of commands) {
    const edited = executeCommand(model, command);
    if (!edited.ok) throw new Error(edited.error.message);
    model = edited.model;
  }
  expect(buildPhotometricsHeatmap(model, "egress", "L1")).toMatchObject({
    overlay: null, pass: false, summary: expect.stringMatching(/not checked.*emergency fixture evidence/i),
  });
});

it("keeps low readings on preview paths but outlines only checked failures in the same 3D heatmap", () => {
  installFirstPartyAddOns();
  const light = builtinPartType("builtin:troffer-2x4-led-em@1")!;
  const commands: Command[] = [
    { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
    { type: "save_part_types", types: [{ typeId: light.id, definition: light.definition }] },
  ];
  // Keep each corridor beyond the other fixture's 60 ft sampling radius.
  for (const [id, x, runtime] of [["preview", 0, 0], ["rated", 30000, 90]] as const) {
    commands.push(
      { type: "add_architecture", levelId: "L1", walls: [], openings: [], casework: [],
        rooms: [{ roomId: id, number: runtime ? "02" : "01", name: "Egress Corridor",
          outline: [{ x, y: 0 }, { x: x + 9000, y: 0 }, { x: x + 9000, y: 1800 }, { x, y: 1800 }] }] },
      { type: "place_part", levelId: "L1", typeId: light.id, partId: "em-" + id, position: { x: x + 900, y: 900 }, offsetMm: 2750 },
      { type: "set_element_values", elementIds: ["em-" + id], values: {
        "electrical.photometric_profile": "troffer_2x4_led", "electrical.egress_fixture": true,
        "electrical.emergency_mode": "battery_pack", "electrical.emergency_lumens": 10,
        "electrical.emergency_runtime_min": runtime, "electrical.emergency_end_factor": 0.6,
      } },
    );
  }
  let model: ModelState = { modelId: "mixed-egress", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  for (const command of commands) {
    const edited = withUpgradePolicy(() => true, () => executeCommand(model, command));
    if (!edited.ok) throw new Error(edited.error.message);
    model = edited.model;
  }
  const result = evaluateEgressPhotometrics(model, { level: "L1", gridSpacingFt: 2, workplaneHeightIn: 0 });
  const preview = result.paths.find((path) => path.evidence.status === "not_checked")!;
  const rated = result.paths.find((path) => path.evidence.status === "fail")!;
  expect(preview.evidence).toMatchObject({ reason: "unverified_emergency_output", candidateFixtureIds: ["em-preview"] });
  expect(preview.gridPoints.some((pt) => pt.fail)).toBe(true);
  expect(rated.gridPoints.some((pt) => pt.fail)).toBe(true);
  const { overlay, summary } = buildPhotometricsHeatmap(model, "egress", "L1");
  const cells = overlay!.cells;
  expect(cells.filter((cell) => cell.xMm < 30000).map((cell) => cell.value)).toEqual(preview.gridPoints.map((pt) => pt.fc));
  expect(cells.filter((cell) => cell.fail).map((cell) => [cell.xMm, cell.yMm])).toEqual(
    rated.gridPoints.filter((pt) => pt.fail).map((pt) => [pt.xMm, pt.yMm]),
  );
  expect(summary).toMatch(/previews.*checked paths/i);
});
