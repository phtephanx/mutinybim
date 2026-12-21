import type { ExportMaterialGroup, ExportMeshNode, ExportMeshScene, ExportUnit } from "./mesh-scene";
import { GLB_COORDINATES, OBJ_COORDINATES, STL_COORDINATES, UNIT_SCALE_FROM_MM } from "./mesh-coordinates";

/**
 * Pure, zero-dependency, deterministic 3D mesh writers:
 * - glTF 2.0 Binary (`.glb`): metres, right-handed Y-up, named nodes, smooth/flat normals, PBR metallic-roughness materials
 *   with emission (`emissiveFactor`, plus `KHR_materials_emissive_strength` above an intensity of 1).
 * - Wavefront OBJ (`.obj`): named object groups (`o`), vertex normals (`vn`), configurable unit & up-axis.
 * - Binary STL (`.stl`): outward unit facet normals, configurable unit (default millimetres, Z-up).
 */

const UNIT_LABEL: Readonly<Record<ExportUnit, string>> = {
  mm: "millimeters",
  m: "meters",
  in: "inches",
  ft: "feet",
};

const MM_TO_M = UNIT_SCALE_FROM_MM[GLB_COORDINATES.unit];
const GLB_MAGIC = 0x46546c67; // "glTF"
const GLB_VERSION = 2;
const CHUNK_JSON = 0x4e4f534a; // "JSON"
const CHUNK_BIN = 0x004e4942; // "BIN\0"
/** glTF extension for emission brighter than `emissiveFactor`'s [0, 1] range (an `emissiveIntensity` above 1). */
const KHR_EMISSIVE_STRENGTH = "KHR_materials_emissive_strength";

function pad4(n: number): number {
  return (n + 3) & ~3;
}

function cleanName(raw: string): string {
  return raw.replace(/[\r\n\t]+/g, " ").trim() || "Object";
}

function cleanObjGroupName(raw: string): string {
  return raw.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "") || "Object";
}

function formatFloat(n: number, decimals = 6): string {
  const s = n.toFixed(decimals);
  if (Number(s) === 0) return "0";
  // Trim trailing fractional zeros while keeping clean formatting
  return s.includes(".") ? s.replace(/\.?0+$/, "") || "0" : s;
}

/**
 * Serialize an `ExportMeshScene` to a glTF 2.0 Binary (`.glb`) buffer.
 * Coordinates transform from kernel millimetres (Z-up) to glTF metres (Y-up):
 * `(x, y, z)_mm -> (x * 0.001, z * 0.001, -y * 0.001)_m` (proper right-handed rotation, det = +1).
 */
