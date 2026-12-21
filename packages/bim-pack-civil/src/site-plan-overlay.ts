import { z } from "zod";
import { civilStationText } from "./stationing";
import {
  displayContextOf,
  displayResolver,
  elementsOfKind,
  estimatedTextBox,
  PartLabelIndex,
  flatSlabTopOffsetMm,
  modelLevels,
  resolveLevelRef,
  viewLevelNames,
  organizationOf,
  unitSystemOf,
  viewPhaseId,
  type Primitive,
  type Slab,
  type Vec2,
  type ViewElement,
  type ViewGraphicsContext,
  type ViewGraphicsRow,
  type Zone,
} from "@permitzip/bim-kernel";
import { readFeatureLines, resolveFeatureLinePoints } from "./feature-lines";
import { CIVIL_CLASS } from "./ids";
import { SITE_LAYOUT_CLASS, SITE_LAYOUT_PARAM, standardPlantCategory } from "./site-layout";
import { evaluateSiteStatistics, isZoneOfCivilClass } from "./site-zoning";
import { evaluateSweptPath, evaluateTerrainLine } from "./swept-path";
import { evaluateEscPlan } from "./esc";
import { siteAreaText, siteDistanceText, siteElevationText } from "./units-text";
import { CIVIL_ELEVATION_REFERENCES, civilViewElevationFrame, type CivilElevationFrame, type CivilElevationReference } from "./vertical-datum";

/**
 * 2D Civil Site Plan, E&SC, and Landscape Plan Graphics Overlay (`VIEW_GRAPHICS_POINT`).
 *
 * Driven by `view.props.civilSite`:
 * - `"site_plan"` (`C-100`): Parcel boundary with on-plan bearing/distance labels (`L1..Ln`),
 *   labeled setback envelope, hatched easements, drawn 9'×18' parking stall striping & ADA
 *   aisle hatching, bay stall-count callouts, fire-lane swept-path envelope, and a clean
 *   building footprint mask hiding interior room/MEP clutter.
 * - `"esc"` (`C-103`): Bold LOD boundary with inline `LOD` labels, labeled linear BMPs
 *   (`— SF —` with fence ticks, `— SSF —`, `— DD —`), hatched construction entrance & stockpile,
 *   seeding zone tags, clean building pad footprint, and a compact E&SC symbol/line legend.
 * - `"landscaping"` (`C-104`): Tinted & stippled landscape planting beds with role labels,
 *   clean parcel/building/paving context, and a compact landscape legend.
 */

export const CIVIL_SITE_OVERLAY_MODES = ["off", "site_plan", "grading", "esc", "landscaping", "utilities", "photometrics"] as const;
export type CivilSiteOverlayMode = (typeof CIVIL_SITE_OVERLAY_MODES)[number];

export interface CivilSiteViewProps {
  readonly mode?: CivilSiteOverlayMode;
  /** Mask the building interior with a crisp white fill + bold footprint outline (default true on site/esc/landscaping). */
  readonly maskBuildingInterior?: boolean;
  /** Draw 9'×18' parking stall striping and ADA striping inside `civil.parking_bay` zones (default true on site_plan). */
  readonly showParkingStriping?: boolean;
  /** Draw parcel boundary metes-and-bounds bearing/distance labels (`L1..Ln`) directly on the plan (default true on site_plan). */
  readonly showMetesAndBounds?: boolean;
  /** Show swept paths by default on site plans. On grading plans, opt in to saved terrain checks. */
  readonly showSweptPath?: boolean;
  /** Filter E&SC overlay to a specific construction stage id. */
  readonly escStageId?: string;
  /** Draw compact on-sheet civil legend box inside top-right corner of the viewport (default true on esc & landscaping). */
  readonly showLegend?: boolean;
  /**
   * Which elevations grading contours, spot grades and FFE labels print: `"datum"` reads them in the
   * site's vertical datum (`site.crs.verticalDatum`, e.g. NAVD88) through the project base point's datum
   * elevation; `"project"` (default) prints project elevations (project zero = 0). A site with no vertical datum prints
   * project elevations either way.
   */
  readonly elevations?: CivilElevationReference;
  /** Explicitly identify a flat slab whose top is the finished floor. Omit or clear to hide FFE. */
  readonly finishedFloorSlabId?: string | null;
}

declare module "@permitzip/bim-kernel" {
  interface ViewGraphicsHints {
    /** Civil plan graphics: parcel bearings, setbacks, easements, parking striping, swept paths, E&SC linetypes, and planting beds. */
    readonly civilSite?: CivilSiteViewProps;
  }
}

export const civilSiteViewPropsSchema = z
  .object({
    mode: z.enum(CIVIL_SITE_OVERLAY_MODES).optional(),
    maskBuildingInterior: z.boolean().optional(),
    showParkingStriping: z.boolean().optional(),
    showMetesAndBounds: z.boolean().optional(),
    showSweptPath: z.boolean().optional(),
    escStageId: z.string().max(120).optional(),
    showLegend: z.boolean().optional(),
    elevations: z.enum(CIVIL_ELEVATION_REFERENCES).optional(),
    finishedFloorSlabId: z.string().trim().min(1).max(256).nullable().optional(),
  })
  .strict();

export function civilSiteViewRefusal(_hints: object, viewType: ViewElement["viewType"]): string | null {
  if (viewType !== "floor_plan") {
    return "Civil site overlays draw on floor/site plans. Set them on a floor plan view.";
  }
  return null;
}

const FT_MM = 304.8;

function zoneOutlineOf(z: Zone): readonly Vec2[] | null {
  const b = z.bounds as { readonly kind?: string; readonly outline?: readonly Vec2[] } | undefined;
  return b?.kind === "outline" && Array.isArray(b.outline) && b.outline.length >= 3 ? b.outline : null;
}

function polyBounds(pts: readonly Vec2[]): { minX: number; minY: number; maxX: number; maxY: number; cx: number; cy: number; w: number; h: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY, cx: (minX + maxX) * 0.5, cy: (minY + maxY) * 0.5, w: maxX - minX, h: maxY - minY };
}

function insideWindow(p: Vec2, w: { min: Vec2; max: Vec2 }, pad = 1): boolean {
  return p.x >= w.min.x + pad && p.x <= w.max.x - pad && p.y >= w.min.y + pad && p.y <= w.max.y - pad;
}

function clipPolyToRect(pts: readonly Vec2[], minX: number, minY: number, maxX: number, maxY: number): Vec2[] {
  const clipEdge = (
    poly: readonly Vec2[],
    inside: (p: Vec2) => boolean,
    intersect: (a: Vec2, b: Vec2) => Vec2,
  ): Vec2[] => {
    const out: Vec2[] = [];
    for (let i = 0; i < poly.length; i++) {
      const curr = poly[i]!;
      const prev = poly[(i + poly.length - 1) % poly.length]!;
      const currIn = inside(curr);
      const prevIn = inside(prev);
      if (currIn) {
        if (!prevIn) out.push(intersect(prev, curr));
        out.push(curr);
      } else if (prevIn) {
        out.push(intersect(prev, curr));
      }
    }
    return out;
  };
  let p = [...pts];
  if (p.length < 3) return [];
  p = clipEdge(p, (v) => v.x >= minX, (a, b) => ({ x: minX, y: a.y + ((b.y - a.y) * (minX - a.x)) / (b.x - a.x || 1e-9) }));
  if (p.length < 3) return [];
  p = clipEdge(p, (v) => v.x <= maxX, (a, b) => ({ x: maxX, y: a.y + ((b.y - a.y) * (maxX - a.x)) / (b.x - a.x || 1e-9) }));
  if (p.length < 3) return [];
  p = clipEdge(p, (v) => v.y >= minY, (a, b) => ({ x: a.x + ((b.x - a.x) * (minY - a.y)) / (b.y - a.y || 1e-9), y: minY }));
  if (p.length < 3) return [];
  p = clipEdge(p, (v) => v.y <= maxY, (a, b) => ({ x: a.x + ((b.x - a.x) * (maxY - a.y)) / (b.y - a.y || 1e-9), y: maxY }));
  return p;
}

