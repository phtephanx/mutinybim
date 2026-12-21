// SPDX-License-Identifier: Apache-2.0
import {
  appendDiagramTitleAndNotes,
  composePartSchematic,
  elementsOfKind,
  oneLineItemsExtent,
  oneLineTextHeight,
  orderedPartSections,
  paramValue,
  partLabelOf,
  resolveConnectors,
  runLabel,
  runNeighbours,
  sizeLabel,
  type BimElement,
  type ComposedPartSchematic,
  type DiagramGraph,
  type DiagramGraphDef,
  type DiagramGraphLayoutInput,
  type DiagramGraphLayoutResult,
  type DiagramHints,
  type DiagramLayoutNode,
  type DiagramLayoutRow,
  type DiagramLinkEdge,
  type DiagramNode,
  type DiagramPieceRef,
  type DiagramPipeRole,
  type DiagramSectionRef,
  type ElementId,
  type MepSystem,
  type OneLineItem,
  type OneLineTextLine,
  type PartInstance,
  type PartTypeDefinition,
  type RunGraphNode,
  type RunSegment,
  type Vec2,
} from "@permitzip/bim-kernel";
import type { DiagramBuildContext } from "@permitzip/bim-kernel";
import type { PackRefusal } from "@permitzip/bim-kernel/packs";
import {
  coilConnectorGpm,
  isAirHydronicCoupler,
  isAirSystemKind,
  isHydronicReturnKind,
  isHydronicSupplyKind,
  isSchematicLoopKind,
  isSchematicCategory,
  mechanicalLogicalLinks,
} from "../connections/couplings";
import { drawnRunSelects } from "./air-schematic";
import {
  EDGE_LABEL_CHAR_MM,
  edgeLabelTopY,
  findClearVerticalX,
  fitEdgeLabel,
  type ObstacleBox,
} from "./edge-labels";

/**
 * Composable live hydronic piping schematic (`hydronic_schematic`):
 *
 * Reads routed hydronic piping systems (`chilled_water_supply/return`,
 * `heating_water_supply/return`, `hydronic_supply/return`, `condensate`,
 * `refrigerant`), modular hydronic equipment (`PartTypeDefinition.sections` +
 * `sectionLinks` + `schematic`), and logical/control `ServiceLink`s to produce
 * a deterministic, closed-loop ASHRAE-style hydronic schematic.
 */

type Elements = Readonly<Record<string, BimElement>>;

export const HYDRONIC_SCHEMATIC_KIND = "hydronic_schematic";
const LABEL = "Hydronic schematic";
const NO_STORED_SPEC: PackRefusal = {
  refused: "A hydronic schematic is drawn from the model's piping, equipment, and control links, not from a stored spec",
};

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const r2 = (v: number): number => Math.round(v * 100) / 100;
const pt = (x: number, y: number): Vec2 => ({ x: r2(x), y: r2(y) });

const HYDRONIC_CODE: Readonly<Record<string, string>> = {
  chilled_water_supply: "CWS",
  chilled_water_return: "CWR",
  heating_water_supply: "HWS",
  heating_water_return: "HWR",
  hydronic_supply: "HYS",
  hydronic_return: "HYR",
  condensate: "CD",
  refrigerant: "REF",
};

const PLANT_ROLES: ReadonlySet<string> = new Set([
  "chiller",
  "boiler",
  "cooling_tower",
  "heat_exchanger",
  "compressor",
  "condenser",
  "evaporator",
]);

const DISTRIBUTION_ROLES: ReadonlySet<string> = new Set([
  "pump",
  "buffer_tank",
  "storage_tank",
  "expansion_tank",
  "air_separator",
  "valve",
]);

const CONTROL_ROLES: ReadonlySet<string> = new Set(["controls", "sensor"]);

type HydronicTier = "plant" | "distribution" | "terminal" | "controls";
const TIER_ORDER: Readonly<Record<HydronicTier, number>> = {
  plant: 0,
  distribution: 1,
  terminal: 2,
  controls: 3,
};

function hydronicCode(systemKind: string): string {
  return HYDRONIC_CODE[systemKind] ?? systemKind.toUpperCase().slice(0, 4);
}

function gpmText(gpm: number): string {
  return `${Math.round(gpm * 10) / 10} GPM`;
}

function partDefOf(elements: Elements, part: PartInstance): PartTypeDefinition | null {
  const ptEl = elements[part.typeId];
  return ptEl?.kind === "part_type" ? ptEl.definition : null;
}

function matchesHydronicScope(systemKind: string, systemName: string, systemId: string, scope?: string): boolean {
  if (!scope) return isSchematicLoopKind(systemKind);
  const s = scope.trim().toLowerCase();
  if (s === "" || s === "all" || s === "hydronic") return isSchematicLoopKind(systemKind);
  if (s === "chilled_water" || s === "chw" || s === "cooling") {
    return systemKind === "chilled_water_supply" || systemKind === "chilled_water_return";
  }
  if (s === "heating_water" || s === "hw" || s === "heating") {
    return systemKind === "heating_water_supply" || systemKind === "heating_water_return";
  }
  if (s === "condenser_water" || s === "cw" || s === "condenser") {
    return systemKind === "hydronic_supply" || systemKind === "hydronic_return";
  }
  if (s === "refrigerant" || s === "dx" || s === "vrf") {
    return systemKind === "refrigerant";
  }
  return (
    systemKind.toLowerCase() === s ||
    systemId.toLowerCase() === s ||
    systemName.toLowerCase().includes(s)
  );
}

