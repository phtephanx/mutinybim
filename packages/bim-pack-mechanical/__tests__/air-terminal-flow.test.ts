/** @jest-environment node */
import {
  asElementId, fieldProviderRegistry, type BimElement, type PartConnector,
  type PartInstance, type PartTypeDefinition, type PartTypeElement, type RunSegment,
} from "@permitzip/bim-kernel";
import { buildRowSet } from "@permitzip/bim-kernel/schedules";
import { fromSI, qty, to } from "@permitzip/bim-units";
import { FT, IN, K15Model, lib } from "../../bim-kernel/__tests__/k15-fixtures";
import { AIR_DEVICE_SCHEDULE, resolveAirTerminalFlow, type Terminal } from "../src";
import { createDemoModel } from "../src/seed";

const base = { version: 1, authoredRev: {} };
const cfm = (value: number) => qty("flow_air", value, "cfm");
const scheduleParam = { name: "cfm", label: "CFM", kind: "number", unit: "cfm" } as const;
const airflow = { ...scheduleParam, name: "airflow" };

function duct(id: string, systemKind: string, flow?: PartConnector["flow"]): PartConnector {
  return {
    id, label: id, domain: "duct", systemKind, flow, position: [0, 0, 150], direction: [0, 0, 1],
    shape: "round", diameter: 8 * IN,
  };
}

type Definition = Partial<PartTypeDefinition> & Pick<PartTypeDefinition, "connectors">;

// Use direct records so incomplete or invalid imports can also be checked.
function fixture(def: Definition, values: PartInstance["values"] = {}) {
  const type: PartTypeElement = {
    ...base, id: asElementId("custom"), kind: "part_type",
    definition: {
      familyName: "Custom terminal", typeName: "Test", category: "air_terminal",
      typeParams: [], typeValues: {}, instanceParams: [], geometry: [], symbol: [], tagFields: [],
      source: { kind: "builtin", libraryVersion: "test" }, ...def,
    },
  };
  const part: PartInstance = {
    ...base, id: asElementId("terminal"), kind: "part", typeId: type.id, levelId: asElementId("lvl-1"),
    position: { x: 0, y: 0 }, offsetMm: 8 * FT, rotationDeg: 0, mark: "T-1", values,
  };
  return { [type.id]: type, [part.id]: part };
}

function resolve(def: Definition, values?: PartInstance["values"]) {
  return resolveAirTerminalFlow(fixture(def, values), "terminal");
}

