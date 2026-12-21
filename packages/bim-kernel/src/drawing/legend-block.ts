import type { LegendGroupBy, LegendRiseDropKind, LegendSortBy, LegendTableSpec } from "../blocks/table-spec";
import type { RenderedBlock } from "../blocks/types";
import { activeCategoryRegistry, viewCategoryOfPartCategory } from "../categories/registry";
import { disciplineCovers } from "../disciplines/registry";
import type { DrawingItem } from "../documents";
import { PART_CATEGORY_CLASSES } from "../registry/builtin";
import { activeClassRegistry } from "../registry/index";
import { systemLineCode, systemStyle, type SystemStyle } from "../routing/system-graphics";
import type { MepSystem, RunSegment } from "../routing/types";
import { activeServiceRegistry, serviceById } from "../services/registry";
import { DEFAULT_SETTINGS, asRevision, type BimElement, type ElementId, type ModelState, type PartInstance, type Vec2 } from "../types";
import { arcPolyline, resolvePartPlan } from "./part-outline";
import { classifyRiseDrop, drawRiseDropSymbol, isSingleLineRun, type RiseDropKind } from "./runs";
import type { Pen, Primitive } from "./sheet";
import { estimateTextWidthMm } from "./table-blocks";
import {
  pushTableOuterBorder,
  resolveTableDividerPen,
  resolveTableHeaderGrey,
  type SheetTableBorder,
  type SheetTableDivider,
  type SheetTableGraphics,
  type SheetTableHeaderFill,
  type SheetTableTitleAlign,
} from "./table-graphics";

type PartTypeElement = Extract<BimElement, { kind: "part_type" }>;

/**
 * Live model-driven Legend block — 100% data-driven and discipline-neutral.
 *
 * Supports:
 * - `discipline`: optional registered discipline id filter (absent = whole model)
 * - `includeSystems`: `true` (default), `false`, or explicit list of system ids / service kinds
 * - `includeParts`: `true` (default) or `false`
 * - `includeCategories` / `excludeCategories`: part / view / class category filters
 * - `showQuantities`: optional live instance counts (default `false`)
 * - `groupBy`: `"section" | "category" | "system" | "none"` (default `"section"`)
 * - `sortBy`: `"name" | "mark" | "category" | "quantity"` (default `"name"`)
 * - `showDescriptions`: show full type descriptions vs. compact mark/code (default `true`)
 * - `lineSeparator`: `"solid" | "hairline" | "none"` (default `"hairline"`)
 * - `columns`: `1 | 2` (default `2` when both sections are active, else `1`)
 * - `monochromeLines`: black-ink line samples matching monochrome drawings (default: uses explicit colour overrides only)
 */

export interface LegendSystemEntry {
  readonly systemId: ElementId;
  readonly systemKind: string;
  readonly name: string;
  readonly serviceLabel: string;
  readonly style: SystemStyle;
  readonly lineCode: string | undefined;
  readonly segmentCount: number;
}

export interface LegendPartEntry {
  readonly typeId: ElementId;
  readonly typeMark: string;
  readonly typeName: string;
  readonly family: string;
  readonly category: string;
  readonly categoryLabel: string;
  readonly primaryService: string;
  readonly count: number;
  readonly samplePart: PartInstance;
  readonly partType: PartTypeElement;
}

export interface LegendRiseDropEntry {
  readonly kind: RiseDropKind;
  readonly shape: "round" | "rect";
  readonly singleLine: boolean;
  readonly label: string;
  readonly count: number;
}

export interface LegendSnapshotData {
  readonly systems: readonly LegendSystemEntry[];
  readonly riseDrops: readonly LegendRiseDropEntry[];
  readonly parts: readonly LegendPartEntry[];
  readonly dependsOn: readonly ElementId[];
}

const RISE_DROP_ORDER: readonly RiseDropKind[] = ["elbow_up", "elbow_down", "tee_up", "tee_down", "up_and_down"];

const RISE_DROP_LABELS: Readonly<Record<RiseDropKind, string>> = {
  elbow_up: "Turn Up / Rise",
  elbow_down: "Turn Down / Drop",
  tee_up: "Tee / Branch Up",
  tee_down: "Tee / Branch Down",
  up_and_down: "Through Riser (Up & Down)",
};

function riseDropsEnabled(spec: LegendTableSpec): boolean {
  if (spec.includeRiseDrop === false) return false;
  if (Array.isArray(spec.includeRiseDrop)) return spec.includeRiseDrop.length > 0;
  return spec.includeRiseDrop === true || systemsEnabled(spec);
}

function sizeIsRect(size: RunSegment["size"] | undefined): boolean {
  return Boolean(size && "width" in size && "height" in size);
}

function resolveRiseDropSingleLine(
  spec: LegendTableSpec,
  domain: RunSegment["domain"],
  size: RunSegment["size"] | undefined,
  shape: "round" | "rect",
): boolean {
  if (shape === "rect") return false;
  if (spec.riseDropDetail === "single_line") return true;
  if (spec.riseDropDetail === "double_line") return false;
  return isSingleLineRun(domain, size, "medium", null);
}

function matchesDiscipline(filter: string | undefined, candidate: string | undefined): boolean {
  if (!filter) return true;
  if (!candidate) return false;
  if (filter.toLowerCase() === candidate.toLowerCase()) return true;
  return disciplineCovers(filter, candidate);
}

function systemDiscipline(sys: MepSystem, segmentDisciplines: ReadonlyMap<string, string>): string | undefined {
  const svcDisc = serviceById(sys.systemKind, activeServiceRegistry())?.discipline;
  if (svcDisc && svcDisc !== "general") return svcDisc;
  const own = sys.partition?.discipline;
  if (own && own !== "general") return own;
  return segmentDisciplines.get(sys.id) ?? svcDisc ?? own;
}

function partDiscipline(part: PartInstance, partType: PartTypeElement): string | undefined {
  if (part.classId) {
    const instClsDisc = activeClassRegistry().getClass(part.classId)?.discipline;
    if (instClsDisc && instClsDisc !== "general") return instClsDisc;
  }
  const own = part.partition?.discipline;
  if (own && own !== "general") return own;
  const clsId = PART_CATEGORY_CLASSES[partType.definition.category];
  if (clsId) {
    const clsDisc = activeClassRegistry().getClass(clsId)?.discipline;
    if (clsDisc && clsDisc !== "general") return clsDisc;
  }
  const viewCat = viewCategoryOfPartCategory(partType.definition.category);
  const catDisc = viewCat === null ? undefined : activeCategoryRegistry().get(viewCat)?.discipline;
  if (catDisc && catDisc !== "general") return catDisc;
  return own;
}

function partCategoryTokens(part: PartInstance, partType: PartTypeElement): ReadonlySet<string> {
  const tokens = new Set<string>();
  const defCat = partType.definition.category;
  if (defCat) tokens.add(defCat.toLowerCase());
  const viewCat = viewCategoryOfPartCategory(defCat);
  if (viewCat !== null) tokens.add(viewCat.toLowerCase());
  if (part.classId) tokens.add(part.classId.toLowerCase());
  const clsId = PART_CATEGORY_CLASSES[defCat];
  if (clsId) tokens.add(clsId.toLowerCase());
  const fam = partType.definition.familyName?.trim();
  if (fam) tokens.add(fam.toLowerCase());
  const catLbl = partCategoryLabel(part, partType).trim();
  if (catLbl) tokens.add(catLbl.toLowerCase());
  return tokens;
}

