// SPDX-License-Identifier: Apache-2.0

import { z } from "zod";
import { CONTENT_DIGEST_RE, utf8Bytes, type ContentDigestAlgorithm } from "../authorship/canonical";
import { contentDigestOfSync } from "../authorship/content-digest";
import { canonicalJson } from "../canonical";
import type { CommandError } from "../command-core";
import { elementClass } from "../categories/element";
import { documentIndex } from "../commands/views";
import { peerReads } from "../elements/feature";
import { resolveBoundBody, withBoundBody } from "../placement/surface-bind";
import { localBounds, resolveGeometry } from "../parts";
import { networkOf } from "../network";
import type { PartCommand } from "../part-commands";
import { devicePartOf } from "../requirements/anchor";
import { linksOf } from "../routing/geometry";
import { PARTS_WALL_FACE_HOST_FEATURE, wallFaceFrame } from "../spatial";
import { readonlyElementValues } from "../store";
import { asElementId, type BimElement, type ElementId, type ModelState, type PartInstance, type Wall } from "../types";

const id = z.string().min(1).max(160).refine((value) => value === value.trim());

export const wallFacePartCopyInputSchema = z.object({
  sourcePartId: id,
  sourceWallId: id,
  targetWallId: id,
  copyId: id,
  /** Destination wall station from its own drawn start, not a world-space translation. */
  targetStationMm: z.number().finite().min(0).max(10_000_000),
  /** Which face on the destination wall. +1 is left along its drawn direction. */
  targetSide: z.union([z.literal(1), z.literal(-1)]),
}).strict();

export const copyWallFacePartCommandSchema = z.object({
  type: z.literal("copy_wall_face_part_to_storey"),
  selection: wallFacePartCopyInputSchema,
  expected: z.object({ modelId: id, revision: z.number().int().nonnegative() }).strict(),
  reviewDigest: z.string().regex(CONTENT_DIGEST_RE),
});

export type WallFacePartCopyInput = z.infer<typeof wallFacePartCopyInputSchema>;

const own = (model: ModelState, id: string): BimElement | undefined =>
  Object.hasOwn(model.elements, id) ? model.elements[id] : undefined;

const scoped = (el: PartInstance | Wall) => el.groupId !== undefined || el.phaseCreated !== undefined ||
  el.phaseDemolished !== undefined || ("constructionStageId" in el && el.constructionStageId !== undefined) || Boolean(el.provenance?.linkedCopy);

function fixedWall(model: ModelState, wall: Wall) {
  const p = wall.placement;
  if (p?.kind === "line" && p.topSurface) {
    // A roof may slope. Only accept the current native body on a flat base.
    const resolved = resolveBoundBody(model, wall);
    if (!resolved?.ok || withBoundBody(wall, resolved)) return null;
  } else if (wall.bodyProfile) return null;
  return p?.kind === "line" && p.startOffsetMm === p.endOffsetMm &&
    p.lateral === "center" && p.vertical === "bottom" && !p.rollDeg && !p.topLevelId && p.topOffsetMm === undefined &&
    !p.baseSurface && wall.thickness > 0 && wall.height > 0 ? p : null;
}

type Place = Extract<PartCommand, { type: "place_part" }>;

export interface WallFacePartCopyBasis {
  readonly omittedHostIds: readonly string[];
  readonly modelId: string;
  readonly revision: number;
  readonly remap: {
    readonly sourcePartId: string;
    readonly copyId: string;
    readonly sharedTypeId: string;
    readonly sourceWallId: string;
    readonly targetWallId: string;
    readonly sourceLevelId: string;
    readonly targetLevelId: string;
  };
  readonly stationMm: number;
  readonly side: 1 | -1;
  readonly faceOffsetMm: number;
  readonly heightAboveWallBaseMm: number;
  readonly offsetMm: number;
  readonly position: { readonly x: number; readonly y: number };
  readonly rotationDeg: number;
  readonly startsUnmarked: true;
}

export interface WallFacePartCopyPlan {
  readonly ok: true;
  readonly basis: WallFacePartCopyBasis;
  readonly reviewDigest: string;
  readonly place: Place;
}

type Plan = { readonly ok: false; readonly error: CommandError } | WallFacePartCopyPlan;

export interface WallFacePartCopyOptions {
  /**
   * The one service link serving the part that an add-on copies in the same
   * edit. It must serve only this part and have nothing depending on it; then
   * it no longer blocks the copy. The add-on checks everything its trade needs
   * of the link. The kernel's own copy command never carries one.
   */
  readonly carriedLinkId?: string;
  /** Match the supplied receipt for verification. Omit for new reviews. */
  readonly algorithm?: ContentDigestAlgorithm;
}