/** Hydronic / thermal piping systems in the model, sorted deterministically and filtered by hints. */
export function hydronicSystems(elements: Elements, hints: DiagramHints = {}): MepSystem[] {
  const hidden = new Set<string>(hints.hidden ?? []);
  const wantKinds = hints.systemKinds && hints.systemKinds.length > 0 ? new Set(hints.systemKinds) : null;
  return elementsOfKind(elements, "mep_system")
    .filter(
      (s) =>
        s.domain === "pipe" &&
        !hidden.has(s.id) &&
        isSchematicLoopKind(s.systemKind) &&
        (!wantKinds || wantKinds.has(s.systemKind)) &&
        matchesHydronicScope(s.systemKind, s.name, s.id, hints.systemScope),
    )
    .sort((a, b) => cmp(a.name, b.name) || cmp(a.id, b.id));
}

function classifyHydronicTier(elements: Elements, part: PartInstance): HydronicTier {
  const def = partDefOf(elements, part);
  if (!def) return "terminal";

  const explicit = paramValue(def, part.values, "hydronic_role");
  if (explicit === "plant" || explicit === "distribution" || explicit === "terminal" || explicit === "controls") {
    return explicit;
  }

  const sections = def.sections ?? [];
  const roles = new Set(sections.map((s) => s.role));
  if (sections.length > 0 && sections.every((s) => CONTROL_ROLES.has(s.role))) return "controls";
  if ([...roles].some((r) => PLANT_ROLES.has(r))) return "plant";
  if ([...roles].some((r) => DISTRIBUTION_ROLES.has(r))) return "distribution";

  const hasAir = def.connectors.some((c) => c.domain === "duct" && isAirSystemKind(c.systemKind));
  if (hasAir) return "terminal";

  const pipeConns = def.connectors.filter((c) => c.domain === "pipe" && isSchematicLoopKind(c.systemKind));
  const hasSupplyOut = pipeConns.some((c) => isHydronicSupplyKind(c.systemKind) && c.flowDirection === "out");
  const hasReturnIn = pipeConns.some((c) => isHydronicReturnKind(c.systemKind) && c.flowDirection === "in");
  if (hasSupplyOut && hasReturnIn) return "plant";

  const hasSameKindInOut = pipeConns.some((a) =>
    pipeConns.some((b) => a.id !== b.id && a.systemKind === b.systemKind && a.flowDirection === "in" && b.flowDirection === "out"),
  );
  if (hasSameKindInOut || def.category === "pipe_accessory") return "distribution";
  if (hasSupplyOut) return "plant";

  return "terminal";
}

function partMatchesScope(part: PartInstance, scope: string | undefined): boolean {
  if (!scope) return false;
  const s = scope.trim().toLowerCase();
  if (!s) return false;
  return part.id.toLowerCase() === s || (part.mark?.trim().toLowerCase() ?? "") === s;
}

function partHydronicRelevance(elements: Elements, part: PartInstance, hints: DiagramHints): boolean {
  const def = partDefOf(elements, part);
  if (!def) return false;
  if (!isSchematicCategory(def.category)) return false;
  const wantKinds = hints.systemKinds && hints.systemKinds.length > 0 ? new Set(hints.systemKinds) : null;
  const matchesPartDirectly = partMatchesScope(part, hints.systemScope);
  const matchingConns = def.connectors.filter(
    (c) =>
      c.domain === "pipe" &&
      isSchematicLoopKind(c.systemKind) &&
      (!wantKinds || wantKinds.has(c.systemKind)) &&
      (matchesPartDirectly || matchesHydronicScope(c.systemKind, "", "", hints.systemScope)),
  );
  if (matchingConns.length > 0) return true;

  // Include standalone modular plant/distribution parts whose sections declare hydronic roles
  // when no narrow systemKinds filter excludes them.
  if (!wantKinds && (matchesPartDirectly || !hints.systemScope || hints.systemScope === "all" || hints.systemScope === "hydronic")) {
    return (def.sections ?? []).some((s) => PLANT_ROLES.has(s.role) || DISTRIBUTION_ROLES.has(s.role));
  }
  return false;
}

function buildEquipmentLines(elements: Elements, part: PartInstance, liveGpm: number): OneLineTextLine[] {
  const name = partLabelOf(elements, part);
  const def = partDefOf(elements, part);
  const lines: OneLineTextLine[] = [{ text: name, bold: true }];
  if (!def) return lines;

  const metrics: string[] = [];
  const tons = paramValue(def, part.values, "cooling_tons");
  if (typeof tons === "number" && Number.isFinite(tons) && tons > 0) {
    metrics.push(`${Math.round(tons * 10) / 10} TONS`);
  }
  const btuh = paramValue(def, part.values, "heating_btuh") ?? paramValue(def, part.values, "capacity_btuh");
  if (typeof btuh === "number" && Number.isFinite(btuh) && btuh > 0) {
    metrics.push(`${Math.round(btuh / 1000).toLocaleString("en-US")} MBH`);
  }
  const headFt = paramValue(def, part.values, "head_ft") ?? paramValue(def, part.values, "pump_head_ft");
  if (typeof headFt === "number" && Number.isFinite(headFt) && headFt > 0) {
    metrics.push(`${Math.round(headFt * 10) / 10} FT HD`);
  }
  const hp = paramValue(def, part.values, "motor_hp");
  if (typeof hp === "number" && Number.isFinite(hp) && hp > 0) {
    metrics.push(`${hp} HP`);
  }

  let displayGpm = liveGpm;
  if (displayGpm <= 0) {
    for (const c of resolveConnectors(def, part.values)) {
      if (c.domain === "pipe" && isSchematicLoopKind(c.systemKind) && c.flow !== undefined && c.flow > displayGpm) {
        displayGpm = c.flow;
      }
    }
  }
  if (displayGpm <= 0) {
    const pGpm = paramValue(def, part.values, "gpm") ?? paramValue(def, part.values, "design_gpm");
    if (typeof pGpm === "number" && Number.isFinite(pGpm) && pGpm > 0) displayGpm = pGpm;
  }
  if (displayGpm > 0) metrics.unshift(gpmText(displayGpm));

  if (metrics.length > 0) {
    lines.push({ text: metrics.join(" · ") });
  }
  return lines;
}

