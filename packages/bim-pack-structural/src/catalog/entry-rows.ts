import type { CatalogEntryTypeRow } from "@permitzip/bim-kernel";
import { STRUCTURAL_LOAD_CRITERIA_TYPE, structuralLoadCriteriaEntrySchema, type StructuralLoadCriteriaEntry } from "../load-criteria";

declare module "@permitzip/bim-kernel" {
  interface CatalogEntryTypes {
    structural_load_criteria: StructuralLoadCriteriaEntry;
  }
}

const named = (entry: object): string => {
  const name: unknown = Reflect.get(entry, "name");
  return typeof name === "string" ? name : "";
};

/** Structural's project criteria use the same model catalog/save/undo spine as other add-on records. */
export const STRUCTURAL_CATALOG_ENTRY_ROWS: readonly CatalogEntryTypeRow[] = [
  { type: STRUCTURAL_LOAD_CRITERIA_TYPE, idPrefix: "structural", label: "Structural load criteria", schema: structuralLoadCriteriaEntrySchema, nameOf: named, trade: () => "structural" },
];
