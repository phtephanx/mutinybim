import { elementsOfKind, pushTo, linksFedFrom, organizationOf, phaseCreatedOf, type ServiceLink, type UnitSystem, formatFieldTemplate, resolveField, type OneLineTextLine, type BimElement, type ElementId, type PartInstance, type PartTypeElement, DEFAULT_DIAGRAM_LABELS, type DiagramHints, type DiagramLabelKind, type DiagramEdge, type DiagramGraph, type DiagramNode, type DiagramWarning } from "@permitzip/bim-kernel";
import { electricalLinkDesign } from "../catalog/feeder-types";
import { fedFromTextMismatch } from "../connections/fed-from";
import { estimatedFeederLengthFt, faultCurrentAt, faultCurrentKA, type FeederLengthMode } from "../calc/fault-current";
import { explicitOneLineKind, type OneLineEquipmentKind as OneLineKind, type OneLineProtectiveDevice as OneLineDevice } from "./one-line-layout";
import { distributionOf, electricalConnectorOf, electricalName, type DistributionInfo } from "../connections/systems";
import { feederEdgeLabels, voltageSystemText } from "../fields/electrical-resolver";
import { equipmentRole } from "../connections/equipment-role";
import { secondaryBond } from "./transformer";

/**
 * The electrical distribution graph, read from served-from links: every piece
 * of electrical equipment, hung under the equipment whose feeder serves it.
 * Nothing is copied: names, ratings, systems, enclosures, breakers and feeder
 * types are read through the field resolver each time, so the diagram is the
 * model. Shared by the one-line and the electrical riser.
 */

type Elements = Readonly<Record<string, BimElement>>;

const DISCONNECT: ReadonlySet<OneLineKind> = new Set(["disconnect", "fused_disconnect", "breaker_disconnect"]);
const BUS: ReadonlySet<OneLineKind> = new Set(["switchboard", "panelboard", "mcc"]);
/** Equipment that may start a service (no warning when nothing feeds it). */
const SERVICE_START: ReadonlySet<string> = new Set<OneLineKind>(["utility", "meter", "ct_cabinet", "tap_box", "switchboard", "generator"]);

function typeOf(elements: Elements, part: PartInstance): PartTypeElement | null {
  const t = elements[part.typeId];
  return t?.kind === "part_type" ? t : null;
}

/** How a piece of electrical equipment draws on a one-line: an explicit `one_line_kind` value, its type's name, else what it distributes. */
export function oneLineKindOf(elements: Elements, part: PartInstance, info: DistributionInfo | null): OneLineKind {
  const explicit = explicitOneLineKind(elements, part, info?.kind);
  if (explicit) return explicit;
  const type = typeOf(elements, part);
  const role = type && equipmentRole(part, type, info);
  if (role) return role;
  if (info?.kind === "switchboard") return "switchboard";
  if (info?.kind === "panelboard") return "panelboard";
  return type?.definition.category === "mechanical_equipment" ? "motor" : "equipment";
}

function labelKindOf(kind: OneLineKind): DiagramLabelKind {
  if (BUS.has(kind)) return "bus";
  return kind === "transformer" ? "transformer" : "equipment";
}

/** Keep both ratings when a disconnect's switch and protective device differ. */
function disconnectRatingLine(elements: Elements, { part, info, kind }: Candidate): OneLineTextLine | null {
  if (!DISCONNECT.has(kind)) return null;
  const bus = resolveField(elements, part.id, "bus_rating");
  const main = resolveField(elements, part.id, "main_rating");
  const breaker = info?.ocpdRole === "integral_ocpd" && !info.fused;
  if (!main.text) return bus.text ? { text: `${bus.text}A` } : null;
  if (bus.text && bus.value === main.value) return { text: `${bus.text}A ${breaker ? "MCB" : "FUSED"}` };
  const prefix = bus.text ? `${bus.text}A, ` : "";
  return { text: `${prefix}${main.text}A ${breaker ? "MCB" : "FUSES"}` };
}

