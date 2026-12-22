// SPDX-License-Identifier: Apache-2.0
import type { Command, ParamDef, PartTypeDefinition } from "@permitzip/bim-kernel";
import { selectUnit, type SelectionCheck, type UnitSelectionCooling, type UnitSelectionResult } from "@permitzip/bim-pack-mechanical";
import {
  buildCoolingCapacityTables,
  COOLING_TABLE_SOURCE_PARAM,
  coolingCapacityAt,
  coolingStageAirflowParam,
  DX_RATING_POINT,
  topCoolingStage,
  DEHUMIDIFICATION_SETPOINT_PARAM,
  fitCoolingStage,
  readCoolingCapacityTables,
  SELECTION_BASIS_PARAM_DEFS,
  unitAirPath,
  type CoolingCapacityRow,
  type CoolingCapacityTables,
} from "@permitzip/bim-pack-thermal";
import { convert } from "@permitzip/bim-units";

/**
 * M-308: a packaged rooftop unit checked against its published capacity.
 *
 * The part type "5 ton two-stage with hot gas reheat (synthetic)" carries
 * capacity tables by airflow, entering wet bulb, entering dry bulb and outdoor
 * temperature for each stage, in normal cooling, subcooling and hot gas
 * reheat. The sheet prints what `selectUnit` (the function behind
 * `mechanical.selectUnit`) gives for one design load, at three humidity
 * setpoints, and how closely the EnergyPlus coil follows the tables.
 *
 * A script can check the type live by its type id. The one placed unit is
 * M-312's, on no duct system, so it joins no load or energy model.
 * Every number is synthetic.
 */
export const UNIT_SELECTION_SHEET = "sheet-m308";
export const UNIT_SELECTION_TYPE = "showcase.rtu-hot-gas-reheat";
export const UNIT_SELECTION_SETPOINTS = [60, 55, 50] as const;

const STAGES = [
  { cfm: 1400, btuh: 36_000 },
  { cfm: 2000, btuh: 60_000 },
] as const;

interface SyntheticStage {
  readonly cfm: number;
  readonly btuh: number;
}

/** Straight lines in wet bulb, outdoor temperature and airflow, so each cell can be checked by hand. */
function rows(stage: SyntheticStage, reheatShare: number): CoolingCapacityRow[] {
  return [stage.cfm * 0.8, stage.cfm, stage.cfm * 1.2].flatMap((airflowCfm) =>
    [57, 62, 67, 72].flatMap((ewbF) =>
      [75, 80, 85].flatMap((edbF) =>
        [75, 85, 95, 105].map((odbF) => {
          const total = stage.btuh * (1 + 0.012 * (ewbF - 67)) * (1 - 0.006 * (odbF - 95)) * (0.8 + (0.2 * airflowCfm) / stage.cfm);
          const sensible = total * Math.min(1, 0.72 - 0.03 * (ewbF - 67) + 0.03 * (edbF - 80));
          const reheat = reheatShare * total;
          return { airflowCfm, ewbF, edbF, odbF, totalBtuh: Math.round(total * (reheatShare > 0 ? 1.04 : 1) - reheat), sensibleBtuh: Math.round(sensible - reheat) };
        }),
      ),
    ),
  );
}

const SOURCE = "Synthetic table SYN-RTU-5R, not a manufacturer's data";
const airflow = (stage: number): ParamDef => ({ name: coolingStageAirflowParam(stage), label: `Supply airflow, cooling stage ${stage}`, kind: "number", unit: "cfm" });

