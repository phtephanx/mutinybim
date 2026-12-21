import type { SystemKind } from "../parts";
import type { BimElement, PartInstance } from "../types";
import { defineExtensionPoint } from "../packs/contract";
import { firstPartyStoredOwner } from "../packs/first-party/manifests";
import { activePackSet } from "../packs/scope";
import { packNotLoadedMessage, packScopeEpoch, packSetReadsRecorded, type PackSet } from "../packs/set";
import type { FittingFamily } from "../routing/fittings/library";
import { fittingValueIssue } from "./fitting-parameter";
import type { FittingChoice, FittingSlot, FittingType, RunDomain, RunSize } from "../routing/types";

/**
 * Fitting families (contract 1.10.0, `kernel.fitting_family` v1; round 11's
 * P11 shape, built in round 12).
 *
 * A fitting family is how a run's elbows, tees, transitions and caps are
 * made (a radius elbow, a long-sweep bend, a threaded tee). The kernel
 * routes, picks a slot and asks for the family; which families exist, what
 * they're made of and which one fills each slot by default is the add-on's.
 * Family ids are stored on fittings, so they are frozen byte for byte and
 * kept bare for first-party rows.
 */

/** A default for one slot under one scope (a run domain, a system kind, a material): what a new fitting there is made as. */
export interface FittingSlotDefault {
  /** What it applies to, in the add-on's own words (a run domain, a system kind id). */
  readonly scope: string;
  readonly slot: FittingSlot;
  readonly choice: FittingChoice;
}

/** The fitting a family is checked against: what it is, where, in which sizes. */
export interface FittingFitContext {
  readonly fittingType: FittingType;
  readonly domain: RunDomain;
  readonly sizes: readonly RunSize[];
  readonly angleDeg?: number;
  /** Branch takeoffs: the run it is cut into. */
  readonly main?: RunSize;
  readonly systemKind?: SystemKind;
  /** Resolved parameter values to check against the family's own fit rules (when known). */
  readonly params?: Readonly<Record<string, number | string | boolean>>;
}

export interface FittingFamilyRow {
  readonly family: FittingFamily;
  /** Slots this family fills by default. */
  readonly defaults?: readonly FittingSlotDefault[];
  /**
   * The add-on's own fit rules (material, size range, what it carries, branch
   * angle), after the kernel's type and domain checks: why this family can't
   * be this fitting, in words, or null. Absent: the kernel's checks only.
   */
  readonly mismatch?: (family: FittingFamily, fitting: FittingFitContext) => string | null;
  /**
   * Additive, no version bump (#1176): which of this single-branch family's
   * doubles (`pipe.doubleOf`) a second branch arriving opposite it makes, given
   * the parts at the far end of each branch (null where a branch doesn't end on
   * one): an add-on's own choice, such as a long-turn pattern where its code
   * keeps two of a kind off the short one. Null or absent: the first double in
   * library order. A double the route names in `fittings` wins over it.
   */
  readonly doubleFor?: (single: FittingFamily, ends: readonly (PartInstance | null)[], elements: Readonly<Record<string, BimElement>>) => string | null;
  /** What a placed fitting of this family is called, given its sizes (a reducing tee). Absent: the family's name. */
  readonly label?: (family: FittingFamily, sizes: readonly RunSize[], main: RunSize | undefined) => string;
  /** Contract 1.12.0 (additive): words printed after a hosted branch's name when it leaves its run through `face` ("rise from the top"); null for none. Absent: the name alone. */
  readonly faceWords?: (face: string) => string | null;
  /**
   * Contract 1.14.0 (additive): parameters that follow the fitting's size (a
   * bend whose radius is set per product size), merged under the system's
   * own choice when the fitting is placed. Absent: the family's defaults.
   */
  readonly sizedParams?: (family: FittingFamily, sizes: readonly RunSize[], given: Readonly<Record<string, number | string>> | undefined) => Readonly<Record<string, number | string>>;
  /**
   * Contract 1.14.0 (additive): why a run of `size` can't be drawn on a system
   * whose turns this family makes (a size the product isn't made in), or null.
   * Checked when a route starts, so a straight run is held to it too.
   */
  readonly sizeIssue?: (size: RunSize) => string | null;
  /**
   * Contract 1.14.0 (additive): outside diameter of the run body made
   * at a trade size. Indexed by body shape, independent of fitting defaults.
   * Return null for products outside this family's catalog. Ambiguous or
   * invalid answers leave a nominal representation.
   */
  readonly runEnvelope?: (size: RunSize) => { readonly diameterMm: number; readonly basis: "standard" | "upper_bound" } | null;
  /**
   * Contract 1.14.0 (additive): the most a run made with this family may turn
   * in all, counting every one of its turns, and why, in words that end in
   * what to do instead. Absent: no limit. When `appliesTo` is supplied, the
   * limit applies only to fittings whose run size satisfies the predicate.
   */
  readonly runTurnLimit?: { readonly maxDeg: number; readonly reason: string; readonly appliesTo?: (size: RunSize) => boolean };
  /**
   * Additive, no version bump: the parameter sets this family is also made
   * with, gentlest first (a tighter centreline radius), that a route refused
   * for a short leg may suggest after the family's own defaults. Each set
   * names only parameters of the family, within their limits. Absent: the
   * defaults only.
   */
  readonly shortLegSteps?: readonly Readonly<Record<string, number | string>>[];
  /**
   * Additive, no version bump: why this family is a last resort, in words
   * that end in what to use instead (an unvaned mitred elbow). A short leg's
   * refusal names it only when no other family or step fits, and says so; a
   * route or swap that makes one says so in its result. Absent: an ordinary
   * choice.
   */
  readonly lastResort?: string;
}

