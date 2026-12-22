// SPDX-License-Identifier: Apache-2.0
import { drainSystemKinds, pipeDims, resolveConnectors, runOpenEnds, type ModelState } from "@permitzip/bim-kernel";
import type { PackReadScope } from "@permitzip/bim-kernel/packs";
import { measure, measureIn, type Measure } from "@permitzip/bim-units";
import { z } from "zod";
import { INDIRECT_DISCHARGE_SERVICES } from "../services";

const length = z.object({ kind: z.literal("length"), value: z.number().finite() }).strict();
const positive = length.refine(m => m.value > 0);
const limit = length.refine(m => m.value >= 0);
const id = z.string().trim().min(1);
const inputSchema = z.object({
  segment: id, end: z.enum(["start", "end"]), receptor: id.optional(),
  opening: z.object({ width: positive, depth: positive, rimOffset: length }).strict().optional(),
  outsideDiameter: positive.refine(d => Number.isFinite(measureIn(d, "mm"))).optional(),
  minimumGap: limit.optional(), maximumGap: limit.optional(),
}).strict();

const mm = (value: number) => measure("length", value, "mm");

/** A signed projection margin and an elevation difference, also used by drafted sections. */
export function dischargeProjection(section: {
  offset: Measure; span: Measure; outletRadius: Measure; outletBottom: Measure; rim: Measure;
}) {
  const { offset, span, outletRadius, outletBottom, rim } = section;
  return {
    margin: mm(measureIn(span, "mm") / 2 - Math.abs(measureIn(offset, "mm")) - measureIn(outletRadius, "mm")),
    gap: mm(measureIn(outletBottom, "mm") - measureIn(rim, "mm")),
  };
}

// A condensate drain can terminate indirectly without being an indirect waste system.
// Keep the service check local to this measurement, separate from IPC 802 lint.
const dischargeService = (kind: string) => INDIRECT_DISCHARGE_SERVICES.some(row => row.serviceId === kind);

/** Inspect one explicitly chosen outlet. An open end alone says nothing about where the waste lands. */
export function reviewIndirectWaste(model: ModelState, input: unknown, scope?: PackReadScope) {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return { refused: "Select a segment and end. Use lengths for the opening, outside diameter and limits, positive dimensions and nonnegative limits." };
  const { segment, end, receptor, opening, outsideDiameter, minimumGap, maximumGap } = parsed.data;
  if (minimumGap && maximumGap && minimumGap.value > maximumGap.value) return { refused: "The minimum gap exceeds the maximum." };
  if (!scope?.holdsAll("load_point")) return { refused: "Include load_point in reads.kinds to check whether the outlet is open." };
  const { elements } = model;
  const pipe = elements[segment];
  const system = pipe?.kind === "run_segment" ? elements[pipe.systemId] : undefined;
  if (pipe?.kind !== "run_segment" || pipe.size.shape !== "pipe" || system?.kind !== "mep_system" || !dischargeService(system.systemKind))
    return { refused: "Select an indirect waste or condensate pipe segment and include its system in the read." };
  const level = elements[pipe.levelId];
  if (level?.kind !== "level") return { refused: "Read the pipe level to locate the outlet." };
  const outlet = runOpenEnds(elements, pipe, { includeIntentional: true }).find(p => p.port === end);
  if (!outlet) return { refused: "Select an open end. For indirect waste, check solid connections with indirect-waste-no-air-gap." };
  const selection = { segment, end, receptor: receptor ?? null };
  const part = receptor ? elements[receptor] : undefined;
  if (!part || part.kind !== "part" || part.planned !== undefined || part.mount)
    return { ...selection, status: "unverified", reason: "Select a placed, upright receptor in the script's read." };
  const type = elements[part.typeId], floor = elements[part.levelId];
  if (type?.kind !== "part_type" || floor?.kind !== "level")
    return { ...selection, status: "unverified", reason: "Read the receptor type and level." };
  const drains = drainSystemKinds();
  const ports = resolveConnectors(type.definition, part.values);
  if (!ports.some(p => p.domain === "pipe" && !dischargeService(p.systemKind) && drains.has(p.systemKind) && p.flowDirection !== "in"))
    return { ...selection, status: "unverified", reason: "Verify the receptor's drain outlet." };
  if (!opening) return { ...selection, status: "unverified", reason: "Supply the clear opening and rim offset from the receptor datum." };

  // Project the bare circular end face onto the receptor axes. The extent
  // along unit vector e is radius * sqrt(1 - (axis dot e)^2).
  const a = part.rotationDeg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  const x = pipe[end].x - part.position.x, y = pipe[end].y - part.position.y;
  const dx = x * c + y * s, dy = y * c - x * s;
  const other = end === "end" ? pipe.start : pipe.end;
  const u = pipe[end].x - other.x, v = pipe[end].y - other.y, w = pipe[end].z - other.z;
  const len = Math.hypot(u, v, w);
  if (!len) return { refused: "The selected pipe has no length." };
  // An unlisted product falls back to nominal diameter for drawing, which
  // cannot establish clearance at the edge of the opening.
  const dims = pipeDims(pipe.size);
  const rim = floor.elevationMm + part.offsetMm + measureIn(opening.rimOffset, "mm");
  if (dims.listed && outsideDiameter)
    return { refused: "This pipe has a listed outside diameter. Omit outsideDiameter to use the catalog size." };
  if (!dims.listed && !outsideDiameter) {
    // Only a plumb, downward outlet has its whole end face at the known outlet elevation.
    const vertical = u === 0 && v === 0 && w < 0;
    return { ...selection, status: "unverified", reason: "Select a listed size or supply the bare outside diameter as a length in outsideDiameter.",
      ...(vertical ? { gap: mm(outlet.at.z - rim) } : {}) };
  }
  // The measured bare end is evidence for this projection only. Never change
  // the product, nominal drawing fallback or any other model measurement.
  const diameter = outsideDiameter ?? mm(dims.odMm);
  const radius = measureIn(diameter, "mm") / 2;
  const extent = (component: number) => radius * Math.sqrt(Math.max(0, 1 - (component / len) ** 2));
  const bottom = outlet.at.z - extent(w);
  const section = { outletBottom: mm(bottom), rim: mm(rim) };
  const across = dischargeProjection({ ...section, offset: mm(dx), span: opening.width, outletRadius: mm(extent(u * c + v * s)) });
  const along = dischargeProjection({ ...section, offset: mm(dy), span: opening.depth, outletRadius: mm(extent(v * c - u * s)) });
  const margin = Math.min(measureIn(across.margin, "mm"), measureIn(along.margin, "mm"));
  const gap = measureIn(across.gap, "mm");
  const reasons: string[] = [];
  const epsilon = 1e-6; // millimetres, for rotations and unit conversion
  if (margin < -epsilon) reasons.push("outside_opening");
  if (gap <= epsilon) reasons.push("at_or_below_rim");
  if (minimumGap && gap < measureIn(minimumGap, "mm") - epsilon) reasons.push("below_minimum");
  if (maximumGap && gap > measureIn(maximumGap, "mm") + epsilon) reasons.push("above_maximum");
  if (w >= 0 || Math.hypot(u, v) > epsilon) reasons.push("verify_direction");
  return { ...selection, status: reasons.length ? "review" : "measured", reasons,
    outsideDiameter: diameter, diameterSource: outsideDiameter ? "supplied" : "catalog",
    offsetX: mm(dx), offsetY: mm(dy), edgeMargin: mm(margin), gap: mm(gap) };
}
