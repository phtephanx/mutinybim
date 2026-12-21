import { z } from "zod";
import { ceilingCovers, ceilingHeightAtPoint, ceilingRoleId } from "../ceilings/read";
import type { Ceiling } from "../ceilings/types";
import { OUTER_DIAMETER_KEY, runSizePlanWidthMm, segmentCenterlineZMm, segmentLevelElevationMm, segmentOuterDiameterMm } from "../connections/regimes/from-model";
import { layerSetOf } from "../elements/material-layers";
import { elementTypeOf } from "../elements/types";
import { findingRefId, findingSubjects, findingWords, localFindingId, type FindingRef, type FindingSeverity } from "../findings/ref";
import type { FindingChange, FindingChangeContext, FindingReadContext, FindingSourceRow } from "../findings/sources/point";
import { materialIn } from "../materials";
import { organizationOf, phaseCoversOverlap, phasesCoexist, type Organization } from "../organization/model";
import { defineExtensionPoint } from "../packs/contract";
import { activePackSet, withModelStatePacks } from "../packs/scope";
import { RATING_KIND_POINT } from "../registry/rating-kind-point";
import { pipeDims } from "../routing/pipe/specs";
import { runOuterSize } from "../routing/run-insulation";
import { RUN_DOMAINS, type MepSystem, type RunDomain, type RunSegment } from "../routing/types";
import { activeServiceRegistry } from "../services/registry";
import { boxOf, containsPoint, spaceOutlines } from "../spaces/space-geometry";
import type { Space } from "../spaces/types";
import { elementsOfKind } from "../store";
import type { BimElement, ElementId, Level, ModelState, Room, Slab, Vec2, Wall } from "../types";
import { ELEMENT_ID_MAX_LENGTH } from "../ids";

/**
 * Spatial containment and routing-zone policy rules.
 *
 * Trade-neutral: add-ons contribute best-practice defaults via
 * `ROUTING_ZONE_DEFAULT_POINT`, firms override them in their library, and
 * projects override or add rules on the model (`set_routing_zone_rules`).
 * Resolution follows `project -> firm -> addon` precedence by rule id.
 *
 * Evaluation uses uniform 2D spatial grids over active walls, ceilings, slabs
 * and spaces so checks stay O(N) on large models with zero full-model scans.
 */

export const ROUTING_ZONE_KINDS = [
  "wall_cavity",
  "service_chase",
  "ceiling_plenum",
  "under_slab",
  "shaft",
  "service_space",
] as const;
export type RoutingZoneKind = (typeof ROUTING_ZONE_KINDS)[number];

/** Classified spatial zone for one run segment (`"exposed"` = open occupied room). */
export type DetectedRoutingZone = RoutingZoneKind | "exposed";

export type RoutingZoneSeverity = "error" | "warning" | "info";
export const ROUTING_ZONE_SEVERITIES: readonly RoutingZoneSeverity[] = ["error", "warning", "info"];

/** Where a rule came from, highest precedence first. */
export type RoutingZoneLayer = "project" | "firm" | "addon";
export const ROUTING_ZONE_LAYERS: readonly RoutingZoneLayer[] = ["project", "firm", "addon"];

export interface RoutingZoneCitation {
  readonly source: string;
  readonly note?: string;
}

/** What a routing-zone rule applies to. Every field given must match; absent fields match anything. */
export interface RoutingZoneAppliesTo {
  readonly domains?: readonly RunDomain[];
  readonly discipline?: string;
  readonly services?: readonly string[];
  readonly systems?: readonly string[];
  readonly materials?: readonly string[];
  readonly elementClasses?: readonly string[];
}

/** Explicit bounding walls, clear face-to-face limit and envelope reserve (mm). */
interface ServiceChase {
  readonly wallIds: readonly [string, string];
  readonly maxGapMm: number;
  readonly clearanceMm: number;
}

export interface RoutingZoneRule {
  /** Stable across layers: a firm or project row with this id replaces the layer below it. */
  readonly id: string;
  readonly label: string;
  readonly severity: RoutingZoneSeverity;
  readonly citation: RoutingZoneCitation;
  readonly appliesTo: RoutingZoneAppliesTo;
  /** Matching run segments must lie in at least one of these zones (unless in an exempt space). */
  readonly allowedZones: readonly RoutingZoneKind[];
  /**
   * Wall/partition tags disallowed for parallel embedded `wall_cavity` routing
   * (for example `["cmu", "concrete", "shear", "fire_rated_without_sleeve"]`).
   * Perpendicular crossings/penetrations are not flagged as embedded.
   */
  readonly disallowedWallTags?: readonly string[];
  /**
   * Case-insensitive space name/role patterns where exposed routing is explicitly
   * permitted (for example utility, riser, shaft, or exposed-ceiling spaces).
   */
  readonly exemptSpacePatterns?: readonly string[];
  /** Explicit ceiling-plenum threshold above level floor (mm) when no ceiling element or space ceiling height covers the segment. */
  readonly plenumClearanceMm?: number;
  /** Extra lateral tolerance (mm) added to half wall thickness for `wall_cavity` containment (default 25 mm). */
  readonly wallCavityToleranceMm?: number;
  /**
   * Opt in to a continuous wall-face check. Reserve this much space (mm)
   * beyond the wrapped run on each side, measured from the modeled faces.
   * Zero requires a flush fit. Omit to keep the tolerant centerline test.
   */
  readonly wallFaceClearanceMm?: number;
  /** A straight round run must fit wholly inside one declared pair for service_chase. */
  readonly serviceChases?: readonly ServiceChase[];
  /** Who set it and when, for firm and project rows. */
  readonly setBy?: { readonly name: string; readonly at: string };
}

const idList = z.array(z.string().trim().min(1).max(120)).max(200);
const tagList = z.array(z.string().trim().min(1).max(120)).max(200);

const chaseWallId = z.string().trim().min(1).max(ELEMENT_ID_MAX_LENGTH);
const serviceChasesSchema = z.array(z.object({
  wallIds: z.tuple([chaseWallId, chaseWallId]).refine(([a, b]) => a !== b, "Choose two different chase walls."),
  maxGapMm: z.number().finite().positive(),
  clearanceMm: z.number().finite().nonnegative(),
}).strict()).min(1).max(200);

/** Strict writer schema for routing-zone rules (commands, library items, settings). */
export const routingZoneRuleSchema = z
  .object({
    id: z.string().trim().min(1).max(200),
    label: z.string().trim().min(1).max(200),
    severity: z.enum(["error", "warning", "info"]),
    citation: z.object({ source: z.string().trim().min(1).max(500), note: z.string().max(2000).optional() }).strict(),
    appliesTo: z
      .object({
        domains: z.array(z.enum(RUN_DOMAINS)).max(20).optional(),
        discipline: z.string().trim().min(1).max(120).optional(),
        services: idList.optional(),
        systems: idList.optional(),
        materials: idList.optional(),
        elementClasses: idList.optional(),
      })
      .strict(),
    allowedZones: z.array(z.enum(ROUTING_ZONE_KINDS)).min(1).max(20),
    disallowedWallTags: tagList.optional(),
    exemptSpacePatterns: tagList.optional(),
    plenumClearanceMm: z.number().finite().positive().max(100_000).optional(),
    serviceChases: serviceChasesSchema.optional(),
    wallFaceClearanceMm: z.number().finite().nonnegative().optional(),
    wallCavityToleranceMm: z.number().finite().min(0).max(2_000).optional(),
    setBy: z.object({ name: z.string().trim().min(1).max(200), at: z.string().trim().min(1).max(64) }).strict().optional(),
  })
  .strict()
  .refine(rule => rule.allowedZones.includes("service_chase") === (rule.serviceChases !== undefined),
    "Choose service_chase and provide its bounding wall pairs together.");

function normalizeZoneKind(raw: unknown): RoutingZoneKind | null {
  if (typeof raw !== "string") return null;
  const k = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if ((ROUTING_ZONE_KINDS as readonly string[]).includes(k)) return k as RoutingZoneKind;
  if (k === "mech_space" || k === "utility_space" || (k.startsWith("mech") && k.endsWith("_space"))) return "service_space";
  return null;
}

function readStringArray(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item === "string" && item.trim().length > 0) out.push(item.trim());
  }
  return out;
}

