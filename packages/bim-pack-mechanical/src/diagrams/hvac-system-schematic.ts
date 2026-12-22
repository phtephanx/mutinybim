// SPDX-License-Identifier: Apache-2.0
import {
  appendDiagramTitleAndNotes,
  asElementId,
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
  SITE_ID,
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
  type UnitSystem,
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
} from "../connections/couplings";
import { controlsIndexOf } from "../controls/resolve";
import { airflowText, airPressureText, isReturnAirStream } from "../connections/air-link-flow";
import { drawnRunSelects } from "./air-schematic";
import { drawControlTags, laneSpace, linksDrawnByTags, railNotesHeight, taggedPoints, tagRailsOf, type TagRail } from "./control-tags";
import { appendSchematicLinks, visibleSchematicLinks } from "./schematic-links";
import {
  EDGE_LABEL_CHAR_MM,
  edgeLabelTopY,
  findClearVerticalX,
  fitEdgeLabel,
  type ObstacleBox,
} from "./edge-labels";
import { AIR_STATE_TABLE_MM, airStateMarkItems, airStateTableHeight, airStateTableItems, unitAirStates, type UnitAirStates } from "./unit-air-states";

/**
 * Composable live HVAC system schematic (`hvac_system_schematic`):
 *
 * Unifies multi-stream air-handling equipment cutaways (intake, mixing box,
 * filters, preheat/cooling/heating coils, supply/return/powered-exhaust fans,
 * relief, heat recovery, reheat, humidifiers), downstream zone terminals and
 * diffusers, coupled hydronic central plant (chillers, boilers, pumps, cooling
 * towers, buffer tanks, heat exchangers), and DDC/VFD control interlocks on
 * one live, auto-updating engineering schematic driven directly from the model.
 *
 * Control points (`mechanical.control_point`) print as tags under the device or
 * section they belong to, joined by signal lines to the controller their
 * control link names (`control-tags.ts`).
 */

type Elements = Readonly<Record<string, BimElement>>;

export const HVAC_SYSTEM_SCHEMATIC_KIND = "hvac_system_schematic";
const LABEL = "HVAC system schematic";
const NO_STORED_SPEC: PackRefusal = {
  refused: "An HVAC system schematic is drawn from the model's equipment, runs, and control links, not from a stored spec",
};

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const r2 = (v: number): number => Math.round(v * 100) / 100;
const pt = (x: number, y: number): Vec2 => ({ x: r2(x), y: r2(y) });

const STREAM_CODE: Readonly<Record<string, string>> = {
  supply_air: "SA",
  return_air: "RA",
  exhaust_air: "EA",
  outside_air: "OA",
  relief_air: "RLA",
  transfer_air: "TA",
  "mechanical.transfer_air": "TA",
  chilled_water_supply: "CWS",
  chilled_water_return: "CWR",
  heating_water_supply: "HWS",
  heating_water_return: "HWR",
  hydronic_supply: "HYS",
  hydronic_return: "HYR",
  condensate: "CD",
  refrigerant: "REF",
};

const AIR_HANDLER_ROLES: ReadonlySet<string> = new Set([
  "intake",
  "return",
  "exhaust",
  "powered_exhaust",
  "supply",
  "relief",
  "mixing_box",
  "filter",
  "preheat",
  "cooling_coil",
  "heating_coil",
  "fan",
  "heat_recovery",
  "humidifier",
]);

const HYDRONIC_PLANT_ROLES: ReadonlySet<string> = new Set([
  "chiller",
  "boiler",
  "cooling_tower",
  "heat_exchanger",
  "compressor",
  "condenser",
  "evaporator",
]);

const HYDRONIC_DIST_ROLES: ReadonlySet<string> = new Set([
  "pump",
  "buffer_tank",
  "storage_tank",
  "expansion_tank",
  "air_separator",
  "valve",
]);

const CONTROL_ROLES: ReadonlySet<string> = new Set(["controls", "sensor"]);

type HvacBandKind = "air_handler" | "air_zone" | "air_terminal" | "hydronic_plant" | "hydronic_dist" | "controls";
const BAND_ORDER: Readonly<Record<HvacBandKind, number>> = {
  air_handler: 0,
  air_zone: 1,
  air_terminal: 2,
  hydronic_plant: 3,
  hydronic_dist: 4,
  controls: 5,
};

function streamCode(systemKind: string): string {
  return STREAM_CODE[systemKind] ?? systemKind.toUpperCase().slice(0, 4);
}

function gpmText(gpm: number): string {
  return `${Math.round(gpm * 10) / 10} GPM`;
}

function partDefOf(elements: Elements, part: PartInstance): PartTypeDefinition | null {
  const ptEl = elements[part.typeId];
  return ptEl?.kind === "part_type" ? ptEl.definition : null;
}

function isHvacSystemKind(kind: string): boolean {
  return isAirSystemKind(kind) || isSchematicLoopKind(kind);
}

function classifyHvacKind(elements: Elements, part: PartInstance): HvacBandKind {
  const def = partDefOf(elements, part);
  if (!def) return "air_terminal";
  // An occupancy sensor or a relay is drawn only for its control points or control link: it belongs with the controls.
  if (!isSchematicCategory(def.category)) return "controls";

  const sections = def.sections ?? [];
  const roles = new Set(sections.map((s) => s.role));
  if (sections.length > 0 && sections.every((s) => CONTROL_ROLES.has(s.role))) return "controls";

  if (def.category === "air_terminal") return "air_terminal";

  const airConns = def.connectors.filter((c) => c.domain === "duct" && isAirSystemKind(c.systemKind));
  const pipeConns = def.connectors.filter((c) => c.domain === "pipe" && isSchematicLoopKind(c.systemKind));

  if (airConns.length > 0 || [...roles].some((r) => AIR_HANDLER_ROLES.has(r))) {
    // Distinguish zone terminal boxes (VAV / reheat box / damper with single inlet + single outlet on supply_air)
    // from primary air-handling units (AHU, RTU, DOAS, ERV, exhaust fan).
    const hasReheatOnly = roles.has("reheat") && !roles.has("fan") && !roles.has("cooling_coil") && !roles.has("heat_recovery");
    const isZoneBox =
      hasReheatOnly ||
      def.category === "duct_accessory" ||
      (airConns.length === 2 &&
        airConns.every((c) => c.systemKind === "supply_air") &&
        airConns.some((c) => c.flowDirection === "in") &&
        airConns.some((c) => c.flowDirection === "out") &&
        !roles.has("fan"));
    if (isZoneBox) return "air_zone";
    return "air_handler";
  }

  if ([...roles].some((r) => HYDRONIC_PLANT_ROLES.has(r))) return "hydronic_plant";
  if ([...roles].some((r) => HYDRONIC_DIST_ROLES.has(r))) return "hydronic_dist";

  if (pipeConns.length > 0) {
    const hasSupplyOut = pipeConns.some((c) => isHydronicSupplyKind(c.systemKind) && c.flowDirection === "out");
    const hasReturnIn = pipeConns.some((c) => isHydronicReturnKind(c.systemKind) && c.flowDirection === "in");
    if (hasSupplyOut && hasReturnIn) return "hydronic_plant";
    if (def.category === "pipe_accessory") return "hydronic_dist";
    return hasSupplyOut ? "hydronic_plant" : "hydronic_dist";
  }

  return "air_handler";
}

function isPartHvacRelevant(elements: Elements, part: PartInstance): boolean {
  const def = partDefOf(elements, part);
  if (!def) return false;
  // A gas water heater has a flue duct and a combustion-air intake; it is still plumbing, not HVAC.
  if (!isSchematicCategory(def.category)) return false;
  if (def.connectors.some((c) => (c.domain === "duct" && isAirSystemKind(c.systemKind)) || (c.domain === "pipe" && isSchematicLoopKind(c.systemKind)))) {
    return true;
  }
  return (def.sections ?? []).some(
    (s) => AIR_HANDLER_ROLES.has(s.role) || HYDRONIC_PLANT_ROLES.has(s.role) || HYDRONIC_DIST_ROLES.has(s.role),
  );
}

