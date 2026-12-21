// SPDX-License-Identifier: Apache-2.0
import type { Command, ModelState } from "@permitzip/bim-kernel";
import { runServiceDemand, serviceDemandInput, type ServiceDemandReport } from "@permitzip/bim-pack-plumbing";

/**
 * P-113: the water and sewer demand a utility's service-availability letter
 * asks for, worked from a small multifamily unit mix with a pool, a
 * clubhouse, a fitness room and ground-floor retail (the script kit's
 * `plumbing.serviceDemand`, calc `plumbing.service_demand`).
 *
 * Each dwelling type's fixture units come from the project's typical-unit
 * load templates: the Showcase's UNIT-1BR (5.2 WSFU) and the two-bath
 * UNIT-2BR and UNIT-3BR saved here (8.4 WSFU). The amenities' come from their
 * fixtures and the starter connection types. Every rate on the sheet is a
 * cited default; the utility's own govern, and the table is marked
 * preliminary, for coordination only.
 */
export const UTILITY_DEMAND_SHEET = "sheet-p113-utility-demand";
export const UTILITY_DEMAND_TABLE = "sched-p113-utility-demand";
export const UTILITY_DEMAND_VIEWPORT = "vp-p113-utility-demand";

/** The unit mix and amenities the sheet is worked from. */
export const SHOWCASE_UTILITY_DEMAND_INPUT = serviceDemandInput.parse({
  unit_mix: { "1BR": 24, "2BR": 16, "3BR": 4 },
  amenities: [
    { kind: "pool", label: "Pool", persons: 40, fixtures: { HB: 1 } },
    { kind: "clubhouse", label: "Clubhouse", fixtures: { "WC-FT": 2, LAV: 2, SK1: 1 } },
    { kind: "fitness", label: "Fitness room", fixtures: { "WC-FT": 1, LAV: 1, DF: 1 } },
    { kind: "retail", label: "Retail", area_ft2: 2400, fixtures: { "WC-FT": 1, LAV: 1, MS: 1 } },
  ],
});

// A two-bath typical unit: the UNIT-1BR rows with a second water closet and lavatory.
const twoBathUnit = (key: string, name: string): Command => ({
  type: "save_catalog_entry",
  entry: {
    type: "load_template",
    key,
    name,
    description: "Reusable multifamily unit load profile (2 WC, 2 LAV, 1 KS): 8.4 WSFU total",
    items: [
      { count: 2, label: "Water closet", service: "cold_water", values: { wsfu_cold: 2.2, wsfu_total: 2.2 } },
      { count: 2, label: "Lavatory", service: "cold_water", values: { wsfu_cold: 0.7, wsfu_total: 1.0 } },
      { count: 2, label: "Lavatory hot", service: "hot_water", values: { wsfu_hot: 0.7 } },
      { count: 1, label: "Kitchen sink", service: "cold_water", values: { wsfu_cold: 1.5, wsfu_total: 2.0 } },
      { count: 1, label: "Kitchen sink hot", service: "hot_water", values: { wsfu_hot: 1.5 } },
    ],
  },
} as Command);

/** The two-bath unit templates the demand reads (UNIT-1BR is the Showcase's own). */
export function showcaseUtilityDemandTemplates(): readonly Command[] {
  return [twoBathUnit("UNIT-2BR", "2-Bedroom Typical Unit"), twoBathUnit("UNIT-3BR", "3-Bedroom Typical Unit")];
}

export function showcaseUtilityDemand(model: ModelState): ServiceDemandReport {
  const { detail, issues } = runServiceDemand(SHOWCASE_UTILITY_DEMAND_INPUT, model);
  if (!detail) throw new Error(`Showcase utility demand failed: ${issues.map((i) => i.message).join("; ")}`);
  return detail;
}

const WIDTHS: Readonly<Record<string, number>> = { item: 40, qty: 34, source: 36, wsfu: 24, sewer: 30, basis: 120 };

/** The sheet: the demand table, its notes and citations. */
export function showcaseUtilityDemandSheet(model: ModelState): readonly Command[] {
  const r = showcaseUtilityDemand(model);
  const columns = r.table.columns.map((c) => ({ ...c, widthMm: WIDTHS[c.key] ?? 30 }));
  return [
    { type: "create_sheet", sheetId: UTILITY_DEMAND_SHEET, number: "P-113", name: "UTILITY DEMAND SUMMARY", discipline: "plumbing", group: "Plumbing", sortOrder: 613 },
    {
      type: "create_view",
      viewId: UTILITY_DEMAND_TABLE,
      name: "Utility demand summary",
      viewType: "schedule",
      props: {
        discipline: "plumbing",
        scheduleV2: {
          name: "UTILITY DEMAND SUMMARY (PRELIMINARY, FOR COORDINATION)",
          source: { kind: "static", columns, rows: r.table.rows.map((row) => ({ ...row })) },
          columns: columns.map((c) => ({ id: c.key, kind: "field", path: c.key, heading: c.label, widthMm: c.widthMm })),
          filters: [],
          sort: [],
          groups: [],
          grandTotals: false,
          itemize: true,
          presentation: { kind: "list" },
          display: { textSizeMm: 2.3, emptyText: "—" },
          footerNotes: [...r.table.footerNotes],
        },
      },
    } as Command,
    { type: "place_viewport", viewportId: UTILITY_DEMAND_VIEWPORT, sheetId: UTILITY_DEMAND_SHEET, viewId: UTILITY_DEMAND_TABLE, center: { x: 300, y: 200 } },
  ];
}
