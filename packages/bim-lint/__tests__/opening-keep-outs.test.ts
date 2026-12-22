/** @jest-environment node */
import { withUpgradePolicy } from "@permitzip/bim-kernel";
import { ALL_RULES, elementShape, lintEdit } from "../src";
import { measurePair, prismConvex } from "../src/geometry/convex";
import { config, engineFor, FT, linkedBuilding, Model, SUPPLY } from "./fixtures";

const rectangle = (x: number, y: number, width: number, depth: number) => [
  { x, y }, { x: x + width, y }, { x: x + width, y: y + depth }, { x, y: y + depth },
];

it("checks clearances directly on edits and still explains availability in the full catalog", () => {
  const available = ALL_RULES.find(rule => rule.id === "clearance-intrusion")!.available!;
  const ctx = { model: new Model().head, linked: [], hasNativeCeilings: false };
  expect(available(ctx)).toMatch(/No part or opening/);
  const edit = { ...ctx, scopedEdit: true };
  expect(available(edit)).toBeNull();
});

function garage() {
  const m = new Model();
  m.ok({ type: "create_element", elementId: "wall", kind: "wall", levelId: "lvl-1",
    placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 10000, y: 0 } }, size: { thicknessMm: 200, heightMm: 5500 } });
  m.ok({ type: "create_element_type", typeId: "high-lift", name: "Test high lift", forKinds: ["opening"],
    size: { widthMm: 3000, heightMm: 3400 }, values: { "architecture.keep_out_headroom_mm": 900,
      "architecture.keep_out_backroom_mm": 4500, "architecture.keep_out_sideroom_left_mm": 300,
      "architecture.keep_out_sideroom_right_mm": 300, "architecture.keep_out_operator_service_mm": 700,
      "architecture.keep_out_operator_side": "right" } });
  m.ok({ type: "create_hosted", kind: "opening", openingType: "door", elementId: "door", hostId: "wall",
    mark: "D1", s: 5000, side: 1, typeId: "high-lift" });
  return m;
}

const cfg = config({ ruleset: "issue", tolerance_in: 0, scope_radius_ft: 0 });
const findings = (m: Model) => engineFor(m.head).check({ config: cfg })
  .filter(f => f.rule === "clearance-intrusion" && f.elementIds.includes("door"));

it("flags a 200 mm high-lift headroom intrusion when the real duct and track solids clear by 70 mm", () =>
  withUpgradePolicy(() => true, () => {
    const m = garage();
    m.ok({ type: "set_element_class", elementIds: ["door"], classId: "arch.sectional_door" });
    m.duct("air", SUPPLY, [[2500 / FT, 1500 / FT], [7500 / FT, 1500 / FT]], 4250 / FT, { shape: "rect", width: 400, height: 300 });
    const pieces = (id: string) => elementShape(m.head.elements, m.head.elements[id]!, () => 0)!.pieces();
    const gap = measurePair(pieces("door"), pieces("air-s1"), 100);
    expect(gap.kind === "gap" && gap.gapMm).toBeCloseTo(70);
    const ductBottom = Math.min(...pieces("air-s1").flatMap(p => p.points.map(q => q.z)));
    expect(3400 + 900 - ductBottom).toBeCloseTo(200);
    expect(findings(m)).toEqual([expect.objectContaining({ subject: "headroom", elementIds: ["air-s1", "door"] })]);
  }));

it("keeps the 70 mm between duct and track when the hole is cut 90 mm higher than the door", () =>
  withUpgradePolicy(() => true, () => {
    const m = garage();
    m.ok({ type: "set_element_class", elementIds: ["door"], classId: "arch.sectional_door" });
    m.duct("air", SUPPLY, [[2500 / FT, 1500 / FT], [7500 / FT, 1500 / FT]], 4250 / FT, { shape: "rect", width: 400, height: 300 });
    m.ok({ type: "set_element_values", elementIds: ["door"], values: { "opening.cut_above_mm": 90 } });
    const pieces = (id: string) => elementShape(m.head.elements, m.head.elements[id]!, () => 0)!.pieces();
    const gap = measurePair(pieces("door"), pieces("air-s1"), 100);
    expect(gap.kind === "gap" && gap.gapMm).toBeCloseTo(70);
    const found = engineFor(m.head).check({ config: cfg });
    expect(found.filter(f => f.rule === "clash-hard" && f.elementIds.includes("door"))).toEqual([]);
    expect(findings(m)).toEqual([expect.objectContaining({ subject: "headroom", elementIds: ["air-s1", "door"] })]);
  }));

it("ignores a duct removed before the door is installed", () => withUpgradePolicy(() => true, () => {
  const m = garage();
  m.duct("air", SUPPLY, [[4500 / FT, 3000 / FT], [5500 / FT, 3000 / FT]], 4200 / FT, { shape: "rect", width: 150, height: 150 });
  expect(findings(m).map(f => f.subject)).toEqual(["headroom"]);
  m.ok({ type: "set_element_phases", ids: ["air-s1"], phaseCreated: "phase-existing", phaseDemolished: "phase-new" });
  expect(findings(m)).toEqual([]);
}));

