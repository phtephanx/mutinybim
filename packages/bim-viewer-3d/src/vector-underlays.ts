import * as THREE from "three";
import { isLineSegments } from "./scene-objects";
import {
  allUnderlays,
  underlayWorldGeometry,
  type BimElement,
  type DrawingUnderlay,
  type UnderlayColorMode,
} from "@permitzip/bim-kernel";
import { kernelToScene } from "./coords";

export interface VectorUnderlayBatch {
  readonly underlayId: string;
  readonly name: string;
  readonly segmentCount: number;
  readonly positions: Float32Array;
  readonly colors: Float32Array;
  readonly opacity: number;
  readonly foreground: boolean;
}

function hexToRgb01(hex: string | undefined, fallback: readonly [number, number, number]): readonly [number, number, number] {
  if (!hex || !/^#[0-9a-fA-F]{6}$/.test(hex)) return fallback;
  const r = Number.parseInt(hex.slice(1, 3), 16) / 255;
  const g = Number.parseInt(hex.slice(3, 5), 16) / 255;
  const b = Number.parseInt(hex.slice(5, 7), 16) / 255;
  return [r, g, b];
}

function resolveColor(hex: string | undefined, mode: UnderlayColorMode, ink: readonly [number, number, number]): readonly [number, number, number] {
  if (mode === "monochrome") return ink;
  if (mode === "halftone") {
    const base = hexToRgb01(hex, ink);
    // Soft architectural slate blend so 3D model geometry pops cleanly over CAD linework
    const slate: readonly [number, number, number] = [0.48, 0.54, 0.62];
    return [base[0] * 0.35 + slate[0] * 0.65, base[1] * 0.35 + slate[1] * 0.65, base[2] * 0.35 + slate[2] * 0.65];
  }
  return hexToRgb01(hex, ink);
}

/**
 * Build one GPU-friendly vertex-colored line batch per visible, calibrated
 * vector CAD/PDF underlay in 3D scene coordinates (metres, Y-up).
 *
 * View-only underlays (`viewOnlyId`) are omitted in 3D mode and included in
 * plan mode only when `activeViewId === u.viewOnlyId`.
 */
export function buildVectorUnderlayBatches(
  elements: Readonly<Record<string, BimElement>>,
  opts: {
    readonly mode: "3d" | "plan";
    readonly activeViewId?: string | null;
    readonly inkColorHex?: string;
    readonly hidden?: (id: string) => boolean;
  },
): readonly VectorUnderlayBatch[] {
  const underlays = allUnderlays(elements);
  if (underlays.length === 0) return [];
  const ink = hexToRgb01(opts.inkColorHex, [0.28, 0.33, 0.42]);
  const batches: VectorUnderlayBatch[] = [];

  for (const u of underlays) {
    if (u.hidden || !u.vectors || u.vectors.segments.length === 0) continue;
    if (opts.hidden?.(u.id)) continue;
    if (u.viewOnlyId) {
      if (opts.mode === "3d") continue;
      if (opts.activeViewId && u.viewOnlyId !== opts.activeViewId) continue;
    }
    const world = underlayWorldGeometry(elements, u);
    if (!world || world.segments.length === 0) continue;

    const count = world.segments.length;
    const positions = new Float32Array(count * 6);
    const colors = new Float32Array(count * 6);
    const colorMode: UnderlayColorMode = u.colorMode ?? "preserve";
    // Tiny lift (2 mm) on horizontal planes prevents Z-fighting with coincident floor slabs
    const liftMm = world.frame.orientation === "horizontal" ? 2 : 0;

    for (let i = 0; i < count; i++) {
      const seg = world.segments[i]!;
      const [ax, ay, az] = kernelToScene(seg.a.x, seg.a.y, seg.a.z + liftMm);
      const [bx, by, bz] = kernelToScene(seg.b.x, seg.b.y, seg.b.z + liftMm);
      const pOff = i * 6;
      positions[pOff] = ax;
      positions[pOff + 1] = ay;
      positions[pOff + 2] = az;
      positions[pOff + 3] = bx;
      positions[pOff + 4] = by;
      positions[pOff + 5] = bz;

      const [r, g, b] = resolveColor(seg.color, colorMode, ink);
      colors[pOff] = r;
      colors[pOff + 1] = g;
      colors[pOff + 2] = b;
      colors[pOff + 3] = r;
      colors[pOff + 4] = g;
      colors[pOff + 5] = b;
    }

    batches.push({
      underlayId: u.id,
      name: u.source.name,
      segmentCount: count,
      positions,
      colors,
      opacity: Math.max(0.1, Math.min(1, (u.opacityPct ?? 55) / 100)),
      foreground: u.displayMode === "foreground",
    });
  }
  return batches;
}

/** Materialize `VectorUnderlayBatch` items into Three.js `LineSegments` children under `root`. */
export function mountVectorUnderlays(root: THREE.Group, batches: readonly VectorUnderlayBatch[], foregroundRenderOrder: number, adapt: (material: THREE.LineBasicMaterial) => THREE.LineBasicMaterial = (m) => m): number {
  for (const child of [...root.children]) {
    root.remove(child);
    if (isLineSegments(child)) {
      child.geometry.dispose();
      const mat = child.material;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else mat.dispose();
    }
  }
  let totalSegments = 0;
  for (const batch of batches) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(batch.positions, 3));
    geometry.setAttribute("color", new THREE.BufferAttribute(batch.colors, 3));
    const material = adapt(new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: batch.opacity,
      depthTest: !batch.foreground,
      depthWrite: false,
    }));
    const lines = new THREE.LineSegments(geometry, material);
    lines.name = `cad-underlay:${batch.underlayId}`;
    lines.renderOrder = batch.foreground ? foregroundRenderOrder : 1;
    lines.userData.underlayId = batch.underlayId;
    lines.userData.cadSegments = batch.segmentCount;
    root.add(lines);
    totalSegments += batch.segmentCount;
  }
  return totalSegments;
}

export type { DrawingUnderlay };
