import { z } from "zod";
import { performanceCurveIssues, performanceCurveSchema, type PerformanceCurve } from "../performance/curves";
import { partSectionSchematicSchema } from "./schematic";

/**
 * Composable ordered internal sections / sub-components and internal port-link
 * topology on a part type (`parts:sections_1` and `parts:schematic_1`).
 * Trade-neutral kernel primitive supporting ordered assembly chains,
 * multi-stream internal flow/control graphs, per-section performance curves,
 * operating schedule references, and sub-component BOM rollups across every discipline.
 */

export const PARTS_SECTIONS_FEATURE = "parts:sections_1";

const sectionParamValueSchema = z.union([z.number().finite(), z.string().max(400), z.boolean()]);

export const partSectionCurveRefSchema = z.union([
  performanceCurveSchema,
  z.string().trim().min(1).max(120),
]);

export type PartSectionCurveRef = PerformanceCurve | string;

export const PART_SECTION_PORT_DIRECTIONS = ["in", "out", "bidirectional"] as const;
export type PartSectionPortDirection = (typeof PART_SECTION_PORT_DIRECTIONS)[number];

/** Local port declared on an internal section for multi-stream internal routing. */
export const partSectionPortSchema = z
  .object({
    id: z.string().trim().min(1).max(40),
    direction: z.enum(PART_SECTION_PORT_DIRECTIONS),
    /** Trade-neutral stream or channel tag (e.g. "primary", "secondary", "control"). */
    stream: z.string().trim().min(1).max(40).optional(),
    label: z.string().trim().min(1).max(24).optional(),
    /** Optional normalized [x, y] anchor offset within the section frame. */
    at: z.tuple([z.number().finite().min(-1000).max(1000), z.number().finite().min(-1000).max(1000)]).optional(),
  })
  .strict();

export type PartSectionPort = z.infer<typeof partSectionPortSchema>;

export const partSectionSchema = z
  .object({
    /** Stable section id within this part type (e.g. `"intake"`, `"stage_1"`, `"mover"`). */
    id: z.string().trim().min(1).max(64),
    /** Human-readable section name shown in schedules, schematics, and BOM rollups. */
    name: z.string().trim().min(1).max(120),
    /** Trade-neutral or add-on-qualified functional role id. */
    role: z.string().trim().min(1).max(64),
    /** Optional explicit ordering index along the internal flow or assembly path (defaults to array index). */
    order: z.number().int().min(0).max(1000).optional(),
    /** Optional reference to a sub-component part type id in the model or library. */
    partTypeId: z.string().trim().min(1).max(120).optional(),
    /** Component quantity per parent part instance (default `1`). */
    quantity: z.number().int().min(1).max(1000).optional(),
    /** Optional connector ids on the parent part type that bind to this section (e.g. external ports). */
    connectorIds: z.array(z.string().trim().min(1).max(40)).max(16).optional(),
    /** Optional local ports on this section for internal `sectionLinks` wiring. */
    ports: z.array(partSectionPortSchema).max(16).optional(),
    /** Optional per-section schematic glyph/sizing override. */
    schematic: partSectionSchematicSchema.optional(),
    /** Optional classification code (e.g. UniFormat / MasterFormat) for BOM takeoff rollup. */
    classification: z.string().trim().min(1).max(80).optional(),
    /** Optional typed parameters owned by this section (e.g. rated capacity, efficiency, pressure drop). */
    params: z.record(z.string().trim().min(1).max(64), sectionParamValueSchema).optional(),
    /** Optional inline performance curves or library curve keys keyed by metric name. */
    curves: z.record(z.string().trim().min(1).max(64), partSectionCurveRefSchema).optional(),
    /** Optional operating schedule key referencing a library or model schedule. */
    scheduleKey: z.string().trim().min(1).max(120).optional(),
  })
  .strict();

export type PartSection = z.infer<typeof partSectionSchema>;

