/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
/**
 * Showcase G-058 names the wall-device-trial kit example and prints its note in
 * clear space, off the native subsystem review note above it and off everything
 * else on the sheet.
 */
import { buildSheetSceneFor, scheduleV2Paper, sheetProof } from "@permitzip/bim-kernel";
import { openScheduleWithFallback } from "@permitzip/bim-kernel/schedules";
import { createShowcaseDemoModel } from "../src/seed";

const GAP_MM = 2;

it("G-058 shows only the retained wall device with a live mark and clear notes", () => {
  const model = createShowcaseDemoModel("showcase-g058-wall-device-trial");
  const scene = buildSheetSceneFor(model, "sheet-g058", { projectName: "Showcase" });
  const devices = Object.values(model.elements).filter(e => e.kind === "part" && e.typeId === "g058.sample.pull-station");
  expect(devices).toHaveLength(1);
  expect(devices[0]).toMatchObject({
    kind: "part", id: "g058-station", mark: "PS-1", offsetMm: 1100,
    host: { kind: "wall_face", elementId: "g058-wall", side: 1, stationMm: 1200 },
  });
  expect(model.elements["g058-wall"]).toMatchObject({ kind: "wall", groupId: "group-g058-trial" });
  expect(scene.primitives.filter(p => p.kind === "text" && p.text === "PS-1")).toHaveLength(1);
  expect(sheetProof(model, "sheet-g058").findings).toEqual([]);
  const schedule = model.elements["view-sched-walls"];
  if (schedule?.kind !== "view" || !schedule.props?.scheduleV2) throw new Error("A-103 wall schedule missing");
  const rows = openScheduleWithFallback(model, schedule.props.scheduleV2, { viewId: schedule.id, revision: model.revision }).rows();
  expect(rows.rowElementIds?.flat().length).toBeGreaterThan(0);
  const studyIds = ["g058-wall", "split-wall-a", "split-wall-b"];
  for (const id of studyIds) {
    expect(model.elements[id]?.kind).toBe("wall");
    expect(rows.rowElementIds?.flat()).not.toContain(id);
  }
  const seam = buildSheetSceneFor(model, "sheet-a103", { projectName: "Showcase" });
  expect(seam.textBlocks?.map(b => b.itemId)).toContain("note-a103-type-swap");
  expect(sheetProof(model, "sheet-a103").counts.viewport_overhang).toBe(0);
  for (const id of ["view-sched-campus-takeoff", "view-quantity-handoff"]) {
    const view = model.elements[id];
    if (view?.kind !== "view" || !view.props?.scheduleV2) throw new Error("Missing takeoff " + id);
    const paper = scheduleV2Paper(model, view.props.scheduleV2);
    if (paper.kind !== "list") throw new Error("Missing takeoff rows");
    const ids = paper.table.evaluated.elementIds.flat();
    expect(ids.length).toBeGreaterThan(0);
    expect(ids).not.toContain("g058-station");
    for (const studyId of studyIds) expect(ids).not.toContain(studyId);
  }
  const blocks = scene.textBlocks ?? [];
  const printed = blocks.find((b) => b.itemId === "note-g058-wall-device-trial");
  if (!printed) throw new Error("The wall device trial note does not print on G-058");
  const text = JSON.stringify(model.elements["note-g058-wall-device-trial"]);
  expect(text).toContain("wall-device-trial");
  expect(text).toContain("branches.undo");
  const box = (b: typeof printed) => ({ minX: b.origin.x, minY: b.origin.y, maxX: b.origin.x + b.layout.width, maxY: b.origin.y + b.layout.height });
  const note = box(printed);
  const hits = blocks.filter((b) => b !== printed).filter((b) => {
    const o = box(b);
    return o.minX < note.maxX + GAP_MM && o.maxX > note.minX - GAP_MM && o.minY < note.maxY + GAP_MM && o.maxY > note.minY - GAP_MM;
  });
  expect(blocks.map((b) => b.itemId)).toContain("note-g058-interface-review");
  expect(hits.map((b) => b.itemId)).toEqual([]);
});
