import { z } from "zod";
import { DEMAND_FACT_NAME, DEMAND_PROFILE_LIMITS, DemandProfileError, NEC_EDITIONS, NEC_LIGHTING_OCCUPANCIES, PERMITZIP_DESIGN_CRITERIA, necCite, necDwellingOptionalProfile, necEdition, noTablesForCode, notTheRecordedCode, resolveNecEdition, type LightingOccupancy, type StoredDemandProfile, type NecEdition } from "@permitzip/bim-calc";
import { CONDUIT_TYPES, QUANTITIES, QUANTITY_KEYS, bagSummary, connectionTypeSummary, connectionTypes, elementsOfKind, linkAdapterId, serviceLinkName, type ElementId, type ModelState } from "@permitzip/bim-kernel";
import type { PackReadScope } from "@permitzip/bim-kernel/packs";
import { circuitTemplateOf, circuitTemplates } from "./catalog/circuit-templates";
import { demandProfileEntries, demandProfileEntryOf, type DemandProfileEntry } from "./catalog/demand-profiles";
import { electricalNodeDisplayReport, electricalNodeSizingReport, electricalRulesById, hasRegisteredElectricalRules } from "./fields/rules-registry";
import { feederTypeText, feederTypes } from "./catalog/feeder-types";
import { loadClasses } from "./catalog/load-classes";
import { NEC_DEMAND_METHODS, demandChoiceProblem, electricalRulesForProfile, necElectricalRules, necRulesFor, profileElectricalRules, type NecDemandMethod } from "./calc/aggregation-rules";
import { proposeFeederType } from "./calc/feeder-type";
import { electricalCheck, nodesBelow } from "./connections/check";
import { ElectricalLoadEngine, hasIncompleteLoad, type ElectricalNodeReport, vaPerAmp } from "./connections/engine";
import { distributionEquipment } from "./connections/panel";
import { connectedLoadFacts } from "./planned-row-facts";
import { planRebalance } from "./connections/rebalance";
import { modelCodeOutsideNec, readModelElectricalCodeRecord } from "./connections/recorded-code";
import { CONNECTED_LOAD_ONLY, connectedLoadsOnly } from "./connections/rules";
import { outageFrom } from "./connections/outage";
import { standbyReport, standbySources } from "./connections/standby";
import { distributionOf } from "./connections/systems";
import { planCircuitTemplate } from "./connections/templates";
import { reviewSelectedLuminaireSources } from "./photometrics/parameters";
import { exportRadianceScene } from "./photometrics/radiance-export";
import { ELECTRICAL_TOOL_ARGS, type ElectricalPackRead } from "./agent-tools";
import { CONDUIT_MAX_BENDS_DEG, CONDUIT_PRODUCTS, CONDUIT_TRADE_SIZES, conduitInternalAreas, conduitOutsideDiameterMm, racewayBendCodeCitation, racewayMinBendRadiusMm } from "./conduit/products";

/**
 * The Electrical add-on's whole-panel answers as pack reads, so a script
 * reaches them with `ctx.read(id, input)` on its working copy, the same
 * numbers the Electrical tab and the electrical tools show: a panel's loads
 * and phase totals, the design check, the catalogue, a phase rebalance plan,
 * a room template's circuits, a feeder size. Reads never edit: a plan's
 * `command` is the edit, sent with `ctx.edit` when the script decides to.
 */

type Elements = ModelState["elements"];

/** A panel, switchboard or transformer by id or name (any case); null when there is none. */
export function findPanelId(elements: Elements, key: string): string | null {
  const k = key.trim().toLowerCase();
  return distributionEquipment(elements).find((d) => d.id === key || d.name.toLowerCase() === k)?.id ?? null;
}

/** A room by id or number (any case); null when there is none. */
export function findRoomId(elements: Elements, key: string): string | null {
  const direct = elements[key];
  if (direct?.kind === "room") return direct.id;
  const k = key.trim().toLowerCase();
  for (const el of Object.values(elements)) if (el.kind === "room" && el.number.trim().toLowerCase() === k) return el.id;
  return null;
}

const noPanel = (elements: Elements, key: string) => ({ refused: `No panel "${key}". Distribution equipment here: ${distributionEquipment(elements).map((d) => d.name).join(", ") || "none yet"}.` });

const edition = z.enum(NEC_EDITIONS).optional().describe("NEC edition for demand factors; absent: model code_of_record.electrical, else jurisdiction adoption, else connected load only. Without a verified NEC basis, the default is connected loads. A reasoned panel profile is shown as an advisory comparison.");

const occupancy = z.enum(NEC_LIGHTING_OCCUPANCIES as [LightingOccupancy, ...LightingOccupancy[]]).optional().describe("Occupancy for the general lighting demand table; absent: all other occupancies (100%).");
const method = z.enum(NEC_DEMAND_METHODS).optional().describe("standard (default): Article 220 Part III by load class. dwelling_optional: the optional method for one dwelling unit (unverified until licensed review; every result says so).");

const profile = z.union([z.string().min(1).max(80), z.record(z.string(), z.unknown())]).optional().describe("A demand profile to calculate under instead of a registered method: the name of one saved in the model (a demand_profile catalog record), or the profile itself: a whole profile (schema 2: loadUnit VA, lines, citations), or one derived from a registered profile ({ id, label, version, base: \"nec-2023\", overrides: [{ line, rule, reason }] }). Checked before use; refused in words when it can't be evaluated. See bim_script_reference({ topic: \"demand profiles\" }).");
const facts = z.record(z.string().regex(DEMAND_FACT_NAME).max(DEMAND_PROFILE_LIMITS.key), z.number().nonnegative()).optional().describe("Facts about the node that the profile declares, each in the profile's unit for it: { floor_area: 250, small_appliance_circuits: 3 }. Only with a profile, or with method dwelling_optional.");

