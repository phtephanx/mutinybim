/**
 * @jest-environment node
 *
 * Long text values on `create_element` (`elements:create_long_values`). Every value a create command carries holds
 * at most 400 characters (`PARAM_TEXT_DEFAULT_MAX`), so an add-on kind whose make reads a long text value (a
 * section's outline of many corners) was refused before its make ran. An add-on kind's create face now declares a
 * value's `maxLength` (up to `PARAM_TEXT_LONG_MAX`, the ceiling a part parameter's `maxLength` has), the same way a
 * part parameter does, and the kernel checks that value against it instead of 400. Undeclared values, kernel kinds
 * and hosted elements keep 400; an older peer is never sent a value over 400 and is refused in words.
 *
 * The test add-on `zz` is synthetic: a strip drawn on a line or a polyline whose `zz.outline` text is read when it
 * is made and kept on the record.
 */
import { asElementId, ELEMENT_KIND_POINT, ELEMENTS_CREATE_LONG_VALUES_FEATURE, PARAM_TEXT_DEFAULT_MAX, PARAM_TEXT_LONG_MAX, type BimElement } from "../src";
import { contribute, definePack, PackSet, withPackSet } from "../src/packs";
import { kindRowFaceProblems } from "../src/registry/kind-row-faces";
import { twoLevels, type Log } from "./a13a-fixtures";

const LONG = 1000;
const KIND = "zz.strip";

const PACK = definePack({ id: "zz", name: "ZZ strips", version: "1.0.0", kernel: "^1.14.0" }, [
  contribute(ELEMENT_KIND_POINT, [
    {
      kind: KIND,
      label: "Strip",
      nature: "physical",
      create: {
        placements: ["line", "polyline"],
        values: { "zz.outline": { maxLength: LONG } },
        make: (input) => {
          if (input.placement.kind !== "line") return { refused: "A strip is drawn on a line" };
          const outline = input.values?.["zz.outline"];
          if (typeof outline !== "string" || outline.trim() === "") return { refused: "Give the strip's zz.outline" };
          return { id: asElementId(input.id), kind: KIND, levelId: input.levelId, start: input.placement.start, end: input.placement.end, outline: outline.trim(), version: 0, authoredRev: {} } as unknown as BimElement;
        },
      },
    },
  ]),
]);

const NOT_LONG = (f: string) => f !== ELEMENTS_CREATE_LONG_VALUES_FEATURE;
const text = (n: number) => "1".repeat(n);
const strip = (id: string, values: Record<string, unknown>) => ({ type: "create_element", elementId: id, levelId: "L1", kind: KIND, placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 3000, y: 0 } }, values });
const withZz = <T>(fn: (m: Log) => T): T => withPackSet(PackSet.create([PACK]), () => fn(twoLevels("long-values")));