export const FITTING_FAMILY_POINT = defineExtensionPoint<FittingFamilyRow>({
  id: "kernel.fitting_family",
  version: 1,
  label: "Fitting families",
  idOf: (row) => row.family.id,
  // Stored family ids are dotted words (`<domain>.<form>.<variant>`); uniqueness is the check.
  namespaced: false,
});

/** Problems with fitting family rows (pack conformance), in words. */
export function fittingFamilyRowProblems(rows: readonly FittingFamilyRow[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const slots = new Set<string>();
  for (const { family, defaults, shortLegSteps, lastResort } of rows) {
    if (!/^[a-z0-9_]+(\.[a-z0-9_]+)+$/.test(family.id)) out.push(`fitting family "${family.id}" must be dotted lower case words`);
    for (const step of shortLegSteps ?? []) out.push(...shortLegStepProblems(family, step));
    if (lastResort !== undefined && lastResort.trim().length === 0) out.push(`fitting family ${family.id}: its last-resort reason is empty`);
    if (seen.has(family.id)) out.push(`fitting family ${family.id} is registered twice`);
    seen.add(family.id);
    if (family.name.trim().length === 0) out.push(`fitting family ${family.id} has no name`);
    if (family.fittingTypes.length === 0) out.push(`fitting family ${family.id} makes no fitting type`);
    for (const d of defaults ?? []) {
      const key = `${d.scope}\u0000${d.slot}`;
      if (slots.has(key)) out.push(`fitting family ${family.id}: slot ${d.slot} under ${d.scope} already has a default`);
      slots.add(key);
      if (d.choice.family !== family.id) out.push(`fitting family ${family.id}: its default for ${d.slot} names another family (${d.choice.family})`);
    }
  }
  return out;
}

/** Problems with one short-leg step: a parameter the family doesn't have, or a value outside its limits or options. */
function shortLegStepProblems(family: FittingFamily, step: Readonly<Record<string, number | string>>): string[] {
  const out: string[] = [];
  if (Object.keys(step).length === 0) out.push(`fitting family ${family.id}: a short-leg step names no parameter`);
  for (const [key, value] of Object.entries(step)) {
    const spec = family.params.find((p) => p.key === key);
    if (!spec) out.push(`fitting family ${family.id}: short-leg step names ${key}, which the family doesn't have`);
    else if (fittingValueIssue(spec, value)) {
      out.push(`fitting family ${family.id}: short-leg step ${key} = ${value} is outside what the family takes`);
    }
  }
  return out;
}

type EnvelopeResolver = NonNullable<FittingFamilyRow["runEnvelope"]>;

interface FamilyTable {
  readonly envelopes: ReadonlyMap<RunSize["shape"], readonly EnvelopeResolver[]>;
  readonly byId: ReadonlyMap<string, FittingFamily>;
  readonly rows: ReadonlyMap<string, FittingFamilyRow>;
  readonly defaults: ReadonlyMap<string, FittingChoice>;
}

const tableOf = (set: PackSet): FamilyTable => {
  const byId = new Map<string, FittingFamily>();
  const rows = new Map<string, FittingFamilyRow>();
  const defaults = new Map<string, FittingChoice>();
  const envelopes = new Map<RunSize["shape"], EnvelopeResolver[]>();
  for (const row of set.items(FITTING_FAMILY_POINT)) {
    byId.set(row.family.id, row.family);
    rows.set(row.family.id, row);
    if (row.runEnvelope) {
      for (const shape of row.family.shapes) {
        const providers = envelopes.get(shape) ?? [];
        if (!providers.includes(row.runEnvelope)) providers.push(row.runEnvelope);
        envelopes.set(shape, providers);
      }
    }
    for (const d of row.defaults ?? []) defaults.set(`${d.scope}\u0000${d.slot}`, d.choice);
  }
  return { byId, rows, defaults, envelopes };
};

const TABLE_KEY = "kernel.fitting_family#table";

/** The last set's table (a family is resolved per fitting on hot paths), good while the pack scope's epoch holds; never kept while reads are recorded, so a recorded pass goes through `memo` and its reads are noted. */
let last: { readonly epoch: number; readonly table: FamilyTable } | null = null;

function familyTable(): FamilyTable {
  if (last !== null && last.epoch === packScopeEpoch.value) return last.table;
  const table = activePackSet().memo(TABLE_KEY, tableOf);
  last = packSetReadsRecorded() ? null : { epoch: packScopeEpoch.value, table };
  return table;
}

/** Resolve a straight body without prescribing which fitting the system must use. */
export function packRunEnvelope(size: RunSize): ReturnType<EnvelopeResolver> {
  const providers = familyTable().envelopes.get(size.shape);
  if (!providers) return null;
  let answer: ReturnType<EnvelopeResolver> = null;
  for (const resolve of providers) {
    const candidate = resolve(size);
    if (candidate == null) continue;
    const { diameterMm, basis } = candidate;
    if (!Number.isFinite(diameterMm) || diameterMm <= 0 || (basis !== "standard" && basis !== "upper_bound")) return null;
    if (answer && (answer.diameterMm !== diameterMm || answer.basis !== basis)) return null;
    answer = candidate;
  }
  return answer;
}

/** A family the set in force registers, or null. */
export function packFittingFamily(id: string): FittingFamily | null {
  return familyTable().byId.get(id) ?? null;
}

/** A hosted branch's name with its family row's words for the face it leaves through ("Conical tap, rise from the top"); the name alone on a side or for a row with none. */
export function branchLabelOnFace(familyId: string | undefined, label: string, face: string | undefined): string {
  if (face === undefined || familyId === undefined) return label;
  const words = packFittingFamilyRow(familyId)?.faceWords?.(face) ?? null;
  return words ? `${label}, ${words}` : label;
}

/** The row a family came in on (its fit rules and label), or null. */
export function packFittingFamilyRow(id: string): FittingFamilyRow | null {
  return familyTable().rows.get(id) ?? null;
}

/**
 * Words for a stored fitting family no add-on here registers: the first-party
 * add-on that makes the fitting's material when it is known (a bare kernel
 * names it with `packNotLoadedMessage`), else no add-on by name. The fitting
 * is kept as stored either way.
 */
export function missingFittingFamilyMessage(id: string, size?: RunSize): string {
  const owner = size?.shape === "pipe" ? firstPartyStoredOwner("pipe_material", size.material) : null;
  if (owner) return `${packNotLoadedMessage(owner)}, so its ${id} fitting isn't checked. It is kept as stored`;
  return `No add-on here makes the ${id} fitting, so it isn't checked. It is kept as stored`;
}

/** Every family the set in force registers, in row order. */
export function packFittingFamilies(): readonly FittingFamily[] {
  return activePackSet().items(FITTING_FAMILY_POINT).map((r) => r.family);
}

/** The default choice for a slot under a scope in the set in force, or null. */
export function packFittingDefault(scope: string, slot: FittingSlot): FittingChoice | null {
  return familyTable().defaults.get(`${scope}\u0000${slot}`) ?? null;
}
