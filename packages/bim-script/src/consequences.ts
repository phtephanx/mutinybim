import {
  canonicalJson, fineLengthText, isLiveElement, lengthText, lineLengthsMm, normalizeAngleDeg, parseLengthText, rigidPlanTurnDeg, unitSystemOf, withoutPrivateNote,
  type BimElement, type ModelState, type UnitSystem,
} from "@permitzip/bim-kernel";
import type { ScriptExportRequest } from "./output";

/**
 * What an apply would really do, read from the staged operations and the
 * model they produce, never from the script's own label. The same reading
 * feeds the preview (`consequences` in bim_run_script's answer), the
 * person's approval (the CLI question, the MCP approval box, the web
 * approval page) and `ctx.consequences()` inside a script.
 *
 * Two independent readings, side by side:
 *
 * - The operations the script staged, each mapped to a consequence family
 *   (`OPERATION_FAMILIES`). Every command a script may send is mapped: a
 *   test enumerates the live command registry and fails on a new one.
 * - The elements that actually differ between the model before and after
 *   the staged edits: added, deleted, moved or resized (geometry), changed
 *   in a lock or sign-off field, or changed in any other field (property).
 *   Each family carries a bounded sample: moves and turns in words in the model’s units,
 *   other values as before → after, never raw object JSON.
 *
 * Cost: one pass over the changed ids (the preview passes the ids the
 * kernel reported), comparing only the fields of those records.
 */

/** Consequence families, in the order a person reads them (riskiest first). */
export const CONSEQUENCE_FAMILIES = ["delete", "export", "signoff", "geometry", "property", "create", "revert"] as const;
export type ConsequenceFamily = (typeof CONSEQUENCE_FAMILIES)[number];
/** The families an operation (a command) can belong to: a file export is a script request, not a command. */
export type OperationFamily = Exclude<ConsequenceFamily, "export">;

/** How a family reads on an approval. */
export const CONSEQUENCE_FAMILY_LABELS: Readonly<Record<ConsequenceFamily, string>> = {
  delete: "Deletes",
  export: "Exports files",
  signoff: "Changes locks, approvals or sign-offs",
  geometry: "Moves, reshapes or resizes",
  property: "Changes properties",
  create: "Creates",
  revert: "Undoes or restores earlier work",
};

/** More changed elements than this in one apply is a bulk change. */
export const BULK_CHANGE_LIMIT = 50;
/** Elements sampled per family. */
export const CONSEQUENCE_SAMPLE_ELEMENTS = 5;
/** Changed fields shown per sampled element. */
export const CONSEQUENCE_SAMPLE_FIELDS = 4;
const VALUE_CHARS = 60;

/**
 * Every operation (command type) a script can stage, by the family of its
 * main consequence. The element diff, not this table, gives the counts;
 * the table names the kind of work the script asked for. A staged command
 * missing here is listed as unclassified on the approval, and the registry
 * test (`__tests__/consequences.test.ts`) fails until it is mapped.
 */