/** Tolerant reader for stored routing-zone rules (keeps forward-compatible records readable, returns null if unusable). */
export function readRoutingZoneRule(raw: unknown): RoutingZoneRule | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === "string" ? r.id.trim() : "";
  const label = typeof r.label === "string" ? r.label.trim() : "";
  if (!id || !label) return null;
  const severity: RoutingZoneSeverity = r.severity === "error" || r.severity === "warning" || r.severity === "info" ? r.severity : "warning";
  const rawCit = typeof r.citation === "object" && r.citation !== null ? (r.citation as Record<string, unknown>) : null;
  const source = rawCit && typeof rawCit.source === "string" && rawCit.source.trim().length > 0 ? rawCit.source.trim() : "Project policy";
  const note = rawCit && typeof rawCit.note === "string" ? rawCit.note : undefined;
  const rawZones = Array.isArray(r.allowedZones) ? r.allowedZones : [];
  const allowedZones: RoutingZoneKind[] = [];
  for (const zItem of rawZones) {
    const normalized = normalizeZoneKind(zItem);
    if (normalized && !allowedZones.includes(normalized)) allowedZones.push(normalized);
  }
  if (allowedZones.length === 0) return null;
  const rawApplies = typeof r.appliesTo === "object" && r.appliesTo !== null ? (r.appliesTo as Record<string, unknown>) : {};
  const rawDomains = readStringArray(rawApplies.domains);
  const domains = rawDomains?.filter((d): d is RunDomain => (RUN_DOMAINS as readonly string[]).includes(d));
  const discipline = typeof rawApplies.discipline === "string" && rawApplies.discipline.trim().length > 0 ? rawApplies.discipline.trim() : undefined;
  const services = readStringArray(rawApplies.services);
  const systems = readStringArray(rawApplies.systems);
  const materials = readStringArray(rawApplies.materials);
  const elementClasses = readStringArray(rawApplies.elementClasses);
  const disallowedWallTags = readStringArray(r.disallowedWallTags);
  const exemptSpacePatterns = readStringArray(r.exemptSpacePatterns);
  const plenumClearanceMm = typeof r.plenumClearanceMm === "number" && Number.isFinite(r.plenumClearanceMm) && r.plenumClearanceMm > 0 ? r.plenumClearanceMm : undefined;
  const wallCavityToleranceMm = typeof r.wallCavityToleranceMm === "number" && Number.isFinite(r.wallCavityToleranceMm) && r.wallCavityToleranceMm >= 0 ? r.wallCavityToleranceMm : undefined;
  const chases = allowedZones.includes("service_chase") ? serviceChasesSchema.safeParse(r.serviceChases) : undefined;
  const rawSetBy = typeof r.setBy === "object" && r.setBy !== null ? (r.setBy as Record<string, unknown>) : null;
  const setBy =
    rawSetBy && typeof rawSetBy.name === "string" && rawSetBy.name.trim() && typeof rawSetBy.at === "string" && rawSetBy.at.trim()
      ? { name: rawSetBy.name.trim(), at: rawSetBy.at.trim() }
      : undefined;
  return {
    id,
    label,
    severity,
    citation: { source, ...(note !== undefined ? { note } : {}) },
    appliesTo: {
      ...(domains && domains.length > 0 ? { domains } : {}),
      ...(discipline !== undefined ? { discipline } : {}),
      ...(services && services.length > 0 ? { services } : {}),
      ...(systems && systems.length > 0 ? { systems } : {}),
      ...(materials && materials.length > 0 ? { materials } : {}),
      ...(elementClasses && elementClasses.length > 0 ? { elementClasses } : {}),
    },
    allowedZones,
    ...(chases?.success ? { serviceChases: chases.data } : {}),
    ...(disallowedWallTags && disallowedWallTags.length > 0 ? { disallowedWallTags } : {}),
    ...(exemptSpacePatterns && exemptSpacePatterns.length > 0 ? { exemptSpacePatterns } : {}),
    ...(plenumClearanceMm !== undefined ? { plenumClearanceMm } : {}),
    ...(typeof r.wallFaceClearanceMm === "number" && Number.isFinite(r.wallFaceClearanceMm) && r.wallFaceClearanceMm >= 0
      ? { wallFaceClearanceMm: r.wallFaceClearanceMm } : {}),
    ...(wallCavityToleranceMm !== undefined ? { wallCavityToleranceMm } : {}),
    ...(setBy ? { setBy } : {}),
  };
}

/** Add-on default routing-zone rules (`kernel.routing_zone_default` v1). */
export const ROUTING_ZONE_DEFAULT_POINT = defineExtensionPoint<RoutingZoneRule>({
  id: "kernel.routing_zone_default",
  version: 1,
  label: "Routing zone rule defaults",
  idOf: (row) => row.id,
});

/** Problems with routing-zone rule rows (commands, pack conformance, library items), in words. */
export function routingZoneRuleProblems(rows: readonly RoutingZoneRule[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (seen.has(row.id)) out.push(`routing zone rule ${row.id} is listed twice`);
    seen.add(row.id);
    const parsed = routingZoneRuleSchema.safeParse(row);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        out.push(`routing zone rule ${row.id}: ${issue.path.join(".") || "row"} ${issue.message}`);
      }
    }
  }
  return out;
}

/** What a run segment is being matched as against `RoutingZoneAppliesTo`. */
export interface RoutingZoneSelector {
  readonly domain?: RunDomain;
  readonly discipline?: string;
  readonly service?: string;
  readonly services?: readonly string[];
  readonly system?: string;
  readonly systems?: readonly string[];
  readonly material?: string;
  readonly materials?: readonly string[];
  readonly elementClass?: string;
}

/** Layered rule sources (project over firm over add-on defaults). */
export interface RoutingZoneSources {
  readonly project?: readonly RoutingZoneRule[];
  readonly firm?: readonly RoutingZoneRule[];
  readonly addon?: readonly RoutingZoneRule[];
}

export interface ResolvedRoutingZoneRule {
  readonly rule: RoutingZoneRule;
  readonly layer: RoutingZoneLayer;
  readonly replaces: readonly RoutingZoneLayer[];
  readonly specificity: number;
}

function matchRoutingZoneAppliesTo(rule: RoutingZoneRule, s: RoutingZoneSelector): number | null {
  const a = rule.appliesTo;
  let score = 0;

  if (a.domains !== undefined && a.domains.length > 0) {
    score++;
    if (s.domain === undefined || !a.domains.includes(s.domain)) return null;
  }
  if (a.discipline !== undefined) {
    score++;
    if (s.discipline === undefined || s.discipline.toLowerCase() !== a.discipline.toLowerCase()) return null;
  }
  if (a.services !== undefined && a.services.length > 0) {
    score++;
    const have = s.services ?? (s.service !== undefined ? [s.service] : []);
    if (have.length === 0 || !a.services.some((w) => have.some((h) => h.toLowerCase() === w.toLowerCase()))) return null;
  }
  if (a.systems !== undefined && a.systems.length > 0) {
    score++;
    const have = s.systems ?? (s.system !== undefined ? [s.system] : []);
    if (have.length === 0 || !a.systems.some((w) => have.some((h) => h.toLowerCase() === w.toLowerCase()))) return null;
  }
  if (a.materials !== undefined && a.materials.length > 0) {
    score++;
    const have = s.materials ?? (s.material !== undefined ? [s.material] : []);
    if (have.length === 0 || !a.materials.some((w) => have.some((h) => h.toLowerCase() === w.toLowerCase()))) return null;
  }
  if (a.elementClasses !== undefined && a.elementClasses.length > 0) {
    score++;
    if (s.elementClass === undefined || !a.elementClasses.includes(s.elementClass)) return null;
  }
  return score;
}

interface MergedLayerEntry {
  readonly rule: RoutingZoneRule;
  readonly layer: RoutingZoneLayer;
  readonly replaces: RoutingZoneLayer[];
  readonly order: number;
}

function mergeRuleLayers(sources: RoutingZoneSources): MergedLayerEntry[] {
  const layers: ReadonlyArray<readonly [RoutingZoneLayer, readonly RoutingZoneRule[]]> = [
    ["project", sources.project ?? []],
    ["firm", sources.firm ?? []],
    ["addon", sources.addon ?? activePackSet().items(ROUTING_ZONE_DEFAULT_POINT)],
  ];
  const byId = new Map<string, MergedLayerEntry>();
  let order = 0;
  for (const [layer, rows] of layers) {
    for (const rule of rows) {
      const held = byId.get(rule.id);
      if (held) {
        if (held.layer !== layer && !held.replaces.includes(layer)) held.replaces.push(layer);
        continue;
      }
      byId.set(rule.id, { rule, layer, replaces: [], order: order++ });
    }
  }
  return [...byId.values()];
}

/**
 * Resolve routing-zone rules that bind `selector`, most specific first
 * (ties keep `project -> firm -> addon` layer order). A higher layer row
 * with the same `id` replaces the lower layer's row.
 */
export function routingZoneRulesFor(selector: RoutingZoneSelector, sources: RoutingZoneSources = {}): readonly ResolvedRoutingZoneRule[] {
  const merged = mergeRuleLayers(sources);
  const out: (ResolvedRoutingZoneRule & { readonly order: number })[] = [];
  for (const held of merged) {
    const specificity = matchRoutingZoneAppliesTo(held.rule, selector);
    if (specificity === null) continue;
    out.push({ rule: held.rule, layer: held.layer, replaces: held.replaces, specificity, order: held.order });
  }
  out.sort((a, b) => b.specificity - a.specificity || a.order - b.order);
  return out.map(({ order: _order, ...r }) => r);
}

/**
 * Active merged routing-zone rules on `model`, combining ad-hoc/project overrides,
 * model-stored project rules (`organizationOf(model).routingZoneRules`), firm rules,
 * and active add-on defaults (`ROUTING_ZONE_DEFAULT_POINT`).
 */
export function activeRoutingZoneRules(
  model: Pick<ModelState, "modelId" | "elements" | "connections" | "settings">,
  sources: RoutingZoneSources = {},
): readonly Omit<ResolvedRoutingZoneRule, "specificity">[] {
  const storedRaw = organizationOf(model).routingZoneRules;
  const storedProject: RoutingZoneRule[] = [];
  for (const raw of storedRaw) {
    const parsed = readRoutingZoneRule(raw);
    if (parsed) storedProject.push(parsed);
  }
  const project = sources.project && sources.project.length > 0 ? [...sources.project, ...storedProject] : storedProject;
  return withModelStatePacks(model, () =>
    mergeRuleLayers({
      project,
      ...(sources.firm ? { firm: sources.firm } : {}),
      ...(sources.addon ? { addon: sources.addon } : {}),
    }).map(({ order: _order, ...r }) => r),
  );
}

