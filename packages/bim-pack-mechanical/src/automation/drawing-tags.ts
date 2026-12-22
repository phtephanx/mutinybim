// SPDX-License-Identifier: Apache-2.0
import type { UnitPoint } from "../controls/unit-controls";
import type { Drawing } from "./drawing-paper";
import { CIRCLE, drawPoint, isOutput, TAG } from "./drawing-points";
import type { UnitPicture, UnitPictureSection } from "./drawing-unit";

/**
 * Where each control point's tag stands on the unit's air path. Outputs stand
 * under the main duct and inputs over it, each at its own section. Points on
 * the return duct stand over it; points in the leg between the ducts stand
 * beside it. Tags on one row move apart until none touch, and their leaders
 * still reach their sections.
 */
const PITCH = TAG.width + 4;
const SPAN = { from: 4, to: 496 } as const;
/** A tag stands this far off the duct above and below it, measured to the near edge of its box. */
const OFF = { over: 19, under: 10, upper: 6 } as const;
/** Tags beside the leg: one row each, box then terminal. */
const BESIDE = { pitch: 2 * CIRCLE + 4, gap: 9, first: 122, last: 165, width: TAG.width + 3 + 2 * CIRCLE } as const;

type Interval = readonly [number, number];
interface Tag { readonly point: UnitPoint; readonly at: UnitPictureSection }

/**
 * The nearest place for each centre, in the same order, a pitch apart and clear
 * of what is already there. Null when they don't fit.
 */
export function spread(wanted: readonly number[], span: Interval, pitch: number, half: number, blocked: readonly Interval[] = []): number[] | null {
  const places: number[] = [];
  for (let x = span[0] + half; x <= span[1] - half; x += 0.5) if (!blocked.some(([a, b]) => x + half > a && x - half < b)) places.push(x);
  // For each place, the least total movement of the tags so far with none past it. Null: they don't fit.
  let best: ({ cost: number; at: number[] } | null)[] = places.map(() => ({ cost: 0, at: [] }));
  wanted.forEach((x, i) => {
    let room = -1;
    let least: (typeof best)[number] = null;
    best = places.map((place) => {
      while ((places[room + 1] ?? Infinity) <= place - pitch) room += 1;
      const before = i === 0 ? { cost: 0, at: [] } : best[room] ?? null;
      const here = before && { cost: before.cost + (place - x) ** 2, at: [...before.at, place] };
      if (here && (!least || here.cost < least.cost)) least = here;
      return least;
    });
  });
  return best.at(-1)?.at ?? null;
}

type Anchored = Tag & { readonly x: number };

/** Leader from a section to its tag: straight while the tag still stands over it, else one step aside. */
function leader(p: Drawing, x: number, y: number, to: number, end: number, step: number): void {
  if (Math.abs(to - x) <= TAG.width / 2 - 4) p.line(x, y, x, end, "thin");
  else p.poly([[x, y], [x, step], [to, step], [to, end]], "thin");
}

/** Steps that don't cross: in a run pushed one way, the tag furthest along turns nearest the duct. */
function steps(row: readonly Anchored[], at: readonly number[], duct: (i: number) => number, end: number): number[] {
  return row.map((t, i) => {
    const way = Math.sign((at[i] ?? t.x) - t.x);
    let [run, place] = [1, 0];
    for (let j = i + way; way !== 0 && Math.sign((at[j] ?? 0) - (row[j]?.x ?? 0)) === way; j += way) run += 1;
    for (let j = i - way; way !== 0 && Math.sign((at[j] ?? 0) - (row[j]?.x ?? 0)) === way; j -= way) { run += 1; place += 1; }
    return end + (duct(i) - end) * ((place + 1) / (run + 1));
  });
}

/** A differential switch, with taps either side of the section. */
function pressureTaps(p: Drawing, x: number, y: number, to: number, end: number, highSide: "left" | "right"): void {
  const span = 16;
  const join = end + 5 * Math.sign(y - end);
  for (const side of [-1, 1]) {
    const tap = x + side * span;
    p.circle(tap, y, 1.6, "medium");
    p.text(tap - side * 3.4, y, (highSide === "right") === (side > 0) ? "+" : "-", 3.8, "center", 4, true);
    p.poly([[tap, y - 1.6], [tap, join], [to + side * 10, join], [to + side * 10, end]], "thin");
  }
}

/** The section a point stands at when its record names none: outdoor readings at the intake, supply readings after the last section. */
function placeOf(point: UnitPoint, picture: UnitPicture): UnitPictureSection | null {
  if (point.sectionId !== null) return picture.sections.get(point.sectionId) ?? null;
  if (point.purpose.startsWith("supply.")) return picture.supply;
  if (point.purpose.startsWith("outdoor.")) return [...picture.sections.values()].find((s) => s.role === "intake") ?? picture.sections.get("oa_damper") ?? null;
  return null;
}

export interface PlacedTags {
  /** Marks the picture has no place for. */
  readonly left: readonly string[];
  /** What stands over the return duct, from the left. */
  readonly over: readonly Interval[];
}

