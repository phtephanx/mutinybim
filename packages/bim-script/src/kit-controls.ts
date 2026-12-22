// SPDX-License-Identifier: Apache-2.0
import { parseCommand, type ParamValue, type ScheduleDefinitionV2 } from "@permitzip/bim-kernel";
import { ScriptRunError, type ScriptContext } from "./context";
import type { PlacedPart } from "./kit-building";
import { editElementValues } from "./output";
import { onWorkingIfAny } from "./working";

/**
 * Controls: points on real devices, the control links that carry them to a
 * controller, and the points list schedule. The HVAC system schematic
 * (`mechanical.createSchematicView`) tags the same points, so a list and a
 * drawing can't disagree. What each point belongs to is worked out by the
 * Mechanical add-on (its `mechanical.control_points` read).
 */

export type ControlDevice = string | Pick<PlacedPart, "id">;
const idOf = (device: ControlDevice): string => (typeof device === "string" ? device : device.id).trim();

export type ControlPointTypeName = "AI" | "AO" | "BI" | "BO" | "AV" | "BV" | "MSV";

/** One control point's own values. Only `name` and `type` are needed; the schedule hides a column no point fills. */
export interface ControlPointSpec {
  readonly name: string;
  /** Wired to a controller: AI, AO, BI, BO. Network or software values: AV, BV, MSV (multi-state). */
  readonly type: ControlPointTypeName;
  /** What the script calls it, to find its id again (`added.byKey`). */
  readonly key?: string;
  /** The mark its tag prints, at most 12 characters. Absent: the name's initials. */
  readonly tag?: string;
  /** The section of the device's type it belongs to ("supply_fan"). Absent: the whole device. */
  readonly sectionId?: string;
  /** Controller input or output ("AI-3"). Wired points only: a network value has a `network` object instead. */
  readonly terminal?: string;
  /** Network object ("AV:12"). */
  readonly network?: string;
  readonly access?: "Read" | "Read/write";
  readonly signal?: string;
  readonly units?: string;
  readonly setpoint?: string;
  readonly range?: string;
  readonly alarm?: boolean;
  /** When it alarms ("above 1,200 for 10 min"). */
  readonly alarmLimits?: string;
  /** Trended. It prints as its interval or change, or "Yes" when it has neither. */
  readonly trend?: boolean;
  /** Seconds between samples: 300 prints as "5 min". Turns trend on. */
  readonly trendInterval?: number;
  /** The change that takes a sample, in the point's units; 0 is any change. Turns trend on. */
  readonly trendChange?: number;
  /** What it is with no power or signal ("Closed", "Normally open"). */
  readonly failPosition?: string;
  /** Shown on the operator's graphics. */
  readonly graphic?: boolean;
  /** What to verify on site ("Compare with a reference meter"). */
  readonly fieldCheck?: string;
  /** What the point is for, whatever it is called ("supply_fan.proof"): the sequence of operation finds a unit's points by it. Starter points have it set. */
  readonly purpose?: string;
  readonly furnished?: "Factory" | "Field" | "Not furnished";
  /** A name to filter a points list by ("core"). */
  readonly group?: string;
  /** Tag it on the schematic. Absent: a wired point is tagged, a network value is not. */
  readonly onSchematic?: boolean;
  readonly notes?: string;
  /** The points that start, stop or release this one: any one of them, or all together. */
  readonly interlock?: { readonly any: readonly string[] } | { readonly all: readonly string[] };
}

export interface AddControlPointsSpec {
  /** The placed sensor, device, fan or unit the points belong to. */
  readonly device: ControlDevice;
  readonly points: readonly ControlPointSpec[];
  /**
   * The control link that carries them (`controls.link` returns its id). Absent: the unit's own controller when its
   * type has a `controls` section, else the one control link that serves the device. Name it when a unit with its own
   * controller also reports to another one.
   */
  readonly link?: string;
  /** The unit, zone or system they are listed under, when it isn't the device's own unit. */
  readonly serves?: ControlDevice;
}

export interface AddedControlPoints {
  /** In the order given. */
  readonly ids: readonly string[];
  /** Point id by `key` (starter points are keyed "supply_fan.proof"). */
  readonly byKey: Readonly<Record<string, string>>;
}

export interface StarterPointsOptions {
  /** Keys to leave out ("unit.alarm"), or a section id to leave out whole. */
  readonly skip?: readonly string[];
  /** Any field of any point, by key: { "heat.stage_1": { terminal: "BO-4" } }. */
  readonly set?: Readonly<Record<string, Partial<ControlPointSpec>>>;
}

