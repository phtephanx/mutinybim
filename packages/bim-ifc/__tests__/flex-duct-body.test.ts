/**
 * @jest-environment node
 *
 * A flex duct is written as the tube the 3D view draws along its curve, not as one straight duct between its ends
 * (#258, item 2). The export never read the segment's flex path: the showcase's flex ducts had boxes 74 to 127 mm
 * off, and each port faced along the straight line between the ends instead of following the curve into its connection.
 */
import { flexPoints, flexRings, type BimElement, type RunSegment } from "@permitzip/bim-kernel";
import type { ReadEntity } from "../src";
import { ref, refs } from "./a13a-ifc-support";
import { dist, dot, exportShowcase, type ShowcaseFile, type V3 } from "./showcase-ports-support";

// RTU-1 uses flex at four diffusers and rigid returns. The three bath exhaust grilles are on M-401.
const flexTargets = [
  "sys-sa/sd-1", "sys-sa/sd-2", "sys-sa/sd-3", "sys-sa/sd-4",
  "sys-m401-ea/m401-eg-1", "sys-m401-ea/m401-eg-2", "sys-m401-ea/m401-eg-3",
];

let x: ShowcaseFile;
let flex: RunSegment[];

beforeAll(() => {
  x = exportShowcase();
  flex = Object.values(x.model.elements).filter((e: BimElement): e is RunSegment => e.kind === "run_segment" && e.flex !== undefined);
}, 120_000);

const levelZ = (seg: RunSegment): number => {
  const lv = x.model.elements[seg.levelId];
  return lv?.kind === "level" ? lv.elevationMm : 0;
};

/** Every point of a product's body in world coordinates; the body's items by type. */
function bodyOf(product: ReadEntity): { types: string[]; points: V3[] } {
  const frame = x.frameOf(ref(product, 5));
  const shape = x.get(ref(product, 6));
  const items = refs(shape, 2).flatMap((rep) => refs(x.get(rep), 3)).map(x.get);
  const points = items.flatMap((item) => {
    if (item.type !== "IFCTRIANGULATEDFACESET") return [];
    const list = x.get(ref(item, 0)).args[0];
    return list?.kind === "list" ? list.items.map((c) => (c.kind === "list" ? (c.items.map((n) => (n.kind === "number" ? n.value : NaN)) as unknown as V3) : ([NaN, NaN, NaN] as const))) : [];
  });
  return { types: items.map((i) => i.type), points: points.map((p) => x.world(frame, p)) };
}

const box = (points: readonly V3[]) => ({
  min: [0, 1, 2].map((i) => Math.min(...points.map((p) => p[i] ?? NaN))),
  max: [0, 1, 2].map((i) => Math.max(...points.map((p) => p[i] ?? NaN))),
});

describe("flex duct", () => {
  it("covers the four RTU-1 supply diffusers and three M-401 exhaust grilles", () => {
    expect(flex.map((seg) => `${seg.systemId}/${seg.links.end?.elementId}`).sort()).toEqual([...flexTargets].sort());
  });

  it("is written as the tube the 3D view draws along its curve: its box is the curve's box, a radius out", () => {
    for (const seg of flex) {
      const body = bodyOf(x.productOf(seg.id));
      expect({ id: seg.id, types: body.types }).toEqual({ id: seg.id, types: ["IFCTRIANGULATEDFACESET"] });
      const z = levelZ(seg);
      const rings = flexRings(seg).flatMap((r) => [-1, 1].flatMap((s) => [[r.center.x + s * r.a.x, r.center.y + s * r.a.y, r.center.z + s * r.a.z + z], [r.center.x + s * r.b.x, r.center.y + s * r.b.y, r.center.z + s * r.b.z + z]] as V3[]));
      const want = box(rings);
      const got = box(body.points);
      for (const i of [0, 1, 2]) {
        expect({ id: seg.id, axis: i, min: Math.abs((got.min[i] ?? NaN) - (want.min[i] ?? NaN)) <= 1, max: Math.abs((got.max[i] ?? NaN) - (want.max[i] ?? NaN)) <= 1 }).toEqual({ id: seg.id, axis: i, min: true, max: true });
      }
      // Every point of the curve is inside the body's box.
      for (const p of flexPoints(seg)) for (const i of [0, 1, 2] as const) {
        const value = i === 2 ? p.z + z : i === 1 ? p.y : p.x;
        expect(value).toBeGreaterThanOrEqual((got.min[i] ?? NaN) - 0.01);
        expect(value).toBeLessThanOrEqual((got.max[i] ?? NaN) + 0.01);
      }
    }
  });

  it("has a port at each end, where the curve ends, facing straight into the port it is connected to", () => {
    let pairs = 0;
    for (const seg of flex) {
      const ports = x.portsOf(seg.id);
      expect(ports).toHaveLength(2);
      const z = levelZ(seg);
      for (const [port, at, link] of [
        [ports[0], seg.start, seg.links.start],
        [ports[1], seg.end, seg.links.end],
      ] as const) {
        if (!port || !link) throw new Error(`${seg.id}: missing port or connection`);
        const mine = x.frameOf(ref(port, 5));
        expect(dist(mine.origin, [at.x, at.y, at.z + z])).toBeLessThan(0.01);
        const partners = x.partnersOf(port);
        expect(partners).toHaveLength(1);
        const [partner] = partners;
        if (!partner) throw new Error(`${seg.id}: no exported connection to ${link.elementId}`);
        expect(x.portsOf(link.elementId).map((p) => p.id)).toContain(partner.id);
        const theirs = x.frameOf(ref(partner, 5));
        expect(dist(mine.origin, theirs.origin)).toBeLessThan(1);
        // Opposite ways, to within half a degree.
        const name = port.args[2]?.kind === "string" ? port.args[2].value : "?";
        expect({ id: seg.id, port: name, opposite: dot(mine.z, theirs.z) < -Math.cos((0.5 * Math.PI) / 180) }).toEqual({ id: seg.id, port: name, opposite: true });
        pairs++;
      }
    }
    expect(pairs).toBe(2 * flexTargets.length);
  });
});