function drawClosedPoly(
  prims: Primitive[],
  ctx: ViewGraphicsContext,
  pts: readonly Vec2[],
  opts: { pen?: "thin" | "medium" | "wide" | "heavy"; color?: string; dash?: readonly number[]; fill?: string; grey?: number },
): void {
  if (pts.length < 3) return;
  const paperPts = clipPolyToRect(
    pts.map((p) => ctx.toPaper(p)),
    ctx.window.min.x,
    ctx.window.min.y,
    ctx.window.max.x,
    ctx.window.max.y,
  );
  if (paperPts.length < 3) return;
  if (opts.fill) {
    prims.push({ kind: "fill", points: paperPts, grey: opts.grey ?? 0.94, color: opts.fill });
  }
  for (let i = 0; i < paperPts.length; i++) {
    const a = paperPts[i]!;
    const b = paperPts[(i + 1) % paperPts.length]!;
    prims.push({
      kind: "line",
      a,
      b,
      pen: opts.pen ?? "thin",
      ...(opts.color ? { color: opts.color } : {}),
      ...(opts.dash ? { dash: opts.dash } : {}),
    });
  }
}

function drawHatchInRect(
  prims: Primitive[],
  ctx: ViewGraphicsContext,
  pts: readonly Vec2[],
  spacingMm: number,
  color: string,
  angle: "diag45" | "cross" = "diag45",
): void {
  const b = polyBounds(pts);
  if (b.w < 200 || b.h < 200) return;
  const step = Math.max(400, spacingMm);
  const drawDiag = (flip: boolean) => {
    const diag = b.w + b.h;
    for (let d = step; d < diag; d += step) {
      let x0: number;
      let y0: number;
      let x1: number;
      let y1: number;
      if (!flip) {
        x0 = b.minX + Math.max(0, d - b.h);
        y0 = b.minY + Math.min(b.h, d);
        x1 = b.minX + Math.min(b.w, d);
        y1 = b.minY + Math.max(0, d - b.w);
      } else {
        x0 = b.minX + Math.max(0, d - b.h);
        y0 = b.maxY - Math.min(b.h, d);
        x1 = b.minX + Math.min(b.w, d);
        y1 = b.maxY - Math.max(0, d - b.w);
      }
      prims.push({
        kind: "line",
        a: ctx.toPaper({ x: x0, y: y0 }),
        b: ctx.toPaper({ x: x1, y: y1 }),
        pen: "thin",
        color,
      });
    }
  };
  drawDiag(false);
  if (angle === "cross") drawDiag(true);
}

type SiteTag = Extract<Primitive, { kind: "text" }>;

function drawLabeledPolyline(
  prims: Primitive[],
  ctx: ViewGraphicsContext,
  pts: readonly Vec2[],
  closed: boolean,
  opts: {
    pen: "thin" | "medium" | "wide" | "heavy";
    color: string;
    dash?: readonly number[];
    code?: string;
    ticks?: "fence" | "dike" | "double";
    placeTag?: (tag: SiteTag, alternatives: Vec2[]) => void;
  },
): void {
  if (pts.length < 2) return;
  const segCount = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < segCount; i++) {
    const aM = pts[i]!;
    const bM = pts[(i + 1) % pts.length]!;
    const a = ctx.toPaper(aM);
    const b = ctx.toPaper(bM);
    prims.push({
      kind: "line",
      a,
      b,
      pen: opts.pen,
      color: opts.color,
      ...(opts.dash ? { dash: opts.dash } : {}),
    });

    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 3) continue;
    const nx = -dy / len;
    const ny = dx / len;

    if (opts.ticks === "double") {
      const off = 0.7;
      prims.push({
        kind: "line",
        a: { x: a.x + nx * off, y: a.y + ny * off },
        b: { x: b.x + nx * off, y: b.y + ny * off },
        pen: "thin",
        color: opts.color,
      });
    } else if (opts.ticks === "fence") {
      const tickStep = 5.5;
      for (let d = tickStep * 0.5; d < len - 2; d += tickStep) {
        const px = a.x + (dx / len) * d;
        const py = a.y + (dy / len) * d;
        prims.push({
          kind: "line",
          a: { x: px - nx * 0.9, y: py - ny * 0.9 },
          b: { x: px + nx * 0.9, y: py + ny * 0.9 },
          pen: "thin",
          color: opts.color,
        });
      }
    } else if (opts.ticks === "dike") {
      const step = 7;
      for (let d = step * 0.5; d < len - 2; d += step) {
        const px = a.x + (dx / len) * d;
        const py = a.y + (dy / len) * d;
        const ux = dx / len;
        const uy = dy / len;
        prims.push({
          kind: "line",
          a: { x: px - ux * 1.1 + nx * 1.1, y: py - uy * 1.1 + ny * 1.1 },
          b: { x: px + ux * 1.1, y: py + uy * 1.1 },
          pen: "thin",
          color: opts.color,
        });
        prims.push({
          kind: "line",
          a: { x: px - ux * 1.1 - nx * 1.1, y: py - uy * 1.1 - ny * 1.1 },
          b: { x: px + ux * 1.1, y: py + uy * 1.1 },
          pen: "thin",
          color: opts.color,
        });
      }
    }

    if (opts.code && len >= 14) {
      const mid = { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
      if (insideWindow(mid, ctx.window, 2)) {
        const tag: SiteTag = {
          kind: "text",
          at: { x: mid.x, y: mid.y + 0.55 },
          text: opts.code,
          size: 1.5,
          anchor: "middle",
          bold: true,
          color: opts.color,
          mask: true,
        };
        if (opts.placeTag) {
          // Slide along this segment only. Keep short runs clear of their endpoints.
          const step = Math.min(6, len / 2 - 2);
          opts.placeTag(tag, [step, -step].map((d) => ({ x: tag.at.x + d * dx / len, y: tag.at.y + d * dy / len })));
        } else prims.push(tag);
      }
    }
  }
}