// ------------------------------------------------------------------ spatial evaluator

export type RoutingZoneViolationCode = "routing_zone_violation" | "routing_zone_disallowed_wall";

export interface RoutingZoneViolation {
  readonly code: RoutingZoneViolationCode;
  readonly severity: RoutingZoneSeverity;
  readonly ruleId: string;
  readonly ruleLabel: string;
  readonly layer: RoutingZoneLayer;
  readonly citation: RoutingZoneCitation;
  readonly elementIds: readonly ElementId[];
  readonly segmentId: ElementId;
  readonly domain: RunDomain;
  readonly zoneDetected: DetectedRoutingZone;
  readonly allowedZones: readonly RoutingZoneKind[];
  readonly wallId?: ElementId;
  readonly wallName?: string;
  readonly matchedWallTag?: string;
  readonly spaceId?: ElementId;
  readonly spaceName?: string;
  readonly message: string;
}

export interface RoutingZoneReport {
  readonly ruleCount: number;
  readonly checkedSegments: number;
  readonly violations: readonly RoutingZoneViolation[];
}

export interface EvaluateRoutingZonesOptions {
  /** Ad-hoc rules evaluated at project precedence alongside (and overriding by id) stored project rules. */
  readonly rules?: readonly RoutingZoneRule[];
  /** Optional firm-layer rules. */
  readonly firmRules?: readonly RoutingZoneRule[];
  /** Optional explicit add-on default rules (defaults to `activePackSet().items(ROUTING_ZONE_DEFAULT_POINT)`). */
  readonly addonRules?: readonly RoutingZoneRule[];
  /** Restrict evaluation to segments in these run domains. */
  readonly domains?: readonly string[];
  /** Restrict evaluation to rules with these ids. */
  readonly onlyRuleIds?: readonly string[];
  /** Restrict evaluation to a specific subset of segment ids (for incremental updates). */
  readonly segmentIds?: readonly string[];
  /** Uniform 2D spatial grid cell size in mm (default 2000). */
  readonly cellSizeMm?: number;
}

const DEFAULT_CELL_SIZE_MM = 2_000;
const DEFAULT_WALL_CAVITY_TOLERANCE_MM = 25;
const PARALLEL_COS_THRESHOLD = 0.85; // ~31.8 deg from wall axis; perpendicular crossings have cos ~ 0
const WALL_VERTICAL_TOL_MM = 25;
// One nanometre absorbs projection roundoff on a rotated face at exact tangency.
const WALL_FACE_ROUNDOFF_MM = 1e-6;
const VERTICAL_RISER_PLAN_MM = 25;
const MAX_POLY_GRID_CELLS = 64;
const MAX_WALL_AABB_CELLS = 36;
const CELL_STRIDE = 1_048_576;
const CELL_OFFSET = 524_288;
const EPS = 1e-6;

const SHAFT_TOKENS = ["shaft", "chase", "riser_shaft", "vertical_shaft"] as const;
const SERVICE_SPACE_TOKENS = [
  "service_space",
  "service_room",
  "utility",
  "riser",
  "plant",
  "boiler",
  "chiller",
  "pump_room",
  "tech_room",
  "mech",
] as const;

function cellKey(cx: number, cy: number): number | string {
  if (cx >= -CELL_OFFSET && cx < CELL_OFFSET && cy >= -CELL_OFFSET && cy < CELL_OFFSET) {
    return (cx + CELL_OFFSET) * CELL_STRIDE + (cy + CELL_OFFSET);
  }
  return `${cx},${cy}`;
}

function normalizeToken(text: string): string {
  return text.trim().toLowerCase().replace(/[\s-]+/g, "_");
}

function textMatchesPattern(texts: readonly string[], normalizedTexts: readonly string[], pattern: string): boolean {
  const pLower = pattern.trim().toLowerCase();
  if (!pLower) return false;
  const pNorm = normalizeToken(pLower);
  for (let i = 0; i < texts.length; i++) {
    if (texts[i]!.includes(pLower) || normalizedTexts[i]!.includes(pNorm)) return true;
  }
  return false;
}

interface LevelLookup {
  readonly byId: ReadonlyMap<string, Level>;
  readonly byName: ReadonlyMap<string, Level>;
  readonly singleLevel: Level | null;
}

function buildLevelLookup(elements: Readonly<Record<string, BimElement>>): LevelLookup {
  const byId = new Map<string, Level>();
  const byName = new Map<string, Level>();
  const levels = elementsOfKind(elements, "level");
  for (const lvl of levels) {
    byId.set(lvl.id, lvl);
    byName.set(lvl.name.trim().toLowerCase(), lvl);
  }
  return { byId, byName, singleLevel: levels.length === 1 ? levels[0]! : null };
}

function wallLevelElevationMm(wall: Wall, levels: LevelLookup): number {
  if (wall.placement?.kind === "line") {
    const lvl = levels.byId.get(wall.placement.levelId);
    if (lvl) return lvl.elevationMm;
  }
  const partLvl = wall.partition?.level;
  if (partLvl) {
    const byId = levels.byId.get(partLvl);
    if (byId) return byId.elevationMm;
    const byName = levels.byName.get(partLvl.trim().toLowerCase());
    if (byName) return byName.elevationMm;
  }
  return levels.singleLevel?.elevationMm ?? 0;
}

function wallVerticalRangeMm(wall: Wall, levels: LevelLookup): { readonly baseZMm: number; readonly topZMm: number } {
  const lvlZ = wallLevelElevationMm(wall, levels);
  if (wall.bodyProfile && wall.bodyProfile.length > 0) {
    let minBase = Infinity;
    let maxTop = -Infinity;
    for (const pt of wall.bodyProfile) {
      if (pt.baseMm < minBase) minBase = pt.baseMm;
      if (pt.topMm > maxTop) maxTop = pt.topMm;
    }
    if (Number.isFinite(minBase) && Number.isFinite(maxTop)) {
      return { baseZMm: lvlZ + minBase, topZMm: lvlZ + maxTop };
    }
  }
  const baseOffset = wall.placement?.kind === "line" ? Math.min(wall.placement.startOffsetMm, wall.placement.endOffsetMm) : 0;
  const baseZMm = lvlZ + baseOffset;
  if (wall.placement?.kind === "line" && wall.placement.topLevelId !== undefined) {
    const topLvl = levels.byId.get(wall.placement.topLevelId);
    if (topLvl) {
      const topZMm = topLvl.elevationMm + (wall.placement.topOffsetMm ?? 0);
      if (topZMm > baseZMm) return { baseZMm, topZMm };
    }
  }
  return { baseZMm, topZMm: baseZMm + Math.max(0, wall.height) };
}

interface PreparedWall {
  readonly index: number;
  readonly wall: Wall;
  readonly name: string;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly wx: number;
  readonly wy: number;
  readonly lengthMm: number;
  readonly ux: number;
  readonly uy: number;
  readonly nx: number;
  readonly ny: number;
  readonly halfThickMm: number;
  readonly baseZMm: number;
  readonly topZMm: number;
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  tagsLower: string[] | null;
  tagsNorm: string[] | null;
}

function wallTagTexts(pw: PreparedWall, elements: Readonly<Record<string, BimElement>>): { readonly lower: readonly string[]; readonly norm: readonly string[] } {
  if (pw.tagsLower && pw.tagsNorm) return { lower: pw.tagsLower, norm: pw.tagsNorm };
  const raw: string[] = [];
  const w = pw.wall;
  if (w.wallType) raw.push(w.wallType);
  if (w.classId) raw.push(w.classId);
  const typeEl = elementTypeOf(elements, w);
  if (typeEl) {
    if (typeEl.name) raw.push(typeEl.name);
    if (typeEl.classId) raw.push(typeEl.classId);
  }
  const collectValues = (vals: Readonly<Record<string, unknown>> | undefined) => {
    if (!vals) return;
    for (const [k, v] of Object.entries(vals)) {
      const kLow = k.toLowerCase();
      if (typeof v === "string" && v.trim().length > 0) {
        raw.push(v);
        if (kLow.includes("fire") || kLow.includes("rating")) raw.push("fire_rated");
      } else if (v === true) {
        raw.push(k);
        if (kLow.includes("fire") && kLow.includes("rat")) raw.push("fire_rated");
      } else if (typeof v === "number" && Number.isFinite(v) && v > 0 && (kLow.includes("fire") || kLow.includes("rating"))) {
        raw.push(k, "fire_rated");
      }
    }
  };
  collectValues(w.values);
  collectValues(typeEl?.values);

  const layers = layerSetOf(elements, w);
  if (layers) {
    if (layers.id) raw.push(layers.id);
    if (layers.name) raw.push(layers.name);
    for (const layer of layers.layers) {
      raw.push(layer.materialId);
      const mat = materialIn(elements, layer.materialId);
      if (mat?.name) raw.push(mat.name);
    }
  }

  for (const row of activePackSet().items(RATING_KIND_POINT)) {
    const val = row.read(w, elements);
    if (val !== null && Number.isFinite(val) && val > 0) {
      raw.push(row.id, row.label, "rated");
      if (row.id.toLowerCase().includes("fire") || row.label.toLowerCase().includes("fire")) raw.push("fire_rated");
    }
  }

  pw.tagsLower = raw.map((s) => s.trim().toLowerCase()).filter(Boolean);
  pw.tagsNorm = pw.tagsLower.map(normalizeToken);
  return { lower: pw.tagsLower, norm: pw.tagsNorm };
}

