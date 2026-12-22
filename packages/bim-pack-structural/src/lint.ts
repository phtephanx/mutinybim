import { memberSectionOutline, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { elementPlacementOf, elementTypeValue, type RuleContext } from "@permitzip/bim-pack/runtime";
import { frameSupportsOf, sectionNameOf, steelSectionOf, STRUCT_KEYS, type FrameSupportColumn } from "./frame";
import { supportBearings } from "./load-path";
import { beamsUnderPost, nameOf } from "./member-checks";

/**
 * What a column bears on, as two rules under their own ids, since a finding is
 * accepted by its rule and elements and an accepted warning must never hide an
 * error. Findings have the same shape as bim-lint's `Finding`, so the lint
 * point can carry them unchanged once it is open to packs.
 *
 * - `struct.footing_unsupported`: a column that bears on nothing (no footing
 *   under its base, no column whose top meets it and no beam it stands on), so
 *   its load reaches no foundation.
 * - `struct.column_on_beam`: a column that stands on a beam (#1513), naming
 *   the beam. The gravity load path does not carry its load into that beam
 *   yet, so the beam's reactions and the footings beyond it leave it out.
 */

export const FOOTING_UNSUPPORTED_RULE_ID = "struct.footing_unsupported";
export const FOOTING_UNSUPPORTED_RULE_VERSION = 3;
export const COLUMN_ON_BEAM_RULE_ID = "struct.column_on_beam";
/** The rule's one severity: its declaration and its findings both read it, so changing it here changes both. */
export const COLUMN_ON_BEAM_SEVERITY: StructFinding["severity"] = "warning";
export const BEAM_SECTION_UNRESOLVED_RULE_ID = "struct.beam_section_unresolved";
export const BEAM_SECTION_UNRESOLVED_RULE_VERSION = 1;

export interface StructFinding {
  readonly id: string;
  readonly rule: string;
  readonly severity: "error" | "warning" | "info";
  readonly elementIds: readonly string[];
  readonly at: { readonly level: string; readonly x_ft: number; readonly y_ft: number; readonly z_ft: number };
  /** Plain words, at most 160 characters. */
  readonly message: string;
  readonly fix?: { readonly tool: string; readonly hint: string };
}

const FT = 304.8;

const short = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1)}…`);

/** A column that bears on no footing and no column below, and where its base is; null for any other element. */
function unborne(model: ModelState, el: BimElement): { readonly column: FrameSupportColumn; readonly at: StructFinding["at"] } | null {
  if (el.kind !== "column") return null;
  const supports = frameSupportsOf(model);
  const column = supports.columnById.get(el.id);
  if (!column || supportBearings(supports).get(column.id)) return null;
  const level = model.elements[column.levelId];
  const levelName = level?.kind === "level" ? level.name : column.levelId;
  return { column, at: { level: levelName, x_ft: column.position.x / FT, y_ft: column.position.y / FT, z_ft: column.baseZMm / FT } };
}

/** The finding for one column, or null when it bears on a footing or a column below. Beams are not looked for here: the rule looks. */
export function footingUnsupported(model: ModelState, el: BimElement): StructFinding | null {
  const found = unborne(model, el);
  if (!found) return null;
  const { column, at } = found;
  return {
    id: `${FOOTING_UNSUPPORTED_RULE_ID}:${column.id}`,
    rule: FOOTING_UNSUPPORTED_RULE_ID,
    severity: "error",
    elementIds: [column.id],
    at,
    message: `${column.label} has no footing below it, so its load reaches no foundation`.slice(0, 160),
    fix: { tool: "bim_place", hint: "Place a pad footing under the column, or stand it on a column or beam that carries it" },
  };
}

/** The beams a column stands on, found once per check run: both rules ask about the same column. */
function beamsBelow(ctx: RuleContext, column: FrameSupportColumn): readonly string[] {
  const cache = ctx.once("struct.beams_below", () => new Map<string, readonly string[]>());
  const known = cache.get(column.id);
  if (known) return known;
  const beams = beamsUnderPost(ctx, column);
  cache.set(column.id, beams);
  return beams;
}

/** `struct.footing_unsupported` on one column: one that stands on a beam is `struct.column_on_beam`'s. */
export function runFootingUnsupported(ctx: RuleContext, el: BimElement): void {
  const f = footingUnsupported(ctx.model, el);
  const column = f && frameSupportsOf(ctx.model).columnById.get(el.id);
  if (!f || !column || beamsBelow(ctx, column).length > 0) return;
  ctx.emit({ rule: f.rule, severity: f.severity, elementIds: f.elementIds, at: f.at, message: f.message, ...(f.fix ? { fix: f.fix } : {}) });
}

/** `struct.column_on_beam` on one column: the beams under it are read from the check's own solids and index. */
export function runColumnOnBeam(ctx: RuleContext, el: BimElement): void {
  const found = unborne(ctx.model, el);
  if (!found) return;
  const { column, at } = found;
  const beams = beamsBelow(ctx, column);
  if (beams.length === 0) return;
  const names = beams.length > 2 ? `${beams.length} beams` : beams.map((id) => short(nameOf(ctx, id), 30)).join(" and ");
  ctx.emit({
    rule: COLUMN_ON_BEAM_RULE_ID,
    severity: COLUMN_ON_BEAM_SEVERITY,
    elementIds: [column.id, ...beams],
    at,
    message: `${short(column.label, 30)} stands on ${names}, but the load path does not yet carry its load into ${beams.length > 1 ? "them" : "that beam"}`,
    fix: { tool: "bim_run_script", hint: "Add this column's load to the beam's design yourself, or stand it on a column or footing" },
  });
}

/** Every column with no footing or column below it in a model, whether or not it stands on a beam. */
export function footingUnsupportedAll(model: ModelState): StructFinding[] {
  const out: StructFinding[] = [];
  for (const c of frameSupportsOf(model).columns) {
    const el = model.elements[c.id];
    const f = el ? footingUnsupported(model, el) : null;
    if (f) out.push(f);
  }
  return out;
}

/** A steel beam whose section dimensions are unavailable for clash geometry. */
export function beamSectionUnresolved(model: ModelState, el: BimElement): StructFinding | null {
  if (el.kind !== "beam" || el.classId !== "struct.beam_steel") return null;
  // A valid imported section supplies its own clash geometry even without a catalogue match.
  if (memberSectionOutline(el)) return null;
  if (steelSectionOf(model.elements, el)) return null;
  const sectionName = sectionNameOf(model.elements, el);
  const placement = elementPlacementOf(model.elements, el)?.placement;
  const levelId = placement?.levelId ?? "";
  const level = model.elements[levelId];
  const levelName = level?.kind === "level" ? level.name : levelId || "Unknown level";
  // Keep the safety consequence visible even for long imported identifiers.
  // elementIds retains the complete ID for selection and editing.
  const short = (text: string) => text.length > 44 ? text.slice(0, 43) + "…" : text;
  const label = `Beam ${short(el.id)}`;
  const raw = sectionName ?? elementTypeValue(model.elements, el, STRUCT_KEYS.section);
  const section = sectionName ?? (raw !== undefined && typeof raw !== "string" ? "(invalid non-text value)" : "(not set)");
  const zMm = (level?.kind === "level" ? level.elevationMm : 0) + (placement?.kind === "line" ? placement.startOffsetMm : 0);
  return {
    id: `${BEAM_SECTION_UNRESOLVED_RULE_ID}:${el.id}`,
    rule: BEAM_SECTION_UNRESOLVED_RULE_ID,
    severity: "warning",
    elementIds: [el.id],
    at: { level: levelName, x_ft: el.start.x / FT, y_ft: el.start.y / FT, z_ft: zMm / FT },
    message: `${label} section "${short(section)}" is unresolved. Its clash geometry is omitted.`,
    fix: { tool: "bim_run_script", hint: "Verify the steel section, then preview building.setSection for this beam's struct.section." },
  };
}
