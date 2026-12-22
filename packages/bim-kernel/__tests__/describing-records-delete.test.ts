/**
 * @jest-environment node
 *
 * A record kind can say which elements its records are about
 * (`ElementKindItem.describes`). Every delete then names those records: refuse
 * stops, disconnect keeps them, cascade takes them, and an undo puts back
 * exactly what went. Checked with a kind no trade owns. Before this change a
 * delete left such records naming nothing, without a word.
 */
import { COMMAND_POINT, ELEMENT_KIND_POINT, TrackedReader, asElementId, draftElements, executeCommand, finish, guard, recordsDescribing, type BimElement, type Command, type ElementKindItem, type PackCommandDef } from "@permitzip/bim-kernel";
import { PACK_CONTRACT_VERSION, PackSet, contribute, definePack, withPackSet } from "../src/packs";
import { z } from "zod";
import { K15Model, lib } from "./k15-fixtures";

const about = (el: object): string => ("values" in el && typeof el.values === "object" && el.values !== null && "note.about" in el.values ? String(el.values["note.about"]) : "");
const NOTE: ElementKindItem = { kind: "note.remark", label: "Remark", nature: "record", tagText: (el) => `on ${about(el)}`, describes: (el) => [about(el)] };
const ADD: PackCommandDef = {
  type: "note_add",
  schema: z.object({ type: z.literal("note_add"), id: z.string(), about: z.string() }).strict(),
  execute: (model, command) =>
    guard(() => {
      const working = draftElements(model.elements);
      const id = asElementId(String(command.id));
      const record: object = { id, version: 0, authoredRev: {}, kind: "note.remark", values: { "note.about": String(command.about) } };
      working[id] = record as BimElement;
      return finish(new TrackedReader(model), working, [id], [], () => []);
    }),
};
const NOTES = definePack({ id: "note", name: "Remarks (test)", version: "1.0.0", kernel: `^${PACK_CONTRACT_VERSION}` }, [contribute(ELEMENT_KIND_POINT, [NOTE]), contribute(COMMAND_POINT, [ADD])]);

const remark = (id: string, of: string): Command => {
  const command: object = { type: "note_add", id, about: of };
  return command as Command;
};
const del = (ids: string[], policy: "refuse" | "disconnect" | "cascade"): Command => ({ type: "delete_elements", ids, policy });

function inSet(run: (m: K15Model) => void): void {
  withPackSet(PackSet.create([NOTES]), () => {
    const m = new K15Model();
    const entry = lib("builtin:occupancy-sensor-ceiling@1");
    m.place("a", entry, 0, 0, 0, "A");
    m.place("b", entry, 3000, 0, 0, "B");
    m.ok(remark("n1", "a"));
    m.ok(remark("n2", "a"));
    m.ok(remark("n3", "b"));
    run(m);
  });
}
/** What the command says it did, as every preview of it reads; then it lands. */
function said(m: K15Model, command: Command): string {
  const res = executeCommand(m.head, command);
  if (!res.ok) throw new Error(res.error.message);
  m.ok(command);
  return (res.summary ?? []).join(". ");
}
const ids = (m: K15Model) => Object.keys(m.head.elements).filter((id) => /^(a|b|n\d)$/.test(id)).sort();

test("refuse names the records; one deleted along with what it is about is no question", () =>
  inSet((m) => {
    expect(m.refused(del(["a"], "refuse"))).toMatch(/2 records that describe it \(remark on a, remark on a\)/);
    m.ok(del(["a", "n1", "n2"], "refuse"));
    expect(ids(m)).toEqual(["b", "n3"]);
  }));

test("disconnect keeps them and says so; cascade takes only its own; undo restores both", () =>
  inSet((m) => {
    expect(said(m, del(["a"], "disconnect"))).toContain("2 records still name what was deleted");
    expect(ids(m)).toEqual(["b", "n1", "n2", "n3"]);
    expect(recordsDescribing(m.head.elements, new Set(["a"])).map((r) => r.id)).toEqual(["n1", "n2"]);
    m.ok({ type: "undo", revision: m.head.revision });
    expect(said(m, del(["a"], "cascade"))).toContain("Deleted 2 records that described it");
    expect(ids(m)).toEqual(["b", "n3"]);
    m.ok({ type: "undo", revision: m.head.revision });
    expect(ids(m)).toEqual(["a", "b", "n1", "n2", "n3"]);
  }));

test("cascade visits records about other records, names them all, and restores them together", () =>
  inSet((m) => {
    m.ok(remark("n4", "n1"));
    m.ok(remark("n5", "n4"));
    const before = m.head.elements;
    const result = executeCommand(m.head, del(["a"], "cascade"));
    if (!result.ok) throw new Error(result.error.message);
    const described = recordsDescribing(before, new Set(result.removedIds), new Set(["a"]));
    expect(described.map((r) => r.id)).toEqual(["n1", "n2", "n4", "n5"]);
    expect(said(m, del(["a"], "cascade"))).toContain("Deleted 4 records that described it");
    expect(ids(m)).toEqual(["b", "n3"]);
    m.ok({ type: "undo", revision: m.head.revision });
    expect(ids(m)).toEqual(["a", "b", "n1", "n2", "n3", "n4", "n5"]);
  }));
