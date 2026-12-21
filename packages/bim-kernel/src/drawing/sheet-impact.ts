import { unitSystemOf, type UnitSystem } from "../display-units";
// SPDX-License-Identifier: Apache-2.0
/**
 * Sheet impact & sheet-scene diff bedrock.
 *
 * Given two model snapshots (`beforeModel` and `afterModel`) and an optional
 * `ModelDiffSummary`, determines every drawing sheet affected by the changes
 * and computes exact paper-space highlight rectangles (mm) for every changed
 * record, viewport element, schedule row, diagram, legend/keynote block, plan
 * note, detail item, connection, setting, and governance/spec reference.
 *
 * Built on kernel rendering primitives so it stays dynamically aligned as new
 * element kinds, schedules, diagrams, and sheet widgets are added:
 *  1. Direct sheet & sheet-owned items (notes, specs, markups, details, tags, legends, keynotes).
 *  2. Unified `drawScheduleView` diff across ALL schedule types (v1, v2 list/form, index).
 *  3. Computed / diagram viewport diff (`buildViewScene`) for one-line, risers, air schematics, controls.
 *  4. Spatial & view-owned items (notes, details, dimensions, callouts) in every graphical view type.
 *  5. Generic recursive indirect link propagation (`part_type` -> instances, specs/RFIs/determinations -> targets, connections -> endpoints).
 *  6. Universal `diffSheetScenes` primitive-diff safety net for settings, connections, or any unmapped/future kind.
 *
 * Shared across the editor's Visual Branch Diff, Agent Proposal Review Queue,
 * and `@permitzip/bim-script` (`documents.impactedSheets`).
 */
import { detailItemBounds } from "../annotation/detailing";
import { markupBounds } from "../annotation/markups";
import { pieceCharX, type GlyphPiece, type LaidOutLine, type UnderlineBar } from "../annotation/text-layout";
import { textBlockFor, type TextBlock } from "../annotation/text-note";
import { documentIndex } from "../commands/views";
import { disciplineCovers } from "../disciplines/registry";
import type { DrawingItem } from "../documents";
import { levelOf } from "../fields/providers/level-room";
import { compareModels, type ElementDiffStatus, type ModelDiffSummary } from "../graph/model-diff";
import { viewLevelNames } from "../levels";
import { drawScheduleView } from "../schedules/view";
import { elementsOfKind } from "../store";
import { DEFAULT_PARTITION, type BimElement, type ModelState, type Sheet, type Vec2, type ViewElement } from "../types";
import { viewMapping } from "../view-mapping/mapping";
import { elementsAabb } from "../view3d";
import { renderKeynotesBlockPrimitives } from "./keynote-block";
import { renderLegendBlockPrimitives } from "./legend-block";
import type { Primitive } from "./sheet";
import { buildSheetSceneFor, buildViewScene, frameForViewport, modelToPaper, sheetViewports, visiblePlanParts, type ViewFrame } from "./views";

export interface SheetPaperRect {
  readonly min: Vec2;
  readonly max: Vec2;
}

export interface SheetImpactHighlight {
  readonly elementId: string;
  readonly status: ElementDiffStatus;
  readonly label: string;
  readonly min: Vec2;
  readonly max: Vec2;
  readonly viewportId?: string;
}

export interface ImpactedSheet {
  readonly sheetId: string;
  readonly number: string;
  readonly name: string;
  readonly discipline: string;
  readonly changedElementIds: readonly string[];
  readonly reasons: readonly string[];
  readonly highlights: readonly SheetImpactHighlight[];
}

export interface SheetSceneDiffResult {
  readonly changed: boolean;
  readonly changedPrimitiveCount: number;
  readonly box: SheetPaperRect | null;
}

export interface SheetDiffScenes {
  readonly changed: boolean;
  readonly changedPrimitiveCount: number;
  readonly box: SheetPaperRect | null;
  /** Unchanged sheet context in neutral halftone + vivid crimson (Before) + vivid emerald (After). */
  readonly overlayScene: ReturnType<typeof buildSheetSceneFor> | null;
  /** Unchanged sheet context in neutral halftone + vivid crimson (Before/Removed) only. */
  readonly beforeHighlightScene: ReturnType<typeof buildSheetSceneFor> | null;
  /** Unchanged sheet context in neutral halftone + vivid emerald (After/Added) only. */
  readonly afterHighlightScene: ReturnType<typeof buildSheetSceneFor> | null;
  /** Full-ink original Base sheet (for Swipe / Side-by-side). */
  readonly rawBeforeScene: ReturnType<typeof buildSheetSceneFor> | null;
  /** Full-ink original Target sheet (for Swipe / Side-by-side). */
  readonly rawAfterScene: ReturnType<typeof buildSheetSceneFor> | null;
}

const HALFTONE_INK = "#9ca3af";
const HALFTONE_FILL = "#e5e7eb";
const DIFF_BEFORE_COLOR = "#dc2626";
const DIFF_AFTER_COLOR = "#15803d";

function asHalftonePrimitive(p: Primitive): Primitive {
  switch (p.kind) {
    case "line":
      return { ...p, tone: "screened", color: HALFTONE_INK };
    case "rect":
      return { ...p, color: HALFTONE_INK };
    case "circle":
      return { ...p, tone: "screened", color: HALFTONE_INK };
    case "fill":
      // Preserve opaque white text masks / paper backgrounds; soften shaded fills to light halftone
      return p.grey >= 0.95 ? p : { ...p, tone: "screened", color: HALFTONE_FILL };
    case "stroke":
      return { ...p, color: HALFTONE_INK, opacity: Math.min(p.opacity ?? 1, 0.38) };
    case "text":
      return { ...p, tone: "screened", color: HALFTONE_INK };
    default:
      return p;
  }
}

function asDiffAccentPrimitive(p: Primitive, color: string): Primitive {
  switch (p.kind) {
    case "line":
      return { ...p, tone: "ink", color, widthMm: Math.max(p.widthMm ?? 0, 0.42) };
    case "rect":
      return { ...p, color, widthMm: Math.max(p.widthMm ?? 0, 0.42) };
    case "circle":
      return { ...p, tone: "ink", color, widthMm: Math.max(p.widthMm ?? 0, 0.42) };
    case "fill":
      return p.grey >= 0.95 ? p : { ...p, tone: "ink", color };
    case "stroke":
      return { ...p, color, preserveColor: true };
    case "text":
      return { ...p, tone: "ink", color, bold: true };
    default:
      return p;
  }
}

type TextPrimitive = Extract<Primitive, { readonly kind: "text" }>;