function drawParkingBayStriping(prims: Primitive[], ctx: ViewGraphicsContext, zone: Zone, outline: readonly Vec2[]): void {
  const b = polyBounds(outline);
  const vals = (zone.values ?? {}) as Record<string, unknown>;
  const stallCount = typeof vals[SITE_LAYOUT_PARAM.stallCount] === "number" ? (vals[SITE_LAYOUT_PARAM.stallCount] as number) : 0;
  const adaCount = typeof vals[SITE_LAYOUT_PARAM.adaStallCount] === "number" ? (vals[SITE_LAYOUT_PARAM.adaStallCount] as number) : 0;

  // Soft cool asphalt tint under parking bay
  drawClosedPoly(prims, ctx, outline, { pen: "medium", color: "#334155", fill: "#e8ecf1", grey: 0.92 });

  const horizontal = b.w >= b.h;
  const count = Math.max(1, stallCount || Math.round((horizontal ? b.w : b.h) / (9 * FT_MM)));
  const span = horizontal ? b.w : b.h;
  const step = span / count;

  // Stall divider lines (crisp white/dark striping)
  for (let i = 1; i < count; i++) {
    const isAdaDivider = i <= adaCount;
    const p1 = horizontal ? { x: b.minX + i * step, y: b.minY } : { x: b.minX, y: b.minY + i * step };
    const p2 = horizontal ? { x: b.minX + i * step, y: b.maxY } : { x: b.maxX, y: b.minY + i * step };
    prims.push({
      kind: "line",
      a: ctx.toPaper(p1),
      b: ctx.toPaper(p2),
      pen: "thin",
      color: isAdaDivider ? "#1d4ed8" : "#475569",
    });
  }

  // Highlight ADA stalls in crisp blue + "ADA" label
  if (adaCount > 0) {
    const adaSpan = Math.min(span, adaCount * step);
    const adaPoly: Vec2[] = horizontal
      ? [
          { x: b.minX, y: b.minY },
          { x: b.minX + adaSpan, y: b.minY },
          { x: b.minX + adaSpan, y: b.maxY },
          { x: b.minX, y: b.maxY },
        ]
      : [
          { x: b.minX, y: b.minY },
          { x: b.maxX, y: b.minY },
          { x: b.maxX, y: b.minY + adaSpan },
          { x: b.minX, y: b.minY + adaSpan },
        ];
    drawClosedPoly(prims, ctx, adaPoly, { pen: "medium", color: CIVIL_INK.accessible, fill: "#dbeafe", grey: 0.88 });
    const ab = polyBounds(adaPoly);
    const ac = ctx.toPaper({ x: ab.cx, y: ab.cy });
    if (insideWindow(ac, ctx.window, 2)) {
      prims.push({
        kind: "text",
        at: { x: ac.x, y: ac.y + 0.55 },
        text: `${adaCount} ADA`,
        size: 1.5,
        anchor: "middle",
        bold: true,
        color: "#1d4ed8",
        mask: true,
      });
    }
  }

  // Overall bay count label
  const labelCenter = horizontal
    ? ctx.toPaper({ x: b.minX + (adaCount > 0 ? Math.min(b.w * 0.65, (adaCount * step + b.w) * 0.5) : b.w * 0.5), y: b.cy })
    : ctx.toPaper({ x: b.cx, y: b.cy });
  if (insideWindow(labelCenter, ctx.window, 2)) {
    const label = adaCount > 0 ? `${stallCount} STALLS (${adaCount} ADA)` : `${stallCount} STALLS`;
    prims.push({
      kind: "text",
      at: { x: labelCenter.x, y: labelCenter.y + 0.6 },
      text: label,
      size: 1.65,
      anchor: "middle",
      bold: true,
      color: "#0f172a",
      mask: true,
    });
  }
}

/** Only the explicitly identified floor may supply FFE. Its top must be
 * flat and its level unambiguous. Use the same face as the section and 3D view. */
function ffeText(ctx: ViewGraphicsContext, slab: Slab, frame: CivilElevationFrame): string | null {
  const p = slab.placement;
  if (p?.kind !== "area" || !Number.isFinite(p.offsetMm) || (p.slope && p.slope.rise !== 0)) return null;
  const level = resolveLevelRef(modelLevels(ctx.model), p.levelId);
  if (!level.ok) return null;
  const topMm = level.level.elevationMm + flatSlabTopOffsetMm(slab);
  if (!Number.isFinite(topMm)) return null;
  const elevation = siteElevationText((topMm + frame.offsetMm) / FT_MM, unitSystemOf(ctx.model));
  return `FFE ${elevation}${frame.datum ? ` ${frame.datum}` : ""}`;
}

/** The largest footprint can carry a general title, never an inferred finished floor. */
function drawBuildingFootprintMask(prims: Primitive[], ctx: ViewGraphicsContext, lead: string, ffe?: { readonly frame: CivilElevationFrame; readonly separator: string; readonly slabId?: string | null }): void {
  const slabs = [...elementsOfKind(ctx.model.elements, "slab")] as Slab[];
  const display = displayResolver(ctx.model, displayContextOf(ctx.view));
  const levels = viewLevelNames(ctx.model, ctx.view.props?.level, ctx.view.props?.levelElevationMm);
  const bldgSlabs = slabs.filter((s) => {
    if (!display(s).visible) return false;
    const role = (s as unknown as { readonly role?: string }).role;
    if (role === "roof") return false;
    if (s.partition?.discipline === "civil") return false;
    if (s.id.startsWith("site-slab-") || (typeof s.typeId === "string" && s.typeId.startsWith("type-slab-civil"))) return false;
    const lvl = s.partition?.level ?? "";
    if (levels ? !levels.has(lvl) : lvl && lvl !== "L1" && !lvl.toLowerCase().includes("level 1") && !lvl.toLowerCase().includes("ground")) return false;
    return Array.isArray(s.outline) && s.outline.length >= 3;
  });

  let largestSlab: Slab | null = null;
  let largestArea = -1;
  for (const s of bldgSlabs) {
    drawClosedPoly(prims, ctx, s.outline, { pen: "heavy", color: "#0f172a", fill: "#f8fafc", grey: 0.97 });
    const b = polyBounds(s.outline);
    const a = b.w * b.h;
    // An explicitly selected floor takes priority, even if a larger apron is also visible.
    if (!insideWindow(ctx.toPaper({ x: b.cx, y: b.cy }), ctx.window, 4)) continue;
    if (s.id === ffe?.slabId || a > largestArea) {
      largestArea = s.id === ffe?.slabId ? Infinity : a;
      largestSlab = s;
    }
  }
  if (largestSlab) {
    const ffeLabel = ffe && largestSlab.id === ffe.slabId ? ffeText(ctx, largestSlab, ffe.frame) : null;
    const titleLine = ffeLabel && ffe ? `${lead}${ffe.separator}${ffeLabel}` : lead;
    const b = polyBounds(largestSlab.outline);
    const c = ctx.toPaper({ x: b.cx, y: b.cy });
    if (insideWindow(c, ctx.window, 4)) {
      prims.push({
        kind: "text",
        at: { x: c.x, y: c.y - 1.2 },
        text: "PROPOSED BUILDING",
        size: 2.1,
        anchor: "middle",
        bold: true,
        color: "#0f172a",
        mask: true,
      });
      prims.push({
        kind: "text",
        at: { x: c.x, y: c.y + 1.8 },
        text: titleLine,
        size: 1.45,
        anchor: "middle",
        color: "#334155",
        mask: true,
      });
    }
  }
}

/**
 * The grading plan's elevation note, bottom-left inside the viewport: which
 * elevations the contours and spot grades print, and where project zero sits
 * in the site's vertical datum when one is set.
 */
