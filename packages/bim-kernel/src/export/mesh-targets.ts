import { GLB_COORDINATES, OBJ_COORDINATES, STL_COORDINATES } from "./mesh-coordinates";
import type { MeshArtifactManifest } from "./mesh-manifest";
import { extractExportScene, type CollectedExportMeshScene, type ExportDetail, type ExportMeshOptions, type ExportMeshScene, type ExportUnit } from "./mesh-scene";
import { writeGlb, writeObj, writeStl } from "./mesh-writers";
import { registerBuiltinExportTarget, type ExportScope, type ExportTargetDef, type ExportTargetInput, type ExportTargetOutput } from "./target-point";
import type { ModelState } from "../types";

/**
 * Built-in 3D mesh export targets registered on `EXPORT_TARGET_POINT`:
 * - `glb` (`.glb`, `model/gltf-binary`) — glTF 2.0 binary with PBR materials and vertex normals
 * - `obj` (`.obj`, `model/obj`) — Wavefront OBJ with named object groups and vertex normals
 * - `stl` (`.stl`, `model/stl`) — Binary STL with outward facet normals
 *
 * Every writer supports `"model"`, `"level"`, and `"elements"` scopes (including
 * direct `part_type` ids) and produces deterministic bytes for identical inputs.
 */

export interface MeshTargetOutput extends ExportTargetOutput {
  readonly scene: ExportMeshScene;
  readonly meshManifest: MeshArtifactManifest;
}

function manifestFor(scene: CollectedExportMeshScene, coordinates: Pick<MeshArtifactManifest, "unit" | "upAxis">): MeshArtifactManifest {
  return { version: 1, ...coordinates, handedness: "right", ...scene.facts };
}

const VALID_DETAILS = new Set<ExportDetail>(["fine", "medium", "coarse"]);
const VALID_UNITS = new Set<ExportUnit>(["m", "mm", "in", "ft"]);

function parseMeshOptions(raw: Readonly<Record<string, unknown>> | undefined): ExportMeshOptions & { unit?: ExportUnit; upAxis?: "y" | "z" } {
  if (!raw) return {};
  const detail = typeof raw.detail === "string" && VALID_DETAILS.has(raw.detail as ExportDetail) ? (raw.detail as ExportDetail) : undefined;
  const centerAtOrigin = typeof raw.centerAtOrigin === "boolean" ? raw.centerAtOrigin : undefined;
  const creaseAngleDeg = typeof raw.creaseAngleDeg === "number" && Number.isFinite(raw.creaseAngleDeg) ? raw.creaseAngleDeg : undefined;
  const unit = typeof raw.unit === "string" && VALID_UNITS.has(raw.unit as ExportUnit) ? (raw.unit as ExportUnit) : undefined;
  const upAxis = raw.upAxis === "y" || raw.upAxis === "z" ? raw.upAxis : undefined;
  return {
    ...(detail !== undefined ? { detail } : {}),
    ...(centerAtOrigin !== undefined ? { centerAtOrigin } : {}),
    ...(creaseAngleDeg !== undefined ? { creaseAngleDeg } : {}),
    ...(unit !== undefined ? { unit } : {}),
    ...(upAxis !== undefined ? { upAxis } : {}),
  };
}

function defaultFileName(input: ExportTargetInput, extension: string, scene: ExportMeshScene): string {
  if (input.fileName?.trim()) {
    const trimmed = input.fileName.trim();
    return trimmed.toLowerCase().endsWith(extension) ? trimmed : `${trimmed}${extension}`;
  }
  const sanitize = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 80) || "export";
  if (input.scope.kind === "elements" && scene.nodes.length === 1 && scene.nodes[0]) {
    return `${sanitize(scene.nodes[0].name)}${extension}`;
  }
  if (input.scope.kind === "level") {
    const level = input.model.elements[input.scope.levelId];
    const levelName = level?.kind === "level" ? level.name : input.scope.levelId;
    return `${sanitize(input.project.number ?? input.project.name)}-${sanitize(levelName)}${extension}`;
  }
  return `${sanitize(input.project.number ?? input.project.name)}${extension}`;
}

function summaryFor(formatLabel: string, scene: ExportMeshScene): string {
  const objects = `${scene.nodes.length} object${scene.nodes.length === 1 ? "" : "s"}`;
  const tris = `${scene.triangleCount.toLocaleString("en-US")} triangle${scene.triangleCount === 1 ? "" : "s"}`;
  const mats = scene.materials.length > 0 ? `, ${scene.materials.length} material${scene.materials.length === 1 ? "" : "s"}` : "";
  const centered = scene.centered ? ", centered at origin" : "";
  const skippedParts: string[] = [];
  if (scene.skipped.planned > 0) skippedParts.push(`${scene.skipped.planned} planned`);
  if (scene.skipped.noGeometry > 0) skippedParts.push(`${scene.skipped.noGeometry} no geometry`);
  if (scene.skipped.noProvider > 0) skippedParts.push(`${scene.skipped.noProvider} no provider`);
  const skippedNote = skippedParts.length > 0 ? `; skipped ${skippedParts.join(", ")}` : "";
  const warnNote = scene.warnings.length > 0 ? `; ${scene.warnings.length} note${scene.warnings.length === 1 ? "" : "s"}` : "";
  return `${formatLabel}: ${objects}, ${tris}${mats}${centered}${skippedNote}${warnNote}`;
}

