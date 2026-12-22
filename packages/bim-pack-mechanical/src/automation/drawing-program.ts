// SPDX-License-Identifier: Apache-2.0
import { Drawing } from "./drawing-paper";
import { simulateRtu } from "./sequence";
import { refsOf } from "../sequence/checks";
import type { SequenceProgram } from "../sequence/program";
import { NOT_SIMULATED } from "../sequence/simulate";
import { SEQUENCE_GROUPS } from "../sequence/steps";
import { fillLiveText, MISSING } from "../sequence/text";

/** What BA-102 and BA-103 print: one unit's program and the numbers of the sheets in its set. */
export interface SequenceSheet {
  readonly program: SequenceProgram | null;
  readonly pages: readonly string[];
}
const cfm = (n: number | null): string => (n === null ? MISSING : Math.round(n).toLocaleString("en-US"));
const NO_PROGRAM = "This unit's type has no sections, so its sequence can't be read from the model.";

/** The modes this unit can be in, with its own setpoints. */
function modeBoxes({ facts }: SequenceProgram, fill: (t: string) => string): [string, string][] {
  const { heat, cooling } = facts;
  const limits = (h: string, c: string) => fill([heat && `{${h}.setpoint}`, cooling && `{${c}.setpoint}`].filter(Boolean).join(" / "));
  return [
    ["OFF", "No call or occupancy"],
    ...(heat || cooling ? [["SETBACK", limits("uhsp", "ucsp")] as [string, string]] : []),
    ...(heat ? [["WARM-UP", "Heating before occupancy"] as [string, string]] : []),
    ...(cooling ? [["COOL-DOWN", "Cooling before occupancy"] as [string, string]] : []),
    ["OCCUPIED", heat || cooling ? limits("hsp", "csp") : "On schedule"],
    ["OVERRIDE", fill("{ovr.setpoint}")],
    ["LOCKOUT", "Protection first"],
  ];
}

const COLUMN = 249;
const STEPS_TOP = 111;
/** The three columns of steps end here; the balance starts under them. */
const STEPS_BOTTOM = 366;

