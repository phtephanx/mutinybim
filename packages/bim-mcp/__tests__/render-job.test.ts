/**
 * @jest-environment node
 *
 * A presentation render job (rendering.renderStill / renderFlythrough) runs
 * in a worker thread on the saved revision and comes back as an export file:
 * a PNG still of the size asked, a ZIP of PNG frames with flythrough.json,
 * labelled with its quality tier. A job over a limit, past its time, or with
 * nothing to draw is refused in words, and nothing is saved. A glowing
 * material lights a closed room at night.
 */
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { DEFAULT_SETTINGS, VIEW_LIGHT_ENVIRONMENTS as RENDER_LIGHT_PRESETS, partGeometryReady, setPartMeshProvider, type CameraPath, type ModelState } from "@permitzip/bim-kernel";
import { KIT_EXAMPLE_SOURCES, PRESENTATION_RENDER_LIMITS, RENDER_QUALITY_TIER, type ScriptExportRequest } from "@permitzip/bim-script";
import { PRESENTATION_RENDER_DUSK_IMAGE, PRESENTATION_RENDER_IMAGE, showcasePresentationRenderSheet } from "../../bim-first-party/src/seed/showcase-presentation-render";
import { SCENE_LIGHTING_PRESETS } from "../../bim-viewer-3d/src/scene-lighting";
import { LOCAL_SCHEMAS, createBimToolServer, type BimToolHost } from "../src";
import { runExample } from "../src/examples";
import { createLocalHost, startInMemoryModelServer } from "../src/local";
import { RenderJobError, renderLighting, renderPresentation } from "../src/render/job";
import { exportScriptRequests } from "../src/scripts/export-files";
import { describeScriptExports } from "../src/scripts/deferred-export";
import { withSuiteRunner } from "../testing/local-runner";
import { modeledPartModel } from "../testing/modeled-part";
import { decodePng, readZip } from "../testing/render-files";

const REPO_ROOT = resolve(__dirname, "../../..");
const runner = withSuiteRunner(REPO_ROOT);

let model: ModelState;
let viewId: string;

beforeAll(async () => {
  // The worked example's pavilion, saved: the renders read it as a host does after an apply.
  const run = await runExample(KIT_EXAMPLE_SOURCES["presentation-render"] ?? "", { repoRoot: REPO_ROOT, modelId: "render-job", runner });
  model = run.model;
  const view = Object.values(model.elements).find((e) => e.kind === "view" && (e as { name?: string }).name === "Pavilion entry");
  if (!view) throw new Error("the example saved no Pavilion entry view");
  viewId = view.id;
}, 120_000);

const still = (render: Partial<Extract<ScriptExportRequest["render"], { kind: "still" }>> = {}, scope: ScriptExportRequest["scope"] = { kind: "view", viewId }): ScriptExportRequest => ({
  target: "still",
  scope,
  label: "Entry",
  fileName: "entry.png",
  render: { kind: "still", width: 96, height: 54, samples: 4, bounces: 1, ...render },
});

const PATH: CameraPath = {
  id: "approach",
  name: "Approach",
  fps: 30,
  loop: false,
  keyframes: [
    { timeSec: 0, eyeMm: { x: -18000, y: -21000, z: 7000 }, targetMm: { x: 6000, y: 3600, z: 1800 }, fovDeg: 45 },
    { timeSec: 1, eyeMm: { x: -6700, y: -10400, z: 1800 }, targetMm: { x: 6000, y: 2400, z: 2100 }, fovDeg: 45 },
  ],
};

