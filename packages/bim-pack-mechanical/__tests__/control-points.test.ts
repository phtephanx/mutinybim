// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * Control points are records on real devices. The schematic's tags, the points
 * list and the checks all read them through one index, so renaming, moving,
 * deleting or relinking a device, or changing a point, shows in all three.
 * Before this change the model had no control point, the schematic no tags and
 * the add-on no points list.
 */
import {
  asElementId, evaluateDiagram, evaluateScheduleV2, fieldProviderRegistry, type Command, type DiagramEvaluation, type DiagramHints, type LibraryEntry, type ModelState,
  type PartSection, type PartTypeDefinition, type ScheduleDefinitionV2,
} from "@permitzip/bim-kernel";
import { buildRowSet, openSchedule, validateScheduleDefinition } from "@permitzip/bim-kernel/schedules";
import { DEFAULT_LINT_CONFIG, LintEngine } from "@permitzip/bim-lint";
import { FT, K15Model, lib } from "../../bim-kernel/__tests__/k15-fixtures";
import { controlPointRules } from "../src/controls/lint";
import { CONTROL_POINT_KIND, CREATE_CONTROL_POINTS, POINT, POINT_REF, type ControlPointInput } from "../src/controls/points";
import { controlsIndexOf } from "../src/controls/resolve";
import { starterPointsOf } from "../src/controls/starter";
import { drawControlTags, taggedPoints, tagRailsOf } from "../src/diagrams/control-tags";
import { HVAC_SYSTEM_SCHEMATIC_KIND, hvacSystemSchematicGraph, layoutHvacSystemSchematic } from "../src/diagrams/hvac-system-schematic";
import { CONTROL_POINTS_LIST } from "../src/schedules/control-points";

const section = (id: string, name: string, role: string, order: number, params?: Record<string, string | number>): PartSection => ({ id, name, role, order, ...(params ? { params } : {}) }) as PartSection;

function type(id: string, familyName: string, sections: PartSection[], connectors: PartTypeDefinition["connectors"] = []): LibraryEntry {
  const definition: PartTypeDefinition = {
    familyName, typeName: "Standard", category: "mechanical_equipment", typeParams: [], typeValues: {}, instanceParams: [], connectors,
    geometry: [{ kind: "box", center: [0, 0, 300], size: [900, 600, 600] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [900, 600] }],
    tagFields: ["mark"],
    source: { kind: "builtin", libraryVersion: "1.0.0" },
    sections,
  };
  return { id, definition } as LibraryEntry;
}

const RTU = type("t-rtu", "Rooftop unit", [
  section("oa_damper", "Economizer damper", "damper", 0),
  section("smoke", "Return smoke detector", "sensor", 1, { sensor_kind: "smoke" }),
  section("co2", "Return CO2", "sensor", 2, { sensor_kind: "co2" }),
  section("humidity", "Return humidity", "sensor", 3, { sensor_kind: "humidity" }),
  section("return_temp", "Return air temperature", "sensor", 4, { sensor_kind: "temperature" }),
  section("supply_fan", "Supply fan", "fan", 5, { speeds: 2 }),
  section("heat", "Electric heat", "heating_coil", 6, { stages: 2 }),
  section("controller", "Unit controller", "controls", 7),
]);
/** The same family without a damper, sensors or heat. */
const PLAIN_RTU = type("t-plain", "Ventilation unit", [section("supply_fan", "Supply fan", "fan", 0), section("controller", "Unit controller", "controls", 1)]);
const FAN = type("t-fan", "Exhaust fan", [section("fan", "Fan", "fan", 0)]);
const PANEL = type("t-panel", "Relay panel", [section("relays", "Relay controller", "controls", 0)]);
const STAT = type("t-stat", "Space sensor", [section("element", "Space temperature", "sensor", 0, { sensor_kind: "temperature" })]);
const OCCUPANCY = lib("builtin:occupancy-sensor-ceiling@1");

const create = (...points: ControlPointInput[]) => ({ type: CREATE_CONTROL_POINTS, points }) as unknown as Command;
const link = (linkId: string, sourceId: string, ...devices: [string, string?][]): Command => ({
  type: "create_service_link", linkId, adapter: "controls", sourceId, sourcePort: "controls", role: "control_signal",
  members: devices.map(([elementId, connector]) => ({ elementId, connector: connector ?? "controls" })), design: { mechanical: { kind: "control" } },
});
const set = (id: string, values: Record<string, string | number | boolean | null>): Command => ({ type: "set_element_values", elementIds: [id], values }) as unknown as Command;

/**
 * Two rooftop units with their own controllers; a relay panel that takes a
 * proof from each supply fan and an electrical occupancy sensor, and starts
 * one shared fan and one toilet fan; a space sensor wired to RTU-1.
 */
