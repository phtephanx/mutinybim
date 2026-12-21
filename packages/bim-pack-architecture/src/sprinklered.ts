// SPDX-License-Identifier: Apache-2.0
import { elementsOfKind, readDeterminationBody, type ModelState } from "@permitzip/bim-kernel";

/** A declared project assumption. No geometry, field inspection or certificate is verified here. */
export type SprinklerEvidenceState = "specified" | "drawn" | "modelled" | "tested";
export interface SprinkleredSpec {
  readonly sprinklered: boolean;
  readonly state: SprinklerEvidenceState;
  /** Public document, model or test record reference. */
  readonly source: string;
  readonly decidedBy: string;
  readonly reasoning: string;
  /** For tested installations, also identify the record locations. */
  readonly recordLocations?: string;
}

export interface SprinkleredReport {
  readonly status: "missing" | "conflict" | "incomplete" | "recorded";
  readonly determinationId: string | null;
  readonly sprinklered: boolean | null;
  /** Preserve newer state names for display, without accepting them as known evidence. */
  readonly state: string | null;
  readonly source: string | null;
  readonly recordLocations: string | null;
  readonly tag: string;
  readonly notes: readonly { readonly text: string; readonly state: string | null; readonly printed: string }[];
}

const states: readonly string[] = ["specified", "drawn", "modelled", "tested"];
const KEY = "sprinklered";
const STATE = "sprinklered.state";
const SOURCE = "sprinklered.source";
const LOCATIONS = "sprinklered.record_locations";
const words = (value: unknown) => typeof value === "string" ? value.trim() : "";

/** Store the plain yes or no as the decision value. Its evidence travels in the same decision. */
export function sprinkleredDecision(spec: SprinkleredSpec) {
  if (typeof spec.sprinklered !== "boolean" || !states.includes(spec.state)) {
    throw new Error("Provide a sprinklered boolean and an evidence state of specified, drawn, modelled or tested.");
  }
  if (!words(spec.source) || !words(spec.decidedBy) || !words(spec.reasoning)) {
    throw new Error("Name the sprinkler evidence source, decision author and reason.");
  }
  const locations = words(spec.recordLocations);
  if (spec.state === "tested" && !locations) throw new Error("For tested evidence, cite the test certificate as source and provide recordLocations.");
  return {
    subject: { kind: "model" as const }, key: KEY, value: spec.sprinklered,
    title: `Sprinklered ${spec.sprinklered ? "yes" : "no"} [${spec.state}]`,
    inputs: [
      { key: STATE, value: spec.state },
      { key: SOURCE, value: spec.source.trim() },
      ...(locations ? [{ key: LOCATIONS, value: locations }] : []),
    ],
    reasoning: spec.reasoning.trim(), decidedBy: spec.decidedBy.trim(),
  };
}

/** Resolve once per group of dependent notes. A draft or ambiguous record cannot substantiate a claim. */
export function sprinkleredEvidence(model: Pick<ModelState, "elements">, notes: readonly string[] = []): SprinkleredReport {
  const active = elementsOfKind(model.elements, "determination").filter(({ determination: d }) =>
    d.subject.kind === "model" && d.key === KEY && d.status === "recorded");
  const current = active.length === 1 ? active[0] : undefined;
  const body = current && readDeterminationBody(current.determination);
  const decision = body?.ok ? body.value : undefined;
  const input = (key: string) => {
    const matches = decision?.inputs.filter((entry) => entry.key === key);
    return matches?.length === 1 ? words(matches[0]?.value) || null : null;
  };
  const sprinklered = typeof decision?.value === "boolean" ? decision.value : null;
  const state = input(STATE);
  const source = input(SOURCE);
  const recordLocations = input(LOCATIONS);
  const status = !active.length ? "missing" : !current ? "conflict"
    : sprinklered === null || !state || !states.includes(state) || !source || (state === "tested" && !recordLocations)
      ? "incomplete" : "recorded";
  const tag = status === "recorded" ? `${sprinklered ? "Sprinklered" : "Not sprinklered"} [${state}]` : `Sprinkler evidence [${status}]`;
  return {
    status, determinationId: current?.id ?? null, sprinklered, state, source, recordLocations, tag,
    notes: notes.map((text) => ({ text, state: status === "recorded" ? state : null, printed: `${text} — ${tag}` })),
  };
}