describe("presentation render job", () => {
  it("path traces a still from the saved view into a PNG of the size asked, labelled with its tier", async () => {
    const [file] = await exportScriptRequests(model, [still()], { render: { threads: 2 } });
    expect(file).toMatchObject({ target: "still", fileName: "entry.png", mime: "image/png", revision: model.revision });
    const png = decodePng((await renderPresentation(model, still(), { threads: 1 })).bytes);
    expect([png.width, png.height]).toEqual([96, 54]);
    expect(png.text.Software).toBe("MutinyBIM CPU path tracer");
    expect(png.text.Description).toMatch(/^cpu_path_traced: 4 samples, 1 bounces, sun at 16:30/);
    const render = (file!.metadata as { render: Record<string, unknown> }).render;
    expect(render).toMatchObject({ kind: "still", quality_tier: RENDER_QUALITY_TIER, width: 96, height: 54, samples: 4, frames: 1, view_id: viewId, camera: { crop_box: true } });
    expect(Number(render.mean_luma)).toBeGreaterThan(40);
    expect(Number(render.triangles)).toBeGreaterThan(20);
  }, 60_000);

  it("does not expose hidden geometry when rendering a saved view", async () => {
    const view = model.elements[viewId]!;
    if (view.kind !== "view") throw new Error("expected a saved view");
    const hidden = { ...view, props: { ...view.props, hiddenElementIds: Object.keys(model.elements) } };
    const copy = { ...model, elements: { ...model.elements, [viewId]: hidden } };
    await expect(renderPresentation(copy, still())).rejects.toThrow(/has no visible geometry/);
    await expect(renderPresentation(copy, still({}, { kind: "model" }), { threads: 1 })).resolves.toMatchObject({ mime: "image/png" });
  }, 60_000);

  it("gives the same PNG for the same revision, request and thread count", async () => {
    const a = await renderPresentation(model, still(), { threads: 1 });
    const b = await renderPresentation(model, still(), { threads: 3 });
    expect(Buffer.from(a.bytes).equals(Buffer.from(b.bytes))).toBe(true);
  }, 60_000);

  it("renders a flythrough as a ZIP of numbered PNG frames with its cameras in flythrough.json", async () => {
    const request: ScriptExportRequest = { target: "flythrough", scope: { kind: "model" }, label: "Approach", render: { kind: "flythrough", width: 48, height: 32, samples: 1, bounces: 1, fps: 4, path: PATH } };
    const done = await renderPresentation(model, request, { threads: 2 });
    expect([done.mime, done.extension]).toEqual(["application/zip", ".zip"]);
    const zip = readZip(done.bytes);
    expect([...zip.keys()]).toEqual(["frame-0001.png", "frame-0002.png", "frame-0003.png", "frame-0004.png", "frame-0005.png", "flythrough.json", "README.txt"]);
    for (const name of ["frame-0001.png", "frame-0005.png"]) {
      const frame = decodePng(zip.get(name)!);
      expect([frame.width, frame.height]).toEqual([48, 32]);
    }
    // The camera moves: the first and last frames differ.
    expect(Buffer.from(zip.get("frame-0001.png")!).equals(Buffer.from(zip.get("frame-0005.png")!))).toBe(false);
    const manifest = JSON.parse(new TextDecoder().decode(zip.get("flythrough.json"))) as { frames: number; fps: number; quality_tier: string; model_revision: number; cameras: { frame: number; time_sec: number; eye_mm: number[] }[] };
    expect(manifest).toMatchObject({ frames: 5, fps: 4, quality_tier: RENDER_QUALITY_TIER, model_revision: model.revision });
    expect(manifest.cameras.map((c) => c.time_sec)).toEqual([0, 0.25, 0.5, 0.75, 1]);
    expect(manifest.cameras[4]!.eye_mm).toEqual([-6700, -10400, 1800]);
    expect(new TextDecoder().decode(zip.get("README.txt"))).toContain("ffmpeg -framerate 4 -i frame-%04d.png");
    expect(done.metadata.render).toMatchObject({ kind: "flythrough", frames: 5, fps: 4, duration_sec: 1 });
  }, 60_000);

  it("refuses a job over a limit in words before tracing, even when it skips the kit", async () => {
    await expect(renderPresentation(model, still({ width: 4000, height: 2000 }))).rejects.toThrow(/at most 2,560 pixels on a side .* Nothing was rendered\.$/);
    await expect(renderPresentation(model, still({ samples: 512 }))).rejects.toThrow(/at most 256 samples per pixel; 512 were asked\. Lower samples\. Nothing was rendered\./);
    await expect(renderPresentation(model, still({ width: 1920, height: 1080, samples: 64 }))).rejects.toThrow(/over the 66\.4 million one job may trace\. Lower samples, size\. Nothing was rendered\./);
    const long = { ...PATH, keyframes: [PATH.keyframes[0]!, { ...PATH.keyframes[1]!, timeSec: 45 }] };
    const fly = (fps: number, path = PATH): ScriptExportRequest => ({ target: "flythrough", scope: { kind: "model" }, label: "Too much", render: { kind: "flythrough", width: 320, height: 180, samples: 1, bounces: 1, fps, path } });
    await expect(renderPresentation(model, fly(12, long))).rejects.toThrow(/at most 30 s of its camera path; this path is 45\.0 s/);
    await expect(renderPresentation(model, fly(60))).rejects.toThrow(/at most 30 frames per second; 60 were asked/);
    await expect(exportScriptRequests(model, [still(), still({ samples: 999 })], { render: { threads: 1 } })).rejects.toThrow(RenderJobError);
  });

  it("checks every render before it starts the first, independently of the kit", async () => {
    // The empty model would fail the first scene load if validation ran too late.
    const empty = { ...model, elements: {} };
    const job = still({}, { kind: "model" });
    await expect(exportScriptRequests(empty, [job, job, job])).rejects.toThrow(/at most 2 renders per run/);
    await expect(exportScriptRequests(empty, [job, still({ width: 4000 })])).rejects.toThrow(/at most 2,560 pixels/);
    await expect(exportScriptRequests(empty, [{ ...job, target: "glb" }])).rejects.toThrow(/exports as target "still"/);
    await expect(exportScriptRequests(empty, [still({}, { kind: "sheet", sheetId: "s1" })])).rejects.toThrow(/a render's scope/);
  });

  it("stops a job that runs past its time, and refuses a model over the triangle limit or with nothing to draw", async () => {
    await expect(renderPresentation(model, still({ width: 640, height: 360, samples: 64 }), { threads: 1, timeoutMs: 100 }))
      .rejects.toThrow("The render ran past 0.1 s and was stopped. Nothing was saved. Lower samples, size or bounces, and render again.");
    await expect(renderPresentation(model, still(), { maxTriangles: 10 })).rejects.toThrow(/^The saved model is [\d,]+ triangles; a render job traces at most 10\. .*Nothing was rendered\.$/);
    // A host can lower the limit, never raise it.
    await expect(renderPresentation(model, still(), { maxTriangles: 1e9, threads: 1 })).resolves.toMatchObject({ mime: "image/png" });
    const empty: ModelState = { modelId: "empty", revision: 3 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    await expect(renderPresentation(empty, still({}, { kind: "model" }))).rejects.toThrow("The saved model has nothing to render: no element has 3D geometry. Nothing was rendered.");
    await expect(renderPresentation(model, still({}, { kind: "view", viewId: "view-missing" }))).rejects.toThrow(/"view-missing" isn't a saved 3D view in revision \d+\. .*Nothing was rendered\./);
  }, 60_000);

  it("warns in words when the picture comes out nearly black", async () => {
    const done = await renderPresentation(model, still({ atmosphere: { lightingPreset: "night_blackout", useSolarTime: false, exposureOffset: -4 } }), { threads: 1 });
    expect(done.warnings).toContainEqual(expect.stringMatching(/^The picture is nearly black\. At evening or night, or in a view with no sky, only glowing \(emissive\) materials light the scene/));
  }, 60_000);

  it("reports how far it has traced, from 0 to 1", async () => {
    const seen: number[] = [];
    await renderPresentation(model, still({ width: 64, height: 64 }), { threads: 2, onProgress: (f) => seen.push(f) });
    expect(seen[0]).toBe(0);
    expect(seen.at(-1)).toBe(1);
    expect(seen.every((f, i) => f >= 0 && f <= 1 && (i === 0 || f >= seen[i - 1]!))).toBe(true);
  }, 60_000);

  it("names what a request is missing", async () => {
    const { id: _id, ...noId } = PATH;
    const request = { target: "flythrough", scope: { kind: "model" }, label: "No id", render: { kind: "flythrough", width: 48, height: 32, samples: 1, bounces: 1, fps: 4, path: noId } } as unknown as ScriptExportRequest;
    await expect(renderPresentation(model, request)).rejects.toThrow(/^The render request isn't one this host reads: path\.id: .*Nothing was rendered\.$/);
  });

  it("describes a render in the export preview before anything runs", () => {
    expect(describeScriptExports([still()])).toEqual([`Render "Entry" on the server, path traced (view ${viewId}, 96 × 54 PNG, 4 samples) to "entry.png".`]);
  });
});

describe("modeled parts", () => {
  // One round tank drawn from a solid model (a curved side of many triangles), whose simplified geometry is its 12-triangle box.
  const tank = modeledPartModel();
  const overview: ScriptExportRequest = { target: "still", scope: { kind: "model" }, label: "Tank", render: { kind: "still", width: 48, height: 32, samples: 1, bounces: 1 } };
  const NOT_LOADED = /the solid geometry engine is not loaded/;
  afterAll(() => setPartMeshProvider(null));

  it("are traced from their solids: the render job loads the engine itself, as a render machine that never opened a model must", async () => {
    setPartMeshProvider(null);
    const done = await renderPresentation(tank, overview, { threads: 1 });
    expect(partGeometryReady()).toBe(true);
    expect(done.warnings.join("\n")).not.toMatch(NOT_LOADED);
    expect(done.counts.triangles).toBeGreaterThan(12);
  }, 60_000);

  it("say in words when the engine can't load, and only then fall back to their simplified bounding geometry", async () => {
    setPartMeshProvider(null);
    const done = await renderPresentation(tank, overview, { threads: 1, solidEngine: () => Promise.reject(new Error("manifold-3d is missing")) });
    expect(done.warnings[0]).toBe("The solid geometry engine didn't load on the machine that made this render (manifold-3d is missing), so modeled parts were traced from their simplified bounding geometry, as the notes below name. Render again; if this note comes back, tell the server's operator.");
    expect(done.warnings).toContainEqual('unit: the solid geometry engine is not loaded, so "Tank" was exported from its simplified bounding geometry.');
    expect(done.counts.triangles).toBe(12);
  }, 60_000);

  it("draw from their solids in a run's ctx.render picture too: the run loads the engine before it draws a view or sheet", async () => {
    const models = startInMemoryModelServer();
    await models.seed({ ...model, modelId: "render-picture" });
    const order: string[] = [];
    const base = createLocalHost({ server: models, repoRoot: REPO_ROOT, runner, partGeometry: async () => {} });
    const host: BimToolHost = {
      ...base,
      drawingEngine: async () => void order.push("engine"),
      renderImages: async (...args) => {
        order.push("picture");
        return base.renderImages!(...args);
      },
    };
    const server = createBimToolServer({ schemas: LOCAL_SCHEMAS, host });
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "render-picture-test", version: "1.0.0" });
    try {
      await Promise.all([server.connect(b), client.connect(a)]);
      const source = `import { defineScript } from "@permitzip/bim-script";
export default defineScript({ kind: "layout", reads: { kinds: ["view"] }, parameters: {}, run(ctx) {
  ctx.render({ kind: "view", targetId: ${JSON.stringify(viewId)}, label: "Entry" });
} });`;
      const read = await client.callTool({ name: "bim_run_script", arguments: { model_id: "render-picture", script: { source } } });
      expect((read.content as { type: string }[]).some((c) => c.type === "image")).toBe(true);
      expect(order).toEqual(["engine", "picture"]);
    } finally {
      await client.close();
      await models.close();
    }
  }, 120_000);

  it("leave a model without modeled parts alone: no engine is asked for", async () => {
    setPartMeshProvider(null);
    const load = jest.fn(() => Promise.resolve());
    await renderPresentation(model, still(), { threads: 1, solidEngine: load });
    expect(load).not.toHaveBeenCalled();
  }, 60_000);
});

describe("glowing materials at night", () => {
  // A closed 16 × 12 ft room, 10 ft high, with a 4 × 4 ft panel under the ceiling in the warm uplight lens material.
  const GLOW_ROOM = `import { building, defineScript, rendering, units } from "@permitzip/bim-script";
const { ft, in: inch } = units;
const at = (x: number, y: number) => ({ x: ft(x), y: ft(y) });
export default defineScript({ kind: "layout", reads: { levels: true }, parameters: {}, run(ctx) {
  const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
  const ceiling = building.level(ctx, { name: "Ceiling", elevation: ft(10) });
  const room = [at(0, 0), at(16, 0), at(16, 12), at(0, 12)];
  building.floor(ctx, { level, points: room, thickness: inch(6) });
  building.walls(ctx, { level, points: room, closed: true, thickness: inch(6), height: ft(10) });
  building.floor(ctx, { level: ceiling, points: room, thickness: inch(6) });
  const panel = building.floor(ctx, { level, points: [at(6, 4), at(10, 4), at(10, 8), at(6, 8)], baseOffset: ft(9.5), thickness: inch(2), mark: "GLOW" });
  rendering.setMaterial(ctx, panel, "civil.uplight_2700k");
  ctx.label("A closed room lit by a glowing panel");
} });`;
  let room: ModelState;
  beforeAll(async () => {
    room = (await runExample(GLOW_ROOM, { repoRoot: REPO_ROOT, modelId: "glow-room", runner })).model;
  }, 120_000);

  const inside = (): ScriptExportRequest => ({
    target: "still",
    scope: { kind: "model" },
    label: "Glow room",
    render: {
      kind: "still", width: 64, height: 40, samples: 8, bounces: 2,
      camera: { eyeMm: { x: 600, y: 600, z: 1500 }, targetMm: { x: 4300, y: 3000, z: 900 }, fovDeg: 75 },
      atmosphere: { lightingPreset: "night_blackout", useSolarTime: false },
    },
  });

  it("light the room they're in, the same on one thread and several", async () => {
    const one = await renderPresentation(room, inside(), { threads: 1 });
    const three = await renderPresentation(room, inside(), { threads: 3 });
    expect(Buffer.from(one.bytes).equals(Buffer.from(three.bytes))).toBe(true);
    const render = one.metadata.render as Record<string, unknown>;
    expect(Number(render.glowing_triangles)).toBeGreaterThan(0);
    // Twice the "nearly black" line, and no such warning.
    expect(Number(render.mean_luma)).toBeGreaterThan(24);
    expect(one.warnings.join(" ")).not.toMatch(/nearly black/);
    expect(one.summary).toMatch(/glowing triangles? lighting the scene\)\.$/);
  }, 60_000);

  it("leave the same room dark without them", async () => {
    const elements = Object.fromEntries(Object.entries(room.elements).filter(([, el]) => !JSON.stringify(el).includes("civil.uplight_2700k")));
    expect(Object.keys(elements).length).toBe(Object.keys(room.elements).length - 1);
    const dark = await renderPresentation({ ...room, elements }, inside(), { threads: 1 });
    expect(dark.metadata.render).toMatchObject({ glowing_triangles: 0 });
    expect(Number((dark.metadata.render as Record<string, unknown>).mean_luma)).toBeLessThan(12);
    expect(dark.warnings).toContainEqual(expect.stringMatching(/^The picture is nearly black/));
  }, 60_000);
});

describe("render light", () => {
  it("keeps every light preset equal to the 3D viewer's", () => {
    for (const [id, preset] of Object.entries(RENDER_LIGHT_PRESETS)) {
      const viewer = SCENE_LIGHTING_PRESETS[id as keyof typeof SCENE_LIGHTING_PRESETS];
      for (const [key, value] of Object.entries(preset)) expect([id, key, viewer[key as keyof typeof viewer]]).toEqual([id, key, value]);
    }
  });

  it("follows saved solar settings and carries the rounded minute into the hour", () => {
    expect(renderLighting(model, { lightingPreset: "afternoon", localTimeHours: 16.9999 }).words).toMatch(/^sun at 17:00/);
    expect(renderLighting(model, { dayOfYear: 100 }).words).toMatch(/^sun at 14:00 on day 100/);
    expect(renderLighting(model, { useSolarTime: true }).words).toMatch(/^sun at 14:00 on day 172/);
    expect(renderLighting(model, { localTimeHours: 23.9999 }).words).toMatch(/^sun at 00:00/);
    expect(renderLighting(model, { lightingPreset: "dusk", localTimeHours: 16.9999, useSolarTime: false }).words).toBe("dusk light preset");
  });

  it("puts the noon preset's sun high in the sky and the night preset's light far dimmer", () => {
    const noon = renderLighting(model, { lightingPreset: "noon" });
    expect(noon.words).toBe("noon light preset");
    expect(noon.lighting.sunDirection[2]).toBeCloseTo(Math.sin((62 * Math.PI) / 180), 5);
    const night = renderLighting(model, { lightingPreset: "night", exposureOffset: 1 });
    expect(night.words).toBe("night light preset, exposure +1 stops");
    expect(night.lighting.sunIrradiance[0]).toBeLessThan(noon.lighting.sunIrradiance[0] * 0.3);
  });
});

describe("Showcase G-029", () => {
  const commands = showcasePresentationRenderSheet();
  it("shows a still the render job wrote, byte for byte, with its renderer and settings in the PNG", () => {
    const image = commands.find((c) => c.type === "add_drawing_item" && c.itemId === PRESENTATION_RENDER_IMAGE) as { figure: { image: { uri: string; mime: string } } } | undefined;
    const [head, data] = (image?.figure.image.uri ?? "").split(",");
    expect(head).toBe("data:image/png;base64");
    const png = decodePng(Buffer.from(data ?? "", "base64"));
    expect([png.width, png.height, png.text.Software]).toEqual([480, 270, "MutinyBIM CPU path tracer"]);
    expect(png.text.Description).toMatch(/^cpu_path_traced: 128 samples, 2 bounces, sun at 13:30 on day 172/);
  });

  it("shows the amenity deck at dusk as the render job wrote it, lit by its glowing materials", () => {
    const image = commands.find((c) => c.type === "add_drawing_item" && c.itemId === PRESENTATION_RENDER_DUSK_IMAGE) as { figure: { image: { uri: string; mime: string } } } | undefined;
    const [head, data] = (image?.figure.image.uri ?? "").split(",");
    expect(head).toBe("data:image/png;base64");
    const png = decodePng(Buffer.from(data ?? "", "base64"));
    expect([png.width, png.height, png.text.Software]).toEqual([480, 270, "MutinyBIM CPU path tracer"]);
    expect(png.text.Description).toMatch(/^cpu_path_traced: 256 samples, 2 bounces, dusk light preset, exposure \+1 stops, with [\d,]+ glowing triangles lighting the scene$/);
  });

  it("states the limits the job enforces", () => {
    const words = JSON.stringify(commands);
    const L = PRESENTATION_RENDER_LIMITS;
    const n = (v: number) => v.toLocaleString("en-US");
    for (const phrase of [
      `Still: ${n(L.still.maxSide)} px a side, 2560 x 1440 in all, ${L.still.maxSamples} samples, ${L.maxBounces} bounces, ${(L.still.maxWork / 1e6).toFixed(1)} million pixel samples.`,
      `Flythrough: 1280 x 720 frames, ${L.flythrough.maxSamples} samples, ${L.flythrough.maxFps} fps, ${L.flythrough.maxDurationSec} s, ${L.flythrough.maxFrames} frames.`,
      `Each job: ${L.maxRuntimeSec} s, ${L.maxTriangles / 1e6} million triangles, ${L.maxJobsPerRun} renders a run.`,
    ]) expect(words).toContain(phrase);
    expect(L.still.maxPixels).toBe(2560 * 1440);
    expect(L.flythrough.maxPixels).toBe(1280 * 720);
  });

  it("says a hosted server may render on a render machine of its own, and how that one refuses", () => {
    const words = JSON.stringify(commands);
    expect(words).toContain("A hosted server may send its renders to a render machine of its own: the same render job, the same file byte for byte");
    expect(words).toContain("When that machine is busy or out of reach, the render is refused in words.");
  });

  it("says modeled parts are traced from their solids on whichever machine renders", () => {
    expect(JSON.stringify(commands)).toContain("Modeled parts are traced from their solids, as the 3D viewer draws them, on whichever machine renders. If the solid geometry engine can't load there, the file's warnings say so.");
  });
});
