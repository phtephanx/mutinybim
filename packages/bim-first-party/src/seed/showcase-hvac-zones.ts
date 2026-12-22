// SPDX-License-Identifier: Apache-2.0
import { elementsOfKind, type Command, type ElementId, type ModelState } from "@permitzip/bim-kernel";
import { convert } from "@permitzip/bim-units";
import { compileModelToEpJson, type EpJsonOpeningFit, type EpJsonSplitRoom, type HvacSizingRow, type HvacSizingSource, type HvacTopologyEquipmentSummary, type HvacUnitSizing } from "@permitzip/bim-pack-thermal";

/**
 * M-305: how each HVAC unit is modelled in the energy export (its EnergyPlus
 * system object, zones, terminals, control zone and sizing source),
 * compiled at seed time from the finished Showcase with the same compiler a
 * script runs through `thermal.compileEpJson(ctx, { hvacMode: "auto" })`
 * (the hvac-zone-map example). Every unit is listed: the zones it serves, or
 * why it is not in the simulation. Every figure is the compiler's output.
 */
export const HVAC_ZONES_SHEET = "sheet-m305";
export const HVAC_ZONES_NOTE = "note-m305-hvac-zones";

const MAX_LISTED = 10;

const BY_WORDS: Record<NonNullable<HvacTopologyEquipmentSummary["mappedBy"]>, string> = {
  served: "by what it serves",
  location: "by the room it sits in",
  only_air_handler: "the only air handler, so every zone",
};

export interface ShowcaseHvacZones {
  readonly infiltrationCount: number;
  readonly mapped: readonly HvacTopologyEquipmentSummary[];
  readonly unmapped: readonly HvacTopologyEquipmentSummary[];
  readonly roomOfZone: ReadonlyMap<string, string>;
  /** Doors and windows written in parts (across a room line) or cut to fit their wall surface. */
  readonly openingFits: readonly EpJsonOpeningFit[];
  /** All EnergyPlus zones, including plenums. Only room zones appear in roomOfZone. */
  readonly zoneCount: number;
  /** Rooms split into sub-rooms: held by their sub-rooms' zones, never a zone of their own. */
  readonly splitRooms: readonly EpJsonSplitRoom[];
  /** Design outdoor air written per zone: how many zones take the governing ventilation result (Voz), and the sum. */
  readonly outdoorAir: { readonly fromVentilationCalc: number; readonly totalCfm: number };
}

export function showcaseHvacZones(model: ModelState): ShowcaseHvacZones {
  const compiled = compileModelToEpJson(model, { hvacMode: "auto" });
  const equipment = compiled.hvacTopology?.equipment ?? [];
  const spaces = new Map(elementsOfKind(model.elements, "space").map((sp) => [sp.id as string, sp]));
  const roomOfZone = new Map<string, string>();
  for (const [spaceId, zoneName] of compiled.spaceToZoneName) {
    const sp = spaces.get(spaceId as ElementId);
    roomOfZone.set(zoneName, sp ? `${sp.number} ${sp.name}`.trim() || spaceId : spaceId);
  }
  const infiltrationCount = Object.keys(compiled.epJson["ZoneInfiltration:DesignFlowRate"] ?? {}).length;
  const designOutdoorAir = [...compiled.designOutdoorAir.values()];
  const outdoorAir = {
    fromVentilationCalc: designOutdoorAir.filter((oa) => oa.source === "ventilation_calc").length,
    totalCfm: Math.round(convert(designOutdoorAir.reduce((sum, oa) => sum + oa.m3PerS, 0), "m3/s", "cfm")),
  };
  return { outdoorAir, infiltrationCount, mapped: equipment.filter((e) => e.zoneNames.length > 0), unmapped: equipment.filter((e) => e.zoneNames.length === 0), roomOfZone, openingFits: compiled.openingFits, zoneCount: compiled.counts.zones, splitRooms: compiled.splitRooms };
}

const SOURCE_WORDS: Record<HvacSizingSource, string> = {
  product_data: "product data",
  design_data: "design data",
  autosized: "autosized",
  assumed: "ASSUMED",
};

/** A row's words without repeating its source: "autosized from the zone's design load" reads once. */
function rowText(row: HvacSizingRow): string {
  const detail = row.source === "autosized" ? row.detail.replace(/^autosized\b[:,]?\s*/i, "") : row.detail;
  return detail ? `${SOURCE_WORDS[row.source]} (${detail})` : SOURCE_WORDS[row.source];
}