/** Which rule set of the resolved edition a read runs under: a registered one by occupancy and method, or a profile given with the read. */
export interface ElectricalDemandChoice {
  readonly occupancy?: LightingOccupancy;
  readonly method?: NecDemandMethod;
  /** A saved profile's name, or the profile itself. */
  readonly profile?: string | Readonly<Record<string, unknown>>;
  readonly facts?: Readonly<Record<string, number>>;
}

/** The rules a choice means under one edition. Throws `DemandProfileError` in plain words. */
function rulesForChoice(model: Pick<ModelState, "elements">, nec: NecEdition, choice: ElectricalDemandChoice): ReturnType<typeof necElectricalRules> {
  const given = choice.facts && Object.keys(choice.facts).length > 0 ? { facts: choice.facts } : {};
  if (choice.profile) {
    if (choice.method || choice.occupancy) throw new DemandProfileError("Give a profile, or a method and occupancy, not both: the profile already says how each class is counted.");
    const saved = demandProfileEntries(model).map((r) => r.entry).filter((entry) => !hasRegisteredElectricalRules(entry.name));
    if (typeof choice.profile !== "string") {
      // A registered id prints its own label: an inline profile under it (in any spelling) would print that label with another number.
      const id = (choice.profile as { id?: unknown }).id;
      if (typeof id === "string" && hasRegisteredElectricalRules(id)) throw new DemandProfileError(`"${id}" is a registered rule set. Give the profile an id of its own (firm.my-method), or pass the registered method without a profile.`);
      return electricalRulesForProfile(nec, choice.profile as unknown as StoredDemandProfile, { ...given, project: saved.map((e) => e.profile) });
    }
    const entry = savedProfile(model, choice.profile);
    // Facts given with the read win over the panel's own, which win over the ones saved with the profile.
    return electricalRulesForProfile(nec, entry.profile, { ...given, ...(entry.facts ? { savedFacts: entry.facts } : {}), project: saved.filter((e) => e !== entry).map((e) => e.profile) });
  }
  if (!given.facts) return necRulesFor(nec, choice);
  if (choice.method !== "dwelling_optional") throw new DemandProfileError("The standard method reads no facts. Use method \"dwelling_optional\", or give a profile that declares the facts it reads.");
  return profileElectricalRules(nec, necDwellingOptionalProfile(nec), given);
}

const reservedName = (name: string) => `"${name}" is a registered rule set. Give the saved profile a different name.`;

/** A demand profile saved in the model, by name; refused in words, with the names there are. */
function savedProfile(model: Pick<ModelState, "elements">, name: string): DemandProfileEntry {
  const entry = demandProfileEntryOf(model.elements, name);
  if (entry && (hasRegisteredElectricalRules(name) || hasRegisteredElectricalRules(entry.name))) throw new DemandProfileError(reservedName(entry.name));
  if (entry) return entry;
  if (hasRegisteredElectricalRules(name)) throw new DemandProfileError(`"${name}" is a registered rule set, not a profile saved in this model. Ask for it with \`occupancy\` or \`method\` (and \`nec_edition\`) instead of \`profile\`, or name it as a schedule's rules.`);
  throw new DemandProfileError(`No demand profile "${name}" is saved in this model. Saved here: ${demandProfileEntries(model).map((r) => r.entry.name).join(", ") || "none yet"}. Save one with a demand_profile catalog record, or give the profile itself.`);
}

export type ElectricalCodeSource = "explicit" | "code_of_record" | "jurisdiction" | "connected_only";

export { readModelElectricalCodeRecord, type ModelElectricalCodeRecord } from "./connections/recorded-code";

export type ResolvedElectricalRules =
  | {
      readonly rules: ReturnType<typeof necElectricalRules> | typeof CONNECTED_LOAD_ONLY;
      readonly edition: NecEdition | null;
      readonly source: ElectricalCodeSource;
      readonly note: string | null;
    }
  | { readonly refused: string };

/**
 * Resolves electrical demand rules in unified code-of-record order:
 * 1. Explicit `nec_edition` argument (noting any override against the model's recorded code)
 * 2. Model's active `code_of_record.electrical` determination
 * 3. Model's active `jurisdiction` adopted NEC edition
 * 4. Fallback to `CONNECTED_LOAD_ONLY` (with its placeholder note)
 *
 * A recorded code without a verified NEC basis stops at step 2. Default to
 * connected loads, naming that code. Step 1 and reasoned panel profiles
 * still run, with the chosen and recorded bases shown together.
 */
export function resolveModelElectricalRules(
  model: Pick<ModelState, "elements">,
  nec: (typeof NEC_EDITIONS)[number] | undefined,
  choice: ElectricalDemandChoice = {},
): ResolvedElectricalRules {
  const problem = demandChoiceProblem(choice);
  if (problem) return { refused: problem };
  try {
    return resolveRules(model, nec, choice);
  } catch (error) {
    if (error instanceof DemandProfileError) return { refused: error.message };
    throw error;
  }
}

