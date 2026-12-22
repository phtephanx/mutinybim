// SPDX-License-Identifier: Apache-2.0
import { pinSpaceUse, pinnedUseForCommand } from "@permitzip/bim-calc";
import { builtinPartType, resolveConnectors, type Command, type ElementId, type ModelState, type PartTypeDefinition, type Vec2 } from "@permitzip/bim-kernel";
import { spaceUseCatalog, spaceUseRateTargets } from "@permitzip/bim-library";
import { outdoorAirDelivery, evaluateUnitCoolingLoad, unitsServingSpaces, type UnitCoolingCheck } from "@permitzip/bim-pack-mechanical";
import { evaluateAnalyticalDesignDaySpaces } from "@permitzip/bim-pack-thermal";
import { convert } from "@permitzip/bim-units";

const FT = 304.8;
// Far outside the campus, north of the school study (M-306).
const pt = (xFt: number, yFt: number): Vec2 => ({ x: Math.round(600_000 + xFt * FT), y: Math.round(340_000 + yFt * FT) });

/**
 * M-311: a 5-ton rooftop unit over a 60 ft × 40 ft open office. Its return
 * port is open to the ceiling plenum, so there is no return duct to draw.
 *
 * The unit's type says that outdoor air and return meet ahead of the cooling
 * coil. The one fact it cannot give is where the return air comes from: as
 * placed the unit has no coil load and says so, and marking the port open
 * gives it one.
 *
 * As on M-306, the room is drawn in a copy of the model that is never saved,
 * because every whole-building check would count it. The
 * `plenum-return-coil-load` example draws the same thing.
 */
export const PLENUM_ROOFTOP = {
  sheetId: "sheet-m311-plenum-rooftop",
  levelId: "L1",
  unitTypeId: "showcase:rtu-plenum-return@1",
  unitId: "m311-rtu-r1",
  spaceId: "sp-m311-office",
  zoneId: "zone-m311-office",
} as const;

const { sheetId, levelId, unitTypeId, unitId, spaceId, zoneId } = PLENUM_ROOFTOP;

/** Applies commands to a model and returns the result, as the seed's own runner does. */
type SeedRunner = (model: ModelState, commands: readonly Command[]) => ModelState;

/** The library unit's body and ports, with only what the coil load reads added: where the coil is, and a return of the supply less the outdoor air. */
function rooftopUnit(): PartTypeDefinition {
  const base = builtinPartType("builtin:rtu-5-ton@2")?.definition;
  if (!base) throw new Error("The rooftop unit study needs the library's 5-ton rooftop unit");
  const port = (connectorId: string) => ({ kind: "connector" as const, connectorId });
  const coil = { kind: "section" as const, sectionId: "cooling_coil" };
  return {
    ...base,
    typeName: "5 ton, plenum return",
    connectors: base.connectors.map((c) => (c.id === "return" ? { ...c, flow: { formula: "supply_cfm - outdoor_cfm" } } : c)),
    sections: [{ id: "cooling_coil", name: "Cooling coil", role: "cooling_coil" }],
    sectionLinks: [
      { id: "outdoor", kind: "flow", from: port("outdoor_air"), to: coil },
      { id: "return", kind: "return", from: port("return"), to: coil },
      { id: "supply", kind: "flow", from: coil, to: port("supply") },
    ],
  };
}

/** The room and unit drawn in a copy of `model`: as placed, and with the return marked open. Nothing is saved. */
export function plenumRooftopStudy(model: ModelState, run: SeedRunner): { readonly asPlaced: ModelState; readonly returnOpen: ModelState } {
  const { catalog } = spaceUseCatalog();
  const row = catalog.get("office_space");
  const use = row ? pinSpaceUse(catalog.libraryId, row, spaceUseRateTargets()) : "Missing built-in space use office_space";
  if (typeof use === "string") throw new Error(use);
  const asPlaced = run(model, [
    { type: "create_space", spaces: [{ spaceId, levelId, number: "R101", name: "OPEN OFFICE", use: pinnedUseForCommand(use), ceilingHeightMm: 2743, outline: [pt(0, 0), pt(60, 0), pt(60, 40), pt(0, 40)] }] },
    { type: "place_part", partId: unitId, typeId: unitTypeId, partType: rooftopUnit(), levelId, position: pt(30, 20), offsetMm: Math.round(14 * FT), mark: "RTU-R1" },
    { type: "create_zone", zoneId, name: "Rooftop study · Open office", purpose: "thermal", spaceIds: [spaceId], servedBy: unitId },
  ]);
  const returnOpen = run(asPlaced, [
    { type: "set_parameters", id: unitId, scope: "instance", connectorDispositions: { return: { status: "open_as_designed", reason: "Open to the ceiling plenum" } } },
  ]);
  return { asPlaced, returnOpen };
}

const evaluateRoom = (model: ModelState) => evaluateAnalyticalDesignDaySpaces({ model, allowedSpaceIds: new Set([spaceId as ElementId]) });

/** The unit's coil load, or what is still needed for one. */
export function plenumRooftopCheck(model: ModelState, { spaces } = evaluateRoom(model)): UnitCoolingCheck {
  const served = unitsServingSpaces(model.elements, new Set([spaceId])).find((s) => s.unit.id === unitId);
  if (!served) throw new Error("RTU-R1 serves no room in the rooftop unit study");
  return evaluateUnitCoolingLoad(model.elements, { served, spaces, multiZone: null });
}

