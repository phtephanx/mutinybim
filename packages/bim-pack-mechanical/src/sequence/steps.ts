// SPDX-License-Identifier: Apache-2.0
import { z } from "zod";
import {
  asElementId, draftElements, fieldBlockTemplateProblem, finish, guard, orderedPartSections, recordsOfKinds, refuse, TrackedReader,
  type BimElement, type ElementId, type ElementKindItem, type ElementKindValue, type PackParameter, type PackParameterSet, type ParamValue,
} from "@permitzip/bim-kernel";
import type { PackClass, PackCommandDef } from "@permitzip/bim-pack/runtime";

/**
 * A sequence of operation as model records (`mechanical.sequence_step`), one
 * per step: its title, its text, its order on the sheet, the unit it runs, and
 * the control points and unit sections it uses, by id.
 *
 * The text is live: `Hold {csp.setpoint}` reads the point the step calls
 * `csp`, so a setpoint, an airflow or a device tag is never typed twice. A
 * name in the text stands for one element (`refs`); `unit` is always the
 * step's own unit. A reference whose element is deleted later stays on the
 * record, and the checks name it: dropping it would hide that the sequence
 * lost an input.
 */

export const SEQUENCE_STEP_KIND = "mechanical.sequence_step";
export const CREATE_SEQUENCE_STEPS = "mechanical.create_sequence_steps";

export const SEQUENCE_GROUPS = ["Enable and conditioning", "Ventilation and humidity", "Faults and recovery"] as const;
export type SequenceGroup = (typeof SEQUENCE_GROUPS)[number];

/** The name the step's own unit has in its text. */
export const UNIT_REF = "unit";
const REF_NAME = /^[a-z][a-z0-9_]{0,23}$/;
const MAX_TEXT = 400;

const key = (name: string): string => `mechanical.step_${name}`;
export const STEP = { title: key("title"), text: key("text"), order: key("order"), group: key("group") } as const;
export const STEP_REF = { unit: key("unit"), sections: key("sections"), start: key("start") } as const;
/** One value per name in the text, so a name is given another point without rewriting the rest. */
const REF_PREFIX = "mechanical.step_ref_";
export const stepRefKey = (name: string): string => `${REF_PREFIX}${name}`;

const CLASSES = [SEQUENCE_STEP_KIND];
const GROUP = "Sequence step";
const parameters: readonly PackParameter[] = [
  { key: STEP.title, label: "Step title", classes: CLASSES, valueType: "text", maxLength: 80, group: GROUP },
  { key: STEP.text, label: "Step text", classes: CLASSES, valueType: "text", maxLength: MAX_TEXT, group: GROUP, description: "What happens. {name.setpoint}, {name.tag} and {unit.supply_air} read the model; a value the model doesn't have prints MISSING." },
  { key: STEP.order, label: "Step order", classes: CLASSES, valueType: "quantity", kind: "dimensionless", unit: "1", group: GROUP, description: "Its place in the unit's sequence, lowest first." },
  { key: STEP.group, label: "Step group", classes: CLASSES, valueType: "choice", choices: SEQUENCE_GROUPS, group: GROUP },
];
export const SEQUENCE_STEP_PARAMETER_SET: PackParameterSet = { id: "mechanical.sequence_steps", label: "Sequence of operation", parameters };

export const SEQUENCE_STEP_CLASS: PackClass = {
  id: SEQUENCE_STEP_KIND,
  label: "Sequence steps",
  discipline: "mechanical",
  recognize: { elementKinds: [SEQUENCE_STEP_KIND] },
  description: "One step of a unit's sequence of operation, with live setpoints, airflows and device tags",
};

export interface SequenceStep {
  readonly id: ElementId;
  readonly title: string;
  readonly text: string;
  readonly order: number;
  readonly group: string;
  readonly unitId: string;
  /** Sections of the unit's type the step uses. */
  readonly sectionIds: readonly string[];
  /** Element id by the name the text uses. Without `unit`, which is always the step's unit. */
  readonly refs: Readonly<Record<string, string>>;
  /** Which starter step it came from ("supply_fan"); alarms and tests find it by this. Absent on a step someone wrote. */
  readonly starter?: string;
}

