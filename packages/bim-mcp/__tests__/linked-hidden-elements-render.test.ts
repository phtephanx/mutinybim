/**
 * @jest-environment node
 *
 * `documents.renderView` / `renderSheet` of a saved 3D view leave out a
 * linked element the view hides by GlobalId, and keep its neighbour of the
 * same IFC category: the picture with the old rooftop unit proxy hidden is
 * the picture of the link without it.
 */
import { DEFAULT_SETTINGS, asRevision, buildViewScene, executeCommand, withUpgradePolicy, type Command, type LinkedSurfaceSource, type ModelState, type Primitive } from "@permitzip/bim-kernel";
import { renderScriptRequests } from "../src/scripts/render-images";

const OLD_RTU = "1Rtu0old0Proxy00000001";
const TREE = "2Tree0Proxy00000000001";

function apply(model: ModelState, commands: readonly Command[]): ModelState {
  let m = model;
  for (const c of commands) {
    const r = withUpgradePolicy(() => true, () => executeCommand(m, c));
    if (!r.ok) throw new Error(`${c.type}: ${r.error.message}`);
    m = r.model;
  }
  return m;
}

const proxy = (globalId: string, x: number) => ({ globalId, name: globalId, ifcClass: "IfcBuildingElementProxy", kind: "proxy", box: [x, 2000, 3000, x + 1500, 3500, 4200] as const });
const arch: LinkedSurfaceSource = { linkId: "arch", modelId: "arch.ifc", label: "Architect", discipline: "architecture", elements: [proxy(OLD_RTU, 1000), proxy(TREE, 6000)] };
const only = (...els: LinkedSurfaceSource["elements"]): LinkedSurfaceSource => ({ ...arch, elements: els });

const base: ModelState = { modelId: "m-hide-render", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
const BOX = { center: { x: 4500, y: 3000, z: 2500 }, halfSize: { x: 6000, y: 4000, z: 2500 }, rotationDeg: 0 };
const shown = apply(base, [{ type: "create_3d_view", viewId: "v3", name: "Roof", cropBox: BOX, lookFrom: "south_west", projection: "orthographic", references: { arch: { visible: true, halftone: true } } } as Command]);
const hidden = apply(shown, [{ type: "set_view_properties", viewId: "v3", props: { references: { arch: { visible: true, halftone: true, hiddenElements: [OLD_RTU] } } } } as Command]);

const prims = (m: ModelState, linked3d: readonly LinkedSurfaceSource[]): readonly Primitive[] => buildViewScene(m, "v3", [], { linked3d }).scene.primitives;

describe("a linked element hidden by GlobalId in a printed 3D view", () => {
  it("draws exactly the link without it: its neighbour of the same category stays", () => {
    const both = prims(shown, [arch]);
    const neighbourOnly = prims(shown, [only(proxy(TREE, 6000))]);
    const nothing = prims(shown, []);
    expect(both).not.toEqual(neighbourOnly);
    expect(neighbourOnly).not.toEqual(nothing);
    expect(prims(hidden, [arch])).toEqual(neighbourOnly);
  });

  it("renders the same picture renderView returns for the link without it", async () => {
    const req = { kind: "view" as const, targetId: "v3", label: "Roof", maxPx: 400 };
    const [withHidden] = await renderScriptRequests(hidden, [req], { linked3d: [arch] });
    const [withoutIt] = await renderScriptRequests(shown, [req], { linked3d: [only(proxy(TREE, 6000))] });
    const [withBoth] = await renderScriptRequests(shown, [req], { linked3d: [arch] });
    expect(withHidden!.png.equals(withoutIt!.png)).toBe(true);
    expect(withHidden!.png.equals(withBoth!.png)).toBe(false);
  });
});
