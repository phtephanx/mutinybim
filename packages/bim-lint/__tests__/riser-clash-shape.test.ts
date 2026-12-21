/**
 * @jest-environment node
 *
 * A rectangular riser's clash body lies the way the riser is drawn.
 *
 * Before: the clash body of a plumb run always carried its width along plan
 * east-west, whatever the kernel drew (`segmentWidthAxis`): a 24" x 12" riser
 * off an east-west leg is drawn 24" north-south, and one dropped straight
 * between two openings follows the openings, but both were tested as 24"
 * east-west, so a clash 9" north of the riser was missed and one 9" east of it
 * was invented.
 */
import { DEFAULT_SETTINGS, planCommit, segmentRings, ringPoint, type Command, type ModelState, type PartTypeDefinition, type RunSegment, type RunSize } from "@permitzip/bim-kernel";
import { elementShape } from "../src";
import { IndexState } from "../src/index-state";

const FT = 304.8;
const IN = 25.4;
const SA = { id: "sa", kind: "supply_air" as const };
const WIDE: RunSize = { shape: "rect", width: 24 * IN, height: 12 * IN };

function commit(model: ModelState, command: Command): ModelState {
  const d = planCommit(model, [], { idempotencyKey: `t-${model.revision}-key`, baseRevision: model.revision, actor: { id: "t", name: "T", kind: "human" }, command });
  if (!d.ok) throw new Error(d.error.message);
  return d.model;
}

