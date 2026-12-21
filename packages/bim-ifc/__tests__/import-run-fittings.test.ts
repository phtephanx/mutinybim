/**
 * @jest-environment node
 *
 * importIfc brings run fittings back and re-joins the runs through them
 * (#59, #66, the shape agreed in #135). An exported elbow, transition, cap or
 * tap came back as nothing ("no class in this model takes it"), and every
 * straight piece came back with no links. A fitting now converts from what
 * the file joins its openings to, and each join the file states between two
 * converted records (run to run, run to fitting, run or fitting to a part's
 * connector) is made on both sides. What can't convert stays on the linked
 * model with its reason, and a join that can't be made is listed in the
 * report.
 */
import { DEFAULT_SETTINGS, asRevision, gatedRecordFeatures, importChunks, isDoubleBranch, landImport, planIfcImport, validateModel, type BimElement, type IfcImportPlan, type ImportPort, type ImportProduct, type ImportSource, type ModelState, type PortRef, type RunSegment } from "@permitzip/bim-kernel";
import { building, defineScript, equipment, parts, routes, runScript, sliceModel, units, type ScriptDefinition } from "@permitzip/bim-script";
import { PROTOCOL_FEATURES } from "@permitzip/bim-sync";
import { exportIfc, importIfc, readIfcSource } from "../src";
import { Log } from "../../bim-kernel/__tests__/a13a-fixtures";
import connectorSquareRoute from "../../bim-script/examples/connector-square-route";
import commercialKitchen from "../../bim-script/examples/commercial-kitchen-dwv-grease";
import waterRecirc from "../../bim-script/examples/domestic-water-recirc-pressure-loss";
import dwvFittingRules from "../../bim-script/examples/dwv-fitting-rules";
import plumbingRiser from "../../bim-script/examples/plumbing-riser";
import rooftopUnit from "../../bim-script/examples/rooftop-unit";
import { IfcText, hostModel } from "./i9-fixtures";

const FEATURES = [...new Set([...Object.values(PROTOCOL_FEATURES), ...gatedRecordFeatures()])];
const PROJECT = { id: "2c9a7e14-5b3d-4f86-a1e0-7d4c3b2a1f09", name: "Synthetic examples" };
const TIME_STAMP = "2026-11-12T00:00:00";
const FT = 304.8;

/** Runs a script on an empty model and commits its edits; returns the log so a test can add commands. */
async function build(def: ScriptDefinition, values: Parameters<typeof runScript>[1]["values"] = {}): Promise<Log> {
  const m = new Log({ modelId: "examples", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS });
  const out = await runScript(def, { slice: sliceModel(m.head, def.manifest.reads, [], FEATURES), values, scriptHash: "sha256:import-run-fittings" });
  if (out.kind !== "edits") throw new Error(`expected edits, got ${out.kind}`);
  for (const batch of out.batches) m.ok(batch);
  return m;
}

const ofKind = <K extends BimElement["kind"]>(elements: readonly BimElement[], kind: K) => elements.filter((e): e is Extract<BimElement, { kind: K }> => e.kind === kind);
const empty = (): ModelState => ({ modelId: "readback", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS });
const READ = { sourceId: "rt", label: "Round trip", disciplines: ["mechanical"] };
const PLAN = { referenceId: "ref", sourceKey: "rt" };

function twins(model: ModelState, globalIds: Readonly<Record<string, string>>, plan: IfcImportPlan) {
  const byId = new Map(plan.records.map((r) => [r.id as string, r]));
  /** The record an original element came back as, or undefined when it stayed linked. */
  const twin = (id: string): BimElement | undefined => byId.get(plan.converted.get(globalIds[id] ?? "") ?? "");
  /** A link on an original element, as it should read on the imported side. */
  const twinRef = (ref: PortRef | undefined): PortRef | undefined => {
    const t = ref ? twin(ref.elementId) : undefined;
    return ref && t ? { elementId: t.id, port: ref.port } : undefined;
  };
  const original = Object.values(model.elements);
  return { twin, twinRef, fittings: ofKind(original, "run_fitting"), segments: ofKind(original, "run_segment") };
}

/** The model exported and read back: the plan, and each original element's imported twin (through its GlobalId). */
function roundTrip(model: ModelState) {
  const out = exportIfc({ model, project: PROJECT, timeStamp: TIME_STAMP });
  const plan = importIfc(out.text, { model: empty(), ...PLAN, ...READ });
  return { ifc: out.text, globalIds: out.report.globalIds, plan, ...twins(model, out.report.globalIds, plan) };
}

const fittingLine = (plan: IfcImportPlan) => plan.report.classes.find((c) => c.classId === "mep.run_fitting");
const near = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const joinNotes = (plan: IfcImportPlan) => plan.report.notes.filter((n) => /joins? in the file/.test(n));

/** Every join among the records is on both records: a link points at a record that points back, a branch fitting is listed by the run it sits on. Returns how many link ends there are. */
function expectLinksMutual(records: readonly BimElement[]) {
  const byId = new Map(records.map((r) => [r.id as string, r]));
  const linkAt = (ref: PortRef): PortRef | undefined => {
    const el = byId.get(ref.elementId);
    if (el?.kind === "run_segment") return ref.port === "start" ? el.links.start : ref.port === "end" ? el.links.end : undefined;
    if (el?.kind === "run_fitting") return el.ports.find((p) => p.id === ref.port)?.link;
    if (el?.kind === "part") return el.links?.[ref.port];
    return undefined;
  };
  let seen = 0;
  for (const r of records) {
    const mine: Array<readonly [string, PortRef | undefined]> = r.kind === "run_segment" ? [["start", r.links.start], ["end", r.links.end]] : r.kind === "run_fitting" ? r.ports.map((p) => [p.id, p.link] as const) : r.kind === "part" ? Object.entries(r.links ?? {}) : [];
    for (const [port, link] of mine) {
      if (!link) continue;
      seen += 1;
      expect(linkAt(link)).toEqual({ elementId: r.id, port });
    }
    if (r.kind === "run_fitting" && r.host) {
      const host = byId.get(r.host.segmentId);
      expect(host?.kind === "run_segment" && host.branches.includes(r.id)).toBe(true);
    }
    if (r.kind === "run_segment") {
      for (const id of r.branches) {
        const b = byId.get(id);
        expect(b?.kind === "run_fitting" ? b.host?.segmentId : null).toBe(r.id);
      }
    }
  }
  return seen;
}

/** No chunk holds one side of a join without the other, so every revision an import commits is whole. */
function expectChunksWhole(records: readonly BimElement[], size?: number) {
  const chunks = importChunks(records, size);
  expect(chunks.flat().map((r) => r.id).sort()).toEqual(records.map((r) => r.id).sort());
  for (const chunk of chunks) {
    const here = new Set(chunk.map((r) => r.id as string));
    for (const r of chunk) {
      const far = r.kind === "run_segment" ? [r.links.start?.elementId, r.links.end?.elementId, ...r.branches] : r.kind === "run_fitting" ? [...r.ports.map((p) => p.link?.elementId), r.host?.segmentId] : r.kind === "part" ? Object.values(r.links ?? {}).map((l) => l.elementId) : [];
      for (const id of far) if (id) expect(here.has(id)).toBe(true);
    }
  }
  return chunks;
}