/** Builds a paper-space crimson strikethrough line across any `kind: "text"` primitive (respecting anchor, vAlign, and rotation). */
function textStrikeLine(p: TextPrimitive, color: string): Primitive {
  const estW = Math.max(p.size * 0.6, p.text.length * p.size * 0.56);
  const x0Local = p.anchor === "middle" ? -estW / 2 : p.anchor === "end" ? -estW : 0;
  const x1Local = x0Local + estW;
  const yLocal = p.vAlign === "middle" ? 0 : -p.size * 0.34;
  const rad = ((p.rotate ?? 0) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const toPaper = (lx: number, ly: number): Vec2 => ({
    x: p.at.x + lx * cos - ly * sin,
    y: p.at.y + lx * sin + ly * cos,
  });
  return {
    kind: "line",
    a: toPaper(x0Local, yLocal),
    b: toPaper(x1Local, yLocal),
    pen: "thin",
    tone: "ink",
    color,
    widthMm: Math.max(0.18, p.size * 0.08),
  };
}

/** Shifts a `kind: "text"` primitive perpendicular to its baseline (positive = visual down on paper). */
function shiftTextPerpendicular(p: TextPrimitive, dyPaper: number): Vec2 {
  const rad = ((p.rotate ?? 0) * Math.PI) / 180;
  return {
    x: p.at.x - dyPaper * Math.sin(rad),
    y: p.at.y + dyPaper * Math.cos(rad),
  };
}

/**
 * Turns removed/added primitives into Before, After, and Overlay ("Both") diff layers.
 * Pairs modified `kind: "text"` primitives at the same anchor (schedule cells, tags,
 * labels, dimensions, keynotes, title blocks) so Overlay stacks crimson strikethrough
 * cleanly above emerald text instead of colliding both strings on top of each other.
 */
function buildDiffPrimitiveLayers(
  removed: readonly Primitive[],
  added: readonly Primitive[],
): {
  readonly beforePrims: readonly Primitive[];
  readonly afterPrims: readonly Primitive[];
  readonly overlayPrims: readonly Primitive[];
} {
  const beforePrims: Primitive[] = [];
  const afterPrims: Primitive[] = [];
  const overlayPrims: Primitive[] = [];

  const removedTexts: Array<{ idx: number; prim: TextPrimitive }> = [];
  const addedTexts: Array<{ idx: number; prim: TextPrimitive }> = [];

  for (let i = 0; i < removed.length; i++) {
    const p = removed[i]!;
    if (p.kind === "text") removedTexts.push({ idx: i, prim: p });
    else {
      const red = asDiffAccentPrimitive(p, DIFF_BEFORE_COLOR);
      beforePrims.push(red);
      overlayPrims.push(red);
    }
  }
  for (let i = 0; i < added.length; i++) {
    const p = added[i]!;
    if (p.kind === "text") addedTexts.push({ idx: i, prim: p });
    else {
      const green = asDiffAccentPrimitive(p, DIFF_AFTER_COLOR);
      afterPrims.push(green);
      overlayPrims.push(green);
    }
  }

  const matchedAdded = new Set<number>();
  for (const r of removedTexts) {
    const b = r.prim;
    const tol = Math.max(2.5, b.size * 1.2);
    let bestIdx = -1;
    let bestDist = Infinity;
    for (let j = 0; j < addedTexts.length; j++) {
      if (matchedAdded.has(j)) continue;
      const a = addedTexts[j]!.prim;
      if (a.text === b.text) continue;
      if (Math.abs((a.rotate ?? 0) - (b.rotate ?? 0)) > 1) continue;
      const d = Math.hypot(a.at.x - b.at.x, a.at.y - b.at.y);
      if (d <= tol && d < bestDist) {
        bestDist = d;
        bestIdx = j;
      }
    }

    const redB: TextPrimitive = { ...b, tone: "ink", color: DIFF_BEFORE_COLOR, bold: true };
    beforePrims.push(redB, textStrikeLine(redB, DIFF_BEFORE_COLOR));

    if (bestIdx >= 0) {
      matchedAdded.add(bestIdx);
      const a = addedTexts[bestIdx]!.prim;
      const greenA: TextPrimitive = { ...a, tone: "ink", color: DIFF_AFTER_COLOR, bold: true };
      afterPrims.push(greenA);

      // Overlay ("Both"): stack smaller crimson strikethrough cleanly above emerald value so nothing collides even in tight schedule cells.
      const baseSize = Math.min(b.size, a.size);
      const oldSize = Math.max(1.2, baseSize * 0.7);
      const newSize = Math.max(1.3, baseSize * 0.8);
      const sep = baseSize * 0.46;
      const stackedOld: TextPrimitive = {
        ...b,
        at: shiftTextPerpendicular(b, -sep),
        size: oldSize,
        tone: "ink",
        color: DIFF_BEFORE_COLOR,
        bold: false,
      };
      const stackedNew: TextPrimitive = {
        ...a,
        at: shiftTextPerpendicular(a, sep),
        size: newSize,
        tone: "ink",
        color: DIFF_AFTER_COLOR,
        bold: true,
      };
      overlayPrims.push(stackedOld, textStrikeLine(stackedOld, DIFF_BEFORE_COLOR), stackedNew);
    } else {
      overlayPrims.push(redB, textStrikeLine(redB, DIFF_BEFORE_COLOR));
    }
  }

  for (let j = 0; j < addedTexts.length; j++) {
    if (matchedAdded.has(j)) continue;
    const a = addedTexts[j]!.prim;
    const greenA: TextPrimitive = { ...a, tone: "ink", color: DIFF_AFTER_COLOR, bold: true };
    afterPrims.push(greenA);
    overlayPrims.push(greenA);
  }

  return { beforePrims, afterPrims, overlayPrims };
}

function partitionPrimitives(
  before: readonly Primitive[],
  after: readonly Primitive[],
): {
  readonly unchanged: readonly Primitive[];
  readonly removed: readonly Primitive[];
  readonly added: readonly Primitive[];
  readonly box: SheetPaperRect | null;
} {
  const remainingAfter = new Map<string, number>();
  for (const p of after) {
    const k = primitiveKey(p);
    remainingAfter.set(k, (remainingAfter.get(k) ?? 0) + 1);
  }
  const unchanged: Primitive[] = [];
  const removed: Primitive[] = [];
  const diffBoxes: SheetPaperRect[] = [];

  for (const p of before) {
    const k = primitiveKey(p);
    const n = remainingAfter.get(k) ?? 0;
    if (n > 0) {
      remainingAfter.set(k, n - 1);
      unchanged.push(p);
    } else {
      removed.push(p);
      const b = primitiveBounds(p);
      if (b) diffBoxes.push(b);
    }
  }

  // Remaining unmatched items in `after` are genuinely added/changed primitives
  const remainingBefore = new Map<string, number>();
  for (const p of before) {
    const k = primitiveKey(p);
    remainingBefore.set(k, (remainingBefore.get(k) ?? 0) + 1);
  }
  const added: Primitive[] = [];
  for (const p of after) {
    const k = primitiveKey(p);
    const n = remainingBefore.get(k) ?? 0;
    if (n > 0) {
      remainingBefore.set(k, n - 1);
    } else {
      added.push(p);
      const b = primitiveBounds(p);
      if (b) diffBoxes.push(b);
    }
  }

  const merged = unionBoxes(diffBoxes);
  return {
    unchanged,
    removed,
    added,
    box: merged
      ? { min: { x: merged.min.x - 2, y: merged.min.y - 2 }, max: { x: merged.max.x + 2, y: merged.max.y + 2 } }
      : null,
  };
}

interface WordToken {
  readonly text: string;
  readonly piece: GlyphPiece;
  readonly x: number;
  readonly width: number;
}

function tokenizeLineToWords(line: LaidOutLine): readonly WordToken[] {
  const tokens: WordToken[] = [];
  for (const piece of line.pieces) {
    const xs = pieceCharX(piece);
    const totalEnd = piece.x + piece.width;
    const re = /\S+|\s+/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(piece.text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      const x0 = xs[start] ?? piece.x;
      const x1 = end < xs.length ? xs[end]! : totalEnd;
      tokens.push({ text: m[0], piece, x: x0, width: Math.max(0, x1 - x0) });
    }
  }
  return tokens;
}

/** LCS matching indices for token or line arrays (small N <= ~200, exact & deterministic). */
function lcsMatchedIndices(a: readonly string[], b: readonly string[]): { readonly inA: ReadonlySet<number>; readonly inB: ReadonlySet<number> } {
  const m = a.length;
  const n = b.length;
  if (m === 0 || n === 0 || m * n > 20_000) {
    const bSet = new Set(b);
    const aSet = new Set(a);
    return {
      inA: new Set(a.map((v, i) => (bSet.has(v) ? i : -1)).filter((i) => i >= 0)),
      inB: new Set(b.map((v, i) => (aSet.has(v) ? i : -1)).filter((i) => i >= 0)),
    };
  }
  const dp: Int32Array[] = Array.from({ length: m + 1 }, () => new Int32Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i]![j] = a[i] === b[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    }
  }
  const inA = new Set<number>();
  const inB = new Set<number>();
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      inA.add(i);
      inB.add(j);
      i++;
      j++;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      i++;
    } else {
      j++;
    }
  }
  return { inA, inB };
}

