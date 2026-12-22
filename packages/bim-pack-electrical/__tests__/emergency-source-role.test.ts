/**
 * @jest-environment node
 *
 * Emergency lighting modelled as specified (idea bank #21): a fixture's
 * emergency source and its role are read separately. Synthetic fixtures only.
 *
 * Before: a fixture flagged emergency and fed from an inverter ("INV-1") was
 * read as a battery pack (derated to 60 % at 90 minutes), and a sign-only type
 * given the exit/emergency combo profile lit the floor as emergency heads.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, builtinPartType, executeCommand, withUpgradePolicy, type Command, type ModelState, type PartTypeDefinition, type Revision } from "@permitzip/bim-kernel";
import { egressGridUse, emergencyEvidenceGaps, collectPlacedLuminaires, evaluateEgressPhotometrics, evaluateExteriorSitePhotometrics, exportRadianceScene } from "@permitzip/bim-pack-electrical";

installFirstPartyAddOns();

const FT = 304.8;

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

function build(signRole: string | null, options: {
  source?: string;
  exterior?: boolean;
  description?: string;
  normal?: boolean;
  power?: "battery_pack" | "inverter";
} = {}): ModelState {
  const panel = builtinPartType("builtin:panelboard-225@1")!;
  const troffer = builtinPartType(options.normal ? "builtin:troffer-2x4-led@1" : "builtin:troffer-2x4-led-em@1")!;
  const commands: Command[] = [
    { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
    // A 277/480 V lighting inverter, made from the built-in panelboard (synthetic).
    { type: "save_part_types", types: [{ typeId: "type-inv", definition: { ...panel.definition, familyName: options.source ?? "Lighting inverter", typeName: "277/480 V", typeValues: { ...panel.definition.typeValues, voltage: 480 } } }, { typeId: troffer.id, definition: troffer.definition }] },
    { type: "place_part", partId: "inv-1", typeId: "type-inv", levelId: "L1", position: { x: 0, y: 0 }, mark: options.description ? "LP-1" : "INV-1" },
    { type: "place_part", partId: "em-1", typeId: troffer.id, levelId: "L1", position: { x: 10 * FT, y: 3 * FT }, offsetMm: 9 * FT, mark: "EM-1", values: { "electrical.egress_fixture": !options.normal, ...(options.power ? { "electrical.emergency_mode": options.power } : {}) } },
    { type: "create_service_link", linkId: "inv-1-c1", sourceId: "inv-1", description: options.description ?? "", members: [{ elementId: "em-1" }] },
    {
      type: "place_part",
      partId: "ex-1",
      typeId: "type-ex1",
      partType: options.exterior ? { ...SIGN, familyName: "Exterior wall pack" } : SIGN,
      levelId: "L1",
      position: { x: 20 * FT, y: 3 * FT },
      offsetMm: 8 * FT,
      mark: "EX-1",
      values: { "electrical.photometric_profile": "exit_combo_wall_pack", "electrical.egress_fixture": true, ...(signRole ? { "electrical.emergency_role": signRole } : {}) },
    },
  ];
  return withUpgradePolicy(
    () => true,
    () => {
      let m: ModelState = { modelId: "em-source-role", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
      for (const cmd of commands) {
        const r = executeCommand(m, cmd);
        if (!r.ok) throw new Error(`${cmd.type} failed: ${r.error.message}`);
        m = r.model;
      }
      return m;
    },
  );
}

const photoOf = (model: ModelState, id: string) => {
  const found = collectPlacedLuminaires(model).find((l) => l.id === id);
  if (!found) throw new Error(`no luminaire ${id}`);
  return found.photo;
};

describe("emergency source and role, read separately", () => {
  it("a fixture flagged emergency on an inverter's circuit runs on the inverter: full output, no battery derate", () => {
    const em = photoOf(build("exit_sign"), "em-1");
    expect({ mode: em.emergencyMode, scale: em.emergencyScale, endOfDischarge: em.endOfDischargeFactor, sign: em.isExitSignOnly }).toEqual({ mode: "inverter", scale: 1, endOfDischarge: 1, sign: false });
  });

  it("a sign stated as an exit sign lights no floor, even with the combo profile", () => {
    const ex = photoOf(build("exit_sign"), "ex-1");
    expect({ sign: ex.isExitSignOnly, heads: ex.isEmergencyOnly, scale: ex.emergencyScale }).toEqual({ sign: true, heads: false, scale: 0 });
  });

  it("with no role stated, the sign is still read from its name and profile as before", () => {
    const ex = photoOf(build(null), "ex-1");
    expect({ sign: ex.isExitSignOnly, heads: ex.isEmergencyOnly }).toEqual({ sign: false, heads: true });
    expect(ex.emergencyScale).toBeGreaterThan(0);
  });

  it.each(["Solar PV inverter", "Lighting inverter", "Emergency inverter", "Emergency lighting inverter"])("does not turn a normal fixture on a %s into emergency lighting", (source) => {
    const model = build("exit_sign", { source, normal: true });
    expect(evaluateEgressPhotometrics(model).emergencyFixtureCount).toBe(0);
    expect(photoOf(model, "em-1").emergencyMode).toBe("none");
  });

  it("credits an emergency inverter when the branch independently marks the load as emergency lighting", () => {
    const model = build("exit_sign", { source: "Emergency inverter", normal: true, description: "Life safety" });
    expect(evaluateEgressPhotometrics(model).emergencyFixtureCount).toBe(1);
    expect(photoOf(model, "em-1").emergencyMode).toBe("inverter");
  });

  it("uses an inverter declaration only for an independently emergency fixture, still as a preview", () => {
    const onSource = (source: string, role: string, normal = false) => {
      const model = build("exit_sign", { source, normal });
      const part = model.elements["inv-1"];
      if (part?.kind !== "part") throw new Error("Missing source");
      const changed = { ...part, values: { ...part.values, "electrical.standby_role": role } };
      return photoOf({ ...model, elements: { ...model.elements, [part.id]: changed } }, "em-1");
    };
    expect(onSource("Inverter", "inverter")).toMatchObject({ emergencyMode: "inverter", emergencyRating: { source: "inferred" } });
    expect(onSource("Inverter", "inverter", true).emergencyMode).toBe("none");
    expect(onSource("Lighting inverter", "none").emergencyMode).toBe("battery_pack");
    expect(onSource("Grid-tied PV lighting inverter", "auto").emergencyMode).toBe("battery_pack");
  });

  it("keeps the battery derate on a PV supply even if the mark is INV-1", () => {
    const em = photoOf(build("exit_sign", { source: "Solar PV inverter" }), "em-1");
    expect([em.emergencyMode, em.endOfDischargeFactor]).toEqual(["battery_pack", 0.6]);
  });

  it("does not use a free-text note as proof of inverter backup", () => {
    const model = build("exit_sign", { source: "Normal panel", description: "Not on inverter" });
    expect(photoOf(model, "em-1").emergencyMode).toBe("battery_pack");
  });

  it("honors an explicit power source on either type of circuit", () => {
    expect(photoOf(build("exit_sign", { power: "battery_pack" }), "em-1").emergencyMode).toBe("battery_pack");
    expect(photoOf(build("exit_sign", { source: "Panel", power: "inverter" }), "em-1").emergencyMode).toBe("inverter");
  });

  it("ignores a different adapter on the same legacy trade", () => {
    const model = build("exit_sign");
    const link = model.elements["inv-1-c1"];
    if (link?.kind !== "service_link") throw new Error("Missing service link");
    const other = { ...model, elements: { ...model.elements, [link.id]: { ...link, adapter: "fa" } } };
    expect(photoOf(other, "em-1").emergencyMode).toBe("battery_pack");
  });

  it("keeps an exterior sign on the inventory without giving it normal floor light", () => {
    const zone = { id: "door", name: "Door", outline: [{ x: 5000, y: 0 }, { x: 7000, y: 0 }, { x: 7000, y: 2000 }, { x: 5000, y: 2000 }] };
    const site = (role: string) => evaluateExteriorSitePhotometrics(build(role, { exterior: true }), { zones: [zone] });
    const sign = site("exit_sign");
    expect(sign.totalExteriorLuminaires).toBe(1);
    expect(sign.overallMaxFc).toBe(0);
    expect(site("emergency_heads").overallMaxFc).toBe(0);
    expect(site("luminaire").overallMaxFc).toBeGreaterThan(0);
  });

  it("respects the same role in the exported normal-light scene", () => {
    expect(exportRadianceScene(build("exit_sign")).summary.luminaireCount).toBe(1);
    expect(exportRadianceScene(build("emergency_heads")).summary.luminaireCount).toBe(1);
    expect(exportRadianceScene(build("luminaire")).summary.luminaireCount).toBe(2);
  });
});

describe("emergency illumination credit", () => {
  const route = { id: "route", levelId: "L1", name: "Below the troffer", outline: [
    { x: 9 * FT, y: 2 * FT }, { x: 11 * FT, y: 2 * FT },
    { x: 11 * FT, y: 4 * FT }, { x: 9 * FT, y: 4 * FT },
  ] };
  const rated = {
    "electrical.emergency_mode": "inverter",
    "electrical.emergency_lumens": 1800,
    "electrical.emergency_runtime_min": 90,
    "electrical.emergency_end_factor": 0.8,
  };
  function check(values: Record<string, number | string | boolean>) {
    const model = build("exit_sign");
    const r = withUpgradePolicy(() => true, () => executeCommand(model, { type: "set_element_values", elementIds: ["em-1"], values }));
    if (!r.ok) throw new Error(r.error.message);
    return evaluateEgressPhotometrics(r.model, { explicitOnly: true, egressPaths: [route] });
  }

  it("previews the inferred inverter without claiming verified output or capacity", () => {
    const result = check({ "electrical.egress_fixture": true });
    expect(result.overallAvgFc90Min).toBeGreaterThan(1);
    expect(result.coverage.status).toBe("not_checked");
    expect(egressGridUse(result.paths[0]!)).toBe("preview");
    expect(result.pass).toBe(false);
    expect(result.pass90Min).toBe(false);
    expect(result.paths[0]!.evidence).toMatchObject({
      status: "not_checked", reason: "unverified_emergency_output",
      unverifiedFixtures: [{ id: "em-1", missing: ["source", "output", "runtime", "end_factor"] }],
    });
  });

  it("uses a declared end factor even on an inverter and accepts the duration boundary", () => {
    const result = check(rated);
    expect(result.coverage.status).toBe("pass");
    expect(egressGridUse(result.paths[0]!)).toBe("checked");
    expect(result.overallAvgFc90Min).toBeCloseTo(0.8 * result.overallAvgFc, 1);
    expect(check({ ...rated, "electrical.emergency_end_factor": 0 }).coverage.status).toBe("fail");
  });

  it("keeps fixture ratings independent of the duration specified by a check", () => {
    const rating = { source: "declared", output: "ballast_factor", runtimeMin: 90, endFactor: 0.8 } as const;
    expect(emergencyEvidenceGaps(rating, 90)).toEqual([]);
    expect(emergencyEvidenceGaps(rating, 120)).toEqual(["runtime"]);
    const ballast = check({
      "electrical.emergency_mode": "generator_circuit", "electrical.emergency_ballast_factor": 0.75,
      "electrical.emergency_runtime_min": 120, "electrical.emergency_end_factor": 1,
    });
    expect(ballast.pass90Min).toBe(true);
  });

  it("does not promote a rated initial output to a runtime or a retained fraction", () => {
    const result = check({ "electrical.emergency_mode": "inverter", "electrical.emergency_lumens": 1800 });
    expect(result.passInitial).toBe(true);
    expect(result.pass90Min).toBe(false);
    expect(result.paths[0]!.evidence).toMatchObject({
      status: "not_checked", unverifiedFixtures: [{ id: "em-1", missing: ["runtime", "end_factor"] }],
    });
  });

  it.each([
    { key: "electrical.emergency_runtime_min", value: 89.99 },
    { key: "electrical.emergency_end_factor", value: 1.1 },
    { key: "electrical.emergency_end_factor", value: -0.1 },
    { key: "electrical.emergency_lumens", value: -10 },
  ])("refuses unsupported credit for $key = $value", ({ key, value }) => {
    const result = check({ ...rated, [key]: value });
    expect(result).toMatchObject({ pass: false, pass90Min: false, passingPaths: 0, failingPaths: 0, coverage: { status: "not_checked" } });
  });
});
