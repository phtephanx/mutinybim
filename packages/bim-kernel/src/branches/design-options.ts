import { measure, measureIn, type Measure } from "@permitzip/bim-units";
import { payloadDigest, utf8Bytes } from "../authorship/canonical";
import { canonicalJson } from "../canonical";
import type { Command } from "../commands";
import { polygonAreaAndCentroid } from "../placement/geometric-math";
import { SITE_ID } from "../site";
import type { BimElement, Level, Vec2 } from "../types";
import { derivedId } from "../derived-id";
import { ELEMENT_ID_MAX_LENGTH } from "../ids";

export interface DesignOptionBrief {
  readonly title: string;
  /** References passed explicitly by the reviewer, never read from private notes. */
  readonly sources: readonly string[];
  /** A native slab whose plan outline and level define the retained envelope. */
  readonly envelopeId: string;
  /** Exact native level IDs when the brief must also retain elevation. */
  readonly levelIds?: readonly string[];
  readonly program: readonly {
    readonly id: string;
    readonly label: string;
    readonly minimumArea: Measure;
    readonly priority: "required" | "preferred";
    /** For this pilot, lock the selected native record's plan outline and level. */
    readonly retainOutline?: boolean;
  }[];
}

type Shape = { readonly level: string; readonly levelElevation?: Measure; readonly outline: readonly Vec2[]; readonly area: Measure };
type ProgramEntry = DesignOptionBrief["program"][number];
type DesignRow = {
  readonly id: string;
  readonly label: string;
  readonly minimumArea: Measure;
  readonly priority: ProgramEntry["priority"];
  readonly shape: Shape | null;
  readonly status: "met" | "below_target" | "unread" | "absent" | "unsupported";
};
type SnapshotElements = Readonly<Record<string, BimElement | null | undefined>>;
type Basis = { readonly envelope: Shape | null; readonly frame: string | null };
export type DesignOptionEvidence = { readonly status: "unreviewed"; readonly reason: string } | {
  readonly status: "measured";
  readonly title: string;
  readonly briefDigest: string;
  readonly sources: readonly string[];
  readonly scope: "selected_native_plan_outlines";
  readonly basis: Basis;
  readonly program: readonly DesignRow[];
};

const limit = 24;
const boundedText = (value: string, max: number) => typeof value === "string" && value.length <= max && value.trim().length > 0;
const text = (value: string) => boundedText(value, 160);
// Native level, slab and space IDs use the same limit as the state_at history read.
const recordId = (value: string) => boundedText(value, ELEMENT_ID_MAX_LENGTH);
const own = (elements: SnapshotElements, id: string) => Object.hasOwn(elements, id) ? elements[id] : undefined;

export function designOptionBriefProblem(brief: DesignOptionBrief): string | null {
  if (!text(brief.title) || !recordId(brief.envelopeId) || brief.sources.length > 12 || !brief.sources.every(text) ||
      brief.program.length < 1 || brief.program.length > limit) return "Name a brief, its native envelope and up to 24 program spaces.";
  const ids = new Set([brief.envelopeId, SITE_ID]);
  if ((brief.levelIds?.length ?? 0) > 8) return "Name up to eight native levels for an elevation check.";
  for (const id of brief.levelIds ?? []) {
    if (!recordId(id) || ids.has(id)) return "Name distinct native level IDs that are not program or envelope IDs.";
    ids.add(id);
  }
  for (const row of brief.program) {
    if (!recordId(row.id) || !text(row.label) || ids.has(row.id) || row.minimumArea?.kind !== "area" ||
        !Number.isFinite(row.minimumArea.value) || row.minimumArea.value <= 0 ||
        (row.priority !== "required" && row.priority !== "preferred")) {
      return "Use distinct stable space IDs and positive typed minimum areas with explicit priorities.";
    }
    ids.add(row.id);
  }
  return null;
}

