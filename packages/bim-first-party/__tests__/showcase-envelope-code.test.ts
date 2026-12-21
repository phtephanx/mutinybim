/**
 * @jest-environment node
 *
 * Sheet M-304: the Showcase envelope checked against IECC 2021 C402 as a
 * Group R building in climate zone 1A (an alternate; the site stays 4A),
 * worked at seed time by mech.building_envelope_summary.
 */
import { sheetProof } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed/showcase";
import { ENVELOPE_CODE_NOTE, ENVELOPE_CODE_SHEET, showcaseEnvelopeCode } from "../src/seed/showcase-envelope-code";

const model = createShowcaseDemoModel();

describe("Showcase M-304: IECC 2021 envelope code check", () => {
  it.each(["imperial", "metric"] as const)("keeps both envelope studies readable after a switch to %s", (unitSystem) => {
    const shown = { ...model, settings: { ...model.settings, unitSystem } };
    for (const sheet of [ENVELOPE_CODE_SHEET, "sheet-m303", "sheet-m301"]) {
      expect(sheetProof(shown, sheet, { projectName: "MutinyBIM Showcase" }).findings).toEqual([]);
    }
  });

  it("places the sheet and a note whose rows are the calc's IECC 2021 CZ 1A Group R verdicts", () => {
    const sheet = model.elements[ENVELOPE_CODE_SHEET];
    expect(sheet).toMatchObject({ kind: "sheet", number: "M-304" });
    const note = JSON.stringify(model.elements[ENVELOPE_CODE_NOTE]);
    const { detail, siteZone, siteZoneSource } = showcaseEnvelopeCode(model);

    expect(detail.simulationBasis.climateZone).toBe("1A");
    expect(detail.simulationBasis.climateZoneSource).toBe("override");
    expect(detail.simulationBasis.codeLimits.label).toBe("IECC 2021 C402.1.4 / C402.4 (Group R)");
    expect(siteZone).toBe("4A");
    expect(siteZoneSource).toBe("authored");
    expect(detail.totals.maxWwrPct).toBe(30);

    const walls = detail.assemblies.filter((r) => r.category === "Exterior Wall");
    expect(walls.length).toBeGreaterThan(0);
    for (const w of walls) expect(w.codeLimit).toMatch(/^U<=0\.(151|064) \((mass wall|wood-framed and other wall)\)$|^U<=0\.50 S<=0\.23$/);
    expect(detail.assemblies.some((r) => r.category === "Window / Glazing")).toBe(true);

    expect(note).toContain("IECC 2021 C402.1.4 / C402.4 (GROUP R), CLIMATE ZONE 1A");
    expect(note).toContain("the site's own zone is 4A (authored)");
    expect(note).toMatch(/Window-to-wall ratio \d+\.\d% vs 30%/);
    expect(note).toMatch(/R-2\d\.\d \(U-0\.0\d\d\) from its 4 layers/);
    expect(note).toContain("Florida Building Code, Energy Conservation is not encoded");
  });
});
