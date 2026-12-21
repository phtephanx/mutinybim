import { canonicalize, sha256HexOf } from "../authorship/canonical";
import { isConstructionStage } from "../construction/members";
import { extractExportScene, type ExportMaterial, type ExportMeshNode, type ExportMeshScene } from "../export/mesh-scene";
import { writeGlb } from "../export/mesh-writers";
import { constructionStageIdOf } from "../qto/group";
import { asElementId, type ModelState } from "../types";
import {
  federationAt, FederationError, isFederationDate, readFederationMilestone,
  type FederationActivity, type FederationMember, type FederationMilestone, type FederationSource, type FederationTimelineRow,
} from "./federation";

export type FederationFrameMode = "coordination" | "planned" | "observed";

export interface FederationModelInput {
  /** Read only the pinned bytes supplied by a host that already authorized this source. */
  bytesFor(source: FederationSource): Uint8Array | undefined;
  modelFrom(bytes: Uint8Array, source: FederationSource): ModelState;
}

export interface FederationFrameRow extends FederationTimelineRow {
  readonly geometry: "included" | "outside-date-filter" | "source-unavailable" | "no-3d-geometry";
  readonly nodeIds: readonly string[];
}

export interface FederationFrame {
  readonly format: "mutiny-federation-frame/v1";
  readonly milestoneSha256: string;
  readonly frameId: string;
  readonly date: string;
  readonly mode: FederationFrameMode;
  readonly sources: readonly FederationSource[];
  readonly rows: readonly FederationFrameRow[];
  readonly scene: ExportMeshScene;
}

export function reopenFederationSource(input: FederationModelInput, source: FederationSource): ModelState | undefined {
  const bytes = input.bytesFor(source);
  if (!bytes) return undefined;
  if (sha256HexOf(bytes) !== source.contentSha256) throw new FederationError(`The bytes for ${source.id} do not match its saved source digest.`);
  const model = input.modelFrom(bytes, source);
  if (model.modelId !== source.modelId || model.revision !== source.revision) {
    throw new FederationError(`The model or revision read for ${source.id} does not match the reviewed milestone.`);
  }
  return model;
}

const selectedFor = (row: FederationTimelineRow, mode: FederationFrameMode): boolean => mode === "coordination"
  || (mode === "planned" && (row.planned === "planned-in-progress" || row.planned === "planned-complete"))
  || (mode === "observed" && (row.observed === "in-progress" || row.observed === "complete"));

type Triple = [number, number, number];

function placeNode(node: ExportMeshNode, outId: string, member: FederationMember, source: FederationSource, materialBase: number): ExportMeshNode {
  const { translationMm: [tx, ty, tz], rotationDeg } = source.registration;
  const angle = rotationDeg * Math.PI / 180;
  const c = Math.cos(angle), s = Math.sin(angle);
  const positions = new Float32Array(node.positions.length);
  const normals = new Float32Array(node.normals.length);
  for (let i = 0; i < positions.length; i += 3) {
    const x = node.positions[i]!, y = node.positions[i + 1]!, z = node.positions[i + 2]!;
    const nx = node.normals[i]!, ny = node.normals[i + 1]!, nz = node.normals[i + 2]!;
    positions.set([c * x - s * y + tx, s * x + c * y + ty, z + tz], i);
    normals.set([c * nx - s * ny, s * nx + c * ny, nz], i);
  }
  return { ...node, id: outId, name: `${source.discipline} · ${node.name} (${member.state})`, materialIndex: materialBase + node.materialIndex, positions, normals,
    ...(node.materialGroups ? { materialGroups: node.materialGroups.map(group => ({ ...group, materialIndex: materialBase + group.materialIndex })) } : {}),
  };
}

