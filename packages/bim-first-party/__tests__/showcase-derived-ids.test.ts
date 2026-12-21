/**
 * @jest-environment node
 *
 * Ids built from other ids now go through the kernel's `derivedId`, which
 * keeps an id that fits exactly as it was and gives only a too-long one a
 * hash ending. The old builders cut a too-long id to 200 characters, so the
 * two agree on every id of 200 characters or fewer: no Showcase drawing item
 * (tags, dimensions, copies, duplicated views, sightline linework, one-line
 * diagrams) takes the hash ending, and the automatic tags and grid
 * dimensions keep the ids they always had.
 */
import { DERIVED_ID_HASH_LENGTH, ELEMENT_ID_MAX_LENGTH, derivedId, type DrawingItem } from "@permitzip/bim-kernel";
import { SHOWCASE_PIECE_MARK_PLAN, SHOWCASE_S101_GRID_DIMENSIONS, createShowcaseDemoModel } from "../src/seed/showcase";

const HASHED = new RegExp(`~[0-9a-f]{${DERIVED_ID_HASH_LENGTH}}$`);

describe("Showcase drawing item ids under derivedId", () => {
  const model = createShowcaseDemoModel();
  const items = Object.values(model.elements).filter((el): el is DrawingItem => el.kind === "drawing_item");

  it("has drawing items to check", () => {
    expect(items.length).toBeGreaterThan(100);
  });

  it("keeps every element id within the limit and as built: none took a hash ending", () => {
    const changed = Object.keys(model.elements).filter((id) => id.length > ELEMENT_ID_MAX_LENGTH || derivedId(id) !== id || (id.length === ELEMENT_ID_MAX_LENGTH && HASHED.test(id)));
    expect(changed).toEqual([]);
  });

  it("keeps the S-103 piece-mark tags at <idPrefix>-<elementId>, as before", () => {
    const prefix = `tag-${SHOWCASE_PIECE_MARK_PLAN.viewId}-auto`;
    const tags = items.filter((i) => i.ownerId === SHOWCASE_PIECE_MARK_PLAN.viewId && i.shape === "tag" && !i.deleted);
    expect(tags.length).toBeGreaterThan(0);
    for (const tag of tags) expect(tag.id).toBe(`${prefix}-${tag.tag?.elementId}`);
  });

  it("keeps the S-101 grid dimension strings at <idPrefix>-chain and <idPrefix>-overall, as before", () => {
    const ids = new Set<string>(items.map((i) => i.id));
    for (const id of [`${SHOWCASE_S101_GRID_DIMENSIONS.numbers}-chain`, `${SHOWCASE_S101_GRID_DIMENSIONS.numbers}-overall`, `${SHOWCASE_S101_GRID_DIMENSIONS.letters}-chain`]) expect(ids.has(id)).toBe(true);
  });
});
