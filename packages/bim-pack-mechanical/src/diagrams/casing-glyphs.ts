// SPDX-License-Identifier: Apache-2.0
import type { OneLineItem, PartSection, SchematicRoleGlyphDef, Vec2 } from "@permitzip/bim-kernel";

/**
 * A unit's sections as symbols across one continuous duct: the drawing on the
 * Building Automation flow sheet. The filter, coil, damper and fan are the
 * ones that sheet was first drawn with; here each is placed by the section it
 * stands for. A coil says what it is ("DX", "HGR", "EH", "GAS") and whether it
 * heats or cools; a damper only shows a motor when its section says it modulates.
 */
type InCasing = NonNullable<SchematicRoleGlyphDef["renderInCasing"]>;
type Box = Parameters<InCasing>[1];
type Context = Parameters<InCasing>[2];
type Weight = "thin" | "medium" | "heavy";

const r2 = (v: number): number => Math.round(v * 100) / 100;

/** Pen for one symbol, in its own axes: `along` the stream and `across` it, from the box centre. */
function pen(box: Box, ctx: Context) {
  const items: OneLineItem[] = [];
  const down = ctx.flow === "vertical";
  const half = (down ? box.widthMm : box.heightMm) / 2;
  const at = (along: number, across: number): Vec2 => (down ? { x: r2(box.center.x + across), y: r2(box.center.y - along) } : { x: r2(box.center.x + along), y: r2(box.center.y + across) });
  const { nodeId } = ctx;
  return {
    items,
    half,
    width: (down ? box.heightMm : box.widthMm) / 2,
    line: (a: [number, number], b: [number, number], weight: Weight = "thin"): void => void items.push({ shape: "line", points: [at(...a), at(...b)], weight, nodeId }),
    poly: (points: readonly [number, number][], weight: Weight = "thin", closed = false): void => void items.push({ shape: "polyline", points: points.map((p) => at(...p)), weight, nodeId, closed }),
    circle: (along: number, across: number, radiusMm: number, weight: Weight = "thin"): void => void items.push({ shape: "circle", center: at(along, across), radiusMm, weight, nodeId, fill: "mask" }),
    text: (along: number, across: number, text: string, size = 3.6, room = 24): void => {
      const c = at(along, across);
      items.push({ shape: "text", at: { x: r2(c.x - room / 2), y: r2(c.y + size * 0.88) }, widthMm: room, textSizeMm: size, lines: [{ text, bold: true }], nodeId, align: "center" });
    },
  };
}

const coil = (words: (values: Context["values"]) => string, sign: "+" | "-"): InCasing => (_section, box, ctx) => {
  const p = pen(box, ctx);
  const w = p.width;
  p.poly([[-w, -p.half], [w, -p.half], [w, p.half], [-w, p.half]], "medium", true);
  p.line([-w, -p.half], [w, p.half], "medium");
  p.text(-w * 0.3, p.half * 0.55, words(ctx.values), 3.4, 2 * w);
  p.text(w * 0.48, -p.half * 0.55, sign, 4.4, w);
  return p.items;
};

/** How far a section's symbol stands off the duct wall: a damper's own motor, or a detector's head. */
export function casingGlyphReachMm(section: PartSection): number {
  if (section.role === "smoke_detector") return 10.4;
  return section.role === "damper" && section.params?.["actuators"] === "separate" ? 14 : 0;
}

const damper: InCasing = (section, box, ctx) => {
  const p = pen(box, ctx);
  p.line([0, -p.half], [0, p.half], "medium");
  const blade = p.half / 4;
  for (const across of [-3, -1, 1, 3]) p.line([-blade * 1.4, across * blade - blade * 0.6], [blade * 1.4, across * blade + blade * 0.6], "heavy");
  // Only a motor the part states. One motor for both dampers joins two sections, so the drawing that places them draws it.
  if (section.params?.["actuators"] === "separate") {
    const out = p.half + casingGlyphReachMm(section);
    p.line([0, p.half], [0, out - 9], "thin");
    p.poly([[-4, out - 9], [4, out - 9], [4, out], [-4, out]], "medium", true);
    p.text(0, out - 4.5, "M", 3.8, 8);
  }
  return p.items;
};