function buildHvacEquipmentLines(elements: Elements, part: PartInstance, liveCfm: number, liveGpm: number, units: UnitSystem): OneLineTextLine[] {
  const name = partLabelOf(elements, part);
  const def = partDefOf(elements, part);
  const lines: OneLineTextLine[] = [{ text: name, bold: true }];
  if (!def) return lines;

  const metrics: string[] = [];

  const ratedCfmRaw =
    paramValue(def, part.values, "supply_cfm") ??
    paramValue(def, part.values, "airflow") ??
    paramValue(def, part.values, "max_cfm");
  const ratedCfm = typeof ratedCfmRaw === "number" && Number.isFinite(ratedCfmRaw) && ratedCfmRaw > 0 ? ratedCfmRaw : 0;
  if (liveCfm > 0 && ratedCfm > 0 && Math.abs(liveCfm - ratedCfm) >= 1) {
    metrics.push(`${airflowText(liveCfm, units)} / ${airflowText(ratedCfm, units)}`);
  } else if (liveCfm > 0 || ratedCfm > 0) {
    metrics.push(airflowText(liveCfm > 0 ? liveCfm : ratedCfm, units));
  }

  const oaCfm = paramValue(def, part.values, "outdoor_cfm");
  if (typeof oaCfm === "number" && Number.isFinite(oaCfm) && oaCfm > 0) {
    metrics.push(`OA ${airflowText(oaCfm, units)}`);
  }

  let gpm = liveGpm;
  if (gpm <= 0) {
    for (const c of resolveConnectors(def, part.values)) {
      if (c.domain === "pipe" && isSchematicLoopKind(c.systemKind) && c.flow !== undefined && c.flow > gpm) {
        gpm = c.flow;
      }
    }
  }
  if (gpm > 0) metrics.push(gpmText(gpm));

  const tons = paramValue(def, part.values, "cooling_tons");
  if (typeof tons === "number" && Number.isFinite(tons) && tons > 0) {
    metrics.push(`${Math.round(tons * 10) / 10} TONS`);
  }
  const btuh = paramValue(def, part.values, "heating_btuh") ?? paramValue(def, part.values, "capacity_btuh");
  if (typeof btuh === "number" && Number.isFinite(btuh) && btuh > 0) {
    metrics.push(`${Math.round(btuh / 1000).toLocaleString("en-US")} MBH`);
  }
  const kw = paramValue(def, part.values, "heater_kw");
  if (typeof kw === "number" && Number.isFinite(kw) && kw > 0) {
    metrics.push(`${Math.round(kw * 10) / 10} kW`);
  }
  const esp = paramValue(def, part.values, "static_pressure");
  if (typeof esp === "number" && Number.isFinite(esp) && esp > 0) {
    metrics.push(airPressureText(esp, units));
  }

  if (metrics.length > 0) lines.push({ text: metrics.join(" · ") });
  return lines;
}

interface RoutedSystemEdge {
  readonly fromPartId: ElementId;
  readonly fromPortId: string;
  readonly toPartId: ElementId;
  readonly toPortId: string;
  readonly rootPartId: ElementId;
  readonly leafPartId: ElementId;
  readonly system: MepSystem;
  readonly segments: readonly RunSegment[];
  readonly elementIds: readonly ElementId[];
  /** Branch flow serving the terminal/leaf along this edge (CFM or GPM). */
  readonly flow: number;
  /** Peak trunk flow at the root air handler / plant equipment along this path. */
  readonly rootFlow: number;
}

function discoverRoutedSystemEdges(
  elements: Elements,
  system: MepSystem,
  reads: Set<ElementId>,
  preGroupedRunIds?: readonly ElementId[],
): { readonly edges: RoutedSystemEdge[]; readonly orphanRunElementId: ElementId | null; readonly partIds: Set<ElementId> } {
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
  const edges: RoutedSystemEdge[] = [];
  const partIds = new Set<ElementId>();
  let orphanRunElementId: ElementId | null = null;
  const isAir = system.domain === "duct";

  for (const startId of sysRunIds) {
    if (seen.has(startId)) continue;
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

    const isReturn = isHydronicReturnKind(system.systemKind) || isReturnAirStream(system.systemKind);
    // Score candidate roots and identify ALL parallel source/plant roots in this component
    const annotated = compPartNodes.map((entry) => {
      const part = elements[entry.partId];
      const def = part?.kind === "part" ? partDefOf(elements, part) : null;
      const conn = def?.connectors.find((c) => c.id === entry.connId);
      const band = part?.kind === "part" ? classifyHvacKind(elements, part) : "air_terminal";
      let score = 0;
      if (band === "air_handler" || band === "hydronic_plant") score += 100;
      else if (band === "air_zone" || band === "hydronic_dist") score += 40;
      if (conn?.flowDirection === "out" && !isReturn) score += 30;
      if (conn?.flowDirection === "in" && isReturn) score += 30;
      return { entry, conn, band, score };
    });
    annotated.sort((a, b) => b.score - a.score || cmp(a.entry.node, b.entry.node));

    let sources: Array<{ readonly node: RunGraphNode; readonly partId: ElementId; readonly connId: string }>;
    if (isReturn) {
      const centralIns = annotated.filter(
        (a) => a.conn?.flowDirection === "in" && (a.band === "air_handler" || a.band === "hydronic_plant"),
      );
      const anyIns = centralIns.length > 0 ? centralIns : annotated.filter((a) => a.conn?.flowDirection === "in");
      const centralNotOut =
        anyIns.length > 0
          ? anyIns
          : annotated.filter(
              (a) => (a.band === "air_handler" || a.band === "hydronic_plant") && a.conn?.flowDirection !== "out",
            );
      if (centralNotOut.length > 0) {
        sources = centralNotOut.map((a) => a.entry).sort((a, b) => cmp(a.node, b.node));
      } else {
        sources = [annotated[0]!.entry];
      }
    } else {
      const explicitOuts = annotated.filter((a) => a.conn?.flowDirection === "out");
      if (explicitOuts.length > 0) {
        sources = explicitOuts.map((a) => a.entry).sort((a, b) => cmp(a.node, b.node));
      } else {
        const centralNodes = annotated.filter((a) => a.band === "air_handler" || a.band === "hydronic_plant");
        if (centralNodes.length > 0 && centralNodes.length < annotated.length) {
          sources = centralNodes.map((a) => a.entry).sort((a, b) => cmp(a.node, b.node));
        } else {
          sources = [annotated[0]!.entry];
        }
      }
    }

    const sourceNodeSet = new Set<RunGraphNode>(sources.map((s) => s.node));
    const sourcePartIds = new Set<ElementId>(sources.map((s) => s.partId));

    for (const bfsRoot of sources) {
      const rootPart = elements[bfsRoot.partId];
      const rootConn =
        rootPart?.kind === "part" ? partDefOf(elements, rootPart)?.connectors.find((c) => c.id === bfsRoot.connId) : undefined;
      const reverseForReturn =
        rootConn?.flowDirection === "out"
          ? false
          : rootConn?.flowDirection === "in"
            ? true
            : isReturn;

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

        // The segment closest to the leaf/terminal carries the branch's actual flow, while `peakFlow`
        // is the trunk flow at the central air handler or plant equipment.
        let branchFlow = 0;
        for (let s = segments.length - 1; s >= 0; s--) {
          if (segments[s]!.flow > 0) {
            branchFlow = segments[s]!.flow;
            break;
          }
        }
        if (branchFlow <= 0) {
          const targetPart = elements[target.partId];
          if (targetPart?.kind === "part") {
            const targetDef = partDefOf(elements, targetPart);
            if (!isAir && isAirHydronicCoupler(elements, targetPart)) {
              branchFlow = coilConnectorGpm(elements, targetPart, target.connId, system.systemKind);
            } else if (targetDef) {
              branchFlow = resolveConnectors(targetDef, targetPart.values).find((c) => c.id === target.connId)?.flow ?? 0;
            }
          }
        }
        if (peakFlow <= 0) peakFlow = branchFlow;

        const fromEntry = reverseForReturn ? target : bfsRoot;
        const toEntry = reverseForReturn ? bfsRoot : target;
        edges.push({
          fromPartId: fromEntry.partId,
          fromPortId: fromEntry.connId,
          toPartId: toEntry.partId,
          toPortId: toEntry.connId,
          rootPartId: bfsRoot.partId,
          leafPartId: target.partId,
          system,
          segments,
          elementIds: chainIds,
          flow: Math.round(branchFlow * 100) / 100,
          rootFlow: Math.round(peakFlow * 100) / 100,
        });
      }
    }
  }

  return { edges, orphanRunElementId, partIds };
}

