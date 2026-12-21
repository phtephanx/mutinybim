/**
 * @jest-environment node
 *
 * #1238: S-103, the Level 2 framing piece-mark plan, tags every beam and
 * column with its piece mark, placed by the same automatic placement as
 * documents.autoTag. Check the real Showcase seed: every member tagged once
 * with its `values.mark`, each beam's tag near midspan, every tag clear of
 * linework and of every other annotation, a second run adds nothing, and
 * S-102 keeps printing each beam's size (a placed tag replaces the plan's
 * own label, so the marks have their own plan).
 */
import { annotationBoxes, buildSheetSceneFor, documentIndex, paperMapping, planAutoTags, planGraphicsContext, planGraphicsOf, sceneToSvg, sheetProof, tagLines, tagSituation, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed";
import { SHOWCASE_PIECE_MARK_PLAN } from "../src/seed/showcase";

const { viewId, sheetId, categories } = SHOWCASE_PIECE_MARK_PLAN;

const markOf = (el: BimElement | undefined): string => {
  const values = el && "values" in el ? (el.values as Readonly<Record<string, unknown>> | undefined) : undefined;
  return typeof values?.mark === "string" ? values.mark : "";
};

/** The members the plan tags: every beam and column it shows. */
function expectedHosts(model: ModelState): string[] {
  const plan = planAutoTags(model, viewId, { categories, idPrefix: "probe", skipTagged: false, ignoreItemIds: new Set(generated(model).map((i) => i.id)) });
  return [...plan.items.map((i) => i.elementId), ...plan.skipped.map((s) => s.elementId)].sort();
}

function generated(model: ModelState) {
  return (documentIndex(model).itemsByOwner.get(viewId) ?? []).filter((i) => !i.deleted && i.id.startsWith(`tag-${viewId}-auto-`));
}

describe("S-103 Level 2 piece-mark plan (#1238)", () => {
  const showcase = createShowcaseDemoModel("showcase-structural-auto-tags");

  it("tags every beam and column once, with its mark", () => {
    const tags = generated(showcase);
    const hosts = tags.map((i) => i.tag!.elementId).sort();
    expect(hosts.length).toBeGreaterThan(20);
    expect(new Set(hosts).size).toBe(hosts.length);
    expect(hosts).toEqual(expectedHosts(showcase));
    for (const item of tags) {
      const host = showcase.elements[item.tag!.elementId];
      expect(categories).toContain(host?.kind);
      expect(item.tag!.template).toBe("mark");
      expect(markOf(host)).not.toBe("");
      expect({ id: item.id, prints: tagLines(showcase, item.tag!) }).toEqual({ id: item.id, prints: [markOf(host)] });
    }
  });

  it("every tag sits clear of linework and of every other annotation", () => {
    const view = showcase.elements[viewId];
    if (view?.kind !== "view") throw new Error(`no view ${viewId}`);
    const items = (documentIndex(showcase).itemsByOwner.get(viewId) ?? []).filter((i) => !i.deleted);
    const tags = generated(showcase);
    for (const item of tags) expect({ id: item.id, clear: tagSituation(showcase, viewId, item)?.clear }).toEqual({ id: item.id, clear: true });
    const boxes = annotationBoxes(showcase, view, items, paperMapping(view).toPaper);
    const ours = new Set<string>(tags.map((i) => i.id));
    for (const a of boxes.filter((b) => ours.has(b.itemId)))
      for (const b of boxes) {
        if (a.itemId === b.itemId) continue;
        const apart = a.max.x <= b.min.x || b.max.x <= a.min.x || a.max.y <= b.min.y || b.max.y <= a.min.y;
        expect({ a: a.itemId, b: b.itemId, apart }).toEqual({ a: a.itemId, b: b.itemId, apart: true });
      }
  });

  it("each beam's tag sits beside the middle half of its span", () => {
    let beams = 0;
    for (const item of generated(showcase)) {
      const beam = showcase.elements[item.tag!.elementId];
      if (beam?.kind !== "beam" || item.tag!.leader) continue;
      beams += 1;
      const [a, b, p] = [beam.start, beam.end, item.points[0]!];
      const t = ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / ((b.x - a.x) ** 2 + (b.y - a.y) ** 2);
      expect({ id: item.id, middle: t >= 0.25 && t <= 0.75 }).toEqual({ id: item.id, middle: true });
    }
    expect(beams).toBeGreaterThan(10);
  });

  it("a second run adds nothing", () => {
    const plan = planAutoTags(showcase, viewId, { categories, idPrefix: "repeat", dedupeBy: "mark" });
    expect(plan.items).toEqual([]);
    expect(plan.alreadyTagged).toBe(generated(showcase).length);
  });

  it("keeps the terrace load and both ties legible on the framing plans", () => {
    const deck = showcase.elements["slab-l2-terrace"];
    if (deck?.kind !== "slab") throw new Error("Missing terrace deck");
    for (const [sheet, scale] of [["sheet-s102", 64], [sheetId, 48]] as const) {
      const opts = { projectName: "Showcase" };
      const svg = sceneToSvg(buildSheetSceneFor(showcase, sheet, opts));
      expect(svg).toContain("FLOOR DECK (100 PSF LL)");
      expect(svg).not.toContain("BALCONY TERRACE");
      expect(svg).toContain("S-201");
      if (sheet === sheetId) {
        for (const mark of ["T2-BW", "T2-BE", "B2-S1"]) expect(svg).toContain(`>${mark}</text>`);
      } else {
        expect(svg.match(/>W8×10<\/text>/g)).toHaveLength(2);
      }
      const affected = new Set(["sp-204", "bm-l2-bal-w", "bm-l2-bal-e", "bm-l2-s1", "slab-l2-terrace"]);
      expect(sheetProof(showcase, sheet, opts).findings.filter(f => f.ids.some(id => affected.has(id)))).toEqual([]);
      const ctx = planGraphicsContext(showcase, { scale, levelId: "L2", detail: "medium", drawing: "view", discipline: "structure" });
      const tie = showcase.elements["bm-l2-bal-e"];
      if (tie?.kind !== "beam") throw new Error("Missing east tie");
      const outside = Math.max(...deck.outline.map(p => p.x));
      for (const member of [tie, { ...tie, start: tie.end, end: tie.start }]) {
        const tag = planGraphicsOf(member, ctx)?.find(g => g.form === "tag_place");
        if (!tag || tag.form !== "tag_place") throw new Error("Missing east tie size label");
        expect(tag.at.x - (tag.heightMm ?? 2.5) * scale).toBeGreaterThan(outside);
      }
      const graphics = planGraphicsOf(deck, ctx) ?? [];
      expect(graphics.find(g => g.form === "text")).toMatchObject({ rotationDeg: 0, text: "FLOOR DECK (100 PSF LL)" });
      const lines = graphics.filter(g => g.form === "line");
      expect(lines).toHaveLength(5);
      for (const line of lines) {
        for (const pt of [line.a, line.b]) {
          expect(pt.y).toBeGreaterThan(Math.min(...deck.outline.map(p => p.y)));
          expect(pt.y).toBeLessThan(Math.max(...deck.outline.map(p => p.y)));
        }
      }
    }
  });

  it("S-103 prints the marks; S-102 still prints the sizes", () => {
    const texts = (sheet: string) => [...sceneToSvg(buildSheetSceneFor(showcase, sheet, { projectName: "Showcase" })).matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]!);
    const s103 = texts(sheetId);
    expect(s103).toEqual(expect.arrayContaining(["B2-A3", "LEVEL 2 FRAMING PIECE-MARK PLAN"]));
    expect(s103.some((t) => t.startsWith("W18×"))).toBe(false);
    expect(texts("sheet-s102")).toContain("W18×35");
  });
});