interface RoutedHydronicEdge {
  readonly fromPartId: ElementId;
  readonly fromPortId: string;
  readonly toPartId: ElementId;
  readonly toPortId: string;
  readonly system: MepSystem;
  readonly segments: readonly RunSegment[];
  readonly elementIds: readonly ElementId[];
  readonly gpm: number;
}

/**
 * Walk one hydronic `MepSystem`'s routed pipes to discover every equipment-to-equipment
 * path (with its segments, pipe size, and peak GPM).
 */
function discoverRoutedHydronicEdges(
  elements: Elements,
  system: MepSystem,
  reads: Set<ElementId>,
  preGroupedRunIds?: readonly ElementId[],
): { readonly edges: RoutedHydronicEdge[]; readonly orphanRunElementId: ElementId | null; readonly partIds: Set<ElementId> } {
  const sysRunIds: ElementId[] = [];
  if (preGroupedRunIds) {
    for (const id of preGroupedRunIds) {
      sysRunIds.push(id);
      reads.add(id);
    }
  } else {
    for (const el of elementsOfKind(elements, "run_segment", "run_fitting")) {
      if (el.systemId === system.id) {
        sysRunIds.push(el.id);
        reads.add(el.id);
      }
    }
  }
  sysRunIds.sort(cmp);
  const sysRunSet = new Set<string>(sysRunIds);
  const seen = new Set<RunGraphNode>();
  const edges: RoutedHydronicEdge[] = [];
  const partIds = new Set<ElementId>();
  let orphanRunElementId: ElementId | null = null;

  for (const startId of sysRunIds) {
    if (seen.has(startId)) continue;
    // Collect connected component within this hydronic system (stop at part connectors)
    const compPartNodes: Array<{ readonly node: RunGraphNode; readonly partId: ElementId; readonly connId: string }> = [];
    const stack: RunGraphNode[] = [startId];
    seen.add(startId);
    while (stack.length > 0) {
      const cur = stack.pop();
      if (cur === undefined) break;
      if (cur.includes("#")) {
        const hash = cur.indexOf("#");
        const pId = cur.slice(0, hash) as ElementId;
        const cId = cur.slice(hash + 1);
        if (elements[pId]?.kind === "part") {
          partIds.add(pId);
          reads.add(pId);
          compPartNodes.push({ node: cur, partId: pId, connId: cId });
        }
        // Do not cross through a part into another system during per-system walk
        continue;
      }
      for (const nxt of runNeighbours(elements, cur).sort(cmp)) {
        if (seen.has(nxt)) continue;
        if (!nxt.includes("#") && !sysRunSet.has(nxt)) continue;
        seen.add(nxt);
        stack.push(nxt);
      }
    }

    if (compPartNodes.length === 0) {
      if (orphanRunElementId === null) orphanRunElementId = startId;
      continue;
    }

    // Score candidate roots and identify ALL parallel source/plant roots in this component
    const annotated = compPartNodes.map((entry) => {
      const part = elements[entry.partId];
      const def = part?.kind === "part" ? partDefOf(elements, part) : null;
      const conn = def?.connectors.find((c) => c.id === entry.connId);
      const tier = part?.kind === "part" ? classifyHydronicTier(elements, part) : "terminal";
      let score = 0;
      if (isHydronicSupplyKind(system.systemKind)) {
        if (conn?.flowDirection === "out") score += 100;
        score += (3 - TIER_ORDER[tier]) * 10;
      } else if (isHydronicReturnKind(system.systemKind)) {
        // On a return loop, flow travels FROM terminals/loads BACK TO plant return inlets
        if (conn?.flowDirection === "out") score += 100;
        if (tier === "terminal") score += 30;
        else if (tier === "distribution") score += 15;
      } else {
        if (conn?.flowDirection === "out") score += 100;
        score += (3 - TIER_ORDER[tier]) * 10;
      }
      return { entry, conn, tier, score };
    });
    annotated.sort((a, b) => b.score - a.score || cmp(a.entry.node, b.entry.node));

    const isReturn = isHydronicReturnKind(system.systemKind);
    let sources: Array<{ readonly node: RunGraphNode; readonly partId: ElementId; readonly connId: string }>;
    let reverseForReturn = false;

    if (isReturn) {
      const plantIns = annotated.filter((a) => a.conn?.flowDirection === "in" && a.tier === "plant");
      const anyIns = plantIns.length > 0 ? plantIns : annotated.filter((a) => a.conn?.flowDirection === "in");
      const plantNotOut =
        anyIns.length > 0 ? anyIns : annotated.filter((a) => a.tier === "plant" && a.conn?.flowDirection !== "out");
      if (plantNotOut.length > 0) {
        sources = plantNotOut.map((a) => a.entry).sort((a, b) => cmp(a.node, b.node));
        reverseForReturn = true;
      } else {
        sources = [annotated[0]!.entry];
      }
    } else {
      const explicitOuts = annotated.filter((a) => a.conn?.flowDirection === "out");
      if (explicitOuts.length > 0) {
        sources = explicitOuts.map((a) => a.entry).sort((a, b) => cmp(a.node, b.node));
      } else {
        const plantNodes = annotated.filter((a) => a.tier === "plant");
        if (plantNodes.length > 0 && plantNodes.length < annotated.length) {
          sources = plantNodes.map((a) => a.entry).sort((a, b) => cmp(a.node, b.node));
        } else {
          sources = [annotated[0]!.entry];
        }
      }
    }

    const sourceNodeSet = new Set<RunGraphNode>(sources.map((s) => s.node));
    const sourcePartIds = new Set<ElementId>(sources.map((s) => s.partId));

    for (const bfsRoot of sources) {
      // BFS tree from each source root within this component
      const parent = new Map<RunGraphNode, RunGraphNode | null>([[bfsRoot.node, null]]);
      const queue: RunGraphNode[] = [bfsRoot.node];
      for (let i = 0; i < queue.length; i++) {
        const cur = queue[i]!;
        if (cur !== bfsRoot.node && cur.includes("#")) continue;
        for (const nxt of runNeighbours(elements, cur).sort(cmp)) {
          if (parent.has(nxt)) continue;
          if (!nxt.includes("#") && !sysRunSet.has(nxt)) continue;
          parent.set(nxt, cur);
          queue.push(nxt);
        }
      }

      for (const target of compPartNodes) {
        // Never fabricate edges between parallel sources on a shared header
        if (sourceNodeSet.has(target.node) || sourcePartIds.has(target.partId) || !parent.has(target.node)) {
          continue;
        }
        const chainIds: ElementId[] = [];
        const segments: RunSegment[] = [];
        let peakFlow = 0;
        let cur: RunGraphNode | null | undefined = target.node;
        while (cur !== null && cur !== undefined) {
          if (!cur.includes("#")) {
            const el = elements[cur];
            if (el?.kind === "run_segment" || el?.kind === "run_fitting") {
              chainIds.push(el.id);
              if (el.kind === "run_segment") {
                segments.push(el);
                if (el.flow > peakFlow) peakFlow = el.flow;
              }
            }
          }
          cur = parent.get(cur);
        }
        chainIds.reverse();
        segments.reverse();

        // If segment flow hasn't been derived yet, inspect target/source connector GPM
        if (peakFlow <= 0) {
          const targetPart = elements[target.partId];
          if (targetPart?.kind === "part") {
            const targetDef = partDefOf(elements, targetPart);
            const gpm = isAirHydronicCoupler(elements, targetPart)
              ? coilConnectorGpm(elements, targetPart, target.connId, system.systemKind)
              : targetDef
                ? (resolveConnectors(targetDef, targetPart.values).find((c) => c.id === target.connId)?.flow ?? 0)
                : 0;
            if (gpm > peakFlow) peakFlow = gpm;
          }
        }

        const fromEntry = reverseForReturn ? target : bfsRoot;
        const toEntry = reverseForReturn ? bfsRoot : target;
        edges.push({
          fromPartId: fromEntry.partId,
          fromPortId: fromEntry.connId,
          toPartId: toEntry.partId,
          toPortId: toEntry.connId,
          system,
          segments,
          elementIds: chainIds,
          gpm: Math.round(peakFlow * 100) / 100,
        });
      }
    }
  }

  return { edges, orphanRunElementId, partIds };
}