/** Made-up capacity for every stage, in cooling, subcooling and hot gas reheat: the curves, parameters and values a part type carries. */
export function syntheticCapacity(source: string, stages: readonly SyntheticStage[]): { readonly curves: NonNullable<PartTypeDefinition["curves"]>; readonly params: readonly ParamDef[]; readonly values: Readonly<Record<string, string | number>> } {
  const built = buildCoolingCapacityTables({
    basis: "gross",
    source,
    stages: stages.map((stage) => ({ airflowCfm: stage.cfm, rows: rows(stage, 0), subcooling: { rows: rows(stage, 0.25) }, hotGasReheat: { rows: rows(stage, 0.7) } })),
  });
  if (built.issues.length > 0) throw new Error(`${source}: ${built.issues.join(" ")}`);
  return {
    curves: built.curves,
    params: [{ name: COOLING_TABLE_SOURCE_PARAM, label: "Cooling capacity source", kind: "text" }, ...built.stageAirflowCfm.map((_, i) => airflow(i + 1))],
    values: { [COOLING_TABLE_SOURCE_PARAM]: source, ...Object.fromEntries(built.stageAirflowCfm.map((cfm, i) => [coolingStageAirflowParam(i + 1), cfm])) },
  };
}

export function unitSelectionPartType(): PartTypeDefinition {
  const capacity = syntheticCapacity(SOURCE, STAGES);
  return {
    familyName: "Packaged rooftop unit",
    typeName: "5 ton two-stage with hot gas reheat (synthetic)",
    category: "mechanical_equipment",
    geometry: [{ kind: "box", center: [0, 0, 533.5], size: [2134, 1219, 1067] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [2134, 1219] }],
    tagFields: ["mark"],
    source: { kind: "builtin", libraryVersion: "1" },
    connectors: [
      { id: "sa", label: "Supply", domain: "duct", systemKind: "supply_air", position: [-600, 0, 0], direction: [0, 0, -1], shape: "rect", width: 508, height: 356, flowDirection: "out" },
      { id: "ra", label: "Return", domain: "duct", systemKind: "return_air", position: [600, 0, 0], direction: [0, 0, -1], shape: "rect", width: 508, height: 406, flowDirection: "in" },
    ],
    // The cutaway the airside schematic on M-312 draws.
    ...unitAirPath({ fan: "blow_through", economizer: true, damperActuators: "separate", relief: "barometric", filterMerv: 13, reheat: "hot_gas", heat: "electric", smokeDetectors: ["return", "supply"] }),
    typeParams: [...capacity.params],
    typeValues: { ...capacity.values },
    instanceParams: [...SELECTION_BASIS_PARAM_DEFS, { name: DEHUMIDIFICATION_SETPOINT_PARAM, label: "Dehumidification setpoint, room RH", kind: "number", unit: "%", min: 1, max: 99 }],
    curves: capacity.curves,
  };
}

const OUTDOOR = { dbF: 85, wbF: 75 };
const C = (f: number): number => convert(f, "degF", "degC");
/** One synthetic load: a humid day at part load, where a reheat coil earns its place. */
export const UNIT_SELECTION_LOAD: UnitSelectionCooling = {
  outdoorDryBulbC: C(OUTDOOR.dbF),
  outdoorWetBulbC: C(OUTDOOR.wbF),
  roomDryBulbC: C(75),
  roomRelativeHumidity: 0.5,
  maxRoomRelativeHumidity: 0.6,
  outdoorAirCfm: 250,
  roomSensibleBtuh: 14_000,
  roomLatentBtuh: 12_000,
  fanW: 700,
  fanPosition: "blow_through",
};

export function unitSelectionStudy(): { readonly tables: CoolingCapacityTables; readonly at: ReadonlyMap<number, UnitSelectionResult> } {
  const { tables, issues } = readCoolingCapacityTables({ def: unitSelectionPartType() });
  if (!tables) throw new Error(`M-308: ${issues.join(" ")}`);
  const at = new Map(
    UNIT_SELECTION_SETPOINTS.map((pct) => [
      pct as number,
      selectUnit({
        tables,
        barometricPressurePa: 101_325,
        cooling: { ...UNIT_SELECTION_LOAD, humiditySetpoint: pct / 100 },
        heating: { outdoorDryBulbC: C(18), roomDryBulbC: C(70), roomLossBtuh: 24_000, capacityBtuh: 51_200, outdoorAirCfm: 250, airflowCfm: 2000 },
      }),
    ]),
  );
  return { tables, at };
}

