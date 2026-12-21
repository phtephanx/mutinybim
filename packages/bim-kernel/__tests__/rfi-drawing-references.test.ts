/** @jest-environment node */
/**
 * An RFI (a native question) that names the drawing it is about: `anchor.documentRefs`, written by `add_question` and
 * `edit_question`. Original limitation (fails on main): the field was reserved and no command wrote it, and the sheet's
 * linked-records lookup (`coordinationRecordsForSheet`, documented as including records "anchored directly to the
 * sheet") read a `sheetId` field that no anchor has, so an RFI about a sheet showed on it only by luck of an element.
 */
import { QUESTION_DOCUMENT_REFS_FEATURE, asElementId, commandSchema, coordinationRecordsForSheet, drawingRefsOfRecord, executeCommand, planCommit, questionsIn, type Command, type Changeset, type ModelState, withUpgradePolicy } from "../src";
import { createDemoModel } from "@permitzip/bim-pack-mechanical/seed";

const actor = { id: "avery", name: "Avery", kind: "human" as const };
let CURRENT: (f: string) => boolean = () => true;
const NOW = () => "2026-12-21T00:00:00.000Z";

function withSheets(): ModelState {
  let m: ModelState = createDemoModel("rfi-docs");
  const commands = [
    { type: "create_sheet", sheetId: "sheet-x1", number: "X-1", name: "Detail sheet", discipline: "structure", group: "Structural", sortOrder: 1 },
    { type: "create_sheet", sheetId: "sheet-x2", number: "X-2", name: "Other sheet", discipline: "structure", group: "Structural", sortOrder: 2 },
    { type: "create_view", viewId: "view-x1", name: "A detail", viewType: "floor_plan", props: { level: "Level 1", scale: 96 } },
    { type: "place_viewport", viewportId: "vp-x1", sheetId: "sheet-x1", viewId: "view-x1", center: { x: 100, y: 100 } },
  ];
  for (const c of commands) {
    const r = executeCommand(m, commandSchema.parse(c));
    if (!r.ok) throw new Error(r.error.message);
    m = r.model;
  }
  return m;
}
/** Decided as a host whose peers all read this release (`questions:document_refs` included). */
const run = (m: ModelState, c: unknown) => withUpgradePolicy(CURRENT, () => executeCommand(m, commandSchema.parse(c)));
const must = (m: ModelState, c: unknown): ModelState => {
  const r = run(m, c);
  if (!r.ok) throw new Error(r.error.message);
  return r.model;
};
const ask = (m: ModelState, anchor: Record<string, unknown>, id = "q1") => must(m, { type: "add_question", questions: [{ questionId: id, number: "RFI-1", text: "See the detail.", askOf: "EOR", anchor }] });

