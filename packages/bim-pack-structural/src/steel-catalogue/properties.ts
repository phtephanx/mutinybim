import type { Kind, UnitCode, UnitFor } from "@permitzip/bim-units";

/**
 * The property vocabulary of the steel shapes catalogue.
 *
 * One row per tabulated property, keyed by the symbol engineers know. The
 * source workbook lists every shape once, with a United States customary block
 * and a metric block; this table says what each column measures (a unit kind
 * from `@permitzip/bim-units`), the customary unit its values are written in,
 * and how the metric block's unit relates to the SI unit it is written in, so
 * the two blocks can be checked against each other rather than imported as two
 * shapes. Descriptions are written here in our own words.
 */

export type SteelPropertyKind =
  | "length"
  | "area"
  | "line_load"
  | "second_moment_of_area"
  | "section_modulus"
  | "warping_constant"
  | "ratio"
  | "dimensionless";

export interface SteelPropertyDef<
  Key extends string = string,
  PropertyKind extends SteelPropertyKind = SteelPropertyKind,
  PropertyUnit extends UnitFor<PropertyKind> = UnitFor<PropertyKind>,
> {
  /** Key on a record's `properties`. */
  readonly key: Key;
  /** The column header in the source workbook. */
  readonly header: string;
  readonly kind: PropertyKind;
  /** Unit the source's customary block is written in. */
  readonly unit: PropertyUnit;
  /** Unit the source's metric block is written in, with its multiplier to that unit (`ΔΙx` is "×10⁶ mm⁴"). */
  readonly metric: { readonly unit: UnitCode; readonly scale: number } | null;
  readonly description: string;
}

const def = <Key extends string, PropertyKind extends SteelPropertyKind, PropertyUnit extends UnitFor<PropertyKind>>(
  key: Key,
  header: string,
  kind: PropertyKind,
  unit: PropertyUnit,
  metric: { readonly unit: UnitCode; readonly scale: number } | null,
  description: string,
): SteelPropertyDef<Key, PropertyKind, PropertyUnit> => Object.freeze({ key, header, kind, unit, metric, description });

const L = <Key extends string>(key: Key, header: string, description: string) => def(key, header, "length", "in", { unit: "mm", scale: 1 }, description);
const I = <Key extends string>(key: Key, header: string, description: string) => def(key, header, "second_moment_of_area", "in4", { unit: "mm4", scale: 1e6 }, description);
const S = <Key extends string>(key: Key, header: string, description: string) => def(key, header, "section_modulus", "in3", { unit: "mm3", scale: 1e3 }, description);
const R = <Key extends string>(key: Key, header: string, description: string) => def(key, header, "ratio", "1", { unit: "1", scale: 1 }, description);

