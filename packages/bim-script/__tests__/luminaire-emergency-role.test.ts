/**
 * @jest-environment node
 *
 * `electrical.setLuminaireIes` states a fixture's emergency role (idea bank
 * #21): `emergencyRole: "exit_sign"` sets `electrical.emergency_role`, so the
 * egress calc reads a sign as a sign whatever its name. Before, the kit had no
 * such option and the role was only guessed from the fixture's name.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, executeCommand, type ModelState, type PartTypeDefinition, type Revision } from "@permitzip/bim-kernel";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import { defineScript, electrical, runScript, sliceModel, type LuminaireIesSpec } from "../src";

installFirstPartyAddOns();

const SIGN: PartTypeDefinition = {
  familyName: "Edge-lit exit",
  typeName: "EX1",
  category: "lighting_fixture",
  typeParams: [],
  typeValues: {},
  instanceParams: [],
  connectors: [],
  geometry: [{ kind: "box", center: [0, 0, 100], size: [300, 60, 200] }],
  symbol: [{ kind: "rect", center: [0, 0], size: [300, 60] }],
  tagFields: ["mark"],
  source: { kind: "builtin", libraryVersion: "test" },
};

function withSign(): ModelState {
  let m: ModelState = { modelId: "kit-em-role", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  for (const cmd of [
    { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
    { type: "place_part", partId: "ex-1", typeId: "type-ex1", partType: SIGN, levelId: "L1", position: { x: 0, y: 0 }, offsetMm: 2400, mark: "EX-1" },
  ] as const) {
    const r = executeCommand(m, cmd);
    if (!r.ok) throw new Error(r.error.message);
    m = r.model;
  }
  return m;
}

it("setLuminaireIes writes the stated emergency role", async () => {
  const model = withSign();
  const spec: LuminaireIesSpec = { profile: "exit_combo_wall_pack", emergencyRole: "exit_sign", emergencyRuntimeMin: 120, emergencyEndFactor: 0.8 };
  const script = defineScript({
    kind: "layout",
    reads: { kinds: ["part"] },
    parameters: {},
    run(ctx) {
      electrical.setLuminaireIes(ctx, "ex-1", spec);
    },
  });
  const out = await runScript(script, { slice: sliceModel(model, script.manifest.reads, [], SERVER_FEATURES), values: {}, scriptHash: "sample" });
  expect(JSON.stringify(out)).toContain('"electrical.emergency_runtime_min":120');
  expect(JSON.stringify(out)).toContain('"electrical.emergency_end_factor":0.8');
  expect(JSON.stringify(out)).toContain('"electrical.emergency_role":"exit_sign"');
});