function plant(): K15Model {
  const m = new K15Model();
  m.place("rtu1", RTU, 0, 0, 12 * FT, "RTU-1");
  m.place("rtu2", RTU, 20 * FT, 0, 12 * FT, "RTU-2");
  m.place("ef1", FAN, 40 * FT, 0, 12 * FT, "EF-1");
  m.place("ef2", FAN, 50 * FT, 0, 12 * FT, "EF-2");
  m.place("panel", PANEL, 60 * FT, 0, 4 * FT, "RP-1");
  m.place("panel2", PANEL, 70 * FT, 0, 4 * FT, "RP-2");
  m.place("ts1", STAT, 0, 20 * FT, 4 * FT, "TS-1");
  m.place("os1", OCCUPANCY, 50 * FT, 20 * FT, 8 * FT, "OS-1");
  m.ok(link("wire-ts1", "rtu1", ["ts1"]));
  m.ok(link("wire-panel", "panel", ["rtu1"], ["rtu2"], ["ef1"], ["ef2"], ["os1"]));
  for (const id of ["rtu1", "rtu2"]) {
    m.ok(create(...starterPointsOf(m.head.elements, m.part(id)).map(({ key, ...p }) => ({ ...p, id: `${id}.${key}`, hostId: id }))));
    m.ok(create({ id: `${id}.relay`, hostId: id, sectionId: "supply_fan", linkId: "wire-panel", name: "Supply fan proof to panel", tag: `SF${id.slice(-1)}-R`, type: "BI", terminal: `IN-${id.slice(-1)}` }));
  }
  m.ok(create(
    { id: "p-zat", hostId: "ts1", sectionId: "element", servesId: "rtu1", name: "Space temperature", tag: "ZAT", type: "AI", terminal: "AI-5", units: "°F" },
    { id: "p-occ", hostId: "os1", servesId: "ef2", name: "Toilet occupancy", tag: "OCC-T", type: "BI", terminal: "IN-3" },
    { id: "p-ef1", hostId: "ef1", sectionId: "fan", name: "Exhaust fan start/stop", tag: "EF1-C", type: "BO", terminal: "OUT-1", interlockIds: ["rtu1.relay", "rtu2.relay"] },
    { id: "p-ef2", hostId: "ef2", sectionId: "fan", name: "Toilet fan start/stop", tag: "EF2-C", type: "BO", terminal: "OUT-2", interlockIds: ["p-occ"] },
  ));
  return m;
}

function drawing(model: ModelState): DiagramEvaluation {
  const d = evaluateDiagram(model.elements, { id: asElementId("view-controls"), props: { diagram: { kind: HVAC_SYSTEM_SCHEMATIC_KIND } } }, "imperial");
  if (!d) throw new Error("the schematic drew nothing");
  return d;
}
/** Every printed block of text, whole. */
const texts = (d: DiagramEvaluation): string[] => d.items.flatMap((i) => (i.note ? i.note.paragraphs.map((p) => p.runs.map((run) => run.text).join("")) : []));
/** The points tagged on the drawing: each tag selects its record and its device. */
const taggedIds = (d: DiagramEvaluation, model: ModelState): string[] =>
  [...new Set(d.boxes.flatMap((b) => (String(model.elements[b.elementId]?.kind) === CONTROL_POINT_KIND ? [String(b.elementId)] : [])))].sort();

/** The points list as it prints: a row for each point, by heading, with its group's system. */
function listed(model: ModelState, def: ScheduleDefinitionV2 = CONTROL_POINTS_LIST): Map<string, Record<string, string>> {
  const ctx = { viewId: "points", revision: model.revision, registry: fieldProviderRegistry() };
  expect(validateScheduleDefinition(model, def, ctx)).toEqual([]);
  const out = evaluateScheduleV2(buildRowSet(model, def, ctx), def);
  const rows = new Map<string, Record<string, string>>();
  let system = "";
  out.rows.forEach((cells, i) => {
    const ids = out.elementIds[i] ?? [];
    const head = cells.find((c) => c.trim() !== "") ?? "";
    if (/^system:/i.test(head)) system = head.replace(/^system:\s*/i, "");
    else if (ids.length === 1) rows.set(ids[0]!, { SYSTEM: system, ...Object.fromEntries(out.headings.map((h, k) => [h, cells[k] ?? ""])) });
  });
  return rows;
}

function findings(model: ModelState): string[][] {
  const engine = new LintEngine(controlPointRules);
  engine.build(model);
  return engine.check({ config: DEFAULT_LINT_CONFIG }).map((f) => [f.rule, f.severity, f.message]).sort((a, b) => (a.join() < b.join() ? -1 : 1));
}

