// A script-only example of structural member settings. Values are illustrative, not engineering recommendations.
import { building, defineScript, units } from "@permitzip/bim-script";

const BEAM_ID = "EXAMPLE-STRUCTURAL-MEMBER-SETTINGS";
const TYPE_ID = "EXAMPLE-STRUCTURAL-MEMBER-SETTINGS-TYPE";

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["beam", "element_type"] },
  parameters: {},
  run(ctx) {
    const existing = ctx.model.find(BEAM_ID);
    if (existing) {
      if (existing.kind !== "beam" || existing.classId !== "struct.beam_steel") {
        throw new Error(`${BEAM_ID} exists but is not the example structural steel beam.`);
      }
      const type = ctx.model.find(TYPE_ID);
      ctx.report("Structural member settings", {
        beam: BEAM_ID,
        section: existing.values?.["struct.section"] ?? null,
        inheritedSectionBehavior: type?.kind === "element_type" ? type.values?.["struct.section_behavior"] ?? null : null,
        memberMomentGradientOverride: existing.values?.["struct.moment_gradient_factor"] ?? null,
        note: "Illustrative saved settings only; no design calculation is run.",
      });
      ctx.label("Inspect the existing structural member settings example");
      return;
    }

    const level = ctx.model.levels()[0]?.id ?? building.level(ctx, { id: "STRUCTURAL-MEMBER-SETTINGS-L1", name: "Structural settings example", elevation: units.ft(0) });
    building.beam(ctx, {
      id: BEAM_ID,
      level,
      from: { x: units.ft(0), y: units.ft(0) },
      to: { x: units.ft(20), y: units.ft(0) },
      classId: "struct.beam_steel",
      section: "W16X26",
      mark: "SETTINGS-1",
    });
    ctx.edit({
      type: "create_element_type",
      typeId: TYPE_ID,
      name: "Illustrative W16×26 member settings",
      classId: "struct.beam_steel",
      forKinds: ["beam"],
      values: {
        "struct.section": "W16X26",
        "struct.grade": "A992",
        "struct.section_behavior": "Non-composite",
        "struct.boundary_condition": "Pinned–Pinned",
        "struct.top_flange_continuously_restrained": true,
        "struct.bottom_flange_continuously_restrained": false,
        "struct.unbraced_length": 4000,
        "struct.moment_gradient_factor": 1,
        "struct.serviceability.relative_deflection_limit": 360,
        "struct.serviceability.absolute_deflection_limit": 25.4,
      },
    });
    ctx.edit({ type: "set_element_type", elementIds: [BEAM_ID], typeId: TYPE_ID });
    // The member value overrides its type's Cb. The Inspector can clear it to restore 1.0 from the type.
    ctx.edit({ type: "set_element_values", elementIds: [BEAM_ID], values: { "struct.moment_gradient_factor": 1.1 } });
    ctx.report("Structural member settings", {
      beam: BEAM_ID,
      type: TYPE_ID,
      typeDefaults: "Explicit section, grade, behavior, boundary, restraint, Lb, Cb and serviceability criteria",
      memberOverride: { key: "struct.moment_gradient_factor", value: 1.1, typeValue: 1 },
      note: "Illustrative values only; they are not engineering recommendations and no design calculation is run.",
    });
    ctx.label("Set explicit structural member defaults and one member override");
  },
});
