// SPDX-License-Identifier: Apache-2.0
import type { UnitController, UnitControls, UnitPoint } from "../controls/unit-controls";
import type { Drawing } from "./drawing-paper";

/**
 * A control point's tag, and the controllers, on the Building Automation sheets. A tag
 * is a control point in the model; a dashed one is only proposed by the unit's
 * sections. The circle holds the terminal its record gives, or the kind of
 * point ("BO") when no record gives one.
 */

export const isOutput = (p: UnitPoint): boolean => p.type === "BO" || p.type === "AO";
export const TAG = { width: 36, height: 10 } as const;
/** Radius of a terminal's circle. */
export const CIRCLE = 8;

/** One tag box centred on `x`, `y`, with its terminal below it, above it or to its right. The label wraps to `room`. */
export function drawPoint(p: Drawing, x: number, y: number, point: UnitPoint, label: string, { above = false, beside = false, room = 43 }: { above?: boolean; beside?: boolean; room?: number } = {}): void {
  const sign = above ? -1 : 1;
  p.box(x - TAG.width / 2, y - TAG.height / 2, TAG.width, TAG.height, "medium", point.id === null);
  p.text(x, y, point.tag, 4.1, "center", TAG.width - 2, true);
  const [cx, cy] = beside ? [x + TAG.width / 2 + 3 + CIRCLE, y] : [x, y + 18 * sign];
  if (beside) p.line(x + TAG.width / 2, y, cx - CIRCLE, y, "thin", true);
  else p.line(x, y + 5 * sign, x, y + 10 * sign, "thin", true);
  p.circle(cx, cy, CIRCLE, "medium");
  p.text(cx, cy, point.terminal || point.type, 3.6, "center", 2 * CIRCLE - 2, true);
  const lines = p.wrap(label, 3.7, room, true);
  // Read down the sheet, clear of the circle on the side away from the box.
  lines.forEach((line, i) => p.text(x, y + 31 * sign + 2.5 * sign + (above ? i - lines.length + 1 : i) * 6.5, line, 3.7, "center", room, true));
}

const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;
const AREA = { left: 494, right: 770, top: 288 } as const;

/**
 * Panel 04: the controllers this unit's points land on, what is wired to each
 * and the controller above them, in x 494 to 770, y 288 to 441. Returns false,
 * drawing nothing, when no point lands on a controller.
 */
export function drawControllers(p: Drawing, controls: UnitControls, nameOf: (id: string) => string, ref = ""): boolean {
  const listed = controls.controllers.slice(0, 3);
  if (listed.length === 0) return false;
  p.heading(AREA.left, AREA.top, AREA.right - AREA.left, "04   CONTROLLERS   /   WIRED POINTS", ref);
  const pitch = listed.length > 2 ? 40 : 52;
  listed.forEach((c, i) => controllerRow(p, c, 303 + i * pitch, nameOf));
  let y = 303 + listed.length * pitch + 2;
  const open = controls.controllers.reduce((n, c) => n + c.wired - c.terminals, 0);
  const notes = [
    ...(controls.controllers.length > listed.length ? [`Also ${controls.controllers.slice(3).map((c) => c.mark).join(", ")}.`] : []),
    ...(controls.loose.length > 0 ? [`NO CONTROLLER: ${controls.loose.join(", ")}.`] : []),
    ...(open > 0 ? [`${count(open, "wired point")} with no terminal assigned.`] : []),
  ];
  for (const note of notes) y = p.paragraph(AREA.left + 2, y, AREA.right - AREA.left - 2, note, 4, 7) + 1;
  return true;
}

function controllerRow(p: Drawing, c: UnitController, y: number, nameOf: (id: string) => string): void {
  const [x, w, h] = [AREA.left + 2, 80, 28];
  p.box(x, y, w, h, "heavy");
  p.text(x + w / 2, y + 9, c.mark, 4.6, "center", w - 5, true);
  p.text(x + w / 2, y + 20, c.onboard ? "In the unit" : c.typeName || "Controller", 3.9, "center", w - 5);
  p.text(x, y + h + 7, c.supervisor ? `Under ${nameOf(c.supervisor)}` : `${c.terminals} of ${c.wired} terminals assigned`, 3.7, "left", w + 20);
  // One place is kept for "and 2 more".
  const chips = c.devices.length > 3 ? c.devices.slice(0, 2) : c.devices;
  const [from, gap, cw] = [x + w + 18, 6, 52];
  const bus = x + w + 9;
  chips.forEach((d, i) => {
    const cx = from + i * (cw + gap);
    p.box(cx, y, cw, h, "medium");
    p.text(cx + cw / 2, y + 9, d.mark, 4.3, "center", cw - 4, true);
    const ways = [d.inputs ? `${d.inputs} in` : "", d.outputs ? `${d.outputs} out` : ""].filter(Boolean).join(", ");
    p.text(cx + cw / 2, y + 20, ways || count(d.values, "value"), 3.9, "center", cw - 4);
    if (i > 0) p.line(cx + cw / 2, y + h, cx + cw / 2, y + h + 4, "thin", true);
  });
  // The first device is wired straight across; the rest join a signal line under the row.
  p.line(x + w, y + h / 2, from, y + h / 2, "medium", true);
  if (chips.length > 1) {
    p.poly([[bus, y + h / 2], [bus, y + h + 4], [from + (chips.length - 1) * (cw + gap) + cw / 2, y + h + 4]], "thin", true);
  }
  if (chips.length < c.devices.length) p.text(from + chips.length * (cw + gap), y + h / 2, `and ${c.devices.length - chips.length} more`, 4, "left", 50);
}
