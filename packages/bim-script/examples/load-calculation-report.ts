// SPDX-License-Identifier: Apache-2.0
/**
 * A load calculation report of the building, on a sheet, with what to confirm.
 *
 * `mechanical.loadCalculationReport` works every conditioned room on the
 * site's design days and returns one report: each unit's coil load at its own
 * peak hour, every room, what makes up the load, whether the loads saved in
 * the model still agree, and `toConfirm`: every input that was assumed and
 * every room or unit that was left out. A unit's coil load needs a known
 * outdoor air path. Without one the unit is in `incompleteUnits` with the
 * reason and what its rooms need at one hour. Show `toConfirm` with the
 * numbers. The engineer of record confirms it.
 *
 * `mechanical.placeLoadReport` puts the same report on a sheet as live tables.
 * They follow the model until the sheet is issued. A list longer than 40 rows
 * goes on in the next page, so the script places as many as the report needs.
 *
 * The loads are a design-day reference calculation, not an EnergyPlus run.
 * Confirm them with EnergyPlus before the final equipment selection.
 * Showcase has this report on sheet M-310.
 * Run it: `npm run example -- load-calculation-report --showcase`.
 */
import { defineScript, documents, mechanical, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  notes: { publicNote: "Added a load calculation report sheet: unit peaks, room loads and the inputs to confirm." },
  reads: { all: true, calc: ["mech.load_calculation_report"] },
  parameters: {
    sheet_number: { type: "text", label: "Number of the new sheet", default: "M-390" },
  },
  run(ctx, { sheet_number }) {
    ctx.label("Load calculation report");
    const report = mechanical.loadCalculationReport(ctx);
    if (!report.ok || !report.building) {
      ctx.report("No report", { problem: report.problem });
      return;
    }

    ctx.report("Building", {
      rooms: report.building.roomCount,
      heatingBtuh: Math.round(report.building.heatingBtuh),
      roomPeaksAddedUpBtuh: report.building.roomOnly.coolingBtuh,
      peaksWithRawOutdoorAirBtuh: Math.round(report.building.sumOfRoomPeaksBtuh),
      note: "Reference totals include untreated outdoor air at each room’s peak. Use roomCoolingPeak and roomHeatingBtuh for room loads. Each unit has its own peak hour.",
    });
    ctx.report(
      "Units at their own peak hour",
      [
        ...report.units.map((u) => ({ unit: u.mark, hour: u.hour, coilLoadBtuh: Math.round(u.totalBtuh), note: "Check the capacity at these conditions in the product data." })),
        ...report.incompleteUnits.map((u) => ({ unit: u.mark, hour: u.roomPeak?.hour ?? null, roomsBtuh: u.roomPeak ? Math.round(u.roomPeak.totalBtuh) : null, note: u.reason })),
      ],
    );
    ctx.report("Saved loads", { status: report.savedLoads?.status, message: report.savedLoads?.message });
    ctx.report("Confirm before use", report.toConfirm.map((item) => ({ message: item.message, where: item.where.join(", ") })));

    const sheet = documents.sheet(ctx, { number: sheet_number, name: "Load Calculation Report" });
    mechanical.placeLoadReport(ctx, sheet, { section: "summary", at: { x: units.mm(45), y: units.mm(45) } });
    mechanical.placeLoadReport(ctx, sheet, { section: "rooms", at: { x: units.mm(422), y: units.mm(45) } });
    mechanical.placeLoadReport(ctx, sheet, { section: "assumptions", at: { x: units.mm(422), y: units.mm(230) } });

    // A large building's room list goes on, one sheet to a page.
    for (let page = 2; page <= report.pages.rooms; page++) {
      const next = documents.sheet(ctx, { number: `${sheet_number}.${page}`, name: `Load Calculation Report, Rooms ${page}` });
      mechanical.placeLoadReport(ctx, next, { section: "rooms", page, at: { x: units.mm(45), y: units.mm(45) } });
    }
  },
});
