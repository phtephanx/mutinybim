import { isReadonlyArray } from "../is-readonly-array";
import { PARTS_SAVED_SLIDER_FEATURE, savedSliderProblem, sliderOwners, storedSliderParentRef } from "../straight-slider";
import { refuse, registerEditHook } from "../command-core";
import { stepAllowed, type SchemaStep } from "../schema-version/registry";
import { legacyLinkShape, type ServiceLink } from "../connections/types";
import { LEGACY_PART_CONNECTOR_LIMIT, PARTS_EXTENDED_CONNECTORS_FEATURE, PARTS_DATUM_FRAMES_FEATURE, storedFormulas, type PartConnector } from "../parts";
import type { BimElement, ElementId, PartTypeElement } from "../types";
import { PARTS_FORMULA_INVERSE_TRIG_FEATURE, usesInverseTrig } from "../part-model/formula";
import { activeServiceRegistry, connectorDomainIds, isBearingPort, isMemberPort, isKnownLoadService, isKnownSystemKind, loadServiceIds, serviceLabel, serviceWriteFeature, systemKindIds, type ServiceRegistry } from "./registry";
import { peerReads } from "../elements/feature";
import { CONNECTOR_END_TYPES_FEATURE, CONNECTOR_ROLE_FEATURE, LINKS_DESIGN_FEATURE, PARTS_CONNECTOR_DISPOSITIONS_FEATURE, PARTS_CONNECTOR_VALUES_FEATURE } from "./types";
import { BUILTIN_CONNECTOR_IDS, BUILTIN_SERVICES, BUILTIN_SYSTEM_KIND_IDS } from "./builtin";
import { BUILTIN_LIBRARY_VERSION } from "../library/builtin";
import { GEOMETRY_SOLID_PROGRAM_2_FEATURE } from "../part-model/schema-2";
import { GEOMETRY_PART_MECHANISM_1_FEATURE, isPartModel3, isSolidProgramModel } from "../part-model/schema-3";
import { PARTS_POSITION_VALUES_FEATURE } from "../part-model/clearance";

/**
 * Writers validate services at command time (MIGRATION-PLAN §3, §6
 * "Services"): every command's `finish` runs this hook over the records it
 * touched. A service id a record did not carry before must be a row of the
 * registry, and a row new to that view (grease waste as a system) is written
 * only when the peer advertises the row's feature, through the same upgrade
 * policy gated record steps use (`schema-version/registry.ts`). Ids a record
 * already carried pass untouched, so a newer peer's kind round-trips.
 *
 * Undo restores stored records exactly and is decided with no upgrades.
 * Capability checks stand aside, but undo cannot strand a saved slider.
 */

/** Probe the upgrade policy for one feature through its public step check. A null feature answers "not inside undo". */
function probe(feature: string | null): SchemaStep {
  return { kind: "mep_system", from: 1, to: 2, name: `services:${feature ?? "ungated"}`, feature };
}

/** Whether the command being decided may write a shape gated on `feature`: the server advertised it (client) or every peer did (server). */
export function peerReadsServiceFeature(feature: string): boolean {
  return stepAllowed(probe(feature));
}

function decidingUndo(): boolean {
  return !stepAllowed(probe(null));
}

let gateRegistry: ServiceRegistry | null = null;

/** The registry writes are checked against: a firm's when a host wrapped the command, else the model's pack set in force (built-ins outside any). */
const registryInForce = (): ServiceRegistry => gateRegistry ?? activeServiceRegistry();

/** Decide `fn` against a firm's registry (`withFirmServices`), so its `firm:` rows are writable. */
export function withServiceRegistry<T>(registry: ServiceRegistry, fn: () => T): T {
  const previous = gateRegistry;
  gateRegistry = registry;
  try {
    return fn();
  } finally {
    gateRegistry = previous;
  }
}

type View = "system" | "load";

