/**
 * @jest-environment node
 *
 * `structural.padFootingAssembly` through the script kit and the editor's
 * calc sheet: design, apply, a hand edit, the stale flag, the recheck, and
 * the sheet rechecking the edited footing on its own checks. Synthetic data.
 */
import { DEFAULT_SETTINGS, elementsFromRows, ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE, ELEMENTS_CREATE_LONG_VALUES_FEATURE, ELEMENT_TYPES_FEATURE, KINDS_ADDON_OWNED_FEATURE, PLACEMENT_ANCHORS_FEATURE, WALLS_TOP_CONSTRAINT_FEATURE, type BimElement, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { padAssemblySheetSpec, padCalcRecordFor, readAnchorAssembly } from "@permitzip/bim-pack-structural";
import { Log } from "../../bim-kernel/__tests__/a13a-fixtures";
import { building, defineScript, runScript, sliceModel, structural, units, type PadFootingAssemblyInputSpec, type ScriptContext } from "../src";

const ft = units.ft;
/** Save and reopen: the model's rows through JSON, as the hosted file store writes and reads them. */
const reopen = (head: ModelState): ModelState => ({ ...head, elements: elementsFromRows(JSON.parse(JSON.stringify(Object.values(head.elements))) as BimElement[]), connections: JSON.parse(JSON.stringify(head.connections)) as ModelState["connections"] });
const empty = (): ModelState => ({ modelId: "script-pad", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS });

async function record(log: Log, body: (ctx: ScriptContext) => void): Promise<{ readonly commands: readonly Command[]; readonly reports: unknown } | { readonly refused: string }> {
  const script = defineScript({ kind: "layout", reads: { all: true, calc: ["struct.pad_footing_assembly"] }, parameters: {}, run: body });
  try {
    const out = await runScript(script, { slice: sliceModel(log.head, script.manifest.reads, [], [ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE, ELEMENT_TYPES_FEATURE, ELEMENTS_CREATE_LONG_VALUES_FEATURE, KINDS_ADDON_OWNED_FEATURE, PLACEMENT_ANCHORS_FEATURE, WALLS_TOP_CONSTRAINT_FEATURE]), values: {}, scriptHash: "sha256:pad-test" });
    if (out.kind === "edits") return { commands: out.batches as readonly Command[], reports: (out as { reports?: unknown }).reports };
    return { refused: `${out.kind}: ${JSON.stringify(out)}` };
  } catch (err) {
    return { refused: err instanceof Error ? err.message : String(err) };
  }
}
async function apply(log: Log, body: (ctx: ScriptContext) => void): Promise<void> {
  const r = await record(log, body);
  if ("refused" in r) throw new Error(r.refused);
  for (const c of r.commands) log.ok(JSON.parse(JSON.stringify(c)) as never);
}

const INPUT: PadFootingAssemblyInputSpec = {
  units: "imperial",
  mode: "auto",
  design_id: "C1-PAD",
  revision: "A",
  reactions: [
    { id: "S", label: "Service D + L", level: "service", compression: 120 },
    { id: "U", label: "Strength 1.2D + 1.6L", level: "strength", compression: 168 },
  ],
  soil: { allowable_bearing: 3000, bearing_basis: "gross", friction_coefficient: 0.35, unit_weight: 120, embedment_depth: 4, groundwater: "none" },
  materials: { fc: 4000, fy: 60000, plate_grade: "A36", rod_grade: "F1554-36" },
  column: { section: "W10X33", d: 9.73, bf: 7.96, tf: 0.435, tw: 0.29 },
  plate: { grout_thickness: 1.5 },
  anchors: { diameter: 0.75, embedment: 12, hole_diameter: 1.3125, shear_transfer: "friction" },
};

beforeAll(() => installFirstPartyAddOns());

describe("structural.padFootingAssembly through the kit", () => {
  it("designs, applies, goes stale after a hand edit and rechecks on its own checks; the calc sheet agrees", async () => {
    const log = new Log(empty());
    log.ok({ type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
    let designedStatus = "";
    let footingId = "";
    let anchorId = "";
    await apply(log, (ctx) => {
      const column = building.column(ctx, { id: "c1", level: "L1", at: { x: ft(10), y: ft(20) }, section: "W10X33", height: ft(12), mark: "C1" });
      const designed = structural.padFootingAssembly(ctx, INPUT);
      designedStatus = designed.status;
      const applied = structural.applyPadFootingAssembly(ctx, { column, result: designed, mark: "F1", savedAt: "2026-12-21T12:00:00.000Z" });
      footingId = applied.footing;
      anchorId = applied.anchorAssembly;
    });
    expect(designedStatus).toBe("UNVERIFIED");
    const ftg = log.head.elements[footingId]!;
    const values = (ftg as { values?: Record<string, unknown> }).values ?? {};
    expect(values["struct.pad_design_status"]).toBe("UNVERIFIED");
    expect(String(values["struct.pad_design_fingerprint"])).toMatch(/^sha384:/);
    expect(JSON.parse(String(values["struct.pad_design_sizes"]))).toMatchObject({ u: "imperial", da: 0.75 });
    const a = readAnchorAssembly(log.head.elements[anchorId]!)!;
    expect(a.columnId).toBe("c1");
    expect(a.supportId).toBe(footingId);
    expect(a.rods?.length).toBe(4);

    // The full calc record is in the model: the whole input, every check, the links and the time.
    const stored = padCalcRecordFor(log.head, footingId);
    expect(stored).not.toBeNull();
    expect(stored?.status).toBe("UNVERIFIED");
    expect(stored?.columnId).toBe("c1");
    expect(stored?.anchorAssemblyId).toBe(anchorId);
    expect(stored?.input).toMatchObject({ design_id: "C1-PAD", soil: { allowable_bearing: 3000 }, code: { critical_section: "column_face", size_effect: true } });
    expect(stored?.checks.length).toBeGreaterThan(20);
    expect(stored?.inputFingerprint).toMatch(/^sha384:/);
    expect(stored?.methodology).toMatch(/Tekla Structural Designer 2026/);

    // Save, close and reopen: the record and the design come back unchanged, and the sheet reads the stored input itself.
    const reopened = new Log(reopen(log.head));
    expect(padCalcRecordFor(reopened.head, footingId)).toEqual(stored);
    const sheet = padAssemblySheetSpec(reopened.head, { subjectId: footingId, options: {} });
    if ("refused" in sheet) throw new Error(sheet.refused);
    expect(sheet.title).toContain("UNVERIFIED");
    expect(sheet.title).not.toContain("STALE");

    // Checking the applied design against the model as it stands passes: every size reads back exactly.
    let asApplied = ""
    await record(reopened, (ctx) => {
      const fromModel = structural.padFootingAssemblyFromModel(ctx, { column: "c1", footing: footingId, anchorAssembly: anchorId, base: INPUT, mode: "check" });
      asApplied = structural.padFootingAssembly(ctx, fromModel.input).status;
    });
    expect(asApplied).toBe("UNVERIFIED");

    // A hand edit after reopening: the footing cut to 12 in.
    const log2 = reopened;
    log2.ok({ type: "set_element_values", elementIds: [footingId], values: { "struct.footing_thickness_mm": 304.8 } } as never);
    let stale = false;
    let recheck = "";
    // A read-only script: it makes no edits, so only what it saw is kept.
    await record(log2, (ctx) => {
      stale = structural.padFootingAssemblyStale(ctx, { footing: footingId, column: "c1" }).stale;
      const fromModel = structural.padFootingAssemblyFromModel(ctx, { column: "c1", footing: footingId, anchorAssembly: anchorId, base: INPUT, mode: "check" });
      recheck = structural.padFootingAssembly(ctx, fromModel.input).status;
    });
    expect(stale).toBe(true);
    expect(recheck).toBe("FAIL");

    const after = padAssemblySheetSpec(log2.head, { subjectId: footingId, options: {} });
    if ("refused" in after) throw new Error(after.refused);
    expect(after.title).toContain("FAIL");
    expect(after.title).toContain("STALE");
    const statusRows = after.sections?.[0]?.rows ?? [];
    expect(statusRows.some((row) => row[0] === "STALE" && /footing thickness/.test(row[1] ?? ""))).toBe(true);
  });

  it("resizes an existing footing in place: same id, supports and values kept", async () => {
    const log = new Log(empty());
    log.ok({ type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
    let footingId = "";
    // Keep a common plate thickness so resizing the plan leaves the column bearing on its plate.
    const fixedPlate = { ...INPUT, plate: { grout_thickness: 1.5, thickness: 1.25 } };
    await apply(log, (ctx) => {
      const column = building.column(ctx, { id: "c1", level: "L1", at: { x: ft(10), y: ft(20) }, section: "W10X33", height: ft(12), mark: "C1" });
      footingId = structural.applyPadFootingAssembly(ctx, { column, result: structural.padFootingAssembly(ctx, fixedPlate), mark: "F1", savedAt: "2026-12-21T12:00:00.000Z" }).footing;
    });
    const before = log.head.elements[footingId] as unknown as { size: { x: number; y: number }; supports?: string[]; values?: Record<string, unknown> };
    // A heavier column needs a bigger footing: apply the new design onto the same footing.
    const heavier = { ...fixedPlate, reactions: [{ id: "S", label: "s", level: "service" as const, compression: 200 }, { id: "U", label: "u", level: "strength" as const, compression: 280 }] };
    await apply(log, (ctx) => {
      structural.applyPadFootingAssembly(ctx, { column: "c1", footing: footingId, anchorAssembly: String(before.values?.["struct.pad_design_anchor_assembly"]), result: structural.padFootingAssembly(ctx, heavier), savedAt: "2026-12-21T12:05:00.000Z" });
    });
    const after = log.head.elements[footingId] as unknown as { size: { x: number; y: number }; supports?: string[]; values?: Record<string, unknown> };
    expect(after).toBeDefined();
    expect(after.size.x).toBeGreaterThan(before.size.x);
    expect(after.supports).toEqual(before.supports);
    expect(after.values?.["mark"]).toBe("F1");
    const rec = padCalcRecordFor(log.head, footingId);
    expect(rec?.savedAt).toBe("2026-12-21T12:05:00.000Z");
    expect((rec?.input as { reactions: { compression: number }[] }).reactions[0]?.compression).toBe(200);
  });

  it("the sheet refuses what is not a pad footing", () => {
    const log = new Log(empty());
    log.ok({ type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
    expect(padAssemblySheetSpec(log.head, { subjectId: "nope", options: { input: INPUT } })).toEqual({ refused: "nope is not a pad footing." });
  });
});
