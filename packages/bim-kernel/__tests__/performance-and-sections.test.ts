// SPDX-License-Identifier: Apache-2.0

import {
  DEFAULT_GROUP_ID,
  DEFAULT_PHASE_ID,
  DEFAULT_SETTINGS,
  LOCKABLE_CATEGORIES,
  ORGANIZATION_ELEMENT_LOCKS_FEATURE,
  ORGANIZATION_PARTITION,
  ORGANIZATION_SETTINGS_ID,
  PARTS_SECTIONS_FEATURE,
  TOOLBAR_LOCKABLE_CATEGORIES,
  VIEW_MARKER_LOCK_CATEGORIES,
  VIEW_MARKER_LOCK_LABELS,
  asElementId,
  asRevision,
  evaluateOperatingSchedule,
  evaluatePerformanceCurve,
  evaluatePerformanceCurve1D,
  evaluatePerformanceCurve2D,
  executeCommand,
  hourlyScheduleMeans,
  isLockableCategory,
  nearestLockableCategory,
  operatingScheduleIssues,
  operatingSchedulePeriods,
  operatingScheduleSchema,
  orderedPartSections,
  sectionFlowTracer,
  sectionFlowSteps,
  organizationOf,
  parsePerformanceCurve,
  partSectionBomLines,
  partSectionIssues,
  partTypeDefinitionSchema,
  partTypeIssues,
  partTypeProtocolFeatures,
  performanceCurveIssues,
  performanceCurveSchema,
  resolveRulePeriods,
  withUpgradePolicy,
  type ModelState,
  type OperatingSchedule,
  type PartSection,
  type PartTypeDefinition,
  type PerformanceCurve,
} from "../src";

function makeMinimalPartType(overrides: Partial<PartTypeDefinition> = {}): PartTypeDefinition {
  return {
    familyName: "Modular Air Handler",
    typeName: "Sample AHU-10K",
    category: "mechanical_equipment",
    typeParams: [],
    typeValues: {},
    instanceParams: [],
    connectors: [
      {
        id: "supply",
        label: "Supply Air",
        domain: "duct",
        systemKind: "supply_air",
        position: [600, 0, 300],
        direction: [1, 0, 0],
        shape: "rect",
        width: 600,
        height: 400,
      },
      {
        id: "return",
        label: "Return Air",
        domain: "duct",
        systemKind: "return_air",
        position: [-600, 0, 300],
        direction: [-1, 0, 0],
        shape: "rect",
        width: 600,
        height: 400,
      },
    ],
    geometry: [{ kind: "box", center: [0, 0, 300], size: [1200, 800, 600] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [1200, 800] }],
    tagFields: ["mark"],
    source: { kind: "builtin", libraryVersion: "1.0.0" },
    ...overrides,
  };
}

function emptyModel(): ModelState {
  return {
    modelId: "m-perf-sections-test",
    revision: asRevision(0),
    elements: {},
    connections: [],
    settings: DEFAULT_SETTINGS,
  };
}

