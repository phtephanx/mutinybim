import { z } from "zod";
import {
  catalogKey,
  elementsOfKind,
  linkAdapterId,
  sha256HexOf,
  type BimElement,
  type CatalogEntry,
  type CatalogEntryTypeRow,
  type CatalogEntryUse,
  type ModelState,
  type PackParameterSet,
  type PartInstance,
  type PartTypeDefinition,
} from "@permitzip/bim-kernel";
import { builtinIesProfile, builtinIesWeb, inferBuiltinIesId } from "./builtin-ies";
import { cachedParseIesFile, looksLikeIesText, tryParseIesFile, type IesPhotometricWeb } from "./ies-parser";
import { ELECTRICAL_CONTROL_ZONE_PARAM_KEYS } from "../controls/values";

/**
 * Typed photometric and emergency-egress parameters for luminaires
 * (`PARAMETER_SET_POINT`) plus the deduplicated `photometric_profile` catalog
 * record (`CATALOG_ENTRY_POINT`) for custom IES LM-63 files.
 */

export const PHOTOMETRIC_PROFILE_CATALOG_TYPE = "photometric_profile" as const;

export const EMERGENCY_MODES = ["none", "battery_pack", "generator_circuit", "inverter"] as const;
export type EmergencyMode = (typeof EMERGENCY_MODES)[number];

/**
 * What a fixture does in an emergency, stated rather than guessed from its
 * name: a luminaire that stays on (`luminaire`), emergency heads that light
 * the floor only on power failure (`emergency_heads`), or an exit sign that
 * lights no floor (`exit_sign`). Unset, the role is read from the name.
 */
export const EMERGENCY_ROLES = ["luminaire", "emergency_heads", "exit_sign"] as const;
export type EmergencyRole = (typeof EMERGENCY_ROLES)[number];

export const PHOTOMETRIC_PARAM_KEYS = {
  iesFile: "electrical.ies_file",
  photometricProfile: "electrical.photometric_profile",
  emergencyMode: "electrical.emergency_mode",
  emergencyLumens: "electrical.emergency_lumens",
  emergencyRuntimeMin: "electrical.emergency_runtime_min",
  emergencyEndFactor: "electrical.emergency_end_factor",
  emergencyBallastFactor: "electrical.emergency_ballast_factor",
  egressFixture: "electrical.egress_fixture",
  emergencyRole: "electrical.emergency_role",
  lld: "electrical.lld",
  ldd: "electrical.ldd",
  llf: "electrical.llf",
  tiltDeg: "electrical.tilt_deg",
} as const;

/** Default Light Loss Factor components (IES commercial LED interior baseline). */
export const DEFAULT_LLD = 0.9;
export const DEFAULT_LDD = 0.92;
export const DEFAULT_LLF = DEFAULT_LLD * DEFAULT_LDD; // 0.828
/** Typical integral 10 W emergency LED driver output when `emergency_lumens` / `emergency_ballast_factor` are omitted. */
export const DEFAULT_BATTERY_EMERGENCY_LUMENS = 1400;
/** Battery preview assumption only. An illuminance threshold is not a driver rating. */
export const DEFAULT_BATTERY_90MIN_DERATE = 0.6;

