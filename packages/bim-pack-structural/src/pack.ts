import { SLAB_TAG_FIELD_RESOLVER } from "./slab-types";
import { FOUNDATION_TAG_FIELD_RESOLVER } from "./foundation-types";
import {
  BLOCK_DEPENDENCY_POINT,
  CALC_POINT,
  CLASS_PLAN_GRAPHICS_POINT,
  CLASS_POINT,
  CLASS_SOLIDS_POINT,
  COMMAND_POINT,
  COMPONENT_FORM_POINT,
  DERIVED_ZONE_RULE_POINT,
  ELEMENT_KIND_POINT,
  LIBRARY_ROWS_POINT,
  LINKED_PLAN_DISPLAY_POINT,
  LINKED_REFERENCE_POINT,
  LINT_RULE_POINT,
  MATERIAL_POINT,
  NETWORK_ADAPTER_POINT,
  PACK_READ_POINT,
  PARAMETER_SET_POINT,
  SECTION_PARAMETER_POINT,
  SURFACE_FACE_POINT,
  SERVICE_POINT,
  SPACE_USE_POINT,
  SPACE_USE_RATE_POINT,
  SPACE_USE_RATE_VALUE_POINT,
  SYMBOL_POINT,
  ZONE_PURPOSE_POINT,
  contribute,
  definePack,
  FIELD_PROVIDER_POINT,
  FIELD_RESOLVER_POINT,
  VIEW_GRAPHICS_POINT,
  TAG_STYLE_PRESET_POINT,
  type RuleDef,
} from "@permitzip/bim-pack/runtime";
import { DELETE_PAD_CALC_COMMAND, PAD_CALC_RECORD_ROW, SAVE_PAD_CALC_COMMAND } from "./pad-calc-record";
import { CATALOG_ENTRY_POINT, MEASURE_RULE_POINT, elementsOfKind } from "@permitzip/bim-kernel";
import { STRUCTURAL_MANIFEST } from "@permitzip/bim-kernel/packs";
import { CALC_SHEET_POINT } from "@permitzip/bim-kernel/calc-sheets";
import { ANCHOR_ASSEMBLY_BODY, ANCHOR_ASSEMBLY_PLAN_GRAPHICS } from "./anchorage-views";
import { ANCHOR_ASSEMBLY_MEASURE_RULE, ANCHOR_FIELD_PROVIDER, ANCHOR_SCHEDULE_TEMPLATES } from "./anchorage-fields";
import { anchorGeometryRule, anchorReviewRule } from "./anchorage-lint";
import { STRUCTURAL_BODIES, pileLengthMm } from "./bodies";
import { STRUCTURAL_COMPONENT_FORMS, STRUCTURAL_DETAIL_SYMBOLS } from "./detail-components";
import { STRUCTURAL_PLAN_SYMBOLS, STRUCTURAL_PLAN_SYMBOL_FORMS } from "./plan-symbols";
import { SIMPLE_BEAM_CALC } from "./calc";
import { GRAVITY_LOAD_PATH_CALC } from "./gravity-load-path-calc";
import { readFootingOutline, readFootingSteps } from "./footing-outline";
import { readFootingButts } from "./footing-butt";
import { footingButt } from "./bodies";
import { FOOTING_BLOCK_DEPENDENCY, SPREAD_FOOTING_SHEET } from "./footing-sheet";
import { PAD_ASSEMBLY_SHEET } from "./pad-assembly-sheet";
import { RC_COLUMN_CALC } from "./rc-column";
import { SPREAD_FOOTING_CALC } from "./spread-footing";
import { PAD_ASSEMBLY_CALC } from "./pad-assembly";
import { WALL_FOOTING_CALC } from "./wall-footing";
import { GRAVITY_LOAD_SERVICE, STRUCT_CLASSES, STRUCT_PARAMETER_SET } from "./catalog";
import { STRUCTURAL_CLASSES } from "./classes";
import { COLUMN_HEAD_CONTACT_COMMAND, COLUMN_HEAD_CONTACT_ROW } from "./column-head-contact";
import { COLUMN_HEAD_CONTACT_RULE } from "./column-head-check";
import { STRUCTURAL_FIELD_PROVIDER } from "./fields";
import { STRUCTURAL_TAG_FIELD_RESOLVER } from "./tag-fields";
import { STRUCTURAL_ANNOTATION_VIEW_GRAPHICS } from "./annotation-view-graphics";
import { STRUCTURAL_TAG_PRESETS } from "./tag-styles";
import { STRUCTURAL_PLAN_GRAPHICS } from "./graphics";
import { STRUCT_LIBRARY_ROWS } from "./library-rows";
import { PRESTRESSED_MEMBER_CALC } from "./prestressed-calc";
import { PRESTRESSED_MEMBER_SHEET } from "./prestressed-sheet";
import { STRUCTURAL_LINKED_PLAN_DISPLAY } from "./linked-plan-display";
import { STRUCTURAL_LINKED_REFERENCE } from "./linked-reference";
import { BEAM_SECTION_UNRESOLVED_RULE_ID, BEAM_SECTION_UNRESOLVED_RULE_VERSION, beamSectionUnresolved, COLUMN_ON_BEAM_RULE_ID, COLUMN_ON_BEAM_SEVERITY, FOOTING_UNSUPPORTED_RULE_ID, FOOTING_UNSUPPORTED_RULE_VERSION, runColumnOnBeam, runFootingUnsupported } from "./lint";
import { LIVE_LOAD_RATE_TARGET, STRUCT_RATE_VALUES, STRUCT_SPACE_USES } from "./live-loads";
import { LOAD_PATH_ADAPTER } from "./load-path";
import { STRUCTURAL_READS } from "./reads";
import { BEARING_LENGTH_RULE_ID, beamEndUnsupportedRule, beamTypeReadIssue, bearingLengthRule, memberClashRule, steelConnectivityRule } from "./member-checks";
import { STRUCTURAL_MEASURE_RULES } from "./measure";
import { STRUCTURAL_MATERIALS } from "./materials";
import { STRUCTURAL_SCHEDULE_TEMPLATES } from "./schedules";
import { STRUCT_SECTION_PARAMETER } from "./section-parameter";
import { TRIBUTARY_PURPOSE, TRIBUTARY_RULE } from "./tributary-zone";
import { STRUCTURAL_CATALOG_ENTRY_ROWS } from "./catalog/entry-rows";
import { STRUCTURAL_LOAD_CRITERIA_READ } from "./load-criteria-read";
import { FOOTING_SURFACE_FACE_ROW, stemWallSupportRule } from "./stem-wall-rules";