/** "cooling capacity product data (60,000 Btu/h net …)" for each sized quantity; quantities sized the same way are named together. */
function sizingText(sizing: HvacUnitSizing | undefined): string {
  if (!sizing) return "not reported";
  const rows: Array<[string, HvacSizingRow | undefined]> = [
    ["cooling capacity", sizing.coolingCapacity],
    ["heating capacity", sizing.heatingCapacity],
    ["airflow", sizing.airflow],
    ["cooling efficiency", sizing.coolingEfficiency],
    ["heating efficiency", sizing.heatingEfficiency],
  ];
  const groups = new Map<string, string[]>();
  for (const [what, row] of rows) {
    if (!row) continue;
    const text = rowText(row);
    groups.set(text, [...(groups.get(text) ?? []), what]);
  }
  return [...groups].map(([text, whats]) => `${whats.join(", ")} ${text}`).join("; ");
}

function groupedReasons(unmapped: readonly HvacTopologyEquipmentSummary[]): string[] {
  const byReason = new Map<string, string[]>();
  for (const e of unmapped) {
    const reason = (e.unmapped ?? "").split(":")[0]!.split(". ")[0]!.trim();
    const list = byReason.get(reason) ?? [];
    list.push(e.equipmentMark || e.equipmentId);
    byReason.set(reason, list);
  }
  return [...byReason].map(([reason, marks]) => {
    const listed = marks.length <= MAX_LISTED ? marks.join(", ") : `${marks.slice(0, MAX_LISTED).join(", ")} and ${marks.length - MAX_LISTED} more`;
    return `${listed}: ${reason}.`;
  });
}

/** "WDC-5 (15.05 m²): 219A OFFICE 7.52 m², 219B BREAK 7.52 m² (cut to fit)", one line per opening. */
function openingFitLines(fits: readonly EpJsonOpeningFit[], room: (zone: string) => string): string[] {
  const byOpening = new Map<string, EpJsonOpeningFit[]>();
  for (const f of fits) byOpening.set(f.elementId, [...(byOpening.get(f.elementId) ?? []), f]);
  return [...byOpening.values()].map((parts) => {
    const pieces = parts.map((f) => `${room(f.zoneName)} ${f.fenestrationName ? `${f.exportedAreaM2.toFixed(2)} m²` : "none"}${f.clipped ? " (cut to fit its wall)" : ""}`);
    return `${parts[0]!.label} (${parts[0]!.openingAreaM2.toFixed(2)} m²): ${pieces.join("; ")}.`;
  });
}

