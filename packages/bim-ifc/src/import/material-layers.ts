import type { ImportMaterialLayer, ImportMaterialLayers, ImportPoint } from "@permitzip/bim-kernel";
import type { StepFile, StepToken } from "../read";
import type { Frame } from "./geometry";

/**
 * A product's material layer build-up as its file gives it (`IfcMaterialLayerSetUsage`, or an
 * `IfcMaterialLayerSet` on the product or its type), in the importer's neutral words. Reads IFC2X3 and IFC4 alike:
 * the attributes IFC4 adds (a layer's `Category`) are read when they are there. Never decides what the layers
 * become: the kernel checks them against the element they land on (`bim-kernel/src/import/material-layers.ts`).
 */

const str = (t: StepToken | undefined): string | null =>
  !t ? null : t.kind === "string" ? t.value : t.kind === "typed" ? str(t.value) : null;
const num = (t: StepToken | undefined): number | null =>
  !t ? null : t.kind === "number" ? t.value : t.kind === "typed" ? num(t.value) : null;
const enumOf = (t: StepToken | undefined): string | null => (t?.kind === "enum" ? t.value.toUpperCase() : null);
const ref = (t: StepToken | undefined): number | null => (t?.kind === "ref" ? t.id : null);
const refs = (t: StepToken | undefined): number[] =>
  !t ? [] : t.kind === "ref" ? [t.id] : t.kind === "list" ? t.items.flatMap((i) => (i.kind === "ref" ? [i.id] : [])) : [];

/** Whether an associated material is a layer set or a usage of one: the ones this reads. */
export function isLayerMaterial(file: StepFile, id: number): boolean {
  const t = file.entities.get(id)?.type;
  return t === "IFCMATERIALLAYERSETUSAGE" || t === "IFCMATERIALLAYERSET";
}

const AXES: Readonly<Record<string, keyof Omit<Frame, "o">>> = { AXIS1: "x", AXIS2: "y", AXIS3: "z" };
const dot = (a: ImportPoint, b: ImportPoint): number => a.x * b.x + a.y * b.y + a.z * b.z;

/**
 * The build-up of material `id` (a usage or a set), `from` the product itself or its type. `frame` is the product's
 * placement in the plan frame and `body` the points of its body (each solid's corners at both ends), to say where
 * the layers start and how far the body reaches along them. `scale` turns file lengths into mm. Null when `id`
 * isn't a layer set or a usage of one.
 */
export function readMaterialLayers(
  file: StepFile,
  id: number,
  from: "occurrence" | "type",
  frame: Frame,
  body: readonly ImportPoint[],
  scale: number,
): ImportMaterialLayers | null {
  const m = file.entities.get(id);
  if (!m || !isLayerMaterial(file, id)) return null;
  const usage = m.type === "IFCMATERIALLAYERSETUSAGE" ? m : null;
  const set = usage ? file.entities.get(ref(usage.args[0]) ?? -1) : m;
  if (!set || set.type !== "IFCMATERIALLAYERSET") return { name: null, from, layers: [], usage: null, unread: "its layer set usage names no layer set" };
  const name = str(set.args[1])?.trim() || null;
  const layers: ImportMaterialLayer[] = [];
  let unread: string | undefined;
  for (const [i, layerId] of refs(set.args[0]).entries()) {
    const l = file.entities.get(layerId);
    if (!l || l.type !== "IFCMATERIALLAYER") {
      unread ??= `its layer ${i + 1} isn't a material layer`;
      continue;
    }
    const t = num(l.args[1]);
    if (t === null || !Number.isFinite(t) || t < 0) {
      unread ??= `its layer ${i + 1} has no thickness of 0 or more`;
      continue;
    }
    const materialId = ref(l.args[0]);
    const material = materialId !== null ? file.entities.get(materialId) : undefined;
    const materialName = material?.type === "IFCMATERIAL" ? str(material.args[0])?.trim() || null : null;
    // IFC4: Name, Description, Category, Priority follow IsVentilated.
    const category = str(l.args[5])?.trim();
    layers.push({
      material: materialName,
      // A named material is the same material wherever its name is; an unnamed one only where the file points at it.
      materialKey: materialName !== null ? `name:${materialName.toLowerCase()}` : material ? `#${material.id}` : `layer#${l.id}`,
      thicknessMm: t * scale,
      ...(enumOf(l.args[2]) === "T" ? { ventilated: true as const } : {}),
      ...(category ? { category } : {}),
    });
  }
  if (layers.length === 0 && !unread) unread = "its layer set has no layers";
  if (!usage) return { name, from, layers, usage: null, ...(unread ? { unread } : {}) };
  const direction = enumOf(usage.args[1]) ?? "";
  const sense = enumOf(usage.args[2]) === "NEGATIVE" ? -1 : enumOf(usage.args[2]) === "POSITIVE" ? 1 : null;
  const offset = num(usage.args[3]);
  const axis = AXES[direction];
  if (!axis || sense === null || offset === null || !Number.isFinite(offset)) {
    return { name, from, layers, usage: null, unread: unread ?? "its layer set usage doesn't say which way its layers run" };
  }
  const a = frame[axis];
  const len = Math.hypot(a.x, a.y, a.z);
  const towards = { x: (a.x / len) * sense, y: (a.y / len) * sense, z: (a.z / len) * sense };
  const offsetMm = offset * scale;
  // The first layer's outer face: the reference line, moved `offset` along the axis (whichever way the layers run).
  const startMm = dot(frame.o, towards) + offsetMm * sense;
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of body) {
    const d = dot(p, towards);
    lo = Math.min(lo, d);
    hi = Math.max(hi, d);
  }
  return {
    name,
    from,
    layers,
    usage: { direction, sense, offsetMm, towards, startMm, body: body.length > 0 ? { lo, hi } : null },
    ...(unread ? { unread } : {}),
  };
}
