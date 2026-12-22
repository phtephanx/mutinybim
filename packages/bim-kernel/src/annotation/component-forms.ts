import { DEFAULT_UNIT_SYSTEM, fineLengthText, lengthText, type UnitSystem } from "../display-units";
import { defineExtensionPoint } from "../packs/contract";
import { activePackSet } from "../packs/scope";
import type { ComponentPlacement, Symbol2D, SymbolPrim } from "./detailing";

/**
 * Parametric detail components (`kernel.component_form` v1).
 *
 * A detail component is a symbol row: unit-box strokes scaled to the size it
 * is placed at. Some components also depend on a choice the drafter makes per
 * placement: a nominal size that sets a diameter, how many of something to
 * draw, whether a flag is shown, a short text. A pack says which choices a
 * component takes (its options, as data) and how it draws for them (`draw`),
 * keyed by the symbol id it shapes.
 *
 * The symbol row stays the component's default form, so a reader from before
 * options, or a host without the pack, still draws the default. A placement
 * stores only the options it sets (`ComponentPlacement.options`); writers
 * check them against the row here and refuse, in words, a name or value the
 * component does not take. The kernel names no trade: what the options mean is
 * the contributing pack's business.
 */

/** Feature a peer advertises when it reads and draws `ComponentPlacement.options`. */
export const DRAFTING_COMPONENT_OPTIONS_FEATURE = "drafting:component_options";

export type ComponentOptionValue = string | number | boolean;
export type ComponentOptions = Readonly<Record<string, ComponentOptionValue>>;

interface OptionBase {
  /** The key a placement stores (`camelCase`). */
  readonly name: string;
  /** What a drafter calls it. */
  readonly label: string;
  readonly help?: string;
}

/** One option a parametric component takes. A `length` is stored in millimetres. */
export type ComponentOptionDef =
  | (OptionBase & { readonly kind: "choice"; readonly values: readonly string[]; readonly default: string })
  | (OptionBase & { readonly kind: "count"; readonly min: number; readonly max: number; readonly default: number })
  | (OptionBase & { readonly kind: "length"; readonly minMm: number; readonly maxMm: number; readonly default: number })
  | (OptionBase & { readonly kind: "flag"; readonly default: boolean })
  | (OptionBase & { readonly kind: "text"; readonly maxLength: number; readonly default: string; readonly modelReference?: boolean });

/** A short label drawn with a component, level on paper by default. `at` is in the unit box; `sizeMm` is the paper cap height. */
export interface ComponentLabel {
  readonly at: readonly [number, number];
  readonly text: string;
  readonly sizeMm: number;
  readonly anchor: "start" | "middle" | "end";
  /** Hang the text below `at` instead of sitting on it. */
  readonly below?: boolean;
  /** Follow the projected component axis, reading from the bottom or right of the sheet. */
  readonly orientation?: "along";
  /** Clear hatch and linework behind the letters. */
  readonly mask?: boolean;
  /** Offset in paper mm below the readable baseline, so stacked lines keep their order after a half turn. */
  readonly lineOffsetMm?: number;
}

export interface ComponentSize {
  readonly widthMm: number;
  readonly heightMm: number;
}

/** What a parametric component draws for one set of options at one size. */
export interface ComponentDraft {
  readonly prims: readonly SymbolPrim[];
  readonly labels?: readonly ComponentLabel[];
}

/** Display context only. Stored component options retain their original values. */
export interface ComponentFormContext {
  readonly unitSystem: UnitSystem;
}

export interface ComponentFormDef {
  /** The symbol id this form shapes (a row at `SYMBOL_POINT`). */
  readonly id: string;
  readonly options: readonly ComponentOptionDef[];
  /** Default size for these options; `given` holds the placement's own width or height, if set. Absent: the symbol's size. */
  readonly size?: (options: ComponentOptions, given: { readonly widthMm?: number; readonly heightMm?: number }, context?: ComponentFormContext) => ComponentSize;
  /** The component's strokes (unit box) and labels for these options at this size. Every option is present (defaults filled in). */
  readonly draw: (options: ComponentOptions, size: ComponentSize, context?: ComponentFormContext) => ComponentDraft;
}

export const COMPONENT_FORM_POINT = defineExtensionPoint<ComponentFormDef>({
  id: "kernel.component_form",
  version: 1,
  label: "Parametric detail components",
  idOf: (row) => row.id,
});