/** Every property, in the order the source lists its columns. */
const steelPropertyDefinitions = [
  def("W", "W", "line_load", "plf", null, "Nominal weight per unit length (the metric block lists mass per length, kg/m)."),
  def("A", "A", "area", "in2", { unit: "mm2", scale: 1 }, "Cross-sectional area."),
  L("d", "d", "Overall depth; the AISC angle-table dimension is the shorter leg for single angles, the long leg for LLBB double angles, and the short leg for SLBB double angles."),
  L("ddet", "ddet", "Detailing value of the depth."),
  L("Ht", "Ht", "Overall depth of square HSS, or the longer wall of rectangular HSS."),
  L("h", "h", "Flat-wall depth of square HSS, or the longer flat wall of rectangular HSS."),
  L("OD", "OD", "Outside diameter of round HSS or pipe."),
  L("bf", "bf", "Flange width."),
  L("bfdet", "bfdet", "Detailing value of the flange width."),
  L("B", "B", "Overall width of square HSS, or the shorter wall of rectangular HSS."),
  L("b", "b", "Flat-wall width of square or rectangular HSS; the AISC angle-table dimension is the longer leg for single angles and SLBB double angles, and the short leg for LLBB double angles."),
  L("ID", "ID", "Inside diameter of pipe."),
  L("tw", "tw", "Web thickness."),
  L("twdet", "twdet", "Detailing value of the web thickness."),
  L("twdet_2", "twdet/2", "Detailing value of half the web thickness."),
  L("tf", "tf", "Flange thickness."),
  L("tfdet", "tfdet", "Detailing value of the flange thickness."),
  L("t", "t", "Angle leg thickness."),
  L("tnom", "tnom", "Nominal wall thickness of HSS and pipe."),
  L("tdes", "tdes", "Design wall thickness of HSS and pipe."),
  L("kdes", "kdes", "Distance from the outer face of the flange to the web toe of the fillet, for design."),
  L("kdet", "kdet", "The same distance, for detailing."),
  L("k1", "k1", "Distance from the web centre line to the flange toe of the fillet, for detailing."),
  L("x", "x", "Horizontal distance from the designated edge to the centre of gravity."),
  L("y", "y", "Vertical distance from the designated edge to the centre of gravity."),
  L("eo", "eo", "Horizontal distance from the designated edge to the shear centre."),
  L("xp", "xp", "Horizontal distance from the designated edge to the plastic neutral axis."),
  L("yp", "yp", "Vertical distance from the designated edge to the plastic neutral axis."),
  R("bf_2tf", "bf/2tf", "Flange slenderness ratio of W, M, S, HP, WT, MT and ST shapes."),
  R("b_t", "b/t", "Slenderness ratio of angles and channel flanges."),
  R("b_tdes", "b/tdes", "Slenderness ratio of square HSS, or the shorter wall of rectangular HSS."),
  R("h_tw", "h/tw", "Web slenderness ratio of I-shapes and channels."),
  R("h_tdes", "h/tdes", "Slenderness ratio of square HSS, or the longer wall of rectangular HSS."),
  R("D_t", "D/t", "Slenderness ratio of round HSS and pipe, and of tee stems."),
  I("Ix", "Ix", "Second moment of area about the x axis."),
  S("Zx", "Zx", "Plastic section modulus about the x axis."),
  S("Sx", "Sx", "Elastic section modulus about the x axis."),
  L("rx", "rx", "Radius of gyration about the x axis."),
  I("Iy", "Iy", "Second moment of area about the y axis."),
  S("Zy", "Zy", "Plastic section modulus about the y axis."),
  S("Sy", "Sy", "Elastic section modulus about the y axis."),
  L("ry", "ry", "Radius of gyration about the y axis (double angles: with no separation)."),
  I("Iz", "Iz", "Second moment of area about the z axis (single angles)."),
  L("rz", "rz", "Radius of gyration about the z axis (single angles)."),
  S("Sz", "Sz", "Elastic section modulus about the z axis."),
  def("J", "J", "second_moment_of_area", "in4", { unit: "mm4", scale: 1e3 }, "Torsional constant."),
  def("Cw", "Cw", "warping_constant", "in6", { unit: "mm6", scale: 1e9 }, "Warping constant."),
  def("C", "C", "section_modulus", "in3", { unit: "mm3", scale: 1e3 }, "HSS torsional constant."),
  def("Wno", "Wno", "area", "in2", { unit: "mm2", scale: 1 }, "Normalised warping function."),
  I("Sw1", "Sw1", "Warping statical moment at point 1."),
  I("Sw2", "Sw2", "Warping statical moment at point 2."),
  I("Sw3", "Sw3", "Warping statical moment at point 3."),
  S("Qf", "Qf", "Statical moment of a point in the flange above the web edge."),
  S("Qw", "Qw", "Statical moment of a point at mid-depth."),
  L("ro", "ro", "Polar radius of gyration about the shear centre."),
  def("H", "H", "dimensionless", "1", { unit: "1", scale: 1 }, "Flexural constant."),
  def("tan_alpha", "tan(α)", "dimensionless", "1", { unit: "1", scale: 1 }, "Tangent of the angle between the y and z axes of a single angle."),
  I("Iw", "Iw", "Second moment of area about the w axis (single angles)."),
  L("zA", "zA", "Distance from point A to the centre of gravity along the z axis."),
  L("zB", "zB", "Distance from point B to the centre of gravity along the z axis."),
  L("zC", "zC", "Distance from point C to the centre of gravity along the z axis."),
  L("wA", "wA", "Distance from point A to the centre of gravity along the w axis."),
  L("wB", "wB", "Distance from point B to the centre of gravity along the w axis."),
  L("wC", "wC", "Distance from point C to the centre of gravity along the w axis."),
  S("SwA", "SwA", "Elastic section modulus about the w axis at point A."),
  S("SwB", "SwB", "Elastic section modulus about the w axis at point B."),
  S("SwC", "SwC", "Elastic section modulus about the w axis at point C."),
  S("SzA", "SzA", "Elastic section modulus about the z axis at point A."),
  S("SzB", "SzB", "Elastic section modulus about the z axis at point B."),
  S("SzC", "SzC", "Elastic section modulus about the z axis at point C."),
  L("rts", "rts", "Effective radius of gyration."),
  L("ho", "ho", "Distance between flange centroids."),
  L("PA", "PA", "Perimeter minus one flange surface (short leg for a single angle)."),
  L("PA2", "PA2", "Single angle perimeter minus the long leg surface."),
  L("PB", "PB", "Shape perimeter."),
  L("PC", "PC", "Box perimeter minus one flange surface."),
  L("PD", "PD", "Box perimeter."),
  L("T", "T", "Distance between the web toes of the fillets."),
  L("WGi", "WGi", "Workable gage of the inner flange fastener holes."),
  L("WGo", "WGo", "Bolt spacing between inner and outer flange fastener holes."),
 ] as const satisfies readonly SteelPropertyDef[];

