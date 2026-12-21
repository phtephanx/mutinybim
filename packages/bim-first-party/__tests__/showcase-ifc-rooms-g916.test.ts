/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
/**
 * Showcase G-916: three rooms that came in from an IFC file keep their height and their floor's offset from Level 1,
 * and the round one, drawn with more corners than a room keeps, came in cut to fewer with a note. The sheet's table
 * is read from the rooms. The demo sits clear of every other sheet's.
 */
import { roomBody, ROOM_OUTLINE_MAX_POINTS, validateModel, type BimElement, type ModelState, type Room } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed";
import { IFC_ROOM_IDS, IFC_ROOMS_ORIGIN, IFC_ROOMS_SHOWCASE_SHEET } from "../src/seed/showcase-ifc-rooms";

const model: ModelState = createShowcaseDemoModel("showcase-g916");
const room = (id: string): Room => {
  const r = model.elements[id];
  if (r?.kind !== "room") throw new Error(`no room ${id}`);
  return r;
};

it("lands the three imported rooms with the height and floor offset their bodies give", () => {
  expect(roomBody(room(IFC_ROOM_IDS.mezzanine))).toEqual({ floorOffsetMm: 450, heightMm: 2700 });
  expect(roomBody(room(IFC_ROOM_IDS.sunken))).toEqual({ floorOffsetMm: -400, heightMm: 3200 });
  expect(roomBody(room(IFC_ROOM_IDS.round))).toEqual({ floorOffsetMm: 0, heightMm: 3000 });
  const round = room(IFC_ROOM_IDS.round);
  expect(round.outline.length).toBeLessThanOrEqual(ROOM_OUTLINE_MAX_POINTS);
  expect(Math.abs(round.areaSqM - Math.PI * 9) / (Math.PI * 9)).toBeLessThan(0.02);
});

it("puts G-916 in the sheet list once, its table read from the rooms and its note carrying the import's notes", () => {
  const sheet = model.elements[IFC_ROOMS_SHOWCASE_SHEET];
  expect(sheet).toMatchObject({ kind: "sheet", number: "G-916" });
  expect(Object.values(model.elements).filter((e) => e.kind === "sheet" && Reflect.get(e, "number") === "G-916")).toHaveLength(1);
  const table = model.elements["view-g916-ifc-rooms"];
  const rows = Reflect.get(Reflect.get(Reflect.get(Reflect.get(table ?? {}, "props") ?? {}, "scheduleV2") ?? {}, "source") ?? {}, "rows") as Record<string, string>[];
  expect(rows.map((r) => [r.room, r.floor, r.height])).toEqual([
    ["R-IFC-1 Mezzanine office", "450 mm above Level 1", "2 700 mm"],
    ["R-IFC-2 Sunken lounge", "400 mm below Level 1", "3 200 mm"],
    ["R-IFC-3 Round reading room", "On Level 1", "3 000 mm"],
  ]);
  const note = JSON.stringify(Object.values(model.elements).find((e) => e.id === "note-g916-ifc-rooms") ?? Object.values(model.elements).find((e) => JSON.stringify(e).includes("note-g916-ifc-rooms")));
  expect(note).toMatch(/R-IFC-2: its Qto_SpaceBaseQuantities Height is .*, but its body is .* tall; the body's height is kept/);
  expect(note).toMatch(/R-IFC-3: its outline had 2,400 corners, more than the 2,000 a room here takes; it came in with/);
});

it("keeps clear of the rest of the Showcase", () => {
  const ours = new Set<string>(Object.values(IFC_ROOM_IDS));
  const { x, y } = IFC_ROOMS_ORIGIN;
  // The demo's rooms span 20 m by 6 m from its origin; nothing else lies within 30 m of that.
  const near = (p: { x: number; y: number }) => p.x > x - 30_000 && p.x < x + 50_000 && p.y > y - 30_000 && p.y < y + 36_000;
  const points = (el: BimElement): { x: number; y: number }[] => {
    const r = el as { position?: { x: number; y: number }; start?: { x: number; y: number }; end?: { x: number; y: number }; outline?: readonly { x: number; y: number }[]; placement?: { outline?: readonly { x: number; y: number }[]; position?: { x: number; y: number } } };
    return [r.position, r.start, r.end, ...(r.outline ?? []), ...(r.placement?.outline ?? []), r.placement?.position].filter((p): p is { x: number; y: number } => !!p && typeof p.x === "number" && typeof p.y === "number");
  };
  const others = Object.values(model.elements).filter((el) => !ours.has(el.id) && el.kind !== "view" && el.kind !== "sheet" && points(el).some(near));
  expect(others.map((el) => el.id)).toEqual([]);
  for (const id of ours) expect(points(room(id)).every(near)).toBe(true);
});

it("leaves the model valid", () => {
  const issues = validateModel(model).filter((i) => i.elementIds?.some((id) => Object.values(IFC_ROOM_IDS).includes(id as never) || id.includes("g916")));
  expect(issues).toEqual([]);
});
