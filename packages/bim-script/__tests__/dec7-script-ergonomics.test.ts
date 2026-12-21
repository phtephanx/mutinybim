/**
 * @jest-environment node
 *
 * Regression tests for MutinyBIM #654 scripting ergonomics & kernel clearance fixes:
 * 1. PartBuilder.cylinder height alias, default axis "z", and mm() undefined/null/invalid guards.
 * 2. mechanical.airflow clearance purpose, "airflow" alias, 120-char clearance/position names, and available-purposes hint.
 * 3. PartBuilder.planSymbol polyline default closed=false and rect min/max normalization.
 * 4. documents.formSchedule element / elementId string or { id } handle resolution.
 * 5. ctx.decisions.record upfront subject validation.
 * 6. PartBuilder.build() clearer Zod error formatting for typeParams.*.unit and nested model.* paths.
 */
import {
  DEFAULT_SETTINGS,
  asElementId,
  clearanceOverrideSchema,
  clearancePurpose,
  exampleRooftopUnit,
  executeCommand,
  localBounds,
  partPositionSchema,
  resolveGeometry,
  withUpgradePolicy,
  type BimElement,
  type Command,
  type ModelState,
  type Revision,
} from "@permitzip/bim-kernel";
import { PROTOCOL_FEATURES, serverProtocol } from "@permitzip/bim-sync";
import {
  PartBuildError,
  ScriptRunError,
  defineScript,
  documents,
  equipment,
  kitDeclarations,
  parts,
  runScript,
  sliceModel,
  units,
  type Length,
  type RecordDecisionInput,
  type ScriptOutput,
} from "../src";

const IN = 25.4;
const FEATURES = [...new Set([...Object.values(PROTOCOL_FEATURES), ...serverProtocol().features])];

function applyCmd(model: ModelState, command: Command): ModelState {
  const res = withUpgradePolicy((f) => FEATURES.includes(f), () => executeCommand(model, command));
  if (!res.ok) throw new Error(res.error.message);
  return res.model;
}

function baseModel(): ModelState {
  const els: BimElement[] = [
    { id: asElementId("L1"), version: 1, authoredRev: {}, kind: "level", name: "Level 1", elevationMm: 0 } as unknown as BimElement,
    { id: asElementId("type:rtu"), version: 1, authoredRev: {}, kind: "part_type", definition: exampleRooftopUnit() } as unknown as BimElement,
  ];
  let m: ModelState = {
    modelId: "dec7-ergonomics",
    revision: 1 as Revision,
    elements: Object.fromEntries(els.map((e) => [e.id, e])),
    connections: [],
    settings: DEFAULT_SETTINGS,
  };
  m = applyCmd(m, {
    type: "place_part",
    partId: "RTU-1",
    typeId: "type:rtu",
    levelId: "L1",
    position: { x: 2000, y: 2000 },
    mark: "RTU-1",
  });
  return m;
}

async function run(def: ReturnType<typeof defineScript>, model = baseModel()): Promise<ScriptOutput> {
  return runScript(def, {
    slice: sliceModel(model, def.manifest.reads, [], FEATURES),
    values: {},
    scriptHash: "dec7-ergonomics",
  });
}