const fan: InCasing = (_section, box, ctx) => {
  const p = pen(box, ctx);
  const r = Math.min(p.half * 0.82, p.width);
  p.circle(0, 0, r, "heavy");
  p.circle(0, 0, r * 0.19, "medium");
  for (let blade = 0; blade < 5; blade += 1) {
    const polar = (radius: number, offset: number): [number, number] => {
      const a = (2 * Math.PI * blade) / 5 + offset;
      return [r * radius * Math.cos(a), r * radius * Math.sin(a)];
    };
    p.poly([polar(0.19, 0), polar(0.69, 0.1), polar(0.85, 0.42), polar(0.69, 0.72), polar(0.19, 0.38)]);
  }
  return p.items;
};

const filter: InCasing = (_section, box, ctx) => {
  const p = pen(box, ctx);
  const [w, h] = [p.width * 0.62, p.half];
  p.poly([[-w, -h], [w, -h], [w, h], [-w, h]], "medium", true);
  // Both sets of hatch lines, clipped to the filter.
  for (let offset = -2 * h; offset < 2 * w; offset += 5) {
    const from = Math.max(0, -offset);
    const to = Math.min(2 * h, 2 * w - offset);
    if (to > from) for (const d of [-1, 1]) p.line([-w + offset + from, d * (from - h)], [-w + offset + to, d * (to - h)]);
  }
  return p.items;
};

const hood: InCasing = (_section, box, ctx) => {
  const p = pen(box, ctx);
  p.line([-p.width, -p.half], [-p.width, p.half], "medium");
  for (let across = -p.half + 3; across < p.half; across += 5) p.line([-p.width, across], [-p.width + 6, across - 3], "medium");
  p.text(p.width * 0.35, 0, "HOOD", 3.2, 2 * p.width);
  return p.items;
};

/** A weighted blade that air pressure opens. */
const barometric: InCasing = (_section, box, ctx) => {
  const p = pen(box, ctx);
  p.line([0, -p.half], [0, p.half], "thin");
  p.line([0, p.half], [p.half * 0.75, -p.half * 0.55], "heavy");
  p.circle(p.half * 0.75, -p.half * 0.55, 1.6, "medium");
  return p.items;
};

const smokeDetector: InCasing = (_section, box, ctx) => {
  const p = pen(box, ctx);
  p.line([0, p.half], [0, -p.half * 0.4], "medium");
  p.circle(0, p.half + 5.2, 5.2, "medium");
  p.text(0, p.half + 5.2, "SD", 3.6, 10);
  return p.items;
};

/** A probe through the duct wall into the stream. Its point tag says what it reads. */
const sensor: InCasing = (_section, box, ctx) => {
  const p = pen(box, ctx);
  p.line([0, p.half], [0, 1.6], "thin");
  p.circle(0, 0, 1.6, "medium");
  return p.items;
};

const word = (words: Readonly<Record<string, string>>, otherwise: string) => (values: Context["values"]): string => words[String(values["medium"] ?? "")] ?? otherwise;
export const COIL_WORDS = {
  cooling: { dx: "DX", chw: "CHW", chilled_water: "CHW" },
  heating: { electric: "EH", gas: "GAS", hw: "HW", hot_water: "HW", dx: "HP" },
  reheat: { hot_gas: "HGR", electric: "ERH", hw: "RH", hot_water: "RH" },
} as const;

export const CASING_GLYPHS: Readonly<Record<string, InCasing>> = {
  intake: hood,
  damper,
  // The stream itself: its number, name and airflow say what it is.
  return: () => [],
  mixing_box: () => [],
  filter,
  cooling_coil: coil(word(COIL_WORDS.cooling, "CLG"), "-"),
  heating_coil: coil(word(COIL_WORDS.heating, "HTG"), "+"),
  reheat: coil(word(COIL_WORDS.reheat, "RH"), "+"),
  fan,
  powered_exhaust: fan,
  relief: barometric,
  smoke_detector: smokeDetector,
  sensor,
};