describe("kernel PerformanceCurve primitives (#308)", () => {
  it("evaluates 1D table_lookup with linear interpolation, unsorted points, clamping, and linear extrapolation", () => {
    const clampedCurve: PerformanceCurve = {
      kind: "table_lookup",
      independentVar: "flow_gpm",
      independentUnit: "gpm",
      dependentVar: "head_ft",
      dependentUnit: "ft",
      interpolation: "linear",
      extrapolation: "clamp",
      points: [
        { x: 100, y: 40 },
        { x: 0, y: 60 },
        { x: 50, y: 55 },
      ],
      minY: 35,
      maxY: 58,
    };
    expect(performanceCurveSchema.safeParse(clampedCurve).success).toBe(true);
    expect(performanceCurveIssues(clampedCurve)).toEqual([]);

    // Midpoint between (0, 60) and (50, 55) is 57.5
    expect(evaluatePerformanceCurve1D(clampedCurve, 25)).toBeCloseTo(57.5, 6);
    // Clamped below 0 -> raw 60, output clamped by maxY = 58
    expect(evaluatePerformanceCurve1D(clampedCurve, -10)).toBeCloseTo(58, 6);
    // Clamped above 100 -> 40
    expect(evaluatePerformanceCurve1D(clampedCurve, 150)).toBeCloseTo(40, 6);

    const extrapCurve: PerformanceCurve = {
      kind: "table_lookup",
      independentVar: "flow_gpm",
      dependentVar: "head_ft",
      interpolation: "linear",
      extrapolation: "linear",
      points: [
        { x: 0, y: 60 },
        { x: 50, y: 50 },
        { x: 100, y: 30 },
      ],
    };
    // Extrapolating above 100 with last segment slope (-20 / 50 = -0.4): 30 + 25 * (-0.4) = 20
    expect(evaluatePerformanceCurve(extrapCurve, 125)).toBeCloseTo(20, 6);
    // Extrapolating below 0 with first segment slope (-10 / 50 = -0.2): 60 + (-10) * (-0.2) = 62
    expect(evaluatePerformanceCurve(extrapCurve, -10)).toBeCloseTo(62, 6);
    expect(evaluatePerformanceCurve1D(extrapCurve, Number.NaN)).toBeNull();
  });

  it("evaluates 1D table_lookup with Fritsch-Carlson monotone cubic interpolation", () => {
    const cubicLookup: PerformanceCurve = {
      kind: "table_lookup",
      independentVar: "part_load_ratio",
      dependentVar: "power_fraction",
      interpolation: "cubic",
      extrapolation: "linear",
      points: [
        { x: 0.0, y: 0.0 },
        { x: 0.25, y: 0.1 },
        { x: 0.5, y: 0.3 },
        { x: 0.75, y: 0.6 },
        { x: 1.0, y: 1.0 },
      ],
    };
    // Exact knot preservation
    expect(evaluatePerformanceCurve1D(cubicLookup, 0.5)).toBeCloseTo(0.3, 6);
    expect(evaluatePerformanceCurve1D(cubicLookup, 1.0)).toBeCloseTo(1.0, 6);
    // Monotone increase across interior interval (0.5, 0.75)
    const v1 = evaluatePerformanceCurve1D(cubicLookup, 0.55)!;
    const v2 = evaluatePerformanceCurve1D(cubicLookup, 0.625)!;
    const v3 = evaluatePerformanceCurve1D(cubicLookup, 0.7)!;
    expect(v1).toBeGreaterThan(0.3);
    expect(v2).toBeGreaterThan(v1);
    expect(v3).toBeGreaterThan(v2);
    expect(v3).toBeLessThan(0.6);
    // Linear extrapolation past upper knot: slope (1.0 - 0.6) / 0.25 = 1.6 -> at 1.1: 1.16
    expect(evaluatePerformanceCurve1D(cubicLookup, 1.1)).toBeCloseTo(1.16, 6);
  });

  it("evaluates 2D and 3D table_lookup_nd grids accurately", () => {
    // 2D bilinear table: f(x, y) = 2*x + 3*y
    const table2D: PerformanceCurve = {
      kind: "table_lookup_nd",
      axes: [
        { variable: "entering_wb_c", unit: "degC", values: [15, 25] },
        { variable: "outdoor_db_c", unit: "degC", values: [20, 40] },
      ],
      dependentVar: "capacity_ratio",
      values: [
        2 * 15 + 3 * 20, // (15, 20) = 90
        2 * 15 + 3 * 40, // (15, 40) = 150
        2 * 25 + 3 * 20, // (25, 20) = 110
        2 * 25 + 3 * 40, // (25, 40) = 170
      ],
    };
    expect(performanceCurveIssues(table2D)).toEqual([]);
    expect(evaluatePerformanceCurve2D(table2D, 20, 30)).toBeCloseTo(2 * 20 + 3 * 30, 6);
    expect(evaluatePerformanceCurve(table2D, [20, 30])).toBeCloseTo(130, 6);
    // Clamped outside grid
    expect(evaluatePerformanceCurve2D(table2D, 5, 60)).toBeCloseTo(150, 6);
    // Wrong coordinate dimensionality returns null
    expect(evaluatePerformanceCurve(table2D, [20, 30, 10])).toBeNull();

    // 3D trilinear table: f(x, y, z) = x + 10*y + 100*z
    const xs = [0, 2];
    const ys = [0, 4];
    const zs = [0, 6];
    const values3D: number[] = [];
    for (const x of xs) {
      for (const y of ys) {
        for (const z of zs) {
          values3D.push(x + 10 * y + 100 * z);
        }
      }
    }
    const table3D: PerformanceCurve = {
      kind: "table_lookup_nd",
      axes: [
        { variable: "x", values: xs },
        { variable: "y", values: ys },
        { variable: "z", values: zs },
      ],
      dependentVar: "out",
      values: values3D,
    };
    expect(performanceCurveIssues(table3D)).toEqual([]);
    expect(evaluatePerformanceCurve(table3D, [1, 2, 3])).toBeCloseTo(1 + 20 + 300, 6);
  });

  it("evaluates quadratic, cubic, and biquadratic curves with input/output clamping", () => {
    const quad: PerformanceCurve = {
      kind: "quadratic",
      independentVar: "plr",
      dependentVar: "eir_f_plr",
      coefficients: [0.1, 0.5, 0.4],
      minX: 0.2,
      maxX: 1.0,
      minY: 0.25,
      maxY: 0.95,
    };
    // At x=0.5: 0.1 + 0.25 + 0.1 = 0.45
    expect(evaluatePerformanceCurve1D(quad, 0.5)).toBeCloseTo(0.45, 6);
    // At x=0.0 clamped to minX=0.2 -> 0.1 + 0.1 + 0.016 = 0.216 -> clamped to minY=0.25
    expect(evaluatePerformanceCurve1D(quad, 0.0)).toBeCloseTo(0.25, 6);
    // At x=1.5 clamped to maxX=1.0 -> 1.0 -> clamped to maxY=0.95
    expect(evaluatePerformanceCurve1D(quad, 1.5)).toBeCloseTo(0.95, 6);

    const cubic: PerformanceCurve = {
      kind: "cubic",
      independentVar: "flow_fraction",
      dependentVar: "fan_power_fraction",
      coefficients: [0.05, 0.1, 0.05, 0.8],
      minX: 0.2,
      maxX: 1.0,
    };
    // At x=0.5: 0.05 + 0.05 + 0.0125 + 0.1 = 0.2125
    expect(evaluatePerformanceCurve(cubic, [0.5])).toBeCloseTo(0.2125, 6);

    const biquad: PerformanceCurve = {
      kind: "biquadratic",
      independentVars: ["ewb_c", "odb_c"],
      independentUnits: ["degC", "degC"],
      dependentVar: "cap_f_t",
      coefficients: [1.0, 0.02, 0.001, -0.01, 0.0005, -0.0002],
      minX: 12,
      maxX: 24,
      minY: 18,
      maxY: 45,
      minOut: 0.5,
      maxOut: 2.0,
    };
    const expected = 1.0 + 0.02 * 19 + 0.001 * 19 * 19 - 0.01 * 35 + 0.0005 * 35 * 35 - 0.0002 * 19 * 35;
    expect(evaluatePerformanceCurve2D(biquad, 19, 35)).toBeCloseTo(expected, 6);
    expect(evaluatePerformanceCurve(biquad, [19, 35])).toBeCloseTo(expected, 6);
    // Output ceiling clamp applies when evaluation exceeds maxOut
    const clampedBiquad: PerformanceCurve = { ...biquad, maxOut: 1.5 };
    expect(evaluatePerformanceCurve2D(clampedBiquad, 19, 35)).toBe(1.5);
  });

  it("detects structural/mathematical issues and parses canonical + shorthand curves", () => {
    const dupTable: PerformanceCurve = {
      kind: "table_lookup",
      independentVar: "x",
      dependentVar: "y",
      points: [
        { x: 10, y: 1 },
        { x: 10, y: 2 },
      ],
      minX: 20,
      maxX: 5,
      minY: 10,
      maxY: 2,
    };
    const dupIssues = performanceCurveIssues(dupTable);
    expect(dupIssues.some((m) => m.includes("Duplicate independent x value 10"))).toBe(true);
    expect(dupIssues.some((m) => m.includes("minX cannot exceed maxX"))).toBe(true);
    expect(dupIssues.some((m) => m.includes("minY cannot exceed maxY"))).toBe(true);

    const badNd: PerformanceCurve = {
      kind: "table_lookup_nd",
      axes: [
        { variable: "a", values: [10, 5] },
        { variable: "b", values: [1, 2] },
      ],
      dependentVar: "z",
      values: [1, 2, 3],
    };
    const ndIssues = performanceCurveIssues(badNd);
    expect(ndIssues.some((m) => m.includes("strictly ascending"))).toBe(true);
    expect(ndIssues.some((m) => m.includes("Expected 4 table values"))).toBe(true);

    const parsedJson = parsePerformanceCurve(
      JSON.stringify({ points: [{ x: 0, y: 50 }, { x: 100, y: 30 }] }),
      { independentVar: "flow_gpm", dependentVar: "head_ft" },
    );
    expect(parsedJson?.kind).toBe("table_lookup");
    if (parsedJson?.kind === "table_lookup") {
      expect(parsedJson.independentVar).toBe("flow_gpm");
      expect(parsedJson.dependentVar).toBe("head_ft");
    }

    const parsedQuad = parsePerformanceCurve({ coefficients: [1, 0.2, 0.01] });
    expect(parsedQuad?.kind).toBe("quadratic");

    const parsedCubic = parsePerformanceCurve({ coefficients: [0.04, 0.15, -0.05, 0.86] });
    expect(parsedCubic?.kind).toBe("cubic");

    expect(parsePerformanceCurve("not-json{")).toBeNull();
    expect(parsePerformanceCurve("")).toBeNull();
    expect(parsePerformanceCurve([1, 2, 3])).toBeNull();
  });
});