export interface ControlLinkSpec {
  /** The placed controller: a relay or DDC panel, or a unit with its own controller. */
  readonly controller: ControlDevice;
  /** Sensors, fans, units or electrical devices wired to it. */
  readonly devices: readonly ControlDevice[];
  readonly id?: string;
  readonly description?: string;
}

/** A change to one point: its own values, or what it belongs to. `null` clears a value. */
export type SetControlPointSpec = {
  readonly [K in Exclude<keyof ControlPointSpec, "key" | "name" | "type" | "interlock">]?: ControlPointSpec[K] | null;
} & {
  readonly name?: string;
  readonly type?: ControlPointTypeName;
  readonly interlock?: ControlPointSpec["interlock"] | null;
  readonly device?: ControlDevice;
  readonly link?: string | null;
  readonly serves?: ControlDevice | null;
};

/** One point as the schematic and the points list read it. */
export interface ControlPointRow {
  readonly id: string;
  readonly name: string;
  readonly tag: string;
  readonly type: string;
  readonly hostId: string;
  readonly sectionId?: string;
  readonly section?: string;
  readonly system: string;
  readonly systemId: string;
  readonly device: string;
  readonly controller: string;
  readonly controllerId?: string;
  /** True: the unit's own controller. */
  readonly onboard: boolean;
  readonly linkId?: string;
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
  readonly trendInterval: number | null;
  readonly trendChange: number | null;
  readonly failPosition: string;
  readonly graphic: boolean;
  readonly fieldCheck: string;
  readonly purpose: string;
  readonly furnished: string;
  readonly group: string;
  readonly onSchematic: boolean;
  readonly notes: string;
  readonly interlockIds: readonly string[];
  readonly interlock: string;
  readonly problems: readonly { readonly kind: string; readonly message: string }[];
}

export interface ControlPointsReport {
  readonly points: readonly ControlPointRow[];
  /** Sensors, and devices on a control link, that no point names. */
  readonly devicesWithoutPoints: readonly { readonly id: string; readonly mark: string; readonly sections: readonly string[] }[];
}

export interface PointsListSpec {
  /** The schedule's name and printed title (default "Control points list"). */
  readonly name?: string;
  /** Only the points of these units, zones or systems. */
  readonly systems?: readonly ControlDevice[];
  /** Only the points with this group ("core"). */
  readonly group?: string;
  /**
   * `"system"`: one schedule for each system, to place on as many sheets as they need, and a last one for every system
   * without its own, so a unit added later still prints. Absent: one schedule grouped by system.
   */
  readonly split?: "system";
  /** Column headings to leave out ("OBJECT", "NOTES"). */
  readonly omit?: readonly string[];
}

export interface PointsListViews {
  /** Schedule view ids, in order: place each with `documents.place`. */
  readonly viewIds: readonly string[];
  /** With `split`: the schedule of every other system. Place it too, or a unit added later is on no sheet. */
  readonly otherSystemsViewId?: string;
}

const KEY = (name: string): string => `mechanical.point_${name}`;
const VALUE_KEYS = {
  name: "name", tag: "tag", type: "type", terminal: "terminal", network: "network", access: "access", signal: "signal", units: "units", setpoint: "setpoint",
  range: "range", alarm: "alarm", alarmLimits: "alarm_limits", trend: "trend", trendInterval: "trend_interval", trendChange: "trend_change", failPosition: "fail_position", graphic: "graphic", fieldCheck: "field_check", furnished: "furnished", group: "group", onSchematic: "on_schematic", notes: "notes", purpose: "purpose", sectionId: "section",
} as const;
/** "supply_fan" of "supply_fan.proof". */
const sectionKey = (key: string): string => key.split(".", 1).join("");
/** The most points one command takes (the add-on's limit). */
const POINTS_PER_EDIT = 500;

function interlockOf(spec: NonNullable<ControlPointSpec["interlock"]>): { readonly ids: readonly string[]; readonly logic: "any" | "all" } {
  return "all" in spec ? { ids: spec.all, logic: "all" } : { ids: spec.any, logic: "any" };
}