function servicesOf(el: BimElement | undefined, out: Map<string, View>): void {
  if (!el) return;
  switch (el.kind) {
    case "mep_system":
      out.set(el.systemKind, "system");
      return;
    case "part_type": {
      const reg = el.definition.source.kind === "builtin" ? registryInForce() : null;
      for (const c of el.definition.connectors) {
        if (isBearingPort(c, registryInForce())) continue;
        if (reg && !reg.rows.some((r) => r.asSystem && r.connector === c.domain)) continue;
        out.set(c.systemKind, "system");
      }
      return;
    }
    case "load_point":
      if (el.service !== undefined) out.set(el.service, "load");
      return;
    case "service_catalog": {
      // Add-on catalog record types (round 12): read their system lists by name, tolerant of shape.
      const e: object = el.entry;
      const type = "type" in e ? e.type : undefined;
      if (type === "pipe_type" && "systemKinds" in e) for (const k of stringsOf(e.systemKinds)) out.set(k, "system");
      if (type === "plumbing_settings" && "pipeInsulation" in e && isReadonlyArray(e.pipeInsulation)) {
        for (const row of e.pipeInsulation) if (typeof row === "object" && row !== null && "systemKinds" in row) for (const k of stringsOf(row.systemKinds)) out.set(k, "system");
      }
      return;
    }
    default:
      return;
  }
}

function recordName(el: BimElement): string {
  if (el.kind === "mep_system") return el.name;
  if (el.kind === "part_type") return `${el.definition.familyName} ${el.definition.typeName}`;
  if (el.kind === "load_point") return el.mark?.trim() || el.id;
  if (el.kind === "service_catalog") {
    const e: object = el.entry;
    const type = "type" in e ? e.type : undefined;
    if (type === "pipe_type" || type === "plumbing_settings") return type === "pipe_type" ? `Pipe type ${"name" in e && typeof e.name === "string" ? e.name : el.id}` : "The project's plumbing settings";
  }
  return el.id;
}

function stringsOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

/** What an older server already stores that is closest to a new row, for the refusal's advice; absent: no honest stand-in. */
const OLDER_STAND_IN: Readonly<Record<string, string>> = {
  grease_waste: "sanitary",
  indirect_waste: "sanitary",
  chilled_water_supply: "hydronic supply",
  chilled_water_return: "hydronic return",
  heating_water_supply: "hydronic supply",
  heating_water_return: "hydronic return",
  compressed_air: "other",
  vacuum: "other",
  process_water: "other",
};

/** `"a", "b" or "c"` from the services this registry holds in a view: the choices a refusal offers are the ones a write would accept. Quoted, since a label may hold a comma ("fire protection, wet"), with the exact id in parens whenever the id differs from the lowercased label (e.g. `"storm (site)" (civil.storm)`). */
function choicesIn(ids: readonly string[], registry: ServiceRegistry): string | null {
  const seen = new Set<string>();
  const labels: string[] = [];
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    const lower = serviceLabel(id, registry).toLowerCase();
    labels.push(lower === id ? `"${id}"` : `"${lower}" (${id})`);
  }
  if (labels.length === 0) return null;
  return labels.length === 1 ? (labels[0] ?? null) : `${labels.slice(0, -1).join(", ")} or ${labels[labels.length - 1]}`;
}

/** Why a record may not newly carry `id` in this view, in plain words; null when it may. */
export function serviceWriteRefusal(id: string, view: View, recordWords: string, registry: ServiceRegistry = registryInForce()): string | null {
  const known = view === "system" ? isKnownSystemKind(id, registry) : isKnownLoadService(id, registry);
  const label = serviceLabel(id, registry);
  if (!known) {
    const choices = choicesIn(view === "system" ? systemKindIds(registry) : loadServiceIds(registry), registry);
    const next = choices ? `Choose ${choices}` : "None are on for this model; turn on the add-on that adds them";
    return view === "system"
      ? `${recordWords} can't carry "${label}": it isn't a system this version of the model knows. ${next}`
      : `${recordWords} can't need "${label}": it isn't a load service this version of the model knows. ${next}`;
  }
  const feature = serviceWriteFeature(id, view, registry);
  if (feature !== null && !peerReadsServiceFeature(feature)) {
    const standIn = OLDER_STAND_IN[id];
    return `${label} can't be saved yet: the model server this model is open on is an older version that doesn't store ${label.toLowerCase()} systems. ${standIn ? `Draw it as ${standIn} for now, or try again` : "Try again"} once the server is updated`;
  }
  return null;
}

