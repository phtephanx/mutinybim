// SPDX-License-Identifier: Apache-2.0
import { canonicalize, payloadDigest } from "@permitzip/bim-kernel";
import { z } from "zod";
import { earlyTrace, octaveDecay, readMonoWave } from "./response-import";
import { samePositions } from "./listening-map";
import type { roomResponse } from "./room-response";

const id = z.string().min(1).max(512);
const digest = z.string().regex(/^sha256:[0-9a-f]{64}$/);
const point = z.strictObject({ x: z.number(), y: z.number(), z: z.number() });
const simulation = z.strictObject({
  status: z.literal("Simulation"), setup: digest, speedMps: z.literal(343), directMs: z.number().positive(),
  positions: z.strictObject({ speakerId: id, listenerId: id, speakerMm: point, listenerMm: point }),
  bandsHz: z.tuple([z.literal(125), z.literal(250), z.literal(500), z.literal(1000), z.literal(2000), z.literal(4000)]).readonly(),
  arrivals: z.array(z.strictObject({
    panelId: id, mark: z.string().max(512), basis: id, delayMs: z.number().nonnegative(),
    gains: z.array(z.number().min(0).max(1).nullable()).length(6).nullable(),
  })).max(64),
});
const sample = z.number().int().nonnegative().max(5760000);
const seconds = z.number().positive().nullable();
const reading = z.strictObject({
  // Unversioned PR 03 summaries are accepted as unverified, without inventing conditions.
  version: z.literal(1).optional(), simulation, revision: z.number().int().nonnegative(),
  source: z.enum(["Dodecahedron", "Other", "Synthetic"]), air: z.enum(["Air on", "Air off", "Unknown"]),
  notes: z.string().max(240), status: z.literal("Unverified operator association"), fileDigest: digest,
  controls: z.string().trim().min(1).max(120).optional(),
  trace: z.strictObject({
    rateHz: z.number().int().min(8000).max(192000), directSample: sample, binMs: z.literal(0.25),
    peaks: z.array(z.number().nonnegative().nullable()).length(200),
  }).optional(),
  mark: z.strictObject({ panelId: id, returnSample: sample, sampleCount: sample }).optional(),
  decay: z.array(z.strictObject({
    bandHz: z.literal([63, 125, 250, 500, 1000, 2000, 4000, 8000]), edtSeconds: seconds, t20Seconds: seconds, t30Seconds: seconds,
  })).min(1).max(8).optional(),
});
export type FieldReading = z.infer<typeof reading>;

export function readFieldSummary(json: string): FieldReading {
  if (json.length > 65536 || new TextEncoder().encode(json).byteLength > 65536) throw new Error("Choose a room summary up to 64 KiB.");
  const invalid = () => { throw new Error("Invalid room summary. Keep the original export and check the sample marks."); };
  let raw: unknown;
  try { raw = JSON.parse(json); } catch { return invalid(); }
  const r = reading.safeParse(raw).data;
  if (!r || !!r.trace === !!r.decay || (!r.version && (r.controls || r.mark))) return invalid();
  if (r.decay && (r.mark || new Set(r.decay.map((d) => d.bandHz)).size !== r.decay.length ||
      r.decay.some((d) => !d.edtSeconds && !d.t20Seconds && !d.t30Seconds))) return invalid();
  if (r.trace) {
    const { peaks, directSample, rateHz } = r.trace;
    const end = peaks.indexOf(null);
    if (!peaks.some((v) => v) || directSample >= rateHz * 30 ||
        (end !== -1 && peaks.slice(end).some((v) => v !== null))) return invalid();
    if (r.mark) {
      const { returnSample, sampleCount, panelId } = r.mark;
      const offset = returnSample - directSample;
      // At 8 kHz or above every quarter-ms bin through the last recorded sample is populated.
      const bins = Math.min(peaks.length, Math.floor((sampleCount - directSample - 1) * 4000 / rateHz) + 1);
      if (bins !== (end < 0 ? peaks.length : end) || offset <= 0 || offset * 20 >= rateHz || sampleCount > rateHz * 30 || returnSample >= sampleCount ||
          !peaks[Math.floor(offset * 4000 / rateHz)] || r.simulation.arrivals.filter((a) => a.panelId === panelId).length !== 1) return invalid();
    }
  }
  return r;
}

