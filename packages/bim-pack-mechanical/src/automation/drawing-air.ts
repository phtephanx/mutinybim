// SPDX-License-Identifier: Apache-2.0
import type { Drawing, DrawingReview } from "./drawing-paper";
import { drawControllers, drawPoint } from "./drawing-points";
import { drawControlStrip } from "./drawing-strip";
import { drawPointTags } from "./drawing-tags";
import { drawAirflowWords, drawUnitPicture } from "./drawing-unit";

const FRAME_RIGHT = 496;

function cfm(value: number | null) {
  return value === null || value < -0.01 ? "MISSING" : Math.max(0, Math.round(value)).toLocaleString("en-US");
}

function fan(p: Drawing, x: number, y: number) {
  p.circle(x, y, 13, "heavy");
  p.circle(x, y, 2.5, "medium");
  for (let blade = 0; blade < 5; blade++) {
    const polar = (radius: number, offset: number): [number, number] => {
      const a = 2 * Math.PI * blade / 5 + offset;
      return [x + radius * Math.cos(a), y + radius * Math.sin(a)];
    };
    p.poly([polar(2.5, 0), polar(9, 0.1), polar(11, 0.42), polar(9, 0.72), polar(2.5, 0.38)], "thin");
  }
}

function station(p: Drawing, x: number, y: number, left: boolean) {
  const d = left ? -5 : 5;
  p.box(x - 6, y - 16, 12, 32, "medium");
  for (let j = -12; j <= 12; j += 6) p.arrow(x - d, y + j, x + d, y + j);
}

function stream(p: Drawing, x: number, y: number, tag: string, flow: number | null) {
  p.text(x, y - 4, tag, 4.8, "center", 34, true);
  p.text(x, y + 6, cfm(flow), 4.6, "center", 34);
}

/** The unit from its own sections and links (`drawUnitPicture`), then the point tags at their sections. */
function unit(p: Drawing, r: DrawingReview) {
  p.heading(0, 34, 500, "01   " + r.mark + "   /   UNIT AIR PATH", "MINIMUM OA   /   CFM");
  const picture = drawUnitPicture(p, { def: r.def, unit: r.unit, values: r.values, returnCfm: r.airflow.returnCfm, outlets: { cfm: r.airflow.connectedCfm, count: r.airflow.outlets.length } });
  if (!picture) return;
  const { left, over } = drawPointTags(p, picture, r.controls?.unit ?? []);
  drawAirflowWords(p, picture.words, over);
  if (left.length) p.text(FRAME_RIGHT, 271, "ALSO ON THE UNIT: " + left.join(", "), 3.9, "right", 380, true);
}

/** The unit's room points and its exhaust fan. A place with no point in the model says so instead of proposing one. */
function zoneAndExhaust(p: Drawing, r: DrawingReview) {
  const room = r.controls?.room ?? [];
  const devices = [...new Set(room.map(q => r.nameOf(q.hostId)))];
  const sensor = r.sensors.find(s => s.mark === devices[0]);
  p.heading(520, 34, 250, "02   ZONE AND EXHAUST", r.pages[1]);
  p.box(524, 50, 242, 80, "thin", true);
  p.text(533, 61, sensor?.space ? sensor.space.toUpperCase() : "CONTROL SPACE NOT SET", 4.5, "left", 155, true);
  p.text(757, 61, devices.join(", ") || "NO SENSOR", 4.5, "right", 63, true);
  room.slice(0, 4).forEach((q, i) => drawPoint(p, 555 + i * 60, 81, q, q.name.toUpperCase(), { room: 57 }));
  if (!room.length) p.text(645, 92, "NO ROOM SENSOR HAS A CONTROL POINT", 4.2, "center", 230, true);
  p.text(526, 141, r.spaces.length + (r.spaces.length === 1 ? " served space." : " served spaces.") + (room.length > 4 ? " Also " + room.slice(4).map(q => q.tag).join(", ") + "." : ""), 3.9, "left", 238);
  p.line(520, 153, 770, 153, "thin");
  const [exhaust, ...more] = r.controls?.exhaust ?? [];
  const mark = exhaust?.mark ?? (r.integration.exhaustId ? r.integration.exhaustMark : "");
  if (!mark) {
    p.text(525, 167, "NO EXHAUST FAN IS CONTROLLED WITH THIS UNIT", 4.5, "left", 240, true);
    return;
  }
  const at = (key: string) => exhaust?.points.find(q => q.purpose.endsWith("." + key));
  const flow = at("airflow"), start = at("start"), proof = at("proof");
  p.text(525, 167, mark + "   /   EXHAUST", 4.5, "left", 144, true);
  p.text(765, 167, more.length ? "ALSO " + more.map(f => f.mark).join(", ") : "SEPARATE AIR PATH", 4, "right", 90, true);
  p.poly([[523, 201], [539, 185], [766, 185], [750, 201], [766, 217], [539, 217], [523, 201]], "heavy");
  stream(p, 560, 201, "EA", exhaust ? exhaust.cfm : r.integration.exhaustCfm);
  if (flow) {
    station(p, 597, 201, true);
    p.line(597, 217, 597, 227, "thin");
    drawPoint(p, 597, 232, flow, "MEASURED EA");
  }
  p.arrow(631, 201, 611, 201);
  fan(p, 652, 201);
  p.arrow(698, 201, 679, 201);
  p.text(725, 197, "FROM", 4.2, "center", 35, true);
  p.text(725, 206, "SPACES", 4.2, "center", 35, true);
  if (start) {
    p.line(652, 214, 652, 227, "thin");
    drawPoint(p, 652, 232, start, "START / STOP");
  }
  if (proof) {
    p.circle(687, 208, 1.6, "medium");
    p.poly([[687, 209.6], [687, 222], [711, 222], [711, 227]], "thin");
    drawPoint(p, 711, 232, proof, "PROOF");
  }
  const rest = exhaust?.points.filter(q => q !== flow && q !== start && q !== proof) ?? [];
  if (rest.length) p.text(765, 245, "ALSO " + rest.map(q => q.tag).join(", "), 3.7, "right", 34, true);
  if (!exhaust?.points.length) p.text(645, 238, "NO CONTROL POINT ON THIS FAN", 4.2, "center", 230, true);
}

