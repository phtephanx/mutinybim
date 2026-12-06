import { z } from "zod";
import { builtinCalcRegistry, type CalcInfo } from "@permitzip/bim-calc";
import { elementLevel, hostedIds, relianceOfRecord, slabCutKinds, surfaceBoundPlacement, withoutPrivateNote, type BimElement, type Connection, type ModelSettings, type ModelState, type PartTypeDefinition, type Revision } from "@permitzip/bim-kernel";
import { installedFirstPartyPacks, modelPackSet, modelStatePackSet, withModelStatePacks, withPackSet } from "@permitzip/bim-kernel/packs";
import { scriptReadsSchema, type ScriptReads } from "@permitzip/bim-library";

/**
 * The slice of a model a script reads (SCRIPTING-PROPOSAL §5.1): only what
 * its `reads` names, so a host serialises little and a script can't wander.
 * Reading beyond it is a plain error naming what to add.
 */

export const SLICE_FORMAT = "mutinybim-slice";

export interface ModelSlice {
  readonly format: typeof SLICE_FORMAT;
  readonly version: 1;
  readonly modelId: string;
  readonly revision: number;
  readonly reads: ScriptReads;
  /** The person's selection when the run started (`reads.ids: "selection"`). */
  readonly selection: readonly string[];
  readonly elements: Readonly<Record<string, BimElement>>;
  /** Connections with both ends in the slice. */
  readonly connections: readonly Connection[];
  readonly settings: ModelSettings;
  /**
   * Features the model server holding this model advertises: edits the
   * script makes are decided under them, as the server will decide them, so
   * a newer shape the server can't store is refused in the run, not at apply.
   */
  readonly features: readonly string[];
  /**
   * The add-ons the model uses, as the host resolved them: the first-party
   * trades it installed and the model's own (its pins and add-on switches).
   * A sealed runner starts with none and installs exactly these, so the
   * kernel decides the script's edits as the model server will. Absent: the
   * run uses whatever the running process installed (a laptop, a test).
   */
  readonly addOns?: readonly ScriptAddOn[];
  /**
   * Part types the host's library offers this run, by the type id a placement
   * uses (a firm's parts): only ids the script's `reads.partTypes` name and
   * the model doesn't have yet. `equipment.place` sends one's definition, as
   * it does a built-in's. The open kit ships none; a host fills it from its
   * own library. Absent: built-in and model part types only.
   */
  readonly partLibrary?: Readonly<Record<string, PartTypeDefinition>>;
  /**
   * The calculations of `reads.calc` that read the model and that this slice
   * holds everything for: every element of the kinds the calc declares, or the
   * whole model when it declares none. `ctx.calc` refuses a model-reading calc
   * that isn't here (unless the script's own `reads.kinds` cover the calc's
   * kinds), so a calc never answers from part of a model. Absent: none.
   */
  readonly calcs?: readonly string[];
  /** Every element and connection of this snapshot was sent. Older slices omit this proof. */
  readonly complete?: true;
  /**
   * Host-controlled opt-in: true only when the host verified that the caller
   * (and agent acting on their behalf) is authorized to read org/team-scoped
   * `privateNote` fields. Absent/false (default, fail-closed) strips `privateNote`.
   */
  readonly includePrivateNotes?: boolean;
}

/** Options controlling how `sliceModel` builds a script's model slice. */
export interface SliceModelOptions {
  /**
   * Host-controlled opt-in to keep org/team-scoped `privateNote` fields in the
   * slice for authorized internal users and agents acting on their behalf
   * (default `false`, fail-closed).
   */
  readonly includePrivateNotes?: boolean;
}

/** The calculation registry scripts run (pure: no files, no network). */
export const scriptCalcs = builtinCalcRegistry();

/** At most this many library part types ride in one slice. */
export const MAX_SLICE_LIBRARY_PARTS = 500;

/** One add-on a slice names: its id and the version the model uses. */
export interface ScriptAddOn {
  readonly id: string;
  readonly version: string;
}

/**
 * The add-ons `model` uses in this process: the installed first-party packs,
 * then the model's own set (resolved from its state, else what the host bound
 * to its id), each once, in that order.
 */
export function modelAddOns(model: ModelState): ScriptAddOn[] {
  const own = (modelStatePackSet(model) ?? modelPackSet(model.modelId))?.packs ?? [];
  const base = installedFirstPartyPacks().filter((p) => !own.some((o) => o.manifest.id === p.manifest.id));
  return [...base, ...own].map((p) => ({ id: p.manifest.id, version: p.manifest.version }));
}