describe("kernel OperatingSchedule primitives (#308)", () => {
  it("integrates minute boundaries within an hour using the same seasonal rule as point sampling", () => {
    const schedule: OperatingSchedule = {
      id: "night", name: "Night", valueType: "fraction",
      rules: [
        { throughMonth: 5, throughDay: 31, dayTypes: ["all_days"], periods: [{ untilHour: 24, value: 1 }] },
        { dayTypes: ["all_days"], periods: [{ untilHour: 24, value: 0 }] },
        { dayTypes: ["summer_design_day"], periods: [
          { untilHour: 22, untilMinute: 15, value: 0 },
          { untilHour: 22, untilMinute: 45, value: 1 },
          { untilHour: 24, value: 0 },
        ] },
      ],
    };
    const day = { month: 7, day: 21 };
    const periods = operatingSchedulePeriods(schedule, "summer_design_day", day);
    expect(hourlyScheduleMeans(periods).slice(21)).toEqual([0, 0.5, 0]);
    expect(evaluateOperatingSchedule(schedule, "summer_design_day", 22.5, day)).toBe(1);
    expect(hourlyScheduleMeans([])).toEqual([]);
  });

  it("resolves 24-hour shorthand, evaluates seasonal/day-type rules, and catches validation issues", () => {
    const officeHourly = [
      0, 0, 0, 0, 0, 0, 0, 0,
      1, 1, 1, 1, 1, 1, 1, 1, 1, 1,
      0.2, 0.2, 0, 0, 0, 0,
    ];
    const schedule: OperatingSchedule = {
      id: "sample_office_occ",
      name: "Sample Office Occupancy",
      valueType: "fraction",
      rules: [
        {
          throughMonth: 5,
          throughDay: 31,
          dayTypes: ["weekday"],
          hourly: officeHourly,
        },
        {
          throughMonth: 5,
          throughDay: 31,
          dayTypes: ["all_other_days"],
          periods: [{ untilHour: 24, untilMinute: 0, value: 0.1 }],
        },
        {
          throughMonth: 12,
          throughDay: 31,
          dayTypes: ["weekday", "summer_design_day"],
          periods: [
            { untilHour: 7, untilMinute: 0, value: 0.0 },
            { untilHour: 19, untilMinute: 0, value: 0.95 },
            { untilHour: 24, untilMinute: 0, value: 0.05 },
          ],
        },
        {
          throughMonth: 12,
          throughDay: 31,
          dayTypes: ["all_other_days"],
          periods: [{ untilHour: 24, untilMinute: 0, value: 0.0 }],
        },
      ],
    };

    expect(operatingScheduleSchema.safeParse(schedule).success).toBe(true);
    expect(operatingScheduleIssues(schedule)).toEqual([]);

    const collapsed = resolveRulePeriods(schedule.rules[0]!);
    expect(collapsed).toEqual([
      { untilHour: 8, untilMinute: 0, value: 0 },
      { untilHour: 18, untilMinute: 0, value: 1 },
      { untilHour: 20, untilMinute: 0, value: 0.2 },
      { untilHour: 24, untilMinute: 0, value: 0 },
    ]);

    // Spring weekday (April 15) uses first seasonal block
    expect(evaluateOperatingSchedule(schedule, "weekday", 10.5, { month: 4, day: 15 })).toBe(1);
    expect(evaluateOperatingSchedule(schedule, "weekday", 19, { month: 4, day: 15 })).toBe(0.2);
    expect(evaluateOperatingSchedule(schedule, "saturday", 12, { month: 4, day: 15 })).toBe(0.1);

    // Summer weekday / design day (July 21) uses second seasonal block
    expect(evaluateOperatingSchedule(schedule, "weekday", 12, { month: 7, day: 21 })).toBe(0.95);
    expect(evaluateOperatingSchedule(schedule, "summer_design_day", 14, { month: 7, day: 21 })).toBe(0.95);
    expect(evaluateOperatingSchedule(schedule, "winter_design_day", 14, { month: 7, day: 21 })).toBe(0.0);
    expect(evaluateOperatingSchedule(schedule, "weekday", 24, { month: 7, day: 21 })).toBe(0.05);
    expect(evaluateOperatingSchedule(schedule, "weekday", -1)).toBeNull();

    // Validation errors
    const invalid: OperatingSchedule = {
      id: "bad_sched",
      name: "Invalid Schedule",
      valueType: "on_off",
      rules: [
        {
          dayTypes: ["all_days"],
          periods: [
            { untilHour: 12, value: 0.5 },
            { untilHour: 10, value: 2 },
            { untilHour: 24, untilMinute: 15, value: 1 },
          ],
        },
      ],
    };
    const issues = operatingScheduleIssues(invalid);
    expect(issues.some((m) => m.includes("on_off schedule values must be 0 or 1"))).toBe(true);
    expect(issues.some((m) => m.includes("strictly increase"))).toBe(true);
    expect(issues.some((m) => m.includes("exceeds maximum 1"))).toBe(true);
    expect(issues.some((m) => m.includes("minute must be 0 when untilHour is 24"))).toBe(true);
  });
});

