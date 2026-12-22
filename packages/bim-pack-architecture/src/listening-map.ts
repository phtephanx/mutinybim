// SPDX-License-Identifier: Apache-2.0
import type { ModelState } from "@permitzip/bim-kernel";
import type { ReflectionStudy } from "./reflection-paths";
import { previewImpulse, roomResponse, type ResponsePreview } from "./room-response";

export type ListeningStudy = Pick<ReflectionStudy, "height" | "panelIds"> & { seatIds: readonly string[] };
type Direction = { from: string; to: string; response: ReturnType<typeof roomResponse> };
export type ListeningMap = { status: "Not proven"; reason: string } | { status: "Listening map"; pairs: Direction[] };
export type ListeningChange = "Not proven" | "Seat changed" | "Same" | "Changed";

export function listeningMap(model: ModelState, study: ListeningStudy): ListeningMap {
  const seats = [...new Set(study.seatIds)].sort();
  if (seats.length !== study.seatIds.length || seats.length < 2 || seats.length > 8) {
    return { status: "Not proven", reason: "Choose two to eight distinct positions." };
  }
  // The selected-panel specular model is reciprocal. Evaluate each physical pair once.
  const pairs: Direction[] = [];
  for (const [i, from] of seats.entries()) {
    for (const to of seats.slice(i + 1)) {
      pairs.push({ from, to, response: roomResponse(model, {
        speakerId: from, listenerId: to, panelIds: study.panelIds, height: study.height,
      }) });
    }
  }
  return { status: "Listening map", pairs };
}

export function samePositions(a: ResponsePreview, b: ResponsePreview) {
  const p = a.positions, q = b.positions;
  const same = (x: typeof p.speakerMm, y: typeof p.speakerMm) => x.x === y.x && x.y === y.y && x.z === y.z;
  return p.speakerId === q.speakerId && p.listenerId === q.listenerId && same(p.speakerMm, q.speakerMm) && same(p.listenerMm, q.listenerMm);
}

// Compare the actual preview samples. A new setup digest alone says nothing about a change in sound.
export function compareListeningMaps(a: ListeningMap, b: ListeningMap) {
  if (a.status === "Not proven") return a;
  if (b.status === "Not proven") return b;
  const previous = new Map(a.pairs.map((p) => [JSON.stringify([p.from, p.to]), p.response]));
  const totals = { changed: 0, same: 0, seatChanged: 0, unknown: 0 };
  const pairs = b.pairs.map(({ from, to, response }) => {
    const baseline = previous.get(JSON.stringify([from, to]));
    let change: ListeningChange = "Not proven";
    if (baseline?.status === "Simulation" && response.status === "Simulation") {
      if (!samePositions(baseline, response)) change = "Seat changed";
      else {
        const x = previewImpulse(baseline, 24000), y = previewImpulse(response, 24000);
        if (x && y) change = x.every((v, i) => v === y[i]) ? "Same" : "Changed";
      }
    }
    const key = change === "Same" ? "same" : change === "Changed" ? "changed" : change === "Seat changed" ? "seatChanged" : "unknown";
    totals[key] += 2;
    return { from, to, change };
  });
  return { status: "Compared" as const, directions: totals, pairs };
}
