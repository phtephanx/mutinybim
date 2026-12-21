/** @jest-environment node */
import { extractExportScene } from "../src/formats";
import { asElementId, DEFAULT_SETTINGS, planCommit, fittingBody, fittingMesh, ringPoint, withUpgradePolicy, type Command, type ModelState, type RunSize } from "@permitzip/bim-kernel";

const inch = 25.4;
const round = (diameter: number): RunSize => ({ shape: "round", diameter: diameter * inch });
function fixture(size: RunSize, neck = 7, family = "duct.tap.conical", topOffset?: number, elevationMm = 0) {
  const system = { id: "sys", name: "Air", kind: "exhaust_air" as const };
  let m: ModelState = { modelId: "fit", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const add = (command: Command) => {
    const d = withUpgradePolicy(() => true, () => planCommit(m, [], { idempotencyKey: "fit-" + m.revision, baseRevision: m.revision, actor: { id: "a", name: "A", kind: "human" }, command }, () => "2026-12-18T00:00:00Z"));
    if (!d.ok) throw Error(d.error.message);
    m = d.model;
  };
  add({ type: "create_level", levelId: "L1", name: "One", elevationMm });
  const run = { type: "route_run", levelId: "L1", domain: "duct", elevationMm: 3000, system } as const;
  add({ ...run, idPrefix: "main", size, points: [{ x: 0, y: 0 }, { x: 5000, y: 0 }] });
  if (topOffset !== undefined) {
    add({ ...run, idPrefix: "tap", elevationMm: 4500, size: round(neck),
      from: { kind: "run_branch", segmentId: "main-s1", face: "top", t: topOffset },
      points: [{ x: 2500, y: topOffset }, { x: 2500, y: 2000 }] });
  } else add({ ...run, idPrefix: "tap", size: round(neck), from: { kind: "run_branch", segmentId: "main-s1" }, points: [{ x: 2500, y: 0 }, { x: 2500, y: 2000 }] });
  if (family !== "duct.tap.conical") add({ type: "swap_fitting", fittingId: "tap-f1", family });
  return m;
}
function seat(model: ModelState) {
  const f = Object.values(model.elements).find(e => e.kind === "run_fitting" && e.host);
  if (f?.kind !== "run_fitting") throw Error("missing branch");
  const body = fittingBody(model.elements, f);
  const rim = body.tubes[0]?.rings[0];
  if (!rim) throw Error("missing rim");
  return { rim, body, f };
}
it.each([
  [6, 5, "duct.tap.straight", undefined],
  [22, 18, "duct.tap.conical", 0],
  [12, 6, "duct.tap.conical", inch],
  [8, 6, "duct.tap.conical", undefined],
] as const)("seats a round %s inch host with a %s inch branch %s offset %s", (diameter, neck, family, offset) => {
  const { rim, body, f } = seat(fixture(round(diameter), neck, family, offset));
  const radius = diameter * inch / 2;
  const radial = (y: number, z: number) => Math.hypot(y, z - 3000);
  for (let i = 0; i < 72; i++) {
    const p = ringPoint(rim, i * Math.PI / 36);
    expect(radial(p.y, p.z)).toBeCloseTo(radius, 5);
  }
  const mesh = fittingMesh(body);
  expect(mesh.positions.every(Number.isFinite)).toBe(true);
  for (let i = 0; i < 32; i++) expect(radial(mesh.positions[i * 3 + 1]!, mesh.positions[i * 3 + 2]!)).toBeCloseTo(radius, 5);
  const port = f.ports[0]!;
  const out = body.faces[port.id]!.center;
  expect(Math.hypot(out.x - port.position.x, out.y - port.position.y, out.z - port.position.z)).toBeCloseTo(body.takeoffs[port.id]!);
});
it("retains planar outlines for oversize mouths and noncircular hosts", () => {
  for (const size of [round(8), { shape: "rect", width: 400, height: 300 } as const]) {
    const { rim } = seat(fixture(size));
    for (let i = 0; i < 32; i++) expect(ringPoint(rim, i * Math.PI / 16).y).toBeCloseTo(rim.center.y);
  }
});

it.each([3000, -3000])("preserves the side seat when the floor elevation is %s mm", (elevationMm) => {
  const m = fixture(round(12), 6, "duct.tap.conical", undefined, elevationMm);
  const { f } = seat(m);
  const scene = extractExportScene(m, { kind: "elements", ids: [asElementId(f.id)] }, { detail: "fine", centerAtOrigin: false });
  const p = scene.nodes[0]!.positions;
  let nearest = Infinity;
  for (let i = 1; i < p.length; i += 3) nearest = Math.min(nearest, p[i]!);
  // For an 8 in rim on a 12 in main the near edge is sqrt(6² - 4²) inches from the axis.
  expect(nearest).toBeCloseTo(Math.sqrt(20) * inch, 3);
});

it.each(["coarse", "fine"] as const)("exports the seated skirt without collapsed crown triangles at %s detail", (detail) => {
  const m = fixture(round(12), 6);
  const { f, body } = seat(m);
  const scene = extractExportScene(m, { kind: "elements", ids: [asElementId(f.id)] }, { detail, centerAtOrigin: false });
  const node = scene.nodes[0]!;
  expect(node.id).toBe(f.id);
  for (const mesh of [node, fittingMesh(body)]) {
    const p = mesh.positions;
    let min = Infinity;
    for (let i = 1; i < p.length; i += 3) min = Math.min(min, p[i]!);
    expect(min).toBeCloseTo(Math.sqrt((6 * inch) ** 2 - (4 * inch) ** 2), 3);
    const distance = (a: number, b: number) => Math.hypot(p[a]! - p[b]!, p[a + 1]! - p[b + 1]!, p[a + 2]! - p[b + 2]!);
    for (let i = 0; i < mesh.indices.length; i += 3) {
      const a = mesh.indices[i]! * 3, b = mesh.indices[i + 1]! * 3, c = mesh.indices[i + 2]! * 3;
      expect(Math.min(distance(a, b), distance(b, c), distance(c, a))).toBeGreaterThan(1e-5);
    }
  }
});
