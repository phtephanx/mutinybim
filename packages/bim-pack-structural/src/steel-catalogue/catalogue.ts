import { compareSourcePair } from "./source-pair";
import { qty, to, type InUnit, type Quantity, type UnitFor } from "@permitzip/bim-units";
import { parseDoubleAngle, hssFormOf, normalizeDesignation, type DoubleAngleDesignation } from "./designation";
import { steelCatalogueFileSchema, type SteelCatalogueFile, type SteelCatalogueShape, type SteelCatalogueSource, type SteelPropertyVerification } from "./file";
import {
  STEEL_PROPERTY_BY_KEY,
  STEEL_FAMILY_SPECS,
  HSS_FORM_SPECS,
  type HssForm,
  type SteelFamily,
  type SteelPropertyDefinitionFor,
  type SteelPropertyKey,
  type SteelPropertyKindFor,
  type SteelPropertyUnitFor,
} from "./properties";

/**
 * The steel shapes catalogue: typed property records for every shape family,
 * looked up by designation, with a gated request that refuses (never guesses)
 * when a property is absent, does not apply, or has not been verified.
 *
 * It holds section properties only. Material strengths and code criteria are
 * other records, supplied by the project or the firm; nothing here assigns a
 * yield stress from a designation.
 */

/** A tabulated value, typed to its property kind and customary unit. */
export type SteelValue<Key extends SteelPropertyKey = SteelPropertyKey> = Key extends SteelPropertyKey
  ? {
      readonly key: Key;
  /** The typed quantity (coherent SI inside, written in `unit` on the way out). */
      readonly quantity: Quantity<SteelPropertyKindFor<Key>>;
  /** The source's own text, in the source's customary unit. */
      readonly raw: string;
      readonly unit: SteelPropertyUnitFor<Key>;
      readonly verified: boolean;
      /** Property-level evidence bound to sourceValue and metricValue; null when none is recorded. */
      readonly verification: SteelPropertyVerification | null;
      readonly source: string;
    }
  : never;

export interface SteelShape {
  readonly family: SteelFamily;
  /** The designation as the printed manual writes it ("W16X26"): the id. */
  readonly id: string;
  readonly ediName: string;
  readonly metricLabel: string;
  readonly metricEdiName: string;
  /** The source's special-note flag, kept as given. */
  readonly specialNote: boolean | null;
  readonly hssForm: HssForm | null;
  readonly doubleAngle: DoubleAngleDesignation | null;
  /** Property keys this shape carries. A property not in the list does not apply, or the source does not tabulate it. */
  readonly propertyKeys: readonly string[];
}

export type PropertyRefusalReason = "unknown_property" | "not_applicable" | "not_tabulated" | "unverified" | "stale_verification";

export interface PropertyRefusal {
  readonly key: string;
  readonly reason: PropertyRefusalReason;
  readonly message: string;
}

export type PropertyRequest =
  | { readonly ok: true; readonly shape: SteelShape; readonly values: Readonly<Record<string, SteelValue>> }
  | { readonly ok: false; readonly shape: SteelShape | null; readonly refusals: readonly PropertyRefusal[]; readonly message: string };

export type ShapeLookup =
  | { readonly ok: true; readonly shape: SteelShape }
  | { readonly ok: false; readonly reason: "not_found" | "ambiguous"; readonly candidates: readonly string[]; readonly message: string };

const FAMILY_NAME: Readonly<Record<SteelFamily, string>> = {
  W: "wide-flange", M: "miscellaneous I", S: "American standard I", HP: "bearing pile", C: "American standard channel",
  MC: "miscellaneous channel", L: "single angle", "2L": "double angle", WT: "tee cut from W", MT: "tee cut from M",
  ST: "tee cut from S", HSS: "hollow structural section", PIPE: "pipe",
};

export class SteelCatalogue {
  readonly source: SteelCatalogueSource;
  /** A migrated v1 file-wide note, retained for history but never used to authorize a value. */
  readonly legacyVerificationNote?: string;
  private readonly shapesById = new Map<string, { shape: SteelShape; record: SteelCatalogueShape }>();
  private readonly aliases = new Map<string, Set<string>>();
  private readonly manualLabels = new Map<string, string>();

