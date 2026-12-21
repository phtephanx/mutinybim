/**
 * @jest-environment node
 *
 * #258 item 7: a run's insulation and what a pipe carries were left out of the file with no word in the report.
 *
 * Insulation is written the way IFC 4.3 documents a duct or pipe wrap: an `IfcCovering` `INSULATION` tied to the run by
 * `IfcRelCoversBldgElements`, with a body (a hollow section along the run: outside the metal for a wrap, inside it for
 * a liner), its thickness in `Qto_CoveringBaseQuantities.Width` and its material. A smooth elbow follows its kernel rings.
 * Unsupported fittings carry the layer with an explicit missing-shape warning.
 *
 * What a pipe carries is written in the unit its system counts it in: a flow in gallons per minute as the volumetric
 * flow rate of the pipe's ports (`Pset_DistributionPortTypePipe`, as a duct's airflow already was), fixture units in
 * `MutinyBIM_FixtureUnits` (as a fixture's are), and a gas load as a power in `MutinyBIM_Run`. A number whose system
 * names no unit is not guessed at: the report says it was left out.
 */
import { asElementId, deriveRuns, drawnWidth, type BimElement, type RunFitting, type RunSegment, type RunSize } from "@permitzip/bim-kernel";
import { danglingReferences, exportIfc, readStep, type ReadEntity, type StepFile } from "../src";
import { ofType, ref, refs, text } from "./a13a-ifc-support";
import { syntheticModel, PROJECT_ID, TIME_STAMP } from "./c5i-model";

const IN = 25.4;
const GPM_M3_PER_S = 3.785411784e-3 / 60;
const BTU_PER_H_W = 0.29307107017222;
const base = { version: 1, authoredRev: {} };
const id = asElementId;
const COPPER_1IN: RunSize = { shape: "pipe", nominalMm: 1 * IN, material: "copper" };

const system = (sid: string, systemKind: string, domain: "pipe" | "duct"): BimElement => ({ ...base, id: id(sid), kind: "mep_system", name: sid, systemKind, domain }) as BimElement;
const segment = (sid: string, systemId: string, domain: "pipe" | "duct", size: RunSize, y: number, extra: Partial<RunSegment> = {}): RunSegment => ({
  ...base,
  id: id(sid),
  kind: "run_segment",
  domain,
  systemId: id(systemId),
  levelId: id("lvl-1"),
  start: { x: 0, y, z: 2500 },
  end: { x: 4000, y, z: 2500 },
  size,
  flow: 0,
  links: {},
  branches: [],
  ...extra,
});

const records: BimElement[] = [
  system("sys-supply", "supply_air", "duct"),
  system("sys-dcw", "domestic_cold_water", "pipe"),
  system("sys-san", "sanitary", "pipe"),
  system("sys-gas", "natural_gas", "pipe"),
  system("sys-storm", "storm", "pipe"),
  system("sys-cond", "condensate", "pipe"),
  segment("duct-wrapped", "sys-supply", "duct", { shape: "rect", width: 400, height: 300 }, 0, { flow: 800, insulation: { kind: "wrap", thicknessMm: 25.4, material: "fiberglass blanket", rValue: 6 } }),
  segment("duct-lined", "sys-supply", "duct", { shape: "round", diameter: 300 }, 1000, { flow: 400, insulation: { kind: "liner", thicknessMm: 25.4 } }),
  segment("pipe-wrapped", "sys-dcw", "pipe", COPPER_1IN, 2000, { flow: 10, insulation: { kind: "wrap", thicknessMm: 25.4, material: "fiberglass pipe" } }),
  segment("pipe-dfu", "sys-san", "pipe", { shape: "pipe", nominalMm: 3 * IN, material: "pvc" }, 3000, { flow: 12 }),
  segment("pipe-gas", "sys-gas", "pipe", COPPER_1IN, 4000, { flow: 150 }),
  segment("pipe-gpm", "sys-storm", "pipe", COPPER_1IN, 5000, { flow: 4 }),
  segment("pipe-unitless", "sys-cond", "pipe", COPPER_1IN, 6000, { flow: 3 }),
  {
    ...base,
    id: id("elbow-wrapped"),
    kind: "run_fitting",
    fittingType: "elbow",
    label: "Elbow",
    domain: "duct",
    systemId: id("sys-supply"),
    levelId: id("lvl-1"),
    position: { x: 4000, y: 0, z: 2500 },
    ports: [
      { id: "a", position: { x: 3800, y: 0, z: 2500 }, direction: { x: -1, y: 0, z: 0 }, size: { shape: "rect", width: 400, height: 300 } },
      { id: "b", position: { x: 4000, y: 200, z: 2500 }, direction: { x: 0, y: 1, z: 0 }, size: { shape: "rect", width: 400, height: 300 } },
    ],
    insulation: { kind: "wrap", thicknessMm: 25.4, material: "fiberglass blanket" },
  } as RunFitting,
];