const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Whether `def` is a shipped starter/showcase type whose connector `endType`, `role`, or `openAsDesigned` may downgrade cleanly for an older peer (matching `linkForPeer`). */
export function downgradeShippedBuiltinEndTypes(typeId: string, def: Extract<BimElement, { kind: "part_type" }>["definition"]): Extract<BimElement, { kind: "part_type" }>["definition"] {
  const dropEndType = !peerReads(CONNECTOR_END_TYPES_FEATURE);
  const dropRole = !peerReads(CONNECTOR_ROLE_FEATURE);
  const dropOpen = !peerReads(PARTS_CONNECTOR_DISPOSITIONS_FEATURE);
  if (!dropEndType && !dropRole && !dropOpen) return def;
  const isShipped = def.source.kind === "builtin" && (def.source.libraryVersion === BUILTIN_LIBRARY_VERSION || typeId.startsWith("builtin:") || typeId.startsWith("showcase:"));
  if (!isShipped) return def;
  const needsDrop = def.connectors.some((c) => (dropEndType && c.endType !== undefined) || (dropRole && c.role !== undefined) || (dropOpen && c.openAsDesigned !== undefined));
  if (!needsDrop) return def;
  return {
    ...def,
    connectors: def.connectors.map((c) => {
      const next: Record<string, unknown> = { ...c };
      if (dropEndType) delete next.endType;
      if (dropRole) delete next.role;
      if (dropOpen) delete next.openAsDesigned;
      return next as PartConnector;
    }),
  };
}

/** Validate member service identity on both new connectors and new joins of stored connectors.
 * A routed member service from another pack must match its own domain too. */
export function memberPortRefusal(
  port: { readonly domain: string; readonly systemKind?: string; readonly shape?: string },
  registry?: ServiceRegistry,
): string | null {
  if (!isMemberPort(port)) return null;
  const services = registry ?? registryInForce();
  if (isBearingPort(port, services)) return null;
  const row = port.systemKind ? services.byId.get(port.systemKind) : undefined;
  if (row?.connector === "member" && row.asSystem) return null;
  return `A member connector can't use "${port.systemKind ?? ""}". Enable the add-on for its bearing service and use a face with shape "none".`;
}

/** A part type's connectors this command added or changed: their domain must be drawable, and new `values` / `endType` / `role` / `openAsDesigned` need the peer to read them. Shipped starter/showcase types downgrade cleanly for older peers, matching `linkForPeer`. */
function checkConnectors(working: Record<string, BimElement>, next: Extract<BimElement, { kind: "part_type" }>, prior: BimElement | undefined): void {
  const before = new Map<string, PartConnector>(prior?.kind === "part_type" ? prior.definition.connectors.map((c) => [c.id, c]) : []);
  // The kernel's own connector domains draw whichever add-ons are on; a row may add a domain of its own.
  const domains: readonly string[] = [...BUILTIN_CONNECTOR_IDS, ...connectorDomainIds(registryInForce())];
  const name = recordName(next);
  const downgraded = prior === undefined ? downgradeShippedBuiltinEndTypes(next.id, next.definition) : next.definition;
  for (const c of downgraded.connectors) {
    const was = before.get(c.id);
    const bearing = isBearingPort(c, registryInForce());
    const changed = !was || was.domain !== c.domain || (isMemberPort(c) && !sameJson(was, c));
    const memberProblem = changed && memberPortRefusal(c);
    if (memberProblem) refuse("invalid_value", `${name} (${c.label}). ${memberProblem}`, [next.id]);
    if (changed && bearing) {
      const feature = serviceWriteFeature(c.systemKind, "system", registryInForce());
      if (feature && !peerReadsServiceFeature(feature)) refuse("invalid_value", `${name}'s ${c.label} needs a newer model server`, [next.id]);
    }
    if (changed && !bearing && !domains.includes(c.domain)) {
      refuse("invalid_value", `${name}'s ${c.label} connects to "${c.domain}", which this version of the model can't draw. Use a duct, pipe or electrical connection`, [next.id]);
    }
    if (c.values !== undefined && !sameJson(c.values, was?.values) && !peerReadsServiceFeature(PARTS_CONNECTOR_VALUES_FEATURE)) {
      refuse("invalid_value", `${name}'s ${c.label} values can't be saved yet: the model server this model is open on is an older version that doesn't store connector values. Try again once the server is updated`, [next.id]);
    }
    const endTypeRefused = endTypeWriteRefusal(name, c.label, c.endType, was?.endType);
    if (endTypeRefused) refuse("invalid_value", endTypeRefused, [next.id]);
    if (c.role !== undefined && c.role !== was?.role && !peerReads(CONNECTOR_ROLE_FEATURE)) {
      refuse("invalid_value", `${name}'s ${c.label} role can't be saved yet: the model server this model is open on is an older version that doesn't store connector roles. Try again once the server is updated`, [next.id]);
    }
    if (c.openAsDesigned !== undefined && c.openAsDesigned !== was?.openAsDesigned && !peerReads(PARTS_CONNECTOR_DISPOSITIONS_FEATURE)) {
      refuse("invalid_value", `${name}'s ${c.label} open-as-designed setting can't be saved yet: the model server this model is open on is an older version that doesn't store connector dispositions. Try again once the server is updated`, [next.id]);
    }
  }
  if (downgraded !== next.definition) working[next.id] = { ...next, definition: downgraded };
}

