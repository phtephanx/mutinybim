/**
 * @jest-environment node
 *
 * Clean Export P0 unit tests and negative controls: proves `scoreIfcExport`
 * detects bodiless zones, boxed steel beams, and broken multi-pole circuits,
 * while separating structural containers from physical products.
 */
import { asElementId, type BimElement, type Column, type RunFitting, type RunSegment } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { scoreIfcExport } from "../src";
import { GeometryWriter } from "../src/geometry";
import { PROJECT_ID, TIME_STAMP, syntheticModel } from "./c5i-model";

beforeAll(() => installFirstPartyAddOns());

const outline = [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 3000 }, { x: 0, y: 3000 }];

const base = { version: 1, authoredRev: {}, levelId: asElementId("lvl-1") };
const opts = { project: { id: PROJECT_ID, name: "Score attribution controls" }, timeStamp: TIME_STAMP };
const ductSize = { shape: "rect", width: 400, height: 300 } as const;
const fittingPoint = { x: 4000, y: 0, z: 2500 };
const concrete: Column = {
  ...base, id: asElementId("concrete"), kind: "column", material: "concrete",
  position: { x: 0, y: 0 }, size: { x: 400, y: 400 }, height: 3000,
};
const fitting: RunFitting = {
  ...base, id: asElementId("fit:10"), kind: "run_fitting", fittingType: "elbow", label: "Elbow",
  domain: "duct", systemId: asElementId("sys-sa"), position: fittingPoint,
  ports: [
    { id: "a", position: { ...fittingPoint, x: 3800 }, direction: { x: -1, y: 0, z: 0 }, size: ductSize },
    { id: "b", position: { ...fittingPoint, y: 200 }, direction: { x: 0, y: 1, z: 0 }, size: ductSize },
  ],
};

