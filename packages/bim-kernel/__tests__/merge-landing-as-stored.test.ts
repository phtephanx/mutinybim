/**
 * @jest-environment node
 *
 * `MergeLanding.asStored` (`landMergePart`): a landing can name writes the receiving line
 * already stores exactly as written (a branch rebase carrying the branch's own
 * record that Main never touched). The edit gates then read those records as
 * stored: a value the record already carried round-trips instead of refusing.
 * Every other write in the same landing is still checked as before.
 */
import { applyChangeset, canonicalJson, executeCommand, planCommit, type BimElement, type ElementId, type MergeWrite, type ModelState, type PartTypeDefinition } from "../src";
import { twoLevels } from "./a13a-fixtures";

const plate = (typeName: string): PartTypeDefinition => ({
  familyName: "Access Panel",
  typeName,
  category: "generic",
  source: { kind: "builtin", libraryVersion: "1" },
  typeParams: [],
  typeValues: {},
  instanceParams: [],
  connectors: [],
  geometry: [{ kind: "box", center: [0, 0, 300], size: [600, 50, 600] }],
  symbol: [{ kind: "rect", center: [0, 0], size: [600, 50], pen: "medium" }],
  tagFields: ["mark"],
});

/** A part type record as an older server stored it, its body naming a material by display name. */
function legacyType(saved: ModelState, id: string): BimElement {
  const el = saved.elements[id];
  if (el?.kind !== "part_type") throw new Error(`no part type ${id}`);
  return { ...el, definition: { ...el.definition, geometry: el.definition.geometry.map((g) => ({ ...g, material: "Aluminum" })) } };
}

function fixture() {
  const main = twoLevels("as-stored").head;
  const elsewhere = twoLevels("as-stored");
  elsewhere.ok({ type: "save_part_types", types: [{ typeId: "t-a", definition: plate("A") }, { typeId: "t-b", definition: plate("B") }] });
  const a = legacyType(elsewhere.head, "t-a");
  const b = legacyType(elsewhere.head, "t-b");
  return { main, a, b };
}

const MERGE = { type: "merge_branch_part", branchModelId: "as-stored~b", discipline: "rebase", label: "Rebase" } as const;

/** The landing as the model server decides it (`merge_branch_part` runs `landMergePart`). */
const land = (main: ModelState, writes: readonly MergeWrite[], asStored?: readonly ElementId[]) =>
  executeCommand(main, MERGE, { mergeLanding: { writes, add: [], remove: [], ...(asStored ? { asStored } : {}) } });

const material = /its body material "Aluminum" is not a material in this model/;

describe("landMergePart asStored", () => {
  it("refuses a stale record landed as a new write, as before", () => {
    const { main, a } = fixture();
    const out = land(main, [{ elementId: a.id, record: a }]);
    expect(out).toMatchObject({ ok: false, error: { code: "invalid_value", elementIds: [a.id], message: expect.stringMatching(material) } });
  });

  it("lands a record named as stored exactly, and writes it on Main", () => {
    const { main, a } = fixture();
    const out = land(main, [{ elementId: a.id, record: a }], [a.id]);
    if (!out.ok) throw new Error(out.error.message);
    expect(out.changedIds).toContain(a.id);
    const landed = out.model.elements[a.id];
    expect(landed?.kind === "part_type" && landed.definition.geometry[0]?.material).toBe("Aluminum");
  });

  it("still checks every write not named as stored", () => {
    const { main, a, b } = fixture();
    const out = land(main, [{ elementId: a.id, record: a }, { elementId: b.id, record: b }], [a.id]);
    expect(out).toMatchObject({ ok: false, error: { elementIds: [b.id], message: expect.stringMatching(/Access Panel B: its body material "Aluminum"/) } });
  });

  it("commits through planCommit as one changeset that replays to the same model", () => {
    const { main, a } = fixture();
    const decision = planCommit(
      main,
      [],
      {
        idempotencyKey: "as-stored-1",
        baseRevision: main.revision,
        actor: { id: "agent:test", name: "Test", kind: "agent" },
        command: MERGE,
      },
      () => "2026-12-19T00:00:00.000Z",
      [],
      { mergeLanding: { writes: [{ elementId: a.id, record: a }], add: [], remove: [], asStored: [a.id] } },
    );
    if (!decision.ok) throw new Error(decision.error.message);
    expect(decision.changeset.elements.map((el) => el.id)).toEqual([a.id]);
    expect(decision.changeset.before?.[a.id]).toBeNull();
    expect(canonicalJson(applyChangeset(main, decision.changeset))).toBe(canonicalJson(decision.model));
  });
});
