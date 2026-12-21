/**
 * @jest-environment node
 *
 * Ids built from other ids (a tag's `<idPrefix>-<elementId>`, a copy's
 * `<idPrefix>-<itemId>`, a duplicated view's `<newViewId>~<itemId>`) were cut
 * to 200 characters with `.slice(0, 200)`. Two long source ids that share
 * their first characters then made one id: the second tag, dimension or copy
 * replaced or was refused by the first, without a word. `derivedId` keeps an
 * id that fits exactly as before and gives one that doesn't a readable start
 * and a short sha256 of the whole id, so it stays unique, the same on every
 * run and within the element-id limit.
 */
import { DEFAULT_SETTINGS, ELEMENT_ID_MAX_LENGTH, autoDimensionCommand, documentIndex, executeCommand, planAutoTags, withUpgradePolicy, type Command, type DrawingItem, type ModelState, type ViewElement } from "../src";
import { DERIVED_ID_HASH_LENGTH, derivedId } from "../src";

const FT = 304.8;

/** Two 200-character element ids that differ only in their last two characters. */
const BASE = `level-2-north-wing-${"x".repeat(200)}`.slice(0, ELEMENT_ID_MAX_LENGTH - 2);
const LONG_A = `${BASE}-a`;
const LONG_B = `${BASE}-b`;

function run(model: ModelState, commands: readonly Command[]): ModelState {
  return withUpgradePolicy(
    () => true,
    () =>
      commands.reduce((m, command) => {
        const res = executeCommand(m, command);
        if (!res.ok) throw new Error(`${command.type}: ${res.error.message}`);
        return { ...res.model, revision: (m.revision + 1) as ModelState["revision"] };
      }, model),
  );
}

