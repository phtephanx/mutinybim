// SPDX-License-Identifier: Apache-2.0
import { isReadonlyArray, elbowFrame, fittingBody, samePoint, straightPiece, type ModelState, type RunPoint, type RunSegment } from "@permitzip/bim-kernel";
import type { ScriptContext } from "./context";

export interface PathPiece {
  readonly id: string;
  /** Copied model coordinates. Bend samples follow the fitting mesh, length uses the full arc. */
  readonly pointsMm: readonly RunPoint[];
  readonly lengthMm: number;
  readonly radiusMm?: number;
  readonly turnDeg?: number;
}

export interface PathTrace {
  readonly status: "linked" | "open" | "broken";
  readonly levelId: string | null;
  readonly pieces: readonly PathPiece[];
  readonly lengthMm: number | null;
  readonly issues: readonly string[];
}

function broken(reason: string): PathTrace {
  return { status: "broken", levelId: null, pieces: [], lengthMm: null, issues: [reason] };
}

type Side = "start" | "end";
const opposite = (side: Side): Side => side === "start" ? "end" : "start";

/** An explicit series, in traversal order. Do not infer a path through a network or jump between parallel ways. */
export function tracePath(ctx: ScriptContext, model: ModelState, ids: readonly string[]): PathTrace {
  if (!isReadonlyArray(ids) || !ids.length || ids.length > 128) return broken("Choose 1 to 128 segments in path order.");
  if (new Set(ids).size !== ids.length) return broken("List each segment only once.");
  const segments: RunSegment[] = [];
  for (const id of ids) {
    const s = ctx.model.find(id);
    if (s?.kind !== "run_segment") return broken("Read each segment in this path.");
    if (s.flex || s.branches.length) return broken(`Choose rigid, unbranched runs. Check ${id}.`);
    const first = segments[0];
    if (first && (s.systemId !== first.systemId || s.levelId !== first.levelId)) return broken("Use one system and level per path.");
    segments.push(s);
  }
  const first = segments[0]!;
  const second = segments[1];
  const firstLink = first.links.start?.elementId;
  // Both terminal ports can belong to one part. Only a shared fitting determines traversal.
  const joinsAtStart = second && firstLink && ctx.model.find(firstLink)?.kind === "run_fitting" &&
    (second.links.start?.elementId === firstLink || second.links.end?.elementId === firstLink);
  let entry: Side = joinsAtStart ? "end" : "start";
  const pieces: PathPiece[] = [];
  const issues: string[] = [];
  for (const [i, s] of segments.entries()) {
    const exit = opposite(entry);
    const next = segments[i + 1];
    for (const side of [entry, exit]) {
      const link = s.links[side];
      if ((side === entry && i > 0) || (side === exit && next)) continue;
      if (!link) {
        issues.push(`${s.id} has an open ${side}.`);
        continue;
      }
      const part = ctx.model.find(link.elementId);
      const back = part?.kind === "part" ? part.links?.[link.port] : undefined;
      if (back?.elementId !== s.id || back.port !== side) return broken(`Read both terminal parts and include every leg through the fitting at ${s.id} ${side}.`);
    }
    const to = s.links[exit];
    const fitting = next && to && ctx.model.find(to.elementId);
    if (next && (!to || fitting?.kind !== "run_fitting" || fitting.fittingType !== "elbow" ||
        fitting.systemId !== s.systemId || fitting.levelId !== s.levelId || fitting.ports.length !== 2)) {
      return broken(`Check the elbow and segment order between ${s.id} and ${next.id}.`);
    }
    const line = straightPiece(model.elements, s);
    if (!(line.lengthMm > 0)) return broken(`No straight length remains on ${s.id}.`);
    const last = pieces.at(-1)?.pointsMm.at(-1);
    if (last && !samePoint(last, line[entry], 0.01)) return broken(`Gap at the bend into ${s.id}.`);
    pieces.push({ id: s.id, pointsMm: [line[entry], line[exit]], lengthMm: line.lengthMm });
    if (!next || !to || fitting?.kind !== "run_fitting") continue;

    const incoming = fitting.ports.find(p => p.id === to.port);
    const outgoing = fitting.ports.find(p => p.id !== to.port);
    const port = outgoing?.link?.port;
    if (incoming?.link?.elementId !== s.id || incoming.link.port !== exit || outgoing?.link?.elementId !== next.id ||
        (port !== "start" && port !== "end") || next.links[port]?.elementId !== fitting.id || next.links[port]?.port !== outgoing.id) {
      return broken(`Check both connections on ${fitting.id}.`);
    }
    const body = fittingBody(model.elements, fitting);
    const frame = elbowFrame(fitting, model.elements);
    const tube = body.tubes[0];
    if (!frame || body.family?.geometry !== "radius_elbow" || !body.radiusMm || body.tubes.length !== 1 || !tube || tube.rings.length < 2) {
      return broken(`Select a smooth radius elbow at ${fitting.id}.`);
    }
    const pointsMm = tube.rings.map(r => ({ ...r.center }));
    if (incoming !== fitting.ports[0]) pointsMm.reverse();
    if (!samePoint(line[exit], pointsMm[0]!, 0.01)) return broken(`Gap into ${fitting.id}.`);
    pieces.push({ id: fitting.id, pointsMm, lengthMm: body.radiusMm * frame.turnDeg * Math.PI / 180, radiusMm: body.radiusMm, turnDeg: frame.turnDeg });
    entry = port;
  }
  return { status: issues.length ? "open" : "linked", levelId: first.levelId, pieces,
    lengthMm: pieces.reduce((sum, p) => sum + p.lengthMm, 0), issues };
}
