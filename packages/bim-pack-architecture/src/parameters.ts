import type { PackParameterSet } from "@permitzip/bim-pack/runtime";

/** Room bounding is the kernel's own parameter (`room_bounding`, beside the bounding point): a wall type sets it under that key. */
export { ROOM_BOUNDING_INSTANCE_KEY as ROOM_BOUNDING_KEY } from "@permitzip/bim-pack/runtime";

/**
 * Type parameters for walls, doors, windows, floors and ceilings. Set on the
 * element type (an instance's own value wins); each maps to its IFC4 common
 * property set by name. Ratings that the AEC library already defines (a
 * wall's `arch.fire_resistance`, a door's `arch.fire_rating`) are read, not
 * redefined. Enumerated values are IFC schema identifiers.
 */

export const FRAME_DEPTH_KEY = "architecture.frame_depth";
export const SMOKE_BARRIER_KEY = "architecture.smoke_barrier";
export const DOOR_OPERATION_KEY = "architecture.door_operation";
export const GLAZED_LEAF_KEY = "architecture.glazed_leaf";
export const GLAZING_DIVIDERS_KEY = "architecture.glazing_dividers";
export const DOOR_SWING_KEY = "architecture.door_swing";
export const DOOR_HANDING_KEY = "architecture.door_handing";
/** A sliding door whose leaf runs into a pocket inside its wall. IFC has no pocket operation: the door stays SLIDING_TO_LEFT / RIGHT and this rides beside it. */
export const DOOR_POCKET_KEY = "architecture.door_pocket";
export const POCKET_OPERATIONS: readonly string[] = ["SLIDING_TO_LEFT", "SLIDING_TO_RIGHT", "DOUBLE_DOOR_SLIDING"];
export const WINDOW_PARTITIONING_KEY = "architecture.window_partitioning";

const WALL_FUNCTIONS = ["STANDARD", "PARTITIONING", "PLUMBINGWALL", "SHEAR", "PARAPET", "CURTAIN", "MOVABLE", "SOLIDWALL", "ELEMENTEDWALL", "POLYGONAL", "RETAININGWALL", "WAVEWALL", "USERDEFINED", "NOTDEFINED"];
const ROOF_FORMS = ["FLAT", "SHED", "GABLE", "HIP"];
const STAIR_FORMS = ["STRAIGHT", "L_SHAPE", "U_SHAPE"];
const STAIR_TURNS = ["LEFT", "RIGHT"];
export const RAILING_STYLES = ["GLASS", "PICKET", "CABLE", "HORIZONTAL_BAR", "SOLID"] as const;
export const DOOR_OPERATIONS = [
  "SINGLE_SWING_LEFT",
  "SINGLE_SWING_RIGHT",
  "DOUBLE_DOOR_SINGLE_SWING",
  "DOUBLE_SWING_LEFT",
  "DOUBLE_SWING_RIGHT",
  "DOUBLE_DOOR_DOUBLE_SWING",
  "SLIDING_TO_LEFT",
  "SLIDING_TO_RIGHT",
  "DOUBLE_DOOR_SLIDING",
  "FOLDING_TO_LEFT",
  "FOLDING_TO_RIGHT",
  "DOUBLE_DOOR_FOLDING",
  "REVOLVING",
  "ROLLINGUP",
  "SWING_FIXED_LEFT",
  "SWING_FIXED_RIGHT",
  "USERDEFINED",
  "NOTDEFINED",
] as const;
export const DOOR_SWING_DIRECTIONS = ["INWARD", "OUTWARD"] as const;
export const DOOR_HANDINGS = ["LH", "RH", "LHR", "RHR"] as const;
export const WINDOW_PARTITIONING = ["SINGLE_PANEL", "DOUBLE_PANEL_VERTICAL", "DOUBLE_PANEL_HORIZONTAL", "TRIPLE_PANEL_VERTICAL", "TRIPLE_PANEL_HORIZONTAL", "TRIPLE_PANEL_BOTTOM", "TRIPLE_PANEL_TOP", "TRIPLE_PANEL_LEFT", "TRIPLE_PANEL_RIGHT", "USERDEFINED", "NOTDEFINED"] as const;
const SLAB_FUNCTIONS = ["FLOOR", "ROOF", "LANDING", "BASESLAB", "USERDEFINED", "NOTDEFINED"];