describe("placed air terminals", () => {
  const power: PartConnector = {
    id: "power", label: "Power", domain: "electrical", systemKind: "power",
    position: [0, 0, 200], direction: [0, 0, 1], shape: "none", flow: 1200,
  };
  const broken = { formula: "missing_param * 2" };

  it("evaluates custom bindings and formulas in duct order without changing the model", () => {
    const elements = fixture({
      typeParams: [{ ...airflow, name: "base_cfm" }], typeValues: { base_cfm: 200 },
      instanceParams: [
        { name: "fraction", label: "Fraction", kind: "number", default: 0.75 },
        { ...airflow, name: "design_flow", default: 200 },
        { ...airflow, name: "derived_cfm", formula: "base_cfm * fraction + 0.5" },
      ],
      connectors: [
        duct("scaled", "supply_air", { param: "design_flow", scale: 0.5, add: 12.5 }),
        power,
        duct("expr", "supply_air", { formula: "base_cfm * fraction" }),
        duct("param_formula", "supply_air", { param: "derived_cfm" }),
      ],
    }, { fraction: 1.125 });
    const before = structuredClone(elements);
    const res = resolveAirTerminalFlow(elements, "terminal");
    expect(elements).toEqual(before);
    expect(res).toMatchObject({ usable: true, hasMixedRoles: false, connectors: [
      { connectorId: "scaled", flowM3s: cfm(112.5) },
      { connectorId: "expr", flowM3s: cfm(225) },
      { connectorId: "param_formula", flowM3s: cfm(225.5) },
    ] });
  });

  it.each([true, false])("evaluates a boolean binding with open = %s", (open) => {
    const res = resolve({
      instanceParams: [{ name: "open", label: "Open", kind: "boolean" }],
      connectors: [duct("neck", "supply_air", { param: "open", scale: 150 })],
    }, { open });
    expect(res).toMatchObject({
      usable: true, connectors: [{ flowStatus: open ? "present" : "zero", flowM3s: cfm(open ? 150 : 0) }],
    });
  });

  it("applies an offset to false but never to a missing boolean", () => {
    const def: Definition = {
      instanceParams: [{ name: "open", label: "Open", kind: "boolean" }],
      connectors: [duct("neck", "supply_air", { param: "open", scale: 150, add: 10 })],
    };
    expect(resolve(def, { open: false })).toMatchObject({ usable: true, connectors: [{ flowM3s: cfm(10) }] });
    expect(resolve(def)).toMatchObject({
      usable: false, connectors: [{ flowStatus: "missing", flowM3s: null }], issues: [{ code: "missing_flow" }],
    });
  });

  it("distinguishes literal, calculated and bound zero from a missing input with an offset", () => {
    const res = resolve({
      instanceParams: [airflow, { ...airflow, name: "absent" }],
      connectors: [
        duct("literal", "exhaust_air", 0),
        duct("calculated", "supply_air", { formula: "300 * airflow" }),
        duct("bound", "return_air", { param: "airflow" }),
        duct("unset", "exhaust_air", { param: "absent", add: 10 }),
      ],
    }, { airflow: 0 });
    expect(res.usable).toBe(false);
    for (const flow of res.connectors.slice(0, 3)) {
      expect(flow).toMatchObject({ flowStatus: "zero", flowM3s: 0, flowSource: "connector" });
    }
    expect(res.connectors[3]).toMatchObject({ flowStatus: "missing", flowM3s: null, flowSource: null });
    expect(res.issues).toMatchObject([{ code: "missing_flow", connectorId: "unset" }]);
  });

  it.each(["closed", NaN, Infinity, -5])("rejects invalid airflow %s", (value) => {
    const res = resolve({ instanceParams: [airflow], connectors: [duct("sa", "supply_air", { param: "airflow" })] }, { airflow: value });
    expect(res).toMatchObject({ usable: false, connectors: [{ flowStatus: "invalid", flowM3s: null }], issues: [{ code: "invalid_flow" }] });
  });

  it("keeps valid siblings when a duct formula fails and ignores unrelated electrical errors", () => {
    const supply = duct("sa", "supply_air", 200);
    expect(resolve({ connectors: [supply, { ...power, flow: broken }] })).toMatchObject({
      usable: true, connectors: [{ connectorId: "sa", flowM3s: cfm(200) }], issues: [],
    });
    expect(resolve({ connectors: [supply, duct("ra", "return_air", broken)] })).toMatchObject({
      usable: false, connectors: [{ flowM3s: cfm(200) }, { flowStatus: "invalid", flowM3s: null }],
      issues: [{ code: "connector_resolution_failed", connectorId: "ra" }],
    });
    expect(resolve({ connectors: [duct("sa", "supply_air", { formula: "0 - 10" })] }).issues).toMatchObject([{ code: "invalid_flow" }]);
  });

  it("identifies a failed connector expression without assuming airflow caused it", () => {
    const res = resolve({ connectors: [{ ...duct("sa", "supply_air", 150), diameter: broken }] });
    expect(res.issues).toMatchObject([{ code: "connector_resolution_failed", connectorId: "sa" }]);
    expect(res.issues[0]?.message).toContain('connector "sa"');
    expect(res.issues[0]?.message).toContain("missing_param");
  });

  it("preserves each role, source and direction on a mixed device", () => {
    const res = resolve({ connectors: [
      { ...duct("sa", "supply_air", 200), flowDirection: "in" },
      { ...duct("ra", "return_air", 180), flowDirection: "out" },
    ] });
    expect(res).toMatchObject({
      usable: true, hasMixedRoles: true, hasUnknownRole: false, systemKinds: ["supply_air", "return_air"],
      connectors: [
        { elementId: "terminal", connectorId: "sa", role: "supply_air", flowM3s: cfm(200), flowDirection: "in" },
        { elementId: "terminal", connectorId: "ra", role: "return_air", flowM3s: cfm(180), flowDirection: "out" },
      ],
    });
  });

  it("keeps unknown role IDs and blocks their use", () => {
    expect(resolve({ connectors: [duct("port", "relief_air", 90)] })).toMatchObject({
      usable: false, hasUnknownRole: true, issues: [{ code: "unknown_role", connectorId: "port" }],
      connectors: [{ systemKind: "relief_air", role: "unknown", flowM3s: cfm(90) }],
    });
  });
});

