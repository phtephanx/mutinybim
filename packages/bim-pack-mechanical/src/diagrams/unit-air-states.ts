// SPDX-License-Identifier: Apache-2.0
import { partLabelOf, type BimElement, type ComposedPartSchematic, type OneLineItem, type PartInstance, type PartTypeDefinition, type UnitSystem, type Vec2 } from "@permitzip/bim-kernel";
import { unitStatePoints } from "@permitzip/bim-pack-thermal";
import { convert } from "@permitzip/bim-units";
import { selectionFromUnit } from "../calc/psychrometrics/unit-selection-plugin";
import type { SelectionState } from "../calc/psychrometrics/unit-selection";

/**
 * The air states of a unit on its schematic: numbered points on the cutaway
 * and a table under it. They come from the unit selection check, run on the
 * design load kept on the unit against the capacity tables on its type each
 * time the drawing is made, so the sheet can't show the numbers of an earlier load or table.
 */
export interface UnitAirStateRow {
  /** Number on the cutaway. Null for a point outside the unit. */
  readonly tag: string | null;
  readonly point: SelectionState["point"] | "mode";
  readonly cells: readonly string[];
}

export interface UnitAirStates {
  readonly title: string;
  readonly rows: readonly UnitAirStateRow[];
  readonly notes: readonly string[];
  readonly header: readonly string[];
  /** Airflow at the unit's openings, as printed. */
  readonly airflow: { readonly outdoor: string; readonly return: string; readonly supply: string } | null;
}

/** A diagram's units: the model's. Humidity ratio prints in grains per pound or grams per kilogram. */
const UNITS = {
  imperial: { header: ["Point", "CFM", "DB °F", "WB °F", "GR/LB", "RH"], flow: "CFM", airflow: (cfm: number) => cfm, outdoor: (f: number) => `${f.toFixed(0)} °F`, temperature: (f: number) => f.toFixed(1), moisture: (w: number) => (w * 7000).toFixed(1), power: (btuh: number) => `${whole(btuh)} Btu/h`, drift: (f: number) => `${f.toFixed(1)} °F` },
  metric: { header: ["Point", "L/S", "DB °C", "WB °C", "G/KG", "RH"], flow: "L/S", airflow: (cfm: number) => convert(cfm, "cfm", "L/s"), outdoor: (f: number) => `${toC(f).toFixed(1)} °C`, temperature: (f: number) => toC(f).toFixed(1), moisture: (w: number) => (w * 1000).toFixed(1), power: (btuh: number) => `${(convert(btuh, "Btu/h", "W") / 1000).toFixed(1)} kW`, drift: (f: number) => `${(f / 1.8).toFixed(1)} °C` },
} as const;
const toC = (f: number): number => convert(f, "degF", "degC");
const COLUMN_MM = [8, 66, 17, 17, 17, 17, 14] as const;
const ROW_MM = 5;
const TAG_R = 2.1;
const CHAR_MM = 2.0;
export const AIR_STATE_TABLE_MM = COLUMN_MM.reduce((a, b) => a + b, 0);

