/**
 * @jest-environment node
 *
 * Room names on the Showcase plans stay readable: no fixture symbol or duct prints over them.
 */
import { buildSheetSceneFor, sheetProof, buildViewScene, executeCommand, withUpgradePolicy, paperTextWidth, planAutoPartMarks, resolveViewElement, spaceLabelAnchor, spaceLabelAnchorInView, type Primitive, type Vec2, type ViewElement } from "@permitzip/bim-kernel";
import { showcaseCooling } from "./fixtures/showcase-cooling";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";

type Of<K extends Primitive["kind"]> = Extract<Primitive, { kind: K }>;

function contains(points: readonly Vec2[], at: Vec2): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i]!;
    const b = points[j]!;
    if (a.y > at.y !== b.y > at.y && at.x < ((b.x - a.x) * (at.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

describe("room names on the Showcase plans", () => {
  const model = createShowcaseDemoModel("room-labels");
  const spaces = Object.values(model.elements).flatMap((e) => (e.kind === "space" ? [e] : []));
  const view = (id: string) => resolveViewElement(model.elements, model.elements[id] as ViewElement);
  // The plans on A-104 (lights over rooms), E-102 (lighting), M-101 (ducts) and M-302 (rooms filled with zone colours).
  const sheets = ["A-104", "E-102", "M-101", "M-302"];
  const viewIds = Object.values(model.elements).flatMap((e) => {
    if (e.kind !== "viewport" || e.deleted) return [];
    const sheet = model.elements[e.sheetId];
    const shown = model.elements[e.viewId];
    return sheet?.kind === "sheet" && sheets.includes(sheet.number) && shown?.kind === "view" && shown.viewType === "floor_plan" ? [e.viewId] : [];
  });

  it.each([...new Set(viewIds)])("%s draws nothing over a room name", (id) => {
    const { primitives } = buildViewScene(model, id).scene;
    const names = new Set(spaces.map((s) => s.name.trim().toUpperCase()));
    const covered: string[] = [];
    let seen = 0;
    primitives.forEach((p, i) => {
      if (p.kind !== "text" || !names.has(p.text)) return;
      seen++;
      const width = paperTextWidth(p.text, p.size);
      const over = primitives.slice(i + 1).filter((q): q is Of<"fill"> => q.kind === "fill");
      if ([-0.48, -0.25, 0, 0.25, 0.48].some((t) => over.some((f) => contains(f.points, { x: p.at.x + width * t, y: p.at.y - p.size / 2 })))) covered.push(p.text);
    });
    expect(seen).toBeGreaterThan(0);
    expect(covered).toEqual([]);
    // Nor does a part's mark or clearance label print across a name. (Duct sizes are left out:
    // one with no free spot near its duct still prints at its default spot.)
    const box = (p: Of<"text">) => {
      const half = paperTextWidth(p.text, p.size) / 2;
      const left = p.anchor === "start" ? p.at.x : p.anchor === "end" ? p.at.x - 2 * half : p.at.x - half;
      return { x0: left, x1: left + 2 * half, y0: p.at.y - p.size, y1: p.at.y };
    };
    const texts = primitives.filter((p): p is Of<"text"> => p.kind === "text" && !p.rotate && p.vAlign !== "middle" && !/Ø|"x\d/.test(p.text));
    const clashes = texts.flatMap((n) => {
      if (!names.has(n.text)) return [];
      const a = box(n);
      return texts.filter((t) => { const b = box(t); return t !== n && a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0; }).map((t) => `${t.text} on ${n.text}`);
    });
    expect(clashes).toEqual([]);
  });

  // A-151's data hall plan: equipment marks used to print on the names and numbers of the
  // level's spaces, which the marks never saw (a space's partition is every level, "*").
  it.each(["A-151", "M-101", "M-302"])("%s prints no part mark on a room's name or number, another mark, a grid bubble or a size", (number) => {
    const sheet = Object.values(model.elements).find((e) => e.kind === "sheet" && e.number === number);
    const plans = Object.values(model.elements).flatMap((e) => {
      if (e.kind !== "viewport" || e.deleted || e.sheetId !== sheet?.id) return [];
      const shown = model.elements[e.viewId];
      return shown?.kind === "view" && shown.viewType === "floor_plan" ? [e.viewId] : [];
    });
    expect(plans.length).toBeGreaterThan(0);
    const marks = new Set(Object.values(model.elements).flatMap((e) => (e.kind === "part" && e.mark ? [e.mark] : [])));
    const grids = new Set(Object.values(model.elements).flatMap((e) => e.kind === "grid" ? [e.label] : []));
    const words = new Set(spaces.flatMap((s) => [s.name.trim().toUpperCase(), String(s.number)]));
    const box = (p: Of<"text">) => {
      const w = paperTextWidth(p.text, p.size);
      const left = p.anchor === "start" ? p.at.x : p.anchor === "end" ? p.at.x - w : p.at.x - w / 2;
      return { x0: left, x1: left + w, y0: p.at.y - p.size, y1: p.at.y };
    };
    const clashes = [...new Set(plans)].flatMap((id) => {
      const texts = buildViewScene(model, id).scene.primitives.filter((p): p is Of<"text"> => p.kind === "text" && !p.rotate);
      const printedMarks = texts.filter((t) => marks.has(t.text));
      expect(printedMarks.length).toBeGreaterThan(0);
      return printedMarks.flatMap((m) => {
        const a = box(m);
        return texts
          .filter((t) => t !== m && t.text !== m.text && (words.has(t.text) || marks.has(t.text) || (t.bold && grids.has(t.text)) || /"/.test(t.text)))
          .filter((t) => { const b = box(t); return a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1; })
          .map((t) => `${id}: ${m.text} on ${t.text}`);
      });
    });
    expect(clashes).toEqual([]);
  });

  it("prints an opening's mark beside a duct that runs through it", () => {
    const { primitives } = buildViewScene(model, "view-m211-wall-openings").scene;
    const marks = primitives.filter((p): p is Of<"text"> => p.kind === "text" && /^(OA|L)-\d$/.test(p.text));
    const masks = primitives.filter((p): p is Of<"fill"> => p.kind === "fill" && p.grey === 1);
    expect(marks.map((p) => p.text)).toEqual(expect.arrayContaining(["OA-1", "L-1"]));
    expect(masks.length).toBeGreaterThan(0);
    expect(marks.filter((p) => masks.some((f) => contains(f.points, { x: p.at.x, y: p.at.y - p.size / 2 }))).map((p) => p.text)).toEqual([]);
  });

  it("prints diffuser tags clear of the ducts above them, where they can be picked", () => {
    const shown = model.elements["view-mech-l1"] as ViewElement;
    const { scene, frame } = buildViewScene(model, shown.id);
    const isTag = (text: string) => /^(SD|RG|EG)-\d$/.test(text);
    const masks = scene.primitives.filter((p): p is Of<"fill"> => p.kind === "fill" && p.grey === 1);
    const tags = scene.primitives.filter((p): p is Of<"text"> => p.kind === "text" && isTag(p.text));
    expect(tags.length).toBeGreaterThan(0);
    const covered = tags.filter((p) => {
      const width = paperTextWidth(p.text, p.size);
      return [-0.48, 0, 0.48].some((t) => masks.some((f) => contains(f.points, { x: p.at.x + width * t, y: p.at.y - p.size / 2 })));
    });
    expect(covered.map((p) => p.text)).toEqual([]);
    const picks = planAutoPartMarks(model, shown, frame).filter((m) => isTag(m.text));
    for (const p of tags)
      expect(picks.some((m) => m.text === p.text && p.at.x > m.box.min.x && p.at.x < m.box.max.x && p.at.y > m.box.min.y && p.at.y <= m.box.max.y + 0.01)).toBe(true);
  });

  it.each(["view-mech-l1-cooling", "view-mech-l1-critical", "view-mech-l1-velocity"])("%s keeps its words on top of its colours", (id) => {
    const { primitives } = buildViewScene(model, id).scene;
    const hidden = primitives.flatMap((p, i) => {
      if (p.kind !== "text" || p.anchor !== "middle") return [];
      const middle = { x: p.at.x, y: p.at.y - p.size / 2 };
      return primitives.slice(i + 1).some((q) => q.kind === "fill" && q.color !== undefined && contains(q.points, middle)) ? [p.text] : [];
    });
    expect(hidden).toEqual([]);
  });

  it("does not claim a typed load includes outdoor air on M-302", () => {
    const point = model.elements["lp-thermal-sp-105"];
    if (point?.kind !== "load_point") throw new Error("Missing print room load");
    const { primitives } = buildSheetSceneFor({
      ...model,
      elements: { ...model.elements, [point.id]: { ...point, basis: "lump" } },
    }, "sheet-m302", { projectName: "Showcase" });
    const labels = primitives.flatMap((p) => p.kind === "text" ? [p.text] : []);
    // The other plan on this sheet shows Level 2, whose calculated records are unchanged.
    expect(labels.filter((text) => text.includes("outdoor air"))).toEqual([
      "Saved loads. Verify whether outdoor air is included",
      "Room + outdoor air. Verify delivery and treatment",
    ]);
  });

  // M-101 carries duct sizes. M-302 normally shows loads instead. Also print both on
  // the same cooling plan to exercise the original knockout regression.
  it.each(["M-101", "M-302", "M-302 with duct sizes"])("%s keeps room 105 clear of label masks", (plan) => {
    const sheetId = plan === "M-101" ? "sheet-m101" : "sheet-m302";
    let printed = model;
    if (plan === "M-302 with duct sizes") {
      const cooling = view("view-mech-l1-cooling");
      const edit = withUpgradePolicy(() => true, () => executeCommand(model, {
        type: "set_view_properties", viewId: cooling.id,
        props: { categoryOverrides: { ...cooling.props?.categoryOverrides, run_labels: { visible: true } } },
      }));
      if (!edit.ok) throw new Error(edit.error.message);
      printed = edit.model;
    }
    const { primitives } = buildSheetSceneFor(printed, sheetId, { projectName: "Showcase" });
    const text = primitives.filter((p): p is Of<"text"> => p.kind === "text");
    const labels = text.map((p) => p.text);
    if (sheetId === "sheet-m302") {
      const expected = showcaseCooling(model).map(({ density }) => `${density.toFixed(1)} Btu/h·ft²`);
      expect(labels.filter((label) => /^\d+\.\d Btu\/h·ft²$/.test(label)).sort()).toEqual(expected.sort());
      // 105 Print / Plotter by hand: 590.15 W × 3.412 = 2,014 Btu/h over 2.743 m × 2.286 m = 67.5 ft² is 29.8 Btu/h·ft².
      // The 590.15 W is its combined design-day load: lights 7 W/m² × 6.27 m² = 44, plug 26.9 × 6.27 = 169,
      // people 44, envelope and sun 166, infiltration 42, outdoor air 125.
      expect(labels).toContain("29.8 Btu/h·ft²");
      expect(labels).toContain("Room + outdoor air. Verify delivery and treatment");
    }
    // Four supply diffusers use 8-inch flex. The branch to 105 is rigid.
    const masks = text.filter((p) => p.mask && /Ø|"x\d|Btu\/h·ft²/.test(p.text));
    expect(masks.filter((p) => p.text === '8"Ø FLEX')).toHaveLength(plan === "M-302" ? 0 : 4);
    const rooms = text.filter((p) => p.text === "105");
    expect(rooms).toHaveLength(plan === "M-101" ? 1 : 3);
    // The PDF and SVG white margin extends above the cap. Print Proof alone
    // did not catch it cutting off the room number.
    const below = [];
    for (const room of rooms) {
      for (const mask of masks) {
        const dx = Math.abs(mask.at.x - room.at.x);
        const halfWidth = (paperTextWidth(room.text, room.size) + paperTextWidth(mask.text, mask.size)) / 2;
        if (dx >= halfWidth + Math.max(0.45, mask.size * 0.22)) continue;
        const pad = Math.max(0.32, mask.size * 0.16);
        if (mask.at.y < room.at.y) {
          expect(mask.at.y + mask.size * 0.24 + pad).toBeLessThanOrEqual(room.at.y - room.size);
        } else {
          expect(mask.at.y - mask.size - pad).toBeGreaterThanOrEqual(room.at.y);
          below.push(mask.text);
        }
      }
    }
    // Ensure the clearance test actually exercised the labels below the room.
    if (sheetId === "sheet-m302") expect(below).toContain("29.8 Btu/h·ft²");
    if (plan !== "M-302") expect(below).toContain('6"Ø');
    expect(sheetProof(printed, sheetId, { projectName: "Showcase" }).findings).toEqual([]);
  });

  it("keeps the duct outlines under insulation the plan does not draw", () => {
    const { "east-bay-insulation": insulation, ...rest } = model.elements;
    expect(insulation?.kind).toBe("architecture.rafter_insulation");
    const lines = (m: typeof model) => buildViewScene(m, "view-mech-l1").scene.primitives.filter((p) => p.kind === "line").length;
    expect(lines(model)).toBe(lines({ ...model, elements: rest }));
  });

  it("moves a name only when something covers it, and keeps it in the room", () => {
    const shown = view(viewIds[0]!);
    const moved = spaces.filter((s) => {
      const middle = spaceLabelAnchor(model, s);
      const at = spaceLabelAnchorInView(model, shown, s);
      return middle && at && (middle.x !== at.x || middle.y !== at.y);
    });
    expect(moved.length).toBeGreaterThan(0);
    expect(moved.length).toBeLessThan(spaces.length);
  });
});
