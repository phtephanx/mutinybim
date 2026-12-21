/**
 * @jest-environment node
 *
 * Turning emergency on for a fixture writes the same power source from a
 * script (`equipment.controlZone`) as from the editor's Controls dialog and
 * Inspector (idea bank #21). Both call the electrical pack's
 * `emergencyModeOnEnable`. Synthetic fixtures only.
 *
 * Before: the kit kept a stated generator or inverter and wrote a battery pack
 * for everything else, so a fixture on a lighting inverter's branch got a
 * battery pack from a script but was left to its circuit by the editor.
 *
 * Later both wrote the battery fallback into the stored source on a wiring-only
 * change, so an unspecified source read as declared and earned egress credit.
 * Now a wiring change keeps a stated instance or type source and leaves an
 * unspecified one unspecified: battery stays an inferred display default.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, builtinPartType, executeCommand, withUpgradePolicy, type Command, type ModelState, type ParamValue, type Revision } from "@permitzip/bim-kernel";
import { collectPlacedLuminaires, emergencyEvidenceGaps } from "@permitzip/bim-pack-electrical";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import { syncLuminaireEmergencyEdits } from "../../bim-editor/src/editor/electrical/emergency-sync";
import { defineScript, equipment, runScript, sliceModel, type ScriptOutput } from "../src";

installFirstPartyAddOns();

const FT = 304.8;

/** A source part feeding one troffer on an electrical branch circuit. */
function build(
  source: { family: string; mark: string },
  stated?: string,
  extra: { instance?: Record<string, ParamValue>; type?: Record<string, ParamValue> } = {},
): ModelState {
  const panel = builtinPartType("builtin:panelboard-225@1")!;
  const base = builtinPartType("builtin:troffer-2x4-led@1")!;
  // A firm type that states its emergency power source at type level.
  const troffer = extra.type
    ? {
        ...base,
        definition: {
          ...base.definition,
          typeParams: [...base.definition.typeParams, { name: "electrical.emergency_mode", label: "Emergency power source", kind: "choice" as const, choices: ["none", "battery_pack", "generator_circuit", "inverter"] }],
          typeValues: { ...base.definition.typeValues, ...extra.type },
        },
      }
    : base;
  const values: Record<string, ParamValue> = { "electrical.egress_fixture": false, ...(stated ? { "electrical.emergency_mode": stated } : {}), ...extra.instance };
  const commands: Command[] = [
    { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
    { type: "save_part_types", types: [{ typeId: "type-src", definition: { ...panel.definition, familyName: source.family, typeName: "277/480 V", typeValues: { ...panel.definition.typeValues, voltage: 480 } } }, { typeId: troffer.id, definition: troffer.definition }] },
    { type: "place_part", partId: "src-1", typeId: "type-src", levelId: "L1", position: { x: 0, y: 0 }, mark: source.mark },
    { type: "place_part", partId: "lt-1", typeId: troffer.id, levelId: "L1", position: { x: 10 * FT, y: 3 * FT }, offsetMm: 9 * FT, mark: "F1", values },
    { type: "create_service_link", linkId: "src-1-c1", sourceId: "src-1", members: [{ elementId: "lt-1" }] },
  ];
  return withUpgradePolicy(
    () => true,
    () => {
      let m: ModelState = { modelId: "em-kit-editor", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
      for (const cmd of commands) {
        const r = executeCommand(m, cmd);
        if (!r.ok) throw new Error(`${cmd.type} failed: ${r.error.message}`);
        m = r.model;
      }
      return m;
    },
  );
}

/** What the editor writes to `electrical.emergency_mode` when the fixture is set to switched EM. */
function editorWrites(model: ModelState): ParamValue | null | undefined {
  const part = model.elements["lt-1"];
  if (part?.kind !== "part") throw new Error("missing fixture");
  const type = model.elements[part.typeId];
  const synced = syncLuminaireEmergencyEdits(part, type?.kind === "part_type" ? type.definition : null, { emergency_mode: "switched" }, {}, model.elements);
  return synced.packValues["electrical.emergency_mode"];
}

/** What the kit writes, and the model after applying it. */
async function kitWrites(model: ModelState, ids?: string[]): Promise<{ mode: ParamValue | null | undefined; after: ModelState }> {
  const script = defineScript({
    kind: "layout",
    reads: ids ? { ids } : { kinds: ["part", "part_type", "service_link"] },
    parameters: {},
    run(ctx) {
      equipment.controlZone(ctx, { leg: "a", controllers: [], loads: ["lt-1"], emergencyMode: "switched" });
    },
  });
  const output: ScriptOutput = await runScript(script, { slice: sliceModel(model, script.manifest.reads, [], SERVER_FEATURES), values: {}, scriptHash: "em-kit-editor" });
  if (output.kind !== "edits") throw new Error(`expected edits, got ${output.kind}`);
  let mode: ParamValue | null | undefined;
  let after = model;
  for (const batch of output.batches) {
    for (const cmd of batch.commands) {
      if (cmd.type === "set_element_values" && cmd.values && "electrical.emergency_mode" in cmd.values) mode = cmd.values["electrical.emergency_mode"];
    }
    const r = withUpgradePolicy(() => true, () => executeCommand(after, batch));
    if (!r.ok) throw new Error(`${batch.type} failed: ${r.error.message}`);
    after = r.model;
  }
  return { mode, after };
}

const photoOf = (model: ModelState) => collectPlacedLuminaires(model).find((l) => l.id === "lt-1")?.photo;
const modeOf = (model: ModelState) => photoOf(model)?.emergencyMode;

/** Rated output, runtime and retained output: everything but the source. */
const EVIDENCE: Record<string, ParamValue> = {
  "electrical.egress_fixture": true,
  "electrical.emergency_lumens": 1800,
  "electrical.emergency_runtime_min": 90,
  "electrical.emergency_end_factor": 0.8,
};

/** Applies the editor's wiring-only sync to the model. */
function applyEditor(model: ModelState): ModelState {
  const part = model.elements["lt-1"];
  if (part?.kind !== "part") throw new Error("missing fixture");
  const type = model.elements[part.typeId];
  const synced = syncLuminaireEmergencyEdits(part, type?.kind === "part_type" ? type.definition : null, { emergency_mode: "switched" }, {}, model.elements);
  const r = withUpgradePolicy(() => true, () => executeCommand(model, { type: "set_element_values", elementIds: ["lt-1"], values: synced.packValues }));
  if (!r.ok) throw new Error(r.error.message);
  return r.model;
}

const gapsOf = (model: ModelState) => {
  const photo = photoOf(model);
  if (!photo) throw new Error("missing photometrics");
  return emergencyEvidenceGaps(photo.emergencyRating, 90);
};

describe("emergency power source on enable: kit and editor agree", () => {
  it("a PV inverter is not emergency backing: both leave the source unspecified, shown as an inferred battery pack", async () => {
    const model = build({ family: "Solar PV inverter", mark: "INV-1" });
    const kit = await kitWrites(model);
    expect({ kit: kit.mode, editor: editorWrites(model) }).toEqual({ kit: null, editor: null });
    expect(modeOf(kit.after)).toBe("battery_pack");
    expect(photoOf(kit.after)?.emergencyRating.source).toBe("inferred");
  });

  it("a mark of INV-1 on an ordinary panel is not proof of an inverter: both leave the source unspecified", async () => {
    const model = build({ family: "Panelboard", mark: "INV-1" });
    const kit = await kitWrites(model);
    expect({ kit: kit.mode, editor: editorWrites(model) }).toEqual({ kit: null, editor: null });
    expect(modeOf(kit.after)).toBe("battery_pack");
    expect(photoOf(kit.after)?.emergencyRating.source).toBe("inferred");
  });

  it("a lighting inverter on a branch link: both leave the source to the circuit, which reads as inverter", async () => {
    const model = build({ family: "Lighting inverter", mark: "LI-1" });
    const kit = await kitWrites(model);
    expect({ kit: kit.mode, editor: editorWrites(model) }).toEqual({ kit: null, editor: null });
    expect(modeOf(kit.after)).toBe("inverter");
  });

  it("asks for the omitted source before falling back to battery on a fixture-only slice", async () => {
    const model = build({ family: "Lighting inverter", mark: "LI-1" });
    await expect(kitWrites(model, ["lt-1"])).rejects.toThrow(/src-1.*reads\.ids/);
    const kit = await kitWrites(model, ["lt-1", "src-1"]);
    expect(kit.mode).toBeNull();
    expect(modeOf(kit.after)).toBe("inverter");
  });

  it("a stated power source is kept by both, even on a lighting inverter", async () => {
    const model = build({ family: "Lighting inverter", mark: "LI-1" }, "generator_circuit");
    const kit = await kitWrites(model);
    expect({ kit: kit.mode, editor: editorWrites(model) }).toEqual({ kit: "generator_circuit", editor: "generator_circuit" });
    expect(modeOf(kit.after)).toBe("generator_circuit");
  });
});

describe("a wiring-only change keeps the source's provenance", () => {
  const panel = { family: "Panelboard", mark: "LP-1" };

  it("regression: an unspecified source stays inferred after switching the wiring, and earns no credit", async () => {
    const model = build(panel, undefined, { instance: EVIDENCE });
    expect(photoOf(model)?.emergencyRating.source).toBe("inferred");
    const kit = await kitWrites(model);
    const editor = applyEditor(model);
    expect({ kit: kit.mode, editor: editorWrites(model) }).toEqual({ kit: null, editor: null });
    for (const after of [kit.after, editor]) {
      expect(photoOf(after)?.emergencyMode).toBe("battery_pack");
      expect(photoOf(after)?.emergencyRating.source).toBe("inferred");
      expect(gapsOf(after)).toEqual(["source"]);
    }
  });

  it("an explicitly declared battery pack stays declared and passes the evidence check", async () => {
    const model = build(panel, "battery_pack", { instance: EVIDENCE });
    const kit = await kitWrites(model);
    const editor = applyEditor(model);
    expect({ kit: kit.mode, editor: editorWrites(model) }).toEqual({ kit: "battery_pack", editor: "battery_pack" });
    for (const after of [kit.after, editor]) {
      expect(photoOf(after)?.emergencyRating.source).toBe("declared");
      expect(gapsOf(after)).toEqual([]);
    }
  });

  it("an instance declaration is preserved on a wiring change", async () => {
    const model = build(panel, "generator_circuit", { instance: EVIDENCE });
    const kit = await kitWrites(model);
    const editor = applyEditor(model);
    for (const after of [kit.after, editor]) {
      expect(photoOf(after)?.emergencyMode).toBe("generator_circuit");
      expect(photoOf(after)?.emergencyRating.source).toBe("declared");
      expect(gapsOf(after)).toEqual([]);
    }
  });

  it("a type-level declaration is preserved and is not copied onto the instance", async () => {
    const model = build(panel, undefined, { instance: EVIDENCE, type: { "electrical.emergency_mode": "generator_circuit" } });
    const kit = await kitWrites(model);
    const editor = applyEditor(model);
    expect({ kit: kit.mode, editor: editorWrites(model) }).toEqual({ kit: null, editor: null });
    for (const after of [kit.after, editor]) {
      expect(photoOf(after)?.emergencyMode).toBe("generator_circuit");
      expect(photoOf(after)?.emergencyRating.source).toBe("declared");
      expect(gapsOf(after)).toEqual([]);
    }
  });

  it("an instance turned off earlier lets the type declaration show through again", async () => {
    const model = build(panel, "none", { instance: { ...EVIDENCE, "electrical.egress_fixture": false }, type: { "electrical.emergency_mode": "battery_pack" } });
    expect(modeOf(model)).toBe("none");
    const editor = applyEditor(model);
    expect(photoOf(editor)?.emergencyMode).toBe("battery_pack");
    expect(photoOf(editor)?.emergencyRating.source).toBe("declared");
  });
});
