import type { PackClass, PackParameterSet, ServiceRow } from "@permitzip/bim-pack/runtime";
import { FOOTING_BUTTS_KEY } from "./footing-butt";
import { FOOTING_JOINED_KEY, FOOTING_OUTLINE_KEY, FOOTING_STEPS_KEY, OUTLINE_MAX_VERTICES, STEPS_MAX_CORNERS } from "./footing-outline";
import { ANCHOR_ASSEMBLY_CLASS, PATTERN_MAX_LENGTH, RODS_MAX_LENGTH } from "./anchorage";
import { BLOCKOUTS_MAX_LENGTH } from "./blockouts";
import { WIDE_FLANGE_SECTIONS } from "./sections";
import { PRECAST_SECTIONS } from "./sections-precast";
import { SECTION_DEFINITION_KEY, SECTION_DEFINITION_MAX_LENGTH } from "./sections-stated";

/**
 * The pack's classes, parameters and service row, as data.
 *
 * Classes are subclasses of the kernel's own rows (`struct.beam`,
 * `struct.column`, `struct.footing`, `arch.slab`) and carry the IFC 4.3 hints the exporter
 * reads. Elements take a class by their explicit `classId`; the class index
 * honours it, so nothing here is recognised by guessing.
 */

/**
 * The class of a frame piece drawn as a part: a column, rafter, base or cap
 * plate, brace rod, purlin or girt of a supplier's frame brought in as part
 * types. A part takes it explicitly (`set_element_class`); nothing is
 * recognised by guessing, so a `generic` part nobody classed stays what it
 * was. It draws under Structure, and the coordination check reads the same
 * answer: such a part is an obstacle to services, as a column or beam is,
 * and starts no clash of its own.
 */
export const FRAMING_PART_CLASS_ID = "struct.framing_part";

export const STRUCT_CLASSES: readonly PackClass[] = [
  { id: "struct.beam_steel", label: "Steel beams", discipline: "structure", parent: "struct.beam", ifc: { entity: "IfcBeam", predefinedType: "BEAM", typeEntity: "IfcBeamType", import: { rule: "kernel.beam", options: { sectionNameField: "struct.section" } } }, description: "A rolled steel beam placed along a line, with a section from the catalogue." },
  { id: "struct.column_steel", label: "Steel columns", discipline: "structure", parent: "struct.column", ifc: { entity: "IfcColumn", predefinedType: "COLUMN", typeEntity: "IfcColumnType", import: { rule: "kernel.column", options: { sectionNameField: "struct.section" } } }, description: "A rolled steel column placed along a vertical line from its base to its top." },
  { id: "struct.beam_precast", label: "Precast concrete beams", discipline: "structure", parent: "struct.beam", description: "A precast concrete member placed along a line (double tee, inverted tee, L-beam, rectangular beam or spandrel), with its section from the precast catalogue." },
  { id: "struct.column_precast", label: "Precast concrete columns", discipline: "structure", parent: "struct.column", description: "A precast concrete column with its section from the precast catalogue." },
  { id: "struct.footing_pad", label: "Pad footings", discipline: "structure", parent: "struct.footing", ifc: { entity: "IfcFooting", predefinedType: "PAD_FOOTING", typeEntity: "IfcFootingType" }, description: "A spread footing under one column, placed at a point." },
  { id: "struct.pile_cap", label: "Pile caps", discipline: "structure", parent: "struct.footing", ifc: { entity: "IfcFooting", predefinedType: "PILE_CAP", typeEntity: "IfcFootingType" }, description: "A concrete cap that a column bears on, standing on piles below it, placed at a point." },
  { id: "struct.roof_deck", label: "Roof decks", discipline: "structure", parent: "arch.slab", ifc: { entity: "IfcSlab", predefinedType: "ROOF", typeEntity: "IfcSlabType" }, drawsUnder: "structure", description: "A one-way roof deck over an area, spanning between beams in its span direction." },
  { id: "struct.floor_deck", label: "Floor decks", discipline: "structure", parent: "arch.slab", ifc: { entity: "IfcSlab", predefinedType: "FLOOR", typeEntity: "IfcSlabType" }, drawsUnder: "structure", description: "A one-way floor deck over an area, spanning between beams in its span direction." },
  { id: ANCHOR_ASSEMBLY_CLASS, label: "Base plate and anchor rod assemblies", discipline: "structure", parent: "arch.component", ifc: { entity: "IfcPlate", predefinedType: "BASE_PLATE", typeEntity: "IfcPlateType", exportOnly: true }, drawsUnder: "structure", description: "A rectangular base plate with anchor rods at explicit coordinates, placed at a point and turned. Every size, length and embedment is entered by the modeler; nothing is designed or checked against a capacity." },
  // A child of the generic model: it lists and schedules with the parts it came from. Written to IFC as the generic model writes it (an imported plate stays an
  // IfcPlate), and export only: no product of a file comes in as structure because it is a proxy.
  { id: FRAMING_PART_CLASS_ID, label: "Structural framing parts", discipline: "structure", parent: "gen.generic_model", ifc: { entity: "IfcBuildingElementProxy", typeEntity: "IfcBuildingElementProxyType", exportOnly: true }, recognize: { elementKinds: ["part"], where: [{ path: "classId", op: "equals", value: FRAMING_PART_CLASS_ID }] }, drawsUnder: "structure", description: "A frame piece drawn as a part (a column, rafter, base or cap plate, brace rod, purlin or girt of a frame brought in as part types). Services and equipment are checked against it as against a column or beam; it starts no clash of its own." },
];

