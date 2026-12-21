import { scriptManifestSchema, valueIssues, type ScriptKind, type ScriptManifest, type ScriptParameter, type ScriptPreset, type ScriptReads, type ScriptValue } from "@permitzip/bim-library";
import { formatBearingDms, formatSlopeRatio, measure, measureIn, parseMeasure, PROFILE_METRIC_MM, PROFILE_US_FEET_INCHES, readDurationText, type BearingDmsFormatOptions, type DurationReading, type Kind, type Measure, type SlopeRatioFormatOptions, type UnitCode } from "@permitzip/bim-units";
import type { ScriptContext } from "./context";
import type { ScriptResult } from "./output";
import type { WorkNotes } from "./provenance";

/**
 * `defineScript` (round 11 X11; SCRIPTING-PROPOSAL §5.1): a script's
 * manifest (kind, typed parameters, presets, what it reads) and its `run`.
 * The manifest is the library `script` item's, so any host can draw a form
 * from it. Quantities use the shared unit library: a script reads
 * `values.spacing` as a `Measure` and never meets a bare number with no unit.
 */

/** Quantities in the units people write: `units.ft(12)`, `units.ftUS(100)`, `units.in(18)`. */
export const units = {
  mm: (v: number): Measure => measure("length", v, "mm"),
  m: (v: number): Measure => measure("length", v, "m"),
  in: (v: number): Measure => measure("length", v, "in"),
  ft: (v: number): Measure => measure("length", v, "ft"),
  /** US survey feet (exact 1200/3937 m). */
  ftUS: (v: number): Measure => measure("length", v, "ftUS"),
  /** Acre-feet (stormwater / detention storage volume). */
  acFt: (v: number): Measure => measure("volume", v, "ac_ft"),
  of: (kind: Kind, value: number, unit: UnitCode): Measure => measure(kind, value, unit),
  /** Read displayed text, including the thousands separators used by the selected profile. */
  parse(text: string, kind: Kind, unitSystem: "imperial" | "metric"): Measure {
    if (unitSystem !== "imperial" && unitSystem !== "metric") throw new ScriptDefinitionError('Choose "imperial" or "metric" to read a quantity.');
    return parseMeasure(text, kind, unitSystem === "metric" ? PROFILE_METRIC_MM : PROFILE_US_FEET_INCHES);
  },
  /** A measure's value in a unit (`units.in_(m, "mm")`). */
  in_: (m: Measure, unit: UnitCode): number => measureIn(m, unit),
  /** Formats a rise/run slope as `H:V` (e.g. `0.25` -> `"4:1"`). */
  formatSlopeRatio: (slope: number, opts?: SlopeRatioFormatOptions): string => formatSlopeRatio(slope, opts),
  /** Formats an azimuth in degrees clockwise from north as a quadrant DMS bearing (e.g. `N 88°14'22" E`). */
  formatBearingDms: (azimuthDeg: number, opts?: BearingDmsFormatOptions): string => formatBearingDms(azimuthDeg, opts),
  /** A written duration ("60 min", "1 h", "1-hour") in minutes, keeping the text; a bare number reads as `no_unit`, never guessed. */
  duration: (value: unknown): DurationReading => readDurationText(value),
};

type Bound = Measure | number;

/** A parameter as a script declares it: the stored shape, with quantity bounds given as measures. */
export type ParameterDecl =
  | (Omit<Extract<ScriptParameter, { type: "quantity" }>, "default" | "min" | "max"> & { readonly default?: Bound; readonly min?: Bound; readonly max?: Bound })
  | Exclude<ScriptParameter, { type: "quantity" }>;

export type ParameterDecls = Readonly<Record<string, ParameterDecl>>;

/** What `run` receives for each parameter. */
export type ValueOf<P extends ParameterDecl> = P extends { type: "quantity" } ? Measure : P extends { type: "number" } ? number : P extends { type: "boolean" } ? boolean : string;
export type ValuesOf<P extends ParameterDecls> = { readonly [K in keyof P]: ValueOf<P[K]> };

export interface ScriptSpec<P extends ParameterDecls = Record<string, never>> {
  readonly kind: ScriptKind;
  readonly reads?: ScriptReads;
  readonly parameters?: P;
  readonly presets?: readonly ScriptPreset[];
  /** Optional default two-layer provenance notes for runs of this script (`privateNote` is saved on the run's change note, as `ctx.note` does). */
  readonly notes?: WorkNotes;
  run(ctx: ScriptContext, values: ValuesOf<P>): ScriptResult | Promise<ScriptResult>;
}

/** A defined script: its stored manifest and its run over stored (SI) values. */
export interface ScriptDefinition {
  readonly manifest: ScriptManifest;
  readonly notes?: WorkNotes;
  /** `values` as stored (quantities in SI), already checked against the manifest. */
  runWith(ctx: ScriptContext, values: Readonly<Record<string, ScriptValue>>): ScriptResult | Promise<ScriptResult>;
}