/**
 * Build the live hydronic schematic graph from routed hydronic systems,
 * modular hydronic equipment parts, and mechanical `ServiceLink`s.
 */
export function hydronicSchematicGraph(elements: Elements, hints: DiagramHints = {}, context: DiagramBuildContext = { units: "imperial" }): DiagramGraph {
  const hidden = new Set<string>(hints.hidden ?? []);
  const showControls = hints.showControls !== false;
  const reads = new Set<ElementId>();
  const warnings: DiagramGraph["warnings"][number][] = [];
  const edges: DiagramLinkEdge[] = [];
  const partIds = new Set<ElementId>();
  const liveGpmByPart = new Map<ElementId, number>();

  const bumpGpm = (id: ElementId, gpm: number) => {
    if (gpm <= 0) return;
    liveGpmByPart.set(id, Math.max(liveGpmByPart.get(id) ?? 0, gpm));
  };

  // Read logical links up front so a routed pipe system whose service is already logically linked
  // on the plant does not emit a redundant "! NO PLANT" elbow placeholder alongside the live loop.
  const logical = mechanicalLogicalLinks(elements);
  const logicalServices = new Set<string>();
  for (const entry of logical) {
    if (hidden.has(entry.sourceId) || hidden.has(entry.targetId)) continue;
    if (isSchematicLoopKind(entry.service)) logicalServices.add(entry.service);
  }

  // 1. Walk routed hydronic piping systems
  const systems = hydronicSystems(elements, hints);
  const runIdsBySystem = new Map<ElementId, ElementId[]>();
  for (const el of elementsOfKind(elements, "run_segment", "run_fitting")) {
    if (!el.systemId) continue;
    let list = runIdsBySystem.get(el.systemId);
    if (!list) {
      list = [];
      runIdsBySystem.set(el.systemId, list);
    }
    list.push(el.id);
  }
  const routedKeySet = new Set<string>();
  const orphanPlaceholders: DiagramNode[] = [];

  for (const sys of systems) {
    reads.add(sys.id);
    const disc = discoverRoutedHydronicEdges(elements, sys, reads, runIdsBySystem.get(sys.id) ?? []);
    for (const pId of disc.partIds) {
      if (!hidden.has(pId)) partIds.add(pId);
    }
    disc.edges.forEach((re, idx) => {
      if (hidden.has(re.fromPartId) || hidden.has(re.toPartId)) return;
      bumpGpm(re.fromPartId, re.gpm);
      bumpGpm(re.toPartId, re.gpm);
      const firstSeg = re.segments[0];
      const lastSeg = re.segments[re.segments.length - 1];
      const sizeStr =
        firstSeg && lastSeg
          ? sizeLabel(firstSeg.size, context.units) === sizeLabel(lastSeg.size, context.units)
            ? sizeLabel(firstSeg.size, context.units)
            : `${sizeLabel(firstSeg.size, context.units)} to ${sizeLabel(lastSeg.size, context.units)}`
          : "";
      const code = hydronicCode(sys.systemKind);
      const label = sizeStr ? `${code} ${sizeStr}` : code;
      const selects = drawnRunSelects(re.segments);
      const isReturn = isHydronicReturnKind(sys.systemKind);
      const key = `${re.fromPartId}#${re.fromPortId}->${re.toPartId}#${re.toPortId}:${sys.systemKind}`;
      routedKeySet.add(key);
      edges.push({
        id: `edge:run:${sys.id}:${re.fromPartId}:${re.toPartId}:${idx}`,
        fromNodeId: re.fromPartId,
        fromPortId: re.fromPortId,
        toNodeId: re.toPartId,
        toPortId: re.toPortId,
        service: sys.systemKind,
        kind: isReturn ? "return" : "flow",
        label,
        ...(re.gpm > 0 ? { load: gpmText(re.gpm) } : {}),
        elementIds: re.elementIds,
        ...(selects ? { selects } : {}),
        ...(isReturn ? { dashed: true } : {}),
      });
    });

    if (disc.orphanRunElementId && !hidden.has(disc.orphanRunElementId) && !logicalServices.has(sys.systemKind)) {
      const el = elements[disc.orphanRunElementId];
      const runName = el?.kind === "run_segment" || el?.kind === "run_fitting" ? runLabel(elements, el) : sys.name;
      warnings.push({
        kind: "not_fed",
        elementId: disc.orphanRunElementId,
        short: "NO PLANT",
        message: `No hydronic equipment is connected to ${sys.name}; its schematic starts at ${runName}`,
      });
      orphanPlaceholders.push({
        id: disc.orphanRunElementId,
        elementId: disc.orphanRunElementId,
        kind: "terminal",
        labelKind: "equipment",
        name: sys.name,
        lines: [{ text: sys.name, bold: true }, { text: runName }],
        levelId: el && "levelId" in el && typeof el.levelId === "string" ? el.levelId : null,
        service: sys.systemKind,
        children: [],
        role: "terminal",
      });
    }
  }

  // 2. Include unrouted modular hydronic equipment matching the scope
  for (const part of elementsOfKind(elements, "part")) {
    if (hidden.has(part.id)) continue;
    if (partHydronicRelevance(elements, part, hints)) {
      partIds.add(part.id);
    }
  }

  // 3. Apply logical & control ServiceLinks (`adapter: "mechanical"` or `trade: "mechanical"`)
  logical.forEach((entry, idx) => {
    const isCtrl = entry.kind === "control" || entry.kind === "signal";
    if (isCtrl && !showControls) return;
    if (hidden.has(entry.sourceId) || hidden.has(entry.targetId)) return;

    const touchesHydronicPart = partIds.has(entry.sourceId) || partIds.has(entry.targetId);
    const serviceInScope =
      isSchematicLoopKind(entry.service) &&
      (!hints.systemKinds || hints.systemKinds.length === 0 || hints.systemKinds.includes(entry.service)) &&
      (matchesHydronicScope(entry.service, "", "", hints.systemScope) || touchesHydronicPart);

    if (!serviceInScope && !(isCtrl && touchesHydronicPart)) return;

    const srcEl = elements[entry.sourceId];
    const tgtEl = elements[entry.targetId];
    if (srcEl?.kind !== "part" || tgtEl?.kind !== "part") return;

    reads.add(entry.link.id);
    partIds.add(entry.sourceId);
    partIds.add(entry.targetId);

    const dupKey = `${entry.sourceId}#${entry.sourcePort}->${entry.targetId}#${entry.targetPort}:${entry.service}`;
    if (!isCtrl && routedKeySet.has(dupKey)) return;

    const code = isCtrl ? "CTL" : hydronicCode(entry.service);
    const label = entry.label ? (isCtrl ? entry.label : `${code} ${entry.label}`) : code;
    edges.push({
      id: `edge:link:${entry.link.id}:${idx}`,
      fromNodeId: entry.sourceId,
      fromPortId: entry.sourcePort,
      toNodeId: entry.targetId,
      toPortId: entry.targetPort,
      service: entry.service,
      kind: entry.kind,
      label,
      ...(entry.load ? { load: entry.load } : {}),
      elementIds: [entry.link.id],
      selects: entry.link.id,
      ...(entry.dashed ? { dashed: true } : {}),
    });
  });

  // 4. Build deterministic DiagramNodes for every participating equipment part
  const partEntries = [...partIds]
    .map((id) => elements[id])
    .filter((el): el is PartInstance => el?.kind === "part")
    .filter((part) => showControls || classifyHydronicTier(elements, part) !== "controls")
    .map((part) => ({
      part,
      tier: classifyHydronicTier(elements, part),
      name: partLabelOf(elements, part),
    }))
    .sort(
      (a, b) =>
        TIER_ORDER[a.tier] - TIER_ORDER[b.tier] ||
        a.name.localeCompare(b.name, "en-US", { numeric: true }) ||
        cmp(a.part.id, b.part.id),
    );

  const roots: DiagramNode[] = [];
  for (const { part, tier, name } of partEntries) {
    reads.add(part.id);
    reads.add(part.typeId);
    const def = partDefOf(elements, part);
    const sections: DiagramSectionRef[] = def
      ? orderedPartSections(def.sections).map((s) => ({ sectionId: s.id, name: s.name, role: s.role }))
      : [];
    const primaryService =
      def?.connectors.find((c) => c.domain === "pipe" && isSchematicLoopKind(c.systemKind))?.systemKind ?? "hydronic_supply";
    const role: DiagramPipeRole = tier === "plant" ? "source" : tier === "distribution" ? "device" : "terminal";
    roots.push({
      id: part.id,
      elementId: part.id,
      kind: tier,
      labelKind: "equipment",
      name,
      lines: buildEquipmentLines(elements, part, liveGpmByPart.get(part.id) ?? 0),
      levelId: part.levelId,
      service: primaryService,
      children: [],
      role,
      ...(sections.length > 0 ? { sections } : {}),
      ...(part.planned ? { planned: true, dashed: true } : {}),
    });
  }

  for (const ph of orphanPlaceholders) roots.push(ph);

  const activeNodeIds = new Set(roots.map((r) => r.id));
  const filteredEdges = edges
    .filter((e) => activeNodeIds.has(e.fromNodeId) && activeNodeIds.has(e.toNodeId))
    .sort((a, b) => cmp(a.id, b.id));

  return {
    roots,
    warnings,
    reads: [...reads].sort(cmp),
    ...(filteredEdges.length > 0 ? { edges: filteredEdges } : {}),
  };
}

