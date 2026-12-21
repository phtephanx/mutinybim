/**
 * @jest-environment node
 *
 * A swept trim profile (`architecture.sweep`) leaves exportIfc as an
 * IfcCovering MOLDING with the body the 3D view draws. Built from the
 * mediterranean-facade example.
 */
import { DEFAULT_SETTINGS, asRevision, gatedRecordFeatures, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { building, defineScript, runScript, sliceModel, units, type ScriptDefinition } from "@permitzip/bim-script";
import { PROTOCOL_FEATURES } from "@permitzip/bim-sync";
import { danglingReferences, exportIfc, readStep, type ReadEntity, type StepFile } from "../src";
import { Log } from "../../bim-kernel/__tests__/a13a-fixtures";
import mediterraneanFacade from "../../bim-script/examples/mediterranean-facade";
import { ref, refs, text } from "./a13a-ifc-support";

const FEATURES = [...new Set([...Object.values(PROTOCOL_FEATURES), ...gatedRecordFeatures()])];
const PROJECT = { id: "6f1d2c3b-4a59-4e87-9b10-2c3d4e5f6a7b", name: "Synthetic examples" };
const TIME_STAMP = "2026-12-18T00:00:00";

async function build(def: ScriptDefinition): Promise<ModelState> {
  const m = new Log({ modelId: "examples", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS });
  const out = await runScript(def, { slice: sliceModel(m.head, def.manifest.reads, [], FEATURES), values: {}, scriptHash: "sha256:sweep-export" });
  if (out.kind !== "edits") throw new Error(`expected edits, got ${out.kind}`);
  for (const batch of out.batches) m.ok(batch);
  return m.head;
}

const ofKind = (model: ModelState, kind: string) => Object.values(model.elements).filter((e: BimElement) => e.kind === kind);

function get(file: StepFile, id: number): ReadEntity {
  const e = file.entities.get(id);
  if (!e) throw new Error(`no entity #${id}`);
  return e;
}

/** A 40-point closed cornice round a drum and a 60-point open band course along a half circle: each one sweep. */
const longRings = defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["architecture.sweep"] },
  run(ctx) {
    const ft = units.ft;
    const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
    const ring = (n: number, r: number, from: number, through: number) =>
      Array.from({ length: n }, (_, i) => {
        const t = ((from + (through === 360 ? through / n : through / (n - 1)) * i) * Math.PI) / 180;
        return { x: ft(1600 + r * Math.cos(t)), y: ft(1600 + r * Math.sin(t)) };
      });
    building.sweep(ctx, { level, points: ring(40, 20, 0, 360), closed: true, side: "outside", base: ft(10), section: building.trimProfile("cornice"), mark: "CR-40" });
    building.sweep(ctx, { level, points: ring(60, 30, 180, 180), side: "right", base: ft(4), section: building.trimProfile("band"), mark: "BC-60" });
  },
});

describe("exportIfc: swept trim", () => {
  it.each([
    ["the mediterranean-facade example", mediterraneanFacade, 3],
    ["a 40-point closed cornice and a 60-point open band course", longRings, 2],
  ] as const)("writes each sweep of %s as an IfcCovering MOLDING with a body, and nothing dangles", async (_name, script, count) => {
    const model = await build(script);
    const sweeps = ofKind(model, "architecture.sweep");
    expect(sweeps).toHaveLength(count);

    const out = exportIfc({ model, project: PROJECT, timeStamp: TIME_STAMP });
    const file = readStep(out.text);
    expect(danglingReferences(file)).toEqual([]);
    for (const sweep of sweeps) {
      const guid = out.report.globalIds[sweep.id];
      const e = [...file.entities.values()].find((x) => x.args[0]?.kind === "string" && x.args[0].value === guid);
      if (!e) throw new Error(`no entity for ${sweep.id}`);
      expect(e.type).toBe("IFCCOVERING");
      expect(text(e, 8)).toBe("MOLDING");
      // A product definition shape with at least one representation holding at least one item.
      const reps = refs(get(file, ref(e, 6)), 2);
      expect(reps.length).toBeGreaterThan(0);
      expect(refs(get(file, reps[0]!), 3).length).toBeGreaterThan(0);
    }
    const shapeless = out.report.warnings.filter((w) => sweeps.some((s) => String(w).includes(s.id)));
    expect(shapeless).toEqual([]);
  });
});
