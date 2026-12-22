// SPDX-License-Identifier: Apache-2.0
import { viewportFrameSize, type Command, type ModelState, type ViewElement } from "@permitzip/bim-kernel";
import { DEHUMIDIFICATION_SETPOINT_PARAM, selectionBasisParam, type SelectionBasisKey } from "@permitzip/bim-pack-thermal";
import { convert } from "@permitzip/bim-units";
import { UNIT_SELECTION_LOAD, UNIT_SELECTION_TYPE } from "./showcase-unit-selection";

/**
 * M-312: the airside schematic of the M-308 rooftop unit, with its air states.
 *
 * The unit is placed as planned work, on no duct system, so it joins no load,
 * schedule of served rooms or energy model of the building. It keeps M-308's
 * design load, and the schematic solves the states from it and the type's
 * capacity tables each time it is drawn. Every number is synthetic.
 */
export const UNIT_SCHEMATIC_SHEET = "sheet-m312";
export const UNIT_SCHEMATIC_VIEW = "view-m312-unit-schematic";
export const UNIT_SCHEMATIC_UNIT = "rtu-m312";
const MARK = "RTU-5R";
const SETPOINT = 55;

/** M-308's load, as the unit keeps it. */
export function unitSchematicBasis(): Readonly<Record<string, number | string>> {
  const load = UNIT_SELECTION_LOAD;
  const f = (c: number): number => Math.round(convert(c, "degC", "degF") * 1000) / 1000;
  const basis: Partial<Record<SelectionBasisKey, number | string>> = {
    outdoor_db_f: f(load.outdoorDryBulbC),
    outdoor_wb_f: f(load.outdoorWetBulbC),
    room_db_f: f(load.roomDryBulbC),
    room_rh_pct: load.roomRelativeHumidity * 100,
    ...(load.maxRoomRelativeHumidity !== undefined ? { max_room_rh_pct: load.maxRoomRelativeHumidity * 100 } : {}),
    outdoor_air_cfm: load.outdoorAirCfm,
    room_sensible_btuh: load.roomSensibleBtuh,
    room_latent_btuh: load.roomLatentBtuh,
    fan_w: load.fanW,
    fan_position: load.fanPosition,
  };
  return { ...Object.fromEntries(Object.entries(basis).map(([k, v]) => [selectionBasisParam(k as SelectionBasisKey), v])), [DEHUMIDIFICATION_SETPOINT_PARAM]: SETPOINT };
}

/** The placed unit and its schematic view. Run after M-308's type is saved. */
export function showcaseUnitSchematicView(): readonly Command[] {
  return [
    { type: "place_part", partId: UNIT_SCHEMATIC_UNIT, typeId: UNIT_SELECTION_TYPE, levelId: "ROOF", position: { x: 34_000, y: -9_000 }, mark: MARK, values: unitSchematicBasis() },
    {
      type: "create_view",
      viewId: UNIT_SCHEMATIC_VIEW,
      name: `${MARK} Airside Schematic`,
      viewType: "detail",
      props: { discipline: "mechanical", diagram: { kind: "hvac_system_schematic", hints: { systemScope: MARK, showControls: false } } },
    },
  ];
}

/** M-312, its schematic placed from the size it prints at. Run after `showcaseUnitSchematicView`. */
export function showcaseUnitSchematicSheet(model: ModelState): readonly Command[] {
  const view = model.elements[UNIT_SCHEMATIC_VIEW];
  if (view?.kind !== "view") throw new Error("Showcase M-312: the schematic view is missing");
  const size = viewportFrameSize(model, view as ViewElement, 1);
  const top = 48;
  const left = 45;
  return [
    { type: "create_sheet", sheetId: UNIT_SCHEMATIC_SHEET, number: "M-312", name: "AIRSIDE UNIT SCHEMATIC", discipline: "mechanical", group: "Mechanical", sortOrder: 412 },
    { type: "place_viewport", viewportId: "vp-m312-unit", sheetId: UNIT_SCHEMATIC_SHEET, viewId: UNIT_SCHEMATIC_VIEW, center: { x: Math.round(left + size.x / 2), y: Math.round(top + size.y / 2) } },
    {
      type: "create_text_note",
      itemId: "note-m312-unit",
      ownerId: UNIT_SCHEMATIC_SHEET,
      at: { x: Math.round(left + size.x + 35), y: top },
      width: Math.min(300, Math.round(790 - (left + size.x + 35))),
      textSize: 4,
      paragraphs: [
        { runs: [{ text: "A UNIT'S AIR PATH, DRAWN FROM ITS PART", bold: true }] },
        { runs: [{ text: `${MARK} is the M-308 unit with its design load kept on it. The cutaway comes from the part type's sections: outdoor air hood and damper, return air, barometric relief, economizer mixing box, filter, supply fan, DX coil, hot gas reheat coil, electric heat and duct smoke detectors.` }] },
        { runs: [{ text: "The numbered points are in the table under the unit. They are solved from the design load and the published capacity tables each time the drawing is made: change a design value or the humidity setpoint on the unit and the table follows. They are at the site's elevation; M-308 is worked at sea level, so a wet bulb can differ by 0.1 °F." }] },
        { runs: [{ text: "Coil leaving and supply are the air the room needs. The rows below them are the air leaving the unit in each mode, flat out." }] },
        { runs: [{ text: "Run it: parts.unitAirPath gives the air path, mechanical.selectUnit with saveToUnit keeps the load, and mechanical.createSchematicView draws it. Example: rtu-real-performance." }] },
        { runs: [{ text: "Every number is synthetic. Needs licensed review." }] },
      ],
    },
  ];
}
