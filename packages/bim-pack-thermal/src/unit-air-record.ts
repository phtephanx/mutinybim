// SPDX-License-Identifier: Apache-2.0
import {
  ANALYSIS_RESULT_LIMITS,
  analysisInputDigest,
  asElementId,
  isLiveElement,
  type AnalysisWatch,
  type Command,
  type ElementId,
  type ModelState,
} from "@permitzip/bim-kernel";
import type { ThermalSolveResult } from "./solver/types";
import { UNIT_AIR_MODE_LABELS, type UnitAirStatesResult } from "./solver/unit-air-states";
import { isCalculatedRoomLoad } from "./writeback";

/** The saved result a unit's state point and EnergyPlus parts tables read (`analysisResultOf`). */
export const UNIT_AIR_ANALYSIS = "thermal.unit_air_states";

/** Kinds the export reads all of, so a new room, wall, window or connection also puts a result out of date. */
const READ_WHOLE: readonly string[] = ["opening", "roof", "service_link", "space", "wall", "zone"];

/**
 * What a run read, for `save_analysis_result`. Room loads an analysis
 * calculated are its output, so saving them leaves the result current.
 */
export function thermalResultWatch(model: Pick<ModelState, "elements">, watched: readonly ElementId[]): AnalysisWatch {
  const byKind = new Map<string, string[]>();
  for (const id of watched) {
    const el = model.elements[id];
    if (el?.kind === "load_point" && isCalculatedRoomLoad(el)) continue;
    const kind = el && isLiveElement(el) ? el.kind : "";
    byKind.set(kind, [...(byKind.get(kind) ?? []), id]);
  }
  const kinds = new Set(READ_WHOLE);
  const named = (): string[] => [...byKind].flatMap(([kind, ids]) => (kinds.has(kind) ? [] : ids));
  // Too many to name one by one: watch the whole kind, largest first.
  for (const [kind] of [...byKind].filter(([k]) => k !== "" && k !== "analysis_result").sort((a, b) => b[1].length - a[1].length)) {
    if (named().length <= ANALYSIS_RESULT_LIMITS.watchedIds) break;
    kinds.add(kind);
  }
  return { watchedIds: named().sort(), watchedKinds: [...kinds].sort() };
}

function notesOf(model: ModelState, unit: UnitAirStatesResult): readonly string[] {
  const part = model.elements[unit.equipmentId];
  const type = part?.kind === "part" ? model.elements[part.typeId] : undefined;
  const sections = type?.kind === "part_type" ? (type.definition.sections ?? []) : [];
  const label = (id: string): string => sections.find((s) => s.id === id)?.name ?? id;
  const notes = [
    ...unit.modes.flatMap(({ mode, at, occupied, settled }) => (at ? [`${UNIT_AIR_MODE_LABELS[mode]}: ${at.designDay}, ${at.time}${occupied === undefined ? "" : occupied ? `, occupied${settled === false ? ", with the room still more than 1 °C from its setpoint. It did not run in this mode with the room at setpoint" : ""}` : ", unoccupied, with the room at its setback setpoint. It did not run in this mode while occupied"}.`] : [])),
    ...(unit.modes.some((m) => m.at) ? [`Each mode is read at its largest load${unit.modes.some((m) => m.occupied !== undefined) ? " while occupied, with the room at its setpoint if it gets there" : ""}. Values are averages over that timestep.`] : []),
    ...unit.mismatches.map((m) => m.message),
    ...unit.notSimulated.map((s) => `${label(s.sectionId)} is not simulated. ${s.reason}`),
  ].map((n) => n.slice(0, 600));
  const max = ANALYSIS_RESULT_LIMITS.notes;
  return notes.length <= max ? notes : [...notes.slice(0, max - 1), `${notes.length - max + 1} more notes are in the run's own output.`];
}

/**
 * The commands that save each unit's air states and its section to EnergyPlus
 * object list. Put them last in the batch. A model edited since the run is
 * refused by the command, not saved as current.
 */
export function unitAirStatesCommands(model: ModelState, result: Pick<ThermalSolveResult, "status" | "engineVersion" | "watchedElementIds" | "unitAirStates">, run: { readonly ranAt: string }): readonly Command[] {
  const units = result.status === "succeeded" ? (result.unitAirStates ?? []) : [];
  if (units.length === 0) return [];
  const watch = thermalResultWatch(model, result.watchedElementIds);
  const ranOnInputs = analysisInputDigest(model, watch);
  return units.map((unit) => ({
    type: "save_analysis_result",
    subjectId: asElementId(unit.equipmentId),
    analysis: UNIT_AIR_ANALYSIS,
    source: "simulation",
    engine: "EnergyPlus",
    engineVersion: result.engineVersion,
    ranAt: run.ranAt,
    watchedIds: [...watch.watchedIds],
    watchedKinds: [...(watch.watchedKinds ?? [])],
    ranOnInputs,
    values: unit.values.map((v) => ({ ...v })),
    parts: unit.parts.map((p) => ({ ...p })),
    notes: [...notesOf(model, unit)],
  }));
}
