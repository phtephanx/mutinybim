import { refuse, registerEditHook } from "../command-core";
import { decidingUndo } from "../elements/feature";
import type { PartTypeDefinition } from "../parts";
import type { BimElement, ElementId } from "../types";
import { PROJECT_LAYER_SET_ENTRY_TYPE, PROJECT_MATERIAL_ENTRY_TYPE } from "./project";
import { allMaterials, materialIn } from "./registry";

/**
 * Writers name only materials that exist (every command's `finish` runs this
 * hook over the records it touched):
 *
 * - a part type's body (a primitive's or a modeled feature's `material`)
 *   names a material in force: an add-on's (by id, name or alias) or the
 *   model's own project material (`project.<word>`);
 * - a project layer set's layers name materials in force;
 * - a project material's id is not an add-on's material id.
 *
 * Only a reference a record did not carry before is checked, so a stored
 * record that names a material from an add-on this host doesn't load still
 * round-trips. Undo restores stored records exactly and is decided with no
 * gates.
 */

type Elements = Readonly<Record<string, BimElement>>;

const NO_REFS: readonly string[] = [];

function partBodyMaterials(def: PartTypeDefinition): readonly string[] {
  const out: string[] = [];
  for (const g of def.geometry) if (typeof g.material === "string") out.push(g.material);
  const model = def.model;
  if (model && "features" in model && Array.isArray(model.features)) {
    for (const f of model.features as readonly unknown[]) {
      if (typeof f === "object" && f !== null && "material" in f && typeof f.material === "string") out.push(f.material);
    }
  }
  return out.length > 0 ? out : NO_REFS;
}

function layerMaterials(el: BimElement | undefined): readonly string[] {
  if (el?.kind !== "service_catalog") return NO_REFS;
  const entry: object = el.entry;
  if (!("type" in entry) || entry.type !== PROJECT_LAYER_SET_ENTRY_TYPE || !("layers" in entry) || !Array.isArray(entry.layers)) return NO_REFS;
  const out: string[] = [];
  for (const l of entry.layers as readonly unknown[]) {
    if (typeof l === "object" && l !== null && "materialId" in l && typeof l.materialId === "string") out.push(l.materialId);
  }
  return out;
}

const unknownMaterial = (ref: string) =>
  `"${ref}" is not a material in this model. Name a material by its id (list them with rendering.materials), or save it first as a project material (rendering.defineMaterial)`;

function checkPartBodies(working: Elements, next: Extract<BimElement, { kind: "part_type" }>, prior: BimElement | undefined): void {
  const refs = partBodyMaterials(next.definition);
  if (refs.length === 0) return;
  const before = new Set(prior?.kind === "part_type" ? partBodyMaterials(prior.definition) : NO_REFS);
  for (const ref of refs) {
    if (before.has(ref) || materialIn(working, ref)) continue;
    const name = `${next.definition.familyName} ${next.definition.typeName}`.trim() || next.id;
    refuse("invalid_value", `${name}: its body material ${unknownMaterial(ref)}`, [next.id]);
  }
}

function checkProjectRecord(working: Elements, next: Extract<BimElement, { kind: "service_catalog" }>, prior: BimElement | undefined): void {
  const entry: object = next.entry;
  const type = "type" in entry ? entry.type : undefined;
  if (type === PROJECT_MATERIAL_ENTRY_TYPE) {
    const id = "id" in entry && typeof entry.id === "string" ? entry.id : "";
    const lower = id.toLowerCase();
    if (lower && allMaterials().some((m) => m.id.toLowerCase() === lower)) {
      refuse("already_exists", `${id} is already an add-on's material: use it as it is, or give the project material another id`, [next.id]);
    }
    return;
  }
  if (type !== PROJECT_LAYER_SET_ENTRY_TYPE) return;
  const before = new Set(layerMaterials(prior));
  const id = "id" in entry && typeof entry.id === "string" ? entry.id : next.id;
  layerMaterials(next).forEach((ref, i) => {
    if (before.has(ref) || materialIn(working, ref)) return;
    refuse("invalid_value", `Layer set ${id}, layer ${i + 1}: ${unknownMaterial(ref)}`, [next.id]);
  });
}

function checkTouched(base: Elements, working: Elements, touchedIds: readonly ElementId[]): void {
  if (decidingUndo()) return;
  for (const id of touchedIds) {
    const next = working[id];
    if (next?.kind === "part_type") checkPartBodies(working, next, base[id]);
    else if (next?.kind === "service_catalog") checkProjectRecord(working, next, base[id]);
  }
}

registerEditHook("materials", (base, working, touchedIds) => {
  checkTouched(base.elements, working, touchedIds);
});