export function writeGlb(scene: ExportMeshScene): Uint8Array {
  const binParts: Uint8Array[] = [];
  let binOffset = 0;

  const appendBin = (bytes: Uint8Array): { byteOffset: number; byteLength: number } => {
    const byteOffset = binOffset;
    const byteLength = bytes.byteLength;
    binParts.push(bytes);
    const padded = pad4(byteLength);
    if (padded > byteLength) {
      binParts.push(new Uint8Array(padded - byteLength));
    }
    binOffset += padded;
    return { byteOffset, byteLength };
  };

  interface GltfBufferView {
    buffer: number;
    byteOffset: number;
    byteLength: number;
    target?: number;
  }
  interface GltfAccessor {
    bufferView: number;
    byteOffset?: number;
    componentType: number;
    count: number;
    type: "SCALAR" | "VEC3";
    min?: number[];
    max?: number[];
  }
  interface GltfMesh {
    name: string;
    primitives: Array<{
      attributes: { POSITION: number; NORMAL: number };
      indices: number;
      material: number;
      mode: number;
    }>;
  }
  interface GltfNode {
    name: string;
    mesh: number;
    extras: { mutinybimId: string; kind: string };
  }

  const bufferViews: GltfBufferView[] = [];
  const accessors: GltfAccessor[] = [];
  const meshes: GltfMesh[] = [];
  const nodes: GltfNode[] = [];

  // Rebase each material's vertices locally. Sharing the whole node's
  // position accessor would duplicate vertices in readers that flatten primitives.
  const primitive = (node: ExportMeshNode, group: ExportMaterialGroup): GltfMesh["primitives"][number] => {
    const { vertexStart, vertexCount: vCount, indexStart, indexCount: iCount } = group;
    const positions = node.positions.subarray(vertexStart * 3);
    const normals = node.normals.subarray(vertexStart * 3);

    // 1. Positions in metres, Y-up
    const posBuf = new ArrayBuffer(vCount * 3 * 4);
    const posView = new DataView(posBuf);
    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;

    for (let i = 0; i < vCount; i++) {
      const kx = positions[i * 3] ?? 0;
      const ky = positions[i * 3 + 1] ?? 0;
      const kz = positions[i * 3 + 2] ?? 0;
      const gx = kx * MM_TO_M;
      const gy = kz * MM_TO_M;
      const gz = -ky * MM_TO_M;
      posView.setFloat32(i * 12, gx, true);
      posView.setFloat32(i * 12 + 4, gy, true);
      posView.setFloat32(i * 12 + 8, gz, true);
      if (gx < minX) minX = gx;
      if (gy < minY) minY = gy;
      if (gz < minZ) minZ = gz;
      if (gx > maxX) maxX = gx;
      if (gy > maxY) maxY = gy;
      if (gz > maxZ) maxZ = gz;
    }
    const posSpan = appendBin(new Uint8Array(posBuf));
    const posBvIdx = bufferViews.length;
    bufferViews.push({ buffer: 0, byteOffset: posSpan.byteOffset, byteLength: posSpan.byteLength, target: 34962 });
    const posAccIdx = accessors.length;
    accessors.push({
      bufferView: posBvIdx,
      componentType: 5126, // FLOAT
      count: vCount,
      type: "VEC3",
      min: [minX, minY, minZ],
      max: [maxX, maxY, maxZ],
    });

    // 2. Normals in Y-up
    const nrmBuf = new ArrayBuffer(vCount * 3 * 4);
    const nrmView = new DataView(nrmBuf);
    for (let i = 0; i < vCount; i++) {
      const knx = normals[i * 3] ?? 0;
      const kny = normals[i * 3 + 1] ?? 0;
      const knz = normals[i * 3 + 2] ?? 1;
      const gnx = knx;
      const gny = knz;
      const gnz = -kny;
      const len = Math.hypot(gnx, gny, gnz) || 1;
      nrmView.setFloat32(i * 12, gnx / len, true);
      nrmView.setFloat32(i * 12 + 4, gny / len, true);
      nrmView.setFloat32(i * 12 + 8, gnz / len, true);
    }
    const nrmSpan = appendBin(new Uint8Array(nrmBuf));
    const nrmBvIdx = bufferViews.length;
    bufferViews.push({ buffer: 0, byteOffset: nrmSpan.byteOffset, byteLength: nrmSpan.byteLength, target: 34962 });
    const nrmAccIdx = accessors.length;
    accessors.push({
      bufferView: nrmBvIdx,
      componentType: 5126, // FLOAT
      count: vCount,
      type: "VEC3",
    });

    // 3. Indices (UNSIGNED_SHORT when <= 65534 vertices, else UNSIGNED_INT)
    const useUint16 = vCount <= 65534;
    const idxBuf = new ArrayBuffer(iCount * (useUint16 ? 2 : 4));
    const idxView = new DataView(idxBuf);
    if (useUint16) {
      for (let i = 0; i < iCount; i++) idxView.setUint16(i * 2, node.indices[indexStart + i]! - vertexStart, true);
    } else {
      for (let i = 0; i < iCount; i++) idxView.setUint32(i * 4, node.indices[indexStart + i]! - vertexStart, true);
    }
    const idxSpan = appendBin(new Uint8Array(idxBuf));
    const idxBvIdx = bufferViews.length;
    bufferViews.push({ buffer: 0, byteOffset: idxSpan.byteOffset, byteLength: idxSpan.byteLength, target: 34963 });
    const idxAccIdx = accessors.length;
    accessors.push({
      bufferView: idxBvIdx,
      componentType: useUint16 ? 5123 : 5125,
      count: iCount,
      type: "SCALAR",
    });

    return {
      attributes: { POSITION: posAccIdx, NORMAL: nrmAccIdx },
      indices: idxAccIdx,
      material: group.materialIndex,
      mode: 4, // TRIANGLES
    };
  };

  for (const node of scene.nodes) {
    const vertexCount = Math.floor(node.positions.length / 3);
    if (vertexCount < 3 || node.indices.length < 3) continue;
    const groups = node.materialGroups ?? [{
      materialIndex: node.materialIndex, vertexStart: 0, vertexCount, indexStart: 0, indexCount: node.indices.length,
    }];
    const meshIdx = meshes.length;
    const name = cleanName(node.name);
    meshes.push({ name, primitives: groups.map(group => primitive(node, group)) });
    nodes.push({
      name,
      mesh: meshIdx,
      extras: { mutinybimId: node.id, kind: node.kind },
    });
  }

  let emissiveStrengthUsed = false;
  const materials = scene.materials.map((m) => {
    const strength = m.emissiveFactor && m.emissiveStrength !== undefined && Number.isFinite(m.emissiveStrength) && m.emissiveStrength > 1 ? m.emissiveStrength : undefined;
    if (strength !== undefined) emissiveStrengthUsed = true;
    return {
      name: cleanName(m.name),
      pbrMetallicRoughness: {
        baseColorFactor: [...m.baseColorFactor],
        metallicFactor: m.metallicFactor,
        roughnessFactor: m.roughnessFactor,
      },
      ...(m.emissiveFactor ? { emissiveFactor: [...m.emissiveFactor] } : {}),
      ...(strength !== undefined ? { extensions: { [KHR_EMISSIVE_STRENGTH]: { emissiveStrength: strength } } } : {}),
      doubleSided: m.doubleSided,
      ...(m.alphaMode === "BLEND" ? { alphaMode: "BLEND" } : {}),
    };
  });

  const gltf: Record<string, unknown> = {
    asset: {
      version: "2.0",
      generator: "MutinyBIM",
    },
    ...(emissiveStrengthUsed ? { extensionsUsed: [KHR_EMISSIVE_STRENGTH] } : {}),
    scene: 0,
    scenes: [
      {
        name: "MutinyBIM Export",
        nodes: nodes.map((_, i) => i),
      },
    ],
    ...(nodes.length > 0 ? { nodes } : {}),
    ...(meshes.length > 0 ? { meshes } : {}),
    ...(materials.length > 0 ? { materials } : {}),
    ...(accessors.length > 0 ? { accessors } : {}),
    ...(bufferViews.length > 0 ? { bufferViews } : {}),
    ...(binOffset > 0 ? { buffers: [{ byteLength: binOffset }] } : {}),
  };

  const jsonRaw = new TextEncoder().encode(JSON.stringify(gltf));
  const jsonPaddedLen = pad4(jsonRaw.byteLength);
  const hasBin = binOffset > 0;
  const totalLength = 12 + 8 + jsonPaddedLen + (hasBin ? 8 + binOffset : 0);

  const out = new Uint8Array(totalLength);
  const header = new DataView(out.buffer);

  // GLB Header
  header.setUint32(0, GLB_MAGIC, true);
  header.setUint32(4, GLB_VERSION, true);
  header.setUint32(8, totalLength, true);

  // Chunk 0: JSON
  header.setUint32(12, jsonPaddedLen, true);
  header.setUint32(16, CHUNK_JSON, true);
  out.set(jsonRaw, 20);
  for (let i = jsonRaw.byteLength; i < jsonPaddedLen; i++) out[20 + i] = 0x20; // ASCII space padding

  // Chunk 1: BIN
  if (hasBin) {
    const binChunkStart = 20 + jsonPaddedLen;
    header.setUint32(binChunkStart, binOffset, true);
    header.setUint32(binChunkStart + 4, CHUNK_BIN, true);
    let cursor = binChunkStart + 8;
    for (const part of binParts) {
      out.set(part, cursor);
      cursor += part.byteLength;
    }
  }

  return out;
}