function fail(code: CommandError["code"], message: string, ids: readonly ElementId[] = []): Plan {
  return { ok: false, error: { code, message, elementIds: ids } };
}

/** Plan a native wall-face part copy against the complete saved model. */
export function planWallFacePartCopy(model: ModelState, input: WallFacePartCopyInput, options: WallFacePartCopyOptions = {}): Plan {
  const selection = wallFacePartCopyInputSchema.safeParse(input);
  if (!selection.success) return fail("invalid_value", "Choose exact part, wall and unused copy IDs, a destination station and a wall face.");
  if (!peerReads(PARTS_WALL_FACE_HOST_FEATURE)) return fail("unsupported_geometry", "This model host cannot save wall-face mounted parts.");
  const { sourcePartId, sourceWallId, targetWallId, copyId, targetStationMm, targetSide } = selection.data;
  if (own(model, copyId)) return fail("already_exists", "Choose an unused ID for the mounted part copy.", [asElementId(copyId)]);
  const source = own(model, sourcePartId);
  const oldWall = own(model, sourceWallId);
  const newWall = own(model, targetWallId);
  if (source?.kind !== "part" || oldWall?.kind !== "wall" || newWall?.kind !== "wall") {
    return fail("element_not_found", "Read the selected native part and both walls before copying.");
  }
  if (source.host?.kind !== "wall_face" || source.host.elementId !== oldWall.id || source.planned ||
    scoped(source) || source.planeId || source.curbMm !== undefined || source.positionId || source.clearances || source.mount || source.intakes ||
    Object.keys(source.connectorDispositions ?? {}).length || Object.keys(source.values).length) {
    return fail("unsupported_geometry", "Copy one placed native wall-face part at its type defaults, on the exact source wall. Hosted alterations, instance values and phased or grouped parts are not copied.", [source.id]);
  }
  if (scoped(oldWall) || scoped(newWall)) return fail("unsupported_geometry", "Choose native walls without a phase, group or linked copy.", [oldWall.id, newWall.id]);
  const oldLine = fixedWall(model, oldWall), newLine = fixedWall(model, newWall);
  if (!oldLine || !newLine || oldLine.levelId !== source.levelId || newLine.levelId === source.levelId ||
    own(model, newLine.levelId)?.kind !== "level" || own(model, oldLine.levelId)?.kind !== "level") {
    return fail("unsupported_geometry", "Choose two native walls with fixed, flat bases on different existing storeys.", [oldWall.id, newWall.id]);
  }
  const type = own(model, source.typeId);
  if (type?.kind !== "part_type") return fail("element_not_found", "The model must already contain the selected part's exact type.", [source.id, source.typeId]);

  const all = readonlyElementValues(model.elements);
  const net = networkOf(model);
  const carried = options.carriedLinkId;
  if (carried !== undefined) {
    const link = own(model, carried);
    const end = link?.kind === "service_link" && link.members.length === 1 ? link.members[0] : undefined;
    if (!end || end.elementId !== source.id || source.served?.[end.connector] !== carried || Object.keys(source.served).length !== 1 ||
      net.dependents(carried).length > 0 || (documentIndex(model).tagsByElement.get(asElementId(carried))?.length ?? 0) > 0 ||
      all.some((el) => el.kind === "determination" && el.determination.subject.kind === "element" && el.determination.subject.id === carried)) {
      return fail("invalid_value", "The service link copied with this part must serve only this part, and nothing else may depend on it or annotate it.", [source.id]);
    }
  }
  const dependent = source.supportedRunId !== undefined || net.dependents(source.id).length > 0 || net.connectionsOf(source.id).length > 0 ||
    (documentIndex(model).tagsByElement.get(source.id)?.length ?? 0) > 0 ||
    Object.keys(source.links ?? {}).length > 0 || Object.values(source.served ?? {}).some((linkId) => linkId !== carried) || (source.feeds?.length ?? 0) > 0 ||
    all.some((el) => (el.kind === "service_link" && el.id !== carried && (el.source.elementId === source.id || el.members.some((end) => end.elementId === source.id))) ||
      (el.kind === "load_point" && devicePartOf(el) === source.id) ||
      ((el.kind === "run_segment" || el.kind === "run_fitting") && linksOf(el).some(([, end]) => end.elementId === source.id)) ||
      (el.kind === "determination" && el.determination.subject.kind === "element" && el.determination.subject.id === source.id) ||
      (el.kind === "zone" && el.servedBy === source.id));
  if (dependent) return fail("invalid_value", "The selected part has a connection, service, load, annotation or model dependency. Copy its placement separately only after reviewing those relationships.", [source.id]);

  const sourceFaceOffset = source.host.faceOffsetMm ?? 0;
  const sourceFrame = wallFaceFrame(oldWall, source.host.stationMm, source.host.side, sourceFaceOffset);
  const frame = wallFaceFrame(newWall, targetStationMm, targetSide, sourceFaceOffset);
  const height = source.offsetMm - oldLine.startOffsetMm;
  const offsetMm = newLine.startOffsetMm + height;
  const bounds = localBounds(resolveGeometry(type.definition));
  const span = (station: number, side: number, box: typeof bounds) => ({
    low: station + (side === 1 ? box.min[0] : -box.max[0]),
    high: station + (side === 1 ? box.max[0] : -box.min[0]),
  });
  const target = span(targetStationMm, targetSide, bounds);
  const top = height + bounds.max[2];
  // A conservative minimum across the entire profile excludes insertions above any stretch.
  const fits = (wall: Wall) => height + bounds.min[2] >= 0 && top <= wall.height && (wall.bodyProfile ?? []).every(point => top <= point.topMm - point.baseMm);
  if (source.host.stationMm <= 0 || source.host.stationMm >= sourceFrame.wallLengthMm ||
      canonicalJson(source.position) !== canonicalJson(sourceFrame.position) || source.rotationDeg !== sourceFrame.rotationDeg ||
      // The wall frame clamps a station to the wall for drawing. An offset body's
      // bounds can fit even when its requested insertion point is past the end.
      targetStationMm <= 0 || targetStationMm >= frame.wallLengthMm ||
      target.low <= 0 || target.high >= frame.wallLengthMm ||
      !Number.isFinite(height) || height < 0 || !fits(oldWall) || !fits(newWall) || Math.abs(offsetMm) > 100_000) {
    return fail("unsupported_geometry", "The part must sit exactly on its source face and the same mounting height must fit inside the destination wall.", [source.id, oldWall.id, newWall.id]);
  }
  if (all.some(el => {
    if (el.kind === "opening" && el.hostId === newWall.id) {
      return target.high >= el.offset - el.width / 2 && target.low <= el.offset + el.width / 2;
    }
    if (el.kind !== "part" || el.host?.kind !== "wall_face" || el.host.elementId !== newWall.id || el.host.side !== targetSide) return false;
    const other = own(model, el.typeId);
    if (other?.kind !== "part_type" || el.mount) return true;
    const box = localBounds(resolveGeometry(other.definition, el.values));
    const occupied = span(el.host.stationMm, targetSide, box);
    return target.high >= occupied.low && target.low <= occupied.high &&
      offsetMm + bounds.max[2] >= el.offsetMm + box.min[2] && offsetMm + bounds.min[2] <= el.offsetMm + box.max[2];
  })) {
    return fail("invalid_value", "An opening or another mounted part occupies this destination station. Choose a clear station.", [newWall.id]);
  }

  const remap = Object.freeze({ sourcePartId, copyId, sharedTypeId: type.id, sourceWallId, targetWallId,
    sourceLevelId: oldLine.levelId, targetLevelId: newLine.levelId });
  const omittedHostIds = Object.freeze(all.filter(el => (el.kind === "opening" && el.hostId === sourceWallId) ||
    (el.kind === "part" && el.id !== source.id && el.host?.kind === "wall_face" && el.host.elementId === sourceWallId))
    .map(el => String(el.id)).sort());
  const basis: WallFacePartCopyBasis = Object.freeze({
    omittedHostIds, modelId: model.modelId, revision: model.revision, remap, stationMm: targetStationMm, side: targetSide,
    faceOffsetMm: sourceFaceOffset, heightAboveWallBaseMm: height, offsetMm,
    position: Object.freeze({ ...frame.position }), rotationDeg: frame.rotationDeg, startsUnmarked: true,
  });
  const place: Place = {
    type: "place_part", partId: copyId, typeId: type.id, levelId: newLine.levelId,
    ...(source.partition?.discipline ? { discipline: source.partition.discipline } : {}),
    position: frame.position, offsetMm, rotationDeg: frame.rotationDeg, mark: "",
    host: { kind: "wall_face", elementId: newWall.id, stationMm: targetStationMm, side: targetSide,
      ...(source.host.faceOffsetMm !== undefined ? { faceOffsetMm: sourceFaceOffset } : {}) },
  };
  const expectedClass = elementClass(model.elements, source);
  return { ok: true, basis, place, reviewDigest: contentDigestOfSync(utf8Bytes(canonicalJson({ basis, place, expectedClass })), options.algorithm) };
}