function runIssues(model: ModelState) {
  const runIds = new Set(Object.values(model.elements).filter((e) => e.kind === "run_fitting" || e.kind === "run_segment" || e.kind === "part").map((e) => e.id as string));
  return validateModel(model).filter((i) => i.elementIds.some((id) => runIds.has(id)));
}

/** rooftop-unit with a transition and cap on the supply, the return carried straight on, a round tap off the return's side and another off the top of the piece after it, off its centre line. */
async function withBranches() {
  const log = await build(rooftopUnit);
  const open = (name: string): RunSegment => {
    const system = Object.values(log.head.elements).find((e) => e.kind === "mep_system" && e.name === name);
    const seg = ofKind(Object.values(log.head.elements), "run_segment").find((s) => s.systemId === system?.id && !s.links.end);
    if (!seg) throw new Error(`no open end on ${name}`);
    return seg;
  };
  const supply = open("Supply air");
  const ret = open("Return air");
  const sa = log.head.elements[supply.systemId];
  const ra = log.head.elements[ret.systemId];
  if (sa?.kind !== "mep_system" || ra?.kind !== "mep_system") throw new Error("no systems");
  log.ok({ type: "route_run", idPrefix: "narrow", levelId: supply.levelId, domain: "duct", size: { shape: "rect", width: 609.6, height: 305 }, system: { id: sa.id, kind: sa.systemKind }, from: { kind: "run_end", elementId: supply.id, port: "end" }, points: [{ x: supply.end.x - 6 * FT, y: supply.end.y }], capEnd: true });
  log.ok({ type: "route_run", idPrefix: "on", levelId: ret.levelId, domain: "duct", size: ret.size, system: { id: ra.id, kind: ra.systemKind }, from: { kind: "run_end", elementId: ret.id, port: "end" }, points: [{ x: ret.end.x + 6 * FT, y: ret.end.y }] });
  const tapX = ret.start.x + 8 * FT;
  log.ok({ type: "route_run", idPrefix: "branch", levelId: ret.levelId, domain: "duct", size: { shape: "round", diameter: 254 }, system: { id: ra.id, kind: ra.systemKind }, from: { kind: "run_branch", segmentId: ret.id }, points: [{ x: tapX, y: ret.start.y }, { x: tapX, y: ret.start.y + 8 * FT }] });
  // Up out of the top of the next piece, 150 mm off its centre line.
  const topX = ret.end.x + 3 * FT;
  const round8 = { shape: "round", diameter: 203.2 } as const;
  const system = { id: ra.id, kind: ra.systemKind };
  const top = ret.end.z + (ret.size.shape === "rect" ? ret.size.height / 2 : 0);
  // A drop from above that ends over the point, then on down onto the trunk's top.
  log.ok({ type: "route_run", idPrefix: "drop", levelId: ret.levelId, domain: "duct", size: round8, elevationMm: top + 4 * FT, system, points: [{ x: topX, y: ret.end.y + 6 * FT }, { x: topX, y: ret.end.y + 150, elevationMm: top + 3 * FT }] });
  log.ok({ type: "route_run", idPrefix: "up", levelId: ret.levelId, domain: "duct", size: round8, elevationMm: top, system, points: [{ x: topX, y: ret.end.y + 150 }], from: { kind: "run_end", elementId: "drop-s2", port: "end" }, to: { kind: "run_branch", segmentId: "on-s1", face: "top", t: 150 } });
  const model = log.head;
  const fittings = ofKind(Object.values(model.elements), "run_fitting");
  const transition = fittings.find((f) => f.fittingType === "transition");
  const cap = fittings.find((f) => f.fittingType === "cap");
  const tap = fittings.find((f) => f.host?.segmentId === ret.id);
  const topTap = fittings.find((f) => f.host?.segmentId === "on-s1");
  if (!transition || !cap || !tap || !topTap) throw new Error(`fixture: ${fittings.map((f) => f.fittingType).join(", ")}`);
  const trunk = model.elements[ret.id];
  if (trunk?.kind !== "run_segment") throw new Error("fixture: trunk");
  return { model, fittings, transition, cap, tap, topTap, trunk };
}

/** A unit whose opening is smaller than the duct routed from it, so a transition sits right on the opening: a fitting joined to a part. */
const unitWithTransition = defineScript({
  kind: "route",
  reads: { levels: true },
  parameters: {},
  run(ctx) {
    const level = building.level(ctx, { name: "Level 1", elevation: units.ft(0) });
    const fan = parts.part("Fan box", { type: "Small", category: "mechanical_equipment" });
    fan.box({ length: units.in(48), width: units.in(48), height: units.in(36) });
    fan.connector("bottom", { id: "supply", label: "Supply", domain: "duct", systemKind: "supply_air", shape: "rect", width: units.mm(500), height: units.mm(300), offset: [units.in(0), units.in(0)] });
    ctx.edit({ type: "save_part_types", label: "Fan box", types: [{ typeId: "test.fan", definition: fan.build() }] });
    const unit = equipment.place(ctx, { level, type: "test.fan", at: { x: units.ft(20), y: units.ft(10) }, height: units.ft(14), mark: "F-1" });
    routes.along(ctx, { level, domain: "duct", size: routes.rect(units.mm(700), units.mm(300)), system: { id: "sa-1", kind: "supply_air", name: "Supply air" }, height: units.ft(10), from: unit.connector("supply"), points: [{ x: units.ft(10), y: units.ft(10) }] });
  },
});

const NO_PLACE = "it branches off the side of a run, and the file doesn't say where on that run";

