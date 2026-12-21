/**
 * @jest-environment node
 *
 * Bug 76: the Showcase authors each window's sill under the key every reader
 * of a sill takes, `opening.sill_mm` (`openingSillMm`): the hole, 3D, the
 * analytical boundaries, the energy export, spatial occlusion and the ceiling
 * plan. The seed used to write `architecture.sill_height`, a key none of them
 * read but spatial occlusion, so W101-W204 stood at the 900 mm default in 3D
 * while daylight looked through glass at the authored height.
 *
 * Each authored head stays inside its wall and under its room's ceiling: the
 * restroom windows (W101, W102, W204) are 5'-6" sills under a 9'-0" ceiling.
 */
import { OPENING_SILL_KEY, hostVoidsOf, openingSillMm, spatialOcclusionOf, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "../src";
import { createShowcaseDemoModel } from "../src/seed";

const FT = 304.8;

/** Mark → [opening id, authored sill (mm), the rooms it lights]. */
const MAIN_WINDOWS: Record<string, readonly [string, number, readonly string[]]> = {
  W101: ["win-101", Math.round(5.5 * FT), ["sp-102"]],
  W102: ["win-102", Math.round(5.5 * FT), ["sp-102"]],
  W103: ["win-103", Math.round(2.5 * FT), ["sp-104"]],
  W104: ["win-104", Math.round(2.5 * FT), ["sp-104", "sp-105"]],
  W201: ["win-201", Math.round(2.5 * FT), ["sp-201"]],
  W202: ["win-202", Math.round(2.5 * FT), ["sp-203"]],
  W203: ["win-203", Math.round(2.5 * FT), ["sp-201"]],
  W204: ["win-204", Math.round(5.5 * FT), ["sp-202"]],
};

/** A value key that names a sill but isn't the one every reader takes. */
const NOT_THE_SILL_KEY = /(^|\.)(sill_height|sill_height_mm)$/;

describe("Showcase windows author the one sill every reader takes (bug 76)", () => {
  let m: ModelState;
  beforeAll(() => {
    installFirstPartyAddOns();
    m = createShowcaseDemoModel();
  });

  const el = (id: string): BimElement => {
    const found = m.elements[id];
    if (!found) throw new Error(`no element ${id}`);
    return found;
  };

  it("no opening or opening type carries a sill under another key", () => {
    const offenders = Object.values(m.elements).flatMap((e) =>
      (e.kind === "opening" || e.kind === "element_type") && "values" in e && e.values
        ? Object.keys(e.values).filter((k) => NOT_THE_SILL_KEY.test(k)).map((k) => `${e.id}: ${k}`)
        : [],
    );
    expect(offenders).toEqual([]);
  });

  it("each main-building window stands at its authored sill in its hole and in spatial occlusion", () => {
    const occlusion = spatialOcclusionOf(m);
    for (const [mark, [id, sill]] of Object.entries(MAIN_WINDOWS)) {
      const op = el(id);
      if (op.kind !== "opening") throw new Error(`${id} is not an opening`);
      expect([mark, op.mark]).toEqual([mark, mark]);
      expect([mark, op.values?.[OPENING_SILL_KEY]]).toEqual([mark, sill]);
      expect([mark, openingSillMm(op, m.elements)]).toEqual([mark, sill]);
      const ys = hostVoidsOf(m.elements, op.hostId).find((v) => v.elementId === id)!.profile.map((p) => p.y);
      expect([mark, Math.min(...ys)]).toEqual([mark, sill]);
      const cut = occlusion.walls.find((w) => w.id === op.hostId)!.openings.find((c) => Math.abs((c.s0 + c.s1) / 2 - op.offset) < 1);
      expect([mark, cut?.z1 !== undefined && cut.z1 - cut.z0]).toEqual([mark, op.height]);
      const host = el(op.hostId);
      if (host.kind !== "wall") throw new Error(`${id}'s host is not a wall`);
      const level = Object.values(m.elements).find((e) => e.kind === "level" && e.id === (host.placement?.kind === "line" ? host.placement.levelId : ""));
      const base = level?.kind === "level" ? level.elevationMm : 0;
      expect([mark, cut!.z0 - base]).toEqual([mark, sill]);
    }
  });

  it("each authored head stays inside its wall and under the ceiling of every room it lights", () => {
    for (const [mark, [id, , rooms]] of Object.entries(MAIN_WINDOWS)) {
      const op = el(id);
      if (op.kind !== "opening") throw new Error(`${id} is not an opening`);
      const head = openingSillMm(op, m.elements) + op.height;
      const host = el(op.hostId);
      if (host.kind !== "wall") throw new Error(`${id}'s host is not a wall`);
      expect([mark, head <= host.height]).toEqual([mark, true]);
      for (const roomId of rooms) {
        const room = el(roomId);
        if (room.kind !== "space") throw new Error(`${roomId} is not a space`);
        expect([mark, roomId, typeof room.ceilingHeightMm === "number" && head <= room.ceilingHeightMm + 0.5]).toEqual([mark, roomId, true]);
      }
    }
    // The restroom's own 9'-0" ceiling board clears both of its windows.
    const restroomCeiling = el("clg-l1-restroom");
    if (restroomCeiling.kind !== "ceiling") throw new Error("clg-l1-restroom is not a ceiling");
    for (const mark of ["W101", "W102"]) {
      const op = el(MAIN_WINDOWS[mark]![0]);
      if (op.kind !== "opening") throw new Error(`${op.id} is not an opening`);
      expect([mark, openingSillMm(op, m.elements) + op.height < restroomCeiling.heightMm]).toEqual([mark, true]);
    }
  });
});
