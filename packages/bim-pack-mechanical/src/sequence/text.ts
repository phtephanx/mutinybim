// SPDX-License-Identifier: Apache-2.0
import { renderLiveText, type LiveTextSpec, type ModelState, type RenderedBlock } from "@permitzip/bim-kernel";

export const MISSING = "MISSING";

/** Sequence text: `{sat.setpoint}` reads the element `refs.sat` names, and a token with no value prints MISSING. */
export const fillLiveText = (model: Pick<ModelState, "elements">, spec: LiveTextSpec): RenderedBlock => renderLiveText(model, spec, { unresolvedText: MISSING });