const n0 = (v: number | null): string => (v === null ? "not known" : Math.round(v).toLocaleString("en-US"));
const btuh = (v: number | null): string => (v === null ? "not known" : `${n0(v)} Btu/h`);
const signed = (v: number | null, text: (v: number) => string): string => (v === null ? "not known" : `${v >= 0 ? "+" : ""}${text(v)}`);
const share = (v: number | null | undefined): string => (v === null || v === undefined ? "not known" : `${(v * 100).toFixed(0)}%`);
const checkLine = (c: SelectionCheck): string => `${c.label}${c.id === "cooling_total" || c.id === "cooling_sensible" ? " at 50% RH" : ""} | ${btuh(c.requiredBtuh)} | ${btuh(c.availableBtuh)} | ${signed(c.marginBtuh, btuh)} | ${c.marginBtuh === null || !c.requiredBtuh ? "not known" : signed((c.marginBtuh / c.requiredBtuh) * 100, (v) => `${v.toFixed(0)}%`)} | ${c.status.replace("_", " ").toUpperCase()}`;

/** The type and the sheet. */
export function showcaseUnitSelectionSheet(): readonly Command[] {
  const { tables, at } = unitSelectionStudy();
  const note = (key: string, y: number, title: string, lines: readonly string[]): Command => ({
    type: "create_text_note",
    itemId: `note-m308-${key}`,
    ownerId: UNIT_SELECTION_SHEET,
    at: { x: 45, y },
    width: 730,
    textSize: 4,
    paragraphs: [{ runs: [{ text: title, bold: true }] }, ...lines.map((text) => ({ runs: [{ text }] }))],
  });
  const results = [...at.entries()];
  const shown = at.get(55);
  if (!shown) throw new Error("M-308: no result at the 55% setpoint.");
  const top = topCoolingStage(tables);
  const rating = coolingCapacityAt(top, { ...DX_RATING_POINT, airflowCfm: top.airflowCfm });
  if (!rating.ok) throw new Error(`M-308: ${rating.reason}`);
  const setpointLine = ([pct, r]: readonly [number, UnitSelectionResult]): string => {
    const d = r.dehumidification;
    const run = (mode: string): string => share(d?.modes.find((m) => m.mode === mode)?.runShare);
    const rh = r.balance.roomRelativeHumidityPct;
    return `${pct}% RH | ${run("cooling")} | ${run("subcooling")} | ${run("hot_gas_reheat")} | ${rh === null ? "not known" : `${rh.toFixed(1)}%`} | ${d?.holdsBoth ? "both held" : d?.roomDrift ? `${Math.abs(d.roomDrift.driftF).toFixed(1)} °F ${d.roomDrift.driftF < 0 ? "cooler" : "warmer"}` : "not known"}`;
  };
  const leavingLine = (r: UnitSelectionResult): string[] =>
    (r.dehumidification?.modes ?? []).map((m) => `${m.label} | ${btuh(m.totalBtuh)} | ${btuh(m.sensibleBtuh)} | ${btuh(m.latentBtuh)} | ${m.totalBtuh && m.sensibleBtuh !== null ? (m.sensibleBtuh / m.totalBtuh).toFixed(2) : "not known"} | ${m.leaving ? `${m.leaving.dryBulbF.toFixed(1)} °F / ${m.leaving.wetBulbF.toFixed(1)} °F` : "not known"}`);
  const fits = tables.stages.flatMap((stage) => [stage, ...Object.values(stage.modes)]).map(fitCoolingStage);
  const good = fits.flatMap((f) => (typeof f === "string" ? [] : [f]));
  const worst = (of: "totalMaxPct" | "sensibleMaxPct", mode?: "cooling"): string => Math.max(0, ...good.filter((f) => mode === undefined || f.mode === mode).map((f) => f.residual[of])).toFixed(1);
  const count = (of: (f: (typeof good)[number]) => number): number => good.reduce((sum, f) => sum + of(f), 0);
  return [
    { type: "save_part_types", label: "Rooftop unit with published capacity (M-308)", types: [{ typeId: UNIT_SELECTION_TYPE, definition: unitSelectionPartType() }] },
    { type: "create_sheet", sheetId: UNIT_SELECTION_SHEET, number: "M-308", name: "UNIT SELECTION FROM PUBLISHED CAPACITY", discipline: "mechanical", group: "Mechanical", sortOrder: 408 },
    note("basis", 34, "A ROOFTOP UNIT CHECKED AGAINST ITS PUBLISHED CAPACITY", [
      `${SOURCE}. Reference only: ${btuh(rating.grossTotalBtuh)} gross at ${DX_RATING_POINT.edbF} °F db / ${DX_RATING_POINT.ewbF} °F wb entering, ${DX_RATING_POINT.odbF} °F outside and ${n0(top.airflowCfm)} cfm. The scenario uses ${UNIT_SELECTION_LOAD.fanW} W of fan heat before the coil.`,
      `Load: ${n0(UNIT_SELECTION_LOAD.roomSensibleBtuh)} Btu/h sensible and ${n0(UNIT_SELECTION_LOAD.roomLatentBtuh)} Btu/h latent in the room, ${UNIT_SELECTION_LOAD.outdoorAirCfm} cfm of outdoor air at ${OUTDOOR.dbF} °F db / ${OUTDOOR.wbF} °F wb: a humid day at part load. Room design 75 °F, 50% RH; up to 60% RH accepted. Worked by the selection function when the Showcase was built; it does not change when the model does.`,
    ]),
    note("states", 80, "AIR STATES AT 50% ROOM RH", ["Point | Airflow | Dry bulb | Wet bulb | Humidity ratio | Relative humidity", ...shown.states.map((s) => `${s.label} | ${n0(s.airflowCfm)} cfm | ${s.dryBulbF.toFixed(1)} °F | ${s.wetBulbF.toFixed(1)} °F | ${(s.humidityRatio * 7000).toFixed(1)} gr/lb | ${s.relativeHumidityPct.toFixed(0)}%`)]),
    note("checks", 176, `SYNTHETIC CHECK WITH REHEAT AT 55% RH: ${shown.verdict.replace("_", " ").toUpperCase()}`, ["Check | Needed | Available | Margin | Margin share | Result", ...shown.checks.map(checkLine), shown.checks.find((c) => c.id === "cooling_latent")?.note ?? shown.summary]),
    note("reheat", 254, "SUBCOOLING AND HOT GAS REHEAT BY HUMIDITY SETPOINT", [
      "Setpoint | Normal cooling runs | Subcooling runs | Hot gas reheat runs | Room humidity | Room drift, humidity held first",
      ...results.map(setpointLine),
    ]),
    note("modes", 312, "CAPACITY AND LEAVING AIR IN EACH MODE, ROOM AT 55% RH", ["Mode | Total | Sensible | Latent | Sensible heat ratio | Air leaving, db / wb", ...leavingLine(shown), "The setpoint is an input, on the check and on each placed unit (dehumidification_setpoint_rh_pct). None is assumed."]),
    note("energyplus", 372, "THE SAME TABLES IN ENERGYPLUS", [
      `thermal.compileEpJson runs the unit's coil from these tables (Coil:Cooling:DX, one speed per stage). Largest difference from the published total: ${worst("totalMaxPct")}% over ${count((f) => f.residual.points)} points; from the published sensible in normal cooling: ${worst("sensibleMaxPct", "cooling")}%.`,
      `The reheat coil in EnergyPlus 26.1 runs at the top stage only and needs a cooling call. It never heats the air: ${count((f) => f.pointsBelowZeroSensible)} published points with sensible below zero are held at zero. Each export lists what its simulation leaves out.`,
      `Run the rtu-real-performance example for the full path, or check this type live: mechanical.selectUnit(ctx, { unit: "${UNIT_SELECTION_TYPE}", … }).`,
      "Needs licensed review. Use the submitted unit's own tables.",
    ]),
  ];
}