// ------------------------------------------------------------------ Layout

const COL_GAP_X = 72;
const ROW_GAP_Y = 30;
const STUB_LEN = 3.2;
const LANE_STEP = 7.5;

function flowChevron(tip: Vec2, dir: 1 | -1, nodeId: string): OneLineItem {
  const len = 2.6;
  const half = 1.15;
  return {
    shape: "polyline",
    points: [pt(tip.x - dir * len, tip.y + half), tip, pt(tip.x - dir * len, tip.y - half)],
    weight: "medium",
    nodeId,
  };
}

function portTip(composed: ComposedPartSchematic, portId: string | undefined, fallbackSide: "left" | "right" | "top" | "bottom"): Vec2 {
  const anchor = portId ? composed.ports.get(portId) : undefined;
  if (anchor) {
    const dx = anchor.side === "left" ? -STUB_LEN : anchor.side === "right" ? STUB_LEN : 0;
    const dy = anchor.side === "top" ? STUB_LEN : anchor.side === "bottom" ? -STUB_LEN : 0;
    return pt(anchor.point.x + dx, anchor.point.y + dy);
  }
  const cx = (composed.bounds.min.x + composed.bounds.max.x) / 2;
  const cy = (composed.bounds.min.y + composed.bounds.max.y) / 2;
  if (fallbackSide === "left") return pt(composed.bounds.min.x, cy);
  if (fallbackSide === "right") return pt(composed.bounds.max.x, cy);
  if (fallbackSide === "top") return pt(cx, composed.bounds.max.y);
  return pt(cx, composed.bounds.min.y);
}

