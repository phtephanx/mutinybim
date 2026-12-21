import { linearLight, parseHexColor, relativeLuminance } from "../materials/luminance";
import { OutlineGrid } from "../outline-grid";
import { pointInPolygon } from "./polygon-clip";
import { TEXT_TONE_GREY, fillGrey, type Primitive } from "./sheet";
import type { Vec2 } from "../types";

type Fill = Extract<Primitive, { kind: "fill" }>;
type Text = Extract<Primitive, { kind: "text" }>;

/** WCAG 2.1 AA for body text. */
const MIN_RATIO = 4.5;

const INK_MIN = MIN_RATIO * 0.05 - 0.05;

function fillLuminance(p: Fill): number {
  const rgb = p.color ? parseHexColor(p.color) : null;
  const grey = fillGrey(p.grey, p.tone);
  // The same scene can print in colour or in monochrome.
  return Math.min(linearLight(grey), rgb === null ? 1 : relativeLuminance(rgb));
}

/** Points along a text's middle line, turned with it. */
function pointsAlong(p: Text): Vec2[] {
  const width = p.text.length * p.size * 0.6;
  const start = p.anchor === "start" ? 0 : p.anchor === "end" ? -width : -width / 2;
  const dy = p.vAlign === "middle" ? 0 : -p.size / 2;
  const a = ((p.rotate ?? 0) * Math.PI) / 180;
  return [0.15, 0.5, 0.85].map((t) => {
    const dx = start + width * t;
    return { x: p.at.x + dx * Math.cos(a) - dy * Math.sin(a), y: p.at.y + dx * Math.sin(a) + dy * Math.cos(a) };
  });
}

/** Print grey labels in ink where needed. Even black needs a white knockout on very dark fills. */
export function inkGreyTextOnFills(prims: readonly Primitive[]): Primitive[] {
  const fills = new OutlineGrid<{ outline: readonly Vec2[]; luminance: number }>(10, (outline, at) => pointInPolygon(at, outline));
  const out = prims.slice();
  let darkest = 1;
  for (let i = 0; i < prims.length; i++) {
    const p = prims[i]!;
    if (p.kind === "fill") {
      const luminance = fillLuminance(p);
      darkest = Math.min(darkest, luminance);
      fills.add({ outline: p.points, luminance });
      continue;
    }
    if (p.kind !== "text" || p.mask || p.href || !p.text) continue;
    const grey = TEXT_TONE_GREY[p.tone ?? "ink"];
    if (!grey && p.color && !/^#(?:000|000000)$/.test(p.color)) continue;
    const needs = MIN_RATIO * (linearLight(grey) + 0.05) - 0.05;
    if (darkest >= needs) continue;
    let ground = 1;
    for (const q of pointsAlong(p)) {
      const under = fills.lastAt(q);
      if (under) ground = Math.min(ground, under.luminance);
      if (ground < INK_MIN) break;
    }
    if (ground >= needs) continue;
    const { tone: _tone, color: _color, ...ink } = p;
    out[i] = ground < INK_MIN ? { ...ink, mask: true } : ink;
  }
  return out;
}