const r2 = (v: number): number => Math.round(v * 100) / 100;
const pt = (x: number, y: number): Vec2 => ({ x: r2(x), y: r2(y) });
const whole = (v: number): string => Math.round(v).toLocaleString("en-US");
const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** The states to print, or null when the unit keeps no design load. */
export function unitAirStates(elements: Readonly<Record<string, BimElement>>, part: PartInstance, def: PartTypeDefinition, units: UnitSystem = "imperial"): UnitAirStates | null {
  const u = UNITS[units];
  const cells = (label: string, s: SelectionState): string[] => [label, whole(u.airflow(s.airflowCfm)), u.temperature(s.dryBulbF), u.temperature(s.wetBulbF), u.moisture(s.humidityRatio), `${s.relativeHumidityPct.toFixed(0)}%`];
  const ran = selectionFromUnit(elements, { def, values: part.values, label: partLabelOf(elements, part) });
  if (!ran) return null;
  if ("refused" in ran) return { title: "AIR STATES: NOT KNOWN", header: u.header, rows: [], notes: [ran.refused], airflow: null };
  const { result } = ran;
  const at = (point: SelectionState["point"]): SelectionState | undefined => result.states.find((s) => s.point === point);
  const numberOf = statePointNumbers(def);
  const rows: UnitAirStateRow[] = result.states.map((s) => ({ tag: numberOf(s.point), point: s.point, cells: cells(s.label, s) }));
  const dry = result.dehumidification;
  for (const m of dry?.modes ?? []) if (m.leaving) rows.push({ tag: null, point: "mode", cells: cells(`Leaving, ${m.label}`, m.leaving) });

  // The check's own notes state heat in Btu/h.
  const inUnits = (text: string): string => text.replace(/([\d,]+) Btu\/h/g, (_, n: string) => u.power(Number(n.replaceAll(",", ""))));
  const notes: string[] = [`Selection: ${result.verdict.replace("_", " ").toUpperCase()}. Capacity from ${ran.source}.`];
  for (const c of result.checks) {
    if (c.status === "fail") notes.push(`${c.label} is short by ${u.power(-(c.marginBtuh ?? 0))}.`);
    else if (c.status === "not_verified") notes.push(`${c.label} is not verified: ${inUnits(c.note ?? "outside the published table").replace(/\.$/, "")}.`);
    else if (c.note) notes.push(inUnits(c.note));
  }
  if (dry?.called) {
    const runs = dry.modes.map((m) => `${m.label} ${m.runShare === null ? "not known" : `${(m.runShare * 100).toFixed(0)}%`}`).join(", ");
    // The shares and each mode's leaving air are at the humidity setpoint, or where the room settles when the unit can't hold it.
    const settled = result.balance.roomRelativeHumidityPct;
    notes.push(dry.holdsBoth
      ? `To hold ${dry.setpointPct.toFixed(0)}% RH, share of the hour: ${runs}.`
      : settled === null
        ? `The unit is not shown to hold ${dry.setpointPct.toFixed(0)}% RH, and where the room settles is not known.`
        : `The unit can't hold ${dry.setpointPct.toFixed(0)}% RH. With the thermostat first the room settles at ${settled.toFixed(0)}% RH, share of the hour: ${runs}.`);
    if (!dry.holdsBoth && dry.roomDrift) notes.push(`With humidity held first, the room drifts ${u.drift(dry.roomDrift.driftF)}.`);
  }
  notes.push("The outdoor air is taken to enter the return mix at the unit.");
  notes.push("Needs licensed review.");

  const outdoor = at("outdoor")?.airflowCfm;
  const ret = at("return")?.airflowCfm;
  const supply = at("supply")?.airflowCfm;
  const flow = (cfm: number): string => `${whole(u.airflow(cfm))} ${u.flow}`;
  return {
    title: `AIR STATES, ${u.outdoor(ran.outdoor.dryBulbF)} DB / ${u.outdoor(ran.outdoor.wetBulbF)} WB OUTDOORS`,
    header: u.header,
    rows,
    notes: notes.map(capital),
    airflow: outdoor !== undefined && ret !== undefined && supply !== undefined ? { outdoor: flow(outdoor), return: flow(ret), supply: flow(supply) } : null,
  };
}

/** The number each solved state has on every drawing of this unit (`unitStatePoints`). Null: outside the unit, or the same air as a point already numbered. */
export function statePointNumbers(def: PartTypeDefinition): (point: SelectionState["point"]) => string | null {
  const points = unitStatePoints(def);
  const roleOf = new Map((def.sections ?? []).map((s) => [s.id, s.role]));
  const coil = points.findIndex((p) => roleOf.get(p.sectionId) === "cooling_coil");
  const mixed = points.findIndex((p) => p.label === "Mixed air");
  const last = points.length - 1;
  const at: Record<SelectionState["point"], number> = {
    outdoor: points.findIndex((p) => roleOf.get(p.sectionId) === "intake"),
    room: -1,
    return: points.findIndex((p) => p.label === "Return air"),
    mixed,
    coil_entering: coil - 1 === mixed ? -1 : coil - 1,
    coil_leaving: coil,
    supply: last === coil ? -1 : last,
  };
  return (point) => points[at[point]]?.number.toString() ?? null;
}

const noteRows = (notes: readonly string[]): string[] => notes.flatMap((n) => wrap(n, Math.floor(AIR_STATE_TABLE_MM / 1.7)));

/** Height of the block printed under the unit, paper mm. */
export function airStateTableHeight(states: UnitAirStates): number {
  return r2(ROW_MM * (1 + (states.rows.length > 0 ? states.rows.length + 1 : 0) + noteRows(states.notes).length) + 2);
}

/** The table, hanging from `top` (its top left corner). */
export function airStateTableItems(states: UnitAirStates, top: Vec2, nodeId: string): OneLineItem[] {
  const items: OneLineItem[] = [];
  const text = (x: number, y: number, widthMm: number, value: string, bold = false): void => {
    if (value) items.push({ shape: "text", at: pt(x, y - 0.6), widthMm, lines: [{ text: value, ...(bold ? { bold } : {}) }], nodeId, align: "left" });
  };
  let y = top.y;
  text(top.x, y, AIR_STATE_TABLE_MM, states.title, true);
  y -= ROW_MM;
  if (states.rows.length > 0) {
    const from = y;
    const line = (a: Vec2, b: Vec2): void => void items.push({ shape: "line", points: [a, b], weight: "thin", nodeId });
    const columns = COLUMN_MM.map((width, i) => ({ left: top.x + COLUMN_MM.slice(0, i).reduce((a, b) => a + b, 0), width }));
    const printed = [{ tag: "", cells: states.header, head: true }, ...states.rows.map((r) => ({ tag: r.tag ?? "", cells: r.cells, head: false }))];
    for (const r of printed) {
      line(pt(top.x, y), pt(top.x + AIR_STATE_TABLE_MM, y));
      const cells = [r.tag, ...r.cells];
      columns.forEach((c, i) => text(c.left + 1.2, y, c.width - 1.4, cells[i] ?? "", r.head));
      y -= ROW_MM;
    }
    line(pt(top.x, y), pt(top.x + AIR_STATE_TABLE_MM, y));
    for (const x of [...columns.map((c) => c.left), top.x + AIR_STATE_TABLE_MM]) line(pt(x, from), pt(x, y));
  }
  for (const row of noteRows(states.notes)) {
    text(top.x, y, AIR_STATE_TABLE_MM, row);
    y -= ROW_MM;
  }
  return items;
}