export const controls = {
  /**
   * Wires devices to a controller with one control link; returns the link's id. The controller may be a panel or a unit
   * with its own controller, and a device may be any trade's (an occupancy sensor, a relay). Points land on the
   * controller the link names; `controls.moveLink` moves them all to another.
   */
  link(ctx: ScriptContext, spec: ControlLinkSpec): string {
    const controller = idOf(spec.controller);
    if (spec.devices.length === 0) throw new ScriptRunError("controls.link needs at least one device.");
    const members = spec.devices.map((d) => {
      const elementId = idOf(d);
      const taken = onWorkingIfAny(ctx, (model) => {
        const part = model.elements[elementId];
        return part?.kind === "part" ? Object.keys(part.served ?? {}) : [];
      }) ?? [];
      // A device takes one link per connector: a second controller gets its own.
      let connector = "controls";
      for (let n = 2; taken.includes(connector); n += 1) connector = `controls_${n}`;
      return { elementId, connector };
    });
    const linkId = spec.id?.trim() || ctx.id("clink");
    // Its own adapter, so the same link can move between a panel and a unit: a plain link from a unit is an airflow.
    ctx.edit({
      type: "create_service_link", linkId, adapter: "controls", sourceId: controller, sourcePort: "controls", members, role: "control_signal",
      ...(spec.description ? { description: spec.description.trim().slice(0, 120) } : {}),
      design: { mechanical: { kind: "control" } },
    });
    return linkId;
  },

  /** Moves a control link, and every point on it, to another controller. */
  moveLink(ctx: ScriptContext, linkId: string, controller: ControlDevice): void {
    const fromSensor = onWorkingIfAny(ctx, (model) => {
      const link = model.elements[linkId];
      const source = link?.kind === "service_link" ? model.elements[link.source.elementId] : undefined;
      const type = source?.kind === "part" ? model.elements[source.typeId] : undefined;
      const sections = type?.kind === "part_type" ? (type.definition.sections ?? []) : [];
      return sections.length > 0 && sections.every((s) => s.role === "sensor");
    });
    // Its source is the sensor itself: changing that would swap the sensor for the controller.
    if (fromSensor) throw new ScriptRunError(`controls.moveLink: ${linkId} runs from a sensor to its controller. Delete it and wire the sensor to the new controller with controls.link.`);
    ctx.edit({ type: "edit_service_link", linkId, sourceId: idOf(controller) });
  },

  /**
   * A starting set of points for a placed unit or sensor, from the sections its type has: a section it lacks gives no
   * point, and heat stages and fan speeds are counted from the section's `params`. Nothing is added until you pass them
   * to `controls.addPoints`. Setpoints, terminals and network objects are left blank for you to fill with `set`.
   */
  starterPoints(ctx: ScriptContext, unit: ControlDevice, options: StarterPointsOptions = {}): readonly (ControlPointSpec & { readonly key: string })[] {
    const all = ctx.read<readonly (ControlPointSpec & { readonly key: string })[]>("mechanical.control_starter_points", { partId: idOf(unit) });
    const known = new Set(all.flatMap((p) => [p.key, p.sectionId ?? "", sectionKey(p.key)]));
    for (const k of [...(options.skip ?? []), ...Object.keys(options.set ?? {})]) {
      if (!known.has(k)) throw new ScriptRunError(`controls.starterPoints: no starter point "${k}" on ${idOf(unit)}; it has ${all.map((p) => p.key).join(", ") || "none (its type has no sections that call for points)"}.`);
    }
    const skip = new Set(options.skip ?? []);
    return all.filter((p) => !skip.has(p.key) && !skip.has(sectionKey(p.key))).map((p) => ({ ...p, ...(options.set?.[p.key] ?? {}) }));
  },

  /** Adds control points to one device. The schematic tags them, and every points list shows them, from then on. */
  addPoints(ctx: ScriptContext, spec: AddControlPointsSpec): AddedControlPoints {
    const hostId = idOf(spec.device);
    if (spec.points.length === 0) throw new ScriptRunError("controls.addPoints needs at least one point.");
    const byKey: Record<string, string> = {};
    const points = spec.points.map(({ key, interlock, ...values }) => {
      const id = ctx.id("cpt");
      if (key !== undefined) {
        if (byKey[key]) throw new ScriptRunError(`controls.addPoints: two points have the key "${key}".`);
        byKey[key] = id;
      }
      const from = interlock ? interlockOf(interlock) : null;
      return {
        id, hostId, ...values,
        ...(spec.link ? { linkId: spec.link } : {}),
        ...(spec.serves !== undefined ? { servesId: idOf(spec.serves) } : {}),
        ...(from && from.ids.length > 0 ? { interlockIds: [...from.ids], interlockLogic: from.logic } : {}),
      };
    });
    for (let i = 0; i < points.length; i += POINTS_PER_EDIT) {
      // The Mechanical add-on's own command, checked by its schema here so a wrong field is refused at the call.
      const parsed = parseCommand({ type: "mechanical.create_control_points", points: points.slice(i, i + POINTS_PER_EDIT) });
      if (!parsed.success) {
        throw new ScriptRunError(`controls.addPoints: ${parsed.error.issues[0]?.message ?? "the points can't be read"}.`);
      }
      ctx.edit(parsed.data);
    }
    return { ids: points.map((p) => p.id), byKey };
  },

  /** Changes points: their own values, their device, their link or their interlock. */
  setPoint(ctx: ScriptContext, points: string | readonly string[], change: SetControlPointSpec): void {
    const ids = typeof points === "string" ? [points] : points;
    const values: Record<string, ParamValue | null> = {};
    for (const [field, name] of Object.entries(VALUE_KEYS)) {
      const v = change[field as keyof typeof VALUE_KEYS];
      if (v !== undefined) values[KEY(name)] = v;
    }
    // An interval or a change to sample on says the point is trended.
    if (change.trend === undefined && (typeof change.trendInterval === "number" || typeof change.trendChange === "number")) values[KEY("trend")] = true;
    if (change.device !== undefined) {
      values[KEY("host")] = idOf(change.device);
      // The old device's section and link mean nothing on another device.
      if (change.sectionId === undefined) values[KEY("section")] = null;
      if (change.link === undefined) values[KEY("link")] = null;
    }
    if (change.link !== undefined) values[KEY("link")] = change.link;
    if (change.serves !== undefined) values[KEY("serves")] = change.serves === null ? null : idOf(change.serves);
    if (change.interlock !== undefined) {
      const from = change.interlock ? interlockOf(change.interlock) : null;
      values[KEY("interlock")] = from && from.ids.length > 0 ? from.ids.join(" ") : null;
      values[KEY("interlock_logic")] = from && from.ids.length > 0 ? from.logic : null;
    }
    if (Object.keys(values).length === 0) throw new ScriptRunError("controls.setPoint: say what to change.");
    editElementValues(ctx, ids, values);
  },

  /** Deletes control points; a point interlocked to one of them is then reported as missing its source. */
  removePoints(ctx: ScriptContext, points: string | readonly string[]): void {
    ctx.edit({ type: "delete_elements", ids: typeof points === "string" ? [points] : [...points], policy: "disconnect" });
  },

  /** Every control point with its system, device, controller and problems, and the devices no point names. */
  points(ctx: ScriptContext): ControlPointsReport {
    return ctx.read<ControlPointsReport>("mechanical.control_points");
  },

  /**
   * The points list as a live schedule, grouped by system: rename, add or delete a point and it follows, as the
   * schematic does. A point's own cells edit with `documents.editScheduleCells`.
   */
  pointsList(ctx: ScriptContext, spec: PointsListSpec = {}): PointsListViews {
    const base = ctx.read<ScheduleDefinitionV2>("mechanical.control_points_list");
    const omit = new Set((spec.omit ?? []).map((h) => h.trim().toUpperCase()));
    for (const h of omit) if (!base.columns.some((c) => c.heading?.toUpperCase() === h)) throw new ScriptRunError(`controls.pointsList: no column "${h}"; it has ${base.columns.map((c) => c.heading).join(", ")}.`);
    const columns = base.columns.filter((c) => !omit.has(c.heading?.toUpperCase() ?? ""));
    const name = spec.name?.trim() || base.name;
    const group = spec.group ? [{ path: KEY("group"), op: "equals" as const, value: spec.group }] : [];
    const make = (title: string, filters: ScheduleDefinitionV2["filters"]): string => {
      const viewId = ctx.id("schedule");
      ctx.edit({ type: "create_view", viewId, name: title, viewType: "schedule", props: { scheduleV2: { ...base, name: title, columns, filters: [...group, ...filters] } } });
      return viewId;
    };
    const systems = spec.systems?.map(idOf);
    if (!spec.split && !systems) return { viewIds: [make(name, [])] };
    const wanted = systems ?? [...new Map(controls.points(ctx).points.filter((p) => !spec.group || p.group === spec.group).map((p) => [p.systemId, p.system])).entries()].sort((a, b) => a[1].localeCompare(b[1], "en-US", { numeric: true })).map(([id]) => id);
    if (wanted.length === 0) throw new ScriptRunError("controls.pointsList: there are no control points to split yet. Add them with controls.addPoints first.");
    if (!spec.split && wanted.length > 1) throw new ScriptRunError('controls.pointsList: one schedule lists one system or all of them. For several, pass split: "system".');
    // A filter holds sixteen conditions at most, and the last list excludes every system before it.
    if (spec.split && wanted.length > 14) throw new ScriptRunError(`controls.pointsList: ${wanted.length} systems are too many for one split. Call it for up to 14 at a time with systems, or leave split out.`);
    const total = wanted.length;
    const viewIds = wanted.map((id, i) => make(total > 1 ? `${name} (${i + 1} of ${total})` : name, [{ path: "control.system_id", op: "equals", value: id }]));
    if (!spec.split || systems) return { viewIds };
    return { viewIds, otherSystemsViewId: make(`${name} (other systems)`, wanted.map((id) => ({ path: "control.system_id", op: "not_equals" as const, value: id }))) };
  },
};
