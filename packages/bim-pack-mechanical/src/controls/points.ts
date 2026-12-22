// SPDX-License-Identifier: Apache-2.0
import { z } from "zod";
import {
  asElementId, draftElements, finish, guard, orderedPartSections, recordsOfKinds, refuse, TrackedReader,
  type BimElement, type ElementId, type ElementKindItem, type ElementKindValue, type PackParameter, type PackParameterSet, type ParamValue,
} from "@permitzip/bim-kernel";
import type { PackClass, PackCommandDef } from "@permitzip/bim-pack/runtime";

/**
 * Control points as model records (`mechanical.control_point`): one input,
 * output or network value of a building's controls. A record names the element
 * it belongs to and, when it has one, the section of that element's type (a
 * supply fan, an outdoor air damper). It stores no controller and no system
 * name: both are read from the control links and the elements themselves
 * (`resolve.ts`), so the schematic, the points list and the checks follow a
 * rename, a relink or a deletion without a second copy to keep in step.
 *
 * Deleting a device names its points first: they go with it, or they stay and
 * the checks name them. Dropping them silently would hide that a sequence lost
 * an input.
 */

export const CONTROL_POINT_KIND = "mechanical.control_point";
export const CREATE_CONTROL_POINTS = "mechanical.create_control_points";

/** Hardware first (an analog or binary input or output), then network and software values. */
export const CONTROL_POINT_TYPES = ["AI", "AO", "BI", "BO", "AV", "BV", "MSV"] as const;
export type ControlPointType = (typeof CONTROL_POINT_TYPES)[number];
/** BACnet's own short name is stored; the older "MV" is taken when a point is made and stored as MSV. */
const TYPE_INPUTS = [...CONTROL_POINT_TYPES, "MV"] as const;
const storedType = (type: (typeof TYPE_INPUTS)[number]): ControlPointType => (type === "MV" ? "MSV" : type);
const HARDWARE_TYPES: ReadonlySet<string> = new Set(["AI", "AO", "BI", "BO"]);
export const isHardwarePoint = (type: string): boolean => HARDWARE_TYPES.has(type);

export const CONTROL_POINT_ACCESS = ["Read", "Read/write"] as const;
export const CONTROL_POINT_FURNISHED = ["Factory", "Field", "Not furnished"] as const;
export const CONTROL_POINT_LOGIC = ["any", "all"] as const;