export const STRUCT_PACK_ID = STRUCTURAL_MANIFEST.id;
export const STRUCT_PACK_VERSION = STRUCTURAL_MANIFEST.version;

const PILE_LENGTH_RULE: RuleDef = {
  id: "struct.pile_length_required",
  version: 1,
  pack: STRUCT_PACK_ID,
  severity: "error",
  title: "Pile with no valid length",
  scope: "element",
  kinds: ["component"],
  reads: ["element_type"],
  run(ctx, el) {
    if (el.kind !== "component" || (el.category !== "pile" && el.classId !== "struct.pile")) return;
    if (pileLengthMm(ctx.model.elements, el) !== null) return;
    ctx.emit({
      rule: "struct.pile_length_required",
      severity: "error",
      elementIds: [el.id],
      at: { level: ctx.levelNameOf(el), x_ft: el.position.x / 304.8, y_ft: el.position.y / 304.8, z_ft: 0 },
      message: "Set a positive length on this pile or its type. The pile is excluded from takeoff and blocks IFC export.",
    });
  },
};

const FOOTING_OUTLINE_RULE: RuleDef = {
  id: "struct.footing_outline_invalid",
  version: 1,
  pack: STRUCT_PACK_ID,
  severity: "error",
  title: "Footing with an outline that can't be used",
  scope: "element",
  kinds: ["component"],
  reads: [],
  run(ctx, el) {
    if (el.kind !== "component" || (el.category !== "footing" && !el.classId?.startsWith("struct.footing") && el.classId !== "struct.pile_cap")) return;
    const stated = readFootingOutline(el.values);
    const steps = readFootingSteps(el.values);
    const problem = stated.kind === "invalid" ? stated.reason : steps.kind === "invalid" ? steps.reason : null;
    if (problem === null) return;
    ctx.emit({
      rule: "struct.footing_outline_invalid",
      severity: "error",
      elementIds: [el.id],
      at: { level: ctx.levelNameOf(el), x_ft: el.position.x / 304.8, y_ft: el.position.y / 304.8, z_ft: 0 },
      message: `The footing outline or steps can't be used: ${problem}. The footing has no body, area or volume until it is fixed.`.slice(0, 220),
    });
  },
};