interface PartFeatureGate {
  readonly feature: string;
  readonly needed: (def: PartTypeElement["definition"]) => boolean;
  readonly unchanged: (next: PartTypeElement["definition"], prior: PartTypeElement["definition"]) => boolean;
  readonly cant: string;
}

const PART_FEATURE_GATES: readonly PartFeatureGate[] = [
  {
    feature: PARTS_EXTENDED_CONNECTORS_FEATURE,
    needed: (d) => d.connectors.length > LEGACY_PART_CONNECTOR_LIMIT,
    unchanged: (n, p) => sameJson(n.connectors, p.connectors),
    cant: `stores at most ${LEGACY_PART_CONNECTOR_LIMIT} connectors per part`,
  },
  {
    feature: GEOMETRY_SOLID_PROGRAM_2_FEATURE,
    needed: (d) => (d.model !== undefined && isSolidProgramModel(d.model)) || d.source.kind === "script",
    unchanged: (n, p) => sameJson(p.model, n.model) && sameJson(p.source, n.source),
    cant: "doesn't store parts made with sweeps, lofts and patterns or by scripts",
  },
  {
    feature: PARTS_FORMULA_INVERSE_TRIG_FEATURE,
    needed: (d) => storedFormulas(d).some(usesInverseTrig),
    unchanged: (_n, p) => storedFormulas(p).some(usesInverseTrig),
    cant: "can't work out formulas with asin, acos, atan or atan2",
  },
  {
    feature: GEOMETRY_PART_MECHANISM_1_FEATURE,
    needed: (d) => d.model !== undefined && isPartModel3(d.model),
    unchanged: (n, p) => sameJson(p.model, n.model),
    cant: "doesn't store parts that move (bodies and joints)",
  },
  {
    feature: PARTS_POSITION_VALUES_FEATURE,
    needed: (d) => Boolean(d.positions?.some((p) => p.values !== undefined || p.sweep !== undefined)),
    unchanged: (n, p) => sameJson(p.positions, n.positions),
    cant: "doesn't store positions that set values or sweep a range",
  },
];

/** Part type capabilities written only when every connected peer advertises the corresponding protocol feature. */
function checkPartTypeFeatures(next: PartTypeElement, prior: BimElement | undefined): void {
  const def = next.definition;
  // Also guard removal: an old part editor's whole replacement must not
  // strip a newer datum simply because it could not read that field.
  const priorFrames = prior?.kind === "part_type" ? prior.definition.datumFrames ?? [] : [];
  if (!sameJson(def.datumFrames ?? [], priorFrames) && !peerReadsServiceFeature(PARTS_DATUM_FRAMES_FEATURE)) {
    refuse("invalid_value", `${recordName(next)}'s named datum frames can't be changed from this older model version. Update the server and connected peers before editing datum frames`, [next.id]);
  }
  for (const gate of PART_FEATURE_GATES) {
    if (!gate.needed(def)) continue;
    if (prior?.kind === "part_type" && gate.unchanged(def, prior.definition)) continue;
    if (peerReadsServiceFeature(gate.feature)) continue;
    refuse("invalid_value", `${recordName(next)} can't be saved yet: the model server this model is open on is an older version that ${gate.cant}. Try again once the server is updated`, [next.id]);
  }
}