describe("PartBuilder cylinder ergonomics and dimension guards (#654)", () => {
  it("accepts height as an alias for length and defaults axis to z", () => {
    const def = parts
      .part("Storage Tank", { type: "80 gal", category: "plumbing_fixture" })
      .cylinder({ diameter: units.in(24), height: units.in(60) })
      .build();
    const bounds = localBounds(resolveGeometry(def));
    expect(bounds.max[0] - bounds.min[0]).toBeCloseTo(24 * IN, 0);
    expect(bounds.max[1] - bounds.min[1]).toBeCloseTo(24 * IN, 0);
    expect(bounds.min[2]).toBeCloseTo(0, 0);
    expect(bounds.max[2]).toBeCloseTo(60 * IN, 0);
  });

  it("defaults axis to z when length is given without axis", () => {
    const def = parts
      .part("Buffer Tank", { type: "40 gal", category: "mechanical_equipment" })
      .cylinder({ diameter: units.in(18), length: units.in(36) })
      .build();
    const bounds = localBounds(resolveGeometry(def));
    expect(bounds.max[2] - bounds.min[2]).toBeCloseTo(36 * IN, 0);
  });

  it("throws a clear PartBuildError when cylinder omits both length and height", () => {
    const b = parts.part("Tank", { type: "bad", category: "generic" });
    expect(() => b.cylinder({ diameter: units.in(18) })).toThrow(PartBuildError);
    expect(() => b.cylinder({ diameter: units.in(18) })).toThrow(/length.*height/i);
  });

  it("guards mm() against undefined, null, and non-finite inputs with the dimension label", () => {
    const b1 = parts.part("Box", { type: "bad1", category: "generic" });
    expect(() =>
      b1.box({ length: undefined as unknown as Length, width: units.in(12), height: units.in(12) }),
    ).toThrow(PartBuildError);
    expect(() =>
      b1.box({ length: undefined as unknown as Length, width: units.in(12), height: units.in(12) }),
    ).toThrow(/Length.*undefined/);

    const b2 = parts.part("Box", { type: "bad2", category: "generic" });
    expect(() =>
      b2.box({ length: units.in(12), width: null as unknown as Length, height: units.in(12) }),
    ).toThrow(/Width.*null/);

    const b3 = parts.part("Cyl", { type: "bad3", category: "generic" });
    expect(() => b3.cylinder({ diameter: units.in(12), height: Number.NaN })).toThrow(/Height.*finite/);
  });
});

