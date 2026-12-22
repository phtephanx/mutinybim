import {
  isReadonlyArray,
  SIGHTLINE_EYE_HEIGHT_MM,
  elementsOfKind,
  readonlyElementValues,
  sightlineClearanceText,
  sightlineSectionCommands,
  sightlineTableCommand,
  sightlineViewCommands,
  sightlineVisibility,
  unitSystemOf,
  type BimElement,
  type ModelState,
  type SightlineReport,
  type SightlineTargetResult,
  type SightlineVerdict,
} from "@permitzip/bim-kernel";
import { measure, measureIn, type Measure } from "@permitzip/bim-units";
import { ScriptRunError, type ScriptContext } from "./context";
import { onCompleteWorking, onWorking } from "./working";

export type {
  SightlineBlocker,
  SightlineCritical,
  SightlineReport,
  SightlineTargetResult,
  SightlineVerdict,
} from "@permitzip/bim-kernel";

/**
 * `sightlines`: line-of-sight studies for a planning or design review. Is
 * rooftop equipment, an exhaust discharge or anything else hidden behind a
 * parapet or screen from where people stand? One call per eye, or a study
 * over a list of viewpoints, then eye-level 3D views, a section along each
 * critical sightline and a verdict table to put on a sheet. The geometry is
 * the kernel's (`sightlineVisibility`): the same solids the sections and 3D
 * views draw.
 */

/** Where a person stands and how high their eyes are. */
export interface SightlineViewpointSpec {
  /** A short name for the sheet and table ("VP-1 Street corner"). */
  readonly name: string;
  /** Plan position. */
  readonly at: { readonly x: Measure; readonly y: Measure };
  /** The ground the person stands on, above project zero. Default: `level`'s elevation, else 0. */
  readonly ground?: Measure;
  /** A level (id or name) whose elevation is the ground, when `ground` is not given. */
  readonly level?: string;
  /** Eye height above the ground (default 5'-6"). */
  readonly eyeHeight?: Measure;
  /** The eye's elevation above project zero, instead of ground + eye height. */
  readonly z?: Measure;
}

/** What to test: element ids, part marks, a category or a system's equipment. Any combination; the union is tested. */
export interface SightlineTargetsSpec {
  readonly ids?: readonly string[];
  /** Part marks ("RTU-1", "EF-3"). */
  readonly marks?: readonly string[];
  /** A part type category ("mechanical_equipment", "air_terminal") or an element kind. */
  readonly category?: string | readonly string[];
  /** A system (id or name): the parts its runs connect to. */
  readonly system?: string;
}

export interface SightlineVisibilitySpec {
  readonly viewpoint: SightlineViewpointSpec;
  readonly targets: SightlineTargetsSpec;
  /** Never block the view (trees that may be removed, a temporary fence). */
  readonly ignore?: readonly string[];
  /** Only these block the view. Default: every element with a body between the eye and the targets. */
  readonly occluders?: readonly string[];
  /** Sample grid per face side, 1 to 8 (default 4). */
  readonly samplesPerSide?: number;
}

export interface SightlineStudySpec extends Omit<SightlineVisibilitySpec, "viewpoint"> {
  readonly viewpoints: readonly SightlineViewpointSpec[];
}

/** One target's result, with its mark and the clearance as a length and in words. */
export interface SightlineTargetVerdict extends SightlineTargetResult {
  readonly mark: string | null;
  /** Grazing line height at the target less the target's top: positive screened, negative exposed; null with nothing between. */
  readonly clearance: Measure | null;
  readonly clearanceText: string;
}

/** One eye's result: the kernel's report, named, with each target's mark and clearance in words. */
export interface SightlineVisibilityResult extends Omit<SightlineReport, "targets"> {
  readonly viewpoint: string;
  readonly targets: readonly SightlineTargetVerdict[];
}

export interface SightlineStudyRow {
  readonly viewpoint: string;
  readonly target: string;
  readonly verdict: SightlineVerdict;
  readonly samplesSeen: string;
  /** The grazed screen in words (its mark or name, else its kind); null with nothing between. */
  readonly screen: string | null;
  /** The grazed screen's element id; null with nothing between. */
  readonly screenId: string | null;
  readonly clearanceText: string;
}

export interface SightlineStudyResult {
  readonly viewpoints: readonly SightlineVisibilityResult[];
  /** One row per viewpoint and target, as the table prints them. */
  readonly rows: readonly SightlineStudyRow[];
  /** How many viewpoint and target pairs came out each way. */
  readonly summary: Readonly<Record<SightlineVerdict, number>>;
}

export interface SightlineViewpointViewsSpec {
  readonly study: SightlineStudyResult;
  /** Which target each view aims at (id or mark). Default: each viewpoint's least hidden target. */
  readonly target?: string;
  /** Lens angle, degrees (default 50). */
  readonly fovDeg?: number;
  /** View names: `${viewpoint}${suffix}` (default " eye level"). */
  readonly nameSuffix?: string;
}

