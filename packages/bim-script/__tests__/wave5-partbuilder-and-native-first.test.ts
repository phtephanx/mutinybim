// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * Wave 5 Part 1 tests covering:
 *  - PartBuilder vertical origin (`cylinder({ base })`), base+z conflict refusal,
 *    unknown-key validation (`assertKnownOptions`), and `preserveInstanceParams`
 *  - Kernel `save_part_types` guard against silently dropping instanceParams
 *    used by placed part instances (and `preserveInstanceParams` / `allowDropInstanceParams`)
 *  - Shared `isLiveElement` predicate filtering branch-deleted viewport tombstones
 *  - `SliceReader.levels()` typed `Level[]` sorting, `reads.kinds: ["level"]`, and finite `elevationMm`
 *  - Native-first advisory warnings (`nativeFirstSourceWarnings`, `nativeFirstOutputWarnings`,
 *    `checkScriptOutput` warnings, and `lintScript` namespace coverage for `cost`, `schedule`, `thermal`)
 */
import {
  DEFAULT_SETTINGS,
  asElementId,
  executeCommand as kernelExecute,
  withUpgradePolicy,
  isLiveElement,
  localBounds,
  resolveGeometry,
  type BimElement,
  type ModelState,
  type PartTypeDefinition,
  type Viewport,
} from "@permitzip/bim-kernel";
import {
  PartBuildError,
  checkScriptOutput,
  kitUseWarnings,
  nativeFirstOutputWarnings,
  nativeFirstSourceWarnings,
  parts,
  sliceModel,
  sliceReader,
  units,
  type ScriptOutput,
} from "../src";
import { PROTOCOL_FEATURES, serverProtocol } from "@permitzip/bim-sync";

const FEATURES = [...new Set([...Object.values(PROTOCOL_FEATURES), ...serverProtocol().features])];
/** Runs a command as a current model server would (script-made parts need its features). */
const executeCommand: typeof kernelExecute = (model, command) => withUpgradePolicy((f) => FEATURES.includes(f), () => kernelExecute(model, command));