/** Parameter set attached to all `mep.lighting_fixture` parts via `PARAMETER_SET_POINT`. */
export const ELECTRICAL_PHOTOMETRICS_PARAMETER_SET: PackParameterSet = {
  id: "electrical.photometrics",
  label: "Electrical photometrics and emergency egress",
  parameters: [
    {
      key: PHOTOMETRIC_PARAM_KEYS.photometricProfile,
      label: "Photometric profile",
      classes: ["mep.lighting_fixture"],
      valueType: "text",
      group: "Photometrics",
      description: "Built-in IES profile id (e.g. troffer_2x4_led) or model photometric_profile catalog name.",
    },
    {
      key: PHOTOMETRIC_PARAM_KEYS.iesFile,
      label: "IES LM-63 file",
      classes: ["mep.lighting_fixture"],
      valueType: "text",
      maxLength: 65_536,
      group: "Photometrics",
      description: "Inline IES LM-63-1995/2002/19 photometric text payload or catalog profile reference.",
    },
    {
      key: PHOTOMETRIC_PARAM_KEYS.emergencyMode,
      label: "Emergency power source",
      classes: ["mep.lighting_fixture"],
      valueType: "choice",
      choices: [...EMERGENCY_MODES],
      group: "Emergency Egress",
      description: "Emergency lighting power source for NFPA 101 / IBC egress compliance.",
    },
    {
      key: PHOTOMETRIC_PARAM_KEYS.emergencyLumens,
      label: "Emergency lumens",
      classes: ["mep.lighting_fixture"],
      valueType: "quantity",
      kind: "luminous_flux",
      unit: "lm",
      group: "Emergency Egress",
      description: "Rated initial luminous flux in emergency/battery mode (lm).",
    },
    {
      key: PHOTOMETRIC_PARAM_KEYS.emergencyBallastFactor,
      label: "Emergency ballast factor",
      classes: ["mep.lighting_fixture"],
      valueType: "quantity",
      kind: "ratio",
      unit: "1",
      group: "Emergency Egress",
      description: "Fraction of normal luminous output produced in emergency mode (0 to 1).",
    },
    {
      key: PHOTOMETRIC_PARAM_KEYS.emergencyRuntimeMin,
      label: "Rated emergency runtime",
      classes: ["mep.lighting_fixture"],
      valueType: "quantity",
      kind: "time",
      unit: "min",
      group: "Emergency Egress",
      description: "Supported duration for this fixture on the stated source at connected load.",
    },
    {
      key: PHOTOMETRIC_PARAM_KEYS.emergencyEndFactor,
      label: "Maintained emergency output factor",
      classes: ["mep.lighting_fixture"],
      valueType: "quantity",
      kind: "ratio",
      unit: "1",
      group: "Emergency Egress",
      description: "Minimum fraction of initial emergency lumens maintained through the rated runtime (0 to 1).",
    },
    {
      key: PHOTOMETRIC_PARAM_KEYS.egressFixture,
      label: "Egress fixture",
      classes: ["mep.lighting_fixture"],
      valueType: "boolean",
      group: "Emergency Egress",
      description: "Marks this luminaire as part of the NFPA 101 / IBC emergency egress lighting system.",
    },
    {
      key: PHOTOMETRIC_PARAM_KEYS.emergencyRole,
      label: "Emergency role",
      classes: ["mep.lighting_fixture"],
      valueType: "choice",
      choices: [...EMERGENCY_ROLES],
      group: "Emergency Egress",
      description: "What the fixture does in an emergency: luminaire, emergency heads (light the floor on power failure only) or exit sign (lights no floor). Unset, it is read from the fixture's name.",
    },
    {
      key: PHOTOMETRIC_PARAM_KEYS.lld,
      label: "Lamp lumen depreciation (LLD)",
      classes: ["mep.lighting_fixture"],
      valueType: "quantity",
      kind: "ratio",
      unit: "1",
      group: "Photometrics",
      description: "Lamp lumen depreciation factor (default 0.90 for LED).",
    },
    {
      key: PHOTOMETRIC_PARAM_KEYS.ldd,
      label: "Luminaire dirt depreciation (LDD)",
      classes: ["mep.lighting_fixture"],
      valueType: "quantity",
      kind: "ratio",
      unit: "1",
      group: "Photometrics",
      description: "Luminaire dirt depreciation factor (default 0.92 clean interior).",
    },
    {
      key: PHOTOMETRIC_PARAM_KEYS.llf,
      label: "Light loss factor (LLF)",
      classes: ["mep.lighting_fixture"],
      valueType: "quantity",
      kind: "ratio",
      unit: "1",
      group: "Photometrics",
      description: "Overall light loss factor override (defaults to LLD * LDD).",
    },
    {
      key: PHOTOMETRIC_PARAM_KEYS.tiltDeg,
      label: "Aim tilt",
      classes: ["mep.lighting_fixture"],
      valueType: "quantity",
      kind: "angle",
      unit: "deg",
      group: "Photometrics",
      description: "Luminaire aiming tilt angle from nadir in degrees.",
    },
  ],
};

/** Catalog record schema for storing custom IES LM-63 photometric profiles once per model. */
export const photometricProfileEntrySchema = z
  .object({
    type: z.literal(PHOTOMETRIC_PROFILE_CATALOG_TYPE),
    name: z.string().trim().min(1).max(80),
    iesText: z.string().min(10).max(65_536).refine((s) => tryParseIesFile(s).ok, {
      message: "iesText must be a valid IES LM-63 photometric file",
    }),
    manufacturer: z.string().trim().max(120).optional(),
    catalogNumber: z.string().trim().max(120).optional(),
    lumens: z.number().finite().positive().optional(),
    watts: z.number().finite().nonnegative().optional(),
  })
  .strict();

export type PhotometricProfileEntry = z.infer<typeof photometricProfileEntrySchema>;