describe("kernel PartSection & PartTypeDefinition sections/curves/scheduleKey (#308)", () => {
  it("traces directed section flow without crossing streams, bypasses, cycles or the stopping section", () => {
    const section = (sectionId: string) => ({ kind: "section" as const, sectionId });
    const intake = { kind: "connector" as const, connectorId: "mix" };
    const links = [
      { id: "1", from: intake, to: section("hx"), stream: "a" },
      { id: "2", from: section("hx"), to: section("wrong"), stream: "b" },
      { id: "3", from: section("hx"), to: section("gate"), stream: "a" },
      { id: "4", from: section("gate"), to: section("hx"), stream: "a" },
      { id: "5", from: section("gate"), to: section("mix"), stream: "a", kind: "return" },
      { id: "6", from: section("mix"), to: section("downstream"), stream: "a" },
      { id: "7", from: section("hx"), to: section("bypass"), stream: "a", kind: "bypass" },
    ] as const;
    const step = sectionFlowSteps(links, true);
    expect(step(intake).map((l) => l.id)).toEqual(["1"]);
    expect(step(section("hx"), "a").map((l) => l.id)).toEqual(["3", "7"]);
    expect(step(section("hx"), "b").map((l) => l.id)).toEqual(["2"]);
    expect(step(section("hx"))).toEqual([]);
    const trace = sectionFlowTracer(links);
    expect(trace([intake], "mix")).toEqual(["hx", "gate", "mix"]);
    expect(trace([section("mix")])).toEqual(["mix", "downstream"]);
  });

  it("orders sections deterministically, computes BOM lines, validates connectors/curves, and emits PARTS_SECTIONS_FEATURE", () => {
    const sections: PartSection[] = [
      {
        id: "fan",
        name: "Supply Fan Array",
        role: "blower",
        order: 3,
        quantity: 2,
        connectorIds: ["supply"],
        classification: "23 34 00",
        curves: {
          power_f_flow: {
            kind: "cubic",
            independentVar: "flow_fraction",
            dependentVar: "power_fraction",
            coefficients: [0.04, 0.15, -0.05, 0.86],
            minX: 0.2,
            maxX: 1.0,
          },
        },
      },
      {
        id: "intake",
        name: "Mixing Box & Damper",
        role: "damper",
        order: 1,
        connectorIds: ["return"],
      },
      {
        id: "coil",
        name: "Chilled Water Coil",
        role: "coil",
        order: 2,
        partTypeId: "sample.coil.chw",
        curves: {
          capacity_f_temp: "firm:chw_coil_cap_curve",
        },
        scheduleKey: "firm:chw_availability",
      },
    ];

    const ordered = orderedPartSections(sections);
    expect(ordered.map((s) => s.id)).toEqual(["intake", "coil", "fan"]);

    const bom = partSectionBomLines(sections);
    expect(bom).toEqual([
      { sectionId: "intake", name: "Mixing Box & Damper", role: "damper", quantity: 1 },
      { sectionId: "coil", name: "Chilled Water Coil", role: "coil", quantity: 1, partTypeId: "sample.coil.chw" },
      { sectionId: "fan", name: "Supply Fan Array", role: "blower", quantity: 2, classification: "23 34 00" },
    ]);

    const baseDef = makeMinimalPartType();
    expect(partTypeProtocolFeatures(baseDef)).not.toContain(PARTS_SECTIONS_FEATURE);

    const richDef = makeMinimalPartType({
      sections,
      scheduleKey: "firm:office_hvac_avail",
      curves: {
        design_static_map: {
          kind: "table_lookup",
          independentVar: "cfm",
          dependentVar: "esp_in_wc",
          points: [
            { x: 4000, y: 1.2 },
            { x: 10000, y: 2.5 },
          ],
        },
      },
    });
    expect(partTypeDefinitionSchema.safeParse(richDef).success).toBe(true);
    expect(partTypeIssues(richDef)).toEqual([]);
    expect(partTypeProtocolFeatures(richDef)).toContain(PARTS_SECTIONS_FEATURE);

    // Invalid connector ref & duplicate section id & invalid curve
    const badIssues = partSectionIssues(
      [
        { id: "dup", name: "A", role: "filter", connectorIds: ["missing_port"] },
        {
          id: "dup",
          name: "B",
          role: "coil",
          curves: {
            bad: {
              kind: "table_lookup",
              independentVar: "x",
              dependentVar: "y",
              points: [
                { x: 5, y: 1 },
                { x: 5, y: 2 },
              ],
            },
          },
        },
      ],
      new Set(["supply", "return"]),
    );
    expect(badIssues.some((i) => i.message.includes("defined twice"))).toBe(true);
    expect(badIssues.some((i) => i.message.includes('unknown connector "missing_port"'))).toBe(true);
    expect(badIssues.some((i) => i.field === "sections.dup.curves.bad")).toBe(true);
  });
});