export function drawModes(p: Drawing, { program, pages }: SequenceSheet) {
  if (!program) return void p.paragraph(0, 48, 770, NO_PROGRAM, 4.35, 8.1);
  const { steps, balance } = program;
  const refs = refsOf(program.unitId, program.names);
  const { elements } = program;
  const fill = (template: string) => fillLiveText({ elements }, { template, refs }).text;
  p.heading(0, 35, 770, "01    OPERATING MODES   /   SCHEDULE AND REQUEST PRIORITY", pages[0]);
  const modes = modeBoxes(program, fill);
  const pitch = 770 / modes.length;
  modes.forEach(([label, detail], i) => {
    const w = pitch - 6;
    const x = i * (pitch + 6 / (modes.length - 1));
    p.box(x, 49, w, 28, label === "LOCKOUT" ? "heavy" : "medium");
    p.text(x + w / 2, 58, `${String(i + 1).padStart(2, "0")}   ${label}`, 4.2, "center", w - 6, true);
    p.text(x + w / 2, 69, detail, 3.8, "center", w - 6);
  });

  const numbered = steps.map((s, i) => ({ s, n: String(i + 1).padStart(2, "0") }));
  const columns = SEQUENCE_GROUPS.map((group) => numbered.filter(({ s }) => (SEQUENCE_GROUPS as readonly string[]).includes(s.step.group) ? s.step.group === group : group === SEQUENCE_GROUPS[0]));
  /** Height of a column of steps at a text size. */
  const height = (column: (typeof columns)[number], size: number): number => {
    const scratch = new Drawing("measure");
    return column.reduce((y, { s }) => scratch.paragraph(0, y + size * 2.5, COLUMN, s.text, size, size * 1.8) + size * 0.7, 0);
  };
  // One text size for the whole sheet: the largest at which every column fits.
  let size = 4.35;
  while (size > 2.9 && columns.some((c) => height(c, size) > STEPS_BOTTOM - STEPS_TOP)) size -= 0.15;
  // What room is left goes between the steps, up to most of a line.
  const spare = Math.min(size * 1.3, ...columns.filter((c) => c.length > 1).map((c) => (STEPS_BOTTOM - STEPS_TOP - height(c, size)) / (c.length - 1)));
  columns.forEach((column, i) => {
    const x = i * 260;
    p.heading(x, 94, 250, `${String(i + 2).padStart(2, "0")}    ${SEQUENCE_GROUPS[i]?.toUpperCase() ?? ""}`);
    if (steps.length === 0) {
      if (i === 0) p.paragraph(x, STEPS_TOP, COLUMN, "NO SEQUENCE STEPS. Add them with sequence.addStarter, or write each with sequence.addStep.", 4.35, 8.1);
      return;
    }
    let y = STEPS_TOP;
    for (const [k, { s, n }] of column.entries()) {
      const next = height([{ s, n }], size);
      if (y + next > STEPS_BOTTOM + 1) {
        // Never cut a step short without saying so.
        const left = column.slice(k).map((c) => c.n);
        p.text(x, y, `STEPS ${left.join(", ")} DO NOT FIT. SEE THE SEQUENCE SCHEDULE.`, 3.6, "left", COLUMN, true);
        break;
      }
      p.text(x, y, `${n}   ${s.step.title.toUpperCase()}`, size * 1.1, "left", COLUMN, true);
      p.paragraph(x, y + size * 2.5, COLUMN, s.text, size, size * 1.8);
      y += next + Math.max(0, spare);
    }
  });

  p.heading(0, 373, 495, `05    DESIGN AIR BALANCE   /   CFM${(balance?.units.length ?? 0) > 1 ? `   /   ${balance?.units.join(" + ") ?? ""}` : ""}`, pages[3]);
  const rows = balance?.rows ?? [];
  const rowPitch = Math.min(15, 78 / (rows.length + 1));
  const bottom = p.table(0, 386, [150, 65, 70, 65, 65, 80], ["Operating case", "Supply", "Outdoor", "Exhaust", "Relief", "Recirculated"],
    rows.map((r) => [r.case, cfm(r.supply), cfm(r.outdoor), cfm(r.exhaust), r.short > 0 ? `SHORT ${cfm(r.short)}` : cfm(r.relief), cfm(r.recirculated)]), rowPitch, Math.min(3.9, rowPitch * 0.3));
  const fans = (balance?.fans ?? []).map((f) => `${f.mark} ${cfm(f.cfm)} CFM`).join(", ");
  p.paragraph(0, bottom + 8, 490, [
    ...(balance?.notes ?? []),
    fans ? `Exhaust: ${fans}.` : "No exhaust fan is tied to this unit.",
    "Relief is outdoor air less exhaust. Transfer air and leakage are not included. Check building pressure in every case.",
  ].join(" "), 3.5, 6.2);
  p.heading(516, 373, 254, "06    UNIT INTERFACE", pages[2]);
  p.paragraph(516, 393, 251, "The controller requests operation. The unit's own controls keep the last word on motors, compressor staging, run times and safeties. A fan may run under local protection after a request ends.", 3.8, 6.8);
  const open = steps.reduce((n, s) => n + s.problems.length, 0);
  p.paragraph(516, 448, 251, `Setpoints, times, airflows and tags are read from the model.${open > 0 ? ` ${open} ${open === 1 ? "is" : "are"} missing or point at something that is gone; each prints ${MISSING} or is listed in the Checklist.` : ""} Check them against the submitted unit before release.`, 3.8, 6.8);
}