function makeBaseModel(modelId = "wave5-script-test"): ModelState {
  const empty: ModelState = {
    modelId,
    revision: 0 as ModelState["revision"],
    elements: {},
    connections: [],
    settings: { ...DEFAULT_SETTINGS },
  };
  const l1 = executeCommand(empty, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
  if (!l1.ok) throw new Error(l1.error.message);
  const l2 = executeCommand(l1.model, { type: "create_level", levelId: "L2", name: "Level 2", elevationMm: 3600 });
  if (!l2.ok) throw new Error(l2.error.message);
  const b1 = executeCommand(l2.model, { type: "create_level", levelId: "B1", name: "Basement", elevationMm: -3000 });
  if (!b1.ok) throw new Error(b1.error.message);
  return b1.model;
}

describe("Wave 5 PartBuilder vertical origin, unknown-key validation, and instanceParams preservation", () => {
  it("accepts { base } on vertical and horizontal cylinders and refuses base + z together", () => {
    const vertical = parts
      .part("Tank", { type: "Vertical", category: "generic" })
      .cylinder({ diameter: units.mm(600), length: units.mm(1500), axis: "z" }, { base: units.mm(200) })
      .build();
    const vBounds = localBounds(resolveGeometry(vertical));
    expect(vBounds.min[2]).toBeCloseTo(200, 0);
    expect(vBounds.max[2]).toBeCloseTo(1700, 0);

    const horiz = parts
      .part("Tank", { type: "Horizontal", category: "generic" })
      .cylinder({ diameter: units.mm(600), length: units.mm(1200), axis: "x" }, { base: units.mm(150) })
      .build();
    const hBounds = localBounds(resolveGeometry(horiz));
    // Bottom of a horizontal cylinder sits on base; its top is base + D.
    expect(hBounds.min[2]).toBeCloseTo(150, 0);
    expect(hBounds.max[2]).toBeCloseTo(750, 0);
    expect(hBounds.max[0] - hBounds.min[0]).toBeCloseTo(1200, 0);

    // The legacy centre-elevation form keeps working unchanged.
    const legacy = parts
      .part("Tank", { type: "Legacy", category: "generic" })
      .cylinder({ diameter: units.mm(600), length: units.mm(1000), axis: "z" }, { z: units.mm(800) })
      .build();
    const lBounds = localBounds(resolveGeometry(legacy));
    expect(lBounds.min[2]).toBeCloseTo(300, 0);
    expect(lBounds.max[2]).toBeCloseTo(1300, 0);

    expect(() =>
      parts
        .part("Tank", { type: "Conflict", category: "generic" })
        .cylinder({ diameter: units.mm(600), length: units.mm(1000) }, { base: units.mm(100), z: units.mm(600) }),
    ).toThrow(PartBuildError);
  });

  it("refuses unknown option keys loudly on PartBuilder methods", () => {
    expect(() =>
      parts
        .part("Box", { type: "BadAt", category: "generic" })
        .box(
          { length: units.mm(500), width: units.mm(500), height: units.mm(500) },
          { z: units.mm(100) } as unknown as { base?: ReturnType<typeof units.mm> },
        ),
    ).toThrow(/unknown .*option/i);

    expect(() =>
      parts
        .part("Cylinder", { type: "BadSpec", category: "generic" })
        .cylinder({ diameter: units.mm(300), length: units.mm(600), radius: units.mm(150) } as unknown as {
          diameter: ReturnType<typeof units.mm>;
          length: ReturnType<typeof units.mm>;
        }),
    ).toThrow(/unknown .*option/i);

    expect(() =>
      parts
        .part("Box", { type: "BadConn", category: "generic" })
        .box({ length: units.mm(400), width: units.mm(400), height: units.mm(400) })
        .connector("top", {
          id: "c1",
          label: "Port",
          domain: "electrical",
          systemKind: "power",
          shape: "none",
          typoField: true,
        } as unknown as Parameters<ReturnType<typeof parts.part>["connector"]>[1]),
    ).toThrow(/unknown .*option/i);
  });

  it("records economizer installation independently of the control limits", () => {
    const unit = () => parts.part("AHU", { type: "Test", category: "mechanical_equipment" })
      .box({ length: units.mm(600), width: units.mm(600), height: units.mm(600) });
    const ratings = { heating: "gas", economizerHighLimitF: 70, economizerHighLimitBtuLb: 28 } as const;
    expect(unit().hvacRatings(ratings).build().typeValues).not.toHaveProperty("economizer");
    for (const economizer of [true, false]) {
      expect(unit().hvacRatings({ ...ratings, economizer }).build().typeValues).toMatchObject({
        economizer, economizer_high_limit_f: 70, economizer_high_limit_btu_lb: 28,
      });
    }
    expect(() => unit().hvacRatings({ ...ratings, economizerHighLimitF: 101 })).toThrow(/up to 100/);
    expect(() => unit().hvacRatings({ ...ratings, economizerHighLimitBtuLb: 61 })).toThrow(/up to 60/);
  });

  it("preserves declared instanceParams with PartBuilder.preserveInstanceParams", () => {
    const prev = parts
      .part("Unit", { type: "V1", category: "generic" })
      .box({ length: units.mm(600), width: units.mm(600), height: units.mm(600) })
      .instanceParam("asset_tag", { label: "Asset tag", kind: "text", default: "EQ-1" })
      .instanceParam("voltage_v", { label: "Voltage", kind: "number", default: 480 })
      .build();

    const revised = parts
      .part("Unit", { type: "V2", category: "generic" })
      .box({ length: units.mm(650), width: units.mm(600), height: units.mm(600) })
      .instanceParam("voltage_v", { label: "Voltage", kind: "number", default: 208 })
      .preserveInstanceParams(prev)
      .build();

    expect(revised.instanceParams.map((p) => p.name)).toEqual(["voltage_v", "asset_tag"]);
    expect(revised.instanceParams.find((p) => p.name === "voltage_v")?.default).toBe(208);
    expect(revised.instanceParams.find((p) => p.name === "asset_tag")?.default).toBe("EQ-1");
  });

  it("refuses dropping instanceParams stored on placed instances in save_part_types unless preserved or explicitly allowed", () => {
    const typeId = "acme.guard.unit";
    const defV1: PartTypeDefinition = parts
      .part("Guard Unit", { type: "V1", category: "generic" })
      .box({ length: units.mm(600), width: units.mm(600), height: units.mm(600) })
      .instanceParam("custom_note", { label: "Custom note", kind: "text", default: "A" })
      .build();

    let model = makeBaseModel("part-type-guard");
    const saved = executeCommand(model, { type: "save_part_types", types: [{ typeId, definition: defV1 }] });
    if (!saved.ok) throw new Error(saved.error.message);
    model = saved.model;

    const placed = executeCommand(model, {
      type: "place_part",
      partId: "part-1",
      typeId,
      levelId: "L1",
      position: { x: 1000, y: 1000, z: 0 },
      rotationDeg: 0,
      mark: "U-1",
      values: { custom_note: "Keep me" },
    });
    if (!placed.ok) throw new Error(placed.error.message);
    model = placed.model;

    const defWithoutParam: PartTypeDefinition = parts
      .part("Guard Unit", { type: "V1", category: "generic" })
      .box({ length: units.mm(700), width: units.mm(600), height: units.mm(600) })
      .build();

    const refused = executeCommand(model, {
      type: "save_part_types",
      types: [{ typeId, definition: defWithoutParam }],
    });
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect(refused.error.message).toContain("custom_note");
      expect(refused.error.message).toContain("1 placed part");
    }

    const preserved = executeCommand(model, {
      type: "save_part_types",
      preserveInstanceParams: true,
      types: [{ typeId, definition: defWithoutParam }],
    });
    expect(preserved.ok).toBe(true);
    if (preserved.ok) {
      expect(preserved.model.elements["part-1"]).toMatchObject({ values: { custom_note: "Keep me" } });
      const updatedType = preserved.model.elements[typeId];
      expect(updatedType?.kind).toBe("part_type");
      if (updatedType?.kind === "part_type") {
        expect(updatedType.definition.instanceParams.map((p) => p.name)).toContain("custom_note");
      }
    }

    const allowed = executeCommand(model, {
      type: "save_part_types",
      allowDropInstanceParams: true,
      types: [{ typeId, definition: defWithoutParam }],
    });
    expect(allowed.ok).toBe(true);
    if (allowed.ok) expect(allowed.model.elements["part-1"]).not.toHaveProperty("values.custom_note");
    expect(model.elements["part-1"]).toMatchObject({ values: { custom_note: "Keep me" } });
  });
});

