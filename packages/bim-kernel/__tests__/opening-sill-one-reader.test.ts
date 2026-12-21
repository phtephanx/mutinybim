/**
 * @jest-environment node
 *
 * Bug 76: every consumer of a door's or window's sill reads the one canonical
 * sill, `openingSillMm` (`opening.sill_mm` on the opening, else on its type,
 * else 0 for a door and 900 mm for anything else): the hole it cuts, spatial
 * occlusion (daylight and sightlines), its annotation anchor and the ceiling
 * plan's view range. A value under any other key (a seed's
 * `architecture.sill_height`) is no sill, so no consumer may read it as one.
 */
import {
  OPENING_SILL_KEY,
  buildViewScene,
  hostVoidsOf,
  modelAnchor,
  openingSillMm,
  spatialOcclusionOf,
  type ModelState,
  type Opening,
} from "../src";
import { twoLevels, type Log } from "./a13a-fixtures";

const WALL_HEIGHT = 3000;
const WIN_HEIGHT = 1000;
const FT = 304.8;

function addWall(m: Log): void {
  m.ok({
    type: "add_architecture", levelId: "L1", rooms: [], openings: [], casework: [],
    walls: [{ wallId: "w", start: { x: 0, y: 0 }, end: { x: 6000, y: 0 }, thicknessMm: 200, heightMm: WALL_HEIGHT }],
  });
}

/** A 6 m wall, a 1500 mm sill window type and three windows: typed, own sill and a legacy key only. */
function model(): Log {
  const m = twoLevels("opening-sill-one-reader");
  addWall(m);
  m.ok({ type: "create_element_type", typeId: "high-sill", forKinds: ["opening"], name: "High sill", values: { [OPENING_SILL_KEY]: 1500 } });
  const window = (elementId: string, s: number, extra: Record<string, unknown>) => ({
    type: "create_hosted", elementId, kind: "opening", openingType: "window", hostId: "w",
    s, side: 1, mark: elementId.toUpperCase(), size: { widthMm: 900, heightMm: WIN_HEIGHT }, ...extra,
  });
  m.ok(window("typed", 1000, { typeId: "high-sill" }));
  m.ok(window("own", 3000, { values: { [OPENING_SILL_KEY]: 1600 } }));
  // The key the seeds used to author: no reader of the sill takes it.
  m.ok(window("legacy", 5000, { values: { "architecture.sill_height": 1800 } }));
  return m;
}

const EXPECTED_SILL: Record<string, number> = { typed: 1500, own: 1600, legacy: 900 };

function opening(head: ModelState, id: string): Opening {
  const el = head.elements[id];
  if (!el || el.kind !== "opening") throw new Error(`no opening ${id}`);
  return el;
}

function voidBottom(head: ModelState, id: string): number {
  const ys = hostVoidsOf(head.elements, "w").find((v) => v.elementId === id)?.profile.map((p) => p.y);
  if (!ys) throw new Error(`${id} cut no hole`);
  return Math.min(...ys);
}

describe("one sill for every reader of a door or window (bug 76)", () => {
  it("the canonical reader and the hole agree: type sill, own sill, and a legacy key ignored", () => {
    const { head } = model();
    for (const [id, sill] of Object.entries(EXPECTED_SILL)) {
      expect(openingSillMm(opening(head, id), head.elements)).toBe(sill);
      expect(voidBottom(head, id)).toBe(sill);
    }
  });

  it("spatial occlusion cuts each window's glass at the same sill as its hole", () => {
    const { head } = model();
    const wall = spatialOcclusionOf(head).walls.find((w) => w.id === "w");
    expect(wall).toBeDefined();
    const cutouts = [...wall!.openings].sort((a, b) => a.s0 - b.s0);
    expect(cutouts.map((c) => [c.z0, c.z1])).toEqual(
      ["typed", "own", "legacy"].map((id) => [voidBottom(head, id), voidBottom(head, id) + WIN_HEIGHT]),
    );
  });

  it("a window's annotation anchor sits at the middle of the window the hole holds", () => {
    const { head } = model();
    for (const [id, sill] of Object.entries(EXPECTED_SILL)) {
      expect(modelAnchor(head, { elementId: id, anchor: "center" })?.z).toBeCloseTo(sill + WIN_HEIGHT / 2, 6);
    }
  });

  it("a ceiling plan draws a window whose canonical head reaches its view range, and leaves out one below it", () => {
    // View range bottom at 7'-6" (2286 mm): a 1500 mm sill window's head (2500) is in range, a 900 mm one's (1900) is not.
    // A window the ceiling plan draws prints its mark.
    const marks = (id: string): string[] => {
      const m = twoLevels("opening-sill-rcp");
      addWall(m);
      m.ok({ type: "create_element_type", typeId: "high-sill", forKinds: ["opening"], name: "High sill", values: { [OPENING_SILL_KEY]: 1500 } });
      const specs: Record<string, Record<string, unknown>> = {
        typed: { typeId: "high-sill" },
        own: { values: { [OPENING_SILL_KEY]: 1500 } },
        legacy: { values: { "architecture.sill_height": 1500 } },
      };
      m.ok({
        type: "create_hosted", elementId: id, kind: "opening", openingType: "window", hostId: "w",
        s: 3000, side: 1, mark: `W-${id.toUpperCase()}`, size: { widthMm: 900, heightMm: WIN_HEIGHT }, ...specs[id],
      });
      m.ok({
        type: "create_view", viewId: "rcp", name: "RCP", viewType: "ceiling_plan",
        crop: { min: { x: -2000, y: -2000 }, max: { x: 8000, y: 2000 } },
        props: { level: "Level 1", scale: 48, cutHeightMm: 9 * FT, viewBottomMm: 7.5 * FT },
      });
      return buildViewScene(m.head, "rcp").scene.primitives.flatMap((p) => (p.kind === "text" ? [p.text] : []));
    };
    expect(marks("typed")).toContain("W-TYPED");
    expect(marks("own")).toContain("W-OWN");
    // The legacy key is no sill: the window sits at the 900 mm default, its head below the view range.
    expect(marks("legacy")).not.toContain("W-LEGACY");
  });
});
