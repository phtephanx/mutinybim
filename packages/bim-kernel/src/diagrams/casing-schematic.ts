// SPDX-License-Identifier: Apache-2.0
import type { OneLineItem } from "../layout/one-line";
import { orderedPartSections, type PartGraphEndpoint, type PartSection } from "../part-model/sections";
import type { PartTypeDefinition } from "../parts";
import type { Vec2 } from "../types";
import { schematicRoleGlyphOf, type SchematicBox } from "./schematic-glyphs";

/**
 * A part's sections drawn inside one continuous casing, laid out from its
 * `sectionLinks` alone. `composePartSchematic` puts each section in its own box
 * where the type places it; this follows the flow instead, so the same sections
 * and links give both drawings and neither keeps a second list.
 *
 * The `flow` links give the lower row, left to right, to the connector it ends
 * at. `return` links into that row give the upper row, right to left, and the
 * throat where the two meet. A `return` link that leaves the upper row ends at
 * the upper left. A part with no upper row draws one straight casing.
 */
export type CasingRow = "main" | "upper" | "throat" | "spur";

export interface CasingFrame {
  /** Left and right ends of the casing, paper mm. */
  readonly left: number;
  readonly right: number;
  /** Where the upper row starts, when it stops short of `right` to leave room for what it opens to. */
  readonly upperRight?: number;
  /** Centre lines of the two rows. A straight casing uses `lowerY`. */
  readonly upperY: number;
  readonly lowerY: number;
  /** Inside height of the casing. */
  readonly casingMm: number;
  /** Room kept clear at each open end for a caller's label. Default 15. */
  readonly endMm?: number;
}

export interface CasingSection {
  readonly section: PartSection;
  readonly row: CasingRow;
  readonly box: SchematicBox;
  /** The casing wall above and below it. In the throat, the wall beside it: `min` left and `max` right. */
  readonly min: Vec2;
  readonly max: Vec2;
  /** The middle of the stream just after it. */
  readonly after: Vec2;
}

export interface CasingOpening {
  /** Null: the path ends at a section, with no connector named. */
  readonly connectorId: string | null;
  /** The section at this end of the path. */
  readonly sectionId: string;
  readonly direction: "in" | "out";
  readonly row: "main" | "upper" | "spur";
  readonly at: Vec2;
}

export interface CasingSchematic {
  readonly items: readonly OneLineItem[];
  readonly sections: ReadonlyMap<string, CasingSection>;
  readonly openings: readonly CasingOpening[];
  /** Sections no flow or return link joins to the path. Not drawn; a caller says so. */
  readonly unlinked: readonly PartSection[];
}

/** The flow through a part, read from its links: which sections, in which order, on which row. */
export interface CasingPath {
  readonly main: readonly PartSection[];
  /** Index in `main` of the section the upper row joins. -1: no upper row. */
  readonly joinAt: number;
  /** Upper row in flow order, up to the throat. */
  readonly upper: readonly PartSection[];
  readonly throat: readonly PartSection[];
  readonly spur: readonly PartSection[];
  readonly connectors: { readonly mainIn: string | null; readonly mainOut: string | null; readonly upperIn: string | null; readonly spurOut: string | null };
  readonly unlinked: readonly PartSection[];
}

const END_MM = 15;
const POINT_MM = 15;

type Refusal = { readonly refused: string };