export class ScriptDefinitionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScriptDefinitionError";
  }
}

function si(name: string, decl: Extract<ParameterDecl, { type: "quantity" }>, b: Bound | undefined): number | undefined {
  if (b === undefined || typeof b === "number") return b;
  if (b.kind !== decl.kind) throw new ScriptDefinitionError(`Parameter ${name} is a ${decl.kind}, and one of its bounds is a ${b.kind}.`);
  return b.value;
}

function storedParameter(name: string, decl: ParameterDecl): ScriptParameter {
  if (decl.type !== "quantity") return decl;
  const { default: d, min, max, ...rest } = decl;
  const out: ScriptParameter = { ...rest };
  const dv = si(name, decl, d);
  const minv = si(name, decl, min);
  const maxv = si(name, decl, max);
  return { ...out, ...(dv !== undefined ? { default: dv } : {}), ...(minv !== undefined ? { min: minv } : {}), ...(maxv !== undefined ? { max: maxv } : {}) };
}

/** The parameter types a manifest takes (`text` for words; there is no `string`). */
const PARAMETER_TYPES = ["quantity", "number", "choice", "boolean", "text", "part_type"] as const;

/** What a script's `defineScript({ kind, parameters, presets, reads })` declares, before it is checked. */
export interface ScriptManifestSpec {
  readonly kind?: unknown;
  readonly parameters?: unknown;
  readonly presets?: unknown;
  readonly reads?: unknown;
}

/** One problem with a declared manifest: where it is (`parameters.width.label`) and the words. */
export interface ScriptManifestIssue {
  readonly path: readonly PropertyKey[];
  readonly words: string;
}

export type ScriptManifestCheck =
  | { readonly ok: true; readonly manifest: ScriptManifest }
  | { readonly ok: false; readonly message: string; readonly issues: readonly ScriptManifestIssue[] };

function valueAt(root: unknown, path: readonly PropertyKey[]): unknown {
  let at = root;
  for (const k of path) at = at !== null && typeof at === "object" ? (at as Record<PropertyKey, unknown>)[k] : undefined;
  return at;
}

function shownValue(v: unknown): string {
  if (typeof v === "string") return JSON.stringify(v.length > 60 ? `${v.slice(0, 60)}…` : v);
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return "";
}

/** One schema issue in words a script author can act on; the common mistakes say the fix. */
function manifestIssueWords(root: unknown, issue: { readonly path: readonly PropertyKey[]; readonly message: string }): string {
  const path = issue.path;
  const where = path.map(String).join(".") || "(top)";
  const at = valueAt(root, path);
  if (path[0] === "parameters" && path.length >= 2) {
    const param = valueAt(root, path.slice(0, 2));
    const field = path[2];
    if (field === "type" || (path.length === 2 && param !== null && typeof param === "object" && !(PARAMETER_TYPES as readonly unknown[]).includes((param as { type?: unknown }).type))) {
      const got = (param as { type?: unknown } | null)?.type;
      const hint = got === "string" ? ' Use type: "text" for words.' : got === "integer" || got === "float" ? ' Use type: "number" (integer: true for whole numbers).' : got === "enum" || got === "select" ? ' Use type: "choice" with choices: [{ value, label }].' : got === "bool" ? ' Use type: "boolean".' : "";
      // The type decides which fields the rest is checked against, so a missing label is said now rather than in the next run.
      const label = param !== null && typeof param === "object" && typeof (param as { label?: unknown }).label !== "string" ? ' It also needs a label, the words a form shows (label: "Width").' : "";
      return `${path.slice(0, 2).map(String).join(".")}.type is ${got === undefined ? "missing" : shownValue(got) || "not a type"}; a parameter's type is one of ${PARAMETER_TYPES.join(", ")}.${hint}${label}`;
    }
    if (field === "label" && at === undefined) return `${where} is missing: every parameter needs a label, the words a form shows (label: "Width").`;
    if (field === "choices" && path.length === 4 && typeof at === "string") return `${where} is ${shownValue(at)}; each choice is an object with a value and a label: { value: ${shownValue(at)}, label: ${shownValue(at)} }.`;
  }
  const shown = shownValue(at);
  return `${where}${shown ? ` ${shown}` : ""} ${issue.message}`;
}

/**
 * The manifest a script declares, checked the one way every caller checks it:
 * `defineScript` (so a run stops with these words) and the static check
 * before a run (`scriptPreflight`, behind bim_check_output) both call this.
 * Quantity bounds may be measures; they are stored in SI.
 */