function resolveRules(model: Pick<ModelState, "elements">, nec: (typeof NEC_EDITIONS)[number] | undefined, choice: ElectricalDemandChoice): ResolvedElectricalRules {
  const record = readModelElectricalCodeRecord(model);
  const outsideNec = modelCodeOutsideNec(model);
  let recorded: { readonly edition: NecEdition; readonly source: "code_of_record" | "jurisdiction" } | null = null;
  if (record.adoption && !outsideNec) {
    const fromAdoption = resolveNecEdition({ projectAdoption: record.adoption });
    if (fromAdoption.ok) recorded = { edition: fromAdoption.edition, source: "code_of_record" };
  }
  if (!recorded && record.jurisdiction && !outsideNec) {
    const fromJurisdiction = resolveNecEdition({ jurisdiction: record.jurisdiction });
    if (fromJurisdiction.ok) recorded = { edition: fromJurisdiction.edition, source: "jurisdiction" };
  }

  if (typeof choice.profile === "string") {
    // A saved profile records the edition its conductor and device tables
    // come from. The schedule and a node that names it use that edition, so
    // the read does too, and says so when it differs from the one asked for.
    const entry = savedProfile(model, choice.profile);
    const own = resolveNecEdition({ necEdition: entry.edition });
    if (!own.ok) return { refused: own.reason };
    const asked = nec ? { edition: nec, from: "given with the read" } : recorded ? { edition: recorded.edition.edition, from: recorded.source === "code_of_record" ? "the model's code_of_record.electrical" : "the model's jurisdiction adoption" } : null;
    const note = outsideNec
      ? `NEC ${own.edition.edition} is the edition saved with the profile ${entry.name}${nec && nec !== own.edition.edition ? `, so it is used instead of NEC ${nec} (given with the read)` : ""}. ${notTheRecordedCode(outsideNec)}`
      : !asked
      ? `NEC ${own.edition.edition} is the edition saved with the profile ${entry.name}; the model records no electrical code.`
      : asked.edition !== own.edition.edition
        ? `NEC ${own.edition.edition} is the edition saved with the profile ${entry.name}, so it is used instead of NEC ${asked.edition} (${asked.from}).`
        : null;
    return { rules: rulesForChoice(model, own.edition, choice), edition: own.edition, source: nec ? "explicit" : (recorded?.source ?? "explicit"), note };
  }

  if (nec) {
    const resolved = resolveNecEdition({ necEdition: nec });
    if (!resolved.ok) return { refused: resolved.reason };
    const note = outsideNec
      ? `NEC ${resolved.edition.edition} was asked for. ${notTheRecordedCode(outsideNec)}`
      : recorded && recorded.edition.edition !== resolved.edition.edition
        ? recorded.source === "code_of_record"
          ? `Explicit nec_edition ${resolved.edition.edition} differs from model code_of_record.electrical (NEC ${recorded.edition.edition}).`
          : `Explicit nec_edition ${resolved.edition.edition} differs from model jurisdiction adoption (NEC ${recorded.edition.edition}).`
        : null;
    return { rules: rulesForChoice(model, resolved.edition, choice), edition: resolved.edition, source: "explicit", note };
  }

  if (outsideNec) {
    if (choice.profile || choice.facts || choice.method || choice.occupancy) return { refused: `${noTablesForCode(outsideNec)} A demand profile needs an NEC edition for conductors and device ratings: verify the adopted base code or pass nec_edition for an explicit NEC comparison.` };
    return { rules: connectedLoadsOnly(outsideNec), edition: null, source: "connected_only", note: null };
  }

  if (record.adoption) {
    const fromAdoption = resolveNecEdition({ projectAdoption: record.adoption });
    if (fromAdoption.ok) {
      return { rules: rulesForChoice(model, fromAdoption.edition, choice), edition: fromAdoption.edition, source: "code_of_record", note: null };
    }
    // If code_of_record.electrical names an unsupported NEC edition (e.g. NEC 2017), surface the exact refusal.
    if (fromAdoption.reason.includes("This project's electrical code is")) {
      return { refused: fromAdoption.reason };
    }
  }

  if (record.jurisdiction) {
    const fromJurisdiction = resolveNecEdition({ jurisdiction: record.jurisdiction });
    if (fromJurisdiction.ok) {
      return { rules: rulesForChoice(model, fromJurisdiction.edition, choice), edition: fromJurisdiction.edition, source: "jurisdiction", note: null };
    }
  }

  if (choice.profile || choice.facts || choice.method || choice.occupancy) return { refused: "A demand profile needs an NEC edition for conductors and device ratings, and this model records none. Pass nec_edition, or record the project's electrical code." };
  return { rules: CONNECTED_LOAD_ONLY, edition: null, source: "connected_only", note: null };
}

const LOADS_INPUT = z.object({ panel: z.string().min(1).max(200), nec_edition: edition, occupancy, method, profile, facts });
const CHECK_INPUT = z.object({ panel: z.string().min(1).max(200).optional().describe("Check only this panel (mark, panel name or id) and everything it feeds; absent: the whole model."), nec_edition: edition, occupancy, method, profile, facts });
const CATALOG_INPUT = z.object({ kind: z.enum(["all", "connection_types", "feeder_types", "templates", "demand_profiles", "load_classes"]).optional() });
const REBALANCE_INPUT = z.object({ panel: z.string().min(1).max(200), keep_circuits: z.array(z.string().min(1)).max(200).optional(), max_moves: z.number().int().min(1).max(84).optional() });
const TEMPLATE_INPUT = z.object({
  template: z.string().min(1).max(200),
  units: z.array(z.object({ panel: z.string().min(1).max(200), rooms: z.array(z.string().min(1)).min(1).max(100), label: z.string().max(120).optional() })).min(1).max(200),
});
const FEEDER_INPUT = z.object({
  panel: z.string().min(1).max(200),
  nec_edition: edition,
  occupancy,
  method,
  profile,
  facts,
  length_ft: ELECTRICAL_TOOL_ARGS.bim_electrical_catalog.length_ft,
  material: ELECTRICAL_TOOL_ARGS.bim_electrical_catalog.material,
  conduit: ELECTRICAL_TOOL_ARGS.bim_electrical_catalog.conduit,
});

