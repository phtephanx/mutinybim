/**
 * @jest-environment node
 *
 * Spot elevations as civil objects (synthetic data): three spots build a TIN
 * and print on a civil plan with their elevation on the site datum.
 */
import { qty, to } from "@permitzip/bim-units";
import { commandSchema, DEFAULT_SETTINGS, planCommit, tagLeaderTarget, tagLines, withUpgradePolicy, type BimElement, type ModelState, type PlanGraphic, type TagSpec } from "@permitzip/bim-kernel";
import { CIVIL_MANIFEST } from "@permitzip/bim-kernel/packs";
import { bindModelPacks, COMMAND_POINT, contribute, definePack, ELEMENT_KIND_POINT, PackSet, querySurfaceElevation, withPackSet } from "@permitzip/bim-pack";

import { CREATE_SPOT_ELEVATION, CREATE_SPOT_ELEVATION_COMMAND, readSpotElevation, readSpotElevations, SPOT_ELEVATION_KIND, SPOT_ELEVATION_KIND_ROW } from "../src/spot-elevations";
import { GRADING_SURFACE_KIND_ROW, readGradingSurfaces } from "../src/surfaces";
import { BUILD_GRADING_SURFACE, BUILD_GRADING_SURFACE_COMMAND } from "../src/tin-builder";

const FT = 304.8;
const PACK = definePack(CIVIL_MANIFEST, [
  contribute(ELEMENT_KIND_POINT, [GRADING_SURFACE_KIND_ROW, SPOT_ELEVATION_KIND_ROW]),
  contribute(COMMAND_POINT, [CREATE_SPOT_ELEVATION_COMMAND, BUILD_GRADING_SURFACE_COMMAND]),
]);
const SET = PackSet.create([PACK]);

const level = { id: "L-site", kind: "level", name: "Site", elevationMm: 0, version: 0, authoredRev: {} } as unknown as BimElement;
/** Model zero sits at 100.00 ft on the synthetic NAVD88 datum. */
const site = {
  id: "site", kind: "site", version: 0, authoredRev: {},
  basePoint: { x: 0, y: 0, z: 0 }, basePointShared: { eastWest: 0, northSouth: 0, elevation: 100 * FT },
  trueNorthDeg: 0, surveyPoint: { x: 0, y: 0, z: 0 }, crs: { verticalDatum: "NAVD88" },
} as unknown as BimElement;

function model(id: string, elements: Record<string, BimElement>): ModelState {
  bindModelPacks(id, SET);
  return { modelId: id, revision: 0 as ModelState["revision"], elements, connections: [], settings: DEFAULT_SETTINGS };
}

function commit(head: ModelState, command: unknown): ModelState {
  const parsed = withPackSet(SET, () => commandSchema.safeParse(command));
  if (!parsed.success) throw new Error(parsed.error.issues.map((i) => i.message).join("; "));
  const decided = withUpgradePolicy(() => true, () => planCommit(head, [], {
    idempotencyKey: `spot-${head.revision}`, baseRevision: head.revision,
    actor: { id: "agent:test", name: "Test", kind: "agent" }, command: parsed.data,
  }, () => "2026-12-14T00:00:00.000Z"));
  if (!decided.ok) throw new Error(decided.error.message);
  return decided.model;
}

const spot = (id: string, role: string, basis: string, xFt: number, yFt: number, zFt: number) => ({
  type: CREATE_SPOT_ELEVATION, id, role, basis, levelId: "L-site", xMm: xFt * FT, yMm: yFt * FT, elevationMm: zFt * FT,
});

/** Station 0 (synthetic): a top of curb, a finished grade and a meet-existing shot, model elevations in feet above model zero. */
function stationZero(): ModelState {
  let m = model("spot-station-0", { "L-site": level, site });
  m = commit(m, spot("spot-tc", "top_of_curb", "design", 0, 0, 0.5));
  m = commit(m, spot("spot-fg", "grade", "design", 40, 0, 1.3));
  m = commit(m, spot("spot-me", "meet", "survey", 0, 30, -0.1));
  return m;
}

const planCtx = (elements: Readonly<Record<string, BimElement>>, over: object = {}) => ({
  elements, scale: 240, levelId: "L-site", detail: "medium" as const, drawing: "view" as const, lookingUp: false, discipline: "civil", viewHints: { civilSite: { mode: "grading", elevations: "datum" } as const }, connectedTo: () => null, ...over,
});

const texts = (gfx: readonly PlanGraphic[] | null | undefined): string[] =>
  (gfx ?? []).flatMap((g) => (g.form === "text" ? [g.text] : []));

