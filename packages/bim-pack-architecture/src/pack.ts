/**
 * The Architecture first-party add-on: the building itself. Its classes are
 * the ones the kernel used to carry (`arch.wall`…, ids unchanged), its type
 * parameters, its assembly ratings, door and window plan graphics, and its
 * own roof and stair kinds, door and window bodies in 3D, and how roofs and stairs come in from IFC. Ids stay bare (`keepsBareIds`)
 * because the classes it takes over from the kernel keep their stored ids.
 * Joins, voids and room bounding for the kernel's wall and opening are the
 * kernel's own rows, so they work with this add-on off.
 */
import { ARCHITECTURE_MANIFEST, contribute, definePack, type ErasedContribution, type Pack } from "@permitzip/bim-kernel/packs";
import { FLOOR_FINISH_ROW } from "./floor-finish-guard";
import { OPENING_KEEP_OUT } from "./opening-keep-out";
import { CATALOG_ENTRY_POINT, DERIVED_ZONE_RULE_POINT, CLASS_PLAN_GRAPHICS_POINT, CLASS_SOLIDS_POINT, ELEMENT_KIND_POINT, FIELD_PROVIDER_POINT, LIBRARY_ROWS_POINT, LINKED_PLAN_DISPLAY_POINT, MATERIAL_LAYER_SET_POINT, MATERIAL_POINT, STARTER_ELEMENT_TYPE_POINT, SURFACE_FACE_POINT, VIEW_GRAPHICS_POINT } from "@permitzip/bim-kernel";
import { ARCHITECTURE_LINKED_PLAN_DISPLAY } from "./linked-plan-display";
import { ARCHITECTURE_FIELD_PROVIDER } from "./fields";
import { ARCHITECTURE_IFC_RELATIONS, IFC_RELATION_POINT } from "./ifc";
import { ARCHITECTURE_IMPORT_RULES, IFC_IMPORT_RULE_POINT } from "./import";
import { stairArrivalRule } from "./stair-arrival-rule";
import { wallRatingRule } from "./wall-rating-rule";
import { doorClearanceRule, exteriorDoorLandingRule } from "./door-clearance-rule";
import { BUILDING_CODE_RULES } from "./building-code-rules";
import { LINT_RULE_POINT, CLASS_POINT, PARAMETER_SET_POINT, TAG_STYLE_PRESET_POINT } from "@permitzip/bim-pack/runtime";
import { ARCHITECTURE_TAG_PRESETS } from "./tags";
import { RATING_KIND_POINT } from "@permitzip/bim-kernel/rated-routes";
import { ARCHITECTURE_PLAN_GRAPHICS } from "./graphics";
import { ARCHITECTURE_BODIES } from "./bodies";
import { COMPONENT_FOOTPRINT_PLAN_GRAPHICS, COMPONENT_FOOTPRINT_VIEW_ROW } from "./component-footprints";
import { ROOF_KIND_ROW, STAIR_KIND_ROW, ROOF_SURFACE_FACE_ROW } from "./kinds";
import { RAILING_KIND_ROW } from "./railing";
import { SWEEP_KIND_ROW } from "./sweep";
import { RAFTER_INSULATION_ROW } from "./rafter-insulation";
import { ARCHITECTURE_CLASSES } from "./classes";
import { ARCHITECTURE_PARAMETER_SET } from "./parameters";
import { ARCHITECTURE_RATINGS } from "./ratings";
import { ARCHITECTURE_SCHEDULE_TEMPLATES } from "./schedules";
import { ARCHITECTURE_KEYNOTE_TABLES } from "./keynotes";
import { ARCHITECTURE_STARTER_TYPES } from "./starter-types";
import { ARCHITECTURE_MATERIALS } from "./materials";
import { ARCHITECTURE_LAYER_SETS } from "./layer-sets";

export const ARCHITECTURE_KIND_ROWS = [ROOF_KIND_ROW, STAIR_KIND_ROW, RAILING_KIND_ROW, RAFTER_INSULATION_ROW, SWEEP_KIND_ROW] as const;

export const ARCHITECTURE_CONTRIBUTIONS: readonly ErasedContribution[] = [contribute(CATALOG_ENTRY_POINT, [FLOOR_FINISH_ROW]), contribute(DERIVED_ZONE_RULE_POINT, [OPENING_KEEP_OUT]), contribute(LINT_RULE_POINT, [stairArrivalRule, wallRatingRule, ...BUILDING_CODE_RULES, doorClearanceRule, exteriorDoorLandingRule]), contribute(CLASS_POINT, ARCHITECTURE_CLASSES), contribute(PARAMETER_SET_POINT, [ARCHITECTURE_PARAMETER_SET]), contribute(RATING_KIND_POINT, ARCHITECTURE_RATINGS), contribute(CLASS_PLAN_GRAPHICS_POINT, [...ARCHITECTURE_PLAN_GRAPHICS, COMPONENT_FOOTPRINT_PLAN_GRAPHICS]), contribute(VIEW_GRAPHICS_POINT, [COMPONENT_FOOTPRINT_VIEW_ROW]), contribute(ELEMENT_KIND_POINT, ARCHITECTURE_KIND_ROWS), contribute(FIELD_PROVIDER_POINT, [{ id: "architecture.building", provider: ARCHITECTURE_FIELD_PROVIDER, rank: 10 }]), contribute(IFC_RELATION_POINT, ARCHITECTURE_IFC_RELATIONS), contribute(IFC_IMPORT_RULE_POINT, ARCHITECTURE_IMPORT_RULES), contribute(LIBRARY_ROWS_POINT, [...ARCHITECTURE_SCHEDULE_TEMPLATES, ...ARCHITECTURE_KEYNOTE_TABLES]), contribute(CLASS_SOLIDS_POINT, ARCHITECTURE_BODIES), contribute(LINKED_PLAN_DISPLAY_POINT, ARCHITECTURE_LINKED_PLAN_DISPLAY), contribute(TAG_STYLE_PRESET_POINT, ARCHITECTURE_TAG_PRESETS), contribute(STARTER_ELEMENT_TYPE_POINT, ARCHITECTURE_STARTER_TYPES), contribute(SURFACE_FACE_POINT, [ROOF_SURFACE_FACE_ROW]), contribute(MATERIAL_POINT, ARCHITECTURE_MATERIALS), contribute(MATERIAL_LAYER_SET_POINT, ARCHITECTURE_LAYER_SETS)];

export const ARCHITECTURE_PACK: Pack = definePack(ARCHITECTURE_MANIFEST, ARCHITECTURE_CONTRIBUTIONS);