describe("control points", () => {
  it("one record gives the tag, the row and a clean check, across trades", () => {
    const m = plant();
    const rows = listed(m.head);
    expect(rows.get("p-ef1")).toMatchObject({ SYSTEM: "EF-1", MARK: "EF1-C", DEVICE: "EF-1 Fan", TYPE: "BO", CONTROLLER: "RP-1", TERMINAL: "OUT-1", "INTERLOCKED TO": "Any of RTU-1 SF1-R, RTU-2 SF2-R" });
    // An electrical occupancy sensor starts a mechanical fan through the panel, listed with the fan.
    expect(rows.get("p-occ")).toMatchObject({ SYSTEM: "EF-2", DEVICE: "OS-1", CONTROLLER: "RP-1" });
    expect(rows.get("p-ef2")).toMatchObject({ "INTERLOCKED TO": "OS-1 OCC-T" });
    // The same fan reports to its own controller and, on another contact, to the panel.
    expect(rows.get("rtu1.supply_fan.proof")).toMatchObject({ SYSTEM: "RTU-1", CONTROLLER: "RTU-1" });
    expect(rows.get("rtu1.relay")).toMatchObject({ SYSTEM: "RTU-1", CONTROLLER: "RP-1" });
    expect(rows.get("p-zat")).toMatchObject({ SYSTEM: "RTU-1", CONTROLLER: "RTU-1", UNITS: "°F" });

    const d = drawing(m.head);
    expect(texts(d)).toEqual(expect.arrayContaining(["EF1-C", "OCC-T", "ZAT", "OAD-C", "TO RP-1", "EF1-C interlocked to any of RTU-1 SF1-R, RTU-2 SF2-R"]));
    // Every wired point is tagged once and clicks through to its record; a network value is listed only.
    const wired = controlsIndexOf(m.head.elements).points.filter((r) => ["AI", "AO", "BI", "BO"].includes(r.point.type)).map((r) => String(r.point.id));
    const tagged = taggedIds(d, m.head);
    expect(tagged).toEqual(wired.sort());
    expect(rows.has("rtu1.unit.occupied")).toBe(true);
    expect(tagged).not.toContain("rtu1.unit.occupied");
    expect(findings(m.head)).toEqual([]);
  });

  it("renaming a device or a point changes the drawing and the list together", () => {
    const m = plant();
    m.ok({ type: "set_parameters", id: "rtu2", scope: "instance", values: {}, mark: "RTU-9" });
    m.ok(set("rtu2.relay", { [POINT.tag]: "SF9-R", [POINT.name]: "Unit nine running" }));
    const rows = listed(m.head);
    expect(rows.get("rtu2.supply_fan.start")).toMatchObject({ SYSTEM: "RTU-9", DEVICE: "RTU-9 Supply fan", CONTROLLER: "RTU-9" });
    expect(rows.get("rtu2.relay")).toMatchObject({ MARK: "SF9-R", POINT: "Unit nine running" });
    expect(rows.get("p-ef1")?.["INTERLOCKED TO"]).toBe("Any of RTU-1 SF1-R, RTU-9 SF9-R");
    const t = texts(drawing(m.head));
    expect(t).toEqual(expect.arrayContaining(["SF9-R", "EF1-C interlocked to any of RTU-1 SF1-R, RTU-9 SF9-R"]));
    expect(t.join("\n")).not.toMatch(/RTU-2|SF2-R/);
    expect(findings(m.head)).toEqual([]);
  });

  it("moving a device keeps its points; relinking it moves them to the new controller", () => {
    const m = plant();
    const before = listed(m.head);
    m.ok({ type: "move_elements", ids: ["ef1"], delta: { x: 5 * FT, y: 3 * FT } } as unknown as Command);
    expect(listed(m.head)).toEqual(before);
    expect(findings(m.head)).toEqual([]);

    m.ok({ type: "edit_service_link", linkId: "wire-panel", sourceId: "panel2" } as unknown as Command);
    const rows = listed(m.head);
    for (const id of ["p-ef1", "p-ef2", "p-occ", "rtu1.relay", "rtu2.relay"]) expect(rows.get(id)?.CONTROLLER).toBe("RP-2");
    const t = texts(drawing(m.head));
    expect(t).toContain("TO RP-2");
    expect(t).not.toContain("TO RP-1");
    expect(findings(m.head)).toEqual([]);
  });

  it("deleting a device names its points first; they go with it, or stay as findings", () => {
    const m = plant();
    expect(m.refused({ type: "delete_elements", ids: ["os1", "wire-panel"], policy: "refuse" } as unknown as Command)).toMatch(/1 record that describes it \(control point OCC-T BI\)/);
    m.ok({ type: "delete_elements", ids: ["os1"], policy: "disconnect" } as unknown as Command);
    expect(listed(m.head).get("p-occ")).toMatchObject({ DEVICE: "MISSING DEVICE" });

    const all = plant();
    all.ok({ type: "delete_elements", ids: ["os1"], policy: "cascade" } as unknown as Command);
    expect(listed(all.head).has("p-occ")).toBe(false);
    expect(findings(all.head)).toEqual([["control-interlock-source-missing", "error", expect.stringMatching(/^Toilet fan start\/stop \(EF2-C\)/)]]);
    // Undo brings the device and its points back, and the finding goes.
    const at = all.head.revision;
    all.ok({ type: "undo", revision: at } as unknown as Command);
    expect(listed(all.head).get("p-occ")).toMatchObject({ DEVICE: "OS-1", CONTROLLER: "RP-1" });
    expect(findings(all.head)).toEqual([]);
    // Undoing the placement of a device that has points since would strand them, so it says so.
    all.place("ts9", STAT, 0, 40 * FT, 4 * FT, "TS-9");
    const placed = all.head.revision;
    all.ok(create({ id: "p-ts9", hostId: "ts9", name: "Space temperature", tag: "ZT9", type: "AI" }));
    expect(all.refused({ type: "undo", revision: placed } as unknown as Command)).toMatch(/1 record added since describes what this change added \(control point ZT9 AI\)/);
    // A device with no points still goes without a question.
    expect(() => all.ok({ type: "delete_elements", ids: ["panel2"], policy: "refuse" } as unknown as Command)).not.toThrow();
  });

  it("a network point is told apart from a wired one and never holds a terminal", () => {
    const m = plant();
    expect(m.refused(create({ id: "net", hostId: "rtu1", name: "Space CO2", type: "AV", terminal: "AI-1" }))).toMatch(/AV is a network or software value, so it takes a network object and not terminal AI-1/);
    m.ok(create({ id: "net", hostId: "rtu1", name: "Space CO2", type: "AV", network: "AV:12", alarmLimits: "Above 1,200", failPosition: "Last value", graphic: true }));
    expect(listed(m.head).get("net")).toMatchObject({ WIRING: "Network", OBJECT: "AV:12", "ALARM LIMITS": "Above 1,200", "NORMAL / FAIL": "Last value" });
    expect(listed(m.head).get("p-zat")).toMatchObject({ WIRING: "Wired", TERMINAL: "AI-5" });
    expect(m.refused(set("net", { [POINT.terminal]: "AI-1" }))).toMatch(/not terminal AI-1/);
    expect(m.refused(set("p-zat", { [POINT.type]: "AV" }))).toMatch(/Clear the terminal/);
    m.ok(set("p-zat", { [POINT.type]: "AV", [POINT.terminal]: null }));
    expect(listed(m.head).get("p-zat")).toMatchObject({ TYPE: "AV", WIRING: "Network" });
  });

  it("stores a trend software can use and prints it in words", () => {
    const m = plant();
    m.ok(create(
      { id: "t-time", hostId: "rtu1", name: "Trended by time", type: "AV", trendInterval: 300 },
      { id: "t-any", hostId: "rtu1", name: "Trended on change", type: "MV", trendChange: 0, fieldCheck: "Compare with the panel" },
      { id: "t-amount", hostId: "rtu1", name: "Trended by amount", type: "AV", units: "°F", trendChange: 0.5, trendInterval: 90 },
      { id: "t-only", hostId: "rtu1", name: "Trended", type: "AV", trend: true },
      { id: "t-off", hostId: "rtu1", name: "Not trended", type: "AV" },
    ));
    const rows = listed(m.head);
    expect(["t-time", "t-any", "t-amount", "t-only", "t-off"].map((id) => rows.get(id)?.TREND)).toEqual(["5 min", "On change", "90 s and on change of 0.5 °F", "YES", "NO"]);
    // One spelling is stored for a multi-state value, whichever was given.
    expect(rows.get("t-any")).toMatchObject({ TYPE: "MSV", "FIELD CHECK": "Compare with the panel" });
    expect(controlsIndexOf(m.head.elements).byId.get("t-time")?.point).toMatchObject({ trend: true, trendInterval: 300, trendChange: null });
    expect(m.refused(set("t-off", { [POINT.trendInterval]: 60 }))).toMatch(/Turn on Trend/);
    expect(m.refused(set("t-time", { [POINT.trendInterval]: 0 }))).toMatch(/seconds above 0/);
    expect(m.refused(set("t-any", { [POINT.trendChange]: 2 }))).toMatch(/MSV has states/);
    m.ok(set("t-off", { [POINT.trend]: true, [POINT.trendInterval]: 7200 }));
    expect(listed(m.head).get("t-off")).toMatchObject({ TREND: "2 h" });
    m.ok(set("t-off", { [POINT.trend]: false }));
    expect(listed(m.head).get("t-off")).toMatchObject({ TREND: "NO" });
  });

  it("warns once when two points on one controller name one network object", () => {
    const m = plant();
    m.ok(create({ id: "o1", hostId: "rtu1", name: "Mode", type: "MSV", network: "MSV:3" }, { id: "o2", hostId: "rtu1", name: "Stage", type: "MSV", network: "mv 3" }, { id: "o3", hostId: "rtu1", name: "No object", type: "MSV" }, { id: "o4", hostId: "rtu2", name: "Mode", type: "MSV", network: "MSV:3" }));
    expect(findings(m.head)).toEqual([["control-object-used-twice", "warning", "RTU-1 network object MSV:3 is Mode and Stage"]]);
    m.ok(set("o2", { [POINT.network]: "MSV:4" }));
    expect(findings(m.head)).toEqual([]);
  });

  it("keeps the stored names other code reads", () => {
    // Saved models and other add-ons read these: add to the list, never rename or remove.
    expect([...Object.values(POINT), ...Object.values(POINT_REF)].map((k) => k.replace("mechanical.point_", ""))).toEqual([
      "name", "tag", "type", "terminal", "network", "access", "signal", "units", "setpoint", "range", "alarm", "alarm_limits", "trend", "trend_interval", "trend_change",
      "fail_position", "graphic", "field_check", "furnished", "group", "on_schematic", "notes", "purpose", "host", "section", "link", "serves", "interlock", "interlock_logic",
    ]);
  });

  it("deleting a device and keeping its points leaves them as findings, off the drawing and named missing on the list", () => {
    const m = plant();
    m.ok({ type: "delete_elements", ids: ["os1"], policy: "disconnect" } as unknown as Command);
    expect(listed(m.head).get("p-occ")).toMatchObject({ DEVICE: "MISSING DEVICE" });
    expect(texts(drawing(m.head))).not.toContain("OCC-T");
    expect(findings(m.head)).toEqual([["control-point-no-device", "error", expect.stringMatching(/^Toilet occupancy \(OCC-T\) belongs to a device/)]]);
    // Undo by hand: give the point another device.
    m.place("os2", OCCUPANCY, 52 * FT, 20 * FT, 8 * FT, "OS-2");
    m.ok(link("wire-os2", "panel", ["os2"]));
    m.ok(set("p-occ", { [POINT_REF.host]: "os2" }));
    expect(listed(m.head).get("p-occ")).toMatchObject({ DEVICE: "OS-2", CONTROLLER: "RP-1" });
    expect(findings(m.head)).toEqual([]);
  });

  it("deleting a controller or its link leaves points that say they have none", () => {
    const m = plant();
    m.ok({ type: "delete_elements", ids: ["wire-ts1"], policy: "disconnect" } as unknown as Command);
    expect(listed(m.head).get("p-zat")?.CONTROLLER).toBe("NO CONTROLLER");
    expect(findings(m.head)).toEqual([["control-point-no-controller", "error", "Space temperature (ZAT) on TS-1 has no controller: no control link serves TS-1"]]);
    expect(texts(drawing(m.head))).toContain("NO CONTROLLER: ZAT");

    m.ok({ type: "delete_elements", ids: ["panel", "wire-panel"], policy: "disconnect" } as unknown as Command);
    const missing = findings(m.head).filter(([rule]) => rule === "control-point-no-controller").map(([, , message]) => message!.match(/\(([^)]+)\)/)![1]);
    expect(missing.sort()).toEqual(["EF1-C", "EF2-C", "OCC-T", "SF1-R", "SF2-R", "ZAT"]);
  });

  it("adding and deleting a point shows in both; a missing interlock source is a finding", () => {
    const m = plant();
    m.ok(create({ id: "p-new", hostId: "ef1", sectionId: "fan", name: "Exhaust fan proof", tag: "EF1-P", type: "BI", terminal: "IN-4" }));
    expect(listed(m.head).get("p-new")).toMatchObject({ SYSTEM: "EF-1", CONTROLLER: "RP-1" });
    expect(texts(drawing(m.head))).toContain("EF1-P");
    m.ok({ type: "delete_elements", ids: ["p-new", "rtu2.relay"], policy: "disconnect" } as unknown as Command);
    expect(listed(m.head).has("p-new")).toBe(false);
    const t = texts(drawing(m.head));
    expect(t).not.toContain("EF1-P");
    expect(t).toContain("EF1-C interlocked to any of RTU-1 SF1-R, MISSING POINT");
    expect(findings(m.head)).toEqual([["control-interlock-source-missing", "error", "Exhaust fan start/stop (EF1-C) is interlocked to a point that is no longer in the model"]]);
  });

  it("one controller terminal carries one point, and a wired device with no point is a warning", () => {
    const m = plant();
    m.ok(set("p-occ", { [POINT.terminal]: "in - 1" }));
    expect(findings(m.head)).toEqual([["control-terminal-used-twice", "error", expect.stringMatching(/^RP-1 terminal .* carries (Toilet occupancy and Supply fan proof to panel|Supply fan proof to panel and Toilet occupancy)$/i)]]);
    m.ok(set("p-occ", { [POINT.terminal]: "IN-3" }));
    // The same terminal name on another controller is another terminal.
    m.ok(set("p-zat", { [POINT.terminal]: "IN-1" }));
    expect(findings(m.head)).toEqual([]);

    m.place("ts2", STAT, 20 * FT, 20 * FT, 4 * FT, "TS-2");
    m.ok({ type: "delete_elements", ids: ["rtu1.co2.value"], policy: "disconnect" } as unknown as Command);
    expect(findings(m.head)).toEqual([
      ["control-device-no-point", "warning", "RTU-1: return co2 has no control point, so it is not on the points list"],
      ["control-device-no-point", "warning", "TS-2: space temperature has no control point, so it is not on the points list"],
    ]);
  });

  it("a model with no control points has no findings, however many sensors it has", () => {
    const m = new K15Model();
    m.place("ts1", STAT, 0, 0, 4 * FT, "TS-1");
    m.place("rtu1", RTU, 0, 20 * FT, 12 * FT, "RTU-1");
    expect(findings(m.head)).toEqual([]);
  });

  it("a section taken off the unit's type leaves its points reported, not drawn on another section", () => {
    const m = plant();
    m.ok({ type: "save_part_types", types: [{ typeId: RTU.id, definition: { ...RTU.definition, sections: RTU.definition.sections!.filter((s) => s.id !== "co2") } }] } as unknown as Command);
    expect(listed(m.head).get("rtu1.co2.value")?.DEVICE).toBe("RTU-1 (MISSING SECTION)");
    expect(findings(m.head).map(([rule, , message]) => [rule, message])).toEqual([
      ["control-point-no-device", `Return CO2 (RC) belongs to section "co2", which RTU-1's type no longer has`],
      ["control-point-no-device", `Return CO2 (RC) belongs to section "co2", which RTU-2's type no longer has`],
    ]);
  });
});

