/**
 * @jest-environment node
 *
 * A vent outlet that the placed part declares as through the roof (`default_connection_type` VTR)
 * is checked against the roof modeled over it, whether or not the system has an air admittance
 * valve. Above the roof's top: quiet. At or below it: the vent does not clear the roof. No roof
 * modeled there: unverified, once per vent system. No height above the roof is applied.
 *
 * Fails on the old code: only the air-admittance-valve check read the roof, and only for a system
 * with a valve, so a VTR below its roof drew no finding.
 */
import { highestRoofTopAt, type Command, type ModelState } from "@permitzip/bim-kernel";
import { DEFAULT_LINT_CONFIG, LintEngine, type Finding } from "@permitzip/bim-lint";
import { checkVentLayout, plumbingRules, type VentLayoutFinding } from "../src";
import { FT, IN, PVC, SAN, VENT, VentBuilding, aavType, fixtureType } from "./issue-1128-fixtures";

const RULE = "vent-roof-terminal";
const LAV = fixtureType("Lavatory", { dfu: 1, wasteIn: 1.25, vent: true, ventZMm: 0, rimMm: 150 });
const trunkZ = (x: number): number => -12 * IN - (x / FT) * 0.25 * IN;
/** The roof slab is 200 mm thick; its top is its base offset plus that. */
const ROOF_THICKNESS = 200;

function trunk(b: VentBuilding): void {
  b.ok({ type: "route_run", idPrefix: "trunk", levelId: "lvl-1", domain: "pipe", size: PVC(3), elevationMm: -12 * IN, slopeInPerFt: 0.25, system: SAN, points: [{ x: 0, y: 0 }, { x: 30 * FT, y: 0 }] });
}

/** A lavatory 2 ft off the trunk at `x`, dry-vented up 4 ft over to a 9 ft outlet of the given kind. */
function lavWithVent(b: VentBuilding, id: string, x: number, end: "vtr" | "closed-cap" | "open"): void {
  b.place(id, "pt-lav", LAV, { x, y: -2 * FT }, 2.5 * FT);
  b.ok({ type: "route_run", idPrefix: `${id}-d`, levelId: "lvl-1", domain: "pipe", size: PVC(1.5), elevationMm: trunkZ(x) + 0.5 * IN, slopeInPerFt: 0.25, system: SAN, from: { kind: "part", partId: id, connectorId: "waste" }, to: { kind: "run_branch", segmentId: "trunk-s1" }, points: [{ x, y: -2 * FT }, { x, y: 0 }] } as Command);
  const at = { x, y: -6 * FT };
  const attached = end !== "open";
  const outlet = `${id}-out`;
  if (attached) {
    b.place(outlet, `pt-${outlet}`, { ...aavType(), familyName: end === "vtr" ? "Vent through roof" : "Closed test cap", typeValues: end === "vtr" ? { default_connection_type: "VTR" } : {} }, at, 9 * FT);
  }
  const points = [{ x, y: -2 * FT, elevationMm: 7 * FT }, { ...at, elevationMm: 7 * FT }];
  if (!attached) points.push({ ...at, elevationMm: 9 * FT });
  b.ok({
    type: "route_run", idPrefix: `${id}-v`, levelId: "lvl-1", domain: "pipe", size: PVC(1.5), elevationMm: 7 * FT, system: VENT, from: { kind: "part", partId: id, connectorId: "v" }, points,
    ...(attached ? { to: { kind: "part" as const, partId: outlet, connectorId: "vent_in" } } : { capEnd: false }),
  } as Command);
}

/** A roof over the plan rectangle, its base `baseMm` above the level; `values` can make it a sloped shed roof. */
function roof(b: VentBuilding, id: string, x0: number, x1: number, baseMm: number, values: Record<string, number | string> = {}): void {
  b.ok({
    type: "create_element", elementId: id, kind: "architecture.roof", levelId: "lvl-1",
    placement: { kind: "area", outline: [{ x: x0, y: -9 * FT }, { x: x1, y: -9 * FT }, { x: x1, y: -3 * FT }, { x: x0, y: -3 * FT }] },
    size: { thicknessMm: ROOF_THICKNESS }, values: { "architecture.base_offset_mm": baseMm, ...values },
  } as Command);
}