describe("create_element: a value's length is what the kind's create face declares, else 400", () => {
  it("takes a declared value up to its declared length and refuses one character more, in words", () => {
    withZz((m) => {
      m.ok(strip("a", { "zz.outline": text(LONG) }));
      expect((m.head.elements.a as unknown as { outline: string }).outline).toHaveLength(LONG);
      m.ok(strip("b", { "zz.outline": text(PARAM_TEXT_DEFAULT_MAX + 1) }));
      expect(m.refused(strip("c", { "zz.outline": text(LONG + 1) }))).toBe(`A strip's zz.outline holds at most ${LONG} characters, and this one has ${LONG + 1}`);
      expect(m.head.elements.c).toBeUndefined();
    });
  });

  it("keeps every undeclared value at 400 characters, on an add-on kind and on a kernel kind", () => {
    withZz((m) => {
      m.ok(strip("a", { "zz.outline": "0,0;1,1", "zz.note": text(PARAM_TEXT_DEFAULT_MAX) }));
      expect(m.refused(strip("b", { "zz.outline": "0,0;1,1", "zz.note": text(PARAM_TEXT_DEFAULT_MAX + 1) }))).toBe(`A strip's zz.note holds at most ${PARAM_TEXT_DEFAULT_MAX} characters, and this one has ${PARAM_TEXT_DEFAULT_MAX + 1}`);
      // A wall's values, and a chain's, keep the cap too; a kernel kind declares none.
      const wall = { type: "create_element", elementId: "w", levelId: "L1", kind: "wall", placement: { kind: "line", start: { x: 0, y: 5000 }, end: { x: 4000, y: 5000 } } };
      m.ok({ ...wall, values: { "zz.outline": text(PARAM_TEXT_DEFAULT_MAX) } });
      expect(m.refused({ ...wall, elementId: "w2", values: { "zz.outline": text(PARAM_TEXT_DEFAULT_MAX + 1) } })).toBe(`A wall's zz.outline holds at most ${PARAM_TEXT_DEFAULT_MAX} characters, and this one has ${PARAM_TEXT_DEFAULT_MAX + 1}`);
      const chain = { type: "create_elements", idPrefix: "s", levelId: "L1", kind: KIND, points: [{ x: 0, y: 9000 }, { x: 3000, y: 9000 }, { x: 3000, y: 12_000 }] };
      m.ok({ ...chain, values: { "zz.outline": text(LONG) } });
      expect(Object.keys(m.head.elements).filter((id) => id.startsWith("s-"))).toEqual(["s-1", "s-2"]);
      expect(m.refused({ ...chain, idPrefix: "t", values: { "zz.outline": "0,0;1,1", mark: text(PARAM_TEXT_DEFAULT_MAX + 1) } })).toMatch(/mark holds at most 400 characters/);
    });
  });

  it("keeps a hosted element's values at 400 characters", () => {
    withZz((m) => {
      m.ok({ type: "create_element", elementId: "w", levelId: "L1", kind: "wall", placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 6000, y: 0 } } });
      const door = (id: string, n: number) => ({ type: "create_hosted", elementId: id, kind: "opening", openingType: "door", hostId: "w", s: 1500, side: 1, size: { widthMm: 900, heightMm: 2100 }, values: { note: text(n) } });
      m.ok(door("d1", PARAM_TEXT_DEFAULT_MAX));
      expect(m.refused(door("d2", PARAM_TEXT_DEFAULT_MAX + 1))).toMatch(/400/);
    });
  });

  it("never sends an older peer a value over 400 characters, and says why", () => {
    withZz((m) => {
      expect(m.refused(strip("a", { "zz.outline": text(PARAM_TEXT_DEFAULT_MAX + 1) }), NOT_LONG)).toBe(
        `A strip's zz.outline can't take text longer than ${PARAM_TEXT_DEFAULT_MAX} characters yet: the model server this model is open on is an older version. Try again once the server is updated`,
      );
      // What already fitted still goes, byte for byte the same record.
      const short = strip("b", { "zz.outline": text(PARAM_TEXT_DEFAULT_MAX) });
      m.ok(short, NOT_LONG);
      const older = m.head.elements.b;
      withZz((n) => {
        n.ok(short);
        expect(n.head.elements.b).toEqual(older);
      });
    });
  });
});

describe("pack conformance: a create face's value declarations", () => {
  const face = (values: unknown) => ({ create: { placements: ["line"], make: () => ({ refused: "no" }), values } });

  it("takes a maxLength from 1 to the part parameters' ceiling", () => {
    expect(kindRowFaceProblems(KIND, face({ "zz.outline": { maxLength: 1 } }))).toEqual([]);
    expect(kindRowFaceProblems(KIND, face({ "zz.outline": { maxLength: PARAM_TEXT_LONG_MAX } }))).toEqual([]);
  });

  it("refuses a declaration it can't read, in words", () => {
    expect(kindRowFaceProblems(KIND, face([]))).toEqual([`element kind ${KIND}: create.values must map each value's key to { maxLength }`]);
    expect(kindRowFaceProblems(KIND, face({ "zz.outline": { maxLength: PARAM_TEXT_LONG_MAX + 1 } }))).toEqual([`element kind ${KIND}: create.values["zz.outline"].maxLength must be a whole number of characters from 1 to ${PARAM_TEXT_LONG_MAX}`]);
    expect(kindRowFaceProblems(KIND, face({ "zz.outline": { maxLength: 0 } }))).toHaveLength(1);
    expect(kindRowFaceProblems(KIND, face({ "zz.outline": { maxLength: 2.5 } }))).toHaveLength(1);
    expect(kindRowFaceProblems(KIND, face({ "zz.outline": {} }))).toHaveLength(1);
    expect(kindRowFaceProblems(KIND, face({ "Not A Key": { maxLength: 800 } }))).toEqual([`element kind ${KIND}: create.values key "Not A Key" must be a value key (zz.section, material.layer_set)`]);
  });
});