const out = exportIfc({ model: syntheticModel(records), project: { id: PROJECT_ID, name: "Synthetic insulation and flow" }, timeStamp: TIME_STAMP });
const file: StepFile = readStep(out.text);

const get = (n: number): ReadEntity => {
  const e = file.entities.get(n);
  if (!e) throw new Error(`no #${n}`);
  return e;
};
const byGuid = (elId: string): ReadEntity => {
  const guid = out.report.globalIds[elId];
  const e = [...file.entities.values()].find((x) => text(x, 0) === guid && x.type !== "IFCPROPERTYSET");
  if (!e) throw new Error(`${elId} is not in the file`);
  return e;
};
/** The coverings tied to a product by IfcRelCoversBldgElements. */
const coveringsOf = (product: ReadEntity): ReadEntity[] => ofType(file, "IFCRELCOVERSBLDGELEMENTS").filter((r) => ref(r, 4) === product.id).flatMap((r) => refs(r, 5).map(get));
/** Set name -> property or quantity name -> the value as written. */
function setsOf(e: ReadEntity): Record<string, Record<string, number | string | null>> {
  const outSets: Record<string, Record<string, number | string | null>> = {};
  for (const rel of ofType(file, "IFCRELDEFINESBYPROPERTIES").filter((r) => refs(r, 4).includes(e.id))) {
    const set = get(ref(rel, 5));
    const props: Record<string, number | string | null> = {};
    for (const p of refs(set, set.type === "IFCPROPERTYSET" ? 4 : 5).map(get)) {
      const v = p.type === "IFCPROPERTYSINGLEVALUE" ? p.args[2] : p.type === "IFCPROPERTYBOUNDEDVALUE" ? p.args[5] : p.args[3];
      props[text(p, 0) ?? "?"] = v?.kind === "typed" ? (v.value.kind === "number" ? v.value.value : v.value.kind === "string" ? v.value.value : null) : v?.kind === "number" ? v.value : null;
    }
    outSets[text(set, 2) ?? "?"] = props;
  }
  return outSets;
}
/** The profile a covering's body sweeps, as entity and its numbers. */
function profileOf(covering: ReadEntity): { type: string; numbers: number[] } {
  const shape = get(ref(covering, 6));
  const rep = get(refs(shape, 2)[0] ?? -1);
  const solid = get(refs(rep, 3)[0] ?? -1);
  expect(solid.type).toBe("IFCEXTRUDEDAREASOLID");
  const profile = get(ref(solid, 0));
  return { type: profile.type, numbers: profile.args.flatMap((a) => (a.kind === "number" ? [a.value] : [])) };
}
/** The property sets a product's ports carry. */
const portSets = (product: ReadEntity) =>
  ofType(file, "IFCRELNESTS")
    .filter((r) => ref(r, 4) === product.id)
    .flatMap((r) => refs(r, 5).map(get))
    .map(setsOf);