/** Endpoint inside a part's internal component graph: either an external connector or an internal section port. */
export const partGraphEndpointSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("connector"),
      connectorId: z.string().trim().min(1).max(40),
    })
    .strict(),
  z
    .object({
      kind: z.literal("section"),
      sectionId: z.string().trim().min(1).max(64),
      portId: z.string().trim().min(1).max(40).optional(),
    })
    .strict(),
]);

export type PartGraphEndpoint = z.infer<typeof partGraphEndpointSchema>;

export const PART_SECTION_LINK_KINDS = [
  "flow",
  "return",
  "bypass",
  "control",
  "thermal_coupling",
  "power",
] as const;
export type PartSectionLinkKind = (typeof PART_SECTION_LINK_KINDS)[number];

/** Directed connection between external connectors and/or internal sections inside a `PartTypeDefinition`. */
export const partSectionLinkSchema = z
  .object({
    id: z.string().trim().min(1).max(64),
    from: partGraphEndpointSchema,
    to: partGraphEndpointSchema,
    /** Trade-neutral stream or channel tag (e.g. "primary", "secondary", "bypass", "control"). */
    stream: z.string().trim().min(1).max(40).optional(),
    /** Semantic link kind (`flow` default). */
    kind: z.enum(PART_SECTION_LINK_KINDS).optional(),
    label: z.string().trim().min(1).max(48).optional(),
  })
  .strict();

export type PartSectionLink = z.infer<typeof partSectionLinkSchema>;

export interface PartSectionIssue {
  readonly field: string;
  readonly message: string;
}

export interface PartSectionBomLine {
  readonly sectionId: string;
  readonly name: string;
  readonly role: string;
  readonly quantity: number;
  readonly classification?: string;
  readonly partTypeId?: string;
}

/** Returns sections sorted deterministically by explicit `order` (tie-broken by original array index). */
export function orderedPartSections(
  sections: readonly PartSection[] | undefined,
): readonly PartSection[] {
  if (!sections || sections.length === 0) return [];
  return sections
    .map((section, idx) => ({ section, idx }))
    .sort((a, b) => {
      const oa = a.section.order ?? a.idx;
      const ob = b.section.order ?? b.idx;
      return oa !== ob ? oa - ob : a.idx - b.idx;
    })
    .map((entry) => entry.section);
}

/** Validates composable sections, local ports, connector references, and inline performance curves on a part type. */
export function partSectionIssues(
  sections: readonly PartSection[] | undefined,
  knownConnectorIds: ReadonlySet<string>,
  topLevelCurves?: Readonly<Record<string, PartSectionCurveRef>>,
): PartSectionIssue[] {
  const issues: PartSectionIssue[] = [];
  if (topLevelCurves) {
    for (const [key, ref] of Object.entries(topLevelCurves)) {
      if (typeof ref !== "string") {
        for (const msg of performanceCurveIssues(ref)) {
          issues.push({ field: `curves.${key}`, message: msg });
        }
      }
    }
  }
  if (!sections || sections.length === 0) return issues;
  const ids = new Set<string>();
  for (const s of sections) {
    if (ids.has(s.id)) {
      issues.push({ field: `sections.${s.id}`, message: `Section "${s.id}" is defined twice.` });
    }
    ids.add(s.id);
    const seenPorts = new Set<string>();
    for (const p of s.ports ?? []) {
      if (seenPorts.has(p.id)) {
        issues.push({
          field: `sections.${s.id}.ports.${p.id}`,
          message: `Section "${s.id}" declares port "${p.id}" twice.`,
        });
      }
      seenPorts.add(p.id);
    }
    for (const cid of s.connectorIds ?? []) {
      if (!knownConnectorIds.has(cid)) {
        issues.push({
          field: `sections.${s.id}.connectorIds`,
          message: `Section "${s.id}" references unknown connector "${cid}".`,
        });
      }
    }
    if (s.curves) {
      for (const [key, ref] of Object.entries(s.curves)) {
        if (typeof ref !== "string") {
          for (const msg of performanceCurveIssues(ref)) {
            issues.push({ field: `sections.${s.id}.curves.${key}`, message: msg });
          }
        }
      }
    }
  }
  return issues;
}

