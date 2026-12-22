// SPDX-License-Identifier: Apache-2.0
import {
  isReadonlyArray,
  asElementId, axisRectangle, boxOf, canonicalBytes, ceilingStructureProblem, contentDigestOfSync, elementsOfKind, executeCommand, hostedIds, isBuildingStoryLevel, parseContentDigest, slabCutKinds, storedCeilingThicknessMm,
  type Box, type Command, type ModelState, type Vec2,
} from "@permitzip/bim-kernel";
import { measure, measureIn, type Measure } from "@permitzip/bim-units";

export interface HostedFinishSpec {
  readonly expectedRevision: number;
  readonly id: string;
  readonly spaceId: string;
  readonly overheadSlabId: string;
  readonly typeId: string;
  /** A horizontal outline in model plan coordinates. This mode supports just four axis-aligned corners. */
  readonly outline: readonly { readonly x: Measure; readonly y: Measure }[];
  /** Height above the lower space's stored level datum. */
  readonly height: Measure;
  /** Project-specific review inputs, not default code requirements. */
  readonly minimumHeightAboveDatum: Measure;
  readonly minimumGapBelowSlab: Measure;
  /** The upper slab is a geometric reference, not a designed fixing or load path. */
  readonly assumption: "finish_only_support_not_designed";
  /** Reuse the digest from the read-only review to propose the exact native patch. */
  readonly confirm?: string;
}
export interface HostedFinishReceipt {
  readonly format: "mutiny.hosted-finish-review/v1";
  readonly modelId: string;
  readonly revision: number;
  readonly ceilingId: string;
  readonly spaceId: string;
  readonly levelId: string;
  readonly overheadSlabId: string;
  readonly upperLevelId: string;
  readonly typeId: string;
  readonly outlineMm: readonly Vec2[];
  readonly planArea: Measure;
  readonly height: Measure;
  readonly undersideElevation: Measure;
  readonly gapToUnderside: Measure;
  readonly minimumHeightAboveDatum: Measure;
  readonly minimumGapBelowSlab: Measure;
  readonly assumption: HostedFinishSpec["assumption"];
  readonly digest: string;
}
export type HostedFinishResult = { readonly status: "withheld"; readonly reason: string } |
  { readonly status: "reviewed" | "proposed"; readonly receipt: HostedFinishReceipt };
type Planned = { readonly result: HostedFinishResult; readonly command?: Extract<Command, { type: "create_ceiling" }> };
const withheld = (reason: string): Planned => ({ result: { status: "withheld", reason } });
const id = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 160 && v.trim() === v;
const lengthMm = (v: Measure | undefined) => v?.kind === "length" && Number.isFinite(v.value)
  ? Math.round(measureIn(v, "mm") * 1000) / 1000 : NaN;
const sane = (v: number) => Number.isFinite(v) && Math.abs(v) <= 1e9;
// Guard the review's coordinate range before using the same geometry as floor coverage.
function readable(points: readonly Vec2[]): boolean {
  if (!isReadonlyArray(points) || !points.length) return false;
  for (const p of points) if (!p || !sane(p.x) || !sane(p.y)) return false;
  return true;
}
function rectangle(points: readonly Vec2[]): Box | undefined {
  return readable(points) ? axisRectangle(points) : undefined;
}
const strictlyInside = (patch: Box, host: Box) => patch.minX > host.minX && patch.minY > host.minY &&
  patch.maxX < host.maxX && patch.maxY < host.maxY;
const intersects = (a: Box, b: Box) => a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
const sameBox = (a: Box, b: Box) => a.minX === b.minX && a.maxX === b.maxX && a.minY === b.minY && a.maxY === b.maxY;
const mm = (v: number) => measure("length", v, "mm");