export const OPERATION_FAMILIES: Readonly<Record<string, OperationFamily>> = {
  // create
  "add_architecture": "create", "add_construction_stage": "create", "add_drawing_item": "create",
  "add_field_block": "create", "add_local_rule": "create", "add_question": "create", "add_sheet_markup": "create",
  "add_submittal": "create", "civil.build_grading_surface": "create", "civil.create_feature_line": "create",
  "civil.create_spot_elevation": "create", "civil.create_terrain_wall_contact": "create",
  "civil.import_landxml_pipe_networks": "create", "civil.import_landxml_surfaces": "create",
  "copy_drawing_items": "create", "copy_elements": "create", "copy_to_levels": "create",
  "copy_wall_face_device_with_branch": "create", "copy_wall_face_part_to_storey": "create",
  "create_3d_view": "create", "create_ceiling": "create", "create_element": "create",
  "create_element_type": "create", "create_elements": "create", "create_group": "create", "create_hosted": "create",
  "create_level": "create", "create_load": "create", "create_load_point": "create",
  "create_mounting_plane": "create", "create_phase": "create", "create_phase_filter": "create",
  "create_service_link": "create", "create_sheet": "create", "create_space": "create", "create_tag_style": "create",
  "create_text_note": "create", "create_text_style": "create", "create_view": "create",
  "create_view_template": "create", "create_zone": "create", "duplicate_view": "create",
  "ensure_starter_level": "create", "insert_library_view": "create", "mechanical.create_control_points": "create", "mechanical.create_sequence_steps": "create", "mechanical.record_sequence_test": "create", "make_ceiling_from_space_height": "create",
  "make_spaces_from_rooms": "create", "place_devices": "create", "place_part": "create",
  "place_planned_part": "create", "place_run_accessory": "create", "place_service_layout": "create",
  "place_space_in_walls": "create", "place_underlay": "create", "place_viewport": "create", "plan_part": "create",
  "record_determination": "create", "record_divergence": "create", "record_reference_measurement": "create",
  "save_catalog_entry": "create", "save_connection_type": "create", "save_part_types": "create",
  "split_load": "create", "split_load_point": "create", "split_space": "create",
  "struct.create_column_head_contact": "create", "struct.save_pad_calc": "create", "supersede_determination": "create",
  "upsert_operating_schedule": "create", "upsert_performance_curve": "create",
  // delete
  "clear_sheet_markups": "delete", "delete_catalog_entry": "delete", "delete_ceilings": "delete",
  "delete_construction_stage": "delete", "delete_drawing_item": "delete", "delete_elements": "delete",
  "delete_group": "delete", "delete_load_points": "delete", "delete_local_rules": "delete",
  "delete_operating_schedule": "delete", "delete_performance_curve": "delete", "delete_phase": "delete",
  "delete_phase_filter": "delete", "delete_questions": "delete", "delete_sheet": "delete", "delete_spaces": "delete",
  "delete_stacks": "delete", "delete_tag_style": "delete", "delete_text_note": "delete",
  "delete_text_style": "delete", "delete_underlays": "delete", "delete_view": "delete",
  "delete_view_template": "delete", "delete_zones": "delete", "demolish_elements": "delete",
  "remove_viewport": "delete", "struct.delete_pad_calc": "delete", "unplace_part": "delete",
  // geometry
  "align_elements": "geometry", "attach_run_face": "geometry", "auto_connect_runs": "geometry",
  "calibrate_underlay": "geometry", "change_elevation": "geometry", "connect_into": "geometry",
  "connect_runs": "geometry", "disconnect_run": "geometry", "drag_run": "geometry", "elbow_to_tee": "geometry",
  "join_parts": "geometry", "merge_space_children": "geometry", "move_elements": "geometry",
  "move_equipment": "geometry", "move_line_end": "geometry", "move_load": "geometry", "move_tag": "geometry",
  "move_text_note": "geometry", "move_viewport": "geometry", "move_wall": "geometry", "offset_run": "geometry",
  "park_straight_slider": "geometry", "redraw_spaces_in_region": "geometry", "reposition_service_links": "geometry",
  "resize_riser": "geometry", "resize_run": "geometry", "resize_stretch": "geometry", "resize_text_note": "geometry",
  "resize_viewport": "geometry", "rotate_elements": "geometry", "route_flex": "geometry",
  "route_into_flex": "geometry", "route_run": "geometry", "set_element_anchor": "geometry",
  "set_element_placement": "geometry", "set_element_thickness": "geometry", "set_mounting_plane": "geometry",
  "set_opening_size": "geometry", "set_part_host": "geometry", "set_part_level": "geometry",
  "set_part_position": "geometry", "set_pipe_sizes": "geometry", "set_project_origin": "geometry",
  "set_slab_edge_thickening": "geometry", "set_slope": "geometry", "set_straight_slider": "geometry",
  "set_survey_point": "geometry", "set_true_north": "geometry", "set_wall_end_attachment": "geometry",
  "slide_branch": "geometry", "split_run": "geometry", "stretch_to_side": "geometry", "swap_fitting": "geometry",
  "sync_levels": "geometry", "trim_extend_runs": "geometry",
  // property
  "add_link_members": "property", "answer_question": "property", "apply_construction_stage_date_rebase": "property",
  "assign_elements_to_group": "property", "attach_part_to_load_point": "property",
  "attach_record_evidence": "property", "clear_classification": "property", "clear_group_typical": "property",
  "decline_question": "property", "detach_part_from_load_point": "property", "edit_ceiling": "property",
  "edit_construction_stage": "property", "edit_field_block": "property", "edit_load_point": "property",
  "edit_local_rule": "property", "edit_question": "property", "edit_schedule": "property",
  "edit_service_link": "property", "edit_space": "property", "edit_stack": "property", "edit_text_note": "property",
  "edit_underlay": "property", "edit_zone": "property", "forward_question": "property", "link_records": "property",
  "mechanical.configure_rtu": "property", "name_stacks": "property", "pin_firm_discipline": "property", "remove_link_members": "property",
  "rename_view": "property", "save_analysis_result": "property", "reorder_construction_stages": "property", "replace_reference_pdf": "property",
  "reply_question": "property", "review_reference_measurement": "property", "set_3d_crop_box": "property",
  "set_3d_view_camera": "property", "set_active_group": "property", "set_active_phase": "property",
  "set_classification": "property", "set_construction_stage": "property", "set_element_class": "property",
  "set_element_linked_copy": "property", "set_element_phases": "property", "set_element_supports": "property",
  "set_element_type": "property", "set_element_values": "property", "set_fitting_coefficient": "property",
  "set_group_typical": "property", "set_level_linked_storey": "property", "set_load_allocation_policy": "property",
  "set_model_addon": "property", "set_model_unit_system": "property", "set_parameters": "property",
  "set_part_clearances": "property", "set_part_type": "property", "set_pipe_insulation": "property",
  "set_print_black_only": "property", "set_project_parameters": "property", "set_project_publication": "property",
  "set_question_status": "property", "set_record_notes": "property", "set_requirement_state": "property",
  "set_routing_zone_rules": "property", "set_run_insulation": "property", "set_run_support": "property",
  "set_sheet_properties": "property", "set_site_crs": "property", "set_site_location": "property",
  "set_site_visual_context": "property", "set_stack_checks": "property", "set_stage_plan": "property",
  "set_strict_provenance": "property", "set_system_design": "property", "set_system_graphics": "property",
  "set_tag_text": "property", "set_terminal_cfm": "property", "set_typical_cap": "property",
  "set_view_crop": "property", "set_view_properties": "property", "set_viewport_north_arrow": "property",
  "set_viewport_scale": "property", "set_viewport_title": "property", "set_working_angle": "property",
  "take_over_question": "property", "unpin_firm_discipline": "property", "update_drawing_item": "property",
  "update_group": "property", "update_level": "property", "update_phase": "property",
  "update_phase_filter": "property", "update_sheet_markup": "property", "update_tag_style": "property",
  "update_text_style": "property", "update_view_template": "property",
  // signoff
  "accept_derived_zone": "signoff", "freeze_stage": "signoff", "lock_category": "signoff",
  "lock_elements": "signoff", "lock_group": "signoff", "record_finding_disposition": "signoff",
  "record_issued_artifact": "signoff", "review_submittal": "signoff", "set_branch_approvals": "signoff",
  "set_element_locks": "signoff", "unlock_elements": "signoff",
  // revert
  "discard_branch_changes": "revert", "restore_document_elements": "revert", "undemolish_elements": "revert",
  "undo": "revert",
  // Envelopes and model-server-only commands: never a script step, mapped so every registered command is covered.
  "batch_edits": "property", "batch_documents": "property", "batch_service_links": "property",
  "merge_branch_part": "property", "publish_private_note": "property", "import_elements": "create",
  // Sheet sets (not a single script step; reached through the document kit's batches)
  "create_sheet_set": "create", "update_sheet_set": "property", "delete_sheet_set": "delete",
};

