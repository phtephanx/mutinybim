import type { Pen } from "../drawing/sheet";
import type { OneLineItem } from "../layout/one-line";
import { defineExtensionPoint } from "../packs/contract";
import { activePackSet } from "../packs/scope";
import type { PartTypeDefinition } from "../parts";
import {
  schematicConditionMatches,
  type PartSchematic,
  type SchematicPortSide,
  type SchematicPrimitive,
} from "../part-model/schematic";
import { orderedPartSections, type PartSection } from "../part-model/sections";
import type { Vec2 } from "../types";

/**
 * Trade-neutral schematic glyph extension point (`kernel.schematic_role_glyph`)
 * and composable cutaway-cabinet renderer (`composePartSchematic`).
 *
 * Add-on packs register role-specific schematic glyphs (e.g. movers, exchangers,
 * controllers, vessels, switches). When a part type carries `sections` without
 * hand-drawn `schematic.primitives`, `composePartSchematic` automatically draws
 * an enclosure cutaway with ordered internal section glyphs, internal
 * `sectionLinks`, and external port stubs — falling back cleanly to labeled
 * boxes for any custom agent-authored role.
 */

export interface SchematicBox {
  readonly center: Vec2;
  readonly widthMm: number;
  readonly heightMm: number;
}

export interface SchematicGlyphContext {
  readonly nodeId: string;
  readonly values: Readonly<Record<string, unknown>>;
}

export interface SchematicRoleGlyphDef {
  /** Role id matching `PartSection.role` (bare or `<pack>.<role>`). */
  readonly role: string;
  readonly label: string;
  readonly defaultWidthMm: number;
  readonly defaultHeightMm: number;
  render(section: PartSection, box: SchematicBox, ctx: SchematicGlyphContext): readonly OneLineItem[];
  /** Its symbol inside one continuous casing (`composeCasingSchematic`), across a stream that runs `ctx.flow`. Absent: a named box. */
  renderInCasing?(section: PartSection, box: SchematicBox, ctx: SchematicGlyphContext & { readonly flow: "horizontal" | "vertical" }): readonly OneLineItem[];
}

export const SCHEMATIC_ROLE_GLYPH_POINT = defineExtensionPoint<SchematicRoleGlyphDef>({
  id: "kernel.schematic_role_glyph",
  version: 1,
  label: "Schematic role glyphs",
  idOf: (d) => d.role,
  namespaced: false,
});

export function schematicRoleGlyphOf(role: string): SchematicRoleGlyphDef | null {
  const set = activePackSet();
  const table = set.memo(
    "kernel.schematic_role_glyph#table",
    () => new Map(set.items(SCHEMATIC_ROLE_GLYPH_POINT).map((d) => [d.role, d] as const)),
  );
  return table.get(role) ?? null;
}

export interface ComposedPortAnchor {
  readonly connectorId: string;
  readonly point: Vec2;
  readonly side: SchematicPortSide;
  readonly label: string;
}

export interface ComposedSectionBox {
  readonly sectionId: string;
  readonly name: string;
  readonly role: string;
  readonly min: Vec2;
  readonly max: Vec2;
  readonly center: Vec2;
}

export interface ComposedPartSchematic {
  readonly items: readonly OneLineItem[];
  readonly widthMm: number;
  readonly heightMm: number;
  readonly bounds: { readonly min: Vec2; readonly max: Vec2 };
  readonly ports: ReadonlyMap<string, ComposedPortAnchor>;
  readonly sectionBoxes: readonly ComposedSectionBox[];
}

export interface ComposePartSchematicOptions {
  readonly center: Vec2;
  readonly nodeId: string;
  readonly title: string;
  readonly values?: Readonly<Record<string, unknown>>;
  /** When false, renders a compact named block instead of the cutaway internal section layout. Default: true. */
  readonly showInternalSections?: boolean;
  /** Compact fallback box dimensions (drawing mm). */
  readonly compactWidthMm?: number;
  readonly compactHeightMm?: number;
}

function round(v: number): number {
  return Math.round(v * 100) / 100;
}

