import { documentIndex, sheetReferenceKey, sheetReferenceMatches, type ModelState, type Sheet, type ViewElement } from "@permitzip/bim-kernel";
import { ScriptRunError, type ScriptContext } from "./context";
import { ScriptReadError, sliceHoldsAll } from "./slice";
import { sliceOf } from "./working";

// A slice carries an immutable list across the runner boundary. Index it
// lazily so printing a selection doesn't scan that list for every sheet.
const sheetReadIndexes = new WeakMap<readonly string[], ReadonlySet<string>>();

function canReadKey(keys: readonly string[] | undefined, key: string): boolean {
  if (!keys) return false;
  let index = sheetReadIndexes.get(keys);
  if (!index) {
    index = new Set(keys);
    sheetReadIndexes.set(keys, index);
  }
  return index.has(key);
}

/** Match a live id first, then a number, then a unique title. PDF sets use IDs and numbers only. */
export function resolveSheetElement(ctx: ScriptContext, model: ModelState, ref: string, hint = "", allowTitle = true): Sheet {
  const matches = sheetReferenceMatches(model, ref, allowTitle);
  const hit = matches[0];
  if (hit?.id === ref) return hit;
  const slice = sliceOf(ctx);
  if (slice && !sliceHoldsAll(slice, "sheet") && slice.sheetReads !== "all") {
    // Bind the evidence to the input key, not the returned object. A renumber
    // during this script cannot certify a new number against unseen IDs.
    const key = sheetReferenceKey(ref);
    if (!hit || (hit.id !== ref.trim() && sheetReferenceKey(hit.number) !== key) || !canReadKey(slice.sheetReads, key)) {
      throw new ScriptReadError(`Sheet "${ref}" isn't in what this script reads, or this read can't uniquely identify it. Add "sheet" to reads.kinds or include the sheet ID in reads.ids and pass that ID, then run the script again.`);
    }
  }
  if (matches.length > 1) {
    const choices = matches.map(sheet => `${sheet.number} (${sheet.id})`).sort().join(", ");
    throw new ScriptRunError(`Sheet "${ref}" is ambiguous. Pass a sheet ID. Matches: ${choices}.`);
  }
  if (hit) return hit;
  throw new ScriptRunError(`Sheet "${ref}" was not found.${hint}`);
}

/** Drawing commands allow views too. Keep their existing view-name convention
 * and use the same sheet precedence and read guards as preview and export. */
export function resolveDrawingOwner(ctx: ScriptContext, model: ModelState, ref: string, viewName: "exact" | "folded"): ViewElement | Sheet {
  const exact = model.elements[ref];
  if ((exact?.kind === "view" || exact?.kind === "sheet") && !exact.deleted) return exact;
  const direct = model.elements[ref.trim()];
  if (direct?.kind === "view" && !direct.deleted) return direct;
  if (direct?.kind === "sheet" && !direct.deleted) return resolveSheetElement(ctx, model, ref);
  const key = sheetReferenceKey(ref);
  const view = documentIndex(model).views.find(v => viewName === "exact" ? v.name === ref : sheetReferenceKey(v.name) === key);
  return view ?? resolveSheetElement(ctx, model, ref, " Read the target view or sheet, or pass its ID.");
}