function legend(p: Drawing, r: DrawingReview) {
  p.line(0, 446, 770, 446, "heavy");
  p.text(0, 456, "POINTS AND TERMINALS", 4.2, "left", 90, true);
  p.text(94, 456, "Dashed tag: proposed", 3.9, "left", 95);
  for (const [x, y, code, label] of [[9, 471, "AI", "Analog input"], [96, 471, "AO", "Analog output"],
    [9, 491, "BI", "Binary input"], [96, 491, "BO", "Binary output"]] as const) {
    p.circle(x, y, 7, "medium");
    p.text(x, y, code, 3.8, "center", 12, true);
    p.text(x + 12, y, label, 4, "left", 70);
  }
  p.text(194, 456, "CONNECTIONS", 4.2, "left", 190, true);
  p.arrow(194, 470, 218, 470);
  p.text(226, 470, "Airflow or logic direction", 4);
  p.line(194, 482, 218, 482, "medium", true);
  p.text(226, 482, "Signal or proposed interface", 4);
  p.line(194, 494, 216.4, 494, "thin");
  p.circle(218, 494, 1.6, "medium");
  p.text(226, 494, "Probe or tap", 4);
  p.text(395, 456, "AIR LEGEND", 4.2, "left", 180, true);
  const terms = ["OA   Outdoor air", "RA   Return air", "SA   Supply air", "EA   Exhaust air", "DX   Direct expansion", "M    Damper motor", ...reheatAndHeat(r)];
  terms.forEach((term, i) => p.text(i % 2 ? 484 : 395, 468 + Math.floor(i / 2) * 9.5, term, 4, "left", 86));
  p.text(579, 456, "RELATED SHEETS", 4.2, "left", 191, true);
  ["Sequence of operation", "Alarms and commissioning", "BACnet points and trends", "Numbered state points"].forEach((title, i) => {
    p.text(579, 468 + i * 9.5, r.pages[i + 1] ?? "", 4, "left", 52, true);
    p.text(636, 468 + i * 9.5, title, 4, "left", 134);
  });
}

/** The coils this unit has whose short names need saying. */
function reheatAndHeat(r: DrawingReview): string[] {
  const terms: string[] = [];
  if (r.unit.reheat?.medium === "hot_gas") terms.push("HGR   Hot gas reheat");
  if (r.unit.heat?.medium === "electric") terms.push("EH    Electric heat");
  return terms;
}

/** One unit, its zone and its controls, drawn at paper scale in millimetres. */
export function drawAir(p: Drawing, r: DrawingReview): void {
  p.line(510, 30, 510, 276, "thin");
  unit(p, r);
  zoneAndExhaust(p, r);
  p.line(0, 276, 770, 276, "heavy");
  // Each panel is drawn from the model's records, or left out.
  const strip = drawControlStrip(p, r.program, r.pages[1]);
  const controllers = r.controls ? drawControllers(p, r.controls, r.nameOf, r.pages[3]) : false;
  if (strip || controllers) p.line(485, 282, 485, 441, "thin");
  legend(p, r);
}