function colorLineTokens(
  line: LaidOutLine,
  tokens: readonly WordToken[],
  matched: ReadonlySet<number>,
  diffColor: string,
  strikeRemoved: boolean,
): { readonly line: LaidOutLine; readonly changedTokens: number } {
  const pieces: GlyphPiece[] = [];
  const strikes: UnderlineBar[] = [];
  let changedTokens = 0;

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!;
    const isWhitespace = /^\s+$/.test(tok.text);
    const isUnchanged = matched.has(i) || isWhitespace;
    const color = isUnchanged ? HALFTONE_INK : diffColor;
    if (!isUnchanged) {
      changedTokens++;
      if (strikeRemoved && tok.width > 0) {
        strikes.push({
          x0: tok.x,
          x1: tok.x + tok.width,
          y: line.baseline - tok.piece.em * 0.3,
          thickness: Math.max(0.18, tok.piece.em * 0.06),
          color: diffColor,
        });
      }
    }
    const prev = pieces[pieces.length - 1];
    if (prev && prev.color === color && prev.face === tok.piece.face && prev.em === tok.piece.em && Math.abs(prev.x + prev.width - tok.x) < 0.05) {
      pieces[pieces.length - 1] = { ...prev, text: prev.text + tok.text, width: prev.width + tok.width };
    } else {
      pieces.push({
        text: tok.text,
        x: tok.x,
        width: tok.width,
        baseline: tok.piece.baseline,
        face: tok.piece.face,
        em: tok.piece.em,
        color,
        ...(tok.piece.marker ? { marker: true as const } : {}),
      });
    }
  }

  const hasChange = changedTokens > 0;
  return {
    changedTokens,
    line: {
      ...line,
      pieces,
      underlines: [
        ...line.underlines.map((u) => ({ ...u, color: hasChange ? diffColor : HALFTONE_INK })),
        ...strikes,
      ],
    },
  };
}

/**
 * Builds an inline redline line for Overlay ("Both") mode:
 * unchanged words in halftone gray, removed words in crimson with strikethrough,
 * and added words in emerald — flowed left-to-right using exact glyph metrics so
 * nothing overlaps.
 */
function buildInlineRedlineLine(
  bLine: LaidOutLine,
  aLine: LaidOutLine,
  bToks: readonly WordToken[],
  aToks: readonly WordToken[],
): LaidOutLine {
  // Compute ordered LCS anchor pairs (bi, ai)
  const n = bToks.length;
  const m = aToks.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    const row = dp[i]!;
    const nextRow = dp[i + 1]!;
    for (let j = m - 1; j >= 0; j--) {
      row[j] = bToks[i]!.text === aToks[j]!.text ? 1 + nextRow[j + 1]! : Math.max(nextRow[j]!, row[j + 1]!);
    }
  }
  const anchors: Array<readonly [number, number]> = [];
  let bi = 0;
  let ai = 0;
  while (bi < n && ai < m) {
    if (bToks[bi]!.text === aToks[ai]!.text) {
      anchors.push([bi, ai]);
      bi++;
      ai++;
    } else if (dp[bi + 1]![ai]! >= dp[bi]![ai + 1]!) {
      bi++;
    } else {
      ai++;
    }
  }
  anchors.push([n, m]);

  const pieces: GlyphPiece[] = [];
  const strikes: UnderlineBar[] = [];
  let cursorX = aLine.pieces[0]?.x ?? bLine.pieces[0]?.x ?? 0;

  const pushTok = (tok: WordToken, color: string, strike: boolean) => {
    const isWhitespace = /^\s+$/.test(tok.text);
    const effColor = isWhitespace ? HALFTONE_INK : color;
    if (strike && !isWhitespace && tok.width > 0) {
      strikes.push({
        x0: cursorX,
        x1: cursorX + tok.width,
        y: aLine.baseline - tok.piece.em * 0.3,
        thickness: Math.max(0.18, tok.piece.em * 0.06),
        color: DIFF_BEFORE_COLOR,
      });
    }
    const prev = pieces[pieces.length - 1];
    if (prev && prev.color === effColor && prev.face === tok.piece.face && prev.em === tok.piece.em && Math.abs(prev.x + prev.width - cursorX) < 0.05) {
      pieces[pieces.length - 1] = { ...prev, text: prev.text + tok.text, width: prev.width + tok.width };
    } else {
      pieces.push({
        text: tok.text,
        x: cursorX,
        width: tok.width,
        baseline: aLine.baseline,
        face: tok.piece.face,
        em: tok.piece.em,
        color: effColor,
        ...(tok.piece.marker ? { marker: true as const } : {}),
      });
    }
    cursorX += tok.width;
  };

  let curB = 0;
  let curA = 0;
  for (const [endB, endA] of anchors) {
    const delToks = bToks.slice(curB, endB);
    const addToks = aToks.slice(curA, endA);
    const hasRealDel = delToks.some((t) => !/^\s+$/.test(t.text));
    const hasRealAdd = addToks.some((t) => !/^\s+$/.test(t.text));

    for (const dt of delToks) pushTok(dt, DIFF_BEFORE_COLOR, true);
    if (hasRealDel && hasRealAdd) {
      const sample = addToks.find((t) => !/^\s+$/.test(t.text)) ?? delToks[0]!;
      cursorX += Math.max(0.6, sample.piece.em * 0.28);
    }
    for (const at of addToks) pushTok(at, DIFF_AFTER_COLOR, false);

    if (endB < n && endA < m) {
      pushTok(aToks[endA]!, HALFTONE_INK, false);
      curB = endB + 1;
      curA = endA + 1;
    } else {
      curB = endB;
      curA = endA;
    }
  }

  return {
    ...aLine,
    pieces,
    underlines: [...aLine.underlines.map((u) => ({ ...u, color: HALFTONE_INK })), ...strikes],
  };
}

function colorWholeLine(line: LaidOutLine, color: string): LaidOutLine {
  return {
    ...line,
    pieces: line.pieces.map((p) => ({ ...p, color })),
    underlines: line.underlines.map((u) => ({ ...u, color })),
  };
}