it("reads the controller from a sensor's own link, which runs the other way", () => {
  const m = plant();
  m.place("ts9", STAT, 0, 40 * FT, 4 * FT, "TS-9");
  // The sensor is the link's source, the controller what it runs to.
  m.ok({ type: "create_service_link", linkId: "signal-ts9", adapter: "controls", sourceId: "ts9", sourcePort: "controls", role: "control_signal", members: [{ elementId: "panel2", connector: "controls" }], design: { mechanical: { kind: "signal" } } } as unknown as Command);
  m.ok(create({ id: "p-ts9", hostId: "ts9", name: "Space temperature", tag: "ZT9", type: "AI", terminal: "AI-1" }));
  expect(listed(m.head).get("p-ts9")).toMatchObject({ DEVICE: "TS-9", CONTROLLER: "RP-2" });
  m.ok(set("p-ts9", { [POINT_REF.link]: "signal-ts9" }));
  expect(listed(m.head).get("p-ts9")).toMatchObject({ CONTROLLER: "RP-2" });
  expect(findings(m.head).filter(([, , message]) => /ZT9|TS-9/.test(message ?? ""))).toEqual([]);
});

describe("starter points", () => {
  it("come from the sections the unit has, counted from its own data, and claim no setpoint or terminal", () => {
    const m = plant();
    const starter = starterPointsOf(m.head.elements, m.part("rtu1"));
    expect(starter.map((p) => p.key)).toEqual([
      "oa_damper.command", "oa_damper.position", "smoke.alarm", "co2.value", "humidity.value", "return_temp.value",
      "supply_fan.start", "supply_fan.speed_2", "supply_fan.proof", "heat.stage_1", "heat.stage_2",
      "unit.occupied", "unit.heating_setpoint", "unit.alarm",
    ]);
    expect(starter.filter((p) => p.setpoint || p.terminal || p.network)).toEqual([]);
    m.place("v1", PLAIN_RTU, 0, 60 * FT, 12 * FT, "V-1");
    // No damper, sensor, heat or second speed: no point for them, and no heating setpoint.
    expect(starterPointsOf(m.head.elements, m.part("v1")).map((p) => p.key)).toEqual(["supply_fan.start", "supply_fan.proof", "unit.occupied", "unit.alarm"]);
    expect(starterPointsOf(m.head.elements, m.part("os1"))).toEqual([]);
  });
});

