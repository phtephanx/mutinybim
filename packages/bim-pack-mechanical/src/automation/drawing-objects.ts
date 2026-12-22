// SPDX-License-Identifier: Apache-2.0
import type { Drawing, DrawingReview } from "./drawing-paper";

const TOP = 47;
const NOTES_BELOW = 74;
const BOTTOM = 500;
/** 2.6 mm letters: no smaller on a full-size sheet. */
const SMALLEST = { pitch: 7, size: 2.7 } as const;

/** BA-104: the unit's control points as its BACnet list, with the marks and terminals BA-101 shows. */
export function drawObjects(p: Drawing, r: DrawingReview) {
  const { points, deviceId } = r.bacnet;
  const device = [r.controllerMark || "NO CONTROLLER", r.network || "NO NETWORK", "DEVICE " + (deviceId ?? "OPEN")].join("   /   ");
  p.heading(0, 35, 770, "01    CONTROL POINTS   /   " + device, r.pages[0]);
  const room = (notes: boolean) => BOTTOM - TOP - (notes ? NOTES_BELOW : 0);
  const fits = (notes: boolean) => Math.floor(room(notes) / SMALLEST.pitch) - 1;
  const notes = points.length <= fits(true);
  const shown = points.length <= fits(notes) ? points : points.slice(0, fits(notes) - 1);
  const pitch = Math.min(11.6, room(notes) / (shown.length + 1));
  const size = Math.max(SMALLEST.size, Math.min(3.55, pitch * 0.36));
  const more = points.length - shown.length;
  p.table(0, TOP, [39, 132, 108, 62, 40, 40, 104, 92, 46, 52, 55], ["Tag", "Function", "Device", "Object type", "Instance", "Terminal", "Units / states", "Setpoint / alarm", "Access", "Trend", "Furnished"], [
    ...shown.map(q => [
      q.tag, q.name, q.device, q.objectType, q.instance === null ? q.object || "OPEN" : String(q.instance), q.wired ? q.channel || "OPEN" : "-", q.unit || "-",
      q.setpoint || (q.alarm ? "Alarm: " + q.alarm : "-"), q.access, q.trend || "-", q.furnished || "-",
    ]),
    ...(more > 0 ? [["", "And " + more + " more: see the points list"]] : []),
  ], pitch, size);
  if (!notes) return;
  const written = points.filter(q => q.access === "Read/write").map(q => q.tag);
  const open = points.filter(q => !q.mapped).length;
  const texts = [
    ["02    ACCESS AND ADDRESSING", "Object name = equipment mark, hyphen, tag. Read Present_Value. " + (written.length ? "The building system writes only to the " + written.length + " Read/write objects. Release each to local control on handoff." : "The building system writes to none of them.")],
    ["03    TERMINALS", (open ? open + " of " + points.length + " points have no terminal, instance or device yet. " : "Every point has its terminal and instance. ") + "Verify the approved factory interface and one command route per output. Prove the fan at the input, not from its command."],
    ["04    TRENDS AND TURNOVER", "Log time, value, units and quality. Confirm clock alignment, storage and alarm delivery. Export the BACnet list and the witnessed field record with the approved revision."],
  ] as const;
  texts.forEach(([title, text], i) => {
    p.heading(i * 260, BOTTOM - NOTES_BELOW + 14, 250, title);
    p.paragraph(i * 260, BOTTOM - NOTES_BELOW + 30, 247, text, 3.5, 6.4);
  });
}