/** Validates internal `sectionLinks` against declared external connectors and section/port ids. */
export function partSectionLinksIssues(
  sections: readonly PartSection[] | undefined,
  sectionLinks: readonly PartSectionLink[] | undefined,
  knownConnectorIds: ReadonlySet<string>,
): PartSectionIssue[] {
  if (!sectionLinks || sectionLinks.length === 0) return [];
  const issues: PartSectionIssue[] = [];
  const sectionById = new Map<string, PartSection>();
  for (const s of sections ?? []) sectionById.set(s.id, s);

  const checkEndpoint = (linkId: string, side: "from" | "to", ep: PartGraphEndpoint) => {
    if (ep.kind === "connector") {
      if (!knownConnectorIds.has(ep.connectorId)) {
        issues.push({
          field: `sectionLinks.${linkId}.${side}`,
          message: `Section link "${linkId}" references unknown connector "${ep.connectorId}".`,
        });
      }
      return;
    }
    const sec = sectionById.get(ep.sectionId);
    if (!sec) {
      issues.push({
        field: `sectionLinks.${linkId}.${side}`,
        message: `Section link "${linkId}" references unknown section "${ep.sectionId}".`,
      });
      return;
    }
    if (ep.portId !== undefined) {
      if (!sec.ports || !sec.ports.some((p) => p.id === ep.portId)) {
        issues.push({
          field: `sectionLinks.${linkId}.${side}`,
          message: `Section link "${linkId}" references unknown port "${ep.portId}" on section "${ep.sectionId}".`,
        });
      }
    }
  };

  const seenIds = new Set<string>();
  for (const link of sectionLinks) {
    if (seenIds.has(link.id)) {
      issues.push({ field: `sectionLinks.${link.id}`, message: `Section link "${link.id}" is defined twice.` });
    }
    seenIds.add(link.id);
    checkEndpoint(link.id, "from", link.from);
    checkEndpoint(link.id, "to", link.to);
  }
  return issues;
}

const SECTION_FLOW_CACHE = new WeakMap<readonly PartSectionLink[], Map<string, readonly string[]>>();

// Scope a section to its stream, including when an ID contains a separator.
function flowVertex(ep: PartGraphEndpoint, stream?: string): string {
  return ep.kind === "connector" ? `c:${ep.connectorId}` : `s:${ep.sectionId.length}:${ep.sectionId}:${stream ?? ""}`;
}

function addEdge<T>(adj: Map<string, T[]>, from: string, to: T): void {
  const edges = adj.get(from);
  if (edges) edges.push(to);
  else adj.set(from, [to]);
}

/**
 * Index directed flow and return links once per part. External connectors
 * begin a path on any stream. At a section, pass the arriving link's stream
 * to keep independent streams separate. Bypass branches are opt-in.
 */
export function sectionFlowSteps(links: readonly PartSectionLink[] | undefined, includeBypass = false): (from: PartGraphEndpoint, stream?: string) => readonly PartSectionLink[] {
  const adj = new Map<string, PartSectionLink[]>();
  for (const link of links ?? []) {
    const kind = link.kind ?? "flow";
    if (kind === "flow" || kind === "return" || (includeBypass && kind === "bypass")) {
      addEdge(adj, flowVertex(link.from, link.stream), link);
    }
  }
  return (from, stream) => adj.get(flowVertex(from, stream)) ?? [];
}

/**
 * Trace the section IDs in normal flow order, stopping at a boundary
 * (inclusive) or external connector. A starting section can have multiple
 * streams. Downstream, follow only the stream on which each section is entered.
 */
