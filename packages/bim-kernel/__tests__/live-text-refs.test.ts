/**
 * @jest-environment node
 *
 * One line of text that names several elements, each through a ref. A rename
 * shows everywhere, a deleted element reads as a token with no value, and a
 * ref wins over a hop of the same word.
 */
import { renderFieldBlock, renderLiveText, UNRESOLVED_TOKEN_TEXT, type BimElement, type ElementId } from "../src";
import { referenceBuilding } from "./fixtures/electrical-building";

const { head } = referenceBuilding();
const SPEC = { template: "Feed {first.name} and {second.name} ({second.no_such_field})", refs: { first: "l1", second: "k1" } };
const edit = (id: string, change: object) => ({ elements: { ...head.elements, [id]: { ...head.elements[id], ...change } as BimElement } });
const valuesOf = (id: string) => { const el = head.elements[id]; return el?.kind === "part" ? el.values : {}; };

describe("live text about several elements", () => {
  it("reads each element through its ref and lists everything it read", () => {
    const r = renderLiveText(head, SPEC);
    expect(r.text).toBe(`Feed L1 and K-1 (${UNRESOLVED_TOKEN_TEXT})`);
    expect(r.unresolved).toEqual(["second.no_such_field"]);
    expect(r.dependsOn).toEqual(expect.arrayContaining(["l1", "k1"]));
  });

  it("prints the caller's word for a missing value, and says so when an element is deleted", () => {
    const gone = renderLiveText(edit("k1", { deleted: true }), SPEC, { unresolvedText: "MISSING" });
    expect(gone.text).toBe("Feed L1 and MISSING (MISSING)");
    expect(gone.unresolved).toEqual(["second.name", "second.no_such_field"]);
    // Still watched: the text changes again when the element comes back.
    expect(gone.dependsOn).toContain("k1");
  });

  it("follows a rename", () => {
    expect(renderLiveText(edit("l1", { values: { ...valuesOf("l1"), panel_name: "L9" } }), SPEC).text).toContain("Feed L9 and K-1");
  });

  it("a ref wins over a hop; without refs the text is what a block prints", () => {
    expect(renderLiveText(head, { template: "{service.name}", refs: { service: "l1" } }).text).toBe("L1");
    const template = "{name} of {service.name}";
    expect(renderLiveText(head, { template, refs: {}, subjectId: "l1" as ElementId })).toEqual(renderFieldBlock(head, { template, subjectId: "l1" as ElementId }));
  });
});