describe("canonical lockable categories & lock_category validation (#693)", () => {
  it("validates canonical lockable categories, suggests closest matches, and preserves legacy unlock grace", () => {
    expect(LOCKABLE_CATEGORIES).toContain("walls");
    expect(LOCKABLE_CATEGORIES).toContain("lighting_fixtures");
    for (const marker of VIEW_MARKER_LOCK_CATEGORIES) {
      expect(LOCKABLE_CATEGORIES).toContain(marker);
      expect(TOOLBAR_LOCKABLE_CATEGORIES).toContain(marker);
      expect(VIEW_MARKER_LOCK_LABELS[marker].length).toBeGreaterThan(0);
    }

    expect(isLockableCategory("walls")).toBe(true);
    expect(isLockableCategory("sections")).toBe(true);
    expect(isLockableCategory("insulation")).toBe(false);
    expect(isLockableCategory("opening_tags")).toBe(false);
    expect(isLockableCategory("wall")).toBe(false);

    expect(nearestLockableCategory("wall")).toBe("walls");
    expect(nearestLockableCategory("door")).toBe("doors_windows");
    expect(nearestLockableCategory("section")).toBe("sections");
    expect(nearestLockableCategory("callots")).toBe("callouts");
    expect(nearestLockableCategory("lighting")).toBe("lighting_fixtures");
    expect(nearestLockableCategory("   ")).toBeNull();
    expect(nearestLockableCategory("zzzz_not_a_category_xxxx")).toBeNull();

    const base = emptyModel();
    const allowLocks = (feature: string) => feature === ORGANIZATION_ELEMENT_LOCKS_FEATURE;

    // Locking a valid canonical category succeeds
    const lockedRes = withUpgradePolicy(allowLocks, () =>
      executeCommand(base, { type: "lock_category", category: "walls", locked: true }),
    );
    expect(lockedRes.ok).toBe(true);
    if (!lockedRes.ok) return;
    expect(organizationOf(lockedRes.model).lockedCategories.has("walls")).toBe(true);

    // Locking an unknown category fails with "Did you mean ...?" suggestion
    const badRes = withUpgradePolicy(allowLocks, () =>
      executeCommand(lockedRes.model, { type: "lock_category", category: "wall", locked: true }),
    );
    expect(badRes.ok).toBe(false);
    if (!badRes.ok) {
      expect(badRes.error.code).toBe("invalid_value");
      expect(badRes.error.message).toContain('Did you mean "walls"?');
      expect(badRes.error.message).toContain("Valid categories:");
    }

    // Legacy unlock grace: model with a pre-existing legacy category string can unlock it, but cannot lock it fresh
    const legacyModel: ModelState = {
      ...base,
      elements: {
        [asElementId(ORGANIZATION_SETTINGS_ID)]: {
          id: asElementId(ORGANIZATION_SETTINGS_ID),
          version: 1,
          authoredRev: {},
          partition: ORGANIZATION_PARTITION,
          kind: "organization",
          entry: {
            type: "settings",
            activeGroupId: DEFAULT_GROUP_ID,
            activePhaseId: DEFAULT_PHASE_ID,
            lockedCategories: ["legacy_custom_cat"],
          },
        },
      },
    };
    const unlockLegacy = withUpgradePolicy(allowLocks, () =>
      executeCommand(legacyModel, { type: "lock_category", category: "legacy_custom_cat", locked: false }),
    );
    expect(unlockLegacy.ok).toBe(true);
    if (unlockLegacy.ok) {
      expect(organizationOf(unlockLegacy.model).lockedCategories.has("legacy_custom_cat")).toBe(false);
    }
  });
});