function pt(x: number, y: number): Vec2 {
  return { x: round(x), y: round(y) };
}

function rectPoints(center: Vec2, w: number, h: number): Vec2[] {
  const hw = w / 2;
  const hh = h / 2;
  return [
    pt(center.x - hw, center.y - hh),
    pt(center.x + hw, center.y - hh),
    pt(center.x + hw, center.y + hh),
    pt(center.x - hw, center.y + hh),
  ];
}

/** Lowers declarative `SchematicPrimitive[]` into `OneLineItem[]` relative to `origin` (drawing mm, y up). */
export function schematicPrimitivesToOneLineItems(
  primitives: readonly SchematicPrimitive[],
  origin: Vec2,
  nodeId: string,
  values: Readonly<Record<string, unknown>> = {},
): OneLineItem[] {
  const out: OneLineItem[] = [];
  for (const p of primitives) {
    if (!schematicConditionMatches(p.when, values)) continue;
    const weight: Pen = p.pen === "hair" ? "thin" : (p.pen ?? "thin");
    const dashed = p.dashed ? true : undefined;
    switch (p.kind) {
      case "rect": {
        const c = pt(origin.x + p.center[0], origin.y + p.center[1]);
        out.push({
          shape: "polyline",
          points: rectPoints(c, p.size[0], p.size[1]),
          closed: true,
          weight,
          nodeId,
          ...(dashed ? { dashed } : {}),
          ...(p.fill ? { fill: p.fill } : {}),
        });
        break;
      }
      case "circle":
        out.push({
          shape: "circle",
          center: pt(origin.x + p.center[0], origin.y + p.center[1]),
          radiusMm: p.radius,
          weight,
          nodeId,
          ...(dashed ? { dashed } : {}),
          ...(p.fill ? { fill: p.fill } : {}),
        });
        break;
      case "arc":
        out.push({
          shape: "arc",
          center: pt(origin.x + p.center[0], origin.y + p.center[1]),
          radiusMm: p.radius,
          startDeg: p.startDeg,
          sweepDeg: p.sweepDeg,
          weight,
          nodeId,
          ...(dashed ? { dashed } : {}),
        });
        break;
      case "line":
        out.push({
          shape: "line",
          points: [
            pt(origin.x + p.from[0], origin.y + p.from[1]),
            pt(origin.x + p.to[0], origin.y + p.to[1]),
          ],
          weight,
          nodeId,
          ...(dashed ? { dashed } : {}),
        });
        break;
      case "polyline":
        out.push({
          shape: "polyline",
          points: p.points.map(([x, y]) => pt(origin.x + x, origin.y + y)),
          closed: p.closed ?? false,
          weight,
          nodeId,
          ...(dashed ? { dashed } : {}),
          ...(p.fill ? { fill: p.fill } : {}),
        });
        break;
      case "text": {
        const w = Math.max(8, p.text.length * 2.1);
        const align = p.anchor === "middle" ? "center" : "left";
        const ax = align === "center" ? origin.x + p.at[0] - w / 2 : origin.x + p.at[0];
        out.push({
          shape: "text",
          at: pt(ax, origin.y + p.at[1] + 1.4),
          widthMm: w,
          lines: [{ text: p.text }],
          nodeId,
          align,
          ...(p.mask ? { mask: true } : {}),
        });
        break;
      }
    }
  }
  return out;
}

function defaultSectionGlyph(section: PartSection, box: SchematicBox, nodeId: string): OneLineItem[] {
  const shortLabel = (section.schematic?.label ?? section.name).slice(0, 14);
  return [
    {
      shape: "polyline",
      points: rectPoints(box.center, box.widthMm, box.heightMm),
      closed: true,
      weight: "thin",
      nodeId,
    },
    {
      shape: "text",
      at: pt(box.center.x - box.widthMm / 2, box.center.y + 1.2),
      widthMm: box.widthMm,
      lines: [{ text: shortLabel }],
      nodeId,
      align: "center",
    },
  ];
}