function measureNode(
  elements: Elements,
  node: DiagramNode,
  showInternalSections: boolean,
): { readonly def: PartTypeDefinition | null; readonly values: Readonly<Record<string, unknown>>; readonly widthMm: number; readonly heightMm: number } {
  const el = node.elementId ? elements[node.elementId] : undefined;
  if (el?.kind === "part") {
    const def = partDefOf(elements, el);
    if (def) {
      const mergedValues = { ...def.typeValues, ...el.values };
      const probe = composePartSchematic(def, {
        center: pt(0, 0),
        nodeId: node.id,
        title: node.name,
        values: mergedValues,
        showInternalSections,
      });
      return { def, values: mergedValues, widthMm: probe.widthMm, heightMm: probe.heightMm };
    }
  }
  const titleLine = node.lines[0] ?? { text: node.name, bold: true };
  const textH = oneLineTextHeight([titleLine], 27);
  return { def: null, values: {}, widthMm: 30, heightMm: Math.max(14, r2(textH + 4)) };
}

function fallbackBox(center: Vec2, w: number, h: number, node: DiagramNode): ComposedPartSchematic {
  const hw = w / 2;
  const hh = h / 2;
  const titleLine = node.lines[0] ?? { text: node.name, bold: true };
  const textH = oneLineTextHeight([titleLine], w - 3);
  const items: OneLineItem[] = [
    {
      shape: "polyline",
      points: [
        pt(center.x - hw, center.y - hh),
        pt(center.x + hw, center.y - hh),
        pt(center.x + hw, center.y + hh),
        pt(center.x - hw, center.y + hh),
      ],
      closed: true,
      weight: "medium",
      nodeId: node.id,
    },
    {
      shape: "text",
      at: pt(center.x - hw + 1.5, r2(center.y + textH / 2 - 0.5)),
      widthMm: w - 3,
      lines: [titleLine],
      nodeId: node.id,
      align: "center",
      role: "equipment",
    },
  ];
  return {
    items,
    widthMm: w,
    heightMm: h,
    bounds: { min: pt(center.x - hw, center.y - hh), max: pt(center.x + hw, center.y + hh) },
    ports: new Map(),
    sectionBoxes: [],
  };
}

/**
 * Lay out the hydronic schematic in left-to-right plant → distribution → coils
 * columns (with an optional top controls band) and orthogonal supply/return/bypass/control
 * piping lanes connecting exact port stubs.
 */