function empty(): ModelState {
  const m: ModelState = { modelId: "riser-clash", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  return commit(m, { type: "create_level", levelId: "lvl-1", name: "Level 1", elevationMm: 0 });
}

/** A box with one 24" x 12" duct opening, 24" along `widthAxis`. */
function boxType(name: string, face: "bottom" | "top", widthAxis: [number, number, number]): PartTypeDefinition {
  return {
    familyName: name, typeName: name, category: "mechanical_equipment", typeParams: [], typeValues: {}, instanceParams: [],
    connectors: [{
      id: face === "bottom" ? "supply" : "feed", label: face === "bottom" ? "Supply air" : "Feed", domain: "duct", systemKind: "supply_air",
      position: [0, 0, face === "bottom" ? 0 : 12 * IN], direction: [0, 0, face === "bottom" ? -1 : 1],
      shape: "rect", width: 24 * IN, height: 12 * IN, flowDirection: face === "bottom" ? "out" : "in", widthAxis,
    }],
    geometry: [{ kind: "box", center: [0, 0, 6 * IN], size: [30 * IN, 30 * IN, 12 * IN] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [30 * IN, 30 * IN] }],
    tagFields: ["mark"],
    source: { kind: "builtin", libraryVersion: "test" },
  };
}

function riserOf(m: ModelState): RunSegment {
  const plumb = Object.values(m.elements).filter((e): e is RunSegment => e.kind === "run_segment" && e.start.x === e.end.x && e.start.y === e.end.y);
  if (plumb.length !== 1) throw new Error(`expected one riser, got ${plumb.length}`);
  return plumb[0]!;
}

/** Plan size of the riser's clash body and of the section the kernel draws. */
function spans(m: ModelState): { clash: { x: number; y: number }; drawn: { x: number; y: number } } {
  const riser = riserOf(m);
  const shape = elementShape(m.elements, riser, () => null);
  if (!shape) throw new Error("the riser has no clash body");
  const pts = shape.pieces().flatMap((piece) => piece.points);
  const span = (list: ReadonlyArray<{ x: number; y: number }>, k: "x" | "y") => Math.max(...list.map((q) => q[k])) - Math.min(...list.map((q) => q[k]));
  const ring = segmentRings(m.elements, riser).start;
  const corners = [0, 1, 2, 3].map((k) => ringPoint(ring, Math.PI / 4 + (k * Math.PI) / 2));
  return { clash: { x: span(pts, "x"), y: span(pts, "y") }, drawn: { x: span(corners, "x"), y: span(corners, "y") } };
}

describe("a rectangular riser's clash body", () => {
  it("follows the elbow that turns into it: 24\" north-south off an east-west leg", () => {
    const m = commit(empty(), { type: "route_run", idPrefix: "r", levelId: "lvl-1", domain: "duct", size: WIDE, elevationMm: 10 * FT, system: SA, points: [{ x: 0, y: 0 }, { x: 10 * FT, y: 0, elevationMm: 14 * FT }, { x: 20 * FT, y: 0 }] });
    const s = spans(m);
    expect(s.drawn.x).toBeCloseTo(12 * IN, 3);
    expect(s.drawn.y).toBeCloseTo(24 * IN, 3);
    expect(s.clash.x).toBeCloseTo(s.drawn.x, 3);
    expect(s.clash.y).toBeCloseTo(s.drawn.y, 3);
  });

  it("follows the part openings a drop joins: 24\" east-west between two openings 24\" wide east-west", () => {
    let m = empty();
    m = commit(m, { type: "place_part", partId: "rtu", typeId: "pt-rtu", partType: boxType("Rooftop unit", "bottom", [1, 0, 0]), levelId: "lvl-1", position: { x: 0, y: 0 }, offsetMm: 12 * FT, mark: "RTU-1" });
    m = commit(m, { type: "place_part", partId: "drop", typeId: "pt-drop", partType: boxType("Drop fitting", "top", [1, 0, 0]), levelId: "lvl-1", position: { x: 0, y: 0 }, offsetMm: 7 * FT, mark: "DF-1" });
    m = commit(m, {
      type: "route_run", idPrefix: "d", levelId: "lvl-1", domain: "duct", size: WIDE, elevationMm: 10 * FT, system: SA, points: [],
      from: { kind: "part", partId: "rtu", connectorId: "supply" }, to: { kind: "part", partId: "drop", connectorId: "feed" },
    });
    const s = spans(m);
    expect(s.drawn.x).toBeCloseTo(24 * IN, 3);
    expect(s.drawn.y).toBeCloseTo(12 * IN, 3);
    expect(s.clash.x).toBeCloseTo(s.drawn.x, 3);
    expect(s.clash.y).toBeCloseTo(s.drawn.y, 3);
  });

  it("a cached drop follows changes to the opening's placement and shared type", () => {
    let m = empty();
    m = commit(m, { type: "place_part", partId: "rtu", typeId: "pt-rtu", partType: boxType("Rooftop unit", "bottom", [1, 0, 0]), levelId: "lvl-1", position: { x: 0, y: 0 }, offsetMm: 12 * FT, mark: "RTU-1" });
    m = commit(m, {
      type: "route_run", idPrefix: "d", levelId: "lvl-1", domain: "duct", size: WIDE, elevationMm: 10 * FT, system: SA,
      points: [{ x: 0, y: 0, elevationMm: 10 * FT }], from: { kind: "part", partId: "rtu", connectorId: "supply" },
    });
    const idx = new IndexState(m.elements);
    idx.buildAll();
    const width = () => {
      const pts = idx.body("d-s1")!.pieces().flatMap((piece) => piece.points);
      return Math.max(...pts.map(q => q.x)) - Math.min(...pts.map(q => q.x));
    };
    expect(width()).toBeCloseTo(24 * IN, 3);
    const rtu = m.elements.rtu;
    const type = m.elements["pt-rtu"];
    if (rtu?.kind !== "part" || type?.kind !== "part_type") throw new Error("Missing test unit.");
    const moved = { ...m.elements, rtu: { ...rtu, rotationDeg: 90 } };
    idx.apply(moved, ["rtu"]);
    expect(width()).toBeCloseTo(12 * IN, 3);
    idx.apply({ ...moved, "pt-rtu": { ...type, definition: boxType("Rooftop unit", "bottom", [0, 1, 0]) } }, ["pt-rtu"]);
    expect(width()).toBeCloseTo(24 * IN, 3);
  });

  it("leaves a level run as it was: width level and square to travel", () => {
    const m = commit(empty(), { type: "route_run", idPrefix: "r", levelId: "lvl-1", domain: "duct", size: WIDE, elevationMm: 10 * FT, system: SA, points: [{ x: 0, y: 0 }, { x: 10 * FT, y: 0 }] });
    const seg = Object.values(m.elements).find((e): e is RunSegment => e.kind === "run_segment");
    const shape = seg ? elementShape(m.elements, seg, () => null) : null;
    const pts = shape?.pieces().flatMap((piece) => piece.points) ?? [];
    expect(Math.max(...pts.map((q) => q.y)) - Math.min(...pts.map((q) => q.y))).toBeCloseTo(24 * IN, 3);
    expect(Math.max(...pts.map((q) => q.z)) - Math.min(...pts.map((q) => q.z))).toBeCloseTo(12 * IN, 3);
  });
});
