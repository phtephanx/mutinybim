/**
 * @jest-environment node
 *
 * Structural and precast detail components (`structural.*`): every id is a
 * detail component with a parametric form once the Structural add-on is
 * installed; sizes follow the published nominal values (bar diameters, ACI
 * standard hooks, strand, headed studs); options change the drawing as
 * drafters expect (stud count, strand grid, weld side, flags, holes, wall);
 * the lineweight hierarchy holds (cut steel wide, reinforcing heavy, hardware
 * medium, hatching and weld linework thin); and bad options are refused in
 * plain words.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { componentFormOf, componentFormRowProblems, componentOptionProblems, detailComponent, detailComponents, shapedComponent, type ComponentOptions, type Symbol2D, type SymbolPrim } from "@permitzip/bim-kernel";
import { STRUCTURAL_COMPONENT_FORMS, STRUCTURAL_DETAIL_COMPONENTS, barDiameterMm, hatchBox, hookCenterline, standardHook } from "../src/detail-components";

installFirstPartyAddOns();

const IN = 25.4;
const IDS = [
  "structural.rebar_section",
  "structural.rebar_hook",
  "structural.strand_pattern",
  "structural.bearing_pad",
  "structural.embed_plate",
  "structural.headed_stud",
  "structural.weld_symbol",
  "structural.dt_flange_connector",
  "structural.anchor_rod",
  "structural.base_plate",
  "structural.grout_pad",
  "structural.sealant_backer_rod",
  "structural.hss_section",
  "structural.step_symbol",
];

function sym(id: string): Symbol2D {
  const s = detailComponent(id);
  if (!s) throw new Error(`${id} is not a detail component`);
  return s;
}

const shaped = (id: string, options: ComponentOptions = {}, size: { widthMm?: number; heightMm?: number } = {}) => shapedComponent(sym(id), { options, ...size });
const pens = (prims: readonly SymbolPrim[]) => new Set(prims.flatMap((p) => (p.k === "fill" ? [] : [p.pen ?? "medium"])));
const count = (prims: readonly SymbolPrim[], k: SymbolPrim["k"], pen?: string) => prims.filter((p) => p.k === k && (pen === undefined || (p.k !== "fill" && p.pen === pen))).length;

describe("structural detail components", () => {
  it("every structural id is a detail component with a parametric form, and the rows pass conformance", () => {
    const listed = detailComponents().map((c) => c.id);
    for (const id of IDS) {
      expect([id, listed.includes(id)]).toEqual([id, true]);
      expect([id, (componentFormOf(id)?.options.length ?? 0) > 0]).toEqual([id, true]);
    }
    expect(STRUCTURAL_DETAIL_COMPONENTS.map((c) => c.id)).toEqual(IDS);
    expect(componentFormRowProblems(STRUCTURAL_COMPONENT_FORMS)).toEqual([]);
  });

  it("every form stays inside its unit box (centrelines aside), at every option value tried", () => {
    const samples: Record<string, ComponentOptions[]> = {
      "structural.rebar_hook": [{ bar: "#3", hook: "90" }, { bar: "#18", hook: "180" }],
      "structural.weld_symbol": [{ side: "both", fieldWeld: true, allAround: true, tail: "SMAW", length: "2-12" }],
      "structural.embed_plate": [{ studs: 8 }],
      "structural.base_plate": [{ holes: 0 }, { holes: 6 }],
      "structural.hss_section": [{ wall: 1 * IN }],
      "structural.dt_flange_connector": [{ jumper: "round_bar", gap: 3 * IN }],
    };
    for (const id of IDS) {
      for (const o of [{}, ...(samples[id] ?? [])]) {
        // Centrelines run past the part on purpose (a hole's centreline through and beyond the plate).
        const pts = shaped(id, o).sym.prims.flatMap((p) => (p.k === "circle" ? [p.c] : p.k === "line" && p.pattern === "center" ? [] : p.pts));
        const out = pts.filter(([u, v]) => u < -0.06 || u > 1.06 || v < -0.06 || v > 1.06);
        expect([id, o, out]).toEqual([id, o, []]);
      }
    }
  });

  it("draws the step with optional cross line and text, including an unlabelled symbol", () => {
    const step = shaped("structural.step_symbol");
    expect(step.labels).toMatchObject([{ text: "STEP", orientation: "along", mask: true }]);
    expect(step.sym.prims).toMatchObject([{ pen: "medium" }, { pen: "thin", pattern: "dashed" }]);
    const bare = shaped("structural.step_symbol", { label: "", crossLine: false });
    expect(bare.labels).toHaveLength(0);
    expect(bare.sym.prims).toEqual([step.sym.prims[0]]);
  });

  it("bar diameters and ACI standard hooks: 6/8/10 db bends, 12 db and max(4 db, 2-1/2\") extensions", () => {
    expect(barDiameterMm("#5")).toBeCloseTo(0.625 * IN, 9);
    expect(barDiameterMm("#18")).toBeCloseTo(2.257 * IN, 9);
    expect(() => barDiameterMm("#12")).toThrow('"#12" is not a bar size');
    expect(standardHook("#5", "90")).toEqual({ dbMm: 0.625 * IN, bendDiameterMm: 6 * 0.625 * IN, extensionMm: 12 * 0.625 * IN });
    expect(standardHook("#9", "90").bendDiameterMm).toBeCloseTo(8 * 1.128 * IN, 9);
    expect(standardHook("#14", "90").bendDiameterMm).toBeCloseTo(10 * 1.693 * IN, 9);
    expect(standardHook("#3", "180").extensionMm).toBeCloseTo(2.5 * IN, 9);
    expect(standardHook("#8", "180").extensionMm).toBeCloseTo(4 * IN, 9);
    // 90°: height = db/2 + (D/2 + db/2) + 12 db; the vertical leg's centreline sits db/2 inside the box.
    const h90 = hookCenterline("#5", "90", 18 * IN);
    const db = 0.625 * IN;
    expect(h90.heightMm).toBeCloseTo(db / 2 + 3.5 * db + 12 * db, 6);
    expect(h90.pts.at(-1)![0]).toBeCloseTo(18 * IN - db / 2, 6);
    // 180°: the return leg runs back by the extension at the top of the bend.
    const h180 = hookCenterline("#8", "180", 24 * IN);
    const R = 3 * IN + 0.5 * IN;
    expect(h180.heightMm).toBeCloseTo(IN + 2 * R, 6);
    expect(h180.pts.at(-1)![1]).toBeCloseTo(0.5 * IN + 2 * R, 6);
    expect(h180.pts.at(-2)![0] - h180.pts.at(-1)![0]).toBeCloseTo(4 * IN, 6);
  });

  it("sizes come from the options: a #8 dot is 1\", a hook's height from its bar, a strand grid from its count and spacing", () => {
    expect(shaped("structural.rebar_section", { bar: "#8" }).sym.widthMm).toBeCloseTo(IN, 6);
    expect(shaped("structural.rebar_section", { bar: "#8" }).sym.heightMm).toBeCloseTo(IN, 6);
    expect(shaped("structural.rebar_hook", { bar: "#5", hook: "90" }, { widthMm: 18 * IN }).sym.heightMm).toBeCloseTo(hookCenterline("#5", "90", 18 * IN).heightMm, 6);
    const grid = shaped("structural.strand_pattern", { strand: "0.6", rows: 2, columns: 5, spacing: 2 * IN });
    expect(grid.sym.widthMm).toBeCloseTo(4 * 2 * IN + 0.6 * IN, 6);
    expect(grid.sym.heightMm).toBeCloseTo(2 * IN + 0.6 * IN, 6);
    expect(count(grid.sym.prims, "fill")).toBe(10);
    // A given width wins; the height still follows the options.
    const plate = shaped("structural.embed_plate", { thickness: 0.5 * IN, studLength: 6 * IN }, { widthMm: 10 * IN }).sym;
    expect(plate.widthMm).toBeCloseTo(10 * IN, 6);
    expect(plate.heightMm).toBeCloseTo(6.5 * IN, 6);
  });

  it("counts and flags change the drawing: studs, rod holes, weld side, field weld, all-around, tail", () => {
    // Each stud has one medium head outline (a closed 5-point line) and two shank lines.
    const studs = (n: number) => shaped("structural.embed_plate", { studs: n }).sym.prims.filter((p) => p.k === "line" && p.pen === "medium" && p.pts.length === 5).length;
    expect([1, 3, 8].map(studs)).toEqual([1, 3, 8]);
    const hidden = (n: number) => shaped("structural.base_plate", { holes: n }).sym.prims.filter((p) => p.k === "line" && p.pattern === "hidden").length;
    expect([0, 2, 4].map(hidden)).toEqual([0, 4, 8]);

    const weld = (o: ComponentOptions) => shaped("structural.weld_symbol", o);
    const base = weld({});
    expect(base.labels.map((l) => [l.text, l.anchor, l.below === true])).toEqual([["1/4", "end", true]]);
    const both = weld({ side: "both", size: "5/16", length: "4" });
    expect(both.labels.map((l) => [l.text, l.below === true])).toEqual([["5/16", true], ["4", true], ["5/16", false], ["4", false]]);
    expect(count(both.sym.prims, "line") - count(base.sym.prims, "line")).toBe(1);
    expect(count(weld({ fieldWeld: true }).sym.prims, "fill") - count(base.sym.prims, "fill")).toBe(1);
    expect(count(weld({ allAround: true }).sym.prims, "circle")).toBe(1);
    expect(count(base.sym.prims, "circle")).toBe(0);
    expect(weld({ tail: "TYP." }).labels.some((l) => l.text === "TYP." && l.anchor === "start")).toBe(true);

    const pad = (p: string) => shaped("structural.bearing_pad", { pad: p }).sym.prims;
    expect(JSON.stringify(pad("elastomeric"))).not.toEqual(JSON.stringify(pad("random_fiber")));
    expect(shaped("structural.grout_pad", { shoulder: "sloped" }).sym.prims.find((p) => p.k === "fill")).toMatchObject({ k: "fill", grey: 1 });
  });

  it("the HSS wall option sets the inner outline one wall inside the outer, both cut wide", () => {
    const { sym: s } = shaped("structural.hss_section", { wall: 0.5 * IN }, { widthMm: 8 * IN, heightMm: 6 * IN });
    const outlines = s.prims.filter((p): p is Extract<SymbolPrim, { k: "line" }> => p.k === "line");
    expect(outlines.map((p) => p.pen)).toEqual(["wide", "wide"]);
    const xs = (p: Extract<SymbolPrim, { k: "line" }>) => p.pts.map(([u]) => u * 8 * IN);
    expect(Math.min(...xs(outlines[1]!))).toBeCloseTo(0.5 * IN, 3);
    expect(Math.max(...xs(outlines[1]!))).toBeCloseTo(7.5 * IN, 3);
    expect(count(s.prims, "fill")).toBe(1);
    expect(count(shaped("structural.hss_section", { poche: "none" }).sym.prims, "fill")).toBe(0);
  });

  it("lineweight hierarchy: cut steel wide, reinforcing heavy, hardware medium, hatching and weld linework thin", () => {
    const at = (id: string, o: ComponentOptions = {}) => pens(shaped(id, o).sym.prims);
    expect(at("structural.rebar_hook")).toEqual(new Set(["heavy"]));
    expect(at("structural.hss_section")).toEqual(new Set(["wide"]));
    expect(at("structural.weld_symbol", { fieldWeld: true, allAround: true, tail: "X", side: "both" })).toEqual(new Set(["thin"]));
    expect(at("structural.anchor_rod")).toEqual(new Set(["medium", "thin"]));
    expect(at("structural.headed_stud")).toEqual(new Set(["medium", "thin"]));
    expect(at("structural.embed_plate")).toEqual(new Set(["wide", "medium", "thin"]));
    expect(at("structural.base_plate")).toEqual(new Set(["wide", "thin"]));
    expect(at("structural.bearing_pad")).toEqual(new Set(["wide", "thin"]));
    expect(at("structural.bearing_pad", { pad: "random_fiber" })).toEqual(new Set(["wide", "thin"]));
    expect(at("structural.dt_flange_connector")).toEqual(new Set(["wide", "heavy"]));
    expect(at("structural.grout_pad")).toEqual(new Set(["medium"]));
    // Hatch and stipple are thin or fills, never heavier than their outline.
    const pad = shaped("structural.bearing_pad").sym.prims.filter((p) => p.k === "line");
    expect(pad.filter((p) => p.k === "line" && p.pen === "wide")).toHaveLength(1);
    // A rebar dot is a solid fill.
    expect(shaped("structural.rebar_section").sym.prims).toEqual([expect.objectContaining({ k: "fill", grey: 0 })]);
  });

  it("refuses bad options in plain words, naming the option and what it takes", () => {
    const check = (id: string, o: ComponentOptions) => componentOptionProblems(id, componentFormOf(id), o);
    expect(check("structural.rebar_section", { bar: "#5" })).toEqual([]);
    expect(check("structural.rebar_section", { bar: "#12" })).toEqual(['Option "bar" (Bar size) of "structural.rebar_section" can\'t be "#12"; give one of #3, #4, #5, #6, #7, #8, #9, #10, #11, #14, #18.']);
    expect(check("structural.rebar_hook", { hook: "135" })[0]).toContain("one of 90, 180");
    expect(check("structural.embed_plate", { studs: 0 })[0]).toContain("a whole number from 1 to 8");
    expect(check("structural.embed_plate", { studs: 2.5 })[0]).toContain("a whole number from 1 to 8");
    expect(check("structural.hss_section", { wall: 0.01 })[0]).toContain('a length from 0\'-0 1/8" to 0\'-1"');
    expect(check("structural.weld_symbol", { fieldWeld: "yes" })[0]).toContain("true or false");
    expect(check("structural.weld_symbol", { size: "1/4 FILLET BOTH SIDES" })[0]).toContain("at most 12 characters");
    expect(check("structural.anchor_rod", { grade: "F1554" })).toEqual(['Detail component "structural.anchor_rod" has no option "grade". Its options: diameter, projection.']);
  });

  it("hatchBox clips its lines to the box", () => {
    const segs = hatchBox(0, 0, 100, 20, 45, 5);
    expect(segs.length).toBeGreaterThan(10);
    for (const [[ax, ay], [bx, by]] of segs) for (const [x, y] of [[ax, ay], [bx, by]] as const) expect(x >= -1e-6 && x <= 100 + 1e-6 && y >= -1e-6 && y <= 20 + 1e-6).toBe(true);
  });
});
