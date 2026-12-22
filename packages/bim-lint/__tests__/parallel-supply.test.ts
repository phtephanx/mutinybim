/** @jest-environment node */
import { isRunTree, pipeComponent, recomputeDerived, resolveSegmentFlowSign, validateModel, withUpgradePolicy, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { ALL_RULES } from "../src";
import { config, engineFor, FT, IN, Model } from "./fixtures";

const rule = "parallel-supply-flow";

// Two outlets on a U-shaped header. A main leaves the middle for two loads.
function header(kind: string, north = "a", south = "b", loaded = true, design?: readonly [number, number?]) {
  const m = new Model();
  const levelId = "lvl-1";
  const place = (partId: string, x: number, y: number, flow?: number) => {
    const partType: PartTypeDefinition = {
      familyName: "Header test", typeName: partId, category: "mechanical_equipment",
      typeParams: [], typeValues: {}, instanceParams: [], tagFields: ["mark"], source: { kind: "script" },
      geometry: [{ kind: "box", center: [0, 0, FT], size: [2 * FT, 2 * FT, 2 * FT] }],
      symbol: [{ kind: "rect", center: [0, 0], size: [2 * FT, 2 * FT] }],
      connectors: [{
        id: "port", label: "Port", domain: "pipe", systemKind: kind, shape: "round", diameter: 4 * IN,
        ...(flow === undefined
          ? { role: "source", flowDirection: "out", ...(design ? { flow: design[partId === north ? 0 : 1] } : {}), position: [FT, 0, FT], direction: [1, 0, 0] }
          : { role: "load", flowDirection: "in", position: [0, FT, FT], direction: [0, 1, 0], flow }),
      }],
    };
    m.ok({ type: "place_part", partId, typeId: "test-" + partId, partType, levelId, position: { x: x * FT, y: y * FT }, offsetMm: 9 * FT });
    return { kind: "part" as const, partId, connectorId: "port" };
  };
  const pipe = {
    type: "route_run", levelId, domain: "pipe", elevationMm: 10 * FT,
    size: { shape: "pipe", nominalMm: 4 * IN, material: "steel" }, system: { id: "sys", kind, name: "Supply" },
  } as const;
  const p = (x: number, y: number) => ({ x: x * FT, y: y * FT });
  withUpgradePolicy(() => true, () => {
    m.ok({ ...pipe, idPrefix: "hdr", from: place(north, 0, 20), to: place(south, 0, 0),
      points: [p(1, 20), p(10, 20), p(10, 0), p(1, 0)] });
    m.ok({ ...pipe, idPrefix: "main", from: { kind: "run_branch", segmentId: "hdr-s2" }, points: [p(10, 10), p(40, 10)], capEnd: true });
    if (loaded) for (const [x, flow] of [[20, 100], [30, 50]] as const) {
      m.ok({ ...pipe, idPrefix: "load-" + flow, from: place("coil-" + flow, x, 5, flow),
        to: { kind: "run_branch", segmentId: "main-s1" }, points: [p(x, 6), p(x, 10)] });
    }
  });
  return m;
}

const findings = (m: Model) => engineFor(m.head).check({ config: config() }).filter(f => f.rule === rule);

describe("parallel supply flow (#1316 A)", () => {
  it.each([
    ["chilled_water_supply", "a", "b"],
    ["chilled_water_supply", "b", "a"],
    ["domestic_hot_water", "a", "b"],
  ])("warns once for %s with %s north of %s, without refusing the layout", (kind, north, south) => {
    const m = header(kind, north, south);
    expect(validateModel(m.head)).toEqual([]);
    expect(m.head.elements["main-s1"]).toMatchObject({ flow: 150 });
    expect(m.head.elements["load-100-s1"]).toMatchObject({ flow: 100 });
    expect(m.head.elements["load-50-s1"]).toMatchObject({ flow: 50 });
    expect(findings(m)).toEqual([expect.objectContaining({
      severity: "warning", elementIds: ["a", "b", "hdr-s1", "hdr-s3", "sys"],
      message: expect.stringMatching(/one source.*split/i),
    })]);
  });

  it.each([["a", "b"], ["b", "a"]])("balances declared design flows on the two legs, even with %s north of %s", (north, south) => {
    const m = header("chilled_water_supply", north, south, true, [90, 60]);
    expect(validateModel(m.head)).toEqual([]);
    expect(m.head.elements["hdr-s1"]).toMatchObject({ flow: 90 });
    expect(m.head.elements["hdr-s3"]).toMatchObject({ flow: 60 });
    // At the tap the flows converge. A single segment reports the larger magnitude.
    expect(m.head.elements["hdr-s2"]).toMatchObject({ flow: 90 });
    expect(m.head.elements["main-s1"]).toMatchObject({ flow: 150 });
    expect(m.head.elements["load-100-s1"]).toMatchObject({ flow: 100 });
    expect(m.head.elements["load-50-s1"]).toMatchObject({ flow: 50 });
    expect(findings(m)).toEqual([]);
    const leg = m.head.elements["hdr-s3"];
    if (leg?.kind !== "run_segment") throw new Error("Missing supply leg");
    expect(resolveSegmentFlowSign(m.head.elements, leg)).toBe(-1);
    expect(recomputeDerived(m.head).changedIds).toEqual([]);
  });

  it("keeps an explicit idle leg distinct from a missing design flow", () => {
    const m = header("chilled_water_supply", "a", "b", true, [0, 150]);
    expect(m.head.elements["hdr-s1"]).toMatchObject({ flow: 0 });
    expect(m.head.elements["hdr-s3"]).toMatchObject({ flow: 150 });
    expect(findings(m)).toEqual([]);
    expect(findings(header("chilled_water_supply", "a", "b", true, [150]))).toHaveLength(1);
  });

  it("refuses a cyclic or incomplete graph even when the source designs total the demand", () => {
    const m = header("chilled_water_supply", "a", "b", true, [90, 60]);
    const nodes = pipeComponent(m.head.elements, "hdr-s1");
    expect(isRunTree(m.head.elements, nodes)).toBe(true);
    expect(isRunTree(m.head.elements, nodes.slice(1))).toBe(false);
    const run = m.head.elements["main-s1"];
    const leg = m.head.elements["hdr-s3"];
    if (run?.kind !== "run_segment" || leg?.kind !== "run_segment") throw new Error("Missing leg");
    const cycle = { ...m.head.elements, [run.id]: { ...run, branches: [...run.branches, leg.id] }, [leg.id]: { ...leg, branches: [...leg.branches, run.id] } };
    expect(isRunTree(cycle, nodes)).toBe(false);
  });

  it("does not manufacture source flows from a missing outlet or an unbalanced sum", () => {
    for (const design of [[90], [90, 70]] as const) {
      const m = header("heating_water_supply", "a", "b", true, design);
      expect(findings(m)[0]?.message).toMatch(/150(?:\.0)? gpm/i);
      expect(m.head.elements["main-s1"]).toMatchObject({ flow: 150 });
    }
    // A fixture-unit demand isn't the same quantity as an outlet's design flow.
    const hot = header("domestic_hot_water", "a", "b", true, [90, 60]);
    expect(findings(hot)).toHaveLength(1);
  });

  it("keeps distinct components on the same system clear after disconnecting a leg", () => {
    const m = header("chilled_water_supply");
    m.ok({ type: "disconnect_run", elementId: "hdr-s3", port: "start" });
    expect(findings(m)).toEqual([]);
  });

  it("refuses an incomplete script read that could hide the other source", () => {
    const m = header("chilled_water_supply");
    const check = ALL_RULES.find(r => r.id === rule);
    expect(check?.partialModelReadIssue?.(m.head, { holdsAll: kind => kind !== "part_type" })).toContain("part_type");
    expect(check?.partialModelReadIssue?.(m.head, { holdsAll: () => true })).toBeNull();
  });

  it("skips unloaded headers and return piping", () => {
    expect(findings(header("chilled_water_supply", "a", "b", false))).toEqual([]);
    expect(findings(header("chilled_water_return"))).toEqual([]);
  });
});
