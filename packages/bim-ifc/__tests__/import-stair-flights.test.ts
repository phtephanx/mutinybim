/**
 * @jest-environment node
 *
 * A stair written as its flights (Revit's way): an `IfcStair` with no shape of its own aggregates its
 * `IfcStairFlight`s (each a pan of tread plates and thin riser plates) and the `IfcSlab` LANDING between them.
 * It comes in as one stair read from its flights, its parts with it: a half-turn stair of 12 + 14 risers is a U
 * with its well and landing depth, a quarter turn an L. Before, the flights stayed linked as "no class in this
 * model takes it" and the stair, with no shape of its own, wasn't read at all; and `arch.stair` took only an
 * `IfcStair` marked STRAIGHT_RUN_STAIR, so a HALF_TURN_STAIR (what a U stair here is written as) didn't come back.
 */
import { asStair, stairGeometry } from "@permitzip/bim-pack-architecture";
import type { BimElement } from "@permitzip/bim-kernel";
import { importIfc } from "../src";
import { hostModel } from "./i9-fixtures";
import { type FlightSpec, F1, F2, GOING, LANDING, LEVELS, RISE, WIDTH, stairFile } from "./stair-flight-fixtures";

const stairOf = (r: BimElement | undefined) => (r ? asStair(r) : null);

function importStair(text: string) {
  const host = hostModel(LEVELS);
  const plan = importIfc(text, { model: host, referenceId: "ref", sourceKey: "v1", sourceId: "ver-1", label: "Stair", disciplines: ["architecture"] });
  const kind: string = "architecture.stair";
  const records: BimElement[] = plan.records.filter((r) => r.kind === kind);
  return { plan, host, records };
}

/** Why the stair stays linked. Its flights stay with it; a landing is a slab of its own again. */
const reasons = (text: string) => {
  const { plan, records } = importStair(text);
  expect(records).toEqual([]);
  return plan.report.classes.filter((c) => c.classId === "arch.stair").flatMap((c) => c.linked.map((l) => `${c.label}: ${l.reason}`));
};

/** Points and flights turned `deg` about the origin. */
const turned = (deg: number) => {
  const [c, s] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
  const at = ([x, y]: readonly [number, number]): readonly [number, number] => [x * c - y * s, x * s + y * c];
  return { at, flight: (f: FlightSpec): FlightSpec => ({ ...f, foot: at(f.foot), u: at(f.u) }) };
};

