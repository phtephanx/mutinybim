import { z } from "zod";
import { finish, refuse, type ExecuteResult } from "../command-core";
import { peerReads } from "../elements/feature";
import { requireKind, TrackedReader } from "../model";
import { mountPoint, type PartMount } from "../part-mount";
import type { ResolvedConnector, Vec3 } from "../parts";
import { draftElements } from "../store";
import { asElementId, type ModelState } from "../types";
import { connectorSize, dist3, dot3, hostedPoints, partConnector, segmentAxis, withLink, worldConnector } from "./geometry";
import { branchFitsTrunk, connectorDomainOf, systemRules } from "./rules";
import { RUN_FACE_PORT, TAP_FITTING, type RunSegment } from "./types";
import { ELEMENT_ID_MAX_LENGTH } from "../ids";

export const RUN_FACE_FEATURE = "routing:run_face";

const id = z.string().min(1).max(ELEMENT_ID_MAX_LENGTH);
export const attachRunFaceCommandSchema = z.object({
  type: z.literal("attach_run_face"),
  fittingId: id, segmentId: id, partId: id, connectorId: id,
  s: z.number().finite().positive(),
  face: z.enum(["left", "right", "top", "bottom"]),
});
export type AttachRunFaceCommand = z.infer<typeof attachRunFaceCommandSchema>;

function seat(host: RunSegment, s: number, face: AttachRunFaceCommand["face"]) {
  const side = face === "right" ? -1 : 1;
  const vertical = face === "top" || face === "bottom" ? face : undefined;
  return {
    host: { segmentId: host.id, s, side, ...(vertical ? { face: vertical } : {}) } as const,
    ...hostedPoints(host, s, side, undefined, vertical),
  };
}

/** Seat the actual connector, not the insertion point, on the nominal run skin. */
export function runFacePlacement(host: RunSegment, s: number, face: AttachRunFaceCommand["face"], connector: ResolvedConnector, widthAxis?: Vec3):
  | { refused: string }
  | { position: { x: number; y: number }; offsetMm: number; rotationDeg: number; mount?: PartMount } {
  const { branch, outward } = seat(host, s, face);
  const axis = segmentAxis(host);
  const mount: PartMount | undefined = Math.abs(connector.direction[2]) > 0.99999
    ? outward.z === 0 ? "on_side" : connector.direction[2] * outward.z > 0 ? "turned_over" : undefined
    : undefined;
  const [dx, dy, dz] = mountPoint(mount, connector.direction);
  if (Math.abs(dz + outward.z) > 0.00001) return { refused: "Choose a connector normal to this face." } as const;
  const [wx, wy] = widthAxis ?? [1, 0, 0];
  const a = outward.z === 0
    ? Math.atan2(-outward.y, -outward.x) - Math.atan2(dy, dx)
    : Math.atan2(axis.y, axis.x) + (connector.shape === "rect" ? Math.PI / 2 - Math.atan2(mount === "turned_over" ? -wy : wy, wx) : 0);
  const [x, y, z] = mountPoint(mount, connector.position);
  return {
    ...(mount ? { mount } : {}),
    rotationDeg: a * 180 / Math.PI,
    position: { x: branch.x - Math.cos(a) * x + Math.sin(a) * y, y: branch.y - Math.sin(a) * x - Math.cos(a) * y },
    offsetMm: branch.z - z,
  };
}

/** A hosted tap with the part itself as its only neighbour. No inline cut or branch spool. */
export function attachRunFace(model: ModelState, cmd: AttachRunFaceCommand): ExecuteResult {
  const reader = new TrackedReader(model);
  const segment = requireKind(reader.get(asElementId(cmd.segmentId)), "run_segment");
  const system = requireKind(reader.get(segment.systemId), "mep_system");
  const part = requireKind(reader.get(asElementId(cmd.partId)), "part");
  const type = requireKind(reader.get(part.typeId), "part_type");
  const fittingId = asElementId(cmd.fittingId);
  if (!peerReads(RUN_FACE_FEATURE)) refuse("invalid_value", "Update the server before mounting parts directly on runs.");
  if (reader.find(fittingId)) refuse("already_exists", "A fitting needs an unused id.", [fittingId]);
  if (segment.flex || segment.start.z !== segment.end.z || systemRules(system.systemKind).branch !== TAP_FITTING) {
    refuse("unsupported_geometry", "Choose a straight, rigid, level run that accepts taps.", [segment.id]);
  }
  if (part.planned || part.host || part.planeId || part.levelId !== segment.levelId || Object.keys(part.links ?? {}).length || type.definition.connectors.length !== 1) {
    refuse("unsupported_geometry", "Mount a free, single-connector part placed on the same level.", [part.id]);
  }
  const at = seat(segment, cmd.s, cmd.face);
  const w = partConnector(part, type, cmd.connectorId);
  if (!w || w.connector.domain !== connectorDomainOf(segment.domain) || w.connector.systemKind !== system.systemKind) {
    refuse("profile_incompatible", "Choose a connector on this system.", [part.id]);
  }
  if (dist3(w.position, at.branch) > 0.01 || dot3(w.direction, at.outward) > -0.99999) {
    refuse("unsupported_geometry", "The part connector must meet the run face and point into it.", [part.id]);
  }
  const size = connectorSize(w.connector, segment.size);
  if (!size || !branchFitsTrunk(size, segment.size, at.host.face, systemRules(system.systemKind).branchMayEqualTrunk).ok) {
    refuse("profile_incompatible", "The connector must be sized to fit this face.", [part.id, segment.id]);
  }
  const width = type.definition.connectors[0]?.widthAxis;
  if (size.shape === "rect" && width) {
    const axis = segmentAxis(segment);
    const expected = at.host.face ? { x: -axis.y, y: axis.x, z: 0 } : axis;
    const actual = worldConnector(part, { ...w.connector, direction: width }).direction;
    if (Math.abs(dot3(actual, expected)) < 0.99999) {
      refuse("unsupported_geometry", "Align the opening width along the run on a side, or across the run on top or bottom.", [part.id]);
    }
  }
  const working = draftElements(model.elements);
  working[segment.id] = { ...segment, branches: [...segment.branches, fittingId] };
  working[fittingId] = {
    id: fittingId, version: 0, authoredRev: {}, kind: "run_fitting", domain: segment.domain,
    levelId: segment.levelId, systemId: segment.systemId, partition: segment.partition,
    fittingType: TAP_FITTING, position: at.onAxis, host: at.host, label: "Face connection",
    ports: [{ id: RUN_FACE_PORT, position: at.branch, direction: at.outward, size, link: { elementId: part.id, port: cmd.connectorId } }],
  };
  working[part.id] = withLink(part, cmd.connectorId, { elementId: fittingId, port: RUN_FACE_PORT })!;
  return finish(reader, working, [segment.id, fittingId, part.id], [], () => []);
}