/** A strip footing's link to a pad (`struct.footing_butts_to`) that is no longer usable: the pad is left out of the strip's geometry and the strip is drawn and counted without it. */
const FOOTING_BUTT_INACTIVE_RULE: RuleDef = {
  id: "struct.footing_butt_inactive",
  version: 1,
  pack: STRUCT_PACK_ID,
  severity: "warning",
  title: "Strip footing whose link to a pad no longer applies",
  scope: "element",
  kinds: ["component"],
  // A pad deleted, lifted, stepped or reshaped changes the answer for a strip nowhere near the edit.
  reads: ["component", "level"],
  run(ctx, el) {
    if (el.kind !== "component" || el.category !== "footing") return;
    const stated = readFootingButts(el.values);
    if (stated.kind === "none") return;
    const at = { level: ctx.levelNameOf(el), x_ft: el.position.x / 304.8, y_ft: el.position.y / 304.8, z_ft: 0 };
    if (stated.kind === "invalid") {
      ctx.emit({ rule: "struct.footing_butt_inactive", severity: "warning", elementIds: [el.id], at, message: `The strip's butt-to list can't be used: ${stated.reason}. It is drawn and counted whole.`.slice(0, 220) });
      return;
    }
    const butt = footingButt(ctx.model.elements as never, el);
    const label = (id: string) => { const e = ctx.model.elements[id as keyof typeof ctx.model.elements]; const m = e && "values" in e ? (e.values as Record<string, unknown> | undefined)?.mark : undefined; return typeof m === "string" && m ? m : id; };
    const reasons = butt ? butt.inactive.map((i) => `${label(i.id)}: ${i.reason}`) : [`it can't be worked out (no outline, thickness or level for the strip)`];
    if (butt && butt.active.length === 0 && reasons.length === 0) reasons.push("the pads no longer overlap the strip");
    if (reasons.length === 0) return;
    ctx.emit({ rule: "struct.footing_butt_inactive", severity: "warning", elementIds: [el.id, ...stated.butts.pads.filter((id) => ctx.model.elements[id as keyof typeof ctx.model.elements])], at, message: `Left out of the strip's concrete — ${reasons.join("; ")}.`.slice(0, 220) });
  },
};

/** A script that brought columns without what is under them would get an answer from part of the model. */
const columnSupportsReadIssue = (rule: string): RuleDef["partialModelReadIssue"] => (model, scope) => {
  const missing: string[] = (["component", "column", "beam", "level"] as const).filter((k) => !scope.holdsAll(k));
  if (!scope.holdsAll("element_type") && elementsOfKind(model.elements, "component").some(c => (c.category === "pedestal" || c.classId === "struct.pedestal") && c.typeId)) {
    missing.push("element_type");
  }
  return missing.length ? `To run ${rule}, include ${missing.join(", ")} in reads.kinds or set reads.all to true.` : null;
};

export const FOOTING_UNSUPPORTED_RULE: RuleDef = {
  id: FOOTING_UNSUPPORTED_RULE_ID,
  version: FOOTING_UNSUPPORTED_RULE_VERSION,
  pack: STRUCT_PACK_ID,
  severity: "error",
  title: "Column with no footing, column or beam below it",
  scope: "element",
  kinds: ["column"],
  // A footing or level removed or moved changes this rule's answer for a column nowhere near the edit.
  // Beams are left out: a post stands on its beam, so an edit's scope, which covers the beam before and after, holds
  // the post. Naming them would rerun every column on each beam edit, past the 50 ms check on a large frame.
  reads: ["component", "column", "level", "element_type"],
  limits: `A column standing on a beam is reported by ${COLUMN_ON_BEAM_RULE_ID}, not here: run both to see every column the load path stops at.`,
  partialModelReadIssue: columnSupportsReadIssue(FOOTING_UNSUPPORTED_RULE_ID),
  run: runFootingUnsupported,
};

/** A column standing on a beam: a warning under its own id, since something is below it but the load path stops there (#1513). */
export const COLUMN_ON_BEAM_RULE: RuleDef = {
  id: COLUMN_ON_BEAM_RULE_ID,
  version: 2,
  pack: STRUCT_PACK_ID,
  severity: COLUMN_ON_BEAM_SEVERITY,
  title: "Column standing on a beam: the gravity load path does not yet carry its load into that beam",
  scope: "element",
  kinds: ["column"],
  // As for FOOTING_UNSUPPORTED_RULE, beams left out included.
  reads: ["component", "column", "level", "element_type"],
  limits: `Position only: it does not say the beam is strong enough. The column's base may be above the beam by up to ${BEARING_LENGTH_RULE_ID}'s seat_gap_in, or below its top by up to the check's clash tolerance.`,
  partialModelReadIssue: columnSupportsReadIssue(COLUMN_ON_BEAM_RULE_ID),
  run: runColumnOnBeam,
};