/** "a", "a and b", "a, b and c". */
function joinWords(items: readonly string[]): string {
  return items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** The M-305 sheet and its note. Run on the finished model. */
export function showcaseHvacZonesSheet(model: ModelState): readonly Command[] {
  const { mapped, unmapped, roomOfZone, infiltrationCount, openingFits, zoneCount, splitRooms, outdoorAir } = showcaseHvacZones(model);
  const room = (z: string): string => roomOfZone.get(z) ?? z;
  const rooms = (zones: readonly string[]): string => {
    const named = zones.map(room);
    return named.length <= 4 ? named.join(", ") : `${named.slice(0, 4).join(", ")} and ${named.length - 4} more`;
  };
  const unitParagraphs = mapped.flatMap((e) => {
    const head = `${e.equipmentMark || e.equipmentId} (${e.kind.toUpperCase()}) = ${e.systemObject ?? "zone equipment"}${e.systemName ? ` ${e.systemName}` : ""}: ${rooms(e.zoneNames)}, ${e.mappedBy ? BY_WORDS[e.mappedBy] : "served"}.`;
    const lines = [head];
    if (e.terminals && e.terminals.length > 0) {
      const objects = [...new Set(e.terminals.map((t) => t.object))].join(" / ");
      lines.push(`  Terminals (${e.terminals.length}, ${objects}): ${e.terminals.map((t) => `${room(t.zoneName)} ${t.airflow.source === "autosized" ? "autosized" : `${t.airflow.detail.split(",")[0]} ${SOURCE_WORDS[t.airflow.source]}`}`).join("; ")}.`);
    }
    if (e.controlZone) lines.push(`  Control zone: ${room(e.controlZone)}, ${e.controlZoneDetail ?? e.controlZoneBasis}.`);
    else if (e.controlZoneDetail) lines.push(`  Control: ${e.controlZoneDetail}.`);
    if (e.heating) lines.push(`  Heating: ${e.heating.type.replace(/_/g, " ")} (${e.heating.from}).`);
    lines.push(`  Sizing: ${sizingText(e.sizing)}.`);
    if (e.outdoorAir) lines.push(`  Outdoor air: ${e.outdoorAir}.`);
    return lines.map((text, i) => ({ runs: [{ ...(i === 0 ? { bold: true } : {}), text }] }));
  });
  return [
    { type: "create_sheet", sheetId: HVAC_ZONES_SHEET, number: "M-305", name: "ENERGY MODEL HVAC SYSTEMS", discipline: "mechanical", group: "Mechanical", sortOrder: 405 },
    {
      type: "create_text_note",
      itemId: HVAC_ZONES_NOTE,
      ownerId: HVAC_ZONES_SHEET,
      at: { x: 45, y: 45 },
      width: 720,
      textSize: 3.1,
      paragraphs: [
        { runs: [{ bold: true, text: "SHOWCASE: HVAC SYSTEMS IN THE ENERGY MODEL (epJSON, hvacMode auto)  |  Snapshot at model creation." }] },
        { runs: [{ text: "Each unit goes to the zones it serves: its service links, a zone's servedBy, or the diffusers on its ducts; a packaged terminal unit that serves nothing listed goes to the room it sits in. A ducted DX unit serving several rooms is ONE AirLoopHVAC with one AirLoopHVAC:UnitarySystem and a constant-volume terminal per zone, sized once. A packaged terminal unit is a PTHP only when its data says heat pump, else a PTAC with its stated heat." }] },
        { runs: [{ text: "Sizing: product data = hard-sized from the unit's ratings; design data = from the model's diffusers; autosized = EnergyPlus sizes it from design days; ASSUMED = a default the data does not state." }] },
        { runs: [{ bold: true, text: `IN THE SIMULATION (${mapped.length})` }] },
        ...unitParagraphs,
        { runs: [{ bold: true, text: `NOT IN THE SIMULATION (${unmapped.length})` }] },
        ...(unmapped.length === 0 ? [{ runs: [{ text: "None." }] }] : groupedReasons(unmapped).map((text) => ({ runs: [{ text }] }))),
        { runs: [{ bold: true, text: `WINDOWS ACROSS ROOM LINES OR PAST A CEILING (${new Set(openingFits.map((f) => f.elementId)).size})` }] },
        { runs: [{ text: "A window that crosses a room line is written once per room, the part on each room's wall; one that reaches past its wall surface (above the ceiling, past the wall's end) is cut to fit. Each part is a warning row in thermal.compileEpJson's summary.openingFits, so none is dropped." }] },
        ...(openingFits.length === 0 ? [{ runs: [{ text: "None." }] }] : openingFitLines(openingFits, room).map((text) => ({ runs: [{ text }] }))),
        { runs: [{ bold: true, text: `ROOMS SPLIT INTO SUB-ROOMS (${splitRooms.length})` }] },
        { runs: [{ text: `The export writes ${zoneCount} zones. Of these, ${roomOfZone.size} represent rooms or sub-rooms. Plenums are separate zones without their own ventilation demand. A room split into sub-rooms keeps its record (number, name, whole area) but is not a zone beside them: its volume, people, lights, infiltration and windows are written once, in its sub-rooms. thermal.compileEpJson's summary.splitRooms lists each with the zones that hold it; run the split-room-energy-zones example.` }] },
        ...(splitRooms.length === 0 ? [{ runs: [{ text: "None." }] }] : splitRooms.map((r) => ({ runs: [{ text: `${r.label}: zones of ${joinWords(r.zoneNames.map(room))}; not a zone of its own.` }] }))),
        { runs: [{ text: "Ratings come from each unit's part type (heating_type, cooling_capacity_btuh, supply_airflow_cfm, seer2, eer2, hspf2; PartBuilder.hvacRatings in a script). A unit whose heating is not stated is left out, never guessed. Run the hvac-zone-map example: a ducted split heat pump serving two rooms (one air loop, two terminals), a PTAC with electric heat and a heat-pump VPAK." }] },
        { runs: [{ text: `Envelope infiltration applies in ${infiltrationCount} zones. Compare a 0 ACH run with the thermal-design-day-receipt example. Outdoor ventilation remains in both cases.` }] },
        { runs: [{ bold: true, text: "LOADS FROM A NATIVE ENERGYPLUS RUN" }] },
        { runs: [{ text: `Outdoor air: ${outdoorAir.fromVentilationCalc} of ${roomOfZone.size} room zones take the governing ventilation result (Voz) from the ventilation calculation, ${outdoorAir.totalCfm.toLocaleString("en-US")} cfm in all, written per zone as DesignSpecification:OutdoorAir. The design-day load calculation uses the same figure. thermal.compileEpJson's summary.designOutdoorAir lists each zone's flow and its source.` }] },
        { runs: [{ text: "A design-day run on ideal-loads systems (thermal.runEnergyPlus, hvacMode ideal_loads) returns coil loads with outdoor air: sensible, latent and outdoor-air flow read from EnergyPlus at the cooling peak, at 50 % indoor relative humidity (loadBasis coil_with_ventilation). A run that cannot report them returns the room's sensible load only (loadBasis zone): the latent load and total are unknown, never estimated, and the space's load record is not replaced. Run the energyplus-coil-loads example." }] },
        { runs: [{ text: "Verify systems, sizing and controls with a licensed professional before relying on the model." }] },
      ],
    },
  ];
}