it("keeps two findings for one obstacle in the operator and right jamb zones", () => withUpgradePolicy(() => true, () => {
  const m = garage();
  // The right sideroom ends at 6800 and the operator service zone starts there: this duct straddles both.
  m.duct("air", SUPPLY, [[6800 / FT, 200 / FT], [6800 / FT, 500 / FT]], 1700 / FT, { shape: "rect", width: 150, height: 150 });
  const found = findings(m);
  expect(found.map(f => f.subject).sort()).toEqual(["operator-service", "sideroom-right"]);
  expect(new Set(found.map(f => f.id)).size).toBe(2);
  expect(engineFor(m.head).check({ config: cfg, accepted: new Set([found[0]!.id]) })
    .filter(f => f.rule === "clearance-intrusion").map(f => f.id)).toEqual([found[1]!.id]);
}));

it("checks a remote slab edit even when the opening has no protruding solid", () => withUpgradePolicy(() => true, () => {
  const m = garage();
  m.ok({ type: "create_level", levelId: "deck", name: "Deck", elevationMm: 4100 });
  const engine = engineFor(m.head);
  const before = m.head;
  const changedIds = m.ok({ type: "create_element", kind: "slab", levelId: "deck", elementId: "deck-slab",
    size: { thicknessMm: 150 }, placement: { kind: "area", outline: rectangle(4000, 4000, 2000, 1000) } });
  expect(findings(m).map(f => f.subject)).toEqual(["headroom"]);
  const delta = lintEdit(engine, { before, after: m.head, changedIds, options: { config: cfg }, budgetMs: 5000 });
  expect(delta.new).toEqual(expect.arrayContaining([expect.objectContaining({ rule: "clearance-intrusion", ids: ["deck-slab", "door"] })]));
}));

it("checks an authored roof against headroom", () => withUpgradePolicy(() => true, () => {
  const m = garage();
  m.ok({ type: "create_element", kind: "architecture.roof", elementId: "canopy", levelId: "lvl-1",
    values: { "architecture.base_offset_mm": 4200 }, size: { thicknessMm: 100 },
    placement: { kind: "area", outline: rectangle(4000, 3000, 2000, 1000) } });
  expect(findings(m)).toEqual([expect.objectContaining({ subject: "headroom", elementIds: ["canopy", "door"] })]);
}));

it("reports a newly intruding canopy when only the elevation of its level changes", () => withUpgradePolicy(() => true, () => {
  const m = garage();
  m.ok({ type: "create_level", levelId: "canopy-level", name: "Canopy", elevationMm: 5000 });
  m.ok({ type: "create_element", kind: "architecture.roof", elementId: "canopy", levelId: "canopy-level",
    size: { thicknessMm: 120 }, placement: { kind: "area", outline: rectangle(4000, 3000, 2000, 1000) } });
  const engine = engineFor(m.head);
  const before = m.head;
  const changedIds = m.ok({ type: "update_level", levelId: "canopy-level", elevationMm: 4190 });
  expect(findings(m).map(f => f.subject)).toEqual(["headroom"]);
  const result = lintEdit(engine, { before, after: m.head, changedIds, options: { config: cfg }, budgetMs: 5000 });
  expect(result.new).toEqual(expect.arrayContaining([expect.objectContaining({ rule: "clearance-intrusion", ids: ["canopy", "door"] })]));
}));

it("reports a newly intruding slab when only its supporting level moves", () => withUpgradePolicy(() => true, () => {
  const m = garage();
  m.ok({ type: "create_level", levelId: "deck", name: "Deck", elevationMm: 5500 });
  m.ok({ type: "create_element", kind: "slab", levelId: "deck", elementId: "slab", size: { thicknessMm: 150 },
    placement: { kind: "area", outline: rectangle(3800, 2500, 2200, 1500) } });
  const engine = engineFor(m.head);
  const before = m.head;
  const changedIds = m.ok({ type: "update_level", levelId: "deck", elevationMm: 4190 });
  const result = lintEdit(engine, { before, after: m.head, changedIds, options: { config: cfg }, budgetMs: 5000 });
  expect(result.new).toEqual(expect.arrayContaining([expect.objectContaining({ rule: "clearance-intrusion", ids: ["door", "slab"] })]));
}));