type Elements = Readonly<Record<string, BimElement>>;
type Values = Readonly<Record<string, unknown>>;
const valuesOf = (el: object): Values => {
  const v: unknown = "values" in el ? el.values : undefined;
  return typeof v === "object" && v !== null ? (v as Values) : {};
};
const ids = (v: unknown): string[] => (typeof v === "string" ? v.split(/\s+/).filter(Boolean) : []);

/** One stored step, or null when it names no unit or has no title. */
export function readSequenceStep(el: object): SequenceStep | null {
  const v = valuesOf(el);
  const str = (k: string): string => (typeof v[k] === "string" ? (v[k] as string).trim() : "");
  const id = "id" in el && typeof el.id === "string" ? el.id : "";
  const [title, unitId] = [str(STEP.title), str(STEP_REF.unit)];
  if (!id || !title || !unitId) return null;
  const order = v[STEP.order];
  const refs: Record<string, string> = {};
  for (const [k, target] of Object.entries(v)) if (k.startsWith(REF_PREFIX) && typeof target === "string" && target.trim()) refs[k.slice(REF_PREFIX.length)] = target.trim();
  return {
    id: asElementId(id), title, unitId, text: str(STEP.text), order: typeof order === "number" && Number.isFinite(order) ? order : 0,
    group: str(STEP.group) || SEQUENCE_GROUPS[0], sectionIds: ids(v[STEP_REF.sections]), refs,
    ...(str(STEP_REF.start) ? { starter: str(STEP_REF.start) } : {}),
  };
}

/** Every whole step in the model, by unit, then order, then id. */
export function readSequenceSteps(elements: Elements): SequenceStep[] {
  const out: SequenceStep[] = [];
  for (const el of recordsOfKinds(elements, [SEQUENCE_STEP_KIND])) {
    const step = readSequenceStep(el);
    if (step) out.push(step);
  }
  const by = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  return out.sort((a, b) => by(a.unitId, b.unitId) || a.order - b.order || by(a.id, b.id));
}

/** Why these values can't be stored, or null. A reference is checked when it is written; one deleted later is a finding. */
function valuesProblem(stored: Values, incoming: Readonly<Record<string, ParamValue | null>>, elements: Elements): string | null {
  const after = { ...stored, ...incoming };
  const text = (k: string): string => (typeof after[k] === "string" ? (after[k] as string).trim() : "");
  const changed = (...keys: string[]) => keys.some((k) => incoming[k] !== undefined);
  if (changed(STEP.title) && !text(STEP.title)) return "A sequence step needs a title";
  if (text(STEP.title).length > 80) return "A step title is at most 80 characters";
  if (changed(STEP.text) && text(STEP.text)) {
    if (text(STEP.text).length > MAX_TEXT) return `Step text is at most ${MAX_TEXT} characters; put the rest in another step`;
    const why = fieldBlockTemplateProblem(text(STEP.text));
    if (why) return why;
  }
  if (changed(STEP.order) && !(typeof after[STEP.order] === "number" && Number.isFinite(after[STEP.order]))) return "Step order is a number";
  if (changed(STEP.group) && text(STEP.group) && !(SEQUENCE_GROUPS as readonly string[]).includes(text(STEP.group))) return `Step group is one of ${SEQUENCE_GROUPS.join(", ")}`;
  if (changed(STEP_REF.unit, STEP_REF.sections)) {
    const unit = elements[text(STEP_REF.unit)];
    if (unit?.kind !== "part") return "A sequence step runs a placed unit. Name one that is in the model";
    const type = elements[unit.typeId];
    const sections = type?.kind === "part_type" ? orderedPartSections(type.definition.sections).map((s) => s.id) : [];
    for (const s of ids(after[STEP_REF.sections])) {
      if (!sections.includes(s)) return `${unit.mark || unit.id} has no section "${s}" (${sections.length > 0 ? `its sections are ${sections.join(", ")}` : "its type has no sections"})`;
    }
  }
  for (const [k, target] of Object.entries(incoming)) {
    if (!k.startsWith(REF_PREFIX) || target === null) continue;
    const name = k.slice(REF_PREFIX.length);
    if (!REF_NAME.test(name) || name === UNIT_REF) return `"${name}" can't name something in a step: use a small letter, then small letters, digits and _, and not "unit"`;
    if (typeof target !== "string" || !elements[target]) return `{${name}} points at ${String(target)}, which is not in this model`;
  }
  return null;
}

