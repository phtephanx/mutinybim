/** @jest-environment node */
import { asElementId } from "@permitzip/bim-kernel";
import { PackSet, withPackSet } from "@permitzip/bim-pack";
import { qty } from "@permitzip/bim-units";
import { CIVIL_PACK, DESIGN_VEHICLES, evaluateSweptPathTerrain, gradingSurfaceRecord, solveVehicleSweptPath, type TinFace } from "../src";
import { gradingSurfaceQuery } from "../src/surfaces";
import { footprintRise } from "../src/swept-footprint";

const set = PackSet.create([CIVIL_PACK]);
const surfaceId = "drive";
const vehicle = { ...DESIGN_VEHICLES.su_30, groundClearanceMm: 250 };
// SU-30 is 8 ft wide. The check samples y = 0 and y = +/-1073 mm (0.88 x 8 ft / 2), plus the bumper corners.

/** Strips running the whole length of the path. Each entry is [y, z] in mm. gap leaves one strip out. */
function strips(line: readonly (readonly [number, number])[], gap?: number, trailerOnly = false) {
  const points = line.flatMap(([y, z], i) => [-45000, trailerOnly ? -10000 : 10000].map((x) => ({
    id: `${i}/${x}`, easting: qty("length", x, "mm"), northing: qty("length", y, "mm"), elevation: qty("length", z, "mm"),
  })));
  const faces: TinFace[] = [];
  for (let i = 0; i < line.length - 1; i++) {
    if (i === gap) continue;
    const a = 2 * i;
    faces.push({ a, b: a + 1, c: a + 3 }, { a, b: a + 3, c: a + 2 });
  }
  if (trailerOnly) {
    const a = points.length;
    for (const y of [-5000, 5000]) for (const x of [-10000, 10000]) {
      points.push({ id: "flat/" + points.length, easting: qty("length", x, "mm"), northing: qty("length", y, "mm"), elevation: qty("length", 0, "mm") });
    }
    faces.push({ a, b: a + 1, c: a + 3 }, { a, b: a + 3, c: a + 2 });
  }
  return gradingSurfaceRecord(asElementId(surfaceId), { id: surfaceId, name: surfaceId, role: "proposed", linearUnit: "mm", sourceLinearUnit: "mm", points, faces });
}
const ridge = (y: number) => strips([[-5000, 0], [y - 200, 0], [y, 400], [y + 200, 0], [5000, 0]]);
const slot = (y: number) => strips([[-5000, 0], [y - 125, 0], [y + 125, 0], [5000, 0]], 1);
const check = (drive: ReturnType<typeof strips>) => withPackSet(set, () =>
  evaluateSweptPathTerrain(solveVehicleSweptPath([{ x: 0, y: 0 }, { x: 600, y: 0 }], vehicle), { drive }, { surfaceId }));

test("control: flat ground passes", () => expect(check(strips([[-5000, 0], [5000, 0]])).status).toBe("PASS"));
test("control: a 400 mm ridge under the centre line high-centres on 250 mm of clearance", () => {
  const r = check(ridge(0));
  expect(r.status).toBe("CONFLICT");
  expect(r.conflicts[0]).toMatchObject({ kind: "high_centred" });
  expect(r.conflicts[0]?.marginMm).toBeCloseTo(-150);
});
test("control: a 250 mm slot under the centre line is not evaluated", () => expect(check(slot(0)).status).toBe("NOT_EVALUATED"));
test("control: the same ridge and slot 3 m to the side do not matter", () => {
  expect(check(ridge(3000)).status).toBe("PASS");
  expect(check(slot(3000)).status).toBe("PASS");
});

test.each([-600, -400, 400, 600])("the same ridge %i mm off centre still high-centres", (y) => {
  const r = check(ridge(y));
  expect(r.conflicts.some((c) => c.kind === "high_centred")).toBe(true);
  expect(r.conflicts[0]?.marginMm).toBeCloseTo(-150);
});
test.each([-600, -400, 400, 600])("the same slot %i mm off centre is not a plain pass", (y) => expect(check(slot(y)).status).toBe("NOT_EVALUATED"));

test("a narrow slot under only the trailer invalidates coverage", () => {
  const drive = strips([[-5000, 0], [523, 0], [525, 0], [5000, 0]], 1, true);
  const result = withPackSet(set, () => evaluateSweptPathTerrain(
    solveVehicleSweptPath([{ x: 0, y: 0 }, { x: 600, y: 0 }], DESIGN_VEHICLES.wb_67),
    { drive }, { surfaceId, groundClearanceMm: 250 },
  ));
  expect(result.status).toBe("NOT_EVALUATED");
  expect(result.conflicts[0]).toMatchObject({ body: "trailer", kind: "off_surface" });
});