/** The rating sits under the mark. A custom equipment label already owns the lines, so it is left as written. */
function withDisconnectRating(elements: Elements, candidate: Candidate, body: readonly OneLineTextLine[], customEquipment: boolean): OneLineTextLine[] {
  if (customEquipment) return [...body];
  const rating = disconnectRatingLine(elements, candidate);
  if (!rating) return [...body];
  const [name, ...rest] = body;
  return name ? [name, rating, ...rest] : [rating, ...rest];
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export const NOT_PLACED_MARK = "NOT PLACED";

/** A planned part is on the one-line like any other (it is the model), drawn dashed and marked so nobody mistakes it for drawn gear. */
function plannedOf(part: PartInstance): { readonly levelId: string | null; readonly extra: readonly OneLineTextLine[]; readonly flag: { readonly planned?: true } } {
  if (part.planned === undefined) return { levelId: part.levelId, extra: [], flag: {} };
  return { levelId: part.planned.levelHint ?? null, extra: [{ text: NOT_PLACED_MARK }], flag: { planned: true } };
}

function feedEdge(
  elements: Elements,
  link: ServiceLink,
  fedId: string,
  parentKind: OneLineKind,
  schematic: boolean,
  lengthMode: FeederLengthMode = "explicit",
  showFeederLoads = false,
): DiagramEdge {
  const design = electricalLinkDesign(link);
  const rating = design?.ratingA;
  // A disconnect already shows its device. Conductors leaving a tap have no integral breaker.
  const omitBreaker = DISCONNECT.has(parentKind) || parentKind === "tap_box";
  const device: OneLineDevice = omitBreaker ? "none" : rating !== undefined ? "breaker" : BUS.has(parentKind) && parentKind !== "switchboard" ? "breaker" : "none";
  const { breaker, conductors } = feederEdgeLabels(elements, link, fedId);
  const mark = design?.feederType;
  const explicitLen = design?.lengthFt;
  const derivedLen = explicitLen === undefined && lengthMode !== "explicit" ? estimatedFeederLengthFt(elements, link.source.elementId, fedId, lengthMode) : null;
  const lengthFt = explicitLen ?? (derivedLen !== null ? Math.round(derivedLen * 10) / 10 : undefined);
  let load: string | undefined;
  if (!schematic && showFeederLoads) {
    const demandRes = resolveField(elements, fedId, "demand_kva");
    const connectedRes = resolveField(elements, fedId, "connected_kva");
    const demandNum = typeof demandRes.value === "number" && demandRes.value > 0 ? demandRes.value : null;
    const connectedNum = typeof connectedRes.value === "number" && connectedRes.value > 0 ? connectedRes.value : null;
    const fmtKva = (v: number) => `${Math.round(v * 10) / 10} kVA`;
    load =
      demandNum !== null
        ? connectedNum !== null && Math.abs(connectedNum - demandNum) > 0.05
          ? `${fmtKva(demandNum)} DEM (${fmtKva(connectedNum)} CONN)`
          : `${fmtKva(demandNum)} DEM`
        : connectedNum !== null
          ? `${fmtKva(connectedNum)} CONN`
          : undefined;
  }
  return {
    linkId: link.id,
    device,
    ...(!omitBreaker && breaker ? { deviceLabel: breaker } : {}),
    ...(!schematic && conductors ? { conductors } : {}),
    ...(!schematic && lengthFt !== undefined ? { lengthFt } : {}),
    ...(mark ? { typeMark: mark } : {}),
    ...(load ? { load } : {}),
  };
}

interface Candidate {
  readonly part: PartInstance;
  readonly info: DistributionInfo | null;
  readonly kind: OneLineKind;
  readonly name: string;
  /** The feeder serving it and from what, when the source is also electrical equipment. */
  readonly supply: ServiceLink | null;
  readonly emergency: ServiceLink | null;
}

/** A branch-circuit load big enough to draw (a motor or unit): mechanical equipment, or a device of two or more poles. */
function drawnLoad(elements: Elements, part: PartInstance, connector: string): boolean {
  const type = typeOf(elements, part);
  if (!type) return false;
  if (type.definition.category === "mechanical_equipment") return true;
  if (type.definition.category === "electrical_equipment") return true;
  return (electricalConnectorOf(elements, part, connector)?.poles ?? 1) >= 2;
}

/** The electrical distribution as a diagram graph. */
/** Electrical's own switches on a one-line view (beside the kernel's diagram hints). */
export interface ElectricalDiagramHints extends DiagramHints {
  /** Print the available fault current at each bus ("AFC 22 kA"). Absent: off. */
  readonly faultCurrent?: boolean;
  /** How feeder length is obtained when not explicitly entered on the feeder ("explicit" | "shortest" | "manhattan"). */
  readonly lengthMode?: FeederLengthMode;
  /** Print demand/connected kVA tags on feeder edges (requires electrical load aggregation). Absent: off. */
  readonly showFeederLoads?: boolean;
}

/** Show the same whole amperes as the fault-current report, expressed in kA. */
export function afcLine(elements: Elements, partId: string, lengthMode?: FeederLengthMode): string | null {
  const node = faultCurrentAt(elements, partId, lengthMode ? { lengthMode } : undefined);
  if (!node) return null;
  if (node.availableA !== null) {
    return `AFC ${faultCurrentKA(node.availableA)} kA`;
  }
  // No value anywhere upstream: the service needs the utility's figure; otherwise a step on the way is missing.
  return node.trail.length === 0 ? "AFC: utility value needed" : "AFC: not known (see Fault current)";
}

export function electricalDiagramGraph(elements: Elements, hints: ElectricalDiagramHints = {}, demolitionPattern: "dotted" | "dashed" = "dotted", units?: UnitSystem): DiagramGraph {
  const detail = hints.detail ?? "full";
  const schematic = detail === "schematic";
  const showFeederLoads = hints.showLinkLoads === true || hints.showFeederLoads === true;
  const minLoadRatingA = hints.minLoadRatingA ?? 0;
  const phaseScope = hints.phaseScope ?? "all";
  const org = organizationOf({ elements, connections: [] });
  const existingPhaseIds = new Set<string>();
  for (const p of org.phases) {
    if (p.id === "phase-existing" || /exist/i.test(p.entry.name)) existingPhaseIds.add(p.id);
  }
  const partPhaseInfo = (part: PartInstance, name?: string): { readonly keep: boolean; readonly existing: boolean; readonly demo: boolean } => {
    const isDemo = Boolean(part.phaseDemolished);
    const created = phaseCreatedOf(org, part);
    const isExisting = (created !== undefined && existingPhaseIds.has(created)) || (name !== undefined && /\(\s*e(?:xist(?:ing)?)?\s*\)/i.test(name));
    if (phaseScope === "all") return { keep: true, existing: isExisting, demo: isDemo };
    if (phaseScope === "new") return { keep: !isDemo, existing: isExisting, demo: false };
    if (phaseScope === "existing") return { keep: isExisting && !isDemo, existing: isExisting, demo: false };
    // "demolition": show existing & demolished equipment (hide brand-new construction).
    return { keep: isExisting || isDemo, existing: isExisting, demo: isDemo };
  };
  const phaseNote = ({ demo }: ReturnType<typeof partPhaseInfo>) => demo ? [{ text: "(TO BE DEMOLISHED)" }] : [];
  const phaseStyle = ({ demo, existing }: ReturnType<typeof partPhaseInfo>) =>
    demo ? { tone: "halftone" as const, pattern: demolitionPattern } : existing ? { tone: "halftone" as const } : {};
  const reads = new Set<ElementId>();
  const candidates = new Map<string, Candidate>();
  for (const el of elementsOfKind(elements, "part")) {
    const type = typeOf(elements, el);
    if (type?.definition.category !== "electrical_equipment") continue;
    if (!partPhaseInfo(el).keep) continue;
    const info = distributionOf(elements, el);
    const kind = oneLineKindOf(elements, el, info);
    const served = Object.entries(el.served ?? {}).sort(([a], [b]) => cmp(a, b));
    let supply: ServiceLink | null = null;
    let emergency: ServiceLink | null = null;
    for (const [connector, linkId] of served) {
      const link = elements[linkId];
      if (link?.kind !== "service_link" || link.trade !== "electrical") continue;
      if (/emerg|alternate|standby/i.test(connector)) emergency = emergency ?? link;
      else if (connector === info?.input || supply === null) supply = connector === info?.input ? link : (supply ?? link);
    }
    candidates.set(el.id, { part: el, info, kind, name: electricalName(elements, el), supply, emergency });
  }

  const hidden = new Set(hints.hidden ?? []);
  const childrenOf = new Map<string, Candidate[]>();
  const parentOf = new Map<string, string>();
  for (const c of candidates.values()) {
    const src = c.supply?.source.elementId;
    if (src && candidates.has(src) && src !== c.part.id) {
      parentOf.set(c.part.id, src);
      pushTo(childrenOf, src, c);
    }
  }
  const positionKey = (c: Candidate) => Math.min(...(c.supply?.source.positions.length ? c.supply.source.positions : [Number.MAX_SAFE_INTEGER]));
  // Feeds from equipment with no numbered positions (a tap box) have no slot to order by: the normal service continues first, separately metered services after.
  const ownService = (c: Candidate) => {
    const v = resolveField(elements, c.part.id, "service").value;
    return typeof v === "string" && v.trim() !== "" ? 1 : 0;
  };
  const ordered = (parentId: string, kids: readonly Candidate[]): Candidate[] => {
    const base = [...kids].sort((a, b) => positionKey(a) - positionKey(b) || ownService(a) - ownService(b) || cmp(a.name, b.name) || cmp(a.part.id, b.part.id));
    const wanted = hints.order?.[parentId];
    if (!wanted) return base;
    const rank = new Map(wanted.map((id, i) => [id, i]));
    return [...base].sort((a, b) => (rank.get(a.part.id) ?? wanted.length) - (rank.get(b.part.id) ?? wanted.length) || base.indexOf(a) - base.indexOf(b));
  };

  const warnings: DiagramWarning[] = [];
  const labels = (kind: DiagramLabelKind) => {
    const lines = hints.labels?.[kind] ?? DEFAULT_DIAGRAM_LABELS[detail][kind];
    if (kind !== "equipment" || hints.labels?.equipment !== undefined) return lines;
    return [lines[0] ?? "{name}", "{wireway_size}", ...lines.slice(1)];
  };
  function textLines(elements: Elements, elementId: string, templates: readonly string[]): OneLineTextLine[] {
    const out: OneLineTextLine[] = [];
    templates.forEach((t, i) => {
      const line = formatFieldTemplate(elements, elementId, t, { unitSystem: units }).text.toUpperCase();
      if (line) out.push({ text: line, ...(i === 0 ? { bold: true } : {}) });
    });
    return out;
  }
  const visited = new Set<string>();

  const includeEquipment = new Set(hints.includeEquipmentIds ?? []);
  const excludeEquipment = new Set(hints.excludeEquipmentIds ?? []);

  const loadsOf = (c: Candidate, service: string): DiagramNode[] => {
    const isDisconnect = DISCONNECT.has(c.kind);
    if (!BUS.has(c.kind) && !isDisconnect) return [];
    if (!hints.showLoads && includeEquipment.size === 0) return [];
    const out: DiagramNode[] = [];
    for (const link of linksFedFrom(elements, c.part.id)) {
      if (link.role !== "branch" && !isDisconnect) continue;
      const rating = electricalLinkDesign(link)?.ratingA;
      for (const m of link.members) {
        const member = elements[m.elementId];
        if (member?.kind !== "part" || candidates.has(member.id) || hidden.has(member.id) || excludeEquipment.has(member.id) || visited.has(member.id) || !drawnLoad(elements, member, m.connector)) continue;
        const pinnedIn = includeEquipment.has(member.id);
        if (!pinnedIn) {
          if (!hints.showLoads) continue;
          if (minLoadRatingA > 0 && (rating ?? 0) < minLoadRatingA) continue;
        }
        const memberName = electricalName(elements, member);
        const phaseCheck = partPhaseInfo(member, memberName);
        if (!phaseCheck.keep) continue;
        visited.add(member.id);
        reads.add(link.id);
        reads.add(member.id);
        const type = typeOf(elements, member);
        const where = plannedOf(member);
        const poles = link.source.positions.length;
        const circuit = poles > 0 ? `${c.name}-${[...link.source.positions].sort((a, b) => a - b).join(",")}` : "";
        out.push({
          id: member.id,
          elementId: member.id,
          kind: type?.definition.category === "mechanical_equipment" ? "motor" : "equipment",
          labelKind: "equipment",
          name: memberName,
          lines: [
            { text: (member.mark || memberName).toUpperCase(), bold: true },
            ...(circuit ? [{ text: circuit.toUpperCase() }] : []),
            ...phaseNote(phaseCheck),
            ...where.extra,
          ],
          levelId: where.levelId,
          ...where.flag,
          ...phaseStyle(phaseCheck),
          service,
          feed: { linkId: link.id, device: isDisconnect ? "none" : "breaker", ...(rating !== undefined && !isDisconnect ? { deviceLabel: `${rating}A${poles > 0 ? `/${poles}P` : ""}` } : {}) },
          children: [],
        });
      }
    }
    return out.sort((a, b) => cmp(a.name, b.name) || cmp(a.id, b.id));
  };

  const build = (c: Candidate, parent: Candidate | null, parentService: string): DiagramNode | null => {
    if (hidden.has(c.part.id) || visited.has(c.part.id)) return null;
    visited.add(c.part.id);
    reads.add(c.part.id);
    reads.add(c.part.typeId);
    if (c.supply) reads.add(c.supply.id);
    const own = resolveField(elements, c.part.id, "service").value;
    const service = typeof own === "string" && own ? own : parentService;
    const labelKind = labelKindOf(c.kind);
    const where = plannedOf(c.part);
    const lengthMode: FeederLengthMode = hints.lengthMode ?? "explicit";
    const afc = hints.faultCurrent === true && c.info && c.info.kind !== "transformer" ? afcLine(elements, c.part.id, lengthMode) : null;
    const phaseInfo = partPhaseInfo(c.part, c.name);
    const bond = c.kind === "transformer" ? secondaryBond(c.part, typeOf(elements, c.part), c.info) : null;
    const lines = [...withDisconnectRating(elements, c, textLines(elements, c.part.id, labels(labelKind)), hints.labels?.equipment !== undefined), ...(bond?.label ? [{ text: bond.label }] : []), ...(afc ? [{ text: afc }] : []), ...phaseNote(phaseInfo), ...where.extra];
    // Bus against the breaker that feeds it (V3: change one, forget the other).
    if (c.supply && parent && c.info && c.info.kind !== "transformer" && c.info.busA !== null) {
      const rating = electricalLinkDesign(c.supply)?.ratingA;
      if (rating !== undefined && rating < c.info.busA) {
        warnings.push({ kind: "bus_above_feeding_breaker", elementId: c.part.id, short: `${c.info.busA}A BUS FED BY ${rating}A BREAKER`, message: `${c.name}'s ${c.info.busA} A bus is fed by a ${rating} A breaker in ${parent.name}; most of the time the breaker matches the bus. Raise the breaker, or keep it and note why.` });
      } else if (rating !== undefined && rating > c.info.busA) {
        warnings.push({ kind: "breaker_above_bus", elementId: c.part.id, short: `${rating}A BREAKER ON ${c.info.busA}A BUS`, message: `${c.name}'s ${c.info.busA} A bus is fed by a ${rating} A breaker in ${parent.name}, larger than the bus it protects. Lower the breaker or raise the bus.` });
      }
    }
    const mismatch = c.supply && parent ? fedFromTextMismatch(elements, c.part.id) : null;
    if (mismatch) {
      warnings.push({ kind: "fed_from_text_mismatch", elementId: c.part.id, short: `FED FROM TEXT SAYS ${mismatch.typed.toUpperCase()}`, message: `${c.name}'s typed Fed from says "${mismatch.typed}", but its feeder comes from ${mismatch.linkedSourceName}. Schedules and this diagram show ${mismatch.linkedSourceName}; clear the typed text or re-feed ${c.name}.` });
    }
    if (!parent && !SERVICE_START.has(c.kind) && c.kind !== "transformer") {
      warnings.push({ kind: "not_fed", elementId: c.part.id, short: "NOT FED", message: `${c.name} is not fed from anything yet; feed it from a panel or switchboard so it shows under what serves it.` });
    }
    const kids = ordered(c.part.id, childrenOf.get(c.part.id) ?? []).flatMap((k) => {
      const n = build(k, c, service);
      return n ? [n] : [];
    });
    const loads = loadsOf(c, service);
    const future = Array.from({ length: BUS.has(c.kind) ? (hints.futureSpaces?.[c.part.id] ?? 0) : 0 }, (_, i): DiagramNode => ({
      id: `future:${c.part.id}:${i + 1}`,
      elementId: null,
      kind: "equipment",
      labelKind: "equipment",
      name: "Space",
      lines: [{ text: "SPACE FOR FUTURE", bold: true }],
      levelId: where.levelId,
      service,
      feed: { linkId: null, device: "breaker" },
      children: [],
      placeholder: true,
    }));
    let emergency: DiagramNode | undefined;
    if (c.kind === "ats" && c.emergency) {
      const src = candidates.get(c.emergency.source.elementId);
      if (src && (src.kind === "generator" || src.kind === "utility") && (childrenOf.get(src.part.id) ?? []).length === 0 && !visited.has(src.part.id) && !hidden.has(src.part.id)) {
        visited.add(src.part.id);
        reads.add(src.part.id);
        reads.add(c.emergency.id);
        const sourcePhase = partPhaseInfo(src.part, src.name);
        const sourceLocation = plannedOf(src.part);
        emergency = {
          id: src.part.id,
          elementId: src.part.id,
          kind: src.kind,
          labelKind: "equipment",
          name: src.name,
          lines: [...textLines(elements, src.part.id, labels("equipment")), ...phaseNote(sourcePhase), ...sourceLocation.extra],
          levelId: sourceLocation.levelId,
          ...sourceLocation.flag,
          ...phaseStyle(sourcePhase),
          service: "emergency",
          feed: feedEdge(elements, c.emergency, c.part.id, src.kind, schematic, lengthMode),
          children: [],
        };
      }
    }
    return {
      id: c.part.id,
      elementId: c.part.id,
      kind:
        (c.kind === "motor" || c.kind === "equipment") && kids.length + loads.length > 0
          ? "panelboard"
          : c.kind === "meter" && kids.length > 1
            ? "switchboard"
            : c.kind,
      labelKind,
      ...(bond?.ground ? { ground: true } : {}),
      name: c.name,
      lines,
      levelId: where.levelId,
      service,
      ...where.flag,
      ...phaseStyle(phaseInfo),
      ...(c.supply && parent ? { feed: feedEdge(elements, c.supply, c.part.id, parent.kind, schematic, lengthMode, showFeederLoads) } : {}),
      children: [...kids, ...loads, ...future],
      ...(emergency ? { emergency } : {}),
      ...(BUS.has(c.kind) && c.info?.mainA !== null && c.info?.mainA !== undefined ? { mainBreaker: true } : {}),
    };
  };

  const rootCandidates = [...candidates.values()].filter((c) => !parentOf.has(c.part.id)).sort((a, b) => cmp(a.name, b.name) || cmp(a.part.id, b.part.id));
  const rootOrder = hints.order?.["$roots"];
  if (rootOrder) {
    const rank = new Map(rootOrder.map((id, i) => [id, i]));
    rootCandidates.sort((a, b) => (rank.get(a.part.id) ?? rootOrder.length) - (rank.get(b.part.id) ?? rootOrder.length));
  }
  // An emergency source drawn beside its transfer switch is not a root of its own.
  const emergencyOnly = new Set([...candidates.values()].flatMap((c) => (c.kind === "ats" && c.emergency ? [c.emergency.source.elementId] : [])));
  const wantRoots = hints.roots ? new Set(hints.roots) : null;
  const roots: DiagramNode[] = [];
  for (const c of rootCandidates) {
    if (wantRoots && !wantRoots.has(c.part.id)) continue;
    if (emergencyOnly.has(c.part.id) && (childrenOf.get(c.part.id) ?? []).length === 0) continue;
    const n = build(c, null, "normal");
    if (n) roots.push(n);
  }
  // Equipment fed in a loop never reaches a root: draw it so it is seen, and say why.
  for (const c of [...candidates.values()].sort((a, b) => cmp(a.part.id, b.part.id))) {
    if (visited.has(c.part.id) || hidden.has(c.part.id) || wantRoots || emergencyOnly.has(c.part.id)) continue;
    warnings.push({ kind: "loop", elementId: c.part.id, short: "FEEDER LOOP", message: `${c.name} is fed in a loop (it is, through its feeders, fed from itself); cut one feeder.` });
    const n = build(c, null, "normal");
    if (n) roots.push(n);
  }
  for (const w of warnings) reads.add(w.elementId);
  return { roots, warnings, reads: [...reads].sort() };
}

/**
 * The utility source drawn above a service root: named for the system it
 * supplies. Only above equipment that starts a service (meter, CT cabinet,
 * switchboard, a service transformer): a panel nothing feeds is NOT FED, and
 * drawing a utility above it would show a service that does not exist.
 */
export function utilityNodeFor(elements: Elements, root: DiagramNode): DiagramNode | null {
  if (root.kind === "utility" || root.kind === "generator" || !root.elementId) return null;
  if (!SERVICE_START.has(root.kind) && root.kind !== "transformer") return null;
  const el = elements[root.elementId];
  const info = el?.kind === "part" ? distributionOf(elements, el) : null;
  const system = info ? `${voltageSystemText(info.supply)} ${info.supply.phases}PH ${info.supply.wires}W` : "";
  return {
    id: `utility:${root.id}`,
    elementId: null,
    kind: "utility",
    labelKind: "equipment",
    name: "Utility",
    lines: [{ text: root.service !== "normal" ? `UTILITY (${root.service.toUpperCase()})` : "UTILITY", bold: true }, ...(system ? [{ text: system }] : [])],
    levelId: root.levelId,
    service: root.service,
    children: [{ ...root, feed: root.feed ?? { linkId: null, device: "none" } }],
  };
}