describe("a run's insulation is in the file (#258 item 7)", () => {
  it("writes a duct's wrap as an insulation covering of that duct, outside the metal", () => {
    const duct = byGuid("duct-wrapped");
    const [covering, ...more] = coveringsOf(duct);
    expect(more).toEqual([]);
    if (!covering) throw new Error("the wrapped duct has no covering");
    expect(covering.type).toBe("IFCCOVERING");
    expect(covering.args[8]).toEqual({ kind: "enum", value: "INSULATION" });
    // 400 x 300 duct, 1 in wrap: the hollow section is 450.8 x 350.8 outside, 25.4 thick.
    const p = profileOf(covering);
    expect(p.type).toBe("IFCRECTANGLEHOLLOWPROFILEDEF");
    expect(p.numbers.slice(0, 3).map((n) => Math.round(n * 10) / 10)).toEqual([450.8, 350.8, 25.4]);
    expect(setsOf(covering).Qto_CoveringBaseQuantities?.Width).toBeCloseTo(25.4, 6);
    expect(setsOf(covering).MutinyBIM_Insulation).toEqual({ Kind: "wrap", "R-value (h·ft²·°F/Btu)": 6 });
    // Its material, by the name the spec gives it.
    const material = ofType(file, "IFCRELASSOCIATESMATERIAL").find((r) => refs(r, 4).includes(covering.id));
    expect(text(get(ref(material ?? covering, 5)), 0)).toBe("fiberglass blanket");
    // Tied to the duct via IfcRelCoversBldgElements — no redundant spatial containment.
    const storeyOf = (e: ReadEntity) => ofType(file, "IFCRELCONTAINEDINSPATIALSTRUCTURE").find((r) => refs(r, 4).includes(e.id));
    expect(storeyOf(duct)).toBeDefined();
    expect(storeyOf(covering)).toBeUndefined();
  });

  it("writes a round duct's liner inside the metal, and a pipe's wrap outside its outside diameter", () => {
    const liner = coveringsOf(byGuid("duct-lined"))[0];
    if (!liner) throw new Error("the lined duct has no covering");
    const lp = profileOf(liner);
    expect(lp.type).toBe("IFCCIRCLEHOLLOWPROFILEDEF");
    expect(lp.numbers.slice(0, 2)).toEqual([150, 25.4]);
    expect(setsOf(liner).MutinyBIM_Insulation?.Kind).toBe("liner");

    const wrap = coveringsOf(byGuid("pipe-wrapped"))[0];
    if (!wrap) throw new Error("the wrapped pipe has no covering");
    const wp = profileOf(wrap);
    expect(wp.type).toBe("IFCCIRCLEHOLLOWPROFILEDEF");
    // A 1 in wrap reaches 1 in past the pipe's outside diameter, the size its body is drawn at.
    expect(wp.numbers[0]).toBeCloseTo(drawnWidth(COPPER_1IN) / 2 + 25.4, 6);
    expect(wp.numbers[1]).toBeCloseTo(25.4, 6);
  });

  it("writes a fitting's insulation with no body, and says so", () => {
    const [covering] = coveringsOf(byGuid("elbow-wrapped"));
    if (!covering) throw new Error("the wrapped elbow has no covering");
    expect(covering.args[6]).toEqual({ kind: "null" });
    expect(setsOf(covering).Qto_CoveringBaseQuantities?.Width).toBeCloseTo(25.4, 6);
    expect(out.report.warnings).toContain("Insulation on 1 fitting is in the file with its thickness and material but no shape: a shape around a fitting isn't written yet.");
  });

  it("a bare run has no covering", () => {
    expect(coveringsOf(byGuid("pipe-dfu"))).toEqual([]);
    expect(ofType(file, "IFCCOVERING")).toHaveLength(4);
  });
});

describe("what a pipe carries is in the file (#258 item 7)", () => {
  it("a flow in gallons per minute is its ports' volumetric flow rate, as a duct's airflow is", () => {
    const sets = portSets(byGuid("pipe-gpm"));
    expect(sets).toHaveLength(2);
    for (const s of sets) expect(s.Pset_DistributionPortTypePipe?.VolumetricFlowRate).toBeCloseTo(4 * GPM_M3_PER_S, 12);
    // A duct's airflow was already written this way.
    for (const s of portSets(byGuid("duct-wrapped"))) expect(s.Pset_DistributionPortTypeDuct?.VolumetricFlowRate).toBeGreaterThan(0);
  });

  it("fixture units are counted where a fixture's are, and a gas load is a power", () => {
    expect(setsOf(byGuid("pipe-wrapped")).MutinyBIM_FixtureUnits).toEqual({ SupplyFixtureUnits: 10 });
    expect(setsOf(byGuid("pipe-dfu")).MutinyBIM_FixtureUnits).toEqual({ DrainageFixtureUnits: 12 });
    expect(setsOf(byGuid("pipe-gas")).MutinyBIM_Run?.GasLoad).toBeCloseTo(150 * 1000 * BTU_PER_H_W, 6);
    // None of these is a flow rate, so their ports say none.
    for (const elId of ["pipe-wrapped", "pipe-dfu", "pipe-gas"]) for (const s of portSets(byGuid(elId))) expect(s.Pset_DistributionPortTypePipe?.VolumetricFlowRate).toBeUndefined();
  });

  it("a number whose system names no unit is left out, and the report says so", () => {
    const sets = setsOf(byGuid("pipe-unitless"));
    expect(sets.MutinyBIM_FixtureUnits).toBeUndefined();
    expect(sets.MutinyBIM_Run?.GasLoad).toBeUndefined();
    expect(out.report.warnings).toContain("pipe-unitless: it carries 3, but its system (Condensate) doesn't say in what unit, so that number isn't in the file. To send it, put the pipe on a system whose kind counts its flow, then export again.");
  });
});