export function sectionFlowTracer(links: readonly PartSectionLink[] | undefined): (starts: readonly PartGraphEndpoint[], stopAt?: string) => string[] {
  const steps = sectionFlowSteps(links);
  const streams = new Map<string, Set<string>>();
  for (const { from, stream, kind = "flow" } of links ?? []) {
    if (!stream || from.kind !== "section" || (kind !== "flow" && kind !== "return")) continue;
    const set = streams.get(from.sectionId) ?? new Set<string>();
    set.add(stream);
    streams.set(from.sectionId, set);
  }
  return (starts, stopAt) => {
    const seen = new Set<string>();
    const result = new Set<string>();
    const queue: { point: PartGraphEndpoint; stream?: string }[] = [];
    const visit = (point: PartGraphEndpoint, stream?: string) => {
      const key = flowVertex(point, stream);
      if (seen.has(key)) return;
      seen.add(key);
      if (point.kind === "section") {
        result.add(point.sectionId);
        if (point.sectionId === stopAt) return;
      }
      queue.push({ point, stream });
    };
    for (const start of starts) {
      visit(start);
      if (start.kind === "section") for (const stream of streams.get(start.sectionId) ?? []) visit(start, stream);
    }
    for (const { point, stream } of queue) {
      for (const link of steps(point, stream)) if (link.to.kind === "section") visit(link.to, link.stream);
    }
    return [...result];
  };
}

function computeSectionFlowIndex(sectionLinks: readonly PartSectionLink[]): Map<string, readonly string[]> {
  const adj = new Map<string, string[]>();
  const connectors = new Set<string>();
  for (const link of sectionLinks) {
    const kind = link.kind ?? "flow";
    if (kind !== "flow" && kind !== "return" && kind !== "bypass") continue;
    const a = flowVertex(link.from, link.stream);
    const b = flowVertex(link.to, link.stream);
    addEdge(adj, a, b);
    addEdge(adj, b, a);
    if (link.from.kind === "connector") connectors.add(link.from.connectorId);
    if (link.to.kind === "connector") connectors.add(link.to.connectorId);
  }
  const index = new Map<string, readonly string[]>();
  for (const connectorId of connectors) {
    const start = `c:${connectorId}`;
    const seen = new Set<string>([start]);
    const queue = [start];
    const out: string[] = [];
    for (let head = 0; head < queue.length; head++) {
      const cur = queue[head]!;
      for (const next of adj.get(cur) ?? []) {
        if (seen.has(next)) continue;
        seen.add(next);
        if (next.startsWith("c:")) {
          out.push(next.slice(2));
        } else {
          queue.push(next);
        }
      }
    }
    index.set(connectorId, out);
  }
  return index;
}

/**
 * Returns every other external `connectorId` reachable from `connectorId`
 * through internal `"flow"` / `"return"` / `"bypass"` links in `sectionLinks`.
 * Scopes internal section vertices by `link.stream` when declared so multi-stream
 * heat-exchange sections do not short independent fluids, and memoizes per
 * `sectionLinks` array for O(1) hot-path lookups.
 */
export function sectionFlowConnectedConnectors(
  sectionLinks: readonly PartSectionLink[] | undefined,
  connectorId: string,
): string[] {
  if (!sectionLinks || sectionLinks.length === 0) return [];
  let index = SECTION_FLOW_CACHE.get(sectionLinks);
  if (!index) {
    index = computeSectionFlowIndex(sectionLinks);
    SECTION_FLOW_CACHE.set(sectionLinks, index);
  }
  return [...(index.get(connectorId) ?? [])];
}

/** Projects a parent part type's ordered sub-components into BOM takeoff lines for one instance. */
export function partSectionBomLines(
  sections: readonly PartSection[] | undefined,
): readonly PartSectionBomLine[] {
  return orderedPartSections(sections).map((s) => ({
    sectionId: s.id,
    name: s.name,
    role: s.role,
    quantity: s.quantity ?? 1,
    ...(s.classification ? { classification: s.classification } : {}),
    ...(s.partTypeId ? { partTypeId: s.partTypeId } : {}),
  }));
}