describe("part-level airflow", () => {
  const neck = duct("inlet", "exhaust_air");
  const mouth = { ...duct("mouth", "exhaust_air"), openAsDesigned: true };

  it.each([50, 0])("applies %s CFM to a bare neck only once", (value) => {
    expect(resolve({ connectors: [neck, mouth] }, { "mechanical.airflow": value })).toMatchObject({
      usable: true, connectors: [
        { flowStatus: value ? "present" : "zero", flowM3s: cfm(value), flowSource: "mechanical_airflow" },
        { flowStatus: "missing", flowM3s: null, openAsDesigned: true },
      ],
    });
  });

  it("distinguishes a missing load from invalid data and converts a compatible parameter", () => {
    expect(resolve({ connectors: [neck] })).toMatchObject({ usable: false, issues: [{ code: "missing_flow" }] });
    for (const bad of [NaN, Infinity]) {
      expect(resolve({ connectors: [neck] }, { "mechanical.airflow": bad })).toMatchObject({
        usable: false, issues: [{ code: "invalid_flow" }], connectors: [{ flowStatus: "invalid" }],
      });
    }
    const metric = resolve({ connectors: [neck], instanceParams: [{ ...airflow, unit: "L/s", default: 100 }] });
    expect(metric).toMatchObject({ usable: true, connectors: [{ flowSource: "pack_parameter" }] });
    expect(to(metric.connectors[0]!.flowM3s!, "L/s")).toBeCloseTo(100, 8);
  });

  it.each([
    ["builtin:wall-cap-4@1", "inlet", "exhaust_air", 50],
    ["builtin:intake-hood-6@1", "outlet", "outside_air", 100],
  ] as const)("allows the open mouth on %s", (id, connectorId, role, flow) => {
    expect(resolve(lib(id).definition)).toMatchObject({ usable: true, connectors: [
      { connectorId, role, flowM3s: cfm(flow) },
      { connectorId: "mouth", role, flowStatus: "missing", flowM3s: null, openAsDesigned: true },
    ] });
  });

  it("requests flow only for the neck, even when the open mouth also has no value", () => {
    expect(resolve({ connectors: [neck, mouth] })).toMatchObject({
      usable: false, issues: [{ code: "missing_flow", connectorId: "inlet" }],
    });
    expect(resolve({ connectors: [mouth] })).toMatchObject({ usable: false, issues: [{ code: "missing_flow" }] });
  });

  it("reports an invalid shared load once, without assigning it to either neck", () => {
    const res = resolve({ connectors: [neck, duct("ra", "return_air")] }, { "mechanical.airflow": NaN });
    expect(res).toMatchObject({
      usable: false, connectors: [{ flowM3s: null }, { flowM3s: null }],
      issues: [{ code: "invalid_flow", message: expect.stringContaining("NaN") }],
    });
    expect(res.issues[0]?.connectorId).toBeUndefined();
  });

  it("never distributes a part load among multiple necks or fills gaps in partial bindings", () => {
    const values = { "mechanical.airflow": 90 };
    expect(resolve({ connectors: [neck, duct("ra", "return_air")] }, values)).toMatchObject({
      usable: false, connectors: [{ flowStatus: "missing" }, { flowStatus: "missing" }], issues: [{ code: "ambiguous_pack_airflow" }],
    });
    expect(resolve({ connectors: [duct("sa", "supply_air", 150), neck] }, values)).toMatchObject({
      usable: false, connectors: [{ flowM3s: cfm(150) }, { flowStatus: "missing", flowM3s: null }],
      issues: [{ code: "missing_flow", connectorId: "inlet" }],
    });
  });
});