type ParsedScope =
  | { readonly mode: "all" }
  | { readonly mode: "air" }
  | { readonly mode: "hydronic" }
  | { readonly mode: "focus"; readonly query: string };

function parseScope(scope?: string): ParsedScope {
  if (!scope) return { mode: "all" };
  const s = scope.trim().toLowerCase();
  if (s === "" || s === "all" || s === "coupled") return { mode: "all" };
  if (s === "air" || s === "airside" || s === "air_side") return { mode: "air" };
  if (s === "hydronic" || s === "plant" || s === "waterside") return { mode: "hydronic" };
  return { mode: "focus", query: s };
}

/**
 * Build the live composable HVAC system schematic graph combining air systems,
 * hydronic plant/coil loops, modular cutaway equipment parts, and control links.
 */
export function hvacSystemSchematicGraph(elements: Elements, hints: DiagramHints = {}, context: DiagramBuildContext = { units: "imperial" }): DiagramGraph {
  const hidden = new Set<string>(hints.hidden ?? []);
  const showControls = hints.showControls !== false;
  const wantKinds = hints.systemKinds && hints.systemKinds.length > 0 ? new Set(hints.systemKinds) : null;
  const scope = parseScope(hints.systemScope);

  const reads = new Set<ElementId>();
  const warnings: DiagramGraph["warnings"][number][] = [];
  const rawEdges: DiagramLinkEdge[] = [];
  const partIds = new Set<ElementId>();
  const liveCfmByPart = new Map<ElementId, number>();
  const liveGpmByPart = new Map<ElementId, number>();

  const bumpFlow = (map: Map<ElementId, number>, id: ElementId, val: number) => {
    if (val > 0) map.set(id, Math.max(map.get(id) ?? 0, val));
  };

  // 1. Walk routed air + hydronic MEP systems
  const systems = elementsOfKind(elements, "mep_system")
    .filter((s) => {
      if (hidden.has(s.id)) return false;
      if (wantKinds && !wantKinds.has(s.systemKind)) return false;
      if (s.domain === "duct" && isAirSystemKind(s.systemKind)) {
        return scope.mode !== "hydronic";
      }
      if (s.domain === "pipe" && isSchematicLoopKind(s.systemKind)) {
        return scope.mode !== "air";
      }
      return false;
    })
    .sort((a, b) => cmp(a.name, b.name) || cmp(a.id, b.id));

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
  const routed = systems.map((sys) => ({
    sys,
    disc: discoverRoutedSystemEdges(elements, sys, reads, runIdsBySystem.get(sys.id) ?? []),
  }));
  // A shared controller or logical link must not bring back equipment on a hidden
  // system. Equipment also connected to a visible run stays on the drawing.
  if (hidden.size > 0) {
    const shown = new Set(routed.flatMap(({ disc }) => [...disc.partIds]));
    for (const sys of elementsOfKind(elements, "mep_system")) {
      if (!hidden.has(sys.id)) continue;
      for (const id of discoverRoutedSystemEdges(elements, sys, new Set(), runIdsBySystem.get(sys.id) ?? []).partIds) {
        if (!shown.has(id)) hidden.add(id);
      }
    }
  }
  // Only a visible flow path can supply a run that would otherwise have no source.
  const logical = visibleSchematicLinks(elements, hidden, showControls, context.units);
  const logicalServices = new Set(logical.filter((link) => !link.control).map((link) => link.entry.service));
  const routedKeySet = new Set<string>();
  const orphanPlaceholders: DiagramNode[] = [];

  for (const { sys, disc } of routed) {
    reads.add(sys.id);
    for (const pId of disc.partIds) {
      if (hidden.has(pId)) continue;
      const routedPart = elements[pId];
      if (routedPart?.kind === "part" && !isSchematicCategory(partDefOf(elements, routedPart)?.category)) continue;
      partIds.add(pId);
    }
    const isAir = sys.domain === "duct";
    disc.edges.forEach((re, idx) => {
      if (hidden.has(re.fromPartId) || hidden.has(re.toPartId)) return;
      if (isAir) {
        bumpFlow(liveCfmByPart, re.rootPartId, re.rootFlow);
        bumpFlow(liveCfmByPart, re.leafPartId, re.flow);
      } else {
        bumpFlow(liveGpmByPart, re.rootPartId, re.rootFlow);
        bumpFlow(liveGpmByPart, re.leafPartId, re.flow);
      }
      const firstSeg = re.segments[0];
      const lastSeg = re.segments[re.segments.length - 1];
      // Air edges carry stream + flow only: their sizes already print on the air schematic and the plans.
      // Hydronic edges keep the nominal pipe size, which reads the same in both unit systems.
      const sizeStr =
        !isAir && firstSeg && lastSeg
          ? sizeLabel(firstSeg.size, context.units) === sizeLabel(lastSeg.size, context.units)
            ? sizeLabel(firstSeg.size, context.units)
            : `${sizeLabel(firstSeg.size, context.units)} to ${sizeLabel(lastSeg.size, context.units)}`
          : "";
      const code = streamCode(sys.systemKind);
      const label = sizeStr ? `${code} ${sizeStr}` : code;
      const load = re.flow > 0 ? (isAir ? airflowText(re.flow, context.units) : gpmText(re.flow)) : undefined;
      const isReturn = isHydronicReturnKind(sys.systemKind) || isReturnAirStream(sys.systemKind);
      const isDashed = isReturn || sys.systemKind === "outside_air";
      const selects = drawnRunSelects(re.segments);
      routedKeySet.add(`${re.fromPartId}#${re.fromPortId}->${re.toPartId}#${re.toPortId}:${sys.systemKind}`);
      rawEdges.push({
        id: `edge:run:${sys.id}:${re.fromPartId}:${re.toPartId}:${idx}`,
        fromNodeId: re.fromPartId,
        fromPortId: re.fromPortId,
        toNodeId: re.toPartId,
        toPortId: re.toPortId,
        service: sys.systemKind,
        kind: isReturn ? "return" : "flow",
        label,
        ...(load ? { load } : {}),
        elementIds: re.elementIds,
        ...(selects ? { selects } : {}),
        ...(isDashed ? { dashed: true } : {}),
      });
    });

    if (disc.orphanRunElementId && !hidden.has(disc.orphanRunElementId) && scope.mode !== "focus" && !logicalServices.has(sys.systemKind)) {
      const el = elements[disc.orphanRunElementId];
      const runName = el?.kind === "run_segment" || el?.kind === "run_fitting" ? runLabel(elements, el) : sys.name;
      warnings.push({
        kind: "not_fed",
        elementId: disc.orphanRunElementId,
        short: "NO UNIT",
        message: `No equipment is connected to ${sys.name}; its schematic starts at ${runName}`,
      });
      orphanPlaceholders.push({
        id: disc.orphanRunElementId,
        elementId: disc.orphanRunElementId,
        kind: "air_terminal",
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

  // 2. Include unrouted modular HVAC / hydronic equipment parts
  for (const part of elementsOfKind(elements, "part")) {
    if (hidden.has(part.id)) continue;
    if (!isPartHvacRelevant(elements, part)) continue;
    const band = classifyHvacKind(elements, part);
    if (scope.mode === "air" && (band === "hydronic_plant" || band === "hydronic_dist")) continue;
    if (scope.mode === "hydronic" && (band === "air_terminal" || band === "air_zone")) continue;
    if (wantKinds) {
      const def = partDefOf(elements, part);
      const hasWanted = def?.connectors.some((c) => wantKinds.has(c.systemKind)) ?? false;
      if (!hasWanted) continue;
    }
    partIds.add(part.id);
  }

  // 3. Follow equipment links and their connected control networks.
  appendSchematicLinks(logical, {
    elements, partIds, reads, edges: rawEdges, routedKeySet, serviceCode: streamCode,
    includesService: (entry) =>
      isHvacSystemKind(entry.service) &&
      (!wantKinds || wantKinds.has(entry.service)) &&
      (scope.mode !== "air" || !isSchematicLoopKind(entry.service)) &&
      (scope.mode !== "hydronic" || !isAirSystemKind(entry.service)),
  });

  // 3b. Control points bring in the device they are on and the controller they land on, whatever trade either is.
  if (showControls) {
    let waiting = taggedPoints(elements).filter((r) => !hidden.has(r.host.id) && !(r.controller && hidden.has(r.controller.id)));
    for (let before = -1; before !== waiting.length; ) {
      before = waiting.length;
      waiting = waiting.filter((r) => {
        const ends = [r.host, ...(r.controller ? [r.controller] : [])];
        if (![...ends.map((p) => p.id), r.systemId as ElementId].some((id) => partIds.has(id))) return true;
        // A scope that leaves the units out keeps them out; only devices of the controls band join.
        for (const end of ends) if (scope.mode === "all" || scope.mode === "focus" || partIds.has(end.id) || classifyHvacKind(elements, end) === "controls") partIds.add(end.id);
        return false;
      });
    }
  }

  // 4. If `systemScope` targets a specific equipment mark / id, isolate its connected neighborhood
  let includedPartIds = partIds;
  if (scope.mode === "focus") {
    const seeds = new Set<ElementId>();
    for (const id of partIds) {
      const part = elements[id];
      if (part?.kind !== "part") continue;
      const label = partLabelOf(elements, part).toLowerCase();
      if (id.toLowerCase() === scope.query || label === scope.query || label.includes(scope.query)) {
        seeds.add(id);
      }
    }
    if (seeds.size > 0) {
      const adj = new Map<ElementId, ElementId[]>();
      for (const e of rawEdges) {
        const fromId = e.fromNodeId as ElementId;
        const toId = e.toNodeId as ElementId;
        let fromList = adj.get(fromId);
        if (!fromList) {
          fromList = [];
          adj.set(fromId, fromList);
        }
        fromList.push(toId);
        let toList = adj.get(toId);
        if (!toList) {
          toList = [];
          adj.set(toId, toList);
        }
        toList.push(fromId);
      }
      const focused = new Set<ElementId>(seeds);
      const queue: ElementId[] = [...seeds];
      for (let qi = 0; qi < queue.length; qi += 1) {
        const cur = queue[qi]!;
        for (const nxt of adj.get(cur) ?? []) {
          if (focused.has(nxt)) continue;
          focused.add(nxt);
          queue.push(nxt);
        }
      }
      includedPartIds = focused;
    }
  }

  // What the shown units' points are missing. A point whose device is gone belongs to no unit, so a focused schematic
  // says it only for the system it is still listed under.
  if (showControls) {
    const controls = controlsIndexOf(elements);
    for (const r of controls.older) if (r.olderRecordId && r.host && includedPartIds.has(r.host.id)) reads.add(r.olderRecordId);
    for (const r of controls.points) {
      if (r.host ? !includedPartIds.has(r.host.id) : scope.mode === "focus" && !includedPartIds.has(r.systemId as ElementId)) continue;
      reads.add(r.point.id);
      if (r.link) reads.add(r.link.id);
      const short = r.problems.some((p) => p.kind === "no_host") ? "NO DEVICE" : r.problems.some((p) => p.kind === "no_controller") ? "NO CONTROLLER" : null;
      if (short && r.point.onSchematic) warnings.push({ kind: "missing_data", elementId: r.point.id, short, message: r.problems.map((p) => p.message).join("; ") });
    }
  }

  // 5. Build deterministic DiagramNodes
  const entries = [...includedPartIds]
    .map((id) => elements[id])
    .filter((el): el is PartInstance => el?.kind === "part")
    .filter((part) => showControls || classifyHvacKind(elements, part) !== "controls")
    .map((part) => ({
      part,
      band: classifyHvacKind(elements, part),
      name: partLabelOf(elements, part),
    }))
    .sort(
      (a, b) =>
        BAND_ORDER[a.band] - BAND_ORDER[b.band] ||
        a.name.localeCompare(b.name, "en-US", { numeric: true }) ||
        cmp(a.part.id, b.part.id),
    );

  const roots: DiagramNode[] = [];
  for (const { part, band, name } of entries) {
    reads.add(part.id);
    reads.add(part.typeId);
    const def = partDefOf(elements, part);
    // Air states depend on the site's elevation.
    if (def?.sections?.length) reads.add(asElementId(SITE_ID));
    const sections: DiagramSectionRef[] = def
      ? orderedPartSections(def.sections).map((s) => ({ sectionId: s.id, name: s.name, role: s.role }))
      : [];
    const primaryService =
      def?.connectors.find((c) => c.domain === "duct" && isAirSystemKind(c.systemKind))?.systemKind ??
      def?.connectors.find((c) => c.domain === "pipe" && isSchematicLoopKind(c.systemKind))?.systemKind ??
      "supply_air";
    const role: DiagramPipeRole =
      band === "air_handler" || band === "hydronic_plant"
        ? "source"
        : band === "air_zone" || band === "hydronic_dist"
          ? "device"
          : "terminal";

    roots.push({
      id: part.id,
      elementId: part.id,
      kind: band,
      labelKind: "equipment",
      name,
      lines: buildHvacEquipmentLines(
        elements,
        part,
        liveCfmByPart.get(part.id) ?? 0,
        liveGpmByPart.get(part.id) ?? 0,
        context.units,
      ),
      levelId: part.levelId,
      service: primaryService,
      children: [],
      role,
      ...(sections.length > 0 ? { sections } : {}),
      ...(part.planned ? { planned: true, dashed: true } : {}),
    });
  }

  for (const ph of orphanPlaceholders) roots.push(ph);

  const activeIds = new Set(roots.map((r) => r.id));
  const edges = rawEdges
    .filter((e) => activeIds.has(e.fromNodeId) && activeIds.has(e.toNodeId))
    .sort((a, b) => cmp(a.id, b.id));

  return {
    roots,
    warnings,
    reads: [...reads].sort(cmp),
    ...(edges.length > 0 ? { edges } : {}),
  };
}

// ------------------------------------------------------------------ Layout

const COL_GAP_X = 96;
const ROW_GAP_Y = 28;
const BAND_GAP_Y = 40;
/** Room for a control device's port label beside its box. */
const CONTROL_LABEL_REACH = 26;
const STUB_LEN = 3.2;
const TERM_SIZE = 7;
/** The last signal line already stands this far above the end of its rail. */
const NET_CLEAR = 2;

function rectPoly(center: Vec2, w: number, h: number, nodeId: string, weight: "thin" | "medium" = "medium"): OneLineItem {
  const hw = w / 2;
  const hh = h / 2;
  return {
    shape: "polyline",
    points: [
      pt(center.x - hw, center.y - hh),
      pt(center.x + hw, center.y - hh),
      pt(center.x + hw, center.y + hh),
      pt(center.x - hw, center.y + hh),
    ],
    closed: true,
    weight,
    nodeId,
  };
}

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

function renderAirTerminalGlyph(node: DiagramNode, center: Vec2): ComposedPartSchematic {
  const h = TERM_SIZE / 2;
  const items: OneLineItem[] = [rectPoly(center, TERM_SIZE, TERM_SIZE, node.id, "medium")];
  if (node.service === "supply_air") {
    items.push(
      { shape: "line", points: [pt(center.x - h, center.y - h), pt(center.x + h, center.y + h)], weight: "thin", nodeId: node.id },
      { shape: "line", points: [pt(center.x - h, center.y + h), pt(center.x + h, center.y - h)], weight: "thin", nodeId: node.id },
    );
  } else if (node.service === "return_air") {
    items.push({ shape: "line", points: [pt(center.x - h, center.y - h), pt(center.x + h, center.y + h)], weight: "thin", nodeId: node.id });
  } else if (node.service === "exhaust_air" || node.service === "relief_air") {
    items.push(
      { shape: "line", points: [pt(center.x - h, center.y + h), pt(center.x + h, center.y - h)], weight: "thin", nodeId: node.id },
      rectPoly(center, TERM_SIZE * 0.5, TERM_SIZE * 0.5, node.id, "thin"),
    );
  }
  items.push({
    shape: "text",
    at: pt(center.x + h + 2.4, center.y + 2.4),
    widthMm: 32,
    lines: node.lines,
    nodeId: node.id,
    role: "equipment",
  });
  return {
    items,
    widthMm: TERM_SIZE,
    heightMm: TERM_SIZE,
    bounds: { min: pt(center.x - h, center.y - h), max: pt(center.x + h, center.y + h) },
    ports: new Map([
      ["neck", { connectorId: "neck", point: pt(center.x - h, center.y), side: "left", label: "NECK" }],
    ]),
    sectionBoxes: [],
  };
}

function portSideOf(composed: ComposedPartSchematic, portId: string | undefined): "left" | "right" | "top" | "bottom" | null {
  const anchor = portId ? composed.ports.get(portId) : undefined;
  return anchor ? anchor.side : null;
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

interface MeasuredHvacNode {
  readonly def: PartTypeDefinition | null;
  readonly values: Readonly<Record<string, unknown>>;
  readonly useTerminalSymbol: boolean;
  readonly widthMm: number;
  readonly heightMm: number;
  /** The cutaway drawn about (0, 0): where its sections and ports are. */
  readonly probe?: ComposedPartSchematic;
  /** The unit's air states, printed under its cutaway, and the room they take there. */
  readonly airStates?: UnitAirStates;
  readonly belowMm?: number;
}

/** Room from a unit's cutaway to its air state table: its summary line, below any port tags on the cutaway's bottom. */
const airStatesGap = (composed: ComposedPartSchematic): number => ([...composed.ports.values()].some((p) => p.side === "bottom") ? 15.5 : 9);

function measureHvacNode(elements: Elements, node: DiagramNode, showInternalSections: boolean, units: UnitSystem): MeasuredHvacNode {
  const el = node.elementId ? elements[node.elementId] : undefined;
  if (el?.kind === "part") {
    const def = partDefOf(elements, el);
    if (def) {
      const hasCustomOrSections =
        (def.sections && def.sections.length > 0) ||
        def.schematic?.mode === "custom" ||
        def.schematic?.mode === "hybrid";
      if (node.kind === "air_terminal" && !hasCustomOrSections) {
        return { def, values: { ...def.typeValues, ...el.values }, useTerminalSymbol: true, widthMm: TERM_SIZE + 34, heightMm: TERM_SIZE + 4, probe: renderAirTerminalGlyph(node, pt(0, 0)) };
      }
      const mergedValues = { ...def.typeValues, ...el.values };
      const probe = composePartSchematic(def, {
        center: pt(0, 0),
        nodeId: node.id,
        title: node.name,
        values: mergedValues,
        showInternalSections,
      });
      const airStates = probe.sectionBoxes.length > 0 ? unitAirStates(elements, el, def, units) : null;
      return {
        def,
        values: mergedValues,
        useTerminalSymbol: false,
        widthMm: airStates ? Math.max(probe.widthMm, AIR_STATE_TABLE_MM) : probe.widthMm,
        heightMm: probe.heightMm,
        probe,
        ...(airStates ? { airStates, belowMm: airStatesGap(probe) + airStateTableHeight(airStates) } : {}),
      };
    }
  }
  const titleLine = node.lines[0] ?? { text: node.name, bold: true };
  const textH = oneLineTextHeight([titleLine], 27);
  return { def: null, values: {}, useTerminalSymbol: false, widthMm: 30, heightMm: Math.max(14, r2(textH + 4)) };
}

/**
 * Lay out the composable HVAC system schematic in three clean horizontal bands:
 * 1. Top: Controls & Interlocks (when present and `showControls !== false`),
 * 2. Middle: Air-Handling Equipment Cutaways → Zone Units / VAVs → Air Terminals,
 * 3. Bottom: Coupled Hydronic Central Plant → Pumping & Specialties.
 */
export function layoutHvacSystemSchematic(input: DiagramGraphLayoutInput): DiagramGraphLayoutResult {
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

  const byBand: Record<HvacBandKind, DiagramNode[]> = {
    air_handler: [],
    air_zone: [],
    air_terminal: [],
    hydronic_plant: [],
    hydronic_dist: [],
    controls: [],
  };
  for (const r of roots) {
    const k: HvacBandKind =
      r.kind === "air_handler" ||
      r.kind === "air_zone" ||
      r.kind === "air_terminal" ||
      r.kind === "hydronic_plant" ||
      r.kind === "hydronic_dist" ||
      r.kind === "controls"
        ? r.kind
        : "air_handler";
    if (k === "controls" && !showControls) continue;
    byBand[k].push(r);
  }

  const measured = new Map<string, MeasuredHvacNode>();
  for (const r of roots) measured.set(r.id, measureHvacNode(elements, r, showInternalSections, input.units ?? "imperial"));

  // Control point tags hang under a node: they widen its column and push what stands below it down.
  const shownIds = new Set(Object.values(byBand).flatMap((list) => list.map((n) => n.id)));
  const rails: ReadonlyMap<string, TagRail> = showControls ? tagRailsOf(elements, shownIds, (id) => measured.get(id)?.probe ?? null) : new Map();
  const nodeWidth = (n: DiagramNode): number => {
    const [w, rail] = [measured.get(n.id)?.widthMm ?? 30, rails.get(n.id)];
    return rail ? Math.max(w, 2 * rail.leftMm, 2 * rail.rightMm) : w;
  };
  const railBelow = (n: DiagramNode): number => {
    const rail = rails.get(n.id);
    return rail ? r2(rail.heightMm + railNotesHeight(rail)) : 0;
  };
  /** What hangs under a node: its control point tags, then its air state table. */
  const roomBelow = (n: DiagramNode): number => railBelow(n) + (measured.get(n.id)?.belowMm ?? 0);

  const centerById = new Map<string, Vec2>();
  const composedById = new Map<string, ComposedPartSchematic>();

  // --- Middle band (Air-Side): air_handler | air_zone | air_terminal
  const airCols: readonly HvacBandKind[] = (["air_handler", "air_zone", "air_terminal"] as const).filter(
    (k) => byBand[k].length > 0,
  );
  const colBoundsX = new Map<HvacBandKind, { readonly minX: number; readonly maxX: number }>();
  let airCursorX = 0;
  let airTopY = 0;
  let airBotY = 0;
  for (const col of airCols) {
    const list = byBand[col];
    const colW = Math.max(...list.map(nodeWidth), 28);
    const cx = r2(airCursorX + colW / 2);
    colBoundsX.set(col, { minX: r2(airCursorX), maxX: r2(airCursorX + colW) });
    airCursorX += colW + COL_GAP_X;
    const totalH = list.reduce((s, n) => s + (measured.get(n.id)?.heightMm ?? 14) + roomBelow(n), 0) + ROW_GAP_Y * Math.max(0, list.length - 1);
    let topY = totalH / 2;
    for (const node of list) {
      const m = measured.get(node.id)!;
      const cy = r2(topY - m.heightMm / 2);
      topY -= m.heightMm + roomBelow(node) + ROW_GAP_Y;
      centerById.set(node.id, pt(cx, cy));
      airTopY = Math.max(airTopY, cy + m.heightMm / 2);
      airBotY = Math.min(airBotY, cy - m.heightMm / 2 - roomBelow(node));
    }
  }

  // A branch damper must not lie on the common supply line to the other
  // outlets. Align it with its own terminal. Keep an exhaust hood on its fan's
  // row when the same column also contains a supply branch.
  const zoneNodes = byBand.air_zone;
  const terminals = new Set(byBand.air_terminal.map(t => t.id));
  const handlers = new Set(byBand.air_handler.map(h => h.id));
  const downstream = new Map<string, string[]>();
  const upstream = new Map<string, string>();
  for (const e of graph.edges ?? []) {
    if (terminals.has(e.toNodeId)) {
      const list = downstream.get(e.fromNodeId) ?? [];
      list.push(e.toNodeId);
      downstream.set(e.fromNodeId, list);
    }
    if (handlers.has(e.fromNodeId)) upstream.set(e.toNodeId, e.fromNodeId);
  }
  const aligned = zoneNodes.map(n => {
    const source = upstream.get(n.id);
    const targets = downstream.get(n.id) ?? [];
    const destination = source && downstream.has(source) && targets.length === 1 ? targets[0] : source;
    const y = destination ? centerById.get(destination)?.y : undefined;
    return { id: n.id, y, half: (measured.get(n.id)?.heightMm ?? 14) / 2, below: roomBelow(n) };
  }).sort((a, b) => (a.y ?? 0) - (b.y ?? 0));
  // Control point tags hang under a damper, so the one below it starts under them.
  const separated = aligned.every((n, i) => {
    const prior = aligned[i - 1];
    return n.y !== undefined && (!prior || (prior.y !== undefined && n.y - n.half - n.below >= prior.y + prior.half + ROW_GAP_Y));
  });
  if (separated) {
    for (const n of aligned) {
      const old = centerById.get(n.id);
      if (!old || n.y === undefined) continue;
      centerById.set(n.id, pt(old.x, n.y));
      airTopY = Math.max(airTopY, n.y + n.half);
      airBotY = Math.min(airBotY, n.y - n.half - n.below);
    }
  }

  // --- Bottom band (Hydronic Plant): hydronic_plant | hydronic_dist
  const hydroCols: readonly HvacBandKind[] = (["hydronic_plant", "hydronic_dist"] as const).filter(
    (k) => byBand[k].length > 0,
  );
  let lowestY = airBotY;
  if (hydroCols.length > 0) {
    const hydroColHeights = hydroCols.map((col) => {
      const list = byBand[col];
      return list.reduce((s, n) => s + (measured.get(n.id)?.heightMm ?? 14) + roomBelow(n), 0) + ROW_GAP_Y * Math.max(0, list.length - 1);
    });
    const maxHydroH = Math.max(...hydroColHeights, 16);
    const hydroBandTopY = airCols.length > 0 ? r2(airBotY - BAND_GAP_Y) : r2(maxHydroH / 2);
    let hydroCursorX = 0;
    for (const col of hydroCols) {
      const list = byBand[col];
      const colW = Math.max(...list.map(nodeWidth), 28);
      const cx = r2(hydroCursorX + colW / 2);
      hydroCursorX += colW + COL_GAP_X;
      let topY = hydroBandTopY;
      for (const node of list) {
        const m = measured.get(node.id)!;
        const cy = r2(topY - m.heightMm / 2);
        topY -= m.heightMm + roomBelow(node) + ROW_GAP_Y;
        centerById.set(node.id, pt(cx, cy));
        lowestY = Math.min(lowestY, cy - m.heightMm / 2 - roomBelow(node));
      }
    }
  }

  // --- Top band (Controls): horizontal strip above air handlers
  let highestY = airTopY;
  // Signal lines run in lanes over the units, above the ducts that turn over a unit's top.
  const overTop = new Map<string, number>();
  for (const e of graph.edges ?? []) if (e.kind !== "control" && e.kind !== "signal") overTop.set(e.toNodeId, (overTop.get(e.toNodeId) ?? 0) + 1);
  // Tagged devices that fit over the units stand close above them, beside the taller column of terminals: the ducts between turn to its right.
  const handlerRight = colBoundsX.get("air_handler")?.maxX ?? 0;
  const railed = byBand.controls.some((n) => rails.has(n.id));
  const bandWidth = byBand.controls.reduce((w, n) => w + nodeWidth(n) + CONTROL_LABEL_REACH, 0);
  const overUnits = railed && bandWidth <= handlerRight && [...rails.keys()].every((id) => handlers.has(id) || byBand.controls.some((n) => n.id === id));
  const bandFloorY = overUnits ? Math.max(...byBand.air_handler.map((n) => (centerById.get(n.id)?.y ?? 0) + (measured.get(n.id)?.heightMm ?? 0) / 2)) : airTopY;
  const laneBaseY = r2(bandFloorY + 12 + 3 * Math.max(0, ...overTop.values()));
  if (byBand.controls.length > 0) {
    // Devices with tags hang them under the box, so the band's boxes share a bottom edge; without tags they share a centre, as before.
    const bandRail = Math.max(0, ...byBand.controls.map((n) => rails.get(n.id)?.tagBottomMm ?? 0));
    const ctrlBotY = r2(laneBaseY + laneSpace(rails) + bandRail + 3);
    let ctrlX = 0;
    for (const node of byBand.controls) {
      const m = measured.get(node.id)!;
      const w = nodeWidth(node);
      const cx = r2(ctrlX + w / 2);
      const ctrlY = railed ? r2(ctrlBotY + m.heightMm / 2) : r2(airTopY + BAND_GAP_Y);
      centerById.set(node.id, pt(cx, ctrlY));
      ctrlX += w + (railed ? CONTROL_LABEL_REACH : 28);
      highestY = Math.max(highestY, ctrlY + m.heightMm / 2);
    }
  }

  // --- Emit every node's composed cutaway / terminal glyph + summary metrics
  for (const band of ["air_handler", "air_zone", "air_terminal", "hydronic_plant", "hydronic_dist", "controls"] as const) {
    for (const node of byBand[band]) {
      const center = centerById.get(node.id);
      if (!center) continue;
      const m = measured.get(node.id)!;
      const startIdx = items.length;
      let composed: ComposedPartSchematic;
      if (m.useTerminalSymbol) {
        composed = renderAirTerminalGlyph(node, center);
      } else if (m.def) {
        composed = composePartSchematic(m.def, {
          center,
          nodeId: node.id,
          title: node.name,
          values: m.values,
          showInternalSections,
        });
      } else {
        const hw = m.widthMm / 2;
        const hh = m.heightMm / 2;
        const titleLine = node.lines[0] ?? { text: node.name, bold: true };
        const textH = oneLineTextHeight([titleLine], m.widthMm - 3);
        composed = {
          items: [
            rectPoly(center, m.widthMm, m.heightMm, node.id, "medium"),
            {
              shape: "text",
              at: pt(center.x - hw + 1.5, r2(center.y + textH / 2 - 0.5)),
              widthMm: m.widthMm - 3,
              lines: [titleLine],
              nodeId: node.id,
              align: "center",
              role: "equipment",
            },
          ],
          widthMm: m.widthMm,
          heightMm: m.heightMm,
          bounds: { min: pt(center.x - hw, center.y - hh), max: pt(center.x + hw, center.y + hh) },
          ports: new Map(),
          sectionBoxes: [],
        };
      }

      composedById.set(node.id, composed);

      // Summary first, so the evaluator's warning (drawn under a node's first equipment text) lands below it.
      if (!m.useTerminalSymbol) {
        const rail = rails.get(node.id);
        // In the controls band the lines run right under the tags, so what a device is interlocked to prints above its box.
        const above = rail !== undefined && band === "controls";
        const summaryLines = [...(rail?.notes ?? []), ...node.lines.slice(1)];
        if (summaryLines.length > 0) {
          // Clear the bottom port stubs and their tags (e.g. a fan's "Power" input) before the summary.
          let hasBottomPort = false;
          for (const a of composed.ports.values()) if (a.side === "bottom") hasBottomPort = true;
          items.push({
            shape: "text",
            at: above
              ? pt(composed.bounds.min.x, composed.bounds.max.y + 1.5 + oneLineTextHeight(summaryLines, 400))
              : pt(composed.bounds.min.x, composed.bounds.min.y - 2.2 - (rail ? rail.heightMm - NET_CLEAR : hasBottomPort ? 6.5 : 0)),
            widthMm: Math.max(...summaryLines.map((l) => l.text.length * 2.1 + 2)),
            lines: summaryLines,
            nodeId: node.id,
            role: "equipment",
          });
        }
      }
      items.push(...composed.items);
      if (m.airStates) {
        const routed = new Set((graph.edges ?? []).flatMap((e) => [...(e.fromNodeId === node.id ? [e.fromPortId] : []), ...(e.toNodeId === node.id ? [e.toPortId] : [])]));
        const open = (side: "left" | "right"): boolean => ![...composed.ports.values()].some((p) => p.side === side && routed.has(p.connectorId));
        items.push(...airStateMarkItems(m.airStates, composed, node.id, { labelReturn: open("left"), labelSupply: open("right") }));
        items.push(...airStateTableItems(m.airStates, pt(composed.bounds.min.x, composed.bounds.min.y - railBelow(node) - airStatesGap(composed)), node.id));
      }

      nodes.push({ id: node.id, name: node.name, center, depth: BAND_ORDER[band], kind: String(node.kind) });
      ranges[node.id] = [startIdx, items.length];
    }
  }

  // --- Emit multigraph edges (air supply/return/exhaust/OA, hydronic supply/return/bypass, controls)
  const allEdges = graph.edges ?? [];
  const obstacles: ObstacleBox[] = [];
  // Cross-band risers run in their own lanes left of every box AND every left-side port tag,
  // so a riser never strikes through a box or a port label like "Natural gas" / "Return intake".
  const visualBounds = new Map<string, ReturnType<typeof oneLineItemsExtent>>();
  let leftmostVisualX = Number.POSITIVE_INFINITY;
  for (const [id, c] of composedById.entries()) {
    obstacles.push({ id, minX: c.bounds.min.x, maxX: c.bounds.max.x, minY: c.bounds.min.y, maxY: c.bounds.max.y });
    const ext = oneLineItemsExtent(c.items);
    visualBounds.set(id, ext);
    leftmostVisualX = Math.min(leftmostVisualX, c.bounds.min.x, ext.min.x);
  }
  if (!Number.isFinite(leftmostVisualX)) leftmostVisualX = 0;

  const airHandlerMaxX = colBoundsX.get("air_handler")?.maxX ?? 0;
  const airZoneBounds = colBoundsX.get("air_zone");

  let supplyLane = 0;
  let awayLane = 0;
  const awayLaneByTarget = new Map<string, number>();
  const dropsBySide = new Map<string, Map<number, number>>();
  let returnLane = 0;
  let controlLane = 0;
  let riserLane = 0;

  // A control link whose points are tagged is drawn by their signal line, once.
  const drawnByTags = rails.size > 0 ? linksDrawnByTags(elements, shownIds) : new Set<string>();
  for (const edge of allEdges) {
    if ((edge.kind === "control" || edge.kind === "signal") && drawnByTags.has(`${edge.elementIds?.[0] ?? ""}#${edge.toNodeId}`)) continue;
    const fromComp = composedById.get(edge.fromNodeId);
    const toComp = composedById.get(edge.toNodeId);
    if (!fromComp || !toComp) continue;

    const kind = edge.kind ?? "flow";
    if ((kind === "control" || kind === "signal") && !showControls) continue;

    const fromCenter = centerById.get(edge.fromNodeId)!;
    const toCenter = centerById.get(edge.toNodeId)!;
    const isCtrl = kind === "control" || kind === "signal";
    const verticalJump = Math.abs(toCenter.y - fromCenter.y) > 22 && Math.abs(toCenter.x - fromCenter.x) < 40;
    const leftToRight = toCenter.x >= fromCenter.x;

    const startSide = isCtrl
      ? "top"
      : verticalJump
        ? "left"
        : leftToRight
          ? "right"
          : "left";
    const endSide = isCtrl
      ? "top"
      : verticalJump
        ? "left"
        : leftToRight
          ? "left"
          : "right";

    const startPt = portTip(fromComp, edge.fromPortId, startSide);
    const endPt = portTip(toComp, edge.toPortId, endSide);
    const pieceId = `piece:${edge.id}`;
    const dashed = edge.dashed ?? (kind === "return" || kind === "bypass" || isCtrl);
    const weight = isCtrl ? "thin" : "medium";
    const ignore = new Set<string>([edge.fromNodeId, edge.toNodeId]);

    let polyPoints: Vec2[];
    let labelX: number;
    let labelLineY: number;
    let labelRoomMm: number | null = null;
    let arrowAt: Vec2 | null = null;
    let arrowDir: 1 | -1 = endPt.x >= startPt.x ? 1 : -1;

    if (isCtrl) {
      const laneY = r2(highestY + 10 + controlLane * 7.0);
      controlLane += 1;
      polyPoints = [startPt, pt(startPt.x, laneY), pt(endPt.x, laneY), endPt];
      // Keep short labels near the left elbow, clear of a controller's other vertical drops.
      labelX = Math.min(startPt.x, endPt.x) + 2;
      labelLineY = laneY;
      items.push(
        { shape: "circle", center: startPt, radiusMm: 0.7, weight: "thin", nodeId: pieceId },
        { shape: "circle", center: endPt, radiusMm: 0.7, weight: "thin", nodeId: pieceId },
      );
    } else if (verticalJump) {
      // Cross-band hydronic riser between the central plant band and AHU coil ports, in its own lane
      // strictly left of all boxes and port labels.
      const laneX = r2(leftmostVisualX - 8 - riserLane * 5.5);
      riserLane += 1;
      polyPoints = [startPt, pt(laneX, startPt.y), pt(laneX, endPt.y), endPt];
      // Start the label at `leftmostVisualX - 2` (right of ALL vertical riser tracks) so no sibling
      // vertical riser ever passes behind the text on the destination horizontal leg.
      const clearLeftX = Math.max(Math.min(laneX, endPt.x) + 3, leftmostVisualX - 2);
      const segRightX = Math.max(laneX, endPt.x);
      labelX = r2(clearLeftX);
      labelLineY = endPt.y;
      labelRoomMm = Math.max(24, segRightX - clearLeftX - 3);
      arrowAt = pt(r2((clearLeftX + segRightX) / 2), endPt.y);
      arrowDir = endPt.x >= laneX ? 1 : -1;
    } else if (kind === "return" && isSchematicLoopKind(edge.service)) {
      const laneY = r2(lowestY - 14 - returnLane * 14);
      returnLane += 1;
      polyPoints = [startPt, pt(startPt.x, laneY), pt(endPt.x, laneY), endPt];
      labelX = Math.min(startPt.x, endPt.x) + 6;
      labelLineY = laneY;
      arrowAt = pt(r2((startPt.x + endPt.x) / 2), laneY);
    } else {
      // A port on the far side of its box (e.g. an RTU return inlet or EF exhaust inlet on the left,
      // fed from grilles to the right) is routed in the clear corridor right of the entire air-handler
      // column and over the top of the target box, never striking through stacked units above it.
      const endPortSide = portSideOf(toComp, edge.toPortId);
      const endFacesAway = (endPortSide === "left" && startPt.x > endPt.x) || (endPortSide === "right" && startPt.x < endPt.x);
      if (endFacesAway) {
        const fromRight = startPt.x > endPt.x;
        const tLane = awayLaneByTarget.get(edge.toNodeId) ?? 0;
        awayLaneByTarget.set(edge.toNodeId, tLane + 1);
        const aboveY = r2(toComp.bounds.max.y + 4.5 + tLane * 3.0);
        const prefX = fromRight
          ? r2(Math.max(toComp.bounds.max.x, airHandlerMaxX) + 10 + awayLane * 4.5)
          : r2(leftmostVisualX - 10 - awayLane * 4.5);
        awayLane += 1;
        const jogX = findClearVerticalX(prefX, startPt.y, aboveY, obstacles, ignore, fromRight ? 1 : -1, 4);
        // Distinct inlets on the same face must not share a vertical line: an
        // ERV's outdoor intake and room exhaust would look physically joined.
        // The first port uses its stub. Route later drops beyond the port tags.
        const sideKey = `${edge.toNodeId}:${endPortSide}`;
        const drops = dropsBySide.get(sideKey) ?? new Map<number, number>();
        dropsBySide.set(sideKey, drops);
        const lane = drops.get(endPt.y) ?? drops.size;
        drops.set(endPt.y, lane);
        const ext = visualBounds.get(edge.toNodeId) ?? toComp.bounds;
        const dropX = lane === 0 ? endPt.x : r2(fromRight ? ext.min.x - lane * 4 : ext.max.x + lane * 4);
        polyPoints = [startPt, pt(jogX, startPt.y), pt(jogX, aboveY), pt(dropX, aboveY)];
        if (dropX !== endPt.x) polyPoints.push(pt(dropX, endPt.y));
        polyPoints.push(endPt);
        const segMinX = Math.min(jogX, startPt.x);
        const segLen = Math.abs(startPt.x - jogX);
        labelX = r2(segMinX + Math.max(4, segLen * 0.45));
        labelLineY = startPt.y;
        labelRoomMm = Math.max(24, segLen * 0.5);
        arrowAt = pt(r2((jogX + startPt.x) / 2), startPt.y);
        arrowDir = jogX >= startPt.x ? 1 : -1;
      } else if (Math.abs(startPt.y - endPt.y) < 0.25 && Math.abs(endPt.x - startPt.x) > 2) {
        polyPoints = [startPt, endPt];
        const segMinX = Math.min(startPt.x, endPt.x);
        const segMaxX = Math.max(startPt.x, endPt.x);
        // Keep clear of port tags at both ends AND clear of the vertical return/exhaust drop corridor.
        const fromAnchor = edge.fromPortId ? fromComp.ports.get(edge.fromPortId) : undefined;
        const toAnchor = edge.toPortId ? toComp.ports.get(edge.toPortId) : undefined;
        const leftPad = fromAnchor?.side === "right" ? Math.min(18, fromAnchor.label.length) * 2.0 + 4 : 4;
        const rightPad = toAnchor?.side === "left" ? Math.min(18, toAnchor.label.length) * 2.0 + 4 : 4;
        const dropCorridorClearX = airHandlerMaxX + 30;
        const clearMinX = Math.max(segMinX + leftPad, segMinX < dropCorridorClearX && segMaxX > dropCorridorClearX + 18 ? dropCorridorClearX : segMinX + leftPad);
        const clearMaxX = segMaxX - rightPad;
        labelX = r2(clearMaxX > clearMinX + 14 ? clearMinX + 2 : (segMinX + segMaxX) / 2 - 10);
        labelLineY = startPt.y;
        labelRoomMm = Math.max(24, clearMaxX - clearMinX);
        if (terminals.has(edge.toNodeId) && endPt.x > startPt.x && clearMaxX - clearMinX >= 40) {
          labelX = r2(endPt.x - 40);
          labelRoomMm = 36;
        }
        arrowAt = pt(r2(clearMaxX > clearMinX + 14 ? (clearMinX + clearMaxX) / 2 : (segMinX + segMaxX) / 2), startPt.y);
      } else {
        const dir: 1 | -1 = endPt.x >= startPt.x ? 1 : -1;
        // If this edge jumps past an intermediate air_zone column (e.g. RTU-1 to diffusers past GV-1),
        // turn vertically in the open corridor to the right of air_zone so no line passes through it.
        const skipsAirZone =
          dir > 0 && airZoneBounds !== undefined && startPt.x < airZoneBounds.minX && endPt.x > airZoneBounds.maxX;
        // Leave space for the discharge label before the first takeoff.
        const source = edge.fromPortId ? fromComp.ports.get(edge.fromPortId) : undefined;
        const lead = dir > 0 && source?.side === "right" ? Math.max(16, Math.min(18, source.label.length) * EDGE_LABEL_CHAR_MM + 4) : 16;
        const prefX = skipsAirZone
          ? r2(airZoneBounds.maxX + 12 + (supplyLane % 6) * 4.5)
          : r2(startPt.x + dir * (lead + (supplyLane % 6) * 4.5));
        const midX = findClearVerticalX(prefX, startPt.y, endPt.y, obstacles, ignore, dir, 4);
        supplyLane += 1;
        polyPoints = [startPt, pt(midX, startPt.y), pt(midX, endPt.y), endPt];
        // Label each branch on its own unique destination horizontal leg entering the terminal.
        const segMinX = Math.min(midX, endPt.x);
        // Align supply labels at the terminal end, beyond the parallel drops.
        labelX = r2(dir > 0 ? Math.max(segMinX + 4, endPt.x - 40) : segMinX + 4);
        labelLineY = endPt.y;
        labelRoomMm = Math.max(24, Math.max(endPt.x, midX) - labelX - 4);
        arrowAt = pt(r2((midX + endPt.x) / 2), endPt.y);
        arrowDir = endPt.x >= midX ? 1 : -1;
      }
    }

    items.push({
      shape: "polyline",
      points: polyPoints,
      weight,
      nodeId: pieceId,
      ...(dashed ? { dashed: true } : {}),
    });

    if (arrowAt) items.push(flowChevron(arrowAt, arrowDir, pieceId));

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
        name: edgeText ? `HVAC ${edgeText}` : "HVAC run",
      };
    }
  }

  if (rails.size > 0) {
    const inner = new Map<string, "up" | "down">();
    for (const col of airCols.slice(1)) for (const n of byBand[col]) inner.set(n.id, "up");
    for (const col of hydroCols.slice(1)) for (const n of byBand[col]) inner.set(n.id, "down");
    const drawn = drawControlTags(elements, {
      rails,
      composed: composedById,
      bandIds: new Set(byBand.controls.map((n) => n.id)),
      inner,
      laneBaseY,
      lowestY: lowestY - 14 * (returnLane + 1),
      leftX: leftmostVisualX - 8 - Math.max(riserLane * 5.5, awayLane * 4.5),
      movedBy: (id) => hints.pins?.[id],
    });
    items.push(...drawn.items);
    Object.assign(pieces, drawn.pieces);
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

export const HVAC_SYSTEM_SCHEMATIC_GRAPH_ROW: DiagramGraphDef = {
  kind: HVAC_SYSTEM_SCHEMATIC_KIND,
  ui: {
    schematicHints: true,
    scopePresets: [
      { id: "all", label: "Coupled air + hydronic plant", scope: undefined },
      { id: "air", label: "Air-side only", scope: "air" },
      { id: "hydronic", label: "Hydronic plant only", scope: "hydronic" },
    ],
    emptyMessage: "nothing to draw yet. Place HVAC equipment and route ducts or hydronic piping from the Mechanical tab.",
  },
  build: (elements, hints, context) => hvacSystemSchematicGraph(elements, hints, context),
};

export const HVAC_SYSTEM_SCHEMATIC_LAYOUT_ROW: DiagramLayoutRow = {
  kind: HVAC_SYSTEM_SCHEMATIC_KIND,
  label: LABEL,
  serviceSections: false,
  check: () => null,
  layout: () => NO_STORED_SPEC,
  layoutGraph: (input: DiagramGraphLayoutInput) => layoutHvacSystemSchematic(input),
};
