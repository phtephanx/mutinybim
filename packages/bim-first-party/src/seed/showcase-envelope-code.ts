// SPDX-License-Identifier: Apache-2.0
import { builtinCalcRegistry } from "@permitzip/bim-calc";
import { assemblyMissingLayerWords, assemblyThermalSummary, materialLayerSetCatalogue, type CategoryOverrides, type Command, type ModelState } from "@permitzip/bim-kernel";

/**
 * M-304: the Showcase envelope checked against IECC 2021 C402 as a Group R
 * building in climate zone 1A, worked at seed time with the same calc a script
 * runs through `mechanical.envelopeSchedule` (the envelope-code-check-1a
 * example). It is an alternate: the site's own zone stays 4A and M-303 keeps
 * the ASHRAE 90.1-2019 check. Every figure is the calc's output for the model.
 */
export const ENVELOPE_CODE_SHEET = "sheet-m304";
export const ENVELOPE_CODE_NOTE = "note-m304-envelope-code";
export const ENVELOPE_CODE_ALTERNATE = { codeBasis: "iecc_2021", occupancy: "group_r", climateZone: "1A" } as const;
const STUCCO_SET = "architecture.ext_wall_stucco_r20";

interface Row {
  readonly category: string;
  readonly assemblyName: string;
  readonly metricAssemblyName?: string;
  readonly uValueIp: number;
  readonly shgc?: number;
  readonly thermalSource: string;
  readonly codeLimit: string;
  readonly ashrae901Limit: string;
  readonly compliance: string;
}

interface Detail {
  readonly assemblies: readonly Row[];
  readonly totals: { readonly overallWwrPct: number; readonly maxWwrPct: number; readonly wwrCompliant: boolean };
  readonly simulationBasis: {
    readonly climateZone: string;
    readonly climateZoneSource: string;
    readonly codeLimits: { readonly label: string; readonly clauses: { readonly opaque: string; readonly fenestration: string; readonly wwr: string } };
  };
}

export interface ShowcaseEnvelopeCode {
  readonly detail: Detail;
  readonly siteZone: string;
  readonly siteZoneSource: string;
}

function envelope(model: ModelState, inputs: Record<string, unknown>): Detail {
  const result = builtinCalcRegistry().run({ calc: "mech.building_envelope_summary", inputs, model });
  if (!result.ok) throw new Error(`Showcase M-304: mech.building_envelope_summary refused: ${result.reason}`);
  return result.run.detail as Detail;
}

export function showcaseEnvelopeCode(model: ModelState): ShowcaseEnvelopeCode {
  const a = ENVELOPE_CODE_ALTERNATE;
  const detail = envelope(model, { code_basis: a.codeBasis, occupancy: a.occupancy, climate_zone: a.climateZone });
  const own = envelope(model, {}).simulationBasis;
  return { detail, siteZone: own.climateZone, siteZoneSource: own.climateZoneSource };
}

const ENVELOPE_CODE_PLANS = [
  { viewId: "view-m304-l1-envelope", viewportId: "vp-m304-l1-envelope", name: "Level 1 — Thermal Envelope", level: "Level 1", center: { x: 200, y: 330 } },
  { viewId: "view-m304-l2-envelope", viewportId: "vp-m304-l2-envelope", name: "Level 2 — Thermal Envelope", level: "Level 2", center: { x: 520, y: 330 } },
] as const;

const CHECKED = ["Exterior Wall", "Roof", "Window / Glazing"] as const;

/** The M-304 sheet and its note. */
/** The plan crop for M-304's two viewports, in model mm: the building footprint plus a margin. */
export interface EnvelopeCodePlanCrop {
  readonly min: { readonly x: number; readonly y: number };
  readonly max: { readonly x: number; readonly y: number };
}

/**
 * The sheet: the check as a note, then Levels 1 and 2 in plan, so the
 * exterior walls and glazing the note checks are on the same page.
 */