const MEMBERS = ["struct.beam_steel", "struct.column_steel"];
const SECTIONED = [...MEMBERS, "struct.beam_precast", "struct.column_precast"];
const STRUCTURAL_BEAMS = ["struct.beam_steel", "struct.beam_precast"];
const STEEL_BEAMS = ["struct.beam_steel"];
/** Generic beams too: conceptual steel has no catalogue class. */
const FRAMING_BEAMS = ["struct.beam", "struct.beam_steel", "struct.beam_precast"];

/** Boundary choices are explicit analysis inputs; the pack never infers them from drawn geometry. */
export const STRUCTURAL_BOUNDARY_CONDITIONS = [
  "Fixed–Fixed",
  "Pinned–Pinned",
  "Fixed–Pinned",
  "Pinned–Fixed",
  "Cantilever",
] as const;

/** The element kinds a shared section types. */
export const SECTION_TYPE_KINDS = ["beam", "column"] as const;
const DECKS = ["struct.roof_deck", "struct.floor_deck"];

const ANCHOR = [ANCHOR_ASSEMBLY_CLASS];
const anchorLength = (key: string, label: string, description: string, property: string): PackParameterSet["parameters"][number] => ({ key, label, classes: ANCHOR, valueType: "quantity", kind: "length", unit: "mm", group: "Anchorage", description, ifc: { pset: "MutinyBIM_Anchorage", property } });
const anchorText = (key: string, label: string, description: string, property: string, maxLength = 200): PackParameterSet["parameters"][number] => ({ key, label, classes: ANCHOR, valueType: "text", maxLength, group: "Anchorage", description, ifc: { pset: "MutinyBIM_Anchorage", property } });
const padText = (key: string, label: string, description: string, property: string, maxLength = 120): PackParameterSet["parameters"][number] => ({ key, label, classes: ["struct.footing"], valueType: "text", maxLength, group: "Structural design", description, ifc: { pset: "MutinyBIM_Structural", property } });
/** What `structural.applyPadFootingAssembly` stores with a pad footing design: a record of the run, never a pass by itself. */
function padDesignParameters(): PackParameterSet["parameters"] {
  return [
    padText("struct.pad_design_id", "Pad design id", "The design id of the struct.pad_footing_assembly run written to this footing.", "PadDesignId", 80),
    padText("struct.pad_design_revision", "Pad design revision", "The input revision of that run.", "PadDesignRevision", 40),
    padText("struct.pad_design_status", "Pad design status", "That run's status (PASS, FAIL, INCOMPLETE INPUTS, UNSUPPORTED, UNVERIFIED). It applies only while the design is not stale: any later edit to the footing, its column or its anchor assembly needs a recheck.", "PadDesignStatus", 40),
    padText("struct.pad_design_fingerprint", "Pad design fingerprint", "sha384 of the calc version and the inputs of that run.", "PadDesignFingerprint", 120),
    padText("struct.pad_design_calc_version", "Pad design calc version", "Version of struct.pad_footing_assembly that ran.", "PadDesignCalcVersion", 20),
    padText("struct.pad_design_geometry", "Pad design geometry digest", "sha384 of the footing, column and anchor assembly geometry the design was written for; a different digest now means the design is stale.", "PadDesignGeometry", 120),
    padText("struct.pad_design_anchor_assembly", "Pad design anchor assembly", "Id of the base plate assembly the design wrote.", "PadDesignAnchorAssembly", 120),
    padText("struct.pad_design_bars", "Pad design bottom bars", "The bottom bars of the design, as x <count> <size>; y <count> <size>. A note: no rebar elements are made.", "PadDesignBars", 60),
    padText("struct.pad_design_sizes", "Pad design sizes", "The sizes the design chose, as compact JSON in the input's units (u: units; bx, by footing plan; h thickness; n, b, tp plate; da rod; sn, sb rod spacing; w weld). The pad footing assembly calc sheet compares the model with them and marks the design STALE when they differ.", "PadDesignSizes", 240),
  ];
}

