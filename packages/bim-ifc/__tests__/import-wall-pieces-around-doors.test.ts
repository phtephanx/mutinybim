/**
 * @jest-environment node
 *
 * Some exporters write a wall with doors as separate pieces, one on each side of each door, with a full-height gap
 * where the door goes, instead of one body with a hole. ArchiCAD does it with faceted breps, and splits each piece's
 * end face beside a door where the door's floor meets it; Revit does it with one extrusion per piece. Such a wall
 * converts as one wall from the first piece's end to the last's when every gap holds exactly one of its doors or
 * windows, as wide as the gap or wider, reaching the wall's top. The door then sits in the wall and the model cuts its
 * hole, the gap's size: the door keeps its own, and its values say how far the gap reaches past it. Any other wall in
 * pieces stays linked with the reason. Synthetic STEP only.
 *
 * Fails before this change: every such wall stayed linked as "its shape is a mesh" or "it isn't one straight, upright
 * piece", and the doors in it with it.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { hostVoidsOf, landImport } from "@permitzip/bim-kernel";
import { importIfc } from "../src";
import { hostModel, IfcText } from "./i9-fixtures";

type P3 = readonly [number, number, number];

beforeAll(() => installFirstPartyAddOns());

const opts = { model: hostModel(), referenceId: "ref", sourceKey: "v1", sourceId: "ver-1", label: "Pieces", disciplines: ["architecture"] };
const num = (n: number): string => (Number.isInteger(n) ? `${n}.` : String(n));

/** A faceted brep of the given faces, each one loop of corners. */
function brep(f: IfcText, faces: readonly (readonly P3[])[]): number {
  const ids = faces.map((pts) => {
    const loop = f.add("IFCPOLYLOOP", `(${pts.map(([x, y, z]) => `#${f.pt(x, y, z)}`).join(",")})`);
    return f.add("IFCFACE", `(#${f.add("IFCFACEOUTERBOUND", `#${loop},.T.`)})`);
  });
  return f.add("IFCFACETEDBREP", `#${f.add("IFCCLOSEDSHELL", `(${ids.map((id) => `#${id}`).join(",")})`)}`);
}

/**
 * The faces of a box from x0 to x1 along x, `thickness` across and `height` tall, as ArchiCAD writes a wall piece
 * beside a door: each end listed in `split` has its end face cut in two at `at` above the bottom, and the long faces
 * carry that corner too.
 */
function pieceFaces(x0: number, x1: number, thickness: number, height: number, split: readonly ("start" | "end")[] = [], at = 90): P3[][] {
  const h = thickness / 2;
  const s = split.includes("start");
  const e = split.includes("end");
  const endFaces = (x: number, cut: boolean): P3[][] => cut
    ? [[[x, -h, 0], [x, h, 0], [x, h, at], [x, -h, at]], [[x, -h, at], [x, h, at], [x, h, height], [x, -h, height]]]
    : [[[x, -h, 0], [x, h, 0], [x, h, height], [x, -h, height]]];
  const side = (y: number): P3[] => [[x0, y, height], ...(s ? [[x0, y, at] as P3] : []), [x0, y, 0], [x1, y, 0], ...(e ? [[x1, y, at] as P3] : []), [x1, y, height]];
  return [
    [[x0, -h, 0], [x1, -h, 0], [x1, h, 0], [x0, h, 0]],
    [[x0, -h, height], [x0, h, height], [x1, h, height], [x1, -h, height]],
    side(-h),
    side(h),
    ...endFaces(x0, s),
    ...endFaces(x1, e),
  ];
}

/** A door or window with no link to any wall: a `width` × `depth` body `height` tall centred on `at`, starting `z` up. */
function loose(f: IfcText, kind: "door" | "window", mark: string, at: readonly [number, number], z: number, width: number, height: number, overallWidth = width, depth = 200): number {
  const shape = f.body([f.extrude(f.rect(width, depth), height)]);
  return f.product("Level 1", kind === "door" ? "IFCDOOR" : "IFCWINDOW", mark, [at[0], at[1], z], shape, `${num(height)},${num(overallWidth)}`, { tag: mark });
}

/** A wall written as one extrusion per piece: each [from, to] along x, `thickness` across, `height` tall. */
function extrudedPieces(f: IfcText, name: string, pieces: readonly (readonly [number, number])[], thickness: number, height: number): number {
  const items = pieces.map(([a, b]) => f.extrude(f.rect(b - a, thickness, [(a + b) / 2, 0]), height));
  return f.product("Level 1", "IFCWALL", name, [0, 0, 0], f.body(items), ".STANDARD.");
}

function brepPieces(f: IfcText, name: string, pieces: readonly P3[][][]): number {
  return f.product("Level 1", "IFCWALL", name, [0, 0, 0], f.body(pieces.map((faces) => brep(f, faces)), "Body", "Brep"), ".STANDARD.");
}

/** Why each object stayed linked, one entry per object. */
function linkedReasons(plan: ReturnType<typeof importIfc>): string[] {
  return plan.report.classes.flatMap((c) => c.linked.flatMap((l) => Array<string>(l.count).fill(l.reason)));
}

const GAP_NOT_FILLED = "it is in pieces, and a gap between them isn't filled by one door or window as wide as the gap that reaches the wall's top";

describe("a wall written as pieces with a gap at each door", () => {
  it("as breps with split end faces, one door in the gap: converts as one wall, with the door in it", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    // Pieces 0–2000 and 3000–5000, 100 thick and 2710 tall; the door's frame (1040) laps 20 mm onto each piece,
    // its leaf (OverallWidth) is 960, and it stands 90 up, on the finished floor, to the wall's top.
    brepPieces(f, "Partition", [pieceFaces(0, 2000, 100, 2710, ["end"]), pieceFaces(3000, 5000, 100, 2710, ["start"])]);
    loose(f, "door", "D1", [2500, 0], 90, 1040, 2620, 960);
    const plan = importIfc(f.text(), opts);
    expect(linkedReasons(plan)).toEqual([]);
    const wall = plan.records.find((r) => r.kind === "wall");
    const door = plan.records.find((r) => r.kind === "opening");
    expect(wall).toMatchObject({ start: { x: 0, y: 0 }, end: { x: 5000, y: 0 }, thickness: 100, height: 2710 });
    expect(door).toMatchObject({ openingType: "door", hostId: wall?.id, offset: 2500, width: 960, height: 2620 });
    // The gap is the hole: 20 past the leaf each side and, under its finished floor, 90 below it.
    expect(door?.kind === "opening" ? door.values : null).toEqual({ "opening.sill_mm": 90, "opening.cut_start_mm": 20, "opening.cut_end_mm": 20, "opening.cut_below_mm": 90 });
    const landed = landImport(opts.model, plan.records);
    expect(landed.dropped).toEqual([]);
    const voids = hostVoidsOf(landed.model.elements, wall!.id);
    expect(voids.map((v) => v.elementId)).toEqual([door!.id]);
    const xs = voids[0]!.profile.map((q) => q.x), ys = voids[0]!.profile.map((q) => q.y);
    expect([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]).toEqual([2000, 3000, 0, 2710]);
  });

  it("as extrusions, two doors the file links to it: converts as one wall, each door at its gap", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    const wall = extrudedPieces(f, "Storage", [[0, 1500], [2400, 4000], [4900, 6000]], 100, 2000);
    // Doors taller than this low wall, each as wide as its gap.
    f.door("Level 1", wall, [0, 0], 1950, 900, 2100, "D1");
    f.door("Level 1", wall, [0, 0], 4450, 900, 2100, "D2");
    const plan = importIfc(f.text(), opts);
    expect(linkedReasons(plan)).toEqual([]);
    const record = plan.records.find((r) => r.kind === "wall");
    expect(record).toMatchObject({ start: { x: 0, y: 0 }, end: { x: 6000, y: 0 }, thickness: 100, height: 2000 });
    const doors = plan.records.filter((r) => r.kind === "opening");
    expect(doors.map((d) => d.kind === "opening" && [d.hostId, d.offset, d.width])).toEqual([[record?.id, 1950, 900], [record?.id, 4450, 900]]);
  });

  it("a gap with no door or window in it: stays linked, with the reason", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    brepPieces(f, "Gap", [pieceFaces(0, 2000, 100, 2710, ["end"]), pieceFaces(3000, 5000, 100, 2710, ["start"])]);
    extrudedPieces(f, "Gaps", [[0, 1500], [2400, 4000], [4900, 6000]], 100, 2000);
    const plan = importIfc(f.text(), opts);
    expect(plan.records.filter((r) => r.kind === "wall")).toEqual([]);
    expect(linkedReasons(plan)).toEqual([GAP_NOT_FILLED, GAP_NOT_FILLED]);
  });

  it("a door that doesn't fill its gap, too narrow or too low: the wall stays linked, and the door with it", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    // A 1500 gap holding a 900 door.
    brepPieces(f, "Wide gap", [pieceFaces(0, 2000, 100, 2710, ["end"]), pieceFaces(3500, 5000, 100, 2710, ["start"])]);
    loose(f, "door", "Narrow", [2750, 0], 90, 900, 2620);
    // A 1000 gap holding a door as wide that stops 600 short of the top.
    const low = IfcText.start();
    low.storey("Level 1", 0);
    brepPieces(low, "Full-height gap", [pieceFaces(0, 2000, 100, 2710, ["end"]), pieceFaces(3000, 5000, 100, 2710, ["start"])]);
    loose(low, "door", "Low", [2500, 0], 0, 1000, 2110);
    for (const text of [f.text(), low.text()]) {
      const plan = importIfc(text, opts);
      expect(plan.records).toEqual([]);
      expect(linkedReasons(plan).sort()).toEqual([GAP_NOT_FILLED, "the wall it is in stays on the linked model"].sort());
    }
  });
});

