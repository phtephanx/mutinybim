import { recordedCodeOutsideNec, type ProjectElectricalAdoption } from "@permitzip/bim-calc";
import { readActiveCodeAdoptions, recordSlots, type ModelState } from "@permitzip/bim-kernel";

export interface ModelElectricalCodeRecord {
  readonly adoption: ProjectElectricalAdoption | null;
  readonly jurisdiction: string | null;
}

/**
 * Reads active model-level `code_of_record.electrical` and `jurisdiction` determinations
 * (ignoring superseded/rejected records), matching `ctx.calc`.
 */
export function readModelElectricalCodeRecord(model: Pick<ModelState, "elements">): ModelElectricalCodeRecord {
  const { jurisdiction, byDomain } = readActiveCodeAdoptions(model, { electrical: "Electrical" });
  const hit = byDomain.electrical;
  const adoption: ProjectElectricalAdoption | null = hit
    ? { codeName: hit.codeName, edition: hit.edition, status: hit.status, ...(hit.instrument ? { instrument: hit.instrument } : {}), ...(jurisdiction ? { jurisdiction } : {}) }
    : null;
  return { adoption, jurisdiction };
}

export interface ModelElectricalCodeContext {
  readonly outsideNec: string | null;
  readonly jurisdiction: string | null;
}

const codeContexts = new WeakMap<ModelState["elements"], ModelElectricalCodeContext>();

/**
 * Keep the place even if the code comes from the editor's Code Study.
 * Every schedule cell and tag asks for the model's code, so
 * the answer is kept per model state: one read of its decisions. Not for a
 * draft, whose elements still change.
 */
export function modelElectricalCodeContext(model: Pick<ModelState, "elements">): ModelElectricalCodeContext {
  const known = codeContexts.get(model.elements);
  if (known) return known;
  const { adoption, jurisdiction } = readModelElectricalCodeRecord(model);
  const context = { jurisdiction, outsideNec: adoption ? recordedCodeOutsideNec(adoption) : null };
  if (recordSlots(model.elements)) codeContexts.set(model.elements, context);
  return context;
}

/** The model's recorded electrical code when its NEC basis cannot be established, else null. */
export function modelCodeOutsideNec(model: Pick<ModelState, "elements">): string | null {
  return modelElectricalCodeContext(model).outsideNec;
}
