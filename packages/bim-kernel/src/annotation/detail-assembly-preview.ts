import { buildViewScene } from "../drawing/views";
import { sceneToSvg } from "../drawing/svg";
import { DEFAULT_UNIT_SYSTEM, type UnitSystem } from "../display-units";
import type { DetailAssemblyDef } from "./detail-assemblies";
import { PREVIEW_VIEW, scratchDetail } from "./detail-scratch";
import { detailAssemblyDefProblems } from "./detail-assembly-capture";

/**
 * A picture of a reusable detail, drawn by the same view renderer that draws
 * a detail on a sheet and in the PDF: lines, hatches, components, notes with
 * their leaders and dimensions look as they will when placed. It works from
 * the definition alone, so a built-in, add-on, firm, project or just-drawn
 * detail all preview the same way, and it never touches any open model.
 */

export type DetailPreviewResult =
  | { readonly ok: true; readonly svg: string; readonly widthMm: number; readonly heightMm: number }
  | { readonly ok: false; readonly message: string };

export function detailAssemblyPreview(def: DetailAssemblyDef, unitSystem: UnitSystem = DEFAULT_UNIT_SYSTEM): DetailPreviewResult {
  const problems = detailAssemblyDefProblems(def);
  if (problems.length > 0) return { ok: false, message: `This detail's drawing is not valid, so it cannot be shown: ${problems[0]}` };
  try {
    const model = scratchDetail(def, unitSystem, true);
    const { scene } = buildViewScene(model, PREVIEW_VIEW);
    return { ok: true, svg: sceneToSvg(scene), widthMm: scene.paper.x, heightMm: scene.paper.y };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "The detail could not be drawn." };
  }
}
