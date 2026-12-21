import { paperTextWidth } from "../annotation/annotations";
import { clipSegment } from "../reference";
import { estimatedTextBox } from "./printed-text";
import { PartLabelIndex } from "./runs";
import { pointInPolygon, polygonBounds } from "./polygon-clip";
import type { Vec2 } from "../types";
import type { Primitive } from "./sheet";

/** The text among `prims[0..end)` that `colours` would paint over and that still shows. */
export function textUnderColour(prims: readonly Primitive[], end: number, colours: readonly Primitive[]): Set<Primitive> {
  const covered = new Set<Primitive>();
  const over = (fills: readonly Primitive[], from: number, to: number, at: Vec2, colour: boolean) => {
    for (let i = from; i < to; i++) {
      const q = fills[i]!;
      if (q.kind === "fill" && (colour ? q.color !== undefined : q.grey === 1) && pointInPolygon(at, q.points)) return true;
    }
    return false;
  };
  if (!colours.some((q) => q.kind === "fill" && q.color !== undefined)) return covered;
  for (let i = 0; i < end; i++) {
    const t = prims[i]!;
    if (t.kind !== "text") continue;
    const shift = t.anchor === "start" ? 0.5 : t.anchor === "end" ? -0.5 : 0;
    const middle = { x: t.at.x + shift * paperTextWidth(t.text, t.size), y: t.vAlign === "middle" ? t.at.y : t.at.y - t.size / 2 };
    if (over(colours, 0, colours.length, middle, true) && !over(prims, i + 1, end, middle, false)) covered.add(t);
  }
  return covered;
}

/**
 * For a view graphics row that colours what is already drawn: call it after painting
 * `prims[from..]`, and text those colours cover moves on top of them.
 */
export function liftTextOverColour(prims: Primitive[], from: number): void {
  const covered = textUnderColour(prims, from, prims.slice(from));
  if (covered.size === 0) return;
  const rest = prims.filter((q) => !covered.has(q));
  prims.length = 0;
  for (const q of rest) prims.push(q);
  for (const q of covered) prims.push(q);
}

/**
 * Place a row's numeric readouts around text already printed on the plan.
 * Use paper millimetres for the search and model millimetres for the label
 * index. Keep the requested point if no nearby position fits the host.
 */
export function overlayLabelWriter(prims: Primitive[], scale: number, window: { min: Vec2; max: Vec2 }) {
  const taken = new PartLabelIndex(scale);
  const box = (min: Vec2, max: Vec2) => ({
    min: { x: min.x * scale, y: min.y * scale },
    max: { x: max.x * scale, y: max.y * scale },
  });
  for (const p of prims) {
    if (p.kind !== "text") continue;
    const b = polygonBounds(estimatedTextBox(p));
    if (b) taken.add(box(b.min, b.max));
  }
  return (label: Extract<Primitive, { kind: "text" }>, outline: readonly Vec2[]) => {
    const bounds = polygonBounds(estimatedTextBox(label))!;
    const step = label.size + 1;
    const shifts = [0, 1, -1, 2, -2, 3, -3, 4, -4];
    const move = (pt: Vec2, dy: number) => ({ x: pt.x, y: pt.y + dy });
    for (const shift of shifts) {
      const dy = shift * step;
      const min = { x: bounds.min.x - 0.5, y: bounds.min.y + dy - 0.5 };
      const max = { x: bounds.max.x + 0.5, y: bounds.max.y + dy + 0.5 };
      if (taken.overlaps(box(min, max))) continue;
      if (min.x < window.min.x || min.y < window.min.y || max.x > window.max.x || max.y > window.max.y) continue;
      const at = move(label.at, dy);
      if (!pointInPolygon(at, outline) || outline.some((p, i) => clipSegment(p, outline[(i + 1) % outline.length]!, min, max))) continue;
      prims.push({ ...label, at });
      taken.add(box(min, max));
      return;
    }
    prims.push(label);
    taken.add(box(bounds.min, bounds.max));
  };
}