function isPhotometricProfileEntry(entry: CatalogEntry): entry is PhotometricProfileEntry {
  return entry.type === PHOTOMETRIC_PROFILE_CATALOG_TYPE;
}

function findPhotometricProfileUses(elements: Readonly<Record<string, BimElement>>, key: string): readonly CatalogEntryUse[] {
  const uses: CatalogEntryUse[] = [];
  for (const part of elementsOfKind(elements, "part")) {
    const prof = part.values[PHOTOMETRIC_PARAM_KEYS.photometricProfile];
    const ies = part.values[PHOTOMETRIC_PARAM_KEYS.iesFile];
    if (
      (typeof prof === "string" && catalogKey(prof) === key) ||
      (typeof ies === "string" && !looksLikeIesText(ies) && catalogKey(ies) === key)
    ) {
      uses.push({ id: part.id, name: part.mark || part.id });
    }
  }
  return uses;
}

function renamePhotometricProfileUse(el: BimElement, nextName: string): { readonly element: BimElement } | null {
  if (el.kind !== "part") return null;
  const values = { ...el.values };
  let changed = false;
  if (typeof values[PHOTOMETRIC_PARAM_KEYS.photometricProfile] === "string") {
    values[PHOTOMETRIC_PARAM_KEYS.photometricProfile] = nextName;
    changed = true;
  }
  const iesVal = values[PHOTOMETRIC_PARAM_KEYS.iesFile];
  if (typeof iesVal === "string" && !looksLikeIesText(iesVal)) {
    values[PHOTOMETRIC_PARAM_KEYS.iesFile] = nextName;
    changed = true;
  }
  return changed ? { element: { ...el, values } } : null;
}

export const PHOTOMETRIC_PROFILE_CATALOG_ROW: CatalogEntryTypeRow = {
  type: PHOTOMETRIC_PROFILE_CATALOG_TYPE,
  label: "Photometric profile",
  idPrefix: "ies",
  schema: photometricProfileEntrySchema,
  nameOf: (entry) => (isPhotometricProfileEntry(entry as CatalogEntry) ? (entry as PhotometricProfileEntry).name : ""),
  trade: () => "electrical",
  references: {
    plural: "luminaires",
    find: findPhotometricProfileUses,
    rename: renamePhotometricProfileUse,
  },
};

/** Fixture data stays independent of the duration required by a particular check. */
export interface EmergencyRating {
  readonly source: "declared" | "inferred";
  readonly output: "lumens" | "ballast_factor" | "assumed";
  readonly runtimeMin: number | null;
  readonly endFactor: number | null;
}

export type EmergencyEvidenceGap = "source" | "output" | "runtime" | "end_factor";

/** Do not use a circuit label, a typical driver or a preview derate as a rating. */
export function emergencyEvidenceGaps(rating: EmergencyRating, durationMin: number): EmergencyEvidenceGap[] {
  const missing: EmergencyEvidenceGap[] = [];
  if (rating.source !== "declared") missing.push("source");
  if (rating.output === "assumed") missing.push("output");
  if (rating.runtimeMin === null || !Number.isFinite(rating.runtimeMin) || !(durationMin > 0 && rating.runtimeMin >= durationMin)) missing.push("runtime");
  if (rating.endFactor === null || !(rating.endFactor >= 0 && rating.endFactor <= 1)) missing.push("end_factor");
  return missing;
}

/** Resolved luminaire photometric and emergency parameters ready for point-by-point calculations. */
export interface ResolvedLuminairePhotometrics {
  readonly partId: string;
  readonly profileId: string;
  /** A representative web inferred from family and type may only support a preview. */
  readonly inferredProfile: boolean;
  readonly wattBasis: "fixture_parameter" | "ies_header";
  readonly web: IesPhotometricWeb;
  /** Scale applied to web candela to align with luminaire's declared lumens (1.0 if identical). */
  readonly lumenScale: number;
  /** Normal light loss factor (`llf ?? lld * ldd`). */
  readonly llf: number;
  /** Effective lamp/luminaire input watts (from part parameter, type value, or IES file). */
  readonly watts: number;
  /** Rated normal lumens (from part parameter, type value, or IES file). */
  readonly normalLumens: number;
  /** Aiming tilt from nadir in degrees (0 = straight down). */
  readonly tiltDeg: number;
  /** True when this luminaire operates during an emergency/egress power failure. */
  readonly isEmergency: boolean;
  /** Emergency power source mode. */
  readonly emergencyMode: EmergencyMode;
  /** Emergency output multiplier relative to normal output (in [0, 1]). */
  readonly emergencyScale: number;
  readonly emergencyRating: EmergencyRating;
  /** Declared maintained fraction, or the preview factor if missing. */
  readonly endOfDischargeFactor: number;
  /** True when the luminaire's illuminating heads operate ONLY during power failure (e.g. exit/emergency combo flood heads, bug-eye battery units). */
  readonly isEmergencyOnly: boolean;
  /** True when the fixture is a pure illuminated exit sign without floor-illuminating emergency heads. */
  readonly isExitSignOnly: boolean;
  /** An exit legend is present on a sign or a combination unit, independent of head output. */
  readonly hasExitLegend: boolean;
}