describe("control point values", () => {
  it("edit from the schedule cell, and the drawing follows; a derived cell says why it can't be typed in", () => {
    const m = plant();
    const open = () => openSchedule(m.head, CONTROL_POINTS_LIST, { viewId: "points", revision: m.head.revision, registry: fieldProviderRegistry() });
    const session = open();
    const rows = session.rows();
    const rowKey = rows.rowKeys[rows.elementIds.indexOf(asElementId("p-ef1"))]!;
    const edit = session.planEdit({ rowKey, columnId: POINT.tag, value: "EF1-S" });
    if (!edit.ok) throw new Error(edit.reason);
    for (const c of edit.commands) m.ok(c);
    expect(listed(m.head).get("p-ef1")).toMatchObject({ MARK: "EF1-S" });
    expect(texts(drawing(m.head))).toEqual(expect.arrayContaining(["EF1-S", "EF1-S interlocked to any of RTU-1 SF1-R, RTU-2 SF2-R"]));
    expect(open().planEdit({ rowKey, columnId: "control.controller", value: "RP-2" })).toMatchObject({ ok: false, reason: expect.stringMatching(/other end of its control link/) });
  });

  it("refuse a type, device, section, link or interlock that doesn't exist, in plain words", () => {
    const m = plant();
    expect(m.refused(set("p-zat", { [POINT.type]: "XX" }))).toMatch(/Point type is one of AI, AO, BI, BO, AV, BV, MSV/);
    expect(m.refused(set("p-zat", { [POINT.name]: " " }))).toMatch(/needs a name/);
    expect(m.refused(set("p-zat", { [POINT_REF.host]: "lvl-1" }))).toMatch(/belongs to a placed device/);
    expect(m.refused(set("p-zat", { [POINT_REF.link]: "ef1" }))).toMatch(/not a control link/);
    expect(m.refused(set("p-ef1", { [POINT_REF.interlock]: "p-ef1" }))).toMatch(/can't be interlocked to itself/);
    expect(m.refused(create({ id: "x", hostId: "ef1", sectionId: "heat", name: "Heat", type: "BO" }))).toMatch(/EF-1 has no section "heat" \(its sections are fan\)/);
    expect(m.refused(create({ id: "p-zat", hostId: "ef1", name: "Again", type: "BO" }))).toMatch(/already exists/);
  });
});

describe("a real unit's size", () => {
  it("lists seventy points a unit for eight units, tags only the ones asked for, and splits by system", () => {
    const m = new K15Model();
    for (let u = 1; u <= 8; u += 1) {
      m.place(`u${u}`, RTU, u * 20 * FT, 0, 12 * FT, `RTU-${u}`);
      const network = Array.from({ length: 56 }, (_, i): ControlPointInput => ({
        id: `u${u}.n${i}`, hostId: `u${u}`, name: `Network value ${i + 1}`, tag: `NV${i + 1}`, type: i % 3 === 0 ? "BV" : "AV", network: `AV:${1000 + i}`, access: i % 2 ? "Read" : "Read/write", group: "commissioning",
        notes: "A long note about what the value means, how it is reached and who changes it during commissioning, kept whole on the points list and off the drawing.",
      }));
      m.ok(create(...starterPointsOf(m.head.elements, m.part(`u${u}`)).map(({ key, ...p }) => ({ ...p, id: `u${u}.${key}`, hostId: `u${u}` })), ...network));
    }
    expect(listed(m.head).size).toBe(8 * 70);
    const core = { ...CONTROL_POINTS_LIST, filters: [{ path: POINT.group, op: "equals" as const, value: "core" }] };
    expect(listed(m.head, core).size).toBe(8 * 14);
    const oneSystem = { ...CONTROL_POINTS_LIST, filters: [{ path: "control.system_id", op: "equals" as const, value: "u3" }] };
    m.ok({ type: "set_parameters", id: "u3", scope: "instance", values: {}, mark: "RTU-33" });
    const third = listed(m.head, oneSystem);
    expect(third.size).toBe(70);
    expect(new Set([...third.values()].map((r) => r.SYSTEM))).toEqual(new Set(["RTU-33"]));
    expect(taggedIds(drawing(m.head), m.head)).toHaveLength(8 * 11);
    expect(findings(m.head)).toEqual([]);
  });
});

describe("the drawn tags", () => {
  type P = { readonly x: number; readonly y: number };
  const boxOf = (points: readonly P[]) => ({ x0: Math.min(...points.map((p) => p.x)), x1: Math.max(...points.map((p) => p.x)), y0: Math.min(...points.map((p) => p.y)), y1: Math.max(...points.map((p) => p.y)) });
  type Box = ReturnType<typeof boxOf>;
  const overlap = (a: Box, b: Box): boolean => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 0.01 && Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > 0.01;

  const laidOut = (model: ModelState, hints: DiagramHints) => {
    const graph = hvacSystemSchematicGraph(model.elements, hints);
    return layoutHvacSystemSchematic({ elements: model.elements, graph, roots: graph.roots, hints });
  };

  it.each([
    ["as laid out", {}],
    ["with the units' internals hidden", { showInternalSections: false }],
  ] as [string, DiagramHints][])("%s: overlap no other tag and no cabinet, and no signal line runs through one or along another", (_, hints) => {
    const { items, nodes } = laidOut(plant().head, hints);
    const tags = items.flatMap((i) => (i.shape === "polyline" && i.closed && i.nodeId.startsWith("piece:point:") ? [boxOf(i.points)] : []));
    expect(tags).toHaveLength(taggedPoints(plant().head.elements).length);
    tags.forEach((a, i) => tags.slice(i + 1).forEach((b) => expect(overlap(a, b)).toBe(false)));
    // Each cabinet's own outline, the largest box its node draws.
    const cabinets = nodes.flatMap((n) => {
      const boxes = items.flatMap((i) => (i.nodeId === n.id && i.shape === "polyline" && i.closed ? [boxOf(i.points)] : []));
      const biggest = boxes.sort((a, b) => (b.x1 - b.x0) * (b.y1 - b.y0) - (a.x1 - a.x0) * (a.y1 - a.y0))[0];
      return biggest ? [biggest] : [];
    });
    expect(cabinets.length).toBeGreaterThanOrEqual(6);
    for (const c of cabinets) for (const t of tags) expect(overlap(c, t)).toBe(false);

    const segments = items.flatMap((i) => (i.shape === "polyline" && !i.closed && /^piece:(point|control):/.test(i.nodeId) ? i.points.slice(1).map((b, k) => ({ net: i.nodeId, a: i.points[k]!, b })) : []));
    expect(segments.length).toBeGreaterThan(20);
    for (const s of segments) {
      expect(s.a.x === s.b.x || s.a.y === s.b.y).toBe(true);
      const at = boxOf([s.a, s.b]);
      for (const t of [...tags, ...(hints.pins ? [] : cabinets)]) expect(at.x1 > t.x0 + 0.01 && at.x0 < t.x1 - 0.01 && at.y1 > t.y0 + 0.01 && at.y0 < t.y1 - 0.01).toBe(false);
    }
    // Two signals never share a stretch of line: they would read as one wire.
    const nets = segments.filter((s) => s.net.startsWith("piece:control:"));
    for (const [i, s] of nets.entries()) {
      for (const o of nets.slice(i + 1)) {
        if (o.net === s.net) continue;
        const [p, q] = [boxOf([s.a, s.b]), boxOf([o.a, o.b])];
        const sameLine = (p.x0 === p.x1 && q.x0 === q.x1 && p.x0 === q.x0 && Math.min(p.y1, q.y1) - Math.max(p.y0, q.y0) > 0.01) || (p.y0 === p.y1 && q.y0 === q.y1 && p.y0 === q.y0 && Math.min(p.x1, q.x1) - Math.max(p.x0, q.x0) > 0.01);
        expect(sameLine).toBe(false);
      }
    }
  });

  it("go with a unit the engineer drags, still joined to their controller", () => {
    const m = plant();
    const pins = { ef1: { dx: 30, dy: -12 } };
    const tagAt = (hints: DiagramHints) => {
      const { items } = laidOut(m.head, hints);
      const box = items.flatMap((i) => (i.shape === "polyline" && i.closed && i.nodeId === "piece:point:p-ef1" ? [boxOf(i.points)] : []))[0]!;
      const joins = items.some((i) => i.shape === "polyline" && !i.closed && i.nodeId === "piece:control:panel" && i.points.some((p) => Math.abs(p.x - (box.x0 + box.x1) / 2) < 0.02 && Math.abs(p.y - box.y0) < 0.02));
      return { box, joins };
    };
    const [before, after] = [tagAt({}), tagAt({ pins })];
    expect(after.box.x0 - before.box.x0).toBeCloseTo(30, 1);
    expect(after.box.y0 - before.box.y0).toBeCloseTo(-12, 1);
    expect([before.joins, after.joins]).toEqual([true, true]);
  });

  it("hang from each section's place in a taller cutaway, below its lowest edge", () => {
    const m = plant();
    // Two decks, as a detailed cutaway stacks them: the sensors over the fan and the coil.
    const box = (sectionId: string, x: number, y: number, role = "sensor") => ({ sectionId, name: sectionId, role, min: { x: x - 10, y: y - 20 }, max: { x: x + 10, y: y + 20 }, center: { x, y } });
    const cutaway = (heightMm: number) => ({
      items: [], widthMm: 160, heightMm, bounds: { min: { x: -80, y: -heightMm / 2 }, max: { x: 80, y: heightMm / 2 } }, ports: new Map(),
      sectionBoxes: [box("smoke", -60, 25), box("co2", -40, 25), box("humidity", -20, 25), box("return_temp", 0, 25), box("oa_damper", -60, -25, "damper"), box("supply_fan", 0, -25, "fan"), box("heat", 30, -25, "heating_coil"), box("controller", 65, 0, "controls")],
    });
    const drawn = (heightMm: number) => {
      const composed = new Map([["rtu1", cutaway(heightMm)]]);
      const rails = tagRailsOf(m.head.elements, new Set(["rtu1"]), (id) => composed.get(id) ?? null);
      const { items } = drawControlTags(m.head.elements, { rails, composed, bandIds: new Set(), inner: new Map(), laneBaseY: heightMm / 2 + 12, lowestY: -heightMm / 2, leftX: -80, movedBy: () => undefined });
      return items.flatMap((i) => (i.shape === "polyline" ? [{ id: i.nodeId, closed: i.closed === true, points: i.points }] : []));
    };
    const tall = drawn(100);
    const tags = tall.filter((i) => i.closed).map((i) => boxOf(i.points));
    expect(tags.length).toBeGreaterThan(8);
    for (const t of tags) expect(t.y1).toBeLessThan(-50);
    tags.forEach((a, i) => tags.slice(i + 1).forEach((b) => expect(overlap(a, b)).toBe(false)));
    // The leader leaves the cutaway under the section its point belongs to, whichever deck that is.
    const leaves = (id: string) => tall.filter((i) => !i.closed && i.id === `piece:point:${id}`).flatMap((i) => i.points).find((p) => p.y === -50)?.x;
    expect(leaves("rtu1.oa_damper.command")).toBeCloseTo(-60, 0);
    expect(leaves("rtu1.heat.stage_1")).toBeCloseTo(30, 0);
    // A taller unit moves its tags down by just as much and changes nothing else.
    const shifted = drawn(140).map((i) => i.points.map((p) => ({ x: p.x, y: Math.round((p.y + 20) * 100) / 100 })));
    expect(shifted).toEqual(tall.map((i) => i.points.map((p) => ({ x: p.x, y: Math.round(p.y * 100) / 100 }))));
  });

  it("go away with the controls layer", () => {
    const m = plant();
    expect(laidOut(m.head, { showControls: false }).items.some((i) => /^piece:(point|control):/.test(i.nodeId))).toBe(false);
  });
});