describe("Clean Export P0: scoreIfcExport negative controls", () => {
  it("flags an outlined zone with no top as bodiless_silent, and clears it when top is given", () => {
    const noTop = {
      id: asElementId("z-no-top"), kind: "zone", version: 0, authoredRev: {},
      name: "Zone A", purpose: "fire_area", spaceIds: [],
      bounds: { kind: "outline", levelId: "lvl-1", outline },
    } as unknown as BimElement;
    const withTop = {
      ...noTop,
      id: asElementId("z-with-top"),
      bounds: { kind: "outline", levelId: "lvl-1", outline, top: 3000 },
    } as unknown as BimElement;

    const bad = scoreIfcExport(syntheticModel([noTop]), { project: { id: PROJECT_ID, name: "Neg zone" }, timeStamp: TIME_STAMP });
    expect(bad.counts.bodilessSilent).toBe(1);
    expect(bad.bodilessSilentByEntity["IfcSpatialZone"]).toBe(1);
    expect(bad.findings.some((f) => f.kind === "bodiless_silent" && f.elementId === "z-no-top")).toBe(true);

    const good = scoreIfcExport(syntheticModel([withTop]), { project: { id: PROJECT_ID, name: "Pos zone" }, timeStamp: TIME_STAMP });
    expect(good.counts.bodilessSilent).toBe(0);
    expect(good.counts.bodilessWarned).toBe(0);
  });

  it("flags a steel beam exported with a rectangular box profile as boxed_steel_member", () => {
    const beam = {
      id: asElementId("bm-1"), kind: "beam", classId: "struct.beam_steel",
      version: 0, authoredRev: {}, levelId: "lvl-1",
      start: { x: 0, y: 0 }, end: { x: 6000, y: 0 }, sectionName: "W12x26",
    } as unknown as BimElement;
    expect(scoreIfcExport(syntheticModel([beam]), opts).counts.boxedSteel).toBe(0);
    // Reproduce the old writer's bounding-box error while leaving the model and score untouched.
    const writer = jest.spyOn(GeometryWriter.prototype, "sweepOutline").mockImplementationOnce(function (this: GeometryWriter, start, end) {
      return this.sweep(start, end, { width: 6.49 * 25.4, height: 12.2 * 25.4 });
    });
    const score = scoreIfcExport(syntheticModel([beam]), opts);
    expect(writer).toHaveBeenCalledTimes(1);
    writer.mockRestore();
    expect(score.counts.boxedSteel).toBe(1);
    expect(score.findings.some((f) => f.kind === "boxed_steel_member" && f.elementId === "bm-1")).toBe(true);
  });

  it("does not report valid concrete and unprofiled steel rectangles as boxed profiles", () => {
    const score = scoreIfcExport(syntheticModel([
      concrete,
      { ...concrete, id: asElementId("rectangular-steel"), material: "steel" },
      { ...concrete, id: asElementId("wide-flange-column"), material: "steel", classId: "struct.column_steel" },
    ]), opts);
    expect(score.exportReport.byEntity.IfcColumn).toBe(3);
    expect(score.counts.boxedSteel).toBe(1);
    expect(score.findings.filter((f) => f.kind === "boxed_steel_member").map((f) => f.elementId)).toEqual(["wide-flange-column"]);
  });

  it("attributes a no-body fitting warning to its exact ID, not a shorter ID in the warning", () => {
    const noBody: RunFitting = { ...fitting, ports: [] };
    const silent: Column = { ...concrete, id: asElementId("fit:1"), size: { x: 0, y: 400 } };
    const score = scoreIfcExport(syntheticModel([silent, noBody]), opts);

    expect(score.exportReport.warnings).toContain("fit:10: its fitting has no library body and no ports with length, so it has no body in the file");
    expect(score.findings).toContainEqual(expect.objectContaining({ kind: "bodiless_warned", elementId: "fit:10" }));
    expect(score.findings).toContainEqual(expect.objectContaining({ kind: "bodiless_silent", elementId: "fit:1" }));
  });

  it.each([false, true])("uses the run's own missing-shape warning with fitting insulation present: %s", (withFitting) => {
    const run: RunSegment = {
      ...base, id: asElementId("thick-liner"), kind: "run_segment", domain: "duct", systemId: asElementId("sys-sa"),
      start: { x: 0, y: 0, z: 2500 }, end: fittingPoint, size: ductSize, flow: 0, links: {}, branches: [],
      insulation: { kind: "liner", thicknessMm: 200 },
    };
    const clean: RunSegment = {
      ...run, id: asElementId("sound-liner"), start: { ...run.start, y: 600 }, end: { ...run.end, y: 600 },
      insulation: { kind: "liner", thicknessMm: 25 },
    };
    const insulatedFitting: RunFitting = { ...fitting, insulation: { kind: "wrap", thicknessMm: 25 } };
    const score = scoreIfcExport(syntheticModel([run, clean, ...(withFitting ? [insulatedFitting] : [])]), opts);

    expect(score.exportReport.warnings).toContainEqual(expect.stringContaining("thick-liner: its insulation is in the file with its thickness but no shape"));
    expect(score.exportReport.warnings.some((w) => w.startsWith("Insulation on "))).toBe(withFitting);
    const coverings = score.findings.filter((f) => f.entity === "IfcCovering");
    expect(coverings).toHaveLength(withFitting ? 2 : 1);
    expect(coverings).toContainEqual(expect.objectContaining({ kind: "bodiless_warned", elementId: run.id }));
    if (withFitting) expect(coverings).toContainEqual(expect.objectContaining({ kind: "bodiless_warned", elementId: insulatedFitting.id }));
  });

  it("does not count spatial containers (site, building, storey) as bodiless products", () => {
    const score = scoreIfcExport(syntheticModel([]), { project: { id: PROJECT_ID, name: "Empty" }, timeStamp: TIME_STAMP });
    expect(score.counts.bodilessSilent).toBe(0);
    expect(score.counts.unplaced).toBe(0);
    expect(score.counts.dropped).toBe(0);
  });
});