function shape(level: string | undefined, outline: readonly Vec2[]): Shape | null {
  if (!level || outline.length < 3 || outline.length > 256 ||
      !outline.every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y))) return null;
  // Canonicalize start and winding without changing the saved outline coordinates.
  const key = (p: Vec2) => [p.x, p.y] as const;
  const min = outline.reduce((best, point, i) => point.x < outline[best]!.x ||
    (point.x === outline[best]!.x && point.y < outline[best]!.y) ? i : best, 0);
  const rotate = (direction: 1 | -1) => outline.map((_, i) => {
    const [x, y] = key(outline[(min + direction * i + outline.length) % outline.length]!);
    return { x, y };
  });
  const a = rotate(1), b = rotate(-1);
  const normalized = canonicalJson(a) < canonicalJson(b) ? a : b;
  const { areaMm2 } = polygonAreaAndCentroid(normalized);
  return Number.isFinite(areaMm2) && areaMm2 > 0 ? { level, outline: normalized, area: measure("area", areaMm2, "mm2") } : null;
}

function shapeOf(el: BimElement, id: string, levels: readonly Level[] | undefined, envelope = false): Shape | null {
  if (el.id !== id) return null;
  const onLevel = (outline: readonly Vec2[], levelId: string | undefined, partitionName?: string): Shape | null => {
    if (!levels) return shape(levelId ?? partitionName, outline);
    // A native ID outside the selected levels cannot be resolved by a display name.
    // Only legacy records without a placement use the partition's level name.
    const matches = levels.filter((level) => levelId !== undefined ? level.id === levelId : level.name === partitionName);
    const level = matches.length === 1 ? matches[0] : undefined;
    if (!level) return null;
    const footprint = shape(level.id, outline);
    return footprint && { ...footprint, levelElevation: measure("length", level.elevationMm, "mm") };
  };
  if (envelope) return el.kind === "slab" ? onLevel(el.outline, el.placement?.levelId, el.partition?.level) : null;
  if (el.kind === "room") return onLevel(el.outline, el.placement?.levelId, el.partition?.level);
  // Derived/bounded spaces can depend on records outside the selected evidence.
  if (el.kind === "space" && el.bounds.kind === "outline") return onLevel(el.bounds.outline, el.levelId);
  return null;
}

export function designOptionSelectedIds(brief: DesignOptionBrief): readonly string[] {
  // BIMScript selects records before measuring. Reject invalid or oversized requests before any reads.
  if (designOptionBriefProblem(brief)) return [];
  return [SITE_ID, brief.envelopeId, ...(brief.levelIds ?? []), ...brief.program.map((row) => row.id)];
}

export function designOptionBriefDigest(brief: DesignOptionBrief): string {
  const { title, sources, envelopeId, program } = brief;
  return payloadDigest(utf8Bytes(canonicalJson({ title, sources, envelopeId, levelIds: brief.levelIds ?? [],
    program: program.map(({ id, label, minimumArea, priority, retainOutline }) =>
      ({ id, label, minimumArea: { kind: minimumArea.kind, value: minimumArea.value }, priority, retainOutline: retainOutline === true })),
  })));
}

/** Plan-outline scope only, read by ID. No note, private value, room name, or source file is inspected. */
export function measureDesignOption(brief: DesignOptionBrief, elements: SnapshotElements): DesignOptionEvidence {
  const problem = designOptionBriefProblem(brief);
  if (problem) return { status: "unreviewed", reason: problem };
  const slab = own(elements, brief.envelopeId);
  const site = own(elements, SITE_ID);
  const levelIds = brief.levelIds ?? [];
  const levels = levelIds.flatMap((id) => {
    const level = own(elements, id);
    return level?.kind === "level" && level.id === id && Number.isFinite(level.elevationMm) ? [level] : [];
  });
  // Omitted pins keep the plan-only review. A partially read set proves no elevation.
  const pinned = !levelIds.length ? undefined : levels.length === levelIds.length ? levels : [];
  const crs = site?.kind === "site" ? site.crs : undefined;
  const frame = site?.kind === "site" && site.id === SITE_ID ? canonicalJson({
    basePoint: site.basePoint, shared: site.basePointShared,
    crs: crs && { code: crs.crsCode, horizontal: crs.horizontalDatum, vertical: crs.verticalDatum,
      unit: crs.linearUnit, gridScaleFactor: crs.gridScaleFactor },
    trueNorth: site.trueNorthDeg, workingAngle: site.workingAngleDeg, surveyPoint: site.surveyPoint,
  }) : site === null ? "local_model_frame" : null;
  return { status: "measured", title: brief.title, briefDigest: designOptionBriefDigest(brief), sources: [...brief.sources], scope: "selected_native_plan_outlines",
    basis: { envelope: slab ? shapeOf(slab, brief.envelopeId, pinned, true) : null, frame },
    program: brief.program.map((entry): DesignRow => {
      const row = { id: entry.id, label: entry.label, minimumArea: entry.minimumArea, priority: entry.priority };
      const el = own(elements, entry.id);
      if (el == null) return { ...row, shape: null, status: el === null ? "absent" : "unread" };
      const footprint = shapeOf(el, entry.id, pinned);
      if (!footprint) return { ...row, shape: null, status: "unsupported" };
      return { ...row, shape: footprint, status: footprint.area.value >= entry.minimumArea.value ? "met" : "below_target" };
    }) };
}

