/**
 * @jest-environment node
 *
 * What an apply really does, read from the staged operations and the model
 * they produce (never the script's label): every registered command maps to
 * a consequence family, and the element diff gives the counts, the families
 * and a bounded before → after sample.
 */
import { COMMAND_POINT, builtinPartTypes, commandSchema, DEFAULT_SETTINGS, ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE, ELEMENTS_CREATE_LONG_VALUES_FEATURE, ELEMENT_TYPES_FEATURE, WALLS_TOP_CONSTRAINT_FEATURE, executeCommand, withUpgradePolicy, type BimElement, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { activePackSet } from "@permitzip/bim-kernel/packs";
import example from "../examples/apply-consequences";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import {
  BULK_CHANGE_LIMIT, CONSEQUENCE_FAMILIES, CONSEQUENCE_FAMILY_LABELS, CONSEQUENCE_SAMPLE_ELEMENTS, OPERATION_FAMILIES, applyConsequences, branches, building, consequenceHeading, consequenceLines, consequencePreview, CONSEQUENCES_HEADING, readConsequenceLines,
  defineScript, operationFamily, runScript, scriptCommands, sliceModel, units,
} from "../src";

installFirstPartyAddOns();

const FEATURES = [ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE, ELEMENT_TYPES_FEATURE, ELEMENTS_CREATE_LONG_VALUES_FEATURE, WALLS_TOP_CONSTRAINT_FEATURE];
const TWO_FT_MM = 609.6;
const empty = (): ModelState => ({ modelId: "consequences", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS });

function apply(model: ModelState, command: Command): ModelState {
  const out = withUpgradePolicy(() => true, () => executeCommand(model, command));
  if (!out.ok) throw new Error(out.error.message);
  return out.model;
}

/** Every command the live registry knows: the kernel's own schemas and every add-on command in force. */
function registeredCommandTypes(): string[] {
  const types = new Set<string>();
  for (const option of commandSchema.options) {
    const literal = (option.shape.type as { value?: unknown }).value;
    if (typeof literal === "string") types.add(literal);
  }
  // A claim narrows a kernel command for one kind (`resize_run.duct_segment`): the step is still the kernel's type.
  for (const def of activePackSet().items(COMMAND_POINT)) if (!def.claims) types.add(def.type);
  for (const c of scriptCommands()) types.add(c.type);
  return [...types].sort();
}

/** A level and two 20 ft walls 10 ft apart, saved before the script runs. */
async function twoWalls(): Promise<ModelState> {
  const level = defineScript({
    kind: "layout", reads: { levels: true }, parameters: {},
    run(ctx) {
      const l = building.level(ctx, { name: "Level 1", elevation: units.ft(0) });
      for (const yFt of [0, 10]) building.wall(ctx, { level: l, from: { x: units.ft(0), y: units.ft(yFt) }, to: { x: units.ft(20), y: units.ft(yFt) }, thickness: units.in(6), height: units.ft(9) });
    },
  });
  const out = await runScript(level, { slice: sliceModel(empty(), level.manifest.reads, [], FEATURES), values: {}, scriptHash: "sha256:two-walls" });
  if (out.kind !== "edits") throw new Error("expected edits");
  let model = empty();
  for (const batch of out.batches) model = apply(model, batch);
  return model;
}

const walls = (m: ModelState) => Object.values(m.elements).filter((e): e is Extract<BimElement, { kind: "wall" }> => e.kind === "wall").sort((a, b) => a.start.y - b.start.y);

describe("operation families", () => {
  it("maps every command in the registry, so a new command can't reach an approval unclassified", () => {
    const types = registeredCommandTypes();
    expect(types.length).toBeGreaterThan(200);
    // A failure names the command: add it to OPERATION_FAMILIES in src/consequences.ts with the family of its main consequence.
    expect(types.filter((t) => operationFamily(t) === null)).toEqual([]);
  });

  it("maps only commands that exist and only to known families", () => {
    const types = new Set(registeredCommandTypes());
    expect(Object.keys(OPERATION_FAMILIES).filter((t) => !types.has(t))).toEqual([]);
    for (const family of Object.values(OPERATION_FAMILIES)) expect(CONSEQUENCE_FAMILIES).toContain(family);
    expect(operationFamily("delete_elements")).toBe("delete");
    expect(operationFamily("move_elements")).toBe("geometry");
    expect(operationFamily("set_element_values")).toBe("property");
    expect(operationFamily("lock_elements")).toBe("signoff");
    expect(operationFamily("place_part")).toBe("create");
    expect(operationFamily("struct.save_pad_calc")).toBe("create");
    expect(operationFamily("struct.delete_pad_calc")).toBe("delete");
    expect(operationFamily("not_a_command")).toBeNull();
  });
});

describe("applyConsequences", () => {
  it("reads a move and a delete from the model diff, with before → after values, whatever the label says", async () => {
    const before = await twoWalls();
    const [first, second] = walls(before);
    const moved = apply(before, { type: "move_elements", ids: [first!.id], delta: { x: 0, y: TWO_FT_MM } } as Command);
    const after = apply(moved, { type: "delete_elements", ids: [second!.id], policy: "disconnect" } as Command);
    const c = applyConsequences({ before, after, operations: ["move_elements", "delete_elements"] });
    expect(c).toMatchObject({ added: 0, changed: 1, deleted: 1, deletes: true, exportsFiles: false, bulk: false, signoffs: false });
    expect(c.groups.map((g) => g.family)).toEqual(["delete", "geometry"]);
    const geometry = c.groups.find((g) => g.family === "geometry")!;
    expect(geometry.operations).toEqual([{ type: "move_elements", count: 1 }]);
    // The move reads in the model’s feet and inches; the point fields it describes aren't listed again.
    expect(geometry.sample[0]).toMatchObject({ id: first!.id, kind: "wall", summary: `moved 2'-0" in y` });
    expect((geometry.sample[0]!.fields ?? []).map((f) => f.field)).not.toEqual(expect.arrayContaining(["start"]));
    expect(c.groups[0]).toMatchObject({ family: "delete", elements: 1, sample: [{ id: second!.id, kind: "wall" }] });
    const lines = consequenceLines(c);
    expect(lines[0]).toBe("DELETES 1 element (delete_elements)");
    expect(lines).toContain("Moves, reshapes or resizes: 1 element (move_elements)");
    expect(lines).toContain(`  - wall ${first!.id} moved 2'-0" in y`);
    expect(lines.join("\n")).not.toContain("{");
  });

  it("counts only the net change: a delete staged on an element the run created reads as a staged delete, not a deleted element", async () => {
    const before = empty();
    const after = await twoWalls();
    const c = applyConsequences({ before, after, operations: ["create_level", "create_element", "create_element", "delete_elements"] });
    expect(c).toMatchObject({ added: 3, changed: 0, deleted: 0, deletes: true });
    expect(c.groups.find((g) => g.family === "delete")).toMatchObject({ elements: 0, operations: [{ type: "delete_elements", count: 1 }] });
  });

  it("flags a bulk change, samples a bounded few, and lists exported files and unclassified steps", async () => {
    const before = await twoWalls();
    let after = before;
    for (let i = 0; i < BULK_CHANGE_LIMIT + 1; i++) {
      after = apply(after, { type: "create_level", levelId: `extra-${i}`, name: `Extra ${i}`, elevationMm: 10_000 + i * 3000 } as Command);
    }
    const c = applyConsequences({
      before, after, operations: Array.from({ length: BULK_CHANGE_LIMIT + 1 }, () => "create_level").concat("pack.future_command"),
      exports: [{ target: "ifc", label: "Coordination model", fileName: "model.ifc" }],
    });
    expect(c).toMatchObject({ added: BULK_CHANGE_LIMIT + 1, bulk: true, exportsFiles: true, unmappedOperations: ["pack.future_command"] });
    const create = c.groups.find((g) => g.family === "create")!;
    expect(create.sample).toHaveLength(CONSEQUENCE_SAMPLE_ELEMENTS);
    expect(create.more).toBe(BULK_CHANGE_LIMIT + 1 - CONSEQUENCE_SAMPLE_ELEMENTS);
    expect(c.groups.map((g) => g.family)).toEqual(["export", "create"]);
    const lines = consequenceLines(c);
    expect(lines[0]).toMatch(/^BULK CHANGE: 51 elements at once/);
    expect(lines).toContain("EXPORTS 1 file after saving");
    expect(lines).toContain("  - Coordination model (ifc, model.ifc)");
    expect(lines.at(-1)).toMatch(/can't classify: pack\.future_command/);
    expect(consequenceLines(c, { sample: false }).some((l) => l.startsWith("  - Extra"))).toBe(false);
    expect(consequenceLines(c, { fileLines: ["Export \"Coordination model\" as ifc (whole model)."] })).toContain("  - Export \"Coordination model\" as ifc (whole model).");
    // A screen reads the lines back as families: the bulk line, each heading with its items, the notes, and what follows.
    const read = readConsequenceLines(["land it", CONSEQUENCES_HEADING, ...lines, "It exports files."]);
    expect(read.before).toEqual(["land it"]);
    expect(read.after).toEqual(["It exports files."]);
    expect(read.block?.bulk).toBe(lines[0]);
    expect(read.block?.groups.map((g) => [g.family, g.items.length])).toEqual([["export", 1], ["create", CONSEQUENCE_SAMPLE_ELEMENTS + 1]]);
    expect(read.block?.notes).toEqual([lines.at(-1)]);
    expect(readConsequenceLines(["no heading"])).toEqual({ before: ["no heading"], block: null, after: [] });
    // Every family's heading reads back as that family, with elements or not.
    for (const family of CONSEQUENCE_FAMILIES) for (const elements of [0, 2]) {
      const heading = consequenceHeading({ family, label: CONSEQUENCE_FAMILY_LABELS[family], elements, operations: [{ type: "x", count: 1 }], ...(family === "export" ? { files: ["a", "b"] } : {}), sample: [], more: 0 });
      expect(readConsequenceLines([CONSEQUENCES_HEADING, heading]).block?.groups[0]?.family).toBe(family);
    }
    // A preview carries the same reading compactly: counts, flags, elements per family and the lines.
    expect(consequencePreview(c)).toEqual({
      added: BULK_CHANGE_LIMIT + 1, changed: 0, deleted: 0, deletes: false, exportsFiles: true, bulk: true,
      families: { export: 1, create: BULK_CHANGE_LIMIT + 1 }, lines, unmappedOperations: ["pack.future_command"],
    });
  });

  it("puts a changed lock in the sign-off family and an ordinary value in the property family", async () => {
    const before = await twoWalls();
    const [first, second] = walls(before);
    const level = Object.values(before.elements).find((e) => e.kind === "level")!;
    const renamed = apply(before, { type: "update_level", levelId: level.id, name: "Ground" } as Command);
    const after = apply(renamed, { type: "lock_elements", elementIds: [first!.id], state: "existing", reason: "Surveyed" } as Command);
    const c = applyConsequences({ before, after, operations: ["lock_elements", "update_level"] });
    // Renaming the level also rewrites the partition of each wall on it: the diff shows that side effect, a label wouldn't.
    expect(c).toMatchObject({ changed: 3, signoffs: true, deletes: false });
    expect(c.groups.find((g) => g.family === "signoff")).toMatchObject({ elements: 1, sample: [{ id: first!.id, kind: "wall" }] });
    expect(c.groups.find((g) => g.family === "property")).toMatchObject({
      elements: 2, operations: [{ type: "update_level", count: 1 }],
      sample: [
        { id: level.id, kind: "level", name: "Ground", fields: [{ field: "name", before: '"Level 1"', after: '"Ground"' }] },
        { id: second!.id, kind: "wall", fields: [{ field: "partition.level", before: '"Level 1"', after: '"Ground"' }] },
      ],
    });
  });

  it("is the same reading inside a script: ctx.consequences() sees the staged steps against the slice", async () => {
    const before = await twoWalls();
    const [first, second] = walls(before);
    const script = defineScript({
      kind: "layout", reads: { levels: true, kinds: ["wall"] }, parameters: {},
      run(ctx) {
        ctx.label("Tidy up");
        ctx.edit({ type: "move_elements", ids: [first!.id], delta: { x: 0, y: TWO_FT_MM } });
        ctx.edit({ type: "delete_elements", ids: [second!.id], policy: "disconnect" });
        ctx.report("consequences", ctx.consequences());
      },
    });
    const out = await runScript(script, { slice: sliceModel(before, script.manifest.reads, [], FEATURES), values: {}, scriptHash: "sha256:consequences" });
    if (out.kind !== "edits") throw new Error("expected edits");
    const reported = out.report?.find((r) => r.label === "consequences")?.value as ReturnType<typeof applyConsequences>;
    expect(reported).toMatchObject({ added: 0, changed: 1, deleted: 1, deletes: true });
    expect(reported.groups.map((g) => g.family)).toEqual(["delete", "geometry"]);
  });
});

describe("visible consequences", () => {
  const record = (id: string, fields: Record<string, unknown>) => ({ id, version: 1, kind: "wall", ...fields }) as unknown as BimElement;
  const model = (elements: Record<string, BimElement>) => ({ settings: DEFAULT_SETTINGS, elements });
  it("counts tombstones as deletes and restores as additions, without sampling records outside the preview", () => {
    const a = record("a", { name: "Removed" });
    const b = record("b", { name: "Restored" });
    const hidden = record("outside", { name: "Hidden detail" });
    const c = applyConsequences({
      before: model({ a, b: record("b", { deleted: true }), outside: hidden }),
      after: model({ a: record("a", { deleted: true }), b }),
      operations: ["delete_elements", "restore_document_elements"],
      previewedElements: { a, b },
    });
    expect(c).toMatchObject({ deleted: 2, added: 1, changed: 0, deletes: true });
    expect(c.groups[0]).toMatchObject({ family: "delete", sample: [{ id: "a" }], more: 1 });
    expect(JSON.stringify(c)).not.toMatch(/outside|Hidden detail/);
  });

  it("keeps party and legacy private notes out of samples, even if they are the only changed fields", () => {
    const decision = (text: string, status: string) => record("d", { kind: "determination", determination: {
      privateNote: text, privateNotes: [{ partyId: "company", text }], status,
    } });
    for (const status of ["proposed", "accepted"]) {
      const c = applyConsequences({
        before: model({ d: decision("secret-before", "proposed") }), after: model({ d: decision("secret-after", status) }),
        operations: ["set_record_notes"],
      });
      expect(c.changed).toBe(1);
      expect(JSON.stringify(c)).not.toMatch(/secret-|company|privateNote/);
      if (status === "accepted") expect(consequenceLines(c).join(" ")).toContain("accepted");
    }
  });
});

describe("readable samples", () => {
  const record = (id: string, fields: Record<string, unknown>) => ({ id, version: 1, kind: "wall", ...fields }) as unknown as BimElement;
  const model = (elements: Record<string, BimElement>) => ({ settings: { ...DEFAULT_SETTINGS, unitSystem: "metric" as const }, elements });
  const wall = (start: { x: number; y: number }, end: { x: number; y: number }, extra: Record<string, unknown> = {}) =>
    ({ start, end, placement: { kind: "line", start, end, endOffsetMm: 0 }, ...extra });
  const sampleLine = (before: Record<string, unknown>, after: Record<string, unknown>, operation = "move_elements") => {
    const c = applyConsequences({ before: model({ w: record("w", before) }), after: model({ w: record("w", { ...after, version: 2 }) }), operations: [operation] });
    const lines = consequenceLines(c);
    expect(lines.join("\n")).not.toMatch(/[{}]/);
    return { c, line: lines.find((l) => l.startsWith("  - wall w")) ?? "" };
  };

  it("says a move in words, along one axis or both, in mm to 0.1", () => {
    expect(sampleLine(wall({ x: 14326, y: 8534 }, { x: 14326, y: 12000 }), wall({ x: 14935.6, y: 8534 }, { x: 14935.6, y: 12000 })).line)
      .toBe("  - wall w moved 609.6 mm in x");
    expect(sampleLine(wall({ x: 0, y: 0 }, { x: 1000, y: 0 }), wall({ x: 300.04, y: -150 }, { x: 1300.04, y: -150 })).line)
      .toBe("  - wall w moved by (300 mm, -150 mm)");
  });

  it("says a turn in degrees, and a line's resize as its new length", () => {
    expect(sampleLine(wall({ x: 0, y: 0 }, { x: 2000, y: 0 }), wall({ x: 1000, y: -1000 }, { x: 1000, y: 1000 }), "rotate_elements").line)
      .toBe("  - wall w rotated 90°");
    expect(sampleLine(wall({ x: 0, y: 0 }, { x: 2000, y: 0 }), wall({ x: 0, y: 0 }, { x: 0, y: -2000 }), "rotate_elements").line)
      .toBe("  - wall w rotated -90° about its start");
    expect(sampleLine(wall({ x: 14326, y: 8534 }, { x: 20422, y: 8534 }), wall({ x: 14326, y: 8534 }, { x: 21031.6, y: 8534 }), "resize_stretch").line)
      .toBe("  - wall w resized: length 6 096 mm → 6 705.6 mm (end moved 609.6 mm in x)");
  });

  it("describes the real part rotation across zero, with and without a change of position", () => {
    const diffuser = builtinPartTypes().find((entry) => entry.definition.category === "air_terminal");
    if (!diffuser) throw new Error("No air terminal in the sample library");
    const level = apply(empty(), { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 } as Command);
    const before = apply(level, {
      type: "place_part", partId: "part-1", typeId: diffuser.id, partType: diffuser.definition,
      levelId: "L1", position: { x: 609.6, y: 0 }, rotationDeg: 350, offsetMm: 2743, values: { airflow: 180 },
    } as Command);
    const rotated = apply(before, { type: "rotate_elements", ids: ["part-1"], angleDeg: 20 } as Command);
    const moved = apply(rotated, { type: "rotate_elements", ids: ["part-1"], angleDeg: -90, about: { x: 0, y: 0 } } as Command);
    const read = (start: ModelState, end: ModelState) =>
      applyConsequences({ before: start, after: end, operations: ["rotate_elements"] }).groups[0]?.sample[0]?.summary;
    expect(read(before, rotated)).toBe("rotated 20°");
    expect(read(rotated, moved)).toBe(`rotated -90° and moved by (-2'-0", -2'-0")`);
  });

  it("measures placement-only lines in three dimensions and does not call a resize a pure turn", () => {
    const placed = (x: number, y: number, dz = 0) => ({
      placement: { kind: "line", start: { x: 0, y: 0 }, end: { x, y }, startOffsetMm: 0, endOffsetMm: dz },
    });
    expect(sampleLine(placed(300, 0), placed(300, 0, 400)).line)
      .toBe("  - wall w resized: length 300 mm → 500 mm (end moved 400 mm in z)");
    expect(sampleLine(placed(300, 0), placed(0, 300.2)).line)
      .toContain("resized: length 300 mm → 300.2 mm");
    expect(sampleLine(placed(300, 0), placed(0, 300)).line)
      .toBe("  - wall w rotated 90° about its start");
  });

  it("keeps changed dimensions separate from movement for viewports, columns and components", () => {
    for (const kind of ["viewport", "column", "component"]) {
      const item = (x: number) => model({ w: record("w", { kind, center: { x: 50, y: 50 }, size: { x, y: 150 } }) });
      const result = applyConsequences({ before: item(200), after: item(300), operations: ["resize_viewport"] });
      const lines = consequenceLines(result).join("\n");
      expect(lines).toContain("size (200 mm, 150 mm) → (300 mm, 150 mm)");
      expect(lines).not.toContain("moved");
    }
  });

  it("names the moving holes when a slab's outline stays fixed", () => {
    const outline = [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 2000 }, { x: 0, y: 2000 }];
    const slab = (x: number) => model({ s: record("s", {
      kind: "slab", outline, placement: { kind: "area", outline,
        holes: [[{ x, y: 200 }, { x, y: 300 }, { x: x + 100, y: 300 }, { x: x + 100, y: 200 }]],
      },
    }) });
    const result = applyConsequences({ before: slab(100), after: slab(1100), operations: ["set_element_placement"] });
    expect(consequenceLines(result)).toContain("  - slab s placement.holes moved 1 000 mm in x");
  });

  it("uses a sloped beam's actual length when the plan endpoints change", () => {
    const beam = (x: number) => {
      const start = { x: 0, y: 0 };
      const end = { x, y: 0 };
      return model({ b: record("b", { kind: "beam", start, end,
        placement: { kind: "line", start, end, startOffsetMm: 500, endOffsetMm: 1500 },
      }) });
    };
    const result = applyConsequences({ before: beam(3000), after: beam(4000), operations: ["resize_stretch"] });
    expect(consequenceLines(result)).toContain("  - beam b resized: length 3 162.3 mm → 4 123.1 mm (end moved 1 000 mm in x)");
  });

  it("keeps an independently moved tag beside the line turn and shows explicit angle changes", () => {
    const before = wall({ x: 0, y: 0 }, { x: 2000, y: 0 }, { tagAt: { x: 10, y: 20 } });
    const after = wall({ x: 2000, y: 2000 }, { x: 2000, y: 0 }, { tagAt: { x: 20, y: 20 } });
    expect(sampleLine(before, after).line)
      .toBe("  - wall w rotated -90° about its end; tagAt (10 mm, 20 mm) → (20 mm, 20 mm)");
    expect(sampleLine({ rotationDeg: 350 }, { rotationDeg: 10 }).line).toContain("rotationDeg 350° → 10°");
  });

  it("keeps distinct point fields, approval flags and added empty records visible", () => {
    const p = { x: 20, y: 10 };
    const changed = sampleLine({ start: p }, { end: { x: 30, y: 10 } }).line;
    expect(changed).not.toContain("moved");
    expect(changed).toContain("start (20 mm, 10 mm) → (none)");
    const lock = sampleLine({ anchor: { ...p, locked: false } }, { anchor: { ...p, locked: true } });
    expect(lock.c.signoffs).toBe(true);
    expect(lock.line).toContain("anchor.locked false → true");
    expect(sampleLine({}, { settings: {} }).line).toContain("changed: settings");
  });

  it("lists other changed fields beside the move: plain values before → after, records by name only", () => {
    const { c, line } = sampleLine(
      wall({ x: 0, y: 0 }, { x: 1000, y: 0 }, { heightMm: 2743.2, tags: ["a"], partition: { level: "Level 1" } }),
      wall({ x: 0, y: 500 }, { x: 1000, y: 500 }, { heightMm: 3048, tags: ["a", "b"], partition: { level: "Ground" } }),
    );
    expect(line).toBe('  - wall w moved 500 mm in y; heightMm 2 743.2 mm → 3 048 mm; partition.level "Level 1" → "Ground"; changed: tags');
    const sample = c.groups.find((g) => g.family === "geometry")!.sample[0]!;
    expect(sample.fields).toContainEqual({ field: "tags", before: "1 item", after: "2 items", shape: "object" });
  });

  it("names a changed record or list it can't put in words, and shows a lone point as (x, y)", () => {
    expect(sampleLine({ boundary: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }] }, { boundary: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }] }, "set_element_placement").line)
      .toBe("  - wall w reshaped (3 points → 4)");
    expect(sampleLine({ style: { pattern: ["dash", 2] } }, { style: { pattern: ["dot", 1] } }, "set_parameters").line)
      .toBe("  - wall w: changed: style.pattern");
    const point = applyConsequences({ before: model({ w: record("w", { label: { at: { x: 1, y: 2 } } }) }), after: model({ w: record("w", { label: { at: { x: 1, y: 2 } }, anchor: { x: 5, y: 6 } }) }), operations: ["set_element_anchor"] });
    expect(point.groups[0]!.sample[0]).toMatchObject({ fields: [{ field: "anchor", before: "(none)", after: "(5 mm, 6 mm)", shape: "point" }] });
    expect(consequenceLines(point)).toContain("  - wall w: anchor (none) → (5 mm, 6 mm)");
    expect(sampleLine(wall({ x: 0, y: 0 }, { x: 1000, y: 0 }, { tagAt: { x: 500, y: 200 } }), wall({ x: 0, y: 0 }, { x: 1000, y: 0 }, { tagAt: { x: 500, y: 450 } }), "move_tag").line)
      .toBe("  - wall w tagAt moved 250 mm in y");
  });

  it("never prints raw object JSON in any family's sample", () => {
    const c = applyConsequences({
      before: model({
        g: record("g", wall({ x: 0, y: 0 }, { x: 1000, y: 0 })),
        p: record("p", { meta: { a: { b: { c: { d: 1 } } } }, values: { cfg: { mode: "x" } } }),
        s: record("s", { locks: { state: "none" } }),
      }),
      after: model({
        g: record("g", { ...wall({ x: 100, y: 0 }, { x: 1100, y: 0 }), version: 2 }),
        p: record("p", { meta: { a: { b: { c: { d: 2 } } } }, values: { cfg: { mode: "y" } }, version: 2 }),
        s: record("s", { locks: { state: "existing", by: { user: "u" } }, version: 2 }),
      }),
      operations: ["move_elements", "set_parameters", "lock_elements"],
    });
    expect(c.groups.map((g) => g.family)).toEqual(["signoff", "geometry", "property"]);
    const text = consequenceLines(c).join("\n");
    expect(text).not.toMatch(/[{}]/);
    expect(JSON.stringify(c.groups.flatMap((g) => g.sample.flatMap((s) => (s.fields ?? []).flatMap((f) => [f.before, f.after]))))).not.toMatch(/[{}]/);
    expect(text).toContain("wall g moved 100 mm in x");
    expect(text).toContain("changed: meta.a.b");
    expect(text).toContain('locks.state "none" → "existing"');
  });
});

it("does not promise zero deletions for a discard the host has yet to resolve", async () => {
  const script = defineScript({
    kind: "layout", reads: { levels: true }, parameters: {},
    run(ctx) {
      branches.discardChanges(ctx, { ids: ["branch-only"] });
      ctx.report("Consequences", ctx.consequences());
    },
  });
  await expect(runScript(script, { slice: sliceModel(empty(), script.manifest.reads, [], FEATURES), values: {}, scriptHash: "sha256:discard" }))
    .rejects.toThrow("review the host preview");
});

it("does not rework project walls simply because their coordinates match the example", async () => {
  const existing = await twoWalls();
  const output = await runScript(example, {
    slice: sliceModel(existing, example.manifest.reads, [], FEATURES),
    values: { rework: true }, scriptHash: "sha256:foreign-walls",
  });
  expect(output).toMatchObject({ kind: "edits", steps: 0, batches: [] });
  expect(output.report?.[0]?.value).toContain("Draw the two sample walls");
});