describe("RFI drawing references", () => {
  it("stores the sheets, views and details an RFI names, and reads them back", () => {
    const m = ask(withSheets(), { elementIds: ["sd-1"], documentRefs: [{ kind: "sheet", id: "sheet-x1" }, { kind: "detail", id: "sheet-x1", detail: "4" }, { kind: "view", id: "view-x1" }] });
    const q = questionsIn(m.elements)[0]!;
    expect(drawingRefsOfRecord(q)).toEqual([{ kind: "sheet", id: "sheet-x1" }, { kind: "detail", id: "sheet-x1", detail: "4" }, { kind: "view", id: "view-x1" }]);
    expect(q.anchor.elementIds).toEqual(["sd-1"]);
  });

  it("shows the RFI on the sheet it names, and on the sheet that carries a view it names", () => {
    const named = ask(withSheets(), { elementIds: ["sd-1"], documentRefs: [{ kind: "sheet", id: "sheet-x2" }] });
    expect(coordinationRecordsForSheet(named, "sheet-x2")?.questions.map((r) => r.numberOrTitle)).toContain("RFI-1");
    const viaView = ask(withSheets(), { elementIds: ["sd-1"], documentRefs: [{ kind: "view", id: "view-x1" }] });
    expect(coordinationRecordsForSheet(viaView, "sheet-x1")?.questions.map((r) => r.numberOrTitle)).toContain("RFI-1");
    // A sheet it doesn't name doesn't list it on the strength of the reference.
    expect(coordinationRecordsForSheet(viaView, "sheet-x2")?.questions.map((r) => r.numberOrTitle) ?? []).not.toContain("RFI-1");
  });

  it("refuses a reference that isn't what it says, a detail with no mark, and a missing document, changing nothing", () => {
    const m = withSheets();
    expect(run(m, { type: "add_question", questions: [{ questionId: "q1", text: "x", askOf: "EOR", anchor: { elementIds: ["sd-1"], documentRefs: [{ kind: "sheet", id: "view-x1" }] } }] })).toMatchObject({ ok: false });
    expect(run(m, { type: "add_question", questions: [{ questionId: "q1", text: "x", askOf: "EOR", anchor: { elementIds: ["sd-1"], documentRefs: [{ kind: "sheet", id: "nope" }] } }] })).toMatchObject({ ok: false });
    expect(run(m, { type: "add_question", questions: [{ questionId: "q1", text: "x", askOf: "EOR", anchor: { elementIds: ["sd-1"], documentRefs: [{ kind: "detail", id: "sheet-x1" }] } }] })).toMatchObject({ ok: false });
    expect(run(m, { type: "add_question", questions: [{ questionId: "q1", text: "x", askOf: "EOR", anchor: { elementIds: ["sd-1"], documentRefs: [{ kind: "sheet", id: "sheet-x1", detail: "4" }] } }] })).toMatchObject({ ok: false });
    expect(questionsIn(m.elements)).toHaveLength(0);
  });

  it("preserves distinct detail IDs and marks containing colons while removing duplicate references", () => {
    const model = must(withSheets(), { type: "create_sheet", sheetId: "sheet-x1:A", number: "X-3", name: "Additional details" });
    const first = { kind: "detail", id: "sheet-x1", detail: "A:4" };
    const second = { kind: "detail", id: "sheet-x1:A", detail: "4" };
    const m = ask(model, { elementIds: ["sd-1"], documentRefs: [first, second, first] });
    expect(drawingRefsOfRecord(questionsIn(m.elements)[0]!)).toEqual([first, second]);
  });

  it("refuses new drawing references to soft-deleted sheets and views without losing the existing pin", () => {
    const live = ask(withSheets(), { elementIds: ["sd-1"] });
    for (const [kind, id] of [["sheet", "sheet-x1"], ["view", "view-x1"]] as const) {
      const target = live.elements[id];
      if (target?.kind !== kind) throw new Error("Missing test drawing");
      const m = { ...live, elements: { ...live.elements, [id]: { ...target, deleted: true as const } } };
      const anchor = { elementIds: ["sd-1"], documentRefs: [{ kind, id }] };
      expect(run(m, { type: "edit_question", questionId: "q1", anchor })).toMatchObject({ ok: false, error: { code: "element_not_found" } });
      expect(questionsIn(m.elements)[0]?.anchor).toEqual({ elementIds: ["sd-1"] });
    }
  });

  it("an RFI is still pinned to the model: drawing references alone are not an anchor", () => {
    expect(run(withSheets(), { type: "add_question", questions: [{ questionId: "q1", text: "x", askOf: "EOR", anchor: { documentRefs: [{ kind: "sheet", id: "sheet-x1" }] } }] })).toMatchObject({ ok: false });
  });

  it("an anchor edit keeps the references unless it states them, and an empty list clears them", () => {
    let m = ask(withSheets(), { elementIds: ["sd-1"], documentRefs: [{ kind: "sheet", id: "sheet-x1" }] });
    m = must(m, { type: "edit_question", questionId: "q1", text: "See the revised detail.", anchor: { elementIds: ["sd-1"] } });
    expect(drawingRefsOfRecord(questionsIn(m.elements)[0]!)).toEqual([{ kind: "sheet", id: "sheet-x1" }]);
    m = must(m, { type: "edit_question", questionId: "q1", anchor: { elementIds: ["sd-1"], documentRefs: [{ kind: "sheet", id: "sheet-x2" }] } });
    expect(drawingRefsOfRecord(questionsIn(m.elements)[0]!)).toEqual([{ kind: "sheet", id: "sheet-x2" }]);
    m = must(m, { type: "edit_question", questionId: "q1", anchor: { elementIds: ["sd-1"], documentRefs: [] } });
    expect(drawingRefsOfRecord(questionsIn(m.elements)[0]!)).toEqual([]);
    expect(questionsIn(m.elements)[0]!.anchor).not.toHaveProperty("documentRefs");
  });

  it("is stored without any marker, survives a JSON round trip, and undoes in one step", () => {
    const m0 = withSheets();
    const command: Command = commandSchema.parse({ type: "add_question", questions: [{ questionId: "q1", number: "RFI-1", text: "See the detail.", askOf: "EOR", anchor: { elementIds: ["sd-1"], documentRefs: [{ kind: "sheet", id: "sheet-x1" }] } }] });
    const d = withUpgradePolicy(() => true, () => planCommit(m0, [], { idempotencyKey: "k1", baseRevision: m0.revision, actor, command }, NOW));
    if (!d.ok) throw new Error(d.error.message);
    const q = questionsIn(d.model.elements)[0]!;
    expect(JSON.stringify(q.anchor)).not.toContain("__documentRefsGiven");
    expect(questionsIn(JSON.parse(JSON.stringify(d.model)).elements)[0]!.anchor).toEqual(q.anchor);
    const history: Changeset[] = [d.changeset];
    const u = planCommit(d.model, [], { idempotencyKey: "k2", baseRevision: d.model.revision, actor, command: commandSchema.parse({ type: "undo", revision: d.changeset.revision }) }, NOW, history);
    if (!u.ok) throw new Error(u.error.message);
    expect(questionsIn(u.model.elements)).toHaveLength(0);
    void asElementId;
  });

  it("refuses drawing references in plain words on a server that doesn't store them; elements and a point still work", () => {
    const older = (f: string) => f !== QUESTION_DOCUMENT_REFS_FEATURE;
    const m = withSheets();
    CURRENT = older;
    const r = withUpgradePolicy(older, () => run(m, { type: "add_question", questions: [{ questionId: "q1", text: "x", askOf: "EOR", anchor: { elementIds: ["sd-1"], documentRefs: [{ kind: "sheet", id: "sheet-x1" }] } }] }));
    expect(r).toMatchObject({ ok: false });
    if (!r.ok) expect(r.error.message).toContain("older version that doesn't store drawing references");
    const plain = withUpgradePolicy(older, () => run(m, { type: "add_question", questions: [{ questionId: "q1", text: "x", askOf: "EOR", anchor: { elementIds: ["sd-1"] } }] }));
    expect(plain.ok).toBe(true);
    CURRENT = () => true;
  });
});
