/**
 * @jest-environment node
 *
 * A fitted 3D view prints what it was fitted to (#1279 reproduction on
 * Showcase): its camera aims at the box the kernel fits, each element stands
 * on its own level's floor whatever partition it is filed under, and linked
 * models draw as halftone context inside the box only.
 */
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { buildViewScene, elementsAabb, executeCommand, withUpgradePolicy, type Command, type LinkedSurfaceSource, type ModelState, type Primitive, type ViewElement } from "@permitzip/bim-kernel";
import { defineScript, documents, parseScriptOutput, runScript, sliceModel } from "@permitzip/bim-script";
import { renderNeedsLinked3d, renderScriptRequests } from "../src/scripts/render-images";

const SHOWCASE = createShowcaseDemoModel("showcase-3d-fit");
const PIPE = "dcw-street-s1";

function apply(model: ModelState, commands: readonly Command[]): ModelState {
  let m = model;
  for (const c of commands) {
    const r = withUpgradePolicy(() => true, () => executeCommand(m, c));
    if (!r.ok) throw new Error(`${c.type}: ${r.error.message}`);
    m = r.model;
  }
  return m;
}

function withView(model: ModelState, fit: readonly string[], extra: Record<string, unknown> = {}): ModelState {
  return apply(model, [{ type: "create_3d_view", viewId: "v-fit", name: "Fit", fit: { elementIds: [...fit] }, lookFrom: "south_east", ...extra } as Command]);
}

const lines = (prims: readonly Primitive[]) => prims.filter((p): p is Extract<Primitive, { kind: "line" }> => p.kind === "line");

describe("fitted 3D views print what they were fitted to", () => {
  it("draws an element on its own level's floor, whatever partition holds it", () => {
    // A cold-water pipe whose heights are from Level 1 but which sits up in Level 2's storey and is
    // filed there (models imported from other tools do this: a run filed under one storey, measured from another level).
    const pipe = SHOWCASE.elements[PIPE];
    if (!pipe || pipe.kind !== "run_segment") throw new Error("Showcase pipe missing");
    const raised = { ...pipe, start: { ...pipe.start, z: 4200 }, end: { ...pipe.end, z: 4200 } };
    const asLevel1 = { ...SHOWCASE, elements: { ...SHOWCASE.elements, [PIPE]: raised } } as ModelState;
    // First in its partition, so a floor resolved per partition would come from this pipe.
    const filed = { ...raised, partition: { ...raised.partition!, level: "Level 2" } };
    const { [PIPE]: _old, ...others } = SHOWCASE.elements;
    const filedOnLevel2 = { ...SHOWCASE, elements: { [PIPE]: filed, ...others } } as ModelState;
    const a = buildViewScene(withView(asLevel1, [PIPE]), "v-fit").scene.primitives;
    const b = buildViewScene(withView(filedOnLevel2, [PIPE]), "v-fit").scene.primitives;
    expect(lines(a).length).toBeGreaterThan(20);
    expect(lines(b).length).toBe(lines(a).length);
    // The same drawing (draw order follows the partition, so compare as a set).
    const sorted = (ps: readonly Primitive[]) => ps.map((p) => JSON.stringify(p)).sort();
    expect(sorted(b)).toEqual(sorted(a));
  });

  it("aims the camera at the box the kernel fits, not at a box worked out from the script's slice", async () => {
    // The slice reads the pipes only (no grid lines), so the kit can't know the fitted box.
    const ids = ["dcw-street-s1", "dcw-svc-s1", "dcw-svc-s2"];
    const script = defineScript({
      kind: "layout",
      reads: { levels: true, ids },
      parameters: {},
      notes: { publicNote: "Fitted pipe iso." },
      run(ctx) {
        const v = documents.view3d(ctx, { name: "Pipe iso", fitElements: ids, references: { arch: { visible: true, halftone: true, categories: { IFCCOVERING: { visible: true } } } }, lookFrom: "south_east", fovDeg: 30, projection: "orthographic", id: "v-pipes" });
        documents.renderView(ctx, v, { maxPx: 600 });
      },
    });
    const out = parseScriptOutput(await runScript(script, { slice: sliceModel(SHOWCASE, script.manifest.reads), values: {}, scriptHash: "sha256:fit-camera" }));
    if (out.kind !== "edits") throw new Error("expected edits");
    const create = out.batches.flatMap((b) => b.commands).find((c) => c.type === "create_3d_view") as Record<string, unknown>;
    expect(create).toMatchObject({ fit: { elementIds: ids }, lookFrom: "south_east", fovDeg: 30 });
    expect(create.camera).toBeUndefined();
    expect(create.references).toMatchObject({ arch: { categories: { IFCCOVERING: { visible: true } } } });
    const m = apply(SHOWCASE, out.batches.flatMap((b) => b.commands) as Command[]);
    const view = m.elements["v-pipes"] as ViewElement;
    const box = view.props!.cropBox3d!;
    const cam = view.props!.camera3d!;
    expect(cam.target).toEqual({ x: Math.round(box.center.x * 1000) / 1000, y: Math.round(box.center.y * 1000) / 1000, z: Math.round(box.center.z * 1000) / 1000 });
    expect(cam.fovDeg).toBe(30);
    // South-east: the eye is east and south of what it looks at.
    expect(cam.eye.x).toBeGreaterThan(cam.target.x);
    expect(cam.eye.y).toBeLessThan(cam.target.y);
    // The fitted pipes are inside the box.
    const fitted = elementsAabb(m, ids)!;
    expect(fitted.min.x).toBeGreaterThanOrEqual(box.center.x - box.halfSize.x - 1);
    expect(fitted.max.x).toBeLessThanOrEqual(box.center.x + box.halfSize.x + 1);
    expect(fitted.min.z).toBeGreaterThanOrEqual(box.center.z - box.halfSize.z - 1);
    const [img] = await renderScriptRequests(m, out.renders!);
    expect(img?.png.subarray(1, 4).toString("ascii")).toBe("PNG");
  });

  it("refuses a camera and a side to look from together", () => {
    expect(() => apply(SHOWCASE, [{ type: "create_3d_view", viewId: "v-both", name: "Both", lookFrom: "south_east", camera: { eye: { x: 0, y: 0, z: 9000 }, target: { x: 1, y: 1, z: 0 }, up: { x: 0, y: 0, z: 1 }, fovDeg: 45, orthoHeightMm: 5000 } } as Command])).toThrow(/camera or say where to look from/);
  });
});