export interface SightlineSectionKitSpec {
  /** A `visibility` result, or a study's viewpoint result. */
  readonly result: SightlineVisibilityResult;
  /** The target the section cuts toward (id or mark). Default: the least hidden one. */
  readonly target?: string;
  /** View name (default "<viewpoint> sightline to <mark or id>"). */
  readonly name?: string;
  /** Drawing scale (96 = 1/8" = 1'-0"). Default: the largest standard scale that fits about 7 in of paper. */
  readonly scale?: number;
  /** Level whose plan shows the section mark. */
  readonly level?: string;
  readonly discipline?: string;
  readonly id?: string;
}

export interface SightlineTableSpec {
  readonly study: SightlineStudyResult;
  readonly name?: string;
  /** Discipline id for sidebar grouping ("architecture", "general", …). */
  readonly discipline?: string;
  readonly id?: string;
}

const lengthMm = (m: Measure, what: string): number => {
  if (!m || typeof m !== "object" || m.kind !== "length") throw new ScriptRunError(`${what} is a length, like units.ft(5.5).`);
  return measureIn(m, "mm");
};

function levelElevation(model: ModelState, ref: string): number {
  const direct = model.elements[ref];
  if (direct?.kind === "level") return direct.elevationMm;
  const key = ref.trim().toLowerCase();
  for (const el of elementsOfKind(model.elements, "level")) if (el.name.trim().toLowerCase() === key) return el.elevationMm;
  throw new ScriptRunError(`No level "${ref}" in the model. Give a level id or name, or the ground as a length.`);
}

function eyeOf(model: ModelState, vp: SightlineViewpointSpec): { eye: { x: number; y: number; z: number }; groundMm: number } {
  if (!vp || typeof vp.name !== "string" || vp.name.trim() === "") throw new ScriptRunError("Each viewpoint needs a name, like \"VP-1 Street corner\".");
  if (!vp.at) throw new ScriptRunError(`Viewpoint "${vp.name}" needs at: { x, y }.`);
  const x = lengthMm(vp.at.x, `Viewpoint "${vp.name}" x`);
  const y = lengthMm(vp.at.y, `Viewpoint "${vp.name}" y`);
  const groundMm = vp.ground !== undefined ? lengthMm(vp.ground, `Viewpoint "${vp.name}" ground`) : vp.level !== undefined ? levelElevation(model, vp.level) : 0;
  const height = vp.eyeHeight !== undefined ? lengthMm(vp.eyeHeight, `Viewpoint "${vp.name}" eye height`) : SIGHTLINE_EYE_HEIGHT_MM;
  if (vp.z === undefined && !(height > 0)) throw new ScriptRunError(`Viewpoint "${vp.name}" eye height must be above the ground.`);
  const z = vp.z !== undefined ? lengthMm(vp.z, `Viewpoint "${vp.name}" z`) : groundMm + height;
  return { eye: { x, y, z }, groundMm };
}

const isLive = (el: BimElement | undefined): el is BimElement => !!el && !("deleted" in el && el.deleted === true);

function markOf(el: BimElement | undefined): string | null {
  const mark = el && "mark" in el ? (el as { mark?: unknown }).mark : undefined;
  return typeof mark === "string" && mark.trim() !== "" ? mark : null;
}