/** The family of one operation, or null when none is mapped. A pack's namespaced type is looked up whole. */
export function operationFamily(type: string): OperationFamily | null {
  return Object.hasOwn(OPERATION_FAMILIES, type) ? (OPERATION_FAMILIES[type] ?? null) : null;
}

/** One changed field of a sampled element, as short text: never raw object JSON. */
export interface ConsequenceFieldChange {
  /** The field, with a dotted path into a nested record (`placement.start`, `values.cfm`). */
  readonly field: string;
  /** A number, a quoted string, a point as `(x, y)`, or a count such as `3 points` or `2 items`. */
  readonly before: string;
  readonly after: string;
  /** `point`: the value is one point. `object`: a list or record a person reads by name only. Absent: a plain value. */
  readonly shape?: "point" | "object";
}

/** One sampled element of a family. */
export interface ConsequenceSample {
  readonly id: string;
  readonly kind: string;
  readonly name?: string;
  /**
   * Changed elements only, when points or a placed part’s orientation changed, in
   * words, lengths in the model’s units (`moved 609.6 mm in x`, `moved by (300 mm, -150 mm)`,
   * `rotated 90°`, `resized: length 6 096 mm → 6 705.6 mm (end moved 609.6 mm in x)`,
   * `reshaped`). The point fields it describes are left out of `fields`.
   */
  readonly summary?: string;
  /** Changed elements only: the first fields that differ, the ones that put it in its family first. */
  readonly fields?: readonly ConsequenceFieldChange[];
  /** Changed fields past the ones shown. */
  readonly moreFields?: number;
}

/** One family's share of an apply. */
export interface ConsequenceGroup {
  readonly family: ConsequenceFamily;
  readonly label: string;
  /** Elements this family covers in the model diff (each element counts in one family only). */
  readonly elements: number;
  /** Staged operations of this family, by type, most first. */
  readonly operations: readonly { readonly type: string; readonly count: number }[];
  /** The export family: each file it writes after the save. */
  readonly files?: readonly string[];
  readonly sample: readonly ConsequenceSample[];
  /** Elements of this family past the sample. */
  readonly more: number;
}

/** What one apply would do, grouped by family. */
export interface ApplyConsequences {
  readonly added: number;
  readonly changed: number;
  readonly deleted: number;
  /** Families with elements or operations, in `CONSEQUENCE_FAMILIES` order. */
  readonly groups: readonly ConsequenceGroup[];
  /** The apply deletes elements, or stages a delete operation. */
  readonly deletes: boolean;
  /** The apply writes files out of the model after it saves. */
  readonly exportsFiles: boolean;
  /** More than `BULK_CHANGE_LIMIT` elements change at once. */
  readonly bulk: boolean;
  /** Locks, approvals or sign-offs change. */
  readonly signoffs: boolean;
  /** Model settings keys that change. */
  readonly settingsChanged?: readonly string[];
  /** Staged operations no family is mapped for. */
  readonly unmappedOperations?: readonly string[];
}

export interface ConsequenceInput {
  readonly before: Pick<ModelState, "elements" | "settings">;
  readonly after: Pick<ModelState, "elements" | "settings">;
  /** The staged operation types, one per step. */
  readonly operations: readonly string[];
  readonly exports?: readonly Pick<ScriptExportRequest, "target" | "label" | "fileName">[];
  /** The ids the edits changed or removed, when known: only these are compared. Absent: every record that differs by reference. */
  readonly changedIds?: Iterable<string>;
  /** A full-model replay can touch records outside the script's reads. Count those changes without publishing their samples. */
  readonly previewedElements?: ModelState["elements"];
}

/** Fields that are bookkeeping, never a consequence a person decides on. */
const BOOKKEEPING: ReadonlySet<string> = new Set(["version", "authoredRev", "schemaVersion"]);

/** Fields that place or size an element, beside any `...Mm` length and any point-valued field. */
const GEOMETRY_FIELDS: ReadonlySet<string> = new Set([
  "start", "end", "position", "origin", "location", "at", "points", "path", "polygon", "boundary", "outline", "vertices",
  "rotation", "rotationDeg", "angleDeg", "angle", "levelId", "level", "storeyId", "placement", "geometry", "transform",
  "bodyProfile", "endAttachments", "profile", "slope", "size", "width", "height", "depth", "length", "thickness", "diameter",
  "baseSurface", "topSurface", "hostId", "anchor", "crop", "cropBox", "camera",
]);