it("counts the coverings among the file's elements", () => {
  expect(out.report.byEntity.IfcCovering).toBe(4);
});

it.each(["liner", "wrap"] as const)("writes a hollow %s on a radius elbow, trimmed to its straight neighbour", (kind) => {
  const template = records.find((e): e is RunFitting => e.kind === "run_fitting");
  if (!template) throw new Error("missing elbow");
  const insulation = { kind, thicknessMm: 25 };
  const elbow: RunFitting = { ...template, family: "duct.elbow.radius", params: { r_over_w: 1 }, insulation };
  const leg = segment("leg", "sys-supply", "duct", { shape: "rect", width: 400, height: 300 }, 0, {
    insulation, links: { end: { elementId: elbow.id, port: "a" } },
  });
  const exported = exportIfc({
    model: syntheticModel([system("sys-supply", "supply_air", "duct"), leg, elbow]),
    project: { id: PROJECT_ID, name: "Elbow layers" }, timeStamp: TIME_STAMP,
  });
  const step = readStep(exported.text);
  const at = (n: number) => {
    const e = step.entities.get(n);
    if (!e) throw new Error(`missing #${n}`);
    return e;
  };
  const body = (sid: string) => {
    const rel = ofType(step, "IFCRELCOVERSBLDGELEMENTS").find((r) => text(at(ref(r, 4)), 0) === exported.report.globalIds[sid]);
    if (!rel) throw new Error(`missing insulation on ${sid}`);
    const covering = at(refs(rel, 5)[0] ?? -1);
    const rep = at(refs(at(ref(covering, 6)), 2)[0] ?? -1);
    return at(refs(rep, 3)[0] ?? -1);
  };
  // 400 mm radius to the turn in a 4000 mm run. No double-counted material.
  expect(body("leg").args[3]).toEqual({ kind: "number", value: 3600 });
  const set = body(elbow.id);
  expect(set.type).toBe("IFCTRIANGULATEDFACESET");
  expect(set.args[2]).toEqual({ kind: "enum", value: "T" });
  const coords = at(ref(set, 0)).args[0];
  const faces = set.args[3];
  if (coords?.kind !== "list" || faces?.kind !== "list") throw new Error("missing face set");
  const points = coords.items.map((p) => p.kind === "list" ? p.items.map((n) => n.kind === "number" ? n.value : NaN) : []);
  // Both ends lie at the actual faces in the fitting's local placement.
  expect(points.filter(([x]) => x === -400)).toHaveLength(8);
  expect(points.filter(([, y]) => y === 400)).toHaveLength(8);
  const z = [...new Set(points.map((p) => p[2]))];
  expect(z.sort()).toEqual((kind === "liner" ? [-150, -125, 125, 150] : [-175, -150, 150, 175]).sort());
  // Every edge has its opposite. Closing a port with a solid cap would
  // destroy the through-hole, so the mesh must also have Euler number 0.
  const edges = new Set<string>();
  for (const f of faces.items) {
    if (f.kind !== "list") throw new Error("missing triangle");
    const v = f.items.map((n) => n.kind === "number" ? n.value : NaN);
    v.forEach((a, i) => edges.add(`${a},${v[(i + 1) % 3]}`));
  }
  expect(edges.size).toBe(3 * faces.items.length);
  expect([...edges].every((e) => edges.has(e.split(",").reverse().join(",")))).toBe(true);
  expect(points.length - edges.size / 2 + faces.items.length).toBe(0);
});