describe("a wall in pieces each shorter than the wall is thick", () => {
  it("two stubs either side of a door the file links to it: converts along the line through both, with the door in it", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    // Stubs 30 and 35 long, 100 thick and 2710 tall, with a 975 gap that the door fills.
    const wall = extrudedPieces(f, "Stubs", [[0, 30], [1005, 1040]], 100, 2710);
    f.door("Level 1", wall, [0, 0], 517.5, 975, 2710, "D1");
    const plan = importIfc(f.text(), opts);
    expect(linkedReasons(plan)).toEqual([]);
    const record = plan.records.find((r) => r.kind === "wall");
    // Either way along the line: the stubs alone don't say which end is the start.
    expect(record).toMatchObject({ thickness: 100, height: 2710 });
    const ends = record?.kind === "wall" ? [record.start, record.end].sort((p, q) => p.x - q.x) : [];
    expect(ends).toEqual([{ x: 0, y: 0 }, { x: 1040, y: 0 }]);
    const door = plan.records.find((r) => r.kind === "opening");
    expect(door).toMatchObject({ hostId: record?.id, width: 975 });
    expect(door?.kind === "opening" && record?.kind === "wall" && Math.abs(door.offset - Math.abs(517.5 - record.start.x))).toBeLessThan(0.1);
  });

  it("a door the file doesn't link, whose frame leaves less than 50 mm of the wall: both stay linked, the wall with the gap's reason", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    // As one sample writes it: the frame (1010) laps onto each stub, leaving 30 mm of the 1040 wall beside it.
    extrudedPieces(f, "Stubs", [[0, 30], [1005, 1040]], 100, 2710);
    loose(f, "door", "D1", [517.5, 0], 0, 1010, 2710, 930);
    const plan = importIfc(f.text(), opts);
    expect(plan.records).toEqual([]);
    expect(linkedReasons(plan).sort()).toEqual([GAP_NOT_FILLED, "the file doesn't say which wall it is in, and it isn't inside a wall on its level, lined up with it"].sort());
  });
});
