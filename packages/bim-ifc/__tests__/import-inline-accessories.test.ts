/**
 * @jest-environment node
 *
 * An inline item on a pipe (a valve, a cleanout, a regulator, a drip leg) comes back from our own export as an inline
 * item on its pipe (#258, item 9). The export writes it as a fitting of no listed shape, with a port at each face of
 * its laying length joined to a port of the pipe at the same point (item 5); the import left every one of them on the
 * linked model with "it is a kind of fitting that isn't read from the file yet" across the showcase and the two
 * plumbing examples.
 *
 * Now each comes back on the pipe it sat on, as far along it, as the same make (the library family its file name
 * says), with no openings of its own, and the pipe lists it again. What still can't come in stays linked with a reason.
 */
import { DEFAULT_SETTINGS, asRevision, gatedRecordFeatures, landImport, planIfcImport, validateModel, type BimElement, type IfcImportPlan, type ImportSource, type ModelState, type RunFitting } from "@permitzip/bim-kernel";
import { withShowcaseFixture } from "../../bim-first-party/testing/showcase";
import { runScript, sliceModel, type ScriptDefinition } from "@permitzip/bim-script";
import { PROTOCOL_FEATURES } from "@permitzip/bim-sync";
import { exportIfc, importIfc, readIfcSource } from "../src";
import { SHOWCASE_INLINE_ITEMS } from "./showcase-ports-support";
import { Log } from "../../bim-kernel/__tests__/a13a-fixtures";
import waterRecirc from "../../bim-script/examples/domestic-water-recirc-pressure-loss";
import fuelGas from "../../bim-script/examples/fuel-gas-hybrid-pressure";

const FEATURES = [...new Set([...Object.values(PROTOCOL_FEATURES), ...gatedRecordFeatures()])];
const PROJECT = { id: "2c9a7e14-5b3d-4f86-a1e0-7d4c3b2a1f09", name: "Synthetic examples" };
const TIME_STAMP = "2026-12-01T00:00:00";
const READ = { sourceId: "rt", label: "Round trip", disciplines: ["plumbing"] };
const PLAN = { referenceId: "ref", sourceKey: "rt" };
const NOT_READ = "it is a kind of fitting that isn't read from the file yet";

const empty = (): ModelState => ({ modelId: "readback", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS });

async function build(def: ScriptDefinition): Promise<ModelState> {
  const m = new Log({ modelId: "examples", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS });
  const out = await runScript(def, { slice: sliceModel(m.head, def.manifest.reads, [], FEATURES), values: {}, scriptHash: "sha256:import-inline-accessories" });
  if (out.kind !== "edits") throw new Error(`expected edits, got ${out.kind}`);
  for (const batch of out.batches) m.ok(batch);
  return m.head;
}

const inlineItems = (model: ModelState): RunFitting[] => Object.values(model.elements).filter((e): e is RunFitting => e.kind === "run_fitting" && e.fittingType === "accessory" && e.host !== undefined);

/** The model exported and read back, each original element's twin found through its GlobalId. */
function roundTrip(model: ModelState, editSource?: (source: ImportSource) => ImportSource) {
  const out = exportIfc({ model, project: PROJECT, timeStamp: TIME_STAMP });
  const opts = { model: empty(), ...PLAN, ...READ };
  const plan = editSource ? planIfcImport(editSource(readIfcSource(out.text, READ)), opts) : importIfc(out.text, opts);
  const byId = new Map(plan.records.map((r) => [r.id as string, r]));
  const twin = (id: string): BimElement | undefined => byId.get(plan.converted.get(out.report.globalIds[id] ?? "") ?? "");
  return { text: out.text, globalIds: out.report.globalIds, plan, twin };
}

const fittingLine = (plan: IfcImportPlan) => plan.report.classes.find((c) => c.classId === "mep.run_fitting");
const near = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

const SHOWCASE_INLINE_COUNT = SHOWCASE_INLINE_ITEMS.length;
const freshShowcase = withShowcaseFixture();

const MODELS: ReadonlyArray<readonly [string, () => Promise<ModelState> | ModelState, number]> = [
  ["the showcase", () => freshShowcase("inline-accessories"), SHOWCASE_INLINE_COUNT],
  ["domestic-water-recirc-pressure-loss", () => build(waterRecirc), 3],
  ["fuel-gas-hybrid-pressure", () => build(fuelGas), 3],
];

