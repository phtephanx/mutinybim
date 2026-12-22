// SPDX-License-Identifier: Apache-2.0
import { accumulateBelow, sumMonoid } from "../connections/aggregate";
import { runEndOf } from "../requirements/anchor";
import type { BimElement } from "../types";
import { segmentLength3 } from "./geometry";
import type { RunSegment } from "./types";

/** Where a neighbouring branch meets a segment. A point load sits on a
 * named end. A branch can meet the segment anywhere, including midway. */
function station(elements: Readonly<Record<string, BimElement>>, segment: RunSegment, next: string, length: number): number | null {
  const neighbour = elements[next];
  if (neighbour?.kind === "run_fitting" && neighbour.host?.segmentId === segment.id) return neighbour.host.s;
  const end = neighbour?.kind === "load_point" ? runEndOf(neighbour) : null;
  for (const [port, at] of [["start", 0], ["end", length]] as const) {
    const link = segment.links[port];
    if (end?.elementId === segment.id && end.port === port) return at;
    if (link && (link.elementId === next || `${link.elementId}#${link.port}` === next)) return at;
  }
  return null;
}

/** Conservation on a tree with known, balanced injections. Cutting an edge
 * separates two subtrees. Either side's net consumption gives the same
 * magnitude across that cut, independent of the root used for traversal.
 * A segment with taps stores its peak magnitude, signed here along its axis. */
export function balancedSegmentPeaks(
  elements: Readonly<Record<string, BimElement>>,
  order: readonly string[],
  parent: ReadonlyMap<string, string | null>,
  net: ReadonlyMap<string, number>,
): ReadonlyMap<string, number> | null {
  const children = new Map<string, string[]>();
  for (const [n, up] of parent) {
    if (up === null) continue;
    const list = children.get(up);
    if (list) list.push(n);
    else children.set(up, [n]);
  }
  const below = accumulateBelow(order, n => children.get(n) ?? [], n => net.get(n), sumMonoid);
  const peaks = new Map<string, number>();
  for (const n of order) {
    const el = elements[n];
    if (el?.kind !== "run_segment") continue;
    const length = segmentLength3(el);
    const at = new Map<number, number>();
    const up = parent.get(n);
    const neighbours = [...(children.get(n) ?? [])];
    if (up) neighbours.push(up);
    for (const next of neighbours) {
      const s = station(elements, el, next, length);
      if (s === null || !Number.isFinite(s) || s < 0 || s > length) return null;
      const entering = next === up ? below.get(n) ?? 0 : -(below.get(next) ?? 0);
      at.set(s, (at.get(s) ?? 0) + entering);
    }
    let flow = 0, peak = 0;
    for (const [s, incoming] of [...at].sort(([a], [b]) => a - b)) {
      flow += incoming;
      if (s < length && Math.abs(flow) > Math.abs(peak)) peak = flow;
    }
    peaks.set(n, peak);
  }
  return peaks;
}