describe("a flex duct's insulation follows its curve", () => {
  const T = 25.4;
  const R = 100;
  const START = { x: 0, y: 0, z: 2500 };
  const curve = { end: { x: 1500, y: 600, z: 2200 }, flex: { path: [{ x: 600, y: 0, z: 2500 }, { x: 1100, y: 400, z: 2400 }] } };
  const shifted = (dy: number) => ({ end: { ...curve.end, y: curve.end.y + dy }, flex: { path: curve.flex.path.map((q) => ({ ...q, y: q.y + dy })) } });
  const flexOut = exportIfc({
    model: syntheticModel([
      system("sys-supply", "supply_air", "duct"),
      segment("flex-wrapped", "sys-supply", "duct", { shape: "round", diameter: 2 * R }, 0, { ...curve, flow: 150, insulation: { kind: "wrap", thicknessMm: T, material: "fiberglass blanket" } }),
      segment("flex-lined", "sys-supply", "duct", { shape: "round", diameter: 2 * R }, 2000, { ...shifted(2000), flow: 150, insulation: { kind: "liner", thicknessMm: T } }),
    ]),
    project: { id: PROJECT_ID, name: "Synthetic flex insulation" },
    timeStamp: TIME_STAMP,
  });
  const flexFile = readStep(flexOut.text);
  const at = (i: number): ReadEntity => {
    const e = flexFile.entities.get(i);
    if (!e) throw new Error(`no #${i}`);
    return e;
  };
  type P = { readonly x: number; readonly y: number; readonly z: number };
  /** A body's triangulated face set and its points, in its product's own frame. */
  const faceSet = (product: ReadEntity): { readonly set: ReadEntity; readonly points: P[] } => {
    const rep = at(refs(at(ref(product, 6)), 2)[0] ?? -1);
    const set = at(refs(rep, 3)[0] ?? -1);
    expect(set.type).toBe("IFCTRIANGULATEDFACESET");
    const list = at(ref(set, 0)).args[0];
    const points = (list?.kind === "list" ? list.items : []).map((p): P => {
      const [x, y, z] = p.kind === "list" ? p.items.map((n) => (n.kind === "number" ? n.value : NaN)) : [];
      return { x: x ?? NaN, y: y ?? NaN, z: z ?? NaN };
    });
    return { set, points };
  };
  const box = (pts: readonly P[]) => ({
    min: { x: Math.min(...pts.map((p) => p.x)), y: Math.min(...pts.map((p) => p.y)), z: Math.min(...pts.map((p) => p.z)) },
    max: { x: Math.max(...pts.map((p) => p.x)), y: Math.max(...pts.map((p) => p.y)), z: Math.max(...pts.map((p) => p.z)) },
  });
  /** The flex's own points (start, path, end): the body is drawn as a ring round each, and so is its insulation. */
  const curvePoints = (dy: number): P[] => {
    const { end, flex } = shifted(dy);
    return [{ ...START, y: START.y + dy }, ...flex.path, end];
  };
  /** How far a point is from the nearer of its insulation's two faces, at whichever of the flex's points it rings. */
  const offFaces = (p: P, dy: number, inner: number, outer: number): number =>
    Math.min(...curvePoints(dy).map((c) => {
      const r = Math.hypot(p.x - c.x, p.y - c.y, p.z - c.z);
      return Math.min(Math.abs(r - inner), Math.abs(r - outer));
    }));
  const ductOf = (sid: string): ReadEntity => {
    const guid = flexOut.report.globalIds[sid];
    const e = ofType(flexFile, "IFCDUCTSEGMENT").find((x) => text(x, 0) === guid);
    if (!e) throw new Error(`${sid} is not in the file`);
    return e;
  };
  const coveringOf = (product: ReadEntity): ReadEntity => {
    const rel = ofType(flexFile, "IFCRELCOVERSBLDGELEMENTS").find((r) => ref(r, 4) === product.id);
    if (!rel) throw new Error("it has no covering");
    return at(refs(rel, 5)[0] ?? -1);
  };

  it.each([
    ["flex-wrapped", 0, R, R + T],
    ["flex-lined", 2000, R - T, R],
  ] as const)("%s: a closed tube along the curve, between its inside and its outside", (sid, dy, inner, outer) => {
    const duct = ductOf(sid);
    const wrap = faceSet(coveringOf(duct));
    // Closed: an inside, an outside and both ends.
    expect(wrap.set.args[2]).toEqual({ kind: "enum", value: "T" });
    // Every point of it rings one of the flex's points at its inside or its outside radius (the file keeps 0.01 mm),
    // and every one of the flex's points is ringed: it follows the curve, not a straight line from end to end.
    expect(wrap.points.filter((p) => offFaces(p, dy, inner, outer) > 0.05)).toEqual([]);
    for (const c of curvePoints(dy)) expect(wrap.points.filter((p) => Math.abs(Math.hypot(p.x - c.x, p.y - c.y, p.z - c.z) - outer) < 0.05).length).toBeGreaterThanOrEqual(32);
    // A wrap encloses the flex's own body; a liner sits within it.
    const body = box(faceSet(duct).points);
    const ins = box(wrap.points);
    const [big, small] = sid === "flex-wrapped" ? [ins, body] : [body, ins];
    for (const k of ["x", "y", "z"] as const) {
      expect(big.min[k]).toBeLessThanOrEqual(small.min[k] + 0.01);
      expect(big.max[k]).toBeGreaterThanOrEqual(small.max[k] - 0.01);
    }
    // It runs the curve's length, not a straight piece from end to end.
    expect(ins.max.x - ins.min.x).toBeGreaterThan(1500);
    expect(ins.max.z - ins.min.z).toBeGreaterThan(300);
  });

  it("says nothing about a flex's insulation in the report when its shape is written", () => {
    expect(flexOut.report.warnings.filter((w) => w.startsWith("flex-"))).toEqual([]);
  });

  it("writes no shape for a liner as thick as the flex is wide, and says so", () => {
    const thick = exportIfc({
      model: syntheticModel([system("sys-supply", "supply_air", "duct"), segment("flex-liner-thick", "sys-supply", "duct", { shape: "round", diameter: 2 * R }, 0, { ...curve, flow: 150, insulation: { kind: "liner", thicknessMm: R } })]),
      project: { id: PROJECT_ID, name: "Synthetic flex insulation" },
      timeStamp: TIME_STAMP,
    });
    const [covering] = ofType(readStep(thick.text), "IFCCOVERING");
    expect(covering?.args[6]).toEqual({ kind: "null" });
    expect(thick.report.warnings.some((w) => w.startsWith("flex-liner-thick: its insulation is in the file with its thickness but no shape"))).toBe(true);
  });
});

