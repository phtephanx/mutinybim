// SPDX-License-Identifier: Apache-2.0
import type { KitEntry } from "./reference-entries";

/** Reference entries for the `controls` namespace, and the types a script's author sees. */

/** A unit with its own controller, an exhaust fan and a relay panel: what the examples below hang points on. */
const SETUP = `    const box = (typeId: string, family: string, sections: { id: string; name: string; role: string; params?: Record<string, string | number> }[]) => {
      const p = parts.part(family, { type: "Standard", category: "mechanical_equipment", assembly: { sections } });
      p.box({ length: units.in(36), width: units.in(24), height: units.in(24) });
      ctx.edit({ type: "save_part_types", label: family, types: [{ typeId, definition: p.build() }] });
      return typeId;
    };
    const level = building.level(ctx, { name: "Controls level", elevation: units.ft(0) });
    const unitType = box("example.unit", "Rooftop unit", [
      { id: "oa_damper", name: "Economizer damper", role: "damper" },
      { id: "supply_fan", name: "Supply fan", role: "fan", params: { speeds: 2 } },
      { id: "heat", name: "Electric heat", role: "heating_coil", params: { stages: 2 } },
      { id: "controller", name: "Unit controller", role: "controls" },
    ]);
    const unit = equipment.place(ctx, { level, type: unitType, at: { x: units.ft(10), y: units.ft(10) }, height: units.ft(12), mark: "RTU-1" });
    const fan = equipment.place(ctx, { level, type: box("example.fan", "Exhaust fan", [{ id: "fan", name: "Fan", role: "fan" }]), at: { x: units.ft(20), y: units.ft(10) }, height: units.ft(12), mark: "EF-1" });
    const panel = equipment.place(ctx, { level, type: box("example.panel", "Relay panel", [{ id: "relays", name: "Relay controller", role: "controls" }]), at: { x: units.ft(30), y: units.ft(10) }, height: units.ft(4), mark: "RP-1" });
`;
const LINKED = `${SETUP}    const wire = controls.link(ctx, { controller: panel, devices: [unit, fan] });
    const proof = controls.addPoints(ctx, { device: unit, link: wire, points: [{ key: "proof", name: "Supply fan proof", tag: "SF1-P", type: "BI", sectionId: "supply_fan", terminal: "IN-1", signal: "Dry contact" }] }).byKey.proof!;
    const start = controls.addPoints(ctx, { device: fan, points: [{ key: "start", name: "Exhaust fan start/stop", tag: "EF1-C", type: "BO", sectionId: "fan", terminal: "OUT-1", interlock: { any: [proof] } }] }).byKey.start!;
`;
const script = (body: string): string => `import { building, controls, defineScript, documents, equipment, mechanical, parts, units } from "@permitzip/bim-script";\nexport default defineScript({\n  kind: "route",\n  reads: { all: true },\n  parameters: {},\n  run(ctx) {\n${body}\n  },\n});\n`;

const TOPICS = ["controls", "control point", "points list", "BAS", "BMS", "DDC", "sequence of operations", "mechanical"];