describe("Wave 5 isLiveElement tombstone filtering and SliceReader.levels()", () => {
  it("filters branch-deleted viewport tombstones from sliceModel and SliceReader", () => {
    const base = makeBaseModel("deleted-viewport-slice");
    const liveVp: Viewport = {
      id: asElementId("vp-live"),
      kind: "viewport",
      version: 1,
      authoredRev: {},
      sheetId: asElementId("sheet-1"),
      viewId: asElementId("view-1"),
      center: { x: 200, y: 200 },
      size: { x: 150, y: 100 },
      scale: 48,
    };
    const deletedVp: Viewport = {
      ...liveVp,
      id: asElementId("vp-dead"),
      viewId: asElementId("view-2"),
      deleted: true,
    };
    const model: ModelState = {
      ...base,
      elements: {
        ...base.elements,
        [liveVp.id]: liveVp,
        [deletedVp.id]: deletedVp,
      },
    };

    expect(isLiveElement(liveVp)).toBe(true);
    expect(isLiveElement(deletedVp)).toBe(false);
    expect(isLiveElement(undefined)).toBe(false);

    const slice = sliceModel(model, { kinds: ["viewport"], ids: "selection" }, [liveVp.id, deletedVp.id]);
    expect(slice.elements[liveVp.id]).toBeDefined();
    expect(slice.elements[deletedVp.id]).toBeUndefined();

    // Even if a deleted tombstone is present in the backing state, SliceReader hides it everywhere.
    const reader = sliceReader(
      { ...slice, reads: { all: true, ids: "selection" } },
      () => model,
    );
    expect(reader.ofKind("viewport").map((v) => v.id)).toEqual([liveVp.id]);
    expect(reader.find(deletedVp.id)).toBeUndefined();
    expect(() => reader.get(deletedVp.id)).toThrow();
    expect(reader.selection().map((v) => v.id)).toEqual([liveVp.id]);
  });

  it("returns typed sorted levels() for reads.levels and reads.kinds: ['level'], and rejects non-finite elevationMm", () => {
    const model = makeBaseModel("levels-sorted");
    const sliceFromKinds = sliceModel(model, { kinds: ["level"] }, []);
    const reader = sliceReader(sliceFromKinds, () => model);
    const levels = reader.levels();
    expect(levels.map((l) => [l.id, l.elevationMm])).toEqual([
      ["B1", -3000],
      ["L1", 0],
      ["L2", 3600],
    ]);

    const broken: ModelState = {
      ...model,
      elements: {
        ...model.elements,
        L1: { ...(model.elements["L1"] as BimElement), elevationMm: Number.NaN } as unknown as BimElement,
      },
    };
    const brokenReader = sliceReader(sliceFromKinds, () => broken);
    expect(() => brokenReader.levels()).toThrow(/non-finite elevationMm/i);
  });
});