describe("importIfc: run fittings and the joins through them (#59, #66)", () => {
  it("keeps the fall of every leg leaving a turned gravity outlet", async () => {
    const { plan, segments, twin } = roundTrip((await build(connectorSquareRoute)).head);
    expect(segments).toHaveLength(3);
    expect(landImport(empty(), plan.records).dropped).toEqual([]);
    for (const leg of segments) {
      const length = Math.hypot(leg.end.x - leg.start.x, leg.end.y - leg.start.y);
      expect(leg.start.z - leg.end.z).toBeCloseTo(length / 48, 3);
      expect(twin(leg.id)).toMatchObject({ kind: "run_segment", start: leg.start, end: leg.end });
    }
  });

  it("lands the kitchen's modeled drainage slopes only for individually reviewed groups", async () => {
    const model = (await build(commercialKitchen)).head;
    const { ifc, globalIds, plan: unreviewed, segments } = roundTrip(model);
    const groups = ["san-1", "gw-1"];
    const reviewedPipeSlopeGroups = groups.map((id) => {
      const guid = globalIds[id];
      if (!guid) throw new Error(`Fixture did not export ${id}`);
      return guid;
    });
    expect(landImport(empty(), unreviewed.records).dropped).toHaveLength(2);
    expect(unreviewed.report.notes).toContain("Reviewed slope criteria not supplied for 2 file system(s). Destination slope rules still apply.");
    expect(unreviewed.report.pipeSlopeReview).toEqual({ total: 2, groups: expect.arrayContaining(reviewedPipeSlopeGroups.map((sourceGroupId) =>
      expect.objectContaining({ sourceGroupId, status: "not_reviewed", bands: [
        { maxNominalIn: 2.5, inPerFt: 0.25 }, { maxNominalIn: 12, inPerFt: 0.125 },
      ] }),
    )) });
    const one = importIfc(ifc, { model: empty(), ...PLAN, ...READ, reviewedPipeSlopeGroups: reviewedPipeSlopeGroups.slice(0, 1) });
    expect(landImport(empty(), one.records).dropped).toHaveLength(1);
    expect(Object.fromEntries(one.report.pipeSlopeReview?.groups.map((row) => [row.sourceGroupId, row.status]) ?? [])).toEqual({
      [reviewedPipeSlopeGroups[0]!]: "planned",
      [reviewedPipeSlopeGroups[1]!]: "not_reviewed",
    });
    const invalid = ifc.replace('"inPerFt":0.125', '"inPerFt":-0.125');
    expect(invalid).not.toBe(ifc);
    const malformed = importIfc(invalid, { model: empty(), ...PLAN, ...READ, reviewedPipeSlopeGroups });
    expect(landImport(empty(), malformed.records).dropped).toHaveLength(1);
    expect(malformed.report.pipeSlopeReview?.total).toBe(1);
    const source = readIfcSource(ifc, READ);
    const noRuns = planIfcImport({ ...source, products: [] }, { model: empty(), ...PLAN, reviewedPipeSlopeGroups });
    expect(noRuns.report.pipeSlopeReview?.groups.map((row) => row.status)).toEqual(["not_planned", "not_planned"]);
    const plan = importIfc(ifc, { model: empty(), ...PLAN, ...READ, reviewedPipeSlopeGroups });
    const { twin } = twins(model, globalIds, plan);
    const landed = landImport(empty(), plan.records);
    const missingRuns = segments.flatMap((original) => {
      const imported = twin(original.id);
      return imported && landed.model.elements[imported.id]?.kind === "run_segment" ? [] : [original.id];
    });
    expect({ missingRuns, dropped: landed.dropped }).toEqual({ missingRuns: [], dropped: [] });
    for (const id of groups) {
      const original = model.elements[id];
      const imported = ofKind(Object.values(landed.model.elements), "mep_system").find((system) => system.provenance?.ifcGlobalId === globalIds[id]);
      if (original?.kind !== "mep_system" || imported?.kind !== "mep_system") throw new Error(`Missing system ${id}`);
      expect(imported.design?.pipe?.slopes).toEqual(original.design?.pipe?.slopes);
    }
  });

  it("brings rooftop-unit's elbows back as fittings, and all six of the file's joins back on both records", async () => {
    const model = (await build(rooftopUnit)).head;
    const { ifc, plan, twin, twinRef, fittings, segments } = roundTrip(model);
    expect(fittings).toHaveLength(2);
    expect(segments).toHaveLength(4);
    expect(ifc.match(/IFCRELCONNECTSPORTS\(/g)).toHaveLength(6);

    // Both elbows convert; nothing about them stays behind.
    expect(fittingLine(plan)).toEqual({ classId: "mep.run_fitting", label: "Fittings", converted: 2, linked: [] });
    expect(plan.report.summary).toMatch(/2 fittings/);

    for (const f of fittings) {
      const back = twin(f.id);
      if (back?.kind !== "run_fitting") throw new Error(`${f.id} did not come back as a fitting`);
      expect(back.fittingType).toBe("elbow");
      expect(back.label).toBe(f.label);
      expect(back.angleDeg).toBe(90);
      expect(back.domain).toBe("duct");
      expect(back.position).toEqual(f.position);
      expect(back.provenance).toEqual({ ifcGlobalId: expect.any(String), ifcReferenceId: "ref", source: "rt" });
      // In the system its duct is in, on the level it sits on.
      const joined = twin(f.ports[0]?.link?.elementId ?? "");
      expect(joined?.kind === "run_segment" ? joined.systemId : "?").toBe(back.systemId);
      const system = plan.records.find((r) => r.id === back.systemId);
      const was = model.elements[f.systemId];
      expect(system?.kind === "mep_system" ? [system.name, system.systemKind] : null).toEqual(was?.kind === "mep_system" ? [was.name, was.systemKind] : undefined);
      expect(plan.records.find((r) => r.id === back.levelId)?.kind).toBe("level");
      // Each opening: where it is, which way it faces, its size, and the piece it joins.
      expect(back.ports.map((p) => p.id)).toEqual(f.ports.map((p) => p.id));
      for (const port of f.ports) {
        const p = back.ports.find((x) => x.id === port.id);
        expect(p?.position).toEqual(port.position);
        expect(near(p?.direction ?? { x: NaN, y: NaN, z: NaN }, port.direction)).toBeLessThan(1e-9);
        expect(p?.size).toEqual(port.size);
        expect(p?.link).toEqual(twinRef(port.link));
        expect(p?.link).toBeDefined();
      }
    }

    // Every end of every duct is joined to what it was: four ends on the elbows, two on the rooftop unit's supply and return openings.
    let ends = 0;
    for (const s of segments) {
      const back = twin(s.id);
      if (back?.kind !== "run_segment") throw new Error(`${s.id} did not come back as a run segment`);
      for (const end of ["start", "end"] as const) {
        expect(back.links[end]).toEqual(twinRef(s.links[end]));
        if (back.links[end]) ends += 1;
      }
    }
    expect(ends).toBe(6);
    // The rooftop unit names the two ducts back, by its own connectors.
    const [unit] = ofKind(Object.values(model.elements), "part");
    const unitBack = twin(unit?.id ?? "");
    if (!unit?.links || unitBack?.kind !== "part") throw new Error("the rooftop unit did not come back");
    expect(Object.keys(unit.links).sort()).toEqual(["return", "supply"]);
    expect(unitBack.links).toEqual({ supply: twinRef(unit.links.supply), return: twinRef(unit.links.return) });
    // Six joins, each on both records: twelve link ends, every one answered. Nothing is left to report.
    expect(expectLinksMutual(plan.records)).toBe(12);
    expect(plan.report.notes).toEqual([]);
  });

  it("lands in a model whose checks find the runs joined, whole at every revision, at the usual chunk size and at 3", async () => {
    const model = (await build(rooftopUnit)).head;
    const { plan } = roundTrip(model);
    const landed = landImport(empty(), plan.records);
    expect(landed.dropped).toEqual([]);
    expect(ofKind(Object.values(landed.model.elements), "run_fitting")).toHaveLength(2);
    expect(expectLinksMutual(Object.values(landed.model.elements))).toBe(12);
    expect(runIssues(landed.model)).toEqual([]);
    expectChunksWhole(plan.records);

    // A join is two records; cut every 3 records, the plan would split pairs, so joined pieces land together (each duct run, from the unit's opening through its elbow, is one chunk of four).
    const chunks = expectChunksWhole(plan.records, 3);
    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks.filter((c) => c.length > 3).map((c) => c.map((r) => r.kind).sort())).toEqual([["part", "run_fitting", "run_segment", "run_segment", "run_fitting", "run_segment", "run_segment"].sort()]);
    const small = landImport(empty(), plan.records, { size: 3 });
    expect(small.dropped).toEqual([]);
    expect(small.revisions).toBe(chunks.length);
    expect(expectLinksMutual(Object.values(small.model.elements))).toBe(12);
    expect(runIssues(small.model)).toEqual([]);
  });

  it("brings back a transition, an end cap, a straight join and two taps, each tap on its trunk where it was", async () => {
    const { model, fittings, transition, cap, tap, topTap, trunk } = await withBranches();
    const { ifc, plan, twin, twinRef } = roundTrip(model);
    // What the writer says of a branch fitting: a `Branch` port on the trunk at the branch point, joined to a `Trunk` port on the fitting.
    expect(ifc.match(/IFCDISTRIBUTIONPORT\([^;]*'Branch'/g)).toHaveLength(2);
    expect(ifc.match(/IFCDISTRIBUTIONPORT\([^;]*'Trunk'/g)).toHaveLength(2);

    expect(fittingLine(plan)).toEqual({ classId: "mep.run_fitting", label: "Fittings", converted: fittings.length, linked: [] });
    expect(fittings).toHaveLength(7);
    for (const f of [transition, cap]) {
      const back = twin(f.id);
      if (back?.kind !== "run_fitting") throw new Error(`${f.fittingType} did not come back as a fitting`);
      expect(back.fittingType).toBe(f.fittingType);
      expect(back.label).toBe(f.label);
      expect(back.position).toEqual(f.position);
      expect(back.ports).toHaveLength(f.ports.length);
      for (const port of f.ports) {
        const p = back.ports.find((x) => x.id === port.id);
        expect(near(p?.direction ?? { x: NaN, y: NaN, z: NaN }, port.direction)).toBeLessThan(1e-9);
        expect(p?.size).toEqual(port.size);
        expect(p?.link).toEqual(twinRef(port.link));
        expect(p?.link).toBeDefined();
      }
    }
    // The two trunk pieces joined end to end are joined again, each to the other.
    const back = twin(trunk.id);
    const on = twin("on-s1");
    if (back?.kind !== "run_segment" || on?.kind !== "run_segment") throw new Error("the return trunk did not come back");
    expect(trunk.links.end).toEqual({ elementId: "on-s1", port: "start" });
    expect(back.links.end).toEqual({ elementId: on.id, port: "start" });
    expect(on.links.start).toEqual({ elementId: back.id, port: "end" });

    // Each tap: on the same trunk, as far along it, leaving the same way, with its one opening on the branch.
    expect(tap.host).toEqual({ segmentId: trunk.id, s: expect.any(Number), side: expect.any(Number) });
    expect(topTap.host).toEqual({ segmentId: "on-s1", s: expect.any(Number), side: 1, face: "top", t: 150 });
    for (const f of [tap, topTap]) {
      const got = twin(f.id);
      const host = twin(f.host?.segmentId ?? "");
      const was = model.elements[f.host?.segmentId ?? ""];
      if (got?.kind !== "run_fitting" || host?.kind !== "run_segment" || was?.kind !== "run_segment") throw new Error("a tap or its trunk did not come back");
      expect(got.fittingType).toBe(f.fittingType);
      expect(got.label).toBe(f.label);
      expect(got.host).toEqual({ ...f.host, segmentId: host.id });
      expect(got.position).toEqual(f.position);
      expect(got.levelId).toBe(host.levelId);
      expect(got.systemId).toBe(host.systemId);
      // The trunk lists its branches again; the fitting's own port on the trunk in the file is not an opening of the fitting.
      expect(host.branches).toEqual(was.branches.map((id) => twin(id)?.id));
      expect(got.ports).toHaveLength(1);
      const [port] = f.ports;
      const [gotPort] = got.ports;
      if (!port || !gotPort) throw new Error("fixture: the tap's branch");
      expect(gotPort.id).toBe(port.id);
      expect(gotPort.position).toEqual(port.position);
      expect(near(gotPort.direction, port.direction)).toBeLessThan(1e-9);
      expect(gotPort.size).toEqual(port.size);
      expect(gotPort.link).toEqual(twinRef(port.link));
      const branch = twin(port.link?.elementId ?? "");
      expect(branch?.kind === "run_segment" ? branch.links[port.link?.port === "end" ? "end" : "start"] : null).toEqual({ elementId: got.id, port: gotPort.id });
    }
    // Every join in the file is made: nothing to report.
    expect(plan.report.notes).toEqual([]);
    expectLinksMutual(plan.records);
    for (const size of [undefined, 3]) {
      expectChunksWhole(plan.records, size);
      const landed = landImport(empty(), plan.records, size ? { size } : {});
      expect(landed.dropped).toEqual([]);
      expect(runIssues(landed.model)).toEqual([]);
      expect(Object.keys(landed.model.elements)).toHaveLength(plan.records.length);
    }
  });

  describe("a branch fitting in a file that says less", () => {
    /** The model's export as the reader sees it, its connection points changed before planning. */
    async function planWithPorts(change: (port: ImportPort, product: ImportProduct) => ImportPort | null) {
      const made = await withBranches();
      const out = exportIfc({ model: made.model, project: PROJECT, timeStamp: TIME_STAMP });
      const read = readIfcSource(out.text, READ);
      const source: ImportSource = { ...read, products: read.products.map((p) => ({ ...p, ports: p.ports.flatMap((port) => change(port, p) ?? []) })) };
      const plan = planIfcImport(source, { model: empty(), ...PLAN });
      return { ...made, plan, ...twins(made.model, out.report.globalIds, plan) };
    }

    it("stays linked with the reason when the file has no point on the trunk (an older export, or another tool's)", async () => {
      const { plan, twin, tap, topTap, trunk } = await planWithPorts((port) => (port.name === "Branch" || port.name === "Trunk" ? null : { ...port, connectedTo: port.connectedTo }));
      expect(fittingLine(plan)).toEqual({ classId: "mep.run_fitting", label: "Fittings", converted: 5, linked: [{ reason: NO_PLACE, count: 2 }] });
      // Each branch's own duct came in; its end on the tap is open, the trunk lists no branch, and the report says the joins were left out.
      for (const f of [tap, topTap]) {
        expect(twin(f.id)).toBeUndefined();
        const branch = twin(f.ports[0]?.link?.elementId ?? "");
        expect(branch?.kind === "run_segment" ? branch.links[f.ports[0]?.link?.port === "end" ? "end" : "start"] : "?").toBeUndefined();
      }
      const back = twin(trunk.id);
      expect(back?.kind === "run_segment" ? back.branches : null).toEqual([]);
      expect(joinNotes(plan)).toEqual(["2 joins in the file weren't made (one side stayed on the linked model); the end that came in is open there"]);
      expectLinksMutual(plan.records);
      for (const size of [undefined, 3]) {
        expectChunksWhole(plan.records, size);
        const landed = landImport(empty(), plan.records, size ? { size } : {});
        expect(landed.dropped).toEqual([]);
        expect(runIssues(landed.model)).toEqual([]);
      }
    });

    it("comes back the same when no connection point says which way it faces: the branch's own first piece says which way out", async () => {
      const { model, plan, twin, tap, topTap } = await planWithPorts((port) => ({ ...port, direction: null }));
      expect(fittingLine(plan)).toEqual({ classId: "mep.run_fitting", label: "Fittings", converted: 7, linked: [] });
      for (const f of [tap, topTap]) {
        const got = twin(f.id);
        const host = twin(f.host?.segmentId ?? "");
        expect(got?.kind === "run_fitting" ? got.host : null).toEqual({ ...f.host, segmentId: host?.id });
        expect(got?.kind === "run_fitting" ? got.position : null).toEqual(f.position);
      }
      expect(joinNotes(plan)).toEqual([]);
      expect(landImport(empty(), plan.records).dropped).toEqual([]);
      expect(model.elements[tap.id]).toBe(tap);
    });
  });

  it("joins a fitting to a part: a transition right on a unit's opening comes back linked to the unit's connector, and the unit to it", async () => {
    const model = (await build(unitWithTransition)).head;
    const { plan, twin, twinRef, fittings } = roundTrip(model);
    const [unit] = ofKind(Object.values(model.elements), "part");
    const transition = fittings.find((f) => f.ports.some((p) => p.link?.elementId === unit?.id));
    if (!unit?.links?.supply || !transition) throw new Error(`fixture: a transition on the unit (${fittings.map((f) => f.fittingType).join(", ")})`);
    expect(transition.fittingType).toBe("transition");
    expect(unit.links.supply.elementId).toBe(transition.id);

    expect(fittingLine(plan)).toEqual({ classId: "mep.run_fitting", label: "Fittings", converted: fittings.length, linked: [] });
    const back = twin(transition.id);
    const unitBack = twin(unit.id);
    if (back?.kind !== "run_fitting" || unitBack?.kind !== "part") throw new Error("the transition or the unit did not come back");
    expect(back.position).toEqual(transition.position);
    for (const port of transition.ports) {
      const p = back.ports.find((x) => x.id === port.id);
      expect(p?.position).toEqual(port.position);
      expect(near(p?.direction ?? { x: NaN, y: NaN, z: NaN }, port.direction)).toBeLessThan(1e-9);
      expect(p?.size).toEqual(port.size);
      expect(p?.link).toEqual(twinRef(port.link));
    }
    expect(unitBack.links).toEqual({ supply: twinRef(unit.links.supply) });
    expect(plan.report.notes).toEqual([]);
    expectLinksMutual(plan.records);
    for (const size of [undefined, 3]) {
      expectChunksWhole(plan.records, size);
      const landed = landImport(empty(), plan.records, size ? { size } : {});
      expect(landed.dropped).toEqual([]);
      expect(runIssues(landed.model)).toEqual([]);
    }
  });

  it("preserves the side of a single imported tap whose only opening is named branch_2", async () => {
    const { model, tap } = await withBranches();
    const { text, report } = exportIfc({ model, project: PROJECT, timeStamp: TIME_STAMP });
    const read = readIfcSource(text, READ);
    const products = read.products.map((p) => p.sourceId !== report.globalIds[tap.id] ? p : {
      ...p, ports: p.ports.map((port) => port.name === "branch" ? { ...port, name: "branch_2" } : port),
    });
    const plan = planIfcImport({ ...read, products }, { model: empty(), ...PLAN });
    const got = twins(model, report.globalIds, plan).twin(tap.id);
    if (got?.kind !== "run_fitting") throw new Error("missing imported tap");
    expect(got.ports.map((p) => p.id)).toEqual(["branch_2"]);
    expect(isDoubleBranch(got)).toBe(false);
    const landed = landImport(empty(), plan.records);
    expect(landed.dropped).toEqual([]);
    const saved = landed.model.elements[got.id];
    if (saved?.kind !== "run_fitting") throw new Error("missing saved tap");
    expect(saved.ports[0]?.direction).toEqual(tap.ports[0]?.direction);
    expect(saved.ports[0]?.position).toEqual(tap.ports[0]?.position);
    expectLinksMutual(Object.values(landed.model.elements));
    expect(runIssues(landed.model)).toEqual([]);
  });

  it("leaves a fitting linked when two opposed pipes share a single source opening", async () => {
    const model = (await build(dwvFittingRules, { slide_hosted: true })).head;
    const tee = ofKind(Object.values(model.elements), "run_fitting").find((f) => f.family === "dwv.double_sanitary_tee");
    if (!tee) throw new Error("missing double sanitary tee");
    const { text, report } = exportIfc({ model, project: PROJECT, timeStamp: TIME_STAMP });
    const read = readIfcSource(text, READ);
    const product = read.products.find((p) => p.sourceId === report.globalIds[tee.id]);
    const a = product?.ports.find((p) => p.name === "branch");
    const b = product?.ports.find((p) => p.name === "branch_2");
    if (!a || !b || a.connectedTo.length !== 1 || b.connectedTo.length !== 1) throw new Error("missing branch connections");
    const control = planIfcImport(read, { model: empty(), ...PLAN });
    expect(twins(model, report.globalIds, control).twin(tee.id)).toMatchObject({ family: tee.family });

    // Keep both pipes and all positions. Move the second join onto the first opening at both ends.
    const products = read.products.map((p) => ({
      ...p,
      ports: p.ports.filter((port) => port.id !== b.id).map((port) => ({
        ...port,
        connectedTo: port.id === a.id ? [...a.connectedTo, ...b.connectedTo] : port.connectedTo.map((id) => id === b.id ? a.id : id),
      })),
    }));
    const plan = planIfcImport({ ...read, products }, { model: empty(), ...PLAN });
    const { twin } = twins(model, report.globalIds, plan);
    expect(twin(tee.id)).toBeUndefined();
    expect(JSON.stringify(fittingLine(plan))).toContain("one of its openings joins more than one thing");
    for (const port of tee.ports) {
      const link = port.link;
      const leg = link && twin(link.elementId);
      if (!link || leg?.kind !== "run_segment") throw new Error("missing branch pipe");
      expect(leg.links[link.port === "start" ? "start" : "end"]).toBeUndefined();
    }
    expectLinksMutual(plan.records);
  });

  it("keeps the fitting linked when only the second arm exceeds the riser size", async () => {
    const model = (await build(dwvFittingRules, { slide_hosted: true })).head;
    const tee = ofKind(Object.values(model.elements), "run_fitting").find((f) => f.family === "dwv.double_sanitary_tee");
    const arm = tee?.ports.find((p) => p.id === "branch_2")?.link;
    if (!tee || !arm) throw new Error("missing second arm");
    const { text, report } = exportIfc({ model, project: PROJECT, timeStamp: TIME_STAMP });
    const read = readIfcSource(text, READ);
    const control = planIfcImport(read, { model: empty(), ...PLAN });
    expect(twins(model, report.globalIds, control).twin(tee.id)).toMatchObject({ family: tee.family });

    // The riser is 2 inches. Preserve both headings and joins, but specify a 3 inch second arm.
    const products = read.products.map((p) => p.sourceId === report.globalIds[arm.elementId]
      ? { ...p, runSizing: { ...p.runSizing, nominalMm: 3 * 25.4 } }
      : p);
    const plan = planIfcImport({ ...read, products }, { model: empty(), ...PLAN });
    const { twin } = twins(model, report.globalIds, plan);
    expect(twin(arm.elementId)).toMatchObject({ kind: "run_segment", size: { nominalMm: 3 * 25.4 } });
    expect(twin(tee.id)).toBeUndefined();
    expect(JSON.stringify(fittingLine(plan))).toContain("second branch is larger");
    for (const { link } of tee.ports) {
      const leg = link && twin(link.elementId);
      if (!link || leg?.kind !== "run_segment") throw new Error("missing branch pipe");
      expect(leg.links[link.port === "start" ? "start" : "end"]).toBeUndefined();
    }
    expectLinksMutual(plan.records);
  });

  it("leaves perpendicular coincident pipe branches linked instead of inventing an opposite outlet", async () => {
    const model = (await build(dwvFittingRules, { slide_hosted: true })).head;
    const fitting = ofKind(Object.values(model.elements), "run_fitting").find((f) => f.family === "dwv.double_sanitary_tee");
    const ref = fitting?.ports.find((p) => p.id === "branch_2")?.link;
    const leg = ref && model.elements[ref.elementId];
    if (!fitting || !ref || leg?.kind !== "run_segment") throw new Error("missing second branch");
    // Both pipes still start on the riser. The second leaves north instead of west.
    const [a, b] = ref.port === "start" ? [leg.start, leg.end] : [leg.end, leg.start];
    const far = { x: a.x, y: a.y + Math.hypot(b.x - a.x, b.y - a.y), z: b.z };
    const changed = { ...leg, ...(ref.port === "start" ? { end: far } : { start: far }) };
    const { plan, twin } = roundTrip({ ...model, elements: { ...model.elements, [leg.id]: changed } });
    expect(twin(leg.id)?.kind).toBe("run_segment");
    expect(twin(fitting.id)).toBeUndefined();
    expect(JSON.stringify(fittingLine(plan))).toContain("opposite");
    expectLinksMutual(plan.records);
  });

  it("leaves a vent unjoined when the file connects it to the bottom of the stack", async () => {
    const model = (await build(dwvFittingRules, { slide_hosted: true })).head;
    const stack = model.elements["demo-dwv-riser-s1"];
    const vent = model.elements["demo-dwv-vtr-s1"];
    if (stack?.kind !== "run_segment" || vent?.kind !== "run_segment") throw new Error("missing stack or vent");
    // Same size, collinear and explicitly linked, but on the wrong end of the drain.
    const { plan, twin } = roundTrip({ ...model, elements: {
      ...model.elements,
      [stack.id]: { ...stack, links: { start: { elementId: vent.id, port: "end" } } },
      [vent.id]: { ...vent, start: { ...stack.start, z: stack.start.z - FT }, end: stack.start, links: { end: { elementId: stack.id, port: "start" } } },
    } });
    for (const id of [stack.id, vent.id]) {
      const run = twin(id);
      if (run?.kind !== "run_segment") throw new Error("missing imported pipe");
      expect(run.links).toEqual({});
    }
    expect(joinNotes(plan).join(" ")).toContain("the file puts them in different systems");
    expectLinksMutual(plan.records);
  });

  it("keeps the 45° lateral and the square branch distinct on the same resized, pitched drain", async () => {
    const model = (await build(dwvFittingRules, { slide_hosted: true })).head;
    const { plan, fittings, twin, twinRef } = roundTrip(model);
    const branches = fittings.filter((f) => f.host);
    expect(model.elements["demo-dwv-riser-s1"]).toMatchObject({ links: { end: { elementId: "demo-dwv-vtr-s1", port: "start" } } });
    expect(model.elements["demo-dwv-vtr-s1"]).toMatchObject({ links: { start: { elementId: "demo-dwv-riser-s1", port: "end" } } });
    const stack = twin("demo-dwv-riser-s1");
    const vent = twin("demo-dwv-vtr-s1");
    if (stack?.kind !== "run_segment" || vent?.kind !== "run_segment") throw new Error("missing imported stack or vent");
    expect(stack.links.end).toEqual({ elementId: vent.id, port: "start" });
    expect(vent.links.start).toEqual({ elementId: stack.id, port: "end" });
    // The example's back-to-back lavatories add a double sanitary tee on their riser (#1176): both openings come back.
    expect(branches.map((f) => f.family).sort()).toEqual(["dwv.combo_wye_eighth", "dwv.double_sanitary_tee", "dwv.wye"]);
    for (const f of branches) {
      const got = twin(f.id);
      if (!f.host || got?.kind !== "run_fitting") throw new Error(`${f.label} did not come back as a hosted fitting`);
      expect(got.family).toBe(f.family);
      expect(got.params).toEqual(f.params);
      expect(got.angleDeg).toBe(f.angleDeg);
      expect(got.host).toEqual({ ...f.host, segmentId: twin(f.host.segmentId)?.id });
      expect(got.position).toEqual(f.position);
      expect(got.ports).toEqual(f.ports.map((p) => ({ ...p, link: twinRef(p.link) })));
    }
    expectLinksMutual(plan.records);
    const landed = landImport(empty(), plan.records);
    expect(landed.dropped).toEqual([]);
    expect(runIssues(landed.model)).toEqual([]);
  });

  it("checks the named pipe branch against the port angle at either edge of the one-degree fitting tolerance", async () => {
    const model = (await build(dwvFittingRules, { slide_hosted: true })).head;
    const { text, report } = exportIfc({ model, project: PROJECT, timeStamp: TIME_STAMP });
    const read = readIfcSource(text, READ);
    // The 45° lateral and the square branch on the sloped drain (the example's riser carries a double sanitary tee as well).
    const branches = ofKind(Object.values(model.elements), "run_fitting").filter((fit) => fit.host?.segmentId === "demo-dwv-trunk-s1");
    expect(branches).toHaveLength(2);
    for (const f of branches) {
      const trunkPort = read.products.find((p) => p.sourceId === report.globalIds[f.id])?.ports.find((p) => p.name === "Trunk");
      if (!trunkPort || !f.host) throw new Error("fixture: missing trunk connection");
      const square = f.angleDeg === undefined;
      const nominal = square ? 90 : 45;
      for (const angle of square ? [89, 88.96] : [43.5, 43.96, 44, 45.75, 46, 46.04, 46.5]) {
        const radians = (angle * Math.PI) / 180;
        const direction = { x: -Math.cos(radians), y: f.host.side * Math.sin(radians), z: 0 };
        const products = read.products.map((p) => ({ ...p, ports: p.ports.map((port) => port.connectedTo.includes(trunkPort.id) ? { ...port, direction } : port) }));
        const plan = planIfcImport({ ...read, products }, { model: empty(), ...PLAN });
        const got = twins(model, report.globalIds, plan).twin(f.id);
        if (got?.kind !== "run_fitting") throw new Error(`missing branch at ${angle}°`);
        expect(got.angleDeg).toBe(angle === 89 ? undefined : angle);
        expect(got.family).toBe(Math.abs(angle - nominal) <= 1 ? f.family : undefined);
      }
    }
  });

  describe("plumbing-riser: a drain with a wye for each fixture arm", () => {
    it("pipes, bends and wyes come back from the actual IFC file, each wye on its trunk", async () => {
      const model = (await build(plumbingRiser)).head;
      const { plan, twin, twinRef, fittings, segments } = roundTrip(model);
      // The drain (22 pipes, 18 fittings) and, since #271, the vent piping every fixture has (21 pipes, 18 fittings).
      expect([segments.length, fittings.length]).toEqual([43, 36]);
      expect(plan.report.classes.map((c) => [c.classId, c.converted, c.linked])).toEqual([["mep.pipe", 43, []], ["mep.run_fitting", 36, []], ["mep.plumbing_fixture", 8, []]]);
      // Every join in the file is made, the fixtures' too: nothing to report.
      expect(plan.report.notes).toEqual([]);

      const wyes = fittings.filter((f) => f.host !== undefined && f.systemId === "san-1");
      expect(wyes).toHaveLength(8);
      expect(new Set(wyes.map((f) => f.fittingType))).toEqual(new Set(["wye"]));
      for (const f of fittings) {
        const got = twin(f.id);
        if (got?.kind !== "run_fitting") throw new Error(`${f.label} did not come back as a fitting`);
        expect(got.fittingType).toBe(f.fittingType);
        expect(got.label).toBe(f.label);
        // A quarter bend on a pitched drain turns a little under 90 degrees; it is still the 90 it was made as.
        expect(got.angleDeg).toBe(f.angleDeg);
        // Heights are kept to a tenth of a millimetre on the way in.
        expect(near(got.position, f.position)).toBeLessThan(0.1);
        expect(got.host).toEqual(f.host ? { ...f.host, segmentId: twin(f.host.segmentId)?.id } : undefined);
        expect(got.ports.map((p) => [p.id, p.link])).toEqual(f.ports.map((p) => [p.id, twinRef(p.link)]));
      }
      for (const seg of segments) {
        const got = twin(seg.id);
        if (got?.kind !== "run_segment") throw new Error(`${seg.id} did not come back`);
        if (got.size.shape !== "pipe" || seg.size.shape !== "pipe") throw new Error("Expected pipe sizes");
        expect(got.size).toEqual({ ...seg.size, nominalMm: expect.closeTo(seg.size.nominalMm, 8) });
        for (const end of ["start", "end"] as const) {
          const link = seg.links[end];
          // A fixture's connector takes its id from its name in the file ("Waste" for the model's "w"), so only what it joins is compared; that each side names the other is checked below.
          if (link && model.elements[link.elementId]?.kind === "part") expect(got.links[end]?.elementId).toBe(twin(link.elementId)?.id);
          else expect(got.links[end]).toEqual(twinRef(link));
        }
        expect(got.branches).toEqual(seg.branches.map((id) => twin(id)?.id));
      }
      expectLinksMutual(plan.records);
      for (const size of [undefined, 3]) {
        expectChunksWhole(plan.records, size);
        const landed = landImport(empty(), plan.records, size ? { size } : {});
        expect(landed.dropped).toEqual([]);
        expect(runIssues(landed.model)).toEqual([]);
      }
    });
  });

  it("keeps pipe fittings linked to part connectors and gives their openings the joined pipe material", async () => {
    const model = (await build(waterRecirc)).head;
    const { plan, twin, fittings } = roundTrip(model);
    const onParts = fittings.filter((fitting) =>
      (fitting.fittingType === "elbow" || fitting.fittingType === "transition") &&
      fitting.ports.some((port) => port.link && model.elements[port.link.elementId]?.kind === "part"));
    expect(onParts.length).toBeGreaterThan(0);
    for (const fitting of onParts) {
      const got = twin(fitting.id);
      if (got?.kind !== "run_fitting") throw new Error(`${fitting.id} did not come back`);
      const partEnd = fitting.ports.find((port) => port.link && model.elements[port.link.elementId]?.kind === "part");
      const importedPart = partEnd?.link && twin(partEnd.link.elementId);
      const port = got.ports.find((p) => p.link?.elementId === importedPart?.id);
      expect(importedPart?.kind).toBe("part");
      expect(port?.size).toMatchObject({ shape: "pipe", material: "copper" });
    }
    expectLinksMutual(plan.records);
  });

  it("joins a file from another tool: ports and port joins, no MutinyBIM property sets", () => {
    const t = IfcText.start();
    t.storey("Level 1", 0);
    const duct = (name: string, at: readonly [number, number, number], along: "x" | "y", length: number) =>
      t.product("Level 1", "IFCDUCTSEGMENT", name, at, t.body([t.extrude(t.rect(400, 300), length, t.axis3([0, 0, 0], along === "x" ? [1, 0, 0] : [0, 1, 0], along === "x" ? [0, 1, 0] : [1, 0, 0]))]), ".RIGIDSEGMENT.");
    const a = duct("A", [0, 0, 3000], "x", 3000);
    const b = duct("B", [3000, 0, 3000], "y", 3000);
    const c = duct("C", [3000, 3000, 3000], "y", 3000);
    const bend = t.product("Level 1", "IFCDUCTFITTING", "Bend 1", [3000, 0, 3000], t.body([t.extrude(t.rect(400, 400), 300)]), ".BEND.");
    t.assign(t.system("Supply Air 1", "AIRCONDITIONING"), [a, b, c, bend]);
    let n = 0;
    const port = (owner: number, at: readonly [number, number, number]) => {
      const id = t.add("IFCDISTRIBUTIONPORT", `${t.guid()},$,'Port ${++n}',$,$,#${t.place(null, t.axis3(at))},$,.NOTDEFINED.,.DUCT.,$`);
      t.add("IFCRELNESTS", `${t.guid()},$,$,$,#${owner},(#${id})`);
      return id;
    };
    const join = (x: number, y: number) => t.add("IFCRELCONNECTSPORTS", `${t.guid()},$,$,$,#${x},#${y},$`);
    const corner = [3000, 0, 3000] as const;
    const mid = [3000, 3000, 3000] as const;
    join(port(a, corner), port(bend, corner));
    join(port(bend, corner), port(b, corner));
    // Two straight pieces joined end to end, with no fitting between them.
    join(port(b, mid), port(c, mid));
    const text = t.text();
    expect(text).not.toMatch(/MutinyBIM/);

    const plan = importIfc(text, { model: hostModel(), referenceId: "ref", sourceKey: "other", sourceId: "other", label: "Other tool", disciplines: ["mechanical"] });
    expect(plan.report.classes.map((l) => [l.classId, l.converted, l.linked])).toEqual([["mep.duct", 3, []], ["mep.run_fitting", 1, []]]);
    expect(joinNotes(plan)).toEqual([]);
    const [fitting] = ofKind([...plan.records], "run_fitting");
    const pieces = ofKind([...plan.records], "run_segment");
    const piece = (x: number, y: number) => pieces.find((s) => s.start.x === x && s.start.y === y);
    const [pa, pb, pc] = [piece(0, 0), piece(3000, 0), piece(3000, 3000)];
    if (!fitting || !pa || !pb || !pc) throw new Error("the pieces did not come in");
    expect(fitting).toMatchObject({ fittingType: "elbow", angleDeg: 90, label: "Bend 1", position: { x: 3000, y: 0, z: 3000 }, systemId: pa.systemId });
    // The file's port names aren't ids, so the openings are lettered in the file's order.
    expect(fitting.ports.map((p) => [p.id, p.link])).toEqual([["a", { elementId: pa.id, port: "end" }], ["b", { elementId: pb.id, port: "start" }]]);
    expect(pa.links).toEqual({ end: { elementId: fitting.id, port: "a" } });
    expect(pb.links).toEqual({ start: { elementId: fitting.id, port: "b" }, end: { elementId: pc.id, port: "start" } });
    expect(pc.links).toEqual({ start: { elementId: pb.id, port: "end" } });
    expect(expectLinksMutual(plan.records)).toBe(6);
    for (const size of [undefined, 3]) {
      expectChunksWhole(plan.records, size);
      const landed = landImport(hostModel(), plan.records, size ? { size } : {});
      expect(landed.dropped).toEqual([]);
      expect(runIssues(landed.model)).toEqual([]);
    }
  });

  describe("what can't convert stays linked, in plain words", () => {
    /** rooftop-unit as the reader sees it, with its products changed before planning. */
    async function planWith(change: (p: ImportProduct) => ImportProduct | null): Promise<{ plan: IfcImportPlan; source: ImportSource }> {
      const model = (await build(rooftopUnit)).head;
      const read = readIfcSource(exportIfc({ model, project: PROJECT, timeStamp: TIME_STAMP }).text, READ);
      const source: ImportSource = { ...read, products: read.products.flatMap((p) => change(p) ?? []) };
      return { plan: planIfcImport(source, { model: empty(), ...PLAN }), source };
    }

    it("a fitting on a run that stays linked stays linked too, and the run's other pieces still land with that end open", async () => {
      // The horizontal supply trunk comes in with a shape the run rule can't read.
      const { plan } = await planWith((p) => (p.entity === "IfcDuctSegment" && /Supply/.test(p.name ?? "") && (p.geometry.bounds?.max.x ?? 0) - (p.geometry.bounds?.min.x ?? 0) > 1000 ? { ...p, geometry: { ...p.geometry, extrusions: [], unread: "a mesh" } } : p));
      expect(fittingLine(plan)).toEqual({ classId: "mep.run_fitting", label: "Fittings", converted: 1, linked: [{ reason: "something it joins stays on the linked model", count: 1 }] });
      expect(ofKind([...plan.records], "run_fitting")).toHaveLength(1);
      expect(expectLinksMutual(plan.records)).toBe(8);
      expect(joinNotes(plan)).toContain("1 join in the file wasn't made (one side stayed on the linked model); the end that came in is open there");
      expect(landImport(empty(), plan.records).dropped).toEqual([]);
    });

    it("a fitting the file joins to nothing stays linked", async () => {
      const { plan } = await planWith((p) => (p.entity === "IfcDuctFitting" ? { ...p, ports: p.ports.map((port) => ({ ...port, connectedTo: [] })) } : p));
      expect(fittingLine(plan)?.converted).toBe(0);
      expect(fittingLine(plan)?.linked).toEqual([{ reason: "the file doesn't say what its openings join", count: 2 }]);
      expect(expectLinksMutual(plan.records)).toBe(4);
    });

    it("a fitting written as a transition where its runs turn, or of a kind that isn't read yet, stays linked", async () => {
      const kinds = ["TRANSITION", "USERDEFINED"];
      const { plan } = await planWith((p) => (p.entity === "IfcDuctFitting" ? { ...p, predefinedType: kinds.pop() ?? null } : p));
      expect(fittingLine(plan)?.converted).toBe(0);
      expect((fittingLine(plan)?.linked ?? []).map((l) => l.reason).sort()).toEqual(["it is a kind of fitting that isn't read from the file yet", "it is written as a transition, but the runs it joins turn there"]);
      // Neither left a link on the runs it would have joined: only the two onto the unit's openings are there, each on both records.
      expect(expectLinksMutual(plan.records)).toBe(4);
    });

    it("says so when the file joins two straight pieces where they turn, with no fitting between them", async () => {
      // No elbows in the file; the supply riser and trunk are joined to each other at the corner instead.
      const { plan, source } = await planWith((p) => (p.entity === "IfcDuctFitting" ? null : p));
      expect(fittingLine(plan)).toBeUndefined();
      const [a, b] = source.products.filter((p) => p.entity === "IfcDuctSegment" && /Supply/.test(p.name ?? ""));
      if (!a || !b) throw new Error("fixture: two supply pieces");
      const meet = a.ports.flatMap((pa) => b.ports.flatMap((pb) => (pa.position && pb.position && near(pa.position, pb.position) < 1 ? [[pa, pb] as const] : [])))[0];
      if (!meet) throw new Error("fixture: the pieces meet");
      const rejoined: ImportSource = {
        ...source,
        products: source.products.map((p) => (p === a || p === b ? { ...p, ports: p.ports.map((port) => (port === meet[0] ? { ...port, connectedTo: [meet[1].id] } : port === meet[1] ? { ...port, connectedTo: [meet[0].id] } : port)) } : p)),
      };
      const joined = planIfcImport(rejoined, { model: empty(), ...PLAN });
      expect(ofKind([...joined.records], "run_segment")).toHaveLength(4);
      expect(expectLinksMutual(joined.records)).toBe(4);
      expect(joinNotes(joined)).toContain("1 join in the file wasn't made (the file joins them where they turn, with no fitting between them); the ends there are open, so join them by hand");
    });

    it("disambiguates an AIRCONDITIONING port with a generic name using the product's system group so return-air joins land", async () => {
      const model = (await build(rooftopUnit)).head;
      const source = readIfcSource(exportIfc({ model, project: PROJECT, timeStamp: TIME_STAMP }).text, READ);
      const returnGroup = source.groups.find((g) => /return/i.test(g.name ?? ""));
      if (!returnGroup) throw new Error("fixture: return-air group");
      const modified: ImportSource = {
        ...source,
        products: source.products.map((p) => {
          if (p.entity !== "IfcUnitaryEquipment") return p;
          return {
            ...p,
            groupIds: [returnGroup.sourceId],
            ports: p.ports.map((port) => (/return/i.test(port.name ?? "") ? { ...port, name: "Neck", systemType: "AIRCONDITIONING" } : port)),
          };
        }),
      };
      const plan = planIfcImport(modified, { model: empty(), ...PLAN });
      const partTypes = ofKind([...plan.records], "part_type");
      const neck = partTypes.flatMap((t) => t.definition.connectors).find((c) => c.label === "Neck");
      expect(neck?.systemKind).toBe("return_air");
      expect(joinNotes(plan)).toEqual([]);
      expect(expectLinksMutual(plan.records)).toBe(12);
    });

    it("joins both runs when a part has two distinct IFC ports at the exact same coordinates", () => {
      const t = IfcText.start();
      t.storey("Level 1", 0);
      const unit = t.product("Level 1", "IFCUNITARYEQUIPMENT", "AHU-1", [0, 0, 2500], t.body([t.extrude(t.rect(1000, 1000), 1000)]), ".AIRHANDLER.");
      const duct = (name: string, at: readonly [number, number, number], length: number) =>
        t.product("Level 1", "IFCDUCTSEGMENT", name, at, t.body([t.extrude(t.rect(400, 300), length, t.axis3([0, 0, 0], [1, 0, 0], [0, 1, 0]))]), ".RIGIDSEGMENT.");
      const supplyDuct = duct("Supply 1", [0, 0, 3000], 3000);
      const returnDuct = duct("Return 1", [-3000, 0, 3000], 3000);
      t.assign(t.system("Supply Air 1", "AIRCONDITIONING"), [supplyDuct]);
      t.assign(t.system("Return Air 1", "AIRCONDITIONING"), [returnDuct]);
      const sharedAt = [0, 0, 3000] as const;
      const port = (owner: number, name: string, dir: readonly [number, number, number]) => {
        const id = t.add("IFCDISTRIBUTIONPORT", `${t.guid()},$,'${name}',$,$,#${t.place(null, t.axis3(sharedAt, dir, [0, 1, 0]))},$,.NOTDEFINED.,.DUCT.,.AIRCONDITIONING.`);
        t.add("IFCRELNESTS", `${t.guid()},$,$,$,#${owner},(#${id})`);
        return id;
      };
      const join = (x: number, y: number) => t.add("IFCRELCONNECTSPORTS", `${t.guid()},$,$,$,#${x},#${y},$`);
      join(port(unit, "Supply", [1, 0, 0]), port(supplyDuct, "Start", [-1, 0, 0]));
      join(port(unit, "Return", [-1, 0, 0]), port(returnDuct, "End", [1, 0, 0]));

      const plan = importIfc(t.text(), { model: hostModel(), referenceId: "ref", sourceKey: "colocated", sourceId: "colocated", label: "Other tool", disciplines: ["mechanical"] });
      expect(joinNotes(plan)).toEqual([]);
      expect(expectLinksMutual(plan.records)).toBe(4);
      const [part] = ofKind([...plan.records], "part");
      expect(Object.keys(part?.links ?? {}).sort()).toEqual(["return", "supply"]);
    });
  });
});