const scriptAddOnSchema = z.object({ id: z.string().min(1).max(200), version: z.string().min(1).max(64) });

/** For reading a slice a host sent (the runner's input). Elements and settings stay the kernel's to check when commands run. */
export const modelSliceSchema = z.object({
  format: z.literal(SLICE_FORMAT),
  version: z.literal(1),
  modelId: z.string().min(1).max(200),
  revision: z.number().int().min(0),
  reads: scriptReadsSchema,
  selection: z.array(z.string().max(200)).max(5000),
  elements: z.record(z.string(), z.custom<BimElement>((v) => typeof v === "object" && v !== null && typeof (v as { kind?: unknown }).kind === "string")),
  connections: z.array(z.custom<Connection>((v) => typeof v === "object" && v !== null)),
  settings: z.custom<ModelSettings>((v) => typeof v === "object" && v !== null),
  features: z.array(z.string().max(120)).max(500),
  addOns: z.array(scriptAddOnSchema).max(100).optional(),
  partLibrary: z
    .record(z.string().min(1).max(200), z.custom<PartTypeDefinition>((v) => typeof v === "object" && v !== null && typeof (v as { typeName?: unknown }).typeName === "string"))
    .refine((r) => Object.keys(r).length <= MAX_SLICE_LIBRARY_PARTS, `A slice carries at most ${MAX_SLICE_LIBRARY_PARTS} library part types`)
    .optional(),
  calcs: z.array(z.string().min(1).max(120)).max(50).optional(),
  complete: z.literal(true).optional(),
  includePrivateNotes: z.boolean().optional(),
});

export class ScriptReadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScriptReadError";
  }
}

/** `*` matches any run of characters; everything else literally. */
export function globMatch(pattern: string, text: string): boolean {
  const re = new RegExp(`^${pattern.split("*").map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`);
  return re.test(text);
}

function inReads(el: BimElement, reads: ScriptReads, ids: ReadonlySet<string>): boolean {
  if (ids.has(el.id)) return true;
  if (reads.levels && el.kind === "level") return true;
  if (reads.kinds?.includes(el.kind)) return true;
  if (el.kind === "part_type" && reads.partTypes?.some((p) => globMatch(p, el.id))) return true;
  return false;
}

/** The calcs `reads.calc` names that read the model, each once, under the model's add-ons (an id no calc has, or a calc that reads no model, asks nothing of the slice). */
function modelCalcs(model: ModelState, reads: ScriptReads): CalcInfo[] {
  const ids = [...new Set(reads.calc ?? [])];
  if (ids.length === 0) return [];
  return withPackSet(modelStatePackSet(model), () =>
    ids.flatMap((id) => {
      const info = scriptCalcs.get(id)?.info;
      return info?.needsModel ? [info] : [];
    }),
  );
}

/**
 * Why `calc` (one that reads the model) can't run on this slice, in words
 * that name what to add to `reads`; null when the slice holds all the calc
 * reads: it was made for the calc (`slice.calcs`), or the script reads every
 * kind the calc declares.
 */
export function calcReadIssue(slice: ModelSlice, calc: Pick<CalcInfo, "id" | "modelKinds">): string | null {
  if (slice.complete || slice.calcs?.includes(calc.id)) return null;
  const reads = slice.reads;
  const missing = calc.modelKinds?.filter((kind) => !reads.kinds?.includes(kind) && !(kind === "level" && reads.levels));
  if (missing?.length === 0) return null;
  const name = `The calculation ${calc.id}`;
  if (reads.calc?.includes(calc.id)) return `${name} reads the model, but the slice sent for this run doesn't confirm it has what the calculation needs. Build the slice again with a current host and run the script again.`;
  if (missing) return `${name} reads the model's ${calc.modelKinds?.join(", ")} elements, and this script's reads don't bring them all. Add "${calc.id}" to reads.calc, or ${missing.map((kind) => `"${kind}"`).join(", ")} to reads.kinds.`;
  return `${name} reads the model, and this script's reads bring only part of it. Add "${calc.id}" to reads.calc.`;
}

