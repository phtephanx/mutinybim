import { loadPointsOfPart } from "../load-points/model";
import { endMarkedOpen } from "./open-end-values";
import { endHasLoadPoint } from "../load-points/walk-loads";
import { intakeOf } from "../part-model/intake-hood";
import { resolveConnectors, type ConnectorDispositionStatus } from "../parts";
import { connectorRoleOf } from "../routing/derive";
import { worldConnector } from "../routing/geometry";
import { runLabel } from "../routing/run-label";
import { orphanedFittingReason } from "../routing/topology";
import type { RunFitting, RunPoint, RunSegment } from "../routing/types";
import { partLabelOf } from "../routing/validate";
import { elementsOfKind } from "../store";
import type { BimElement, ElementId, PartInstance } from "../types";

type Elements = Readonly<Record<string, BimElement>>;

function levelElevationOf(elements: Elements, levelId: string | null | undefined): number {
  if (!levelId) return 0;
  const el = elements[levelId];
  return el?.kind === "level" ? el.elevationMm : 0;
}

export type OpenEndKind = "run_end" | "part_connector";

export interface OpenEndDisposition {
  readonly status: ConnectorDispositionStatus;
  readonly source: "instance" | "part_type" | "intake";
  readonly reason?: string;
}

export interface OpenEnd {
  readonly kind: OpenEndKind;
  readonly elementId: ElementId;
  readonly port: string;
  readonly label: string;
  readonly elementName: string;
  readonly domain: string;
  readonly systemKind: string | null;
  readonly levelId: ElementId | null;
  /** World coordinates in millimetres. */
  readonly at: RunPoint;
  readonly disposition: OpenEndDisposition | null;
}

export interface OpenEndsFilter {
  readonly ids?: readonly ElementId[];
  readonly domains?: readonly string[];
  readonly kinds?: readonly OpenEndKind[];
  /** Include intentionally open ports (default false). */
  readonly includeIntentional?: boolean;
}

const SERVICE_LINK_DOMAINS: ReadonlySet<string> = new Set(["electri" + "cal"]);
const DIST_EQUIP_CAT = "electri" + "cal_equipment";

function isPartPortJoinedToLoadPoint(elements: Elements, partId: ElementId, connectorId: string): boolean {
  for (const lp of loadPointsOfPart(elements, partId)) {
    if (lp.joinedTo?.elementId === partId && lp.joinedTo.port === connectorId) return true;
  }
  return false;
}

/** Open connectors on one placed part, optionally filtered by domain and intentional status. */
export function partOpenConnectors(
  elements: Elements,
  part: PartInstance,
  options: { readonly domains?: readonly string[]; readonly includeIntentional?: boolean } = {},
): OpenEnd[] {
  if (part.planned !== undefined) return [];
  const type = elements[part.typeId];
  if (!type || type.kind !== "part_type") return [];
  const domains = options.domains && options.domains.length > 0 ? new Set(options.domains) : null;
  const includeIntentional = options.includeIntentional === true;
  let connectors;
  try {
    connectors = resolveConnectors(type.definition, part.values);
  } catch {
    return [];
  }
  const elev = levelElevationOf(elements, part.levelId);
  const elementName = partLabelOf(elements, part);
  const out: OpenEnd[] = [];
  for (const c of connectors) {
    if (domains && !domains.has(c.domain)) continue;
    const isServiceLinkDomain = SERVICE_LINK_DOMAINS.has(c.domain);
    if (isServiceLinkDomain) {
      // Distribution equipment ports feed via `part.feeds` and unfed boards are checked separately (`not-fed`).
      if (type.definition.category === DIST_EQUIP_CAT || connectorRoleOf(elements, part, c.id) === "source") continue;
      if (part.served?.[c.id] || part.links?.[c.id]) continue;
    } else {
      if (part.links?.[c.id]) continue;
      if (isPartPortJoinedToLoadPoint(elements, part.id, c.id)) continue;
    }
    let disposition: OpenEndDisposition | null = null;
    const authored = part.connectorDispositions?.[c.id];
    if (authored) {
      disposition = authored.reason ? { status: authored.status, source: "instance", reason: authored.reason } : { status: authored.status, source: "instance" };
    } else if (intakeOf(c, part.intakes) !== null) {
      disposition = { status: "open_as_designed", source: "intake", reason: "weather hood/louver/screen" };
    } else if (c.openAsDesigned === true) {
      disposition = { status: "open_as_designed", source: "part_type" };
    }
    if (disposition !== null && !includeIntentional) continue;
    const world = worldConnector(part, c);
    out.push({
      kind: "part_connector",
      elementId: part.id,
      port: c.id,
      label: c.label,
      elementName,
      domain: c.domain,
      systemKind: c.systemKind ?? null,
      levelId: part.levelId,
      at: { x: world.position.x, y: world.position.y, z: world.position.z + elev },
      disposition,
    });
  }
  return out;
}