function partCategoryLabel(part: PartInstance, partType: PartTypeElement): string {
  if (part.classId) {
    const label = activeClassRegistry().getClass(part.classId)?.label;
    if (label) return label;
  }
  const viewCat = viewCategoryOfPartCategory(partType.definition.category);
  const clsId = PART_CATEGORY_CLASSES[partType.definition.category];
  const catLabel = viewCat === null ? (clsId ? activeClassRegistry().getClass(clsId)?.label : undefined) : activeCategoryRegistry().get(viewCat)?.label;
  if (catLabel) return catLabel;
  return partType.definition.category.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function partPrimaryService(partType: PartTypeElement): string {
  const connectors = partType.definition.connectors;
  if (connectors && connectors.length > 0) {
    const svcReg = activeServiceRegistry();
    for (const c of connectors) {
      if ("systemKind" in c && typeof c.systemKind === "string" && c.systemKind) {
        return serviceById(c.systemKind, svcReg)?.label ?? c.systemKind.replace(/_/g, " ");
      }
    }
  }
  return "General";
}

function systemsEnabled(spec: LegendTableSpec): boolean {
  if (spec.includeSystems === false) return false;
  if (Array.isArray(spec.includeSystems) && spec.includeSystems.length === 0) return false;
  return true;
}

function matchesSystemFilter(filter: LegendTableSpec["includeSystems"], sys: MepSystem): boolean {
  if (filter === undefined || filter === true) return true;
  if (filter === false) return false;
  const set = new Set(filter.map((v) => v.trim().toLowerCase()));
  return set.has(sys.id.toLowerCase()) || set.has(sys.systemKind.toLowerCase()) || set.has(sys.name.trim().toLowerCase());
}

function compareSystems(a: LegendSystemEntry, b: LegendSystemEntry, sortBy: LegendSortBy): number {
  switch (sortBy) {
    case "mark":
      return (a.lineCode ?? a.name).localeCompare(b.lineCode ?? b.name) || a.name.localeCompare(b.name);
    case "category":
      return a.serviceLabel.localeCompare(b.serviceLabel) || a.name.localeCompare(b.name);
    case "quantity":
      return b.segmentCount - a.segmentCount || a.name.localeCompare(b.name);
    case "name":
    default:
      return a.name.localeCompare(b.name) || a.systemId.localeCompare(b.systemId);
  }
}

function compareParts(a: LegendPartEntry, b: LegendPartEntry, sortBy: LegendSortBy): number {
  switch (sortBy) {
    case "mark":
      return (a.typeMark || a.typeName).localeCompare(b.typeMark || b.typeName, "en-US", { numeric: true }) || a.typeName.localeCompare(b.typeName);
    case "category":
      return a.categoryLabel.localeCompare(b.categoryLabel) || a.typeName.localeCompare(b.typeName);
    case "quantity":
      return b.count - a.count || a.typeName.localeCompare(b.typeName);
    case "name":
    default:
      return a.family.localeCompare(b.family) || a.typeMark.localeCompare(b.typeMark) || a.typeName.localeCompare(b.typeName) || a.typeId.localeCompare(b.typeId);
  }
}

/** Collects live active routed systems, vertical rise/drop transitions, and placed part types matching `spec`. */
export function collectLegendData(model: Pick<ModelState, "elements">, spec: LegendTableSpec): LegendSnapshotData {
  const elements = model.elements;
  const includeSystems = systemsEnabled(spec);
  const includeRiseDrop = riseDropsEnabled(spec);
  const includeParts = spec.includeParts !== false;
  const sortBy: LegendSortBy = spec.sortBy ?? "name";
  const includeCatSet = spec.includeCategories && spec.includeCategories.length > 0 ? new Set(spec.includeCategories.map((c) => c.trim().toLowerCase())) : null;
  const excludeCatSet = spec.excludeCategories && spec.excludeCategories.length > 0 ? new Set(spec.excludeCategories.map((c) => c.trim().toLowerCase())) : null;
  const deps = new Set<ElementId>();

  const segCountBySystem = new Map<string, number>();
  const segDiscBySystem = new Map<string, string>();
  const segIdsBySystem = new Map<string, ElementId[]>();

  if (includeSystems || includeRiseDrop) {
    for (const el of Object.values(elements)) {
      if (el.kind !== "run_segment") continue;
      segCountBySystem.set(el.systemId, (segCountBySystem.get(el.systemId) ?? 0) + 1);
      const list = segIdsBySystem.get(el.systemId) ?? [];
      list.push(el.id);
      segIdsBySystem.set(el.systemId, list);
      if (!segDiscBySystem.has(el.systemId) && el.partition?.discipline && el.partition.discipline !== "general") {
        segDiscBySystem.set(el.systemId, el.partition.discipline);
      }
    }
  }

  const matchedSystemIds = new Set<string>();
  const systems: LegendSystemEntry[] = [];
  if (includeSystems || includeRiseDrop) {
    const svcReg = activeServiceRegistry();
    for (const el of Object.values(elements)) {
      if (el.kind !== "mep_system") continue;
      const segCount = segCountBySystem.get(el.id) ?? 0;
      if (segCount < 1) continue;
      if (includeSystems && !matchesSystemFilter(spec.includeSystems, el)) continue;
      // When explicit system filter list is provided, allow matching systems across disciplines; otherwise apply discipline filter.
      if (!Array.isArray(spec.includeSystems)) {
        const disc = systemDiscipline(el, segDiscBySystem);
        if (!matchesDiscipline(spec.discipline, disc)) continue;
      }
      matchedSystemIds.add(el.id);
      if (includeSystems) {
        const style = systemStyle(el);
        const lineCode = systemLineCode(elements, el.id);
        const serviceLabel = serviceById(el.systemKind, svcReg)?.label ?? el.name;
        systems.push({
          systemId: el.id,
          systemKind: el.systemKind,
          name: el.name,
          serviceLabel,
          style,
          lineCode,
          segmentCount: segCount,
        });
        deps.add(el.id);
        for (const sid of segIdsBySystem.get(el.id) ?? []) deps.add(sid);
      }
    }
    systems.sort((a, b) => compareSystems(a, b, sortBy));
  }

  // Collect vertical rise / drop / tee transition symbols across all run domains (round & rectangular).
  const riseDrops: LegendRiseDropEntry[] = [];
  if (includeRiseDrop) {
    const syntheticModel: ModelState = {
      modelId: "",
      revision: asRevision(0),
      connections: [],
      settings: DEFAULT_SETTINGS,
      elements,
    };
    const seen = new Map<string, { kind: RiseDropKind; shape: "round" | "rect"; singleLine: boolean; count: number }>();
    const observedProfiles = new Map<string, { shape: "round" | "rect"; singleLine: boolean }>();
    const addObserved = (kind: RiseDropKind, shape: "round" | "rect", singleLine: boolean, elId?: ElementId) => {
      const k = `${kind}|${shape}|${singleLine ? "1" : "2"}`;
      const prev = seen.get(k);
      if (prev) prev.count += 1;
      else seen.set(k, { kind, shape, singleLine, count: 1 });
      observedProfiles.set(`${shape}|${singleLine ? "1" : "2"}`, { shape, singleLine });
      if (elId) deps.add(elId);
    };

    const fittingLinkedSegIds = new Set<string>();
    for (const el of Object.values(elements)) {
      if (el.kind === "run_segment") {
        if (matchedSystemIds.size > 0 && !matchedSystemIds.has(el.systemId)) continue;
        if (matchedSystemIds.size === 0 && spec.discipline && !matchesDiscipline(spec.discipline, el.partition?.discipline)) continue;
        const shape: "round" | "rect" = sizeIsRect(el.size) ? "rect" : "round";
        const singleLine = resolveRiseDropSingleLine(spec, el.domain, el.size, shape);
        observedProfiles.set(`${shape}|${singleLine ? "1" : "2"}`, { shape, singleLine });
      }
    }

    for (const el of Object.values(elements)) {
      if (el.kind !== "run_fitting") continue;
      if (matchedSystemIds.size > 0 && !matchedSystemIds.has(el.systemId)) continue;
      if (matchedSystemIds.size === 0 && spec.discipline && !matchesDiscipline(spec.discipline, el.partition?.discipline)) continue;
      const rd = classifyRiseDrop(syntheticModel, el);
      if (!rd) continue;
      const sampleSize = el.ports[0]?.size;
      const shape: "round" | "rect" = sizeIsRect(sampleSize) ? "rect" : "round";
      const singleLine = resolveRiseDropSingleLine(spec, el.domain, sampleSize, shape);
      addObserved(rd.kind, shape, singleLine, el.id);
      for (const pt of el.ports) {
        if (pt.link) fittingLinkedSegIds.add(pt.link.elementId);
      }
    }

    // Also inspect vertical run segments for hosted tee rises/drops (vertical segment meeting a horizontal trunk mid-span)
    // and standalone vertical risers not already represented by a transition fitting.
    for (const el of Object.values(elements)) {
      if (el.kind !== "run_segment") continue;
      if (matchedSystemIds.size > 0 && !matchedSystemIds.has(el.systemId)) continue;
      if (matchedSystemIds.size === 0 && spec.discipline && !matchesDiscipline(spec.discipline, el.partition?.discipline)) continue;
      const horizLen = Math.hypot(el.end.x - el.start.x, el.end.y - el.start.y);
      const vertLen = Math.abs(el.end.z - el.start.z);
      if (horizLen >= 0.01 || vertLen <= 1) continue;
      const shape: "round" | "rect" = sizeIsRect(el.size) ? "rect" : "round";
      const singleLine = resolveRiseDropSingleLine(spec, el.domain, el.size, shape);

      const startHost = el.links.start ? elements[el.links.start.elementId] : undefined;
      const endHost = el.links.end ? elements[el.links.end.elementId] : undefined;
      const isHorizSeg = (cand: BimElement | undefined): cand is RunSegment =>
        Boolean(cand && cand.kind === "run_segment" && Math.hypot(cand.end.x - cand.start.x, cand.end.y - cand.start.y) >= 0.01);
      let recordedHosted = false;
      if (isHorizSeg(startHost)) {
        // Vertical segment leaves horizontal trunk at `start`: rises if end.z > start.z, drops if end.z < start.z
        addObserved(el.end.z > el.start.z ? "tee_up" : "tee_down", shape, singleLine, el.id);
        recordedHosted = true;
      }
      if (isHorizSeg(endHost)) {
        // Vertical segment arrives at horizontal trunk at `end`: rises into trunk if start.z < end.z (trunk drops), else rises
        addObserved(el.start.z > el.end.z ? "tee_up" : "tee_down", shape, singleLine, el.id);
        recordedHosted = true;
      }
      if (!recordedHosted && !fittingLinkedSegIds.has(el.id)) {
        const kind: RiseDropKind = vertLen >= 1800 ? "up_and_down" : el.end.z > el.start.z ? "elbow_up" : "elbow_down";
        addObserved(kind, shape, singleLine, el.id);
      }
    }

    const explicitKinds: readonly LegendRiseDropKind[] | null = Array.isArray(spec.includeRiseDrop) ? spec.includeRiseDrop : null;
    const rawEntries: Array<{ kind: RiseDropKind; shape: "round" | "rect"; singleLine: boolean; count: number }> = [];

    if (explicitKinds) {
      const profiles =
        observedProfiles.size > 0
          ? Array.from(observedProfiles.values())
          : [{ shape: "round" as const, singleLine: spec.riseDropDetail !== "double_line" }];
      for (const prof of profiles) {
        for (const kind of explicitKinds) {
          const hit = seen.get(`${kind}|${prof.shape}|${prof.singleLine ? "1" : "2"}`);
          rawEntries.push({ kind, shape: prof.shape, singleLine: prof.singleLine, count: hit?.count ?? 0 });
        }
      }
    } else {
      for (const entry of seen.values()) rawEntries.push(entry);
      rawEntries.sort(
        (a, b) =>
          (a.shape === b.shape ? 0 : a.shape === "round" ? -1 : 1) ||
          (a.singleLine === b.singleLine ? 0 : a.singleLine ? -1 : 1) ||
          RISE_DROP_ORDER.indexOf(a.kind) - RISE_DROP_ORDER.indexOf(b.kind),
      );
    }

    const hasRound = rawEntries.some((e) => e.shape === "round");
    const hasRect = rawEntries.some((e) => e.shape === "rect");
    const hasSingleRound = rawEntries.some((e) => e.shape === "round" && e.singleLine);
    const hasDoubleRound = rawEntries.some((e) => e.shape === "round" && !e.singleLine);

    for (const e of rawEntries) {
      const qualifiers: string[] = [];
      if (hasRound && hasRect) qualifiers.push(e.shape === "rect" ? "Rectangular" : "Round");
      if (e.shape === "round" && hasSingleRound && hasDoubleRound) qualifiers.push(e.singleLine ? "Single-Line" : "Double-Line");
      const suffix = qualifiers.length > 0 ? ` (${qualifiers.join(", ")})` : "";
      riseDrops.push({
        kind: e.kind,
        shape: e.shape,
        singleLine: e.singleLine,
        label: `${RISE_DROP_LABELS[e.kind]}${suffix}`,
        count: e.count,
      });
    }
  }

  const partsByType = new Map<ElementId, { partType: PartTypeElement; samplePart: PartInstance; count: number }>();
  if (includeParts) {
    for (const el of Object.values(elements)) {
      if (el.kind !== "part" || el.planned !== undefined) continue;
      const pt = elements[el.typeId];
      if (!pt || pt.kind !== "part_type") continue;
      const tokens = partCategoryTokens(el, pt);
      if (includeCatSet && !Array.from(tokens).some((t) => includeCatSet.has(t))) continue;
      if (excludeCatSet && Array.from(tokens).some((t) => excludeCatSet.has(t))) continue;
      const disc = partDiscipline(el, pt);
      if (!includeCatSet && !matchesDiscipline(spec.discipline, disc)) continue;
      const existing = partsByType.get(el.typeId);
      if (existing) {
        existing.count += 1;
      } else {
        partsByType.set(el.typeId, { partType: pt, samplePart: el, count: 1 });
      }
      deps.add(el.id);
      deps.add(pt.id);
    }
  }

  const parts: LegendPartEntry[] = Array.from(partsByType.values())
    .map(({ partType, samplePart, count }) => {
      const def = partType.definition as {
        readonly category: string;
        readonly familyName?: string;
        readonly family?: string;
        readonly typeName?: string;
        readonly typeMark?: string;
        readonly typeValues?: Readonly<Record<string, unknown>>;
      };
      const family = (def.familyName ?? def.family ?? "").trim();
      const rawTypeMark =
        typeof def.typeMark === "string"
          ? def.typeMark
          : typeof def.typeValues?.type_mark === "string"
            ? def.typeValues.type_mark
            : "";
      const typeMark = rawTypeMark.trim();
      const rawTypeName = (def.typeName ?? "").trim();
      const typeName =
        family && rawTypeName && !rawTypeName.toLowerCase().includes(family.toLowerCase())
          ? `${family} — ${rawTypeName}`
          : rawTypeName || family || partType.id;
      return {
        typeId: partType.id,
        typeMark,
        typeName,
        family,
        category: def.category,
        categoryLabel: partCategoryLabel(samplePart, partType),
        primaryService: partPrimaryService(partType),
        count,
        samplePart,
        partType,
      };
    })
    .sort((a, b) => compareParts(a, b, sortBy));

  return { systems, riseDrops, parts, dependsOn: [...deps].sort() };
}

function formatPartLabel(p: LegendPartEntry, showDescriptions: boolean): string {
  if (!showDescriptions) {
    return p.typeMark || p.family || p.typeName;
  }
  return p.typeMark && !p.typeName.toUpperCase().startsWith(p.typeMark.toUpperCase())
    ? `${p.typeMark} — ${p.typeName}`
    : p.typeName;
}

function effectiveSystemColor(spec: LegendTableSpec, style: SystemStyle): string | undefined {
  if (spec.monochromeLines === true) return undefined;
  if (spec.monochromeLines === false) return style.colour;
  // Default: match monochrome 2D floor plans (black ink) unless the system explicitly overrode its colour
  return style.overridden.colour ? style.colour : undefined;
}

/** Deterministic text summary of a live legend block (for issue hashing, freeze, and change-tracking). */
export function renderLegendTable(model: Pick<ModelState, "elements">, spec: LegendTableSpec): RenderedBlock {
  const data = collectLegendData(model, spec);
  const showSystems = systemsEnabled(spec);
  const showRiseDrops = riseDropsEnabled(spec) && data.riseDrops.length > 0;
  const showParts = spec.includeParts !== false;
  const showQuantities = spec.showQuantities === true;
  const showDescriptions = spec.showDescriptions !== false;
  const lines: string[] = [];

  if (showSystems) {
    lines.push("SYSTEM LINE LEGEND");
    if (data.systems.length === 0) {
      lines.push("No active routed systems.");
    } else {
      for (const s of data.systems) {
        const code = s.lineCode ? `[${s.lineCode}] ` : "";
        const weight = s.style.weight ? `, ${s.style.weight}` : "";
        const colour = effectiveSystemColor(spec, s.style) ?? "ink";
        const label = showDescriptions ? s.name : (s.lineCode ?? s.name);
        lines.push(`${code}${label} (${s.style.pattern}, ${colour}${weight})`);
      }
    }
  }
  if (showRiseDrops) {
    lines.push("RISE / DROP SYMBOLS");
    for (const rd of data.riseDrops) {
      lines.push(showQuantities && rd.count > 0 ? `${rd.label} (Qty ${rd.count})` : rd.label);
    }
  }
  if (showParts) {
    lines.push("SYMBOL LEGEND");
    if (data.parts.length === 0) {
      lines.push("No placed symbols.");
    } else {
      for (const p of data.parts) {
        const label = formatPartLabel(p, showDescriptions);
        lines.push(showQuantities ? `${label} (Qty ${p.count})` : label);
      }
    }
  }
  return { text: lines.join("\n"), unresolved: [], dependsOn: data.dependsOn };
}

function wrapLegendText(text: string, widthMm: number, textSizeMm: number): string[] {
  const clean = text.trim();
  if (!clean) return [""];
  const maxW = Math.max(8, widthMm);
  if (estimateTextWidthMm(clean, textSizeMm) <= maxW) return [clean];
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    if (!cur) {
      cur = w;
    } else if (estimateTextWidthMm(`${cur} ${w}`, textSizeMm) <= maxW) {
      cur = `${cur} ${w}`;
    } else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines.slice(0, 2);
}

/**
 * Projects a part type's real 2D plan `symbol` geometry (or plan outline fallback)
 * centered and proportionally fit inside a paper-mm legend cell.
 */
function renderPartSymbolInCell(
  model: ModelState,
  entry: LegendPartEntry,
  cellCenter: Vec2,
  cellW: number,
  cellH: number,
  prims: Primitive[],
  owner: { readonly noteId?: string },
): void {
  const normalizedPart: PartInstance = {
    ...entry.samplePart,
    position: { x: 0, y: 0 },
    rotationDeg: 0,
  };
  const resolved = resolvePartPlan(model, normalizedPart, null, "medium", 48, 1);
  if (!resolved) return;

  type LocalPrim =
    | { readonly kind: "line"; readonly a: Vec2; readonly b: Vec2; readonly pen: Pen }
    | { readonly kind: "circle"; readonly c: Vec2; readonly r: number; readonly pen: Pen; readonly fill?: "mask" | "solid" }
    | { readonly kind: "poly"; readonly pts: readonly Vec2[]; readonly closed: boolean; readonly pen: Pen; readonly fill?: "mask" | "solid" }
    | { readonly kind: "text"; readonly at: Vec2; readonly text: string; readonly anchor: "start" | "middle" | "end"; readonly heightMm: number; readonly units?: "model" | "paper"; readonly mask?: boolean };

  const local: LocalPrim[] = [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const grow = (p: Vec2) => {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  };

  if (resolved.symbols.length > 0) {
    for (const s of resolved.symbols) {
      switch (s.kind) {
        case "rect": {
          const hx = s.size.x / 2;
          const hy = s.size.y / 2;
          const pts: Vec2[] = [
            { x: s.center.x - hx, y: s.center.y - hy },
            { x: s.center.x + hx, y: s.center.y - hy },
            { x: s.center.x + hx, y: s.center.y + hy },
            { x: s.center.x - hx, y: s.center.y + hy },
          ];
          pts.forEach(grow);
          local.push({ kind: "poly", pts, closed: true, pen: s.pen ?? "medium", ...(s.fill ? { fill: s.fill } : {}) });
          break;
        }
        case "circle": {
          grow({ x: s.center.x - s.radius, y: s.center.y - s.radius });
          grow({ x: s.center.x + s.radius, y: s.center.y + s.radius });
          local.push({ kind: "circle", c: s.center, r: s.radius, pen: s.pen ?? "medium", ...(s.fill ? { fill: s.fill } : {}) });
          break;
        }
        case "arc": {
          const pts = arcPolyline(s.center, s.radius, s.startDeg, s.sweepDeg);
          pts.forEach(grow);
          local.push({ kind: "poly", pts, closed: false, pen: s.pen ?? "medium" });
          break;
        }
        case "line": {
          grow(s.from);
          grow(s.to);
          local.push({ kind: "line", a: s.from, b: s.to, pen: s.pen ?? "thin" });
          break;
        }
        case "polyline": {
          s.points.forEach(grow);
          local.push({ kind: "poly", pts: s.points, closed: s.closed === true, pen: s.pen ?? "medium", ...(s.fill ? { fill: s.fill } : {}) });
          break;
        }
        case "text": {
          grow(s.at);
          local.push({ kind: "text", at: s.at, text: s.text, anchor: s.anchor ?? "middle", heightMm: s.heightMm, ...(s.units ? { units: s.units } : {}), ...(s.mask ? { mask: true } : {}) });
          break;
        }
      }
    }
  } else if (resolved.bodyOutline.length > 0) {
    for (const o of resolved.bodyOutline) {
      if (o.kind === "circle") {
        grow({ x: o.c.x - o.r, y: o.c.y - o.r });
        grow({ x: o.c.x + o.r, y: o.c.y + o.r });
        local.push({ kind: "circle", c: o.c, r: o.r, pen: "medium" });
      } else {
        grow(o.a);
        grow(o.b);
        local.push({ kind: "line", a: o.a, b: o.b, pen: "medium" });
      }
    }
  }

  if (local.length === 0 || !Number.isFinite(minX)) {
    const hw = Math.min(3.5, cellW * 0.28);
    const hh = Math.min(2.5, cellH * 0.28);
    prims.push({ kind: "rect", at: { x: cellCenter.x - hw, y: cellCenter.y - hh }, size: { x: hw * 2, y: hh * 2 }, pen: "thin", ...owner });
    return;
  }

  const spanX = Math.max(1e-3, maxX - minX);
  const spanY = Math.max(1e-3, maxY - minY);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const availW = Math.max(4, cellW - 2.4);
  const availH = Math.max(4, cellH - 2.0);
  const scaleK = Math.min(availW / spanX, availH / spanY);
  const mapPt = (p: Vec2): Vec2 => ({
    x: Math.round((cellCenter.x + (p.x - cx) * scaleK) * 100) / 100,
    y: Math.round((cellCenter.y - (p.y - cy) * scaleK) * 100) / 100,
  });

  const ringPts = (c: Vec2, r: number): Vec2[] => {
    const out: Vec2[] = [];
    for (let i = 0; i < 20; i++) {
      const ang = (i / 20) * Math.PI * 2;
      out.push({ x: c.x + r * Math.cos(ang), y: c.y + r * Math.sin(ang) });
    }
    return out;
  };

  for (const passFill of ["mask", "solid"] as const) {
    const grey = passFill === "mask" ? 1 : 0;
    for (const lp of local) {
      if (lp.kind === "poly" && lp.closed && lp.fill === passFill && lp.pts.length >= 3) {
        prims.push({ kind: "fill", points: lp.pts.map(mapPt), grey, ...owner });
      } else if (lp.kind === "circle" && lp.fill === passFill) {
        const mc = mapPt(lp.c);
        const mr = Math.max(0.3, lp.r * scaleK);
        prims.push({ kind: "fill", points: ringPts(mc, mr), grey, ...owner });
      }
    }
  }

  const legendPen = (p: Pen): Pen => (p === "heavy" || p === "wide" ? "medium" : p);
  for (const lp of local) {
    switch (lp.kind) {
      case "line":
        prims.push({ kind: "line", a: mapPt(lp.a), b: mapPt(lp.b), pen: legendPen(lp.pen), ...owner });
        break;
      case "circle": {
        const mc = mapPt(lp.c);
        const mr = Math.max(0.35, Math.round(lp.r * scaleK * 100) / 100);
        prims.push({ kind: "circle", at: mc, r: mr, pen: legendPen(lp.pen), ...owner });
        break;
      }
      case "poly": {
        const pts = lp.pts.map(mapPt);
        const pen = legendPen(lp.pen);
        for (let i = 0; i + 1 < pts.length; i++) {
          prims.push({ kind: "line", a: pts[i]!, b: pts[i + 1]!, pen, ...owner });
        }
        if (lp.closed && pts.length > 2) {
          prims.push({ kind: "line", a: pts[pts.length - 1]!, b: pts[0]!, pen, ...owner });
        }
        break;
      }
      case "text": {
        const textSize =
          lp.units === "paper"
            ? Math.max(1.0, Math.min(1.9, lp.heightMm))
            : Math.max(1.0, Math.min(2.1, Math.round(lp.heightMm * scaleK * 100) / 100));
        prims.push({
          kind: "text",
          at: mapPt(lp.at),
          text: lp.text,
          size: textSize,
          anchor: lp.anchor,
          vAlign: "middle",
          bold: true,
          ...(lp.mask ? { mask: true } : {}),
          ...owner,
        });
        break;
      }
    }
  }
}

function renderRiseDropSample(
  entry: LegendRiseDropEntry,
  sampleX0: number,
  sampleX1: number,
  midY: number,
  prims: Primitive[],
  owner: { readonly noteId: ElementId },
): void {
  const midX = (sampleX0 + sampleX1) / 2;
  const spanHalf = Math.min(11.5, (sampleX1 - sampleX0) * 0.42);
  const pen: Pen = "medium";

  const emitLine = (a: Vec2, b: Vec2, p: Pen, dash?: readonly number[]) => {
    prims.push({
      kind: "line",
      a: { x: Math.round(a.x * 100) / 100, y: Math.round(a.y * 100) / 100 },
      b: { x: Math.round(b.x * 100) / 100, y: Math.round(b.y * 100) / 100 },
      pen: p,
      ...(dash && dash.length > 0 ? { dash: [...dash] } : {}),
      ...owner,
    });
  };
  const emitCircle = (at: Vec2, r: number, p: Pen, fill?: boolean) => {
    prims.push({
      kind: "circle",
      at: { x: Math.round(at.x * 100) / 100, y: Math.round(at.y * 100) / 100 },
      r: Math.max(0.25, Math.round(r * 100) / 100),
      pen: p,
      ...(fill ? { fill: true } : {}),
      ...owner,
    });
  };

  if (entry.shape === "rect") {
    const hw = 2.4;
    const hh = 2.0;
    const leftEdge = midX - hw;
    const rightEdge = midX + hw;
    const leftStubEnd = entry.kind === "elbow_down" || entry.kind === "tee_down" ? rightEdge : leftEdge;
    // Incoming parallel horizontal walls from the left
    emitLine({ x: midX - spanHalf, y: midY - hh }, { x: leftStubEnd, y: midY - hh }, pen);
    emitLine({ x: midX - spanHalf, y: midY + hh }, { x: leftStubEnd, y: midY + hh }, pen);
    if (entry.kind === "tee_up" || entry.kind === "tee_down" || entry.kind === "up_and_down") {
      const rightStubStart = entry.kind === "tee_down" ? leftEdge : rightEdge;
      emitLine({ x: rightStubStart, y: midY - hh }, { x: midX + spanHalf, y: midY - hh }, pen);
      emitLine({ x: rightStubStart, y: midY + hh }, { x: midX + spanHalf, y: midY + hh }, pen);
    }
    drawRiseDropSymbol({
      kind: entry.kind,
      center: { x: midX, y: midY },
      axis: { x: -1, y: 0 },
      widthAxis: { x: 0, y: 1 },
      singleLine: false,
      shape: "rect",
      radius: hh,
      halfDepth: hw,
      scaleMmPerPaperMm: 1,
      pen,
      line: emitLine,
      circle: emitCircle,
    });
    return;
  }

  const r = entry.singleLine ? 2.1 : 2.2;
  if (entry.singleLine) {
    // Incoming horizontal line from left (trimmed cleanly at symbol rim for up/through, passing over for down)
    const leftEndX = entry.kind === "elbow_down" ? midX : entry.kind === "tee_down" ? midX + spanHalf : midX - r;
    emitLine({ x: midX - spanHalf, y: midY }, { x: leftEndX, y: midY }, pen);
    if (entry.kind === "tee_up" || entry.kind === "up_and_down") {
      emitLine({ x: midX + r, y: midY }, { x: midX + spanHalf, y: midY }, pen);
    }
  } else {
    // Double-line round parallel walls
    const leftEndX = entry.kind === "elbow_down" ? midX : entry.kind === "tee_down" ? midX + spanHalf : midX - r;
    emitLine({ x: midX - spanHalf, y: midY - r }, { x: leftEndX, y: midY - r }, pen);
    emitLine({ x: midX - spanHalf, y: midY + r }, { x: leftEndX, y: midY + r }, pen);
    if (entry.kind === "tee_up" || entry.kind === "up_and_down") {
      emitLine({ x: midX + r, y: midY - r }, { x: midX + spanHalf, y: midY - r }, pen);
      emitLine({ x: midX + r, y: midY + r }, { x: midX + spanHalf, y: midY + r }, pen);
    }
  }

  drawRiseDropSymbol({
    kind: entry.kind,
    center: { x: midX, y: midY },
    axis: { x: -1, y: 0 },
    singleLine: entry.singleLine,
    shape: "round",
    radius: r,
    scaleMmPerPaperMm: 1,
    pen,
    line: emitLine,
    circle: emitCircle,
  });
}

export interface LegendRenderOptions {
  /** Requested total legend width in paper mm (defaults to 340 mm for two columns, 175 mm for single column). */
  readonly widthMm?: number;
  /** Base body cap height in paper mm (default 1.9 mm). */
  readonly textSizeMm?: number;
  /** Right boundary of the sheet drawing area in paper mm. */
  readonly maxRightXMm?: number;
}

/**
 * Renders a live `LegendTableSpec` field block into crisp vector primitives
 * respecting all configured filters, grouping, sorting, quantities, separators,
 * and column layout.
 */
export function renderLegendBlockPrimitives(
  model: Pick<ModelState, "elements"> & Partial<Pick<ModelState, "modelId" | "revision" | "connections" | "settings">>,
  item: DrawingItem,
  spec: LegendTableSpec,
  opts: LegendRenderOptions = {},
): { readonly primitives: Primitive[]; readonly widthMm: number; readonly heightMm: number } {
  const origin = item.points[0] ?? { x: 25, y: 25 };
  const graphics: SheetTableGraphics = { ...(item.block?.graphics ?? {}), ...(spec.graphics ?? {}) };
  const border: SheetTableBorder = graphics.border ?? "box";
  const headerFill: SheetTableHeaderFill = graphics.headerFill ?? "light";
  const zebraStripe = graphics.zebraStripe !== false;
  const titleAlign: SheetTableTitleAlign = graphics.titleAlign ?? "left";
  const titleGrey = resolveTableHeaderGrey(headerFill, "title");
  const hdrGrey = resolveTableHeaderGrey(headerFill, "header");
  const subGroupGrey = resolveTableHeaderGrey(headerFill, "group");

  const data = collectLegendData(model, spec);
  const showSystems = systemsEnabled(spec);
  const showRiseDrops = riseDropsEnabled(spec) && data.riseDrops.length > 0;
  const showParts = spec.includeParts !== false;
  const showQuantities = spec.showQuantities === true;
  const showDescriptions = spec.showDescriptions !== false;
  const groupBy: LegendGroupBy = spec.groupBy ?? "section";
  const rowDivider: SheetTableDivider = graphics.rowDivider ?? spec.lineSeparator ?? "hairline";
  const columnDivider: SheetTableDivider = graphics.columnDivider ?? "solid";
  const sepPen: Pen | null = resolveTableDividerPen(rowDivider);
  const colPen: Pen | null = resolveTableDividerPen(columnDivider);
  const effectiveCols = graphics.columns ?? spec.columns;
  const twoCol = (showSystems || showRiseDrops) && showParts && effectiveCols !== 1;
  const defaultWidth = twoCol ? 340 : 175;
  const requestedWidth = opts.widthMm ?? graphics.maxWidthMm ?? item.note?.box.width ?? defaultWidth;
  const maxAllowed = opts.maxRightXMm !== undefined ? Math.max(twoCol ? 200 : 100, opts.maxRightXMm - origin.x) : requestedWidth;
  const widthMm = Math.round(Math.min(requestedWidth, maxAllowed) * 100) / 100;

  const baseSize = Math.max(1.2, Math.min(6, opts.textSizeMm ?? graphics.textSizeMm ?? item.textSize ?? 1.9));
  const titleText = (item.block?.title?.trim() || "LEGEND").toUpperCase();
  const fullModel: ModelState = {
    modelId: model.modelId ?? "",
    revision: model.revision ?? asRevision(0),
    connections: model.connections ?? [],
    settings: model.settings ?? DEFAULT_SETTINGS,
    elements: model.elements,
  };

  const prims: Primitive[] = [];
  const owner = { noteId: item.id };
  const padX = Math.max(0.6, Math.min(6, graphics.cellPaddingMm ?? 2.0));
  const padY = Math.max(0.6, padX * 0.7);

  const rectFill = (x0: number, y0: number, w: number, h: number, grey: number) => {
    prims.push({
      kind: "fill",
      points: [
        { x: x0, y: y0 },
        { x: x0 + w, y: y0 },
        { x: x0 + w, y: y0 + h },
        { x: x0, y: y0 + h },
      ],
      grey,
      ...owner,
    });
  };

  const drawRowSep = (x0: number, y: number, w: number) => {
    if (!sepPen) return;
    prims.push({ kind: "line", a: { x: x0, y }, b: { x: x0 + w, y }, pen: sepPen, ...owner });
  };

  const drawSubGroupHeader = (x0: number, y: number, w: number, label: string): number => {
    const h = baseSize + padY * 1.8;
    if (subGroupGrey !== null) rectFill(x0, y, w, h, subGroupGrey);
    prims.push({
      kind: "text",
      at: { x: x0 + padX, y: y + h / 2 },
      text: label.toUpperCase(),
      size: baseSize * 0.9,
      anchor: "start",
      vAlign: "middle",
      bold: true,
      ...owner,
    });
    const nextY = y + h;
    if (sepPen) prims.push({ kind: "line", a: { x: x0, y: nextY }, b: { x: x0 + w, y: nextY }, pen: "thin", ...owner });
    return nextY;
  };

  // White backing card (height updated at the end)
  const cardIdx = prims.length;
  prims.push({
    kind: "fill",
    points: [
      { x: origin.x, y: origin.y },
      { x: origin.x + widthMm, y: origin.y },
      { x: origin.x + widthMm, y: origin.y + 10 },
      { x: origin.x, y: origin.y + 10 },
    ],
    grey: 1,
    ...owner,
  });

  let curY = origin.y;

  // 1. Title Banner
  const titleSize = baseSize * 1.2;
  const titleH = titleSize + padY * 2.6;
  if (titleGrey !== null) rectFill(origin.x, curY, widthMm, titleH, titleGrey);
  const titleAnchor = titleAlign === "center" ? "middle" : "start";
  const titleX = titleAlign === "center" ? origin.x + widthMm / 2 : origin.x + padX;
  prims.push({
    kind: "text",
    at: { x: titleX, y: curY + titleH / 2 },
    text: titleText,
    size: titleSize,
    anchor: titleAnchor,
    vAlign: "middle",
    bold: true,
    ...owner,
  });
  curY += titleH;
  const headerBottomY = curY;
  if (border !== "none" || rowDivider !== "none") {
    prims.push({ kind: "line", a: { x: origin.x, y: curY }, b: { x: origin.x + widthMm, y: curY }, pen: "medium", ...owner });
  }

  const renderSystemsColumn = (colX: number, colW: number, startY: number): number => {
    let y = startY;
    const sysRowH = Math.max(8.5, baseSize * 4.4);
    const sampleX0 = colX + padX + 1;
    const sampleW = Math.min(36, Math.max(24, colW * 0.28));
    const sampleX1 = sampleX0 + sampleW;
    const labelX = sampleX1 + 3.0;
    const labelW = Math.max(24, colW - (labelX - colX) - padX);

    if (data.systems.length === 0) {
      prims.push({
        kind: "text",
        at: { x: colX + padX, y: y + sysRowH / 2 },
        text: "No active routed systems in model.",
        size: baseSize * 0.92,
        anchor: "start",
        vAlign: "middle",
        tone: "halftone",
        ...owner,
      });
      return y + sysRowH;
    }

    let lastGroup = "";
    data.systems.forEach((sys, idx) => {
      if (groupBy === "system" && sys.serviceLabel !== lastGroup) {
        lastGroup = sys.serviceLabel;
        y = drawSubGroupHeader(colX, y, colW, sys.serviceLabel);
      }
      if (zebraStripe && idx % 2 === 1) rectFill(colX, y, colW, sysRowH, 0.985);
      const midY = y + sysRowH / 2;
      const pen: Pen = sys.style.weight ?? "medium";
      const dash = sys.style.dash ? [...sys.style.dash] : undefined;
      const color = effectiveSystemColor(spec, sys.style);
      const colorProp = color ? { color } : {};

      if (sys.lineCode) {
        const codeSize = Math.max(1.5, baseSize * 0.88);
        const halfGap = Math.max(3.2, estimateTextWidthMm(sys.lineCode, codeSize, true) / 2 + 1.4);
        const midX = (sampleX0 + sampleX1) / 2;
        if (midX - halfGap > sampleX0 + 1) {
          prims.push({ kind: "line", a: { x: sampleX0, y: midY }, b: { x: midX - halfGap, y: midY }, pen, ...(dash ? { dash } : {}), ...colorProp, ...owner });
        }
        if (sampleX1 > midX + halfGap + 1) {
          prims.push({ kind: "line", a: { x: midX + halfGap, y: midY }, b: { x: sampleX1, y: midY }, pen, ...(dash ? { dash } : {}), ...colorProp, ...owner });
        }
        prims.push({
          kind: "text",
          at: { x: midX, y: midY },
          text: sys.lineCode,
          size: codeSize,
          anchor: "middle",
          vAlign: "middle",
          bold: true,
          mask: true,
          ...colorProp,
          ...owner,
        });
      } else {
        prims.push({ kind: "line", a: { x: sampleX0, y: midY }, b: { x: sampleX1, y: midY }, pen, ...(dash ? { dash } : {}), ...colorProp, ...owner });
      }

      const displayText = showDescriptions ? sys.name : (sys.lineCode ?? sys.name);
      const descLines = wrapLegendText(displayText, labelW, baseSize);
      if (descLines.length === 1) {
        prims.push({
          kind: "text",
          at: { x: labelX, y: midY },
          text: descLines[0]!,
          size: baseSize,
          anchor: "start",
          vAlign: "middle",
          ...owner,
        });
      } else {
        const step = baseSize * 1.35;
        descLines.forEach((ln, li) => {
          prims.push({
            kind: "text",
            at: { x: labelX, y: midY + (li - (descLines.length - 1) / 2) * step },
            text: ln,
            size: baseSize * 0.94,
            anchor: "start",
            vAlign: "middle",
            ...owner,
          });
        });
      }

      y += sysRowH;
      drawRowSep(colX, y, colW);
    });
    return y;
  };

  const renderRiseDropRows = (colX: number, colW: number, startY: number): number => {
    let y = startY;
    const rowH = Math.max(9.0, baseSize * 4.6);
    const sampleX0 = colX + padX + 1;
    const sampleW = Math.min(36, Math.max(24, colW * 0.28));
    const sampleX1 = sampleX0 + sampleW;
    const qtyColW = showQuantities ? 12 : 0;
    const labelX = sampleX1 + 3.0;
    const labelW = Math.max(24, colW - (labelX - colX) - qtyColW - padX);

    data.riseDrops.forEach((entry, idx) => {
      if (zebraStripe && idx % 2 === 1) rectFill(colX, y, colW, rowH, 0.985);
      const midY = y + rowH / 2;
      renderRiseDropSample(entry, sampleX0, sampleX1, midY, prims, owner);

      const descLines = wrapLegendText(entry.label, labelW, baseSize);
      if (descLines.length === 1) {
        prims.push({
          kind: "text",
          at: { x: labelX, y: midY },
          text: descLines[0]!,
          size: baseSize,
          anchor: "start",
          vAlign: "middle",
          ...owner,
        });
      } else {
        const step = baseSize * 1.35;
        descLines.forEach((ln, li) => {
          prims.push({
            kind: "text",
            at: { x: labelX, y: midY + (li - (descLines.length - 1) / 2) * step },
            text: ln,
            size: baseSize * 0.94,
            anchor: "start",
            vAlign: "middle",
            ...owner,
          });
        });
      }
      if (showQuantities && entry.count > 0) {
        prims.push({
          kind: "text",
          at: { x: colX + colW - padX, y: midY },
          text: String(entry.count),
          size: baseSize * 0.92,
          anchor: "end",
          vAlign: "middle",
          bold: true,
          ...owner,
        });
      }
      y += rowH;
      drawRowSep(colX, y, colW);
    });
    return y;
  };

  const renderPartsColumn = (colX: number, colW: number, startY: number): number => {
    let y = startY;
    const partRowH = Math.max(10.5, baseSize * 5.2);
    const cellW = 16;
    const cellH = partRowH - 1.6;
    const qtyColW = showQuantities ? 12 : 0;
    const descX = colX + padX + cellW + 2.6;
    const descW = Math.max(28, colW - (descX - colX) - qtyColW - padX);

    if (data.parts.length === 0) {
      prims.push({
        kind: "text",
        at: { x: colX + padX, y: y + partRowH / 2 },
        text: "No placed symbols in model.",
        size: baseSize * 0.92,
        anchor: "start",
        vAlign: "middle",
        tone: "halftone",
        ...owner,
      });
      return y + partRowH;
    }

    const orderedParts =
      groupBy === "category"
        ? [...data.parts].sort((a, b) => a.categoryLabel.localeCompare(b.categoryLabel) || compareParts(a, b, spec.sortBy ?? "name"))
        : groupBy === "system"
          ? [...data.parts].sort((a, b) => a.primaryService.localeCompare(b.primaryService) || compareParts(a, b, spec.sortBy ?? "name"))
          : data.parts;

    let lastGroup = "";
    orderedParts.forEach((entry, idx) => {
      const grp = groupBy === "category" ? entry.categoryLabel : groupBy === "system" ? entry.primaryService : "";
      if (grp && grp !== lastGroup) {
        lastGroup = grp;
        y = drawSubGroupHeader(colX, y, colW, grp);
      }
      if (zebraStripe && idx % 2 === 1) rectFill(colX, y, colW, partRowH, 0.985);
      const midY = y + partRowH / 2;
      const symCx = colX + padX + cellW / 2;
      renderPartSymbolInCell(fullModel, entry, { x: symCx, y: midY }, cellW, cellH, prims, owner);

      const label = formatPartLabel(entry, showDescriptions);
      const descLines = wrapLegendText(label, descW, baseSize);
      if (descLines.length === 1) {
        prims.push({
          kind: "text",
          at: { x: descX, y: midY },
          text: descLines[0]!,
          size: baseSize,
          anchor: "start",
          vAlign: "middle",
          ...owner,
        });
      } else {
        const step = baseSize * 1.35;
        descLines.forEach((ln, li) => {
          prims.push({
            kind: "text",
            at: { x: descX, y: midY + (li - (descLines.length - 1) / 2) * step },
            text: ln,
            size: baseSize * 0.94,
            anchor: "start",
            vAlign: "middle",
            ...owner,
          });
        });
      }

      if (showQuantities) {
        prims.push({
          kind: "text",
          at: { x: colX + colW - padX, y: midY },
          text: String(entry.count),
          size: baseSize * 0.95,
          anchor: "end",
          vAlign: "middle",
          bold: true,
          ...owner,
        });
      }

      y += partRowH;
      drawRowSep(colX, y, colW);
    });
    return y;
  };

  let bottomY: number;
  if (twoCol) {
    const headerTopY = curY;
    const headerH = baseSize + padY * 2.4;
    const leftW = Math.round(widthMm * 0.44 * 100) / 100;
    const rightW = Math.round((widthMm - leftW) * 100) / 100;
    const rightX = origin.x + leftW;

    if (groupBy !== "none") {
      if (hdrGrey !== null) rectFill(origin.x, curY, widthMm, headerH, hdrGrey);
      prims.push({
        kind: "text",
        at: { x: origin.x + padX, y: curY + headerH / 2 },
        text: showSystems ? "SYSTEM LINE LEGEND" : "RISE / DROP SYMBOLS",
        size: baseSize,
        anchor: "start",
        vAlign: "middle",
        bold: true,
        ...owner,
      });
      prims.push({
        kind: "text",
        at: { x: rightX + padX, y: curY + headerH / 2 },
        text: "SYMBOL LEGEND",
        size: baseSize,
        anchor: "start",
        vAlign: "middle",
        bold: true,
        ...owner,
      });
      if (showQuantities) {
        prims.push({
          kind: "text",
          at: { x: rightX + rightW - padX, y: curY + headerH / 2 },
          text: "QTY",
          size: baseSize * 0.9,
          anchor: "end",
          vAlign: "middle",
          bold: true,
          ...owner,
        });
      }
      curY += headerH;
      if (border !== "none" || rowDivider !== "none") {
        prims.push({ kind: "line", a: { x: origin.x, y: curY }, b: { x: origin.x + widthMm, y: curY }, pen: "medium", ...owner });
      }
    }

    let leftY = showSystems ? renderSystemsColumn(origin.x, leftW, curY) : curY;
    if (showRiseDrops) {
      if (showSystems && groupBy !== "none") {
        if (hdrGrey !== null) rectFill(origin.x, leftY, leftW, headerH, hdrGrey);
        prims.push({
          kind: "text",
          at: { x: origin.x + padX, y: leftY + headerH / 2 },
          text: "RISE / DROP SYMBOLS",
          size: baseSize,
          anchor: "start",
          vAlign: "middle",
          bold: true,
          ...owner,
        });
        leftY += headerH;
        if (border !== "none" || rowDivider !== "none") {
          prims.push({ kind: "line", a: { x: origin.x, y: leftY }, b: { x: origin.x + leftW, y: leftY }, pen: "medium", ...owner });
        }
      }
      leftY = renderRiseDropRows(origin.x, leftW, leftY);
    }
    const rightY = renderPartsColumn(rightX, rightW, curY);
    bottomY = Math.max(leftY, rightY, curY + 10);
    if (colPen) {
      prims.push({ kind: "line", a: { x: rightX, y: headerTopY }, b: { x: rightX, y: bottomY }, pen: colPen, ...owner });
    }
  } else {
    // Single-column stacked layout
    const headerH = baseSize + padY * 2.4;
    let y = curY;
    if (showSystems) {
      if (groupBy !== "none") {
        if (hdrGrey !== null) rectFill(origin.x, y, widthMm, headerH, hdrGrey);
        prims.push({
          kind: "text",
          at: { x: origin.x + padX, y: y + headerH / 2 },
          text: "SYSTEM LINE LEGEND",
          size: baseSize,
          anchor: "start",
          vAlign: "middle",
          bold: true,
          ...owner,
        });
        y += headerH;
        if (border !== "none" || rowDivider !== "none") {
          prims.push({ kind: "line", a: { x: origin.x, y }, b: { x: origin.x + widthMm, y }, pen: "medium", ...owner });
        }
      }
      y = renderSystemsColumn(origin.x, widthMm, y);
    }
    if (showRiseDrops) {
      if (groupBy !== "none") {
        if (hdrGrey !== null) rectFill(origin.x, y, widthMm, headerH, hdrGrey);
        prims.push({
          kind: "text",
          at: { x: origin.x + padX, y: y + headerH / 2 },
          text: "RISE / DROP SYMBOLS",
          size: baseSize,
          anchor: "start",
          vAlign: "middle",
          bold: true,
          ...owner,
        });
        y += headerH;
        if (border !== "none" || rowDivider !== "none") {
          prims.push({ kind: "line", a: { x: origin.x, y }, b: { x: origin.x + widthMm, y }, pen: "medium", ...owner });
        }
      }
      y = renderRiseDropRows(origin.x, widthMm, y);
    }
    if (showParts) {
      if (groupBy !== "none") {
        if (hdrGrey !== null) rectFill(origin.x, y, widthMm, headerH, hdrGrey);
        prims.push({
          kind: "text",
          at: { x: origin.x + padX, y: y + headerH / 2 },
          text: "SYMBOL LEGEND",
          size: baseSize,
          anchor: "start",
          vAlign: "middle",
          bold: true,
          ...owner,
        });
        if (showQuantities) {
          prims.push({
            kind: "text",
            at: { x: origin.x + widthMm - padX, y: y + headerH / 2 },
            text: "QTY",
            size: baseSize * 0.9,
            anchor: "end",
            vAlign: "middle",
            bold: true,
            ...owner,
          });
        }
        y += headerH;
        if (border !== "none" || rowDivider !== "none") {
          prims.push({ kind: "line", a: { x: origin.x, y }, b: { x: origin.x + widthMm, y }, pen: "medium", ...owner });
        }
      }
      y = renderPartsColumn(origin.x, widthMm, y);
    }
    bottomY = Math.max(y, curY + 10);
  }

  const heightMm = Math.round((bottomY - origin.y) * 100) / 100;
  prims[cardIdx] = {
    kind: "fill",
    points: [
      { x: origin.x, y: origin.y },
      { x: origin.x + widthMm, y: origin.y },
      { x: origin.x + widthMm, y: origin.y + heightMm },
      { x: origin.x, y: origin.y + heightMm },
    ],
    grey: 1,
    ...owner,
  };
  pushTableOuterBorder(prims, origin.x, origin.y, widthMm, heightMm, border, {
    pen: "medium",
    headerBottomY,
    noteId: item.id,
  });

  return { primitives: prims, widthMm, heightMm };
}