/** Look up all custom `photometric_profile` catalog entries in the model keyed by `catalogKey(name)`. */
type IndexedPhotometricProfile = PhotometricProfileEntry & { readonly recordId?: string; readonly recordVersion?: number };

export function indexPhotometricCatalog(model: ModelState): ReadonlyMap<string, IndexedPhotometricProfile> {
  const map = new Map<string, IndexedPhotometricProfile>();
  for (const el of elementsOfKind(model.elements, "service_catalog")) {
    if (isPhotometricProfileEntry(el.entry)) {
      map.set(catalogKey(el.entry.name), { ...el.entry, recordId: el.id, recordVersion: el.version });
    }
  }
  return map;
}

const LIGHTING_INVERTER_TYPE = /\b(?:emergency[- ]+lighting|lighting|emergency)[- ]+inverter\b/gi;

/** A grid-tied PV inverter, for example, does not establish an emergency supply. */
export function isLightingInverterType(definition: PartTypeDefinition): boolean {
  return definition.category === "electrical_equipment" &&
    `${definition.familyName} ${definition.typeName}`.search(LIGHTING_INVERTER_TYPE) !== -1;
}

/**
 * Only a direct electrical branch from a lighting inverter can identify the
 * source of an already emergency-backed fixture. A mark such as INV-1 or a
 * circuit note alone is ambiguous. Use electrical.emergency_mode for those.
 * Walk the part's connector index so one Inspector edit needs no model scan.
 */
export function hasLightingInverterSupply(
  elements: ModelState["elements"],
  part: PartInstance,
  onMissing?: (id: string) => never,
): boolean {
  for (const id of Object.values(part.served ?? {})) {
    const link = elements[id];
    if (!link) onMissing?.(id);
    if (link?.kind !== "service_link" || linkAdapterId(link) !== "electrical" || link.role !== "branch") continue;
    const source = elements[link.source.elementId];
    if (!source) onMissing?.(link.source.elementId);
    if (source?.kind !== "part") continue;
    const pt = elements[source.typeId];
    if (!pt) onMissing?.(source.typeId);
    if (pt?.kind === "part_type" && isLightingInverterType(pt.definition)) return true;
  }
  return false;
}

/**
 * The `electrical.emergency_mode` to write when a fixture is turned into
 * emergency lighting, for example by a wiring-only change to switched. A power
 * source stated on the instance is kept. Anything else is left unspecified
 * (null): a type-level source still shows through, and with no stated source
 * the calc infers one (the lighting inverter on the fixture's branch, an
 * emergency circuit, or else a battery pack) for display only. An inferred
 * source never earns egress credit, so a wiring edit cannot turn the battery
 * guess into a declaration. The editor and the script kit both call this, so
 * they write the same value. A caller with a partial model still checks the
 * supply, because the circuit decides what the calc infers and a missing
 * source must be read rather than guessed.
 */
export function emergencyModeOnEnable(
  elements: ModelState["elements"] | undefined,
  part: PartInstance,
  _type: PartTypeDefinition | null | undefined,
  onMissing?: (id: string) => never,
): string | null {
  const v = part.values[PHOTOMETRIC_PARAM_KEYS.emergencyMode];
  if (v === "generator_circuit" || v === "inverter" || v === "battery_pack") return v;
  if (elements) hasLightingInverterSupply(elements, part, onMissing);
  return null;
}

