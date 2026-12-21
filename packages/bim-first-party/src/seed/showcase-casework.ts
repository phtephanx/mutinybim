// SPDX-License-Identifier: Apache-2.0
import { productBody, type PartTypeDefinition, type SymbolPrimitive } from "@permitzip/bim-kernel";
import { allowance, length, mm, textField } from "./showcase-coordination";

const quartz = "architecture.quartz_counter";
const marble = "architecture.marble_carrara";
const walnut = "architecture.walnut_wood";
const brass = "architecture.brass_brushed";
const steel = "architecture.brushed_stainless";
const china = "architecture.vitreous_china";
const dark = "architecture.charcoal_metal";
const inch = 25.4;
const lavSheet = "https://techcomm.kohler.com/techcomm/pdf/K-2210_spec_US-CA_Kohler_en.pdf";
const sinkSheet = "https://www.elkayfiles.com/spec-sheets/lr2522_spec.pdf";
const sinkY = 314.5, lavY = 315;
const sinkWidth = 24.375 * inch, sinkDepth = 21.375 * inch;
export const kitchenetteBowl = { bowl_length_in: 21, bowl_width_in: 15.75, bowl_depth_in: 7.75, bowl_count: 1 } as const;
const bowlWidth = kitchenetteBowl.bowl_length_in * inch, bowlDepth = kitchenetteBowl.bowl_width_in * inch;
const ovalWidth = 432, ovalDepth = 356;
const lavPitch = 3.6 * 304.8;

function ellipticalArc(x: number, y: number, w: number, d: number, quadrant: number) {
  return Array.from({ length: 13 }, (_, j): [number, number] => {
    const a = (quadrant + j / 12) * Math.PI / 2;
    return [x + Math.cos(a) * w / 2, y + Math.sin(a) * d / 2];
  });
}

// The same arcs form both the inside of the bowl and the edges of the opening.
// Corners fill the rectangular deck back to that arc without plugging the well.
function corners(body: ReturnType<typeof productBody>, mat: string, x: number, y: number, z: number, w: number, d: number, rx: number, ry: number, height: number) {
  for (let i = 0; i < 4; i++) {
    const sx = i === 0 || i === 3 ? 1 : -1, sy = i < 2 ? 1 : -1;
    const cx = x + sx * w / 2, cy = y + sy * d / 2;
    const edge = ellipticalArc(cx - sx * rx, cy - sy * ry, 2 * rx, 2 * ry, i);
    body.geometry.push({ kind: "extrusion", profile: [[cx, cy], ...edge.reverse()], z, height, material: mat });
  }
}

export function vanity() {
  const body = productBody();
  const { box } = body;
  const edge = lavPitch / 2 + ovalWidth / 2;
  const back = lavY - ovalDepth / 2, front = lavY + ovalDepth / 2;
  box(quartz, 0, back / 2, 844, 2032, back, 40);
  box(quartz, 0, (610 + front) / 2, 844, 2032, 610 - front, 40);
  box(quartz, 0, lavY, 844, lavPitch - ovalWidth, ovalDepth, 40);
  for (const side of [-1, 1]) {
    box(quartz, side * (1016 + edge) / 2, lavY, 844, 1016 - edge, ovalDepth, 40);
    corners(body, quartz, side * lavPitch / 2, lavY, 824, ovalWidth, ovalDepth, ovalWidth / 2, ovalDepth / 2, 40);
    box(walnut, side * 998, 287, mm("apron", -.5, 824), 36, 574, mm("apron"));
    box(steel, side * 930, 28, 772, 42, 12, 102);
    box(steel, side * 930, 219, 816, 42, 370, 16);
  }
  box(quartz, 0, 12, mm("splash", .5, 864), 2032, 24, mm("splash"));
  box(walnut, 0, 592, mm("apron", -.5, 824), 2032, 36, mm("apron"));
  return {
    typeParams: [textField("material_id", "Worktop"), textField("cut_sheet", "Lavatory reference"), textField("reference_notes", "Layout"),
      length("splash", "Backsplash height", 50, 250), length("apron", "Apron drop", 60, 134)],
    typeValues: { material_id: quartz, cut_sheet: lavSheet, splash: 102, apron: 134,
      reference_notes: "Custom 40 mm top. Two nominal 432 × 356 mm oval openings at 1097.28 mm centres. Use current Kohler template for cutting. Verify knee space and support separately." },
    geometry: body.geometry,
  };
}