const OPTION_NAME = /^[a-z][a-zA-Z0-9]{0,39}$/;
/** Most options one placement may store. */
export const COMPONENT_OPTIONS_MAX = 16;

function formIndex(): ReadonlyMap<string, ComponentFormDef> {
  return activePackSet().memo("kernel.component_form#byId", (set) => new Map(set.items(COMPONENT_FORM_POINT).map((row) => [row.id, row] as const)));
}

/** The parametric form of a detail component, if a pack in force gives it one. */
export function componentFormOf(symbolId: string): ComponentFormDef | null {
  return formIndex().get(symbolId) ?? null;
}

/** A reusable drawing cannot point into its source model. A pack marks the
 * text options that store record IDs. Empty links are ordinary manual symbols. */
export function componentReuseProblem(component: ComponentPlacement): string | null {
  const { options, symbolId } = component;
  const form = componentFormOf(symbolId);
  for (const field of form?.options ?? []) {
    if (field.kind !== "text" || !field.modelReference) continue;
    if (options?.[field.name] ?? field.default) {
      return `"${field.label}" refers to the source model. Use a manual symbol or leave it out of the reusable detail`;
    }
  }
  return null;
}

function describeValue(def: ComponentOptionDef, value: ComponentOptionValue | undefined, units: UnitSystem = DEFAULT_UNIT_SYSTEM): string {
  if (def.kind === "length" && typeof value === "number" && Number.isFinite(value)) return fineLengthText(value, units);
  return JSON.stringify(value);
}

function describeAllowed(def: ComponentOptionDef, units: UnitSystem = DEFAULT_UNIT_SYSTEM): string {
  switch (def.kind) {
    case "choice":
      return `one of ${def.values.join(", ")}`;
    case "count":
      return `a whole number from ${def.min} to ${def.max}`;
    case "length":
      return `a length from ${lengthText(def.minMm, units, { round: "up" })} to ${lengthText(def.maxMm, units, { round: "down" })}`;
    case "flag":
      return "true or false";
    case "text":
      return `text of at most ${def.maxLength} characters`;
  }
}

function valueFits(def: ComponentOptionDef, value: ComponentOptionValue): boolean {
  switch (def.kind) {
    case "choice":
      return typeof value === "string" && def.values.includes(value);
    case "count":
      return typeof value === "number" && Number.isInteger(value) && value >= def.min && value <= def.max;
    case "length":
      return typeof value === "number" && Number.isFinite(value) && value >= def.minMm && value <= def.maxMm;
    case "flag":
      return typeof value === "boolean";
    case "text":
      return typeof value === "string" && value.length <= def.maxLength;
  }
}

/**
 * Why a placement's options don't fit its component, in words; empty when they do.
 * `form` is the component's parametric form (`componentFormOf`), or null when it has none.
 */
export function componentOptionProblems(symbolId: string, form: ComponentFormDef | null, options: ComponentOptions | undefined, units: UnitSystem = DEFAULT_UNIT_SYSTEM): string[] {
  const names = Object.keys(options ?? {});
  if (names.length === 0 || !options) return [];
  if (!form) return [`Detail component "${symbolId}" takes no options; leave options out.`];
  if (names.length > COMPONENT_OPTIONS_MAX) return [`A detail component stores at most ${COMPONENT_OPTIONS_MAX} options; "${symbolId}" was given ${names.length}.`];
  const problems: string[] = [];
  const byName = new Map(form.options.map((d) => [d.name, d] as const));
  for (const name of names) {
    const def = byName.get(name);
    const value = options[name];
    if (!def) {
      problems.push(`Detail component "${symbolId}" has no option "${name}". Its options: ${form.options.map((d) => d.name).join(", ") || "none"}.`);
      continue;
    }
    if (value === undefined || !valueFits(def, value)) problems.push(`Option "${name}" (${def.label}) of "${symbolId}" can't be ${describeValue(def, value, units)}; give ${describeAllowed(def, units)}.`);
  }
  return problems;
}

/** Every option of `form` with the placement's value where it is valid, else the default. Drawing never fails on a stored value a newer pack no longer takes. */
export function resolveComponentOptions(form: ComponentFormDef, options: ComponentOptions | undefined): ComponentOptions {
  const out: Record<string, ComponentOptionValue> = {};
  for (const def of form.options) {
    const value = options?.[def.name];
    out[def.name] = value !== undefined && valueFits(def, value) ? value : def.default;
  }
  return out;
}

