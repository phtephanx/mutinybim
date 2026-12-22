// SPDX-License-Identifier: Apache-2.0
import type { Drawing } from "./drawing-paper";
import type { SequenceProgram } from "../sequence/program";
import { SAYS } from "../sequence/starter";
import { fillLiveText } from "../sequence/text";
import { UNIT_REF } from "../sequence/steps";

/**
 * BA-101's control flow strip: how the unit gets to its outdoor air, read from
 * its sequence steps and the points they name. A part is drawn only while the
 * step still says it (`SAYS`), so a unit with no airflow station shows a damper
 * position, and a step someone rewrote is left out instead of contradicted.
 *
 * It fills x 0 to 475 and y 288 to 441. Returns false, drawing nothing, when
 * the steps don't say how the fan is proven and the outdoor air is held.
 */
export function drawControlStrip(p: Drawing, program: SequenceProgram | null, ref = ""): boolean {
  if (!program) return false;
  const model = { elements: program.elements };
  /** The unit's step, if it still says every one of these. */
  const saying = (key: string, ...says: readonly string[]) => {
    const i = program.steps.findIndex((s) => s.step.starter === key);
    const found = program.steps[i];
    if (!found || !says.every((words) => found.step.text.includes(words))) return null;
    const refs = { ...found.step.refs, [UNIT_REF]: program.unitId };
    return { n: String(i + 1).padStart(2, "0"), says: (words: string) => found.step.text.includes(words), fill: (template: string) => fillLiveText(model, { template, refs }).text };
  };
  const fan = saying("supply_fan", SAYS.fan, SAYS.proof);
  const outdoor = saying("outdoor_air", SAYS.hold);
  if (!fan || !outdoor) return false;
  const schedule = saying("schedule", SAYS.occupied);
  const co2 = saying("co2_control", SAYS.co2);
  const free = saying("economizer", SAYS.freeCooling) ?? saying("economizer", SAYS.freeCoolingSet);
  const measured = outdoor.says(SAYS.trim);

  const blocks: readonly (readonly [string, string, string])[] = [
    ...(schedule ? [[schedule.fill("{occ.tag}"), "Occupied", schedule.n] as const] : []),
    [fan.fill("{sf.tag}"), "Request the fan", fan.n],
    [fan.fill("{sfp.tag}"), fan.fill("Proven for {proof.setpoint}"), fan.n],
    ...(measured ? [[outdoor.fill("{oaf.tag}"), "Measured outdoor air", outdoor.n] as const] : []),
    [outdoor.fill("{oad.tag}"), measured ? outdoor.fill("Trim to {unit.outdoor_air}") : outdoor.fill("Position for {unit.outdoor_air}"), outdoor.n],
  ];
  p.heading(0, 288, 475, "03   CONTROL FLOW   /   OUTDOOR AIR", ref);
  const gap = 19;
  const w = (471 - gap * (blocks.length - 1)) / blocks.length;
  const left = (i: number) => 2 + i * (w + gap);
  blocks.forEach(([tag, detail, n], i) => {
    p.box(left(i), 301, w, 30, "medium");
    p.text(left(i) + w / 2, 311, tag, 4.6, "center", w - 24, true);
    p.text(left(i) + w - 3, 306, n, 3.1, "right", 10);
    p.text(left(i) + w / 2, 322.5, detail, 4, "center", w - 5);
    if (i > 0) p.arrow(left(i) - gap, 316, left(i), 316);
  });
  const proof = schedule ? 2 : 1;
  const x = left(proof) + w / 2;
  p.arrow(x, 331, x, 342);
  p.text(x, 348.5, "Proof lost: heating and cooling stop at once.", 3.9, "center", 190);
  if (measured) {
    const [from, to] = [left(blocks.length - 1) + w / 2, left(blocks.length - 2) + w / 2];
    p.poly([[from, 331], [from, 339], [to, 339]], "medium", true);
    p.arrow(to, 339, to, 331, true);
  }

  const rows = [
    ...(free ? [["Free cooling", free.fill(`Cooling call, {oat.tag} at or below ${free.says(SAYS.freeCooling) ? "{unit.economizer_limit}" : "{ehi.setpoint}"}`), free.fill("Toward {unit.supply_air}"), free.n]] : []),
    ...(co2 ? [["CO2 control", co2.fill("{zco2.tag} at {co2sp.setpoint}"), co2.fill("{boost.setpoint}"), co2.n]] : []),
    ["Occupied", "Supply fan proven", outdoor.fill("{unit.outdoor_air}"), outdoor.n],
    ...(outdoor.says(SAYS.closed) ? [["Unoccupied", "Outside the schedule", "Damper closed", outdoor.n]] : []),
  ];
  const bottom = p.table(0, 359, [92, 220, 120, 43], ["OPERATING CASE", "WHEN", "OUTDOOR AIR", "STEP"], rows, 12, 4);
  const notes = [free && co2 && free.says(SAYS.freeCoolingFirst) ? SAYS.freeCoolingFirst : "", `Step numbers are on the sequence of operation${ref ? `, ${ref}` : ""}.`];
  p.text(1, bottom + 9, notes.filter(Boolean).join(" "), 3.9, "left", 473);
  return true;
}