export function kitchenette() {
  const body = productBody();
  const { box, cylinder } = body;
  const back = sinkY - sinkDepth / 2, front = sinkY + sinkDepth / 2;
  box(marble, 0, back / 2, 894, sinkWidth, back, 40);
  box(marble, 0, (635 + front) / 2, 894, sinkWidth, 635 - front, 40);
  corners(body, marble, 0, sinkY, 874, sinkWidth, sinkDepth, 38.1, 38.1, 40);
  box(marble, 0, 12, mm("splash", .5, 914), 2590, 24, mm("splash"));
  box(brass, 0, mm("kick", -.5, 305), 50, 2550, mm("kick", -1, 610), 100);
  box(walnut, 0, 300, 109, 2590, 580, 18);
  for (const s of [-1, 1]) {
    box(marble, s * (1295 + sinkWidth / 2) / 2, 317.5, 894, 1295 - sinkWidth / 2, 635, 40);
    // Leave the sink base open for the basket and field trap.
    for (const x of [390, 1286]) box(walnut, s * x, 300, 496, 18, 580, 756);
    for (const z of [352, 590]) box(walnut, s * 838, 291, z, 878, 530, 18);
    for (const [center, width, pull] of [[195, 386, 43], [616, 448, 795], [1068, 448, 886]] as const) {
      box(walnut, center * s, 600, 487, width, 20, 766);
      cylinder(brass, pull * s, 628, 709, 6, 152);
      for (const z of [650, 768]) cylinder(brass, pull * s, 619, z, 5, 18, "y");
    }
  }
  return {
    typeParams: [textField("material_id", "Worktop"), textField("cut_sheet", "Sink reference"), textField("reference_notes", "Layout"),
      length("splash", "Backsplash height", 50, 250), length("kick", "Toe recess", 45, 120)],
    typeValues: { material_id: marble, splash: 102, kick: 80, cut_sheet: sinkSheet,
      reference_notes: "Custom base with 762 mm clear sink bay. LR2522 sheet p. 1, template 1000001188. Nominal 24⅜ × 21⅜ in opening with 1½ in radii. Verify against actual sink before cutting." },
    geometry: body.geometry,
  };
}