/** Find element IDs of parts connected to an emergency or life-safety electrical circuit/panel. */
export function findEmergencyCircuitParts(model: ModelState): ReadonlySet<string> {
  const emergencyPanels = new Set<string>();
  const emergencyRegex = /\b(em|emerg|emergency|life[- ]?safety|egress|ls)\b/i;

  for (const part of elementsOfKind(model.elements, "part")) {
    const pt = model.elements[part.typeId];
    if (pt?.kind !== "part_type" || pt.definition.category !== "electrical_equipment") continue;
    // The source type alone cannot designate a load as emergency lighting.
    // Keep independent panel and circuit indications, including an EM mark.
    const typeLabel = `${pt.definition.familyName} ${pt.definition.typeName}`;
    if (emergencyRegex.test(part.mark ?? "") || emergencyRegex.test(typeLabel.replace(LIGHTING_INVERTER_TYPE, " "))) {
      emergencyPanels.add(part.id);
    }
  }

  const emergencyParts = new Set<string>();
  for (const link of elementsOfKind(model.elements, "service_link")) {
    if (linkAdapterId(link) !== "electrical" || link.role !== "branch") continue;
    const srcId = link.source.elementId;
    const isEmergencyLink =
      emergencyRegex.test(link.description ?? "") ||
      emergencyPanels.has(srcId);
    if (isEmergencyLink) {
      for (const m of link.members) emergencyParts.add(m.elementId);
    }
  }
  return emergencyParts;
}

function readNum(part: PartInstance, def: PartTypeDefinition, ...keys: string[]): number | undefined {
  for (const key of keys) {
    const iv = part.values[key];
    if (typeof iv === "number" && Number.isFinite(iv)) return iv;
    const tv = def.typeValues[key];
    if (typeof tv === "number" && Number.isFinite(tv)) return tv;
  }
  return undefined;
}

function readStr(part: PartInstance, def: PartTypeDefinition, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const iv = part.values[key];
    if (typeof iv === "string" && iv.trim().length > 0) return iv;
    const tv = def.typeValues[key];
    if (typeof tv === "string" && tv.trim().length > 0) return tv;
  }
  return undefined;
}

function readBool(part: PartInstance, def: PartTypeDefinition, ...keys: string[]): boolean | undefined {
  for (const key of keys) {
    const iv = part.values[key];
    if (typeof iv === "boolean") return iv;
    const tv = def.typeValues[key];
    if (typeof tv === "boolean") return tv;
  }
  return undefined;
}

type SourceProblem = "malformed_inline" | "unresolved_profile_name" | "no_authored_source" | "external_tilt_unavailable";

type SourceKind = "inline_ies" | "catalog_ies" | "named_builtin" | "inferred_builtin";
type SourceField = "ies_file" | "photometric_profile";
type ProfileTrace = (source: SourceKind, text: string, field?: SourceField, catalog?: IndexedPhotometricProfile) => void;

function resolveProfileWeb(
  iesField: string | undefined,
  profileField: string | undefined,
  def: PartTypeDefinition,
  catalog: ReadonlyMap<string, IndexedPhotometricProfile>,
  trace?: { readonly source: ProfileTrace; readonly problem: (problem: SourceProblem) => void },
): { readonly profileId: string; readonly web: IesPhotometricWeb; readonly customText: boolean; readonly inferred?: true } {
  // 1. Inline IES LM-63 payload on electrical.ies_file (or bare ies_file)
  if (iesField && looksLikeIesText(iesField)) {
    const parsed = tryParseIesFile(iesField);
    if (parsed.ok) {
      trace?.source("inline_ies", iesField, "ies_file");
      return {
        profileId: parsed.web.metadata.lumcat ?? parsed.web.metadata.test ?? "custom_ies",
        web: parsed.web,
        customText: true,
      };
    }
    trace?.problem("malformed_inline");
  }

  // 2. Named profile on electrical.photometric_profile or electrical.ies_file -> catalog first, then built-in.
  for (const [field, name] of [["photometric_profile", profileField], ["ies_file", iesField]] as const) {
    if (!name || name.trim().length === 0) continue;
    if (looksLikeIesText(name)) {
      if (field === "photometric_profile") trace?.problem("unresolved_profile_name");
      continue;
    }
    const cat = catalog.get(catalogKey(name));
    if (cat) {
      const web = cachedParseIesFile(cat.iesText);
      trace?.source("catalog_ies", cat.iesText, field, cat);
      return { profileId: cat.name, web, customText: true };
    }
    const builtin = builtinIesProfile(name.trim());
    if (builtin) {
      trace?.source("named_builtin", builtin.iesText, field);
      return { profileId: builtin.id, web: builtinIesWeb(builtin.id), customText: false };
    }
    trace?.problem("unresolved_profile_name");
  }

  // 3. Infer representative built-in profile from luminaire family/type name.
  const inferred = inferBuiltinIesId(def.familyName, def.typeName);
  if (!iesField && !profileField) trace?.problem("no_authored_source");
  if (trace) trace.source("inferred_builtin", builtinIesProfile(inferred)!.iesText);
  return { profileId: inferred, inferred: true, web: builtinIesWeb(inferred), customText: false };
}

