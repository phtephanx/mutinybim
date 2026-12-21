/**
 * @jest-environment node
 *
 * E-106 on the real Showcase seed: the power plan's panel tag sits clear of
 * every word the plan prints (the NEC 110.26 working space name among them),
 * the power and mechanical plans print no beam size, and the framing plan
 * prints both. The sheet stays black on white: no colour in its text.
 */
import { annotationBoxes, buildSheetSceneFor, buildViewScene, documentIndex, paperMapping, paperTextWidth, paperToModel, sceneToSvg, sheetProof, visibleViewLevelElements, type ModelState, type ViewElement } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed";
import { DISCIPLINE_LABELS_PANEL, DISCIPLINE_LABELS_SHEET, DISCIPLINE_LABELS_VIEWS } from "../src/seed/showcase-discipline-plan-labels";

type Box = { readonly min: { x: number; y: number }; readonly max: { x: number; y: number } };
const overlap = (a: Box, b: Box) => a.min.x < b.max.x && a.max.x > b.min.x && a.min.y < b.max.y && a.max.y > b.min.y;

function words(model: ModelState, view: ViewElement) {
  const { scene, frame } = buildViewScene(model, view.id);
  const { toPaper } = paperMapping(view);
  return scene.primitives.flatMap((p) => {
    if (p.kind !== "text") return [];
    const c = toPaper(paperToModel(frame, p.at));
    const w = paperTextWidth(p.text, p.size, p.bold === true);
    const x0 = p.anchor === "middle" ? c.x - w / 2 : p.anchor === "end" ? c.x - w : c.x;
    return [{ text: p.text, box: { min: { x: x0, y: c.y - p.size * 1.1 }, max: { x: x0 + w, y: c.y + p.size * 0.25 } } }];
  });
}

describe("Showcase E-106: tags and reference labels on discipline plans", () => {
  const model = createShowcaseDemoModel("showcase-e106");
  const view = (id: string) => model.elements[id] as ViewElement;

  it("the panel's tag keeps off the working space's name and every other word", () => {
    const power = view(DISCIPLINE_LABELS_VIEWS.power);
    const tags = (documentIndex(model).itemsByOwner.get(power.id) ?? []).filter((i) => !i.deleted && i.tag);
    expect(tags.map((t) => t.tag!.elementId)).toEqual([DISCIPLINE_LABELS_PANEL]);
    expect(tags[0]!.tag!.leader).toBe(true);
    const [box] = annotationBoxes(model, power, tags, paperMapping(power).toPaper);
    const printed = words(model, power);
    expect(printed.some((w) => /110\.26|WORKING|CLR/.test(w.text))).toBe(true);
    for (const w of printed.filter((x) => x.text !== "LP-E106")) expect({ word: w.text, overlaps: overlap(box!, w.box) }).toEqual({ word: w.text, overlaps: false });
  });

  it("uses the same campus girders in both plans and only prints sizes for framing", () => {
    // E-106 is a comparison of views, so it must not add any unsupported steel.
    expect(Object.values(model.elements).filter((e) => e.kind === "beam" && e.id.startsWith("e106-"))).toEqual([]);
    for (const id of [DISCIPLINE_LABELS_VIEWS.mechanical, DISCIPLINE_LABELS_VIEWS.framing]) {
      const visible = visibleViewLevelElements(model, view(id)).map((el) => el.id);
      expect(visible).toEqual(expect.arrayContaining(["bm-l2-b2", "bm-l2-b3"]));
    }
    const sizes = (id: string) => words(model, view(id)).filter((w) => w.text.startsWith("W16×26")).length;
    expect(sizes(DISCIPLINE_LABELS_VIEWS.power)).toBe(0);
    expect(sizes(DISCIPLINE_LABELS_VIEWS.mechanical)).toBe(0);
    expect(sizes(DISCIPLINE_LABELS_VIEWS.framing)).toBe(2);
  });

  it("the sheet prints black on white", () => {
    const scene = buildSheetSceneFor(model, DISCIPLINE_LABELS_SHEET, { projectName: "Showcase" });
    expect(sheetProof(model, DISCIPLINE_LABELS_SHEET, { projectName: "Showcase" }).counts).toMatchObject({
      collision: 0, tight: 0, unit_leak: 0, viewport_overlap: 0, viewport_overhang: 0,
    });
    // Paper never reads the theme: no primitive carries a colour of its own.
    expect(scene.primitives.filter((p) => "color" in p && p.color !== undefined)).toEqual([]);
    const svg = sceneToSvg(scene);
    expect(svg).toContain("E-106");
    expect([...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]).filter((t) => t?.startsWith("W16×26"))).toHaveLength(2);
  });
});