function countsFor(scene: ExportMeshScene): Readonly<Record<string, number>> {
  return {
    objects: scene.nodes.length,
    triangles: scene.triangleCount,
    vertices: scene.vertexCount,
    materials: scene.materials.length,
    ...(scene.skipped.planned > 0 ? { skipped_planned: scene.skipped.planned } : {}),
    ...(scene.skipped.noGeometry > 0 ? { skipped_no_geometry: scene.skipped.noGeometry } : {}),
    ...(scene.skipped.noProvider > 0 ? { skipped_no_provider: scene.skipped.noProvider } : {}),
  };
}

export const GLB_EXPORT_TARGET: ExportTargetDef<MeshTargetOutput> = {
  id: "glb",
  label: "glTF Binary (GLB)",
  extension: ".glb",
  mediaType: "model/gltf-binary",
  scopes: ["model", "level", "elements"],
  write: (input) => {
    const opts = parseMeshOptions(input.options);
    const scene = extractExportScene(input.model, input.scope, { ...opts, separatePartMaterials: true, float32Unit: GLB_COORDINATES.unit });
    const bytes = writeGlb(scene);
    return {
      bytes,
      fileName: defaultFileName(input, ".glb", scene),
      summary: summaryFor("glTF Binary (GLB)", scene),
      warnings: scene.warnings,
      counts: countsFor(scene),
      meshManifest: manifestFor(scene, GLB_COORDINATES),
      scene,
    };
  },
};

export const OBJ_EXPORT_TARGET: ExportTargetDef<MeshTargetOutput> = {
  id: "obj",
  label: "Wavefront OBJ",
  extension: ".obj",
  mediaType: "model/obj",
  scopes: ["model", "level", "elements"],
  write: (input) => {
    const opts = parseMeshOptions(input.options);
    const scene = extractExportScene(input.model, input.scope, { ...opts, doublePrecision: true });
    const coordinates = { unit: opts.unit ?? OBJ_COORDINATES.unit, upAxis: opts.upAxis ?? OBJ_COORDINATES.upAxis };
    const bytes = writeObj(scene, coordinates);
    return {
      bytes,
      fileName: defaultFileName(input, ".obj", scene),
      summary: summaryFor("Wavefront OBJ", scene),
      warnings: scene.warnings,
      counts: countsFor(scene),
      meshManifest: manifestFor(scene, coordinates),
      scene,
    };
  },
};

export const STL_EXPORT_TARGET: ExportTargetDef<MeshTargetOutput> = {
  id: "stl",
  label: "Binary STL",
  extension: ".stl",
  mediaType: "model/stl",
  scopes: ["model", "level", "elements"],
  write: (input) => {
    const opts = parseMeshOptions(input.options);
    const scene = extractExportScene(input.model, input.scope, { ...opts, float32Unit: opts.unit ?? STL_COORDINATES.unit });
    const coordinates = { ...STL_COORDINATES, unit: opts.unit ?? STL_COORDINATES.unit };
    const bytes = writeStl(scene, { unit: coordinates.unit });
    return {
      bytes,
      fileName: defaultFileName(input, ".stl", scene),
      summary: summaryFor("Binary STL", scene),
      warnings: scene.warnings,
      counts: countsFor(scene),
      meshManifest: manifestFor(scene, coordinates),
      scene,
    };
  },
};

/** Direct helper: export `scope` from `model` as a glTF 2.0 Binary (`.glb`) buffer. */
export function exportGlb(model: ModelState, scope: ExportScope = { kind: "model" }, options: ExportMeshOptions = {}): { readonly bytes: Uint8Array; readonly scene: ExportMeshScene } {
  const scene = extractExportScene(model, scope, { ...options, separatePartMaterials: true, float32Unit: GLB_COORDINATES.unit });
  return { bytes: writeGlb(scene), scene };
}

/** Direct helper: export `scope` from `model` as Wavefront OBJ (`.obj`) bytes. */
export function exportObj(
  model: ModelState,
  scope: ExportScope = { kind: "model" },
  options: ExportMeshOptions & { readonly unit?: ExportUnit; readonly upAxis?: "y" | "z" } = {},
): { readonly bytes: Uint8Array; readonly scene: ExportMeshScene } {
  const scene = extractExportScene(model, scope, { ...options, doublePrecision: true });
  return {
    bytes: writeObj(scene, {
      ...(options.unit !== undefined ? { unit: options.unit } : {}),
      ...(options.upAxis !== undefined ? { upAxis: options.upAxis } : {}),
    }),
    scene,
  };
}

/** Direct helper: export `scope` from `model` as Binary STL (`.stl`) bytes. */
export function exportStl(
  model: ModelState,
  scope: ExportScope = { kind: "model" },
  options: ExportMeshOptions & { readonly unit?: ExportUnit } = {},
): { readonly bytes: Uint8Array; readonly scene: ExportMeshScene } {
  const scene = extractExportScene(model, scope, { ...options, float32Unit: options.unit ?? STL_COORDINATES.unit });
  return {
    bytes: writeStl(scene, {
      ...(options.unit !== undefined ? { unit: options.unit } : {}),
    }),
    scene,
  };
}

registerBuiltinExportTarget(GLB_EXPORT_TARGET);
registerBuiltinExportTarget(OBJ_EXPORT_TARGET);
registerBuiltinExportTarget(STL_EXPORT_TARGET);