export interface ObjWriteOptions {
  /** Linear unit for exported coordinates (default `"m"`). */
  readonly unit?: ExportUnit;
  /** Up-axis convention: `"y"` (default, matches glTF/Blender/SketchUp) or `"z"` (CAD). */
  readonly upAxis?: "y" | "z";
}

/** Serialize an `ExportMeshScene` to Wavefront OBJ text bytes. */
export function writeObj(scene: ExportMeshScene, options: ObjWriteOptions = {}): Uint8Array {
  const unit = options.unit ?? OBJ_COORDINATES.unit;
  const upAxis = options.upAxis ?? OBJ_COORDINATES.upAxis;
  const scale = UNIT_SCALE_FROM_MM[unit];

  const lines: string[] = [
    "# MutinyBIM Wavefront OBJ export",
    `# Units: ${UNIT_LABEL[unit]}`,
    `# Up-axis: ${upAxis.toUpperCase()}`,
    `# Objects: ${scene.nodes.length}, Triangles: ${scene.triangleCount}`,
  ];

  let vertexOffset = 1;
  const seenNames = new Map<string, number>();

  for (const node of scene.nodes) {
    const vCount = Math.floor(node.positions.length / 3);
    const iCount = node.indices.length;
    if (vCount < 3 || iCount < 3) continue;

    const baseName = cleanObjGroupName(node.name);
    const count = (seenNames.get(baseName) ?? 0) + 1;
    seenNames.set(baseName, count);
    const groupName = count === 1 ? baseName : `${baseName}_${count}`;
    lines.push(`o ${groupName}`);

    // Six places in metres can collapse neighbouring vertices in a fine
    // tessellation. Keep more digits for positions than for unit normals.
    for (let i = 0; i < vCount; i++) {
      const kx = (node.positions[i * 3] ?? 0) * scale;
      const ky = (node.positions[i * 3 + 1] ?? 0) * scale;
      const kz = (node.positions[i * 3 + 2] ?? 0) * scale;
      if (upAxis === "y") {
        lines.push(`v ${formatFloat(kx, 12)} ${formatFloat(kz, 12)} ${formatFloat(-ky, 12)}`);
      } else {
        lines.push(`v ${formatFloat(kx, 12)} ${formatFloat(ky, 12)} ${formatFloat(kz, 12)}`);
      }
    }

    for (let i = 0; i < vCount; i++) {
      const knx = node.normals[i * 3] ?? 0;
      const kny = node.normals[i * 3 + 1] ?? 0;
      const knz = node.normals[i * 3 + 2] ?? 1;
      if (upAxis === "y") {
        lines.push(`vn ${formatFloat(knx)} ${formatFloat(knz)} ${formatFloat(-kny)}`);
      } else {
        lines.push(`vn ${formatFloat(knx)} ${formatFloat(kny)} ${formatFloat(knz)}`);
      }
    }

    for (let i = 0; i < iCount; i += 3) {
      const a = (node.indices[i] ?? 0) + vertexOffset;
      const b = (node.indices[i + 1] ?? 0) + vertexOffset;
      const c = (node.indices[i + 2] ?? 0) + vertexOffset;
      lines.push(`f ${a}//${a} ${b}//${b} ${c}//${c}`);
    }

    vertexOffset += vCount;
  }

  return new TextEncoder().encode(`${lines.join("\n")}\n`);
}