function drawElevationDatumNote(prims: Primitive[], ctx: ViewGraphicsContext, frame: CivilElevationFrame): void {
  const units = unitSystemOf(ctx.model);
  const lines: string[] = frame.datum
    ? [`ELEVATIONS: ${frame.datum}`]
    : [frame.site ? "ELEVATIONS: PROJECT" : "ELEVATIONS: PROJECT — NO VERIFIED VERTICAL TIE"];
  if (frame.site) lines.push(`PROJECT ZERO = ${siteElevationText(frame.site.projectZeroMm / FT_MM, units)} ${frame.site.datum}`);
  const lineH = 2.4;
  const x = ctx.window.min.x + 4;
  const yLast = ctx.window.max.y - 4;
  if (ctx.window.max.x - ctx.window.min.x < 70 || ctx.window.max.y - ctx.window.min.y < lines.length * lineH + 10) return;
  lines.forEach((text, i) => {
    prims.push({
      kind: "text",
      at: { x, y: yLast - (lines.length - 1 - i) * lineH },
      text,
      size: i === 0 ? 1.6 : 1.4,
      anchor: "start",
      bold: i === 0,
      color: "#0f172a",
      mask: true,
    });
  });
}

/** One ink per item, read by both the plan and its key, so a colour can't change in one and not the other. */
const CIVIL_INK = {
  parcel: "#0f172a",
  setback: "#0369a1",
  easement: "#7c3aed",
  accessible: "#1d4ed8",
  fireLane: "#dc2626",
  limitOfDisturbance: "#b91c1c",
  siltFence: "#c2410c",
  superSiltFence: "#9a3412",
  diversionDike: "#0369a1",
  constructionEntrance: "#334155",
  inletProtection: "#0f766e",
  stockpile: "#b45309",
  shadeTree: "#166534",
  evergreenTree: "#14532d",
  shrub: "#15803d",
  plantingBed: "#166534",
} as const;

function drawCompactLegend(
  prims: Primitive[],
  ctx: ViewGraphicsContext,
  title: string,
  items: readonly { readonly code: string; readonly label: string; readonly color?: string; readonly tone?: "halftone"; readonly dash?: readonly number[] }[],
): void {
  const rowH = 3.2;
  const boxW = 48;
  const boxH = 5.8 + items.length * rowH;
  if (ctx.window.max.x - ctx.window.min.x < boxW + 14 || ctx.window.max.y - ctx.window.min.y < boxH + 14) return;
  const x = ctx.window.max.x - boxW - 14;
  const y = ctx.window.min.y + 4;

  prims.push({
    kind: "fill",
    points: [
      { x, y },
      { x: x + boxW, y },
      { x: x + boxW, y: y + boxH },
      { x, y: y + boxH },
    ],
    grey: 0.98,
    color: "#ffffff",
  });
  prims.push({ kind: "rect", at: { x, y }, size: { x: boxW, y: boxH }, pen: "medium", color: "#0f172a" });
  prims.push({ kind: "text", at: { x: x + 2, y: y + 3.4 }, text: title, size: 1.6, anchor: "start", bold: true, color: "#0f172a" });
  prims.push({ kind: "line", a: { x, y: y + 4.8 }, b: { x: x + boxW, y: y + 4.8 }, pen: "thin", color: "#94a3b8" });

  for (let i = 0; i < items.length; i++) {
    const it = items[i]!;
    const ry = y + 7.4 + i * rowH;
    prims.push({
      kind: "line",
      a: { x: x + 2, y: ry - 0.5 },
      b: { x: x + 13, y: ry - 0.5 },
      pen: "medium",
      ...(it.color ? { color: it.color } : {}),
      ...(it.tone ? { tone: it.tone } : {}),
      ...(it.dash ? { dash: it.dash } : {}),
    });
    if (it.code) {
      prims.push({
        kind: "text",
        at: { x: x + 7.5, y: ry },
        text: it.code,
        size: 1.2,
        anchor: "middle",
        bold: true,
        ...(it.color ? { color: it.color } : {}),
        ...(it.tone ? { tone: it.tone } : {}),
        mask: true,
      });
    }
    prims.push({
      kind: "text",
      at: { x: x + 15, y: ry + 0.1 },
      text: it.label,
      size: 1.35,
      anchor: "start",
      color: "#1e293b",
    });
  }
}