/** A link written with `adapter` / `design` to a peer that doesn't read them goes out in the old shape, or is refused when the old shape can't say it. */
function linkForPeer(working: Record<string, BimElement>, next: ServiceLink, prior: BimElement | undefined): void {
  if (next.adapter === undefined && next.design === undefined) return;
  if (prior?.kind === "service_link" && prior.adapter === next.adapter && sameJson(prior.design, next.design)) return;
  if (peerReadsServiceFeature(LINKS_DESIGN_FEATURE)) return;
  const legacy = legacyLinkShape(next);
  if (typeof legacy === "string") refuse("invalid_value", legacy, [next.id]);
  working[next.id] = legacy;
}

function checkTouched(base: Readonly<Record<string, BimElement>>, working: Record<string, BimElement>, touchedIds: readonly ElementId[]): void {
  const undo = decidingUndo();
  // Check the edited draft: paired removal and explicit detach are allowed.
  // A newer child may reference a part an earlier undo would remove.
  const removedParts = new Set(touchedIds.filter(id => base[id]?.kind === "part" && working[id]?.kind !== "part"));
  let owners: ReturnType<typeof sliderOwners> | undefined;
  for (const ref of removedParts) {
    owners ??= sliderOwners(working);
    const child = owners.get(ref)?.[0];
    if (child) {
      refuse(undo ? "undo_refused" : "has_dependents", `Detach "${child.id}"'s saved slider before deleting its parent "${ref}".`, [ref, child.id]);
    }
  }
  if (undo) {
    // An inverse can reclaim a frame now in use or turn a later edge into
    // a cycle. Check changed edges against the complete restored draft,
    // leaving unrelated edits to historic unresolved records undoable.
    for (const id of touchedIds) {
      const restored = working[id];
      if (restored?.kind !== "part" || !restored.straightSlider) continue;
      const ref = storedSliderParentRef(restored);
      if (typeof ref?.partId !== "string") continue;
      const prior = base[id];
      const old = prior?.kind === "part" ? storedSliderParentRef(prior) : null;
      if (old && old.partId === ref.partId && old.frame === ref.frame) continue;
      const guide = ref.partId as ElementId;
      if (working[guide]?.kind !== "part") {
        refuse("undo_refused", `Can't restore "${id}"'s saved slider because its guide "${guide}" is missing. Restore the guide first.`, [guide, id]);
      }
      owners ??= sliderOwners(working);
      const issue = savedSliderProblem({ elements: working }, id, restored.straightSlider, owners);
      if (issue) {
        const conflict = "partId" in issue ? issue.partId as ElementId : guide;
        refuse("undo_refused", `Can't restore "${id}"'s saved slider: ${issue.reason}. Undo the conflicting attachment first.`, [...new Set([guide, id, conflict])]);
      }
    }
    return;
  }
  const before = new Map<string, View>();
  const after = new Map<string, View>();
  for (const id of touchedIds) {
    const next = working[id];
    if (!next) continue;
    if (next.kind === "part_type") {
      checkConnectors(working, next, base[id]);
      checkPartTypeFeatures(next, base[id]);
    }
    if (next.kind === "part") {
      const prior = base[id];
      if (!sameJson(next.straightSlider,prior?.kind === "part" ? prior.straightSlider : undefined) && !peerReads(PARTS_SAVED_SLIDER_FEATURE)) {
        refuse("invalid_value",`${recordName(next)}'s named slider can't be changed by this older model version.`,[next.id]);
      }
    }
    if (next.kind === "part" && next.connectorDispositions !== undefined) {
      const prior = base[id];
      const priorDisps = prior?.kind === "part" ? prior.connectorDispositions : undefined;
      if (!sameJson(next.connectorDispositions, priorDisps) && !peerReads(PARTS_CONNECTOR_DISPOSITIONS_FEATURE)) {
        refuse("invalid_value", `${recordName(next)}'s connector dispositions can't be saved yet: the model server this model is open on is an older version that doesn't store connector dispositions. Try again once the server is updated`, [next.id]);
      }
    }
    if (next.kind === "service_link") linkForPeer(working, next, base[id]);
    after.clear();
    servicesOf(next, after);
    if (after.size === 0) continue;
    before.clear();
    servicesOf(base[id], before);
    for (const [service, view] of after) {
      if (before.get(service) === view) continue;
      const why = serviceWriteRefusal(service, view, recordName(next));
      if (why) refuse("invalid_value", why, [next.id]);
    }
  }
}