type Retention = "retained" | "changed" | "unreviewed";
const retention = (a: unknown, b: unknown): Retention =>
  a == null || b == null ? "unreviewed" : canonicalJson(a) === canonicalJson(b) ? "retained" : "changed";

export function compareDesignOption(brief: DesignOptionBrief, baseline: DesignOptionEvidence, option: DesignOptionEvidence) {
  if (baseline.status !== "measured" || option.status !== "measured" || designOptionBriefProblem(brief)) {
    return { status: "unreviewed" as const, reason: "Measure both options against the same valid design brief." };
  }
  const digest = designOptionBriefDigest(brief);
  if (baseline.briefDigest !== digest || option.briefDigest !== digest) {
    return { status: "unreviewed" as const, reason: "The brief changed. Review both options against the current brief." };
  }
  const frame = retention(baseline.basis.frame, option.basis.frame);
  const envelope = retention(baseline.basis.envelope, option.basis.envelope);
  const program = brief.program.map((entry, i) => {
    const before = baseline.program[i], after = option.program[i];
    const aligned = before?.id === entry.id && after?.id === entry.id;
    const a = aligned ? before.shape : null, b = aligned ? after.shape : null;
    const retained = entry.retainOutline ? retention(a, b) : "not_requested" as const;
    return { id: entry.id, label: entry.label, priority: entry.priority, retained,
      status: aligned ? after.status : "unread" as const,
      area: b?.area ?? null,
      deltaArea: frame === "retained" && a && b ? measure("area", b.area.value - a.area.value, "m2") : null };
  });
  const blocked = [frame, envelope, ...program.map((row) => row.retained)].some((value) => value === "changed") ||
    program.some((row) => row.priority === "required" && row.status === "below_target");
  const unread = [frame, envelope, ...program.map((row) => row.retained)].some((value) => value === "unreviewed") ||
    program.some((row) => row.priority === "required" && row.status !== "met");
  return { status: blocked ? "blocked" as const : unread ? "unreviewed" as const : "compared" as const,
    scope: "selected_native_plan_outlines" as const, briefDigest: digest, frame, envelope, program };
}

export type DesignOptionPair = { readonly status: "unreviewed"; readonly reason: string } | {
  readonly status: "laid_out";
  readonly ratio: number;
  readonly modelPlanOrigin: Vec2;
  readonly frames: readonly {
    readonly decision: "blocked" | "unreviewed" | "compared";
    readonly outlines: readonly { readonly kind: "envelope" | "held" | "program"; readonly points: readonly Vec2[] }[];
    readonly summaries: readonly string[];
  }[];
};

const PAIR_LEFT_MM = 45;
const PAIR_TOP_MM = 120;
const PAIR_STEP_MM = 275;
const projectPlan = (point: Vec2, origin: Vec2, ratio: number): Vec2 =>
  ({ x: (point.x - origin.x) / ratio, y: (origin.y - point.y) / ratio });