describe("Wave 5 #3987 native-first checks and kit namespace lint", () => {
  it("recognizes cost, schedule, and thermal namespaces in lintScript", () => {
    const src = `import { defineScript, cost, schedule, thermal } from "@permitzip/bim-script";
export default defineScript({
  kind: "layout",
  reads: { levels: true },
  parameters: {},
  run(ctx) {
    void cost.takeoff;
    void schedule.stages;
    void thermal.compileEpJson;
  },
});`;
    expect(kitUseWarnings(src)).toEqual([]);
    // A member that doesn't exist on one of those namespaces is still caught.
    expect(kitUseWarnings(src.replace("cost.takeoff", "cost.takeofff")).some((w) => w.message.includes("cost.takeofff"))).toBe(true);
  });

  it("warns on hand-drawn schematics and hand-drawn schedule/QTO grids without blocking genuine 2D details", () => {
    const handDrawnSchematic = `import { defineScript, drafting, units } from "@permitzip/bim-script";
export default defineScript({
  kind: "layout",
  reads: { levels: true },
  parameters: {},
  run(ctx) {
    const v = drafting.detailView(ctx, { name: "Electrical One-Line Diagram", scale: 12 });
    drafting.rect(ctx, v, { corner: [units.ft(0), units.ft(0)], opposite: [units.ft(4), units.ft(2)] });
    drafting.line(ctx, v, { from: [units.ft(2), units.ft(2)], to: [units.ft(2), units.ft(5)] });
  },
});`;
    const schematicWarnings = nativeFirstSourceWarnings(handDrawnSchematic);
    expect(schematicWarnings.some((w) => w.rule === "native_first" && w.code === "hand_drawn_schematic")).toBe(true);
    expect(schematicWarnings[0]?.message).toContain("documents.diagram");

    const handDrawnSchedule = `import { defineScript, drafting, units } from "@permitzip/bim-script";
export default defineScript({
  kind: "layout",
  reads: { levels: true },
  parameters: {},
  run(ctx) {
    const v = drafting.detailView(ctx, { name: "Equipment Schedule and QTO", scale: 12 });
    for (let r = 0; r < 6; r++) {
      drafting.line(ctx, v, { from: [units.ft(0), units.ft(r)], to: [units.ft(10), units.ft(r)] });
      drafting.text(ctx, v, { at: [units.ft(1), units.ft(r)], text: "Row " + r });
    }
  },
});`;
    const tableWarnings = nativeFirstSourceWarnings(handDrawnSchedule);
    expect(tableWarnings.some((w) => w.rule === "native_first" && w.code === "hand_drawn_schedule_or_table")).toBe(true);

    const genuineMountingDetail = `import { defineScript, drafting, units } from "@permitzip/bim-script";
export default defineScript({
  kind: "layout",
  reads: { levels: true },
  parameters: {},
  run(ctx) {
    const v = drafting.detailView(ctx, { name: "Roof Curb Mounting Detail", scale: 8 });
    drafting.rect(ctx, v, { corner: [units.ft(0), units.ft(0)], opposite: [units.ft(3), units.ft(1)] });
    drafting.line(ctx, v, { from: [units.ft(0), units.ft(1)], to: [units.ft(3), units.ft(1)] });
    drafting.text(ctx, v, { at: [units.ft(1), units.ft(1.5)], text: "FLASHING" });
  },
});`;
    expect(nativeFirstSourceWarnings(genuineMountingDetail)).toEqual([]);
  });

  it("emits advisory output warnings in nativeFirstOutputWarnings and checkScriptOutput without blocking ok", () => {
    const model = makeBaseModel("native-first-output");
    const commands: Array<Record<string, unknown>> = [
      { type: "create_view", viewId: "view-tbl", viewType: "detail", name: "Panel Schedule Grid" },
    ];
    for (let i = 0; i < 6; i++) {
      commands.push({
        type: "add_drawing_item",
        itemId: `ln-${i}`,
        ownerId: "view-tbl",
        shape: "line",
        points: [
          { x: 0, y: i * 100 },
          { x: 1000, y: i * 100 },
        ],
      });
      commands.push({
        type: "add_drawing_item",
        itemId: `tx-${i}`,
        ownerId: "view-tbl",
        shape: "text",
        points: [{ x: 50, y: i * 100 + 20 }],
        text: `Cell ${i}`,
      });
    }
    const output = {
      format: 1,
      kind: "edits",
      label: "Hand-drafted schedule table",
      steps: commands.length,
      batches: [{ type: "batch_edits", label: "Hand-drafted schedule table", commands }],
    } as unknown as ScriptOutput;

    const direct = nativeFirstOutputWarnings(output);
    expect(direct.some((w) => w.rule === "native_first" && w.code === "hand_drawn_schedule_or_table")).toBe(true);

    const checked = checkScriptOutput(model, output);
    expect(checked.kind).toBe("edits");
    expect(checked.ok).toBe(true);
    if (checked.kind === "edits") {
      expect(checked.warnings?.some((w) => w.code === "hand_drawn_schedule_or_table")).toBe(true);
    }
  });
});
