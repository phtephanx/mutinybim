// SPDX-License-Identifier: Apache-2.0
import type { BimElement, FieldProvider, FieldWriter, LibraryRow, MeasureRuleDef, ScheduleColumnDef, ScheduleDefinitionV2 } from "@permitzip/bim-kernel";
import { ANCHOR_ASSEMBLY_CLASS, NOMINAL_STEEL_DENSITY_KG_M3, allAnchorFindings, plateNetVolumeMm3, readAnchorAssembly, rodProjectionMm } from "./anchorage";

/**
 * Fields, quantities and schedules of anchor assemblies. Every number here is
 * read from what was stored on the assembly or worked out from its geometry;
 * none is a capacity or a design value. Plate volume is its plan area times its
 * thickness less one hole per rod, and plate weight is that volume at steel's
 * nominal density (a physical constant, not a grade).
 *
 * Two schedules read the same assemblies: the Anchor Rod Schedule (diameter,
 * count, length, embedment, projection, marks, what it serves) and the Base
 * Plate Schedule (plate size, thickness, turn, hole size, volume and weight).
 */

type Field = NonNullable<FieldProvider["fields"]>[number];

const CLASSES = [ANCHOR_ASSEMBLY_CLASS] as const;
const locked = (reason: string): FieldWriter => ({ kind: "none", reason });
const FROM_VALUES = "Set it with anchorage.update, or edit the assembly's stored values.";
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const text = (el: BimElement, key: string): string | null => {
  const v = (el as { values?: Readonly<Record<string, unknown>> }).values?.[key];
  return typeof v === "string" && v.trim() !== "" ? v.trim() : null;
};

const length = (path: string, label: string, group: string, read: (el: BimElement) => number | null): Field => ({
  path, label, classes: CLASSES, valueType: "quantity", kind: "length", unit: "mm", writer: locked(FROM_VALUES), group, read: (el) => read(el),
});
const label = (path: string, name: string, group: string, read: (el: BimElement) => string | null): Field => ({
  path, label: name, classes: CLASSES, valueType: "text", writer: locked(FROM_VALUES), group, read: (el) => read(el),
});

/**
 * The geometry check's clean state. It says only that the plate, holes and rods
 * fit together and that what they name exists: the plate and rods are not
 * structurally checked (no bearing, plate bending or anchor capacity).
 */
export const GEOMETRY_OK = "Geometry OK";

export const ANCHOR_FIELD_PROVIDER: FieldProvider = {
  id: "struct.anchorage",
  fields: [
    length("plate.width", "Plate width", "Base plate", (el) => (el.kind === "component" ? num(el.size.x) : null)),
    length("plate.depth", "Plate depth", "Base plate", (el) => (el.kind === "component" ? num(el.size.y) : null)),
    length("plate.thickness", "Plate thickness", "Base plate", (el) => num(readAnchorAssembly(el)?.plateThicknessMm)),
    length("plate.hole_diameter", "Plate hole diameter", "Base plate", (el) => num(readAnchorAssembly(el)?.holeDiameterMm)),
    { path: "plate.rotation", label: "Plate rotation", classes: CLASSES, valueType: "quantity", kind: "angle", unit: "deg", writer: locked(FROM_VALUES), group: "Base plate", read: (el) => readAnchorAssembly(el)?.rotationDeg ?? null },
    { path: "plate.volume", label: "Plate volume (net of holes)", classes: CLASSES, valueType: "quantity", kind: "volume", unit: "m3", writer: locked("Geometry: plan area x thickness less the holes."), group: "Base plate", read: (el) => { const a = readAnchorAssembly(el); const v = a ? plateNetVolumeMm3(a) : null; return v === null ? null : v / 1e9; } },
    { path: "plate.weight", label: "Plate weight (nominal steel density)", classes: CLASSES, valueType: "quantity", kind: "mass", unit: "kg", writer: locked(`Geometry: plate volume x ${NOMINAL_STEEL_DENSITY_KG_M3} kg/m3.`), group: "Base plate", read: (el) => { const a = readAnchorAssembly(el); const v = a ? plateNetVolumeMm3(a) : null; return v === null ? null : (v / 1e9) * NOMINAL_STEEL_DENSITY_KG_M3; } },
    label("plate.material", "Plate material (label)", "Base plate", (el) => text(el, "struct.plate_material_label")),
    length("anchor.rod_diameter", "Rod diameter", "Anchor rods", (el) => num(readAnchorAssembly(el)?.rodDiameterMm)),
    { path: "anchor.rod_count", label: "Rod count", classes: CLASSES, valueType: "quantity", kind: "dimensionless", unit: "1", writer: locked("The number of listed rod coordinates."), group: "Anchor rods", read: (el) => { const a = readAnchorAssembly(el); return a?.rods ? a.rods.length : null; } },
    length("anchor.rod_length", "Rod length", "Anchor rods", (el) => num(readAnchorAssembly(el)?.rodLengthMm)),
    length("anchor.rod_embedment", "Rod embedment", "Anchor rods", (el) => num(readAnchorAssembly(el)?.rodEmbedmentMm)),
    length("anchor.rod_projection", "Rod projection above bearing surface", "Anchor rods", (el) => { const a = readAnchorAssembly(el); return a ? rodProjectionMm(a) : null; }),
    label("anchor.rod_mark", "Rod mark", "Anchor rods", (el) => text(el, "struct.rod_mark")),
    label("anchor.rod_material", "Rod material (label)", "Anchor rods", (el) => text(el, "struct.rod_material_label")),
    label("anchor.supported_column", "Supported column", "Anchor rods", (el) => text(el, "struct.supported_column_id")),
    label("anchor.supporting_element", "Pedestal or footing", "Anchor rods", (el) => text(el, "struct.supporting_element_id")),
    {
      path: "anchor.check", label: "Geometry check", classes: CLASSES, valueType: "text", writer: locked("Computed from the assembly's geometry and the elements it names. Geometry only: the plate and rods are not structurally checked."), group: "Checks",
      // The named column and support can be of any kind; their size and place are what a check reads.
      deps: { elementKinds: ["component", "column", "beam", "slab", "element_type"] },
      read: (el, ctx) => {
        const found = allAnchorFindings(el, ctx.elements);
        const errors = found.filter((f) => f.severity === "error").length;
        const warnings = found.length - errors;
        // Geometry only: never a structural pass for the plate or its rods.
        return errors === 0 && warnings === 0 ? GEOMETRY_OK : "Geometry: " + [errors > 0 ? `${errors} error${errors === 1 ? "" : "s"}` : null, warnings > 0 ? `${warnings} warning${warnings === 1 ? "" : "s"}` : null].filter(Boolean).join(", ");
      },
    },
  ],
};

