/**
 * @jest-environment node
 *
 * Records that are not built things are never written as building elements
 * (#258, item 1). A decision, a view template, a reference plane, a stack's
 * label or an add-on's intent used to come out as an IfcBuildingElementProxy
 * with no name and no placement, which breaks the proxy's HasObjectName rule.
 * The exporter now asks each kind's row what it is, so a new record kind is
 * left out without a list in the exporter to keep up.
 */
import { ELEMENT_KIND_POINT, asElementId, type BimElement, type ElementKindItem } from "@permitzip/bim-kernel";
import { PackSet, contribute, definePack, withPackSet } from "@permitzip/bim-kernel/packs";
import { entityCounts, exportIfc, readStep, skippedKinds, type IfcExportResult } from "../src";
import { PROJECT_ID, TIME_STAMP, syntheticModel } from "./c5i-model";

const project = { id: PROJECT_ID, name: "Synthetic kitchen" };
const meta = { version: 0, authoredRev: {} };
const record = (fields: Record<string, unknown>): BimElement => ({ ...meta, ...fields }) as unknown as BimElement;

/** Kernel kinds whose rows say document or record, and a stored kind no row names (a plumbing stack's number and name). */
const RECORDS: readonly BimElement[] = [
  record({ id: asElementId("det-1"), kind: "determination", determination: { key: "plumbing.trap_arm", status: "recorded", subject: { kind: "model" } } }),
  record({ id: asElementId("vt-1"), kind: "view_template", name: "Plumbing plan", locks: [], props: {} }),
  record({ id: asElementId("rp-1"), kind: "reference_plane", name: "Grid offset", levelId: "lvl-1", start: { x: 0, y: 0 }, end: { x: 4000, y: 0 } }),
  record({ id: asElementId("stack-19"), kind: "vertical_run", role: "stack", number: "19", name: "Kitchen stack", pipeId: "pipe-1" }),
];

const INTENT: ElementKindItem = { kind: "sample.target", label: "Sample target", nature: "intent", values: [{ key: "sample.area", label: "Area", unit: "m2", authored: true }] };
const POST: ElementKindItem = { kind: "sample.post", label: "Sample post", nature: "physical" };
const samplePack = definePack({ id: "sample", name: "Sample", version: "1.0.0", kernel: "^1.14.0" }, [contribute(ELEMENT_KIND_POINT, [INTENT, POST])]);

const run = (extra: readonly BimElement[]): IfcExportResult =>
  withPackSet(PackSet.create([samplePack]), () => exportIfc({ model: syntheticModel(extra), project, timeStamp: TIME_STAMP }));

describe("records that are not built things", () => {
  const baseline = run([]);
  const target = record({ id: asElementId("target-1"), kind: INTENT.kind, values: { "sample.area": 120 } });
  const post = record({ id: asElementId("post-1"), kind: POST.kind, levelId: "lvl-1", position: { x: 1000, y: 1000, z: 0 }, label: "Post A" });
  const out = run([...RECORDS, target, post]);

  it("are not written as proxies or as anything else", () => {
    const before = entityCounts(readStep(baseline.text));
    const after = entityCounts(readStep(out.text));
    // The one physical add-on record adds one proxy; the records add nothing.
    expect(after.IFCBUILDINGELEMENTPROXY ?? 0).toBe((before.IFCBUILDINGELEMENTPROXY ?? 0) + 1);
    for (const r of [...RECORDS, target]) expect(out.report.globalIds[r.id]).toBeUndefined();
    expect(out.report.counts.elements).toBe(baseline.report.counts.elements + 1);
    // The post is a proxy because no class recognises it; the records add no warning of their own.
    expect(out.report.warnings.filter((w) => !w.startsWith("post-1:"))).toEqual(baseline.report.warnings);
  });

  it("are counted as left out, by kind", () => {
    expect(out.report.skipped).toEqual({ ...baseline.report.skipped, determination: 1, view_template: 1, reference_plane: 1, vertical_run: 1, "sample.target": 1 });
  });

  it("say why each kind was left out, most first, with the kind's own name", () => {
    const why = withPackSet(PackSet.create([samplePack]), () => skippedKinds(out.report.skipped));
    expect(why.reduce((n, s) => n + s.count, 0)).toBe(Object.values(out.report.skipped).reduce((n, c) => n + c, 0));
    const of = (kind: string) => why.find((s) => s.kind === kind);
    expect(of("view_template")).toMatchObject({ count: 1, reason: expect.stringMatching(/drawing or document/) });
    expect(of("determination")).toMatchObject({ count: 1, reason: expect.stringMatching(/^A record/) });
    expect(of("sample.target")).toMatchObject({ label: "Sample target", reason: expect.stringMatching(/design intent/) });
    expect(of("vertical_run")).toMatchObject({ label: "vertical_run", reason: expect.stringMatching(/No kind row/) });
    for (let i = 1; i < why.length; i++) expect(why[i - 1]!.count).toBeGreaterThanOrEqual(why[i]!.count);
  });

  it("leave an add-on's physical record written, with its name and placement", () => {
    const guid = out.report.globalIds["post-1"];
    expect(guid).toBeDefined();
    const proxy = [...readStep(out.text).entities.values()].find((e) => e.type === "IFCBUILDINGELEMENTPROXY" && e.args[0]?.kind === "string" && e.args[0].value === guid);
    expect(proxy?.args[2]).toEqual({ kind: "string", value: "Post A" });
    expect(proxy?.args[5]?.kind).toBe("ref");
  });

  it("leave the spatial tree, spaces, zones, systems and circuits as they were", () => {
    const { storeys, spaces, zones, systems, circuits } = baseline.report.counts;
    expect(out.report.counts).toMatchObject({ storeys, spaces, zones, systems, circuits });
    const before = entityCounts(readStep(baseline.text));
    const after = entityCounts(readStep(out.text));
    for (const entity of ["IFCBUILDINGSTOREY", "IFCSPACE", "IFCZONE", "IFCSPATIALZONE", "IFCDISTRIBUTIONSYSTEM", "IFCDISTRIBUTIONCIRCUIT"]) expect(after[entity]).toBe(before[entity]);
  });
});
