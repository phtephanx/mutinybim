// SPDX-License-Identifier: Apache-2.0
import type { ScheduleColumnDef, ScheduleDefinitionV2 } from "@permitzip/bim-kernel";
import { CONTROL_POINT_KIND, POINT } from "../controls/points";

type FieldColumn = Extract<ScheduleColumnDef, { readonly kind: "field" }>;
const field = (path: string, heading: string, extra: Partial<Omit<FieldColumn, "id" | "kind" | "path" | "heading">> = {}): FieldColumn => ({ id: path, kind: "field", path, heading, ...extra });

/**
 * The points list: one row per control point, live from the same records the
 * schematic tags. A point's own columns edit in the cell; the system, device,
 * controller and interlock columns are read from the model.
 */
export const CONTROL_POINTS_LIST: ScheduleDefinitionV2 = {
  name: "Control points list",
  source: { kind: "classes", classes: [CONTROL_POINT_KIND], includeSubclasses: true },
  columns: [
    field(POINT.tag, "MARK"),
    field(POINT.name, "POINT"),
    field("control.device", "DEVICE"),
    field(POINT.type, "TYPE"),
    field("control.wiring", "WIRING"),
    field("control.controller", "CONTROLLER"),
    field(POINT.terminal, "TERMINAL", { hideWhenEmpty: true }),
    field(POINT.network, "OBJECT", { hideWhenEmpty: true }),
    field(POINT.signal, "SIGNAL", { hideWhenEmpty: true }),
    field(POINT.units, "UNITS", { hideWhenEmpty: true }),
    field(POINT.setpoint, "SETPOINT", { hideWhenEmpty: true }),
    field(POINT.range, "RANGE", { hideWhenEmpty: true }),
    field(POINT.failPosition, "NORMAL / FAIL", { hideWhenEmpty: true }),
    field(POINT.alarm, "ALARM"),
    field(POINT.alarmLimits, "ALARM LIMITS", { hideWhenEmpty: true }),
    field("control.trend", "TREND"),
    field(POINT.graphic, "GRAPHIC"),
    field(POINT.furnished, "FURNISHED", { hideWhenEmpty: true }),
    field("control.interlock", "INTERLOCKED TO", { hideWhenEmpty: true, widthMm: 44 }),
    field(POINT.fieldCheck, "FIELD CHECK", { hideWhenEmpty: true, widthMm: 36 }),
    field(POINT.notes, "NOTES", { hideWhenEmpty: true, widthMm: 60 }),
  ],
  filters: [],
  sort: [
    { path: "control.device", direction: "asc" },
    { path: POINT.type, direction: "asc" },
    { path: POINT.tag, direction: "asc" },
  ],
  groups: [{ path: "control.system", header: true, footer: false, totals: false }],
  grandTotals: false,
  itemize: true,
  presentation: { kind: "list" },
  display: { textSizeMm: 2.4, emptyText: "NONE" },
};