export function prepareHostedFinish(model: ModelState, spec: HostedFinishSpec): Planned {
  if (!spec || spec.expectedRevision !== model.revision) return withheld("The saved revision changed. Review the space and slab again.");
  if (![spec.id, spec.spaceId, spec.overheadSlabId, spec.typeId].every(id) || Object.hasOwn(model.elements, spec.id))
    return withheld("Choose an unused finish id and the exact saved space, overhead slab and finish type ids.");
  if (spec.assumption !== "finish_only_support_not_designed")
    return withheld("This mode is for a finish plane only. It does not design fixings, verify loads or approve structural support.");
  const { confirm } = spec;
  const pin = typeof confirm === "string" ? parseContentDigest(confirm) : null;
  if (confirm !== undefined && !pin)
    return withheld("Use the exact reviewed receipt digest to confirm.");
  if (!isReadonlyArray(spec.outline) || spec.outline.length !== 4)
    return withheld("Draw exactly four corners of a single axis-aligned rectangle.");
  const outline = spec.outline.map((p) => ({ x: lengthMm(p?.x), y: lengthMm(p?.y) }));
  const patch = rectangle(outline);
  if (!patch) return withheld("Draw one non-crossing axis-aligned rectangle in model coordinates.");
  const height = lengthMm(spec.height), headroom = lengthMm(spec.minimumHeightAboveDatum), gap = lengthMm(spec.minimumGapBelowSlab);
  if (![height, headroom, gap].every((v) => sane(v) && v > 0) || height < headroom)
    return withheld("Give positive finish height and clearances as lengths. The finish is below the requested minimum height above the level datum.");
  const get = (key: string) => Object.hasOwn(model.elements, key) ? model.elements[asElementId(key)] : undefined;
  const space = get(spec.spaceId), finishType = get(spec.typeId);
  if (space?.kind !== "space" || space.origin.kind !== "drawn" || space.bounds.kind !== "outline" || !space.levelId)
    return withheld("Choose one saved drawn native space with an exact planar outline and level.");
  const room = rectangle(space.bounds.outline);
  if (!room || !strictlyInside(patch, room))
    return withheld("The finish must sit strictly within one rectangular space without touching its boundary.");
  if (finishType?.kind !== "element_type" || !finishType.forKinds?.includes("ceiling"))
    return withheld("Choose an existing element type expressly for ceilings.");
  const level = get(space.levelId);
  if (level?.kind !== "level" || !sane(level.elevationMm)) return withheld("Read the space's saved level datum.");
  const slab = get(spec.overheadSlabId);
  if (slab?.kind !== "slab" || slab.placement?.kind !== "area" || !slab.placement.levelId ||
      slab.placement.slope || (slab.placement.offsetMm ?? 0) !== 0 || (slab.placement.vertical ?? "top") !== "top" ||
      !sane(slab.thickness) || slab.thickness <= 0 || (slab.placement.holes?.length ?? 0) > 0)
    return withheld("Name an uncut flat native slab at its upper level datum with an explicit positive thickness.");
  const upper = get(slab.placement.levelId);
  const nextStories = elementsOfKind(model.elements, "level").filter((other) =>
    other.elevationMm > level.elevationMm && isBuildingStoryLevel(other)).sort((a, b) => a.elevationMm - b.elevationMm);
  if (upper?.kind !== "level" || !sane(upper.elevationMm) || nextStories[0]?.id !== upper.id ||
      nextStories[1]?.elevationMm === upper.elevationMm)
    return withheld("Name a slab on the next uniquely identified building story above this space.");
  const storedSlab = rectangle(slab.outline), placedSlab = rectangle(slab.placement.outline);
  if (!storedSlab || !placedSlab || !sameBox(storedSlab, placedSlab) || !strictlyInside(patch, placedSlab))
    return withheld("The named slab's saved rectangles must agree and fully cover the patch, without edge contact.");
  const cutterKinds = slabCutKinds();
  if (hostedIds(model.elements, slab.id).some((key) => {
    const child = get(key);
    return child && cutterKinds.includes(child.kind);
  })) return withheld("The named slab has an attached cutter. This uncut finish mode cannot review its opening.");
  const underside = upper.elevationMm - slab.thickness;
  const planeGap = underside - (level.elevationMm + height);
  if (!sane(underside) || !Number.isFinite(planeGap) || planeGap < gap)
    return withheld("The selected finish does not meet the stated minimum gap below the saved slab underside.");
  if (space.ceilingHeightMm !== undefined && (!sane(space.ceilingHeightMm) || height > space.ceilingHeightMm))
    return withheld("The proposed finish is above the clear height already stated on the host space.");
  for (const other of elementsOfKind(model.elements, "ceiling")) {
    if (other.levelId !== space.levelId) continue;
    if (!readable(other.outline) || intersects(boxOf(other.outline), patch))
      return withheld("An existing ceiling on this level overlaps or touches the finish, or its outline is not readable.");
  }
  const ceilingId = asElementId(spec.id), area = (patch.maxX - patch.minX) * (patch.maxY - patch.minY);
  const command: Extract<Command, { type: "create_ceiling" }> = {
    type: "create_ceiling",
    ceilings: [{ ceilingId, spaceId: space.id, levelId: level.id, outline, form: "cloud", typeId: finishType.id, heightMm: height }],
  };
  const evaluated = executeCommand(model, command);
  if (!evaluated.ok) return withheld(evaluated.error.message);
  const made = evaluated.model.elements[ceilingId];
  if (evaluated.changedIds.length !== 1 || evaluated.changedIds[0] !== ceilingId || evaluated.removedIds.length !== 0 || made?.kind !== "ceiling")
    return withheld("The native write would touch something other than the chosen finish.");
  // A type that states a thickness gives it to the finish, up from its underside: the gap starts at that top.
  const actualGap = planeGap - (storedCeilingThicknessMm(made) ?? 0);
  if (actualGap < gap)
    return withheld("The finish type's thickness leaves less than the stated minimum gap below the saved slab underside.");
  const warning = ceilingStructureProblem(model, made);
  if (warning) return withheld(warning);
  const body = { format: "mutiny.hosted-finish-review/v1" as const, modelId: model.modelId, revision: model.revision, ceilingId,
    spaceId: space.id, levelId: level.id, overheadSlabId: slab.id, upperLevelId: upper.id, typeId: finishType.id, outlineMm: outline,
    planArea: measure("area", area, "mm2"), height: mm(height), undersideElevation: mm(underside), gapToUnderside: mm(actualGap),
    minimumHeightAboveDatum: mm(headroom), minimumGapBelowSlab: mm(gap), assumption: spec.assumption };
  const receipt = { ...body, digest: contentDigestOfSync(canonicalBytes({ ...body, spaceOutline: room, slabOutline: placedSlab }), pin?.alg) };
  if (confirm !== undefined && receipt.digest !== confirm) return withheld("The finish or its reviewed host basis changed. Review it again.");
  return { result: { status: confirm === undefined ? "reviewed" : "proposed", receipt },
    ...(confirm === undefined ? {} : { command }) };
}