describe("explicit schedule CFM", () => {
  const neck = duct("neck", "supply_air", 150);
  const def = { connectors: [neck], instanceParams: [{ ...scheduleParam, default: 200 }] };

  it("reports both values and their sources for a single conflicting neck", () => {
    const res = resolve(def);
    expect(res).toMatchObject({
      usable: false, explicitScheduleFlow: { flowM3s: cfm(200), source: "param_default" },
      scheduleConflict: { connectorId: "neck", scheduleFlowM3s: cfm(200), connectorFlowM3s: cfm(150), scheduleSource: "param_default" },
      issues: [{ code: "schedule_flow_conflict", connectorId: "neck" }],
    });
    expect(res.issues[0]?.message).toContain("200 CFM");
    expect(res.issues[0]?.message).toContain("150 CFM");
    expect(resolve({ connectors: [neck], typeParams: [scheduleParam], typeValues: { cfm: 180 } }).scheduleConflict)
      .toMatchObject({ scheduleSource: "type_value", scheduleFlowM3s: cfm(180), connectorFlowM3s: cfm(150) });
    expect(resolve({ ...def, connectors: [duct("neck", "exhaust_air")] }, { "mechanical.airflow": 100 }).scheduleConflict)
      .toMatchObject({ scheduleFlowM3s: cfm(200), connectorFlowM3s: cfm(100) });
  });

  it("keeps fractional differences and zero but tolerates unit conversion noise", () => {
    expect(resolve({ ...def, connectors: [duct("neck", "supply_air", 225.5)] }, { cfm: 225 }).scheduleConflict)
      .toMatchObject({ scheduleSource: "instance_param", scheduleFlowM3s: cfm(225), connectorFlowM3s: cfm(225.5) });
    expect(resolve(def, { cfm: 0 }).usable).toBe(false);
    expect(resolve(def, { cfm: 150 + 5e-7 })).toMatchObject({ usable: true, scheduleConflict: null });
    expect(resolve(def, { cfm: 150 + 2e-6 }).scheduleConflict).not.toBeNull();
  });

  it.each(["150 CFM", NaN, Infinity, -1])("rejects %s without parsing display text", (value) => {
    expect(resolve(def, { cfm: value })).toMatchObject({
      usable: false, explicitScheduleFlow: null, issues: [{ code: "invalid_schedule_flow" }],
    });
  });

  function checkSchedule(definition: Definition, values: PartInstance["values"], expected: number) {
    const head = new K15Model().head;
    const elements = { ...head.elements, ...fixture(definition, values) };
    const rows = buildRowSet({ ...head, elements }, AIR_DEVICE_SCHEDULE, {
      viewId: "v1", revision: head.revision, registry: fieldProviderRegistry(),
    });
    const col = rows.values.get("cfm");
    if (col?.type !== "quantity") throw new Error("Expected numeric CFM rows");
    expect(fromSI(col.values[rows.elementIds.indexOf("terminal")]!, "cfm")).toBeCloseTo(expected, 8);
    return resolveAirTerminalFlow(elements, "terminal");
  }

  it("matches the schedule when an instance default or edit overrides a type value", () => {
    const typed = { ...def, typeParams: [scheduleParam], typeValues: { cfm: 180 } };
    expect(checkSchedule(typed, {}, 200).explicitScheduleFlow).toEqual({ source: "param_default", flowM3s: cfm(200) });
    expect(checkSchedule(typed, { cfm: 150 }, 150)).toMatchObject({
      usable: true, explicitScheduleFlow: { source: "instance_param", flowM3s: cfm(150) }, scheduleConflict: null,
    });
    expect(checkSchedule({ ...typed, instanceParams: [scheduleParam] }, {}, 180).explicitScheduleFlow)
      .toEqual({ source: "type_value", flowM3s: cfm(180) });
  });

  it("uses the schedule's CFM column unit even when a custom cfm parameter declares another unit", () => {
    const custom: Definition = { ...def, instanceParams: [{ ...scheduleParam, unit: "L/s", default: 150 }] };
    expect(checkSchedule(custom, {}, 150)).toMatchObject({ usable: true, explicitScheduleFlow: { flowM3s: cfm(150) } });
  });

  it("checks a sole connector or the only active neck alongside an open mouth", () => {
    const mouth = { ...duct("mouth", "supply_air", 150), openAsDesigned: true };
    expect(resolve({ ...def, connectors: [mouth] }).scheduleConflict?.connectorId).toBe("mouth");
    expect(resolve({ ...def, connectors: [neck, mouth] }).scheduleConflict?.connectorId).toBe("neck");
  });

  it.each([true, false])("matches the numeric schedule for a formula parameter with default = %s", (hasDefault) => {
    const param = hasDefault ? { ...scheduleParam, formula: "150", default: 200 } : { ...scheduleParam, formula: "200" };
    const res = checkSchedule({ connectors: [neck], instanceParams: [param] }, {}, hasDefault ? 200 : 150);
    expect(res.usable).toBe(!hasDefault);
    if (hasDefault) expect(res.scheduleConflict).toMatchObject({ scheduleFlowM3s: cfm(200), connectorFlowM3s: cfm(150) });
    else expect(res).toMatchObject({ explicitScheduleFlow: null, scheduleConflict: null });
  });

  it("accepts a matching binding and never compares an aggregate against just one of multiple necks", () => {
    const agreed = resolve({ ...def, connectors: [duct("sa", "supply_air", { param: "cfm" })] }, { cfm: 225.5 });
    expect(agreed).toMatchObject({ usable: true, scheduleConflict: null, issues: [] });
    const multi = resolve({ ...def, connectors: [duct("a", "supply_air", 100), duct("b", "supply_air", 100)] });
    expect(multi).toMatchObject({ usable: true, scheduleConflict: null });
  });
});