export function layoutHydronicSchematic(input: DiagramGraphLayoutInput): DiagramGraphLayoutResult {
  const { elements, graph, roots, hints } = input;
  const showInternalSections = hints.showInternalSections !== false;
  const showControls = hints.showControls !== false;

  const items: OneLineItem[] = [];
  const nodes: DiagramLayoutNode[] = [];
  const pieces: Record<string, DiagramPieceRef> = {};
  const ranges: Record<string, readonly [number, number]> = {};
  const entries: Record<string, Vec2> = {};

  if (roots.length === 0) {
    return { items, extent: { min: pt(0, 0), max: pt(0, 0) }, nodes, ranges, entries, pieces };
  }

  // Group into main tiers (plant, distribution, terminal) + top control band
  const byTier: Record<HydronicTier, DiagramNode[]> = {
    plant: [],
    distribution: [],
    terminal: [],
    controls: [],
  };
  for (const r of roots) {
    const k = r.kind === "plant" || r.kind === "distribution" || r.kind === "controls" ? r.kind : "terminal";
    if (k === "controls" && !showControls) continue;
    byTier[k].push(r);
  }

  const measured = new Map<string, ReturnType<typeof measureNode>>();
  for (const r of roots) measured.set(r.id, measureNode(elements, r, showInternalSections));

  const mainTiers: readonly HydronicTier[] = (["plant", "distribution", "terminal"] as const).filter((t) => byTier[t].length > 0);
  const colCenterX = new Map<HydronicTier, number>();
  let cursorX = 0;
  for (const tier of mainTiers) {
    const colW = Math.max(...byTier[tier].map((n) => measured.get(n.id)?.widthMm ?? 30), 28);
    colCenterX.set(tier, r2(cursorX + colW / 2));
    cursorX += colW + COL_GAP_X;
  }

  const composedById = new Map<string, ComposedPartSchematic>();
  const centerById = new Map<string, Vec2>();
  let highestTopY = 0;
  let lowestBotY = 0;

  const placeColumn = (tier: HydronicTier, cx: number) => {
    const list = byTier[tier];
    const totalH = list.reduce((s, n) => s + (measured.get(n.id)?.heightMm ?? 14), 0) + ROW_GAP_Y * Math.max(0, list.length - 1);
    let topCursor = totalH / 2;
    list.forEach((node) => {
      const m = measured.get(node.id)!;
      const cy = r2(topCursor - m.heightMm / 2);
      topCursor -= m.heightMm + ROW_GAP_Y;
      const center = pt(cx, cy);
      centerById.set(node.id, center);
      highestTopY = Math.max(highestTopY, cy + m.heightMm / 2);
      lowestBotY = Math.min(lowestBotY, cy - m.heightMm / 2);
    });
  };

  for (const tier of mainTiers) {
    placeColumn(tier, colCenterX.get(tier) ?? 0);
  }

  // Place standalone controls horizontally across the top control band
  if (byTier.controls.length > 0) {
    const ctrlY = r2(highestTopY + 34);
    let ctrlX = 0;
    for (const node of byTier.controls) {
      const m = measured.get(node.id)!;
      const center = pt(ctrlX + m.widthMm / 2, ctrlY);
      centerById.set(node.id, center);
      ctrlX += m.widthMm + 28;
      highestTopY = Math.max(highestTopY, ctrlY + m.heightMm / 2);
    }
  }

  // Emit each equipment cutaway cabinet + summary metrics below the cabinet
  for (const tier of ["plant", "distribution", "terminal", "controls"] as const) {
    for (const node of byTier[tier]) {
      const center = centerById.get(node.id);
      if (!center) continue;
      const m = measured.get(node.id)!;
      const startIdx = items.length;
      const composed = m.def
        ? composePartSchematic(m.def, {
            center,
            nodeId: node.id,
            title: node.name,
            values: m.values,
            showInternalSections,
          })
        : fallbackBox(center, m.widthMm, m.heightMm, node);
      composedById.set(node.id, composed);

      // Summary metrics line cleanly below the cabinet enclosure. It is pushed before the cabinet so
      // the evaluator's warning triangle (drawn under a node's first equipment text) lands below it.
      const summaryLines = node.lines.slice(1);
      if (summaryLines.length > 0) {
        items.push({
          shape: "text",
          at: pt(composed.bounds.min.x, composed.bounds.min.y - 2.2),
          widthMm: Math.max(composed.widthMm, ...summaryLines.map((l) => l.text.length * 2.1 + 2)),
          lines: summaryLines,
          nodeId: node.id,
          role: "equipment",
        });
      }
      items.push(...composed.items);
      nodes.push({ id: node.id, name: node.name, center, depth: TIER_ORDER[tier], kind: String(node.kind) });
      ranges[node.id] = [startIdx, items.length];
    }
  }

  // Emit multigraph edges (supply, return, bypass, control) with orthogonal non-colliding lanes
  const allEdges = graph.edges ?? [];
  const obstacles: ObstacleBox[] = [];
  for (const [id, comp] of composedById.entries()) {
    obstacles.push({ id, minX: comp.bounds.min.x, maxX: comp.bounds.max.x, minY: comp.bounds.min.y, maxY: comp.bounds.max.y });
  }
  let supplyLane = 0;
  let returnLane = 0;
  let controlLane = 0;

  for (const edge of allEdges) {
    const fromComp = composedById.get(edge.fromNodeId);
    const toComp = composedById.get(edge.toNodeId);
    if (!fromComp || !toComp) continue;

    const kind = edge.kind ?? "flow";
    if ((kind === "control" || kind === "signal") && !showControls) continue;

    const fromCenter = centerById.get(edge.fromNodeId)!;
    const toCenter = centerById.get(edge.toNodeId)!;
    const leftToRight = toCenter.x >= fromCenter.x;

    const startPt = portTip(fromComp, edge.fromPortId, kind === "control" || kind === "signal" ? "top" : leftToRight ? "right" : "left");
    const endPt = portTip(toComp, edge.toPortId, kind === "control" || kind === "signal" ? "top" : leftToRight ? "left" : "right");
    const pieceId = `piece:${edge.id}`;
    const dashed = edge.dashed ?? (kind === "return" || kind === "bypass" || kind === "control" || kind === "signal");
    const weight = kind === "control" || kind === "signal" ? "thin" : "medium";
    const ignore = new Set<string>([edge.fromNodeId, edge.toNodeId]);

    let polyPoints: Vec2[];
    let labelX: number;
    let labelLineY: number;
    /** Room along the labelled segment, mm; null keeps the label on one line. */
    let labelRoomMm: number | null = null;
    let arrowAt: Vec2 | null = null;
    let arrowDir: 1 | -1 = leftToRight ? 1 : -1;

    if (kind === "control" || kind === "signal") {
      const laneY = r2(highestTopY + 10 + controlLane * LANE_STEP);
      controlLane += 1;
      polyPoints = [startPt, pt(startPt.x, laneY), pt(endPt.x, laneY), endPt];
      labelX = (startPt.x + endPt.x) / 2 - 14;
      labelLineY = laneY;
      items.push(
        { shape: "circle", center: startPt, radiusMm: 0.7, weight: "thin", nodeId: pieceId },
        { shape: "circle", center: endPt, radiusMm: 0.7, weight: "thin", nodeId: pieceId },
      );
    } else if (kind === "return") {
      const laneY = r2(lowestBotY - 14 - returnLane * 18);
      const dropDir: 1 | -1 = startPt.x > endPt.x ? -1 : 1;
      const dropX = findClearVerticalX(r2(startPt.x + dropDir * (6 + returnLane * 4.5)), startPt.y, laneY, obstacles, ignore, dropDir, 3.5);
      const riseX = findClearVerticalX(r2(endPt.x - dropDir * (6 + returnLane * 4.5)), endPt.y, laneY, obstacles, ignore, -dropDir as 1 | -1, 3.5);
      returnLane += 1;
      polyPoints = [startPt, pt(dropX, startPt.y), pt(dropX, laneY), pt(riseX, laneY), pt(riseX, endPt.y), endPt];
      const midX = r2((dropX + riseX) / 2);
      labelX = Math.min(dropX, riseX) + 8;
      labelLineY = laneY;
      labelRoomMm = Math.max(28, Math.abs(riseX - dropX) - 16);
      arrowAt = pt(midX, laneY);
      arrowDir = endPt.x >= startPt.x ? 1 : -1;
    } else if (kind === "bypass") {
      const midX = r2((startPt.x + endPt.x) / 2);
      polyPoints = [startPt, pt(midX, startPt.y), pt(midX, endPt.y), endPt];
      labelX = midX + 2;
      labelLineY = (startPt.y + endPt.y) / 2;
    } else {
      // Supply / primary flow: jog near the source column so each destination coil gets its own
      // clear horizontal run and never piles its label onto a sibling branch.
      const dx = Math.abs(endPt.x - startPt.x);
      if (Math.abs(startPt.y - endPt.y) < 0.2 && dx > 2) {
        polyPoints = [startPt, endPt];
        const leftX = Math.min(startPt.x, endPt.x);
        const rightX = Math.max(startPt.x, endPt.x);
        // Start label past the inter-column vertical supply/return riser band so no vertical pipe crosses it.
        const safeLeftX = dx > 52 ? leftX + 28 : leftX + 4;
        labelX = r2(safeLeftX);
        labelLineY = startPt.y;
        labelRoomMm = Math.max(24, rightX - safeLeftX - 4);
        arrowAt = pt(r2((safeLeftX + rightX) / 2), startPt.y);
      } else {
        const dir: 1 | -1 = endPt.x >= startPt.x ? 1 : -1;
        const preferredX = r2(startPt.x + dir * (12 + (supplyLane % 4) * 4.5));
        const midX = findClearVerticalX(preferredX, startPt.y, endPt.y, obstacles, ignore, dir, 3.5);
        supplyLane += 1;
        polyPoints = [startPt, pt(midX, startPt.y), pt(midX, endPt.y), endPt];
        // Start label past all vertical supply tracks so no sibling riser strikes through the text.
        const safeLeftX = dir > 0 ? Math.max(midX + 3, startPt.x + 28) : Math.min(midX, endPt.x) + 3;
        const segRightX = Math.max(midX, endPt.x);
        const segLen = Math.max(24, segRightX - safeLeftX - 3);
        labelX = r2(safeLeftX);
        labelLineY = endPt.y;
        labelRoomMm = segLen;
        arrowAt = pt(r2((safeLeftX + segRightX) / 2), endPt.y);
      }
      arrowDir = endPt.x >= startPt.x ? 1 : -1;
    }

    items.push({
      shape: "polyline",
      points: polyPoints,
      weight,
      nodeId: pieceId,
      ...(dashed ? { dashed: true } : {}),
    });

    if (arrowAt) {
      items.push(flowChevron(arrowAt, arrowDir, pieceId));
    }

    const edgeText = [edge.label, edge.load].filter((s): s is string => typeof s === "string" && s.length > 0).join(" · ");
    if (edgeText) {
      const lines = labelRoomMm === null ? [edgeText] : fitEdgeLabel(edgeText, labelRoomMm);
      items.push({
        shape: "text",
        at: pt(labelX, edgeLabelTopY(labelLineY, lines.length)),
        widthMm: Math.max(24, Math.max(...lines.map((l) => l.length)) * EDGE_LABEL_CHAR_MM + 1),
        lines: lines.map((text) => ({ text })),
        nodeId: pieceId,
        role: "conductor",
      });
    }

    if (!entries[edge.toNodeId]) entries[edge.toNodeId] = startPt;

    const ids = edge.elementIds ?? [];
    const primaryEl = edge.selects ?? ids[0];
    if (primaryEl) {
      pieces[pieceId] = {
        elementId: primaryEl,
        elementIds: ids.length > 0 ? ids : [primaryEl],
        name: edgeText ? `Hydronic ${edgeText}` : "Hydronic run",
      };
    }
  }

  // The title prints where every diagram's does (the kernel's shared block).
  if (hints.title) appendDiagramTitleAndNotes(items, { title: hints.title, titleMinWidthMm: 60 });

  return {
    items,
    extent: items.length > 0 ? oneLineItemsExtent(items) : { min: pt(0, 0), max: pt(0, 0) },
    nodes,
    ranges,
    entries,
    pieces,
  };
}