/** Numbered points on the airstream, and the airflow at the openings no duct run labels. */
export function airStateMarkItems(states: UnitAirStates, composed: ComposedPartSchematic, nodeId: string, opts: { readonly labelReturn: boolean; readonly labelSupply: boolean }): OneLineItem[] {
  const items: OneLineItem[] = [];
  const box = (...roles: string[]) => composed.sectionBoxes.find((b) => roles.includes(b.role));
  const sorted = [...composed.sectionBoxes].sort((a, b) => a.center.x - b.center.x);
  const last = sorted.at(-1);
  const coil = box("cooling_coil", "evaporator");
  const mixing = box("mixing_box");
  const inlet = box("intake");
  const returnInlet = box("return");
  const next = (b: { readonly max: Vec2; readonly center: Vec2 }): number => sorted.find((o) => o.min.x >= b.max.x && Math.abs(o.center.y - b.center.y) < 0.5)?.min.x ?? composed.bounds.max.x;
  const before = (b: { readonly min: Vec2; readonly center: Vec2 }): number => [...sorted].reverse().find((o) => o.max.x <= b.min.x && Math.abs(o.center.y - b.center.y) < 0.5)?.max.x ?? composed.bounds.min.x;
  /** A numbered point on the airstream between two edges; under it, on a leader, where the gap is too narrow to hold it. */
  const mark = (tag: string, from: number, to: number, y: number): void => {
    const on = pt((from + to) / 2, y);
    const fits = to - from >= 2 * TAG_R + 1;
    const c = fits ? on : pt(on.x, Math.max(y - 11, composed.bounds.min.y + TAG_R + 0.5));
    if (!fits) items.push({ shape: "line", points: [on, pt(c.x, c.y + TAG_R)], weight: "thin", nodeId });
    items.push(
      { shape: "circle", center: c, radiusMm: TAG_R, weight: "thin", nodeId, fill: "mask" },
      { shape: "text", at: pt(c.x - 3, c.y + 1.45), widthMm: 6, lines: [{ text: tag, bold: true }], nodeId, align: "center" },
    );
  };
  const left = composed.bounds.min.x;
  for (const { tag, point } of states.rows) {
    if (tag === null) continue;
    if (point === "outdoor" && inlet) mark(tag, left, inlet.min.x, inlet.center.y);
    else if (point === "return" && returnInlet) mark(tag, left, returnInlet.min.x, returnInlet.center.y);
    else if (point === "mixed" && mixing) mark(tag, mixing.max.x, next(mixing), mixing.center.y);
    else if (point === "coil_entering" && coil) mark(tag, before(coil), coil.min.x, coil.center.y);
    else if (point === "coil_leaving" && coil) mark(tag, coil.max.x, next(coil), coil.center.y);
    else if (point === "supply" && last) mark(tag, last.max.x, composed.bounds.max.x, last.center.y);
  }
  const label = (x: number, y: number, value: string): void => void items.push({ shape: "text", at: pt(x, y), widthMm: value.length * CHAR_MM + 1, lines: [{ text: value }], nodeId, align: "left" });
  if (states.airflow) {
    if (inlet) {
      const y = inlet.center.y;
      const tip = pt(inlet.min.x, y);
      const value = `OA ${states.airflow.outdoor}`;
      items.unshift({ shape: "line", points: [pt(left - 3.2, y), tip], weight: "medium", nodeId });
      label(left - 4 - value.length * CHAR_MM, y + 1.4, value);
    }
    for (const p of composed.ports.values()) {
      const value = p.side === "left" && opts.labelReturn && returnInlet && Math.abs(p.point.y - returnInlet.center.y) < 0.5 ? `RA ${states.airflow.return}` : p.side === "right" && opts.labelSupply ? `SA ${states.airflow.supply}` : null;
      if (value) label(p.side === "left" ? p.point.x - 4 - value.length * CHAR_MM : p.point.x + 4.2, p.point.y - 1, value);
    }
  }
  return items;
}

function wrap(value: string, max: number): string[] {
  const out: string[] = [];
  let line = "";
  for (const word of value.split(" ")) {
    if (line && line.length + 1 + word.length > max) {
      out.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  return line ? [...out, line] : out;
}