function diffTextBlocks(
  beforeBlocks: readonly TextBlock[],
  afterBlocks: readonly TextBlock[],
): {
  readonly changedCount: number;
  readonly overlayBlocks: readonly TextBlock[];
  readonly beforeBlocksColored: readonly TextBlock[];
  readonly afterBlocksColored: readonly TextBlock[];
  readonly box: SheetPaperRect | null;
} {
  const beforeMap = new Map(beforeBlocks.map((b) => [b.itemId, b]));
  const afterMap = new Map(afterBlocks.map((b) => [b.itemId, b]));

  let changedCount = 0;
  const boxes: SheetPaperRect[] = [];
  const beforeColored: TextBlock[] = [];
  const afterColored: TextBlock[] = [];
  const overlayBlocks: TextBlock[] = [];

  const lineText = (l: LaidOutLine): string => l.pieces.map((p) => p.text).join("");

  // Blocks removed completely
  for (const b of beforeBlocks) {
    if (afterMap.has(b.itemId)) continue;
    changedCount += Math.max(1, b.layout.lines.length);
    const redBlock: TextBlock = {
      ...b,
      layout: { ...b.layout, lines: b.layout.lines.map((l) => colorWholeLine(l, DIFF_BEFORE_COLOR)) },
    };
    beforeColored.push(redBlock);
    overlayBlocks.push(redBlock);
    boxes.push({
      min: b.origin,
      max: { x: b.origin.x + Math.max(12, b.layout.width), y: b.origin.y + Math.max(6, b.layout.height) },
    });
  }

  // Blocks added completely or modified in place (word-level diffing!)
  for (const a of afterBlocks) {
    const b = beforeMap.get(a.itemId);
    if (!b) {
      changedCount += Math.max(1, a.layout.lines.length);
      const greenBlock: TextBlock = {
        ...a,
        layout: { ...a.layout, lines: a.layout.lines.map((l) => colorWholeLine(l, DIFF_AFTER_COLOR)) },
      };
      afterColored.push(greenBlock);
      overlayBlocks.push(greenBlock);
      boxes.push({
        min: a.origin,
        max: { x: a.origin.x + Math.max(12, a.layout.width), y: a.origin.y + Math.max(6, a.layout.height) },
      });
      continue;
    }

    const bTexts = b.layout.lines.map(lineText);
    const aTexts = a.layout.lines.map(lineText);
    const lineMatch = lcsMatchedIndices(bTexts, aTexts);

    // Pair unmatched lines that share a paragraph/position for word-level in-sentence diffing!
    const unmatchedB = b.layout.lines.map((_, i) => i).filter((i) => !lineMatch.inA.has(i));
    const unmatchedA = a.layout.lines.map((_, i) => i).filter((i) => !lineMatch.inB.has(i));
    const pairedBToA = new Map<number, number>();
    const pairedAToB = new Map<number, number>();
    const usedA = new Set<number>();
    for (const bi of unmatchedB) {
      const bLine = b.layout.lines[bi]!;
      const cand = unmatchedA.find((ai) => !usedA.has(ai) && a.layout.lines[ai]!.paragraph === bLine.paragraph);
      if (cand !== undefined) {
        pairedBToA.set(bi, cand);
        pairedAToB.set(cand, bi);
        usedA.add(cand);
      }
    }

    let blockChanged = false;
    const bOutLines: LaidOutLine[] = [];
    const aOutLines: LaidOutLine[] = [];
    const overlayOutLines: LaidOutLine[] = [];
    const deletedOnlyLines: LaidOutLine[] = [];

    for (let bi = 0; bi < b.layout.lines.length; bi++) {
      const bLine = b.layout.lines[bi]!;
      if (lineMatch.inA.has(bi)) {
        bOutLines.push(colorWholeLine(bLine, HALFTONE_INK));
      } else {
        blockChanged = true;
        const pairedAi = pairedBToA.get(bi);
        if (pairedAi !== undefined) {
          const bToks = tokenizeLineToWords(bLine);
          const aToks = tokenizeLineToWords(a.layout.lines[pairedAi]!);
          const tokMatch = lcsMatchedIndices(bToks.map((t) => t.text), aToks.map((t) => t.text));
          const res = colorLineTokens(bLine, bToks, tokMatch.inA, DIFF_BEFORE_COLOR, true);
          changedCount += Math.max(1, res.changedTokens);
          bOutLines.push(res.line);
        } else {
          changedCount++;
          const redLine = colorWholeLine(bLine, DIFF_BEFORE_COLOR);
          bOutLines.push(redLine);
          deletedOnlyLines.push(redLine);
        }
      }
    }

    for (let ai = 0; ai < a.layout.lines.length; ai++) {
      const aLine = a.layout.lines[ai]!;
      if (lineMatch.inB.has(ai)) {
        const half = colorWholeLine(aLine, HALFTONE_INK);
        aOutLines.push(half);
        overlayOutLines.push(half);
      } else {
        blockChanged = true;
        const pairedBi = pairedAToB.get(ai);
        if (pairedBi !== undefined) {
          const bLine = b.layout.lines[pairedBi]!;
          const bToks = tokenizeLineToWords(bLine);
          const aToks = tokenizeLineToWords(aLine);
          const tokMatch = lcsMatchedIndices(bToks.map((t) => t.text), aToks.map((t) => t.text));
          const res = colorLineTokens(aLine, aToks, tokMatch.inB, DIFF_AFTER_COLOR, false);
          changedCount += Math.max(1, res.changedTokens);
          aOutLines.push(res.line);
          overlayOutLines.push(buildInlineRedlineLine(bLine, aLine, bToks, aToks));
        } else {
          changedCount++;
          const greenLine = colorWholeLine(aLine, DIFF_AFTER_COLOR);
          aOutLines.push(greenLine);
          overlayOutLines.push(greenLine);
        }
      }
    }

    beforeColored.push({ ...b, layout: { ...b.layout, lines: bOutLines } });
    afterColored.push({ ...a, layout: { ...a.layout, lines: aOutLines } });
    overlayBlocks.push({ ...a, layout: { ...a.layout, lines: overlayOutLines } });
    if (deletedOnlyLines.length > 0) {
      overlayBlocks.push({ ...b, mask: false, layout: { ...b.layout, lines: deletedOnlyLines } });
    }
    if (blockChanged) {
      boxes.push({
        min: a.origin,
        max: {
          x: Math.max(a.origin.x + Math.max(12, a.layout.width), b.origin.x + Math.max(12, b.layout.width)),
          y: Math.max(a.origin.y + Math.max(6, a.layout.height), b.origin.y + Math.max(6, b.layout.height)),
        },
      });
    }
  }

  return {
    changedCount,
    overlayBlocks,
    beforeBlocksColored: beforeColored,
    afterBlocksColored: afterColored,
    box: unionBoxes(boxes),
  };
}

/**
 * Reusable kernel primitive: builds halftone-context + vivid crimson/emerald
 * diff `SheetScene` layers for a single sheet between `beforeModel` and
 * `afterModel`, so unchanged drawing/title-block/schedule/note context
 * stays legible in light halftone while every changed line, symbol, schedule
 * cell, note paragraph, or detail pops unmistakably.
 */
export function buildSheetDiffScenes(beforeModel: ModelState, afterModel: ModelState, sheetId: string): SheetDiffScenes {
  const hasBefore = isLive(beforeModel.elements[sheetId]) && beforeModel.elements[sheetId]?.kind === "sheet";
  const hasAfter = isLive(afterModel.elements[sheetId]) && afterModel.elements[sheetId]?.kind === "sheet";
  const rawBeforeScene = hasBefore
    ? buildSheetSceneFor(beforeModel, sheetId, { projectName: "", includeMarkups: true, includeResolvedMarkups: false })
    : null;
  const rawAfterScene = hasAfter
    ? buildSheetSceneFor(afterModel, sheetId, { projectName: "", includeMarkups: true, includeResolvedMarkups: false })
    : null;

  const baseMeta = rawAfterScene ?? rawBeforeScene;
  if (!baseMeta) {
    return {
      changed: false,
      changedPrimitiveCount: 0,
      box: null,
      overlayScene: null,
      beforeHighlightScene: null,
      afterHighlightScene: null,
      rawBeforeScene: null,
      rawAfterScene: null,
    };
  }

  const { unchanged, removed, added, box: primBox } = partitionPrimitives(
    rawBeforeScene?.primitives ?? [],
    rawAfterScene?.primitives ?? [],
  );
  const tbDiff = diffTextBlocks(rawBeforeScene?.textBlocks ?? [], rawAfterScene?.textBlocks ?? []);

  const halftone = unchanged.map(asHalftonePrimitive);
  const { beforePrims, afterPrims, overlayPrims } = buildDiffPrimitiveLayers(removed, added);
  const mergedBox = unionBoxes([primBox, tbDiff.box].filter((b): b is SheetPaperRect => b !== null));
  const totalChanged = removed.length + added.length + tbDiff.changedCount;

  return {
    changed: totalChanged > 0,
    changedPrimitiveCount: totalChanged,
    box: mergedBox,
    overlayScene: { ...baseMeta, primitives: [...halftone, ...overlayPrims], textBlocks: tbDiff.overlayBlocks },
    beforeHighlightScene: rawBeforeScene
      ? { ...rawBeforeScene, primitives: [...halftone, ...beforePrims], textBlocks: tbDiff.beforeBlocksColored }
      : null,
    afterHighlightScene: rawAfterScene
      ? { ...rawAfterScene, primitives: [...halftone, ...afterPrims], textBlocks: tbDiff.afterBlocksColored }
      : null,
    rawBeforeScene,
    rawAfterScene,
  };
}