const sectionTypeReadIssue = beamTypeReadIssue(BEAM_SECTION_UNRESOLVED_RULE_ID);

export const BEAM_SECTION_UNRESOLVED_RULE: RuleDef = {
  id: BEAM_SECTION_UNRESOLVED_RULE_ID,
  version: BEAM_SECTION_UNRESOLVED_RULE_VERSION,
  pack: STRUCT_PACK_ID,
  severity: "warning",
  title: "Beam section isn't in the steel catalogue",
  scope: "element",
  kinds: ["beam"],
  coordinationGroup: "structure",
  reads: ["element_type", "level"],
  partialReadIssue(model, subject, scope) {
    if (subject.kind !== "beam" || subject.classId !== "struct.beam_steel") return null;
    const typeIssue = sectionTypeReadIssue(model, subject, scope);
    if (typeIssue) return typeIssue;
    const levelId = subject.placement?.levelId;
    if (levelId && !model.elements[levelId] && !scope.holdsAll("level")) {
      return `To run ${BEAM_SECTION_UNRESOLVED_RULE_ID}, include the beam level "${levelId}" in reads.ids or set reads.levels to true.`;
    }
    return null;
  },
  run(ctx, el) {
    const f = beamSectionUnresolved(ctx.model, el);
    if (f) ctx.emit({ rule: f.rule, severity: f.severity, elementIds: f.elementIds, at: f.at, message: f.message, ...(f.fix ? { fix: f.fix } : {}) });
  },
};

/** Structure against structure: members overlapping away from a joint (#1226). */
export const MEMBER_CLASH_RULE: RuleDef = memberClashRule(STRUCT_PACK_ID);
/** Each beam end's seat against its minimum bearing, and an end short of its column (#1226). */
export const BEARING_LENGTH_RULE: RuleDef = bearingLengthRule(STRUCT_PACK_ID);
/** A beam end bearing on nothing: a warning under its own id, since it may be a cantilever (#1226). */
export const BEAM_END_UNSUPPORTED_RULE: RuleDef = beamEndUnsupportedRule(STRUCT_PACK_ID);

/** A concrete wall whose footing is gone, wrong or no longer under it (warning). */
export const STEM_WALL_SUPPORT_RULE: RuleDef = stemWallSupportRule(STRUCT_PACK_ID);
/** A steel beam end against its support on analytical centerlines, not as a seat. */
export const STEEL_CONNECTIVITY_RULE: RuleDef = steelConnectivityRule(STRUCT_PACK_ID);

/** Base plate and anchor rod assemblies: geometry that cannot be built (errors). */
export const ANCHOR_GEOMETRY_RULE: RuleDef = anchorGeometryRule(STRUCT_PACK_ID);
/** The same assemblies' reviewable states, such as a plate wider than its pedestal (warnings, under their own id). */
export const ANCHOR_REVIEW_RULE: RuleDef = anchorReviewRule(STRUCT_PACK_ID);

/**
 * The Structural add-on, first-party since round 14: installed in every host
 * and on in every model (it was a Preview add-on a model switched on). Its
 * classes start with the four the kernel used to carry (`struct.grid`,
 * `struct.column`, `struct.beam`, `struct.footing`), then its own.
 */