describe("linked models in a printed 3D view", () => {
  const model = withView(SHOWCASE, [PIPE]);
  const view = model.elements["v-fit"] as ViewElement;
  const box = view.props!.cropBox3d!;
  const c = box.center;
  const wallIn = { globalId: "wall-in", name: "Wall", ifcClass: "IfcWallStandardCase", kind: "wall", box: [c.x - 1500, c.y - 100, c.z - 1000, c.x + 1500, c.y + 100, c.z + 1000] as const };
  const wallFar = { globalId: "wall-far", name: "Far wall", ifcClass: "IfcWall", kind: "wall", box: [c.x + 90000, c.y, 0, c.x + 93000, c.y + 200, 3000] as const };
  const space = { globalId: "space", name: "Room", ifcClass: "IfcSpace", kind: "space", box: [c.x - 3000, c.y - 3000, c.z - 1000, c.x + 3000, c.y + 3000, c.z + 1000] as const };
  const overhead = { globalId: "slab-over", name: "Slab", ifcClass: "IfcSlab", kind: "slab", box: [c.x - 3000, c.y - 3000, c.z + box.halfSize.z * 0.6, c.x + 3000, c.y + 3000, c.z + box.halfSize.z * 0.9] as const };
  const arch: LinkedSurfaceSource = { linkId: "link-arch", modelId: "arch.ifc", label: "Architecture", discipline: "architecture", elements: [wallIn, wallFar, space, overhead] };
  const only = (...els: LinkedSurfaceSource["elements"]): LinkedSurfaceSource => ({ ...arch, elements: els });
  const prims = (m: ModelState, linked3d?: readonly LinkedSurfaceSource[]) => buildViewScene(m, "v-fit", [], linked3d ? { linked3d } : {}).scene.primitives;
  const halftone = (ps: readonly Primitive[]) => lines(ps).filter((p) => p.tone === "halftone").length;

  it("draws a linked wall inside the box as halftone context, and nothing for one outside it", () => {
    const bare = prims(model);
    const withWall = prims(model, [only(wallIn)]);
    expect(halftone(withWall)).toBeGreaterThan(halftone(bare));
    // The view's own work is never hidden by the context.
    expect(lines(withWall).filter((p) => p.tone !== "halftone")).toEqual(lines(bare).filter((p) => p.tone !== "halftone"));
    expect(prims(model, [only(wallFar)])).toEqual(bare);
  });

  it("prints an explicitly visible overhead category only on its selected link and inside the crop", () => {
    const ceiling = { ...overhead, name: "Ceiling", kind: "covering", ifcClass: "IfcCovering" };
    const fixture = only(ceiling);
    const display = (category: { visible?: boolean; halftone?: boolean }, visible = true) =>
      apply(model, [{ type: "set_view_properties", viewId: "v-fit", props: { references: {
        "link-arch": { visible, halftone: true, categories: { IFCCOVERING: category } },
      } } } as Command]);
    for (const m of [model, display({ visible: false }), display({ halftone: false }), display({ visible: true }, false)]) {
      expect(prims(m, [fixture])).toEqual(prims(m));
    }
    const shown = display({ visible: true });
    const bare = prims(shown);
    expect(halftone(prims(shown, [fixture]))).toBeGreaterThan(halftone(bare));
    expect(prims(shown, [{ ...fixture, linkId: "other" }])).toEqual(bare);
    expect(prims(shown, [only(overhead, space, { ...ceiling, box: wallFar.box })])).toEqual(bare);
  });

  it.each(["IfcSlabStandardCase", "IfcSlabElementedCase", "IfcPlateStandardCase"])("applies overhead and hidden settings to %s", (ifcClass) => {
    const category = ifcClass.startsWith("IfcSlab") ? "IFCSLAB" : "IFCPLATE";
    const source = only({ ...overhead, ifcClass });
    const display = (categories: Record<string, { visible: boolean }>) =>
      apply(model, [{ type: "set_view_properties", viewId: "v-fit", props: { references: {
        "link-arch": { visible: true, halftone: true, categories },
      } } } as Command]);
    const hidden = display({ [category]: { visible: false } });
    const shown = display({ [category]: { visible: true } });
    const exceptOne = display({ [category]: { visible: true }, [ifcClass.toUpperCase()]: { visible: false } });
    for (const m of [model, hidden, exceptOne]) expect(prims(m, [source])).toEqual(prims(m));
    expect(halftone(prims(shown, [source]))).toBeGreaterThan(halftone(prims(shown)));
    expect(prims(hidden, [only({ ...wallIn, ifcClass })])).toEqual(prims(hidden));
  });

  it("keeps sheet renders isolated across opt-out and refreshed geometry under the same link ID", async () => {
    const req = { kind: "sheet" as const, targetId: "sheet-p108", label: "Pipe iso", maxPx: 920 };
    const crop = (SHOWCASE.elements["view-p108-dcw-service-iso"] as ViewElement).props!.cropBox3d!;
    const { x, y } = crop.center;
    const context = { linked3d: [only({ ...wallIn, box: [x - 1500, y - 100, 0, x + 1500, y + 100, 3000] })] };
    const off = { ...req, linkedModels: false };
    const [withWall, withoutWall] = await renderScriptRequests(SHOWCASE, [req, off], context);
    const [bare, restored] = await renderScriptRequests(SHOWCASE, [off, req], context);
    const [refreshed] = await renderScriptRequests(SHOWCASE, [req], { linked3d: [only(wallFar)] });
    expect(withWall!.png.equals(withoutWall!.png)).toBe(false);
    expect(restored!.png.equals(withWall!.png)).toBe(true);
    expect(bare!.png.equals(withoutWall!.png)).toBe(true);
    expect(refreshed!.png.equals(withoutWall!.png)).toBe(true);
  });

  it("leaves out spaces and overhead slabs, a hidden linked model and a render that opts out", async () => {
    const bare = prims(model);
    expect(prims(model, [only(space, overhead)])).toEqual(bare);
    const hidden = apply(model, [{ type: "set_view_properties", viewId: "v-fit", props: { references: { "link-arch": { visible: false, halftone: true } } } } as Command]);
    expect(prims(hidden, [arch])).toEqual(prims(hidden));
    const req = { kind: "view" as const, targetId: "v-fit", label: "Fit", maxPx: 400 };
    expect(renderNeedsLinked3d(model, [req])).toBe(true);
    expect(renderNeedsLinked3d(model, [{ ...req, linkedModels: false }])).toBe(false);
    const plan = Object.values(model.elements).find((e) => e.kind === "view" && e.viewType === "floor_plan" && !e.deleted)!;
    expect(renderNeedsLinked3d(model, [{ ...req, targetId: plan.id }])).toBe(false);
    const [withLinks] = await renderScriptRequests(model, [req], { linked3d: [arch] });
    const [optedOut] = await renderScriptRequests(model, [{ ...req, linkedModels: false }], { linked3d: [arch] });
    const [none] = await renderScriptRequests(model, [req]);
    expect(optedOut!.png.equals(none!.png)).toBe(true);
    expect(withLinks!.png.equals(none!.png)).toBe(false);
  });
});