function segmentHasSleeve(seg: RunSegment): boolean {
  const vals = seg.values;
  if (!vals) return false;
  if (vals.sleeve === true || vals.sleeved === true || vals["penetration.sleeved"] === true || vals.fire_sleeve === true) return true;
  if (typeof vals.sleeve_type === "string" && vals.sleeve_type.trim().length > 0) return true;
  if (typeof vals["penetration.sleeve"] === "string" && vals["penetration.sleeve"].trim().length > 0) return true;
  return false;
}

function matchDisallowedWallTag(
  pw: PreparedWall,
  seg: RunSegment,
  disallowedWallTags: readonly string[] | undefined,
  elements: Readonly<Record<string, BimElement>>,
): string | null {
  if (!disallowedWallTags || disallowedWallTags.length === 0) return null;
  const { lower, norm } = wallTagTexts(pw, elements);
  for (const tag of disallowedWallTags) {
    const tNorm = normalizeToken(tag);
    if (tNorm.endsWith("_without_sleeve")) {
      const baseTag = tNorm.slice(0, -"_without_sleeve".length);
      if (baseTag && textMatchesPattern(lower, norm, baseTag) && !segmentHasSleeve(seg)) {
        return tag;
      }
      continue;
    }
    if (textMatchesPattern(lower, norm, tag)) return tag;
  }
  return null;
}

function insertWallIntoGrid(grid: Map<number | string, number[]>, pw: PreparedWall, inflateMm: number, cellSize: number): void {
  const minCx = Math.floor((pw.minX - inflateMm) / cellSize);
  const maxCx = Math.floor((pw.maxX + inflateMm) / cellSize);
  const minCy = Math.floor((pw.minY - inflateMm) / cellSize);
  const maxCy = Math.floor((pw.maxY + inflateMm) / cellSize);
  const spanX = maxCx - minCx + 1;
  const spanY = maxCy - minCy + 1;

  const push = (cx: number, cy: number) => {
    const key = cellKey(cx, cy);
    const bucket = grid.get(key);
    if (bucket) bucket.push(pw.index);
    else grid.set(key, [pw.index]);
  };

  if (spanX * spanY <= MAX_WALL_AABB_CELLS) {
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cy = minCy; cy <= maxCy; cy++) push(cx, cy);
    }
    return;
  }

  const steps = Math.max(1, Math.ceil(pw.lengthMm / (cellSize * 0.5)));
  const rCells = Math.ceil(inflateMm / cellSize);
  const visited = new Set<number | string>();
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const cx0 = Math.floor((pw.x0 + t * pw.wx) / cellSize);
    const cy0 = Math.floor((pw.y0 + t * pw.wy) / cellSize);
    for (let ox = -rCells; ox <= rCells; ox++) {
      for (let oy = -rCells; oy <= rCells; oy++) {
        const key = cellKey(cx0 + ox, cy0 + oy);
        if (visited.has(key)) continue;
        visited.add(key);
        const bucket = grid.get(key);
        if (bucket) bucket.push(pw.index);
        else grid.set(key, [pw.index]);
      }
    }
  }
}

function queryWallCandidates(
  grid: ReadonlyMap<number | string, readonly number[]>,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  cellSize: number,
): number[] {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy);
  const seen = new Set<number>();
  const out: number[] = [];
  const collect = (cx: number, cy: number) => {
    const bucket = grid.get(cellKey(cx, cy));
    if (!bucket) return;
    for (const idx of bucket) {
      if (seen.has(idx)) continue;
      seen.add(idx);
      out.push(idx);
    }
  };
  const steps = Math.max(1, Math.ceil(len / (cellSize * 0.5)));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    collect(Math.floor((x0 + t * dx) / cellSize), Math.floor((y0 + t * dy) / cellSize));
  }
  return out;
}

interface PolyBucket<T> {
  readonly cells: Map<number | string, T[]>;
  readonly wide: T[];
}

function createPolyBucket<T>(): PolyBucket<T> {
  return { cells: new Map(), wide: [] };
}

function insertPolyIntoBucket<T>(bucket: PolyBucket<T>, item: T, minX: number, minY: number, maxX: number, maxY: number, cellSize: number): void {
  const c0x = Math.floor(minX / cellSize);
  const c1x = Math.floor(maxX / cellSize);
  const c0y = Math.floor(minY / cellSize);
  const c1y = Math.floor(maxY / cellSize);
  if ((c1x - c0x + 1) * (c1y - c0y + 1) > MAX_POLY_GRID_CELLS) {
    bucket.wide.push(item);
    return;
  }
  for (let cx = c0x; cx <= c1x; cx++) {
    for (let cy = c0y; cy <= c1y; cy++) {
      const key = cellKey(cx, cy);
      const list = bucket.cells.get(key);
      if (list) list.push(item);
      else bucket.cells.set(key, [item]);
    }
  }
}

function queryPolyBucket<T>(bucket: PolyBucket<T> | undefined, pt: Vec2, cellSize: number): T[] {
  if (!bucket) return [];
  const list = bucket.cells.get(cellKey(Math.floor(pt.x / cellSize), Math.floor(pt.y / cellSize)));
  if (!list && bucket.wide.length === 0) return [];
  if (!list) return bucket.wide;
  if (bucket.wide.length === 0) return list;
  return [...list, ...bucket.wide];
}

interface PreparedSpace {
  readonly id: ElementId;
  readonly name: string;
  readonly levelId: string | null;
  readonly outlines: readonly (readonly Vec2[])[];
  readonly boxes: readonly { readonly minX: number; readonly minY: number; readonly maxX: number; readonly maxY: number }[];
  readonly ceilingHeightMm?: number;
  readonly exposedFlag: boolean;
  readonly lowerTexts: readonly string[];
  readonly normTexts: readonly string[];
  readonly isShaft: boolean;
  readonly isServiceSpace: boolean;
}

// Only names and assigned uses describe the routing role. Numbers identify
// the space in a finding, and notes or arbitrary parameter text grant no exemption.
function routingSpaceTraits(area: Space | Room) {
  const use = area.kind === "space" ? area.use : undefined;
  const lowerTexts = [area.name, use?.name, use?.useId].map((s) => s?.trim().toLowerCase() ?? "").filter(Boolean);
  const normTexts = lowerTexts.map(normalizeToken);
  const exposedFlag = !!area.values && Object.entries(area.values).some(([key, value]) => {
    if (value !== true) return false;
    const k = key.toLowerCase();
    return k === "exposed_ceiling" || k === "exposedceiling" || k === "exposed_routing" || (area.kind === "space" && k === "exposed");
  });
  return {
    name: [area.name, area.number].filter((s) => s.trim().length > 0).join(" ") || area.id,
    exposedFlag,
    lowerTexts,
    normTexts,
    isShaft: SHAFT_TOKENS.some((tok) => textMatchesPattern(lowerTexts, normTexts, tok)),
    isServiceSpace: SERVICE_SPACE_TOKENS.some((tok) => textMatchesPattern(lowerTexts, normTexts, tok)),
  };
}

function prepareSpace(space: Space, elements: Readonly<Record<string, BimElement>>): PreparedSpace | null {
  const outlines = spaceOutlines(elements, space).filter((o) => o.length >= 3);
  if (outlines.length === 0) return null;
  const boxes = outlines.map((o) => boxOf(o));
  return {
    id: space.id,
    ...routingSpaceTraits(space),
    levelId: space.levelId ?? null,
    outlines,
    boxes,
    ...(typeof space.ceilingHeightMm === "number" && space.ceilingHeightMm > 0 ? { ceilingHeightMm: space.ceilingHeightMm } : {}),
  };
}

function prepareRoomFallback(room: Room, levels: LevelLookup): PreparedSpace | null {
  if (room.outline.length < 3) return null;
  const box = boxOf(room.outline);
  let levelId: string | null = null;
  if (room.placement?.kind === "area") levelId = room.placement.levelId;
  else if (room.partition?.level) {
    const byId = levels.byId.get(room.partition.level);
    const byName = levels.byName.get(room.partition.level.trim().toLowerCase());
    levelId = byId?.id ?? byName?.id ?? null;
  }
  return {
    id: room.id,
    ...routingSpaceTraits(room),
    levelId,
    outlines: [room.outline],
    boxes: [box],
  };
}

interface PreparedSlab {
  readonly slab: Slab;
  readonly levelId: string | null;
  readonly topZMm: number;
  readonly bottomZMm: number;
  readonly box: { readonly minX: number; readonly minY: number; readonly maxX: number; readonly maxY: number };
}