const OWN_PSET = "MutinyBIM_Architecture";

export const ARCHITECTURE_PARAMETER_SET: PackParameterSet = {
  id: "architecture.types",
  label: "Architecture types",
  parameters: [
    { key: "architecture.insulation_thickness_mm", label: "Insulation thickness", classes: ["arch.rafter_insulation"], valueType: "quantity", kind: "length", unit: "mm", group: "Dimensions", description: "Thickness measured perpendicular to the roof face." },
    { key: "architecture.wall_function", label: "Wall function", classes: ["arch.wall"], valueType: "choice", choices: WALL_FUNCTIONS, group: "Identity", description: "What the wall is for (a plumbing wall, a shear wall); its IFC wall type.", ifc: { pset: OWN_PSET, property: "WallFunction" } },
    { key: "architecture.sectional_track_radius_mm", label: "Track radius", classes: ["arch.sectional_door"], valueType: "quantity", kind: "length", unit: "mm", group: "Door operation", description: "Nominal track radius used by this generic sectional-door type." },
    { key: "architecture.sectional_lift_type", label: "Lift type", classes: ["arch.sectional_door"], valueType: "choice", choices: ["standard", "high_lift"], group: "Door operation", description: "Vertical travel arrangement for the track. Confirm required clearances with the selected door manufacturer." },
    { key: "architecture.sectional_high_lift_mm", label: "High lift", classes: ["arch.sectional_door"], valueType: "quantity", kind: "length", unit: "mm", group: "Door operation", description: "How far the vertical track continues above the head before it curves (high-lift doors only)." },
    { key: "architecture.sectional_section_count", label: "Door sections", classes: ["arch.sectional_door"], valueType: "quantity", kind: "count", unit: "ea", group: "Door operation", description: "Number of horizontal door sections across the door height." },
    { key: "architecture.sectional_operator", label: "Operator", classes: ["arch.sectional_door"], valueType: "choice", choices: ["trolley", "jackshaft"], group: "Door operation", description: "Generic operator arrangement for service-side planning." },
    { key: "architecture.keep_out_headroom_mm", label: "Required headroom", classes: ["arch.sectional_door"], valueType: "quantity", kind: "length", unit: "mm", group: "Clearance zones", description: "Generic clearance from the top of the opening to the lowest obstruction, over the whole track run. Confirm the value against the selected door manufacturer." },
    { key: "architecture.keep_out_backroom_mm", label: "Required backroom", classes: ["arch.sectional_door"], valueType: "quantity", kind: "length", unit: "mm", group: "Clearance zones", description: "Generic depth of the overhead track run into the building, from the inside face of the host wall, at track height. Confirm the value against the selected door manufacturer." },
    { key: "architecture.keep_out_sideroom_left_mm", label: "Left sideroom", classes: ["arch.sectional_door"], valueType: "quantity", kind: "length", unit: "mm", group: "Clearance zones", description: "Generic required width to the left of the opening." },
    { key: "architecture.keep_out_sideroom_right_mm", label: "Right sideroom", classes: ["arch.sectional_door"], valueType: "quantity", kind: "length", unit: "mm", group: "Clearance zones", description: "Generic required width to the right of the opening." },
    { key: "architecture.keep_out_operator_service_mm", label: "Operator service depth", classes: ["arch.sectional_door"], valueType: "quantity", kind: "length", unit: "mm", group: "Clearance zones", description: "Depth reserved for access to the operator on its jamb side." },
    { key: "architecture.keep_out_operator_side", label: "Operator side", classes: ["arch.sectional_door"], valueType: "choice", choices: ["left", "right"], group: "Clearance zones", description: "The jamb side reserved for operator service access." },
    { key: "architecture.total_thickness", label: "Total thickness", classes: ["arch.wall"], valueType: "quantity", kind: "length", unit: "mm", group: "Dimensions", description: "The type's thickness, from its layers when it has them.", ifc: { qto: "Qto_WallBaseQuantities", quantity: "Width" } },
    { key: "architecture.is_external", label: "External", classes: ["arch.wall", "arch.door", "arch.window", "arch.slab"], valueType: "boolean", group: "Identity", ifc: { pset: "Pset_WallCommon", property: "IsExternal" } },
    { key: "architecture.load_bearing", label: "Load bearing", classes: ["arch.wall", "arch.slab"], valueType: "boolean", group: "Identity", ifc: { pset: "Pset_WallCommon", property: "LoadBearing" } },
    { key: "architecture.acoustic_rating", label: "Acoustic rating", classes: ["arch.wall", "arch.door", "arch.window", "arch.ceiling"], valueType: "text", group: "Ratings", description: "A sound class (STC 50).", ifc: { pset: "Pset_WallCommon", property: "AcousticRating" } },
    { key: SMOKE_BARRIER_KEY, label: "Smoke barrier", classes: ["arch.wall", "arch.door"], valueType: "boolean", group: "Ratings", ifc: { pset: OWN_PSET, property: "SmokeBarrier" } },
    { key: DOOR_OPERATION_KEY, label: "Operation", classes: ["arch.door"], valueType: "choice", choices: [...DOOR_OPERATIONS], group: "Identity", description: "IFC4 door operation type (single/double swing, double-acting, sliding, folding, overhead rolling, revolving, or swing-with-fixed-panel).", ifc: { pset: OWN_PSET, property: "OperationType", readAttribute: "OperationType" } },
    { key: GLAZED_LEAF_KEY, label: "Glazed leaf", classes: ["arch.door"], valueType: "boolean", group: "Identity", description: "Fit a glass pane in the moving leaf of a single left- or right-hinged swing door. The frame keeps its material.", ifc: { pset: OWN_PSET, property: "GlazedLeaf" } },
    { key: GLAZING_DIVIDERS_KEY, label: "Glazing dividers", classes: ["arch.door"], valueType: "text", group: "Identity", description: "Horizontal and vertical divider positions as fractions of the clear glass in a single swing leaf.", ifc: { pset: OWN_PSET, property: "GlazingDividers" } },
    { key: DOOR_SWING_KEY, label: "Swing direction", classes: ["arch.door"], valueType: "choice", choices: [...DOOR_SWING_DIRECTIONS], group: "Identity", description: "Which side of the host wall the door opens toward (INWARD = wall left face +1, OUTWARD = wall right face -1; overridden by explicit host.side).", ifc: { pset: OWN_PSET, property: "SwingDirection" } },
    { key: DOOR_HANDING_KEY, label: "Handing", classes: ["arch.door"], valueType: "choice", choices: [...DOOR_HANDINGS], group: "Identity", description: "Standard hardware handing (LH, RH, LHR, RHR); defaults hinge and swing side when operation/side are unset.", ifc: { pset: OWN_PSET, property: "Handing" } },
    { key: DOOR_POCKET_KEY, label: "Pocket", classes: ["arch.door"], valueType: "boolean", group: "Identity", description: "A sliding door (SLIDING_TO_LEFT, SLIDING_TO_RIGHT or DOUBLE_DOOR_SLIDING) whose leaf slides into a pocket inside the wall; the plan draws the pocket.", ifc: { pset: OWN_PSET, property: "Pocket", trueWhen: { key: DOOR_OPERATION_KEY, oneOf: POCKET_OPERATIONS } } },
    { key: FRAME_DEPTH_KEY, label: "Frame depth", classes: ["arch.door", "arch.window", "arch.cased_opening"], valueType: "quantity", kind: "length", unit: "mm", group: "Dimensions", description: "How deep the frame is across the wall; blank: as deep as the wall." },
    { key: WINDOW_PARTITIONING_KEY, label: "Partitioning", classes: ["arch.window"], valueType: "choice", choices: [...WINDOW_PARTITIONING], group: "Identity", ifc: { pset: OWN_PSET, property: "PartitioningType", readAttribute: "PartitioningType" } },
    { key: "architecture.slab_function", label: "Floor function", classes: ["arch.slab"], valueType: "choice", choices: SLAB_FUNCTIONS, group: "Identity", description: "A floor, a roof, a landing or a base slab; its IFC slab type.", ifc: { pset: OWN_PSET, property: "SlabFunction" } },
    { key: "architecture.roof_form", label: "Roof form", classes: ["arch.roof"], valueType: "choice", choices: ROOF_FORMS, group: "Identity", description: "Flat, single-slope shed, pitched gable, or four-slope hip roof.", ifc: { pset: OWN_PSET, property: "RoofForm" } },
    { key: "architecture.stair_form", label: "Stair form", classes: ["arch.stair"], valueType: "choice", choices: STAIR_FORMS, group: "Identity", description: "Straight run, 90° L-shape quarter-turn with landing, or 180° U-shape switchback with mid-landing.", ifc: { pset: OWN_PSET, property: "StairForm" } },
    { key: "architecture.stair_turn", label: "Stair turn direction", classes: ["arch.stair"], valueType: "choice", choices: STAIR_TURNS, group: "Identity", description: "Turn direction at the mid-landing when climbing (left or right).", ifc: { pset: OWN_PSET, property: "StairTurn" } },
    { key: "architecture.railing_style", label: "Railing style", classes: ["arch.railing"], valueType: "choice", choices: [...RAILING_STYLES], group: "Identity", description: "Guardrail infill assembly: tempered glass panel, vertical pickets, horizontal tensioned cables, horizontal bars, or solid knee-wall guard.", ifc: { pset: OWN_PSET, property: "RailingStyle" } },
    { key: "architecture.railing_height_mm", label: "Guard height", classes: ["arch.railing"], valueType: "quantity", kind: "length", unit: "mm", group: "Dimensions", description: "Top rail height above finished floor (IBC 1015.3 commercial minimum: 42\" / 1067 mm; residential / handrail: 36\" / 914 mm).", ifc: { pset: "Pset_RailingCommon", property: "Height" } },
    { key: "architecture.post_spacing_mm", label: "Post spacing", classes: ["arch.railing"], valueType: "quantity", kind: "length", unit: "mm", group: "Dimensions", description: "Maximum on-center spacing between structural railing posts (default 5'-0\" / 1524 mm).", ifc: { pset: OWN_PSET, property: "PostSpacing" } },
    { key: "architecture.baluster_spacing_mm", label: "Baluster / cable spacing", classes: ["arch.railing"], valueType: "quantity", kind: "length", unit: "mm", group: "Dimensions", description: "On-center spacing between vertical pickets or horizontal cables (<= 4\" / 102 mm clear per IBC 1015.4 sphere rule).", ifc: { pset: OWN_PSET, property: "BalusterSpacing" } },
    { key: "architecture.rail_handrail", label: "Secondary handrail", classes: ["arch.railing"], valueType: "boolean", group: "Identity", description: "Include an ADA graspable secondary handrail mounted at 36\" (914 mm) along the interior face.", ifc: { pset: OWN_PSET, property: "SecondaryHandrail" } },
    { key: "architecture.thermal_transmittance", label: "Thermal transmittance (U-value)", classes: ["arch.wall", "arch.door", "arch.window", "arch.slab", "arch.roof"], valueType: "quantity", kind: "thermal_transmittance", unit: "W/m2.K", group: "Envelope", description: "Overall U-value for building envelope heat-loss calculations, formatted in Btu/(h·ft²·°F) or W/(m²·K) by the active unit profile.", ifc: { pset: "Pset_WallCommon", property: "ThermalTransmittance" } },
    { key: "architecture.r_value", label: "Thermal resistance (R-value)", classes: ["arch.wall", "arch.slab", "arch.roof", "arch.ceiling"], valueType: "quantity", kind: "thermal_resistance_area", unit: "m2.K/W", group: "Envelope", description: "Assembly thermal insulance (R-value), formatted in h·ft²·°F/Btu or m²·K/W by the active unit profile.", ifc: { pset: OWN_PSET, property: "RValue" } },
    { key: "architecture.shgc", label: "Solar heat gain (SHGC)", classes: ["arch.window", "arch.door", "arch.wall"], valueType: "quantity", kind: "dimensionless", unit: "1", group: "Envelope", description: "Solar heat gain coefficient, authored as a fraction from 0 to 1 for glazing and curtain-wall assemblies.", ifc: { pset: "Pset_GlazingProperties", property: "SolarHeatGainTransmittance" } },
    { key: "architecture.glazing_visible_transmittance", label: "Glazing visible-light transmittance", classes: ["arch.window", "arch.door"], valueType: "quantity", kind: "dimensionless", unit: "1", group: "Envelope", description: "Authored visible light transmitted by the glazing at normal incidence. Enter a fraction from 0 to 1, not a percent.", ifc: { pset: "Pset_DoorWindowGlazingType", property: "VisibleLightTransmittance" } },
    { key: "architecture.glazing_visible_reflectance", label: "Glazing visible-light reflectance", classes: ["arch.window", "arch.door"], valueType: "quantity", kind: "dimensionless", unit: "1", group: "Envelope", description: "Authored visible light reflected by the glazing at normal incidence. Enter a fraction from 0 to 1, not a percent.", ifc: { pset: "Pset_DoorWindowGlazingType", property: "VisibleLightReflectance" } },
    { key: "architecture.glazing_summer_u_value", label: "Glazing summer U-value", classes: ["arch.window", "arch.door"], valueType: "quantity", kind: "thermal_transmittance", unit: "W/m2.K", group: "Envelope", description: "Authored summer U-value of the glazing only. Does not include the frame.", ifc: { pset: "Pset_DoorWindowGlazingType", property: "ThermalTransmittanceSummer" } },
    { key: "architecture.glazing_winter_u_value", label: "Glazing winter U-value", classes: ["arch.window", "arch.door"], valueType: "quantity", kind: "thermal_transmittance", unit: "W/m2.K", group: "Envelope", description: "Authored winter U-value of the glazing only. Does not include the frame.", ifc: { pset: "Pset_DoorWindowGlazingType", property: "ThermalTransmittanceWinter" } },
    { key: "architecture.glazing_solar_absorption", label: "Glazing solar absorption", classes: ["arch.window", "arch.door"], valueType: "quantity", kind: "dimensionless", unit: "1", group: "Envelope", description: "Authored fraction of incident solar energy absorbed by the glass, from 0 to 1.", ifc: { pset: "Pset_DoorWindowGlazingType", property: "SolarAbsorption" } },
    { key: "architecture.glazing_solar_reflectance", label: "Glazing solar reflectance", classes: ["arch.window", "arch.door"], valueType: "quantity", kind: "dimensionless", unit: "1", group: "Envelope", description: "Authored fraction of incident solar energy reflected by the glass, from 0 to 1.", ifc: { pset: "Pset_DoorWindowGlazingType", property: "SolarReflectance" } },
    { key: "architecture.glazing_solar_transmittance", label: "Glazing solar transmittance", classes: ["arch.window", "arch.door"], valueType: "quantity", kind: "dimensionless", unit: "1", group: "Envelope", description: "Authored fraction of incident solar energy directly transmitted by the glass, independent of SHGC.", ifc: { pset: "Pset_DoorWindowGlazingType", property: "SolarTransmittance" } },
    { key: "architecture.glazing_shading_coefficient", label: "Glazing shading coefficient", classes: ["arch.window", "arch.door"], valueType: "quantity", kind: "dimensionless", unit: "1", group: "Envelope", description: "Authored legacy shading fraction from 0 to 1. Never calculated from SHGC.", ifc: { pset: "Pset_DoorWindowGlazingType", property: "ShadingCoefficient" } },
    { key: "architecture.glazing_layer_count", label: "Glass layers", classes: ["arch.window", "arch.door"], valueType: "quantity", kind: "count", unit: "ea", group: "Envelope", description: "Authored positive whole count of glass layers within the frame.", ifc: { pset: "Pset_DoorWindowGlazingType", property: "GlassLayers" } },
    { key: "architecture.glazing_thickness_1", label: "Inner glass thickness", classes: ["arch.window", "arch.door"], valueType: "quantity", kind: "length", unit: "mm", group: "Envelope", description: "Authored positive thickness of the first, inner layer.", ifc: { pset: "Pset_DoorWindowGlazingType", property: "GlassThickness1" } },
    { key: "architecture.glazing_thickness_2", label: "Second glass thickness", classes: ["arch.window", "arch.door"], valueType: "quantity", kind: "length", unit: "mm", group: "Envelope", description: "Authored positive thickness of the second, intermediate or outer layer.", ifc: { pset: "Pset_DoorWindowGlazingType", property: "GlassThickness2" } },
    { key: "architecture.glazing_thickness_3", label: "Third glass thickness", classes: ["arch.window", "arch.door"], valueType: "quantity", kind: "length", unit: "mm", group: "Envelope", description: "Authored positive thickness of the third, outer layer.", ifc: { pset: "Pset_DoorWindowGlazingType", property: "GlassThickness3" } },
    { key: "architecture.glazing_fill_gas", label: "Glass gap fill gas", classes: ["arch.window", "arch.door"], valueType: "text", group: "Envelope", description: "Authored gas name from the glazing specification.", ifc: { pset: "Pset_DoorWindowGlazingType", property: "FillGas" } },
    { key: "architecture.glazing_colour", label: "Glass colour", classes: ["arch.window", "arch.door"], valueType: "text", group: "Envelope", description: "Authored tint or colour from the glazing specification.", ifc: { pset: "Pset_DoorWindowGlazingType", property: "GlassColour" } },
    { key: "architecture.glazing_tempered", label: "Tempered glass", classes: ["arch.window", "arch.door"], valueType: "boolean", group: "Envelope", description: "Whether the specified glazing is tempered.", ifc: { pset: "Pset_DoorWindowGlazingType", property: "IsTempered" } },
    { key: "architecture.glazing_laminated", label: "Laminated glass", classes: ["arch.window", "arch.door"], valueType: "boolean", group: "Envelope", description: "Whether the specified glazing is laminated.", ifc: { pset: "Pset_DoorWindowGlazingType", property: "IsLaminated" } },
    { key: "architecture.glazing_coated", label: "Coated glass", classes: ["arch.window", "arch.door"], valueType: "boolean", group: "Envelope", description: "Whether the specified glazing is coated.", ifc: { pset: "Pset_DoorWindowGlazingType", property: "IsCoated" } },
    { key: "architecture.glazing_wired", label: "Wired glass", classes: ["arch.window", "arch.door"], valueType: "boolean", group: "Envelope", description: "Whether the specified glazing contains wire mesh.", ifc: { pset: "Pset_DoorWindowGlazingType", property: "IsWired" } },
    { key: "architecture.glazing_area_fraction", label: "Fraction of opening glazed", classes: ["arch.window", "arch.door"], valueType: "quantity", kind: "dimensionless", unit: "1", group: "Envelope", description: "Authored ratio of glass area to total opening area, greater than 0 and at most 1; not inferred from dimensions.", ifc: { pset: "Pset_WindowCommon", property: "GlazingAreaFraction" } },
  ],
};