/** A framing plan with two columns and two grid lines on Level 2, under the given ids. */
function plan(ids: { readonly colA: string; readonly colB: string; readonly gridA: string; readonly gridB: string }): ModelState {
  const seed: ModelState = { modelId: "derived-ids", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  return run(seed, [
    { type: "create_level", levelId: "L2", name: "Level 2", elevationMm: 4000 },
    { type: "create_view", viewId: "plan", name: "Framing", viewType: "floor_plan", crop: { min: { x: -12 * FT, y: -12 * FT }, max: { x: 72 * FT, y: 36 * FT } }, props: { level: "Level 2", scale: 96 } },
    { type: "create_element", elementId: ids.colA, levelId: "L2", kind: "column", placement: { kind: "point", position: { x: 0, y: 0 } }, size: { widthMm: 610, depthMm: 610, heightMm: 3000 }, values: { mark: "C1" } },
    { type: "create_element", elementId: ids.colB, levelId: "L2", kind: "column", placement: { kind: "point", position: { x: 60 * FT, y: 0 } }, size: { widthMm: 610, depthMm: 610, heightMm: 3000 }, values: { mark: "C2" } },
    { type: "create_element", elementId: ids.gridA, levelId: "L2", kind: "grid", label: "1", placement: { kind: "line", start: { x: 0, y: -6 * FT }, end: { x: 0, y: 30 * FT } } },
    { type: "create_element", elementId: ids.gridB, levelId: "L2", kind: "grid", label: "2", placement: { kind: "line", start: { x: 60 * FT, y: -6 * FT }, end: { x: 60 * FT, y: 30 * FT } } },
  ] as Command[]);
}

const LONG_IDS = { colA: LONG_A, colB: LONG_B, gridA: `${BASE}-1`, gridB: `${BASE}-2` };
const SHORT_IDS = { colA: "col-1", colB: "col-2", gridA: "grid-1", gridB: "grid-2" };

const items = (m: ModelState, owner: string): readonly DrawingItem[] => documentIndex(m).itemsByOwner.get(owner) ?? [];
const viewOf = (m: ModelState, id: string): ViewElement => {
  const v = m.elements[id];
  if (v?.kind !== "view") throw new Error(`no view ${id}`);
  return v;
};

function tagAll(m: ModelState, idPrefix: string): { model: ModelState; itemIds: string[] } {
  const planned = planAutoTags(m, "plan", { categories: ["column"], idPrefix, leader: "never" });
  const commands = planned.items.map((it): Command => ({ type: "add_drawing_item", itemId: it.itemId, ownerId: "plan", shape: "tag", points: [it.at], tag: it.tag }) as Command);
  return { model: run(m, commands), itemIds: planned.items.map((it) => it.itemId) };
}

function dimensionEach(m: ModelState, ids: readonly string[], idPrefix: string): ModelState {
  const command = autoDimensionCommand(m, "plan", viewOf(m, "plan"), ids, { mode: "each", idPrefix });
  if (typeof command === "string") throw new Error(command);
  return run(m, [command as Command]);
}

describe("derivedId", () => {
  it("keeps an id that fits exactly as built, up to and including the limit", () => {
    for (const id of ["t-col-1", "adim-grid-1", `${"a".repeat(ELEMENT_ID_MAX_LENGTH - 1)}`, "a".repeat(ELEMENT_ID_MAX_LENGTH)]) expect(derivedId(id)).toBe(id);
  });

  it("gives an id one character over the limit its readable start, ~ and a 16-digit hash, exactly at the limit", () => {
    const full = `t-${"a".repeat(ELEMENT_ID_MAX_LENGTH - 1)}`;
    const id = derivedId(full);
    expect(id).toHaveLength(ELEMENT_ID_MAX_LENGTH);
    expect(id.startsWith(full.slice(0, ELEMENT_ID_MAX_LENGTH - 1 - DERIVED_ID_HASH_LENGTH))).toBe(true);
    expect(id).toMatch(new RegExp(`~[0-9a-f]{${DERIVED_ID_HASH_LENGTH}}$`));
  });

  it("is the same id on every run (a frozen value) and keeps two long ids with the same start apart", () => {
    expect(derivedId(`t-${LONG_A}`)).toBe(`t-${BASE.slice(0, ELEMENT_ID_MAX_LENGTH - 2 - 1 - DERIVED_ID_HASH_LENGTH)}~ae34637b70e4667a`);
    expect(derivedId(`t-${LONG_A}`)).not.toBe(derivedId(`t-${LONG_B}`));
    expect(derivedId(`t-${LONG_A}`)).toBe(derivedId(`t-${LONG_A}`));
  });

  it("honours a smaller limit (a detail group's 120 characters) and never splits a character in two", () => {
    expect(derivedId("cp-hanger", 120)).toBe("cp-hanger");
    expect(derivedId(`cp-${"g".repeat(130)}`, 120)).toHaveLength(120);
    // Emoji (two UTF-16 units each) straddling the cut: the id ends one short rather than keep half of one.
    const emoji = `p${"\u{1F4A9}".repeat(120)}`;
    const id = derivedId(emoji);
    expect(id.length).toBeLessThanOrEqual(ELEMENT_ID_MAX_LENGTH);
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(id)).toBe(false);
    expect(() => derivedId("x".repeat(30), 17)).toThrow(/too short/);
  });
});