  constructor(file: SteelCatalogueFile) {
    const parsed = steelCatalogueFileSchema.parse(file);
    this.source = parsed.source;
    this.legacyVerificationNote = parsed.legacyVerificationNote;
    for (const record of parsed.shapes) {
      const family = record.type as SteelFamily;
      const id = record.manual;
      if (this.shapesById.has(id)) throw new Error(`The steel catalogue lists "${id}" twice.`);
      const numeric: Record<string, number> = {};
      for (const [k, v] of Object.entries(record.values)) numeric[k] = Number(v);
      const shape: SteelShape = Object.freeze({
        family,
        id,
        ediName: record.edi,
        metricLabel: record.metricManual,
        metricEdiName: record.metricEdi,
        specialNote: record.specialNote === null ? null : record.specialNote === "T",
        hssForm: family === "HSS" ? hssFormOf({ OD: numeric.OD, Ht: numeric.Ht, B: numeric.B }) : null,
        doubleAngle: family === "2L" ? parseDoubleAngle(id) : null,
        propertyKeys: Object.freeze(Object.keys(record.values)),
      });
      this.shapesById.set(id, { shape, record });
      const manualKey = normalizeDesignation(id);
      const clash = this.manualLabels.get(manualKey);
      if (clash) throw new Error(`The steel catalogue lists "${clash}" and "${id}", which are the same designation once case and spacing are ignored.`);
      this.manualLabels.set(manualKey, id);
      for (const name of [record.manual, record.edi, record.metricManual, record.metricEdi]) {
        const key = normalizeDesignation(name);
        let owners = this.aliases.get(key);
        if (!owners) this.aliases.set(key, (owners = new Set()));
        owners.add(id);
      }
    }
  }

  get size(): number {
    return this.shapesById.size;
  }

  /** Every shape, in the source's order, optionally of one family. */
  shapes(family?: SteelFamily): readonly SteelShape[] {
    const all = [...this.shapesById.values()].map((e) => e.shape);
    return family ? all.filter((s) => s.family === family) : all;
  }

  /** Manual labels a name could mean, sorted; more than one means the name is ambiguous. */
  aliasesOf(name: string): readonly string[] {
    return [...(this.aliases.get(normalizeDesignation(name)) ?? [])].sort();
  }

  /**
   * Finds a shape by its manual label, EDI name, or either metric name. Case,
   * spacing and "×" do not matter. A manual label always finds its own shape.
   * Any other name two shapes answer to (the source has two such pipe names)
   * is refused with both candidates; it never picks.
   */
  find(name: string): ShapeLookup {
    // A manual label names exactly one shape, so it beats an alias another shape also answers to.
    const exact = this.manualLabels.get(normalizeDesignation(name));
    if (exact) return { ok: true, shape: this.shapesById.get(exact)!.shape };
    const candidates = this.aliasesOf(name);
    if (candidates.length === 0) return { ok: false, reason: "not_found", candidates: [], message: `No steel shape is named "${name}".` };
    if (candidates.length > 1) {
      return { ok: false, reason: "ambiguous", candidates, message: `"${name}" names more than one shape (${candidates.join(", ")}); use the manual label of the one you mean.` };
    }
    return { ok: true, shape: this.shapesById.get(candidates[0] as string)!.shape };
  }

  /** The shape by exact manual label only (the form stored on a model). */
  byId(id: string): SteelShape | null {
    return this.shapesById.get(id)?.shape ?? null;
  }

  /** A typed value, or null when the shape does not carry the property. */
  value<Key extends SteelPropertyKey>(shape: SteelShape | string, key: Key): SteelValue<Key> | null {
    const entry = this.shapesById.get(typeof shape === "string" ? shape : shape.id);
    const def = STEEL_PROPERTY_BY_KEY.get(key) as SteelPropertyDefinitionFor<Key> | undefined;
    const raw = entry?.record.values[key];
    if (!entry || !def || raw === undefined) return null;
    const verification = entry.record.propertyVerification[key] ?? null;
    const metric = def.metric;
    const verified = verification !== null
      && verification.designation === entry.record.manual
      && verification.family === entry.record.type
      && verification.propertyKey === key
      && verification.unit === def.unit
      && verification.kind === def.kind
      && verification.metricUnit === (metric?.unit ?? "kg/m")
      && verification.metricScale === (metric?.scale ?? 1)
      && verification.sourcePublication === this.source.publication
      && verification.sourceRelease === this.source.release
      && verification.sourceValue === raw
      && verification.metricValue === entry.record.metricValues[key]
      && compareSourcePair(def, raw, verification.metricValue).agrees;
    return this.toValue(def, raw, verification, verified);
  }

