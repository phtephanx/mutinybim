/**
 * @jest-environment node
 *
 * Fillets belong to the section. A rolled profile comes in with its actual shape, fillets
 * drawn as short lines, as the member's own section outline (#923). A section whose arcs make
 * one circle reads as that circle. Synthetic STEP only.
 */
import { sectionProperties, type Beam, type Column } from "@permitzip/bim-kernel";
import { importIfc } from "../src";
import { hostModel, IfcText } from "./i9-fixtures";

const opts = { model: hostModel(), referenceId: "ref", sourceKey: "v1", sourceId: "ver-1", label: "Steel", disciplines: ["structure"] };

/** W250×67: 257 deep, 204 wide, web 8.9, flanges 15.7, root fillets 12.7 (radians: the file assigns no angle unit). */
const D = 257;
const B = 204;
const TW = 8.9;
const TF = 15.7;
const R = 12.7;

function line(f: IfcText, points: readonly (readonly [number, number])[]): number {
  return f.add("IFCPOLYLINE", `(${points.map(([x, y]) => `#${f.pt(x, y)}`).join(",")})`);
}

/** A fillet: the arc of radius `R` about `centre`, clockwise from angle `from` to `to` (degrees), as Revit writes it. */
function fillet(f: IfcText, centre: readonly [number, number], from: number, to: number): number {
  const circle = f.add("IFCCIRCLE", `#${f.axis2(centre)},${R}`);
  const rad = (deg: number) => ((deg % 360) * Math.PI) / 180;
  return f.add("IFCTRIMMEDCURVE", `#${circle},(IFCPARAMETERVALUE(${rad(from)})),(IFCPARAMETERVALUE(${rad(to)})),.F.,.PARAMETER.`);
}

/** The I section centred on its own origin, anticlockwise, with a fillet at each of the four web roots. */
function iSection(f: IfcText): number {
  const [b, d, w, t] = [B / 2, D / 2, TW / 2, TF];
  const curves = [
    line(f, [[-b, -d], [b, -d], [b, -d + t], [w + R, -d + t]]),
    fillet(f, [w + R, -d + t + R], 270, 180),
    line(f, [[w, -d + t + R], [w, d - t - R]]),
    fillet(f, [w + R, d - t - R], 180, 90),
    line(f, [[w + R, d - t], [b, d - t], [b, d], [-b, d], [-b, d - t], [-w - R, d - t]]),
    fillet(f, [-w - R, d - t - R], 90, 0),
    line(f, [[-w, d - t - R], [-w, -d + t + R]]),
    fillet(f, [-w - R, -d + t + R], 360, 270),
    line(f, [[-w - R, -d + t], [-b, -d + t], [-b, -d]]),
  ];
  const segs = curves.map((c) => f.add("IFCCOMPOSITECURVESEGMENT", `.CONTINUOUS.,.T.,#${c}`));
  const curve = f.add("IFCCOMPOSITECURVE", `(${segs.map((s) => `#${s}`).join(",")}),.F.`);
  return f.add("IFCARBITRARYCLOSEDPROFILEDEF", `.AREA.,'W250X67',#${curve}`);
}

/** A round section of radius 150 written as two half circles. */
function roundSection(f: IfcText): number {
  const circle = f.add("IFCCIRCLE", `#${f.axis2([0, 0])},150.`);
  const halves = [[0, Math.PI], [Math.PI, 2 * Math.PI]].map(([a, b]) => f.add("IFCTRIMMEDCURVE", `#${circle},(IFCPARAMETERVALUE(${a})),(IFCPARAMETERVALUE(${b})),.T.,.PARAMETER.`));
  const segs = halves.map((c) => f.add("IFCCOMPOSITECURVESEGMENT", `.CONTINUOUS.,.T.,#${c}`));
  return f.add("IFCARBITRARYCLOSEDPROFILEDEF", `.AREA.,$,#${f.add("IFCCOMPOSITECURVE", `(${segs.map((s) => `#${s}`).join(",")}),.F.`)}`);
}

function linkedReasons(plan: ReturnType<typeof importIfc>): string[] {
  return plan.report.classes.flatMap((c) => c.linked.flatMap((l) => Array<string>(l.count).fill(l.reason))).sort();
}

function start(): IfcText {
  const f = IfcText.start();
  f.storey("Level 1", 0);
  return f;
}

describe("a member whose section is a rolled shape with fillet arcs", () => {
  /** The W250×67 above with its fillets: the flanges and web, plus the four root fillets (a square less a quarter circle each). */
  const AREA = 2 * B * TF + TW * (D - 2 * TF) + 4 * (1 - Math.PI / 4) * R * R;

  it("a rolled beam comes in with its fillets in its own section outline", () => {
    const f = start();
    // Along +x, the section's y up, its top at 3000.
    f.product("Level 1", "IFCBEAM", "B1", [0, 0, 3000 - D / 2], f.body([f.extrude(iSection(f), 6000, f.axis3([0, 0, 0], [1, 0, 0], [0, 1, 0]))]), ".BEAM.");
    const plan = importIfc(f.text(), opts);
    const beams = plan.records.filter((r): r is Beam => r.kind === "beam");
    expect(linkedReasons(plan)).toEqual([]);
    expect(beams).toHaveLength(1);
    const b = beams[0]!;
    expect([b.widthMm, b.depthMm]).toEqual([B, D]);
    // The profile's own name isn't read yet: the beam is named by its size.
    expect(b.sectionName).toBe(`${B}×${D}`);
    // The fillets come in as short chords across each arc, which keep a sliver more steel than the arc: within 1%.
    const area = sectionProperties(b.sectionOutline!).areaMm2;
    expect(area).toBeGreaterThanOrEqual(AREA);
    expect(area).toBeLessThan(AREA * 1.01);
    expect(b.placement).toMatchObject({ kind: "line", startOffsetMm: 3000, vertical: "top" });
  });

  it("both rolled columns come in with their own section outline", () => {
    const f = start();
    f.product("Level 1", "IFCCOLUMN", "C1", [1000, 2000, 0], f.body([f.extrude(iSection(f), 3000)]), ".COLUMN.");
    f.product("Level 1", "IFCCOLUMN", "C2", [5000, 2000, 0], f.body([f.extrude(iSection(f), 3000)]), ".COLUMN.");
    const plan = importIfc(f.text(), opts);
    const columns = plan.records.filter((r): r is Column => r.kind === "column");
    expect(linkedReasons(plan)).toEqual([]);
    expect(columns.map((c) => [c.position, c.size])).toEqual([[{ x: 1000, y: 2000 }, { x: B, y: D }], [{ x: 5000, y: 2000 }, { x: B, y: D }]]);
    expect(sectionProperties(columns[0]!.sectionOutline!).areaMm2).toBeLessThan(AREA * 1.01);
  });

  it("a column whose arcs make one circle reads as that circle, not a box", () => {
    const f = start();
    f.product("Level 1", "IFCCOLUMN", "Round", [0, 0, 0], f.body([f.extrude(roundSection(f), 3000)]), ".COLUMN.");
    const plan = importIfc(f.text(), opts);
    expect(plan.records.filter((r) => r.kind === "column")).toEqual([]);
    expect(linkedReasons(plan)).toEqual(["its section isn't a rectangle"]);
  });

  it("a tube with rounded corners (a section with a void) stays linked: a native column is solid, so the hole would be lost", () => {
    const f = start();
    // 200 x 200 outside, corners rounded to R about (+-(100 - R), +-(100 - R)), anticlockwise; a 160 x 160 hole.
    const c = 100 - R;
    const corner = (cx: number, cy: number, from: number) => {
      const circle = f.add("IFCCIRCLE", `#${f.axis2([cx, cy])},${R}`);
      const rad = (deg: number) => (deg * Math.PI) / 180;
      return f.add("IFCTRIMMEDCURVE", `#${circle},(IFCPARAMETERVALUE(${rad(from)})),(IFCPARAMETERVALUE(${rad(from + 90)})),.T.,.PARAMETER.`);
    };
    const curves = [
      line(f, [[-c, -100], [c, -100]]), corner(c, -c, 270),
      line(f, [[100, -c], [100, c]]), corner(c, c, 0),
      line(f, [[c, 100], [-c, 100]]), corner(-c, c, 90),
      line(f, [[-100, c], [-100, -c]]), corner(-c, -c, 180),
    ];
    const segs = curves.map((x) => f.add("IFCCOMPOSITECURVESEGMENT", `.CONTINUOUS.,.T.,#${x}`));
    const outer = f.add("IFCCOMPOSITECURVE", `(${segs.map((x) => `#${x}`).join(",")}),.F.`);
    const hole = line(f, [[-80, -80], [-80, 80], [80, 80], [80, -80], [-80, -80]]);
    const profile = f.add("IFCARBITRARYPROFILEDEFWITHVOIDS", `.AREA.,$,#${outer},(#${hole})`);
    f.product("Level 1", "IFCCOLUMN", "Tube", [0, 0, 0], f.body([f.extrude(profile, 3000)]), ".COLUMN.");
    const plan = importIfc(f.text(), opts);
    expect(plan.records.filter((r) => r.kind === "column")).toEqual([]);
    expect(linkedReasons(plan)).toEqual(["its shape is an outline with holes"]);
  });

  it("a slab or wall with the same outline isn't read as a box: its outline is its plan", () => {
    const f = start();
    f.product("Level 1", "IFCWALL", "W", [0, 0, 0], f.body([f.extrude(iSection(f), 3000)]));
    const plan = importIfc(f.text(), opts);
    expect(plan.records.filter((r) => r.kind === "wall")).toEqual([]);
    expect(linkedReasons(plan)).toEqual([expect.stringMatching(/^its footprint isn't one straight piece/)]);
  });
});