/** "av 12", "AV-12" and "AV:12" name one object; so do MV:3 and MSV:3. Null: not a type and a number. */
export function networkObject(written: string): { readonly type: string; readonly instance: number } | null {
  const m = /^([A-Z]+)[:,.#-]*(\d+)$/.exec(written.toUpperCase().replace(/\s+/g, ""));
  return m?.[1] ? { type: m[1] === "MV" ? "MSV" : m[1], instance: Number(m[2]) } : null;
}

const key = (name: string): string => `mechanical.point_${name}`;

/** The record's own values, each a parameter Properties and a schedule cell edit. */
export const POINT = {
  name: key("name"),
  tag: key("tag"),
  type: key("type"),
  terminal: key("terminal"),
  network: key("network"),
  access: key("access"),
  signal: key("signal"),
  units: key("units"),
  setpoint: key("setpoint"),
  range: key("range"),
  alarm: key("alarm"),
  alarmLimits: key("alarm_limits"),
  trend: key("trend"),
  trendInterval: key("trend_interval"),
  trendChange: key("trend_change"),
  failPosition: key("fail_position"),
  graphic: key("graphic"),
  fieldCheck: key("field_check"),
  furnished: key("furnished"),
  group: key("group"),
  onSchematic: key("on_schematic"),
  notes: key("notes"),
  purpose: key("purpose"),
} as const;

/** What the record points at, by element id. Kept out of the parameters: nobody types an id into a schedule cell. */
export const POINT_REF = {
  host: key("host"),
  section: key("section"),
  link: key("link"),
  serves: key("serves"),
  interlock: key("interlock"),
  interlockLogic: key("interlock_logic"),
} as const;

const CLASSES = [CONTROL_POINT_KIND];
const GROUP = "Control point";
const text = (k: string, label: string, description?: string, maxLength = 120): PackParameter => ({ key: k, label, classes: CLASSES, valueType: "text", maxLength, group: GROUP, ...(description ? { description } : {}) });
const choice = (k: string, label: string, choices: readonly string[], description?: string): PackParameter => ({ key: k, label, classes: CLASSES, valueType: "choice", choices, group: GROUP, ...(description ? { description } : {}) });
const flag = (k: string, label: string, description: string): PackParameter => ({ key: k, label, classes: CLASSES, valueType: "boolean", group: GROUP, description });

export const CONTROL_POINT_PARAMETER_SET: PackParameterSet = {
  id: "mechanical.control_points",
  label: "Control points",
  parameters: [
    text(POINT.name, "Point name"),
    text(POINT.tag, "Point mark", "The short mark the schematic prints (SAT, OAD-C).", 12),
    choice(POINT.type, "Point type", CONTROL_POINT_TYPES, "AI, AO, BI and BO are wired to a controller; AV, BV and MSV are network or software values."),
    text(POINT.terminal, "Controller terminal", "The controller input or output it lands on. Wired points only.", 60),
    text(POINT.network, "Network object", "Its network object (AV:12).", 60),
    choice(POINT.access, "Network access", CONTROL_POINT_ACCESS),
    text(POINT.signal, "Signal", "0-10 V, 4-20 mA, dry contact, 24 VAC.", 60),
    text(POINT.units, "Units", undefined, 24),
    text(POINT.setpoint, "Setpoint or default"),
    text(POINT.range, "Range"),
    flag(POINT.alarm, "Alarm", "The point raises an alarm."),
    text(POINT.alarmLimits, "Alarm limits", "When it alarms (above 1,200 for 10 min)."),
    flag(POINT.trend, "Trend", "The point is trended. How often is its interval, its change, or both."),
    { key: POINT.trendInterval, label: "Trend interval", classes: CLASSES, valueType: "quantity", kind: "time", unit: "s", group: GROUP, description: "Seconds between samples (300 prints as 5 min)." },
    { key: POINT.trendChange, label: "Trend on change of", classes: CLASSES, valueType: "quantity", kind: "dimensionless", unit: "1", group: GROUP, description: "The change that takes a sample, in the point's own units. 0 is any change." },
    text(POINT.failPosition, "Normal or fail position", "What it is with no power or signal (closed, normally open, last position).", 60),
    flag(POINT.graphic, "On graphics", "The point is shown on the operator's graphics."),
    choice(POINT.furnished, "Furnished", CONTROL_POINT_FURNISHED, "Factory-furnished with the equipment, or field-installed."),
    text(POINT.group, "Points group", "A name to filter a points list by (core, commissioning).", 40),
    flag(POINT.onSchematic, "Tag on schematic", "Draw the point's tag on the HVAC system schematic."),
    text(POINT.fieldCheck, "Field check", "What to verify on site (compare with a reference meter).", 200),
    text(POINT.notes, "Notes", undefined, 400),
    text(POINT.purpose, "Purpose", "What the point is for, in a fixed code the sequence of operation finds it by (supply_fan.proof). It never changes with the name or mark.", 80),
  ],
};

export const CONTROL_POINT_CLASS: PackClass = {
  id: CONTROL_POINT_KIND,
  label: "Control points",
  discipline: "mechanical",
  recognize: { elementKinds: [CONTROL_POINT_KIND] },
  description: "One input, output or network value of the building controls, on the device or equipment section it belongs to",
};

export interface ControlPoint {
  readonly id: ElementId;
  readonly name: string;
  readonly tag: string;
  readonly type: string;
  readonly hostId: string;
  readonly sectionId?: string;
  /** The control link that carries it. Absent: the host's own controller, else the one control link that serves the host. */
  readonly linkId?: string;
  /** The element whose system it is listed under. Absent: worked out from the host. */
  readonly servesId?: string;
  readonly terminal: string;
  readonly network: string;
  readonly access: string;
  readonly signal: string;
  readonly units: string;
  readonly setpoint: string;
  readonly range: string;
  readonly alarm: boolean;
  readonly alarmLimits: string;
  readonly trend: boolean;
  /** Seconds between samples; null when it isn't sampled on time. */
  readonly trendInterval: number | null;
  /** The change that takes a sample, in the point's units: 0 is any change, null is not on change. */
  readonly trendChange: number | null;
  readonly failPosition: string;
  readonly graphic: boolean;
  readonly fieldCheck: string;
  readonly furnished: string;
  readonly group: string;
  readonly onSchematic: boolean;
  readonly notes: string;
  /** What it is for, whatever it is called ("supply_fan.proof"): the sequence of operation finds a unit's points by it. */
  readonly purpose: string;
  /** Points whose state starts, stops or releases this one. */
  readonly interlockIds: readonly string[];
  readonly interlockLogic: "any" | "all";
}

type Elements = Readonly<Record<string, BimElement>>;
type Values = Readonly<Record<string, unknown>>;

const valuesOf = (el: object): Values => {
  const v: unknown = "values" in el ? el.values : undefined;
  return typeof v === "object" && v !== null ? (v as Values) : {};
};

/** One stored point, or null when it names no host, name or type. Codes this release doesn't know are kept. */
export function readControlPoint(el: object): ControlPoint | null {
  const v = valuesOf(el);
  const str = (k: string): string => (typeof v[k] === "string" ? (v[k] as string).trim() : "");
  const num = (k: string): number | null => (typeof v[k] === "number" && Number.isFinite(v[k]) ? (v[k] as number) : null);
  const id = "id" in el && typeof el.id === "string" ? el.id : "";
  const [name, type, hostId] = [str(POINT.name), str(POINT.type), str(POINT_REF.host)];
  if (!id || !name || !type || !hostId) return null;
  const opt = (k: string) => str(k) || undefined;
  const onSchematic = v[POINT.onSchematic];
  return {
    id: asElementId(id), name, type, hostId,
    tag: str(POINT.tag) || abbreviated(name),
    ...(opt(POINT_REF.section) ? { sectionId: opt(POINT_REF.section) } : {}),
    ...(opt(POINT_REF.link) ? { linkId: opt(POINT_REF.link) } : {}),
    ...(opt(POINT_REF.serves) ? { servesId: opt(POINT_REF.serves) } : {}),
    terminal: str(POINT.terminal), network: str(POINT.network), access: str(POINT.access), signal: str(POINT.signal), units: str(POINT.units),
    setpoint: str(POINT.setpoint), range: str(POINT.range), alarm: v[POINT.alarm] === true, trend: v[POINT.trend] === true,
    alarmLimits: str(POINT.alarmLimits), failPosition: str(POINT.failPosition), graphic: v[POINT.graphic] === true,
    trendInterval: num(POINT.trendInterval), trendChange: num(POINT.trendChange), fieldCheck: str(POINT.fieldCheck),
    furnished: str(POINT.furnished), group: str(POINT.group), notes: str(POINT.notes), purpose: str(POINT.purpose),
    onSchematic: typeof onSchematic === "boolean" ? onSchematic : isHardwarePoint(type),
    interlockIds: str(POINT_REF.interlock).split(/\s+/).filter(Boolean),
    interlockLogic: str(POINT_REF.interlockLogic) === "all" ? "all" : "any",
  };
}

/** Every whole point in the model, in id order. */
export function readControlPoints(elements: Elements): ControlPoint[] {
  const out: ControlPoint[] = [];
  for (const el of recordsOfKinds(elements, [CONTROL_POINT_KIND])) {
    const point = readControlPoint(el);
    if (point) out.push(point);
  }
  return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** How a point is trended, as it prints: "5 min", "On change", "On change of 0.5 °F", both, "Yes" when only that is known, or "No". */
export function trendText(p: Pick<ControlPoint, "trend" | "trendInterval" | "trendChange" | "units">): string {
  if (!p.trend) return "No";
  const s = p.trendInterval;
  const every = s === null ? "" : s % 3600 === 0 ? `${s / 3600} h` : s % 60 === 0 ? `${s / 60} min` : `${s} s`;
  const change = p.trendChange === null ? "" : p.trendChange === 0 ? "on change" : `on change of ${p.trendChange}${p.units ? ` ${p.units}` : ""}`;
  const text = [every, change].filter(Boolean).join(" and ") || "yes";
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** "Supply air temperature" → "SAT": the mark a point without one prints. */
function abbreviated(name: string): string {
  const words = name.replace(/[^A-Za-z0-9 ]+/g, " ").split(/\s+/).filter(Boolean);
  const mark = words.length > 1 ? words.map((w) => (/^\d+$/.test(w) ? w : w[0])).join("") : (words[0] ?? "");
  return mark.slice(0, 8).toUpperCase();
}

function listProblem(k: string, v: ParamValue | null, table: Readonly<Record<string, readonly string[]>>): string | null {
  const choices = table[k];
  return choices && v !== null && !choices.includes(String(v)) ? `${PARAM_LABEL.get(k) ?? "That value"} is one of ${choices.join(", ")}` : null;
}
const PARAM_LABEL: ReadonlyMap<string, string> = new Map(CONTROL_POINT_PARAMETER_SET.parameters.map((p) => [p.key, p.label]));
const CHOICES: Readonly<Record<string, readonly string[]>> = {
  [POINT.type]: CONTROL_POINT_TYPES,
  [POINT.access]: CONTROL_POINT_ACCESS,
  [POINT.furnished]: CONTROL_POINT_FURNISHED,
  [POINT_REF.interlockLogic]: CONTROL_POINT_LOGIC,
};
const MAX_LENGTH: ReadonlyMap<string, number> = new Map(CONTROL_POINT_PARAMETER_SET.parameters.flatMap((p) => (p.maxLength ? [[p.key, p.maxLength] as const] : [])));
const NUMBERS: ReadonlySet<string> = new Set(CONTROL_POINT_PARAMETER_SET.parameters.filter((p) => p.valueType === "quantity").map((p) => p.key));
const PURPOSE = /^[A-Za-z0-9_]+(\.[A-Za-z0-9_]+)*$/;
/** Types whose value has states, not an amount. */
const STATES: ReadonlySet<string> = new Set(["BI", "BO", "BV", "MSV"]);
const FLAGS: ReadonlySet<string> = new Set(CONTROL_POINT_PARAMETER_SET.parameters.filter((p) => p.valueType === "boolean").map((p) => p.key));

/** Why these values can't be stored on point `id`, or null. A reference is checked when it is written; a target deleted later is a finding. */
function valuesProblem(id: string, stored: Values, incoming: Readonly<Record<string, ParamValue | null>>, elements: Elements): string | null {
  for (const [k, v] of Object.entries(incoming)) {
    const listed = listProblem(k, v, CHOICES);
    if (listed) return listed;
    if (v === null) {
      if (k === POINT.name || k === POINT.type || k === POINT_REF.host) return `A control point needs ${k === POINT_REF.host ? "the element it belongs to" : k === POINT.name ? "a name" : "a type"}`;
      continue;
    }
    if (NUMBERS.has(k)) {
      if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || (k === POINT.trendInterval && v === 0)) return `${PARAM_LABEL.get(k) ?? k} is ${k === POINT.trendInterval ? "a number of seconds above 0" : "0 for any change, or an amount above 0"}`;
      continue;
    }
    if (FLAGS.has(k) ? typeof v !== "boolean" : k.startsWith("mechanical.point_") && typeof v !== "string") return `${PARAM_LABEL.get(k) ?? k} is ${FLAGS.has(k) ? "yes or no" : "text"}`;
    const max = MAX_LENGTH.get(k);
    if (max !== undefined && String(v).length > max) return `${PARAM_LABEL.get(k) ?? k} is at most ${max} characters`;
  }
  const purpose = incoming[POINT.purpose];
  if (typeof purpose === "string" && purpose !== "" && !PURPOSE.test(purpose)) return `Purpose is a code of letters, digits and _, with a dot between its parts, like supply_fan.proof. "${purpose}" is not`;
  if (incoming[POINT.name] !== undefined && String(incoming[POINT.name]).trim() === "") return "A control point needs a name";
  const after = { ...stored, ...incoming };
  const ref = (k: string): string => (typeof after[k] === "string" ? (after[k] as string).trim() : "");
  const changed = (...keys: string[]) => keys.some((k) => incoming[k] !== undefined);
  if (changed(POINT.type, POINT.terminal) && ref(POINT.terminal) && !isHardwarePoint(ref(POINT.type))) {
    return `${ref(POINT.type)} is a network or software value, so it takes a network object and not terminal ${ref(POINT.terminal)}. Clear the terminal, or make it an AI, AO, BI or BO`;
  }
  if (changed(POINT.trendInterval, POINT.trendChange) && after[POINT.trend] !== true && (typeof after[POINT.trendInterval] === "number" || typeof after[POINT.trendChange] === "number")) {
    return "Turn on Trend to give the point an interval or a change to sample on";
  }
  const amount = after[POINT.trendChange];
  if (changed(POINT.type, POINT.trendChange) && typeof amount === "number" && amount > 0 && STATES.has(ref(POINT.type))) {
    return `${ref(POINT.type)} has states and not an amount, so it is trended on any change: set Trend on change of to 0`;
  }
  if (changed(POINT_REF.host, POINT_REF.section)) {
    const host = elements[ref(POINT_REF.host)];
    if (host?.kind !== "part") return "A control point belongs to a placed device, sensor, fan or unit. Name one that is in the model";
    const section = ref(POINT_REF.section);
    if (section) {
      const type = elements[host.typeId];
      const sections = type?.kind === "part_type" ? orderedPartSections(type.definition.sections) : [];
      if (!sections.some((s) => s.id === section)) {
        return `${host.mark || host.id} has no section "${section}" (${sections.length > 0 ? `its sections are ${sections.map((s) => s.id).join(", ")}` : "its type has no sections"})`;
      }
    }
  }
  if (changed(POINT_REF.link) && ref(POINT_REF.link)) {
    if (elements[ref(POINT_REF.link)]?.kind !== "service_link") return `${ref(POINT_REF.link)} is not a control link in this model`;
  }
  if (changed(POINT_REF.serves) && ref(POINT_REF.serves) && !elements[ref(POINT_REF.serves)]) return `${ref(POINT_REF.serves)} is not in this model`;
  if (changed(POINT_REF.interlock)) {
    for (const other of ref(POINT_REF.interlock).split(/\s+/).filter(Boolean)) {
      if (other === id) return "A control point can't be interlocked to itself";
      if (String(elements[other]?.kind) !== CONTROL_POINT_KIND) return `${other} is not a control point in this model`;
    }
  }
  return null;
}

const listed = (k: string, label: string, unit = ""): ElementKindValue => ({ key: k, label, unit, authored: true });

export const CONTROL_POINT_KIND_ROW: ElementKindItem = {
  kind: CONTROL_POINT_KIND,
  label: "Control point",
  nature: "record",
  upgrade: { newForOlderPeers: true },
  values: [
    ...CONTROL_POINT_PARAMETER_SET.parameters.map((p) => listed(p.key, p.label, p.key === POINT.trendInterval ? "s" : "")),
    listed(POINT_REF.host, "Device"),
    listed(POINT_REF.section, "Equipment section"),
    listed(POINT_REF.link, "Control link"),
    listed(POINT_REF.serves, "Serves"),
    listed(POINT_REF.interlock, "Interlocked to"),
    listed(POINT_REF.interlockLogic, "Interlock logic"),
  ],
  read: (record) => (readControlPoint(record) ? { ok: true } : { ok: false, reason: "A control point needs a name, a type and the element it belongs to." }),
  tagText: (el) => {
    const p = readControlPoint(el);
    return p ? `${p.tag} ${p.type}` : null;
  },
  describes: (el) => {
    const host = valuesOf(el)[POINT_REF.host];
    return typeof host === "string" ? [host] : [];
  },
  validateValues: (el, incoming, elements) => valuesProblem(el.id, valuesOf(el), incoming, elements),
};

const id = z.string().trim().min(1).max(120);
const words = (max: number) => z.string().trim().min(1).max(max);
/** One new point: what it belongs to, and its values by plain name. */
export const controlPointInputSchema = z
  .object({
    id,
    hostId: id,
    sectionId: words(64).optional(),
    linkId: id.optional(),
    servesId: id.optional(),
    name: words(120),
    tag: words(12).optional(),
    type: z.enum(TYPE_INPUTS),
    terminal: words(60).optional(),
    network: words(60).optional(),
    access: z.enum(CONTROL_POINT_ACCESS).optional(),
    signal: words(60).optional(),
    units: words(24).optional(),
    setpoint: words(120).optional(),
    range: words(120).optional(),
    alarm: z.boolean().optional(),
    alarmLimits: words(120).optional(),
    trend: z.boolean().optional(),
    trendInterval: z.number().positive().optional(),
    trendChange: z.number().nonnegative().optional(),
    failPosition: words(60).optional(),
    graphic: z.boolean().optional(),
    fieldCheck: words(200).optional(),
    furnished: z.enum(CONTROL_POINT_FURNISHED).optional(),
    group: words(40).optional(),
    onSchematic: z.boolean().optional(),
    notes: words(400).optional(),
    purpose: words(80).optional(),
    interlockIds: z.array(id).max(40).optional(),
    interlockLogic: z.enum(CONTROL_POINT_LOGIC).optional(),
  })
  .strict();
export type ControlPointInput = z.infer<typeof controlPointInputSchema>;

/** A unit can list seventy points; a building's units go in several commands. */
export const MAX_POINTS_PER_COMMAND = 500;
const commandSchema = z.object({ type: z.literal(CREATE_CONTROL_POINTS), points: z.array(controlPointInputSchema).min(1).max(MAX_POINTS_PER_COMMAND) }).strict();

function storedValues(p: ControlPointInput): Record<string, ParamValue> {
  const out: Record<string, ParamValue> = {
    [POINT_REF.host]: p.hostId,
    [POINT.name]: p.name,
    [POINT.type]: storedType(p.type),
    [POINT.tag]: p.tag ?? abbreviated(p.name),
    [POINT.alarm]: p.alarm ?? false,
    [POINT.trend]: p.trend ?? (p.trendInterval !== undefined || p.trendChange !== undefined),
    [POINT.graphic]: p.graphic ?? false,
    [POINT.onSchematic]: p.onSchematic ?? isHardwarePoint(p.type),
  };
  const put = (k: string, v: string | number | undefined) => {
    if (v !== undefined) out[k] = v;
  };
  put(POINT_REF.section, p.sectionId);
  put(POINT_REF.link, p.linkId);
  put(POINT_REF.serves, p.servesId);
  put(POINT.terminal, p.terminal);
  put(POINT.network, p.network);
  put(POINT.access, p.access);
  put(POINT.signal, p.signal);
  put(POINT.units, p.units);
  put(POINT.setpoint, p.setpoint);
  put(POINT.range, p.range);
  put(POINT.alarmLimits, p.alarmLimits);
  put(POINT.trendInterval, p.trendInterval);
  put(POINT.trendChange, p.trendChange);
  put(POINT.failPosition, p.failPosition);
  put(POINT.fieldCheck, p.fieldCheck);
  put(POINT.furnished, p.furnished);
  put(POINT.group, p.group);
  put(POINT.notes, p.notes);
  put(POINT.purpose, p.purpose);
  if (p.interlockIds && p.interlockIds.length > 0) {
    out[POINT_REF.interlock] = p.interlockIds.join(" ");
    out[POINT_REF.interlockLogic] = p.interlockLogic ?? "any";
  }
  return out;
}

export const CREATE_CONTROL_POINTS_COMMAND: PackCommandDef = {
  type: CREATE_CONTROL_POINTS,
  schema: commandSchema,
  execute(model, command) {
    return guard(() => {
      const parsed = commandSchema.safeParse(command);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        refuse("invalid_value", `${CREATE_CONTROL_POINTS}: ${issue ? `${issue.path.join(".")}: ${issue.message}` : "name each point, its type and the element it belongs to"}`);
      }
      const reader = new TrackedReader(model);
      const working = draftElements(model.elements);
      const ids: ElementId[] = [];
      for (const p of parsed.data.points) {
        const pointId = asElementId(p.id);
        if (working[pointId]) refuse("already_exists", `${p.id} already exists; choose another id for "${p.name}"`, [pointId]);
        const host = reader.get(asElementId(p.hostId));
        const values = storedValues(p);
        const interlock = values[POINT_REF.interlock];
        if (typeof interlock === "string" && interlock.length > 400) refuse("invalid_value", `"${p.name}" is interlocked to too many points for one record; interlock it to one point that sums them`);
        const record: object = {
          id: pointId,
          kind: CONTROL_POINT_KIND,
          version: 0,
          authoredRev: {},
          partition: host.partition,
          values,
        };
        working[pointId] = record as BimElement; // the kernel stores an add-on's kind without naming it
        ids.push(pointId);
      }
      // Once all are in, so points of one command can be interlocked to each other in any order.
      for (const p of parsed.data.points) {
        const why = valuesProblem(p.id, {}, storedValues(p), working);
        if (why) refuse("invalid_value", `"${p.name}": ${why}`, [asElementId(p.hostId)]);
      }
      return finish(reader, working, ids, [], () => [], { summary: [`Added ${ids.length} control ${ids.length === 1 ? "point" : "points"}`] });
    });
  },
};