it("does not export load-point WSFU on domestic_hot_water_return as GPM on ports", () => {
  const lp: BimElement = {
    ...base,
    id: id("lp-dhwr"),
    kind: "load_point",
    host: { elementId: id("pipe-dhwr"), port: "end" },
    connectionType: "",
    values: { wsfu_hot: 4 },
  } as BimElement;
  const dhwrModel = syntheticModel([
    system("sys-dhwr", "domestic_hot_water_return", "pipe"),
    segment("pipe-dhwr", "sys-dhwr", "pipe", COPPER_1IN, 0, { flow: 0 }),
    lp,
  ]);
  const derivedElements: Record<string, BimElement> = { ...dhwrModel.elements };
  deriveRuns(derivedElements, [id("pipe-dhwr")]);
  const derivedSeg = derivedElements["pipe-dhwr"];
  expect(derivedSeg?.kind === "run_segment" ? derivedSeg.flow : null).toBe(4);

  const dhwrOut = exportIfc({ model: { ...dhwrModel, elements: derivedElements }, project: { id: PROJECT_ID, name: "Synthetic DHWR" }, timeStamp: TIME_STAMP });
  const dhwrFile = readStep(dhwrOut.text);
  const dhwrGet = (n: number): ReadEntity => {
    const e = dhwrFile.entities.get(n);
    if (!e) throw new Error(`no #${n}`);
    return e;
  };
  const dhwrSetsOf = (e: ReadEntity): Record<string, Record<string, number | string | null>> => {
    const outSets: Record<string, Record<string, number | string | null>> = {};
    for (const rel of ofType(dhwrFile, "IFCRELDEFINESBYPROPERTIES").filter((r) => refs(r, 4).includes(e.id))) {
      const set = dhwrGet(ref(rel, 5));
      const props: Record<string, number | string | null> = {};
      for (const p of refs(set, set.type === "IFCPROPERTYSET" ? 4 : 5).map(dhwrGet)) {
        const v = p.type === "IFCPROPERTYSINGLEVALUE" ? p.args[2] : p.type === "IFCPROPERTYBOUNDEDVALUE" ? p.args[5] : p.args[3];
        props[text(p, 0) ?? "?"] = v?.kind === "typed" ? (v.value.kind === "number" ? v.value.value : v.value.kind === "string" ? v.value.value : null) : v?.kind === "number" ? v.value : null;
      }
      outSets[text(set, 2) ?? "?"] = props;
    }
    return outSets;
  };
  const pipe = [...dhwrFile.entities.values()].find((x) => text(x, 0) === dhwrOut.report.globalIds["pipe-dhwr"] && x.type !== "IFCPROPERTYSET");
  if (!pipe) throw new Error("pipe-dhwr is not in the file");
  const dhwrPipePorts = ofType(dhwrFile, "IFCRELNESTS")
    .filter((r) => ref(r, 4) === pipe.id)
    .flatMap((r) => refs(r, 5).map(dhwrGet))
    .filter((p) => text(p, 4) !== "Load point");
  const dhwrPortSets = dhwrPipePorts.map(dhwrSetsOf);
  expect(dhwrPortSets).toHaveLength(2);
  // 4 WSFU must never be written as 4 gpm on the pipe's ports; it goes in MutinyBIM_FixtureUnits instead.
  for (const s of dhwrPortSets) expect(s.Pset_DistributionPortTypePipe?.VolumetricFlowRate).toBeUndefined();
  expect(dhwrSetsOf(pipe).MutinyBIM_FixtureUnits).toEqual({ SupplyFixtureUnits: 4 });
});

