/** @jest-environment node */
import { landImport, withUpgradePolicy, type BimElement, type Level } from "@permitzip/bim-kernel";
import { foreignCampus, nativeDrain } from "./plumbing-campus-fixtures";
import { importIfc, readIfcSource } from "../src";
import { hostModel, IfcText } from "./i9-fixtures";

const SOURCE = { sourceId: "foreign-plumbing", label: "Synthetic plumbing", disciplines: ["plumbing"], collectObjectEvidence: true };
const PLAN = { referenceId: "foreign-plumbing", sourceKey: "foreign-plumbing", ...SOURCE };

function planned(text: string, model = hostModel([{ id: "host-ground", name: "Ground", elevationMm: 0 }])) {
  const source = readIfcSource(text, SOURCE);
  const plan = importIfc(text, { model, ...PLAN });
  const evidence = plan.objectEvidence?.rows;
  const row = (name: string) => evidence?.find((r) => r.name === name);
  return { source, plan, row, model };
}

it("lands foreign plumbing on the exact floors when storey and system names repeat across buildings", () => {
  const { source, plan, row, model } = planned(foreignCampus());
  expect(source.storeys.map(({ name, elevationMm }) => [name, elevationMm])).toEqual([["Ground", 0], ["Ground", 7000], ["Ground", 13000]]);
  expect(new Set(source.storeys.map((s) => s.sourceId)).size).toBe(3);

  const landed = withUpgradePolicy(() => true, () => landImport(model, plan.records));
  expect(landed.dropped).toEqual([]);
  function native(name: string): BimElement | undefined {
    const r = row(name);
    return r?.outcome === "converted" ? landed.model.elements[r.elementId] : undefined;
  }
  const a = native("Annex editable");
  const b = native("Works editable");
  if (a?.kind !== "run_segment" || b?.kind !== "run_segment") throw new Error("Missing editable pipe evidence after landing.");
  const c = native("Plant editable");
  if (c?.kind !== "run_segment") throw new Error("Missing plant pipe.");
  const upper = landed.model.elements[b.levelId];
  const plant = landed.model.elements[c.levelId];
  expect(a.levelId).toBe("host-ground");
  expect(upper).toMatchObject({ kind: "level", elevationMm: 7000, source: { storeyId: source.storeys[1]?.sourceId } });
  expect(b.levelId).not.toBe(a.levelId);
  expect(a.systemId).not.toBe(b.systemId);
  expect(a.start).toEqual({ x: 100, y: 0, z: 500 });
  expect(b.start).toEqual({ x: 18100, y: 0, z: 500 });
  expect(plant).toMatchObject({ kind: "level", elevationMm: 13000, source: { storeyId: source.storeys[2]?.sourceId } });
  expect(c.start).toEqual({ x: 42100, y: 0, z: 500 });
  expect(native("Works basin")).toMatchObject({
    kind: "part", levelId: b.levelId, position: { x: 18500, y: 3000 }, offsetMm: 900,
  });
  expect(a.size).toEqual(b.size);
  expect(c.size).toEqual(b.size);
  expect(new Set([a.systemId, b.systemId, c.systemId]).size).toBe(3);
  const levels = Object.values(landed.model.elements).filter((record): record is Level => record.kind === "level");
  expect(levels.map((level) => level.name)).toEqual(["Ground", "Ground (Synthetic plumbing)", "Ground (Synthetic plumbing) 2"]);
});

it("reserves a later storey's real name before naming a repeated Ground floor", () => {
  const { plan, model, row } = planned(foreignCampus(7000, "  GROUND (Synthetic plumbing)  "));
  expect(plan.report.levelsAdded).toEqual(["Ground (Synthetic plumbing) 2", "GROUND (Synthetic plumbing)"]);
  const landed = withUpgradePolicy(() => true, () => landImport(model, plan.records));
  expect(landed.dropped).toEqual([]);
  for (const [name, elevationMm] of [["Works editable", 7000], ["Plant editable", 13000]] as const) {
    const evidence = row(name);
    const pipe = evidence?.outcome === "converted" ? landed.model.elements[evidence.elementId] : undefined;
    if (pipe?.kind !== "run_segment") throw new Error(`Missing pipe: ${name}`);
    expect(landed.model.elements[pipe.levelId]).toMatchObject({ kind: "level", elevationMm });
    expect(pipe.start.z).toBe(500);
  }
});

it("keeps the first host level within tolerance for a unique storey across height buckets", () => {
  const { plan, row } = planned(foreignCampus(7000, "Plant"), hostModel([
    { id: "first", name: "Raised", elevationMm: 13050 },
    { id: "closer", name: "Lower", elevationMm: 12999 },
  ]));
  const evidence = row("Plant editable");
  if (evidence?.outcome !== "converted") throw new Error("Missing plant pipe.");
  expect(plan.records.find((r) => r.id === evidence.elementId)).toMatchObject({ levelId: "first", start: { z: 450 } });
});

it("uses the last level at the tolerance boundary for a product without a storey", () => {
  const t = IfcText.start();
  t.wall("Unassigned", "Loose wall", [0, 0], 6000, 200, 3000);
  const { plan } = planned(t.text(), hostModel([
    { id: "above", name: "Above", elevationMm: 51 },
    { id: "first", name: "First", elevationMm: 50 },
    { id: "last", name: "Last", elevationMm: 50 },
    { id: "below", name: "Below", elevationMm: -100 },
  ]));
  expect(plan.records.find((r) => r.kind === "wall")).toMatchObject({ placement: { levelId: "last", startOffsetMm: -50 } });
});