const issuesIn = (error: z.ZodError) => ({ refused: `Those inputs don't fit: ${error.issues.map((i) => `${i.path.join(".") || "input"} ${i.message}`).join("; ")}` });

/** The connection types, feeder types and room templates the model holds. */
export function electricalCatalog(model: ModelState, kind: "all" | "connection_types" | "feeder_types" | "templates" | "demand_profiles" | "load_classes" = "all") {
  return {
    ...(kind === "all" || kind === "connection_types" ? { connection_types: connectionTypes(model).map((r) => ({ ...r.entry, summary: connectionTypeSummary(r.entry), ...(r.entry.quantities ? { loads: bagSummary(r.entry.quantities) } : {}) })), quantity_units: Object.fromEntries(QUANTITY_KEYS.map((k) => [k, QUANTITIES[k].unit])) } : {}),
    ...(kind === "all" || kind === "feeder_types" ? { feeder_types: feederTypes(model).map((r) => ({ ...r.entry, schedule: feederTypeText(r.entry) })) } : {}),
    ...(kind === "all" || kind === "templates" ? { room_templates: circuitTemplates(model).map((r) => r.entry) } : {}),
    ...(kind === "all" || kind === "demand_profiles" ? { demand_profiles: demandProfileEntries(model).map((r) => ({ ...r.entry, rules: hasRegisteredElectricalRules(r.entry.name) ? reservedName(r.entry.name) : electricalRulesById(r.entry.name, model).label })) } : {}),
    // The classes a connection type, a load and a demand profile line can name: the built-in eight and any an add-on registers.
    ...(kind === "all" || kind === "load_classes" ? { load_classes: loadClasses().map((c) => ({ id: c.id, label: c.label })) } : {}),
  };
}

export interface FeederProposalOptions {
  /** The rule set the demand is computed under; absent: the edition's standard method. */
  readonly rules?: ReturnType<typeof necElectricalRules>;
  readonly lengthFt?: number;
  readonly material?: z.infer<typeof FEEDER_INPUT>["material"];
  readonly conduit?: z.infer<typeof FEEDER_INPUT>["conduit"];
}

/** The feeder type a panel's demand load needs (its record ready to save), or why not. */
export function feederProposal(model: ModelState, nec: NecEdition, panelId: string, options: FeederProposalOptions = {}) {
  const engine = new ElectricalLoadEngine(options.rules ?? necElectricalRules(nec));
  const { report, refused } = electricalNodeSizingReport(model, panelId, engine, !options.rules);
  if (refused) return { refused, ...(report?.demand.sizingHold ? { sizingHold: report.demand.sizingHold } : {}) };
  return feederFromReport(model, nec, panelId, report, options);
}

function feederFromReport(model: ModelState, nec: NecEdition, panelId: string, report: ElectricalNodeReport | null, options: FeederProposalOptions) {
  const part = model.elements[panelId];
  const info = part?.kind === "part" ? distributionOf(model.elements, part) : null;
  if (!info) return { refused: `${panelId} is not a panel, switchboard or transformer.` };
  if (!report) return { refused: `${info.name} has no load report.` };
  const installed = installedFeeder(report);
  // A zero load is not evidence for the smallest feeder: an empty board, or loads not counted here, would size to 15 A.
  if (!(report.demand.demandVa > 0)) {
    return { for: info.name, ...(installed ? { installed } : {}), refused: `${info.name} has no load to size a feeder from (0 VA counted). Circuit its loads, or check that what it feeds passes its loads up, before sizing${installed?.breakerA != null ? `; keep its installed ${installed.breakerA} A feeder until then` : ""}.` };
  }
  const per = vaPerAmp(info.supply);
  const continuousA = report.demand.continuousVa / per;
  const noncontinuousA = Math.max(0, report.demand.demandVa - report.demand.continuousVa) / per;
  const sized = proposeFeederType(nec, PERMITZIP_DESIGN_CRITERIA, { system: info.supply, continuousA, noncontinuousA, ...(options.lengthFt ? { lengthFt: options.lengthFt } : {}), ...(options.material ? { material: options.material } : {}), ...(options.conduit ? { conduit: options.conduit } : {}) });
  if (!sized.entry) return { for: info.name, refused: sized.refusal };
  // Report the actual circuit result, without repeating its continuous
  // factor here or treating a rounded device rating as the load.
  const { demandVa, continuousVa, sizingVa, notes } = report.demand;
  const loadBasis = { demandVa, continuousVa, sizingVa, feederSizingVa: sized.run.detail.requiredA * per, notes, ...(report.demand.areaBasis ? { areaBasis: report.demand.areaBasis } : {}) };
  const issues = sized.run.issues.map((i) => i.message);
  const smaller = installed?.breakerA != null && sized.entry.ratingA < installed.breakerA;
  if (smaller) issues.unshift(`The proposed ${sized.entry.ratingA} A feeder is smaller than the ${installed.breakerA} A breaker installed on ${installed.link}${installed.conductors ? ` (${installed.conductors})` : ""}. Keep the installed feeder unless the load is verified complete and the smaller size is intended.`);
  return {
    for: info.name,
    loadBasis,
    entry: sized.entry,
    schedule: feederTypeText(sized.entry),
    ...(installed ? { installed, comparison: { installedBreakerA: installed.breakerA, proposedBreakerA: sized.entry.ratingA, smallerThanInstalled: smaller } } : {}),
    steps: sized.run.steps.map((st) => `${st.label}: ${st.detail}`),
    issues,
  };
}

