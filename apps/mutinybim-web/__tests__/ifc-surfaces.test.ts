/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { DEFAULT_SETTINGS, asElementId, asRevision, referenceSurfaceContacts, type ViewElement } from "@permitzip/bim-kernel";
import type { IfcReference } from "@permitzip/bim-script/model-files";
import { hostedPlans, scriptPlans } from "../src/ifc-plan-backgrounds";
import { OccurrenceFaces } from "../src/ifc-faces";
import { Elevations } from "../src/ifc-elevations";
import { fragmentReader, hostedSurfaces } from "../src/ifc-surfaces";

const allow = async () => true;
function fixture(id: string): IfcReference {
  const version = (v: string) => ({
    id: v, number: 1, bytes: 1, fragBytes: 2, fileId: "private", originalFileName: "private",
    createdAt: "now", suppliedBy: { name: "private", organization: null },
  });
  return {
    id, label: id, currentVersionId: id + "-active", disciplines: ["architecture"], contributor: null,
    adjustment: { x: 0, y: 0, z: 0, rotationDeg: 0 }, adjustedAt: null,
    versions: [version(id + "-old"), version(id + "-active")],
  };
}

test("concurrent Main reads never use a shared project key, previous version or private metadata", async () => {
  const read = jest.fn(async (_version: string) => ({ elements: [], skipped: 0 }));
  const load = hostedSurfaces(async id => [fixture(id)], read);
  const [a, b] = await Promise.all([load("m-a", allow), load("m-b", allow)]);
  expect(a.sources[0]?.modelId).toBe("m-a");
  expect(b.sources[0]?.modelId).toBe("m-b");
  expect(read.mock.calls.map(c => c[0]).sort()).toEqual(["m-a-active", "m-b-active"]);
  expect(JSON.stringify([a, b])).not.toContain("private");
});

test("a copy cannot inherit Main and revocation, version changes or errors release no geometry", async () => {
  let allowed = true;
  let current = "m-a";
  const list = jest.fn(async () => [fixture(current)]);
  const load = hostedSurfaces(list, async () => {
    allowed = false;
    current = "m-b";
    return { elements: [], skipped: 0 };
  });
  expect((await load("m-a~copy", allow)).sources).toEqual([]);
  expect((await load("m-a", async () => false)).sources).toEqual([]);
  expect(list).not.toHaveBeenCalled();
  expect((await load("m-a", allow)).sources).toEqual([]);
  allowed = true;
  expect((await load("m-a", async () => allowed)).sources).toEqual([]);
  const unavailable = hostedSurfaces(list, async () => { throw new Error("private"); });
  expect(await unavailable("m-a", allow)).toMatchObject({ sources: [], note: expect.stringContaining("unverified") });
});

test("the viewer's synthetic studio wall is recentered, rotated, translated and measured in host mm", async () => {
  const folder = await mkdtemp(join(tmpdir(), "ifc-surface-test-"));
  try {
    const output = join(folder, "studio.frag");
    await promisify(execFile)(process.execPath, ["--import", "tsx", "packages/bim-devserver/src/linked-convert.ts", "scripts/bim/studio.ifc", output]);
    const bytes = await readFile(output);
    const read = fragmentReader({ open: async (key, sizeBytes) => ({
      info: { key, sizeBytes, modifiedAt: new Date(0).toISOString() }, body: new Response(Uint8Array.from(bytes)).body!,
    }) });
    const index = await read("active", bytes.length, { x: 10, y: 4, z: 1, rotationDeg: 90 });
    expect(index.elements).toHaveLength(1);
    expect(index.elements[0]).toMatchObject({ kind: "wall", globalId: "7YvctVUKr0kugbFTf53O9L" });
    expect(index.elements[0]?.box.map(Math.round)).toEqual([2685, 1866, 1000, 4818, 1993, 4658]);
  } finally { await rm(folder, { recursive: true, force: true }); }
}, 30000);