function inferPortSide(direction: string | undefined, idx: number, total: number): SchematicPortSide {
  if (direction === "in") return "left";
  if (direction === "out") return "right";
  return idx < Math.ceil(total / 2) ? "top" : "bottom";
}

function buildPortAnchors(
  def: PartTypeDefinition,
  center: Vec2,
  widthMm: number,
  heightMm: number,
  schematic?: PartSchematic,
): Map<string, ComposedPortAnchor> {
  const anchors = new Map<string, ComposedPortAnchor>();
  for (const explicit of schematic?.ports ?? []) {
    anchors.set(explicit.connectorId, {
      connectorId: explicit.connectorId,
      point: pt(center.x + explicit.at[0], center.y + explicit.at[1]),
      side: explicit.side,
      label: explicit.label ?? explicit.connectorId,
    });
  }

  const bySide: Record<SchematicPortSide, Array<{ id: string; label: string }>> = {
    left: [],
    right: [],
    top: [],
    bottom: [],
  };
  const connectors = def.connectors ?? [];
  connectors.forEach((c, idx) => {
    if (anchors.has(c.id)) return;
    const side = inferPortSide(c.flowDirection, idx, connectors.length);
    bySide[side].push({ id: c.id, label: c.label || c.id });
  });

  const hw = widthMm / 2;
  const hh = heightMm / 2;
  for (const side of ["left", "right", "top", "bottom"] as const) {
    const list = bySide[side];
    list.forEach((entry, i) => {
      const frac = (i + 1) / (list.length + 1) - 0.5;
      const point =
        side === "left"
          ? pt(center.x - hw, center.y + frac * (heightMm * 0.72))
          : side === "right"
            ? pt(center.x + hw, center.y + frac * (heightMm * 0.72))
            : side === "top"
              ? pt(center.x + frac * (widthMm * 0.72), center.y + hh)
              : pt(center.x + frac * (widthMm * 0.72), center.y - hh);
      anchors.set(entry.id, { connectorId: entry.id, point, side, label: entry.label });
    });
  }
  return anchors;
}

function shortPortLabel(label: string, maxChars = 18): string {
  const trimmed = label.trim();
  if (trimmed.length <= maxChars) return trimmed;
  const cut = trimmed.slice(0, maxChars);
  const sp = cut.lastIndexOf(" ");
  if (sp >= 4) return cut.slice(0, sp);
  return `${trimmed.slice(0, maxChars - 1)}…`;
}

/** Port tags on one top or bottom side closer than this (paper mm, between estimated text widths) read as one phrase. */
const TAG_CLEAR_MM = 1.5;
/** How far a tag that still crowds its neighbour steps out to the next row, paper mm (2.4 mm text and its gap). */
const TAG_ROW_MM = 3.4;

/** A port tag's box: its estimated printed width (≈2.0 mm per character at 2.4 mm text, generous) and 1 mm so it never wraps. */
function tagTextWidth(tag: string): number {
  return tag.length * 2.0 + 1;
}

/**
 * Where each top/bottom port tag sits along its side. Tags centre on their stubs. Where two would run together
 * ("In" and "North" on a tank's top read as "In North"), the first steps left of its stub and the last right of its
 * stub, so each reads beside its own stub; a tag that still crowds a neighbour steps out one row.
 */
function sideTagSlots(entries: readonly { readonly id: string; readonly x: number; readonly tag: string }[]): Map<string, { readonly left: number; readonly align: "left" | "center"; readonly row: number }> {
  const sorted = [...entries].sort((a, b) => a.x - b.x);
  const centred = sorted.map((e) => ({ id: e.id, left: e.x - tagTextWidth(e.tag) / 2, right: e.x + tagTextWidth(e.tag) / 2 }));
  const crowded = centred.some((c, i) => i > 0 && c.left < centred[i - 1]!.right + TAG_CLEAR_MM);
  const out = new Map<string, { left: number; align: "left" | "center"; row: number }>();
  if (!crowded) return out;
  const rowRight: number[] = [];
  sorted.forEach((e, i) => {
    const w = tagTextWidth(e.tag);
    const left = i === 0 ? e.x - 0.8 - w : i === sorted.length - 1 ? e.x + 0.8 : e.x - w / 2;
    let row = 0;
    while ((rowRight[row] ?? Number.NEGATIVE_INFINITY) > left - TAG_CLEAR_MM) row += 1;
    rowRight[row] = left + w;
    out.set(e.id, { left, align: i === 0 || i === sorted.length - 1 ? "left" : "center", row });
  });
  return out;
}