/**
 * The slice of `model` that `reads` names (one pass over the elements). A
 * model-reading calc in `reads.calc` adds every element of the kinds it
 * declares, or the whole model when it declares none.
 *
 * By default (`options.includePrivateNotes` omitted or `false`, fail-closed),
 * org/team-scoped `privateNote` fields are stripped from determinations, rules,
 * and requirement states. Pass `{ includePrivateNotes: true }` only when the
 * host has verified the caller (and agent acting on their behalf) is authorized
 * to read internal notes.
 */
export function sliceModel(
  model: ModelState,
  reads: ScriptReads,
  selection: readonly string[] = [],
  features: readonly string[] = [],
  library: Readonly<Record<string, PartTypeDefinition>> = {},
  options: SliceModelOptions = {},
): ModelSlice {
  const includePrivateNotes = options.includePrivateNotes === true;
  const ids = new Set<string>(reads.ids === "selection" ? selection : (reads.ids ?? []));
  const calcs = modelCalcs(model, reads);
  const whole = calcs.some((c) => c.modelKinds === undefined);
  const calcKinds = new Set(calcs.flatMap((c) => c.modelKinds ?? []));
  const elements: Record<string, BimElement> = {};
  let modelElementCount = 0;
  for (const id in model.elements) {
    const el = model.elements[id];
    if (!el) continue;
    modelElementCount++;
    if (whole || calcKinds.has(el.kind) || inReads(el, reads, ids)) elements[id] = el;
  }
  // Auto-hydrate referenced `part` instances, `part_type` definitions, and `service_link`s whenever
  // parts or run elements are in the slice, so kernel edits (`resize_stretch`, `set_pipe_sizes`,
  // `set_run_insulation`, `place_run_accessory`, etc.) never fail with missing part/type/link errors
  // just because the caller omitted `"part"` or `"part_type"`.
  const hydratePartTypes =
    reads.kinds?.includes("part") ||
    reads.kinds?.includes("run_segment") ||
    reads.kinds?.includes("run_fitting") ||
    Object.values(elements).some((e) => e.kind === "part" || e.kind === "run_segment" || e.kind === "run_fitting");
  if (hydratePartTypes) {
    const addPartAndDeps = (partId: string, includeInstance: boolean) => {
      const part = model.elements[partId];
      if (part?.kind !== "part") return;
      if (includeInstance && !elements[part.id]) elements[part.id] = part;
      const pt = model.elements[part.typeId];
      if (pt?.kind === "part_type" && !elements[pt.id]) elements[pt.id] = pt;
      if (includeInstance || elements[part.id]) {
        for (const linkId of Object.values(part.served ?? {})) {
          const link = model.elements[linkId];
          if (link?.kind === "service_link" && !elements[link.id]) elements[link.id] = link;
        }
      }
    };
    for (const el of Object.values(elements)) {
      if (el.kind === "part") {
        addPartAndDeps(el.id, false);
      } else if (el.kind === "run_segment") {
        if (el.links.start) addPartAndDeps(el.links.start.elementId, true);
        if (el.links.end) addPartAndDeps(el.links.end.elementId, true);
      } else if (el.kind === "run_fitting") {
        for (const p of el.ports) if (p.link) addPartAndDeps(p.link.elementId, true);
      }
    }
  }
  // Named surface bindings need the line's own levels as well as each target and its level.
  // Even a missing target's plan marker is located on the line's level (#434).
  let slabCuts: readonly string[] | undefined;
  for (const el of Object.values(elements)) {
    const bound = surfaceBoundPlacement(el);
    if (!bound || (bound.topSurface?.elementId === undefined && bound.baseSurface?.elementId === undefined)) continue;
    for (const id of [bound.levelId, bound.topLevelId]) {
      if (id === undefined || elements[id]) continue;
      const level = model.elements[id];
      if (level?.kind === "level") elements[id] = level;
    }
    for (const id of [bound.topSurface?.elementId, bound.baseSurface?.elementId]) {
      if (id === undefined) continue;
      const target = model.elements[id];
      if (!target) continue;
      if (!elements[target.id]) elements[target.id] = target;
      const level = elementLevel(model.elements, target);
      if (level && !elements[level.id]) elements[level.id] = level;
      if (target.kind === "slab" && bound.baseSurface?.to === "floor" && bound.baseSurface.elementId === id) {
        const cutKinds = slabCuts ??= withModelStatePacks(model, slabCutKinds);
        if (cutKinds.length === 0) continue;
        for (const hostedId of hostedIds(model.elements, id)) {
          const hosted = model.elements[hostedId];
          if (hosted && cutKinds.includes(hosted.kind)) elements[hostedId] ??= hosted;
        }
      }
    }
  }
  // A part in the slice brings its level (and the level it is planned for), so an edit on it isn't
  // refused for an open "is hosted on level L1, which does not exist" issue the slice made up
  // (MutinyBench v3.3 LT-01, DL-02: the scripts read parts but not levels).
  for (const el of Object.values(elements)) {
    if (el.kind !== "part") continue;
    for (const levelId of [el.levelId, el.planned?.levelHint]) {
      if (levelId === undefined || elements[levelId]) continue;
      const level = model.elements[levelId];
      if (level?.kind === "level") elements[level.id] = level;
    }
  }
  // A run in the slice brings its system, so a kernel edit on it never reads the run as having
  // "no system" just because the caller omitted `"mep_system"` (MutinyBench trace review, #256).
  for (const el of Object.values(elements)) {
    if (!("systemId" in el) || typeof el.systemId !== "string" || elements[el.systemId]) continue;
    const system = model.elements[el.systemId];
    if (system?.kind === "mep_system") elements[system.id] = system;
  }
  // Runs and linked parts in the slice bring their level too, so an edit on them isn't refused for
  // an open "on level L1, which does not exist" issue the slice made up (MutinyBench ED-13: the
  // script read only mep_system, run_segment and run_fitting).
  for (const el of Object.values(elements)) {
    if ((el.kind !== "run_segment" && el.kind !== "run_fitting" && el.kind !== "part") || !("levelId" in el) || typeof el.levelId !== "string" || elements[el.levelId]) continue;
    const level = model.elements[el.levelId];
    if (level?.kind === "level") elements[level.id] = level;
  }
  // Always hydrate the model's singleton `site` element (true north, shared coordinates,
  // geographic location, climate/design-day conditions) so `building.siteLocation`,
  // partial `building.setSiteLocation` updates, and altitude/solar calcs never silently
  // read sea-level defaults just because a script omitted `"site"` from `reads.kinds`.
  const siteEl = model.elements["site"];
  if (siteEl?.kind === "site" && !elements[siteEl.id]) elements[siteEl.id] = siteEl;
  // Always hydrate model-level Code Study / jurisdiction determinations (so calcs honor adopted
  // editions automatically) plus active determinations anchored to elements or systems already
  // present in the slice (so strict provenance, storybook(), why(), and dependsOn() stay complete
  // without forcing callers to dump every determination in large models).
  const sliceAnchors = new Set<string>(Object.keys(elements));
  for (const el of Object.values(elements)) {
    if ("systemId" in el && typeof el.systemId === "string" && el.systemId) sliceAnchors.add(el.systemId);
  }
  for (const el of Object.values(model.elements)) {
    if (el.kind !== "determination") continue;
    const det = el.determination;
    if (!det || det.status === "superseded" || det.status === "rejected") continue;
    const isModelCode = typeof det.key === "string" && (det.key === "jurisdiction" || det.key.startsWith("code_of_record."));
    const subjectId = det.subject?.id;
    const touchesSlice = typeof subjectId === "string" && sliceAnchors.has(subjectId);
    if (isModelCode || touchesSlice) {
      elements[el.id] = el;
    }
  }
  // Hydrate elements referenced by `Reliance` on any governed record already in the slice so
  // `documents.recordValidity()` and `documents.unifiedStorybook()` never report false "was removed"
  // staleness merely because a script omitted `"slab"` or `"part"` from `reads.kinds`.
  const MAX_RELIANCE_HYDRATE = 250;
  let hydratedReliance = 0;
  for (const el of Object.values(elements)) {
    const rel = relianceOfRecord(el);
    if (!rel) continue;
    for (const fact of rel.facts) {
      if (hydratedReliance >= MAX_RELIANCE_HYDRATE) break;
      if (elements[fact.id]) continue;
      const target = model.elements[fact.id];
      if (target) {
        elements[target.id] = target;
        hydratedReliance += 1;
      }
    }
  }
  // Strip org/team-scoped `privateNote` by default (fail-closed) unless the host explicitly
  // authorized internal notes for this caller/agent via `options.includePrivateNotes: true` (#275).
  if (!includePrivateNotes) {
    for (const id in elements) {
      const el = elements[id];
      if (el) elements[id] = withoutPrivateNote(el);
    }
  }
  const connections = whole ? [...model.connections] : model.connections.filter((c) => elements[c.a.elementId] !== undefined && elements[c.b.elementId] !== undefined);
  const partLibrary: Record<string, PartTypeDefinition> = {};
  for (const [typeId, definition] of Object.entries(library)) {
    if (model.elements[typeId] || !reads.partTypes?.some((p) => globMatch(p, typeId))) continue;
    if (Object.keys(partLibrary).length >= MAX_SLICE_LIBRARY_PARTS) break;
    partLibrary[typeId] = definition;
  }
  return {
    format: SLICE_FORMAT,
    version: 1,
    modelId: model.modelId,
    revision: Number(model.revision),
    reads,
    selection: [...selection],
    elements,
    connections,
    settings: model.settings,
    features: [...features],
    addOns: modelAddOns(model),
    ...(Object.keys(partLibrary).length > 0 ? { partLibrary } : {}),
    ...(calcs.length > 0 ? { calcs: calcs.map((c) => c.id) } : {}),
    ...(Object.keys(elements).length === modelElementCount && connections.length === model.connections.length ? { complete: true } : {}),
    ...(includePrivateNotes ? { includePrivateNotes: true } : {}),
  };
}