const found = (m: ModelState): readonly VentLayoutFinding[] => checkVentLayout(m).filter((f) => f.rule === RULE);
const lint = (m: ModelState): Finding[] => {
  const e = new LintEngine(plumbingRules);
  e.build(m);
  return e.check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "issue" } }).filter((f) => f.rule === RULE);
};
/** One lavatory with a VTR outlet at 9 ft and a roof over it whose top is `topMm` above the floor (no roof when null). */
function scene(topMm: number | null): VentBuilding {
  const b = new VentBuilding();
  trunk(b);
  lavWithVent(b, "lav-1", 5 * FT, "vtr");
  if (topMm !== null) roof(b, "roof", 4 * FT, 6 * FT, topMm - ROOF_THICKNESS);
  return b;
}

describe("vent-roof-terminal: a declared roof vent outlet against the roof modeled over it", () => {
  it("above the roof's top: no finding", () => {
    expect(found(scene(9 * FT - 100).head)).toEqual([]);
  });

  it("below the roof's top: an error that says the vent does not clear the roof, with no height requirement named", () => {
    const hits = found(scene(10 * FT).head);
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ code: "vent_terminal_below_roof", severity: "error", elementIds: ["lav-1-out"], anchorId: "lav-1-out" });
    expect(hits[0]?.message).toMatch(/^The vent outlet .+ is 1'-0" below the top of the roof modeled over it, so the vent does not clear the roof$/);
    expect(hits[0]?.fixHint).toMatch(/above the roof top/);
    expect(hits[0]?.message).not.toMatch(/\bIPC\b|\bin\. above\b/);
  });

  it("level with the roof's top counts as not clearing it", () => {
    const hits = found(scene(9 * FT).head);
    expect(hits.map((f) => f.code)).toEqual(["vent_terminal_below_roof"]);
    expect(hits[0]?.message).toContain("level with the top of the roof");
  });

  it("comes out of the lint engine under its own rule id", () => {
    expect(lint(scene(10 * FT).head)).toMatchObject([{ rule: RULE, subject: "vent_terminal_below_roof", severity: "error" }]);
    expect(lint(scene(9 * FT - 100).head)).toEqual([]);
  });

  it("no roof modeled at the outlet: unverified (a warning), not a violation", () => {
    const none = found(scene(null).head);
    expect(none).toMatchObject([{ code: "vent_terminal_roof_unverified", severity: "warning", elementIds: ["lav-1-out"] }]);
    expect(none[0]?.message).toMatch(/^No roof is modeled over the vent outlet .+, so whether it clears the roof is not checked$/);
    // A roof elsewhere in the model is not a roof over the outlet.
    const b = scene(null);
    roof(b, "far", 20 * FT, 22 * FT, 9 * FT);
    expect(found(b.head).map((f) => f.code)).toEqual(["vent_terminal_roof_unverified"]);
  });

  it("two outlets on one vent system with no roof are one finding naming both", () => {
    const b = new VentBuilding();
    trunk(b);
    lavWithVent(b, "lav-1", 5 * FT, "vtr");
    lavWithVent(b, "lav-2", 10 * FT, "vtr");
    const hits = found(b.head);
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ code: "vent_terminal_roof_unverified", elementIds: ["lav-1-out", "lav-2-out"] });
    expect(hits[0]?.message).toMatch(/^No roof is modeled over the vent outlets .+, .+, so whether they clear the roof is not checked$/);
  });

  it("the roof is read where the outlet is: a high roof over one outlet and a low roof over another", () => {
    const b = new VentBuilding();
    trunk(b);
    lavWithVent(b, "lav-1", 5 * FT, "vtr");
    lavWithVent(b, "lav-2", 15 * FT, "vtr");
    roof(b, "low", 4 * FT, 6 * FT, 8 * FT - ROOF_THICKNESS);
    roof(b, "high", 14 * FT, 16 * FT, 10 * FT - ROOF_THICKNESS);
    const hits = found(b.head);
    expect(hits.map((f) => [f.code, f.elementIds])).toEqual([["vent_terminal_below_roof", ["lav-2-out"]]]);
  });

  it("a sloped roof: the same 9 ft outlet clears the low side and does not clear the high side", () => {
    const b = new VentBuilding();
    trunk(b);
    lavWithVent(b, "lav-1", 5 * FT, "vtr");
    lavWithVent(b, "lav-2", 15 * FT, "vtr");
    roof(b, "shed", 0, 20 * FT, 8 * FT - ROOF_THICKNESS, { "architecture.roof_form": "shed", "architecture.slope_rise": 1 / 12, "architecture.slope_direction_deg": 0 });
    const topAt = (x: number) => highestRoofTopAt(b.head, { x, y: -6 * FT });
    // The roof rises eastward, so the premise of this test is that its top passes the outlets' 9 ft between them.
    expect(topAt(5 * FT)).toBeLessThan(9 * FT);
    expect(topAt(15 * FT)).toBeGreaterThan(9 * FT);
    expect(found(b.head).map((f) => [f.code, f.elementIds])).toEqual([["vent_terminal_below_roof", ["lav-2-out"]]]);
  });

  it("an open pipe end or a closed cap is not a declared roof outlet, even under a roof that is higher", () => {
    for (const end of ["open", "closed-cap"] as const) {
      const b = new VentBuilding();
      trunk(b);
      lavWithVent(b, "lav-1", 5 * FT, end);
      roof(b, "roof", 4 * FT, 6 * FT, 10 * FT);
      expect(found(b.head)).toEqual([]);
      const bare = new VentBuilding();
      trunk(bare);
      lavWithVent(bare, "lav-1", 5 * FT, end);
      expect(found(bare.head)).toEqual([]);
    }
  });
});

