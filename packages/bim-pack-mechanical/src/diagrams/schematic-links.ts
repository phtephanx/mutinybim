// SPDX-License-Identifier: Apache-2.0
import type { BimElement, DiagramLinkEdge, ElementId, UnitSystem } from "@permitzip/bim-kernel";
import { mechanicalLogicalLinks, type MechanicalLogicalLink } from "../connections/couplings";

interface SchematicLink {
  readonly entry: MechanicalLogicalLink;
  readonly index: number;
  readonly control: boolean;
}

/** Keep the original member index for stable edge ids when links are hidden. */
export function visibleSchematicLinks(elements: Readonly<Record<string, BimElement>>, hidden: ReadonlySet<string>, showControls: boolean, units: UnitSystem): SchematicLink[] {
  const links: SchematicLink[] = [];
  mechanicalLogicalLinks(elements, units).forEach((entry, index) => {
    const control = entry.kind === "control" || entry.kind === "signal";
    if (control && !showControls) return;
    if (hidden.has(entry.link.id) || hidden.has(entry.sourceId) || hidden.has(entry.targetId)) return;
    if (elements[entry.sourceId]?.kind !== "part" || elements[entry.targetId]?.kind !== "part") return;
    links.push({ entry, index, control });
  });
  return links;
}

/** Grow the diagram from routed and logical equipment, then draw each reachable control link once. */
export function appendSchematicLinks(links: readonly SchematicLink[], options: {
  readonly elements: Readonly<Record<string, BimElement>>;
  readonly partIds: Set<ElementId>;
  readonly reads: Set<ElementId>;
  readonly edges: DiagramLinkEdge[];
  readonly routedKeySet: ReadonlySet<string>;
  readonly includesService: (entry: MechanicalLogicalLink) => boolean;
  readonly serviceCode: (service: string) => string;
}): void {
  const { elements, partIds, reads, edges, routedKeySet, includesService, serviceCode } = options;
  const neighbours = new Map<ElementId, ElementId[]>();
  function connect(from: ElementId, to: ElementId): void {
    const list = neighbours.get(from);
    if (list) list.push(to);
    else neighbours.set(from, [to]);
  }
  const included: SchematicLink[] = [];
  for (const link of links) {
    const { entry, control } = link;
    if (control) {
      // Sensors feed a controller, which in turn drives equipment. Walk both directions.
      connect(entry.sourceId, entry.targetId);
      connect(entry.targetId, entry.sourceId);
    } else {
      if (!includesService(entry)) continue;
      partIds.add(entry.sourceId);
      partIds.add(entry.targetId);
    }
    included.push(link);
  }
  // The physical graph already includes the equipment in scope. A shared
  // controller can bring in sensors, but cannot reconnect an excluded plant.
  function isControlDevice(id: ElementId): boolean {
    const part = elements[id];
    const type = part?.kind === "part" ? elements[part.typeId] : undefined;
    if (type?.kind !== "part_type") return false;
    const { sections, connectors } = type.definition;
    if (sections?.length && sections.every((s) => s.role === "controls" || s.role === "sensor")) return true;
    return !connectors.some((c) => c.domain === "duct" || c.domain === "pipe");
  }
  // Each part enters the queue once even when controls form feedback loops.
  if (neighbours.size > 0) {
    const queue = [...partIds];
    for (const id of queue) {
      for (const next of neighbours.get(id) ?? []) {
        if (partIds.has(next) || !isControlDevice(next)) continue;
        partIds.add(next);
        queue.push(next);
      }
    }
  }
  for (const { entry, index, control } of included) {
    if (control && (!partIds.has(entry.sourceId) || !partIds.has(entry.targetId))) continue;
    reads.add(entry.link.id);
    // Drawn the way it runs. The link's own ends say what serves what.
    const { from, to } = entry.flow;
    const dupKey = `${from.id}#${from.port ?? ""}->${to.id}#${to.port ?? ""}:${entry.service}`;
    if (!control && routedKeySet.has(dupKey)) continue;
    const code = control ? "CTL" : serviceCode(entry.service);
    const label = entry.label ? (control ? entry.label : `${code} ${entry.label}`) : code;
    edges.push({
      id: `edge:link:${entry.link.id}:${index}`,
      fromNodeId: from.id,
      ...(from.port !== undefined ? { fromPortId: from.port } : {}),
      toNodeId: to.id,
      ...(to.port !== undefined ? { toPortId: to.port } : {}),
      service: entry.service,
      kind: entry.kind,
      label,
      ...(entry.load ? { load: entry.load } : {}),
      elementIds: [entry.link.id],
      selects: entry.link.id,
      ...(entry.dashed ? { dashed: true } : {}),
    });
  }
}