  private toValue<Key extends SteelPropertyKey>(
    def: SteelPropertyDefinitionFor<Key>,
    raw: string,
    verification: SteelPropertyVerification | null,
    verified: boolean,
  ): SteelValue<Key> {
    return Object.freeze({
      key: def.key,
      quantity: qty(def.kind, Number(raw), def.unit),
      raw,
      unit: def.unit,
      verified,
      verification,
      source: `${this.source.publication} ${this.source.release}${verified ? "" : verification ? " (recorded property evidence does not match the current source values)" : " (no property-specific verification evidence recorded)"}`,
    }) as SteelValue<Key>;
  }

  /**
   * The gated request a check makes: the properties it needs for one shape.
   * Returns every value, or a refusal naming each property that is unknown,
   * does not apply to the shape's family, is not tabulated for this shape,
   * or is unverified (a check that needs verified values passes
   * `{ verified: true }`). The check turns a refusal into "incomplete", never
   * a pass.
   */
  require(designation: string, keys: readonly string[], options: { readonly verified?: boolean } = {}): PropertyRequest {
    const found = this.find(designation);
    if (!found.ok) return { ok: false, shape: null, refusals: [], message: found.message };
    const shape = found.shape;
    const refusals: PropertyRefusal[] = [];
    const values: Record<string, SteelValue> = {};
    for (const key of keys) {
      const def = STEEL_PROPERTY_BY_KEY.get(key);
      if (!def) {
        refusals.push({ key, reason: "unknown_property", message: `"${key}" is not a steel section property.` });
        continue;
      }
      const v = this.value(shape, key as SteelPropertyKey);
      if (!v) {
        const applies = this.familyUses(shape, key);
        refusals.push(
          applies
            ? { key, reason: "not_tabulated", message: `${shape.id} has no tabulated ${def.header}.` }
            : { key, reason: "not_applicable", message: `${def.header} does not apply to ${FAMILY_NAME[shape.family]} shapes (${shape.id}).` },
        );
        continue;
      }
      if (options.verified && !v.verified) {
        const hasStaleEvidence = this.shapesById.get(shape.id)?.record.propertyVerification[key] !== undefined;
        refusals.push(hasStaleEvidence
          ? { key, reason: "stale_verification", message: `${def.header} of ${shape.id} has recorded verification evidence, but its shape, property, source or source values no longer match the reviewed identity, or the customary and metric values disagree. Check both columns and the source before reviewing again.` }
          : { key, reason: "unverified", message: `${def.header} of ${shape.id} has no property-specific verification evidence.` });
        continue;
      }
      values[key] = v;
    }
    if (refusals.length > 0) {
      return { ok: false, shape, refusals, message: `${shape.id}: ${refusals.map((r) => r.message).join(" ")}` };
    }
    return { ok: true, shape, values };
  }

  private familyUses(shape: SteelShape, key: string): boolean {
    const spec = STEEL_FAMILY_SPECS[shape.family];
    if (spec.required.includes(key) || spec.optional.includes(key)) return true;
    if (shape.hssForm) {
      const form = HSS_FORM_SPECS[shape.hssForm];
      return form.required.includes(key) || form.optional.includes(key);
    }
    return false;
  }

  /** The metric block's text for one property: for cross-checking, not a second value of the shape. */
  metricRaw(shape: SteelShape | string, key: string): { readonly raw: string; readonly unit: string; readonly scale: number } | null {
    const entry = this.shapesById.get(typeof shape === "string" ? shape : shape.id);
    const def = STEEL_PROPERTY_BY_KEY.get(key);
    const raw = entry?.record.metricValues[key];
    if (!entry || !def || raw === undefined) return null;
    return { raw, unit: def.metric?.unit ?? "kg/m", scale: def.metric?.scale ?? 1 };
  }

  /** A value written in another unit of its kind ("Ix" in "cm4"). */
  valueIn<
    Key extends SteelPropertyKey,
    Unit extends UnitFor<SteelPropertyKindFor<Key>>,
  >(shape: SteelShape | string, key: Key, unit: Unit): InUnit<Unit> | null {
    const v = this.value(shape, key);
    return v ? (to(v.quantity, unit) as InUnit<Unit>) : null;
  }
}

export function loadSteelCatalogue(file: unknown): SteelCatalogue {
  return new SteelCatalogue(steelCatalogueFileSchema.parse(file));
}
