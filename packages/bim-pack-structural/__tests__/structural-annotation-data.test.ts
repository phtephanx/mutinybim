/**
 * @jest-environment node
 *
 * Per-member structural annotation data: end reactions, studs, the manual grade note and end connection
 * classification. Each is the member's own stored value; nothing is calculated, inferred or defaulted.
 */
import { tagFieldValue, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { installedFirstPartyPacks, PackSet, withPackSet } from "@permitzip/bim-pack";
import { kipsText } from "../src/tag-fields";
import { STRUCT_PARAMETER_SET } from "../src/catalog";
import { twoBayFrame } from "./two-bay-frame";

const SET = PackSet.create([...installedFirstPartyPacks()]);
const inPack = <R>(fn: () => R): R => withPackSet(SET, fn);
const KIP = 4448.2216152605;

const el = (m: ModelState, id: string): BimElement => {
  const e = m.elements[id];
  if (!e) throw new Error(`${id} missing`);
  return e;
};
function withValues(m: ModelState, id: string, values: Record<string, unknown>): ModelState {
  const e = el(m, id);
  return { ...m, elements: { ...m.elements, [id]: { ...e, values: { ...("values" in e ? e.values : {}), ...values } } as BimElement } };
}

describe("structural annotation data", () => {
  const base = (): ModelState => twoBayFrame() as ModelState;

  it("the new member values are declared parameters, none of them engineering grade", () => {
    const keys = STRUCT_PARAMETER_SET.parameters.map((p) => p.key);
    for (const k of ["struct.reaction_start", "struct.reaction_end", "struct.reaction_source", "struct.stud_count", "struct.grade_note", "struct.connection_start", "struct.connection_end"]) expect(keys).toContain(k);
    expect(keys.filter((k) => k === "struct.grade")).toHaveLength(1);
  });

  it("reactions: each end is its own value, unknown prints nothing, a stored zero prints 0", () => {
    const m = base();
    inPack(() => {
      expect(tagFieldValue(m, el(m, "B1"), "struct.reaction_start")).toBe("");
      expect(tagFieldValue(m, el(m, "B1"), "struct.reaction_end")).toBe("");
      const one = withValues(m, "B1", { "struct.reaction_start": 15 * KIP });
      expect(tagFieldValue(one, el(one, "B1"), "struct.reaction_start")).toBe("15");
      expect(tagFieldValue(one, el(one, "B1"), "struct.reaction_end")).toBe("");
      const zero = withValues(m, "B1", { "struct.reaction_end": 0 });
      expect(tagFieldValue(zero, el(zero, "B1"), "struct.reaction_end")).toBe("0");
      const bad = withValues(m, "B1", { "struct.reaction_end": "lots", "struct.reaction_start": -3 * KIP });
      expect(tagFieldValue(bad, el(bad, "B1"), "struct.reaction_end")).toBe("");
      expect(tagFieldValue(bad, el(bad, "B1"), "struct.reaction_start")).toBe("");
    });
    expect([15 * KIP, 12.5 * KIP, 7.349 * KIP].map(kipsText)).toEqual(["15", "12.5", "7.3"]);
  });

  it("a reaction on the type is not read: it belongs to the member's own end", () => {
    const m = base();
    const typeId = (el(m, "B1") as { typeId?: string }).typeId;
    if (!typeId) return;
    const t = withValues(m, typeId, { "struct.reaction_start": 9 * KIP });
    inPack(() => expect(tagFieldValue(t, el(t, "B1"), "struct.reaction_start")).toBe(""));
  });

  it("studs print a count only for a positive whole number", () => {
    const m = base();
    inPack(() => {
      expect(tagFieldValue(m, el(m, "B1"), "struct.studs")).toBe("");
      for (const [v, want] of [[24, "24"], [0, ""], [-2, ""], [2.5, ""], ["24", ""]] as const) {
        const x = withValues(m, "B1", { "struct.stud_count": v });
        expect(tagFieldValue(x, el(x, "B1"), "struct.studs")).toBe(want);
      }
    });
  });

  it("the grade note prints only what was typed and never follows the engineering grade", () => {
    const m = base();
    inPack(() => {
      const graded = withValues(m, "B1", { "struct.grade": "A992" });
      expect(tagFieldValue(graded, el(graded, "B1"), "struct.grade_note")).toBe("");
      const noted = withValues(graded, "B1", { "struct.grade_note": "  65 KSI " });
      expect(tagFieldValue(noted, el(noted, "B1"), "struct.grade_note")).toBe("65 KSI");
      expect(tagFieldValue(noted, el(noted, "B1"), "struct.grade")).toBe("A992");
      const blank = withValues(graded, "B1", { "struct.grade_note": "   " });
      expect(tagFieldValue(blank, el(blank, "B1"), "struct.grade_note")).toBe("");
    });
  });
});
