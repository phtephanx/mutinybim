import type { LibraryEntry } from "./builtin";
import type { Dim, PartConnector, PartPrimitive, PartTypeDefinition } from "../parts";
import type { ClearanceFace } from "../part-model/clearance";

/** A manufacturer option is a new type. Never overwrite a pinned type under
 * the same ID. Only use existing parameter, solid and clearance records so
 * the same definition works in the browser, scripts, schedules and export. */
export interface ProductOption {
  manufacturer: string;
  model: string;
  sheet: string;
  reference: string;
  material: string;
  geometry: PartPrimitive[];
  connectors?: PartConnector[];
  values?: PartTypeDefinition["typeValues"];
  /** Project working allowance in mm, separate from manufacturer dimensions. */
  access?: [ClearanceFace, number];
  /** Only offer the listed sizes for the same body and connection layout. */
  /** Keep the generic option visible for a different rating or mounting. */
  retainBase?: boolean;
  /** The number after the @ in its id. A changed definition takes the next one, so a pinned type keeps its own. Absent: 1. */
  version?: number;
  sizes?: { param: string; mm: number[] };
}

export function productOption(base: LibraryEntry, option: ProductOption): LibraryEntry {
  const d = base.definition;
  const { manufacturer, model, reference, material, geometry, access, sizes } = option;
  const typeParams = d.typeParams.slice();
  const typeValues = { ...d.typeValues, ...option.values };
  const field = (name: string, label: string, value: string) => {
    if (!typeParams.some(p => p.name === name)) typeParams.push({ name, label, kind: "text" });
    typeValues[name] = value;
  };
  field("manufacturer", "Manufacturer", manufacturer);
  field("model_number", "Model / series", model);
  field("cut_sheet", "Manufacturer literature", option.sheet);
  field("reference_type", "Original library type", base.id);
  field("reference_notes", "Dimensional basis", reference);
  field("material_id", "Primary material", material);
  if (typeValues.model === "Generic") typeValues.model = model;
  if (option.retainBase) field("retain_base", "Show original alternative", "yes");
  if (sizes) {
    field("size_parameter", "Size parameter", sizes.param);
    field("size_options_mm", "Available sizes (mm)", sizes.mm.join(","));
  }
  const clearances = d.clearances?.slice() ?? [];
  if (access) {
    typeParams.push({ name: "service_depth", kind: "length", unit: "mm", label: "Project service allowance", min: 25, max: 6000 });
    typeValues.service_depth = access[1];
    clearances.push({ id: "project_access", name: "Project service allowance", purpose: "service_access", face: access[0], depth: { param: "service_depth" } });
  }
  const key = (manufacturer + "-" + model).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/-$/, "");
  return {
    id: base.id.replace(/@\d+$/, "-" + key + "@" + (option.version ?? 1)),
    definition: {
      ...d, typeName: manufacturer + " " + model, typeParams, typeValues, geometry,
      connectors: option.connectors ?? d.connectors,
      ...(clearances.length ? { clearances } : {}),
      description: reference,
    },
  };
}

/** Primitives use local millimetres. Keep material ids on individual solids. */
export function productBody() {
  const geometry: PartPrimitive[] = [];
  function box(material: string, x: Dim, y: Dim, z: Dim, w: Dim, d: Dim, h: Dim) {
    geometry.push({ kind: "box", center: [x, y, z], size: [w, d, h], material });
  }
  function cylinder(material: string, x: Dim, y: Dim, z: Dim, radius: Dim, height: Dim, axis: "x" | "y" | "z" = "z") {
    geometry.push({ kind: "cylinder", center: [x, y, z], radius, height, axis, material });
  }
  function oval(material: string, x: number, y: number, z: number, w: number, d: number, height: number) {
    const profile = Array.from({ length: 48 }, (_, i): [number, number] => {
      const angle = Math.PI * i / 24;
      return [x + w / 2 * Math.cos(angle), y + d / 2 * Math.sin(angle)];
    });
    geometry.push({ kind: "extrusion", profile, z, height, material });
  }
  return { geometry, box, cylinder, oval };
}
