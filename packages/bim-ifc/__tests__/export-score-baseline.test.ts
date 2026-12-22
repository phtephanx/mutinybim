/**
 * @jest-environment node
 *
 * Clean Export P0 Showcase ratchet: runs `scoreIfcExport` on the full Showcase
 * model and holds export-side fault counts at or below the limits below,
 * while proving zero round-trip drops and preserving every kind that already
 * round-trips cleanly. Counts may only improve.
 */
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { scoreIfcExport, type IfcScoreFindingKind } from "../src";

const PROJECT = { id: "8e4b2d17-3c6a-4f95-b0d1-5a7e9c2f4b31", name: "Showcase Clean Export Baseline" };
const TIME_STAMP = "2026-12-10T00:00:00Z";

/**
 * Limits set 2026-12-22 on main c02601549, at the measured counts. No headroom: none of these counts rose
 * across a sample of the last 340 merges to the Showcase, nor with any open pull request merged in.
 * Lower a limit in the change that lowers its count.
 *
 * Adding something new to the Showcase that can't export a shape yet, such as another site zone or
 * insulated flex duct? Use one the Showcase already has if you can. If you need a new one, raise that
 * entity's limit (or bodilessWarned) by the number you add, add their ids to KNOWN, and say so in the
 * pull request so a maintainer can agree. You don't have to fix the export. Never do this for something
 * that had a shape before, or for a limit of 0: those are export bugs.
 */
const MAX_BASELINE = {
  bodilessWarned: 6,
  unplaced: 0,
  boxedSteel: 0,
  brokenCircuits: 0,
} as const;

/** Products with no body and no warning, by entity. An entity not listed may have none. */
const MAX_BODILESS_SILENT_BY_ENTITY: Readonly<Record<string, number>> = {
  IfcSpatialZone: 25,
  IfcStairFlight: 2,
};

/** The products counted when those limits were set. A failure leaves them out, to name the new ones; this limits nothing. */
const KNOWN: Partial<Record<IfcScoreFindingKind, readonly string[]>> = {
  bodiless_warned: ["hvac-flex-1-f1", "hvac-flex-2-f1", "hvac-flex-3-f1", "hvac-flex-4-f1", "hvac-flex-5-f1", "hvac-flex-6-f1"],
  bodiless_silent: [
    "catchment-c1", "catchment-c2", "civil-parcel-1", "civil-setback-1", "easement-fire-west", "easement-pue-north",
    "esc-lod-1", "esc-ps-1", "esc-stockpile-1", "esc-ts-1", "ls-buffer-north", "ls-island-east", "ls-island-south",
    "open-space-campus-courtyard", "open-space-campus-north", "open-space-north", "open-space-nw-lawn", "open-space-south-lawn",
    "parking-bay-dc-south", "parking-bay-east", "parking-bay-south", "pave-fire-lane-west", "region-fit-a", "region-fit-b", "sidewalk-front",
    // Two stair flights, which the export gives no element id.
    "16G1vVUaLUEemGsgTPYlxA", "0GeaBDOOPQpulPNt0Y2Log",
  ],
};

/**
 * Objects that come back from the IFC file as native ones, measured on main c02601549. The count never fell in the
 * same history, so there is no headroom. Raise it when you raise the floors below. Lower it only when
 * a change takes objects out of the Showcase on purpose.
 */
const MIN_CONVERTED = 3772;

/** Superset floor: all 16 kinds that round-trip on Showcase must never regress. */
const MIN_ROUND_TRIP: Readonly<Record<string, number>> = {
  level: 4,
  wall: 68,
  opening: 31,
  beam: 72,
  column: 48,
  component: 39,
  ceiling: 3,
  room: 2,
  slab: 24,
  // Every Showcase roof, the P-001 detail's included (#1112), comes back from its ROOF slab part.
  "architecture.roof": 4,
  mep_system: 18,
  part: 351,
  part_type: 74,
  run_segment: 219,
  run_fitting: 194,
  service_link: 16,
};

describe("Clean Export P0: Showcase IFC export score ratchet", () => {
  let score: ReturnType<typeof scoreIfcExport>;

  beforeAll(() => {
    const model = createShowcaseDemoModel("showcase");
    score = scoreIfcExport(model, { project: PROJECT, timeStamp: TIME_STAMP });
  });

  /** Empty at or under the limit; otherwise what to fix. */
  function over(name: string, count: number, max: number, kind: IfcScoreFindingKind, entity?: string): string[] {
    if (count <= max) return [];
    const found = score.findings
      .filter((f) => f.kind === kind && (!entity || f.entity === entity))
      .map((f) => ({ entity: f.entity, id: f.elementId ?? f.globalId ?? `#${f.stepId}` }));
    const named = found.filter((f) => !KNOWN[kind]?.includes(f.id)).map((f) => `${f.entity} ${f.id}`);
    const fix = max > 0 ? "Fix how these export, or if they are new to the Showcase see the note on MAX_BASELINE" : "Fix how these export, not the limit";
    return [`${name}: ${count}, limit ${max}. ${fix}: ${named.slice(0, 10).join(", ")}${named.length > 10 ? ` and ${named.length - 10} more` : ""}`];
  }

  it("holds every export-side fault at or below its limit", () => {
    expect([
      ...Object.entries(score.bodilessSilentByEntity).flatMap(([entity, count]) =>
        over(`bodilessSilent ${entity}`, count, MAX_BODILESS_SILENT_BY_ENTITY[entity] ?? 0, "bodiless_silent", entity)),
      ...over("bodilessWarned", score.counts.bodilessWarned, MAX_BASELINE.bodilessWarned, "bodiless_warned"),
      ...over("unplaced", score.counts.unplaced, MAX_BASELINE.unplaced, "unplaced_product"),
      ...over("boxedSteel", score.counts.boxedSteel, MAX_BASELINE.boxedSteel, "boxed_steel_member"),
      ...over("brokenCircuits", score.counts.brokenCircuits, MAX_BASELINE.brokenCircuits, "broken_circuit"),
    ]).toEqual([]);
  });

  it("lands with zero dropped records and never regresses any round-tripped kind", () => {
    expect(score.counts.dropped).toBe(0);
    expect(score.counts.converted).toBeGreaterThanOrEqual(MIN_CONVERTED);
    for (const [kind, floor] of Object.entries(MIN_ROUND_TRIP)) {
      expect(score.byKind[kind]?.roundTrip ?? 0).toBeGreaterThanOrEqual(floor);
    }
  });
});
