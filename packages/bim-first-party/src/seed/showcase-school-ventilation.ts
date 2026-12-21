// SPDX-License-Identifier: Apache-2.0
import { pinSpaceUse, pinnedUseForCommand } from "@permitzip/bim-calc";
import { partDefinition, type Command, type ElementId, type ModelState, type ParamDef, type Vec2 } from "@permitzip/bim-kernel";
import { spaceUseCatalog, spaceUseRateTargets } from "@permitzip/bim-library";
import { evaluateMultiZoneSystemFromModel, ventilationTableLines, ventilationTableOf, type MultiZoneVentilationResult } from "@permitzip/bim-pack-mechanical";

const FT = 304.8;
// Far outside the campus, north-east of every other study.
const X0 = 600_000;
const Y0 = 300_000;
const pt = (xFt: number, yFt: number): Vec2 => ({ x: Math.round(X0 + xFt * FT), y: Math.round(Y0 + yFt * FT) });
const rect = (xFt: number, yFt: number, wFt: number, dFt: number): Vec2[] => [pt(xFt, yFt), pt(xFt + wFt, yFt), pt(xFt + wFt, yFt + dFt), pt(xFt, yFt + dFt)];

/**
 * M-306: three rooms of a school wing on one rooftop unit, each with a use from
 * the Education and Sports and amusement groups of IMC Table 403.3.1.1.
 *
 *   S101 classroom, ages 5 to 8   30 ft × 30 ft =   900 ft²   23 people   338 cfm
 *   S102 art room                 40 ft × 25 ft = 1,000 ft²   20 people   380 cfm, 700 cfm exhaust
 *   S103 gym floor               100 ft × 50 ft = 5,000 ft²   35 people 1,600 cfm
 *
 * The art room must be exhausted and little of its air may come back in a
 * shared supply airstream. EF-S1 draws the required 700 cfm, so 1,500 − 700 =
 * 800 cfm of the art zone's supply can return: 10.8% of RTU-S1's 7,400 cfm,
 * over the 10% limit. At 900 cfm the fan leaves 600 cfm (8.1%).
 *
 * The rooms are drawn in a copy of the model that is never saved. Every
 * whole-building check reads every room (lighting levels, the envelope, loads),
 * and three bare rooms would fail the campus's own. The sheet prints what the
 * ventilation engine says of them; the `school-ventilation` example draws them.
 */
export const SCHOOL_VENTILATION = {
  sheetId: "sheet-m306-school-ventilation",
  levelId: "L1",
  unitId: "m306-rtu-s1",
  fanId: "m306-ef-s1",
  spaces: { classroom: "sp-m306-classroom", art: "sp-m306-art", gym: "sp-m306-gym" },
  zones: { classroom: "zone-m306-classroom", art: "zone-m306-art", gym: "zone-m306-gym" },
} as const;

const { sheetId, levelId, unitId, fanId, spaces, zones } = SCHOOL_VENTILATION;

const airflow = (name: string, label: string): ParamDef => ({ name, label, kind: "number", unit: "cfm", min: 0 });

/** A plain box that states its airflows: enough for a zone to be served by it and for the air balance to read it. */
const statedAirflowType = (typeName: string, size: [number, number, number], params: readonly ParamDef[]) =>
  partDefinition("School ventilation study", {
    typeName,
    category: "generic",
    typeParams: [],
    typeValues: {},
    instanceParams: [...params],
    connectors: [],
    geometry: [{ kind: "box", center: [0, 0, size[2] / 2], size }],
    symbol: [{ kind: "rect", center: [0, 0], size: [size[0], size[1]] }],
    tagFields: ["mark"],
    source: { kind: "builtin", libraryVersion: "showcase" },
  });
const unitType = statedAirflowType("Rooftop unit · stated airflows", [2400, 1500, 1200], [airflow("supply_cfm", "Supply airflow"), airflow("outdoor_cfm", "Outdoor airflow")]);
const fanType = statedAirflowType("Exhaust fan · stated airflow", [600, 600, 450], [airflow("exhaust_cfm", "Exhaust airflow")]);

