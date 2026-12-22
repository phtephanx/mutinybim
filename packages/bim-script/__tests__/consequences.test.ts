/**
 * @jest-environment node
 *
 * What an apply really does, read from the staged operations and the model
 * they produce (never the script's label): every registered command maps to
 * a consequence family, and the element diff gives the counts, the families
 * and a bounded before → after sample.
 */
import { COMMAND_POINT, commandSchema, DEFAULT_SETTINGS, ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE, ELEMENTS_CREATE_LONG_VALUES_FEATURE, ELEMENT_TYPES_FEATURE, WALLS_TOP_CONSTRAINT_FEATURE, executeCommand, withUpgradePolicy, type BimElement, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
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
    expect(geometry.sample[0]).toMatchObject({ id: first!.id, kind: "wall" });
    expect(geometry.sample[0]!.fields!.map((f) => f.field)).toEqual(expect.arrayContaining(["start", "end"]));
    const start = geometry.sample[0]!.fields!.find((f) => f.field === "start")!;
    expect(start.before).toContain(`"y":0`);
    expect(start.after).toContain(`"y":${TWO_FT_MM}`);
    expect(c.groups[0]).toMatchObject({ family: "delete", elements: 1, sample: [{ id: second!.id, kind: "wall" }] });
    const lines = consequenceLines(c);
    expect(lines[0]).toBe("DELETES 1 element (delete_elements)");
    expect(lines).toContain("Moves, reshapes or resizes: 1 element (move_elements)");
    expect(lines.join("\n")).toContain("start {");
    expect(lines.join("\n")).toContain("→");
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
        { id: second!.id, kind: "wall", fields: [{ field: "partition", before: expect.stringContaining('"level":"Level 1"'), after: expect.stringContaining('"level":"Ground"') }] },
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