export const STRUCTURAL_PACK = definePack(STRUCTURAL_MANIFEST, [
  contribute(CLASS_POINT, [...STRUCTURAL_CLASSES, ...STRUCT_CLASSES]),
  contribute(CATALOG_ENTRY_POINT, STRUCTURAL_CATALOG_ENTRY_ROWS),
  contribute(PACK_READ_POINT, [STRUCTURAL_LOAD_CRITERIA_READ]),
  contribute(FIELD_PROVIDER_POINT, [{ id: "struct.members", provider: STRUCTURAL_FIELD_PROVIDER, rank: 10 }, { id: "struct.anchorage", provider: ANCHOR_FIELD_PROVIDER, rank: 20 }]),
  contribute(FIELD_RESOLVER_POINT, [STRUCTURAL_TAG_FIELD_RESOLVER, SLAB_TAG_FIELD_RESOLVER, FOUNDATION_TAG_FIELD_RESOLVER]),
  contribute(VIEW_GRAPHICS_POINT, [STRUCTURAL_ANNOTATION_VIEW_GRAPHICS]),
  contribute(TAG_STYLE_PRESET_POINT, STRUCTURAL_TAG_PRESETS),
  contribute(PARAMETER_SET_POINT, [STRUCT_PARAMETER_SET]),
  contribute(SERVICE_POINT, [GRAVITY_LOAD_SERVICE]),
  contribute(NETWORK_ADAPTER_POINT, [LOAD_PATH_ADAPTER]),
  contribute(DERIVED_ZONE_RULE_POINT, [TRIBUTARY_RULE]),
  contribute(ZONE_PURPOSE_POINT, [TRIBUTARY_PURPOSE]),
  contribute(SPACE_USE_RATE_POINT, [LIVE_LOAD_RATE_TARGET]),
  contribute(SPACE_USE_POINT, STRUCT_SPACE_USES),
  contribute(SPACE_USE_RATE_VALUE_POINT, STRUCT_RATE_VALUES),
  contribute(ELEMENT_KIND_POINT, [COLUMN_HEAD_CONTACT_ROW, PAD_CALC_RECORD_ROW]),
  contribute(COMMAND_POINT, [COLUMN_HEAD_CONTACT_COMMAND, SAVE_PAD_CALC_COMMAND, DELETE_PAD_CALC_COMMAND]),
  contribute(SECTION_PARAMETER_POINT, [STRUCT_SECTION_PARAMETER]),
  contribute(SURFACE_FACE_POINT, [FOOTING_SURFACE_FACE_ROW]),
  contribute(LINT_RULE_POINT, [STEM_WALL_SUPPORT_RULE, FOOTING_UNSUPPORTED_RULE, MEMBER_CLASH_RULE, BEARING_LENGTH_RULE, BEAM_END_UNSUPPORTED_RULE, STEEL_CONNECTIVITY_RULE, COLUMN_ON_BEAM_RULE, COLUMN_HEAD_CONTACT_RULE, PILE_LENGTH_RULE, ANCHOR_GEOMETRY_RULE, ANCHOR_REVIEW_RULE, FOOTING_OUTLINE_RULE, FOOTING_BUTT_INACTIVE_RULE, BEAM_SECTION_UNRESOLVED_RULE]),
  contribute(CALC_POINT, [SIMPLE_BEAM_CALC, GRAVITY_LOAD_PATH_CALC, PRESTRESSED_MEMBER_CALC, SPREAD_FOOTING_CALC, WALL_FOOTING_CALC, RC_COLUMN_CALC, PAD_ASSEMBLY_CALC]),
  contribute(CALC_SHEET_POINT, [PRESTRESSED_MEMBER_SHEET, SPREAD_FOOTING_SHEET, PAD_ASSEMBLY_SHEET]),
  contribute(BLOCK_DEPENDENCY_POINT, [FOOTING_BLOCK_DEPENDENCY]),
  contribute(LIBRARY_ROWS_POINT, [...STRUCT_LIBRARY_ROWS, ...STRUCTURAL_SCHEDULE_TEMPLATES, ...ANCHOR_SCHEDULE_TEMPLATES]),
  contribute(CLASS_PLAN_GRAPHICS_POINT, [...STRUCTURAL_PLAN_GRAPHICS, ANCHOR_ASSEMBLY_PLAN_GRAPHICS]),
  contribute(CLASS_SOLIDS_POINT, [...STRUCTURAL_BODIES, ANCHOR_ASSEMBLY_BODY]),
  contribute(LINKED_PLAN_DISPLAY_POINT, STRUCTURAL_LINKED_PLAN_DISPLAY),
  contribute(LINKED_REFERENCE_POINT, STRUCTURAL_LINKED_REFERENCE),
  contribute(PACK_READ_POINT, STRUCTURAL_READS),
  contribute(MATERIAL_POINT, STRUCTURAL_MATERIALS),
  contribute(MEASURE_RULE_POINT, [...STRUCTURAL_MEASURE_RULES, ANCHOR_ASSEMBLY_MEASURE_RULE]),
  // Structural and precast detail components (`structural.*`): default forms as symbols, options as parametric forms.
  contribute(SYMBOL_POINT, [...STRUCTURAL_DETAIL_SYMBOLS, ...STRUCTURAL_PLAN_SYMBOLS]),
  contribute(COMPONENT_FORM_POINT, [...STRUCTURAL_COMPONENT_FORMS, ...STRUCTURAL_PLAN_SYMBOL_FORMS]),
]);