export function casingPathOf(def: Pick<PartTypeDefinition, "sections" | "sectionLinks">): CasingPath | Refusal {
  const all = orderedPartSections(def.sections);
  if (all.length === 0) return { refused: "This type lists no sections." };
  const byId = new Map(all.map((s) => [s.id, s]));
  const links = (def.sectionLinks ?? []).filter((l) => l.kind === undefined || l.kind === "flow" || l.kind === "return");
  if (links.length === 0) return { refused: "This type's sections are not linked, so their order is not known." };
  const sectionAt = (e: PartGraphEndpoint): PartSection | undefined => (e.kind === "section" ? byId.get(e.sectionId) : undefined);
  const connectorAt = (e: PartGraphEndpoint | undefined): string | null => (e?.kind === "connector" ? e.connectorId : null);
  const isReturn = (l: (typeof links)[number]): boolean => l.kind === "return";
  const into = (s: PartSection, ret: boolean) => links.filter((l) => isReturn(l) === ret && sectionAt(l.to) === s);
  const outOf = (s: PartSection, ret: boolean) => links.filter((l) => isReturn(l) === ret && sectionAt(l.from) === s);
  const used = new Set<PartSection>();

  /** Follow one kind of link upstream until a connector, a branch or a section already on the path. */
  const upstream = (from: PartSection, ret: boolean): { readonly chain: PartSection[]; readonly connector: string | null } | Refusal => {
    const chain = [from];
    used.add(from);
    for (let at = from; ; ) {
      const feeds = into(at, ret);
      if (feeds.length > 1) return { refused: `Two paths meet at ${at.name}. Link one of them as a return.` };
      const feed = feeds[0];
      const next = feed && sectionAt(feed.from);
      if (!next) return { chain, connector: connectorAt(feed?.from) };
      if (used.has(next)) return { refused: `The links loop back at ${next.name}.` };
      used.add(next);
      chain.unshift(next);
      at = next;
    }
  };

  const outlet = links.filter((l) => !isReturn(l) && l.to.kind === "connector" && l.from.kind === "section");
  if (outlet.length > 1) return { refused: "More than one flow path leaves this unit." };
  const last = outlet[0] ? sectionAt(outlet[0].from) : all.filter((s) => (into(s, false).length > 0 || into(s, true).length > 0) && outOf(s, false).length === 0 && outOf(s, true).length === 0).at(-1);
  if (!last) return { refused: "No section leads out of this unit." };
  const walked = upstream(last, false);
  if ("refused" in walked) return walked;
  let main = walked.chain;
  let mainIn = walked.connector;

  const joins = main.flatMap((s) => into(s, true).map((link) => ({ s, link })));
  if (joins.length > 1) return { refused: "The return joins this unit in more than one place." };
  const join = joins[0];
  let upper: PartSection[] = [];
  let throat: PartSection[] = [];
  let spur: PartSection[] = [];
  let upperIn: string | null = null;
  let spurOut: string | null = null;
  const joinSection = join && sectionAt(join.link.from);
  if (join && joinSection) {
    const back = upstream(joinSection, true);
    if ("refused" in back) return back;
    upper = back.chain;
    upperIn = back.connector;
    // Where the upper row lets some of its flow out.
    const tee = upper.findIndex((s, i) => outOf(s, true).some((l) => l.to.kind === "connector" || sectionAt(l.to) !== (upper[i + 1] ?? join.s)));
    const leaving = tee < 0 ? undefined : outOf(upper[tee] ?? joinSection, true).find((l) => l.to.kind === "connector" || sectionAt(l.to) !== (upper[tee + 1] ?? join.s));
    for (let link = leaving; link; ) {
      const next = sectionAt(link.to);
      if (!next) {
        spurOut = connectorAt(link.to);
        break;
      }
      if (used.has(next)) return { refused: `The links loop back at ${next.name}.` };
      used.add(next);
      spur = [...spur, next];
      link = outOf(next, true)[0];
    }
    if (main[0] === join.s && mainIn === null && spur.length === 0) {
      // Nothing else comes in: the return is the start of one straight casing.
      main = [...upper, ...main];
      mainIn = upperIn;
      upper = [];
      upperIn = null;
    } else {
      const cut = tee >= 0 ? tee + 1 : Math.max(1, upper.length - 1);
      throat = upper.slice(cut);
      upper = upper.slice(0, cut);
    }
  } else if (join && main[0] === join.s && mainIn === null) mainIn = connectorAt(join.link.from);
  else if (join) upperIn = connectorAt(join.link.from);

  const twoRows = upper.length > 0 || upperIn !== null;
  return {
    main,
    joinAt: twoRows && join ? main.indexOf(join.s) : -1,
    upper,
    throat,
    spur,
    connectors: { mainIn, mainOut: connectorAt(outlet[0]?.to), upperIn, spurOut },
    unlinked: all.filter((s) => !used.has(s)),
  };
}

