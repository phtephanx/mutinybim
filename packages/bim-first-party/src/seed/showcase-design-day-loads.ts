// SPDX-License-Identifier: Apache-2.0
import { asElementId, siteOf, type Command, type ModelState } from "@permitzip/bim-kernel";
import {
  DEFAULT_COOLING_SUPPLY_DELTA_T_C,
  evaluateAnalyticalDesignDaySpaces,
  planThermalLoadWriteback,
  sumThermalSpaceLoads,
  type AnalyticalSpaceLoadResult,
} from "@permitzip/bim-pack-thermal";
import { convert } from "@permitzip/bim-units";

/**
 * M-301: the design-day loads and airflows of the seven rooms RTU-1 serves,
 * worked at seed time by the engine behind `mechanical.designDayLoads` and
 * saved the way any load run saves them. The basis note works one room's
 * airflow from its own sensible load. Outdoor air sets a minimum flow. The
 * load calculation does not determine how that air is delivered or treated.
 */
export const SHOWCASE_LOAD_ROOMS = ["sp-102", "sp-103", "sp-104", "sp-105", "sp-201", "sp-202", "sp-203"].map(asElementId);
export const SHOWCASE_WORKED_ROOM = asElementId("sp-201");

/** The supply air many packaged units really deliver, shown beside the assumed 55 °F. */
const WARMER_SUPPLY_F = 60;

export function showcaseDesignDayLoads(model: ModelState): readonly Command[] {
  const site = siteOf(model);
  const { spaces, barometricPa, boundaries } = evaluateAnalyticalDesignDaySpaces({ model, allowedSpaceIds: new Set(SHOWCASE_LOAD_ROOMS) });
  if (spaces.length !== SHOWCASE_LOAD_ROOMS.length) throw new Error("Showcase M-301: a room RTU-1 serves has no design-day load.");
  const totals = sumThermalSpaceLoads(spaces, new Map(boundaries.spaces.map((s) => [s.spaceId, s.floorAreaM2])));
  const plan = planThermalLoadWriteback(
    model,
    { engine: "ashrae_design_day_reference", engineVersion: "showcase", status: "succeeded", inputFingerprint: "showcase", watchedElementIds: [], spaces, totals, warnings: [], diagnostics: [], durationMs: 0 },
    { idPrefix: "lp-thermal-" },
  );
  if (plan.skipped.length > 0) throw new Error(`Showcase M-301: ${plan.skipped[0]?.reason}`);

  const room = spaces.find((s) => s.spaceId === SHOWCASE_WORKED_ROOM);
  const roomElement = model.elements[SHOWCASE_WORKED_ROOM];
  if (!room || roomElement?.kind !== "space") throw new Error("Showcase M-301: the worked room is missing.");
  const cooling = totals.coolingTotalW ?? 0;
  const days = (site.designConditions ?? []).map((c) => c.label.toUpperCase()).join("; ");
  return [
    ...plan.commands,
    {
      type: "create_text_note",
      itemId: "note-m301-basis",
      ownerId: "sheet-m301",
      at: { x: 45, y: 38 },
      width: 720,
      paragraphs: [
        { runs: [{ text: "HVAC LOAD CALCULATION & VENTILATION DESIGN BASIS  |  DESIGN-DAY REFERENCE CALCULATION AT MODEL CREATION", bold: true }] },
        { runs: [{ text: `1. SITE: ELEVATION ${Math.round((site.location?.elevationMm ?? 0) / 1000)} m, ${(barometricPa / 1000).toFixed(2)} kPa. DESIGN DAYS: ${days}.` }] },
        { runs: [{ text: `2. LOADS: ROOM PEAKS ADD TO ${btuh(cooling)} BTU/H COOLING (${(convert(cooling, "W", "Btu/h") / 12000).toFixed(2)} TONS) AND ${btuh(totals.heatingTotalW)} BTU/H HEATING, OUTDOOR AIR INCLUDED. RTU-1 IS A 6-TON, 2,000 CFM CANDIDATE. VERIFY THE OUTDOOR AIR PATH AND COIL PERFORMANCE BEFORE SIZING. ${workedAirflow(room, `${roomElement.number} ${roomElement.name}`)}` }] },
        { runs: [{ text: "3. ENVELOPE & ENERGYPLUS BASIS: SPACE 104 (DESIGN STUDIO) IS NON-CONVEX (L-SHAPED, 270° REFLEX CORNER); ENERGYPLUS 26.1 SOLAR DISTRIBUTION AUTOMATICALLY USES FULLEXTERIOR. SEE SHEET M-303 FOR THE ENVELOPE SCHEDULE & PER-SPACE LOAD ASSUMPTIONS." }] },
      ],
    },
  ];
}

const btuh = (watts: number): string => Math.round(convert(watts, "W", "Btu/h")).toLocaleString("en-US");
const cfm = (m3PerS: number): string => Math.round(convert(m3PerS, "m3/s", "cfm")).toLocaleString("en-US");

/** "201 CONFERENCE AIRFLOW: 5,000 BTU/H ÷ (1.07 × 20 °F) = 234 CFM …", worked from the saved record's own figures. */
function workedAirflow(room: AnalyticalSpaceLoadResult, label: string): string {
  const b = room.airflowBasis;
  const roomF = Math.round(convert(b.coolingSupplyTempC + b.coolingSupplyDeltaTC, "degC", "degF"));
  const deltaF = Math.round((DEFAULT_COOLING_SUPPLY_DELTA_T_C * 9) / 5);
  const factor = convert(b.roomCoolingSensibleW, "W", "Btu/h") / (convert(b.coolingM3PerS, "m3/s", "cfm") * deltaF);
  const warmer = (b.coolingM3PerS * deltaF) / (roomF - WARMER_SUPPLY_F);
  // Use both contributions at the combined peak hour. The room's sensible
  // airflow peak can occur at a different time.
  const outdoorW = room.components.ventilationSensibleW + room.components.ventilationLatentW;
  return `${label.toUpperCase()} COOLING AIRFLOW: ROOM SENSIBLE ${btuh(b.roomCoolingSensibleW)} BTU/H ÷ (${factor.toFixed(2)} × ${deltaF}°F) = ${cfm(b.coolingM3PerS)} CFM WITH ${roomF - deltaF}°F SUPPLY AIR, OR ${cfm(warmer)} CFM WITH ${WARMER_SUPPLY_F}°F. COMBINED PEAK: ${((room.coolingTotalW - outdoorW) / 1000).toFixed(2)} KW ROOM + ${(outdoorW / 1000).toFixed(2)} KW OUTDOOR AIR (${cfm(b.ventilationM3PerS)} CFM).`;
}
