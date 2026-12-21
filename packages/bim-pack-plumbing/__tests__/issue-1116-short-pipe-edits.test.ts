/** @jest-environment node */
import { dragLimit, straightPiece, validateModel } from "@permitzip/bim-kernel";
import { COPPER, CW, K15Model, PVC, SA, SAN } from "../../bim-kernel/__tests__/k15-fixtures";

// A vertical drop keeps the requested length independent of the drain's pitch.
function drop(lengthMm: number) {
  const m = new K15Model();
  m.ok({
    type: "route_run", idPrefix: "drop", levelId: "lvl-1", domain: "pipe", size: PVC(1.5), system: SAN,
    elevationMm: 600, points: [{ x: 0, y: 0 }, { x: 0, y: 0, elevationMm: 600 - lengthMm }],
  });
  return m;
}

const split = (atMm: number, segmentId = "drop-s1") => ({ type: "split_run" as const, segmentId, idPrefix: "cut", atMm });
const shorten = (z: number, elementId = "drop-s1") => ({ type: "drag_run" as const, elementId, grip: "end" as const, delta: { x: 0, y: 0, z } });

describe("#1116 short pipe edits", () => {
  it.each([90, 48.26])("routes, splits and drags to the same %s mm length", (length) => {
    const routed = drop(length);
    const cut = drop(300);
    cut.ok(split(length));
    const dragged = drop(100);
    const cmd = shorten(100 - length);
    expect(dragLimit(dragged.head, cmd)).toMatchObject({ fraction: 1, binding: null });
    dragged.ok(cmd);

    for (const m of [routed, cut, dragged]) {
      const piece = m.seg("drop-s1");
      expect(piece.start.z - piece.end.z).toBeCloseTo(length, 3);
      expect(validateModel(m.head)).toEqual([]);
    }
    expect(cut.seg("cut-s1").start).toEqual(cut.seg("drop-s1").end);
    expect(cut.seg("cut-s1").links.start).toEqual({ elementId: "drop-s1", port: "end" });
  });

  it("refuses either short half and stops a drag at the 1.900 inch outside diameter", () => {
    const m = drop(300);
    const before = m.head;
    const cmd = shorten(260);
    for (const edit of [split(40), split(260), cmd]) {
      expect(m.submit(edit)).toMatchObject({ ok: false, error: { code: "min_straight_length" } });
    }
    const limit = dragLimit(m.head, cmd);
    expect(limit.binding?.message).toContain(`can't be shorter than 0'-1 15/16"`);
    expect(m.head).toBe(before);
    if (!limit.accepted) throw new Error("expected a partial drag");
    // The solver backs off by about 0.01 mm to keep the rounded end legal.
    expect(300 - limit.accepted.z).toBeCloseTo(48.26, 1);
    m.ok({ ...cmd, delta: limit.accepted });
    expect(validateModel(m.head)).toEqual([]);
  });

  it("keeps room for a short-sweep elbow and names it at the drag stop", () => {
    const m = new K15Model();
    m.ok({
      type: "route_run", idPrefix: "arm", levelId: "lvl-1", domain: "pipe", size: PVC(2), system: SAN,
      elevationMm: 600, points: [{ x: 0, y: 0 }, { x: 300, y: 0 }, { x: 300, y: 0, elevationMm: 300 }],
    });
    const seg = m.seg("arm-s2");
    const takeout = straightPiece(m.head.elements, seg).cutStart;
    // 70 mm clears a 2.375 inch OD, but the elbow needs more.
    expect(takeout).toBeGreaterThan(70);
    expect(takeout).toBeLessThan(150);
    expect(m.refused(split(70, seg.id))).toContain("the fittings at its ends need");
    const cmd = shorten(230, seg.id);
    expect(m.refused(cmd)).toContain("the fittings at its ends need");
    const limit = dragLimit(m.head, cmd);
    expect(limit.binding?.message).toMatch(/elbow needs/);
    if (!limit.accepted) throw new Error("expected a partial drag");
    // The 300 mm arm falls 6.25 mm at 1/4 in per foot. The specified outlet stays at 300 mm.
    expect(seg.start.z).toBeCloseTo(600 - 300 / 48, 3);
    expect(seg.end.z).toBeCloseTo(300, 3);
    expect(seg.start.z - seg.end.z - limit.accepted.z).toBeCloseTo(takeout, 1);
    m.ok({ ...cmd, delta: limit.accepted });
    expect(validateModel(m.head)).toEqual([]);
  });

  it("keeps the model minimum for duct", () => {
    const m = new K15Model();
    m.ok({
      type: "route_run", idPrefix: "duct", levelId: "lvl-1", domain: "duct", size: { shape: "round", diameter: 100 }, system: SA,
      elevationMm: 600, points: [{ x: 0, y: 0 }, { x: 300, y: 0 }],
    });
    expect(m.submit(split(90, "duct-s1"))).toMatchObject({ ok: false, error: { code: "min_straight_length" } });
    const cmd = { ...shorten(0, "duct-s1"), delta: { x: -210, y: 0, z: 0 } };
    expect(dragLimit(m.head, cmd).accepted?.x).toBeCloseTo(-150, 1);
    m.ok(split(150, "duct-s1"));
  });
});