const WALLS = ["struct.wall", "struct.stem_wall"];
const wallText = (key: string, label: string, description: string, property: string, maxLength: number): PackParameterSet["parameters"][number] => ({ key, label, classes: WALLS, valueType: "text", maxLength, group: "Structural", description, ifc: { pset: "MutinyBIM_Structural", property } });

/** A concrete wall's own values. All typed by the engineer; none defaulted, none computed from a load. */
function wallParameters(): PackParameterSet["parameters"] {
  return [
    wallText("struct.wall_mark", "Wall mark", "The mark the engineer gives this wall (W1, SW2), as typed.", "WallMark", 40),
    wallText("struct.wall_support_id", "Supporting footing", "Element id of the continuous footing this wall stands on. Unset: the wall has no recorded footing.", "SupportingFooting", 80),
    { key: "struct.wall_support_mode", label: "Footing relationship", classes: WALLS, valueType: "choice", choices: ["associative", "fixed"], group: "Structural", description: "Associative: the wall's base follows the footing's top elevation. Fixed: the wall stays where it was put and the footing is only recorded.", ifc: { pset: "MutinyBIM_Structural", property: "FootingRelationship" } },
    { key: "struct.wall_alignment", label: "Alignment on footing", classes: WALLS, valueType: "choice", choices: ["center", "left", "right", "offset"], group: "Structural", description: "Where the wall sits across the footing when it was placed: centered, or its left or right face flush with the footing's edge, looking along the wall. A record; the wall's line is the geometry.", ifc: { pset: "MutinyBIM_Structural", property: "FootingAlignment" } },
    { key: "struct.wall_offset_mm", label: "Offset from footing centerline", classes: WALLS, valueType: "quantity", kind: "length", unit: "mm", group: "Structural", description: "How far the wall's centerline sits from the footing's centerline, positive to the left of the footing's direction. Set when the wall is placed off-center by a chosen distance.", ifc: { pset: "MutinyBIM_Structural", property: "FootingOffset" } },
    { key: "struct.wall_fc", label: "Concrete strength (f'c)", classes: WALLS, valueType: "quantity", kind: "stress", unit: "psi", group: "Structural", description: "Specified compressive strength of the concrete, entered by the engineer. Unset means unspecified and prints nothing.", ifc: { pset: "MutinyBIM_Structural", property: "ConcreteStrength" } },
    wallText("struct.wall_reinf_notes", "Reinforcement notes", "The reinforcement the engineer wants noted, as typed (for example the engineer's own bar and spacing note). Never filled in for you and never computed.", "ReinforcementNotes", 200),
  ];
}

