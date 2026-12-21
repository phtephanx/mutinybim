/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
/**
 * Showcase G-914: a wall and a floor slab from an IFC file whose openings nothing fills. The wall comes in with its
 * pass-through, services hole and end doorway as its own openings, each with its file GlobalId; the slab with its
 * shaft and L-shaped stair hole as holes in it. Shown only on G-914, west of the campus and clear of every other sheet.
 */
import { hostVoidsOf, openingSillMm, validateModel, type ModelState } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed";
import { IFC_HOLES_OPENING_IDS, IFC_HOLES_ORIGIN, IFC_HOLES_SHOWCASE_GROUP, IFC_HOLES_SHOWCASE_SHEET, IFC_HOLES_SLAB_ID, IFC_HOLES_WALL_ID } from "../src/seed/showcase-ifc-holes";

const model: ModelState = createShowcaseDemoModel("showcase-g914");
const demoIds = new Set([IFC_HOLES_WALL_ID, IFC_HOLES_SLAB_ID, ...IFC_HOLES_OPENING_IDS]);

it("lands the wall with its three openings, each the file's opening element, cut to the wall", () => {
  const wall = model.elements[IFC_HOLES_WALL_ID];
  expect(wall?.kind).toBe("wall");
  // The Showcase's plain wall type, so A-103's wall type schedule gains no row.
  expect(wall).toMatchObject({ wallType: "Wall", thickness: 203 });
  const holes = hostVoidsOf(model.elements, IFC_HOLES_WALL_ID).map((v) => {
    const xs = v.profile.map((q) => q.x), ys = v.profile.map((q) => q.y);
    return [v.elementId, Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  }).sort((a, b) => (a[1] as number) - (b[1] as number));
  expect(holes).toEqual([[IFC_HOLES_OPENING_IDS[0], 900, 2100, 0, 2400], [IFC_HOLES_OPENING_IDS[1], 3000, 3400, 1800, 2100], [IFC_HOLES_OPENING_IDS[2], 4900, 6000, 0, 2100]]);
  for (const id of IFC_HOLES_OPENING_IDS) {
    const o = model.elements[id];
    expect(o).toMatchObject({ kind: "opening", openingType: "opening", hostId: IFC_HOLES_WALL_ID, provenance: { ifcGlobalId: id.split(".").pop() } });
    if (o?.kind === "opening") expect(openingSillMm(o, model.elements)).toBe(id === IFC_HOLES_OPENING_IDS[1] ? 1800 : 0);
  }
});

it("lands the slab with its shaft and L-shaped stair hole", () => {
  const slab = model.elements[IFC_HOLES_SLAB_ID];
  if (slab?.kind !== "slab" || slab.placement?.kind !== "area") throw new Error("no imported slab");
  expect(slab.thickness).toBe(200);
  expect((slab.placement.holes ?? []).map((h) => h.length).sort()).toEqual([4, 6]);
});

it("puts G-914 in the sheet list once, with its plan and elevation showing only the demo", () => {
  expect(model.elements[IFC_HOLES_SHOWCASE_SHEET]).toMatchObject({ kind: "sheet", number: "G-914" });
  expect(Object.values(model.elements).filter((e) => e.kind === "sheet" && Reflect.get(e, "number") === "G-914")).toHaveLength(1);
  const group = model.elements[IFC_HOLES_SHOWCASE_GROUP];
  expect(group).toMatchObject({ kind: "organization", entry: { type: "group", defaultVisibility: "hide" } });
  expect(Object.values(model.elements).filter((e) => Reflect.get(e, "groupId") === IFC_HOLES_SHOWCASE_GROUP).map((e) => e.id).sort()).toEqual([...demoIds].sort());
});

it("keeps clear of the rest of the Showcase", () => {
  const near = (p: { x: number; y: number }) => p.x > IFC_HOLES_ORIGIN.x - 5_000 && p.x < IFC_HOLES_ORIGIN.x + 11_000 && p.y > IFC_HOLES_ORIGIN.y - 5_000 && p.y < IFC_HOLES_ORIGIN.y + 10_000;
  const others = Object.values(model.elements).filter((el) => {
    if (demoIds.has(el.id)) return false;
    const r = el as { position?: { x: number; y: number }; outline?: readonly { x: number; y: number }[]; start?: { x: number; y: number }; end?: { x: number; y: number }; placement?: { outline?: readonly { x: number; y: number }[]; start?: { x: number; y: number }; end?: { x: number; y: number } } };
    return [r.position, r.start, r.end, ...(r.outline ?? []), r.placement?.start, r.placement?.end, ...(r.placement?.outline ?? [])].some((p) => p && typeof p.x === "number" && near(p));
  });
  expect(others.map((el) => el.id)).toEqual([]);
});

it("leaves the model valid", () => {
  expect(validateModel(model).filter((i) => i.elementIds?.some((id) => demoIds.has(id) || id.includes("g914")))).toEqual([]);
});
