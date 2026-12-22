// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * End-to-end verification of ASHRAE 90.1 / 183 Building Envelope Schedule,
 * HVAC Load Basis Assumptions, ASHRAE 90.1 Table 9.6.1 LPD + configurable
 * plug-load densities, EnergyPlus 26.1.0 epJSON compilation binding,
 * single-source analytical solver/calc parity, Excel-style editable V2
 * schedules (Space Thermal Loads & Building Envelope Thermal), live sheet
 * block tables, and `@permitzip/bim-script` helpers.
 */
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import {
  BUILDING_ENVELOPE_THERMAL_SCHEDULE,
  SPACE_THERMAL_LOADS_SCHEDULE,
  renderBuildingEnvelopeTable,
  renderLoadAssumptionsTable,
} from "@permitzip/bim-pack-mechanical";
import {
  DEFAULT_SITE,
  SITE_ID,
  asElementId,
  type SiteElement,
  buildSheetSceneFor,
  executeCommand,
  fieldProviderRegistry,
  gatedRecordFeatures,
  resolveBlockTableScheduleView,
  sceneToSvg,
  withUpgradePolicy,
} from "@permitzip/bim-kernel";
import { openSchedule, validateScheduleDefinition } from "@permitzip/bim-kernel/schedules";
import { builtinCalcRegistry, pinSpaceUse } from "@permitzip/bim-calc";
import { spaceUseCatalog, spaceUseRateTargets } from "@permitzip/bim-library";
import { toSI } from "@permitzip/bim-units";
import { building, defineScript, mechanical, runScript, sliceModel, units } from "@permitzip/bim-script";
import {
  AnalyticalDesignDaySolver,
  SPACE_THERMAL_PARAM,
  compileModelToEpJson,
  extractThermalEnvelopeAndAssumptions,
  resolveDesignHumidityRatio,
  validateEpJsonDocument,
} from "../src";