export function showcaseEnvelopeCodeSheet(model: ModelState, architecture: CategoryOverrides, crop: EnvelopeCodePlanCrop): readonly Command[] {
  const { detail, siteZone, siteZoneSource } = showcaseEnvelopeCode(model);
  const basis = detail.simulationBasis.codeLimits;
  const rows = detail.assemblies.filter((r) => (CHECKED as readonly string[]).includes(r.category));
  const zone = detail.simulationBasis.climateZone;
  const line = (r: Row): string =>
    `${r.category}: ${r.metricAssemblyName ?? r.assemblyName}  U-${r.uValueIp.toFixed(3)}${r.shgc !== undefined ? ` SHGC ${r.shgc.toFixed(2)}` : ""} vs ${r.codeLimit}  ${r.compliance}  (ASHRAE 90.1 CZ ${zone}: ${r.ashrae901Limit}; U from ${r.thermalSource})`;
  const stucco = materialLayerSetCatalogue().get(STUCCO_SET);
  const st = stucco ? assemblyThermalSummary(stucco) : null;
  const stuccoWords = !st
    ? `${STUCCO_SET} is not registered.`
    : st.complete
      ? `${stucco?.name ?? STUCCO_SET}: R-${st.rImperial?.toFixed(1)} (U-${st.uValueImperial?.toFixed(3)}) from its ${stucco?.layers.length} layers, which EnergyPlus now gets layer by layer, not as one solid stucco mass.`
      : `${stucco?.name ?? STUCCO_SET}: no R-value, ${st.missingLayers.map(assemblyMissingLayerWords).join("; ")}.`;
  const t = detail.totals;
  return [
    { type: "create_sheet", sheetId: ENVELOPE_CODE_SHEET, number: "M-304", name: "IECC 2021 ENVELOPE CHECK", discipline: "mechanical", group: "Mechanical", sortOrder: 405 },
    {
      type: "create_text_note",
      itemId: ENVELOPE_CODE_NOTE,
      ownerId: ENVELOPE_CODE_SHEET,
      at: { x: 45, y: 45 },
      width: 720,
      textSize: 3.1,
      paragraphs: [
        { runs: [{ bold: true, text: `SHOWCASE: ENVELOPE CODE CHECK, ${basis.label.toUpperCase()}, CLIMATE ZONE ${detail.simulationBasis.climateZone}  |  Alternate, snapshot at model creation.` }] },
        { runs: [{ text: `What if this envelope were a Group R (multifamily) building in climate zone ${ENVELOPE_CODE_ALTERNATE.climateZone}? Zone ${detail.simulationBasis.climateZone} is passed for this check (${detail.simulationBasis.climateZoneSource}); the site's own zone is ${siteZone} (${siteZoneSource.replace(/_/g, " ")}). M-303 keeps the ASHRAE 90.1-2019 check.` }] },
        { runs: [{ bold: true, text: "WALLS, ROOFS AND GLAZING   |   U in Btu/(h·ft²·°F), R in h·ft²·°F/Btu, opening sizes in mm" }] },
        ...rows.map((r) => ({ runs: [{ text: line(r) }] })),
        { runs: [{ text: `Window-to-wall ratio ${t.overallWwrPct.toFixed(1)}% vs ${t.maxWwrPct}%: ${t.wwrCompliant ? "PASS" : "EXCEEDS"} (${basis.clauses.wwr}). Glass walls count as glazing.` }] },
        { runs: [{ bold: true, text: "LAYER SETS GIVE THE U-VALUE" }] },
        { runs: [{ text: stuccoWords }] },
        { runs: [{ text: `Sources: ${basis.clauses.opaque}; ${basis.clauses.fenestration}. Mass walls are those of at least 35 lb/ft² or heat capacity above 7 Btu/ft²·°F (C402.2.2).` }] },
        { runs: [{ text: "Run the envelope-code-check-1a example for a worked unit. Use mechanical.envelopeSchedule for the model and thermal.envelopeCodeLimits for the reference values." }] },
        { runs: [{ text: "Values transcribed from the published IECC 2021 tables for review by a licensed professional against the edition and amendments the authority having jurisdiction adopted. The Florida Building Code, Energy Conservation is not encoded." }] },
      ],
    },
    ...ENVELOPE_CODE_PLANS.flatMap((v) => [
      { type: "create_view", viewId: v.viewId, name: v.name, viewType: "floor_plan", crop, props: { level: v.level, scale: 64, discipline: "architecture", showClearanceLabels: false, categoryOverrides: { ...architecture, part_marks: { visible: false } } } } as const,
      { type: "place_viewport", viewportId: v.viewportId, sheetId: ENVELOPE_CODE_SHEET, viewId: v.viewId, center: v.center } as const,
    ]),
  ];
}