/** The slice as a model the kernel's commands run on. */
export function sliceAsModel(slice: ModelSlice): ModelState {
  return { modelId: slice.modelId, revision: slice.revision as Revision, elements: slice.elements, connections: slice.connections, settings: slice.settings };
}

/** What a script reads the model through. Beyond its reads: `ScriptReadError`. Elements its own edits made are always readable. */
export interface SliceReader {
  /** The element, or a plain error when it isn't in what the script reads. */
  get(id: string): BimElement;
  /** The element when present in the slice, else undefined (no error: for "is it there yet?"). */
  find(id: string): BimElement | undefined;
  /** Every element of a kind the reads name. */
  ofKind(kind: string): BimElement[];
  levels(): BimElement[];
  /** The selection's elements (`reads.ids: "selection"`). */
  selection(): BimElement[];
  partTypes(pattern?: string): BimElement[];
  /** A part type the host's library supplied for this run (`ModelSlice.partLibrary`), by type id; undefined when it supplied none. */
  libraryPart(typeId: string): PartTypeDefinition | undefined;
  readonly revision: number;
}

/**
 * A reader over the working copy, which holds only the slice plus what the
 * script's own edits made: an id that isn't there was never sent, so the
 * error names what to add to `reads`.
 */
export function sliceReader(slice: ModelSlice, current: () => ModelState): SliceReader {
  const reads = slice.reads;
  const all = () => Object.values(current().elements);
  return {
    revision: slice.revision,
    get(id) {
      const el = current().elements[id];
      if (el) return el;
      throw new ScriptReadError(`This script read ${id}, which isn't in what it reads. Add "${id}" to reads.ids, or its kind to reads.kinds.`);
    },
    find(id) {
      return current().elements[id];
    },
    ofKind(kind) {
      if (!reads.kinds?.includes(kind) && !(kind === "level" && reads.levels)) throw new ScriptReadError(`This script lists every ${kind}, which its reads don't name. Add "${kind}" to reads.kinds.`);
      return all().filter((e) => e.kind === kind);
    },
    levels() {
      if (!reads.levels) throw new ScriptReadError("This script reads the levels, which its reads don't name. Set reads.levels to true.");
      return all().filter((e) => e.kind === "level");
    },
    selection() {
      if (reads.ids !== "selection") throw new ScriptReadError(`This script reads the selection, which its reads don't name. Set reads.ids to "selection".`);
      const els = current().elements;
      return slice.selection.flatMap((id) => {
        const el = els[id];
        return el ? [el] : [];
      });
    },
    libraryPart(typeId) {
      return slice.partLibrary?.[typeId];
    },
    partTypes(pattern = "*") {
      if (!reads.partTypes?.length) throw new ScriptReadError(`This script reads part types, which its reads don't name. Add a pattern such as "${pattern}" to reads.partTypes.`);
      return all().filter((e) => e.kind === "part_type" && globMatch(pattern, e.id) && (reads.partTypes ?? []).some((p) => globMatch(p, e.id)));
    },
  };
}