test("a rotated and translated pitched roof returns local mesh elevations, including the eave", async () => {
  const folder = await mkdtemp(join(tmpdir(), "ifc-slope-"));
  try {
    // Synthetic 4 m roof at z = 3 + 0.75 y, 0.2 m thick along its normal.
    const source = (await readFile("scripts/bim/studio.ifc", "utf8"))
      .replace("0.127,2.133", "4.,4.")
      .replace("-2.0705,6.2485,0.", "0.,0.,3.")
      .replace("#45=IFCAXIS2PLACEMENT3D(#44,#11", "#110=IFCDIRECTION((0.,-0.6,0.8));\n#45=IFCAXIS2PLACEMENT3D(#44,#110")
      .replace("#11,3.658", "#11,0.2")
      .replace("IFCWALL(", "IFCROOF(").replace(".STANDARD.", ".SHED_ROOF.");
    const input = join(folder, "roof.ifc"), output = join(folder, "roof.frag");
    await writeFile(input, source);
    await promisify(execFile)(process.execPath, ["--import", "tsx", "packages/bim-devserver/src/linked-convert.ts", input, output]);
    const bytes = await readFile(output);
    const read = fragmentReader({ open: async (key, sizeBytes) => ({
      info: { key, sizeBytes, modifiedAt: new Date(0).toISOString() }, body: new Response(Uint8Array.from(bytes)).body!,
    }) });
    const ref = fixture("roof");
    const load = hostedSurfaces(async () => [{ ...ref,
      versions: ref.versions.map(v => ({ ...v, fragBytes: bytes.length })),
      adjustment: { x: 10, y: 4, z: 1, rotationDeg: 90 },
    }], read);
    const result = await load("m-1", allow, [10000, 9200, 8490, 8390].map(xMm => ({ xMm, yMm: 4000 })));
    if (!result.samples) throw new Error("Missing hosted samples");
    const roof = result.sources[0]?.elements.find(e => e.kind === "roof");
    if (!roof?.trianglesMm) throw new Error("Missing transformed roof faces");
    // A pinned branch read keeps the same geometry without point samples
    // and must still recheck the registration and access before publication.
    let allowed = true;
    const pinned = await load("m-1", async () => allowed, undefined, result.sources.map(s => String(s.revision)));
    expect(pinned.sources[0]?.elements.find(e => e.kind === "roof")?.trianglesMm).toEqual(roof.trianglesMm);
    expect(await pinned.verify?.()).toBe(true);
    allowed = false;
    expect(await pinned.verify?.()).toBe(false);
    const verts = roof.trianglesMm;
    for (let axis = 0; axis < 3; axis++) {
      const column = verts.filter((_, i) => i % 3 === axis);
      expect(Math.min(...column)).toBeCloseTo(roof.box[axis]!, 2);
      expect(Math.max(...column)).toBeCloseTo(roof.box[axis + 3]!, 2);
    }
    // Both probes overlap the adjusted occurrence box. Only one intersects
    // the actual slope after the link and instance transforms.
    const triangles = Array.from({ length: verts.length / 9 }, (_, i) => [0, 3, 6].map(offset => {
      const j = 9 * i + offset;
      return { x: verts[j]!, y: verts[j + 1]!, z: verts[j + 2]! };
    }));
    const contacts = (x: number) => referenceSurfaceContacts({
      min: { x: x - 25, y: 3975, z: 4550 }, max: { x: x + 25, y: 4025, z: 4900 },
    }, triangles).contacts;
    expect(contacts(9200).some(c => c.kind === "interior")).toBe(true);
    expect(contacts(9870)).toHaveLength(0);
    expect(result.samples.map(s => s.status)).toEqual(["hit", "hit", "hit", "no_hit"]);
    expect(result.samples[0]?.hits[0]).toMatchObject({
      modelId: "roof", ifcClass: "IFCROOF", globalId: "7YvctVUKr0kugbFTf53O9L", revision: result.sources[0]?.revision,
    });
    expect(result.samples.map(s => s.hits.flatMap(h => h.zMm))).toEqual([
      [4000, 4250], [4600, 4850], [5132.5, 5320], [],
    ].map(values => values.map(z => expect.closeTo(z, 1))));
  } finally { await rm(folder, { recursive: true, force: true }); }
}, 60000);