describe("civil spot elevations", () => {
  it("stores three spots with their role, label and where each elevation came from", () => {
    const m = stationZero();
    expect(readSpotElevations(m.elements)).toEqual([
      expect.objectContaining({ id: "spot-fg", role: "grade", label: "FG", basis: "design", elevationMm: 1.3 * FT }),
      expect.objectContaining({ id: "spot-me", role: "meet", label: "ME", basis: "survey", elevationMm: -0.1 * FT }),
      expect.objectContaining({ id: "spot-tc", role: "top_of_curb", label: "TC", basis: "design", elevationMm: 0.5 * FT }),
    ]);
    expect(String(m.elements["spot-tc"]?.kind)).toBe(SPOT_ELEVATION_KIND);
    expect(SPOT_ELEVATION_KIND_ROW.read?.(m.elements["spot-tc"]!)).toEqual({ ok: true });
  });

  it("builds a TIN whose vertices are the three spots", () => {
    let m = stationZero();
    m = commit(m, { type: BUILD_GRADING_SURFACE, id: "gs-spots", name: "Spot grade", role: "proposed", featureLineIds: [], spotElevationIds: ["spot-tc", "spot-fg", "spot-me"], linearUnit: "ft" });
    const tin = readGradingSurfaces(m.elements).surfaces.find((s) => s.id === "gs-spots");
    expect(tin?.faces).toHaveLength(1);
    expect(tin?.points.map((p) => p.id).sort()).toEqual(["spot-fg", "spot-me", "spot-tc"]);
    // The plane through the spots at their centroid: (0.5 + 1.3 - 0.1) / 3 ft.
    const at = querySurfaceElevation(m.elements, (40 / 3) * FT, 10 * FT, { elementId: "gs-spots" as never });
    expect(at?.elevationMm).toBeCloseTo((1.7 / 3) * FT, 3);
    expect(to(qty("length", at?.elevationMm ?? 0, "mm"), "ft")).toBeCloseTo(0.5667, 3);
  });

  it("tracks named points across a composite and refuses a deleted spot", () => {
    const base = commit(stationZero(), {
      type: BUILD_GRADING_SURFACE, id: "gs-base", name: "Base", featureLineIds: [],
      spotPoints: [[-100, -100], [40000, -100], [-100, 40000]].map(([xMm, yMm]) => ({ xMm, yMm, elevationMm: 0 })),
    });
    const overlay = {
      type: BUILD_GRADING_SURFACE, id: "gs-overlay", name: "Overlay", featureLineIds: [],
      compositeBaseSurfaceId: "gs-base", spotElevationIds: ["spot-tc", "spot-fg", "spot-me"],
    };
    const m = commit(base, overlay);
    const points = readGradingSurfaces(m.elements).surfaces.find((s) => s.id === "gs-overlay")?.points;
    expect(points?.map((p) => p.id)).toEqual(expect.arrayContaining(["ov-spot-tc", "ov-spot-fg", "ov-spot-me"]));
    const elements = { ...base.elements, "spot-me": { ...base.elements["spot-me"]!, deleted: true } as BimElement };
    expect(() => commit({ ...base, elements }, overlay)).toThrow(/Spot elevation spot-me does not exist/);
  });

  it("refuses to drop one of two named elevations at the same location, in either order", () => {
    const m = commit(stationZero(), spot("spot-high", "grade", "design", 0, 0, 3));
    for (const pair of [["spot-high", "spot-tc"], ["spot-tc", "spot-high"]]) {
      expect(() => commit(m, {
        type: BUILD_GRADING_SURFACE, name: "Conflict", featureLineIds: [],
        spotElevationIds: [...pair, "spot-me", "spot-fg"],
      })).toThrow(/Spot elevation .*vertex/);
    }
  });

  it("refuses to attribute a higher-priority vertex to a survey shot with a different elevation", () => {
    const m = stationZero();
    expect(() => commit(m, {
      type: BUILD_GRADING_SURFACE, name: "Conflict", featureLineIds: [],
      spotPoints: [{ id: "spot-me", xMm: 0, yMm: 30 * FT, elevationMm: 2000, priority: 10 }],
      spotElevationIds: ["spot-tc", "spot-fg", "spot-me"],
    })).toThrow(/Spot elevation spot-me .*vertex/);
  });

  it("keeps the grade in the model's units on both plan and automatic tag", () => {
    const m = stationZero();
    const metric = { ...m, settings: { ...m.settings, unitSystem: "metric" as const } };
    const label = texts(SPOT_ELEVATION_KIND_ROW.planGraphics?.(m.elements["spot-tc"]!, planCtx(m.elements, { unitSystem: "metric" })));
    expect(label).toEqual(["TC 30.632 m"]);
    expect(withPackSet(SET, () => tagLines(metric, { elementId: "spot-tc", template: "auto", leader: false }))).toEqual(["TC 30.632 m (NAVD88, design)"]);
  });

  it("refuses a TIN that names a spot the model does not have", () => {
    const m = stationZero();
    expect(() => commit(m, { type: BUILD_GRADING_SURFACE, name: "Bad", featureLineIds: [], spotElevationIds: ["spot-tc", "spot-fg", "spot-gone"] }))
      .toThrow(/Spot elevation spot-gone does not exist/);
  });

  it("prints each spot on a civil plan with its elevation on the site datum", () => {
    const m = stationZero();
    const tc = m.elements["spot-tc"]!;
    // Model 0.50 ft is 100.50 ft on the datum.
    expect(texts(SPOT_ELEVATION_KIND_ROW.planGraphics?.(tc, planCtx(m.elements)))).toEqual(["TC 100.50'"]);
    expect(texts(SPOT_ELEVATION_KIND_ROW.planGraphics?.(m.elements["spot-me"]!, planCtx(m.elements)))).toEqual(["ME 99.90'"]);
    expect(SPOT_ELEVATION_KIND_ROW.tagText?.(tc, m.elements)).toBe("TC 100.50' (NAVD88, design)");
    expect(SPOT_ELEVATION_KIND_ROW.planGraphics?.(tc, planCtx(m.elements, { discipline: "architecture" }))).toEqual([]);
    expect(SPOT_ELEVATION_KIND_ROW.planGraphics?.(tc, planCtx(m.elements, { lookingUp: true }))).toEqual([]);
  });

  it("follows the plan frame and never treats a datum name alone as a vertical tie", () => {
    const m = stationZero();
    const tc = m.elements["spot-tc"]!;
    for (const civilSite of [{ mode: "grading", elevations: "project" }, undefined]) {
      expect(texts(SPOT_ELEVATION_KIND_ROW.planGraphics?.(tc, planCtx(m.elements, { viewHints: { civilSite } })))).toEqual(["TC 0.50'"]);
    }
    for (const mode of ["utilities", "off"]) {
      expect(SPOT_ELEVATION_KIND_ROW.planGraphics?.(tc, planCtx(m.elements, { viewHints: { civilSite: { mode } } }))).toEqual([]);
    }
    const untied = { ...m.elements, site: { ...site, basePointShared: { eastWest: 0, northSouth: 0, elevation: 0 } } as BimElement };
    expect(SPOT_ELEVATION_KIND_ROW.tagText?.(tc, untied)).toBe("TC 0.50' (datum not set, design)");
  });

  it("prints its row's tag text under the automatic tag template, not a missing mark", () => {
    const m = stationZero();
    const lines = withPackSet(SET, () => tagLines(m, { elementId: "spot-tc", template: "auto", leader: false } as TagSpec));
    expect(lines).toEqual(["TC 100.50' (NAVD88, design)"]);
    // An explicit mark template still prints the mark, which a spot does not carry.
    expect(withPackSet(SET, () => tagLines(m, { elementId: "spot-tc", template: "mark", leader: false } as TagSpec))).toEqual(["?"]);
  });

  it("gives a tag leader the spot's registered anchor point", () => {
    const m = stationZero();
    const spec = { elementId: "spot-fg", template: "auto", leader: true } as TagSpec;
    expect(withPackSet(SET, () => tagLeaderTarget(m, null, spec, { x: 45 * FT, y: 5 * FT }))).toEqual({ x: 40 * FT, y: 0 });
  });

  it("says the datum is not set rather than naming one", () => {
    let m = model("spot-no-datum", { "L-site": level });
    m = commit(m, spot("spot-a", "grade", "design", 0, 0, 2));
    expect(SPOT_ELEVATION_KIND_ROW.tagText?.(m.elements["spot-a"]!, m.elements)).toBe("FG 2.00' (datum not set, design)");
  });

  it("refuses a spot without a basis, and a second spot with the same id", () => {
    const m = stationZero();
    const { basis: _basis, ...noBasis } = spot("spot-x", "grade", "design", 5, 5, 1);
    expect(() => commit(m, noBasis)).toThrow();
    expect(() => commit(m, spot("spot-tc", "grade", "design", 5, 5, 1))).toThrow(/already exists/);
  });

  it("preserves future codes on read but refuses to author them", () => {
    const m = stationZero();
    const newer = { ...m.elements["spot-tc"]!, role: "future-role", basis: "future-basis" };
    expect(readSpotElevation(newer)).toMatchObject({ role: "future-role", basis: "future-basis" });
    expect(() => commit(m, spot("spot-x", newer.role, newer.basis, 5, 5, 1))).toThrow();
  });

  it("is a value at a point, not a built thing", () => {
    expect(SPOT_ELEVATION_KIND_ROW.nature).toBe("intent");
  });
});