/** Plate volume, weight and footprint for the takeoff, from the same geometry the fields read. */
export const ANCHOR_ASSEMBLY_MEASURE_RULE: MeasureRuleDef = {
  id: "struct.anchor_assembly",
  label: "Base plates with anchor rods",
  classes: [ANCHOR_ASSEMBLY_CLASS],
  measures: [
    { key: "qto.count", kind: "count", unit: "ea", from: "one per assembly", label: "Count", primary: true },
    { key: "qto.area", kind: "area", unit: "m2", from: "plate plan area", label: "Plate area" },
    { key: "qto.volume", kind: "volume", unit: "m3", from: "plate plan area x thickness, less one hole per rod", label: "Plate volume" },
    { key: "qto.mass", kind: "mass", unit: "kg", from: `plate volume x ${NOMINAL_STEEL_DENSITY_KG_M3} kg/m3 (nominal steel density)`, label: "Plate weight" },
  ],
  measure(el) {
    const a = readAnchorAssembly(el);
    if (!a) return {};
    const out: Record<string, number> = { "qto.count": 1 };
    if (typeof a.plateWidthMm === "number" && typeof a.plateDepthMm === "number" && a.plateWidthMm > 0 && a.plateDepthMm > 0) out["qto.area"] = (a.plateWidthMm * a.plateDepthMm) / 1e6;
    const v = plateNetVolumeMm3(a);
    if (v !== null) {
      out["qto.volume"] = v / 1e9;
      out["qto.mass"] = (v / 1e9) * NOMINAL_STEEL_DENSITY_KG_M3;
    }
    return out;
  },
};

const field = (path: string, heading: string, extra: Partial<ScheduleColumnDef> = {}): ScheduleColumnDef => ({ id: path, kind: "field", path, heading, ...extra } as ScheduleColumnDef);

const list = (name: string, columns: readonly ScheduleColumnDef[]): ScheduleDefinitionV2 => ({
  name,
  source: { kind: "classes", classes: [ANCHOR_ASSEMBLY_CLASS], includeSubclasses: true },
  columns,
  filters: [],
  sort: [{ path: "mark", direction: "asc" }],
  groups: [],
  grandTotals: false,
  itemize: true,
  presentation: { kind: "list" },
  display: { textSizeMm: 2.3, emptyText: "NONE" },
});

const COUNT: Partial<ScheduleColumnDef> = { precision: { kind: "decimals", digits: 0 } } as Partial<ScheduleColumnDef>;

export const ANCHOR_ROD_SCHEDULE = list("ANCHOR ROD SCHEDULE", [
  field("anchor.rod_mark", "ROD MARK"),
  field("mark", "PLATE MARK"),
  field("anchor.rod_diameter", "DIA."),
  field("anchor.rod_count", "NO.", COUNT),
  field("anchor.rod_length", "LENGTH"),
  field("anchor.rod_embedment", "EMBED."),
  field("anchor.rod_projection", "PROJ."),
  field("anchor.rod_material", "MATERIAL"),
  field("anchor.supported_column", "COLUMN"),
  field("anchor.supporting_element", "PEDESTAL / FTG."),
  field("anchor.check", "GEOMETRY CHECK"),
]);

export const BASE_PLATE_SCHEDULE = list("BASE PLATE SCHEDULE", [
  field("mark", "MARK"),
  field("plate.width", "WIDTH"),
  field("plate.depth", "DEPTH"),
  field("plate.thickness", "THICK."),
  field("plate.hole_diameter", "HOLE DIA."),
  field("anchor.rod_count", "HOLES", COUNT),
  field("plate.rotation", "ROTATION"),
  field("plate.volume", "VOLUME", { unit: "in3" }),
  field("plate.weight", "WEIGHT", { unit: "lb" }),
  field("plate.material", "MATERIAL"),
  field("anchor.supported_column", "COLUMN"),
]);

const template = (key: string, definition: ScheduleDefinitionV2, description: string): LibraryRow => ({
  section: "scheduleTemplates",
  item: { id: `struct:schedule_template:${key}`, revision: 1, key, name: definition.name, discipline: "structure", description, definition: { ...definition } },
});

export const ANCHOR_SCHEDULE_TEMPLATES: readonly LibraryRow[] = [
  template("anchor_rod_schedule", ANCHOR_ROD_SCHEDULE, "Every base plate assembly's anchor rods: marks, diameter, count, length, embedment, projection, material label, supported column and pedestal, and a live geometry check. Every value is the one the modeler entered."),
  template("base_plate_schedule", BASE_PLATE_SCHEDULE, "Every base plate: size, thickness, hole size and count, rotation and the geometry-derived net volume and weight at nominal steel density."),
];