function prepareSlab(slab: Slab, levels: LevelLookup): PreparedSlab | null {
  if (slab.outline.length < 3) return null;
  let levelId: string | null = null;
  let offsetMm = 0;
  if (slab.placement?.kind === "area") {
    levelId = slab.placement.levelId;
    offsetMm = slab.placement.offsetMm;
  } else if (slab.partition?.level) {
    const lvl = levels.byId.get(slab.partition.level) ?? levels.byName.get(slab.partition.level.trim().toLowerCase());
    levelId = lvl?.id ?? null;
  }
  const lvlZ = (levelId ? levels.byId.get(levelId)?.elevationMm : undefined) ?? levels.singleLevel?.elevationMm ?? 0;
  const topZMm = lvlZ + offsetMm;
  const bottomZMm = topZMm - Math.max(0, slab.thickness);
  return { slab, levelId, topZMm, bottomZMm, box: boxOf(slab.outline) };
}

function selectorOfSegment(seg: RunSegment, elements: Readonly<Record<string, BimElement>>): RoutingZoneSelector {
  const sysEl = elements[seg.systemId];
  const sys: MepSystem | null = sysEl?.kind === "mep_system" ? sysEl : null;
  const serviceRow = sys ? activeServiceRegistry().byId.get(sys.systemKind) : undefined;
  const discipline = serviceRow?.discipline ?? seg.partition?.discipline ?? sys?.partition?.discipline;
  const services: string[] = [];
  if (sys?.systemKind) services.push(sys.systemKind);
  if (serviceRow?.carriedBy && !services.includes(serviceRow.carriedBy)) services.push(serviceRow.carriedBy);
  const systems: string[] = [];
  if (sys) {
    systems.push(sys.systemKind, sys.id);
    if (sys.name) systems.push(sys.name);
  }
  const materials: string[] = [];
  for (const [k, v] of Object.entries(seg.size as Record<string, unknown>)) {
    if ((k === "material" || k === "materialId" || k.endsWith("Type")) && typeof v === "string" && v.trim().length > 0) {
      materials.push(v.trim());
    }
  }
  if (sys?.design?.material && !materials.includes(sys.design.material)) materials.push(sys.design.material);
  if (typeof seg.values?.material === "string" && !materials.includes(seg.values.material)) materials.push(seg.values.material);
  return {
    domain: seg.domain,
    ...(discipline !== undefined ? { discipline } : {}),
    ...(services.length > 0 ? { service: services[0], services } : {}),
    ...(systems.length > 0 ? { system: systems[0], systems } : {}),
    ...(materials.length > 0 ? { material: materials[0], materials } : {}),
    ...(seg.classId !== undefined ? { elementClass: seg.classId } : {}),
  };
}

/**
 * Interval [tLo, tHi] in [0, 1] where linear f(t) = f0 + t * (f1 - f0) lies inside [lo, hi],
 * or null if empty.
 */
function clipLinearInterval(f0: number, f1: number, lo: number, hi: number, tLo: number, tHi: number): [number, number] | null {
  const df = f1 - f0;
  if (Math.abs(df) <= 1e-12) {
    return f0 >= lo && f0 <= hi ? [tLo, tHi] : null;
  }
  let a = (lo - f0) / df;
  let b = (hi - f0) / df;
  if (a > b) {
    const tmp = a;
    a = b;
    b = tmp;
  }
  const nextLo = Math.max(tLo, a);
  const nextHi = Math.min(tHi, b);
  return nextHi >= nextLo ? [nextLo, nextHi] : null;
}

function mergedCoverage(spans: readonly (readonly [number, number])[], joinTolerance = EPS): number {
  if (spans.length === 0) return 0;
  const sorted = [...spans].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let total = 0;
  let curLo = sorted[0]![0];
  let curHi = sorted[0]![1];
  for (let i = 1; i < sorted.length; i++) {
    const [lo, hi] = sorted[i]!;
    if (lo <= curHi + joinTolerance) {
      if (hi > curHi) curHi = hi;
    } else {
      total += curHi - curLo;
      curLo = lo;
      curHi = hi;
    }
  }
  total += curHi - curLo;
  return total;
}

interface WallContainmentHit {
  readonly wall: PreparedWall;
  readonly tLo: number;
  readonly tHi: number;
}

/** Use the same product dimensions and external wrap as the collision envelope.
 * A site-measured bare OD takes precedence over a product size. */
function runFaceInsetMm(seg: RunSegment): number {
  const od = seg.values?.[OUTER_DIAMETER_KEY];
  const size = typeof od === "number" && Number.isFinite(od) && od > 0
    ? { shape: "round" as const, diameter: od } : seg.size;
  const outside = runOuterSize(size, seg.insulation);
  // A flat riser may be rotated in plan. Bound its section in any orientation.
  if ("width" in outside && Math.hypot(seg.end.x - seg.start.x, seg.end.y - seg.start.y) <= VERTICAL_RISER_PLAN_MM) {
    return Math.hypot(outside.width, outside.height) / 2;
  }
  return runSizePlanWidthMm(outside) / 2;
}

/** Only flat, level-resolved walls define a rectangular chase. Never use
 * an imported profile's maximum height or an unresolved level's fallback. */
function chaseLevel(wall: Wall, levels: LevelLookup): Level | undefined {
  if (wall.bodyProfile?.length || !(wall.thickness > 0)) return undefined;
  const line = wall.placement;
  if (line?.kind === "line") {
    const level = levels.byId.get(line.levelId);
    if (!level || line.startOffsetMm !== line.endOffsetMm) return undefined;
    if (line.topLevelId !== undefined) {
      const top = levels.byId.get(line.topLevelId);
      if (!top || top.elevationMm + (line.topOffsetMm ?? 0) <= level.elevationMm + line.startOffsetMm) return undefined;
    }
    return level;
  }
  const id = wall.partition?.level;
  return id ? levels.byId.get(id) ?? levels.byName.get(id.trim().toLowerCase()) : levels.singleLevel ?? undefined;
}

/** A convex prism in the first wall's frame. Both endpoints inside its
 * inset bounds prove containment of the entire straight swept capsule. */
interface PreparedChase {
  readonly origin: PreparedWall;
  readonly opposite: Wall;
  readonly levelId: string;
  readonly sign: number;
  readonly alongMin: number;
  readonly alongMax: number;
  readonly acrossMax: number;
  readonly bottom: number;
  readonly top: number;
  readonly clearanceMm: number;
}

function prepareChase(pair: ServiceChase, walls: ReadonlyMap<string, PreparedWall>, levels: LevelLookup): PreparedChase | null {
  const a = walls.get(pair.wallIds[0]);
  const b = walls.get(pair.wallIds[1]);
  if (!a || !b || a === b) return null;
  const level = chaseLevel(a.wall, levels);
  if (!level || level !== chaseLevel(b.wall, levels)) return null;
  const dx = b.x0 - a.x0;
  const dy = b.y0 - a.y0;
  const offset = dx * a.nx + dy * a.ny;
  // Reject skew in physical units, even on long walls. Allow either direction.
  const drift = b.wx * a.nx + b.wy * a.ny;
  if (Math.abs(drift) > WALL_FACE_ROUNDOFF_MM) return null;
  const acrossMax = Math.abs(offset) - b.halfThickMm;
  const gap = acrossMax - a.halfThickMm;
  if (!(gap > 0 && gap <= pair.maxGapMm + WALL_FACE_ROUNDOFF_MM)) return null;
  const x0 = dx * a.ux + dy * a.uy;
  const x1 = x0 + b.wx * a.ux + b.wy * a.uy;
  const alongMin = Math.max(0, Math.min(x0, x1));
  const alongMax = Math.min(a.lengthMm, Math.max(x0, x1));
  const bottom = Math.max(a.baseZMm, b.baseZMm);
  const top = Math.min(a.topZMm, b.topZMm);
  if (alongMin >= alongMax || bottom >= top) return null;
  return { origin: a, opposite: b.wall, levelId: level.id, sign: Math.sign(offset), alongMin, alongMax,
    acrossMax, bottom, top, clearanceMm: pair.clearanceMm };
}

function inServiceChase(org: Organization, chases: readonly PreparedChase[], seg: RunSegment, z0: number, z1: number): boolean {
  if (seg.flex || (seg.size.shape !== "round" && seg.size.shape !== "pipe")) return false;
  const od = seg.values?.[OUTER_DIAMETER_KEY];
  const measured = typeof od === "number" && Number.isFinite(od) && od > 0;
  if (!measured && seg.size.shape === "pipe" && !pipeDims(seg.size).listed) return false;
  const radius = runFaceInsetMm(seg);
  if (!(radius > 0)) return false;
  return chases.some(chase => {
    if (chase.levelId !== seg.levelId) return false;
    const inset = radius + chase.clearanceMm - WALL_FACE_ROUNDOFF_MM;
    const a = chase.origin;
    const contains = (p: Vec2, z: number) => {
      const dx = p.x - a.x0;
      const dy = p.y - a.y0;
      const along = dx * a.ux + dy * a.uy;
      const across = chase.sign * (dx * a.nx + dy * a.ny);
      return along >= chase.alongMin + inset && along <= chase.alongMax - inset &&
        across >= a.halfThickMm + inset && across <= chase.acrossMax - inset &&
        z >= chase.bottom + inset && z <= chase.top - inset;
    };
    // A future or demolished face cannot close the chase for this entire run.
    return contains(seg.start, z0) && contains(seg.end, z1) &&
      phaseCoversOverlap(org, a.wall, seg) && phaseCoversOverlap(org, chase.opposite, seg);
  });
}

