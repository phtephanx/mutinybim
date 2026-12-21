/**
 * @jest-environment node
 *
 * Showcase M-219: notes, tags and dimensions on a saved 3D view. A 3D view
 * used to take no annotation, so the notes for an isometric had to be drawn
 * on the sheet over it and stayed behind when the view moved. The locked
 * isometric of RTU-1 owns two dimensions, a note and two tags; they print on
 * the sheet with it, they read the model, and a change to its camera is
 * refused until it is unlocked.
 */
import { buildSheetSceneFor, dimensionLabels, dimensionValues, documentIndex, elementBodyBox, executeCommand, isKind, sceneToSvg, withUpgradePolicy, type DrawingItem, type ModelState } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed";
import { ANNOTATED_3D_ITEMS, ANNOTATED_3D_PARTS, ANNOTATED_3D_SHEET, ANNOTATED_3D_VIEW, ANNOTATED_3D_VIEWPORT } from "../src/seed/showcase-annotated-3d-view";

const texts = (m: ModelState): string[] => buildSheetSceneFor(m, ANNOTATED_3D_SHEET, { projectName: "Sample" }).primitives.flatMap((p) => (p.kind === "text" ? [p.text] : []));

describe("Showcase M-219: notes, tags and dimensions on a saved 3D view", () => {
  const m = createShowcaseDemoModel("showcase-m219");
  const view = m.elements[ANNOTATED_3D_VIEW];
  if (!view || !isKind(view, "view")) throw new Error("M-219 has no view");
  const items = (documentIndex(m).itemsByOwner.get(ANNOTATED_3D_VIEW) ?? []).filter((i) => !i.deleted);
  const item = (id: string): DrawingItem => {
    const found = items.find((i) => i.id === id);
    if (!found) throw new Error(`no ${id}`);
    return found;
  };

  it("the isometric is locked, in parallel projection, and owns its annotation", () => {
    expect(m.elements[ANNOTATED_3D_SHEET]).toMatchObject({ number: "M-219", props: { sortOrder: 421 } });
    expect(view.props).toMatchObject({ locked: true, projection: "orthographic", scale: 24 });
    expect(items.map((i) => i.shape).sort()).toEqual(["dimension", "dimension", "tag", "tag", "text"]);
    expect(items.flatMap((i) => (i.tag ? [i.tag.elementId] : [])).sort()).toEqual(Object.values(ANNOTATED_3D_PARTS).sort());
    // Nothing of it is drawn on the sheet: the sheet holds only its explanation.
    expect((documentIndex(m).itemsByOwner.get(ANNOTATED_3D_SHEET) ?? []).map((i) => i.id)).toEqual(["note-m219-annotated-3d-view"]);
  });

  it("the dimensions read the unit's true length and height from the model, and print with the tags and the note", () => {
    const box = elementBodyBox(m, ANNOTATED_3D_PARTS.unit);
    if (!box) throw new Error("RTU-1 has no body");
    // True model lengths, not the picture's: the isometric shortens both.
    expect(dimensionValues(m, view, item(ANNOTATED_3D_ITEMS.length))[0]).toBeCloseTo(Math.hypot(box.ax.x, box.ax.y), 3);
    expect(dimensionValues(m, view, item(ANNOTATED_3D_ITEMS.height))[0]).toBeCloseTo(box.az.z, 3);
    const [length] = dimensionLabels(m, view, item(ANNOTATED_3D_ITEMS.length));
    const [height] = dimensionLabels(m, view, item(ANNOTATED_3D_ITEMS.height));
    expect([length, height]).toEqual([`6'-11 3/4"`, `4'-6 3/4"`]);
    const scene = buildSheetSceneFor(m, ANNOTATED_3D_SHEET, { projectName: "Sample" });
    expect(texts(m)).toEqual(expect.arrayContaining([length, height, "RTU-1", "SD-RTU-1"]));
    expect((scene.textBlocks ?? []).map((b) => b.itemId)).toContain(ANNOTATED_3D_ITEMS.note);
    // The length runs at a slant in the picture, so its text runs along the line.
    expect(scene.primitives.find((p) => p.kind === "text" && p.text === length)).toMatchObject({ rotate: expect.any(Number) });
    // Paper stays black on white: the annotation adds only black ink (and the paper white behind a note).
    const inks = (model: ModelState) => new Set(sceneToSvg(buildSheetSceneFor(model, ANNOTATED_3D_SHEET, { projectName: "Sample" })).match(/(?:stroke|fill)="#[0-9a-fA-F]+"/g));
    const bare = inks(withoutAnnotation(m));
    expect([...inks(m)].filter((ink) => !bare.has(ink)).sort()).toEqual(['fill="#000000"']);
  });

  it("re-placed at another scale, the annotation goes with the view", () => {
    let next = executeCommand(m, { type: "remove_viewport", viewportId: ANNOTATED_3D_VIEWPORT });
    if (!next.ok) throw new Error(next.error.message);
    expect(texts(next.model)).not.toContain("SD-RTU-1");
    next = executeCommand(next.model, { type: "place_viewport", viewportId: "vp-m219-again", sheetId: ANNOTATED_3D_SHEET, viewId: ANNOTATED_3D_VIEW, center: { x: 480, y: 330 }, scale: 16 });
    if (!next.ok) throw new Error(next.error.message);
    expect(texts(next.model)).toEqual(expect.arrayContaining(["RTU-1", "SD-RTU-1", ...dimensionLabels(m, view, item(ANNOTATED_3D_ITEMS.length))]));
  });

  it("a locked view refuses a camera change and says to unlock it; hidden, a part takes its tag off the print", () => {
    const turned = executeCommand(m, { type: "set_3d_view_camera", viewId: ANNOTATED_3D_VIEW, camera: { ...view.props!.camera3d!, fovDeg: 60 } });
    expect(turned.ok ? "" : turned.error.message).toBe(
      '"RTU-1 on the East Roof — Isometric" is locked, so its camera can\'t change: it holds 5 notes, tags or dimensions placed for this exact picture. Unlock the view to change it. After that, leaders, tags and dimensions tied to the model follow the new picture; text placed in the picture stays where it was put, so check it.',
    );
    const hidden = withUpgradePolicy(() => true, () => executeCommand(m, { type: "set_view_properties", viewId: ANNOTATED_3D_VIEW, props: { hiddenElementIds: [ANNOTATED_3D_PARTS.disconnect] } }));
    if (!hidden.ok) throw new Error(hidden.error.message);
    expect(texts(hidden.model)).not.toContain("SD-RTU-1");
    expect(texts(hidden.model)).toContain("RTU-1");
  });
});

/** The same sheet with the view's annotation deleted, to compare what the annotation adds. */
function withoutAnnotation(m: ModelState): ModelState {
  let cur = m;
  for (const i of documentIndex(m).itemsByOwner.get(ANNOTATED_3D_VIEW) ?? []) {
    const r = executeCommand(cur, i.shape === "text" ? { type: "delete_text_note", itemId: i.id } : { type: "delete_drawing_item", itemId: i.id });
    if (!r.ok) throw new Error(r.error.message);
    cur = r.model;
  }
  return cur;
}