export const STEEL_PROPERTY_DEFS = Object.freeze(steelPropertyDefinitions);

export type SteelPropertyDefinition = (typeof STEEL_PROPERTY_DEFS)[number];
export type SteelPropertyKey = SteelPropertyDefinition["key"];
export type SteelPropertyDefinitionFor<Key extends SteelPropertyKey> = Extract<SteelPropertyDefinition, { readonly key: Key }>;
export type SteelPropertyKindFor<Key extends SteelPropertyKey> = SteelPropertyDefinitionFor<Key>["kind"];
export type SteelPropertyUnitFor<Key extends SteelPropertyKey> = SteelPropertyDefinitionFor<Key>["unit"];

export const STEEL_PROPERTY_BY_KEY: ReadonlyMap<string, SteelPropertyDefinition> = new Map(STEEL_PROPERTY_DEFS.map((p) => [p.key, p]));
export const STEEL_PROPERTY_BY_HEADER: ReadonlyMap<string, SteelPropertyDefinition> = new Map(STEEL_PROPERTY_DEFS.map((p) => [p.header, p]));

/** The quantity kind a property is written in. Every `SteelPropertyKind` is a `@permitzip/bim-units` kind. */
export const propertyKindOf = (key: string): Kind | null => STEEL_PROPERTY_BY_KEY.get(key)?.kind ?? null;

/** The shape families in the source, in its order. */
export const STEEL_FAMILIES = ["W", "M", "S", "HP", "C", "MC", "L", "2L", "WT", "MT", "ST", "HSS", "PIPE"] as const;
export type SteelFamily = (typeof STEEL_FAMILIES)[number];