describe("importIfc: inline items on a pipe come back on their pipe (#258, item 9)", () => {
  const landedTotal: number[] = [];
  const changed: string[] = [];

  it.each(MODELS)("%s: every inline item comes back on its pipe, as far along it, as the same make", async (_name, make, count) => {
    const model = await make();
    const items = inlineItems(model);
    expect(items).toHaveLength(count);
    const { plan, twin } = roundTrip(model);
    const reasons = (fittingLine(plan)?.linked ?? []).map((l) => l.reason);
    expect(reasons).not.toContain(NOT_READ);

    for (const item of items) {
      const got = twin(item.id);
      const host = twin(item.host?.segmentId ?? "");
      const was = model.elements[item.host?.segmentId ?? ""];
      if (got?.kind !== "run_fitting" || host?.kind !== "run_segment" || was?.kind !== "run_segment" || !item.host) throw new Error(`${item.id} (${item.label}) or its pipe did not come back`);
      expect({ id: item.id, fittingType: got.fittingType, family: got.family, label: got.label, ports: got.ports.length }).toEqual({ id: item.id, fittingType: "accessory", family: item.family, label: item.label, ports: 0 });
      expect({ id: item.id, onRun: got.host?.segmentId, side: got.host?.side }).toEqual({ id: item.id, onRun: host.id, side: item.host.side });
      // Pipe ends come in to a millionth of a millimetre; the distance along is kept to a thousandth.
      expect(Math.abs((got.host?.s ?? NaN) - item.host.s)).toBeLessThan(0.01);
      expect(near(got.position, item.position)).toBeLessThan(0.1);
      expect({ id: item.id, levelId: got.levelId, systemId: got.systemId, domain: got.domain }).toEqual({ id: item.id, levelId: host.levelId, systemId: host.systemId, domain: host.domain });
      // Its settings are the ones the file carries (`import-fitting-params.test.ts`); every one is counted below.
      expect({ id: item.id, params: Object.keys(got.params ?? {}).sort(), joint: got.params?.joint }).toEqual({ id: item.id, params: Object.keys(item.params ?? {}).sort(), joint: item.params?.joint });
      for (const [key, value] of Object.entries(item.params ?? {})) if (got.params?.[key] !== value) changed.push(`${item.label}: ${key} ${String(value)} -> ${String(got.params?.[key])}`);
      expect(host.branches).toContain(got.id);
      expect(host.branches).toHaveLength(was.branches.length);
    }

    // It lands, every revision whole, and the model's checks find nothing wrong with the items or their pipes.
    const ids = new Set<string>(items.flatMap((item) => [twin(item.id)?.id ?? "", twin(item.host?.segmentId ?? "")?.id ?? ""]).filter((id) => id !== ""));
    for (const size of [undefined, 3]) {
      const landed = landImport(empty(), plan.records, size ? { size } : {});
      expect(landed.dropped.filter((d) => ids.has(d.id as string))).toEqual([]);
      const on = inlineItems(landed.model).filter((f) => ids.has(f.id));
      expect(on).toHaveLength(count);
      expect(validateModel(landed.model).filter((i) => i.elementIds.some((id) => ids.has(id)))).toEqual([]);
    }
    landedTotal.push(items.length);
  });

  it("brings back all inline items across the three models, every setting as it was", () => {
    expect(landedTotal).toEqual(MODELS.map(([, , count]) => count));
    // fuel-gas-hybrid-pressure sets a longer nipple on one drip leg; the file carries it, so it comes back at 101.6 mm.
    expect(changed).toEqual([]);
  });

  describe("what can't come in stays linked, in plain words", () => {
    // Share only the exported text and IDs. Each malformed input gets its own parse and import plan.
    let fixture: { readonly text: string; readonly ids: readonly string[] } | undefined;
    async function planWith(change: (source: ImportSource, inline: ReadonlySet<string>) => ImportSource) {
      if (!fixture) {
        const model = freshShowcase("inline-accessories-less");
        const out = exportIfc({ model, project: PROJECT, timeStamp: TIME_STAMP });
        const ids = inlineItems(model).map((i) => out.report.globalIds[i.id] ?? "");
        fixture = { text: out.text, ids: Object.freeze(ids) };
      }
      const read = readIfcSource(fixture.text, READ);
      return planIfcImport(change(read, new Set(fixture.ids)), { model: empty(), ...PLAN });
    }

    it("when the file names no make, and no make in force is called what the file calls it", async () => {
      const plan = await planWith((s, inline) => ({ ...s, products: s.products.map((p) => (inline.has(p.sourceId) ? { ...p, name: "Mystery item", objectType: "Mystery item", fittingMake: undefined } : p)) }));
      expect(fittingLine(plan)?.linked).toContainEqual({ reason: "it sits inline on a run, but no inline item the add-ons in force make is called Mystery item", count: SHOWCASE_INLINE_COUNT });
    });

    it("when only one of its faces is joined to the run", async () => {
      const plan = await planWith((s, inline) => ({ ...s, products: s.products.map((p) => (inline.has(p.sourceId) ? { ...p, ports: p.ports.slice(0, 1) } : p)) }));
      expect(fittingLine(plan)?.linked).toContainEqual({ reason: "it sits inline on a run, and the file joins only one of its faces to that run", count: SHOWCASE_INLINE_COUNT });
    });

    it("when an extra unconnected third opening is present on the fitting", async () => {
      const plan = await planWith((s, inline) => ({
        ...s,
        products: s.products.map((p) =>
          inline.has(p.sourceId)
            ? { ...p, ports: [...p.ports, { id: `${p.sourceId}:extra`, name: "c", position: null, flow: null, direction: null, size: null, connectedTo: [] }] }
            : p,
        ),
      }));
      expect(fittingLine(plan)?.linked).toContainEqual({ reason: "the file gives it more than two openings, and an inline item has two", count: SHOWCASE_INLINE_COUNT });
    });

    it("when two joins sit on one opening and the other opening is unjoined", async () => {
      const plan = await planWith((s, inline) => ({
        ...s,
        products: s.products.map((p) => {
          if (!inline.has(p.sourceId)) return p;
          const [first, second] = p.ports;
          if (!first || !second) return p;
          return {
            ...p,
            ports: [
              { ...first, connectedTo: [...first.connectedTo, ...second.connectedTo] },
              { ...second, connectedTo: [] },
            ],
          };
        }),
      }));
      expect(fittingLine(plan)?.linked).toContainEqual({ reason: "one of its openings joins more than one thing", count: SHOWCASE_INLINE_COUNT });
    });

    it("when resolved default length overflows the host pipe, leaving only the item linked so the pipe still lands", () => {
      const m = new Log({ modelId: "short-takeout", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS });
      m.ok({ type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
      m.ok({
        type: "route_run",
        idPrefix: "cw",
        levelId: "L1",
        domain: "pipe",
        size: { shape: "pipe", nominalMm: 25.4, material: "copper" },
        elevationMm: 2400,
        system: { id: "sys-cw", kind: "domestic_cold_water", name: "Domestic Cold Water" },
        points: [{ x: 0, y: 0 }, { x: 1000, y: 0 }],
      });
      // Ball valve default laying length on 1 in copper is ~74 mm (half ~37 mm), so takeout_mm: 50 at 30 mm fits on export
      // (faces at 5 and 55 mm) but its defaulted length would overflow the start of the pipe on import.
      m.ok({
        type: "place_run_accessory",
        accessoryId: "val-1",
        segmentId: "cw-s1",
        family: "pipe.valve.ball",
        atMm: 30,
        params: { takeout_mm: 50 },
      });
      expect(validateModel(m.head)).toEqual([]);

      const withLength = roundTrip(m.head);
      expect(withLength.twin("val-1")).toMatchObject({ kind: "run_fitting", params: { takeout_mm: 50 } });
      const valveSourceId = withLength.globalIds["val-1"];
      expect(valveSourceId).toBeDefined();
      const { plan, twin } = roundTrip(m.head, (source) => ({
        ...source,
        products: source.products.map((p) => p.sourceId === valveSourceId ? { ...p, fittingMake: undefined } : p),
      }));
      expect(twin("val-1")).toBeUndefined();
      expect(fittingLine(plan)?.linked).toContainEqual({ reason: "its default length doesn't fit on the run where the file places it", count: 1 });
      const pipe = twin("cw-s1");
      expect(pipe?.kind).toBe("run_segment");
      if (pipe?.kind !== "run_segment") throw new Error("expected host pipe to convert");
      expect(pipe.branches).toEqual([]);

      const landed = landImport(empty(), plan.records);
      expect(landed.dropped).toEqual([]);
      expect(landed.model.elements[pipe.id]?.kind).toBe("run_segment");
      expect(validateModel(landed.model)).toEqual([]);
    });
  });
});