export interface StlWriteOptions {
  /** Linear unit for exported coordinates (default `"mm"`). */
  readonly unit?: ExportUnit;
}

/** Serialize an `ExportMeshScene` to a Binary STL buffer (Z-up, outward facet normals). */
export function writeStl(scene: ExportMeshScene, options: StlWriteOptions = {}): Uint8Array {
  const unit = options.unit ?? STL_COORDINATES.unit;
  const scale = UNIT_SCALE_FROM_MM[unit];

  let totalTris = 0;
  for (const node of scene.nodes) totalTris += Math.floor(node.indices.length / 3);

  const buf = new ArrayBuffer(84 + totalTris * 50);
  const bytes = new Uint8Array(buf);
  const view = new DataView(buf);

  const headerText = `MutinyBIM Binary STL (${UNIT_LABEL[unit]}, Z-up)`;
  const encoded = new TextEncoder().encode(headerText.slice(0, 80));
  bytes.set(encoded, 0);
  view.setUint32(80, totalTris, true);

  let offset = 84;
  for (const node of scene.nodes) {
    const pos = node.positions;
    const idx = node.indices;
    const triCount = Math.floor(idx.length / 3);
    for (let t = 0; t < triCount; t++) {
      const i0 = (idx[t * 3] ?? 0) * 3;
      const i1 = (idx[t * 3 + 1] ?? 0) * 3;
      const i2 = (idx[t * 3 + 2] ?? 0) * 3;
      const ax = (pos[i0] ?? 0) * scale;
      const ay = (pos[i0 + 1] ?? 0) * scale;
      const az = (pos[i0 + 2] ?? 0) * scale;
      const bx = (pos[i1] ?? 0) * scale;
      const by = (pos[i1 + 1] ?? 0) * scale;
      const bz = (pos[i1 + 2] ?? 0) * scale;
      const cx = (pos[i2] ?? 0) * scale;
      const cy = (pos[i2 + 1] ?? 0) * scale;
      const cz = (pos[i2 + 2] ?? 0) * scale;

      const ux = bx - ax;
      const uy = by - ay;
      const uz = bz - az;
      const vx = cx - ax;
      const vy = cy - ay;
      const vz = cz - az;
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz);
      if (len > 1e-12) {
        nx /= len;
        ny /= len;
        nz /= len;
      } else {
        nx = 0;
        ny = 0;
        nz = 1;
      }

      view.setFloat32(offset, nx, true);
      view.setFloat32(offset + 4, ny, true);
      view.setFloat32(offset + 8, nz, true);
      view.setFloat32(offset + 12, ax, true);
      view.setFloat32(offset + 16, ay, true);
      view.setFloat32(offset + 20, az, true);
      view.setFloat32(offset + 24, bx, true);
      view.setFloat32(offset + 28, by, true);
      view.setFloat32(offset + 32, bz, true);
      view.setFloat32(offset + 36, cx, true);
      view.setFloat32(offset + 40, cy, true);
      view.setFloat32(offset + 44, cz, true);
      view.setUint16(offset + 48, 0, true);
      offset += 50;
    }
  }

  return bytes;
}