function stubItems(anchors: ReadonlyMap<string, ComposedPortAnchor>, nodeId: string): OneLineItem[] {
  const out: OneLineItem[] = [];
  const stubLen = 3.2;
  const slots = new Map<string, { readonly left: number; readonly align: "left" | "center"; readonly row: number }>();
  for (const side of ["top", "bottom"] as const) {
    const onSide = [...anchors.values()].filter((a) => a.side === side).map((a) => ({ id: a.connectorId, x: a.point.x, tag: shortPortLabel(a.label) }));
    for (const [id, slot] of sideTagSlots(onSide)) slots.set(id, slot);
  }
  for (const a of anchors.values()) {
    const dx = a.side === "left" ? -stubLen : a.side === "right" ? stubLen : 0;
    const dy = a.side === "top" ? stubLen : a.side === "bottom" ? -stubLen : 0;
    const tip = pt(a.point.x + dx, a.point.y + dy);
    out.push({ shape: "line", points: [a.point, tip], weight: "thin", nodeId });
    const shortTag = shortPortLabel(a.label);
    // Size the tag box to its text (≈2.0 mm per character) so a tag never wraps mid-word.
    const slot = slots.get(a.connectorId);
    // A tag moved beside its stub keeps a box just its text's width, so it ends (or starts) at the stub.
    const tagW = slot?.align === "left" ? tagTextWidth(shortTag) : Math.max(6, shortTag.length * 2.0 + 1);
    const tx =
      slot !== undefined
        ? slot.align === "left"
          ? slot.left
          : tip.x - tagW / 2
        : a.side === "left"
          ? tip.x - tagW - 0.8
          : a.side === "right"
            ? tip.x + 1.0
            : tip.x - tagW / 2;
    const rowShift = (slot?.row ?? 0) * TAG_ROW_MM;
    // Left/right tags sit cleanly above the horizontal stub line (cap height 2.4 mm hangs down from `at.y`)
    // so an attached horizontal run never strikes through the label.
    const ty = a.side === "bottom" ? tip.y - 0.8 - rowShift : a.side === "top" ? tip.y + 3.6 + rowShift : tip.y + 4.2;
    out.push({
      shape: "text",
      at: pt(tx, ty),
      widthMm: tagW,
      lines: [{ text: shortTag }],
      nodeId,
      align: slot?.align ?? (a.side === "left" || a.side === "right" ? "left" : "center"),
    });
  }
  return out;
}

function boxBorderFacing(box: ComposedSectionBox, toward: Vec2): Vec2 {
  const dx = toward.x - box.center.x;
  const dy = toward.y - box.center.y;
  if (Math.abs(dx) >= Math.abs(dy)) {
    return pt(dx >= 0 ? box.max.x : box.min.x, box.center.y);
  }
  return pt(box.center.x, dy >= 0 ? box.max.y : box.min.y);
}

/**
 * Composes one part type's live schematic geometry (drawing mm, y up):
 * - `schematic.mode === "custom"`: draws agent-authored `primitives` (or `symbolId`) + port stubs.
 * - `sections` present and `showInternalSections !== false`: draws a cutaway cabinet enclosing
 *   ordered internal section glyphs (from `section.schematic.primitives`, `SCHEMATIC_ROLE_GLYPH_POINT`,
 *   or labeled-box fallback), internal `sectionLinks`, and external port stubs.
 * - Otherwise: draws a compact labeled block with external port stubs.
 */