/** The feeder that supplies a board now, as modeled: its link, breaker, conductors and feeder type; null when nothing feeds it. */
function installedFeeder(report: ElectricalNodeReport) {
  const s = report.supplyFrom;
  if (!s) return null;
  const c = s.conductors;
  const conductors = c ? `${c.sets > 1 ? `${c.sets} sets of ` : ""}#${c.phaseSize} ${c.material.toUpperCase()}` : null;
  return { link: s.name, linkId: s.linkId, from: s.sourceName, breakerA: s.ratingA, conductors, feederType: s.feederType };
}

const demandChoice = (data: { readonly occupancy?: LightingOccupancy | undefined; readonly method?: NecDemandMethod | undefined; readonly profile?: string | Record<string, unknown> | undefined; readonly facts?: Record<string, number> | undefined }): ElectricalDemandChoice => ({
  ...(data.occupancy ? { occupancy: data.occupancy } : {}),
  ...(data.method ? { method: data.method } : {}),
  ...(data.profile ? { profile: data.profile } : {}),
  ...(data.facts ? { facts: data.facts } : {}),
});

/** A profile can refuse a node (a class it has no rule for, a fact it needs): say so instead of failing the read. */
function refusable<T>(run: () => T): T | { readonly refused: string } {
  try {
    return run();
  } catch (error) {
    if (error instanceof DemandProfileError) return { refused: error.message };
    throw error;
  }
}

const INVENTORY_INPUT = LOADS_INPUT.pick({ panel: true }).strict();

/** Diagnostic inventory only. A sizing refusal must still stop a script using electrical.loads. */
function inventoryRead(model: ModelState, input: unknown) {
  const parsed = INVENTORY_INPUT.safeParse(input);
  if (!parsed.success) return issuesIn(parsed.error);
  const panelId = findPanelId(model.elements, parsed.data.panel);
  if (!panelId) return noPanel(model.elements, parsed.data.panel);
  const report = new ElectricalLoadEngine(CONNECTED_LOAD_ONLY).report(model, panelId);
  if (!report) return { refused: `${parsed.data.panel} has no load report.` };
  const links = report.links.map((load) => {
    const link = model.elements[load.linkId];
    const evidence = link?.kind === "service_link" ? connectedLoadFacts(model, link, load) : { connected_load_complete: false };
    return { linkId: load.linkId, ...evidence };
  });
  const complete = !hasIncompleteLoad(report) && links.every((row) => row.connected_load_complete);
  return { nodeId: report.nodeId, recordedVa: report.connectedVa, complete, links };
}

function loadsRead(model: ModelState, input: unknown) {
  const parsed = LOADS_INPUT.safeParse(input);
  if (!parsed.success) return issuesIn(parsed.error);
  const panelId = findPanelId(model.elements, parsed.data.panel);
  if (!panelId) return noPanel(model.elements, parsed.data.panel);
  const r = resolveModelElectricalRules(model, parsed.data.nec_edition, demandChoice(parsed.data));
  if ("refused" in r) return r;
  const { report, refused, override: own } = electricalNodeDisplayReport(model, panelId, new ElectricalLoadEngine(r.rules), followNodes(parsed.data));
  if (refused) return { refused };
  if (!report) return { refused: `${parsed.data.panel} has no load report.` };
  // Retain the recorded breakdown for diagnosis, but never present it as a usable total.
  // Shared upstream capacity can be unknown even when this panel's own demand is complete.
  const partial = hasIncompleteLoad(report)
    ? `Recorded loads only. ${report.name} has incomplete loads. Check its circuits and downstream feeders before sizing.`
    : null;
  const outsideNec = own?.used ? modelCodeOutsideNec(model) : null;
  const codeNote = outsideNec
    ? `Advisory comparison for ${report.name} under ${report.rules.label}. ${notTheRecordedCode(outsideNec)}`
    : r.note;
  const notes = [...(partial ? [partial] : []), ...(own ? [own.says] : []), ...(codeNote ? [codeNote] : [])];
  if (notes.length === 0) return report;
  return {
    ...report,
    ...(partial ? { incomplete: true, refused: partial } : {}),
    demand: { ...report.demand, notes: [...report.demand.notes, ...notes] },
    ...(own ? { override: { profile: own.profile, reason: own.reason, used: own.used } } : {}),
    ...(codeNote ? { codeNote } : {}),
  };
}

/** An explicit method applies throughout. Otherwise each node makes its own choice. */
function followNodes(asked: { readonly occupancy?: unknown; readonly method?: unknown; readonly profile?: unknown }): boolean {
  return !(asked.occupancy || asked.method || asked.profile);
}