test("a vertical line through an opening misses, and a shared triangle edge gives one hit", () => {
  const mesh = new Elevations([{ xMm: 150, yMm: 150 }, { xMm: 50, yMm: 150 }]);
  // Four strips around the missing centre. The second probe lies on the first strip's diagonal.
  for (const [x, y, w, h] of [[0, 0, 100, 300], [200, 0, 100, 300], [100, 0, 100, 100], [100, 200, 100, 100]] as const) {
    const xyz = new Float64Array([x,y,50, x+w,y,50, x+w,y+h,50, x,y+h,50]);
    mesh.add(42, "ceiling", "IFCCOVERING", xyz, [0,1,2, 0,2,3]);
  }
  expect(mesh.columns.map(c => c.hits)).toEqual([[], [{ globalId: "ceiling", ifcClass: "IFCCOVERING", zMm: [50] }]]);
});

test("a repeated GlobalId cannot collapse separate occurrences or duplicate one occurrence's face", () => {
  const mesh = new Elevations([{ xMm: 1, yMm: 1 }]);
  const triangle = new Float64Array([0, 0, 50, 10, 0, 50, 0, 10, 50]);
  for (const id of [1, 1, 2]) mesh.add(id, "same", "IFCSLAB", triangle);
  const hit = { globalId: "same", ifcClass: "IFCSLAB", zMm: [50] };
  expect(mesh.columns).toEqual([{ partial: false, hits: [hit, hit] }]);
});

test("a roof without a mesh cannot establish a clear vertical line", async () => {
  const folder = await mkdtemp(join(tmpdir(), "ifc-no-mesh-"));
  try {
    const input = join(folder, "empty.ifc"), output = join(folder, "empty.frag");
    const source = (await readFile("scripts/bim/studio.ifc", "utf8"))
      .replace("IFCWALL(", "IFCROOF(").replace(".STANDARD.", ".SHED_ROOF.").replace("#49,#48", "#49,$");
    await writeFile(input, source);
    await promisify(execFile)(process.execPath, ["--import", "tsx", "packages/bim-devserver/src/linked-convert.ts", input, output]);
    const bytes = await readFile(output);
    const read = fragmentReader({ open: async (key, sizeBytes) => ({
      info: { key, sizeBytes, modifiedAt: new Date(0).toISOString() }, body: new Response(Uint8Array.from(bytes)).body!,
    }) });
    const index = await read("active", bytes.length, fixture("roof").adjustment, [{ xMm: 0, yMm: 0 }]);
    expect(index.columns).toEqual([{ partial: true, hits: [] }]);
  } finally { await rm(folder, { recursive: true, force: true }); }
}, 30000);

test("multiple references stay distinct, incomplete reads stay partial and revoked reads release no samples", async () => {
  const points = [{ xMm: 10, yMm: 20 }];
  const load = hostedSurfaces(async () => [fixture("one"), fixture("two")], async () => ({
    elements: [], skipped: 0, columns: [{ partial: false, hits: [{ globalId: "same", ifcClass: "IFCROOF", zMm: [4000] }] }],
  }));
  expect(await load("m-1", allow, points)).toMatchObject({ samples: [{
    status: "ambiguous", hits: [{ modelId: "one" }, { modelId: "two" }],
  }] });
  const partial = hostedSurfaces(async () => [fixture("one")], async () => ({ elements: [], skipped: 1, columns: [] }));
  expect(await partial("m-1", allow, points)).toMatchObject({ samples: [{ status: "partial", hits: [] }] });
  let stillAllowed = true;
  const revoked = hostedSurfaces(async () => [fixture("one")], async () => {
    stillAllowed = false;
    return { elements: [], skipped: 0, columns: [{ partial: false, hits: [{ globalId: "hidden", ifcClass: "IFCROOF", zMm: [4000] }] }] };
  });
  expect(await revoked("m-1", async () => stillAllowed, points)).not.toHaveProperty("samples");
  expect(await load("m-1~copy", allow, points)).not.toHaveProperty("samples");
  expect(await load("m-1", allow, Array(33).fill(points[0]))).not.toHaveProperty("samples");
});