function testSegmentInWall(
  seg: RunSegment,
  sLen: number,
  z0: number,
  z1: number,
  pw: PreparedWall,
  tolMm: number,
  faceInsetMm?: number,
): WallContainmentHit | null {
  // Keep Z and plan coverage on the same directed segment parameter so
  // successive wall heights can cover a riser without hiding an exposed end.
  const zTol = faceInsetMm === undefined ? WALL_VERTICAL_TOL_MM : 0;
  const zRange = clipLinearInterval(z0, z1, pw.baseZMm - zTol, pw.topZMm + zTol, 0, 1);
  if (!zRange || zRange[1] <= zRange[0]) return null;

  const cavityHalf = faceInsetMm === undefined ? pw.halfThickMm + tolMm : pw.halfThickMm - faceInsetMm + WALL_FACE_ROUNDOFF_MM;
  // A reversed interval would be sorted by clipLinearInterval and appear to fit.
  if (cavityHalf < 0) return null;

  // Vertical riser / drop inside a wall cavity.
  const riser = sLen <= VERTICAL_RISER_PLAN_MM;
  if (riser && faceInsetMm === undefined) {
    const mx = (seg.start.x + seg.end.x) / 2;
    const my = (seg.start.y + seg.end.y) / 2;
    const along = (mx - pw.x0) * pw.ux + (my - pw.y0) * pw.uy;
    const perpDist = Math.abs((mx - pw.x0) * pw.nx + (my - pw.y0) * pw.ny);
    if (along >= -tolMm && along <= pw.lengthMm + tolMm && perpDist <= cavityHalf) {
      return { wall: pw, tLo: zRange[0], tHi: zRange[1] };
    }
    return null;
  }

  // Horizontal / sloped run: distinguish parallel embedded run vs perpendicular crossing/penetration.
  const sx = seg.end.x - seg.start.x;
  const sy = seg.end.y - seg.start.y;
  if (!riser && Math.abs(sx * pw.ux + sy * pw.uy) < sLen * PARALLEL_COS_THRESHOLD) return null;

  const a0 = (seg.start.x - pw.x0) * pw.ux + (seg.start.y - pw.y0) * pw.uy;
  const a1 = (seg.end.x - pw.x0) * pw.ux + (seg.end.y - pw.y0) * pw.uy;
  const p0 = (seg.start.x - pw.x0) * pw.nx + (seg.start.y - pw.y0) * pw.ny;
  const p1 = (seg.end.x - pw.x0) * pw.nx + (seg.end.y - pw.y0) * pw.ny;

  const perpRange = clipLinearInterval(p0, p1, -cavityHalf, cavityHalf, zRange[0], zRange[1]);
  if (!perpRange) return null;
  const fullRange = clipLinearInterval(a0, a1, -tolMm, pw.lengthMm + tolMm, perpRange[0], perpRange[1]);
  if (!fullRange) return null;

  const [tLo, tHi] = fullRange;
  const coveredLenMm = (tHi - tLo) * sLen;
  const minEmbedLen = Math.min(sLen * 0.5, Math.max(pw.halfThickMm * 2 * 1.5, 150));
  if (faceInsetMm === undefined && coveredLenMm + EPS < minEmbedLen) return null;

  return { wall: pw, tLo, tHi };
}

function zoneWords(zone: DetectedRoutingZone): string {
  return zone.replace(/_/g, " ");
}

/**
 * Evaluate active spatial containment & routing-zone policy rules across matching
 * `run_segment` elements using O(N) uniform 2D spatial grids over walls, ceilings,
 * slabs and spaces. Returns immediately with zero cost when no rules are configured.
 */