/** A timing diagram of the offline test, for a unit the simulation covers. The stepped rows are held values, including bad quality. */
function fanTest(p: Drawing, program: SequenceProgram) {
  const { coverage } = program;
  if (!coverage.covered) {
    p.box(501, 350, 269, 118, "medium", true);
    p.text(635, 364, NOT_SIMULATED, 6, "center", 250, true);
    const shown = coverage.reasons.slice(0, 6);
    const more = coverage.reasons.length - shown.length;
    p.paragraph(509, 379, 253, `The offline simulation doesn't cover ${program.mark}: ${shown.join("; ")}${more > 0 ? `; and ${more} more` : ""}. No result is claimed for this unit.`, 3.6, 6.4);
    return;
  }
  const { steps, samples, events } = simulateRtu("fan-failure");
  const last = steps.at(-1)?.atSec;
  if (last === undefined) throw new Error("The rooftop fan proof test returned no readings.");
  const sx = (t: number) => 540 + 215*t/(last+3);
  const proof = samples.filter(s => s.tag === "SF-STS");
  const alarm = events.filter(e => e.id === "FAN-START");
  const changes = (tag: string) => steps.map(s => ({ t: s.atSec, high: s.outputs[tag] === true }));
  // The simulation has its own signal names; the sheet prints the unit's tags, as its alarm table does.
  const tag = (name: string) => program.names[name]?.point.tag ?? MISSING;
  const signals = [
    { label: tag("sf"), data: changes("SF-CMD") },
    { label: tag("sfp"), data: proof.map(s => ({t: s.atSec, high: s.value === null ? null : s.value === true})) },
    { label: `${tag("sfp")} ALARM`, data: [{ t: 0, high: false }, ...alarm.map(e => ({ t: e.atSec, high: e.state === "active" }))] },
    { label: tag("cool"), data: changes("DX1-CMD") },
  ];
  const times = new Set([0, ...proof.map(s => s.atSec), ...alarm.map(e => e.atSec),
    ...steps.filter(s => s.outputs["DX1-CMD"]).map(s => s.atSec).slice(0,1)]);
  [...times].sort((a,b) => a-b).forEach((t,i) => {
    p.line(sx(t),350,sx(t),432,"thin",true);
    p.text(sx(t),i%2 ? 448 : 440,t+" s",3.1,"center",26,true);
  });
  signals.forEach(({ label, data },i) => {
    const y = 363 + i*22;
    p.text(501,y-5,label,3.3,"left",37,true);
    let prior: number | undefined;
    data.forEach(({t,high},j) => {
      const level = high === null ? y-5 : high ? y-10 : y;
      if (prior !== undefined && prior !== level) p.line(sx(t),prior,sx(t),level,"medium");
      p.line(sx(t),level,sx(data[j+1]?.t ?? last+3),level,"heavy", high === null);
      prior = level;
    });
  });
  p.paragraph(501,462,265,"The alarm waits its delay. Cooling runs only with proof and drops at once when proof is lost. Dashed midline: no feedback.",3.45,6.1);
}

export function drawTests(p: Drawing, { program, pages }: SequenceSheet) {
  if (!program) return void p.paragraph(0, 48, 770, NO_PROGRAM, 4.35, 8.1);
  const { alarms, tests } = program;
  p.heading(0, 35, 485, "01    ALARMS   /   TRIGGER AND RESPONSE", pages[1]);
  const alarmPitch = Math.min(12.5, 280 / (alarms.length + 1));
  if (alarms.length === 0) p.paragraph(0, 48, 480, "NO ALARMS. No control point of this unit has an alarm.", 4.35, 8.1);
  else p.table(0, 48, [48, 44, 181, 212], ["Point", "Priority", "Trigger", "Response"], alarms.map((a) => [a.tag, a.priority, a.trigger, a.response]), alarmPitch, Math.min(3.25, alarmPitch * 0.3));
  p.heading(501, 35, 269, "02    FUNCTIONAL TESTS", pages[3]);
  const functional = tests.filter((t) => t.category === "Functional");
  const testPitch = Math.min(14.45, 280 / (functional.length + 1));
  p.table(501, 48, [24, 128, 67, 50], ["No.", "Test", "Offline", "Field"], functional.map((t, i) => [`T${String(i + 1).padStart(2, "0")}`, t.title, t.simulated ? `SIMULATED ${t.simulated.toUpperCase()}` : NOT_SIMULATED, t.status.toUpperCase()]), testPitch, Math.min(3.45, testPitch * 0.3));

  p.heading(0, 337, 485, "03    FIELD TEST REGISTER   /   WITNESSED RESULTS");
  p.table(0, 350, [140, 69, 69, 69, 69, 69], ["Stage", "Tests", "Pending", "Pass", "Fail", "Retest"],
    (["Readiness", "Point check", "Functional", "Turnover"] as const).map((stage) => {
      const checks = tests.filter((t) => t.category === stage);
      return [stage, String(checks.length), ...(["pending", "pass", "fail", "retest"] as const).map((status) => String(checks.filter((t) => t.status === status).length))];
    }), 14, 3.7);
  p.paragraph(0, 435, 480, "A field result needs a witness, a date and what was observed. A simulated result is never a field result. A design change marks the tests that depend on it RETEST.", 3.8, 6.6);
  p.paragraph(0, 472, 480, "Safety lockouts stay until the cause is restored, acknowledged and reset. Record leftover overrides, backups and operator training at turnover.", 3.8, 6.6);
  p.heading(501, 337, 269, "04    LOST FAN PROOF   /   OFFLINE TRACE");
  fanTest(p, program);
}
