// SPDX-License-Identifier: Apache-2.0
import { isReadonlyArray, KernelError, collectHeightChange, commandSchema, executeCommand, planCopyToLevels, type Command, type CopyDetached, type CopyOpenEnd, type CopyRejoined, type CopyToLevels, type CopyToLevelsPlan } from "@permitzip/bim-kernel";
import { measureIn, type Measure } from "@permitzip/bim-units";
import { ScriptRunError, type ScriptContext } from "./context";
import { levelOf } from "./levels";
import { assertKnownOptions, knownOptionKeys } from "./option-keys";
import { ScriptReadError, sliceHoldsAll } from "./slice";
import { onWorking, sliceOf } from "./working";

/** An element to rejoin to: its id, or what placed it (`equipment.place` returns `{ id }`). */
export type CopyLinkTarget = string | { readonly id: string };

/** One level to copy to: its id or name, and optionally its token in ids and marks, new ids by source id and outside links to rejoin. */
export interface CopyTargetSpec {
  readonly level: string;
  /** This level's token (`2b`). Absent: `fromToken` with the source level's number swapped for this level's (`1b` on Level 1 → `2b` on Level 2). */
  readonly token?: string;
  /** New ids by source id; wins over the token. */
  readonly idMap?: Readonly<Record<string, string>>;
  /**
   * Outside links to rejoin on this level (#1372): the id of an element the
   * copied set meets outside itself (`1B-AH`'s id) → the element already on
   * this level that takes the link (`2B-AH`). The copy's port joins its
   * same-named connector; one that isn't at the same place, faces another way
   * or doesn't fit (domain, system, size) is refused in words.
   */
  readonly linkTo?: Readonly<Record<string, CopyLinkTarget>>;
  /**
   * Set this floor's copy higher (positive) or lower (negative) than the source by this much (#1377): a number
   * in mm, or a length (`units.mm(-250)`). The copied runs, fittings, taps and parts move together, the way
   * `routes.changeHeight` moves them, after links are rewired; a copied plumb piece joined to something that
   * stays (a riser rejoined to this floor's air handler) stretches. Ceilings and soffits keep their height.
   */
  readonly dzMm?: number | Measure;
}

export interface CopyToLevelsSpec {
  /** Parts, run segments, run fittings and ceilings or soffits, all on one level. A tap goes with its host segment. */
  readonly ids?: readonly string[];
  /** Also copy every part, run segment, run fitting and ceiling the script reads or made whose id starts with one of these (`"sa-1b-"`). Read those kinds. */
  readonly prefixes?: readonly string[];
  /** Target levels: an id or name, or `{ level, token?, idMap?, linkTo?, dzMm? }`. */
  readonly levels: readonly (string | CopyTargetSpec)[];
  /** The source level's token in ids and marks (`1b` in `sa-1b-main`). */
  readonly fromToken?: string;
  /** `"clear"` (default): copies start without a mark. `"renumber"`: the token in each mark is replaced too (`1B-SD-1` → `2B-SD-1`). */
  readonly marks?: "clear" | "renumber";
  /**
   * `"coincident"`: join each open copied port to the one compatible, unjoined
   * part connector at the same place on its level (each floor's own air
   * handler), and report it in `rejoined`. None, or several, leaves the end in
   * `openEnds` with a `note`. Include "part" in reads.kinds. A target's `linkTo` wins for the elements it names.
   */
  readonly rejoin?: "coincident";
}

export interface LevelCopyResult {
  readonly level: string;
  readonly levelName: string;
  /** New id by source id. */
  readonly ids: Readonly<Record<string, string>>;
  /** Links the originals have to elements outside the copied set that are still open on this level (a `note` says why a coincident rejoin didn't take). */
  readonly openEnds: readonly CopyOpenEnd[];
  /** Outside links joined to an element already on this level, by `linkTo` or `rejoin: "coincident"`. */
  readonly rejoined: readonly CopyRejoined[];
  /** Hosts, mounting planes and spaces a copy can't keep (they are on the source level). */
  readonly detached: readonly CopyDetached[];
  /** How much higher (positive) or lower this copy sits than the source, mm (0 unless the target gave `dzMm`). */
  readonly dzMm: number;
  /** Copied plumb pieces that stayed and stretched with a `dzMm` (a riser rejoined to equipment on this level). */
  readonly stretched: readonly string[];
}

export interface CopyToLevelsResult {
  readonly sourceLevel: string;
  readonly sourceLevelName: string;
  readonly copies: readonly LevelCopyResult[];
  /** Elements written, over every target. */
  readonly copied: number;
  /** Open ends left, over every target. */
  readonly openEnds: number;
  /** Outside links rejoined, over every target. */
  readonly rejoined: number;
}