/** A field name holding a lock, approval or sign-off word as a whole word (camelCase or snake_case). */
const SIGNOFF_WORDS: ReadonlySet<string> = new Set(["lock", "locks", "locked", "signoff", "signoffs", "signed", "seal", "sealed", "approval", "approvals", "issued", "disposition"]);

function isSignoffField(field: string): boolean {
  return field.split(/[._]|(?=[A-Z])/).some((w) => SIGNOFF_WORDS.has(w.toLowerCase()));
}

function hasPoint(value: unknown, depth = 0): boolean {
  if (depth > 4 || typeof value !== "object" || value === null) return false;
  if (!Array.isArray(value) && typeof (value as { x?: unknown }).x === "number" && typeof (value as { y?: unknown }).y === "number") return true;
  const items = Array.isArray(value) ? value.slice(0, 8) : Object.values(value).slice(0, 16);
  return items.some((v) => hasPoint(v, depth + 1));
}

type ElementFamily = "signoff" | "geometry" | "property";

function fieldFamily(field: string, before: unknown, after: unknown): ElementFamily {
  if (isSignoffField(field)) return "signoff";
  // The element's own field decides (`placement` for `placement.start`); an add-on value is read by its key (`values.widthMm`).
  const [first = field, second] = field.split(".");
  const head = first === "values" && second !== undefined ? second : first;
  if (GEOMETRY_FIELDS.has(head) || /Mm$/.test(head) || hasPoint(before) || hasPoint(after)) return "geometry";
  return "property";
}

function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  return canonicalJson(a) === canonicalJson(b);
}