export function evaluateRoutingZones(model: ModelState, options: EvaluateRoutingZonesOptions = {}): RoutingZoneReport {
  return withModelStatePacks(model, () => {
    const allActive = activeRoutingZoneRules(model, {
      ...(options.rules ? { project: options.rules } : {}),
      ...(options.firmRules ? { firm: options.firmRules } : {}),
      ...(options.addonRules ? { addon: options.addonRules } : {}),
    });
    const ruleIdFilter = options.onlyRuleIds && options.onlyRuleIds.length > 0 ? new Set(options.onlyRuleIds) : null;
    const activeRules = ruleIdFilter ? allActive.filter((r) => ruleIdFilter.has(r.rule.id)) : allActive;
    if (activeRules.length === 0) {
      return { ruleCount: 0, checkedSegments: 0, violations: [] };
    }

    const domainFilter = options.domains && options.domains.length > 0 ? new Set(options.domains) : null;
    const segIdFilter = options.segmentIds && options.segmentIds.length > 0 ? new Set(options.segmentIds) : null;

    // Gather matching run segments using indexed kind lookup (never a full-model scan).
    const allSegments = elementsOfKind(model.elements, "run_segment");
    const boundSegments: Array<{ readonly seg: RunSegment; readonly rules: readonly ResolvedRoutingZoneRule[] }> = [];
    for (const seg of allSegments) {
      if ("deleted" in seg && (seg as { deleted?: boolean }).deleted) continue;
      if (domainFilter && !domainFilter.has(seg.domain)) continue;
      if (segIdFilter && !segIdFilter.has(seg.id)) continue;
      const selector = selectorOfSegment(seg, model.elements);
      const matched: Array<ResolvedRoutingZoneRule & { readonly order: number }> = [];
      for (let i = 0; i < activeRules.length; i++) {
        const entry = activeRules[i]!;
        const spec = matchRoutingZoneAppliesTo(entry.rule, selector);
        if (spec === null) continue;
        matched.push({ rule: entry.rule, layer: entry.layer, replaces: entry.replaces, specificity: spec, order: i });
      }
      if (matched.length === 0) continue;
      matched.sort((a, b) => b.specificity - a.specificity || a.order - b.order);
      boundSegments.push({ seg, rules: matched.map(({ order: _o, ...r }) => r) });
    }

    if (boundSegments.length === 0) {
      return { ruleCount: activeRules.length, checkedSegments: 0, violations: [] };
    }

    const cellSize = options.cellSizeMm !== undefined && options.cellSizeMm > 0 ? options.cellSizeMm : DEFAULT_CELL_SIZE_MM;
    const levels = buildLevelLookup(model.elements);

    // Determine max wall tolerance needed across active rules for grid inflation.
    let maxWallTol = DEFAULT_WALL_CAVITY_TOLERANCE_MM;
    for (const r of activeRules) {
      const tol = r.rule.wallCavityToleranceMm ?? DEFAULT_WALL_CAVITY_TOLERANCE_MM;
      if (tol > maxWallTol) maxWallTol = tol;
    }

    // Resolve only named pairs once per evaluation. Never search combinations of nearby walls.
    const pairs = new Map<string, readonly ServiceChase[]>();
    const chaseWalls = new Map<string, PreparedWall>();
    const chaseIds = new Set<string>();
    for (const { rule } of activeRules) {
      if (!rule.allowedZones.includes("service_chase")) continue;
      const parsed = serviceChasesSchema.safeParse(rule.serviceChases);
      if (!parsed.success) continue;
      pairs.set(rule.id, parsed.data);
      for (const pair of parsed.data) for (const id of pair.wallIds) chaseIds.add(id);
    }

    // 1. Uniform 2D spatial grid over active walls.
    const preparedWalls: PreparedWall[] = [];
    const wallGrid = new Map<number | string, number[]>();
    for (const wall of elementsOfKind(model.elements, "wall")) {
      if ("deleted" in wall && (wall as { deleted?: boolean }).deleted) continue;
      const wx = wall.end.x - wall.start.x;
      const wy = wall.end.y - wall.start.y;
      const len = Math.hypot(wx, wy);
      if (len < 1e-3) continue;
      const ux = wx / len;
      const uy = wy / len;
      const { baseZMm, topZMm } = wallVerticalRangeMm(wall, levels);
      const halfThickMm = Math.max(0, wall.thickness) / 2;
      const typeEl = elementTypeOf(model.elements, wall);
      const wallName = wall.wallType || typeEl?.name || wall.id;
      const pw: PreparedWall = {
        index: preparedWalls.length,
        wall,
        name: wallName,
        x0: wall.start.x,
        y0: wall.start.y,
        x1: wall.end.x,
        y1: wall.end.y,
        wx,
        wy,
        lengthMm: len,
        ux,
        uy,
        nx: -uy,
        ny: ux,
        halfThickMm,
        baseZMm,
        topZMm,
        minX: Math.min(wall.start.x, wall.end.x),
        maxX: Math.max(wall.start.x, wall.end.x),
        minY: Math.min(wall.start.y, wall.end.y),
        maxY: Math.max(wall.start.y, wall.end.y),
        tagsLower: null,
        tagsNorm: null,
      };
      preparedWalls.push(pw);
      if (chaseIds.size && chaseIds.has(wall.id)) chaseWalls.set(wall.id, pw);
      insertWallIntoGrid(wallGrid, pw, halfThickMm + maxWallTol, cellSize);
    }

    const org = organizationOf(model);
    const chasesByRule = new Map<string, PreparedChase[]>();
    for (const [id, specs] of pairs) {
      const chases = specs.map(pair => prepareChase(pair, chaseWalls, levels)).filter(c => c !== null);
      if (chases.length) chasesByRule.set(id, chases);
    }

    // 2. Per-level 2D spatial grid over active ceilings.
    const ceilingBuckets = new Map<string, PolyBucket<{ readonly ceiling: Ceiling; readonly box: { readonly minX: number; readonly minY: number; readonly maxX: number; readonly maxY: number } }>>();
    for (const ceiling of elementsOfKind(model.elements, "ceiling")) {
      if ("deleted" in ceiling && (ceiling as { deleted?: boolean }).deleted) continue;
      if (ceiling.outline.length < 3) continue;
      const b = boxOf(ceiling.outline);
      let bucket = ceilingBuckets.get(ceiling.levelId);
      if (!bucket) {
        bucket = createPolyBucket();
        ceilingBuckets.set(ceiling.levelId, bucket);
      }
      insertPolyIntoBucket(bucket, { ceiling, box: b }, b.minX, b.minY, b.maxX, b.maxY, cellSize);
    }

    // 3. Per-level 2D spatial grid over active slabs.
    const slabBuckets = new Map<string, PolyBucket<PreparedSlab>>();
    const UNTYPED_LEVEL = "*";
    for (const slab of elementsOfKind(model.elements, "slab")) {
      if ("deleted" in slab && (slab as { deleted?: boolean }).deleted) continue;
      const ps = prepareSlab(slab, levels);
      if (!ps) continue;
      const lvlKey = ps.levelId ?? UNTYPED_LEVEL;
      let bucket = slabBuckets.get(lvlKey);
      if (!bucket) {
        bucket = createPolyBucket();
        slabBuckets.set(lvlKey, bucket);
      }
      insertPolyIntoBucket(bucket, ps, ps.box.minX, ps.box.minY, ps.box.maxX, ps.box.maxY, cellSize);
    }

    // 4. Per-level 2D spatial grid over active spaces (and fallback rooms).
    const spaceBuckets = new Map<string, PolyBucket<PreparedSpace>>();
    const roomBuckets = new Map<string, PolyBucket<PreparedSpace>>();
    for (const space of elementsOfKind(model.elements, "space")) {
      if ("deleted" in space && (space as { deleted?: boolean }).deleted) continue;
      const ps = prepareSpace(space, model.elements);
      if (!ps) continue;
      const lvlKey = ps.levelId ?? UNTYPED_LEVEL;
      let bucket = spaceBuckets.get(lvlKey);
      if (!bucket) {
        bucket = createPolyBucket();
        spaceBuckets.set(lvlKey, bucket);
      }
      for (const b of ps.boxes) insertPolyIntoBucket(bucket, ps, b.minX, b.minY, b.maxX, b.maxY, cellSize);
    }
    for (const room of elementsOfKind(model.elements, "room")) {
      if ("deleted" in room && (room as { deleted?: boolean }).deleted) continue;
      const pr = prepareRoomFallback(room, levels);
      if (!pr) continue;
      const lvlKey = pr.levelId ?? UNTYPED_LEVEL;
      let bucket = roomBuckets.get(lvlKey);
      if (!bucket) {
        bucket = createPolyBucket();
        roomBuckets.set(lvlKey, bucket);
      }
      for (const b of pr.boxes) insertPolyIntoBucket(bucket, pr, b.minX, b.minY, b.maxX, b.maxY, cellSize);
    }

    const findEnclosingSpace = (levelId: string, pt: Vec2): PreparedSpace | null => {
      const checkBucket = (map: Map<string, PolyBucket<PreparedSpace>>, key: string): PreparedSpace | null => {
        const candidates = queryPolyBucket(map.get(key), pt, cellSize);
        for (const ps of candidates) {
          for (let i = 0; i < ps.outlines.length; i++) {
            const b = ps.boxes[i]!;
            if (pt.x < b.minX - EPS || pt.x > b.maxX + EPS || pt.y < b.minY - EPS || pt.y > b.maxY + EPS) continue;
            if (containsPoint(ps.outlines[i]!, pt)) return ps;
          }
        }
        return null;
      };
      return (
        checkBucket(spaceBuckets, levelId) ??
        checkBucket(spaceBuckets, UNTYPED_LEVEL) ??
        checkBucket(roomBuckets, levelId) ??
        checkBucket(roomBuckets, UNTYPED_LEVEL)
      );
    };

    const ceilingInfoAt = (levelId: string, levelZ: number, pt: Vec2): { readonly ceilingZMm: number | null; readonly openToStructure: boolean } => {
      const candidates = queryPolyBucket(ceilingBuckets.get(levelId), pt, cellSize);
      let lowestZ: number | null = null;
      let openToStructure = false;
      for (const item of candidates) {
        const b = item.box;
        if (pt.x < b.minX - EPS || pt.x > b.maxX + EPS || pt.y < b.minY - EPS || pt.y > b.maxY + EPS) continue;
        if (!ceilingCovers(item.ceiling, pt)) continue;
        const role = ceilingRoleId(item.ceiling);
        if (role === "open_to_structure") {
          openToStructure = true;
          continue;
        }
        const z = levelZ + ceilingHeightAtPoint(item.ceiling, pt);
        if (lowestZ === null || z < lowestZ) lowestZ = z;
      }
      return { ceilingZMm: lowestZ, openToStructure };
    };

    const isBelowSameLevelSlab = (levelId: string, levelZ: number, pt: Vec2, z: number): boolean => {
      if (z < levelZ - 1) return true;
      for (const key of [levelId, UNTYPED_LEVEL]) {
        const candidates = queryPolyBucket(slabBuckets.get(key), pt, cellSize);
        for (const ps of candidates) {
          if (ps.levelId !== null && ps.levelId !== levelId) continue;
          if (ps.topZMm > levelZ + 1_000) continue;
          const b = ps.box;
          if (pt.x < b.minX - EPS || pt.x > b.maxX + EPS || pt.y < b.minY - EPS || pt.y > b.maxY + EPS) continue;
          if (containsPoint(ps.slab.outline, pt) && z <= ps.bottomZMm + 1) return true;
        }
      }
      return false;
    };

    const violations: RoutingZoneViolation[] = [];

    for (const { seg, rules } of boundSegments) {
      const odMm = segmentOuterDiameterMm(seg);
      const z0 = segmentCenterlineZMm(seg, 0, model.elements, odMm);
      const z1 = segmentCenterlineZMm(seg, 1, model.elements, odMm);
      const segMidZ = (z0 + z1) / 2;
      const levelZ = segmentLevelElevationMm(model.elements, seg);
      const sLen = Math.hypot(seg.end.x - seg.start.x, seg.end.y - seg.start.y);
      const mid: Vec2 = { x: (seg.start.x + seg.end.x) / 2, y: (seg.start.y + seg.end.y) / 2 };

      const candidateWallIndices = queryWallCandidates(wallGrid, seg.start.x, seg.start.y, seg.end.x, seg.end.y, cellSize);
      // A run may cross rooms or change elevation. Reuse the same local observations across rules.
      const sampleAt = (pt: Vec2, z: number) => {
        const space = findEnclosingSpace(seg.levelId, pt);
        const { ceilingZMm, openToStructure } = ceilingInfoAt(seg.levelId, levelZ, pt);
        const height = space?.ceilingHeightMm;
        return {
          z, space, openToStructure,
          ceilingZ: ceilingZMm ?? (height === undefined ? null : levelZ + height),
          openWithoutCeiling: openToStructure && ceilingZMm === null,
          underSlab: isBelowSameLevelSlab(seg.levelId, levelZ, pt, z),
        };
      };
      const middle = sampleAt(mid, segMidZ);
      const samples = [middle, sampleAt(seg.start, z0), sampleAt(seg.end, z1)];

      let faceInset: number | undefined;
      for (const resolved of rules) {
        const rule = resolved.rule;
        const chases = chasesByRule.get(rule.id);
        const fitsChase = chases && inServiceChase(org, chases, seg, z0, z1);
        // A cavity's centerline tolerance can extend into a clear chase. Use
        // the actual wall faces there, preserving tolerant fallback when a
        // separate cavity option is needed and allowed.
        const exactEmbed = fitsChase || (chases && !rule.allowedZones.includes("wall_cavity"));
        const wallTol = rule.wallCavityToleranceMm ?? DEFAULT_WALL_CAVITY_TOLERANCE_MM;

        // The legacy embed test still catches prohibited walls when a run is
        // too wide. Every additional span used for strict coverage must also
        // pass the prohibitions, even when shorter than the legacy threshold.
        const wallHits: WallContainmentHit[] = [];
        // A short embed in a third wall may prohibit a chase, but cannot grant
        // tolerant wall_cavity coverage or count twice under strict face checks.
        const chaseHits: WallContainmentHit[] | undefined = chases && rule.disallowedWallTags?.length ? [] : undefined;
        const faceSpans: [number, number][] | undefined = rule.wallFaceClearanceMm === undefined ? undefined : [];
        for (const wIdx of candidateWallIndices) {
          const pw = preparedWalls[wIdx]!;
          if (chases && !phasesCoexist(org, pw.wall, seg)) continue;
          const hit = exactEmbed
            ? testSegmentInWall(seg, sLen, z0, z1, pw, 0, 0)
            : testSegmentInWall(seg, sLen, z0, z1, pw, wallTol);
          if (hit) wallHits.push(hit);
          if (chaseHits) {
            const embed = hit ?? (exactEmbed ? null : testSegmentInWall(seg, sLen, z0, z1, pw, 0, 0));
            if (embed && embed.tHi > embed.tLo) chaseHits.push(embed);
          }
          if (faceSpans && rule.wallFaceClearanceMm !== undefined) {
            faceInset ??= runFaceInsetMm(seg);
            const fit = testSegmentInWall(seg, sLen, z0, z1, pw, 0, faceInset + rule.wallFaceClearanceMm);
            if (!fit || fit.tHi <= fit.tLo) continue; // A single point grants no coverage.
            faceSpans.push([fit.tLo, fit.tHi]);
            if (!hit) wallHits.push(fit);
          }
        }

        // Check disallowed wall tags first (embedded parallel runs in CMU/concrete/shear/unsleeved rated walls).
        let disallowedViolationEmitted = false;
        const embeds = chaseHits ?? wallHits;
        if (embeds.length > 0 && rule.disallowedWallTags && rule.disallowedWallTags.length > 0) {
          for (const hit of embeds) {
            const matchedTag = matchDisallowedWallTag(hit.wall, seg, rule.disallowedWallTags, model.elements);
            if (!matchedTag) continue;
            disallowedViolationEmitted = true;
            violations.push({
              code: "routing_zone_disallowed_wall",
              severity: rule.severity,
              ruleId: rule.id,
              ruleLabel: rule.label,
              layer: resolved.layer,
              citation: rule.citation,
              elementIds: [seg.id, hit.wall.wall.id],
              segmentId: seg.id,
              domain: seg.domain,
              zoneDetected: "wall_cavity",
              allowedZones: rule.allowedZones,
              wallId: hit.wall.wall.id,
              wallName: hit.wall.name,
              matchedWallTag: matchedTag,
              ...(middle.space ? { spaceId: middle.space.id, spaceName: middle.space.name } : {}),
              message: `Run ${seg.id} is embedded in disallowed wall ${hit.wall.wall.id} ("${hit.wall.name}", matched "${matchedTag}") under "${rule.label}" (${rule.citation.source}). Reroute outside this wall or into an allowed zone (${rule.allowedZones.map(zoneWords).join(", ")}).`,
            });
          }
        }
        if (disallowedViolationEmitted) continue;

        // Exempt only the part of the run inside the exempt space. A wall prohibition still wins.
        const required = samples.filter(({ space, openToStructure }) => {
          if (space?.exposedFlag) return false;
          return !rule.exemptSpacePatterns?.some((pat) =>
            (space !== null && textMatchesPattern(space.lowerTexts, space.normTexts, pat)) ||
            (openToStructure && normalizeToken(pat) === "exposed"),
          );
        });
        if (required.length === 0) continue;

        // Classify all zones satisfied by this segment.
        const zonesDetected: RoutingZoneKind[] = [];
        if (faceSpans) {
          // Spans are normalized. Bound roundoff in physical units at seams
          // and ends, even on long runs and plumb risers with no plan length.
          const tTol = WALL_FACE_ROUNDOFF_MM / Math.max(1, Math.hypot(sLen, z1 - z0));
          if (mergedCoverage(faceSpans, tTol) >= 1 - tTol) zonesDetected.push("wall_cavity");
        } else if (wallHits.length > 0) {
          const coverage = mergedCoverage(wallHits.map((h) => [h.tLo, h.tHi] as const));
          if (coverage >= 0.85) zonesDetected.push("wall_cavity");
        }
        if (fitsChase) zonesDetected.push("service_chase");
        if (required.every((sample) => sample.underSlab)) zonesDetected.push("under_slab");

        // An explicit opening precludes fallback plenum heights unless a real ceiling covers this point.
        const fallbackZ = rule.plenumClearanceMm === undefined ? null : levelZ + rule.plenumClearanceMm;
        if (required.every(({ z, ceilingZ, openWithoutCeiling }) => {
          const threshold = ceilingZ ?? fallbackZ;
          return !openWithoutCeiling && threshold !== null && z >= threshold - 1;
        })) {
          zonesDetected.push("ceiling_plenum");
        }
        if (required.every(({ space }) => space?.isShaft)) zonesDetected.push("shaft");
        if (required.every(({ space }) => space?.isServiceSpace)) zonesDetected.push("service_space");
        if (zonesDetected.some((z) => rule.allowedZones.includes(z))) continue;

        const primaryDetected: DetectedRoutingZone = zonesDetected[0] ?? "exposed";
        // Point to the occupied end when the midpoint itself is in a permitted shaft or service area.
        const space = (required.find(({ space: local }) =>
          !(local?.isServiceSpace && rule.allowedZones.includes("service_space")) &&
          !(local?.isShaft && rule.allowedZones.includes("shaft")),
        ) ?? required[0]!).space;
        const whereText = space ? ` in "${space.name}"` : "";
        violations.push({
          code: "routing_zone_violation",
          severity: rule.severity,
          ruleId: rule.id,
          ruleLabel: rule.label,
          layer: resolved.layer,
          citation: rule.citation,
          elementIds: [seg.id],
          segmentId: seg.id,
          domain: seg.domain,
          zoneDetected: primaryDetected,
          allowedZones: rule.allowedZones,
          ...(space ? { spaceId: space.id, spaceName: space.name } : {}),
          message: `Run ${seg.id} is ${zoneWords(primaryDetected)}${whereText}, violating "${rule.label}" (${rule.citation.source}); allowed zones: ${rule.allowedZones.map(zoneWords).join(", ")}.`,
        });
      }
    }

    return {
      ruleCount: activeRules.length,
      checkedSegments: boundSegments.length,
      violations,
    };
  });
}

