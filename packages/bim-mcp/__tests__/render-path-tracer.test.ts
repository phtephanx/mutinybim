/**
 * @jest-environment node
 *
 * The server's CPU path tracer (rendering.renderStill / renderFlythrough):
 * the same scene and settings give the same pixels, a surface the sun can't
 * reach is darker than one it can, a crop box drops what's outside it from
 * the picture and from the light, glowing surfaces light a room with no
 * sun or sky, and the PNG and ZIP it writes read back with readers written
 * apart from the writers.
 */
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Worker } from "node:worker_threads";
import { build } from "esbuild";
import type { RenderJobData } from "../src/render/worker";
import { encodePng, readPngHeader, storedZip } from "../src/render/encode";
import { buildTraceScene, toneMap, traceFrame, type TraceCamera, type TraceLighting, type TraceMesh } from "../src/render/path-tracer";
import { decodePng, readZip } from "../testing/render-files";

/** Axis-aligned horizontal quads: [x0, y0, x1, y1, z, material]. */
function quads(list: readonly (readonly [number, number, number, number, number, number])[]): TraceMesh {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const triMaterials: number[] = [];
  for (const [x0, y0, x1, y1, z, m] of list) {
    const base = positions.length / 3;
    positions.push(x0, y0, z, x1, y0, z, x1, y1, z, x0, y1, z);
    for (let i = 0; i < 4; i += 1) normals.push(0, 0, 1);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    triMaterials.push(m, m);
  }
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    indices: new Uint32Array(indices),
    triMaterials: new Uint16Array(triMaterials),
    // 0: light grey diffuse; 1: dark diffuse.
    materials: new Float32Array([0.7, 0.7, 0.7, 1, 0, 1, 0.2, 0.2, 0.2, 1, 0, 1]),
  };
}

const GROUND = [-20000, -20000, 20000, 20000, 0, 0] as const;
// Above the camera, so it never appears in the picture; it shades the ground below.
const CANOPY = [-8000, -8000, 8000, 8000, 10000, 1] as const;

const LOOK_DOWN: TraceCamera = { eye: [0, 0.001, 3000], target: [0, 0, 0], fovDeg: 40, projection: "perspective", orthoHeightMm: 1 };
const NOON: TraceLighting = {
  sunDirection: [0, 0, 1],
  sunIrradiance: [3, 3, 3],
  sunAngularRadius: 0.0047,
  skyZenith: [0.25, 0.35, 0.6],
  skyHorizon: [0.6, 0.65, 0.7],
  ground: [0.2, 0.2, 0.2],
  exposure: 1,
};
const SETTINGS = { width: 24, height: 16, samples: 8, bounces: 2, seed: 1 };

const mean = (radiance: Float32Array): number => radiance.reduce((a, b) => a + b, 0) / radiance.length;
const sha256 = (radiance: Float32Array): string => createHash("sha256").update(Buffer.from(radiance.buffer, radiance.byteOffset, radiance.byteLength)).digest("hex");

const DARK: TraceLighting = { ...NOON, sunIrradiance: [0, 0, 0], skyZenith: [0, 0, 0], skyHorizon: [0, 0, 0], ground: [0, 0, 0] };

/**
 * A closed 4 × 4 × 3 m room, every face turned inward, light grey (material 0),
 * with a 1 × 1 m panel 50 mm under the ceiling (material 2). Nothing else
 * lights it: no sun, no sky, no way out.
 */
function closedRoom(panel: { readonly glow: readonly [number, number, number] } | null): TraceMesh {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const triMaterials: number[] = [];
  const quad = (corners: readonly (readonly [number, number, number])[], n: readonly [number, number, number], m: number) => {
    const base = positions.length / 3;
    for (const c of corners) { positions.push(...c); normals.push(...n); }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    triMaterials.push(m, m);
  };
  const [x0, x1, y0, y1, z0, z1] = [-2000, 2000, -2000, 2000, 0, 3000];
  quad([[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]], [0, 0, 1], 0);
  quad([[x0, y0, z1], [x0, y1, z1], [x1, y1, z1], [x1, y0, z1]], [0, 0, -1], 0);
  quad([[x0, y0, z0], [x0, y0, z1], [x1, y0, z1], [x1, y0, z0]], [0, 1, 0], 0);
  quad([[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], [0, -1, 0], 0);
  quad([[x0, y0, z0], [x0, y1, z0], [x0, y1, z1], [x0, y0, z1]], [1, 0, 0], 0);
  quad([[x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0]], [-1, 0, 0], 0);
  if (panel) quad([[-500, -500, 2950], [-500, 500, 2950], [500, 500, 2950], [500, -500, 2950]], [0, 0, -1], 2);
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    indices: new Uint32Array(indices),
    triMaterials: new Uint16Array(triMaterials),
    materials: new Float32Array([0.7, 0.7, 0.7, 1, 0, 1, 0.2, 0.2, 0.2, 1, 0, 1, 0.9, 0.9, 0.9, 1, 0, 1]),
    ...(panel ? { emission: new Float32Array([0, 0, 0, 0, 0, 0, ...panel.glow]) } : {}),
  };
}