function isPlain(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function clip(text: string): string {
  return text.length > VALUE_CHARS ? `${text.slice(0, VALUE_CHARS - 1)}…` : text;
}

/** An angle as a person reads it: to 0.1, without a trailing ".0" or a "-0". */
function round1(n: number): string {
  const r = Math.round(n * 10) / 10;
  return String(Object.is(r, -0) ? 0 : r);
}

interface Point { readonly x: number; readonly y: number; readonly z?: number }

function asPoint(value: unknown): Point | null {
  if (!isPlain(value) || typeof value.x !== "number" || typeof value.y !== "number") return null;
  if (Object.keys(value).some((key) => key !== "x" && key !== "y" && key !== "z") ||
    (value.z !== undefined && typeof value.z !== "number")) return null;
  return typeof value.z === "number" ? { x: value.x, y: value.y, z: value.z } : { x: value.x, y: value.y };
}

// Preserve sub-millimetre changes even when both values round to the same architectural fraction.
function dimension(mm: number, units: UnitSystem): string {
  if (units === "imperial") {
    const text = lengthText(mm, units);
    const rounded = parseLengthText(text, units);
    if (rounded !== null && Math.abs(rounded - mm) < 1e-6) return text;
  }
  return fineLengthText(mm, units);
}

function pointText(p: Point, units: UnitSystem): string {
  const coordinates = p.z === undefined ? [p.x, p.y] : [p.x, p.y, p.z];
  return `(${coordinates.map((v) => dimension(v, units)).join(", ")})`;
}

/** A field value as short text. Records and lists are counted, never printed as JSON. */
function shortText(value: unknown, field: string, units: UnitSystem): string {
  if (value === undefined) return "(none)";
  if (typeof value === "number") {
    if (field.endsWith("Mm")) return dimension(value, units);
    const number = String(Math.round(value * 1000) / 1000);
    return field.endsWith("Deg") ? number + "°" : number;
  }
  if (typeof value === "string") return clip(JSON.stringify(value));
  if (value === null || typeof value === "boolean") return String(value);
  const point = asPoint(value);
  if (point) return pointText(point, units);
  if (Array.isArray(value)) {
    const points = value.length > 0 && value.every((v) => asPoint(v) !== null);
    return plural(value.length, points ? "point" : "item");
  }
  return isPlain(value) ? plural(Object.keys(value).length, "field") : "(value)";
}

function valueShape(value: unknown): ConsequenceFieldChange["shape"] {
  if (value === undefined || value === null || typeof value !== "object") return undefined;
  return asPoint(value) ? "point" : "object";
}

function fieldShape(before: unknown, after: unknown): ConsequenceFieldChange["shape"] {
  const b = valueShape(before);
  const a = valueShape(after);
  if (b === "object" || a === "object") return "object";
  return b ?? a;
}

interface FieldChange {
  readonly field: string;
  readonly before: unknown;
  readonly after: unknown;
}

/** Nested records are read this deep (`placement.start`), so a changed record names its changed fields. */
const FIELD_DEPTH = 3;

function pushChanges(out: FieldChange[], path: string, bv: unknown, av: unknown, depth: number): void {
  const nested = depth < FIELD_DEPTH && (bv === undefined || (isPlain(bv) && !asPoint(bv))) && (av === undefined || (isPlain(av) && !asPoint(av))) && (bv !== undefined || av !== undefined);
  if (!nested) {
    out.push({ field: path, before: bv, after: av });
    return;
  }
  const bo = (bv ?? {}) as Record<string, unknown>;
  const ao = (av ?? {}) as Record<string, unknown>;
  const keys = [...new Set([...Object.keys(bo), ...Object.keys(ao)])].sort();
  if (!keys.length) out.push({ field: path, before: bv, after: av });
  for (const k of keys) {
    if (!same(bo[k], ao[k])) pushChanges(out, `${path}.${k}`, bo[k], ao[k], depth + 1);
  }
}

/** Fields of a changed element that differ; a nested record (its add-on `values`, its `placement`) is read key by key (`values.cfm`). */
function changedFields(before: BimElement, after: BimElement): FieldChange[] {
  const b: Record<string, unknown> = Object.fromEntries(Object.entries(before));
  const a: Record<string, unknown> = Object.fromEntries(Object.entries(after));
  const out: FieldChange[] = [];
  for (const key of [...new Set([...Object.keys(b), ...Object.keys(a)])].sort()) {
    if (BOOKKEEPING.has(key) || same(b[key], a[key])) continue;
    pushChanges(out, key, b[key], a[key], 1);
  }
  return out;
}

const SAME_MM = 0.05;

function deltaOf(b: Point, a: Point): Point {
  return { x: a.x - b.x, y: a.y - b.y, ...(a.z !== undefined || b.z !== undefined ? { z: (a.z ?? 0) - (b.z ?? 0) } : {}) };
}

function isZero(d: Point): boolean {
  return Math.abs(d.x) < SAME_MM && Math.abs(d.y) < SAME_MM && Math.abs(d.z ?? 0) < SAME_MM;
}

function shiftWords(d: Point, units: UnitSystem): string {
  const axes = (["x", "y", "z"] as const).filter((k) => Math.abs(d[k] ?? 0) >= SAME_MM);
  const [only] = axes;
  if (axes.length === 1 && only) return `${dimension(d[only] ?? 0, units)} in ${only}`;
  return `by ${pointText(axes.includes("z") ? d : { x: d.x, y: d.y }, units)}`;
}

interface PointPair { readonly before: Point; readonly after: Point }
type Line = { start: Point; end: Point; lengthMm: number; prefix: string };

/** A placement can carry the only endpoints, including their independent elevations above the level. */
function lineEnds(el: BimElement): Line | null {
  const fields: Record<string, unknown> = Object.fromEntries(Object.entries(el));
  const placement = "placement" in el && el.placement?.kind === "line" ? el.placement : undefined;
  const line = placement ?? fields;
  const start = asPoint(line.start);
  const end = asPoint(line.end);
  if (!start || !end) return null;
  if (placement) {
    const { lengthMm } = lineLengthsMm({ start, end, placement });
    return {
      start: { ...start, z: placement.startOffsetMm }, end: { ...end, z: placement.endOffsetMm },
      prefix: "placement.", lengthMm,
    };
  }
  const d = deltaOf(start, end);
  return { start, end, prefix: "", lengthMm: Math.hypot(d.x, d.y, d.z ?? 0) };
}

/** A turn preserves lengths, angles and elevation differences across the entire shape. */
function motion(pairs: readonly PointPair[], units: UnitSystem, line: boolean): string | null {
  const first = pairs[0];
  if (!first) return null;
  const shift = deltaOf(first.before, first.after);
  if (pairs.every((p) => isZero(deltaOf(shift, deltaOf(p.before, p.after))))) {
    return isZero(shift) ? null : `moved ${shiftWords(shift, units)}`;
  }
  if (pairs.some((p) => Math.abs((p.after.z ?? 0) - (p.before.z ?? 0) - (shift.z ?? 0)) >= SAME_MM)) return null;
  const turn = rigidPlanTurnDeg(pairs, SAME_MM);
  if (turn === null || round1(turn) === "0") return null;
  const label = `rotated ${round1(turn)}°`;
  if (line && isZero(shift)) return `${label} about its start`;
  if (line && pairs[1] && isZero(deltaOf(pairs[1].before, pairs[1].after))) return `${label} about its end`;
  const centreShift = {
    x: pairs.reduce((s, p) => s + p.after.x - p.before.x, 0) / pairs.length,
    y: pairs.reduce((s, p) => s + p.after.y - p.before.y, 0) / pairs.length,
    z: shift.z ?? 0,
  };
  return isZero(centreShift) ? label : `${label} and moved ${shiftWords(centreShift, units)}`;
}

function pointList(value: unknown): Point[] | null {
  const one = asPoint(value);
  if (one) return [one];
  if (!Array.isArray(value)) return null;
  const points: Point[] = [];
  for (const v of value) {
    const point = asPoint(v);
    if (!point) return null;
    points.push(point);
  }
  return points;
}

// Vectors such as a viewport's size or a direction are not positions.
// Describe secondary geometry by name. A moving hole need not move its slab.
const POSITIONS = new Set(["start", "end", "position", "placement.position", "center", "origin", "location", "at"]);
const SHAPES = new Set(["outline", "holes", "points", "boundary", "vertices", "polygon", "path", "tagAt", "anchor"]);

function holeMotion(field: FieldChange, units: UnitSystem): string | null {
  const b = field.before;
  const a = field.after;
  if (!Array.isArray(b) || !Array.isArray(a)) return null;
  const changed = `${field.field} reshaped`;
  if (b.length !== a.length) return changed;
  const pairs: PointPair[] = [];
  for (let i = 0; i < b.length; i++) {
    const old = pointList(b[i]);
    const current = pointList(a[i]);
    if (!old || !current || old.length !== current.length) return changed;
    old.forEach((p, j) => pairs.push({ before: p, after: current[j] as Point }));
  }
  const description = motion(pairs, units, false);
  return description ? `${field.field} ${description}` : changed;
}

/** Suppress only fields actually described. A changed tag is independent of a wall's endpoints. */
function geometrySummary(before: BimElement, after: BimElement, changes: readonly FieldChange[], units: UnitSystem) {
  // A placed part turns around its insertion point. A real rotate_elements
  // command can leave every point fixed and change only rotationDeg.
  if (before.kind === "part" && after.kind === "part") {
    const angle = changes.find((f) => f.field === "rotationDeg");
    const turn = normalizeAngleDeg(after.rotationDeg - before.rotationDeg);
    if (angle && round1(turn) !== "0") {
      const covered = [angle];
      const position = changes.find((f) => f.field === "position");
      const shift = deltaOf(before.position, after.position);
      let summary = `rotated ${round1(turn)}°`;
      if (position && !isZero(shift)) {
        covered.push(position);
        summary += ` and moved ${shiftWords(shift, units)}`;
      }
      return { summary, covered };
    }
  }
  const lb = lineEnds(before);
  const la = lineEnds(after);
  if (lb && la && lb.prefix === la.prefix) {
    const ends = (["start", "end"] as const).map((name) => ({ name, before: lb[name], after: la[name] }));
    const moved = ends.flatMap((e) => {
      const d = deltaOf(e.before, e.after);
      return isZero(d) ? [] : [`${e.name} moved ${shiftWords(d, units)}`];
    });
    if (moved.length) {
      const covered = changes.filter((f) => ends.some((e) => f.field === lb.prefix + e.name ||
        f.field === lb.prefix + e.name + "OffsetMm" ||
        (f.field === e.name && same(f.before, { x: e.before.x, y: e.before.y }) && same(f.after, { x: e.after.x, y: e.after.y }))));
      const lengthB = lb.lengthMm;
      const lengthA = la.lengthMm;
      const resized = Math.abs(lengthB - lengthA) >= SAME_MM;
      const what = resized ? `resized: length ${dimension(lengthB, units)} → ${dimension(lengthA, units)}` : "reshaped";
      const summary = (resized ? null : motion(ends, units, true)) ?? `${what} (${moved.join(", ")})`;
      return { summary, covered };
    }
  }
  // Compare corresponding points in one field. Never pair a removed point with an added point in another field.
  for (const field of changes) {
    const primary = POSITIONS.has(field.field);
    const key = field.field.split(".").at(-1) ?? "";
    if (!primary && !SHAPES.has(key)) continue;
    if (key === "holes") {
      const summary = holeMotion(field, units);
      if (summary) return { summary, covered: [field] };
    }
    const b = pointList(field.before);
    const a = pointList(field.after);
    if (!b || !a) continue;
    const covered = [field];
    if (b.length !== a.length) return { summary: `reshaped (${plural(b.length, "point")} → ${a.length})`, covered };
    const pairs = b.map((p, i) => ({ before: p, after: a[i] as Point }));
    const described = motion(pairs, units, false);
    if (!described && pairs.every((p) => isZero(deltaOf(p.before, p.after)))) continue;
    const prefix = !primary || (lb && la) ? `${field.field} ` : "";
    return { summary: prefix + (described ?? "reshaped"), covered };
  }
  return null;
}

function nameOf(el: BimElement): string | undefined {
  const n = (el as { name?: unknown }).name;
  return typeof n === "string" && n.length > 0 ? clip(n) : undefined;
}

function idsToCompare(input: ConsequenceInput): string[] {
  if (input.changedIds) return [...new Set(input.changedIds)].sort();
  const ids = new Set<string>();
  for (const id of Object.keys(input.before.elements)) if (input.before.elements[id] !== input.after.elements[id]) ids.add(id);
  for (const id of Object.keys(input.after.elements)) if (input.before.elements[id] !== input.after.elements[id]) ids.add(id);
  return [...ids].sort();
}

function settingsDiff(before: unknown, after: unknown): string[] {
  if (before === after || !isPlain(before) || !isPlain(after)) return [];
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((k) => !same(before[k], after[k])).sort();
}

interface FamilyTally {
  elements: number;
  readonly sample: ConsequenceSample[];
  readonly ops: Map<string, number>;
  files?: string[];
}

/** What applying the staged operations does to the model, grouped by family. */
export function applyConsequences(input: ConsequenceInput): ApplyConsequences {
  const units = unitSystemOf(input.before);
  const tallies = new Map<ConsequenceFamily, FamilyTally>();
  const tally = (f: ConsequenceFamily): FamilyTally => {
    let t = tallies.get(f);
    if (!t) tallies.set(f, (t = { elements: 0, sample: [], ops: new Map() }));
    return t;
  };
  const note = (f: ConsequenceFamily, sample?: ConsequenceSample) => {
    const t = tally(f);
    t.elements++;
    if (sample && t.sample.length < CONSEQUENCE_SAMPLE_ELEMENTS) t.sample.push(sample);
  };
  let added = 0;
  let changed = 0;
  let deleted = 0;
  for (const id of idsToCompare(input)) {
    const old = input.before.elements[id];
    const current = input.after.elements[id];
    const before = isLiveElement(old) ? old : undefined;
    const after = isLiveElement(current) ? current : undefined;
    const visible = !old || !input.previewedElements || Object.hasOwn(input.previewedElements, id);
    if (!before && after) {
      added++;
      if (!visible) { note("create"); continue; }
      const name = nameOf(after);
      note("create", { id, kind: after.kind, ...(name ? { name } : {}) });
    } else if (before && !after) {
      deleted++;
      if (!visible) { note("delete"); continue; }
      const name = nameOf(before);
      note("delete", { id, kind: before.kind, ...(name ? { name } : {}) });
    } else if (before && after) {
      // Approval text may leave the model. Strip private payloads before
      // rendering any value, even on a host with private script reads.
      const publicBefore = withoutPrivateNote(before);
      const publicAfter = withoutPrivateNote(after);
      const fields = changedFields(publicBefore, publicAfter).map((f) => ({ ...f, family: fieldFamily(f.field, f.before, f.after) }));
      if (fields.length === 0) {
        if ((publicBefore !== before || publicAfter !== after) && changedFields(before, after).length) {
          changed++;
          note("property");
        }
        continue;
      }
      changed++;
      const families = new Set(fields.map((f) => f.family));
      const family: ElementFamily = families.has("signoff") ? "signoff" : families.has("geometry") ? "geometry" : "property";
      if (!visible || tally(family).sample.length >= CONSEQUENCE_SAMPLE_ELEMENTS) { note(family); continue; }
      // Point fields read as one summary in words; the rest are listed.
      const geometry = fields.filter((f) => f.family === "geometry");
      const description = geometrySummary(publicBefore, publicAfter, geometry, units);
      const summary = description?.summary;
      const listed = description ? fields.filter((f) => !description.covered.includes(f)) : fields;
      // The fields that put it in its family first, so the sample shows why.
      const ordered = [...listed.filter((f) => f.family === family), ...listed.filter((f) => f.family !== family)];
      const shown = ordered.slice(0, CONSEQUENCE_SAMPLE_FIELDS).map((f) => {
        const shape = fieldShape(f.before, f.after);
        return { field: f.field, before: shortText(f.before, f.field, units), after: shortText(f.after, f.field, units), ...(shape ? { shape } : {}) };
      });
      const name = nameOf(after) ?? nameOf(before);
      note(family, {
        id, kind: after.kind, ...(name ? { name } : {}), ...(summary ? { summary } : {}),
        ...(shown.length ? { fields: shown } : {}), ...(listed.length > shown.length ? { moreFields: listed.length - shown.length } : {}),
      });
    }
  }
  const unmapped = new Set<string>();
  for (const type of input.operations) {
    const family = operationFamily(type);
    if (!family) {
      unmapped.add(type);
      continue;
    }
    const ops = tally(family).ops;
    ops.set(type, (ops.get(type) ?? 0) + 1);
  }
  const exports = input.exports ?? [];
  if (exports.length > 0) {
    tally("export").files = exports.map((x) => `${clip(x.label)} (${x.target}${x.fileName ? `, ${clip(x.fileName)}` : ""})`);
  }
  const settingsChanged = settingsDiff(input.before.settings, input.after.settings);
  const groups: ConsequenceGroup[] = CONSEQUENCE_FAMILIES.flatMap((family) => {
    const t = tallies.get(family);
    if (!t) return [];
    const operations = [...t.ops].map(([type, count]) => ({ type, count })).sort((a, b) => b.count - a.count || (a.type < b.type ? -1 : 1));
    return [{ family, label: CONSEQUENCE_FAMILY_LABELS[family], elements: t.elements, operations, ...(t.files ? { files: t.files } : {}), sample: t.sample, more: t.elements - t.sample.length }];
  });
  return {
    added, changed, deleted, groups,
    deletes: deleted > 0 || tallies.has("delete"),
    exportsFiles: exports.length > 0,
    bulk: added + changed + deleted > BULK_CHANGE_LIMIT,
    signoffs: tallies.has("signoff") || settingsChanged.some(isSignoffField),
    ...(settingsChanged.length ? { settingsChanged } : {}),
    ...(unmapped.size ? { unmappedOperations: [...unmapped].sort() } : {}),
  };
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/**
 * One sampled element in words: who it is, what happened to its points, then
 * plain values as before → after, and lists or records by name only
 * (`changed: placement.kind, tags`). Never raw object JSON.
 */
function sampleWords(s: ConsequenceSample): string {
  const who = `${s.kind} ${s.id}${s.name ? ` "${s.name}"` : ""}`;
  const fields = s.fields ?? [];
  const valued = fields.filter((f) => f.shape !== "object").map((f) => `${f.field} ${f.before} → ${f.after}`);
  const named = fields.filter((f) => f.shape === "object").map((f) => f.field);
  const parts = [...valued, ...(named.length ? [`changed: ${named.join(", ")}`] : []), ...(s.moreFields ? [`+${s.moreFields} more`] : [])];
  const head = s.summary ? `${who} ${s.summary}` : who;
  return parts.length ? `${head}${s.summary ? ";" : ":"} ${parts.join("; ")}` : head;
}

/** The heading of one family's lines: deletes, exports and bulk changes in capitals, so plain text still stands out. */
export function consequenceHeading(g: ConsequenceGroup): string {
  const ops = g.operations.map((o) => `${o.type}${o.count > 1 ? ` ×${o.count}` : ""}`).join(", ");
  const head = g.family === "delete" ? `DELETES ${plural(g.elements, "element")}`
    : g.family === "export" ? `EXPORTS ${plural(g.files?.length ?? 0, "file")} after saving`
    : g.family === "revert" && g.elements === 0 ? g.label
    : `${g.label}: ${plural(g.elements, "element")}`;
  return `${head}${ops ? ` (${ops})` : ""}`;
}

/**
 * The consequences as lines a person reads on an approval, riskiest first:
 * one heading per family, then its sample with before → after values.
 * `fileLines` replaces the export family's short file list with a host's own
 * fuller description of each file (scope, format, settings). `sample: false`
 * keeps only the headings, for a short approval box.
 */
export function consequenceLines(c: ApplyConsequences, options: { readonly fileLines?: readonly string[]; readonly sample?: boolean } = {}): string[] {
  const lines: string[] = [];
  if (c.bulk) lines.push(`BULK CHANGE: ${plural(c.added + c.changed + c.deleted, "element")} at once (more than ${BULK_CHANGE_LIMIT}).`);
  for (const g of c.groups) {
    lines.push(consequenceHeading(g));
    const files = g.family === "export" && options.fileLines?.length ? options.fileLines : g.files ?? [];
    for (const f of files) lines.push(`  - ${f}`);
    if (options.sample === false) continue;
    for (const s of g.sample) lines.push(`  - ${sampleWords(s)}`);
    if (g.more > 0) lines.push(`  - and ${g.more} more`);
  }
  if (c.settingsChanged?.length) lines.push(`Changes model settings: ${c.settingsChanged.join(", ")}`);
  if (c.unmappedOperations?.length) lines.push(`Steps MutinyBIM can't classify: ${c.unmappedOperations.join(", ")}. Read the element changes above.`);
  if (lines.length === 0) lines.push("Changes nothing in the model.");
  return lines;
}

/** The consequences as a tool preview carries them: counts, the flags, elements per family and the lines a person reads. */
export interface ConsequencePreview {
  readonly added: number;
  readonly changed: number;
  readonly deleted: number;
  readonly deletes: boolean;
  readonly exportsFiles: boolean;
  readonly bulk?: true;
  readonly signoffs?: true;
  /** Elements per family; the export family counts files. */
  readonly families: Readonly<Partial<Record<ConsequenceFamily, number>>>;
  readonly lines: readonly string[];
  readonly unmappedOperations?: readonly string[];
}

/**
 * The compact form of {@link applyConsequences} for a preview: the same
 * counts and flags, with each family's sample as before → after lines rather
 * than nested records, so a preview stays short. A script reads the whole
 * record from `ctx.consequences()`.
 */
export function consequencePreview(c: ApplyConsequences): ConsequencePreview {
  return {
    added: c.added, changed: c.changed, deleted: c.deleted, deletes: c.deletes, exportsFiles: c.exportsFiles,
    ...(c.bulk ? { bulk: true as const } : {}),
    ...(c.signoffs ? { signoffs: true as const } : {}),
    families: Object.fromEntries(c.groups.map((g) => [g.family, g.family === "export" ? (g.files?.length ?? 0) : g.elements])),
    lines: consequenceLines(c),
    ...(c.unmappedOperations?.length ? { unmappedOperations: c.unmappedOperations } : {}),
  };
}

/** The line that opens the consequences on an approval: what follows is read from the staged steps, not from the agent's words. */
export const CONSEQUENCES_HEADING = "What it does (read from the staged steps, not the agent's description):";

/** One family's lines as {@link consequenceLines} wrote them. */
export interface ConsequenceLinesGroup {
  readonly family: ConsequenceFamily;
  readonly heading: string;
  readonly items: readonly string[];
}

/** The consequences block of an approval's lines, read back for a screen that draws it as a card. */
export interface ConsequenceLinesBlock {
  readonly bulk?: string;
  readonly groups: readonly ConsequenceLinesGroup[];
  /** Settings changed, steps that can't be classified, or "changes nothing". */
  readonly notes: readonly string[];
}

const NOTE_PREFIXES = ["Changes model settings: ", "Steps MutinyBIM can't classify: ", "Changes nothing in the model."];

function headingFamily(line: string): ConsequenceFamily | null {
  if (/^DELETES \d+ elements?\b/.test(line)) return "delete";
  if (/^EXPORTS \d+ files? after saving\b/.test(line)) return "export";
  for (const family of CONSEQUENCE_FAMILIES) {
    const label = CONSEQUENCE_FAMILY_LABELS[family];
    if (line === label || line.startsWith(`${label}: `) || line.startsWith(`${label} (`)) return family;
  }
  return null;
}

/**
 * Reads back an approval's lines (as `proposalLines` lists them) around the
 * block that follows {@link CONSEQUENCES_HEADING}: the lines before it, the
 * block as families with their items, and the lines after it. `block` is
 * null when there is no heading, so a screen falls back to the plain lines.
 */
export function readConsequenceLines(lines: readonly string[]): { readonly before: readonly string[]; readonly block: ConsequenceLinesBlock | null; readonly after: readonly string[] } {
  const at = lines.indexOf(CONSEQUENCES_HEADING);
  if (at < 0) return { before: lines, block: null, after: [] };
  let bulk: string | undefined;
  const groups: { family: ConsequenceFamily; heading: string; items: string[] }[] = [];
  const notes: string[] = [];
  let i = at + 1;
  for (; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const family = headingFamily(line);
    const current = groups.at(-1);
    if (line.startsWith("BULK CHANGE: ") && bulk === undefined && groups.length === 0) bulk = line;
    else if (family) groups.push({ family, heading: line, items: [] });
    else if (line.startsWith("  - ") && current && notes.length === 0) current.items.push(line.slice(4));
    else if (NOTE_PREFIXES.some((p) => line.startsWith(p))) notes.push(line);
    else break;
  }
  return { before: lines.slice(0, at), block: { ...(bulk ? { bulk } : {}), groups, notes }, after: lines.slice(i) };
}