/** A component as drawn for one placement: its unit-box strokes and default size for the placement's options, and its labels. */
export interface ShapedComponent {
  readonly sym: Symbol2D;
  readonly labels: readonly ComponentLabel[];
}

const SHAPED_PER_SYMBOL = 64;
const shapedCache = new WeakMap<ComponentFormDef, Map<string, ShapedComponent>>();

/** Whether a number is a usable size. */
const usable = (n: number | undefined): n is number => n !== undefined && Number.isFinite(n) && n > 0;

/**
 * `sym` shaped by its parametric form for `placement`: the symbol unchanged when
 * no pack gives it a form, or when the form fails to draw (the default form is
 * always drawable).
 */
export function shapedComponent(sym: Symbol2D, placement: Pick<ComponentPlacement, "options" | "widthMm" | "heightMm">, unitSystem: UnitSystem = DEFAULT_UNIT_SYSTEM): ShapedComponent {
  const form = componentFormOf(sym.id);
  if (!form) return { sym, labels: [] };
  const options = resolveComponentOptions(form, placement.options);
  const key = JSON.stringify([unitSystem, options, placement.widthMm ?? null, placement.heightMm ?? null]);
  let cache = shapedCache.get(form);
  const hit = cache?.get(key);
  if (hit) return hit;
  let shaped: ShapedComponent;
  try {
    const given = { ...(placement.widthMm !== undefined ? { widthMm: placement.widthMm } : {}), ...(placement.heightMm !== undefined ? { heightMm: placement.heightMm } : {}) };
    const natural = form.size ? form.size(options, given, { unitSystem }) : { widthMm: sym.widthMm, heightMm: sym.heightMm };
    const widthMm = usable(placement.widthMm) ? placement.widthMm : usable(natural.widthMm) ? natural.widthMm : sym.widthMm;
    const heightMm = usable(placement.heightMm) ? placement.heightMm : usable(natural.heightMm) ? natural.heightMm : sym.heightMm;
    const draft = form.draw(options, { widthMm, heightMm }, { unitSystem });
    shaped = { sym: { ...sym, widthMm, heightMm, prims: draft.prims }, labels: draft.labels ?? [] };
  } catch {
    shaped = { sym, labels: [] };
  }
  if (!cache) {
    cache = new Map();
    shapedCache.set(form, cache);
  }
  if (cache.size >= SHAPED_PER_SYMBOL) cache.delete(cache.keys().next().value as string);
  cache.set(key, shaped);
  return shaped;
}

/** What the conformance suite checks on a pack's parametric component rows. */
export function componentFormRowProblems(rows: readonly ComponentFormDef[]): string[] {
  const out: string[] = [];
  for (const row of rows) {
    if (typeof row.draw !== "function") out.push(`component form ${row.id} has no draw`);
    if (row.size !== undefined && typeof row.size !== "function") out.push(`component form ${row.id}: size must be a function`);
    if (row.options.length > COMPONENT_OPTIONS_MAX) out.push(`component form ${row.id} has more than ${COMPONENT_OPTIONS_MAX} options`);
    const seen = new Set<string>();
    for (const def of row.options) {
      if (!OPTION_NAME.test(def.name)) out.push(`component form ${row.id}: option "${def.name}" is not a camelCase name`);
      if (seen.has(def.name)) out.push(`component form ${row.id}: option "${def.name}" is listed twice`);
      seen.add(def.name);
      if (!def.label.trim()) out.push(`component form ${row.id}: option "${def.name}" has no label`);
      if (def.kind === "choice" && def.values.length === 0) out.push(`component form ${row.id}: choice "${def.name}" lists no values`);
      if (def.kind === "count" && !(Number.isInteger(def.min) && Number.isInteger(def.max) && def.min <= def.max)) out.push(`component form ${row.id}: count "${def.name}" needs whole min ≤ max`);
      if (def.kind === "length" && !(def.minMm > 0 && def.minMm <= def.maxMm)) out.push(`component form ${row.id}: length "${def.name}" needs 0 < minMm ≤ maxMm`);
      if (!valueFits(def, def.default)) out.push(`component form ${row.id}: option "${def.name}" default ${describeValue(def, def.default)} is not ${describeAllowed(def)}`);
    }
  }
  return out;
}