/** Both units on every line: stored words do not follow the model's unit system. */
const heat = (watts: number): string => `${Math.round(convert(watts, "W", "Btu/h")).toLocaleString("en-US")} Btu/h (${(watts / 1000).toFixed(1)} kW)`;
const air = (cfm: number | undefined): string => (cfm === undefined ? "not given" : `${Math.round(cfm).toLocaleString("en-US")} CFM (${Math.round(convert(cfm, "cfm", "L/s")).toLocaleString("en-US")} L/s)`);

export function showcasePlenumRooftopSheet(model: ModelState, run: SeedRunner): readonly Command[] {
  const { asPlaced, returnOpen } = plenumRooftopStudy(model, run);
  const before = plenumRooftopCheck(asPlaced);
  const solved = evaluateRoom(returnOpen);
  const { load } = plenumRooftopCheck(returnOpen, solved);
  if (!load) throw new Error("RTU-R1 has no coil load with its return open to the plenum");
  const { peak } = load;
  const alternative = (destination: "room" | "return") => outdoorAirDelivery(returnOpen, {
    spaceId, conditionId: "summer-0.4-enth", destination, room: { dryBulbC: 24, relativeHumidity: 0.5 },
    primaryDryAirKgPerS: 1, fanHeatW: 600,
    supply: { dryAirKgPerS: 0.2, leaving: { dryBulbC: 17, relativeHumidity: 0.65 } },
  }, solved.boundaries);
  const direct = alternative("room").netPeak;
  const mixed = alternative("return").rows.find(row => row.hour === direct.hour);
  if (!mixed) throw new Error("Compare both routes at the same hour.");
  const kw = (w: number) => (w / 1000).toFixed(2) + " kW";
  const unit = rooftopUnit();
  const flow = (id: string) => air(resolveConnectors(unit).find((c) => c.id === id)?.flow);
  const note = (key: string, y: number, title: string, lines: readonly string[]): Command => ({
    type: "create_text_note",
    itemId: `note-m311-${key}`,
    ownerId: sheetId,
    at: { x: 45, y },
    width: 730,
    textSize: 3.2,
    paragraphs: [{ runs: [{ text: title, bold: true }] }, ...lines.map((line) => ({ runs: [{ text: line }] }))],
  });
  return [
    { type: "create_sheet", sheetId, number: "M-311", name: "ROOFTOP UNIT WITH A PLENUM RETURN", discipline: "mechanical", group: "Mechanical", sortOrder: 411 },
    note("basis", 34, "ROOFTOP UNIT WITH A PLENUM RETURN", [
      "RTU-R1 is a 5-ton rooftop unit over an open office of 2,400 square feet. Its return port is open to the ceiling plenum, so no return duct is drawn.",
      "The numbers were worked when the Showcase was built, from a room drawn in a copy of this model. The room is not saved here.",
    ]),
    note("path", 72, "AIR PATH FROM THE UNIT'S TYPE", [
      "Outdoor air and return mix, then pass the cooling coil to the supply.",
      `Supply ${flow("supply")}. Outdoor air ${flow("outdoor_air")}. Return ${flow("return")}: the supply less the outdoor air.`,
    ]),
    note("return", 106, "WHERE THE RETURN AIR COMES FROM", [
      `As placed, no coil load: ${before.reason ?? "none"}`,
      "The open return assumes room conditions. This study assumes zero relief at the unit. For units with relief, subtract that airflow from the return before mixing.",
    ]),
    note("load", 140, "COIL LOAD AT THE UNIT'S PEAK HOUR", [
      `Item | Load`,
      `Room, sensible | ${heat(peak.roomSensibleW)}`,
      `Room, latent | ${heat(peak.roomLatentW)}`,
      `Outdoor air, sensible | ${heat(peak.outdoorAirSensibleW)}`,
      `Outdoor air, latent | ${heat(peak.outdoorAirLatentW)}`,
      `Supply fan heat${load.fanAssumed ? ", assumed fan" : ""} | ${heat(peak.fanHeatW)}`,
      `Coil load | ${heat(peak.totalW)}`,
    ]),
    note("delivery", 242, "ALTERNATE   /   DEDICATED OUTDOOR AIR", [
      "Replace the rooftop intake with a separate supply at 17 °C and 65% RH. Room at 24 °C and 50% RH. Primary fan heat 600 W.",
      "Airflows in kg/s of dry air. Primary supply 1.00. Fresh air 0.20. Matching exhaust 0.20. No heat pickup on the return.",
      `Peak enthalpy day at ${direct.hour}:00 solar time. Before ventilation, the room needs ${kw(direct.spaceLoad.totalW)}.`,
      `Supply to room   /   Room still needs ${kw(direct.residual.totalW)}. Air entering the coil is ${direct.inletDryBulbC.toFixed(1)} °C.`,
      `Supply to return   /   Room still needs ${kw(mixed.residual.totalW)}. Air entering the coil is ${mixed.inletDryBulbC.toFixed(1)} °C.`,
      `Both routes   /   Primary coil ${kw(direct.coil.totalW)} + separate air treatment ${kw(direct.upstream.totalW)} = ${kw(direct.netW)} at this hour.`,
      ...new Set([...direct.warnings, ...mixed.warnings]),
      "Illustrative heat balance only. Verify moisture removal, airflow paths and equipment capability separately.",
    ]),
    note("limits", 206, "WHAT THIS DOES NOT SHOW", [
      "Check the unit's capacity at these conditions against its product data. The nameplate tons do not prove it.",
      "Heat the plenum picks up from lights or the roof is not counted. If the outdoor air damper closes for warm-up, the return carries the full supply airflow.",
    ]),
  ];
}
