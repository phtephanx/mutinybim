/**
 * @jest-environment node
 *
 * `drafting.editNote` changes a text note's words from a script (#275).
 * `edit_text_note` needs the note's content fingerprint, and a script could
 * not get it (it imports only the kit), so every edit was refused as if
 * someone had saved the note meanwhile. The helper reads the fingerprint
 * from the script's model as it is, so a note the script just drafted can
 * be edited too, and a save made by someone else between the run and the
 * apply is still caught.
 */
import { DEFAULT_SETTINGS, executeCommand, noteContentFingerprint, noteText, withUpgradePolicy, type Command, type DrawingItem, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { PROTOCOL_FEATURES } from "@permitzip/bim-sync";
import { defineScript, documents, drafting, kitDeclarations, runScript, searchReference, sliceModel, units, type ScriptDefinition, type ScriptOutput } from "../src";

const FEATURES = Object.values(PROTOCOL_FEATURES);

function run(model: ModelState, command: Command): ModelState {
  const r = withUpgradePolicy(() => true, () => executeCommand(model, command));
  if (!r.ok) throw new Error(`${command.type} refused: ${r.error.message}`);
  return r.model;
}

function withNote(): ModelState {
  let m: ModelState = { modelId: "edit-note", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  m = run(m, { type: "create_sheet", sheetId: "s-m101", number: "M-101", name: "Mechanical plan" } as Command);
  m = run(m, { type: "create_text_note", itemId: "n-1", ownerId: "s-m101", at: { x: 40, y: 50 }, width: 80, paragraphs: [{ runs: [{ text: "DRAFT" }] }] } as Command);
  return m;
}

function apply(model: ModelState, output: ScriptOutput): ModelState {
  if (output.kind !== "edits") throw new Error("expected edits");
  let m = model;
  for (const batch of output.batches) for (const command of batch.commands) m = run(m, command);
  return m;
}

const noteContentFingerprintOf = (m: ModelState, id: string) => noteContentFingerprint(m.elements[id] as DrawingItem);

const words = (m: ModelState, id: string) => noteText((m.elements[id] as DrawingItem).note?.paragraphs ?? []);

async function exec(model: ModelState, script: ScriptDefinition): Promise<ScriptOutput> {
  return runScript(script, { slice: sliceModel(model, script.manifest.reads, [], FEATURES), values: {}, scriptHash: "edit-note" });
}

const READS = { kinds: ["sheet", "drawing_item"] };

describe("drafting.editNote", () => {
  it("changes a note's words; the edit applies to the model", async () => {
    const script = defineScript({
      kind: "layout",
      parameters: {},
      reads: READS,
      run(ctx) {
        drafting.editNote(ctx, { note: "n-1", text: "SEAL ALL SUPPLY JOINTS\nTEST TO 2 IN. WG" });
      },
    });
    const model = withNote();
    const out = await exec(model, script);
    expect(words(apply(model, out), "n-1")).toBe("SEAL ALL SUPPLY JOINTS\nTEST TO 2 IN. WG");
  });

  it("edits a note the script just drafted, twice in a row", async () => {
    const script = defineScript({
      kind: "layout",
      parameters: {},
      reads: READS,
      run(ctx) {
        const id = drafting.note(ctx, { view: "s-m101", at: { x: units.in(1), y: units.in(1) }, text: "FIRST" });
        drafting.editNote(ctx, { note: id, text: "SECOND" });
        drafting.editNote(ctx, { note: id, text: "THIRD", bold: true });
        ctx.report("id", id);
      },
    });
    const model = withNote();
    const out = await exec(model, script);
    const id = out.report?.find((r) => r.label === "id")?.value as string;
    const after = apply(model, out);
    expect(words(after, id)).toBe("THIRD");
    expect((after.elements[id] as DrawingItem).note?.paragraphs[0]?.runs[0]?.bold).toBe(true);
  });

  it("says in words when there is no such note", async () => {
    const script = defineScript({
      kind: "layout",
      parameters: {},
      reads: READS,
      run(ctx) {
        drafting.editNote(ctx, { note: "n-9", text: "X" });
      },
    });
    await expect(exec(withNote(), script)).rejects.toThrow(/drafting\.editNote: there is no text note "n-9"/);
  });

  it("still refuses the edit when someone changed the note between the run and the apply", async () => {
    const script = defineScript({
      kind: "layout",
      parameters: {},
      reads: READS,
      run(ctx) {
        drafting.editNote(ctx, { note: "n-1", text: "SCRIPT WORDS" });
      },
    });
    const model = withNote();
    const out = await exec(model, script);
    const fingerprint = (out.kind === "edits" ? out.batches[0]?.commands[0] : undefined) as { expectedContent: string } | undefined;
    const theirs = run(model, { type: "edit_text_note", itemId: "n-1", expectedContent: fingerprint?.expectedContent ?? "", paragraphs: [{ runs: [{ text: "SOMEONE ELSE" }] }] } as Command);
    expect(() => apply(theirs, out)).toThrow(/while you were editing it/);
  });

  it("a raw edit_text_note that sends the note's whole text as expectedContent is told to send the fingerprint, or use drafting.editNote", async () => {
    const words = "SEAL ALL SUPPLY JOINTS TO SMACNA CLASS A AND TEST TO 2 IN. WG BEFORE INSULATING";
    let model = withNote();
    model = run(model, { type: "edit_text_note", itemId: "n-1", expectedContent: noteContentFingerprintOf(model, "n-1"), paragraphs: [{ runs: [{ text: words }] }] } as Command);
    expect(words.length).toBeGreaterThan(64);
    const script = defineScript({
      kind: "layout",
      parameters: {},
      reads: READS,
      run(ctx) {
        ctx.edit({ type: "edit_text_note", itemId: "n-1", expectedContent: words, paragraphs: [{ runs: [{ text: "NEW WORDS" }] }] } as Command);
      },
    });
    const refused = exec(model, script);
    await expect(refused).rejects.toThrow(/expectedContent: .*fingerprint.*not (its|the note's) text/);
    await expect(exec(model, script)).rejects.toThrow(/drafting\.editNote/);
    await expect(exec(model, script)).rejects.not.toThrow(/at most 64/);
  });

  it("is declared in the kit and found by the reference", () => {
    expect(kitDeclarations()).toMatch(/editNote\(ctx: ScriptContext, spec: DraftEditNoteSpec\): void/);
    expect(searchReference("edit note text").some((e) => e.name === "drafting.editNote")).toBe(true);
  });
});

it("keeps live change-note targets without restoring deleted notes or certifying a partial read", async () => {
  const model = withNote();
  const edit = defineScript({
    kind: "layout", parameters: {}, reads: READS,
    run(ctx) {
      ctx.label("Update the sheet note");
      ctx.note({ publicNote: "Updated the sheet note", privateNote: "Internal review" });
      drafting.editNote(ctx, { note: "n-1", text: "VERIFY ON SITE" });
    },
  });
  const saved = apply(model, await exec(model, edit));
  const decisions = { kinds: ["determination"] };
  const before = sliceModel(saved, decisions);
  expect(before.elements["n-1"]).toBeDefined();
  const removed = run(saved, { type: "delete_text_note", itemId: "n-1" });
  const all = sliceModel(removed, { all: true });
  const partial = sliceModel(removed, decisions);
  expect(all.complete).toBe(true);
  expect(partial.complete).toBeUndefined();
  for (const slice of [all, partial]) {
    expect(slice.elements["n-1"]).toBeUndefined();
    expect(Object.values(slice.elements)).toContainEqual(expect.objectContaining({
      kind: "determination", determination: expect.objectContaining({ key: "script.change_note", publicNote: "Updated the sheet note" }),
    }));
    expect(JSON.stringify(slice.elements)).not.toContain("Internal review");
  }
  const proof = (reads: { all: true } | typeof decisions) => exec(removed, defineScript({
    kind: "layout", parameters: {}, reads,
    run(ctx) { ctx.report("sheet", documents.proofSheet(ctx, "M-101").sheetNumber); },
  }));
  expect((await proof({ all: true })).report).toContainEqual({ label: "sheet", value: "M-101" });
  await expect(proof(decisions)).rejects.toThrow(/complete working model/);
});