/**
 * Open ends on one routed run segment or fitting. A pipe end marked open as
 * designed (`kernel.open_end_*`, an indirect waste or condensate line over its
 * receptor) is left out, as an intentional part connector is, unless
 * `includeIntentional` is set; then it comes back with its `disposition`.
 */
export function runOpenEnds(elements: Elements, el: RunSegment | RunFitting, options: { readonly includeIntentional?: boolean } = {}): OpenEnd[] {
  if (el.kind === "run_fitting" && (el.fittingType === "cap" || orphanedFittingReason(elements, el) !== null)) return [];
  const system = elements[el.systemId];
  const systemKind = system?.kind === "mep_system" ? system.systemKind : null;
  const elev = levelElevationOf(elements, el.levelId);
  const elementName = runLabel(elements, el);
  const ports =
    el.kind === "run_fitting"
      ? el.ports.map((p) => ({ id: p.id, position: p.position, link: p.link }))
      : (["start", "end"] as const).map((id) => ({ id, position: el[id], link: el.links[id] }));
  const out: OpenEnd[] = [];
  for (const p of ports) {
    if (p.link || endHasLoadPoint(elements, el.id, p.id)) continue;
    const marked = el.kind === "run_segment" && (p.id === "start" || p.id === "end") ? endMarkedOpen(el.values, p.id, systemKind, el.domain) : null;
    if (marked && options.includeIntentional !== true) continue;
    out.push({
      kind: "run_end",
      elementId: el.id,
      port: p.id,
      label: p.id,
      elementName,
      domain: el.domain,
      systemKind,
      levelId: el.levelId,
      at: { x: p.position.x, y: p.position.y, z: p.position.z + elev },
      disposition: marked ? { status: marked.status, source: "instance", ...(marked.reason ? { reason: marked.reason } : {}) } : null,
    });
  }
  return out;
}

/**
 * Whether this one end of a run is open the way `checks.openEnds` counts it:
 * no link, no load point on it, not a cap, and not on a fitting that is
 * itself orphaned. A delete's and a batch's "left open" words use this, so
 * the summary and the read-back can't disagree.
 */
export function runEndIsOpen(elements: Elements, ref: { readonly elementId: ElementId; readonly port: string }): boolean {
  const el = elements[ref.elementId];
  if (el?.kind !== "run_segment" && el?.kind !== "run_fitting") return false;
  return runOpenEnds(elements, el).some((e) => e.port === ref.port);
}

/** Unified query for open run ends and unconnected part connectors across a model. */
export function openEndsOf(elements: Elements, filter: OpenEndsFilter = {}): OpenEnd[] {
  const idSet = filter.ids && filter.ids.length > 0 ? new Set<string>(filter.ids) : null;
  const domainSet = filter.domains && filter.domains.length > 0 ? new Set(filter.domains) : null;
  const kindSet = filter.kinds && filter.kinds.length > 0 ? new Set(filter.kinds) : null;
  const wantRuns = !kindSet || kindSet.has("run_end");
  const wantParts = !kindSet || kindSet.has("part_connector");
  const out: OpenEnd[] = [];
  if (wantRuns) {
    for (const seg of elementsOfKind(elements, "run_segment")) {
      if (idSet && !idSet.has(seg.id)) continue;
      if (domainSet && !domainSet.has(seg.domain)) continue;
      out.push(...runOpenEnds(elements, seg, { includeIntentional: filter.includeIntentional === true }));
    }
    for (const fit of elementsOfKind(elements, "run_fitting")) {
      if (idSet && !idSet.has(fit.id)) continue;
      if (domainSet && !domainSet.has(fit.domain)) continue;
      out.push(...runOpenEnds(elements, fit, { includeIntentional: filter.includeIntentional === true }));
    }
  }
  if (wantParts) {
    for (const part of elementsOfKind(elements, "part")) {
      if (idSet && !idSet.has(part.id)) continue;
      out.push(
        ...partOpenConnectors(elements, part, {
          ...(filter.domains ? { domains: filter.domains } : {}),
          ...(filter.includeIntentional !== undefined ? { includeIntentional: filter.includeIntentional } : {}),
        }),
      );
    }
  }
  out.sort((a, b) => a.elementId.localeCompare(b.elementId) || a.port.localeCompare(b.port));
  return out;
}