/** The assembly's own values: all typed by the modeler, none defaulted, none computed from a load. */
function anchorParameters(): PackParameterSet["parameters"] {
  return [
    anchorLength("struct.plate_thickness_mm", "Plate thickness", "Base plate thickness as entered.", "PlateThickness"),
    anchorLength("struct.plate_hole_diameter_mm", "Plate hole diameter", "Diameter of every rod hole in the plate as entered, at least the rod diameter.", "HoleDiameter"),
    anchorLength("struct.rod_diameter_mm", "Anchor rod diameter", "Nominal anchor rod diameter as entered. Not selected or checked against any load.", "RodDiameter"),
    anchorLength("struct.rod_length_mm", "Anchor rod length", "Overall anchor rod length as entered.", "RodLength"),
    anchorLength("struct.rod_embedment_mm", "Anchor rod embedment", "Embedment below the plate's bearing surface as entered, at most the rod length. Not computed from a capacity.", "RodEmbedment"),
    { key: "struct.rod_count", label: "Anchor rod count (stated)", classes: ANCHOR, valueType: "quantity", kind: "dimensionless", unit: "1", group: "Anchorage", description: "How many rods the author meant; checked against the listed coordinates.", ifc: { pset: "MutinyBIM_Anchorage", property: "RodCount" } },
    anchorText("struct.rod_coordinates", "Anchor rod coordinates", "Rod centres as compact JSON [[x,y],...] in mm, in the plate frame: origin at the plate centre, x along its width, y along its depth, before the plate's rotation.", "RodCoordinates", RODS_MAX_LENGTH),
    anchorText("struct.rod_pattern", "Anchor rod pattern (record)", "How the coordinates were made: a rectangular nx by ny pattern or a custom list. A record only; the coordinates are the geometry.", "RodPattern", PATTERN_MAX_LENGTH),
    { ...anchorText("struct.supported_column_id", "Supported column", "Element id of the column that stands on the plate (any element id; its class is not read).", "SupportedColumn"), copyReference: "elementId" },
    { ...anchorText("struct.supporting_element_id", "Supporting pedestal or footing", "Element id of the concrete the plate bears on (any element id; its class is not read).", "SupportingElement"), copyReference: "elementId" },
    anchorText("struct.plate_material_label", "Plate material (label)", "Free label for the plate material. Not a strength or a grade the program uses.", "PlateMaterial"),
    anchorText("struct.rod_material_label", "Rod material (label)", "Free label for the rod material. Not a strength or a grade the program uses.", "RodMaterial"),
    { key: "struct.pad_design_weld_mm", label: "Column weld size", classes: ANCHOR, valueType: "quantity", kind: "length", unit: "mm", group: "Anchorage", description: "Fillet weld size, column to base plate, written by a pad footing assembly design.", ifc: { pset: "MutinyBIM_Anchorage", property: "ColumnWeldSize" } },
    anchorText("struct.rod_mark", "Rod mark", "Mark the Anchor Rod Schedule lists these rods under.", "RodMark", 40),
  ];
}

/**
 * The `struct.*` parameter set: what the Inspector, schedules, agent tools
 * and IFC export offer on the pack's elements. Equipment weight is the
 * baseline Structural set's existing `struct.operating_weight`, read by the
 * load path, never redefined here.
 */