describe("Clearance purposes, airflow alias, 120-char names, and available list (#654)", () => {
  it("registers mechanical.airflow in bim-pack-mechanical", () => {
    expect(clearancePurpose("mechanical.airflow")).toEqual({
      id: "mechanical.airflow",
      label: "Airflow clearance",
      severity: "warning",
      ifcPredefinedType: "USERDEFINED",
    });
  });

  it("resolves shorthand purpose 'airflow' to 'mechanical.airflow' when registered", () => {
    const def = parts
      .part("Condenser", { type: "5T", category: "mechanical_equipment" })
      .box({ length: units.in(36), width: units.in(36), height: units.in(42) })
      .clearance({ id: "intake", name: "Condenser airflow", purpose: "airflow", face: "front", depth: units.in(36) })
      .build();
    expect(def.clearances?.[0]?.purpose).toBe("mechanical.airflow");
  });

  it("keeps the requested depth anchor for an airflow zone extending down to the floor", () => {
    const def = parts
      .part("Condenser", { type: "5T", category: "mechanical_equipment" })
      .box({ length: units.in(36), width: units.in(36), height: units.in(42) })
      .clearance({ id: "discharge", name: "Clear discharge", purpose: "airflow", face: "top", depth: units.ft(3), fromFloor: true, depthFromFace: true })
      .build();
    expect(def.clearances?.[0]).toMatchObject({ purpose: "mechanical.airflow", fromFloor: true, depthFromFace: true });
  });

  it("allows up to 120-character names on clearance zones, overrides, and part positions", () => {
    const name120 = "A".repeat(120);
    const name121 = "A".repeat(121);
    const def = parts
      .part("Air Handler", { type: "10T", category: "mechanical_equipment" })
      .box({ length: units.in(48), width: units.in(36), height: units.in(48) })
      .clearance({ id: "coil_pull", name: name120, purpose: "mechanical.airflow", face: "left", depth: units.in(48) })
      .build();
    expect(def.clearances?.[0]?.name).toBe(name120);

    expect(() =>
      parts
        .part("Air Handler", { type: "10T", category: "mechanical_equipment" })
        .box({ length: units.in(48), width: units.in(36), height: units.in(48) })
        .clearance({ id: "coil_pull", name: name121, purpose: "mechanical.airflow", face: "left", depth: units.in(48) })
        .build(),
    ).toThrow(PartBuildError);

    expect(clearanceOverrideSchema.safeParse({ name: name120 }).success).toBe(true);
    expect(clearanceOverrideSchema.safeParse({ name: name121 }).success).toBe(false);
    expect(partPositionSchema.safeParse({ id: "open", name: name120, role: "open", envelopes: [] }).success).toBe(true);
    expect(partPositionSchema.safeParse({ id: "open", name: name121, role: "open", envelopes: [] }).success).toBe(false);
  });

  it("lists available clearance purposes when an unknown purpose is used", () => {
    let err: unknown;
    try {
      parts
        .part("Unit", { type: "1", category: "generic" })
        .box({ length: units.in(24), width: units.in(24), height: units.in(24) })
        .clearance({ id: "bad", name: "Unknown zone", purpose: "otherpack.unknown_purpose", face: "front", depth: units.in(24) })
        .build();
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(PartBuildError);
    const msg = (err as Error).message;
    expect(msg).toContain('its purpose "otherpack.unknown_purpose" comes from an add-on this model doesn\'t have');
    expect(msg).toContain("; available: ");
    expect(msg).toContain("service_access");
    expect(msg).toContain("mechanical.airflow");
  });
});

describe("PartBuilder.planSymbol normalization (#654)", () => {
  it("defaults polyline closed to false and normalizes rect min/max to center/size", () => {
    const def = parts
      .part("Diffuser", { type: "24x24", category: "air_terminal" })
      .box({ length: units.in(24), width: units.in(24), height: units.in(6) })
      .planSymbol([
        { kind: "polyline", points: [[-100, 0], [0, 100], [100, 0]], pen: "thin" },
        { kind: "polyline", points: [[-50, -50], [50, -50], [0, 50]], closed: true, pen: "medium" },
        { kind: "rect", min: [-100, -50], max: [300, 150], pen: "medium" },
        { kind: "rect", min: [300, 150], max: [-100, -50], fill: "mask" },
        { kind: "rect", center: [10, 20], size: [40, 60] },
      ])
      .build();

    expect(def.symbol).toEqual([
      { kind: "polyline", points: [[-100, 0], [0, 100], [100, 0]], closed: false, pen: "thin" },
      { kind: "polyline", points: [[-50, -50], [50, -50], [0, 50]], closed: true, pen: "medium" },
      { kind: "rect", center: [100, 50], size: [400, 200], pen: "medium" },
      { kind: "rect", center: [100, 50], size: [400, 200], fill: "mask" },
      { kind: "rect", center: [10, 20], size: [40, 60] },
    ]);
  });
});

describe("documents.formSchedule element / elementId ergonomics (#654)", () => {
  it("accepts elementId string, element { id } handle, and elementId { id } handle", async () => {
    const out = await run(
      defineScript({
        kind: "layout",
        reads: { levels: true, kinds: ["part", "view"] },
        parameters: {},
        run(ctx) {
          const panel = equipment.place(ctx, {
            level: "L1",
            type: "builtin:panelboard-125-208-1ph@3",
            at: { x: units.ft(4), y: units.ft(6) },
            mark: "LP-1",
          });
          const v1 = documents.formSchedule(ctx, { kind: "panel", elementId: panel.id });
          const v2 = documents.formSchedule(ctx, { kind: "panel", element: panel });
          const v3 = documents.formSchedule(ctx, { kind: "panel", elementId: panel });
          ctx.report("views", [v1, v2, v3, panel.id]);
        },
      }),
    );
    expect(out.kind).toBe("edits");
    if (out.kind !== "edits") return;
    const createViews = out.batches
      .flatMap((b) => b.commands)
      .filter((c): c is Extract<Command, { type: "create_view" }> => c.type === "create_view");
    expect(createViews).toHaveLength(3);
    const panelId = (out.report?.[0]?.value as string[])[3];
    for (const cmd of createViews) {
      expect(cmd.props?.formSchedule?.elementId).toBe(panelId);
      expect(cmd.name).toContain("LP-1");
    }
  });

  it("throws a clear ScriptRunError when a bound form schedule omits both element and elementId", async () => {
    await expect(
      run(
        defineScript({
          kind: "layout",
          reads: { levels: true, kinds: ["part", "view"] },
          parameters: {},
          run(ctx) {
            documents.formSchedule(ctx, { kind: "panel" });
          },
        }),
      ),
    ).rejects.toThrow(ScriptRunError);

    await expect(
      run(
        defineScript({
          kind: "layout",
          reads: { levels: true, kinds: ["part", "view"] },
          parameters: {},
          run(ctx) {
            documents.formSchedule(ctx, { kind: "panel" });
          },
        }),
      ),
    ).rejects.toThrow(/element or elementId/);
  });
});

describe("ctx.decisions.record upfront subject validation (#654)", () => {
  it("rejects non-object subjects, invalid kinds, and missing ids for non-model subjects", async () => {
    const badSubjects: unknown[] = [
      "RTU-1",
      null,
      { kind: "equipment", id: "RTU-1" },
      { kind: "element" },
      { kind: "space", id: "   " },
    ];
    for (const bad of badSubjects) {
      const promise = run(
        defineScript({
          kind: "layout",
          reads: { levels: true, kinds: ["part", "determination"] },
          parameters: {},
          run(ctx) {
            ctx.decisions.record({
              subject: bad as RecordDecisionInput["subject"],
              key: "design_basis.note",
              value: "test",
              reasoning: "test",
              decidedBy: "PE",
            });
          },
        }),
      );
      await expect(promise).rejects.toThrow(ScriptRunError);
      await expect(promise).rejects.toThrow(/\{ kind: "space" \| "zone" \| "element" \| "model", id: string \}/);
    }
  });

  it("accepts valid model and element subjects", async () => {
    const out = await run(
      defineScript({
        kind: "layout",
        reads: { levels: true, kinds: ["part", "determination"] },
        parameters: {},
        run(ctx) {
          const d1 = ctx.decisions.record({
            subject: { kind: "model" },
            key: "design_basis.code",
            value: "IMC 2021",
            reasoning: "Project code basis",
            decidedBy: "PE",
          });
          const d2 = ctx.decisions.record({
            subject: { kind: "element", id: "RTU-1" },
            key: "design_basis.curb",
            value: "14 in",
            reasoning: "Roof curb height",
            decidedBy: "PE",
          });
          ctx.report("ids", [d1, d2]);
        },
      }),
    );
    expect(out.kind).toBe("edits");
  });
});

describe("PartBuilder.build() Zod error formatting and kitDeclarations() sync (#654)", () => {
  it("includes the invalid value when typeParams.*.unit fails validation", () => {
    const b = parts.part("Chiller", { type: "50T", category: "mechanical_equipment" });
    b.param("capacity", { label: "Capacity", value: 50, unit: "bogus_unit" as never });
    b.box({ length: units.in(60), width: units.in(36), height: units.in(48) });
    let err: unknown;
    try {
      b.build();
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(PartBuildError);
    const msg = (err as Error).message;
    expect(msg).toContain("typeParams.0.unit");
    expect(msg).toContain('"bogus_unit"');
  });

  it("unwraps schema-2 model validation failures into nested paths instead of bare 'model Invalid input'", () => {
    const b = parts
      .part("Sensor", { type: "1", category: "electrical_device" })
      .box({ length: units.in(4), width: units.in(2), height: units.in(4) })
      .symbol("coarse", { texts: [{ at: [0, 0], text: "", heightMm: 2 }] });
    let err: unknown;
    try {
      b.build();
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(PartBuildError);
    const msg = (err as Error).message;
    expect(msg).toContain("model.symbols.0.texts.0.text");
    expect(msg).not.toMatch(/\bmodel Invalid input\b/);
  });

  it("exposes widened signatures in kitDeclarations()", () => {
    const dts = kitDeclarations();
    expect(dts).toContain("export type PlanSymbolPrimitive =");
    expect(dts).toContain("planSymbol(primitives: readonly PlanSymbolPrimitive[]): PartBuilder");
    expect(dts).toContain('cylinder(spec: { diameter: Length; length?: Length; height?: Length; axis?: "x" | "y" | "z" }');
    expect(dts).toContain("export interface FormScheduleSpec");
    expect(dts).toContain("readonly elementId?: string | { readonly id: string };");
  });
});

describe("defineScript ergonomics (#654)", () => {
  it("defaults omitted reads and parameters to empty objects", async () => {
    const def = defineScript({
      kind: "layout",
      run(ctx) {
        ctx.report("ok", { rev: ctx.model.revision });
      },
    });
    expect(def.manifest.reads).toEqual({});
    expect(def.manifest.parameters).toEqual({});
    const out = await run(def);
    expect(out.report).toEqual([{ label: "ok", value: { rev: expect.any(Number) } }]);
  });

  it("throws a clear ScriptDefinitionError when given a function instead of a spec object", () => {
    expect(() => defineScript((() => {}) as never)).toThrow(/defineScript expects an object .* got function/);
  });
});
