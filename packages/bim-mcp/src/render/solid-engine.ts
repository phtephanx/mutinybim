// SPDX-License-Identifier: Apache-2.0
import { partGeometryReady, type ModelState } from "@permitzip/bim-kernel";

/**
 * The solid geometry engine a render needs before it takes the scene: without
 * it every modeled part is traced as its simplified bounding geometry. The
 * editor's own loader (`initPartGeometry`) loads it once per process, so the
 * hosted app, the local host and a render machine that never opened a model
 * all trace the same solids.
 */
const partGeometry = () => import("@permitzip/bim-editor/contracts/bim/part-geometry");

/** Loads the solid geometry engine (once per process); rejects when it can't. */
export async function loadSolidEngine(): Promise<void> {
  if (partGeometryReady()) return;
  await (await partGeometry()).initPartGeometry();
}

/**
 * Loads the engine when the model has modeled parts. Returns words for a load
 * that failed (the parts are then traced from their simplified bounding
 * geometry, each named in the scene's own warnings), or null.
 */
export async function solidEngineFor(model: ModelState, load: () => Promise<void> = loadSolidEngine): Promise<string | null> {
  if (partGeometryReady() || !(await partGeometry()).hasModeledParts(model)) return null;
  let why = "";
  try {
    await load();
  } catch (err) {
    why = ` (${err instanceof Error ? err.message : String(err)})`;
  }
  if (partGeometryReady()) return null;
  return `The solid geometry engine didn't load on the machine that made this render${why}, so modeled parts were traced from their simplified bounding geometry, as the notes below name. Render again; if this note comes back, tell the server's operator.`;
}
