/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
/**
 * Showcase G-921: site objects shaped by a free-form mesh in their IFC file land as native parts whose shape is a
 * mesh file. Two planters share one file; the sheet's table is read from the mesh file records; the objects keep
 * clear of the rest of the Showcase.
 */
import { MESH_FILE_KIND, buildSheetSceneFor, buildViewScene, encodeMeshFile, meshFileBodies, meshFileBodyOf, meshFileInfoOf, partMesh, validateModel, type ModelState, type PartInstance, type PartTypeElement } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed";
import { IFC_MESH_PART_IDS, IFC_MESH_SHOWCASE_SHEET, IFC_MESH_X0, IFC_MESH_Y0 } from "../src/seed/showcase-ifc-mesh";

const model: ModelState = createShowcaseDemoModel("showcase-g921");
const partOf = (id: string) => model.elements[id] as PartInstance;
const typeOf = (id: string) => model.elements[partOf(id).typeId] as PartTypeElement;

it("lands the three objects as parts whose shape is a mesh file, the planters sharing one", () => {
  const digests = IFC_MESH_PART_IDS.map((id) => {
    expect(partOf(id)?.kind).toBe("part");
    return meshFileBodyOf(typeOf(id).definition)?.contentHash;
  });
  expect(digests[0]).toBeTruthy();
  expect(digests[1]).toBe(digests[0]);
  expect(digests[2]).not.toBe(digests[0]);
  const records = Object.values(model.elements).filter((e) => String(e.kind) === MESH_FILE_KIND && digests.includes(meshFileInfoOf(e)?.digest));
  expect(records).toHaveLength(2);
  expect(partOf(IFC_MESH_PART_IDS[1]).rotationDeg).toBe(45);
});

it("draws each from its loaded file: the planter's volume is a tapered box's", () => {
  for (const id of IFC_MESH_PART_IDS) expect(meshFileBodies.has(meshFileBodyOf(typeOf(id).definition)!.contentHash)).toBe(true);
  expect(partMesh(typeOf(IFC_MESH_PART_IDS[0]).definition).triangleCount).toBe(12);
  const info = meshFileInfoOf(model.elements[meshFileBodyOf(typeOf(IFC_MESH_PART_IDS[0]).definition)!.fileId]);
  // A frustum: h/3 (A1 + A2 + √(A1·A2)).
  expect(info?.volumeMm3).toBeCloseTo((700 / 3) * (900 * 900 + 600 * 600 + 900 * 600), 0);
});

it("draws the objects in plan and section from their files, and nothing of them while the files are missing", () => {
  const lines = (viewId: string) => buildViewScene(model, viewId).scene.primitives.filter((p) => p.kind === "line").length;
  const views = ["view-g921-ifc-mesh-plan", "view-g921-ifc-mesh-section"];
  const drawn = views.map(lines);
  const digests = [...new Set(IFC_MESH_PART_IDS.map((id) => meshFileBodyOf(typeOf(id).definition)!.contentHash))];
  const kept = digests.map((d) => [d, meshFileBodies.exactMesh(d)!] as const);
  meshFileBodies.clear();
  try {
    const bare = views.map(lines);
    // A planter in plan is its foot, its top and the four edges between (12 lines); the boulder adds more.
    expect(drawn[0]! - bare[0]!).toBeGreaterThanOrEqual(24);
    expect(drawn[1]! - bare[1]!).toBeGreaterThan(0);
  } finally {
    for (const [d, m] of kept) expect(meshFileBodies.add(d, encodeMeshFile(m.positions, m.indices))).toBeNull();
  }
  // Loaded again, they are drawn again: nothing kept the drawing from when they were missing.
  expect(views.map(lines)).toEqual(drawn);
});

it("puts G-921 in the sheet list with the table of the meshes on it", () => {
  expect(model.elements[IFC_MESH_SHOWCASE_SHEET]).toMatchObject({ kind: "sheet", number: "G-921" });
  expect(Object.values(model.elements).filter((e) => e.kind === "sheet" && Reflect.get(e, "number") === "G-921")).toHaveLength(1);
  const table = model.elements["view-g921-ifc-mesh"];
  const rows = Reflect.get(Reflect.get(Reflect.get(Reflect.get(table ?? {}, "props") ?? {}, "scheduleV2") ?? {}, "source") ?? {}, "rows") as Record<string, string>[];
  expect(rows.map((r) => [r.mark, r.triangles])).toEqual([["PL-1", "12"], ["PL-2", "12"], ["BL-1", "8"]]);
  expect(rows[0]?.volume).toBe("0.399 m³");
});

it("leaves the mesh schedule clear of the section reference bubble", () => {
  const { primitives } = buildSheetSceneFor(model, IFC_MESH_SHOWCASE_SHEET, { projectName: "Showcase" });
  const heading = primitives.find(p => p.kind === "text" && p.text === "IMPORTED MESHES" && p.anchor === "middle");
  if (heading?.kind !== "text") throw new Error("Missing mesh schedule title");
  const table = primitives.filter(p => p.kind === "rect")
    .filter(p => p.at.x < heading.at.x && p.at.x + p.size.x > heading.at.x && p.at.y < heading.at.y && p.at.y + p.size.y > heading.at.y)
    .sort((a, b) => a.size.x - b.size.x)[0];
  if (!table) throw new Error("Missing mesh schedule border");
  const above = primitives.filter(p => p.kind === "circle")
    .filter(p => p.at.y < heading.at.y && p.at.x + p.r > table.at.x && p.at.x - p.r < table.at.x + table.size.x);
  expect(above).toHaveLength(1);
  const [reference] = above;
  if (!reference) throw new Error("Missing section reference");
  expect(reference.at.y + reference.r).toBeLessThan(table.at.y);
});

it("keeps clear of the rest of the Showcase", () => {
  const ours = new Set<string>([...IFC_MESH_PART_IDS, ...IFC_MESH_PART_IDS.map((id) => partOf(id).typeId)]);
  const near = (p: { x: number; y: number }) => p.x > IFC_MESH_X0 - 3000 && p.x < IFC_MESH_X0 + 8000 && p.y > IFC_MESH_Y0 - 3000 && p.y < IFC_MESH_Y0 + 3000;
  const others = Object.values(model.elements).filter((el) => {
    if (ours.has(el.id)) return false;
    const r = el as { position?: { x: number; y: number }; outline?: readonly { x: number; y: number }[]; start?: { x: number; y: number }; end?: { x: number; y: number }; placement?: { outline?: readonly { x: number; y: number }[] } };
    return [r.position, r.start, r.end, ...(r.outline ?? []), ...(r.placement?.outline ?? [])].some((p) => p && typeof p.x === "number" && near(p));
  });
  expect(others.map((el) => el.id)).toEqual([]);
});

it("leaves the model valid", () => {
  const issues = validateModel(model).filter((i) => i.elementIds?.some((id) => IFC_MESH_PART_IDS.some((p) => p === id) || id.includes("g921") || id.startsWith("mesh.")));
  expect(issues).toEqual([]);
});