const COPYABLE_KINDS: ReadonlySet<string> = new Set(["part", "run_segment", "run_fitting", "ceiling"]);
const COPY_OPTIONS = knownOptionKeys<CopyToLevelsSpec>({ ids: true, prefixes: true, levels: true, fromToken: true, marks: true, rejoin: true });
const TARGET_OPTIONS = knownOptionKeys<CopyTargetSpec>({ level: true, token: true, idMap: true, linkTo: true, dzMm: true });
const HEIGHT_KINDS: ReadonlySet<string> = new Set(["part", "run_segment", "run_fitting"]);

function heightMm(v: number | Measure, at: string): number {
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new ScriptRunError(`${at} must be a finite number of mm or a length.`);
    return Math.round(v * 1000) / 1000;
  }
  if (!v || typeof v !== "object" || v.kind !== "length") throw new ScriptRunError(`${at} is a length: a number of mm or units.mm(…).`);
  return Math.round(measureIn(v, "mm") * 1000) / 1000;
}

function linkToIds(linkTo: Readonly<Record<string, CopyLinkTarget>>, at: string): Record<string, string> {
  return Object.fromEntries(Object.entries(linkTo).map(([from, to]) => {
    const id = typeof to === "string" ? to : to && typeof to === "object" && typeof to.id === "string" ? to.id : null;
    if (!id) throw new ScriptRunError(`${at}.linkTo["${from}"] must be an element id, or what placed it ({ id }).`);
    return [from, id];
  }));
}

/** The last whole number in a level's name (`Level 2` → `2`, `L03` → `03`). */
function levelNumber(name: string): string | null {
  const all = name.match(/\d+/g);
  return all ? (all[all.length - 1] ?? null) : null;
}

/** `fromToken` with the source level's number swapped for the target's: `1b` on Level 1 → `3b` on Level 3. */
function derivedToken(fromToken: string, sourceName: string, targetName: string): string | null {
  const from = levelNumber(sourceName);
  const to = levelNumber(targetName);
  if (from === null || to === null) return null;
  const re = new RegExp(`(^|\\D)${from}(?=\\D|$)`);
  return re.test(fromToken) ? fromToken.replace(re, (_m, edge: string) => `${edge}${to}`) : null;
}

/**
 * Copies parts, run segments, fittings (taps hosted on copied trunks
 * included) and ceilings or soffits to one or more levels, as one edit:
 * typical floors. Heights stay level-relative, links inside the set are
 * rewired to the copies, and links leaving it come back as open ends unless
 * a target's `linkTo` or `rejoin: "coincident"` joins them to the equipment
 * already on that level (#1372). The
 * kernel's `copy_to_levels` refuses, in words, an id that already exists,
 * the source level as a target and a riser that crosses a floor.
 */
