import { FOOTING_BUTTS_KEY, buttsText, footingButt, readFootingButts } from "@permitzip/bim-pack-structural";
import { fineLengthText, unitSystemOf, type BimElement, type Command } from "@permitzip/bim-kernel";
import { onWorkingIfAny } from "./working";
import { measureIn, type Measure } from "@permitzip/bim-units";
import { ScriptRunError, type ScriptContext } from "./context";

/**
 * building.buttFooting / building.unbuttFooting: an explicit, reversible association between a strip footing and the pad
 * footings it runs into. Nothing here merges anything: the strip and each pad keep their own id, type, mark, tags and
 * schedule row. The association changes only how the STRIP's concrete is computed, live: the part of the strip that
 * lies under a pad is counted once, in the pad, and a strip deeper than the pad keeps the part below the pad's bottom.
 * Edit a pad (move, resize, turn, thickness) and the strip's end follows with no other edit. It states nothing about
 * structural continuity or load transfer; `building.joinFootings` is the operation that merges footings into one.
 *
 * Refusals: a strip or pad that isn't a footing, is a pile cap, or is missing; a strip that butts to itself; a pad that
 * is itself a strip with butts, or a strip that is some other footing's pad (no chains, so no cycles); a stepped strip
 * or pad, or an outline that isn't convex; tops more than `tolerance` apart; a pad the strip doesn't overlap.
 * Later edits that break an association (a pad deleted or lifted, a stepped bottom added) don't delete it: the pad is
 * left out of the strip's geometry, the strip is drawn and counted without it, and the lint rule
 * `struct.footing_butt_inactive` says why.
 */
export interface ButtFootingSpec {
  /** The strip footing. */
  readonly strip: string;
  /** The pad footings it runs into; added to any it already butts to. */
  readonly to: readonly string[];
  /** How far apart the tops may be, at most 50 mm. Default 1 mm. */
  readonly tolerance?: Measure;
}
export interface ButtFootingResult {
  readonly strip: string;
  /** Every footing the strip now butts to. */
  readonly pads: readonly string[];
  readonly areaMm2: number;
  /** The strip's own concrete after the pads are taken out of it, mm³. */
  readonly volumeMm3: number;
}
export interface UnbuttFootingSpec {
  readonly strip: string;
  /** The pads to release; all of them when omitted. */
  readonly from?: readonly string[];
}
export interface UnbuttFootingResult {
  readonly strip: string;
  readonly released: readonly string[];
  readonly pads: readonly string[];
}

const MAX_TOLERANCE_MM = 50;
const label = (el: BimElement) => (("values" in el && typeof (el.values as Record<string, unknown> | undefined)?.mark === "string" && (el.values as Record<string, string>).mark) || el.id) as string;

type Footing = Extract<BimElement, { kind: "component" }>;

function footingOf(ctx: ScriptContext, id: string, fail: (m: string) => never): Footing {
  const el = ctx.model.find(id);
  if (!el) return fail(`${id} isn't in the model.`);
  if (el.kind !== "component" || !(el.category === "footing" || el.classId === "struct.footing_pad" || el.classId === "struct.footing")) return fail(`${id} is not a footing.`);
  if (el.classId === "struct.pile_cap") return fail(`${label(el)} is a pile cap. Pile caps stand on piles and aren't butted.`);
  return el;
}

/** The elements the geometry reads: the footings, their types and their levels. */
function readableFor(ctx: ScriptContext, footings: readonly Footing[]): Record<string, BimElement> {
  const out: Record<string, BimElement> = {};
  for (const f of footings) {
    out[f.id] = f;
    if (f.typeId) {
      const t = ctx.model.find(f.typeId);
      if (t) out[f.typeId] = t;
    }
    if (f.placement?.kind === "point") {
      const level = ctx.model.find(f.placement.levelId);
      if (level) out[level.id] = level;
    }
  }
  return out;
}

