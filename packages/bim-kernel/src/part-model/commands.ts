import { z } from "zod";
import { canonicalJson } from "../canonical";
import { unitSystemOf } from "../display-units";
import { finish, refuse, type ExecuteResult, type IntentPredicate } from "../command-core";
import { TrackedReader, requireKind } from "../model";
import { GLOBAL_PARTITION } from "../partition";
import { partTypeDefinitionSchema, partTypeIssues, retiredInstanceParams, type PartTypeDefinition } from "../parts";
import { strandedPartRun } from "./reload-impact";
import { draftElements, elementsOfKind } from "../store";
import { asElementId, type ElementId, type ModelState, type PartTypeElement } from "../types";
import { ELEMENT_ID_MAX_LENGTH } from "../ids";

/**
 * The project library: part types in the model. `save_part_types` writes one
 * or more types (usually every size of one part definition) in one change.
 * Placed parts follow their type at once. It refuses when a placed part has a
 * run connected to a connector the new definition would remove or move, so a
 * library edit never leaves a duct pointing at nothing.
 */

export const MAX_TYPES_PER_SAVE = 200;

export const partModelCommandSchemas = [
  z.object({
    type: z.literal("save_part_types"),
    /** What the save does, in words, for the approval card and history. */
    label: z.string().trim().min(1).max(160).optional(),
    /** When updating an existing part type, keep existing `instanceParams` omitted by the replacement definition. */
    preserveInstanceParams: z.boolean().optional(),
    /** Explicitly remove retired instance parameters and their stored values from placed parts in this undoable change. */
    allowDropInstanceParams: z.boolean().optional(),
    types: z
      .array(z.object({ typeId: z.string().min(1).max(ELEMENT_ID_MAX_LENGTH), definition: partTypeDefinitionSchema }))
      .min(1)
      .max(MAX_TYPES_PER_SAVE),
  }),
] as const;

export type PartModelCommand = z.infer<(typeof partModelCommandSchemas)[number]>;

export function isPartModelCommand(command: { readonly type: string }): command is PartModelCommand {
  return command.type === "save_part_types";
}

const NO_INTENTS = (): IntentPredicate[] => [];

function mergePreservedInstanceParams(
  existing: PartTypeDefinition,
  replacement: PartTypeDefinition,
): PartTypeDefinition {
  if (existing.instanceParams.length === 0) return replacement;
  const declared = new Set([
    ...replacement.typeParams.map((p) => p.name),
    ...replacement.instanceParams.map((p) => p.name),
  ]);
  const kept = existing.instanceParams.filter((p) => !declared.has(p.name));
  if (kept.length === 0) return replacement;
  return { ...replacement, instanceParams: [...replacement.instanceParams, ...kept] };
}

function savePartTypes(model: ModelState, command: PartModelCommand): ExecuteResult {
  const reader = new TrackedReader(model);
  const working = draftElements(model.elements);
  const touched: ElementId[] = [];
  const seen = new Set<string>();
  const replaced = new Map<string, { before: PartTypeDefinition; after: PartTypeDefinition; retired: ReadonlySet<string> }>();
  let created = 0;
  for (const { typeId, definition: rawDefinition } of command.types) {
    const id = asElementId(typeId);
    if (seen.has(typeId)) refuse("invalid_value", `${typeId} is listed twice in this save`, [id]);
    seen.add(typeId);
    const existing = reader.find(id);
    const existingType = existing ? requireKind(existing, "part_type") : null;
    const definition =
      existingType && command.preserveInstanceParams === true
        ? mergePreservedInstanceParams(existingType.definition, rawDefinition)
        : rawDefinition;
    const first = partTypeIssues(definition, unitSystemOf(model))[0];
    if (first) refuse("invalid_value", `${definition.typeName}: ${first.message}`, [id]);
    if (existingType) {
      if (canonicalJson(existingType.definition) === canonicalJson(definition)) continue;
      replaced.set(typeId, { before: existingType.definition, after: definition, retired: retiredInstanceParams(existingType.definition, definition) });
      working[id] = { ...existingType, definition };
    } else {
      const type: PartTypeElement = { id, kind: "part_type", version: 0, authoredRev: {}, partition: GLOBAL_PARTITION, definition };
      working[id] = type;
      created++;
    }
    touched.push(id);
  }
  if (touched.length === 0) refuse("invalid_value", "Nothing to change: the project library already has these types exactly");
  let affected = 0;
  let removedValues = 0;
  if (replaced.size > 0) {
    const droppedByType = new Map<string, { readonly names: Set<string>; readonly partIds: ElementId[] }>();
    for (const part of elementsOfKind(model.elements, "part")) {
      const change = replaced.get(part.typeId);
      if (!change) continue;
      reader.get(part.id);
      affected++;
      const why = strandedPartRun(part, change.before, change.after);
      if (why) refuse("has_dependents", `Nothing saved: ${why.reason}. Disconnect the run or keep that connector where it is.`, [part.id, asElementId(part.typeId)]);
      if (!change.retired.size) continue;
      const dropped = Object.keys(part.values).filter((name) => change.retired.has(name));
      if (!dropped.length) continue;
      if (command.allowDropInstanceParams) {
        // Write only the affected placements so validation, locks, replicas
        // and undo see the same atomic edit as the library definition.
        const values = { ...part.values };
        for (const name of dropped) delete values[name];
        working[part.id] = { ...part, values };
        touched.push(part.id);
        removedValues += dropped.length;
        continue;
      }
      let entry = droppedByType.get(part.typeId);
      if (!entry) {
        entry = { names: new Set<string>(), partIds: [] };
        droppedByType.set(part.typeId, entry);
      }
      for (const name of dropped) entry.names.add(name);
      entry.partIds.push(part.id);
    }
    for (const [typeId, { names, partIds }] of droppedByType) {
      const sorted = [...names].sort();
      const n = partIds.length;
      refuse(
        "has_dependents",
        `Nothing saved: updating ${typeId} drops instance parameter${sorted.length === 1 ? "" : "s"} ${sorted.join(", ")} stored on ${n} placed part${n === 1 ? "" : "s"}. Pass preserveInstanceParams: true to keep them, copy them onto the builder, or pass allowDropInstanceParams: true to drop them.`,
        [asElementId(typeId), ...partIds],
      );
    }
  }
  const summary = [
    created > 0 ? `Added ${created} type${created === 1 ? "" : "s"} to the project library` : "",
    replaced.size > 0 ? `Updated ${replaced.size} type${replaced.size === 1 ? "" : "s"}${affected > 0 ? `; ${affected} placed part${affected === 1 ? "" : "s"} redraw` : ""}` : "",
    removedValues > 0 ? `Removed ${removedValues} retired instance value${removedValues === 1 ? "" : "s"}` : "",
  ].filter(Boolean);
  return finish(reader, working, touched, [], NO_INTENTS, { summary });
}

export function executePartModelCommand(model: ModelState, command: PartModelCommand): ExecuteResult {
  return savePartTypes(model, command);
}