function isLive(el: BimElement | null | undefined): el is BimElement {
  return el !== undefined && el !== null && !("deleted" in el && (el as { deleted?: boolean }).deleted === true);
}

function corners3d(box: { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } }) {
  const out: Array<{ x: number; y: number; z: number }> = [];
  for (const x of [box.min.x, box.max.x]) {
    for (const y of [box.min.y, box.max.y]) {
      for (const z of [box.min.z, box.max.z]) out.push({ x, y, z });
    }
  }
  return out;
}

function unionBoxes(boxes: readonly SheetPaperRect[]): SheetPaperRect | null {
  if (boxes.length === 0) return null;
  return {
    min: { x: Math.min(...boxes.map((b) => b.min.x)), y: Math.min(...boxes.map((b) => b.min.y)) },
    max: { x: Math.max(...boxes.map((b) => b.max.x)), y: Math.max(...boxes.map((b) => b.max.y)) },
  };
}

function drawnItemBox(item: DrawingItem, toPaper: (p: Vec2) => Vec2, units: UnitSystem): SheetPaperRect | null {
  if (item.shape === "text") {
    const tb = textBlockFor(item, toPaper, units);
    if (tb) {
      return {
        min: tb.origin,
        max: {
          x: tb.origin.x + Math.max(8, tb.layout.width),
          y: tb.origin.y + Math.max(4, tb.layout.height),
        },
      };
    }
  }
  return detailItemBounds(item, toPaper) ?? unionBoxes(item.points.map((p) => toPaper(p)).map((p) => ({ min: p, max: p })));
}

function primitiveBounds(p: Primitive): SheetPaperRect | null {
  switch (p.kind) {
    case "line":
      return {
        min: { x: Math.min(p.a.x, p.b.x), y: Math.min(p.a.y, p.b.y) },
        max: { x: Math.max(p.a.x, p.b.x), y: Math.max(p.a.y, p.b.y) },
      };
    case "rect":
      return { min: p.at, max: { x: p.at.x + p.size.x, y: p.at.y + p.size.y } };
    case "circle":
      return { min: { x: p.at.x - p.r, y: p.at.y - p.r }, max: { x: p.at.x + p.r, y: p.at.y + p.r } };
    case "fill":
    case "stroke":
      return unionBoxes(p.points.map((pt) => ({ min: pt, max: pt })));
    case "text": {
      const approxW = Math.max(p.size, p.text.length * p.size * 0.58);
      const x0 = p.anchor === "middle" ? p.at.x - approxW / 2 : p.anchor === "end" ? p.at.x - approxW : p.at.x;
      return { min: { x: x0, y: p.at.y - p.size }, max: { x: x0 + approxW, y: p.at.y + p.size * 0.35 } };
    }
    default:
      return null;
  }
}

function primitiveKey(p: Primitive): string {
  switch (p.kind) {
    case "line":
      return `L:${p.a.x.toFixed(2)},${p.a.y.toFixed(2)},${p.b.x.toFixed(2)},${p.b.y.toFixed(2)},${p.pen}`;
    case "rect":
      return `R:${p.at.x.toFixed(2)},${p.at.y.toFixed(2)},${p.size.x.toFixed(2)},${p.size.y.toFixed(2)}`;
    case "circle":
      return `C:${p.at.x.toFixed(2)},${p.at.y.toFixed(2)},${p.r.toFixed(2)}`;
    case "text":
      return `T:${p.at.x.toFixed(2)},${p.at.y.toFixed(2)},${p.size.toFixed(2)},${p.text}`;
    case "fill":
      return `F:${p.points.length}:${p.grey.toFixed(2)}:${p.points[0]?.x.toFixed(1) ?? 0},${p.points[0]?.y.toFixed(1) ?? 0}`;
    case "stroke":
      return `S:${p.points.length}:${p.widthMm.toFixed(2)}:${p.points[0]?.x.toFixed(1) ?? 0},${p.points[0]?.y.toFixed(1) ?? 0}`;
    default:
      return JSON.stringify(p);
  }
}

function diffPrimitiveLists(
  before: readonly Primitive[],
  after: readonly Primitive[],
): { readonly changed: boolean; readonly box: SheetPaperRect | null; readonly changedCount: number } {
  const beforeCounts = new Map<string, number>();
  for (const p of before) {
    const k = primitiveKey(p);
    beforeCounts.set(k, (beforeCounts.get(k) ?? 0) + 1);
  }
  const afterCounts = new Map<string, number>();
  for (const p of after) {
    const k = primitiveKey(p);
    afterCounts.set(k, (afterCounts.get(k) ?? 0) + 1);
  }

  let changedCount = 0;
  const diffBoxes: SheetPaperRect[] = [];
  for (const p of after) {
    const k = primitiveKey(p);
    if ((afterCounts.get(k) ?? 0) !== (beforeCounts.get(k) ?? 0)) {
      changedCount++;
      const b = primitiveBounds(p);
      if (b) diffBoxes.push(b);
    }
  }
  for (const p of before) {
    const k = primitiveKey(p);
    if ((beforeCounts.get(k) ?? 0) !== (afterCounts.get(k) ?? 0)) {
      changedCount++;
      const b = primitiveBounds(p);
      if (b) diffBoxes.push(b);
    }
  }
  if (changedCount === 0) return { changed: false, box: null, changedCount: 0 };
  const merged = unionBoxes(diffBoxes);
  return {
    changed: true,
    changedCount,
    box: merged
      ? { min: { x: merged.min.x - 2, y: merged.min.y - 2 }, max: { x: merged.max.x + 2, y: merged.max.y + 2 } }
      : null,
  };
}

/**
 * Reusable kernel primitive: compares the rendered `SheetScene` primitives of a
 * single sheet between `beforeModel` and `afterModel`, returning whether any
 * drawn line, fill, text, schedule cell, diagram node, or title-block field
 * changed along with the tight paper-space bounding box (mm) of the change.
 */
export function diffSheetScenes(beforeModel: ModelState, afterModel: ModelState, sheetId: string): SheetSceneDiffResult {
  const res = buildSheetDiffScenes(beforeModel, afterModel, sheetId);
  return { changed: res.changed, changedPrimitiveCount: res.changedPrimitiveCount, box: res.box };
}

function elementDiscipline(el: BimElement): string | null {
  const part = (el as { partition?: { discipline?: string } }).partition ?? DEFAULT_PARTITION;
  if (typeof part.discipline === "string" && part.discipline.trim()) return part.discipline.trim();
  const rec = el as unknown as Record<string, unknown>;
  if (typeof rec.discipline === "string" && rec.discipline.trim()) return rec.discipline.trim();
  return null;
}