describe("native terminals", () => {
  const terminal: Terminal = {
    ...base, id: asElementId("sd"), kind: "terminal", systemClass: "supply", mark: "SD",
    typeName: "Diffuser", position: { x: 0, y: 0 }, anchored: true,
  };

  function native(fields: Partial<Terminal>) {
    return resolveAirTerminalFlow({ sd: { ...terminal, ...fields } }, "sd");
  }

  it.each([
    ["supply", "supply_air"], ["return", "return_air"], ["exhaust", "exhaust_air"],
  ] as const)("reads the %s role from the system class with either storage format", (systemClass, role) => {
    for (const value of [0, 175.5]) {
      const flow = {
        elementId: "sd", connectorId: null, role, systemKind: role, flowStatus: value === 0 ? "zero" : "present", flowM3s: cfm(value),
      };
      const valid = { sourceKind: "native_terminal", usable: true, hasUnknownRole: false, issues: [] };
      expect(native({ systemClass, cfm: value })).toMatchObject({ ...valid, connectors: [{ ...flow, flowSource: "legacy_cfm" }] });
      expect(native({ systemClass, service: "air", values: { "mechanical.airflow": value } })).toMatchObject({
        ...valid, connectors: [{ ...flow, flowSource: "mechanical_airflow" }],
      });
    }
  });

  it("flags missing or unfamiliar roles independently of the flow and rejects water", () => {
    for (const raw of [undefined, "", "outside", "unrecognized"]) {
      expect(native({ systemClass: raw as Terminal["systemClass"], cfm: 150 })).toMatchObject({
        usable: false, hasUnknownRole: true, connectors: [{ role: "unknown", systemKind: raw || "air", flowM3s: cfm(150) }],
        issues: [{ code: "unknown_role", message: expect.stringContaining("supply, return or exhaust") }],
      });
    }
    expect(native({})).toMatchObject({
      usable: false, connectors: [{ flowStatus: "missing", flowM3s: null, flowSource: null }], issues: [{ code: "missing_flow" }],
    });
    expect(native({ service: "water", cfm: 150 })).toMatchObject({ usable: false, excludedReason: "non_air_terminal", connectors: [] });
  });

  it("uses legacy precedence only when both fields agree", () => {
    const values = { "mechanical.airflow": 200 };
    expect(native({ cfm: 200, values })).toMatchObject({
      usable: true, connectors: [{ flowSource: "legacy_cfm", flowM3s: cfm(200) }], issues: [],
    });
    const conflict = native({ cfm: 100, values });
    expect(conflict).toMatchObject({
      usable: false, connectors: [{ flowStatus: "invalid", flowM3s: null, flowSource: null }], issues: [{ code: "native_storage_conflict" }],
    });
    expect(conflict.issues[0]?.message).toContain("100 CFM");
    expect(conflict.issues[0]?.message).toContain("200 CFM");
  });

  it.each([
    [150, -10, "mechanical_airflow"],
    [-10, 150, "legacy_cfm"],
    [-10, NaN, null],
  ] as const)("attributes invalid native data with legacy %s and current %s", (legacy, current, flowSource) => {
    expect(native({ cfm: legacy, values: { "mechanical.airflow": current } })).toMatchObject({
      usable: false, connectors: [{ flowStatus: "invalid", flowM3s: null, flowSource }], issues: [{ code: "invalid_flow" }],
    });
  });

  it.each(["150", -10, NaN, Infinity])("rejects invalid stored airflow %s", (value) => {
    const invalid = { flowStatus: "invalid", flowM3s: null };
    expect(native({ cfm: value as number })).toMatchObject({
      usable: false, connectors: [{ ...invalid, flowSource: "legacy_cfm" }], issues: [{ code: "invalid_flow" }],
    });
    expect(native({ values: { "mechanical.airflow": value } })).toMatchObject({
      usable: false, connectors: [{ ...invalid, flowSource: "mechanical_airflow" }], issues: [{ code: "invalid_flow" }],
    });
  });
});