export function composePartSchematic(
  def: PartTypeDefinition,
  options: ComposePartSchematicOptions,
): ComposedPartSchematic {
  const { center, nodeId, title } = options;
  const values = options.values ?? {};
  const showInternal = options.showInternalSections ?? true;
  const schematic = def.schematic;
  const sections = orderedPartSections(def.sections);
  const items: OneLineItem[] = [];
  const sectionBoxes: ComposedSectionBox[] = [];

  if (schematic?.mode === "custom") {
    const widthMm = schematic.widthMm ?? options.compactWidthMm ?? 32;
    const heightMm = schematic.heightMm ?? options.compactHeightMm ?? 16;
    if (schematic.symbolId) {
      items.push({
        shape: "component",
        symbolId: schematic.symbolId,
        at: pt(center.x - widthMm / 2, center.y - heightMm / 2),
        widthMm,
        heightMm,
        nodeId,
      });
    }
    if (schematic.primitives && schematic.primitives.length > 0) {
      items.push(...schematicPrimitivesToOneLineItems(schematic.primitives, center, nodeId, values));
    }
    const ports = buildPortAnchors(def, center, widthMm, heightMm, schematic);
    items.push(...stubItems(ports, nodeId));
    return {
      items,
      widthMm,
      heightMm,
      bounds: { min: pt(center.x - widthMm / 2, center.y - heightMm / 2), max: pt(center.x + widthMm / 2, center.y + heightMm / 2) },
      ports,
      sectionBoxes,
    };
  }

  if (showInternal && sections.length > 0) {
    const gap = 3.5;
    const padX = 4;
    const padTop = 6.0;
    const padBottom = 6.5;
    const measured = sections.map((sec) => {
      const glyph = schematicRoleGlyphOf(sec.role);
      const w = sec.schematic?.widthMm ?? glyph?.defaultWidthMm ?? 10;
      const h = sec.schematic?.heightMm ?? glyph?.defaultHeightMm ?? 10;
      return { sec, glyph, w, h };
    });
    const innerW = measured.reduce((sum, m) => sum + m.w, 0) + gap * Math.max(0, measured.length - 1);
    const maxSecH = measured.reduce((m, x) => Math.max(m, x.h), 10);
    const widthMm = Math.max(schematic?.widthMm ?? 0, innerW + padX * 2, 24);
    const heightMm = Math.max(schematic?.heightMm ?? 0, maxSecH + padTop + padBottom, 21);

    // Outer cutaway cabinet enclosure (dashed outline + solid top header band)
    items.push({
      shape: "polyline",
      points: rectPoints(center, widthMm, heightMm),
      closed: true,
      weight: "medium",
      nodeId,
      dashed: true,
    });
    items.push({
      shape: "text",
      at: pt(center.x - widthMm / 2 + 1.5, center.y + heightMm / 2 - 1),
      widthMm: widthMm - 3,
      lines: [{ text: title, bold: true }],
      nodeId,
      align: "left",
    });

    if (schematic?.mode === "hybrid" && schematic.primitives && schematic.primitives.length > 0) {
      items.push(...schematicPrimitivesToOneLineItems(schematic.primitives, center, nodeId, values));
    }

    const sectionBoxById = new Map<string, ComposedSectionBox>();
    let cursorX = center.x - innerW / 2;
    const rowY = center.y - (padTop - padBottom) / 2;
    for (const { sec, glyph, w, h } of measured) {
      const sc = sec.schematic?.at
        ? pt(center.x + sec.schematic.at[0], center.y + sec.schematic.at[1])
        : pt(cursorX + w / 2, rowY);
      cursorX += w + gap;
      const box: SchematicBox = { center: sc, widthMm: w, heightMm: h };
      const composedBox: ComposedSectionBox = {
        sectionId: sec.id,
        name: sec.name,
        role: sec.role,
        min: pt(sc.x - w / 2, sc.y - h / 2),
        max: pt(sc.x + w / 2, sc.y + h / 2),
        center: sc,
      };
      sectionBoxById.set(sec.id, composedBox);
      sectionBoxes.push(composedBox);

      const mergedValues = { ...values, ...(sec.params ?? {}) };
      if (sec.schematic?.primitives && sec.schematic.primitives.length > 0) {
        items.push(...schematicPrimitivesToOneLineItems(sec.schematic.primitives, sc, nodeId, mergedValues));
      } else if (sec.schematic?.symbolId) {
        items.push({
          shape: "component",
          symbolId: sec.schematic.symbolId,
          at: pt(sc.x - w / 2, sc.y - h / 2),
          widthMm: w,
          heightMm: h,
          nodeId,
        });
      } else if (glyph) {
        items.push(...glyph.render(sec, box, { nodeId, values: mergedValues }));
      } else {
        items.push(...defaultSectionGlyph(sec, box, nodeId));
      }
    }

    const ports = buildPortAnchors(def, center, widthMm, heightMm, schematic);

    // Draw internal sectionLinks edge-to-edge between section borders so lines never strike through glyphs.
    const links = def.sectionLinks ?? [];
    if (links.length > 0) {
      const refPointOf = (ep: { readonly kind: "connector"; readonly connectorId: string } | { readonly kind: "section"; readonly sectionId: string }): Vec2 | null => {
        if (ep.kind === "connector") return ports.get(ep.connectorId)?.point ?? null;
        return sectionBoxById.get(ep.sectionId)?.center ?? null;
      };
      for (const link of links) {
        const rawA = refPointOf(link.from);
        const rawB = refPointOf(link.to);
        if (!rawA || !rawB) continue;
        const fromBox = link.from.kind === "section" ? sectionBoxById.get(link.from.sectionId) : undefined;
        const toBox = link.to.kind === "section" ? sectionBoxById.get(link.to.sectionId) : undefined;
        const a = fromBox ? boxBorderFacing(fromBox, rawB) : rawA;
        const b = toBox ? boxBorderFacing(toBox, rawA) : rawB;
        const isDashed = link.kind === "control" || link.kind === "bypass" || link.kind === "thermal_coupling";
        // Two sections on different rows are joined square, as the parts between them run, not by a diagonal.
        const square = fromBox !== undefined && toBox !== undefined && a.x !== b.x && a.y !== b.y;
        const midX = (a.x + b.x) / 2;
        const dashed = isDashed ? { dashed: true } : {};
        items.push(
          square
            ? { shape: "polyline", points: [a, pt(midX, a.y), pt(midX, b.y), b], weight: "thin", nodeId, ...dashed }
            : { shape: "line", points: [a, b], weight: "thin", nodeId, ...dashed },
        );
      }
    } else {
      for (let i = 0; i + 1 < sectionBoxes.length; i++) {
        const left = sectionBoxes[i]!;
        const right = sectionBoxes[i + 1]!;
        items.push({
          shape: "line",
          points: [pt(left.max.x, left.center.y), pt(right.min.x, right.center.y)],
          weight: "thin",
          nodeId,
        });
      }
    }

    items.push(...stubItems(ports, nodeId));
    return {
      items,
      widthMm,
      heightMm,
      bounds: { min: pt(center.x - widthMm / 2, center.y - heightMm / 2), max: pt(center.x + widthMm / 2, center.y + heightMm / 2) },
      ports,
      sectionBoxes,
    };
  }

  // Compact named block fallback
  const widthMm = schematic?.widthMm ?? options.compactWidthMm ?? 30;
  const heightMm = schematic?.heightMm ?? options.compactHeightMm ?? 14;
  items.push({
    shape: "polyline",
    points: rectPoints(center, widthMm, heightMm),
    closed: true,
    weight: "medium",
    nodeId,
  });
  items.push({
    shape: "text",
    at: pt(center.x - widthMm / 2 + 1, center.y + 1.4),
    widthMm: widthMm - 2,
    lines: [{ text: title, bold: true }],
    nodeId,
    align: "center",
  });
  const ports = buildPortAnchors(def, center, widthMm, heightMm, schematic);
  items.push(...stubItems(ports, nodeId));
  return {
    items,
    widthMm,
    heightMm,
    bounds: { min: pt(center.x - widthMm / 2, center.y - heightMm / 2), max: pt(center.x + widthMm / 2, center.y + heightMm / 2) },
    ports,
    sectionBoxes,
  };
}
