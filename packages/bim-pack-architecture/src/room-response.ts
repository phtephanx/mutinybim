// SPDX-License-Identifier: Apache-2.0
import { canonicalBytes, payloadDigest, type ModelState } from "@permitzip/bim-kernel";
import { measureIn } from "@permitzip/bim-units";
import { treatmentTakeoff } from "./acoustic-treatment";
import { reflectionPaths, type ReflectionStudy } from "./reflection-paths";

const speedMps = 343;
const bandsHz = [125, 250, 500, 1000, 2000, 4000] as const;

/** Illustrative image-source pressure relative to direct. The conversion from apparent
 * absorption assumes no transmission, scattering or phase shift. Never infer it from a role. */
export function roomResponse(model: ModelState, study: ReflectionStudy) {
  const paths = reflectionPaths(model, study);
  if (paths.status === "Not proven") return paths;
  if (paths.direct.blockedBy.length) return { status: "Not proven" as const, reason: "Direct path crosses a selected panel." };
  const rows = treatmentTakeoff(model.elements, [...new Set(study.panelIds)].sort()).rows;
  const byPanel = new Map(rows.map((row) => [row.id, row]));
  const directM = measureIn(paths.direct.length, "m");
  const arrivals = paths.reflections.filter((r) => !r.blockedBy.length).map((r) => {
    const row = byPanel.get(r.panelId);
    if (!row) throw new Error("Missing panel.");
    const ratio = directM / measureIn(r.length, "m");
    const gains = row.bands?.map((a) => a === null || a > 1 ? null : ratio * Math.sqrt(1 - a)) ?? null;
    return { panelId: r.panelId, mark: r.mark, basis: r.evidence, delayMs: measureIn(r.extra, "mm") / speedMps, gains };
  }).sort((a, b) => a.delayMs - b.delayMs);
  // Include non-hit panels too. Sorted inputs survive a reopen, a reorder or a genuine undo.
  const positions = { speakerId: study.speakerId, listenerId: study.listenerId, speakerMm: paths.speakerMm, listenerMm: paths.listenerMm };
  const setup = payloadDigest(canonicalBytes({
    modelId: model.modelId, positions, panels: rows.map((row) => {
      const p = model.elements[row.id];
      if (p?.kind !== "part") throw new Error("Missing panel.");
      const level = model.elements[p.levelId];
      return { row, host: p.host, position: p.position, angle: p.rotationDeg, offsetMm: p.offsetMm,
        elevationMm: level?.kind === "level" ? level.elevationMm : null };
    }),
  }));
  return { status: "Simulation" as const, setup, positions, bandsHz, speedMps, directMs: directM * 1000 / speedMps, arrivals };
}

export type ResponsePreview = Extract<ReturnType<typeof roomResponse>, { status: "Simulation" }>;

/** Six octave-centre gains. Cross over at geometric means with complementary windowed
 * sinc filters. Extend the outer bands. Half-scale direct pulse, no invented late tail.
 * Emit only early arrivals. Never fill a missing band or truncate a path silently. */
export function previewImpulse(preview: ResponsePreview, rateHz: number) {
  if (!Number.isInteger(rateHz) || rateHz < 8000 || rateHz > 192000) throw new Error("Unsupported sample rate.");
  const samples = new Float32Array(Math.ceil(0.1 * rateHz));
  samples[0] = 0.5;
  for (const { delayMs, gains } of preview.arrivals) {
    const highest = gains?.[bandsHz.length - 1];
    if (!gains || highest == null || !Number.isFinite(delayMs)) return null;
    const centre = Math.round(delayMs * rateHz / 1000);
    const half = Math.min(Math.round(rateHz / 180), centre - 1);
    if (half < 2 || centre + half >= samples.length) return null;
    const add = (i: number, x: number) => {
      const index = centre + i;
      const previous = samples[index];
      if (previous === undefined) throw new Error("Impulse exceeds the preview window.");
      samples[index] = previous + x * 0.5;
    };
    add(0, highest);
    for (const [b, lowerHz] of bandsHz.entries()) {
      const upperHz = bandsHz[b + 1];
      if (upperHz === undefined) break;
      const lower = gains[b], upper = gains[b + 1];
      if (lower == null || upper == null) return null;
      const k = 2 * Math.PI * Math.sqrt(lowerHz * upperHz) / rateHz;
      const kernel = (i: number) => i === 0 ? k : Math.sin(k * i) / i * (0.5 + 0.5 * Math.cos(Math.PI * i / half));
      let sum = 0;
      for (let i = -half; i <= half; i++) sum += kernel(i);
      const delta = (lower - upper) / sum;
      for (let i = -half; i <= half; i++) add(i, kernel(i) * delta);
    }
  }
  return samples;
}