it("keeps a foreign material omission and unrecognized fitting as separate linked object findings", () => {
  const { plan, row } = planned(foreignCampus());
  expect(row("Works no material")).toMatchObject({ outcome: "linked", reason: "the file doesn't say what material it is made of" });
  expect(row("Works unfamiliar item")).toMatchObject({ outcome: "linked", reason: "it is a kind of fitting that isn't read from the file yet" });
  const known = row("Works editable");
  expect(known).toMatchObject({ outcome: "converted" });
  expect(plan.report.stayLinked).toBe(2);
});


it("matches a previously brought-in floor by its source ID even if the native level is renamed", () => {
  const input = foreignCampus();
  const first = planned(input);
  const completed = withUpgradePolicy(() => true, () => landImport(first.model, first.plan.records));
  expect(completed.dropped).toEqual([]);
  const upper = Object.values(completed.model.elements).find((r): r is Level => r.kind === "level" && r.elevationMm === 7000);
  if (!upper) throw new Error("Missing first landed upper datum.");
  const name = "Reviewed Works level";
  const levels = Object.fromEntries(Object.entries(completed.model.elements).filter(([, r]) => r.kind === "level"));
  const competitor = hostModel([{ id: "competing-datum", name: "Works height", elevationMm: 7000 }]).elements;
  const updated = { ...completed.model, elements: { ...levels, ...competitor, [upper.id]: { ...upper, name, elevationMm: 7100 } } };
  const again = planned(input, updated);
  expect(again.plan.report.levelsAdded).toEqual([]);
  const record = again.plan.records.find((r) => r.kind === "run_segment" && r.start.x === 18100);
  expect(record).toMatchObject({ levelId: upper.id });
});

it("lands editable native drainage with its material, system and modeled pitch independently of the foreign controls", () => {
  const { output, original, size } = nativeDrain();
  const host = hostModel([]);
  const plan = importIfc(output.text, { model: host, ...PLAN, label: "Synthetic own drain" });
  const landed = withUpgradePolicy(() => true, () => landImport(host, plan.records));
  expect(landed.dropped).toEqual([]);
  const sourceId = output.report.globalIds[original.id];
  const id = sourceId && plan.converted.get(sourceId);
  const back = id && landed.model.elements[id];
  if (!back || back.kind !== "run_segment") throw new Error("The authored native pipe did not land.");
  expect(back.size).toEqual({ ...size, nominalMm: expect.closeTo(101.6, 8) });
  expect(landed.model.elements[back.systemId]).toMatchObject({ kind: "mep_system", systemKind: "sanitary" });
  expect(back.start.z).toBeCloseTo(original.start.z, 1);
  expect(back.end.z).toBeCloseTo(original.end.z, 1);
  expect(Math.abs(back.end.z - back.start.z)).toBeCloseTo(125, 1);
});

it("does not collapse repeated names through overlapping elevation tolerances", () => {
  const { plan, row } = planned(foreignCampus(75), hostModel([{ id: "host-ground", name: "Ground", elevationMm: 35 }]));
  const a = row("Annex editable");
  const b = row("Works editable");
  if (a?.outcome !== "converted" || b?.outcome !== "converted") throw new Error("Missing editable pipes.");
  const byId = new Map(plan.records.map((r) => [r.id, r]));
  expect(byId.get(a.elementId)).toMatchObject({ levelId: "host-ground", start: { z: 465 } });
  const upper = byId.get(b.elementId);
  if (upper?.kind !== "run_segment") throw new Error("Missing upper pipe.");
  expect(byId.get(upper.levelId)).toMatchObject({ elevationMm: 75 });
  expect(upper.start.z).toBe(500);
  expect(plan.report.notes).toContainEqual(expect.stringContaining('Level "Ground"'));
});


it("chooses the nearest available datum, rather than the first level within tolerance", () => {
  const { plan, row } = planned(foreignCampus(), hostModel([
    { id: "host-ground", name: "Ground", elevationMm: 0 },
    { id: "near-works", name: "Nearby raised datum", elevationMm: 7017 },
    { id: "exact-works", name: "Works floor", elevationMm: 7000 },
  ]));
  const b = row("Works editable");
  if (b?.outcome !== "converted") throw new Error("Missing Works pipe.");
  expect(plan.records.find((r) => r.id === b.elementId)).toMatchObject({ levelId: "exact-works", start: { x: 18100, z: 500 } });
  expect(plan.report.notes).not.toContainEqual(expect.stringContaining("Nearby raised datum"));
});

it("still shares a host datum when repeated storeys are at the same physical height", () => {
  const { plan, row } = planned(foreignCampus(0));
  const a = row("Annex editable");
  const b = row("Works editable");
  if (a?.outcome !== "converted" || b?.outcome !== "converted") throw new Error("Missing candidate pipes.");
  expect(plan.records.find((r) => r.id === a.elementId)).toMatchObject({ levelId: "host-ground", start: { x: 100, z: 500 } });
  expect(plan.records.find((r) => r.id === b.elementId)).toMatchObject({ levelId: "host-ground", start: { x: 18100, z: 500 } });
});