test("branch pins bind the full active set, Main identity, file revision and transform before reading", async () => {
  const first = fixture("a"), second = fixture("b");
  let refs = [first, second];
  const read = jest.fn(async () => ({ elements: [], skipped: 0 }));
  const load = hostedSurfaces(async () => refs, read);
  const pins = (await load("m-1", allow)).sources.map(s => String(s.revision));
  expect(pins).toHaveLength(2);
  read.mockClear();
  const rejected = async (expected: string[], id = "m-1") => {
    expect((await load(id, allow, undefined, expected)).sources).toEqual([]);
    expect(read).not.toHaveBeenCalled();
  };
  await rejected(pins, "m-2");
  await rejected([]);
  await rejected(pins.slice(1));
  await rejected([...pins, ...pins]);
  await rejected([pins[0]!, pins[0]!]);
  refs = [first, { ...second, currentVersionId: "b-old" }];
  await rejected(pins);
  refs = [first, { ...second, adjustment: { ...second.adjustment, rotationDeg: 17 } }];
  await rejected(pins);
  refs = [second, first];
  let allowed = true;
  const result = await load("m-1", async () => allowed, undefined, pins);
  expect(result.sources).toHaveLength(2);
  expect(await result.verify?.()).toBe(true);
  allowed = false;
  expect(await result.verify?.()).toBe(false);
  allowed = true;
  refs = [second];
  expect(await result.verify?.()).toBe(false);
});

test("a copy's read is rechecked whether pinned or as registered, and only an admitted caller learns the current revisions", async () => {
  const first = fixture("a"), second = fixture("b");
  let refs = [first, second];
  const read = jest.fn(async () => ({ elements: [], skipped: 0 }));
  const load = hostedSurfaces(async () => refs, read);
  const main = await load("m-1", allow);
  const pins = main.sources.map(s => String(s.revision));
  // Main reads its own registration with no recheck handed back, as before.
  expect(main).not.toHaveProperty("verify");
  expect(main).not.toHaveProperty("currentRevisions");
  let allowed = true;
  const asRegistered = await load("m-1", async () => allowed, undefined, "current");
  expect(asRegistered.sources.map(s => s.revision)).toEqual(pins);
  expect(asRegistered).not.toHaveProperty("currentRevisions");
  expect(await asRegistered.verify?.()).toBe(true);
  allowed = false;
  expect(await asRegistered.verify?.()).toBe(false);
  allowed = true;
  refs = [first, { ...second, currentVersionId: "b-old" }];
  expect(await asRegistered.verify?.()).toBe(false);
  // The second file was replaced. The stale pins read nothing and are answered with the registration to pin.
  read.mockClear();
  const stale = await load("m-1", allow, undefined, pins);
  expect(stale).toMatchObject({ sources: [], note: expect.stringContaining("unverified") });
  expect(stale).not.toHaveProperty("verify");
  expect(stale.currentRevisions).toHaveLength(2);
  expect(stale.currentRevisions?.[0]).toBe(pins[0]);
  expect(stale.currentRevisions?.[1]).not.toBe(pins[1]);
  expect(read).not.toHaveBeenCalled();
  expect((await load("m-1", allow, undefined, [...(stale.currentRevisions ?? [])])).sources).toHaveLength(2);
  // Someone the host does not admit learns neither the geometry nor the revisions.
  for (const expected of [pins, "current"] as const) {
    const denied = await load("m-1", async () => false, undefined, expected);
    expect(denied).toEqual({ sources: [], note: expect.stringContaining("unverified") });
  }
  expect((await load("m-1~copy", allow, undefined, "current")).sources).toEqual([]);
});


test("a stale or partial branch registration never opens IFC source bytes to cut a plan", async () => {
  const refs = [fixture("north"), fixture("south")];
  const list = async () => refs;
  const load = hostedSurfaces(list, async () => ({ elements: [], skipped: 0 }));
  const pins = (await load("m-1", allow)).sources.map(s => String(s.revision));
  const find = jest.fn(async () => null);
  const plans = hostedPlans(list, { find, open: async () => null }, () => null);
  const cut = { kind: "plan", level: "Level 1", cutHeightMm: 1200 };
  await expect(plans("m-1", cut, allow, pins.slice(1))).rejects.toThrow("Plan changed.");
  await expect(plans("m-2", cut, allow, pins)).rejects.toThrow("Plan changed.");
  await expect(plans("m-1", cut, async () => false, pins)).rejects.toThrow("Plan unavailable.");
  expect(find).not.toHaveBeenCalled();
  await expect(plans("m-1", cut, allow, pins)).rejects.toThrow("Missing IFC.");
  expect(find).toHaveBeenCalledWith("m-1", "private");
});

