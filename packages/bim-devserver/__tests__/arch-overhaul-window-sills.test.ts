/**
 * @jest-environment node
 *
 * Bug 76: the architecture demo (`npm run demo:arch`) authors each window's
 * sill under `opening.sill_mm`, the key every reader of a sill takes
 * (`openingSillMm`), not `architecture.sill_height`, which none of them read
 * but spatial occlusion. Each head stays inside its wall.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { OPENING_SILL_KEY, hostVoidsOf, openingSillMm, spatialOcclusionOf } from "@permitzip/bim-kernel";
import { createArchOverhaulDemoModel } from "../src/arch-overhaul-demo";

installFirstPartyAddOns();

const FT = 304.8;

/** Mark → authored sill, ft. */
const SILLS_FT: Record<string, number> = { W101: 3, W102: 3, W103: 2.5, W104: 2.5, W201: 1.5, W202: 1.5, W203: 2.5, W204: 2.5, W205: 6 };

describe("architecture demo windows author the one sill every reader takes (bug 76)", () => {
  const m = createArchOverhaulDemoModel();
  const windows = Object.values(m.elements).flatMap((e) => (e.kind === "opening" && e.openingType === "window" ? [e] : []));
  const occlusion = spatialOcclusionOf(m);

  it("authors every window's sill as opening.sill_mm and no other sill key", () => {
    expect(windows.map((w) => w.mark).sort()).toEqual(Object.keys(SILLS_FT).sort());
    for (const w of windows) {
      expect([w.mark, Object.keys(w.values ?? {}).filter((k) => /(^|\.)sill_height(_mm)?$/.test(k))]).toEqual([w.mark, []]);
      expect([w.mark, w.values?.[OPENING_SILL_KEY]]).toEqual([w.mark, Math.round(SILLS_FT[w.mark]! * FT)]);
    }
  });

  it("puts each window's hole and its glass in spatial occlusion at that sill, with the head inside the wall", () => {
    for (const w of windows) {
      const sill = openingSillMm(w, m.elements);
      expect([w.mark, sill]).toEqual([w.mark, Math.round(SILLS_FT[w.mark]! * FT)]);
      const ys = hostVoidsOf(m.elements, w.hostId).find((v) => v.elementId === w.id)!.profile.map((p) => p.y);
      expect([w.mark, Math.min(...ys)]).toEqual([w.mark, sill]);
      const wall = occlusion.walls.find((o) => o.id === w.hostId)!;
      const cut = wall.openings.find((c) => Math.abs((c.s0 + c.s1) / 2 - w.offset) < 1)!;
      expect([w.mark, cut.z0 - wall.zMin]).toEqual([w.mark, sill]);
      const host = m.elements[w.hostId];
      expect([w.mark, host?.kind === "wall" && sill + w.height <= host.height]).toEqual([w.mark, true]);
    }
  });
});
