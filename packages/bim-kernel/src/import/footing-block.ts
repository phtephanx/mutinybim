import { boxFromEvidence, matchesPartBox, type EvidenceBox } from "./box-evidence";
import type { ImportProduct } from "./types";

/**
 * A footing comes in as one level block: its plan size, its turn, its top and
 * its depth. Drawn here, that block is its body, so a footing whose own shape
 * is anything else (stepped, sloped, notched, round, cut by openings) would
 * come in the wrong size. It converts only when every face of the file's shape
 * is a face of that block (the same face-by-face proof a generic box takes);
 * otherwise it stays linked and the reason says why.
 */

/** The class option naming the field a footing's depth is written to, in millimetres (`ifc.import.options`). */
export const DEPTH_FIELD_OPTION = "depthField";

/** Under a millimetre top to bottom: a footing drawn flat, with nothing to stand on. */
const FLAT_MM = 1;

/** Why a footing doesn't convert, in words; null when it has a block. */
export type FootingBlock = { readonly block: EvidenceBox } | { readonly reason: string };

/** The footing's block from its own shape, proven against every face of it. `depthMm` is the file's height top to bottom. */
export function footingBlock(p: ImportProduct, depthMm: number, upright: (p: ImportProduct) => number | null): FootingBlock {
  if (!(depthMm >= FLAT_MM)) return { reason: "it has no depth in the file, so it has no body to draw" };
  if ((p.openings ?? 0) > 0) return { reason: "the file cuts openings in it separately, and a footing here is one solid block" };
  // The file's own turn chooses among the four a block allows, so copies placed alike come in alike.
  const found = boxFromEvidence(p.geometry, upright(p) ?? 0);
  if (found === "tilted") return { reason: "it is a block tilted out of level, and a footing here is level" };
  if (!found || !matchesPartBox(p.geometry, found.origin, found.rotationDeg, found.size)) {
    return { reason: p.geometry.unread ? `its shape is ${p.geometry.unread}, and a footing here is one level rectangular block` : "its shape isn't one level rectangular block the importer can verify, so drawn as one it would come in the wrong size" };
  }
  return { block: found };
}