/** The rooms, their zones, the unit that serves them and the art room's fan. Run on a copy: see `showcaseSchoolVentilationSheet`. */
export function schoolVentilationStudyCommands(model: ModelState): readonly Command[] {
  if (model.elements[levelId]?.kind !== "level") throw new Error(`The school ventilation study needs the Showcase level ${levelId}`);
  const { catalog } = spaceUseCatalog();
  const targets = spaceUseRateTargets();
  const useOf = (useId: string) => {
    const row = catalog.get(useId);
    if (!row) throw new Error(`Missing built-in space use ${useId}`);
    const pinned = pinSpaceUse(catalog.libraryId, row, targets);
    if (typeof pinned === "string") throw new Error(pinned);
    return pinnedUseForCommand(pinned);
  };
  return [
    {
      type: "create_space",
      spaces: [
        { spaceId: spaces.classroom, levelId, number: "S101", name: "CLASSROOM (AGES 5-8)", use: useOf("classroom_5_8"), ceilingHeightMm: 2743, outline: rect(0, 0, 30, 30) },
        { spaceId: spaces.art, levelId, number: "S102", name: "ART ROOM", use: useOf("art_classroom"), ceilingHeightMm: 2743, outline: rect(40, 0, 40, 25) },
        { spaceId: spaces.gym, levelId, number: "S103", name: "GYM", use: useOf("gym_play_area"), ceilingHeightMm: 7315, outline: rect(90, 0, 100, 50) },
      ],
    },
    { type: "place_part", partId: unitId, typeId: "showcase:school-ventilation-unit@1", partType: unitType, levelId, position: pt(-12, 15), mark: "RTU-S1", values: { supply_cfm: 7400, outdoor_cfm: 3000 } },
    { type: "place_part", partId: fanId, typeId: "showcase:school-ventilation-fan@1", partType: fanType, levelId, position: pt(60, 12), offsetMm: 2743, mark: "EF-S1", values: { exhaust_cfm: 700 } },
    { type: "create_zone", zoneId: zones.classroom, name: "School · Classroom", purpose: "ventilation", spaceIds: [spaces.classroom], servedBy: unitId },
    { type: "create_zone", zoneId: zones.art, name: "School · Art room", purpose: "ventilation", spaceIds: [spaces.art], servedBy: unitId },
    { type: "create_zone", zoneId: zones.gym, name: "School · Gym", purpose: "ventilation", spaceIds: [spaces.gym], servedBy: unitId },
    { type: "set_element_values", elementIds: [zones.classroom], values: { supply_cfm: 900 } },
    { type: "set_element_values", elementIds: [zones.art], values: { supply_cfm: 1500 } },
    { type: "set_element_values", elementIds: [zones.gym], values: { supply_cfm: 5000 } },
  ];
}

/** Applies commands to a model and returns the result, as the seed's own runner does. */
export type SeedRunner = (model: ModelState, commands: readonly Command[]) => ModelState;

/** The study drawn in a copy of `model`, as built and with the fan raised to 900 cfm. Nothing is saved. */
export function schoolVentilationStudy(model: ModelState, run: SeedRunner): { readonly asDrawn: ModelState; readonly fanRaised: ModelState } {
  const asDrawn = run(model, schoolVentilationStudyCommands(model));
  const fanRaised = run(asDrawn, [{ type: "set_parameters", id: fanId, scope: "instance", values: { exhaust_cfm: 900 } }]);
  return { asDrawn, fanRaised };
}

const cfm = (value: number | null | undefined): string => (value === null || value === undefined ? "—" : `${Math.round(value).toLocaleString("en-US")} cfm`);
const multiZone = (model: ModelState): MultiZoneVentilationResult => evaluateMultiZoneSystemFromModel(model.elements, unitId as ElementId, { standard: "imc" });

/** What the recirculation check says of the unit, in one line. */
function recirculationLine(system: MultiZoneVentilationResult): string {
  const warning = system.issues.find((i) => i.severity === "warning" && /recirculated/.test(i.message));
  if (warning) return warning.message;
  const group = system.recirculation?.groups[0];
  if (!group) return "No room on RTU-S1 limits recirculation.";
  return `RTU-S1: within the limit. Up to ${(group.share * 100).toFixed(1)}% of its supply air can be air recirculated from the art room (${cfm(group.suppliedCfm)} supplied, less ${cfm(group.exhaustCfm)} of exhaust); the limit is ${group.maxSupplyFraction * 100}%.`;
}