registerEditHook("services", (base, working, touchedIds) => {
  checkTouched(base.elements, working, touchedIds);
});

/**
 * Why a part type's connector may not newly carry `endType` here, in plain
 * words; null when it may (unchanged, removed, or every peer reads end types).
 */
export function endTypeWriteRefusal(recordName: string, connectorLabel: string, endType: string | undefined, was: string | undefined): string | null {
  if (endType === undefined || endType === was || peerReads(CONNECTOR_END_TYPES_FEATURE)) return null;
  return `${recordName}'s ${connectorLabel} end type can't be saved yet: the model server this model is open on is an older version that doesn't store connector end types. Try again once the server is updated`;
}

/**
 * Validate a part type's connectors against the service registry — the same
 * domain and `systemKind` membership rules the edit write-gate enforces when
 * the part type is saved or placed in a model. Reports exact valid IDs so
 * part scripts and library checks fail before an unplaceable type is saved.
 */
export function partConnectorServiceProblems(
  def: {
    readonly familyName: string;
    readonly typeName: string;
    readonly connectors: readonly { readonly id: string; readonly label: string; readonly domain: string; readonly systemKind: string; readonly shape?: string }[];
    readonly source?: { readonly kind?: string };
  },
  registry: ServiceRegistry = registryInForce(),
): readonly { readonly field: string; readonly message: string }[] {
  const issues: { readonly field: string; readonly message: string }[] = [];
  const name = `${def.familyName} ${def.typeName}`.trim() || "Part";
  const domains: readonly string[] = [...BUILTIN_CONNECTOR_IDS, ...connectorDomainIds(registry)];
  const packsLoaded = registry.rows.length > BUILTIN_SERVICES.length;
  const allValidIds: readonly string[] = packsLoaded ? systemKindIds(registry) : BUILTIN_SYSTEM_KIND_IDS;
  const isBuiltin = def.source?.kind === "builtin";
  for (const c of def.connectors) {
    const field = `connectors.${c.id}`;
    const memberProblem = memberPortRefusal(c, registry);
    if (memberProblem) {
      issues.push({ field, message: memberProblem });
      continue;
    }
    if (isBearingPort(c, registry)) continue;
    if (!domains.includes(c.domain)) {
      issues.push({
        field,
        message: `${name}'s ${c.label} connects to "${c.domain}", which isn't a known connector domain. Valid domains: ${domains.join(", ")}.`,
      });
      continue;
    }
    if (isBuiltin && packsLoaded && !registry.rows.some((r) => r.asSystem && r.connector === c.domain)) continue;
    const known = packsLoaded
      ? isKnownSystemKind(c.systemKind, registry)
      : (BUILTIN_SYSTEM_KIND_IDS as readonly string[]).includes(c.systemKind);
    if (!known) {
      const domainIds = packsLoaded
        ? allValidIds.filter((id) => {
            const row = registry.byId.get(id);
            return row?.connector === c.domain || id === "other";
          })
        : allValidIds;
      const validIds = domainIds.length > 0 ? domainIds : allValidIds;
      issues.push({
        field,
        message: `${name}'s ${c.label} can't carry systemKind "${c.systemKind}": it isn't a registered system kind. Valid systemKind ids for ${c.domain}: ${validIds.join(", ")}.`,
      });
    }
  }
  return issues;
}