it("moves the door keep-out when its host wall level alone rises toward a fixed canopy", () => withUpgradePolicy(() => true, () => {
  const m = garage();
  m.ok({ type: "create_level", levelId: "fixed-roof", name: "Fixed roof", elevationMm: 5000 });
  m.ok({ type: "create_element", kind: "architecture.roof", elementId: "canopy", levelId: "fixed-roof",
    size: { thicknessMm: 120 }, placement: { kind: "area", outline: rectangle(4000, 3000, 2000, 1000) } });
  expect(findings(m)).toEqual([]);
  const engine = engineFor(m.head);
  const before = m.head;
  const changedIds = m.ok({ type: "update_level", levelId: "lvl-1", elevationMm: 1000 });
  expect(findings(m).map(f => f.subject)).toEqual(["headroom"]);
  const delta = lintEdit(engine, { before, after: m.head, changedIds, options: { config: cfg }, budgetMs: 5000 });
  expect(delta.new).toEqual(expect.arrayContaining([expect.objectContaining({ rule: "clearance-intrusion", ids: ["canopy", "door"] })]));
}));

it("tests a sloping roof at the zone's position, including the empty space beneath its high edge", () => withUpgradePolicy(() => true, () => {
  const m = new Model();
  m.ok({ type: "create_element", kind: "architecture.roof", elementId: "roof", levelId: "lvl-1",
    placement: { kind: "area", outline: rectangle(0, 0, 4000, 3000) }, size: { thicknessMm: 100 },
    values: { "architecture.slope_rise": 0.5, "architecture.slope_direction_deg": 0 } });
  const roof = elementShape(m.head.elements, m.head.elements.roof!, () => 0);
  expect(roof).toBeTruthy();
  const across = (x: number) => [prismConvex(rectangle(x, 400, 100, 200), 450, 600)];
  expect(measurePair(across(900), roof!.pieces(), 0).kind).toBe("overlap");
  expect(measurePair(across(3300), roof!.pieces(), 0).kind).toBe("gap");
}));

it.each(["roof", "slab"] as const)("rejects a proven linked %s miss but retains crossings and incomplete geometry", kind => withUpgradePolicy(() => true, () => {
  const m = garage();
  const link = linkedBuilding();
  const sheet = link.elements.find(el => el.kind === kind);
  if (!sheet) throw new Error("Missing linked sheet");
  // This slope reaches 4400 mm, but only 3104 mm at the far edge of
  // the headroom zone (Y = 4600). Raising it 1000 mm crosses the zone.
  const corners = (z: number) => [[4200, 0, z], [5800, 0, z], [5800, 10000, z + 2400], [4200, 10000, z + 2400]] as const;
  const [a, b, c, d] = corners(1900);
  const [e, f, g, h] = corners(2000);
  const faces = [[a, d, c, b], [e, f, g, h], [a, b, f, e], [b, c, g, f], [c, d, h, g], [d, a, e, h]] as const;
  const closed = faces.flatMap(([p, q, r, s]) => [...p, ...q, ...r, ...p, ...r, ...s]);
  const hits = (mesh?: readonly number[], rise = 0, include_linked = true) => {
    const obstacle = {
      ...sheet, box: [4200, 0, 1900 + rise, 5800, 10000, 4400 + rise] as const,
      hull: [4200, 0, 5800, 0, 5800, 10000, 4200, 10000],
      trianglesMm: mesh?.map((n, i) => i % 3 === 2 ? n + rise : n),
    };
    return engineFor(m.head, [{ ...link, elements: [obstacle] }]).check({ config: { ...cfg, include_linked } })
      .filter(f => f.rule === "clearance-intrusion" && f.subject === "headroom");
  };
  expect(hits(closed)).toEqual([]);
  expect(hits(closed, 1000, false)).toEqual([]);
  for (const result of [hits(closed, 1000), hits(closed.slice(9)), hits()]) {
    expect(result.map(f => f.message)).toEqual([expect.stringMatching(/^Linked bounds overlap .*headroom.*Verify in section/)]);
  }
}));

it("refiles a door after a host-only thickness edit before a distant duct moves", () => withUpgradePolicy(() => true, () => {
  const m = garage();
  m.duct("air", SUPPLY, [[4500 / FT, 6000 / FT], [5500 / FT, 6000 / FT]], 4200 / FT, { shape: "rect", width: 150, height: 150 });
  const engine = engineFor(m.head);
  const before = m.head;
  const wall = before.elements.wall;
  if (wall?.kind !== "wall") throw new Error("Missing host wall");
  m.put({ ...wall, thickness: 600 });
  lintEdit(engine, { before, after: m.head, changedIds: ["wall"], options: { config: cfg }, budgetMs: 5000 });
  const move = (dy: number) => {
    const previous = m.head;
    const changedIds = m.ok({ type: "move_elements", ids: ["air-s1"], delta: { x: 0, y: dy } });
    return lintEdit(engine, { before: previous, after: m.head, changedIds, options: { config: cfg }, budgetMs: 5000 });
  };
  const added = move(-1300);
  const cold = findings(m);
  expect(cold.map(f => f.subject)).toEqual(["headroom"]);
  expect(added.new).toContainEqual(expect.objectContaining({ rule: "clearance-intrusion", ids: ["air-s1", "door"] }));
  expect(move(1300).resolved).toContain(cold[0]!.id);
  expect(findings(m)).toEqual([]);
}));