function drawCivilSiteOverlay(ctx: ViewGraphicsContext, rawHints: unknown): void {
  const hints = (rawHints ?? {}) as CivilSiteViewProps;
  const mode = hints.mode ?? "off";
  if (mode === "off") return;

  const prims = ctx.prims;
  const display = displayResolver(ctx.model, displayContextOf(ctx.view));
  const zones = ([...elementsOfKind(ctx.model.elements, "zone")] as Zone[]).filter((z) => display(z).visible);
  const featureLines = readFeatureLines(ctx.model.elements).featureLines.filter((fl) => {
    const raw = ctx.model.elements[fl.id];
    return raw ? display(raw).visible : true;
  });

  const maskBuilding = hints.maskBuildingInterior ?? true;
  const elevationFrame = civilViewElevationFrame(ctx.model.elements, hints);
  const stats = mode === "site_plan" ? evaluateSiteStatistics(ctx.model) : null;

  if (mode === "site_plan") {
    // 1. Paved drive aisles / fire lanes & sidewalks (subtle fills)
    for (const z of zones) {
      const outline = zoneOutlineOf(z);
      if (!outline) continue;
      if (isZoneOfCivilClass(z, SITE_LAYOUT_CLASS.pavementArea)) {
        drawClosedPoly(prims, ctx, outline, { pen: "thin", color: "#64748b", fill: "#f1f5f9", grey: 0.94 });
      } else if (isZoneOfCivilClass(z, SITE_LAYOUT_CLASS.sidewalk)) {
        drawClosedPoly(prims, ctx, outline, { pen: "thin", color: "#475569", fill: "#f8fafc", grey: 0.96 });
      } else if (isZoneOfCivilClass(z, SITE_LAYOUT_CLASS.openSpace)) {
        drawClosedPoly(prims, ctx, outline, { pen: "thin", color: "#15803d", dash: [1.5, 1.0], fill: "#ecfdf5", grey: 0.96 });
      }
    }

    // 2. Parking bays with drawn 9'×18' stalls & ADA striping
    if (hints.showParkingStriping !== false) {
      for (const z of zones) {
        if (!isZoneOfCivilClass(z, SITE_LAYOUT_CLASS.parkingBay)) continue;
        const outline = zoneOutlineOf(z);
        if (outline) drawParkingBayStriping(prims, ctx, z, outline);
      }
    }

    // 3. Easements with diagonal hatch & label
    for (const z of zones) {
      if (!isZoneOfCivilClass(z, SITE_LAYOUT_CLASS.easement)) continue;
      const outline = zoneOutlineOf(z);
      if (!outline) continue;
      drawClosedPoly(prims, ctx, outline, { pen: "medium", color: CIVIL_INK.easement, dash: [2.4, 1.2] });
      drawHatchInRect(prims, ctx, outline, 2200, "#c4b5fd", "diag45");
      const b = polyBounds(outline);
      const c = ctx.toPaper({ x: b.cx, y: b.cy });
      if (insideWindow(c, ctx.window, 2)) {
        prims.push({
          kind: "text",
          at: { x: c.x, y: c.y + 0.5 },
          text: z.name.toUpperCase(),
          size: 1.45,
          anchor: "middle",
          bold: true,
          color: "#6d28d9",
          mask: true,
        });
      }
    }

    // 4. Setback envelope (dashed blue-gray with explicit label)
    for (const z of zones) {
      if (!isZoneOfCivilClass(z, SITE_LAYOUT_CLASS.setback)) continue;
      const outline = zoneOutlineOf(z);
      if (!outline) continue;
      drawClosedPoly(prims, ctx, outline, { pen: "medium", color: CIVIL_INK.setback, dash: [3.0, 1.6] });
      const b = polyBounds(outline);
      const topMid = ctx.toPaper({ x: b.cx, y: b.maxY });
      if (insideWindow(topMid, ctx.window, 2)) {
        prims.push({
          kind: "text",
          at: { x: topMid.x, y: topMid.y - 1.2 },
          text: "BUILDING SETBACK LINE (15' FRONT / 10' SIDE / 12' REAR)",
          size: 1.4,
          anchor: "middle",
          bold: true,
          color: "#0369a1",
          mask: true,
        });
      }
    }

    // 5. Parcel boundary (heavy dash-dot-dot) + on-plan Metes & Bounds bearing/distance callouts (L1..Ln)
    for (const z of zones) {
      if (!isZoneOfCivilClass(z, SITE_LAYOUT_CLASS.parcel)) continue;
      const outline = zoneOutlineOf(z);
      if (!outline) continue;
      drawClosedPoly(prims, ctx, outline, { pen: "heavy", color: CIVIL_INK.parcel, dash: [5.0, 1.4, 1.0, 1.4] });
      if (hints.showMetesAndBounds !== false && stats) {
        const pb = polyBounds(outline);
        for (let idx = 0; idx < stats.metesAndBounds.length && idx < outline.length; idx++) {
          const leg = stats.metesAndBounds[idx]!;
          const a = outline[idx]!;
          const b = outline[(idx + 1) % outline.length]!;
          const midM = { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
          const p = ctx.toPaper(midM);
          const ox = midM.x - pb.cx;
          const oy = midM.y - pb.cy;
          const dx = Math.abs(b.x - a.x);
          const dy = Math.abs(b.y - a.y);
          const isVertical = dy > dx;
          const labelPos = {
            x: p.x + (isVertical ? (ox >= 0 ? 3.5 : -3.5) : 0),
            y: p.y + (!isVertical ? (oy >= 0 ? -2.4 : 3.2) : 0),
          };
          if (insideWindow(labelPos, ctx.window, 2)) {
            prims.push({
              kind: "text",
              at: labelPos,
              text: `${leg.course}: ${leg.bearing}  ${siteDistanceText(leg.distanceFt, unitSystemOf(ctx.model))}`,
              size: 1.55,
              anchor: isVertical ? (ox >= 0 ? "start" : "end") : "middle",
              bold: true,
              color: "#0f172a",
              mask: true,
            });
          }
        }
      }
    }

    // 6. Fire Apparatus Swept Path envelope, tire tracks & start/end vehicle footprints
    if (hints.showSweptPath !== false) {
      const spFl = featureLines.find((fl) => fl.role === "swept_path");
      if (spFl) {
        const sp = evaluateSweptPath(ctx.model, { vehicle: "fire_apparatus", featureLineId: spFl.id });
        if (sp.clearanceEnvelopeMm.length >= 3) {
          drawClosedPoly(prims, ctx, sp.clearanceEnvelopeMm, { pen: "thin", color: "#ef4444", dash: [1.6, 1.2], fill: "#fef2f2", grey: 0.96 });
        }
        if (sp.bodyEnvelopeMm.length >= 3) {
          drawClosedPoly(prims, ctx, sp.bodyEnvelopeMm, { pen: "medium", color: "#b91c1c" });
        }
        // Inner & outer wheel tracks
        for (const track of [sp.leftTireTrackMm, sp.rightTireTrackMm]) {
          if (track.length >= 2) {
            drawLabeledPolyline(prims, ctx, track, false, { pen: "thin", color: "#dc2626", dash: [1.2, 1.0] });
          }
        }
        // Start & end fire-apparatus body silhouettes
        if (sp.poses.length > 0) {
          const firstPose = sp.poses[0]!;
          const lastPose = sp.poses[sp.poses.length - 1]!;
          drawClosedPoly(prims, ctx, firstPose.tractorCorners, { pen: "thin", color: "#991b1b", dash: [1.4, 0.9] });
          if (lastPose !== firstPose) {
            drawClosedPoly(prims, ctx, lastPose.tractorCorners, { pen: "thin", color: "#991b1b", dash: [1.4, 0.9] });
          }
        }
        const pts = resolveFeatureLinePoints(spFl, ctx.model.elements).map((p) => ({ x: p.xMm, y: p.yMm }));
        drawLabeledPolyline(prims, ctx, pts, false, {
          pen: "thin",
          color: CIVIL_INK.fireLane,
          dash: [3.2, 1.4],
        });
        const spBounds = polyBounds(sp.bodyEnvelopeMm);
        if (spBounds) {
          const mid = ctx.toPaper({ x: spBounds.cx, y: spBounds.cy });
          prims.push({
            kind: "text",
            at: mid,
            text: "FIRE LANE SWEPT PATH",
            size: 1.5,
            anchor: "middle",
            color: "#b91c1c",
            bold: true,
          });
        }
      }
    }

    // 7. Clean building footprint mask hiding interior walls/rooms/MEP
    if (maskBuilding) {
      const units = unitSystemOf(ctx.model);
      const gfa = stats ? `${siteAreaText(stats.totalGfaSqFt, units)} GFA` : "COMMERCIAL BUILDING";
      drawBuildingFootprintMask(prims, ctx, gfa, { frame: elevationFrame, slabId: hints.finishedFloorSlabId, separator: "  |  " });
    }

    if (hints.elevations === "datum") drawElevationDatumNote(prims, ctx, elevationFrame);

    // 8. Compact Site Plan Legend
    if (hints.showLegend !== false) {
      drawCompactLegend(prims, ctx, "SITE PLAN LEGEND", [
        { code: "PL", label: "Property / Parcel Boundary", color: CIVIL_INK.parcel, dash: [4.0, 1.2, 0.8, 1.2] },
        { code: "SB", label: "Building Setback Line", color: CIVIL_INK.setback, dash: [2.6, 1.4] },
        { code: "UE", label: "Public Utility Easement", color: CIVIL_INK.easement, dash: [2.0, 1.0] },
        { code: "ADA", label: "Accessible Parking / Aisle", color: CIVIL_INK.accessible },
        { code: "FL", label: "Fire Apparatus Swept Path", color: CIVIL_INK.fireLane, dash: [2.8, 1.2] },
      ]);
    }
    return;
  }

  if (mode === "esc") {
    const esc = evaluateEscPlan(ctx.model, hints.escStageId ? { stageId: hints.escStageId } : {});

    // 1. Parcel boundary (subtle reference)
    for (const z of zones) {
      if (!isZoneOfCivilClass(z, SITE_LAYOUT_CLASS.parcel)) continue;
      const outline = zoneOutlineOf(z);
      if (outline) drawClosedPoly(prims, ctx, outline, { pen: "thin", color: "#64748b", dash: [4.5, 1.5, 1.0, 1.5] });
    }

    // 2. Seeding & stockpile zones
    const seeding = new Map<string, string>();
    for (const z of zones) {
      const outline = zoneOutlineOf(z);
      if (!outline) continue;
      if (isZoneOfCivilClass(z, SITE_LAYOUT_CLASS.escSeedingZone)) {
        const vals = (z.values ?? {}) as Record<string, unknown>;
        const kind = vals[SITE_LAYOUT_PARAM.seedingType];
        const [usual, label] =
          kind === "permanent_seeding"
            ? ["PS", `Permanent Seeding (${esc.permanentSeedingAcres.toFixed(2)} ac)`]
            : kind === "mulching" || kind === "erosion_matting"
              ? ["MU", `Mulching / Matting (${esc.mulchingAcres.toFixed(2)} ac)`]
              : ["TS", `Temporary Seeding (${esc.temporarySeedingAcres.toFixed(2)} ac)`];
        const code = String(vals[SITE_LAYOUT_PARAM.escMeasureCode] ?? usual);
        seeding.set(code, label!);
        drawClosedPoly(prims, ctx, outline, { pen: "thin", color: "#15803d", dash: [1.5, 1.0], fill: "#dcfce7", grey: 0.94 });
        const b = polyBounds(outline);
        const c = ctx.toPaper({ x: b.cx, y: b.cy });
        if (insideWindow(c, ctx.window, 2)) {
          prims.push({ kind: "text", at: c, text: `${code} — ${z.name}`, size: 1.45, anchor: "middle", bold: true, color: "#166534", mask: true });
        }
      } else if (isZoneOfCivilClass(z, SITE_LAYOUT_CLASS.escStockpile)) {
        drawClosedPoly(prims, ctx, outline, { pen: "medium", color: CIVIL_INK.stockpile, fill: "#fef3c7", grey: 0.92 });
        drawHatchInRect(prims, ctx, outline, 1200, "#d97706", "cross");
        const b = polyBounds(outline);
        const c = ctx.toPaper({ x: b.cx, y: b.cy });
        if (insideWindow(c, ctx.window, 2)) {
          prims.push({ kind: "text", at: c, text: `TS-SP — TOPSOIL (${esc.stockpileVolumeCy.toFixed(1)} CY)`, size: 1.45, anchor: "middle", bold: true, color: "#92400e", mask: true });
        }
      }
    }

    // Reserve printed boxes in the kernel index (model units) and paint tags
    // after the linework, so a coincident fence cannot cross out a limit code.
    const taken = new PartLabelIndex(ctx.scale);
    const tags: SiteTag[] = [];
    function placeTag(tag: SiteTag, alternatives: Vec2[]): void {
      const boxAt = (at: Vec2) => {
        const b = polyBounds(estimatedTextBox({ ...tag, at }));
        return { min: { x: (b.minX - 0.4) * ctx.scale, y: (b.minY - 0.4) * ctx.scale }, max: { x: (b.maxX + 0.4) * ctx.scale, y: (b.maxY + 0.4) * ctx.scale } };
      };
      const at = [tag.at, ...alternatives].find((q) => insideWindow(q, ctx.window, 2) && !taken.overlaps(boxAt(q))) ?? tag.at;
      taken.add(boxAt(at));
      tags.push({ ...tag, at });
    }

    // 3. Limit of Disturbance (LOD) bold red-orange dashed border
    for (const z of zones) {
      if (!isZoneOfCivilClass(z, SITE_LAYOUT_CLASS.escLod)) continue;
      const outline = zoneOutlineOf(z);
      if (!outline) continue;
      drawLabeledPolyline(prims, ctx, outline, true, {
        pen: "heavy",
        color: CIVIL_INK.limitOfDisturbance,
        dash: [4.2, 1.8],
        code: "LOD",
        placeTag,
      });
    }

    // 4. E&SC Linear BMP feature lines (SF, SSF, DD)
    for (const fl of featureLines) {
      if (fl.role !== "silt_fence" && fl.role !== "super_silt_fence" && fl.role !== "diversion_dike") continue;
      const pts = resolveFeatureLinePoints(fl, ctx.model.elements).map((p) => ({ x: p.xMm, y: p.yMm }));
      if (fl.role === "silt_fence") {
        drawLabeledPolyline(prims, ctx, pts, fl.closed, { pen: "medium", color: CIVIL_INK.siltFence, code: "SF", placeTag, ticks: "fence" });
      } else if (fl.role === "super_silt_fence") {
        drawLabeledPolyline(prims, ctx, pts, fl.closed, { pen: "wide", color: CIVIL_INK.superSiltFence, code: "SSF", placeTag, ticks: "double" });
      } else {
        drawLabeledPolyline(prims, ctx, pts, fl.closed, { pen: "medium", color: CIVIL_INK.diversionDike, code: "DD", placeTag, ticks: "dike" });
      }
    }

    // 5. E&SC Point BMP & Storm Structure callout badges (CE-1, CI-1/IP-1, CI-2/IP-2, SMH-1, OF-1)
    const visibleParts = [...elementsOfKind(ctx.model.elements, "part")].filter((p) => display(p).visible && p.position);
    const ipParts = visibleParts.filter(
      (p) => p.classId === SITE_LAYOUT_CLASS.escInletProtection || p.typeId === "civil-esc-ip",
    );
    const pairedIpIds = new Set<string>();
    for (const p of visibleParts) {
      const isCe = p.classId === SITE_LAYOUT_CLASS.escConstructionEntrance || p.typeId === "civil-esc-ce";
      const isInlet = p.classId === CIVIL_CLASS.stormInlet;
      const isStormMh = p.classId === CIVIL_CLASS.manhole;
      const isOutfall = p.classId === CIVIL_CLASS.outfall;
      if (!isCe && !isInlet && !isStormMh && !isOutfall) continue;
      const pos = ctx.toPaper(p.position);
      if (!insideWindow(pos, ctx.window, 2)) continue;
      if (isCe) {
        prims.push({
          kind: "text",
          at: { x: pos.x, y: pos.y + 4.8 },
          text: `${p.mark ?? "CE-1"} — STABILIZED CONST. ENTRANCE`,
          size: 1.45,
          anchor: "middle",
          bold: true,
          color: CIVIL_INK.constructionEntrance,
          mask: true,
        });
      } else if (isInlet) {
        const nearbyIp = ipParts.find(
          (ip) => Math.hypot(ip.position.x - p.position.x, ip.position.y - p.position.y) <= 1800,
        );
        if (nearbyIp) pairedIpIds.add(nearbyIp.id);
        const label = nearbyIp
          ? `${p.mark ?? "CI"} INLET / ${nearbyIp.mark ?? "IP"} SILT SACK`
          : `${p.mark ?? "CI"} STORM INLET`;
        prims.push({
          kind: "text",
          at: { x: pos.x, y: pos.y - 3.6 },
          text: label,
          size: 1.45,
          anchor: "middle",
          bold: true,
          color: CIVIL_INK.inletProtection,
          mask: true,
        });
      } else if (isStormMh) {
        placeTag({
          kind: "text",
          at: { x: pos.x, y: pos.y + 3.8 },
          text: `${p.mark ?? "SMH"} STORM MH`,
          size: 1.35,
          anchor: "middle",
          bold: true,
          color: "#475569",
          mask: true,
        }, [{ x: pos.x, y: pos.y - 3.8 }]);
      } else if (isOutfall) {
        placeTag({
          kind: "text",
          at: { x: pos.x, y: pos.y + 3.8 },
          text: `${p.mark ?? "OF"} OUTFALL / RIPRAP`,
          size: 1.35,
          anchor: "middle",
          bold: true,
          color: "#0369a1",
          mask: true,
        }, [{ x: pos.x, y: pos.y - 3.8 }]);
      }
    }
    for (const ip of ipParts) {
      if (pairedIpIds.has(ip.id)) continue;
      const pos = ctx.toPaper(ip.position);
      if (!insideWindow(pos, ctx.window, 2)) continue;
      prims.push({
        kind: "text",
        at: { x: pos.x, y: pos.y - 3.4 },
        text: `${ip.mark ?? "IP"} INLET PROTECTION`,
        size: 1.4,
        anchor: "middle",
        bold: true,
        color: CIVIL_INK.inletProtection,
        mask: true,
      });
    }

    for (const tag of tags) prims.push(tag);

    // 6. Clean building pad outline (hiding interior architectural/MEP rooms)
    if (maskBuilding) {
      const org = organizationOf(ctx.model);
      const pid = viewPhaseId(org, displayContextOf(ctx.view));
      const pName = org.phases.find((ph) => ph.id === pid)?.entry.name ?? "E&SC";
      drawBuildingFootprintMask(prims, ctx, `BUILDING PAD — ${pName.toUpperCase()}`);
    }

    // 6. E&SC Symbol & Line Legend
    if (hints.showLegend !== false) {
      drawCompactLegend(prims, ctx, "E&SC BMP LEGEND", [
        { code: "LOD", label: `Limit of Disturbance (${esc.lodAreaAcres.toFixed(2)} ac)`, color: CIVIL_INK.limitOfDisturbance, dash: [3.6, 1.4] },
        { code: "SF", label: `Silt Fence (${Math.round(esc.siltFenceLf)} LF)`, color: CIVIL_INK.siltFence },
        { code: "SSF", label: `Super Silt Fence (${Math.round(esc.superSiltFenceLf)} LF)`, color: CIVIL_INK.superSiltFence },
        { code: "DD", label: `Diversion Dike (${Math.round(esc.diversionDikeLf)} LF)`, color: CIVIL_INK.diversionDike },
        { code: "CE", label: `Construction Entrance (${esc.constructionEntrancesEa} EA)`, color: CIVIL_INK.constructionEntrance },
        { code: "IP", label: `Inlet Protection (${esc.inletProtectionsEa} EA)`, color: CIVIL_INK.inletProtection },
        { code: "TS-SP", label: `Topsoil Stockpile (${esc.stockpileVolumeCy.toFixed(1)} CY)`, color: CIVIL_INK.stockpile },
        ...[...seeding].map(([code, label]) => ({ code, label, color: "#15803d", dash: [1.5, 1.0] })),
      ]);
    }
    return;
  }

  if (mode === "landscaping") {
    // 1. Subtle parcel, paving & sidewalk context
    for (const z of zones) {
      const outline = zoneOutlineOf(z);
      if (!outline) continue;
      if (isZoneOfCivilClass(z, SITE_LAYOUT_CLASS.parcel)) {
        drawClosedPoly(prims, ctx, outline, { pen: "medium", color: "#475569", dash: [4.5, 1.5, 1.0, 1.5] });
      } else if (isZoneOfCivilClass(z, SITE_LAYOUT_CLASS.parkingBay) || isZoneOfCivilClass(z, SITE_LAYOUT_CLASS.pavementArea)) {
        drawClosedPoly(prims, ctx, outline, { pen: "thin", color: "#94a3b8", fill: "#f1f5f9", grey: 0.95 });
      } else if (isZoneOfCivilClass(z, SITE_LAYOUT_CLASS.landscapeBed)) {
        drawClosedPoly(prims, ctx, outline, { pen: "medium", color: CIVIL_INK.plantingBed, fill: "#dcfce7", grey: 0.92 });
        drawHatchInRect(prims, ctx, outline, 1100, "#86efac", "diag45");
        const b = polyBounds(outline);
        const c = ctx.toPaper({ x: b.cx, y: b.cy });
        if (insideWindow(c, ctx.window, 2) && b.w > 2400) {
          prims.push({
            kind: "text",
            at: c,
            text: z.name.toUpperCase(),
            size: 1.35,
            anchor: "middle",
            bold: true,
            color: "#14532d",
            mask: true,
          });
        }
      }
    }

    // 2. Crisp botanical canopy fills & plant key callout tags (QR-1, AR-1, TG-1, IG-1, etc.)
    for (const p of elementsOfKind(ctx.model.elements, "part")) {
      const typeCategory = standardPlantCategory(p.typeId);
      if (p.classId !== SITE_LAYOUT_CLASS.plant && typeCategory === null) continue;
      if (!p.position) continue;
      const vals = (p.values ?? {}) as Record<string, unknown>;
      const defaultCat = typeCategory ?? "shade_tree";
      const cat = String(vals[SITE_LAYOUT_PARAM.plantCategory] ?? defaultCat);
      const isEvergreen = cat === "evergreen_tree";
      const isShrub = cat === "shrub";
      const rMm = isShrub ? 650 : isEvergreen ? 1650 : 2150;
      const cx = p.position.x;
      const cy = p.position.y;
      const poly: Vec2[] = [];
      const n = isEvergreen ? 16 : isShrub ? 12 : 24;
      for (let i = 0; i < n; i++) {
        const ang = (i / n) * Math.PI * 2;
        const rad = isEvergreen
          ? (i % 2 === 0 ? rMm : rMm * 0.62)
          : isShrub
            ? rMm * (0.86 + 0.14 * Math.sin(i * 3))
            : rMm * (0.88 + 0.12 * Math.sin(i * 4));
        poly.push({ x: cx + Math.cos(ang) * rad, y: cy + Math.sin(ang) * rad });
      }
      drawClosedPoly(prims, ctx, poly, {
        pen: isShrub ? "thin" : "medium",
        color: isEvergreen ? CIVIL_INK.evergreenTree : isShrub ? CIVIL_INK.shrub : CIVIL_INK.shadeTree,
        fill: isEvergreen ? "#bbf7d0" : isShrub ? "#dcfce7" : "#ecfdf5",
        grey: isEvergreen ? 0.88 : 0.93,
      });
      const cPaper = ctx.toPaper(p.position);
      if (insideWindow(cPaper, ctx.window, 2) && p.mark) {
        prims.push({
          kind: "text",
          at: { x: cPaper.x, y: cPaper.y + 0.55 },
          text: p.mark,
          size: isShrub ? 1.15 : 1.35,
          anchor: "middle",
          bold: true,
          color: "#14532d",
          mask: true,
        });
      }
    }

    if (maskBuilding) {
      drawBuildingFootprintMask(prims, ctx, "COMMERCIAL BUILDING");
    }

    if (hints.showLegend !== false) {
      drawCompactLegend(prims, ctx, "LANDSCAPE LEGEND", [
        { code: "QR", label: "Deciduous Shade Tree (2.5\" caliper)", color: CIVIL_INK.shadeTree },
        { code: "TO", label: "Evergreen Buffer Tree (8' Ht.)", color: CIVIL_INK.evergreenTree },
        { code: "IG", label: "Foundation / Island Shrubs (#3)", color: CIVIL_INK.shrub },
        { code: "BED", label: "Mulched Planting Bed (3\" Bark)", color: CIVIL_INK.plantingBed },
      ]);
    }
    return;
  }

  if (mode === "grading") {
    if (hints.showSweptPath) {
      for (const line of featureLines) {
        if (!line.sweptPathTerrain) continue;
        const checked = evaluateTerrainLine(ctx.model, line);
        if (!checked) continue;
        const { plan, terrain } = checked;
        const start = plan.centerlineMm[0]!;
        const first = terrain.conflicts[0];
        const witness = first ? plan.poses.find(p => p.stationMm === first.stationMm) : plan.poses.at(-1);
        drawClosedPoly(prims, ctx, plan.bodyEnvelopeMm, { pen: "medium" });
        if (witness) {
          drawClosedPoly(prims, ctx, witness.tractorCorners, { pen: "wide" });
          const [left, right] = witness.tractorCorners;
          const dx = (left.x - right.x) / 2;
          const dy = (left.y - right.y) / 2;
          for (const axle of [witness.frontAxle, witness.rearAxle]) {
            const a = ctx.toPaper({ x: axle.x + dx, y: axle.y + dy });
            const b = ctx.toPaper({ x: axle.x - dx, y: axle.y - dy });
            if (insideWindow(a, ctx.window) && insideWindow(b, ctx.window)) {
              prims.push({ kind: "line", a, b, pen: "medium" });
            }
          }
          if (witness.trailerCorners) drawClosedPoly(prims, ctx, witness.trailerCorners, { pen: "wide" });
        }
        const label = ctx.toPaper(start);
        const grade = terrain.limits.maxGradePct === undefined || terrain.peakGradePct === null ? "" : `  /  ${terrain.peakGradePct.toFixed(1)}% peak`;
        const status = terrain.status === "NOT_EVALUATED" ? "NOT EVALUATED" : terrain.status;
        const offset = plan.vehicle.widthFt * FT_MM / (2 * ctx.scale) + 9;
        const above = { x: label.x, y: label.y - offset };
        if (insideWindow(above, ctx.window, 6)) prims.push({
          kind: "text", at: above, anchor: "middle", size: 3.6, bold: true, mask: true,
          text: `${line.name}  /  TERRAIN ${status}${grade}`,
        });
        if (first && witness) {
          const at = ctx.toPaper(witness.frontAxle);
          const below = { x: at.x, y: at.y + offset + 3 };
          if (!insideWindow(at, ctx.window) || !insideWindow(below, ctx.window, 6)) continue;
          prims.push({ kind: "line", a: at, b: { x: at.x, y: below.y - 5 }, pen: "wide" });
          const station = civilStationText(first.stationMm, unitSystemOf(ctx.model));
          prims.push({
            kind: "text", at: below, anchor: "middle", size: 3.6, bold: true, mask: true,
            text: `${station}  /  ${first.kind.replaceAll("_", " ").toUpperCase()}`,
          });
        }
      }
    }
    if (maskBuilding) {
      drawBuildingFootprintMask(prims, ctx, "PROPOSED BUILDING PAD", { frame: elevationFrame, slabId: hints.finishedFloorSlabId, separator: " — " });
    }
    if (hints.elevations === "datum" || hints.showLegend !== false) {
      drawElevationDatumNote(prims, ctx, elevationFrame);
    }
    return;
  }

  if (mode === "utilities") {
    // 1. Halftoned site context (parcel, paving, sidewalks) so Water, Fire & Sanitary utilities pop in dark black
    for (const z of zones) {
      const outline = zoneOutlineOf(z);
      if (!outline) continue;
      if (isZoneOfCivilClass(z, SITE_LAYOUT_CLASS.parcel)) {
        drawClosedPoly(prims, ctx, outline, { pen: "thin", color: "#94a3b8", dash: [4.5, 1.5, 1.0, 1.5] });
      } else if (isZoneOfCivilClass(z, SITE_LAYOUT_CLASS.parkingBay) || isZoneOfCivilClass(z, SITE_LAYOUT_CLASS.pavementArea)) {
        drawClosedPoly(prims, ctx, outline, { pen: "thin", color: "#cbd5e1", fill: "#f8fafc", grey: 0.97 });
      } else if (isZoneOfCivilClass(z, SITE_LAYOUT_CLASS.sidewalk)) {
        drawClosedPoly(prims, ctx, outline, { pen: "thin", color: "#cbd5e1" });
      }
    }

    // 2. Clean building footprint mask hiding interior MEP room clutter (leaves 5' exterior POCs crisp)
    if (maskBuilding) {
      drawBuildingFootprintMask(prims, ctx, "COMMERCIAL BUILDING — 5' UTILITY POCs");
    }

    // 3. Site utility key. The pipes print black (storm halftone) with their line codes, so the samples do too.
    if (hints.showLegend !== false) {
      drawCompactLegend(prims, ctx, "SITE UTILITY LEGEND", [
        { code: "W", label: "Domestic Water Main (DI, Cl. 52)" },
        { code: "FP", label: "Fire Protection Main (6\" DI, NFPA 24)" },
        { code: "SS", label: "Sanitary Sewer (PVC SDR-35)" },
        { code: "SD", label: "Storm Drainage (RCP, Halftone Ref.)", tone: "halftone" },
        { code: "WMV", label: "Water Meter Vault / 5' Bldg POC" },
        { code: "FH", label: "Fire Hydrant / PIV / FDC Assembly" },
        { code: "SAN", label: "Sanitary Manhole (48\" Precast) / CO" },
      ]);
    }
    return;
  }

  if (mode === "photometrics") {
    // Subtle halftoned civil background so exterior luminaires, footcandle grid & isolux contours read crisply
    for (const z of zones) {
      const outline = zoneOutlineOf(z);
      if (!outline) continue;
      if (isZoneOfCivilClass(z, SITE_LAYOUT_CLASS.parcel)) {
        drawClosedPoly(prims, ctx, outline, { pen: "thin", color: "#94a3b8", dash: [4.5, 1.5, 1.0, 1.5] });
      } else if (isZoneOfCivilClass(z, SITE_LAYOUT_CLASS.parkingBay) || isZoneOfCivilClass(z, SITE_LAYOUT_CLASS.pavementArea)) {
        drawClosedPoly(prims, ctx, outline, { pen: "thin", color: "#cbd5e1", fill: "#f8fafc", grey: 0.98 });
      } else if (isZoneOfCivilClass(z, SITE_LAYOUT_CLASS.sidewalk)) {
        drawClosedPoly(prims, ctx, outline, { pen: "thin", color: "#cbd5e1" });
      }
    }

    if (maskBuilding) {
      drawBuildingFootprintMask(prims, ctx, "COMMERCIAL BUILDING (3D SHADOW OCCLUDER)");
    }
  }
}

export const CIVIL_SITE_GRAPHICS_ROW: ViewGraphicsRow = {
  id: "civil.site_graphics",
  label: "Civil site, E&SC & landscape graphics",
  hintsKey: "civilSite",
  layer: "over_parts",
  order: 42,
  draw: drawCivilSiteOverlay,
  spotElevationOffsetMm(elements, hints) {
    const mode = (hints as CivilSiteViewProps | undefined)?.mode;
    return mode === "grading" || mode === "site_plan" ? civilViewElevationFrame(elements, hints).offsetMm : undefined;
  },
  hintsSchema: civilSiteViewPropsSchema,
  hintsRefusal: civilSiteViewRefusal,
};