export const CONTROL_ENTRIES: readonly KitEntry[] = [
  {
    name: "controls.addPoints",
    summary:
      "Add control points (inputs, outputs, network values) to a placed device or unit as model records. The HVAC system schematic tags each wired point at its device with a signal line to its controller, and every points list shows it. A point names its device and, for a unit, the section it belongs to (\"supply_fan\"). Its controller and system are read from the control link and the equipment, so nothing is typed twice: rename, relink or delete a device and the drawing, the list and the checks follow. `interlock` names the points that start, stop or release it. Deleting a device with `delete_elements` reports its points in the preview: `cascade` deletes them too, `disconnect` keeps them to give to another device, `refuse` stops and names them.",
    topics: [...TOPICS, "sensor", "CO2 sensor", "damper actuator", "analog input", "binary output", "AI", "AO", "BI", "BO", "BACnet", "interlock", "fan proof", "terminal", "setpoint", "alarm", "alarm limits", "fail position", "graphics", "trend"],
    signature: "addPoints(ctx: ScriptContext, spec: AddControlPointsSpec): AddedControlPoints",
    example: script(`${LINKED}    ctx.report("Added", { proof, start });`),
  },
  {
    name: "controls.starterPoints",
    summary:
      "A starting set of points for a placed unit, from the sections its type has: a section it lacks gives no point, and heat stages and fan speeds are counted from the section's `params` (`stages`, `speeds`). Leave some out with `skip` (a key or a section id) and change any field by key with `set`. It adds nothing by itself: pass the result to `controls.addPoints`. Setpoints, terminals and network objects are blank until you give them.",
    topics: [...TOPICS, "starter points", "standard points", "rooftop unit points", "economizer", "electric heat stages", "two-speed fan", "smoke detector", "humidity sensor"],
    signature: "starterPoints(ctx: ScriptContext, unit: ControlDevice, options?: StarterPointsOptions): readonly (ControlPointSpec & { readonly key: string })[]",
    example: script(`${SETUP}    const points = controls.starterPoints(ctx, unit, { skip: ["unit.alarm"], set: { "supply_fan.proof": { terminal: "BI-2" } } });\n    controls.addPoints(ctx, { device: unit, points });\n    ctx.report("Starter points", points.map((p) => p.key));`),
  },
  {
    name: "controls.link",
    summary:
      "Wire devices to a controller with one control link; returns the link's id. The controller is a placed panel or a unit with its own controller, and a device can be any trade's: a space sensor, an electrical occupancy sensor, a relay, a fan. Every point on those devices lands on that controller, unless the unit has its own `controls` section and the point doesn't name the link.",
    topics: [...TOPICS, "control link", "control wiring", "occupancy sensor", "thermostat", "relay", "controller", "signal line", "interlock wiring"],
    signature: "link(ctx: ScriptContext, spec: ControlLinkSpec): string",
    example: script(`${SETUP}    const wire = controls.link(ctx, { controller: panel, devices: [unit, fan], description: "Exhaust interlock" });\n    ctx.report("Link", wire);`),
  },
  {
    name: "controls.moveLink",
    summary: "Move a control link, and every point on it, to another controller. The schematic's signal lines and the points list's controller column follow.",
    topics: [...TOPICS, "relink", "change controller", "control link"],
    signature: "moveLink(ctx: ScriptContext, linkId: string, controller: ControlDevice): void",
    example: script(`${LINKED}    controls.moveLink(ctx, wire, unit);\n    ctx.report("Now on", controls.points(ctx).points.map((p) => [p.tag, p.controller]));`),
  },
  {
    name: "controls.setPoint",
    summary: "Change one point or several: their own values, their device, their control link, what they serve or their interlock. `null` clears a value. A schedule cell does the same for a point's own columns (`documents.editScheduleCells`).",
    topics: [...TOPICS, "rename point", "edit point", "setpoint", "terminal", "interlock"],
    signature: "setPoint(ctx: ScriptContext, points: string | readonly string[], change: SetControlPointSpec): void",
    example: script(`${LINKED}    controls.setPoint(ctx, start, { tag: "EF1-S", terminal: "OUT-4", trend: true });\n    ctx.report("Start", controls.points(ctx).points.find((p) => p.id === start)?.terminal);`),
  },
  {
    name: "controls.removePoints",
    summary: "Delete control points. Their tags and rows go; a point that was interlocked to one of them is reported as missing its source.",
    topics: [...TOPICS, "delete point", "remove point"],
    signature: "removePoints(ctx: ScriptContext, points: string | readonly string[]): void",
    example: script(`${LINKED}    controls.removePoints(ctx, proof);\n    ctx.report("Problems", controls.points(ctx).points.flatMap((p) => p.problems.map((x) => x.message)));`),
  },
  {
    name: "controls.points",
    summary:
      "Every control point as the schematic and the points list read it: device, section, system, controller, interlock and `problems` (device gone, section gone, no controller, a terminal or network object used twice, an interlock source gone), plus `devicesWithoutPoints`: sensors and wired devices no point names. The same problems show in the checks as control-point-no-device, control-point-no-controller, control-terminal-used-twice, control-object-used-twice (a warning), control-interlock-source-missing and control-device-no-point.",
    topics: [...TOPICS, "check points", "missing controller", "duplicate terminal", "control-point-no-device", "control-point-no-controller", "control-terminal-used-twice", "control-object-used-twice", "control-interlock-source-missing", "control-device-no-point"],
    signature: "points(ctx: ScriptContext): ControlPointsReport",
    example: script(`${LINKED}    const { points, devicesWithoutPoints } = controls.points(ctx);\n    ctx.report("Points", points.map((p) => [p.system, p.tag, p.device, p.controller]));\n    ctx.report("Not on the list", devicesWithoutPoints);`),
  },
  {
    name: "controls.pointsList",
    summary:
      "The points list as a live schedule, one row per control point under its system: mark, point, device, type, wired or network, controller, terminal, network object, signal, units, setpoint, range, normal or fail position, alarm and its limits, trend (its interval, or on change), graphics, furnished, interlock, field check and notes. A column no point fills is left out. For several sheets pass `split: \"system\"`: one schedule per system, plus one for every system without its own, each to place with `documents.place`. Narrow it with `systems` or `group`, or drop columns with `omit`. For the tags beside it, place `mechanical.createSchematicView({ kind: \"hvac_system_schematic\" })` on the sheet.",
    topics: [...TOPICS, "points schedule", "point schedule", "controls schedule", "split points list", "points list on several sheets", "controls drawing", "schematic tags"],
    signature: "pointsList(ctx: ScriptContext, spec?: PointsListSpec): PointsListViews",
    example: script(`${LINKED}    const list = controls.pointsList(ctx);\n    const schematic = mechanical.createSchematicView(ctx, { kind: "hvac_system_schematic", name: "Controls schematic" });\n    const sheet = documents.sheet(ctx, { number: "M-701", name: "CONTROLS", discipline: "mechanical" });\n    const [drawing, table] = [documents.printedSize(ctx, schematic.viewId), documents.printedSize(ctx, list.viewIds[0]!)];\n    documents.place(ctx, sheet, schematic.viewId, { x: units.mm(25 + drawing.widthMm / 2), y: units.mm(25 + drawing.heightMm / 2) });\n    documents.place(ctx, sheet, list.viewIds[0]!, { x: units.mm(35 + drawing.widthMm + table.widthMm / 2), y: units.mm(25 + table.heightMm / 2) });`),
  },
];