it("isolates a stored run or fitting whose insulation.material is not a string instead of aborting the export", () => {
  const logged = jest.spyOn(console, "error").mockImplementation(() => undefined);
  try {
    const badRecords: BimElement[] = [
      system("sys-supply", "supply_air", "duct"),
      segment("duct-good", "sys-supply", "duct", { shape: "rect", width: 400, height: 300 }, 0, {
        flow: 500,
        insulation: { kind: "wrap", thicknessMm: 25.4, material: "fiberglass blanket" },
      }),
      segment("duct-bad-mat", "sys-supply", "duct", { shape: "rect", width: 400, height: 300 }, 1000, {
        flow: 500,
        insulation: { kind: "wrap", thicknessMm: 25.4, material: 7 as unknown as string },
      }),
      {
        ...base,
        id: id("elbow-bad-mat"),
        kind: "run_fitting",
        fittingType: "elbow",
        label: "Elbow",
        domain: "duct",
        systemId: id("sys-supply"),
        levelId: id("lvl-1"),
        position: { x: 4000, y: 1000, z: 2500 },
        ports: [
          { id: "a", position: { x: 3800, y: 1000, z: 2500 }, direction: { x: -1, y: 0, z: 0 }, size: { shape: "rect", width: 400, height: 300 } },
          { id: "b", position: { x: 4000, y: 1200, z: 2500 }, direction: { x: 0, y: 1, z: 0 }, size: { shape: "rect", width: 400, height: 300 } },
        ],
        insulation: { kind: "wrap", thicknessMm: 25.4, material: 7 as unknown as string },
      } as RunFitting,
    ];
    const badOut = exportIfc({ model: syntheticModel(badRecords), project: { id: PROJECT_ID, name: "Synthetic bad insulation" }, timeStamp: TIME_STAMP });
    expect(badOut.report.globalIds["duct-good"]).toBeDefined();
    expect(badOut.report.globalIds["duct-bad-mat"]).toBeUndefined();
    expect(badOut.report.globalIds["elbow-bad-mat"]).toBeUndefined();
    expect(badOut.report.warnings.some((w) => w.startsWith("duct-bad-mat: ") && w.includes("left out of the file"))).toBe(true);
    expect(badOut.report.warnings.some((w) => w.startsWith("elbow-bad-mat: ") && w.includes("left out of the file"))).toBe(true);
    expect(danglingReferences(readStep(badOut.text))).toEqual([]);
    expect(logged).toHaveBeenCalledTimes(2);
  } finally {
    logged.mockRestore();
  }
});
