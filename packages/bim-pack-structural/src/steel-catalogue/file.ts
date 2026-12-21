import { z } from "zod";

/**
 * The catalogue file: what the importer writes and the loader reads.
 *
 * Source values remain the original imported text. Verification belongs to
 * one shape-property pair and is bound to both source-unit strings, so editing
 * either string makes that record stale instead of verifying a changed value.
 */

export const STEEL_CATALOGUE_FORMAT = "mutinybim.steel-shapes";
export const STEEL_CATALOGUE_FORMAT_VERSION = 3;

export const steelCatalogueSourceSchema = z.object({
  /** The publication the rows come from ("AISC Shapes Database"). */
  publication: z.string().min(1),
  /** Its release ("v16.0"). */
  release: z.string().min(1),
  /** The edition of the printed reference the release says it is consistent with. */
  consistentWith: z.string().optional(),
  /** The release date the source's own readme states. */
  releaseDate: z.string().optional(),
  /** The terms of use the source states, in its words, if any are to be carried with the rows. */
  notice: z.string().optional(),
});
export type SteelCatalogueSource = z.infer<typeof steelCatalogueSourceSchema>;

export const steelPropertyVerificationEvidenceSchema = z.object({
  /** How the recorded review was performed. This is evidence text, not an authenticated identity. */
  method: z.enum(["printed_reference", "independent_calculation", "other"]),
  /** Reference title, edition or stable identifier. */
  reference: z.string().trim().min(1),
  /** Page, table, row, URL or other location within that reference. */
  location: z.string().trim().min(1),
  /** Name supplied by the person recording the review; not authenticated by this file format. */
  checkedBy: z.string().trim().min(1),
  checkedAt: z.string().datetime(),
  note: z.string().trim().min(1).optional(),
}).strict();
export type SteelPropertyVerificationEvidence = z.infer<typeof steelPropertyVerificationEvidenceSchema>;

/** Previous property evidence had values but no shape, source, or property identity. */
export const legacySteelPropertyVerificationSchema = z.object({
  state: z.literal("verified"),
  sourceValue: z.string(),
  metricValue: z.string(),
  evidence: steelPropertyVerificationEvidenceSchema,
}).strict();
export type LegacySteelPropertyVerification = z.infer<typeof legacySteelPropertyVerificationSchema>;

/** Evidence for one shape-property, tied to its identity, property definition, source, and source strings. */
export const steelPropertyVerificationSchema = z.object({
  state: z.literal("verified"),
  designation: z.string().min(1),
  family: z.string().min(1),
  propertyKey: z.string().min(1),
  unit: z.string().min(1),
  kind: z.string().min(1),
  metricUnit: z.string().min(1),
  metricScale: z.number().finite().positive(),
  sourcePublication: z.string().min(1),
  sourceRelease: z.string().min(1),
  sourceValue: z.string(),
  metricValue: z.string(),
  evidence: steelPropertyVerificationEvidenceSchema,
}).strict();
export type SteelPropertyVerification = z.infer<typeof steelPropertyVerificationSchema>;

const steelCatalogueShapeFields = {
  type: z.string().min(1),
  /** The designation as the printed manual writes it: the primary id. */
  manual: z.string().min(1),
  /** The EDI standard nomenclature. */
  edi: z.string().min(1),
  metricManual: z.string().min(1),
  metricEdi: z.string().min(1),
  /** The source's special-note flag: "T" or "F"; null where the family has none. */
  specialNote: z.enum(["T", "F"]).nullable(),
  /** Customary-unit values as the source writes them. */
  values: z.record(z.string(), z.string()),
  /** The metric block's values as the source writes them. */
  metricValues: z.record(z.string(), z.string()),
};

const steelCatalogueShapeV1Schema = z.object(steelCatalogueShapeFields);
export const steelCatalogueShapeSchema = z.object({
  ...steelCatalogueShapeFields,
  /** Only explicitly reviewed properties have records. */
  propertyVerification: z.record(z.string(), steelPropertyVerificationSchema).default({}),
  /** Pre-v3 evidence retained for audit, but lacking identity and never authorizing a property. */
  legacyPropertyVerification: z.record(z.string(), legacySteelPropertyVerificationSchema).default({}),
}).superRefine((shape, context) => {
  for (const key of [...Object.keys(shape.propertyVerification), ...Object.keys(shape.legacyPropertyVerification)]) {
    if (shape.values[key] === undefined || shape.metricValues[key] === undefined) {
      context.addIssue({ code: "custom", path: ["propertyVerification", key], message: "Verification evidence must name a property with both source-unit values." });
    }
  }
});
export type SteelCatalogueShape = z.infer<typeof steelCatalogueShapeSchema>;

const steelCatalogueV1Schema = z.object({
  format: z.literal(STEEL_CATALOGUE_FORMAT),
  version: z.literal(1),
  source: steelCatalogueSourceSchema,
  /** Legacy file-wide marker. It is preserved as a note only and grants no property verification. */
  verification: z.object({ state: z.enum(["unverified", "attested"]), note: z.string().optional() }),
  shapes: z.array(steelCatalogueShapeV1Schema),
});

const steelCatalogueShapeV2Schema = z.object({
  ...steelCatalogueShapeFields,
  propertyVerification: z.record(z.string(), legacySteelPropertyVerificationSchema).default({}),
});

const steelCatalogueV2Schema = z.object({
  format: z.literal(STEEL_CATALOGUE_FORMAT),
  version: z.literal(2),
  source: steelCatalogueSourceSchema,
  /** Retained when a v1 file-wide attestation is migrated; it never authorizes a property. */
  legacyVerificationNote: z.string().optional(),
  shapes: z.array(steelCatalogueShapeV2Schema),
});

const steelCatalogueV3Schema = z.object({
  format: z.literal(STEEL_CATALOGUE_FORMAT),
  version: z.literal(STEEL_CATALOGUE_FORMAT_VERSION),
  source: steelCatalogueSourceSchema,
  /** Retained when a v1 file-wide attestation is migrated; it never authorizes a property. */
  legacyVerificationNote: z.string().optional(),
  shapes: z.array(steelCatalogueShapeSchema),
});
export type SteelCatalogueFile = z.infer<typeof steelCatalogueV3Schema>;

/** Older file-wide or unbound property evidence is retained as history and never authorizes a property. */
export const steelCatalogueFileSchema = z.union([steelCatalogueV3Schema, steelCatalogueV2Schema, steelCatalogueV1Schema]).transform((file): SteelCatalogueFile => {
  if (file.version === STEEL_CATALOGUE_FORMAT_VERSION) return file;
  if (file.version === 2) {
    return {
      format: STEEL_CATALOGUE_FORMAT,
      version: STEEL_CATALOGUE_FORMAT_VERSION,
      source: file.source,
      ...(file.legacyVerificationNote ? { legacyVerificationNote: file.legacyVerificationNote } : {}),
      shapes: file.shapes.map(({ propertyVerification, ...shape }) => ({
        ...shape,
        propertyVerification: {},
        legacyPropertyVerification: propertyVerification,
      })),
    };
  }
  const legacyNote = file.verification.state === "attested"
    ? file.verification.note ?? "Legacy catalogue-wide attestation had no property-level evidence."
    : file.verification.note;
  return {
    format: STEEL_CATALOGUE_FORMAT,
    version: STEEL_CATALOGUE_FORMAT_VERSION,
    source: file.source,
    ...(legacyNote ? { legacyVerificationNote: legacyNote } : {}),
    shapes: file.shapes.map((shape) => ({ ...shape, propertyVerification: {}, legacyPropertyVerification: {} })),
  };
});