/** The target ids a spec names, in a stable order; a name that matches nothing is an error with what to check. */
function targetIds(model: ModelState, spec: SightlineTargetsSpec): string[] {
  if (!spec || typeof spec !== "object") throw new ScriptRunError("targets is { ids?, marks?, category?, system? }.");
  const out = new Set<string>();
  for (const id of spec.ids ?? []) {
    if (!isLive(model.elements[id])) throw new ScriptRunError(`No element "${id}" to test. Check the id, or name the target by mark or category.`);
    out.add(id);
  }
  const els = spec.marks?.length || spec.category !== undefined ? readonlyElementValues(model.elements) : [];
  if (spec.marks?.length) {
    // Collect all requested marks in one pass, retaining the caller's order.
    const matches = new Map(spec.marks.map((mark) => [mark, [] as string[]]));
    for (const el of els) {
      if (!isLive(el)) continue;
      const mark = markOf(el);
      if (mark) matches.get(mark)?.push(el.id);
    }
    for (const [mark, hits] of matches) {
      if (hits.length === 0) throw new ScriptRunError(`No element is marked "${mark}".`);
      for (const id of hits) out.add(id);
    }
  }
  if (spec.category !== undefined) {
    const cats = new Set((typeof spec.category === "string" ? [spec.category] : spec.category).map((c) => c.trim().toLowerCase()));
    let found = 0;
    for (const el of els) {
      if (!isLive(el)) continue;
      const type = el.kind === "part" ? model.elements[el.typeId] : undefined;
      const cat = type?.kind === "part_type" ? String(type.definition.category).toLowerCase() : null;
      if ((cat && cats.has(cat)) || cats.has(el.kind.toLowerCase())) {
        out.add(el.id);
        found++;
      }
    }
    if (found === 0) throw new ScriptRunError(`Nothing in the model is in category ${[...cats].map((c) => `"${c}"`).join(" or ")}.`);
  }
  if (spec.system !== undefined) {
    const key = spec.system.trim().toLowerCase();
    const runs = elementsOfKind(model.elements, "run_segment", "run_fitting").filter(isLive);
    const systemIds = new Set<string>();
    for (const r of runs) {
      const sys = model.elements[r.systemId];
      const name = sys && "name" in sys && typeof sys.name === "string" ? sys.name.toLowerCase() : "";
      if (r.systemId.toLowerCase() === key || name === key) systemIds.add(r.systemId);
    }
    if (systemIds.size === 0) throw new ScriptRunError(`No runs belong to a system "${spec.system}". Give the system's id or name.`);
    let found = 0;
    for (const r of runs) {
      if (!systemIds.has(r.systemId) || r.kind !== "run_segment") continue;
      for (const link of [r.links.start, r.links.end]) {
        if (link && model.elements[link.elementId]?.kind === "part") {
          out.add(link.elementId);
          found++;
        }
      }
    }
    if (found === 0 && systemIds.size > 0) throw new ScriptRunError(`System "${spec.system}" connects to no equipment to test. Name the targets by id or mark.`);
  }
  if (out.size === 0) throw new ScriptRunError("Name at least one target: ids, marks, category or system.");
  return [...out];
}

function visibilityOn(model: ModelState, spec: SightlineVisibilitySpec, targets: readonly string[]): SightlineVisibilityResult {
  const { eye, groundMm } = eyeOf(model, spec.viewpoint);
  const report = sightlineVisibility(model, {
    eye,
    groundMm,
    targets,
    ...(spec.ignore ? { ignore: spec.ignore } : {}),
    ...(spec.occluders ? { occluders: spec.occluders } : {}),
    ...(spec.samplesPerSide !== undefined ? { samplesPerSide: spec.samplesPerSide } : {}),
  });
  const units = unitSystemOf(model.settings);
  return {
    ...report,
    viewpoint: spec.viewpoint.name,
    targets: report.targets.map((t) => ({
      ...t,
      mark: markOf(model.elements[t.id]),
      clearance: t.critical.clearanceMm === null ? null : measure("length", t.critical.clearanceMm, "mm"),
      clearanceText: sightlineClearanceText(t.critical, units),
    })),
  };
}

const NEEDS_ALL = (helper: string) => `${helper} tests every element that could stand between the eye and the targets. Set reads: { all: true } and run the script again.`;

/** The least hidden target (visible first, then the most samples seen). */
function pickTarget(result: SightlineVisibilityResult, ref: string | undefined): SightlineTargetVerdict {
  if (ref !== undefined) {
    const hit = result.targets.find((t) => t.id === ref || t.mark === ref);
    if (!hit) throw new ScriptRunError(`Viewpoint "${result.viewpoint}" tested no target "${ref}". Tested: ${result.targets.map((t) => t.mark ?? t.id).join(", ")}.`);
    return hit;
  }
  const first = [...result.targets].sort((a, b) => b.visibleFraction - a.visibleFraction)[0];
  if (!first) throw new ScriptRunError(`Viewpoint "${result.viewpoint}" tested no target with a body.`);
  return first;
}

function rowsOf(results: readonly SightlineVisibilityResult[]): SightlineStudyRow[] {
  return results.flatMap((r) =>
    r.targets.map((t) => ({
      viewpoint: r.viewpoint,
      target: t.mark ?? t.id,
      verdict: t.verdict,
      samplesSeen: `${t.visibleSamples}/${t.samples}`,
      screen: t.critical.occluderLabel,
      screenId: t.critical.occluderId,
      clearanceText: t.clearanceText,
    })),
  );
}