/** Each wired point at its section. A mark that has no section, or no room, is returned. */
export function drawPointTags(p: Drawing, picture: UnitPicture, points: readonly UnitPoint[]): PlacedTags {
  const left: string[] = [];
  const rows = { over: [] as Tag[], under: [] as Tag[], upper: [] as Tag[], beside: [] as Tag[] };
  const bySection = new Map<UnitPictureSection, UnitPoint[]>();
  for (const point of points) {
    const at = placeOf(point, picture);
    if (at) bySection.set(at, [...(bySection.get(at) ?? []), point]);
    else left.push(point.tag);
  }
  for (const [at, here] of bySection) {
    if (at.row !== "main") {
      rows[at.row === "throat" ? "beside" : "upper"].push(...here.map((point) => ({ point, at })));
      continue;
    }
    const outputs = here.filter(isOutput);
    const inputs = here.filter((q) => !isOutput(q));
    // A section with only outputs, or only inputs, uses both sides before it spreads along one.
    const over = at === picture.supply ? [] : outputs.length > 1 && inputs.length === 0 ? outputs.splice(1, 1) : inputs;
    const under = at === picture.supply ? here : inputs.length > 1 && outputs.length === 0 ? inputs.splice(1, 1) : outputs;
    rows.over.push(...over.map((point) => ({ point, at })));
    rows.under.push(...under.map((point) => ({ point, at })));
  }

  const beside = drawBeside(p, picture, rows.beside, left);
  /** One row's tags in order, less any that don't fit. */
  const fit = (tags: Tag[], blocked: readonly Interval[]) => {
    const row: Anchored[] = tags.map((t) => ({ ...t, x: t.at.x })).sort((a, b) => a.x - b.x);
    for (;;) {
      const at = spread(row.map((t) => t.x), [SPAN.from, SPAN.to], PITCH, TAG.width / 2, blocked);
      if (at) return { row, at };
      left.push(row.pop()?.point.tag ?? "");
    }
  };

  const { over, under, upper } = rows;
  const leg = picture.throat;
  const above = fit(over, leg ? [[leg.left - 7, beside ?? leg.right + 3]] : []);
  const mainTop = Math.min(...[...picture.sections.values()].filter((s) => s.row === "main").map((s) => s.top));
  const end = mainTop - OFF.over;
  const turns = steps(above.row, above.at, (i) => above.row[i]?.at.lead ?? mainTop, end);
  const device = (t: Anchored | undefined) => (t?.point.purpose.endsWith(".proof") ? t.point.signal.toUpperCase() : "");
  const tapped = new Set<UnitPictureSection>();
  above.row.forEach(({ point, at }, i) => {
    const to = above.at[i] ?? at.x;
    const beside = [i - 1, i + 1].some((j) => device(above.row[j]) && Math.abs((above.at[j] ?? 0) - to) < 56);
    if (/differential/i.test(point.signal) && !tapped.has(at)) pressureTaps(p, at.x, at.top + 7, to, end, at.role === "fan" ? "right" : "left");
    else leader(p, at.x, at.lead, to, end, turns[i] ?? end);
    drawPoint(p, to, end - TAG.height / 2, point, device(above.row[i]), { above: true, room: beside ? PITCH - 1 : 54 });
    tapped.add(at);
  });

  const below = fit(under, []);
  const mainBottom = Math.max(...[...picture.sections.values()].map((s) => s.bottom));
  const foot = mainBottom + OFF.under;
  const bends = steps(below.row, below.at, () => mainBottom, foot);
  below.row.forEach(({ point, at }, i) => {
    const to = below.at[i] ?? at.x;
    if (at === picture.supply) p.circle(at.x, at.top, 1.6, "medium");
    leader(p, at.x, at === picture.supply ? at.top + 1.6 : at.bottom, to, foot, bends[i] ?? foot);
    drawPoint(p, to, foot + TAG.height / 2, point, "");
  });

  // Over the return duct a motor or a detector already stands where a tag would.
  const standing = [...picture.sections.values()].filter((s) => s.row === "upper" && s.lead < s.top);
  const top = fit(upper, standing.map((s): Interval => [s.x - 8, s.x + 8]));
  const sill = Math.min(...top.row.map((t) => t.at.top)) - OFF.upper;
  top.row.forEach(({ point, at }, i) => {
    const to = top.at[i] ?? at.x;
    const y = sill - TAG.height / 2;
    const side = Math.sign(to - at.x);
    if (at.lead < at.top) p.line(at.x + side * 5, y, to - side * TAG.width / 2, y, "thin");
    else leader(p, at.x, at.top, to, sill, sill + OFF.upper / 2);
    drawPoint(p, to, y, point, "", { above: true });
  });
  return { left, over: top.at.map((x): Interval => [x - TAG.width / 2, x + TAG.width / 2]) };
}

/** Tags for the leg between the ducts, in a column to its right. Returns the right edge of the column. */
function drawBeside(p: Drawing, picture: UnitPicture, tags: Tag[], left: string[]): number | null {
  if (!picture.throat || tags.length === 0) return null;
  const row = [...tags].sort((a, b) => a.at.y - b.at.y);
  let at: number[] | null = null;
  while (!(at = spread(row.map((t) => t.at.y), [BESIDE.first - CIRCLE, BESIDE.last + CIRCLE], BESIDE.pitch, CIRCLE))) left.push(row.pop()?.point.tag ?? "");
  const x = Math.max(picture.throat.right, ...row.map((t) => t.at.right)) + BESIDE.gap;
  row.forEach(({ point, at: s }, i) => {
    const y = at[i] ?? s.y;
    const turn = x - BESIDE.gap / 2;
    if (Math.abs(y - s.y) <= TAG.height / 2 - 1) p.line(s.right, s.y, x, s.y, "thin");
    else p.poly([[s.right, s.y], [turn, s.y], [turn, y], [x, y]], "thin");
    drawPoint(p, x + TAG.width / 2, y, point, "", { beside: true });
  });
  return x + BESIDE.width + 4;
}