/** Use native export geometry, keeping the model and all source snapshots untouched. */
export function buildFederationFrame(candidate: FederationMilestone, day: string, mode: FederationFrameMode, input: FederationModelInput): FederationFrame {
  const milestone = readFederationMilestone(candidate);
  const timeline = federationAt(milestone, day);
  const rowBySource = new Map<string, FederationTimelineRow[]>();
  const rows = new Map<string, FederationFrameRow>();
  for (const row of timeline) {
    if (!selectedFor(row, mode)) {
      rows.set(row.member.id, { ...row, geometry: "outside-date-filter", nodeIds: [] });
      continue;
    }
    const group = rowBySource.get(row.member.sourceId) ?? [];
    group.push(row);
    rowBySource.set(row.member.sourceId, group);
  }
  const nodes: ExportMeshNode[] = [], materials: ExportMaterial[] = [], warnings: string[] = [];
  const min: Triple = [Infinity, Infinity, Infinity], max: Triple = [-Infinity, -Infinity, -Infinity];
  let triangles = 0, vertices = 0, missing = 0, planned = 0, noProvider = 0;
  const kinds = new Set<string>();
  for (const source of milestone.plan.sources) {
    const entries = rowBySource.get(source.id);
    if (!entries) continue;
    const model = reopenFederationSource(input, source);
    if (!model) {
      warnings.push(`Pinned source ${source.id} is unavailable. No geometry from it was shown.`);
      for (const row of entries) rows.set(row.member.id, { ...row, geometry: "source-unavailable", nodeIds: [] });
      continue;
    }
    const scene = extractExportScene(model, { kind: "elements", ids: entries.map((entry) => asElementId(entry.member.elementId)) }, { detail: "coarse", centerAtOrigin: false, separatePartMaterials: true });
    const materialBase = materials.length;
    materials.push(...scene.materials.map((material, index) => ({ ...material, id: `${source.id}:${index}` })));
    warnings.push(...scene.warnings.map((warning) => `${source.id}: ${warning}`));
    planned += scene.skipped.planned;
    noProvider += scene.skipped.noProvider;
    for (const kind of scene.skipped.noProviderKinds) kinds.add(kind);
    const byElement = new Map(entries.map((entry) => [entry.member.elementId, entry]));
    const nodeIdsByMember = new Map<string, string[]>();
    for (const node of scene.nodes) {
      const row = byElement.get(node.id);
      if (!row) throw new FederationError(`Unexpected native mesh node ${node.id} from ${source.id}.`);
      const these = nodeIdsByMember.get(row.member.id) ?? [];
      const placed = placeNode(node, `federation/${row.member.id}/${these.length}`, row.member, source, materialBase);
      these.push(placed.id);
      nodeIdsByMember.set(row.member.id, these);
      vertices += placed.positions.length / 3;
      triangles += placed.indices.length / 3;
      if (vertices > 5_000_000) throw new FederationError("This coordination frame is too large. Review fewer models or members at once.");
      for (let i = 0; i < placed.positions.length; i += 3) {
        for (const axis of [0, 1, 2] as const) {
          const value = placed.positions[i + axis]!;
          if (!Number.isFinite(value)) throw new FederationError(`Invalid geometry for ${row.member.id}.`);
          min[axis] = Math.min(min[axis], value);
          max[axis] = Math.max(max[axis], value);
        }
      }
      nodes.push(placed);
    }
    for (const row of entries) {
      const ids = nodeIdsByMember.get(row.member.id) ?? [];
      if (ids.length === 0) {
        missing++;
        warnings.push(`${row.member.id}: the model supplied no 3D geometry for the selected element.`);
      }
      rows.set(row.member.id, { ...row, geometry: ids.length > 0 ? "included" : "no-3d-geometry", nodeIds: ids });
    }
  }
  const scene: ExportMeshScene = {
    nodes, materials, warnings, triangleCount: triangles, vertexCount: vertices, centered: false,
    boundsMm: nodes.length > 0 ? { min, max } : null,
    skipped: { planned, noGeometry: missing, noProvider, noProviderKinds: [...kinds].sort() },
  };
  return { format: "mutiny-federation-frame/v1", milestoneSha256: milestone.sha256, frameId: milestone.plan.frameId, date: day, mode,
    sources: milestone.plan.sources, rows: timeline.map((row) => rows.get(row.member.id)!), scene };
}

export function exportFederationFrame(frame: FederationFrame): { readonly glb: Uint8Array; readonly manifest: string } {
  if (frame.scene.nodes.length === 0) throw new FederationError("No geometry is visible in this frame. Review the date and source availability first.");
  const { scene, ...record } = frame;
  const glb = writeGlb(scene);
  const manifest = canonicalize({ ...record, glbSha256: sha256HexOf(glb), vertices: scene.vertexCount, triangles: scene.triangleCount,
    boundsMm: scene.boundsMm, warnings: scene.warnings });
  return { glb, manifest: `${manifest}\n` };
}

/** Offer activities from the exact selected model snapshots, without writing or guessing dates. */
export function federationActivitiesFromNativeStages(milestone: FederationMilestone, input: FederationModelInput): {
  readonly activities: readonly FederationActivity[]; readonly unread: readonly { readonly memberId: string; readonly reason: string }[];
} {
  const { plan } = readFederationMilestone(milestone);
  const snapshots = new Map(plan.sources.map((source) => [source.id, reopenFederationSource(input, source)]));
  const membersByActivity = new Map<string, { first: Omit<FederationActivity, "memberIds">; members: string[] }>();
  const unread: { memberId: string; reason: string }[] = [];
  for (const member of plan.members) {
    const model = snapshots.get(member.sourceId);
    const element = model?.elements[member.elementId];
    if (!model || !element || ("deleted" in element && element.deleted)) {
      unread.push({ memberId: member.id, reason: "The pinned model or member is unavailable." });
      continue;
    }
    const stageId = constructionStageIdOf(element);
    const stage = stageId === null ? undefined : model.elements[stageId];
    const start = isConstructionStage(stage) ? stage.stage.plannedStart?.slice(0, 10) : undefined;
    const finish = isConstructionStage(stage) ? stage.stage.plannedFinish?.slice(0, 10) : undefined;
    if (!isConstructionStage(stage) || !start || !finish || !isFederationDate(start) || !isFederationDate(finish) || start > finish) {
      unread.push({ memberId: member.id, reason: "The member has no construction stage with both planned dates." });
      continue;
    }
    const key = canonicalize([member.sourceId, stage.id]);
    const group = membersByActivity.get(key) ?? { first: { id: `stage-${sha256HexOf(key)}`, title: stage.stage.name, start, finish }, members: [] };
    group.members.push(member.id);
    membersByActivity.set(key, group);
  }
  return { activities: [...membersByActivity.values()].map(({ first, members }) => ({ ...first, memberIds: members })), unread };
}
