/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
/**
 * Showcase S-510: square and rectangular steel tubes drawn hollow. The tube beam is a ring beside a solid bar, the
 * tube columns are cut in plan as rings (one turned 30 degrees), and each measures by its net area.
 */
import { beamSectionMesh, buildSheetSceneFor, columnSectionHolePlan, columnSectionPlan, evaluateScheduleV2, fieldProviderRegistry, measureElement, sceneToSvg, sheetProof, uprightSectionMesh, type ModelState } from "@permitzip/bim-kernel";
import { buildRowSet, validateScheduleDefinition } from "@permitzip/bim-kernel/schedules";
import { createShowcaseDemoModel } from "../src/seed";
import { HSS_TUBES_SCHEDULE_VIEW, HSS_TUBES_SHEET, HSS_TUBE_IDS, HSS_TUBE_TAKEOFF } from "../src/seed/showcase-hss-tubes";

const FT = 304.8;
const IN = 25.4;
const IN3 = IN ** 3;
const model: ModelState = createShowcaseDemoModel("showcase-s510");
const ids = HSS_TUBE_IDS;
const q = (id: string) => measureElement(model.elements, model.elements[id]!)?.values ?? {};

/** The volume a closed triangle mesh encloses, mm^3. */
function meshVolume(positions: ArrayLike<number>, indices: ArrayLike<number>): number {
  let v = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [indices[i]!, indices[i + 1]!, indices[i + 2]!].map((k) => [positions[3 * k]!, positions[3 * k + 1]!, positions[3 * k + 2]!]) as [number[], number[], number[]];
    v += (a[0]! * (b[1]! * c[2]! - b[2]! * c[1]!) - a[1]! * (b[0]! * c[2]! - b[2]! * c[0]!) + a[2]! * (b[0]! * c[1]! - b[1]! * c[0]!)) / 6;
  }
  return Math.abs(v);
}

it("measures each tube by its net area and the bar by its outline: 828 and 4,608 in3 over 12 ft, 1,012.5 in3 for the square column", () => {
  // 12 ft is exactly 144 in, and 10 ft is 120 in.
  const run = 12 * FT;
  const tall = 10 * FT;
  expect((q(ids.tubeBeam)["qto.volume"] as number) * 1e9 / IN3).toBeCloseTo(828, 3);
  expect((q(ids.bar)["qto.volume"] as number) * 1e9 / IN3).toBeCloseTo(4608, 3);
  expect((q(ids.squareColumn)["qto.volume"] as number) * 1e9 / IN3).toBeCloseTo(1012.5, 3);
  expect((q(ids.rectColumn)["qto.volume"] as number) * 1e9 / IN3).toBeCloseTo(5.75 * 120, 3);
  expect(q(ids.tubeBeam)["qto.volume"]).toBeCloseTo((5.75 * IN * IN * run) / 1e9, 8);
  expect(q(ids.squareColumn)["qto.volume"]).toBeCloseTo((8.4375 * IN * IN * tall) / 1e9, 8);
});

it("draws the tube beam and the tube columns hollow: each mesh encloses its net volume, not its box's", () => {
  const beam = model.elements[ids.tubeBeam]!;
  if (beam.kind !== "beam") throw new Error("Expected a beam");
  const mesh = beamSectionMesh(beam, 0)!;
  expect(meshVolume(mesh.positionsMm, mesh.indices)).toBeCloseTo(5.75 * IN * IN * 12 * FT, -1);
  for (const [id, netIn2] of [[ids.squareColumn, 8.4375], [ids.rectColumn, 5.75]] as const) {
    const col = model.elements[id]!;
    if (col.kind !== "column") throw new Error("column");
    const cm = uprightSectionMesh(columnSectionPlan(col)!, 0, 1000, columnSectionHolePlan(col))!;
    // Over 1000 mm of height the enclosed volume is the net area times 1000.
    expect(meshVolume(cm.positionsMm, cm.indices) / 1000).toBeCloseTo(netIn2 * IN * IN, 1);
  }
});

it("turns the rectangular column's void with it, about its point", () => {
  const col = model.elements[ids.rectColumn]!;
  if (col.kind !== "column") throw new Error("column");
  const hole = columnSectionHolePlan(col)!;
  const cx = hole.reduce((s, p) => s + p.x, 0) / hole.length;
  const cy = hole.reduce((s, p) => s + p.y, 0) / hole.length;
  expect(cx).toBeCloseTo(col.position.x, 3);
  expect(cy).toBeCloseTo(col.position.y, 3);
  // A 30 degree turn leaves no side of a 3.5 x 7.5 in. void along an axis.
  expect(Math.abs(hole[1]!.y - hole[0]!.y)).toBeGreaterThan(1);
});

it("lists the four members in the takeoff and prints it on S-510", () => {
  const ctx = { viewId: HSS_TUBES_SCHEDULE_VIEW, revision: model.revision, registry: fieldProviderRegistry() };
  expect(validateScheduleDefinition(model, HSS_TUBE_TAKEOFF, ctx)).toEqual([]);
  const rows = buildRowSet(model, HSS_TUBE_TAKEOFF, ctx);
  expect(evaluateScheduleV2(rows, HSS_TUBE_TAKEOFF).elementIds.flat().sort()).toEqual(Object.values(ids).sort());
  const page = sceneToSvg(buildSheetSceneFor(model, HSS_TUBES_SHEET, { projectName: "Showcase" }));
  for (const text of ["HSS TUBE TAKEOFF", "HT-B1", "HT-B2", "HT-C1", "HT-C2", "GRAND TOTAL"]) expect(page).toContain(text);
});

it("keeps S-510's labels clear", () => {
  expect(sheetProof(model, HSS_TUBES_SHEET, { labelsOnly: true }).findings.filter((f) => f.kind === "collision")).toEqual([]);
});
