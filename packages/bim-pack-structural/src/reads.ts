/**
 * The Structural add-on's reads (`PACK_READ_POINT`): what a script reads with
 * `ctx.read("struct.load_path")`. The read runs the same gravity load path
 * the beam, column and footing fields show (`structuralLoadPath`), on the
 * script's working model: its slice and its own edits so far.
 *
 * The walk reads every member, deck, footing and equipment part, so a slice
 * that holds only some of them would give a smaller load with no warning. A
 * missing scope cannot establish completeness. The host must confirm
 * every kind contributing to the walk.
 */
import type { PackReadDef, PackRefusal, PackReadScope } from "@permitzip/bim-pack/runtime";
import { z } from "zod";
import { hasFootingReaction, LOAD_PATH_READ_KINDS, structuralLoadPath } from "./load-path";

export const LOAD_PATH_READ_ID = "struct.load_path";

const LOAD_PATH_INPUT = z.strictObject({});

const refuse = (refused: string): PackRefusal => ({ refused });

export const STRUCTURAL_READS: readonly PackReadDef[] = [
  {
    id: LOAD_PATH_READ_ID,
    label: "Structural: the gravity load path (beam reactions, column and footing loads, deflections, unsupported beam ends). Footing load is null without a bearing column.",
    run(model, input, scope?: PackReadScope) {
      const p = LOAD_PATH_INPUT.safeParse(input ?? {});
      if (!p.success) return refuse(`${LOAD_PATH_READ_ID} takes no input; pass {} or nothing.`);
      if (!scope) return refuse("The host must confirm the model includes the complete frame before reading the load path.");
      const missing = LOAD_PATH_READ_KINDS.filter((kind) => !scope.holdsAll(kind));
      if (missing.length > 0) {
        return refuse(
          `the load path adds up every beam, column, deck, footing and piece of equipment, with the types they take their section and weight from, and this script's reads don't bring every ${missing.join(", ")}. Add ${missing.map((k) => `"${k}"`).join(", ")} to reads.kinds (or read all).`,
        );
      }
      const path = structuralLoadPath(model);
      return {
        ...path,
        pedestals: path.pedestals.map((f) => hasFootingReaction(f) ? f : { ...f, load: null }),
        footings: path.footings.map((f) => hasFootingReaction(f) ? f : { ...f, load: null }),
      };
    },
  },
];