test("a missing or over-budget instance part withholds the whole occurrence mesh", () => {
  const xyz = new Float64Array([1,2,3, 4,5,6, 7,8,12]);
  const faces = new OccurrenceFaces(9);
  faces.add(xyz, [1,2,0]);
  expect(faces.trianglesMm).toEqual([4,5,6, 7,8,12, 1,2,3]);
  faces.add(xyz);
  expect(faces.trianglesMm).toBeUndefined();
  for (const bad of [[0,1,3], [0,1], []]) {
    const broken = new OccurrenceFaces(54);
    broken.add(xyz);
    broken.add(xyz, bad);
    expect(broken.trianglesMm).toBeUndefined();
  }
});

test("a single plan names its source budget only with a current grant and never exposes worker details", async () => {
  const model = { modelId: "m-1", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const view: ViewElement = {
    id: asElementId("v"), kind: "view", name: "Test", version: 1, authoredRev: {},
    cropMin: { x: 0, y: 0 }, cropMax: { x: 3000, y: 3000 }, viewType: "floor_plan", props: { level: "Level 1" },
  };
  const link = fixture("a");
  const huge = { ...link, versions: link.versions.map(v => ({ ...v, bytes: 150 * 1024 ** 2 + 1 })) };
  let refs = [huge];
  const find = jest.fn(async () => null);
  const load = hostedPlans(async () => refs, { find, open: async () => null }, () => null);
  const render = (check = allow) => scriptPlans(model, [view], load, check);
  await expect(render()).rejects.toThrow("150 MiB");
  await expect(render(async () => false)).rejects.toThrow("The linked plan is unavailable.");
  let calls = 0;
  await expect(render(async () => ++calls === 1)).rejects.toThrow("The linked plan is unavailable.");
  // The combined budget must be checked before opening even the smallest source.
  const atLimit = { ...huge, versions: huge.versions.map(v => ({ ...v, bytes: 150 * 1024 ** 2 })) };
  refs = [fixture("tiny"), atLimit];
  await expect(render()).rejects.toThrow("150 MiB");
  expect(find).not.toHaveBeenCalled();
  await expect(load("m-1", { kind: "plan", level: "Level 1", cutHeightMm: 1200,
    excludeReferenceIds: ["tiny", link.id] }, allow)).resolves.toEqual({ backgrounds: [], skipped: [] });
  refs = Array.from({ length: 9 }, (_, i) => fixture(String(i)));
  await expect(render()).rejects.toThrow("8 linked");
  await expect(scriptPlans(model, [view], async () => { throw new Error("private worker path"); }, allow))
    .rejects.toThrow(/^The linked plan is unavailable\. Check access and the current IFC revision before retrying\.$/);
  expect(find).not.toHaveBeenCalled();
  // Exactly the limit is admissible when the small link is hidden.
  refs = [fixture("tiny"), atLimit];
  await expect(load("m-1", { kind: "plan", level: "Level 1", cutHeightMm: 1200,
    excludeReferenceIds: ["tiny"] }, allow)).rejects.toThrow("Missing IFC.");
  expect(find).toHaveBeenCalledTimes(1);
  refs = [];
  await expect(render()).resolves.toEqual({ v: [] });
});

test("two occupied plan slots advise waiting, hide that state after revocation, and release both slots", async () => {
  let release!: () => void, occupied!: () => void;
  const block = new Promise<void>(resolve => { release = resolve; });
  const ready = new Promise<void>(resolve => { occupied = resolve; });
  let pending = 0;
  const load = hostedPlans(async () => [fixture("a")], {
    find: async () => {
      if (++pending === 2) occupied();
      await block;
      return null;
    },
    open: async () => null,
  }, () => null);
  const cut = { kind: "plan", level: "Level 1", cutHeightMm: 1200 };
  const render = (check = allow) => load("m-1", cut, check);
  const first = Promise.allSettled([render(), render()]);
  await ready;
  try {
    await expect(render()).rejects.toThrow("renderer is busy");
    await expect(render(async () => false)).rejects.toThrow("Plan unavailable.");
  } finally {
    release();
    await first;
  }
  await expect(render()).rejects.toThrow("Missing IFC.");
});