export function copyToLevels(ctx: ScriptContext, spec: CopyToLevelsSpec): CopyToLevelsResult {
  assertKnownOptions(spec, COPY_OPTIONS, "copyToLevels");
  const slice = sliceOf(ctx);
  if (spec.rejoin === "coincident" && slice && !sliceHoldsAll(slice, "part")) {
    throw new ScriptReadError('Coincident rejoin needs all candidate connectors. Add "part" to reads.kinds or specify linkTo.');
  }
  const prefixes = (spec.prefixes ?? []).filter((p) => p.length > 0);
  const picked = prefixes.length === 0 ? [] : onWorking(ctx, "building.copyToLevels", (model) =>
    Object.values(model.elements)
      .filter((el) => COPYABLE_KINDS.has(el.kind) && prefixes.some((p) => el.id.startsWith(p)))
      .map((el) => el.id as string),
  );
  const ids = [...new Set([...(spec.ids ?? []), ...picked])];
  if (ids.length === 0) {
    throw new ScriptRunError(prefixes.length > 0
      ? `building.copyToLevels found nothing to copy starting with ${prefixes.map((p) => `"${p}"`).join(", ")}. Read the kinds to copy (reads.kinds: ["part", "run_segment", "run_fitting", "ceiling"]) or give ids.`
      : "building.copyToLevels needs ids or prefixes: the parts, runs, fittings and ceilings to copy.");
  }
  if (!isReadonlyArray(spec.levels) || spec.levels.length === 0) throw new ScriptRunError("building.copyToLevels needs levels: the level ids or names to copy to.");
  const firstId = ids[0] as string;
  const source = onWorking(ctx, "building.copyToLevels", (model) => {
    const el = model.elements[firstId];
    const levelId = el && "levelId" in el && typeof el.levelId === "string" ? el.levelId : null;
    const level = levelId ? model.elements[levelId] : undefined;
    return level?.kind === "level" ? { id: level.id, name: level.name } : null;
  });
  const heights: number[] = [];
  const targets: CopyToLevels["targets"] = spec.levels.map((entry, i) => {
    const t: CopyTargetSpec = typeof entry === "string" ? { level: entry } : entry;
    if (typeof entry !== "string") assertKnownOptions(entry, TARGET_OPTIONS, `copyToLevels levels[${i}]`);
    const levelId = levelOf(ctx, t.level, "Target level");
    const name = onWorking(ctx, "building.copyToLevels", (model) => {
      const level = model.elements[levelId];
      return level?.kind === "level" ? level.name : levelId;
    });
    const token = t.token ?? (spec.fromToken && source ? derivedToken(spec.fromToken, source.name, name) : null);
    if (spec.fromToken && !token && !t.idMap) {
      throw new ScriptRunError(`Can't work out ${name}'s token from "${spec.fromToken}" on ${source?.name ?? "the source level"}: give levels[${i}] as { level: "${t.level}", token: "…" } or an idMap.`);
    }
    const linkTo = t.linkTo ? linkToIds(t.linkTo, `copyToLevels levels[${i}]`) : null;
    heights.push(t.dzMm === undefined ? 0 : heightMm(t.dzMm, `copyToLevels levels[${i}].dzMm`));
    return { levelId, ...(token ? { token } : {}), ...(t.idMap ? { idMap: { ...t.idMap } } : {}), ...(linkTo && Object.keys(linkTo).length > 0 ? { linkTo } : {}) };
  });
  const command: CopyToLevels = {
    type: "copy_to_levels",
    ids,
    targets,
    ...(spec.fromToken ? { fromToken: spec.fromToken } : {}),
    ...(spec.marks ? { marks: spec.marks } : {}),
    ...(spec.rejoin ? { rejoin: spec.rejoin } : {}),
  };
  // Plan on the model as it is now (the same rules the edit applies); a refusal is left to the edit, which says it in the kernel's words.
  let plan: CopyToLevelsPlan | null = null;
  try {
    plan = onWorking(ctx, "building.copyToLevels", (model) => planCopyToLevels(model, command));
  } catch (err) {
    if (!(err instanceof KernelError)) throw err;
  }
  if (!plan) {
    ctx.edit(command);
    throw new ScriptRunError("building.copyToLevels couldn't plan the copy it applied; run the script again.");
  }

  // Preview the complete sequence first. A script may catch a refusal and continue;
  // no copy or earlier floor adjustment may have been staged when that happens.
  const moves: Command[] = [];
  const copies = onWorking(ctx, "building.copyToLevels", (model) => {
    let trial = model;
    if (heights.some((dz) => dz !== 0)) {
      const copy = executeCommand(model, command);
      if (!copy.ok) throw new ScriptRunError(`building.copyToLevels: ${copy.error.message}`);
      trial = copy.model;
    }
    return plan.copies.map((c, i) => {
      const dzMm = heights[i] ?? 0;
      let stretched: readonly string[] = [];
      if (dzMm !== 0) {
        const at = `building.copyToLevels levels[${i}].dzMm`;
        const copied = new Set(Object.values(c.ids));
        const set = collectHeightChange(trial.elements, [...copied].filter((id) => HEIGHT_KINDS.has(trial.elements[id]?.kind ?? "")));
        const ids = set.elementIds.filter((id) => copied.has(id));
        if (ids.length === 0) throw new ScriptRunError(`${at} has nothing to move. Include a run or part that can move on ${c.levelName}, or omit dzMm.`);
        if (ids.length > 500) throw new ScriptRunError(`${at} would move ${ids.length} pieces; one edit moves at most 500. Copy fewer at a time.`);
        const move = commandSchema.safeParse({ type: "move_elements", ids, delta: { x: 0, y: 0 }, dzMm });
        if (!move.success) throw new ScriptRunError(`${at}: ${move.error.issues[0]?.message ?? "Invalid height change"}`);
        const result = executeCommand(trial, move.data);
        if (!result.ok) throw new ScriptRunError(`${at}: ${result.error.message}`);
        // The move may propagate past the selected ids. Existing target equipment
        // and runs may take a new link, but the offset belongs only to this copy.
        const outside = result.changedIds.find((id) => !copied.has(id));
        if (outside) throw new ScriptRunError(`${at} would move ${outside} outside the copy. Leave it disconnected or omit dzMm.`);
        const changed = new Set(result.changedIds);
        const stationary = set.stretchIds.find((id) => !changed.has(id));
        if (stationary) throw new ScriptRunError(`${at} cannot stretch ${stationary}. Include the run it meets or omit dzMm.`);
        stretched = set.stretchIds;
        trial = result.model;
        moves.push(move.data);
      }
      return { level: c.levelId, levelName: c.levelName, ids: c.ids, openEnds: c.openEnds, rejoined: c.rejoined, detached: c.detached, dzMm, stretched };
    });
  });
  ctx.edit(command);
  for (const move of moves) ctx.edit(move);
  return {
    sourceLevel: plan.sourceLevelId,
    sourceLevelName: plan.sourceLevelName,
    copies,
    copied: plan.records.length,
    openEnds: copies.reduce((n, c) => n + c.openEnds.length, 0),
    rejoined: copies.reduce((n, c) => n + c.rejoined.length, 0),
  };
}
