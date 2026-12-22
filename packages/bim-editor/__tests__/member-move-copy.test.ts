/**
 * @jest-environment node
 *
 * The editor's side of moving and copying structural members: what a drag or
 * Ctrl+C takes, where a dragged member snaps and what a move leaves behind.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, asRevision, executeCommand, withUpgradePolicy, type Command, type ModelState } from "@permitzip/bim-kernel";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import { leftBehindNotice, snapMemberMove } from "../src/editor/architecture/member-move";
import { moveCommandFor } from "../src/editor/model-session";
import { clipOf, copiedHint, pasteCommand, pasteIds } from "../src/editor/views-sheets/draft/copy-paste";

installFirstPartyAddOns();

const features = new Set<string>(SERVER_FEATURES);
function apply(model: ModelState, command: unknown): ModelState {
  const done = withUpgradePolicy((f) => features.has(f), () => executeCommand(model, command as Command));
  if (!done.ok) throw new Error(done.error.message);
  return done.model;
}

const beam = (id: string, y: number) => ({ type: "create_element", elementId: id, kind: "beam", levelId: "L1", size: { widthMm: 200, depthMm: 400 }, placement: { kind: "line", start: { x: 0, y }, end: { x: 6000, y } } });
const column = (id: string, x: number, y: number) => ({ type: "create_element", elementId: id, kind: "column", levelId: "L1", size: { widthMm: 300, depthMm: 300 }, placement: { kind: "point", position: { x, y } } });

const model = [
  { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
  column("c1", 0, 0),
  column("c2", 9000, 0),
  beam("b1", 0),
  { type: "create_element", elementId: "f1", kind: "component", category: "footing", levelId: "L1", placement: { kind: "point", position: { x: 0, y: 0 } }, size: { widthMm: 1500, depthMm: 1500 } },
  { type: "create_element", elementId: "desk", kind: "component", category: "furniture", levelId: "L1", placement: { kind: "point", position: { x: 2000, y: 2000 } }, size: { widthMm: 1500, depthMm: 750 } },
].reduce(apply, { modelId: "member-editor", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS } as ModelState);

describe("moving members", () => {
  it("a drag or nudge of a selection takes beams and columns with it", () => {
    expect(moveCommandFor(model, ["b1", "c1"], { x: 10, y: 0 })).toEqual({ type: "move_elements", ids: ["b1", "c1"], delta: { x: 10, y: 0 } });
  });

  it("a rise leaves members where they are when something else can rise, and says why when nothing can", () => {
    const view = { elements: { ...model.elements, p1: { kind: "part", id: "p1" } as never } };
    expect(moveCommandFor(view, ["p1", "c1", "b1", "f1"], { x: 0, y: 0 }, 100)).toEqual({ type: "move_elements", ids: ["p1"], delta: { x: 0, y: 0 }, dzMm: 100 });
    expect(moveCommandFor(model, ["c1"], { x: 0, y: 0 }, 100)).toMatchObject({ ids: ["c1"] });
  });

  it("snaps the dragged member to a column centre and moves the selection by the same amount", () => {
    const snapped = snapMemberMove({ model, ids: ["b1"], grabbedId: "b1", delta: { x: 2950, y: 40 }, toleranceMm: 200 });
    // The end that was at x = 6000 lands on c2.
    expect(snapped.delta).toEqual({ x: 3000, y: 0 });
    expect(snapped.snap?.label).toBe("Column centre");
  });

  it("does not snap to what is moving with it, or when a desk is what was grabbed", () => {
    expect(snapMemberMove({ model, ids: ["b1", "c2"], grabbedId: "b1", delta: { x: 2950, y: 40 }, toleranceMm: 200 }).snap).toBeNull();
    expect(snapMemberMove({ model, ids: ["desk"], grabbedId: "desk", delta: { x: -1950, y: -1950 }, toleranceMm: 200 }).snap).toBeNull();
  });

  it("says what stays when a column moves without the beam and footing that met it", () => {
    expect(leftBehindNotice(model, ["c1"])).toMatch(/^1 beam and 1 footing met the column and stayed/);
    expect(leftBehindNotice(model, ["c1", "b1", "f1"])).toBeNull();
    expect(leftBehindNotice(model, ["b1"])).toBeNull();
  });
});

describe("copying members", () => {
  it("takes beams, columns and footings, names them elements and says what was left out", () => {
    const clip = clipOf(model, ["b1", "c1", "f1", "desk"]);
    if (typeof clip === "string") throw new Error(clip);
    expect(clip.ids).toEqual(["b1", "c1", "f1"]);
    expect(copiedHint(clip)).toMatch(/^Copied 3 elements\. 1 other selected item can't be copied yet/);
    const after = apply(model, pasteCommand(clip, { x: clip.anchor.x, y: clip.anchor.y + 5000 }, pasteIds()));
    expect(Object.keys(after.elements).length).toBe(Object.keys(model.elements).length + 3);
  });

  it("says what can be copied when nothing selected can", () => {
    expect(clipOf(model, ["desk"])).toMatch(/beams, columns and footings/);
  });
});
