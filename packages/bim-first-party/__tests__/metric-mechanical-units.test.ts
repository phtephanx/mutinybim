/** @jest-environment node */
import { commandSchema, executeCommand, sheetProof, type ModelState } from "@permitzip/bim-kernel";
import {
  renderBuildingEnvelopeTable,
  renderHvacLoadsTable,
  renderLoadAssumptionsTable,
  renderVentilationTable,
} from "@permitzip/bim-pack-mechanical";
import { createShowcaseDemoModel } from "../src/seed";

/**
 * A model switched to metric prints its mechanical load sheets in metric:
 * the loads, ventilation, envelope and load-assumption tables read the
 * model's units through the block-table contract, so M-301 and M-303 print
 * m², kW, L/s, W/(m²·K) and °C. The imperial Showcase prints what it always did.
 */

const metric = (model: ModelState): ModelState => {
  const r = executeCommand(model, commandSchema.parse({ type: "set_model_unit_system", unitSystem: "metric", expected: "imperial" }));
  if (!r.ok) throw new Error(r.error.message);
  return r.model;
};

const all = { kind: "model" } as const;
const tables = (model: ModelState) => ({
  loads: renderHvacLoadsTable(model, all).text,
  ventilation: renderVentilationTable(model, { kind: "ventilation", scope: all }).text,
  envelope: renderBuildingEnvelopeTable(model, all).text,
  assumptions: renderLoadAssumptionsTable(model, all).text,
});

const generatedLeaks = (model: ModelState, sheetId: string): string[] =>
  sheetProof(model, sheetId, { projectName: "Showcase" })
    .findings.filter((f) => f.kind === "unit_leak" && f.source === "generated")
    .map((f) => f.message);

describe("mechanical load sheets print in the model's units", () => {
  const imperialModel = createShowcaseDemoModel("mech-units");
  const metricModel = metric(imperialModel);
  const imperial = tables(imperialModel);
  const si = tables(metricModel);

  it("prints the HVAC loads schedule in m², kW and L/s, with cooling density in W/m²", () => {
    const [header] = si.loads.split("\n");
    expect(header).toBe("Space | Floor Area (m²) | Ext Wall / WWR | Cooling Sens (kW) | Cooling Lat (kW) | Cooling Total (kW) | Heating (kW) | Supply (L/s) | W/m²");
    expect(si.loads).toMatch(/^102 RESTROOM \| 11\.7 \| 20\.9 m² \/ 15% \| \d+\.\d\d \|/m);
    expect(si.loads).toMatch(/^Result: Cooling [\d.,]+ kW · Heating [\d.,]+ kW · Supply [\d,]+ L\/s · Volume [\d.,]+ m³$/m);
    expect(si.loads).toMatch(/Elev\. [\d.]+ m · ISA Barometric Pressure [\d.]+ kPa$/m);
    expect(si.loads).not.toMatch(/ft²|ft³|Btu\/h|CFM|tons|psia/);
  });

  it("prints the ventilation table in L/s, m², L/s/person and L/s·m²", () => {
    expect(si.ventilation).toContain("Space | Use | Area | People | Rp L/s/person | Ra L/s·m² | Vbz L/s | Ez | Voz L/s | Exhaust L/s | Voz by standard");
    expect(si.ventilation).toMatch(/^101 MEP \/ ELECTRICAL \| Storage rooms \| 35\.1 m² \|/m);
    expect(si.ventilation).toMatch(/^RTU-1 Level 1 Thermal Zone: Σ Voz \d+ L\/s \(IMC \d+ \/ 62\.1 \d+\); RTU-1 outdoor air \d+ L\/s, enough\./m);
    expect(si.ventilation).not.toMatch(/cfm|ft²/i);
  });

  it("prints the envelope in m², W/(m²·K) and RSI, and cites the 90.1 limit in the same unit as the U-factor", () => {
    expect(si.envelope).toContain("| GROSS (m²) | NET (m²) |");
    // 90.1-2019 CZ 4A mass wall U-0.064 Btu/(h·ft²·°F) is 0.363 W/(m²·K).
    expect(si.envelope).toMatch(/\| RSI-\d\.\d\d \| — \| Authored \| PASS \(U<=0\.363\)/);
    expect(si.envelope).toMatch(/UA [\d,]+ W\/K/);
    expect(si.envelope).toContain("U-factors in W/(m²·K), R-eff (RSI) in m²·K/W");
    expect(si.envelope).not.toMatch(/FT2|ft2| sf |Btu/);
  });

  it("prints load assumptions in m², metres, W/m², L/s and °C", () => {
    expect(si.assumptions).toContain("SPACE | ZONE | AREA (m²) | CLG HT | OCC (m²/P) | LPD (W/m²) | EPD (W/m²) | INFIL (ACH / L/s) | OA (L/s) | CLG / HTG SP | GAIN HOURS | E+ GEOM");
    expect(si.assumptions).toMatch(/^102 RESTROOM \| [^|]+ \| 11\.7 \| 2\.74 m \|/m);
    expect(si.assumptions).toContain("23.9°C / 21.1°C");
    expect(si.assumptions).toMatch(/Elev [\d.]+ m, Patm [\d.]+ kPa/);
    expect(si.assumptions).toMatch(/\d+\.\d kJ\/kg/);
    expect(si.assumptions).not.toMatch(/\d'|FT2|CFM|psia|Btu\/lb|\dF\b/);
  });

  it("keeps the imperial tables as they were", () => {
    expect(imperial.loads.split("\n")[0]).toBe("Space | Floor Area (ft²) | Ext Wall / WWR | Cooling Sens (Btu/h) | Cooling Lat (Btu/h) | Cooling Total (Btu/h) | Tons | Heating (Btu/h) | Supply (CFM) | ft²/Ton");
    expect(imperial.loads).toContain("psia / ");
    expect(imperial.ventilation).toContain("Rp cfm/person | Ra cfm/ft² | Vbz cfm");
    expect(imperial.envelope).toContain("PASS (U<=0.064)");
    expect(imperial.assumptions).toMatch(/\| 9\.0' \|/);
  });

  it("prints no imperial units on M-301 and M-303", () => {
    for (const sheetId of ["sheet-m301", "sheet-m303"]) {
      expect({ sheetId, leaks: generatedLeaks(metricModel, sheetId) }).toEqual({ sheetId, leaks: [] });
    }
  });
});