/** Place two comparable native plan outlines using one bounds, orientation and scale. Coordinates are paper mm. */
export function layoutDesignOptionPair(
  brief: DesignOptionBrief, base: DesignOptionEvidence, left: DesignOptionEvidence, right: DesignOptionEvidence,
): DesignOptionPair {
  const stop = (reason: string): DesignOptionPair => ({ status: "unreviewed", reason });
  if (left.status !== "measured" || right.status !== "measured" || !left.basis.envelope || !right.basis.envelope) {
    return stop("Both options need readable native slab outlines.");
  }
  const leftCheck = compareDesignOption(brief, base, left), rightCheck = compareDesignOption(brief, base, right);
  if (leftCheck.frame !== "retained" || rightCheck.frame !== "retained" || !leftCheck.program || !rightCheck.program) {
    return stop("Both options need the same brief and native coordinate frame.");
  }
  const raw = [left, right].map((e) => {
    const records = [{ kind: "envelope" as const, shape: e.basis.envelope! }];
    return [
      ...records,
      ...brief.program.flatMap((row, i) => {
        const reported = e.program[i];
        return reported?.id === row.id && reported.shape && reported.shape.level === e.basis.envelope?.level
          ? [{ kind: row.retainOutline ? "held" as const : "program" as const, shape: reported.shape }]
          : [];
      }),
    ];
  });
  if (raw.some((rows) => rows.length !== brief.program.length + 1)) return stop("Draw one level at a time with all selected outlines readable.");
  const coords = raw.flatMap((rows) => rows.flatMap((row) => row.shape.outline));
  if (coords.length < 6 || coords.length > 2000 || coords.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y))) {
    return stop("Select no more than 2,000 readable plan vertices.");
  }
  const x = coords.map((p) => p.x), y = coords.map((p) => p.y);
  const minX = Math.min(...x), maxY = Math.max(...y);
  const w = Math.max(...x) - minX, h = maxY - Math.min(...y);
  if (!(w > 0 && h > 0) || !Number.isFinite(w) || !Number.isFinite(h)) return stop("The native plan extent could not be measured.");
  const ratio = Math.ceil(Math.max(w / 245, h / 170, 1));
  const checks = [leftCheck, rightCheck] as const;
  const modelPlanOrigin = { x: minX, y: maxY };
  return { status: "laid_out", ratio, modelPlanOrigin, frames: raw.map((rows, i) => ({
    decision: checks[i]!.status,
    summaries: checks[i]!.program!.slice(0, 8).map((row) => {
      const actual = row.area ? `${measureIn(row.area, "m2").toFixed(2)} m²` : "not measured";
      const delta = row.deltaArea ? `${measureIn(row.deltaArea, "m2").toFixed(2)} m² vs base` : "no delta";
      return `${row.label} · ${actual} · ${delta} · ${row.status.replaceAll("_", " ")}${row.retained === "not_requested" ? "" : ` · lock ${row.retained}`}`;
    }),
    outlines: rows.map(({ kind, shape }) => ({ kind, points: shape.outline.map((p) => {
      const shared = projectPlan(p, modelPlanOrigin, ratio);
      return { x: PAIR_LEFT_MM + i * PAIR_STEP_MM + shared.x, y: PAIR_TOP_MM + shared.y };
    }) })),
  })) };
}

export type DesignOptionPairDelta = { readonly status: "unreviewed"; readonly reason: string } | {
  readonly status: "compared";
  readonly scope: "selected_native_plan_outlines";
  readonly levelId: string;
  readonly elevation: Measure;
  readonly pair: Extract<DesignOptionPair, { status: "laid_out" }>;
  readonly changedNativeIds: readonly string[];
  readonly rows: readonly {
    readonly id: string;
    readonly label: string;
    readonly change: "unchanged" | "outline_changed";
    readonly leftArea: Measure;
    readonly rightArea: Measure;
    readonly rightMinusLeftArea: Measure;
    /** Left and right outlines at one paper origin, so a host can overlay exactly the selected row. */
    readonly commonOriginOutline: readonly [readonly Vec2[], readonly Vec2[]];
  }[];
};