describe("#1116, corner trims share the size floor with routing", () => {
  const pipe = { type: "route_run" as const, domain: "pipe" as const, levelId: "lvl-1", elevationMm: 600, size: COPPER(1.5), system: CW };
  const corner = { type: "trim_extend_runs" as const, mode: "corner" as const, primaryId: "a-s1", targetIds: ["b-s1"], keepSide: "start" as const, idPrefix: "corner" };

  it.each([[90, 500], [500, 90]])("matches a directly routed %s × %s mm elbow and restores the open ends on undo", (x, y) => {
    const direct = new K15Model();
    direct.ok({ ...pipe, idPrefix: "r", points: [{ x: 0, y: 0 }, { x, y: 0 }, { x, y }] });
    const m = new K15Model();
    m.ok({ ...pipe, idPrefix: "a", points: [{ x: 0, y: 0 }, { x: x + 200, y: 0 }] });
    m.ok({ ...pipe, idPrefix: "b", points: [{ x, y: 20 }, { x, y }] });
    const a = m.seg("a-s1");
    const b = m.seg("b-s1");
    const edit = m.ok(corner);
    for (const [id, ref] of [["a-s1", "r-s1"], ["b-s1", "r-s2"]] as const) {
      const expected = straightPiece(direct.head.elements, direct.seg(ref));
      expect(straightPiece(m.head.elements, m.seg(id))).toEqual(expected);
    }
    expect(validateModel(m.head)).toEqual([]);
    m.ok({ type: "undo", revision: edit.revision });
    expect(m.seg(a.id)).toMatchObject({ start: a.start, end: a.end, links: a.links });
    expect(m.seg(b.id)).toMatchObject({ start: b.start, end: b.end, links: b.links });
  });

  it("refuses to move a connected end and leaves its elbow in place", () => {
    const m = new K15Model();
    m.ok({ ...pipe, idPrefix: "a", points: [{ x: 0, y: 0 }, { x: 500, y: 0 }, { x: 500, y: -500 }] });
    m.ok({ ...pipe, idPrefix: "b", points: [{ x: 90, y: 20 }, { x: 90, y: 500 }] });
    const before = m.seg("a-s1");
    expect(before.links.end).toBeDefined();
    expect(m.submit(corner)).toMatchObject({ ok: false, error: { code: "already_exists" } });
    expect(m.seg("a-s1")).toBe(before);
    expect(validateModel(m.head)).toEqual([]);
  });

  it("keeps the pipe diameter floor and the model minimum for duct", () => {
    const duct = { ...pipe, domain: "duct" as const, system: SA, size: { shape: "round" as const, diameter: 100 } };
    for (const [base, x] of [[pipe, 40], [duct, 90]] as const) {
      const m = new K15Model();
      m.ok({ ...base, idPrefix: "a", points: [{ x: 0, y: 0 }, { x: 500, y: 0 }] });
      m.ok({ ...base, idPrefix: "b", points: [{ x, y: 400 }, { x, y: 2000 }] });
      expect(m.submit(corner)).toMatchObject({ ok: false, error: { code: "min_straight_length" } });
    }
  });
});