export function buttFooting(ctx: ScriptContext, spec: ButtFootingSpec): ButtFootingResult {
  const fail = (m: string): never => {
    throw new ScriptRunError(`building.buttFooting: ${m}`);
  };
  const units = onWorkingIfAny(ctx, unitSystemOf);
  const length = (mm: number) => fineLengthText(mm, units);
  const tolMm = spec.tolerance === undefined ? 1 : spec.tolerance.kind === "length" ? measureIn(spec.tolerance, "mm") : Number.NaN;
  if (!(tolMm >= 0) || !Number.isFinite(tolMm) || tolMm > MAX_TOLERANCE_MM) fail(`the top tolerance must be between 0 and ${length(MAX_TOLERANCE_MM)}.`);
  const strip = footingOf(ctx, spec.strip, fail);
  const targets = [...new Set(spec.to)];
  if (targets.length === 0) fail("name the pad footing or footings the strip butts to.");
  if (targets.includes(strip.id)) fail(`${label(strip)} can't butt to itself.`);
  const pads = targets.map((id) => footingOf(ctx, id, fail));
  const prior = readFootingButts(strip.values);
  if (prior.kind === "invalid") fail(`${label(strip)}'s stored list can't be used (${prior.reason}). Release it with unbuttFooting first.`);
  for (const pad of pads) {
    const theirs = readFootingButts(pad.values);
    if (theirs.kind !== "none") fail(`${label(pad)} butts to other footings itself, so it can't be the footing ${label(strip)} butts to. Association is one level: a strip to pads.`);
  }
  for (const other of ctx.model.ofKind("component")) {
    if (other.id === strip.id) continue;
    const r = readFootingButts(other.values);
    if (r.kind === "ok" && r.butts.pads.includes(strip.id)) fail(`${label(strip)} is already the footing ${label(other)} butts to, so it can't butt to others. Association is one level: a strip to pads.`);
  }
  const all = [...new Set([...(prior.kind === "ok" ? prior.butts.pads : []), ...targets])];
  const members = [strip, ...all.map((id) => footingOf(ctx, id, fail))];
  const elements = readableFor(ctx, members);
  const trial = footingButt(elements as never, strip, { pads: all, tolMm });
  if (!trial) return fail(`${label(strip)} has no usable outline or thickness, so there is nothing to butt.`);
  for (const bad of trial.inactive) if (targets.includes(bad.id)) fail(`${label(ctx.model.get(bad.id) as BimElement)} can't be butted to ${label(strip)}: ${bad.reason}.`);
  for (const id of targets) if (!trial.active.includes(id)) fail(`${label(ctx.model.get(id) as BimElement)} doesn't overlap ${label(strip)}, so there is nothing to butt. Move the footings to meet first.`);
  ctx.edit({ type: "set_element_values", elementIds: [strip.id], values: { [FOOTING_BUTTS_KEY]: buttsText({ pads: all, tolMm }) } } as Command);
  return { strip: strip.id, pads: all, areaMm2: trial.areaMm2, volumeMm3: trial.volumeMm3 };
}

export function unbuttFooting(ctx: ScriptContext, spec: UnbuttFootingSpec): UnbuttFootingResult {
  const fail = (m: string): never => {
    throw new ScriptRunError(`building.unbuttFooting: ${m}`);
  };
  const strip = footingOf(ctx, spec.strip, fail);
  const prior = readFootingButts(strip.values);
  if (prior.kind === "none") return fail(`${label(strip)} doesn't butt to anything.`);
  if (prior.kind === "invalid") {
    ctx.edit({ type: "set_element_values", elementIds: [strip.id], values: { [FOOTING_BUTTS_KEY]: null } } as Command);
    return { strip: strip.id, released: [], pads: [] };
  }
  const from = spec.from === undefined ? [...prior.butts.pads] : [...new Set(spec.from)];
  for (const id of from) if (!prior.butts.pads.includes(id)) fail(`${label(strip)} doesn't butt to ${id}.`);
  const keep = prior.butts.pads.filter((id) => !from.includes(id));
  ctx.edit({ type: "set_element_values", elementIds: [strip.id], values: { [FOOTING_BUTTS_KEY]: keep.length > 0 ? buttsText({ pads: keep, tolMm: prior.butts.tolMm }) : null } } as Command);
  return { strip: strip.id, released: from, pads: keep };
}