const I_BASE = ["W", "A", "d", "ddet", "bf", "bfdet", "tw", "twdet", "twdet_2", "tf", "tfdet", "kdes", "kdet", "bf_2tf", "h_tw", "Ix", "Zx", "Sx", "rx", "Iy", "Zy", "Sy", "ry", "J", "Cw", "Wno", "Sw1", "Qf", "Qw", "rts", "ho", "PA", "PB", "PC", "PD", "T"];
const CHANNEL = ["W", "A", "d", "ddet", "bf", "bfdet", "tw", "twdet", "twdet_2", "tf", "tfdet", "kdes", "kdet", "x", "eo", "xp", "b_t", "h_tw", "Ix", "Zx", "Sx", "rx", "Iy", "Zy", "Sy", "ry", "J", "Cw", "Wno", "Sw1", "Sw2", "Sw3", "Qf", "Qw", "ro", "H", "rts", "ho", "PA", "PB", "PC", "PD", "T"];
const TEE = ["W", "A", "d", "ddet", "bf", "bfdet", "tw", "twdet", "twdet_2", "tf", "tfdet", "kdes", "kdet", "y", "yp", "bf_2tf", "D_t", "Ix", "Zx", "Sx", "rx", "Iy", "Zy", "Sy", "ry", "J", "Cw", "ro", "H"];
const HSS_COMMON = ["W", "A", "tnom", "tdes", "Ix", "Zx", "Sx", "rx", "Iy", "Zy", "Sy", "ry", "J", "C"];

/**
 * The properties a family's rows must carry (`required`) and may carry
 * (`optional`). The importer refuses a row that lacks a required property or
 * carries one the family does not use, so a column shifted or misread cannot
 * land as a value. A property not listed for a family does not apply to it.
 */
export interface FamilyPropertySpec {
  readonly required: readonly string[];
  readonly optional: readonly string[];
}

export const STEEL_FAMILY_SPECS: Readonly<Record<SteelFamily, FamilyPropertySpec>> = Object.freeze({
  W: { required: [...I_BASE, "k1", "WGi"], optional: ["WGo"] },
  M: { required: [...I_BASE, "k1"], optional: ["WGi"] },
  S: { required: I_BASE, optional: ["WGi"] },
  HP: { required: [...I_BASE, "k1", "WGi"], optional: [] },
  C: { required: CHANNEL, optional: ["WGi"] },
  MC: { required: CHANNEL, optional: ["WGi"] },
  L: {
    required: ["W", "A", "d", "b", "t", "kdes", "kdet", "x", "y", "xp", "yp", "b_t", "Ix", "Zx", "Sx", "rx", "Iy", "Zy", "Sy", "ry", "Iz", "rz", "Sz", "J", "Cw", "ro", "tan_alpha", "Iw", "zA", "zB", "zC", "wA", "wB", "wC", "SwA", "SwC", "SzA", "SzB", "SzC", "PA", "PA2", "PB"],
    optional: ["H", "SwB"],
  },
  "2L": { required: ["W", "A", "d", "b", "t", "y", "yp", "b_t", "Ix", "Zx", "Sx", "rx", "Iy", "Zy", "Sy", "ry", "ro", "H"], optional: [] },
  WT: { required: [...TEE, "PA", "PB", "PC", "PD", "WGi"], optional: ["WGo"] },
  MT: { required: TEE, optional: ["WGi"] },
  ST: { required: TEE, optional: ["WGi"] },
  // Form-specific: see `hssRequired`.
  HSS: { required: HSS_COMMON, optional: [] },
  PIPE: { required: ["W", "A", "OD", "ID", "tnom", "tdes", "D_t", "Ix", "Zx", "Sx", "rx", "Iy", "Zy", "Sy", "ry", "J"], optional: [] },
});

export type HssForm = "rectangular" | "square" | "round";

/** Extra required and optional properties for an HSS of a given form. */
export const HSS_FORM_SPECS: Readonly<Record<HssForm, FamilyPropertySpec>> = Object.freeze({
  rectangular: { required: ["Ht", "h", "B", "b", "b_tdes", "h_tdes"], optional: [] },
  square: { required: ["Ht", "h", "B", "b", "b_tdes"], optional: ["h_tdes"] },
  round: { required: ["OD", "D_t"], optional: [] },
});