function checkRead(model: ModelState, input: unknown) {
  const parsed = CHECK_INPUT.safeParse(input ?? {});
  if (!parsed.success) return issuesIn(parsed.error);
  const panelId = parsed.data.panel !== undefined ? findPanelId(model.elements, parsed.data.panel) : null;
  if (parsed.data.panel !== undefined && !panelId) return noPanel(model.elements, parsed.data.panel);
  const r = resolveModelElectricalRules(model, parsed.data.nec_edition, demandChoice(parsed.data));
  if ("refused" in r) return r;
  const engine = new ElectricalLoadEngine(r.rules);
  const scoped = panelId ? nodesBelow(engine, model, panelId) : null;
  if (r.rules.areaUpstreamRulesId && parsed.data.facts?.floor_area !== undefined && (scoped ?? engine.distribution(model)).length > 1) {
    return { refused: "A floor_area applies to one served area. Set each panel's area or zone separately, or use electrical.loads for one panel." };
  }
  // With no method asked for, each panel that names its own profile (with a reason) is checked under it.
  const items = refusable(() => electricalCheck(engine, model, { followNodes: followNodes(parsed.data), ...(panelId ? { panelId } : {}) }));
  if ("refused" in items) return items;
  const overrides = items.some((item) => item.kind === "demand_override");
  const label = overrides ? `Default for panels without an advisory comparison. ${r.rules.label}` : r.rules.label;
  return {
    items: items.map((i) => ({ severity: i.severity, says: i.message, elementIds: i.elementIds })),
    ...(scoped ? { scope: { panel: parsed.data.panel, nodes: scoped.map((id) => engine.loads(model, id)?.info.name ?? id) } } : {}),
    rules: { id: r.rules.id, label, placeholder: r.rules.placeholder },
    ...(r.note ? { note: r.note } : {}),
  };
}

function catalogRead(model: ModelState, input: unknown) {
  const parsed = CATALOG_INPUT.safeParse(input ?? {});
  return parsed.success ? electricalCatalog(model, parsed.data.kind) : issuesIn(parsed.error);
}

function rebalanceRead(model: ModelState, input: unknown) {
  const parsed = REBALANCE_INPUT.safeParse(input);
  if (!parsed.success) return issuesIn(parsed.error);
  const panelId = findPanelId(model.elements, parsed.data.panel);
  if (!panelId) return noPanel(model.elements, parsed.data.panel);
  const plan = planRebalance(model.elements, panelId, { ...(parsed.data.keep_circuits ? { keep: parsed.data.keep_circuits } : {}), ...(parsed.data.max_moves ? { maxMoves: parsed.data.max_moves } : {}) });
  return plan ?? { refused: `${parsed.data.panel} has no slots to rebalance.` };
}

function templateRead(model: ModelState, input: unknown) {
  const parsed = TEMPLATE_INPUT.safeParse(input);
  if (!parsed.success) return issuesIn(parsed.error);
  const template = circuitTemplateOf(model.elements, parsed.data.template);
  if (!template) return { refused: `No room template "${parsed.data.template}". Templates here: ${circuitTemplates(model).map((t) => t.entry.name).join(", ") || "none yet"}.` };
  const units = [];
  for (const u of parsed.data.units) {
    const panelId = findPanelId(model.elements, u.panel);
    if (!panelId) return noPanel(model.elements, u.panel);
    const roomIds: string[] = [];
    for (const r of u.rooms) {
      const id = findRoomId(model.elements, r);
      if (!id) return { refused: `No room "${r}".` };
      roomIds.push(id);
    }
    units.push({ panelId, roomIds, ...(u.label ? { label: u.label } : {}) });
  }
  return planCircuitTemplate(model, template, units);
}

function feederRead(model: ModelState, input: unknown) {
  const parsed = FEEDER_INPUT.safeParse(input);
  if (!parsed.success) return issuesIn(parsed.error);
  const panelId = findPanelId(model.elements, parsed.data.panel);
  if (!panelId) return noPanel(model.elements, parsed.data.panel);
  const r = resolveModelElectricalRules(model, parsed.data.nec_edition, demandChoice(parsed.data));
  if ("refused" in r) return r;
  if (!r.edition) {
    const outsideNec = modelCodeOutsideNec(model);
    if (outsideNec) return { refused: `Not sized. ${noTablesForCode(outsideNec)} Verify the adopted base code and local amendments. Give nec_edition (2020 or 2023) for an explicit NEC comparison.` };
    return { refused: "Say which NEC edition the project is under (2020 or 2023), or record code_of_record.electrical or jurisdiction on the model." };
  }
  const { length_ft, material, conduit } = parsed.data;
  const { report, refused, override: own } = electricalNodeSizingReport(model, panelId, new ElectricalLoadEngine(r.rules), followNodes(parsed.data));
  if (refused) return { refused, ...(report?.demand.sizingHold ? { sizingHold: report.demand.sizingHold } : {}) };
  if (!report) return { refused: `${parsed.data.panel} has no load report.` };
  const rules = report.rules;
  const out = feederFromReport(model, r.edition, panelId, report, { ...(length_ft ? { lengthFt: length_ft } : {}), ...(material ? { material } : {}), ...(conduit ? { conduit } : {}) });
  if ("refused" in out) return out;
  return {
    ...out,
    rules: { id: rules.id, label: rules.label, placeholder: rules.placeholder },
    ...(own ? { override: { profile: own.profile, reason: own.reason, used: own.used, says: own.says } } : {}),
    ...(r.note ? { note: r.note } : {}),
  };
}

const RADIANCE_EXPORT_INPUT = z
  .object({
    skyModel: z.enum(["cie_overcast", "cie_clear", "cie_intermediate"]).optional(),
    sunAzimuthDeg: z.number().finite().min(0).max(360).optional(),
    sunElevationDeg: z.number().finite().min(1).max(89).optional(),
    includeLuminaires: z.boolean().optional(),
    gridSpacingFt: z.number().finite().min(0.5).max(20).optional(),
    workplaneHeightIn: z.number().finite().min(0).max(120).optional(),
  })
  .strict();