const listed = (k: string, label: string): ElementKindValue => ({ key: k, label, unit: "", authored: true });

export const SEQUENCE_STEP_KIND_ROW: ElementKindItem = {
  kind: SEQUENCE_STEP_KIND,
  label: "Sequence step",
  nature: "record",
  upgrade: { newForOlderPeers: true },
  values: [...parameters.map((p) => listed(p.key, p.label)), listed(STEP_REF.unit, "Unit"), listed(STEP_REF.sections, "Unit sections"), listed(STEP_REF.start, "Starter step")],
  read: (record) => (readSequenceStep(record) ? { ok: true } : { ok: false, reason: "A sequence step needs a title and the unit it runs." }),
  tagText: (el) => readSequenceStep(el)?.title ?? null,
  // Only its unit. A step that uses a deleted point must stay and say so, so it is not a record about that point.
  describes: (el) => {
    const unit = valuesOf(el)[STEP_REF.unit];
    return typeof unit === "string" ? [unit] : [];
  },
  validateValues: (el, incoming, elements) => valuesProblem(valuesOf(el), incoming, elements),
};

const id = z.string().trim().min(1).max(120);
export const sequenceStepInputSchema = z
  .object({
    id,
    unitId: id,
    title: z.string().trim().min(1).max(80),
    text: z.string().trim().min(1).max(MAX_TEXT),
    order: z.number().finite(),
    group: z.enum(SEQUENCE_GROUPS).optional(),
    sectionIds: z.array(z.string().trim().min(1).max(64)).max(12).optional(),
    refs: z.record(z.string().regex(REF_NAME, "a name is a small letter, then small letters, digits and _"), id).optional(),
    starter: z.string().trim().min(1).max(40).optional(),
  })
  .strict();
export type SequenceStepInput = z.infer<typeof sequenceStepInputSchema>;

export const MAX_STEPS_PER_COMMAND = 400;
const commandSchema = z.object({ type: z.literal(CREATE_SEQUENCE_STEPS), steps: z.array(sequenceStepInputSchema).min(1).max(MAX_STEPS_PER_COMMAND) }).strict();

const storedValues = (s: SequenceStepInput): Record<string, ParamValue> => ({
  [STEP_REF.unit]: s.unitId,
  [STEP.title]: s.title,
  [STEP.text]: s.text,
  [STEP.order]: s.order,
  [STEP.group]: s.group ?? SEQUENCE_GROUPS[0],
  ...(s.sectionIds && s.sectionIds.length > 0 ? { [STEP_REF.sections]: s.sectionIds.join(" ") } : {}),
  ...(s.starter ? { [STEP_REF.start]: s.starter } : {}),
  ...Object.fromEntries(Object.entries(s.refs ?? {}).filter(([name]) => name !== UNIT_REF).map(([name, target]) => [stepRefKey(name), target])),
});

export const CREATE_SEQUENCE_STEPS_COMMAND: PackCommandDef = {
  type: CREATE_SEQUENCE_STEPS,
  schema: commandSchema,
  execute(model, command) {
    return guard(() => {
      const parsed = commandSchema.safeParse(command);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        refuse("invalid_value", `${CREATE_SEQUENCE_STEPS}: ${issue ? `${issue.path.join(".")}: ${issue.message}` : "name each step, its text and its unit"}`);
      }
      const reader = new TrackedReader(model);
      const working = draftElements(model.elements);
      const made: ElementId[] = [];
      for (const s of parsed.data.steps) {
        const stepId = asElementId(s.id);
        if (working[stepId]) refuse("already_exists", `${s.id} already exists; choose another id for "${s.title}"`, [stepId]);
        const unit = reader.get(asElementId(s.unitId));
        for (const target of Object.values(s.refs ?? {})) reader.get(asElementId(target));
        const values = storedValues(s);
        const why = valuesProblem({}, values, model.elements);
        if (why) refuse("invalid_value", `"${s.title}": ${why}`, [unit.id]);
        const record: object = { id: stepId, kind: SEQUENCE_STEP_KIND, version: 0, authoredRev: {}, partition: unit.partition, values };
        working[stepId] = record as BimElement; // the kernel stores an add-on's kind without naming it
        made.push(stepId);
      }
      return finish(reader, working, made, [], () => [], { summary: [`Added ${made.length} sequence ${made.length === 1 ? "step" : "steps"}`] });
    });
  },
};