export function composeCasingSchematic(
  def: Pick<PartTypeDefinition, "sections" | "sectionLinks">,
  options: { readonly frame: CasingFrame; readonly nodeId: string; readonly values?: Readonly<Record<string, unknown>> },
): CasingSchematic | Refusal {
  const path = casingPathOf(def);
  if ("refused" in path) return path;
  const { frame, nodeId } = options;
  const { main, joinAt, upper, throat, spur } = path;
  const half = frame.casingMm / 2;
  const endMm = frame.endMm ?? END_MM;
  const upperRight = frame.upperRight ?? frame.right;
  const twoRows = joinAt >= 0;
  // Half a column more than the sections need, so the stream leaving the last one has room too.
  const pitch = (frame.right - frame.left - 2 * endMm) / (main.length + 0.5);
  const columnX = (i: number): number => frame.left + endMm + pitch * (i + 0.5);
  const width = Math.min(pitch * 0.5, frame.casingMm * 0.72);
  const throatHalf = twoRows ? Math.min(pitch * 0.42, half * 1.2) : 0;
  const throatX = twoRows ? columnX(joinAt) : 0;

  const sections = new Map<string, CasingSection>();
  const items: OneLineItem[] = [];
  const arrows: OneLineItem[] = [];
  const pt = (x: number, y: number): Vec2 => ({ x: r2(x), y: r2(y) });
  const line = (a: Vec2, b: Vec2, out: OneLineItem[] = arrows): void => void out.push({ shape: "line", points: [a, b], weight: "medium", nodeId });
  const arrow = (a: Vec2, b: Vec2): void => {
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length < 2) return;
    const [ux, uy] = [(b.x - a.x) / length, (b.y - a.y) / length];
    const head = Math.min(3.2, length * 0.4);
    line(a, b);
    for (const side of [-1, 1]) line(b, pt(b.x - head * (ux + side * 0.45 * uy), b.y - head * (uy - side * 0.45 * ux)));
  };
  const place = (section: PartSection, row: CasingRow, center: Vec2, toward: Vec2, next: Vec2): void => {
    const vertical = row === "throat";
    const box: SchematicBox = vertical ? { center, widthMm: 2 * throatHalf, heightMm: width } : { center, widthMm: width, heightMm: frame.casingMm };
    sections.set(section.id, {
      section,
      row,
      box,
      min: vertical ? pt(center.x - throatHalf, center.y) : pt(center.x, center.y - half),
      max: vertical ? pt(center.x + throatHalf, center.y) : pt(center.x, center.y + half),
      after: pt((center.x + next.x) / 2, (center.y + next.y) / 2),
    });
    const reach = width / 2 + 1.5;
    arrow(pt(center.x + toward.x * reach, center.y + toward.y * reach), pt(next.x - toward.x * reach, next.y - toward.y * reach));
    items.push(...glyphItems(section, box, vertical ? "vertical" : "horizontal", { nodeId, values: options.values ?? {} }));
  };
  const right = pt(1, 0);
  const left = pt(-1, 0);
  main.forEach((s, i) => place(s, "main", pt(columnX(i), frame.lowerY), right, pt(columnX(i + 1), frame.lowerY)));

  const openings: CasingOpening[] = [];
  const first = main[0];
  const last = main.at(-1);
  if (last) openings.push({ connectorId: path.connectors.mainOut, sectionId: last.id, direction: "out", row: "main", at: pt(frame.right, frame.lowerY) });
  const mainOpen = joinAt !== 0;
  if (first && mainOpen) openings.push({ connectorId: path.connectors.mainIn, sectionId: first.id, direction: "in", row: "main", at: pt(frame.left, frame.lowerY) });

  if (twoRows) {
    // The upper row runs right to left into the throat, then on to the spur.
    const step = (upperRight - endMm - throatX - throatHalf) / Math.max(1, upper.length + 1);
    const upperX = (i: number): number => upperRight - endMm - step * (i + 1);
    upper.forEach((s, i) => place(s, "upper", pt(upperX(i), frame.upperY), left, i + 1 < upper.length ? pt(upperX(i + 1), frame.upperY) : pt(throatX + width / 2, frame.upperY)));
    const top = frame.upperY - half;
    const drop = (top - (frame.lowerY + half)) / (throat.length + 1);
    throat.forEach((s, i) => place(s, "throat", pt(throatX, top - drop * (i + 1)), pt(0, -1), pt(throatX, i + 1 < throat.length ? top - drop * (i + 2) : frame.lowerY + half * 0.9 - width / 2)));
    if (throat.length === 0) arrow(pt(throatX, top), pt(throatX, frame.lowerY + half * 0.6));
    const enters = upper[0] ?? main[joinAt];
    if (enters) openings.push({ connectorId: path.connectors.upperIn, sectionId: enters.id, direction: "in", row: "upper", at: pt(upperRight, frame.upperY) });
    const out = spur.at(-1);
    if (spur.length > 0) {
      const spurStep = (throatX - throatHalf - frame.left - endMm) / spur.length;
      const spurX = (i: number): number => throatX - throatHalf - spurStep * (i + 0.5);
      const start = spurX(0) + width / 2 + 1.5;
      arrow(pt(throatX - width / 4, frame.upperY), pt(start, frame.upperY));
      spur.forEach((s, i) => place(s, "spur", pt(spurX(i), frame.upperY), left, i + 1 < spur.length ? pt(spurX(i + 1), frame.upperY) : pt(frame.left - width / 2 + 4, frame.upperY)));
    }
    if (out) openings.push({ connectorId: path.connectors.spurOut, sectionId: out.id, direction: "out", row: "spur", at: pt(frame.left, frame.upperY) });
  }

  // The casing: a notch where air comes in, a point where it leaves, square where it is closed.
  const { lowerY: yl, upperY: yu, left: x0, right: x1 } = frame;
  const e = Math.min(POINT_MM, half);
  const outline: Vec2[] = [];
  if (twoRows) {
    if (spur.length > 0) outline.push(pt(throatX - throatHalf, yu - half), pt(x0 + e, yu - half), pt(x0, yu), pt(x0 + e, yu + half));
    else outline.push(pt(throatX - throatHalf, yu + half));
    outline.push(pt(upperRight, yu + half), pt(upperRight - e, yu), pt(upperRight, yu - half), pt(throatX + throatHalf, yu - half), pt(throatX + throatHalf, yl + half));
  }
  outline.push(pt(x1 - e, yl + half), pt(x1, yl), pt(x1 - e, yl - half));
  if (mainOpen) outline.push(pt(x0, yl - half), pt(x0 + e, yl), pt(x0, yl + half));
  else outline.push(pt(throatX - throatHalf, yl - half));
  if (twoRows && mainOpen) outline.push(pt(throatX - throatHalf, yl + half));

  return {
    items: [{ shape: "polyline", points: outline, closed: true, weight: "heavy", nodeId }, ...arrows, ...items],
    sections,
    openings,
    unlinked: path.unlinked,
  };
}

function glyphItems(section: PartSection, box: SchematicBox, flow: "horizontal" | "vertical", ctx: { readonly nodeId: string; readonly values: Readonly<Record<string, unknown>> }): readonly OneLineItem[] {
  const drawn = schematicRoleGlyphOf(section.role)?.renderInCasing?.(section, box, { nodeId: ctx.nodeId, values: { ...ctx.values, ...(section.params ?? {}) }, flow });
  if (drawn) return drawn;
  const { center: c, widthMm: w, heightMm: h } = box;
  const label = (section.schematic?.label ?? section.name).slice(0, 14);
  return [
    { shape: "polyline", closed: true, weight: "thin", nodeId: ctx.nodeId, points: [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x = 0, y = 0]) => ({ x: r2(c.x + (x * w) / 2), y: r2(c.y + (y * h) / 2) })) },
    { shape: "text", at: { x: r2(c.x - w / 2), y: r2(c.y + 1.2) }, widthMm: w, lines: [{ text: label }], nodeId: ctx.nodeId, align: "center" },
  ];
}

function r2(v: number): number {
  return Math.round(v * 100) / 100;
}