function elementLevelName(model: ModelState, el: BimElement): string | null {
  const lvl = levelOf(model.elements, el);
  return lvl?.name ?? null;
}

const REF_SINGLE_KEYS = new Set(["id", "elementId", "sheetId", "viewId", "hostId", "targetId", "subjectId", "sourceId"]);
const REF_LIST_KEYS = new Set(["elementIds", "sheetIds", "viewIds", "memberIds", "spaceIds", "drawingBasisIds"]);

/**
 * Generically expands changed record ids to any directly referenced target ids
 * across nested payloads (determinations, RFIs, specs, service links, forms,
 * and `part_type` -> placed instances) without maintaining a hardcoded kind list.
 */
function expandLinkedIds(
  beforeModel: ModelState,
  afterModel: ModelState,
  directChangedIds: readonly string[],
): { readonly expandedIds: readonly string[]; readonly linkSourceById: ReadonlyMap<string, string> } {
  const expanded = new Set<string>(directChangedIds);
  const linkSourceById = new Map<string, string>();
  const changedPartTypeIds = new Set<string>();

  const addRef = (target: unknown, sourceId: string) => {
    if (typeof target !== "string" || !target.trim() || expanded.has(target)) return;
    if (beforeModel.elements[target] || afterModel.elements[target]) {
      expanded.add(target);
      linkSourceById.set(target, sourceId);
    }
  };

  const scanObj = (obj: unknown, sourceId: string, depth: number) => {
    if (!obj || typeof obj !== "object" || depth > 3) return;
    if (Array.isArray(obj)) {
      for (const item of obj) scanObj(item, sourceId, depth + 1);
      return;
    }
    const rec = obj as Record<string, unknown>;
    for (const [k, v] of Object.entries(rec)) {
      if (k === "privateNote" || k === "privateNotes" || k === "authoredRev" || k === "ownerId") continue;
      if (REF_SINGLE_KEYS.has(k) || (k.endsWith("Id") && k !== "typeId" && k !== "levelId" && k !== "modelId")) {
        addRef(v, sourceId);
      } else if (REF_LIST_KEYS.has(k) && Array.isArray(v)) {
        for (const item of v) addRef(item, sourceId);
      } else if (v && typeof v === "object") {
        scanObj(v, sourceId, depth + 1);
      }
    }
  };

  for (const id of directChangedIds) {
    for (const el of [beforeModel.elements[id], afterModel.elements[id]]) {
      if (!isLive(el)) continue;
      const rec = el as unknown as Record<string, unknown>;
      if (el.kind === "part_type" && typeof rec.typeId === "string") {
        changedPartTypeIds.add(rec.typeId);
      }
      scanObj(rec, id, 0);
    }
  }

  if (changedPartTypeIds.size > 0) {
    for (const model of [beforeModel, afterModel]) {
      for (const el of elementsOfKind(model.elements, "part")) {
        if (!isLive(el)) continue;
        const typeId = (el as unknown as { typeId?: string }).typeId;
        if (typeId && changedPartTypeIds.has(typeId) && !expanded.has(el.id)) {
          expanded.add(el.id);
          linkSourceById.set(el.id, typeId);
        }
      }
    }
  }

  return { expandedIds: [...expanded], linkSourceById };
}

/** The level set and coordinate mapping are shared by every change in a viewport. */
function projectionContext(model: ModelState, view: ViewElement) {
  const isPlan = view.viewType === "floor_plan" || view.viewType === "ceiling_plan";
  const levels = isPlan ? viewLevelNames(model, view.props?.level) : null;
  const planParts = isPlan ? visiblePlanParts(model, view) : null;
  let mapping: ReturnType<typeof viewMapping> | null = null;
  try {
    mapping = viewMapping(model, view);
  } catch {
    // View-owned annotations can still be projected without a model mapping.
  }
  return { model, view, levels, planParts, mapping };
}

function projectElementOntoViewport(
  context: ReturnType<typeof projectionContext>,
  frame: ViewFrame,
  elementId: string,
): SheetPaperRect | null {
  const { model, view, levels, planParts, mapping } = context;
  const el = model.elements[elementId];
  if (!isLive(el)) return null;

  // 1. View-owned drafting / detail / plan-note / tag / dimension items (works on ALL view types incl. detail & drafting views)
  const index = documentIndex(model);
  const drawn = (index.itemsByOwner.get(view.id) ?? []).find((i) => i.id === elementId);
  if (drawn && !drawn.deleted && drawn.points.length > 0) {
    const box = drawnItemBox(drawn, (p) => modelToPaper(frame, p), unitSystemOf(model));
    if (box) return { min: { x: box.min.x - 2, y: box.min.y - 2 }, max: { x: box.max.x + 2, y: box.max.y + 2 } };
  }

  if (levels && levels.size > 0) {
    const elLvl = elementLevelName(model, el);
    if (elLvl && !levels.has(elLvl)) return null;
  }

  if (el.kind === "part" && planParts) {
    if (!planParts.has(elementId)) return null;
  } else {
    const viewDisc = typeof view.props?.discipline === "string" ? view.props.discipline : undefined;
    const elDisc = elementDiscipline(el);
    if (viewDisc && elDisc && viewDisc !== "coordination" && viewDisc !== "general" && !disciplineCovers(viewDisc, elDisc)) {
      return null;
    }
  }

  if (!mapping || mapping.modelReason !== null) return null;
  const aabb = elementsAabb(model, [elementId]);
  if (!aabb) return null;
  const pts = corners3d(aabb).map((c) => {
    const d = mapping.toDrawing(c);
    return modelToPaper(frame, { x: d.u, y: d.v });
  });
  const box = unionBoxes(pts.map((p) => ({ min: p, max: p })));
  if (!box) return null;

  const left = frame.center.x - frame.size.x / 2;
  const top = frame.center.y - frame.size.y / 2;
  if (box.max.x < left || box.min.x > left + frame.size.x || box.max.y < top || box.min.y > top + frame.size.y) {
    return null;
  }
  const pad = 2.5;
  return {
    min: { x: Math.max(left, box.min.x - pad), y: Math.max(top, box.min.y - pad) },
    max: { x: Math.min(left + frame.size.x, box.max.x + pad), y: Math.min(top + frame.size.y, box.max.y + pad) },
  };
}

/** Checks ANY schedule viewport (v1, v2 list/form, sheet index, 4D/5D) via `drawScheduleView`. */
function scheduleViewportDiff(
  beforeModel: ModelState,
  afterModel: ModelState,
  view: ViewElement,
  topLeft: Vec2,
): { readonly changed: boolean; readonly box: SheetPaperRect | null } {
  if (!view.props?.schedule && !view.props?.scheduleV2 && !view.props?.formSchedule) {
    return { changed: false, box: null };
  }
  try {
    const bPrims: Primitive[] = [];
    const aPrims: Primitive[] = [];
    drawScheduleView(bPrims, beforeModel, view.props, topLeft);
    drawScheduleView(aPrims, afterModel, view.props, topLeft);
    return diffPrimitiveLists(bPrims, aPrims);
  } catch {
    return { changed: false, box: null };
  }
}

/** Checks computed diagram viewports (one-line, risers, schematics, lighting controls) via `buildViewScene`. */
function computedViewportDiff(beforeModel: ModelState, afterModel: ModelState, view: ViewElement): boolean {
  const props = view.props as { diagram?: unknown } | undefined;
  if (!props?.diagram) return false;
  try {
    const b = buildViewScene(beforeModel, view.id);
    const a = buildViewScene(afterModel, view.id);
    return diffPrimitiveLists(b.scene.primitives, a.scene.primitives).changed;
  } catch {
    return false;
  }
}