describe("ASHRAE 90.1 / 183 building envelope & EnergyPlus 26.1 wiring", () => {
  const model = createShowcaseDemoModel("envelope-wiring-test");
  const report = extractThermalEnvelopeAndAssumptions(model);

  it("retains signed air-balance checks when peak enthalpy controls the humidity", () => {
    const day = { id: "chart", label: "Chart", season: "summer", basis: "peak_enthalpy", dryBulbC: 24, wetBulbC: 16, enthalpyKJPerKg: 47.264 } as const;
    const w = (47.264 - 1.006 * 24) / (2501 + 1.86 * 24);
    expect(resolveDesignHumidityRatio(day, 101325, true)).toBeCloseTo(w, 8);
    expect(resolveDesignHumidityRatio({ ...day, enthalpyKJPerKg: 1 }, 101325)).toBe(0.0005);
    expect(() => resolveDesignHumidityRatio({ ...day, enthalpyKJPerKg: 1 }, 101325, true)).toThrow(/humidity ratio/);
    expect(() => resolveDesignHumidityRatio({ ...day, wetBulbC: 25 }, 101325, true)).toThrow(/moisture/);
  });

  it("prints the peak chosen by EnergyPlus on both chart datums when wet bulb is also supplied", () => {
    const site: SiteElement = {
      ...DEFAULT_SITE, id: asElementId(SITE_ID), version: 1, authoredRev: {},
      designConditions: [
        { id: "chart", label: "Chart", season: "summer", basis: "peak_enthalpy", dryBulbC: 24, wetBulbC: 16, enthalpyKJPerKg: 47.264 },
        { id: "dew", label: "Dew", season: "summer", basis: "peak_dew_point", dryBulbC: 24, wetBulbC: 16, dewPointC: 11 },
      ],
    };
    const next = { ...model, elements: { ...model.elements, [SITE_ID]: site } };
    const doc = compileModelToEpJson(next).epJson as Record<string, Record<string, Record<string, unknown>>>;
    expect(Object.values(doc["SizingPeriod:DesignDay"]!)).toEqual(expect.arrayContaining([
      expect.objectContaining({ humidity_condition_type: "Enthalpy", enthalpy_at_maximum_dry_bulb: 47_264 }),
      expect.objectContaining({ humidity_condition_type: "DewPoint", wetbulb_or_dewpoint_at_maximum_dry_bulb: 11 }),
    ]));
    const days = extractThermalEnvelopeAndAssumptions(next).simulationBasis.designDays;
    expect(days.find((d) => d.id === "chart")?.enthalpyBtuPerLb).toBe(28);
    const text = (unitSystem: "metric" | "imperial") => renderLoadAssumptionsTable({ ...next, settings: { ...next.settings, unitSystem } }, { kind: "model" }).text;
    expect(text("imperial")).toContain("28.0 Btu/lb");
    const metric = text("metric");
    expect(metric).toContain("47.3 kJ/kg");
    expect(metric).toContain("11.0°C DP");
  });

  it("compiles authored wall, roof, ground slab, window, door, and infiltration properties directly into EnergyPlus 26.1 epJSON", () => {
    const compiled = compileModelToEpJson(model);
    const validation = validateEpJsonDocument(compiled.epJson);
    expect(validation.ok).toBe(true);
    expect(validation.errors).toEqual([]);

    const doc = compiled.epJson as Record<string, Record<string, Record<string, unknown>>>;
    const constructions = doc.Construction ?? {};
    const infiltration = doc["ZoneInfiltration:DesignFlowRate"] ?? {};

    // Authored wall, roof, slab, window, and door constructions must be emitted (not degraded to defaults).
    // The stucco wall type declares material.layer_set architecture.ext_wall_stucco_r20: it compiles as
    // that set's four layers plus the residual its authored R-4.38 adds, never as 254 mm of solid stucco.
    expect(constructions["Const_LayerSet_architecture.ext_wall_stucco_r20_R4_38"]).toBeDefined();
    expect(constructions["Const_Composite_architecture.stucco_white_t254_R4_38"]).toBeUndefined();
    // The standing-seam roof declares architecture.roof_standing_seam_r30. Its layers give R within 5 % of the
    // authored R-5.71, so the layers alone are the construction (no residual).
    expect(constructions["Const_LayerSet_architecture.roof_standing_seam_r30"]).toBeDefined();
    expect(constructions["Const_NoMass_R5_71"]).toBeUndefined();
    expect(constructions["Const_NoMass_R5_38"]).toBeDefined();
    // The terrazzo ground slab declares architecture.floor_terrazzo_on_concrete: its layers plus the authored R-1.76 residual.
    expect(constructions["Const_LayerSet_architecture.floor_terrazzo_on_concrete_R1_76"]).toBeDefined();
    expect(constructions["Const_Window_U1_98_S0_34"]).toBeDefined();
    expect(constructions["Const_Door_R0_169"]).toBeDefined();
    expect(constructions["Const_Door_R0_335"]).toBeDefined();

    // Per-space infiltration ACH must be emitted as ZoneInfiltration:DesignFlowRate
    const infilEntries = Object.values(infiltration);
    expect(infilEntries.length).toBeGreaterThanOrEqual(7);
    expect(infilEntries.some((entry) => entry.air_changes_per_hour === 0.4)).toBe(true);
    expect(infilEntries.some((entry) => entry.air_changes_per_hour === 0.35)).toBe(true);

    // Report digest matches EnergyPlus epJSON compiler digest identically
    expect(report.simulationBasis.epJsonDigest).toBe(compiled.digest);
    expect(report.simulationBasis.epJsonShortDigest).toHaveLength(12);
    expect(report.simulationBasis.climateZone).toBe("4A");
  });

  it("evaluates Climate Zone 4A prescriptive compliance, orientation WWR, and authored assembly rows accurately", () => {
    expect(report.totals.grossExteriorWallFt2).toBeGreaterThan(2500);
    expect(report.totals.glazingFt2).toBeGreaterThan(500);
    expect(report.totals.roofFt2).toBeGreaterThan(1500);
    expect(report.totals.groundSlabFt2).toBeGreaterThan(1400);
    expect(report.totals.overallWwrPct).toBeGreaterThan(15);
    expect(report.totals.overallWwrPct).toBeLessThanOrEqual(40);
    expect(report.totals.wwrCompliant).toBe(true);
    // The only EXCEEDS row is the uninsulated limestone terrace exposed floor: limestone now carries
    // ISO 10456 thermal data, so the row is checked instead of reported as DEFAULT.
    const exceeds = report.assemblies.filter((a) => a.compliance === "EXCEEDS");
    expect(exceeds.map((a) => `${a.category}: ${a.assemblyName}`)).toEqual(["Exposed Floor: Terrace & Entry Apron — Honed Limestone Pavers"]);
    expect(report.totals.exceedsCount).toBe(1);
    expect(report.totals.passCount).toBeGreaterThanOrEqual(12);

    const names = report.assemblies.map((a) => a.assemblyName);
    expect(names).toContain('Flat Concrete Roof Deck — Polyiso (R-31)');
    expect(names).toContain('Standing-Seam Metal Shed Roof — Polyiso (R-33)');
    expect(names.some((n) => n.includes("Smooth White Stucco"))).toBe(true);
    expect(names.some((n) => n.includes("Storefront Curtain Wall"))).toBe(true);
    expect(names.some((n) => n.includes("Honed Terrazzo"))).toBe(true);

    // Every authored assembly row carries its real EnergyPlus construction name & thermal mass metadata
    const stucco = report.assemblies.find((a) => a.assemblyName.includes("Smooth White Stucco"));
    expect(stucco?.epConstructionName).toBe("Const_LayerSet_architecture.ext_wall_stucco_r20_R4_38");
    expect(stucco?.thermalMassMode).toBe("layered_mass");
    expect(stucco?.heatCapacityJPerM2K).toBeGreaterThan(0);
    expect(stucco?.compliance).toBe("PASS");

    const cardinal = report.byOrientation.filter(
      (o) => o.orientation === "North" || o.orientation === "East" || o.orientation === "South" || o.orientation === "West",
    );
    expect(cardinal.every((o) => o.grossAreaFt2 > 0)).toBe(true);
  });

  it("uses ASHRAE 90.1-2019 Table 9.6.1 LPD & separate plug-load densities (never NEC 220.12 VA split) and supports firm space-use overrides", () => {
    // Space 101 (MEP / Electrical, storage use) has no authored override -> resolves from ASHRAE 90.1 storage row
    const mepRoom = report.spaceAssumptions.find((s) => s.spaceNumber === "101");
    expect(mepRoom).toBeDefined();
    expect(mepRoom?.lightingSource).toBe("space_use");
    expect(mepRoom?.equipmentSource).toBe("space_use");
    expect(mepRoom?.lpdWPerFt2).toBeCloseTo(0.43, 2);
    expect(mepRoom?.epdWPerFt2).toBeCloseTo(0.2, 2);

    // Authored spaces keep their authored overrides
    const studio = report.spaceAssumptions.find((s) => s.spaceNumber === "104");
    expect(studio).toBeDefined();
    expect(studio?.lightingSource).toBe("authored");
    expect(studio?.equipmentSource).toBe("authored");
    expect(studio?.infiltrationSource).toBe("authored");
    expect(studio?.lpdWPerFt2).toBeCloseTo(0.79, 2);
    expect(studio?.epdWPerFt2).toBeCloseTo(1.2, 2);
    expect(studio?.infiltrationAch).toBe(0.35);
    expect(studio?.isConvex).toBe(false);

    const plotter = report.spaceAssumptions.find((s) => s.spaceNumber === "105");
    expect(plotter?.epdWPerFt2).toBeCloseTo(2.5, 2);

    // Firm space-use overrides pin custom LPD + plug-load densities into parameterRates via pinSpaceUse
    const { catalog, issues } = spaceUseCatalog([
      {
        id: "firm_lab",
        revision: 1,
        name: "Biotech Lab",
        category: "Laboratory",
        rates: [
          { key: "mechanical.lighting_power_density", value: 1.15, unit: "W/ft2", cite: { code: "ASHRAE 90.1", edition: "2019", clause: "Table 9.6.1", verified: false } },
          { key: "mechanical.plug_load_density", value: 3.5, unit: "W/ft2", cite: { code: "Firm Standard", edition: null, clause: "Lab Plug Basis", verified: false } },
        ],
      },
    ]);
    expect(issues).toEqual([]);
    const firmLab = catalog.get("firm_lab");
    expect(firmLab).toBeDefined();
    const pinned = pinSpaceUse("firm:space-uses", firmLab!, spaceUseRateTargets());
    expect(typeof pinned).not.toBe("string");
    if (typeof pinned !== "string") {
      expect(pinned.parameterRates?.find((r) => r.key === "mechanical.lighting_power_density")?.value).toBeCloseTo(toSI(1.15, "W/ft2"), 3);
      expect(pinned.parameterRates?.find((r) => r.key === "mechanical.plug_load_density")?.value).toBeCloseTo(toSI(3.5, "W/ft2"), 3);
    }
  });

  it("supports Excel-style live editing in Space Thermal Loads & Building Envelope Thermal V2 schedules, flowing straight to EnergyPlus epJSON", () => {
    const registry = fieldProviderRegistry();
    const ctx = { viewId: "view-sched-space-thermal", revision: model.revision, registry };
    expect(validateScheduleDefinition(model, SPACE_THERMAL_LOADS_SCHEDULE, ctx)).toEqual([]);
    expect(validateScheduleDefinition(model, BUILDING_ENVELOPE_THERMAL_SCHEDULE, { ...ctx, viewId: "view-sched-envelope-thermal" })).toEqual([]);

    const session = openSchedule(model, SPACE_THERMAL_LOADS_SCHEDULE, ctx);
    const rows = session.rows();
    const idx101 = rows.elementIds.indexOf("sp-101");
    expect(idx101).toBeGreaterThanOrEqual(0);
    const row101Key = rows.rowKeys[idx101]!;

    // Edit LPD override (0.55 W/ft²), Plug Load override (1.40 W/ft²), Cooling SP (73 °F), and Occupants (4) directly through schedule planEdit
    const lpdPlan = session.planEdit({ rowKey: row101Key, columnId: SPACE_THERMAL_PARAM.lightingWPerM2, value: toSI(0.55, "W/ft2") });
    const plugPlan = session.planEdit({ rowKey: row101Key, columnId: SPACE_THERMAL_PARAM.plugLoadWPerM2, value: toSI(1.4, "W/ft2") });
    const clgPlan = session.planEdit({ rowKey: row101Key, columnId: SPACE_THERMAL_PARAM.coolingSetpointC, value: toSI(73, "degF") });
    const occPlan = session.planEdit({ rowKey: row101Key, columnId: "occupants", value: 4 });

    expect(lpdPlan.ok).toBe(true);
    expect(plugPlan.ok).toBe(true);
    expect(clgPlan.ok).toBe(true);
    expect(occPlan.ok).toBe(true);

    let next = model;
    for (const plan of [lpdPlan, plugPlan, clgPlan, occPlan]) {
      if (!plan.ok) throw new Error(plan.reason);
      for (const cmd of plan.commands) {
        const applied = withUpgradePolicy(() => true, () => executeCommand(next, cmd));
        expect(applied.ok).toBe(true);
        if (applied.ok) next = applied.model;
      }
    }

    const updatedReport = extractThermalEnvelopeAndAssumptions(next);
    const updated101 = updatedReport.spaceAssumptions.find((s) => s.spaceNumber === "101");
    expect(updated101?.lightingSource).toBe("authored");
    expect(updated101?.equipmentSource).toBe("authored");
    expect(updated101?.lpdWPerFt2).toBeCloseTo(0.55, 2);
    expect(updated101?.epdWPerFt2).toBeCloseTo(1.4, 2);
    expect(updated101?.coolingSetpointF).toBeCloseTo(73, 0);
    expect(updated101?.occupants).toBe(4);
    expect(updatedReport.simulationBasis.epJsonDigest).not.toBe(report.simulationBasis.epJsonDigest);

    // Building Envelope Thermal Schedule reads ElementType-backed U/R values and plans inline edits cleanly
    const envSession = openSchedule(model, BUILDING_ENVELOPE_THERMAL_SCHEDULE, { ...ctx, viewId: "view-sched-envelope-thermal" });
    const envRows = envSession.rows();
    const typeCol = envRows.values.get("type");
    const uCol = envRows.values.get("architecture.thermal_transmittance");
    expect(typeCol?.type).toBe("text");
    expect(uCol?.type).toBe("quantity");
    let stuccoIdx = -1;
    if (typeCol?.type === "text") {
      stuccoIdx = typeCol.values.findIndex((v) => String(v ?? "").includes("Smooth White Stucco"));
    }
    expect(stuccoIdx).toBeGreaterThanOrEqual(0);
    if (uCol?.type === "quantity") {
      expect(Number.isFinite(uCol.values[stuccoIdx])).toBe(true);
      expect(uCol.values[stuccoIdx]).toBeCloseTo(0.22, 2);
    }

    const editU = envSession.planEdit({ rowKey: envRows.rowKeys[stuccoIdx]!, columnId: "architecture.thermal_transmittance", value: 0.19 });
    expect(editU.ok).toBe(true);

    // Double-clicking a live sheet table block resolves cleanly to its backing editable spreadsheet view
    expect(resolveBlockTableScheduleView(model, "mech.building_envelope_table")?.viewId).toBe("view-sched-envelope-thermal");
    expect(resolveBlockTableScheduleView(model, "mech.load_assumptions_table")?.viewId).toBe("view-sched-space-thermal");
    expect(resolveBlockTableScheduleView(model, "mech.thermal_loads_table")?.viewId).toBe("view-sched-space-thermal");
    expect(resolveBlockTableScheduleView(model, "ventilation")?.viewId).toBe("view-sched-space-thermal");
  });

  it("unifies AnalyticalDesignDaySolver and mech.thermal_design_day_loads onto one heat-balance engine", async () => {
    const solver = new AnalyticalDesignDaySolver();
    const solved = await solver.solve({ model });
    expect(solved.status).toBe("succeeded");

    const calcRes = builtinCalcRegistry().run({
      calc: "mech.thermal_design_day_loads",
      inputs: { include_unconditioned: true },
      model,
    });
    expect(calcRes.ok).toBe(true);
    if (calcRes.ok) {
      const detail = calcRes.run.detail as { spaces: Array<{ spaceId: string; coolingTotalBtuh: number; heatingTotalBtuh: number }> };
      expect(detail.spaces.length).toBe(solved.spaces.length);
      // Same analytical engine -> space cooling/heating loads align tightly (differences only where governing 62.1 Voz differs from pinned OA)
      const sp104Calc = detail.spaces.find((s) => s.spaceId === "sp-104");
      const sp104Solver = solved.spaces.find((s) => s.spaceId === "sp-104");
      expect(sp104Calc).toBeDefined();
      expect(sp104Solver).toBeDefined();
    }
  });

  it("exposes configurable thermal loads and space-use LPD/plug densities through @permitzip/bim-script", async () => {
    const script = defineScript({
      kind: "layout",
      reads: {
        levels: true,
        kinds: ["space", "zone", "wall", "opening", "slab", "architecture.roof", "load_point"],
        calc: ["mech.building_envelope_summary"],
      },
      parameters: {},
      run(ctx) {
        const uses = building.spaceUses(ctx);
        const office = uses.find((u) => u.id === "office_space");
        const storage = uses.find((u) => u.id === "storage");
        const updated = mechanical.setSpaceThermalLoads(ctx, {
          spaceId: "sp-101",
          lightingPowerDensity: units.of("power_per_area", 0.5, "W/ft2"),
          plugLoadDensity: units.of("power_per_area", 1.25, "W/ft2"),
          infiltration: units.of("air_change_rate", 0.25, "ACH"),
          coolingSetpoint: units.of("temperature", 74, "degF"),
        });
        ctx.note({ publicNote: "Override Space 101 internal load basis for MEP equipment room." });
        const env = mechanical.envelopeSchedule(ctx);
        const glazing = (space: typeof env) => space.assemblies.find((a) => a.category === "Window / Glazing")?.netAreaM2;
        const room = { spaceIds: ["sp-201"] };
        ctx.report("Thermal script check", {
          officeLpd: office?.lpdWPerFt2,
          officePlug: office?.plugLoadWPerFt2,
          storageLpd: storage?.lpdWPerFt2,
          storagePlug: storage?.plugLoadWPerFt2,
          updated,
          wwrPct: env.overallWwrPct,
          displayedGlazing: glazing(mechanical.envelopeSchedule(ctx, room)),
          sourceGlazing: glazing(mechanical.envelopeSchedule(ctx, { ...room, sourcePrecision: true })),
        });
      },
    });
    const slice = sliceModel(model, script.manifest.reads, [], [...gatedRecordFeatures()]);
    const res = await runScript(script, { slice, values: {}, scriptHash: "test-thermal-script" });
    expect(res.kind).toBe("edits");
    if (res.kind === "edits") {
      const rep = res.report?.[0]?.value as Record<string, unknown>;
      expect(rep.displayedGlazing).toBe(8.17);
      expect(rep.sourceGlazing).toBeCloseTo(8.172176, 6);
      expect(rep.officeLpd).toBe(0.64);
      expect(rep.officePlug).toBe(0.75);
      expect(rep.storageLpd).toBe(0.43);
      expect(rep.storagePlug).toBe(0.2);
      const allCmds = res.batches.flatMap((b) => b.commands);
      expect(allCmds.some((c) => c.type === "set_element_values")).toBe(true);
    }
  });

  it("renders live M-303 sheet block tables and mech.building_envelope_summary calc cleanly", () => {
    const envBlock = renderBuildingEnvelopeTable(model, { kind: "model" });
    const asmBlock = renderLoadAssumptionsTable(model, { kind: "model" });
    expect(envBlock.unresolved).toEqual([]);
    expect(asmBlock.unresolved).toEqual([]);
    expect(envBlock.text).toContain("BUILDING ENVELOPE & FENESTRATION SCHEDULE");
    expect(envBlock.text).toContain("Const_LayerSet_architecture.ext_wall_stucco_r20_R4_38");
    expect(envBlock.text).toContain("Const_Window_U1_98_S0_34");
    // One row (the limestone terrace exposed floor) exceeds, so the sheet says REVIEW rather than PASS.
    expect(envBlock.text).toContain("REVIEW");
    expect(asmBlock.text).toContain("HVAC LOAD BASIS & ENERGYPLUS 26.1 ASSUMPTIONS SCHEDULE");
    expect(asmBlock.text).toContain("DESIGN STUDIO");
    expect(asmBlock.text).toMatch(/^104 .*\| 06:00–21:00 \(20–100%\) \[Unit\] \|/m);
    expect(asmBlock.text).toMatch(/^218 .*\| All day \[Room\] \|/m);
    expect(asmBlock.text).toMatch(/^101 .*\| All day \[None\] \|/m);
    expect(asmBlock.text).toContain(report.simulationBasis.epJsonShortDigest);

    const calcRes = builtinCalcRegistry().run({ calc: "mech.building_envelope_summary", inputs: {}, model });
    expect(calcRes.ok).toBe(true);
    if (calcRes.ok) {
      const wwrVal = calcRes.run.values.find((v) => v.key === "overall_wwr_pct")?.value;
      expect(wwrVal).toBe(report.totals.overallWwrPct);
    }

    // Sheet M-303 composes cleanly to SVG with zero unresolved tokens
    const scene = buildSheetSceneFor(model, "sheet-m303" as never, { projectName: "MutinyBIM Showcase" });
    const svg = sceneToSvg(scene);
    expect(svg).toContain("BUILDING ENVELOPE &amp; FENESTRATION SCHEDULE");
    expect(svg).toContain("HVAC LOAD BASIS &amp; ENERGYPLUS 26.1 ASSUMPTIONS SCHEDULE");
    expect(svg).toContain("Flat Concrete Roof Deck");
    expect(svg).toContain("Standing-Seam Metal Shed Roof");
  });
});