export function checkScriptManifest(spec: ScriptManifestSpec): ScriptManifestCheck {
  const rawParams = spec.parameters ?? {};
  if (typeof rawParams !== "object" || rawParams === null || Array.isArray(rawParams)) {
    const message = `defineScript parameters must be an object (got ${Array.isArray(rawParams) ? "an array" : rawParams === null ? "null" : typeof rawParams}).`;
    return { ok: false, message, issues: [{ path: ["parameters"], words: message }] };
  }
  const parameters: Record<string, unknown> = {};
  for (const [name, decl] of Object.entries(rawParams as Record<string, unknown>)) {
    try {
      parameters[name] = decl !== null && typeof decl === "object" && (decl as { type?: unknown }).type === "quantity" ? storedParameter(name, decl as ParameterDecl) : decl;
    } catch (err) {
      if (!(err instanceof ScriptDefinitionError)) throw err;
      return { ok: false, message: err.message, issues: [{ path: ["parameters", name], words: err.message }] };
    }
  }
  const declared = { kind: spec.kind, parameters, presets: spec.presets ?? [], reads: spec.reads ?? {} };
  const parsed = scriptManifestSchema.safeParse(declared);
  if (parsed.success) return { ok: true, manifest: parsed.data };
  // One line per field: a union reports each of its branches, and the first says enough.
  const seen = new Set<string>();
  const issues: ScriptManifestIssue[] = [];
  for (const i of parsed.error.issues) {
    const words = manifestIssueWords(declared, i);
    const key = i.path[0] === "parameters" && (i.path[2] === "type" || i.path.length === 2) ? `type:${String(i.path[1])}` : words;
    if (seen.has(key)) continue;
    seen.add(key);
    issues.push({ path: i.path, words });
  }
  return { ok: false, message: `This script's manifest isn't valid: ${issues.map((i) => i.words.replace(/\.$/, "")).join("; ")}.`, issues };
}

export function defineScript<P extends ParameterDecls = Record<string, never>>(spec: ScriptSpec<P>): ScriptDefinition {
  if (!spec || typeof spec !== "object" || Array.isArray(spec)) {
    throw new ScriptDefinitionError(
      `defineScript expects an object { kind: "part" | "layout" | "route", reads?, parameters?, run(ctx, values) }, got ${spec === null ? "null" : typeof spec}.`,
    );
  }
  if (typeof spec.run !== "function") {
    throw new ScriptDefinitionError(`defineScript needs a run(ctx, values) function.`);
  }
  const checked = checkScriptManifest(spec);
  if (!checked.ok) throw new ScriptDefinitionError(checked.message);
  const manifest = checked.manifest;
  return {
    manifest,
    ...(spec.notes ? { notes: spec.notes } : {}),
    runWith(ctx, values) {
      const typed: Record<string, ScriptValue | Measure> = {};
      for (const [name, p] of Object.entries(manifest.parameters)) {
        const v = values[name];
        if (v === undefined) continue;
        typed[name] = p.type === "quantity" && typeof v === "number" ? { kind: p.kind, value: v } : v;
      }
      // The typed record is exactly ValuesOf<P> by construction from the same manifest.
      return spec.run(ctx, typed as ValuesOf<P>);
    },
  };
}

/**
 * The values a run uses, as stored: the preset's over the defaults, the
 * given ones over both. Refuses an unknown name, a missing required value
 * or one out of range, in words. Quantities may be given as measures.
 */
export function resolveValues(manifest: ScriptManifest, given: Readonly<Record<string, ScriptValue | Measure>> = {}, presetId?: string): Record<string, ScriptValue> {
  const preset = presetId === undefined ? undefined : manifest.presets.find((p) => p.id === presetId);
  if (presetId !== undefined && !preset) throw new ScriptDefinitionError(`This script has no preset "${presetId}" (it has ${manifest.presets.map((p) => p.id).join(", ") || "none"}).`);
  const out: Record<string, ScriptValue> = {};
  for (const name of Object.keys(given)) if (!manifest.parameters[name]) throw new ScriptDefinitionError(`This script has no parameter "${name}" (it has ${Object.keys(manifest.parameters).join(", ") || "none"}).`);
  for (const [name, p] of Object.entries(manifest.parameters)) {
    const raw = given[name] ?? preset?.values[name] ?? ("default" in p ? p.default : undefined);
    if (raw === undefined) {
      if (p.type === "boolean") out[name] = false;
      else throw new ScriptDefinitionError(`${p.label} (${name}) needs a value: it has no default.`);
      continue;
    }
    let value: ScriptValue;
    if (typeof raw === "object") {
      if (p.type !== "quantity") throw new ScriptDefinitionError(`${p.label} (${name}) isn't a quantity, so it can't take a measure.`);
      if (raw.kind !== p.kind) throw new ScriptDefinitionError(`${p.label} (${name}) is a ${p.kind}; the value given is a ${raw.kind}.`);
      value = raw.value;
    } else value = raw;
    const issues = valueIssues(p, value);
    if (issues[0]) throw new ScriptDefinitionError(`${p.label} (${name}) ${issues[0]}`);
    out[name] = value;
  }
  return out;
}
