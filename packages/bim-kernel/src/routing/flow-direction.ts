import { serviceById } from "../services/registry";
import type { BimElement } from "../types";
import { flowForestOf } from "./flow-trees";
import { dot3, p3, segmentAxis } from "./geometry";
import { isGravity } from "./pipe/design";
import type { PortRef, RunPoint, RunSegment } from "./types";

type Elements = Readonly<Record<string, BimElement>>;

const neg3 = (a: RunPoint): RunPoint => p3(-a.x, -a.y, -a.z);

/** True when a system's flow converges toward the flow-tree root (gravity outfall, return, exhaust, vacuum). */
function flowsTowardRoot(elements: Elements, seg: RunSegment): boolean {
  const sys = elements[seg.systemId];
  if (sys?.kind !== "mep_system") return false;
  if (isGravity(sys.systemKind)) return true;
  const row = serviceById(sys.systemKind);
  if (row?.regime === "gravity") return true;
  const k = sys.systemKind;
  return (
    k.includes("return") ||
    k.includes("exhaust") ||
    k === "vacuum" ||
    k.includes("waste") ||
    k === "storm" ||
    k === "condensate"
  );
}

/** True when `link` points at graph node `nodeId` (either a run element id or `partId#port`). */
function linkMatchesNode(link: PortRef | undefined, nodeId: string): boolean {
  if (!link) return false;
  if (link.elementId === nodeId) return true;
  return `${link.elementId}#${link.port}` === nodeId;
}

/**
 * Find the neighbouring segment directly linked at `seg.links[end]`, stepping across
 * at most one 2-port inline fitting (elbow, transition, or offset). O(1).
 */
function adjacentSegment(
  elements: Elements,
  seg: RunSegment,
  end: "start" | "end",
): { readonly seg: RunSegment; readonly nearPort: "start" | "end" } | null {
  const link = seg.links[end];
  if (!link) return null;
  const first = elements[link.elementId];
  if (!first) return null;
  if (first.kind === "run_segment") {
    if (link.port !== "start" && link.port !== "end") return null;
    return { seg: first, nearPort: link.port };
  }
  if (first.kind === "run_fitting" && !first.host && first.ports.length === 2) {
    const otherPort = first.ports.find((p) => p.id !== link.port);
    const far = otherPort?.link;
    if (!far) return null;
    const next = elements[far.elementId];
    if (next?.kind === "run_segment" && (far.port === "start" || far.port === "end")) {
      return { seg: next, nearPort: far.port };
    }
  }
  return null;
}

/**
 * Single-source-of-truth O(1) downstream unit flow vector for a routed segment:
 * 1. Physical slope (`|end.z - start.z| > 0.5 mm` -> downhill vector).
 * 2. Cached `flowForestOf(elements)` tree parent/child edge toward or away from root.
 * 3. Immediate connected neighbour segment slope when this segment is flat.
 * 4. Fallback `segmentAxis(seg)` (`start -> end`).
 */
export function resolveSegmentFlowDirection(elements: Elements, seg: RunSegment): RunPoint {
  const axis = segmentAxis(seg);

  // A balanced pressure run can flow uphill or from the far end of the walk.
  const tree = flowForestOf(elements)?.treeOf.get(seg.id);
  const peak = tree?.peaks?.get(seg.id);
  if (peak) return peak > 0 ? axis : neg3(axis);

  // 1. Physical slope: downhill direction wins directly.
  const dz = seg.end.z - seg.start.z;
  if (dz < -0.5) return axis;
  if (dz > 0.5) return neg3(axis);

  // 2. Cached flow-tree direction from `flowForestOf(elements)`.
  if (tree) {
    const towardRoot = flowsTowardRoot(elements, seg);
    const parentId = tree.parent.get(seg.id);
    if (parentId !== null && parentId !== undefined) {
      let dirToRoot: RunPoint | null = null;
      if (linkMatchesNode(seg.links.end, parentId)) dirToRoot = axis;
      else if (linkMatchesNode(seg.links.start, parentId)) dirToRoot = neg3(axis);
      else if (seg.branches.includes(parentId as typeof seg.id)) {
        const b = elements[parentId];
        if (b?.kind === "run_fitting" && b.host) {
          const half = Math.hypot(seg.end.x - seg.start.x, seg.end.y - seg.start.y, seg.end.z - seg.start.z) / 2;
          dirToRoot = b.host.s >= half ? axis : neg3(axis);
        }
      }
      if (dirToRoot) return towardRoot ? dirToRoot : neg3(dirToRoot);
    } else if (parentId === null) {
      // This segment is the tree root: infer orientation from which end holds children.
      const children = tree.children.get(seg.id) ?? [];
      let childAtStart = false;
      let childAtEnd = false;
      for (const childId of children) {
        if (linkMatchesNode(seg.links.start, childId)) childAtStart = true;
        if (linkMatchesNode(seg.links.end, childId)) childAtEnd = true;
      }
      if (childAtStart !== childAtEnd) {
        const dirToRoot = childAtStart ? axis : neg3(axis);
        return towardRoot ? dirToRoot : neg3(dirToRoot);
      }
    }
  }

  // 3. Immediate neighbour segment slope (1-hop O(1) across start/end links).
  for (const end of ["end", "start"] as const) {
    const nbr = adjacentSegment(elements, seg, end);
    if (!nbr) continue;
    const nearZ = nbr.nearPort === "start" ? nbr.seg.start.z : nbr.seg.end.z;
    const farZ = nbr.nearPort === "start" ? nbr.seg.end.z : nbr.seg.start.z;
    if (nearZ - farZ > 0.5) {
      // Neighbour slopes downward away from this end -> flow moves toward `end`.
      return end === "end" ? axis : neg3(axis);
    }
    if (farZ - nearZ > 0.5) {
      // Neighbour slopes downward into this end -> flow moves away from `end`.
      return end === "start" ? axis : neg3(axis);
    }
  }

  // 4. Fallback: authored segment axis (`start -> end`).
  return axis;
}

/**
 * Signed flow orientation along `segmentAxis(seg)`: `+1` when flow runs `start -> end`,
 * `-1` when flow runs `end -> start`.
 */
export function resolveSegmentFlowSign(elements: Elements, seg: RunSegment): 1 | -1 {
  const axis = segmentAxis(seg);
  const flow = resolveSegmentFlowDirection(elements, seg);
  return dot3(flow, axis) >= 0 ? 1 : -1;
}