const IN_ROOM: TraceCamera = { eye: [-1700, -1700, 1500], target: [1000, 1000, 800], fovDeg: 70, projection: "perspective", orthoHeightMm: 1 };

async function checkRender(startRenderThread: typeof import("../src/render/thread").startRenderThread) {
  const job: RenderJobData = {
    role: "job", mesh: quads([GROUND]), frames: [{ camera: LOOK_DOWN, lighting: NOON }],
    width: 8, height: 4, samples: 1, bounces: 1, threads: 2, output: "png", pngText: {},
  };
  const worker = startRenderThread(job);
  try {
    // The job thread reports progress before its answer; the answer is the message with `ok`.
    const answer = await new Promise<{ readonly bytes: Uint8Array }>((done, fail) => {
      worker.on("message", (message: { readonly ok?: boolean; readonly bytes: Uint8Array }) => { if ("ok" in message) done(message); });
      worker.once("error", fail);
    });
    expect(answer).toMatchObject({ ok: true, frames: 1, threads: 2, triangles: 2 });
    expect(decodePng(answer.bytes)).toMatchObject({ width: 8, height: 4 });
  } finally {
    await worker.terminate();
  }
}

describe("CPU path tracer", () => {
  it("starts both job and helper threads when the host resolves imports to numeric bundle IDs", async () => {
    // A bundled parent may replace require.resolve with a module ID, unusable in a Node worker.
    jest.doMock("node:module", () => ({ ...jest.requireActual("node:module"), createRequire: () => ({ resolve: () => 42 }) }));
    try {
      const { startRenderThread } = await import("../src/render/thread");
      await checkRender(startRenderThread);
    } finally {
      jest.dontMock("node:module");
    }
  });

  it("starts a relocated CommonJS bundle from its installed package, even without sibling sources", async () => {
    const dir = await mkdtemp(join(tmpdir(), "render host #"));
    try {
      const scope = join(dir, "node_modules", "@permitzip");
      await mkdir(scope, { recursive: true });
      await symlink(resolve(__dirname, ".."), join(scope, "bim-mcp"), "junction");
      const outfile = join(dir, "server.cjs");
      await build({
        stdin: {
          resolveDir: __dirname,
          contents: `
            import { parentPort, workerData } from "node:worker_threads";
            import { startRenderThread } from "../src/render/thread";
            startRenderThread(workerData).on("message", answer => { if ("ok" in answer) parentPort.postMessage(answer); });
          `,
        },
        bundle: true, platform: "node", format: "cjs", outfile, define: { "import.meta.url": "undefined" },
      });
      // Start the real bundle in a clean Node context outside Jest's transform.
      await checkRender(workerData => new Worker(outfile, { workerData, execArgv: [] }));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it("gives the same pixels for the same scene and seed, and different noise for another seed", () => {
    const scene = buildTraceScene(quads([GROUND, CANOPY]));
    const a = traceFrame(scene, LOOK_DOWN, NOON, SETTINGS);
    const b = traceFrame(buildTraceScene(quads([GROUND, CANOPY])), LOOK_DOWN, NOON, SETTINGS);
    expect(Buffer.from(a.buffer).equals(Buffer.from(b.buffer))).toBe(true);
    const other = traceFrame(scene, LOOK_DOWN, NOON, { ...SETTINGS, seed: 2 });
    expect(Buffer.from(a.buffer).equals(Buffer.from(other.buffer))).toBe(false);
  });

  it("traces every row once when rows are split between threads", () => {
    const scene = buildTraceScene(quads([GROUND, CANOPY]));
    const whole = traceFrame(scene, LOOK_DOWN, NOON, SETTINGS);
    const out = new Float32Array(SETTINGS.width * SETTINGS.height * 3);
    for (let start = 0; start < 3; start += 1) traceFrame(scene, LOOK_DOWN, NOON, SETTINGS, { out, start, step: 3 });
    expect(Buffer.from(out.buffer).equals(Buffer.from(whole.buffer))).toBe(true);
  });

  it("shades ground the sun can't reach, and lights it again when a crop box leaves the canopy out", () => {
    const open = mean(traceFrame(buildTraceScene(quads([GROUND])), LOOK_DOWN, NOON, SETTINGS));
    const covered = buildTraceScene(quads([GROUND, CANOPY]));
    const shaded = mean(traceFrame(covered, LOOK_DOWN, NOON, SETTINGS));
    expect(shaded).toBeGreaterThan(0);
    expect(shaded).toBeLessThan(open * 0.5);
    // The crop box holds the ground and the camera but not the canopy at 10 m.
    const cropped = { ...LOOK_DOWN, cropBox: { center: [0, 0, 2500] as const, halfSize: [30000, 30000, 3000] as const, rotationDeg: 0 } };
    expect(mean(traceFrame(covered, cropped, NOON, SETTINGS))).toBeCloseTo(open, 4);
  });

  it("is black with no sun and no sky, and tone maps to sRGB bytes", () => {
    const dark = { ...NOON, sunIrradiance: [0, 0, 0] as const, skyZenith: [0, 0, 0] as const, skyHorizon: [0, 0, 0] as const, ground: [0, 0, 0] as const };
    const radiance = traceFrame(buildTraceScene(quads([GROUND])), LOOK_DOWN, dark, SETTINGS);
    expect(Math.max(...radiance)).toBe(0);
    const rgb = toneMap(traceFrame(buildTraceScene(quads([GROUND])), LOOK_DOWN, NOON, SETTINGS), 1);
    expect(rgb).toHaveLength(SETTINGS.width * SETTINGS.height * 3);
    expect(Math.min(...rgb)).toBeGreaterThan(0);
    expect(Math.max(...rgb)).toBeLessThanOrEqual(255);
  });
});

describe("glowing surfaces", () => {
  // Warm 2700 K, at the intensity the viewer draws a landscape uplight's lens.
  const GLOW = [2.4 * 1, 2.4 * 0.39, 2.4 * 0.1] as const;

  it("light a closed room with no sun or sky, the same on one thread and several", () => {
    const lit = buildTraceScene(closedRoom({ glow: GLOW }));
    const whole = traceFrame(lit, IN_ROOM, DARK, SETTINGS);
    // Without the panel the room is black; with it every surface the panel faces is lit.
    expect(Math.max(...traceFrame(buildTraceScene(closedRoom(null)), IN_ROOM, DARK, SETTINGS))).toBe(0);
    const rgb = toneMap(whole, 1);
    let luma = 0;
    for (let i = 0; i < rgb.length; i += 3) luma += 0.2126 * rgb[i]! + 0.7152 * rgb[i + 1]! + 0.0722 * rgb[i + 2]!;
    // The render job calls a picture under a mean luma of 12 "nearly black"; this one is well over twice that.
    expect(luma / (rgb.length / 3)).toBeGreaterThan(24);
    // Rows split between threads trace the same pixels, and the shared hierarchy carries the same lights.
    const shared = buildTraceScene(closedRoom({ glow: GLOW }), { shared: true });
    const out = new Float32Array(SETTINGS.width * SETTINGS.height * 3);
    for (let start = 0; start < 4; start += 1) traceFrame(shared, IN_ROOM, DARK, SETTINGS, { out, start, step: 4 });
    expect(sha256(out)).toBe(sha256(whole));
  });

  it("give a floor under a glowing ceiling its albedo times the glow, whether a bounce or a light sample finds it", () => {
    // A black 6 × 6 m ceiling 1 m up glows at radiance 1 over a 0.7 grey floor. From the floor's middle the
    // ceiling's view factor is 4 × (1/π)(3/√10)·atan(3/√10) = 0.917, so the floor's radiance is 0.7 × 0.917.
    // Bounces add nothing (the ceiling reflects no light), so the light sample alone and the two strategies weighed together agree.
    const mesh = quads([[-1e6, -1e6, 1e6, 1e6, 0, 0], [-3000, -3000, 3000, 3000, 1000, 1]]);
    const glowing: TraceMesh = { ...mesh, materials: new Float32Array([0.7, 0.7, 0.7, 1, 0, 1, 0, 0, 0, 1, 0, 1]), emission: new Float32Array([0, 0, 0, 1, 1, 1]) };
    const scene = buildTraceScene(glowing);
    const camera: TraceCamera = { eye: [0, 0.001, 500], target: [0, 0, 0], fovDeg: 30, projection: "perspective", orthoHeightMm: 1 };
    for (const bounces of [0, 1, 3]) {
      expect(mean(traceFrame(scene, camera, DARK, { width: 8, height: 8, samples: 64, bounces, seed: 1 }))).toBeCloseTo(0.7 * 0.917, 1);
    }
  });

  it("draw at their own radiance when the camera sees them", () => {
    const scene = buildTraceScene(closedRoom({ glow: [2, 1, 0.5] }));
    const up: TraceCamera = { eye: [0, 0.001, 1500], target: [0, 0, 3000], fovDeg: 10, projection: "perspective", orthoHeightMm: 1 };
    const seen = traceFrame(scene, up, DARK, { width: 4, height: 4, samples: 4, bounces: 0, seed: 1 });
    // The panel faces down at the camera; bounces 0 leaves only its own light.
    for (let i = 0; i < seen.length; i += 3) expect([seen[i], seen[i + 1], seen[i + 2]]).toEqual([2, 1, 0.5]);
  });

  it("leave a scene with nothing glowing exactly as it rendered before glowing surfaces lit anything", () => {
    // Pixels pinned from the renderer before emission was added: no extra random numbers are drawn when nothing glows.
    const mesh = quads([GROUND, CANOPY]);
    const oblique: TraceCamera = { eye: [0, -6000, 1500], target: [0, 0, 500], fovDeg: 60, projection: "perspective", orthoHeightMm: 1 };
    const before = ["d1644bf49afe721c0c1c653bbff39cdb7c3321e07c76a3168a82d25ae68e4108", "e2ee839e54f980f15e442c60bb4c12bb777af8bf607d1a7043c4155ac58207f4"];
    for (const scene of [buildTraceScene(mesh), buildTraceScene({ ...mesh, emission: new Float32Array(6) })]) {
      expect(scene.lights).toBeNull();
      expect([sha256(traceFrame(scene, LOOK_DOWN, NOON, SETTINGS)), sha256(traceFrame(scene, oblique, NOON, SETTINGS))]).toEqual(before);
    }
  });
});

describe("render files", () => {
  it("writes a PNG whose header, pixels and text read back", () => {
    const width = 5;
    const height = 3;
    const rgb = new Uint8Array(width * height * 3).map((_, i) => (i * 37) & 0xff);
    const png = encodePng(rgb, width, height, { Software: "MutinyBIM CPU path tracer", Description: "cpu_path_traced: 4 samples" });
    expect(readPngHeader(png)).toEqual({ width, height, bitDepth: 8, colorType: 2 });
    const decoded = decodePng(png);
    expect([decoded.width, decoded.height]).toEqual([width, height]);
    expect(Buffer.from(decoded.rgb).equals(Buffer.from(rgb))).toBe(true);
    expect(decoded.text).toEqual({ Software: "MutinyBIM CPU path tracer", Description: "cpu_path_traced: 4 samples" });
    expect(readPngHeader(new Uint8Array(40))).toBeNull();
  });

  it("writes a stored ZIP whose entries read back byte for byte, the same bytes every time", () => {
    const frame = encodePng(new Uint8Array(12), 2, 2, {});
    const entries = [{ name: "frame-0001.png", data: frame }, { name: "flythrough.json", data: new TextEncoder().encode('{"frames":1}\n') }];
    const zip = storedZip(entries);
    const read = readZip(zip);
    expect([...read.keys()]).toEqual(["frame-0001.png", "flythrough.json"]);
    expect(Buffer.from(read.get("frame-0001.png")!).equals(Buffer.from(frame))).toBe(true);
    expect(new TextDecoder().decode(read.get("flythrough.json"))).toBe('{"frames":1}\n');
    expect(Buffer.from(storedZip(entries)).equals(Buffer.from(zip))).toBe(true);
  });
});
