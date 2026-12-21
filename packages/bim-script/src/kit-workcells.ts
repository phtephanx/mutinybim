import { canonicalJson, savedSliderStatus, sha256HexOf, type ModelState, type PartInstance, type ResolvedSlider, type SavedSliderStatus, type SliderResolution } from "@permitzip/bim-kernel";
import type { MoveAnswer } from "@permitzip/bim-moves";
import type { ScriptContext } from "./context";
import { onCompleteWorking, onUneditedInput } from "./working";

export type SliderCheck =
  | { readonly state: "unresolved"; readonly problem: Extract<SliderResolution, {state:"unresolved"}>["problem"]; readonly answer: null }
  | {
    readonly state: "checked";
    readonly resolution: Extract<SliderResolution, {state:"resolved"}>;
    /** Always a named-pose projection. The child may be parked elsewhere in the saved model. */
    readonly basis: "hypothetical-from-pose";
    readonly relationKey: string;
    readonly answer: MoveAnswer;
  };

export interface SavedSliderRead {
  readonly status: SavedSliderStatus;
  readonly basis: { readonly modelId: string; readonly revision: number };
  /** Never project motion from an unresolved or misaligned saved assembly. */
  readonly check: SliderCheck | null;
}

function checkResolved(engine: typeof import("@permitzip/bim-moves"), ctx: ScriptContext, helper: string, model: ModelState, result: ResolvedSlider): SliderCheck {
  const child = model.elements[result.relation.child.partId] as PartInstance;
  const links = onUneditedInput(ctx, helper, (_, slice) =>
    engine.linkedMoveBounds(slice?.linkedSources ?? [], slice?.moveLinkInventoryComplete));
  const answer = engine.checkResolvedSliderTravel(model, result, links);
  // The input is a virtual pose projected from a real revision. Don't let
  // a new manifest, frame, or parked pose borrow an old check's receipt.
  const relationKey = sha256HexOf(canonicalJson([result, child.position, child.offsetMm, child.rotationDeg, child.straightSlider ?? null]));
  return { state: "checked", resolution: result, basis: "hypothetical-from-pose", relationKey, answer };
}

export const workcells = {
  /** Inspect the current recorded parking pose. Aligned describes placement,
   * not physical clearance. Any model revision can stale older evidence. */
  inspectSavedSlide(ctx: ScriptContext, childId: string): SavedSliderStatus {
    return onCompleteWorking(ctx,"workcells.inspectSavedSlide",model=>savedSliderStatus(model,childId));
  },
  /** Check a native persisted relation by child id, without its authoring script. */
  async checkSavedSlide(ctx: ScriptContext, childId: string): Promise<SavedSliderRead> {
    const engine = await import("@permitzip/bim-moves");
    return onCompleteWorking(ctx,"workcells.checkSavedSlide",model=>{
      const status = savedSliderStatus(model,childId);
      return { status, basis:{modelId:model.modelId,revision:Number(model.revision)},
        check:status.state === "aligned" ? checkResolved(engine,ctx,"workcells.checkSavedSlide",model,status.resolution) : null };
    });
  },
};