describe("a stair written as its flights", () => {
  it("a half-turn stair comes in as one U stair, its flights and landing with it", () => {
    const text = stairFile("HALF_TURN_STAIR", [F1, F2], LANDING);
    const { plan, host, records } = importStair(text);
    expect(records).toHaveLength(1);
    const stair = stairOf(records[0]);
    expect(stair).toMatchObject({ levelId: "L1", start: { x: 0, y: 0 }, end: { x: 0, y: 3080 }, widthMm: 1100, risers: 26, flight1Risers: 12, form: "u_shape", turn: "right", wellGapMm: 385, landingDepthMm: 1150 });
    const g = stair ? stairGeometry(stair, host.elements) : null;
    expect(g).toMatchObject({ topLevelId: "L2", risers: 26 });
    expect(g?.riserMm).toBeCloseTo(RISE, 3);
    // The flights and the landing came in with it: nothing else was made of them, and they count as converted.
    expect(plan.records.filter((r) => r.kind === "slab")).toEqual([]);
    expect(new Set(plan.converted.values()).size).toBe(1);
    expect(plan.converted.size).toBe(4);
    const parts = [...text.matchAll(/=IFC(?:STAIRFLIGHT|SLAB)\('([^']+)'/g)].map((match) => match[1]);
    expect(records[0]).toMatchObject({ provenance: { ifcPartGlobalIds: parts } });
    expect(parts).toHaveLength(3);
    expect(plan.report.classes.find((c) => c.classId === "arch.stair")).toMatchObject({ converted: 1, linked: [] });
    expect(plan.report.classes.flatMap((c) => c.linked)).toEqual([]);
  });

  it("the second flight on the other side turns it left; a quarter turn is an L", () => {
    const mirrored = LANDING.map(([x, y]) => [-x, y] as const);
    const left = importStair(stairFile("HALF_TURN_STAIR", [F1, { ...F2, foot: [-(WIDTH + 385), 11 * GOING] }], mirrored)).records[0];
    expect(stairOf(left)).toMatchObject({ form: "u_shape", turn: "left", wellGapMm: 385, landingDepthMm: 1150 });
    // An L: 12 risers north, then 14 east leaving the middle of a 1100 mm square landing.
    const l = importStair(stairFile("QUARTER_TURN_STAIR", [F1, { foot: [WIDTH / 2, 11 * GOING + WIDTH / 2], u: [1, 0], risers: 14, z0: 12 * RISE }], [[-550, 3080], [550, 3080], [550, 4180], [-550, 4180]])).records[0];
    expect(stairOf(l)).toMatchObject({ start: { x: 0, y: 0 }, end: { x: 0, y: 3080 }, risers: 26, flight1Risers: 12, form: "l_shape", turn: "right", landingDepthMm: 1100 });
  });

  it("one flight is a straight stair with its risers", () => {
    const { records } = importStair(stairFile("STRAIGHT_RUN_STAIR", [{ foot: [0, 0], u: [1, 0], risers: 26, z0: 0 }], null));
    expect(stairOf(records[0])).toMatchObject({ start: { x: 0, y: 0 }, end: { x: 25 * GOING, y: 0 }, widthMm: 1100, risers: 26 });
    expect(records[0] && "form" in records[0]).toBe(false);
  });

  it("keeps a separate top landing out of the flight evidence", () => {
    const flight = { foot: [0, 0], u: [1, 0], risers: 26, z0: 0 } as const;
    const text = stairFile("STRAIGHT_RUN_STAIR", [flight], [[7000, -550], [8200, -550], [8200, 550], [7000, 550]]);
    const { records } = importStair(text);
    const flightId = text.match(/=IFCSTAIRFLIGHT\('([^']+)'/)?.[1];
    expect(flightId).toBeDefined();
    expect(records[0]).toMatchObject({ provenance: { ifcPartGlobalIds: [flightId] } });
  });

  it("stays linked as one stair, with its reason, when its flights don't make a stair drawn here", () => {
    // The file says how many risers a flight has, and its treads disagree.
    expect(reasons(stairFile("HALF_TURN_STAIR", [F1, F2], LANDING, { statedRisers: 13 }))).toEqual(["Stairs: a flight of it says 13 risers but has 11 treads"]);
    // The file calls it a half turn and its flights go on straight.
    expect(reasons(stairFile("HALF_TURN_STAIR", [F1, { ...F2, foot: [0, 11 * GOING + 1150], u: [0, 1] }], [[-550, 3080], [550, 3080], [550, 4230], [-550, 4230]]))).toEqual(["Stairs: the file calls it HALF_TURN_STAIR, but its flights make a straight run with a landing"]);
    // A spiral isn't a form a stair here is drawn in.
    expect(reasons(stairFile("SPIRAL_STAIR", [F1, F2], LANDING))).toEqual(["Stairs: the file calls it SPIRAL_STAIR, and a stair here is a straight run, an L or a U"]);
    // Three flights.
    expect(reasons(stairFile("NOTDEFINED", [F1, F2, { ...F1, z0: 26 * RISE }], null))).toEqual(["Stairs: it has 3 flights, and a stair here has one or two"]);
  });

  it("a stair at an angle comes in the same", () => {
    const t = turned(37);
    const { records } = importStair(stairFile("HALF_TURN_STAIR", [t.flight(F1), t.flight(F2)], LANDING.map(t.at)));
    const stair = stairOf(records[0]);
    expect(stair).toMatchObject({ widthMm: 1100, risers: 26, flight1Risers: 12, form: "u_shape", turn: "right", wellGapMm: 385, landingDepthMm: 1150 });
    const [x, y] = t.at([0, 3080]);
    expect(Math.hypot((stair?.end.x ?? 0) - x, (stair?.end.y ?? 0) - y)).toBeLessThan(0.2);
  });

  it("stays linked when it doesn't rise from a level to a level", () => {
    // 25 risers of the same height end a riser below Level 2; drawn here it would be stretched to reach it.
    expect(reasons(stairFile("HALF_TURN_STAIR", [F1, { ...F2, risers: 13 }], LANDING))).toEqual(["Stairs: its last flight doesn't end at the height of a level, and a stair here rises from one level to another"]);
    expect(reasons(stairFile("STRAIGHT_RUN_STAIR", [{ ...F1, risers: 25, z0: RISE }], null))).toEqual(["Stairs: its first flight doesn't start on its level's floor"]);
  });

  it("stays linked when the stair drawn here wouldn't be the file's", () => {
    // A landing with a corner off; one wider than the flights; none at all.
    const notched = [LANDING[0], LANDING[1], [LANDING[2]![0], LANDING[2]![1] - 500], [LANDING[2]![0] - 500, LANDING[2]![1]], LANDING[3]] as (readonly [number, number])[];
    const plain = "Stairs: its landing isn't the plain rectangle a stair here draws between its flights";
    expect(reasons(stairFile("HALF_TURN_STAIR", [F1, F2], notched))).toEqual([plain]);
    expect(reasons(stairFile("HALF_TURN_STAIR", [F1, F2], [[-900, 3080], ...LANDING.slice(1, 3), [-900, 4230]]))).toEqual([plain]);
    expect(reasons(stairFile("HALF_TURN_STAIR", [F1, F2], null))).toEqual(["Stairs: the file gives no landing it can read between its flights"]);
    // The second flight starts 400 mm further on than the first one ends.
    expect(reasons(stairFile("HALF_TURN_STAIR", [F1, { ...F2, foot: [WIDTH + 385, 11 * GOING + 400] }], LANDING))).toEqual(["Stairs: a stair here can't be drawn with its flights where the file has them (its going, its landing or its turn differs)"]);
  });

  it("preserves a 1000 × 900 mm re-entrant notch as a separate slab even when all four outer corners match", () => {
    const inset = [...LANDING.slice(0, 3), [1300, 4230], [1300, 3330], [300, 3330], [300, 4230], ...LANDING.slice(3)] as const;
    const file = stairFile("HALF_TURN_STAIR", [F1, F2], inset);
    expect(reasons(file)).toEqual(["Stairs: its landing isn't the plain rectangle a stair here draws between its flights"]);
    const { plan } = importStair(file);
    const slabs = plan.records.filter((r) => r.kind === "slab");
    expect(slabs).toHaveLength(1);
    expect(slabs[0]?.outline.map(({ x, y }) => [x, y])).toEqual(expect.arrayContaining([...inset]));
    expect(plan.converted.size).toBe(1);
  });

  it("still converts a rectangular landing with extra points on its edges", () => {
    const split = [...LANDING.slice(0, 3), [800, 4230], ...LANDING.slice(3)] as const;
    expect(importStair(stairFile("HALF_TURN_STAIR", [F1, F2], split)).records).toHaveLength(1);
  });

  it("does not fill the gaps between 140 mm treads spaced 280 mm apart", () => {
    expect(reasons(stairFile("HALF_TURN_STAIR", [{ ...F1, insetMm: 70 }, F2], LANDING))).toEqual(["Stairs: a tread isn't the rectangle a stair here draws"]);
  });

  it("uses the same 10 mm drawing tolerance on the tread edges as on the flight endpoints", () => {
    expect(importStair(stairFile("HALF_TURN_STAIR", [{ ...F1, insetMm: 10 }, F2], LANDING)).records).toHaveLength(1);
    expect(reasons(stairFile("HALF_TURN_STAIR", [{ ...F1, insetMm: 11 }, F2], LANDING))).toEqual(["Stairs: a tread isn't the rectangle a stair here draws"]);
  });

  it("respects an explicit winding flight even when the parent says straight", () => {
    const file = stairFile("STRAIGHT_RUN_STAIR", [{ ...F1, risers: 26 }], null).replace(".STRAIGHT.", ".WINDER.");
    expect(reasons(file)).toEqual(["Stairs: the file calls a flight WINDER, and a stair here has straight flights"]);
  });

  it("compares the flight's own IFC counts with its geometry", () => {
    const file = stairFile("HALF_TURN_STAIR", [F1, F2], LANDING);
    expect(reasons(file.replace(",12,11,", ",13,11,"))).toEqual(["Stairs: a flight of it says 13 risers but has 11 treads"]);
    expect(reasons(file.replace(",12,11,", ",12,10,"))).toEqual(["Stairs: a flight of it says 10 treads but has 11"]);
  });

  it("checks each stated dimension independently and can read geometry with omitted IFC attributes", () => {
    const file = stairFile("HALF_TURN_STAIR", [F1, F2], LANDING);
    const fields = `,12,11,${RISE},${GOING},`;
    expect(reasons(file.replace(fields, `,12,11,200,${GOING},`))).toEqual(["Stairs: a flight's stated rise differs from its treads"]);
    expect(reasons(file.replace(fields, `,12,11,${RISE},350,`))).toEqual(["Stairs: a flight's stated going differs from its treads"]);
    expect(importStair(file.replace(fields, ",$,$,$,$,")).records).toHaveLength(1);
  });

  it("reads a flight's stated lengths in feet too when Revit wrote the file, and only then", () => {
    const file = stairFile("HALF_TURN_STAIR", [F1, F2], LANDING);
    const inFeet = (rise: number, going: number, app: string): string => file
      .replaceAll(`,${RISE},${GOING},`, `,${rise / 304.8},${going / 304.8},`)
      .replace("ENDSEC;\nEND-ISO", `#900001=IFCAPPLICATION($,'2011','${app}','${app}');\nENDSEC;\nEND-ISO`);
    expect(inFeet(RISE, GOING, "Autodesk Revit Architecture 2011")).toContain("IFCAPPLICATION");
    expect(importStair(inFeet(RISE, GOING, "Autodesk Revit Architecture 2011")).records).toHaveLength(1);
    expect(reasons(inFeet(200, GOING, "Autodesk Revit Architecture 2011"))).toEqual(["Stairs: a flight's stated rise differs from its treads"]);
    expect(reasons(inFeet(RISE, 350, "Autodesk Revit Architecture 2011"))).toEqual(["Stairs: a flight's stated going differs from its treads"]);
    expect(reasons(inFeet(RISE, GOING, "Other Tool"))).toEqual(["Stairs: a flight's stated rise differs from its treads"]);
    // A Revit file that writes them in its own unit still reads.
    expect(importStair(file.replace("ENDSEC;\nEND-ISO", "#900001=IFCAPPLICATION($,'2024','Autodesk Revit 2024','Revit');\nENDSEC;\nEND-ISO")).records).toHaveLength(1);
  });

  it("uses one unit interpretation for the whole flight", () => {
    const file = stairFile("HALF_TURN_STAIR", [F1, F2], LANDING)
      .replace("ENDSEC;\nEND-ISO", "#900001=IFCAPPLICATION($,'2011','Autodesk Revit Architecture','Revit');\nENDSEC;\nEND-ISO");
    const fields = `,${RISE},${GOING},`;
    for (const mixed of [`,${RISE / 304.8},${GOING},`, `,${RISE},${GOING / 304.8},`]) {
      expect(reasons(file.replace(fields, mixed))).toEqual(["Stairs: a flight's stated rise and going use inconsistent units"]);
    }
  });

  it("does not borrow another application's unit interpretation from a federated file", () => {
    const file = stairFile("HALF_TURN_STAIR", [F1, F2], LANDING)
      .replaceAll(`,${RISE},${GOING},`, `,${RISE / 304.8},${GOING / 304.8},`)
      .replace("ENDSEC;\nEND-ISO", [
        "#900001=IFCAPPLICATION($,'2011','Autodesk Revit Architecture','Revit');",
        "#900002=IFCAPPLICATION($,'1','Other Tool','Other');",
        "#900003=IFCOWNERHISTORY($,#900001,$,.ADDED.,$,$,$,0);",
        "ENDSEC;\nEND-ISO",
      ].join("\n"));
    const owned = file.replaceAll(",$,'Stair:Concrete Pan:", ",#900003,'Stair:Concrete Pan:");
    expect(reasons(file)).toEqual(["Stairs: a flight's stated rise differs from its treads"]);
    expect(importStair(owned).records).toHaveLength(1);
    expect(reasons(owned.replace("($,#900001,$,.ADDED.", "($,#900002,$,.ADDED."))).toEqual(["Stairs: a flight's stated rise differs from its treads"]);
  });

  it.each(["ft", "m"] as const)("reads coherent flight geometry and attributes in %s", (units) => {
    const file = stairFile("HALF_TURN_STAIR", [F1, F2], LANDING, { units });
    const { records } = importStair(file);
    expect(stairOf(records[0])).toMatchObject({ form: "u_shape", widthMm: 1100, landingDepthMm: 1150, flight1Risers: 12, risers: 26 });
  });

  it("stays linked when its first step is wider than the rest", () => {
    expect(reasons(stairFile("HALF_TURN_STAIR", [{ ...F1, firstWiderMm: 200 }, F2], LANDING))).toEqual(["Stairs: a flight of it has treads of different widths"]);
  });

  it("a landing the file types as a floor is still the stair's, and isn't made twice", () => {
    const text = stairFile("HALF_TURN_STAIR", [F1, F2], LANDING).replace(".LANDING.", ".FLOOR.");
    const { plan, records } = importStair(text);
    expect(records).toHaveLength(1);
    expect(plan.records.filter((r) => r.kind === "slab")).toEqual([]);
  });

  it("a landing at the top of one flight isn't the stair's: it comes in as a slab", () => {
    const one = { foot: [0, 0], u: [1, 0], risers: 26, z0: 0 } as const;
    const arrival = [[25 * GOING, -550], [25 * GOING + 1200, -550], [25 * GOING + 1200, 550], [25 * GOING, 550]] as const;
    const { plan, records } = importStair(stairFile("STRAIGHT_RUN_STAIR", [one], arrival));
    expect(records).toHaveLength(1);
    expect(plan.records.filter((r) => r.kind === "slab")).toHaveLength(1);
  });

  it("stays linked when the file lists a flight twice", () => {
    const file = stairFile("HALF_TURN_STAIR", [F1, F2], LANDING);
    const at = file.lastIndexOf("IFCRELAGGREGATES");
    const text = file.slice(0, at) + file.slice(at).replace(/\((#\d+),/, "($1,$1,");
    expect(text).not.toBe(file);
    expect(reasons(text)).toEqual(["Stairs: its shape is a stair with incomplete or repeated parts"]);
  });
});