/** Checks dynamic sheet-level Legend and Keynote blocks for rendered content changes. */
function dynamicBlockDiff(
  beforeModel: ModelState,
  afterModel: ModelState,
  item: DrawingItem,
): { readonly changed: boolean; readonly box: SheetPaperRect | null } {
  const block = (item as unknown as { block?: { kind?: string; table?: unknown } }).block;
  if (!block || (block.kind !== "legend" && block.kind !== "keynotes")) return { changed: false, box: null };
  try {
    const render = (model: ModelState): readonly Primitive[] =>
      block.kind === "legend"
        ? renderLegendBlockPrimitives(model, item, block.table as Parameters<typeof renderLegendBlockPrimitives>[2]).primitives
        : renderKeynotesBlockPrimitives(model, item, block.table as Parameters<typeof renderKeynotesBlockPrimitives>[2]).primitives;
    return diffPrimitiveLists(render(beforeModel), render(afterModel));
  } catch {
    return { changed: false, box: null };
  }
}

export interface FindImpactedSheetsOptions {
  /** Restrict both projection and scene verification to one sheet in either revision. */
  readonly sheetId?: string;
  /**
   * When true, always runs full rendered `SheetScene` primitive comparison on
   * sheets not already matched by fast geometric/schedule/link rules. Defaults
   * to automatic (runs automatically when settings/connections changed or when
   * any changed record has no geometric/schedule/link hit).
   */
  readonly verifyWithSceneDiff?: boolean;
}

/**
 * Finds all drawing sheets impacted by the difference between `beforeModel` and
 * `afterModel`, along with exact paper-space highlight boxes (mm) for changed
 * elements, schedule rows, diagrams, legends, keynotes, plan notes, details, and annotations.
 */
function sheetImpactMeta(sheet: Sheet): { readonly name: string; readonly discipline: string; readonly sortOrder: number } {
  const legacy = sheet as unknown as { name?: string; discipline?: string; sortOrder?: number };
  const discipline =
    (typeof sheet.props?.discipline === "string" && sheet.props.discipline.trim()) ||
    (typeof legacy.discipline === "string" && legacy.discipline.trim()) ||
    "general";
  const sortOrder =
    typeof sheet.props?.sortOrder === "number" && Number.isFinite(sheet.props.sortOrder)
      ? sheet.props.sortOrder
      : typeof legacy.sortOrder === "number" && Number.isFinite(legacy.sortOrder)
        ? legacy.sortOrder
        : 9999;
  return {
    name: sheet.title || legacy.name || sheet.number,
    discipline,
    sortOrder,
  };
}