describe("terminal selection", () => {
  it("excludes propagated duct flows, equipment totals and non-terminal parts", () => {
    const { elements } = createDemoModel();
    expect(resolveAirTerminalFlow(elements, "sd-1")).toMatchObject({ usable: true, connectors: [{ flowM3s: cfm(350) }] });
    expect(resolveAirTerminalFlow(elements, "seg-trunk")).toMatchObject({ usable: false, excludedReason: "duct_run" });
    expect(resolveAirTerminalFlow(elements, "ahu-1")).toMatchObject({ usable: false, excludedReason: "equipment" });
    const run: RunSegment = {
      ...base, id: asElementId("run"), kind: "run_segment", domain: "duct", systemId: asElementId("sys"), levelId: asElementId("lvl"),
      start: { x: 0, y: 0, z: 3000 }, end: { x: 2000, y: 0, z: 3000 }, size: { shape: "round", diameter: 8 * IN },
      links: {}, branches: [], flow: 450,
    };
    expect(resolveAirTerminalFlow({ run }, "run").excludedReason).toBe("duct_run");
    expect(resolveAirTerminalFlow({ run: { ...run, domain: "pipe" } }, "run").excludedReason).toBe("not_air_terminal");
    expect(resolve(lib("builtin:rtu-5-ton@2").definition).excludedReason).toBe("equipment");
    expect(resolve({ category: "duct_accessory", connectors: [duct("in", "supply_air", 150)] }).excludedReason).toBe("not_air_terminal");
  });

  it("reports missing records, deleted parts and incomplete definitions", () => {
    const elements = fixture({ connectors: [] });
    const terminal = elements.terminal!;
    const deleted: BimElement & { deleted: boolean } = { ...terminal, deleted: true };
    expect(resolveAirTerminalFlow({}, "terminal")).toMatchObject({ usable: false, sourceKind: "missing", excludedReason: "missing_element" });
    expect(resolveAirTerminalFlow({ terminal: deleted }, "terminal").excludedReason).toBe("deleted");
    expect(resolveAirTerminalFlow({ terminal }, "terminal")).toMatchObject({ usable: false, issues: [{ code: "missing_part_type" }] });
    expect(resolveAirTerminalFlow(elements, "terminal")).toMatchObject({ usable: false, issues: [{ code: "no_duct_connectors" }] });
  });
});