/**
 * The sheet. The study is drawn with `run` in a copy that is thrown away, so the campus keeps its rooms, its
 * lighting levels and its envelope.
 */
export function showcaseSchoolVentilationSheet(model: ModelState, run: SeedRunner): readonly Command[] {
  const { asDrawn, fanRaised } = schoolVentilationStudy(model, run);
  // The engine's own table for each zone: a governing-code line, the column heads, one line per room, the zone's totals and the source of the rates.
  const tables = [zones.classroom, zones.art, zones.gym].map((zoneId) => ventilationTableLines(ventilationTableOf(asDrawn.elements, { kind: "zone", zoneId: zoneId as ElementId })));
  // The study is stored words in the units it was drawn in, so the area's unit sits once in the column head, not on every number.
  const heads = (tables[0]?.find((line) => line.startsWith("Space | ")) ?? "").replace(" | Area | ", " | Area ft² | ");
  const roomLines = tables.map((lines) => (lines.find((line) => /^S10\d /.test(line)) ?? "").replace(/ \| ([\d,]+) ft² \| /, " | $1 | "));
  const rates = tables[0]?.find((line) => line.startsWith("Rates: ")) ?? "";
  const { catalog } = spaceUseCatalog();
  const art = catalog.get("art_classroom");
  const citeOf = (useId: string): string => {
    const cite = catalog.get(useId)?.rates[0]?.cite;
    return cite ? `${cite.code} ${cite.edition ?? ""} ${cite.clause}`.replace(/\s+/g, " ") : "";
  };
  const before = multiZone(asDrawn);
  const after = multiZone(fanRaised);
  const note = (key: string, y: number, title: string, lines: readonly string[]): Command => ({
    type: "create_text_note",
    itemId: `note-m306-${key}`,
    ownerId: sheetId,
    at: { x: 45, y },
    width: 730,
    textSize: 3.2,
    paragraphs: [{ runs: [{ text: title, bold: true }] }, ...lines.filter((line) => line !== "").map((line) => ({ runs: [{ text: line }] }))],
  });
  return [
    { type: "create_sheet", sheetId, number: "M-306", name: "SCHOOL VENTILATION BY SPACE USE", discipline: "mechanical", group: "Mechanical", sortOrder: 405 },
    note("basis", 34, "SCHOOL VENTILATION BY SPACE USE (IMC 2021 TABLE 403.3.1.1)", [
      "Three rooms of a school wing on rooftop unit RTU-S1 (7,400 cfm supply, 3,000 cfm outdoor air). Each room takes its people, outdoor air and exhaust from its space use: classrooms for ages 5 to 8, art classrooms, and gym play areas. Nothing was typed on a room.",
      "The numbers below are the ventilation engine's, read from the three rooms drawn in a copy of this model when the Showcase was built. The rooms are not saved here: every whole-building check reads every room, and three bare rooms would count against the campus. This sheet does not change when the model does. Run the school-ventilation example to draw the rooms and read the same numbers live.",
    ]),
    note("rooms", 76, "OUTDOOR AIR AND EXHAUST BY ROOM", [heads, ...roomLines, rates]),
    note("cites", 124, "WHERE EACH RATE COMES FROM", [
      `S101: ${citeOf("classroom_5_8")}.   S102: ${citeOf("art_classroom")}.   S103: ${citeOf("gym_play_area")}.`,
      art?.recirculation ? `Art classrooms: ${art.recirculation.why} (${art.recirculation.cite.code} ${art.recirculation.cite.edition ?? ""} ${art.recirculation.cite.clause})` : "",
      "Engineering defaults from the space-use library. None is verified against a code library record: check each against the adopted code before it is relied on.",
    ]),
    note("recirculation", 166, "RECIRCULATION FROM THE ART ROOM", [
      `With EF-S1 at 700 cfm, the exhaust the use requires: ${recirculationLine(before)}`,
      `With EF-S1 raised to 900 cfm: ${recirculationLine(after)}`,
      `RTU-S1 outdoor air: ${cfm(before.unitOutdoorAirCfm)} against a required intake of ${cfm(before.votCfm)} (${before.unitComparison}).`,
    ]),
  ];
}