export function findImpactedSheets(
  beforeModel: ModelState,
  afterModel: ModelState,
  precomputedDiff?: ModelDiffSummary,
  options?: FindImpactedSheetsOptions,
): readonly ImpactedSheet[] {
  const diff = precomputedDiff ?? compareModels(beforeModel, afterModel);
  const settingsChanged = diff.settingsChanged ?? JSON.stringify(beforeModel.settings) !== JSON.stringify(afterModel.settings);
  const connectionsChanged = diff.connectionsChanged ?? false;
  const baseChangedIds = [...new Set([...diff.changedIds, ...(diff.connectionEndpointIds ?? [])])];
  if (baseChangedIds.length === 0 && !settingsChanged && !connectionsChanged) return [];

  const statusById = new Map<string, { status: ElementDiffStatus; label: string }>();
  for (const r of diff.added) statusById.set(r.id, { status: "added", label: r.label });
  for (const r of diff.modified) statusById.set(r.id, { status: "modified", label: r.label });
  for (const r of diff.removed) statusById.set(r.id, { status: "removed", label: r.label });

  const { expandedIds, linkSourceById } = expandLinkedIds(beforeModel, afterModel, baseChangedIds);
  for (const id of expandedIds) {
    if (!statusById.has(id)) {
      const el = afterModel.elements[id] ?? beforeModel.elements[id];
      const rec = el as unknown as { mark?: string; name?: string; number?: string } | undefined;
      const label = rec?.mark || rec?.number || rec?.name || id;
      statusById.set(id, { status: "modified", label });
    }
  }
  const directChangedSet = new Set(baseChangedIds);
  const changedSet = new Set(expandedIds);

  const sheetIds = new Set<string>();
  if (options?.sheetId !== undefined) {
    sheetIds.add(options.sheetId);
  } else {
    for (const model of [afterModel, beforeModel]) {
      for (const el of elementsOfKind(model.elements, "sheet")) {
        if (isLive(el)) sheetIds.add(el.id);
      }
    }
  }

  const beforeIdx = documentIndex(beforeModel);
  const afterIdx = documentIndex(afterModel);
  const impacted: (ImpactedSheet & { readonly sortOrder: number })[] = [];
  const matchedSheetIds = new Set<string>();
  const matchedDirectIds = new Set<string>();

  for (const sheetId of sheetIds) {
    const afterSheet =
      isLive(afterModel.elements[sheetId]) && afterModel.elements[sheetId]?.kind === "sheet"
        ? (afterModel.elements[sheetId] as Sheet)
        : null;
    const beforeSheet =
      isLive(beforeModel.elements[sheetId]) && beforeModel.elements[sheetId]?.kind === "sheet"
        ? (beforeModel.elements[sheetId] as Sheet)
        : null;
    const sheet = afterSheet ?? beforeSheet;
    if (!sheet) continue;

    const hitElements = new Set<string>();
    const reasons: string[] = [];
    const reasonSet = new Set<string>();
    const highlights: SheetImpactHighlight[] = [];
    const addReason = (r: string) => {
      if (!reasonSet.has(r)) {
        reasonSet.add(r);
        reasons.push(r);
      }
    };
    const recordHit = (id: string) => {
      hitElements.add(id);
      matchedDirectIds.add(id);
      const src = linkSourceById.get(id);
      if (src) matchedDirectIds.add(src);
    };

    // 1. Direct sheet record change
    if (directChangedSet.has(sheetId)) {
      recordHit(sheetId);
      const st = statusById.get(sheetId)?.status ?? "modified";
      addReason(st === "added" ? "New sheet added" : st === "removed" ? "Sheet removed" : "Sheet title block or properties changed");
    }

    // 2. Sheet-owned drawing items (notes, specs, markups, details, dimensions, tags, dynamic legend/keynote blocks)
    const checkedBlocks = new Set<string>();
    for (const idx of [beforeIdx, afterIdx]) {
      const ownItems = [...(idx.itemsByOwner.get(sheetId) ?? []), ...(idx.markupsBySheet.get(sheetId) ?? [])];
      for (const item of ownItems) {
        if (changedSet.has(item.id)) {
          const info = statusById.get(item.id);
          if (info) {
            recordHit(item.id);
            addReason(item.note ? `Sheet note ${info.status}` : `Sheet item "${info.label}" ${info.status}`);
            const box = item.markup ? markupBounds(item) : drawnItemBox(item, (p) => p, unitSystemOf(idx === beforeIdx ? beforeModel : afterModel));
            if (box) {
              const paddedMin = { x: box.min.x - 3, y: box.min.y - 3 };
              const paddedMax = { x: box.max.x + 3, y: box.max.y + 3 };
              const existingIdx = highlights.findIndex((h) => h.elementId === item.id && !h.viewportId);
              if (existingIdx < 0) {
                highlights.push({
                  elementId: item.id,
                  status: info.status,
                  label: info.label,
                  min: paddedMin,
                  max: paddedMax,
                });
              } else {
                // Union before + after bounds so notes/items that grow vertically never get clipped by the highlight box.
                const prev = highlights[existingIdx]!;
                highlights[existingIdx] = {
                  ...prev,
                  min: { x: Math.min(prev.min.x, paddedMin.x), y: Math.min(prev.min.y, paddedMin.y) },
                  max: { x: Math.max(prev.max.x, paddedMax.x), y: Math.max(prev.max.y, paddedMax.y) },
                };
              }
            }
          }
        } else if (!checkedBlocks.has(item.id) && beforeSheet && afterSheet) {
          checkedBlocks.add(item.id);
          const bd = dynamicBlockDiff(beforeModel, afterModel, item);
          if (bd.changed) {
            recordHit(item.id);
            const blockKind = (item as unknown as { block?: { kind?: string } }).block?.kind ?? "block";
            addReason(`Dynamic ${blockKind} block updated`);
            if (bd.box) {
              highlights.push({
                elementId: item.id,
                status: "modified",
                label: `${blockKind} updated`,
                min: bd.box.min,
                max: bd.box.max,
              });
            }
          }
        }
      }
    }

    // 3. Viewports: ALL schedules, computed diagrams, and graphical views (plan, RCP, section, elevation, detail, drafting, 3d)
    const vpPairs = [
      ...(afterSheet ? sheetViewports(afterModel, afterSheet).map((p) => ({ ...p, model: afterModel })) : []),
      ...(beforeSheet ? sheetViewports(beforeModel, beforeSheet).map((p) => ({ ...p, model: beforeModel })) : []),
    ];
    const seenVp = new Set<string>();
    for (const { viewport, view, model } of vpPairs) {
      const vpKey = `${viewport.id}:${view.id}`;
      if (seenVp.has(vpKey)) continue;
      seenVp.add(vpKey);

      const frame = frameForViewport(model, viewport, view);
      const vpBox: SheetPaperRect = {
        min: { x: frame.center.x - frame.size.x / 2, y: frame.center.y - frame.size.y / 2 },
        max: { x: frame.center.x + frame.size.x / 2, y: frame.center.y + frame.size.y / 2 },
      };

      if (directChangedSet.has(viewport.id) || directChangedSet.has(view.id)) {
        const hitId = directChangedSet.has(view.id) ? view.id : viewport.id;
        recordHit(hitId);
        addReason(`Viewport "${view.name}" updated`);
        highlights.push({
          elementId: view.id,
          status: statusById.get(view.id)?.status ?? "modified",
          label: view.name,
          min: vpBox.min,
          max: vpBox.max,
          viewportId: viewport.id,
        });
      }

      if (view.viewType === "schedule") {
        if (beforeSheet && afterSheet) {
          const sd = scheduleViewportDiff(beforeModel, afterModel, view, vpBox.min);
          if (sd.changed) {
            recordHit(view.id);
            for (const id of baseChangedIds) matchedDirectIds.add(id);
            addReason(`Schedule "${view.name}" updated`);
            const box = sd.box ?? vpBox;
            highlights.push({
              elementId: baseChangedIds[0] ?? view.id,
              status: "modified",
              label: view.name,
              min: box.min,
              max: box.max,
              viewportId: viewport.id,
            });
          }
        }
        continue;
      }

      if ((view.props as { diagram?: unknown } | undefined)?.diagram) {
        if (beforeSheet && afterSheet && computedViewportDiff(beforeModel, afterModel, view)) {
          recordHit(view.id);
          for (const id of baseChangedIds) matchedDirectIds.add(id);
          addReason(`Diagram "${view.name}" updated`);
          highlights.push({
            elementId: baseChangedIds[0] ?? view.id,
            status: "modified",
            label: view.name,
            min: vpBox.min,
            max: vpBox.max,
            viewportId: viewport.id,
          });
        }
        continue;
      }

      const beforeProjection = beforeSheet ? projectionContext(beforeModel, view) : null;
      const afterProjection = afterSheet ? projectionContext(afterModel, view) : null;
      let vpMatchedCount = 0;
      for (const id of expandedIds) {
        const info = statusById.get(id);
        if (!info) continue;
        const projAfter = afterProjection ? projectElementOntoViewport(afterProjection, frame, id) : null;
        const projBefore = beforeProjection ? projectElementOntoViewport(beforeProjection, frame, id) : null;
        const boxes = [projBefore, projAfter].filter((b): b is SheetPaperRect => b !== null);
        const merged = unionBoxes(boxes);
        if (!merged) continue;
        recordHit(id);
        vpMatchedCount++;
        highlights.push({
          elementId: id,
          status: info.status,
          label: info.label,
          min: merged.min,
          max: merged.max,
          viewportId: viewport.id,
        });
      }
      if (vpMatchedCount > 0) {
        addReason(`Shows ${vpMatchedCount} change${vpMatchedCount === 1 ? "" : "s"} in "${view.name}"`);
      }
    }

    if (hitElements.size > 0) {
      matchedSheetIds.add(sheet.id);
      const meta = sheetImpactMeta(sheet);
      impacted.push({
        sheetId: sheet.id,
        number: sheet.number,
        name: meta.name,
        discipline: meta.discipline,
        changedElementIds: [...hitElements],
        reasons,
        highlights,
        sortOrder: meta.sortOrder,
      });
    }
  }

  // 4. Universal Scene-Diff Fallback: if settings or connections changed, OR if ANY
  // changed record didn't map to any sheet via Tier-1 (even when other records in
  // the same diff did match), compare rendered SheetScene primitives on remaining
  // sheets so NO visual sheet change can ever be missed.
  const hasUnmappedChanges = baseChangedIds.some((id) => !matchedDirectIds.has(id));
  const shouldRunSceneFallback = options?.verifyWithSceneDiff ?? (settingsChanged || connectionsChanged || hasUnmappedChanges);
  if (shouldRunSceneFallback) {
    for (const sheetId of sheetIds) {
      if (matchedSheetIds.has(sheetId)) continue;
      const afterSheet =
        isLive(afterModel.elements[sheetId]) && afterModel.elements[sheetId]?.kind === "sheet"
          ? (afterModel.elements[sheetId] as Sheet)
          : null;
      const beforeSheet =
        isLive(beforeModel.elements[sheetId]) && beforeModel.elements[sheetId]?.kind === "sheet"
          ? (beforeModel.elements[sheetId] as Sheet)
          : null;
      if (!beforeSheet || !afterSheet) continue;
      try {
        const sd = diffSheetScenes(beforeModel, afterModel, sheetId);
        if (!sd.changed) continue;
        const meta = sheetImpactMeta(afterSheet);
        impacted.push({
          sheetId: afterSheet.id,
          number: afterSheet.number,
          name: meta.name,
          discipline: meta.discipline,
          changedElementIds: baseChangedIds.length > 0 ? [...baseChangedIds] : [sheetId],
          reasons: [settingsChanged ? "Project settings or title block changed on sheet" : "Rendered sheet graphics or text changed"],
          highlights: sd.box
            ? [
                {
                  elementId: baseChangedIds[0] ?? sheetId,
                  status: "modified",
                  label: "Sheet content changed",
                  min: sd.box.min,
                  max: sd.box.max,
                },
              ]
            : [],
          sortOrder: meta.sortOrder,
        });
      } catch {
        // Ignore sheets that cannot be rendered in isolation
      }
    }
  }

  impacted.sort((a, b) => a.sortOrder - b.sortOrder || a.number.localeCompare(b.number, undefined, { numeric: true }));
  return impacted.map(({ sortOrder: _s, ...rest }) => rest);
}