/** A strict left-to-right outline comparison, with no draft, record or view changes. */
export function compareNativeDesignOptionPair(
  brief: DesignOptionBrief, base: DesignOptionEvidence, left: DesignOptionEvidence, right: DesignOptionEvidence,
): DesignOptionPairDelta {
  const pair = layoutDesignOptionPair(brief, base, left, right);
  if (pair.status !== "laid_out") return pair;
  // The legacy review sheet may show blocked alternatives without confirmed elevations.
  // A common-origin overlay must also prove a common native level plane.
  if (left.status !== "measured" || right.status !== "measured") return { status: "unreviewed", reason: "Read both saved options." };
  const a = left.basis.envelope, b = right.basis.envelope;
  const elevation = a?.levelElevation;
  if (!a || !b || !elevation || !b.levelElevation || a.level !== b.level || !brief.levelIds?.includes(a.level) ||
    canonicalJson(elevation) !== canonicalJson(b.levelElevation)) {
    return { status: "unreviewed", reason: "The options need the same pinned native level and saved elevation for an overlay." };
  }
  const native = [{ id: brief.envelopeId, label: "Envelope", left: a, right: b }, ...brief.program.map((row, i) => ({
    id: row.id, label: row.label, left: left.program[i]!.shape!, right: right.program[i]!.shape!,
  }))];
  const rows = native.map((entry) => {
    const overlap = (shape: Shape) => shape.outline.map((point) => projectPlan(point, pair.modelPlanOrigin, pair.ratio));
    const change = canonicalJson(entry.left.outline) === canonicalJson(entry.right.outline) ? "unchanged" as const : "outline_changed" as const;
    return { id: entry.id, label: entry.label, change, leftArea: entry.left.area, rightArea: entry.right.area,
      rightMinusLeftArea: measure("area", entry.right.area.value - entry.left.area.value, "m2"),
      commonOriginOutline: [overlap(entry.left), overlap(entry.right)] as const };
  });
  return { status: "compared", scope: "selected_native_plan_outlines", levelId: a.level, elevation,
    changedNativeIds: rows.filter((row) => row.change === "outline_changed").map((row) => row.id), pair, rows };
}

/** Create ordinary native drawing commands for the supplied plan evidence, never authority or branch edits. */
export function designOptionPairSheetCommands(layout: Extract<DesignOptionPair, { status: "laid_out" }>, spec: {
  readonly sheetId: string;
  readonly number: string;
  readonly titles: readonly [string, string];
}): readonly Command[] {
  const { sheetId, titles } = spec;
  const sheet: Command = { type: "create_sheet", sheetId, number: spec.number, name: "DESIGN OPTIONS — PLAN REVIEW",
    discipline: "general", group: "General" };
  const note = (id: string, x: number, y: number, width: number, text: string): Command => ({
    type: "create_text_note", itemId: derivedId(`${sheetId}-${id}`), ownerId: sheetId, at: { x, y }, width,
    textSize: 3, paragraphs: [{ runs: [{ text }] }],
  });
  return [
    sheet,
    note("key", 45, 50, 520, `SAME-SCALE PLAN REVIEW 1:${layout.ratio}   •   Solid envelope   •   Dashed retained space   •   Thin program space`),
    note("scope", 45, 68, 520, "Selected outlines only. This sheet does not issue, accept or merge either option."),
    ...layout.frames.flatMap((frame, i): Command[] => [
      note(`label-${i}`, 45 + i * 275, 97, 245, `${titles[i]} — ${frame.decision}`),
      ...frame.outlines.map((row, j): Command => ({
        type: "add_drawing_item", itemId: derivedId(`${sheetId}-outline-${i}-${j}`), ownerId: sheetId,
        shape: "polyline", closed: true, points: [...row.points],
        lineStyle: { pattern: row.kind === "held" ? "dashed" : "solid", weight: row.kind === "envelope" ? "medium" : "thin" },
      })),
      { type: "create_text_note", itemId: derivedId(`${sheetId}-facts-${i}`), ownerId: sheetId, at: { x: 45 + i * 275, y: 310 }, width: 245,
        textSize: 2.8, paragraphs: [
          { runs: [{ text: "Selected areas and retained outlines (first eight)", bold: true }] },
          ...frame.summaries.map((text) => ({ runs: [{ text }] })),
        ] },
    ]),
  ];
}