export const sightlines = {
  /**
   * From one viewpoint, is each target hidden, partly visible or visible?
   * Samples each target's faces turned toward the eye and tests the line to
   * each sample against every solid between. Reads the model only.
   */
  visibility(ctx: ScriptContext, spec: SightlineVisibilitySpec): SightlineVisibilityResult {
    return onCompleteWorking(ctx, "sightlines.visibility", (model) => visibilityOn(model, spec, targetIds(model, spec.targets)), NEEDS_ALL("sightlines.visibility"));
  },

  /** The same test from each of a list of viewpoints: a review's line-of-sight study. Reads the model only. */
  study(ctx: ScriptContext, spec: SightlineStudySpec): SightlineStudyResult {
    if (!isReadonlyArray(spec?.viewpoints) || spec.viewpoints.length === 0) throw new ScriptRunError("sightlines.study needs viewpoints: a list of { name, at }.");
    if (spec.viewpoints.length > 50) throw new ScriptRunError(`sightlines.study takes up to 50 viewpoints per call; this one has ${spec.viewpoints.length}. Split the study.`);
    const names = new Set<string>();
    for (const vp of spec.viewpoints) {
      if (names.has(vp?.name)) throw new ScriptRunError(`Two viewpoints are named "${vp.name}". Give each its own name.`);
      names.add(vp?.name);
    }
    const viewpoints = onCompleteWorking(ctx, "sightlines.study", (model) => {
      const targets = targetIds(model, spec.targets);
      return spec.viewpoints.map((viewpoint) => visibilityOn(model, { ...spec, viewpoint }, targets));
    }, NEEDS_ALL("sightlines.study"));
    for (const r of viewpoints) {
      if (r.unmeasured.length) throw new ScriptRunError(`Cannot draw a complete study. Check the phase, visibility and geometry of ${r.unmeasured.join(", ")}.`);
    }
    const rows = rowsOf(viewpoints);
    const summary: Record<SightlineVerdict, number> = { hidden: 0, partly_visible: 0, visible: 0 };
    for (const row of rows) summary[row.verdict]++;
    return { viewpoints, rows, summary };
  },

  /** A saved perspective 3D view from each viewpoint's eye toward its target, to place on a sheet. Returns the view ids in viewpoint order. */
  viewpoints(ctx: ScriptContext, spec: SightlineViewpointViewsSpec): readonly string[] {
    if (!spec?.study?.viewpoints) throw new ScriptRunError("sightlines.viewpoints takes { study }: the result of sightlines.study.");
    if (spec.fovDeg !== undefined && !(spec.fovDeg >= 5 && spec.fovDeg <= 120)) throw new ScriptRunError(`Lens angle (${spec.fovDeg}°) must be between 5° and 120°.`);
    return spec.study.viewpoints.map((r) => {
      const viewId = ctx.id("sightline-view");
      for (const cmd of sightlineViewCommands(r, pickTarget(r, spec.target), { viewId, name: `${r.viewpoint}${spec.nameSuffix ?? " eye level"}`, ...(spec.fovDeg !== undefined ? { fovDeg: spec.fovDeg } : {}) })) ctx.edit(cmd);
      return viewId;
    });
  },

  /**
   * A section cut along the critical sightline (eye to the target's near
   * top): the ground and the eye, the sightline, the line over the grazing
   * screen's top carried to the target, the clearance dimension between them
   * and a note with the verdict. Returns the section view's id.
   */
  section(ctx: ScriptContext, spec: SightlineSectionKitSpec): string {
    if (!spec?.result?.targets) throw new ScriptRunError("sightlines.section takes { result }: a sightlines.visibility result or one of a study's viewpoints.");
    const target = pickTarget(spec.result, spec.target);
    const viewId = spec.id ?? ctx.id("sightline-section");
    const units = onWorking(ctx, "sightlines.section", (model) => unitSystemOf(model.settings));
    const cmds = sightlineSectionCommands(spec.result, target, {
      viewId,
      name: spec.name ?? `${spec.result.viewpoint} sightline to ${target.mark ?? target.id}`,
      label: spec.result.viewpoint.split(/\s+/)[0],
      targetLabel: target.mark ?? target.id,
      units,
      ...(spec.scale !== undefined ? { scale: spec.scale } : {}),
      ...(spec.level !== undefined ? { level: spec.level } : {}),
      ...(spec.discipline !== undefined ? { discipline: spec.discipline } : {}),
    });
    for (const cmd of cmds) ctx.edit(cmd);
    return viewId;
  },

  /** A static table of each viewpoint, target and verdict with the grazed screen and the clearance, to place on a sheet. Returns its view id. */
  table(ctx: ScriptContext, spec: SightlineTableSpec): string {
    if (!spec?.study?.viewpoints) throw new ScriptRunError("sightlines.table takes { study }: the result of sightlines.study.");
    const viewId = spec.id ?? ctx.id("sightline-table");
    const units = onWorking(ctx, "sightlines.table", (model) => unitSystemOf(model.settings));
    const rows = spec.study.viewpoints.flatMap((r) => r.targets.map((t) => ({ viewpoint: r.viewpoint, target: t.mark ?? t.id, result: t, groundMm: r.groundMm })));
    ctx.edit(sightlineTableCommand(viewId, spec.name ?? "Line-of-sight study", rows, units, spec.discipline));
    return viewId;
  },
};