function fixtureProfileInputs(part: PartInstance, def: PartTypeDefinition) {
  return {
    ies: readStr(part, def, PHOTOMETRIC_PARAM_KEYS.iesFile, "ies_file"),
    profile: readStr(part, def, PHOTOMETRIC_PARAM_KEYS.photometricProfile, "photometric_profile"),
  };
}

function normalRatings(part: PartInstance, def: PartTypeDefinition, web: IesPhotometricWeb, customText: boolean) {
  const declaredLumens = readNum(part, def, "lumens");
  const webLumens = web.totalLumens > 0 ? web.totalLumens : 1000;
  // Preserve custom candela; only a built-in can be scaled by an authored lumens field.
  const overrideLumens = !customText && declaredLumens !== undefined && declaredLumens > 0;
  const declaredWatts = readNum(part, def, "watts", "load_w", "input_watts");
  const overrideWatts = declaredWatts !== undefined && declaredWatts >= 0;
  return {
    normalLumens: overrideLumens ? declaredLumens : webLumens,
    lumenScale: overrideLumens ? declaredLumens / webLumens : 1,
    watts: overrideWatts ? declaredWatts : web.inputWatts,
    lumenBasis: overrideLumens ? "fixture_parameter" : web.totalLumens > 0 ? "ies_web" : "representative_default",
    wattBasis: overrideWatts ? "fixture_parameter" : "ies_header",
  } as const;
}

/** Show the same field precedence the resolver used without copying its string value. */
function authoredSourceField(part: PartInstance, def: PartTypeDefinition, field: SourceField) {
  const canonical = field === "ies_file" ? PHOTOMETRIC_PARAM_KEYS.iesFile : PHOTOMETRIC_PARAM_KEYS.photometricProfile;
  for (const key of [canonical, field]) {
    const value = part.values[key];
    if (typeof value === "string" && value.trim()) return { key, owner: "instance" } as const;
    const typeValue = def.typeValues[key];
    if (typeof typeValue === "string" && typeValue.trim()) return { key, owner: "type" } as const;
  }
  return undefined;
}

/** Bounded review of the distribution the existing resolver actually chose. No LM-63 text or metadata is emitted. */
export function reviewSelectedLuminaireSources(model: ModelState, fixtureIds: readonly string[]) {
  const catalog = indexPhotometricCatalog(model);
  const items = [...new Set(fixtureIds)].map((fixtureId) => {
    const fixture = model.elements[fixtureId];
    if (!fixture) return { fixtureId, status: "fixture_unread_or_missing" } as const;
    if (fixture.kind !== "part") return { fixtureId, status: "not_a_luminaire" } as const;
    const type = model.elements[fixture.typeId];
    if (type?.kind !== "part_type") return { fixtureId, status: "type_unread_or_missing", typeId: fixture.typeId } as const;
    if (type.definition.category !== "lighting_fixture") return { fixtureId, status: "not_a_luminaire" } as const;

    const def = type.definition;
    const inputs = fixtureProfileInputs(fixture, def);
    const problems = new Set<SourceProblem>();
    let source: { kind: SourceKind; digest: string; field?: SourceField; authoredField?: ReturnType<typeof authoredSourceField>; catalogRecord?: { id: string; version: number } } | undefined;
    let resolved: ReturnType<typeof resolveProfileWeb>;
    try {
      resolved = resolveProfileWeb(inputs.ies, inputs.profile, def, catalog, {
        source(kind, text, field, record) {
          source = { kind, digest: `sha256:${sha256HexOf(text)}`, ...(field ? { field, authoredField: authoredSourceField(fixture, def, field) } : {}),
            ...(record?.recordId !== undefined && record.recordVersion !== undefined
              ? { catalogRecord: { id: record.recordId, version: record.recordVersion } } : {}) };
        },
        problem(p) { problems.add(p); },
      });
    } catch {
      return { fixtureId, status: "unreadable_catalog_distribution", typeId: type.id } as const;
    }
    if (resolved.web.tiltMode === "FILE") problems.add("external_tilt_unavailable");
    const angleKey = PHOTOMETRIC_PARAM_KEYS.tiltDeg;
    const aim = readNum(fixture, def, angleKey);
    return {
      status: "resolved_for_calculation", fixtureId, fixtureVersion: fixture.version, typeId: type.id, typeVersion: type.version,
      source, problems: [...problems],
      distribution: { standard: resolved.web.standard, photometricType: resolved.web.photometricType, tiltMode: resolved.web.tiltMode },
      aiming: { rotationDeg: fixture.rotationDeg ?? 0, tiltDeg: aim ?? 0,
        tiltBasis: aim === undefined ? "default" : Number.isFinite(fixture.values[angleKey]) ? "instance" : "type" },
      ratings: { ...normalRatings(fixture, def, resolved.web, resolved.customText), lumenUnit: "lm", wattUnit: "W" },
    } as const;
  });
  return { modelId: model.modelId, revision: model.revision, scope: "selected_native_fixtures", items } as const;
}