export const HYDRONIC_SCHEMATIC_GRAPH_ROW: DiagramGraphDef = {
  kind: HYDRONIC_SCHEMATIC_KIND,
  ui: {
    schematicHints: true,
    scopePresets: [
      { id: "all", label: "All hydronic loops", scope: undefined },
      { id: "chilled_water", label: "Chilled water (CWS / CWR)", scope: "chilled_water" },
      { id: "heating_water", label: "Heating water (HWS / HWR)", scope: "heating_water" },
      { id: "condenser_water", label: "Condenser / general hydronic", scope: "condenser_water" },
      { id: "refrigerant", label: "Refrigerant / DX / VRF", scope: "refrigerant" },
    ],
    emptyMessage: "nothing to draw yet. Place HVAC equipment and route ducts or hydronic piping from the Mechanical tab.",
  },
  build: (elements, hints, context) => hydronicSchematicGraph(elements, hints, context),
};

export const HYDRONIC_SCHEMATIC_LAYOUT_ROW: DiagramLayoutRow = {
  kind: HYDRONIC_SCHEMATIC_KIND,
  label: LABEL,
  serviceSections: false,
  check: () => null,
  layout: () => NO_STORED_SPEC,
  layoutGraph: (input: DiagramGraphLayoutInput) => layoutHydronicSchematic(input),
};