/** The namespace's option and result types, for `kitDeclarations()`. */
export const CONTROL_DECLARATIONS = `export type ControlDevice = string | Pick<PlacedPart, "id">;
export type ControlPointTypeName = "AI" | "AO" | "BI" | "BO" | "AV" | "BV" | "MSV";

/** One control point's own values. Only \`name\` and \`type\` are needed; the schedule hides a column no point fills. */
export interface ControlPointSpec {
  readonly name: string;
  /** Wired to a controller: AI, AO, BI, BO. Network or software values: AV, BV, MSV (multi-state). */
  readonly type: ControlPointTypeName;
  /** What the script calls it, to find its id again (\`added.byKey\`). */
  readonly key?: string;
  /** The mark its tag prints, at most 12 characters. Absent: the name's initials. */
  readonly tag?: string;
  /** The section of the device's type it belongs to ("supply_fan"). Absent: the whole device. */
  readonly sectionId?: string;
  /** Controller input or output ("AI-3"). Wired points only: a network value has a \`network\` object instead. */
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
   * The control link that carries them (\`controls.link\` returns its id). Absent: the unit's own controller when its
   * type has a \`controls\` section, else the one control link that serves the device. Name it when a unit with its own
   * controller also reports to another one.
   */
  readonly link?: string;
  /** The unit, zone or system they are listed under, when it isn't the device's own unit. */
  readonly serves?: ControlDevice;
}

export interface AddedControlPoints {
  /** In the order given. */
  readonly ids: readonly string[];
  /** Point id by \`key\` (starter points are keyed "supply_fan.proof"). */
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

/** A change to one point: its own values, or what it belongs to. \`null\` clears a value. */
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
   * \`"system"\`: one schedule for each system, to place on as many sheets as they need, and a last one for every system
   * without its own, so a unit added later still prints. Absent: one schedule grouped by system.
   */
  readonly split?: "system";
  /** Column headings to leave out ("OBJECT", "NOTES"). */
  readonly omit?: readonly string[];
}

export interface PointsListViews {
  /** Schedule view ids, in order: place each with \`documents.place\`. */
  readonly viewIds: readonly string[];
  /** With \`split\`: the schedule of every other system. Place it too, or a unit added later is on no sheet. */
  readonly otherSystemsViewId?: string;
}
`;
