import { Resvg } from "@resvg/resvg-js";
import type { SheetScene } from "@permitzip/bim-kernel";
import { rasterizeSceneImage, type RenderedImage, type SceneImageOptions } from "@permitzip/bim-mcp";

/**
 * Pictures of MutinyBIM views and sheets for agents. The drawing code is in
 * the tool server (`@permitzip/bim-mcp`, `render/scene-image.ts`), so a server
 * can run it in a process of its own; `renderSceneImage` draws on the calling
 * thread.
 */
export {
  RENDER_DEFAULT_DPI,
  RENDER_DEFAULT_MAX_PX,
  RENDER_MAX_DPI,
  RENDER_MAX_PX,
  highlightInView,
  highlightOnSheet,
  padBox,
  unionBoxes,
  type PaperBox,
  type RenderedImage,
} from "@permitzip/bim-mcp";

/** PNG of a scene, or a region of it, on the calling thread. */
export function renderSceneImage(scene: SheetScene, opts: SceneImageOptions): RenderedImage {
  return rasterizeSceneImage(Resvg, scene, opts);
}