function radianceExportRead(model: ModelState, input: unknown) {
  const parsed = RADIANCE_EXPORT_INPUT.safeParse(input ?? {});
  if (!parsed.success) return issuesIn(parsed.error);
  const d = parsed.data;
  return exportRadianceScene(model, {
    ...(d.skyModel !== undefined ? { skyModel: d.skyModel } : {}),
    ...(d.sunAzimuthDeg !== undefined ? { sunAzimuthDeg: d.sunAzimuthDeg } : {}),
    ...(d.sunElevationDeg !== undefined ? { sunElevationDeg: d.sunElevationDeg } : {}),
    ...(d.includeLuminaires !== undefined ? { includeLuminaires: d.includeLuminaires } : {}),
    ...(d.gridSpacingFt !== undefined ? { gridSpacingFt: d.gridSpacingFt } : {}),
    ...(d.workplaneHeightIn !== undefined ? { workplaneHeightIn: d.workplaneHeightIn } : {}),
  });
}

const round3 = (v: number | null): number | null => (v === null ? null : Math.round(v * 1000) / 1000);
const CONDUIT_INPUT = z.object({ type: z.enum(CONDUIT_TYPES).optional() }).strict();

/** Conduit types, their listed trade sizes, outside diameters and bend radii, as the routing bends use them (needs licensed review). */
function conduitProductsRead(_model: ModelState, input: unknown) {
  const parsed = CONDUIT_INPUT.safeParse(input ?? {});
  if (!parsed.success) return issuesIn(parsed.error);
  const products = CONDUIT_PRODUCTS.filter((p) => !parsed.data.type || p.type === parsed.data.type);
  const allCables = products.length > 0 && products.every((p) => p.isCable);
  const anyCables = products.some((p) => p.isCable);
  const source = allCables
    ? "NEC 2023 §338.24 applies to Type SER/SEU. The 360° raceway limit does not apply. Bend radii are unknown without a verified cable outside diameter. Check the cable dimensions and product ranges before permit use."
    : anyCables
      ? "NEC 2023 raceway articles (.20 sizes, .24 bends, .26 between pull points) and Chapter 9 Table 2 cover raceways. The 360° limit applies only to raceways. For SER/SEU (NEC 2023 §338.24), bend radii are unknown without a verified cable outside diameter. Check all built-in values before permit use."
      : "NEC 2023 raceway articles (.20 sizes, .24 bends, .26 360° between pull points) and Chapter 9 Table 2; built-in values that need checking for permit work";
  return {
    maxBendsDeg: allCables ? null : CONDUIT_MAX_BENDS_DEG,
    products: products.map((p) => ({
      type: p.type,
      name: p.name,
      article: p.article,
      ductBank: p.ductBank,
      maxBendsDeg: p.isCable ? null : CONDUIT_MAX_BENDS_DEG,
      bendRadiusSource: racewayBendCodeCitation(p.type),
      outsideDiameterBasis: p.dimensions?.basis ?? null,
      outsideDiameterSource: p.dimensions?.source ?? null,
      internalAreaSource: p.dimensions?.areaTables.length ? necCite(necEdition("2023"), "conduit_areas", "100% area in square inches").text : null,
      sizes: CONDUIT_TRADE_SIZES.filter((t) => t.inches >= p.minInches && t.inches <= p.maxInches).map((t) => {
        const size = { shape: "conduit" as const, tradeSizeMm: t.inches * 25.4, conduitType: p.type };
        return {
          trade: t.label,
          inches: t.inches,
          metric: t.metric,
          tradeSizeMm: size.tradeSizeMm,
          outsideDiameterMm: conduitOutsideDiameterMm(size),
          internalAreas: conduitInternalAreas(size),
          bendRadiusMm: {
            oneShot: round3(racewayMinBendRadiusMm(size, "one_shot")),
            other: round3(racewayMinBendRadiusMm(size, "other")),
          },
        };
      }),
    })),
    source,
  };
}

const OUTAGE_INPUT = z
  .object({
    breaker: z.string().min(1).max(200).optional().describe("The link that opens: its id or drawn name (\"HP-1-1,3,5\")."),
    panel: z.string().min(1).max(200).optional().describe("A panel, transformer or disconnect whose outgoing circuits all open: its id or name."),
  })
  .strict();

/** The kinds the outage walk reads: what each link feeds, the parts' types and connectors, and the rooms they stand in. */
export const OUTAGE_READ_KINDS = ["level", "part", "part_type", "service_link", "room", "space"] as const;

/** A drawn name need not be unique across buildings. Never trace an arbitrary first match. */
function traceTarget<T extends { readonly id: string }>(items: readonly T[], query: string, name: (item: T) => string) {
  const byId = items.find((item) => item.id === query.trim());
  if (byId) return byId;
  const normalize = (s: string) => s.toLowerCase().replace(/\s+/g, "");
  const key = normalize(query);
  if (!key) return undefined;
  const matches = items.filter((item) => normalize(name(item)) === key);
  if (matches.length > 1) return { refused: `More than one match for "${query}". Give its id: ${matches.map((item) => item.id).join(", ")}.` };
  return matches[0];
}

