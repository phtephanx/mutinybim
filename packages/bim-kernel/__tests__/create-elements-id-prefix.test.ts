/**
 * @jest-environment node
 *
 * `create_elements` names its elements `<idPrefix>-1`, `<idPrefix>-2`… and
 * took any prefix of up to 200 characters, the whole element-id limit. A
 * long prefix then made ids of 201 characters or more: the model kept them,
 * and a later merge proposal refused them. The prefix plus the longest
 * suffix in the batch must now fit the limit, or the edit is refused in
 * words that give the longest prefix this batch allows. Ids are never cut.
 */
import { ELEMENT_ID_MAX_LENGTH } from "../src";
import { twoLevels } from "./a13a-fixtures";

/** Open chain corners for `legs` walls along x. */
const along = (legs: number) => Array.from({ length: legs + 1 }, (_, i) => ({ x: i * 3000, y: 0 }));
const ROOM = [
  { x: 0, y: 0 },
  { x: 6000, y: 0 },
  { x: 6000, y: 4000 },
  { x: 0, y: 4000 },
];
/** Corners of a closed chain of `legs` walls, round a circle. */
const around = (legs: number) =>
  Array.from({ length: legs }, (_, i) => ({ x: Math.round(10_000 * Math.cos((2 * Math.PI * i) / legs)), y: Math.round(10_000 * Math.sin((2 * Math.PI * i) / legs)) }));
const prefixOf = (n: number): string => "p".repeat(n);
const chainIds = (prefix: string, legs: number) => Array.from({ length: legs }, (_, i) => `${prefix}-${i + 1}`);
const madeIds = (m: ReturnType<typeof twoLevels>) =>
  Object.keys(m.head.elements)
    .filter((id) => m.head.elements[id]?.kind === "wall")
    .sort((a, b) => a.length - b.length || a.localeCompare(b));

it("the element-id limit is 200 characters", () => {
  expect(ELEMENT_ID_MAX_LENGTH).toBe(200);
});

describe("ordinary prefixes", () => {
  it("make the same ids as before: <prefix>-1 … <prefix>-n", () => {
    const m = twoLevels();
    m.ok({ type: "create_elements", idPrefix: "w", kind: "wall", levelId: "L1", points: ROOM, closed: true });
    m.ok({ type: "create_elements", idPrefix: "run-a", kind: "wall", levelId: "L2", points: along(12) });
    expect(madeIds(m)).toEqual([...chainIds("w", 4), ...chainIds("run-a", 12)].sort((a, b) => a.length - b.length || a.localeCompare(b)));
  });
});

describe.each([
  // [legs, closed, longest suffix]
  [1, false, "-1"],
  [4, true, "-4"],
  [9, false, "-9"],
  [10, false, "-10"],
  [12, true, "-12"],
  [499, false, "-499"],
] as const)("%i legs (closed: %s), longest suffix %s", (legs, closed, suffix) => {
  const allowed = ELEMENT_ID_MAX_LENGTH - suffix.length;
  const points = closed ? around(legs) : along(legs);
  const whose = legs === 1 ? "the wall" : `the last of the ${legs} walls`;

  it(`takes a prefix of exactly ${allowed} characters: the last id is exactly 200 and every id is whole`, () => {
    const m = twoLevels();
    const prefix = prefixOf(allowed);
    m.ok({ type: "create_elements", idPrefix: prefix, kind: "wall", levelId: "L1", points, ...(closed ? { closed: true } : {}) });
    const ids = madeIds(m);
    expect(ids).toEqual(chainIds(prefix, legs));
    expect(ids[ids.length - 1]).toBe(`${prefix}${suffix}`);
    expect(ids[ids.length - 1]).toHaveLength(ELEMENT_ID_MAX_LENGTH);
    for (const id of ids) expect(id.length).toBeLessThanOrEqual(ELEMENT_ID_MAX_LENGTH);
  });

  it(`refuses a prefix one character over (${allowed + 1}) in words, and makes nothing`, () => {
    const m = twoLevels();
    const before = m.head;
    const message = m.refused({ type: "create_elements", idPrefix: prefixOf(allowed + 1), kind: "wall", levelId: "L1", points, ...(closed ? { closed: true } : {}) });
    expect(message).toBe(
      `The id prefix is ${allowed + 1} characters, so ${whose} would get an id of ${ELEMENT_ID_MAX_LENGTH + 1} characters (the prefix, then "${suffix}"); an element id holds at most ${ELEMENT_ID_MAX_LENGTH}. Use a prefix of ${allowed} characters or fewer`,
    );
    expect(m.head).toBe(before);
  });
});

it("refuses a 200-character prefix, which the command's own limit took, instead of making a 202-character id", () => {
  const m = twoLevels();
  const message = m.refused({ type: "create_elements", idPrefix: prefixOf(200), kind: "wall", levelId: "L1", points: along(1) });
  expect(message).toBe(
    'The id prefix is 200 characters, so the wall would get an id of 202 characters (the prefix, then "-1"); an element id holds at most 200. Use a prefix of 198 characters or fewer',
  );
  expect(madeIds(m)).toEqual([]);
});