describe("with air admittance valves on the same vent", () => {
  /** lav-1's VTR vent with a valve branched off it, 2 ft from the lavatory, and no roof modeled. */
  function withValve(): VentBuilding {
    const b = scene(null);
    b.place("aav-1", "pt-aav", aavType(), { x: 6 * FT, y: -3 * FT }, 7 * FT + 4 * IN);
    b.ok({
      type: "route_run", idPrefix: "aav", levelId: "lvl-1", domain: "pipe", size: PVC(1.5), elevationMm: 7 * FT, system: VENT,
      from: { kind: "run_branch", segmentId: "lav-1-v-s2" }, to: { kind: "part", partId: "aav-1", connectorId: "vent_in" }, points: [{ x: 5 * FT, y: -3 * FT }, { x: 6 * FT, y: -3 * FT }],
    } as Command);
    return b;
  }
  const all = (m: ModelState, rule: string) => checkVentLayout(m).filter((f) => f.rule === rule).map((f) => f.code);

  it("the valve check keeps its own roof review and this rule does not repeat it", () => {
    const b = withValve();
    expect(all(b.head, "air-admittance-valve-check")).toContain("aav_open_air_unverified");
    expect(all(b.head, RULE)).toEqual([]);
  });

  it("a proven outdoor path on the same drain cannot hide a separate outlet with no roof", () => {
    const b = withValve();
    lavWithVent(b, "lav-2", 15 * FT, "vtr");
    roof(b, "low", 14 * FT, 16 * FT, 8 * FT - ROOF_THICKNESS);
    expect(all(b.head, "air-admittance-valve-check")).not.toContain("aav_open_air_unverified");
    expect(found(b.head)).toMatchObject([{ code: "vent_terminal_roof_unverified", elementIds: ["lav-1-out"] }]);
  });

  it("a VTR below its roof is still reported by this rule beside the valve check", () => {
    const b = withValve();
    roof(b, "roof", 4 * FT, 6 * FT, 10 * FT - ROOF_THICKNESS);
    expect(all(b.head, RULE)).toEqual(["vent_terminal_below_roof"]);
  });
});
