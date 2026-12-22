/**
 * @jest-environment node
 *
 * A discipline id written in other words (`structural` for `structure`) is
 * refused by every writer with the closest real ids and the list it may
 * store, and sheets follow the same writer rule as views. Fails on the kernel
 * before: a view's refusal said only "Structural isn't a discipline this model
 * knows", and a sheet stored `structural` (or any text) without a word.
 */
import { commandSchema, DEFAULT_SETTINGS, DISCIPLINE_POINT, disciplineWriteProblem, executeCommand, nearDisciplineIds, withUpgradePolicy, writableDisciplineIds, type DisciplineDef, type ModelState, type Sheet } from "../src";
import { contribute, definePack, PackSet, withPackSet } from "../src/packs";

function model(): ModelState {
  const empty: ModelState = { modelId: "discipline-ids", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const r = executeCommand(empty, commandSchema.parse({ type: "create_level", levelId: "lvl-1", name: "L1", elevationMm: 0 }));
  if (!r.ok) throw new Error(r.error.message);
  return r.model;
}

function run(head: ModelState, command: unknown) {
  const parsed = commandSchema.safeParse(command);
  if (!parsed.success) return { ok: false as const, message: parsed.error.issues[0]?.message ?? "unparsed", at: "parse" as const };
  const r = withUpgradePolicy(() => true, () => executeCommand(head, parsed.data));
  return r.ok ? { ok: true as const, model: r.model } : { ok: false as const, message: r.error.message, at: "execute" as const };
}

function ok(r: ReturnType<typeof run>): ModelState {
  if (!r.ok) throw new Error(`${r.at}: ${r.message}`);
  return r.model;
}

describe("discipline ids: near matches in refusals", () => {
  it("names the closest ids for another word ending, a short form, other case and a typo", () => {
    expect(nearDisciplineIds("structural")).toEqual(["structure"]);
    expect(nearDisciplineIds("architectural")).toEqual(["architecture"]);
    expect(nearDisciplineIds("Structure")).toEqual(["structure"]);
    expect(nearDisciplineIds("Fire Protection")).toEqual(["fire_protection"]);
    expect(nearDisciplineIds("mech")).toEqual(["mechanical", "mechanical.automation"]);
    expect(nearDisciplineIds("Building Automation")).toEqual(["mechanical.automation"]);
    expect(nearDisciplineIds("electircal")).toEqual(["electrical"]);
    expect(nearDisciplineIds("plumb")).toEqual(["plumbing"]);
    // Unrelated words get no guess.
    expect(nearDisciplineIds("landscape")).toEqual([]);
    expect(nearDisciplineIds("")).toEqual([]);
  });

  it("lists what the model may store, registered add-on rows included", () => {
    const ids = writableDisciplineIds();
    for (const id of ["architecture", "structure", "civil", "mechanical", "plumbing", "electrical", "fire_protection", "general"]) expect(ids).toContain(id);
    expect(ids).not.toContain("structural");
    const VT: DisciplineDef = { id: "vt.elevators", label: "Elevators", display: { colour: "#0f766e" } };
    const pack = definePack({ id: "vt", name: "Vertical transportation (test)", version: "1.0.0", kernel: "^1.5.0" }, [contribute(DISCIPLINE_POINT, [VT])]);
    withPackSet(PackSet.create([pack]), () => {
      expect(writableDisciplineIds()).toContain("vt.elevators");
      // A label in words reaches the add-on's id.
      expect(nearDisciplineIds("elevators")).toEqual(["vt.elevators"]);
    });
  });

  it("the writer's refusal names the id, the near match and the list; a known id still passes", () => {
    const problem = disciplineWriteProblem("structural") ?? "";
    expect(problem).toMatch(/^Structural \("structural"\) isn't a discipline this model knows\. Did you mean "structure"\? Disciplines here: architecture, structure, /);
    expect(disciplineWriteProblem("Structural")).toMatch(/^"Structural" isn't a discipline id \(lower case letters, digits, _ \. :\)\. Did you mean "structure"\? Disciplines here: /);
    expect(disciplineWriteProblem("structure")).toBeNull();
    // The add-on and firm refusals keep their own words.
    expect(disciplineWriteProblem("vt.elevators")).toBe("Elevators comes from the vt add-on, which this model doesn't use. Turn that add-on on for this model first");
  });
});

describe("discipline ids: views and sheets follow one writer rule", () => {
  it("a view with `structural` is refused, naming `structure`; `structure` is stored", () => {
    const head = model();
    const refused = run(head, { type: "create_view", viewId: "v-s", name: "Framing", viewType: "floor_plan", props: { level: "L1", discipline: "structural" } });
    expect(refused).toMatchObject({ ok: false, at: "execute" });
    expect(refused.ok ? "" : refused.message).toContain('Did you mean "structure"?');
    const saved = ok(run(head, { type: "create_view", viewId: "v-s", name: "Framing", viewType: "floor_plan", props: { level: "L1", discipline: "structure" } }));
    expect(saved.elements["v-s"]?.partition?.discipline).toBe("structure");
  });

  it("a sheet with `structural` is refused the same way, on create and on change; a registered id and clearing still work", () => {
    const head = model();
    const refused = run(head, { type: "create_sheet", sheetId: "s-1", number: "S-101", name: "Framing plan", discipline: "structural" });
    expect(refused).toMatchObject({ ok: false, at: "execute" });
    expect(refused.ok ? "" : refused.message).toContain('Did you mean "structure"?');

    let m = ok(run(head, { type: "create_sheet", sheetId: "s-1", number: "S-101", name: "Framing plan", discipline: "structure" }));
    expect((m.elements["s-1"] as Sheet).props?.discipline).toBe("structure");
    const changed = run(m, { type: "set_sheet_properties", sheetId: "s-1", discipline: "Structural Plans" });
    expect(changed).toMatchObject({ ok: false, at: "execute" });
    expect(changed.ok ? "" : changed.message).toContain('Did you mean "structure"?');
    m = ok(run(m, { type: "set_sheet_properties", sheetId: "s-1", discipline: "mechanical" }));
    expect((m.elements["s-1"] as Sheet).props?.discipline).toBe("mechanical");
    m = ok(run(m, { type: "set_sheet_properties", sheetId: "s-1", discipline: null }));
    expect((m.elements["s-1"] as Sheet).props?.discipline).toBeUndefined();
  });

  it("writes model-specific firm and add-on ids only while registered, and still edits sheets after removal", () => {
    const company: DisciplineDef = { id: "firm:custom", label: "Custom", display: { colour: "#345678" } };
    const lifts: DisciplineDef = { id: "vt.lifts", label: "Lifts", display: { colour: "#345678" } };
    const pack = definePack({ id: "vt", name: "Lifts", version: "1.0.0", kernel: "^1.5.0" }, [contribute(DISCIPLINE_POINT, [lifts])]);
    const set = PackSet.create([pack], { firm: [contribute(DISCIPLINE_POINT, [company])] });
    for (const { id } of [company, lifts]) {
      const head = model();
      const create = { type: "create_sheet", sheetId: "s", number: "X-101", name: "Custom", discipline: id };
      expect(run(head, create).ok).toBe(false);
      const saved = withPackSet(set, () => ok(run(head, create)));
      const edited = ok(run(saved, { type: "set_sheet_properties", sheetId: "s", name: "Retitled", discipline: id }));
      expect(edited.elements["s"]).toMatchObject({ title: "Retitled", props: { discipline: id } });
    }
  });

  it("a sheet saved earlier with free text keeps it and still edits; only a new value is checked", () => {
    let m = ok(run(model(), { type: "create_sheet", sheetId: "s-old", number: "S-201", name: "Old framing" }));
    const sheet = m.elements["s-old"] as Sheet;
    // As stored by an older writer that took any text.
    m = { ...m, elements: { ...m.elements, "s-old": { ...sheet, props: { ...sheet.props, discipline: "structural" } } } };
    // The editor's sheet dialog sends the stored discipline back with every edit.
    m = ok(run(m, { type: "set_sheet_properties", sheetId: "s-old", name: "Old framing, Level 1", discipline: "structural" }));
    expect((m.elements["s-old"] as Sheet).title).toBe("Old framing, Level 1");
    expect((m.elements["s-old"] as Sheet).props?.discipline).toBe("structural");
    m = ok(run(m, { type: "set_sheet_properties", sheetId: "s-old", discipline: "structure" }));
    expect((m.elements["s-old"] as Sheet).props?.discipline).toBe("structure");
  });
});