// ------------------------------------------------------------------ FINDING_SOURCE_POINT integration

export const ROUTING_ZONE_FINDING_KIND = "routing_zone";
export const ROUTING_ZONE_FINDING_VERSION = "1";

const FINDING_SEVERITY: Readonly<Record<RoutingZoneSeverity, FindingSeverity>> = {
  error: "blocking",
  warning: "warning",
  info: "info",
};

const STRUCTURAL_OR_POLICY_KINDS: ReadonlySet<string> = new Set([
  "organization",
  "wall",
  "ceiling",
  "slab",
  "space",
  "room",
  "level",
  "mep_system",
  "element_type",
]);

/** Map one routing-zone violation onto the finding ledger's read shape (`FindingRef`). */
export function routingZoneViolationFindingRef(v: RoutingZoneViolation, model: ModelState, lineageId: string): FindingRef {
  return {
    id: findingRefId(ROUTING_ZONE_FINDING_KIND, localFindingId(v.ruleId, v.elementIds)),
    source: { kind: ROUTING_ZONE_FINDING_KIND, id: v.ruleId, version: ROUTING_ZONE_FINDING_VERSION },
    severity: FINDING_SEVERITY[v.severity],
    subjects: findingSubjects(v.elementIds),
    lineageId,
    revision: model.revision,
    words: findingWords(v.message),
  };
}

function findingRefsFromReport(report: RoutingZoneReport, model: ModelState, lineageId: string): FindingRef[] {
  const out: FindingRef[] = [];
  const seen = new Set<string>();
  for (const v of report.violations) {
    const ref = routingZoneViolationFindingRef(v, model, lineageId);
    if (seen.has(ref.id)) continue;
    seen.add(ref.id);
    out.push(ref);
  }
  return out;
}

/**
 * Built-in `FINDING_SOURCE_POINT` row for spatial containment & routing-zone rules.
 * Runs with zero cost when no rules are configured; updates incrementally when only
 * `run_segment` records change.
 */
export const ROUTING_ZONE_FINDING_SOURCE: FindingSourceRow = {
  id: ROUTING_ZONE_FINDING_KIND,
  label: "Spatial containment and routing-zone rules",
  all(ctx: FindingReadContext): readonly FindingRef[] {
    if (activeRoutingZoneRules(ctx.model).length === 0) return [];
    return findingRefsFromReport(evaluateRoutingZones(ctx.model), ctx.model, ctx.lineageId);
  },
  changed(ctx: FindingChangeContext): FindingChange | null | "reread" {
    if (ctx.changedIds.length === 0) return null;
    let reread = false;
    const changedSegments: string[] = [];
    for (const id of ctx.changedIds) {
      const afterKind = ctx.model.elements[id]?.kind;
      const beforeKind = ctx.previous.elements[id]?.kind;
      if ((afterKind && STRUCTURAL_OR_POLICY_KINDS.has(afterKind)) || (beforeKind && STRUCTURAL_OR_POLICY_KINDS.has(beforeKind))) {
        reread = true;
        break;
      }
      if (afterKind === "run_segment" || beforeKind === "run_segment") {
        changedSegments.push(id);
      }
    }
    if (!reread && changedSegments.length === 0) return null;
    const hasRulesNow = activeRoutingZoneRules(ctx.model).length > 0;
    if (!hasRulesNow && ctx.current.size === 0) return null;
    if (reread || !hasRulesNow) return "reread";
    const report = evaluateRoutingZones(ctx.model, { segmentIds: changedSegments });
    const put = findingRefsFromReport(report, ctx.model, ctx.lineageId);
    const retire = ctx.touching(changedSegments).map((f) => f.id);
    if (retire.length === 0 && put.length === 0) return null;
    return { retire, put };
  },
};