/** Resolve photometric web, LLF, wattage, and emergency egress behavior for a placed lighting fixture. */
export function resolveLuminairePhotometrics(
  model: ModelState,
  part: PartInstance,
  def: PartTypeDefinition,
  catalog?: ReadonlyMap<string, PhotometricProfileEntry>,
  emergencyCircuitParts?: ReadonlySet<string>,
  battery90MinDerate = DEFAULT_BATTERY_90MIN_DERATE,
): ResolvedLuminairePhotometrics {
  const cat = catalog ?? indexPhotometricCatalog(model);
  const emParts = emergencyCircuitParts ?? findEmergencyCircuitParts(model);

  const inputs = fixtureProfileInputs(part, def);
  const { profileId, web, customText, inferred } = resolveProfileWeb(inputs.ies, inputs.profile, def, cat);
  const { normalLumens, lumenScale, watts, wattBasis } = normalRatings(part, def, web, customText);

  const lld = readNum(part, def, PHOTOMETRIC_PARAM_KEYS.lld) ?? DEFAULT_LLD;
  const ldd = readNum(part, def, PHOTOMETRIC_PARAM_KEYS.ldd) ?? DEFAULT_LDD;
  const explicitLlf = readNum(part, def, PHOTOMETRIC_PARAM_KEYS.llf);
  const llf = Math.max(0.05, Math.min(1.5, explicitLlf ?? lld * ldd));

  const tiltDeg = readNum(part, def, PHOTOMETRIC_PARAM_KEYS.tiltDeg) ?? 0;

  // Emergency mode resolution:
  // 1. Explicit electrical.emergency_mode power source ("battery_pack" | "generator_circuit" | "inverter")
  // 2. Any explicit emergency indicator set on the fixture: control-wiring `emergency_mode` ("unswitched" | "switched"),
  //    `emergency: true`, or `electrical.egress_fixture: true` — so toggling emergency in PartInspector or Controls
  //    ALWAYS activates emergency lighting even if `electrical.emergency_mode` still held a prior `"none"` default.
  // 3. Connected to an emergency / life-safety circuit or panel (unless explicitly forced off on the instance).
  // In 2 and 3 a fixture fed from an inverter runs on the inverter, not on a battery pack or a generator.
  const instancePackEm = part.values?.[PHOTOMETRIC_PARAM_KEYS.emergencyMode];
  const packEmModeRaw = readStr(part, def, PHOTOMETRIC_PARAM_KEYS.emergencyMode);
  const ctrlEmModeRaw = readStr(part, def, ELECTRICAL_CONTROL_ZONE_PARAM_KEYS.emergencyMode) ?? readStr(part, def, "emergency_mode");
  const legacyEmFlag = readBool(part, def, "emergency");
  const egressFlag = readBool(part, def, PHOTOMETRIC_PARAM_KEYS.egressFixture);
  const onEmCircuit = emParts.has(part.id);
  const onInverter = hasLightingInverterSupply(model.elements, part);

  let emergencyMode: EmergencyMode = "none";
  if (packEmModeRaw === "battery_pack" || packEmModeRaw === "generator_circuit" || packEmModeRaw === "inverter") {
    emergencyMode = packEmModeRaw;
  } else if (ctrlEmModeRaw === "unswitched" || ctrlEmModeRaw === "switched" || legacyEmFlag === true || egressFlag === true) {
    emergencyMode = onInverter ? "inverter" : onEmCircuit ? "generator_circuit" : "battery_pack";
  } else if (instancePackEm === "none" || packEmModeRaw === "none") {
    emergencyMode = "none";
  } else if (onEmCircuit) {
    emergencyMode = onInverter ? "inverter" : "generator_circuit";
  }

  const isEmergency = emergencyMode !== "none";

  // An invalid override cannot silently borrow evidence from a type or a lower-priority field.
  const declared = (key: string) => part.values[key] ?? def.typeValues[key];
  const runtime = declared(PHOTOMETRIC_PARAM_KEYS.emergencyRuntimeMin);
  const factor = declared(PHOTOMETRIC_PARAM_KEYS.emergencyEndFactor);
  const rawLumens = declared(PHOTOMETRIC_PARAM_KEYS.emergencyLumens);
  const rawBallast = declared(PHOTOMETRIC_PARAM_KEYS.emergencyBallastFactor);
  const emergencyRating: EmergencyRating = {
    source: isEmergency && declared(PHOTOMETRIC_PARAM_KEYS.emergencyMode) === emergencyMode ? "declared" : "inferred",
    output: typeof rawLumens === "number" && Number.isFinite(rawLumens) && rawLumens >= 0 ? "lumens"
      : rawLumens == null && typeof rawBallast === "number" && rawBallast >= 0 && rawBallast <= 1 ? "ballast_factor" : "assumed",
    runtimeMin: typeof runtime === "number" && Number.isFinite(runtime) && runtime > 0 ? runtime : null,
    endFactor: typeof factor === "number" && factor >= 0 && factor <= 1 ? factor : null,
  };

  // Emergency luminous output scaling
  let emergencyScale = 0;
  if (isEmergency) {
    const emLumens = readNum(part, def, PHOTOMETRIC_PARAM_KEYS.emergencyLumens);
    const emBallast = readNum(part, def, PHOTOMETRIC_PARAM_KEYS.emergencyBallastFactor);
    if (emLumens !== undefined && emLumens >= 0) {
      emergencyScale = normalLumens > 0 ? emLumens / normalLumens : 0;
    } else if (emBallast !== undefined && emBallast >= 0 && emBallast <= 1) {
      emergencyScale = emBallast;
    } else if (emergencyMode === "generator_circuit" || emergencyMode === "inverter") {
      emergencyScale = 1.0;
    } else if (profileId === "exit_combo_wall_pack") {
      // Dedicated exit/emergency combo unit outputs 100% of its rated emergency head lumens on battery
      emergencyScale = 1.0;
    } else {
      // Standard integral 10W LED emergency battery pack (~1,400 lm, capped at 100% of fixture output)
      emergencyScale = Math.min(1.0, DEFAULT_BATTERY_EMERGENCY_LUMENS / Math.max(1, normalLumens));
    }
  }

  const endOfDischargeFactor = emergencyRating.endFactor ?? (emergencyMode === "battery_pack" ? Math.max(0.1, Math.min(1, battery90MinDerate)) : 1.0);

  const fullLabel = `${def.familyName} ${def.typeName}`.toLowerCase();
  const explicitEmLumens = readNum(part, def, PHOTOMETRIC_PARAM_KEYS.emergencyLumens);
  const explicitComboProfile = inputs.profile?.trim() === "exit_combo_wall_pack";
  const looksLikeCombo =
    explicitComboProfile ||
    /\b(combo|bug[- ]?eye|emergency[- ]?only|dual\s*head)\b/i.test(fullLabel);
  const looksLikePureExitSign =
    /\bexit\s*sign\b/i.test(fullLabel) &&
    !looksLikeCombo &&
    !(explicitEmLumens !== undefined && explicitEmLumens > 0);
  // A stated role wins over the name: a sign named "EX1" or given the combo profile is still only a sign.
  const roleRaw = readStr(part, def, PHOTOMETRIC_PARAM_KEYS.emergencyRole);
  const role = (EMERGENCY_ROLES as readonly string[]).includes(roleRaw ?? "") ? (roleRaw as EmergencyRole) : null;
  const isExitSignOnly = role ? role === "exit_sign" : looksLikePureExitSign;
  const isEmergencyOnly = role ? role === "emergency_heads" : !isExitSignOnly && looksLikeCombo;

  return {
    partId: part.id,
    profileId,
    inferredProfile: inferred === true,
    wattBasis,
    web,
    lumenScale,
    llf,
    watts,
    normalLumens,
    tiltDeg,
    isEmergency,
    emergencyMode,
    emergencyRating,
    emergencyScale: isExitSignOnly ? 0 : emergencyScale,
    endOfDischargeFactor,
    isEmergencyOnly,
    isExitSignOnly,
    hasExitLegend: isExitSignOnly || (isEmergencyOnly && (explicitComboProfile || profileId === "exit_combo_wall_pack")),
  };
}