function surface(xyz: readonly (readonly [number, number, number])[], faces: TinFace[]) {
  const points = xyz.map(([x, y, z], i) => ({
    id: String(i), easting: qty("length", x, "mm"), northing: qty("length", y, "mm"), elevation: qty("length", z, "mm"),
  }));
  return gradingSurfaceRecord(asElementId(surfaceId), { id: surfaceId, name: surfaceId, role: "proposed", linearUnit: "mm", sourceLinearUnit: "mm", points, faces });
}

function patchedDrive(height: number, patchFirst: boolean, y = 350) {
  const flat = [{ a: 0, b: 1, c: 2 }, { a: 0, b: 2, c: 3 }];
  const patch = [{ a: 4, b: 5, c: 6 }, { a: 4, b: 6, c: 7 }];
  return surface([
    [-8500, -1700, 0], [2100, -1700, 0], [2100, 1700, 0], [-8500, 1700, 0],
    [-3700, y, 0], [-3200, y, 0], [-3200, y + 140, height], [-3700, y + 140, height],
  ], patchFirst ? [...patch, ...flat] : [...flat, ...patch]);
}

test.each([true, false])("overlapping ground of different heights cannot establish a margin (patch first %s)", first => {
  const r = check(patchedDrive(400, first));
  expect(r.status).toBe("NOT_EVALUATED");
  expect(r.conflicts[0]).toMatchObject({ kind: "ambiguous_surface", marginMm: null });
  expect(check(patchedDrive(0, first)).status).toBe("PASS");
  expect(check(patchedDrive(400, first, 1400)).status).toBe("PASS");
});

test("the peak difference can be inside a diagonal, with zero rise at its endpoints", () => {
  const record = surface([[0, -500, 0], [1000, -500, 0], [0, 500, 0], [1000, 500, -1000]],
    [{ a: 0, b: 1, c: 2 }, { a: 1, b: 3, c: 2 }]);
  const tin = gradingSurfaceQuery(record);
  if (!tin) throw new Error("Expected valid ground");
  // On the diagonal x + y + 500 = 1000, rise is x (1000 - x) / 10000, peaking at x = 500.
  const rise = footprintRise(tin, { x: 0, y: 0 }, 0, 1000, 500, 0, 0, p => -p.x * (p.y + 500) / 10000);
  expect(rise).toBeCloseTo(25);
});

test("reuses the immutable grading index but invalidates on same-ID surface replacement", () => {
  const flat = patchedDrive(0, false);
  const first = gradingSurfaceQuery(flat);
  expect(gradingSurfaceQuery(flat)).toBe(first);
  expect(gradingSurfaceQuery(patchedDrive(400, false))).not.toBe(first);
});

test("repeated faces cannot supply the area missing from a gap", () => {
  const block = (a: number) => [{ a, b: a + 1, c: a + 2 }, { a, b: a + 2, c: a + 3 }];
  const ground = surface([
    [-8500, -1700, 0], [2100, -1700, 0], [2100, 400, 0], [-8500, 400, 0],
    [-8500, 402, 0], [2100, 402, 0], [2100, 1700, 0], [-8500, 1700, 0],
  ], [...block(0), ...block(4), ...block(0), ...block(4)]);
  expect(check(ground).status).toBe("NOT_EVALUATED");
});

test.each([[0, 20_000_000], [5_840_000_000, 20_000]])("rotated complete ground stays covered near easting %d mm", (origin, size) => {
  const coords = [-size, 0, size], c = Math.cos(0.05), s = Math.sin(0.05);
  const faces: TinFace[] = [];
  for (const a of [0, 1, 3, 4]) faces.push({ a, b: a + 3, c: a + 4 }, { a, b: a + 4, c: a + 1 });
  const points = coords.flatMap(x => coords.map((y): [number, number, number] =>
    [origin + x * c - y * s, origin / 3 + x * s + y * c, x * 0.03 - y * 0.004]));
  const drive = surface(points, faces);
  for (let i = 0; i < 10; i++) {
    const route = [0, 600].map(x => ({ x: origin + x * Math.cos(i * 0.673), y: origin / 3 + x * Math.sin(i * 0.673) }));
    const result = withPackSet(set, () => evaluateSweptPathTerrain(solveVehicleSweptPath(route, vehicle), { drive }, { surfaceId }));
    expect(result.status).toBe("PASS");
    expect(result.stations[0]?.tractor?.breakOverMarginMm).toBeCloseTo(250, 3);
  }
});
