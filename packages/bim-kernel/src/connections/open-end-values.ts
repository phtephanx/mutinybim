import type { BimElement, ParamValue } from "../types";
import { runLabel } from "../routing/run-label";
import { defineExtensionPoint } from "../packs/contract";
import { activePackSet } from "../packs/scope";
import { serviceById } from "../services/registry";
import { endHasLoadPoint } from "../load-points/walk-loads";
import { openEndKey, openEndReasonKey } from "./open-end-keys";

/** A service that permits intentional terminations. No service opts in by default. */
export interface ServiceOpenEndDef {
  readonly id: string;
  readonly serviceId: string;
}

export const SERVICE_OPEN_END_POINT = defineExtensionPoint<ServiceOpenEndDef>({
  id: "kernel.service_open_end",
  version: 1,
  label: "Services that allow intentional open ends",
  idOf: (row) => row.id,
});

function allowsOpenEnd(kind: string | null, domain: string): boolean {
  if (!kind || serviceById(kind)?.connector !== domain) return false;
  const set = activePackSet();
  return set.memo("kernel.service_open_end#ids", (packs) => new Set(packs.items(SERVICE_OPEN_END_POINT).map(r => r.serviceId))).has(kind);
}

export const OPEN_END_STATUS = "open_as_designed";
export const OPEN_END_REASON_MAX = 200;
const ENDS = ["start", "end"] as const;
type End = (typeof ENDS)[number];

const OWN_KEYS: ReadonlySet<string> = new Set(ENDS.flatMap((e) => [openEndKey(e), openEndReasonKey(e)]));

export function isOpenEndKey(key: string): boolean {
  return key.startsWith("kernel.open_end_");
}

/** What a segment's own values say about one end: null when it is not marked. */
export function endMarkedOpen(values: Readonly<Record<string, ParamValue>> | undefined, end: End, kind: string | null, domain: string): { readonly status: typeof OPEN_END_STATUS; readonly reason?: string } | null {
  if (values?.[openEndKey(end)] !== OPEN_END_STATUS || !allowsOpenEnd(kind, domain)) return null;
  const reason = values[openEndReasonKey(end)];
  if (reason !== undefined && (typeof reason !== "string" || reason.length > OPEN_END_REASON_MAX)) return null;
  return typeof reason === "string" && reason.trim() !== "" ? { status: OPEN_END_STATUS, reason } : { status: OPEN_END_STATUS };
}

/** Why these values can't be written on this element, in words, or null. Called for every `set_element_values`. */
export function openEndValueRefusal(el: BimElement, incoming: Readonly<Record<string, ParamValue | null>>, elements: Readonly<Record<string, BimElement>>): string | null {
  const keys = Object.keys(incoming).filter(isOpenEndKey);
  if (keys.length === 0) return null;
  const unknown = keys.find((k) => !OWN_KEYS.has(k));
  if (unknown) return `${unknown} isn't an open-end value. They are ${[...OWN_KEYS].join(", ")}`;
  if (el.kind !== "run_segment") return "Only a run segment's end can be marked open as designed";
  // A missing add-on or reassigned service must not prevent removing a stale mark.
  if (keys.every(key => incoming[key] === null)) return null;
  const system = elements[el.systemId];
  const kind = system?.kind === "mep_system" ? system.systemKind : null;
  if (!allowsOpenEnd(kind, el.domain)) {
    return `${runLabel(elements, el)} is on ${kind ? `a ${kind.replace(/_/g, " ")}` : "no"} system. This service doesn't allow open ends by design. Connect or cap the end`;
  }
  const values = incoming;
  for (const end of ENDS) {
    const status = values[openEndKey(end)];
    const reason = values[openEndReasonKey(end)];
    if (status !== undefined && status !== null) {
      if (status !== OPEN_END_STATUS) return `${openEndKey(end)} is "${OPEN_END_STATUS}", or null to clear it`;
      if (el.links[end] || endHasLoadPoint(elements, el.id, end)) return `${runLabel(elements, el)}'s ${end} is joined to something, so it isn't an open end. Disconnect it first`;
    }
    if (reason !== undefined && reason !== null) {
      if (typeof reason !== "string") return `${openEndReasonKey(end)} is text`;
      if (reason.length > OPEN_END_REASON_MAX) return `${openEndReasonKey(end)} must be at most ${OPEN_END_REASON_MAX} characters`;
      const marked = status !== undefined ? status === OPEN_END_STATUS : el.values?.[openEndKey(end)] === OPEN_END_STATUS;
      if (!marked) return `Give ${openEndKey(end)} when you give a reason: a reason belongs to a marked end`;
    }
  }
  return null;
}
