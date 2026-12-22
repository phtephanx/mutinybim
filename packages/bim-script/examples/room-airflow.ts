// SPDX-License-Identifier: Apache-2.0
/**
 * Compare room airflows at two assumed supply temperatures.
 *
 * Each room's airflow follows its own sensible load or heat loss, with
 * ventilation as a floor. The ventilation allowance in coolingSensibleBtuh
 * assumes untreated outdoor air. It is excluded from roomCoolingSensibleBtuh.
 * The two values can peak at different times. Neither proves which coil
 * conditions the outdoor air.
 *
 * The ventilation trial treats each room requiring outdoor air as a zone.
 * M-301 uses the model's actual zone groups. Verify the intake path, fan
 * and equipment data before selection. A simultaneous room peak alone
 * cannot establish a unit load.
 *
 * This example reads the rooms of M-301 on Showcase and makes no edits.
 * Run it: `npm run example -- room-airflow --showcase`.
 */
import { defineScript, mechanical, type DesignDayLoadsResult } from "@permitzip/bim-script";

export default defineScript({
  kind: "route",
  notes: { publicNote: "Compared two supply temperatures and estimated intake assuming one zone per ventilated room. Check the modeled zones and outdoor air path before selection." },
  reads: { all: true, calc: ["mech.thermal_design_day_loads", "mech.ventilation_multi_zone"] },
  parameters: {
    room_f: { type: "number", label: "Room temperature in cooling, °F", default: 75 },
    supply_f: { type: "number", label: "Trial supply air temperature in cooling, °F", default: 60 },
  },
  run(ctx, { room_f, supply_f }) {
    ctx.label("Room airflow from room loads");
    // On Showcase, the seven rooms RTU-1 serves; elsewhere, every conditioned room.
    const served = ctx.model.ofKind("zone").filter((z) => z.servedBy === "rtu-1").flatMap((z) => z.spaceIds ?? []);
    const rooms = { indoorCoolingF: room_f, ...(served.length > 0 ? { spaceIds: served } : {}) };

    const assumed = mechanical.designDayLoads(ctx, rooms);
    if (!assumed.ok || assumed.spaces.length === 0) {
      ctx.report("No rooms with a load", { note: "Add rooms with walls, a floor and a ceiling or roof, then run this again.", issues: assumed.issues });
      return;
    }
    const selected = mechanical.designDayLoads(ctx, { ...rooms, supplyDeltaTF: room_f - supply_f });

    if (!selected.ok || selected.spaces.length !== assumed.spaces.length) {
      ctx.report("Trial airflow unavailable", { issues: selected.issues });
      return;
    }

    const systemOutdoorAir = (label: string, loads: DesignDayLoadsResult) => {
      const zones = loads.spaces
        .filter((s) => Number(s.oaCfm) > 0)
        .map((s) => ({ zoneId: String(s.spaceId), name: `${s.number} ${s.name}`, voz: Number(s.oaCfm), primaryAirflow: Number(s.supplyCfm) }));
      const system = mechanical.ventilationMultiZone(ctx, { systemLabel: label, zones });
      return { supplyCfm: Math.round(loads.supplyCfm), ev: system.ev, outdoorAirIntakeCfm: system.votCfm === null ? null : Math.round(system.votCfm), criticalRoom: system.criticalZoneName };
    };

    ctx.report(
      "Room airflow",
      assumed.spaces.map((s, i) => ({
        room: `${s.number} ${s.name}`,
        sensibleWithRawOutdoorAirBtuh: Math.round(Number(s.coolingSensibleBtuh)),
        roomSensibleBtuh: Math.round(Number(s.roomCoolingSensibleBtuh)),
        roomHeatLossBtuh: Math.round(Number(s.roomHeatingBtuh)),
        outdoorAirCfm: Math.round(Number(s.oaCfm)),
        setBy: s.airflowGovernedBy,
        cfmAssumed: Math.round(Number(s.supplyCfm)),
        cfmSelected: Math.round(Number(selected.spaces[i]?.supplyCfm)),
      })),
    );
    ctx.report("Ventilation trial with one zone per ventilated room", {
      assumed: { supplyAirF: room_f - assumed.supplyDeltaTF, ...systemOutdoorAir("Assumed supply air", assumed) },
      selected: { supplyAirF: supply_f, ...systemOutdoorAir("Trial supply air", selected) },
      note: "This trial can differ from the grouped zones on M-301. Equipment results use the first temperature.",
    });
    for (const unit of assumed.units) {
      ctx.report(`${unit.mark} at its own peak hour`, {
        when: `${unit.conditionId}, hour ${unit.hour}`,
        roomsBtuh: Math.round(unit.roomSensibleBtuh + unit.roomLatentBtuh),
        outdoorAirBtuh: Math.round(unit.outdoorAirSensibleBtuh + unit.outdoorAirLatentBtuh),
        fanHeatBtuh: Math.round(unit.fanHeatBtuh),
        grossLoadBtuh: Math.round(unit.totalBtuh),
        ratingBasis: unit.ratedFrom,
        fanAssumed: unit.fanAssumed,
        ratedBtuh: unit.ratedBtuh === null ? null : Math.round(unit.ratedBtuh),
        sumOfRoomPeaksBtuh: Math.round(unit.sumOfRoomPeaksBtuh),
        note: "Check actual coil capacity at design conditions. The rating may be net or nominal.",
      });
    }
    for (const unit of assumed.incompleteUnits) {
      ctx.report(`${unit.mark} equipment check incomplete`, {
        reason: unit.reason,
        roomPeak: unit.roomPeak,
        note: "The room peak excludes outdoor air and fan heat. Equipment capacity is unverified.",
      });
    }
  },
});