export function basin(lav: boolean): Pick<PartTypeDefinition, "geometry" | "symbol" | "clearances"> {
  const body = productBody();
  const { box, cylinder, geometry } = body;
  const symbol: SymbolPrimitive[] = [];
  const faucetY = lav ? 74 : sinkY - 8.25 * inch;
  const deck = lav ? 864 : 914 + 1.2;
  const drainY = lav ? lavY : 349;
  if (lav) {
    // The mounting flange is below the quartz. Three stepped rings suggest
    // the curved sidewall and leave a 112 mm-deep open bowl.
    const outline: [number, number][] = [];
    for (let i = 0; i < 4; i++) {
      outline.push(...ellipticalArc(0, lavY, ovalWidth, ovalDepth, i).slice(0, -1));
      for (const [w, d, wi, di, z, height] of [[492, 411, ovalWidth, ovalDepth, 801, 23], [458, 376, 364, 286, 757, 44], [388, 311, 244, 176, 712, 45]] as const) {
        const outer = ellipticalArc(0, lavY, w, d, i);
        const inner = ellipticalArc(0, lavY, wi, di, i).reverse();
        geometry.push({ kind: "extrusion", profile: [...outer, ...inner], z, height, material: china });
      }
    }
    body.oval(china, 0, lavY, 688, 287, 210, 24);
    cylinder(steel, 0, drainY, 714, 22, 4);
    cylinder(dark, 0, drainY, 717, 13, 2);
    cylinder(steel, 0, drainY, 685, mm("connection_size", .5), 6);
    symbol.push({ kind: "polyline", points: outline, closed: true, pen: "thin" });
  } else {
    const y = sinkY + inch, r = 1.75 * inch, gauge = 1.2, h = kitchenetteBowl.bowl_depth_in * inch;
    const w = bowlWidth, d = bowlDepth, z = deck - h;
    const outline: [number, number][] = [];
    for (let i = 0; i < 4; i++) {
      const cx = (i === 0 || i === 3 ? 1 : -1) * (w / 2 - r);
      const cy = y + (i < 2 ? 1 : -1) * (d / 2 - r);
      const inner = ellipticalArc(cx, cy, 2 * r, 2 * r, i);
      outline.push(...inner);
      const outer = ellipticalArc(cx, cy, 2 * (r + gauge), 2 * (r + gauge), i);
      geometry.push({ kind: "extrusion", profile: [...outer, ...inner.reverse()], z, height: h, material: steel });
    }
    corners(body, steel, 0, y, 914, w, d, r, r, gauge);
    geometry.push({ kind: "extrusion", profile: outline, z, height: gauge, material: steel });
    for (const side of [-1, 1]) {
      box(steel, side * (w + gauge) / 2, y, z + h / 2, gauge, d - 2 * r, h);
      box(steel, 0, y + side * (d + gauge) / 2, z + h / 2, w - 2 * r, gauge, h);
      box(steel, side * (25 * inch + w) / 4, sinkY, 914.6, 2 * inch, 22 * inch, gauge);
      const strip = (22 * inch - d) / 2 - side * inch;
      box(steel, 0, sinkY + side * (22 * inch - strip) / 2, 914.6, w, strip, gauge);
      cylinder(steel, side * 4 * inch, faucetY, deck + 3, 23, 6);
      cylinder(steel, side * 4 * inch, faucetY, deck + 21, 15, 30);
    }
    cylinder(steel, 0, drainY, z + 2, 1.75 * inch, 4);
    cylinder(dark, 0, drainY, z + 5, 28, 2);
    for (let i = 0; i < 8; i++) cylinder(steel, Math.cos(i * Math.PI / 4) * 22, drainY + Math.sin(i * Math.PI / 4) * 22, z + 7, 4, 2);
    cylinder(steel, 0, drainY, z - 4.7625, 36, 9.525);
    cylinder(steel, 0, drainY, (z - 9.525 + 700) / 2, mm("connection_size", .5), z - 9.525 - 700);
    symbol.push({ kind: "rect", center: [0, sinkY], size: [635, 558.8], fill: "mask", pen: "thin" },
      { kind: "polyline", points: outline, closed: true, pen: "thin" });
  }
  // The project faucet is supplied separately from the bowl.
  const reach = lav ? 148 : 199, h = lav ? 120 : 250;
  cylinder(steel, 0, faucetY, deck + 4, 24, 8);
  cylinder(steel, 0, faucetY, deck + h / 2, 13, h);
  cylinder(steel, 0, faucetY + reach / 2, deck + h, 13, reach + 24, "y");
  cylinder(steel, 0, faucetY + reach, deck + h - 19, 11, 38);
  symbol.push({ kind: "circle", center: [0, drainY], radius: lav ? 22 : 44.45, pen: "thin" },
    { kind: "line", from: [0, faucetY], to: [0, faucetY + reach], pen: "thin" });
  return { geometry, symbol, clearances: allowance("left", 760).clearances };
}

export function basinNotes(lav: boolean) {
  const notes = lav
    ? "Caxton K-2210 pp. 2–3. 492 × 411 mm rim below deck, 432 × 356 × 112 mm open basin. Stepped china approximates curves. Use Kohler template."
    : "LR2522 pp. 1–2. 25 × 22 × 8⅛ in overall, 21 × 15¾ × 7¾ in well. Three-hole deck. Radius and drain offset approximate.";
  return {
    params: [
      length("connection_size", "Waste rough-in", 31.75, 50.8),
      length("cw_connection_size", "Cold water rough-in", 9.525, 19.05),
      length("hw_connection_size", "Hot water rough-in", 9.525, 19.05),
      length("vent_size", "Vent at field trap", 31.75, 50.8),
      length("rim_height", "Deck level", (lav ? 34 : 36) * inch, (lav ? 34 : 36) * inch),
      textField("cut_sheet", "Fixture literature"), textField("reference_notes", "Coordination basis"), allowance("left", 760).param],
    values: { cut_sheet: lav ? lavSheet : sinkSheet, service_depth: 760,
      reference_notes: notes + " Faucet, drain and supply stubs are project allowances. Waste, hot, cold and vent ports are field rough-ins for the assembly. Vent at field trap." },
  };
}