describe("auto-tag and auto-dimension with long source ids", () => {
  it("tags both columns whose 200-character ids share their first 198 characters, each tag its own id within the limit", () => {
    const { model, itemIds } = tagAll(plan(LONG_IDS), "t");
    expect(itemIds).toHaveLength(2);
    expect(new Set(itemIds).size).toBe(2);
    for (const id of itemIds) expect(id.length).toBeLessThanOrEqual(ELEMENT_ID_MAX_LENGTH);
    const tags = items(model, "plan").filter((i) => i.shape === "tag");
    expect(tags.map((t) => t.tag?.elementId).sort()).toEqual([LONG_A, LONG_B].sort());
  });

  it("dimensions both grid lines whose long ids share their first characters", () => {
    const model = dimensionEach(plan(LONG_IDS), [LONG_IDS.gridA, LONG_IDS.gridB], "adim");
    const dims = items(model, "plan").filter((i) => i.shape === "dimension");
    expect(dims).toHaveLength(2);
    expect(new Set(dims.map((d) => d.id)).size).toBe(2);
    for (const d of dims) expect(d.id.length).toBeLessThanOrEqual(ELEMENT_ID_MAX_LENGTH);
    expect(dims.map((d) => d.dim?.refs?.[0]?.elementId).sort()).toEqual([LONG_IDS.gridA, LONG_IDS.gridB].sort());
  });

  it("makes the same ids on a second run", () => {
    expect(tagAll(plan(LONG_IDS), "t").itemIds).toEqual(tagAll(plan(LONG_IDS), "t").itemIds);
    const once = items(dimensionEach(plan(LONG_IDS), [LONG_IDS.gridA, LONG_IDS.gridB], "adim"), "plan").map((i) => i.id);
    const twice = items(dimensionEach(plan(LONG_IDS), [LONG_IDS.gridA, LONG_IDS.gridB], "adim"), "plan").map((i) => i.id);
    expect(once).toEqual(twice);
  });

  it("keeps ordinary ids byte for byte as before", () => {
    expect(tagAll(plan(SHORT_IDS), "t").itemIds.sort()).toEqual(["t-col-1", "t-col-2"]);
    const model = dimensionEach(plan(SHORT_IDS), ["grid-1", "grid-2"], "adim");
    expect(items(model, "plan").map((i) => i.id).sort()).toEqual(["adim-grid-1", "adim-grid-2"]);
  });
});

describe("copies of drawing items with long ids", () => {
  /** Groups of 118 characters that differ only in their last character: a copy's `cp-` prefix took them to 121. */
  const LONG_GROUP = (i: number) => `${"g".repeat(116)}-${i}`;
  function detail(itemIds: readonly string[], group: (i: number) => string = LONG_GROUP): ModelState {
    const seed: ModelState = { modelId: "derived-ids-copy", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    return run(seed, [
      { type: "create_view", viewId: "det", name: "Detail", viewType: "detail", props: { scale: 8 } },
      { type: "create_view", viewId: "det2", name: "Detail 2", viewType: "detail", props: { scale: 8 } },
      ...itemIds.map((itemId, i): Command => ({ type: "add_drawing_item", itemId, ownerId: "det", shape: "line", points: [{ x: 0, y: i * 100 }, { x: 600, y: i * 100 }], detailGroup: group(i) }) as Command),
    ] as Command[]);
  }

  it("copy_drawing_items copies both items and keeps their two groups apart", () => {
    const m = run(detail([LONG_A, LONG_B]), [{ type: "copy_drawing_items", itemIds: [LONG_A, LONG_B], toOwnerId: "det2", offset: { x: 0, y: 1000 }, idPrefix: "cp" } as Command]);
    const copies = items(m, "det2");
    expect(copies).toHaveLength(2);
    for (const c of copies) expect(c.id.length).toBeLessThanOrEqual(ELEMENT_ID_MAX_LENGTH);
    expect(new Set(copies.map((c) => c.detailGroup)).size).toBe(2);
    for (const c of copies) expect(c.detailGroup!.length).toBeLessThanOrEqual(120);
  });

  it("duplicate_view copies both items", () => {
    const m = run(detail([LONG_A, LONG_B]), [{ type: "duplicate_view", viewId: "det", newViewId: "det-copy" } as Command]);
    const copies = items(m, "det-copy");
    expect(copies).toHaveLength(2);
    for (const c of copies) expect(c.id.length).toBeLessThanOrEqual(ELEMENT_ID_MAX_LENGTH);
  });

  it("keeps ordinary copy ids and groups byte for byte as before", () => {
    const short = detail(["l", "d"], (i) => `hanger-${i}`);
    const copied = run(short, [{ type: "copy_drawing_items", itemIds: ["l", "d"], toOwnerId: "det2", offset: { x: 0, y: 1000 }, idPrefix: "cp" } as Command]);
    expect(items(copied, "det2").map((c) => [c.id, c.detailGroup]).sort()).toEqual([["cp-d", "cp-hanger-1"], ["cp-l", "cp-hanger-0"]]);
    const duplicated = run(short, [{ type: "duplicate_view", viewId: "det", newViewId: "det-copy" } as Command]);
    expect(items(duplicated, "det-copy").map((c) => c.id).sort()).toEqual(["det-copy~d", "det-copy~l"]);
  });
});