/** What loses power when a breaker opens: equipment, loads and rooms, and what stays on and why (IDEA-14). */
function outageRead(model: ModelState, input: unknown, scope?: PackReadScope) {
  const parsed = OUTAGE_INPUT.safeParse(input ?? {});
  if (!parsed.success) return issuesIn(parsed.error);
  const { breaker, panel } = parsed.data;
  const invalidChoice = { refused: "Say which breaker opens: give breaker (a link's id or drawn name, \"HP-1-1,3,5\") or panel (a panel whose circuits all open), not both." };
  const selector = panel ?? breaker;
  if (selector === undefined || (breaker !== undefined && panel !== undefined)) return invalidChoice;
  const missing = scope ? OUTAGE_READ_KINDS.filter((k) => !scope.holdsAll(k)) : [];
  if (missing.length > 0) return { refused: `An outage follows every circuit to the rooms its loads stand in, and this script's reads don't bring every ${missing.join(", ")}. Add ${missing.map((k) => `"${k}"`).join(", ")} to reads.kinds (or read all).` };
  const els = model.elements;
  if (panel !== undefined) {
    const target = traceTarget(distributionEquipment(els), panel, (item) => item.name);
    if (!target) return noPanel(els, panel);
    if ("refused" in target) return target;
    return outageFrom(els, { partId: target.id as ElementId }) ?? noPanel(els, panel);
  }
  const links = elementsOfKind(els, "service_link").filter((link) => linkAdapterId(link) === "electrical");
  const link = traceTarget(links, selector, (item) => serviceLinkName(els, item));
  if (link && "refused" in link) return link;
  const report = link ? outageFrom(els, { linkId: link.id }) : null;
  return report ?? { refused: `No electrical circuit or feeder "${selector}". Give a link id, or its drawn name as the panel schedule prints it ("HP-1-1,3,5").` };
}

const STANDBY_INPUT = z
  .object({ source: z.string().min(1).max(200).optional().describe("A generator, transfer switch, UPS or inverter: its id or name. Absent: list the sources and check the emergency loads only.") })
  .strict();

/** Standby sources, what one backs up, and the emergency loads no standby source reaches (IDEA-38). */
function standbyRead(model: ModelState, input: unknown, scope?: PackReadScope) {
  const parsed = STANDBY_INPUT.safeParse(input ?? {});
  if (!parsed.success) return issuesIn(parsed.error);
  const missing = scope ? OUTAGE_READ_KINDS.filter((k) => !scope.holdsAll(k)) : [];
  if (missing.length > 0) return { refused: `The standby check follows every circuit up from each emergency load and down from each source, and this script's reads don't bring every ${missing.join(", ")}. Add ${missing.map((k) => `"${k}"`).join(", ")} to reads.kinds (or read all).` };
  const els = model.elements;
  const key = parsed.data.source?.trim();
  if (key === undefined) return standbyReport(els, null);
  const all = standbySources(els);
  const hit = traceTarget(all, key, (item) => item.name);
  if (hit && "refused" in hit) return hit;
  if (!hit) return { refused: `No generator, transfer switch, UPS or inverter "${key}". Standby sources here: ${all.map((s) => s.name).join(", ") || "none yet"}.` };
  return standbyReport(els, hit.id);
}

const LUMINAIRE_SOURCE_INPUT = z.object({
  fixtureIds: z.array(z.string().min(1).max(120)).min(1).max(8),
  expectedModelId: z.string().min(1).max(200).optional(),
  expectedRevision: z.number().int().nonnegative().optional(),
}).strict();

function luminaireSourceRead(model: ModelState, input: unknown) {
  const parsed = LUMINAIRE_SOURCE_INPUT.safeParse(input);
  if (!parsed.success) return issuesIn(parsed.error);
  const { fixtureIds, expectedModelId, expectedRevision } = parsed.data;
  if (expectedModelId !== undefined && expectedModelId !== model.modelId) return { refused: "This is not the selected model copy." };
  if (expectedRevision !== undefined && expectedRevision !== model.revision) {
    return { refused: "The model revision changed. Read the selected fixtures again." };
  }
  return reviewSelectedLuminaireSources(model, fixtureIds);
}

export const ELECTRICAL_SCRIPT_READS: readonly ElectricalPackRead[] = [
  { id: "electrical.conduit_products", label: "Conduit types, trade sizes, outside diameters, internal areas and bend radii", run: conduitProductsRead },
  { id: "electrical.load_inventory", label: "Recorded panel VA and missing circuit data, without sizing", run: inventoryRead },
  { id: "electrical.loads", label: "A panel's connected and demand loads, per phase", run: loadsRead },
  { id: "electrical.check", label: "The electrical design check", run: checkRead },
  { id: "electrical.catalog", label: "Connection types, feeder types and room templates", run: catalogRead },
  { id: "electrical.rebalance_plan", label: "Phase moves that balance a panel", run: rebalanceRead },
  { id: "electrical.circuit_template_plan", label: "A room template's circuits for the units given", run: templateRead },
  { id: "electrical.feeder_proposal", label: "The feeder a panel's demand load needs", run: feederRead },
  { id: "electrical.outage", label: "What loses power when a breaker opens: equipment, loads and the rooms they serve, and what stays on and why", run: outageRead },
  { id: "electrical.standby", label: "Standby sources (generator, transfer switch, UPS, inverter), what one backs up, and emergency loads no standby source reaches", run: standbyRead },
  { id: "electrical.luminaire_source_evidence", label: "The distribution and aiming used by selected native luminaires", run: luminaireSourceRead },
  { id: "electrical.export_radiance", label: "Export LBNL Radiance .rad, .ies, and .pts scene files from the model", run: radianceExportRead },
];
