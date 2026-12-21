import { compareSourcePair } from "./source-pair";
import { steelCatalogueFileSchema, steelPropertyVerificationEvidenceSchema, type SteelCatalogueFile, type SteelPropertyVerificationEvidence } from "./file";
import { SteelCatalogue } from "./catalogue";
import { STEEL_PROPERTY_BY_KEY, type SteelPropertyKey } from "./properties";

/**
 * Record a person's property-specific review without changing either source
 * value. The name, reference and timestamp are supplied evidence; this file
 * format does not authenticate the reviewer or claim licensure.
 */
export function recordSteelPropertyVerification(
  input: unknown,
  designation: string,
  key: SteelPropertyKey,
  evidenceInput: SteelPropertyVerificationEvidence,
): SteelCatalogueFile {
  const file = steelCatalogueFileSchema.parse(input);
  if (!STEEL_PROPERTY_BY_KEY.has(key)) throw new Error(`Unknown steel section property "${key}".`);
  const found = new SteelCatalogue(file).find(designation);
  if (!found.ok) throw new Error(found.message);
  const shape = file.shapes.find((row) => row.manual === found.shape.id);
  if (!shape) throw new Error(`The catalogue has no source row for ${found.shape.id}.`);
  const sourceValue = shape.values[key];
  const metricValue = shape.metricValues[key];
  if (sourceValue === undefined || metricValue === undefined) {
    throw new Error(`${shape.manual} has no customary and metric source values for ${key}.`);
  }
  const property = STEEL_PROPERTY_BY_KEY.get(key);
  if (!property) throw new Error(`Unknown steel section property "${key}".`);
  if (!compareSourcePair(property, sourceValue, metricValue).agrees) {
    throw new Error(`${shape.manual}: ${key} customary and metric values disagree. Check the source values and multiplier before recording evidence.`);
  }
  const evidence = steelPropertyVerificationEvidenceSchema.parse(evidenceInput);
  return steelCatalogueFileSchema.parse({
    ...file,
    shapes: file.shapes.map((row) => row.manual === shape.manual
      ? {
          ...row,
          propertyVerification: {
            ...row.propertyVerification,
            [key]: {
              state: "verified",
              designation: shape.manual,
              family: shape.type,
              propertyKey: key,
              unit: property.unit,
              kind: property.kind,
              metricUnit: property.metric?.unit ?? "kg/m",
              metricScale: property.metric?.scale ?? 1,
              sourcePublication: file.source.publication,
              sourceRelease: file.source.release,
              sourceValue,
              metricValue,
              evidence,
            },
          },
        }
      : row),
  });
}