/** Verify source bytes AND rederive the display. Neither authenticates an operator's description. */
export function checkReadingFile(r: FieldReading, buffer: ArrayBuffer) {
  if (payloadDigest(new Uint8Array(buffer)) !== r.fileDigest) throw new Error("File differs from the original reading.");
  if (r.trace) {
    const wave = readMonoWave(buffer);
    const derived = earlyTrace(wave.samples, wave.rateHz, r.trace.directSample);
    if (canonicalize(derived) !== canonicalize(r.trace) ||
        (r.mark && (r.mark.sampleCount !== wave.samples.length || !wave.samples[r.mark.returnSample]))) {
      throw new Error("The waveform and saved trace or return mark disagree.");
    }
    return { ...wave, samples: wave.samples.subarray(r.trace.directSample) };
  }
  if (canonicalize(octaveDecay(new TextDecoder().decode(buffer))) !== canonicalize(r.decay)) {
    throw new Error("The original decay table and summary disagree.");
  }
  return undefined;
}

const unknown = (reason: string) => ({ status: "Not proven" as const, reason });

/** Geometry-only timing residual. A timing match is not an identification of the reflector. */
export function reviewReading(live: ReturnType<typeof roomResponse>, r: FieldReading) {
  if (live.status === "Not proven") return live;
  if (live.setup !== r.simulation.setup) return unknown("Setup changed. Restore the original positions and panels.");
  if (canonicalize(live) !== canonicalize(r.simulation)) return unknown("The saved prediction differs from the current calculation.");
  const context = { source: r.source, air: r.air, revision: r.revision };
  const { trace, mark } = r;
  if (!trace || !mark) return { status: "Same setup" as const, ...context };
  const hit = live.arrivals.find((a) => a.panelId === mark.panelId);
  if (!hit || hit.delayMs >= 50) return unknown("Select a modeled return inside the first 50 ms.");
  const sampleMs = 1000 / trace.rateHz;
  const markedMs = (mark.returnSample - trace.directSample) * sampleMs;
  const shared = live.arrivals.filter((a) => Math.abs(a.delayMs - hit.delayMs) < sampleMs).length > 1;
  return { status: "Timing only" as const, ...context, panelId: hit.panelId,
    markedMs, predictedMs: hit.delayMs, differenceMs: markedMs - hit.delayMs, sampleMs, shared };
}

/** Explicit A/B, so layouts may differ. Position order and acquisition conditions may not. */
export function compareDecay(a: FieldReading, b: FieldReading) {
  const first = a.decay, second = b.decay;
  if (!first || !second) return unknown("Choose two octave decay tables.");
  if (!samePositions(a.simulation, b.simulation)) return unknown("Source or listener changed.");
  if (a.fileDigest === b.fileDigest) return unknown("The same file cannot establish two separate runs.");
  if (a.source !== b.source || a.air === "Unknown" || a.air !== b.air || !a.controls || a.controls !== b.controls) {
    return unknown("Match source, ventilation and the acquisition controls for both runs.");
  }
  const delta = (x: number | null | undefined, y: number | null | undefined) => x == null || y == null ? null : y - x;
  const bands = [...new Set([...first, ...second].map((v) => v.bandHz))].sort((x, y) => x - y);
  const changes = bands.map((bandHz) => {
    const x = first.find((v) => v.bandHz === bandHz), y = second.find((v) => v.bandHz === bandHz);
    return { bandHz, edtSeconds: delta(x?.edtSeconds, y?.edtSeconds),
      t20Seconds: delta(x?.t20Seconds, y?.t20Seconds), t30Seconds: delta(x?.t30Seconds, y?.t30Seconds) };
  });
  if (changes.every((x) => x.edtSeconds === null && x.t20Seconds === null && x.t30Seconds === null)) {
    return unknown("No matching metric and frequency.");
  }
  return { status: "Reported B minus A" as const, changes, source: b.source, air: b.air };
}