export const STRUCT_PARAMETER_SET: PackParameterSet = {
  id: "struct.framing",
  label: "Structural framing",
  parameters: [
    { key: "struct.section", label: "Section", classes: SECTIONED, valueType: "choice", choices: [...WIDE_FLANGE_SECTIONS.map((s) => s.id), ...PRECAST_SECTIONS.map((s) => s.id)], group: "Structural", description: "A wide-flange steel or precast concrete section from the Structural pack's catalogues, or the name of a wide flange given with its own dimensions.", ifc: { pset: "MutinyBIM_Structural", property: "Section" } },
    { key: SECTION_DEFINITION_KEY, label: "Section dimensions", classes: MEMBERS, valueType: "text", maxLength: SECTION_DEFINITION_MAX_LENGTH, group: "Structural", description: "The published dimensions, weight and source of a wide flange the catalogue lacks, as compact JSON in mm, N/m, mm², mm⁴ and mm³. It counts only for the section name it carries. Set with building.column, building.beam or building.setSection by giving section as an object.", ifc: { pset: "MutinyBIM_Structural", property: "SectionDefinition" } },
    { key: "struct.flange_width", label: "Flange width", classes: ["struct.beam_precast"], valueType: "quantity", kind: "length", unit: "mm", group: "Structural", description: "A double tee's flange width where it is cut down or cast wider than its section's nominal width; the stems stay where they are.", ifc: { pset: "MutinyBIM_Structural", property: "FlangeWidth" } },
    { key: "struct.blockouts", label: "Blockouts", classes: ["struct.beam_precast"], valueType: "text", maxLength: BLOCKOUTS_MAX_LENGTH, group: "Structural", description: "Rectangular cuts down through a precast beam from one side face (a double tee's flange blocked out round a column at a tee joint), as compact JSON in mm: along (start to centre), side (left or right looking from start to end), length and depth. Set with building.beam blockouts or building.setBeamBlockouts.", ifc: { pset: "MutinyBIM_Structural", property: "Blockouts" } },
    { key: "struct.grade", label: "Steel grade", classes: MEMBERS, valueType: "choice", choices: ["A992", "A36", "A572 Gr. 50"], group: "Structural", ifc: { pset: "MutinyBIM_Structural", property: "Grade" } },
    { key: "struct.reaction_start", label: "Start-end reaction", classes: STEEL_BEAMS, valueType: "quantity", kind: "force", unit: "N", group: "Annotation", description: "The reaction at the beam's start end, entered by hand or taken from a verified analysis. Never calculated here; unset means unknown, not zero. Shown on the beam key in kips.", ifc: { pset: "MutinyBIM_Structural", property: "StartReaction" } },
    { key: "struct.reaction_end", label: "End-end reaction", classes: STEEL_BEAMS, valueType: "quantity", kind: "force", unit: "N", group: "Annotation", description: "The reaction at the beam's end end. Same rules as the start reaction; each end is its own value and stays with its physical end.", ifc: { pset: "MutinyBIM_Structural", property: "EndReaction" } },
    { key: "struct.reaction_source", label: "Reaction source", classes: STEEL_BEAMS, valueType: "text", group: "Annotation", description: "Where the reactions came from (manual entry, or the analysis run). Kept in the model; never printed.", ifc: { pset: "MutinyBIM_Structural", property: "ReactionSource" } },
    { key: "struct.stud_count", label: "Shear studs", classes: STEEL_BEAMS, valueType: "quantity", kind: "dimensionless", unit: "1", group: "Annotation", description: "Number of headed shear studs on the beam, entered by hand. Unset means unspecified and prints nothing.", ifc: { pset: "MutinyBIM_Structural", property: "StudCount" } },
    { key: "struct.grade_note", label: "Special grade note", classes: MEMBERS, valueType: "text", maxLength: 40, group: "Annotation", description: "An optional note you type for a member that needs a grade other than the project's typical (for example 65 KSI). Not the engineering grade, never filled in for you, and printed only when it has text.", ifc: { pset: "MutinyBIM_Structural", property: "GradeNote" } },
    { key: "struct.connection_start", label: "Start-end connection", classes: STEEL_BEAMS, valueType: "choice", choices: ["shear", "moment"], group: "Annotation", description: "How the beam's start end is classified for annotation. A moment end draws the moment symbol; unset draws nothing. Never inferred from where members meet.", ifc: { pset: "MutinyBIM_Structural", property: "StartConnection" } },
    { key: "struct.connection_end", label: "End-end connection", classes: STEEL_BEAMS, valueType: "choice", choices: ["shear", "moment"], group: "Annotation", description: "How the beam's end end is classified for annotation. Same rules as the start end.", ifc: { pset: "MutinyBIM_Structural", property: "EndConnection" } },
    ...(["start", "end"] as const).flatMap((end): PackParameterSet["parameters"][number][] => [
      { key: `struct.end_condition_${end}`, label: `${end === "start" ? "Start" : "End"}-end condition`, classes: FRAMING_BEAMS, valueType: "choice", choices: ["seated", "free"], group: "Structural design", description: "Said, never inferred. 'seated': this end sits on a seat, so struct.bearing_length measures it even on steel. 'free': a cantilever or open end, not reported.", ifc: { pset: "MutinyBIM_Structural", property: `${end === "start" ? "Start" : "End"}Condition` } },
    ]),
    { key: "struct.separation_group", label: "Separate structure", classes: [...FRAMING_BEAMS, "struct.column", "struct.column_steel", "struct.column_precast"], valueType: "text", maxLength: 40, group: "Structural design", description: "Names the independent structure a member belongs to (either side of a building separation joint). Steel connectivity never joins two different names.", ifc: { pset: "MutinyBIM_Structural", property: "SeparationGroup" } },
    { key: "struct.tos_reference", label: "TOS reference", classes: STEEL_BEAMS, valueType: "text", maxLength: 40, group: "Annotation", description: "The id of the reference top-of-steel the beam is measured from, for a beam that crosses regions or sits where two references apply. Unset: the plan decides, and says so when it cannot.", ifc: { pset: "MutinyBIM_Structural", property: "TosReference" } },
    { key: "struct.footing", copyReference: "elementId", label: "Footing it stands on", classes: ["struct.column"], valueType: "text", maxLength: 80, group: "Annotation", description: "The id of the footing this column's foundation annotation reads, for a column over two footings or one that bears on a footing off its footprint. Unset: the footing directly under the column, when there is exactly one.", ifc: { pset: "MutinyBIM_Structural", property: "AnnotationFooting" } },
    { key: "struct.base_plate", label: "Base plate mark", classes: ["struct.column"], valueType: "text", maxLength: 40, group: "Annotation", description: "The base plate or anchor assembly mark (BP1) printed on the column's foundation annotation, as typed.", ifc: { pset: "MutinyBIM_Structural", property: "BasePlate" } },
    { key: "struct.base_plate_size", label: "Base plate size", classes: ["struct.column"], valueType: "text", maxLength: 40, group: "Annotation", description: "The base plate dimensions printed after its mark, as typed.", ifc: { pset: "MutinyBIM_Structural", property: "BasePlateSize" } },
    { key: "struct.base_note", label: "Foundation note", classes: ["struct.column"], valueType: "text", maxLength: 60, group: "Annotation", description: "An optional note printed under the footing's top elevation, as typed.", ifc: { pset: "MutinyBIM_Structural", property: "FoundationNote" } },
    { key: "struct.elastic_modulus", label: "Elastic modulus (E)", classes: MEMBERS, valueType: "quantity", kind: "stress", unit: "ksi", group: "Structural", description: "Modulus of elasticity E for elastic bending deflection (e.g. 29,000 ksi for ASTM A992 steel per AISC 360).", ifc: { pset: "MutinyBIM_Structural", property: "ElasticModulus" } },
    { key: "struct.section_behavior", label: "Section behavior", classes: SECTIONED, valueType: "choice", choices: ["Non-composite", "Composite"], group: "Structural design", description: "Records whether the member is treated as composite. Selecting Composite records intent only; it does not enable composite design calculations.", ifc: { pset: "MutinyBIM_Structural", property: "SectionBehavior" } },
    { key: "struct.boundary_condition", label: "Boundary condition", classes: SECTIONED, valueType: "choice", choices: [...STRUCTURAL_BOUNDARY_CONDITIONS], group: "Structural design", description: "Explicit analytical end restraint input. It is not inferred from the modeled geometry or connectivity.", ifc: { pset: "MutinyBIM_Structural", property: "BoundaryCondition" } },
    { key: "struct.top_flange_continuously_restrained", label: "Top flange continuously restrained", classes: STEEL_BEAMS, valueType: "boolean", group: "Structural design", description: "Explicit lateral restraint input for steel beam design; unknown remains unset.", ifc: { pset: "MutinyBIM_Structural", property: "TopFlangeContinuouslyRestrained" } },
    { key: "struct.bottom_flange_continuously_restrained", label: "Bottom flange continuously restrained", classes: STEEL_BEAMS, valueType: "boolean", group: "Structural design", description: "Explicit lateral restraint input for steel beam design; unknown remains unset.", ifc: { pset: "MutinyBIM_Structural", property: "BottomFlangeContinuouslyRestrained" } },
    { key: "struct.unbraced_length", label: "Unbraced length (Lb)", classes: STEEL_BEAMS, valueType: "quantity", kind: "length", unit: "mm", group: "Structural design", description: "Explicit positive unbraced length. No bracing or length is inferred from model geometry.", ifc: { pset: "MutinyBIM_Structural", property: "UnbracedLength" } },
    { key: "struct.moment_gradient_factor", label: "Moment gradient factor (Cb)", classes: STEEL_BEAMS, valueType: "quantity", kind: "dimensionless", unit: "1", group: "Structural design", description: "Explicit positive moment gradient factor. No value is inferred from modeled loads.", ifc: { pset: "MutinyBIM_Structural", property: "MomentGradientFactor" } },
    { key: "struct.serviceability.relative_deflection_limit", label: "Relative serviceability limit (L/Δ)", classes: STRUCTURAL_BEAMS, valueType: "quantity", kind: "dimensionless", unit: "1", group: "Structural design", description: "Store the positive denominator; for example, 360 represents L/360. This is a member criterion, not a calculation result.", ifc: { pset: "MutinyBIM_Structural", property: "RelativeDeflectionLimit" } },
    { key: "struct.serviceability.absolute_deflection_limit", label: "Absolute serviceability limit", classes: STRUCTURAL_BEAMS, valueType: "quantity", kind: "length", unit: "mm", group: "Structural design", description: "Explicit positive member-level absolute deflection limit. Project-wide criteria are outside this member setting.", ifc: { pset: "MutinyBIM_Structural", property: "AbsoluteDeflectionLimit" } },
    { key: "struct.occupancy", label: "Live load use", classes: DECKS, valueType: "text", group: "Structural", description: "The use the deck's live load comes from (struct.roof_ordinary, office_space).", ifc: { pset: "MutinyBIM_Structural", property: "LiveLoadUse" } },
    ...anchorParameters(),
    { key: "struct.footing_thickness_mm", label: "Footing thickness", classes: ["struct.footing"], valueType: "quantity", kind: "length", unit: "mm", group: "Structural", description: "Thickness of a concrete footing below its top of footing elevation (a pad footing without one is 18 in.).", ifc: { pset: "MutinyBIM_Structural", property: "FootingThickness" } },
    ...padDesignParameters(),
    { key: FOOTING_OUTLINE_KEY, label: "Footing outline", classes: ["struct.footing"], valueType: "text", maxLength: OUTLINE_MAX_VERTICES * 40, group: "Structural", description: "A footing's own polygon footprint as compact JSON: a list of [x, y] corners in mm in the footing's frame (relative to its position, before its rotation), a simple polygon, concave allowed. Absent: the footing is its width by depth rectangle. Set by building.footing's outline and building.joinFootings. A footing drawn with an outline has the outline's bounding box as its size; a joined footing's size field keeps the survivor's original rectangle, and every reader (plan, 3D, schedule, takeoff, IFC, load path) takes the extent from the outline instead.", ifc: { pset: "MutinyBIM_Structural", property: "FootingOutline" } },
    { key: FOOTING_STEPS_KEY, label: "Footing steps", classes: ["struct.footing"], valueType: "text", maxLength: STEPS_MAX_CORNERS * 40, group: "Structural", description: "A footing whose bottom steps down, as compact JSON: a list of { thicknessMm, outlines } steps in increasing depth. thicknessMm is the depth below the top of footing in mm; outlines is a list of polygons ([x, y] corners in the footing's frame, like the outline) that are that deep. Each step lies inside the one above, so the first is the whole footprint. Concrete is the sum of the slabs between depths, never a single thickness. Set by building.joinFootings when the footings it joins differ in thickness; struct.footing_thickness_mm is then the deepest depth.", ifc: { pset: "MutinyBIM_Structural", property: "FootingSteps" } },
    { key: FOOTING_BUTTS_KEY, copyReference: { idsIn: "pads" }, label: "Butts to", classes: ["struct.footing"], valueType: "text", maxLength: 1200, group: "Structural", description: "The pad footings a strip footing runs into, as { pads: [element ids], tolMm }. A link, not a merge: each footing keeps its own id, mark and schedule row, and the strip's body and concrete leave out the part under each pad (counted once, in the pad), keeping any part deeper than the pad's bottom. Live: editing a pad moves the strip's end. Set by building.buttFooting; released by building.unbuttFooting. States nothing about structural continuity. Not written to IFC: it names element ids, which a re-import replaces, so the file carries the strip's trimmed body instead and a re-imported strip is that trimmed shape, no longer linked." },
    { key: FOOTING_JOINED_KEY, label: "Joined from", classes: ["struct.footing"], valueType: "text", maxLength: 400, group: "Structural", description: "The marks of the footings a join absorbed into this one, kept as a record.", ifc: { pset: "MutinyBIM_Structural", property: "FootingJoinedFrom" } },
    ...wallParameters(),
    { key: "struct.pedestal_height_mm", label: "Pedestal height", classes: ["struct.pedestal"], valueType: "quantity", kind: "length", unit: "mm", group: "Structural", description: "Height of a concrete foundation pedestal from its bottom elevation (its placement offset above its level) to its top. A positive height is required for its body, quantity and bearing.", ifc: { pset: "MutinyBIM_Structural", property: "PedestalHeight" } },
    { key: "struct.pedestal_shape", label: "Pedestal shape", classes: ["struct.pedestal"], valueType: "choice", choices: ["rectangular", "round"], group: "Structural", description: "Plan shape: rectangular (width by depth, turned by its rotation) or round (its width is the diameter). Absent reads as rectangular.", ifc: { pset: "MutinyBIM_Structural", property: "PedestalShape" } },
    { key: "struct.pile_length_mm", label: "Pile length", classes: ["struct.pile"], valueType: "quantity", kind: "length", unit: "mm", group: "Structural", description: "Length from the pile top to its tip. Specify a positive length on the pile or its type for takeoff and IFC export.", ifc: { pset: "MutinyBIM_Structural", property: "PileLength" } },
  ],
};

/** The quantity keys the load path totals, in newtons (the kernel's SI for force). */
export const LOAD_KEYS = { dead: "struct.dead_load", live: "struct.live_load", equipment: "struct.equipment_load" } as const;

/** The network adapter id the gravity-load service names. */
export const LOAD_PATH_ADAPTER_ID = "struct.load_path";
export const GRAVITY_LOAD_SERVICE_ID = "struct.gravity_load";

/** What the gravity load path is, on the service registry. */
export const GRAVITY_LOAD_SERVICE: ServiceRow = {
  id: GRAVITY_LOAD_SERVICE_ID,
  label: "Gravity load path",
  discipline: "structure",
  medium: "structural",
  regime: "structural",
  connector: "member",
  adapter: LOAD_PATH_ADAPTER_ID,
  quantities: [LOAD_KEYS.dead, LOAD_KEYS.live, LOAD_KEYS.equipment],
  asSystem: false,
  asLoad: false,
  ifc: { system: "IfcStructuralAnalysisModel", predefinedType: "LOADING_3D" },
};
