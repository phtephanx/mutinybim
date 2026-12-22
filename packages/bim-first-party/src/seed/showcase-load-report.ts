// SPDX-License-Identifier: Apache-2.0
import type { Command, LoadReportSection } from "@permitzip/bim-kernel";

/**
 * M-310: the load calculation report of the whole building, in three live
 * tables: the summary with each unit at its own peak hour, every room, and
 * what to confirm. The same report `mechanical.loadCalculationReport` returns
 * and `mechanical.placeLoadReport` places. Units with no known outdoor air path
 * and rooms with no saved loads show how the report says what is missing.
 */
export const LOAD_REPORT_SHEET = "sheet-m310";

const TITLES: Record<LoadReportSection, string> = {
  summary: "LOAD CALCULATION REPORT: SUMMARY",
  rooms: "LOAD CALCULATION REPORT: ROOMS",
  assumptions: "LOAD CALCULATION REPORT: CONFIRM BEFORE USE",
};

const table = (section: LoadReportSection, at: { x: number; y: number }): Command => ({
  type: "add_field_block",
  itemId: `blk-m310-${section}`,
  sheetId: LOAD_REPORT_SHEET,
  at,
  block: { template: TITLES[section], title: TITLES[section], ...(section === "rooms" ? {} : { graphics: { maxWidthMm: 340 } }), table: { kind: "mech.load_report_table", scope: { kind: "model" }, section } },
});

export function showcaseLoadReportSheet(): readonly Command[] {
  return [
    { type: "create_sheet", sheetId: LOAD_REPORT_SHEET, number: "M-310", name: "LOAD CALCULATION REPORT", discipline: "mechanical", group: "Mechanical", sortOrder: 410 },
    table("summary", { x: 45, y: 45 }),
    table("rooms", { x: 422, y: 45 }),
    table("assumptions", { x: 422, y: 150 }),
  ];
}
