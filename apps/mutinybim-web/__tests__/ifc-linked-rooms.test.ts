/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
//
// A linked architect's IFC keeps what an engineer reads it for: each room's
// number, name and own outline, each wall's type and whether it is external,
// a window's thermal values and the wall it sits in. The fixture is synthetic
// (scripts/bim/write-rooms-ifc.mjs): four rooms, two of them L-shaped with a
// small room in the notch, so a box measures both wrong and overlaps them.
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { LINKED_ROOMS_SHOWCASE_PLACEMENT, LINKED_ROOMS_SHOWCASE_SOURCE } from "@permitzip/bim-first-party/seed";
import { extractLinkedOpenings, extractLinkedSpaces, extractLinkedWalls, type LinkedSurfaceSource } from "@permitzip/bim-kernel";
import { CORE_TOOL_BUDGET, LOCAL_SCHEMAS, createBimToolServer } from "@permitzip/bim-mcp";
import { LOCAL_RUNS_WHERE, createLocalHost, startInMemoryModelServer, starterModel } from "@permitzip/bim-mcp/local";
import { KIT_EXAMPLE_SOURCES, MAX_LINKED_FOOTPRINT_POINTS, modelSliceSchema } from "@permitzip/bim-script";
import type { IfcReference } from "@permitzip/bim-script/model-files";
import { fragmentReader, hostedSurfaces } from "../src/ifc-surfaces";

const run = promisify(execFile);
const REPO_ROOT = resolve(__dirname, "../../..");
const tsx = (script: string, ...args: string[]) => run(process.execPath, ["--import", "tsx", script, ...args], { cwd: REPO_ROOT });
const none = { x: 0, y: 0, z: 0, rotationDeg: 0 };

let folder: string;
/** The fixture converted as a link is converted today, and as one was before openings were kept. */
let today: Buffer, before: Buffer;

function reader(bytes: Buffer) {
  return fragmentReader({ open: async (key, sizeBytes) => ({
    info: { key, sizeBytes, modifiedAt: new Date(0).toISOString() }, body: new Response(Uint8Array.from(bytes)).body!,
  }) });
}

async function sourceOf(bytes: Buffer, adjustment = none): Promise<LinkedSurfaceSource> {
  const index = await reader(bytes)("active", bytes.length, adjustment);
  expect(index.skipped).toBe(0);
  return { modelId: "architect", label: "Architect", elements: index.elements };
}

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "ifc-linked-rooms-"));
  await tsx("packages/bim-devserver/src/linked-convert.ts", "scripts/bim/rooms.ifc", join(folder, "today.frag"));
  await tsx("apps/mutinybim-web/__tests__/support/convert-as-before.ts", "scripts/bim/rooms.ifc", join(folder, "before.frag"));
  today = await readFile(join(folder, "today.frag"));
  before = await readFile(join(folder, "before.frag"));
}, 60_000);

afterAll(() => rm(folder, { recursive: true, force: true }));

test("the committed fixture is what its generator writes", async () => {
  const out = join(folder, "again.ifc");
  await run(process.execPath, ["scripts/bim/write-rooms-ifc.mjs", out, "--modules", "2"], { cwd: REPO_ROOT });
  expect(await readFile(out, "utf8")).toBe((await readFile(resolve(REPO_ROOT, "scripts/bim/rooms.ifc"), "utf8")).replace(/\r\n/g, "\n"));
});

test("the Showcase's copy of this file's index (sheet G-913) is what the reader gives", async () => {
  const read = await sourceOf(today, LINKED_ROOMS_SHOWCASE_PLACEMENT);
  // The reader's boxes carry float noise from the fragment's single-precision placement; the Showcase keeps whole mm.
  const tidy = read.elements.map(({ trianglesMm: _faces, box, ...rest }) => ({ ...rest, box: box.map((v) => Math.round(v) + 0) }));
  const byId = (a: { globalId: string }, b: { globalId: string }) => a.globalId.localeCompare(b.globalId);
  expect([...tidy].sort(byId)).toEqual([...LINKED_ROOMS_SHOWCASE_SOURCE.elements].sort(byId));
  for (const el of read.elements) el.box.forEach((v) => expect(Math.abs(v - Math.round(v))).toBeLessThan(0.01));
});

test("rooms keep their number, name, storey, occupancy and own outline", async () => {
  const source = await sourceOf(today);
  const rooms = extractLinkedSpaces([source]);
  expect(rooms.map(({ number, name, storey, areaM2, footprintSource }) => ({ number, name, storey, areaM2, footprintSource })).sort((a, b) => a.number!.localeCompare(b.number!))).toEqual([
    { number: "101", name: "Classroom", storey: "Level 1", areaM2: 27, footprintSource: "mesh" },
    { number: "102", name: "Storage", storey: "Level 1", areaM2: 9, footprintSource: "mesh" },
    { number: "103", name: "Art Room", storey: "Level 1", areaM2: 27, footprintSource: "mesh" },
    { number: "104", name: "Kiln Room", storey: "Level 1", areaM2: 9, footprintSource: "mesh" },
  ]);
  const classroom = rooms.find((room) => room.number === "101")!;
  expect(classroom).toMatchObject({ occupancyType: "Education", occupants: 24, isExternal: true });
  expect(classroom.polygon).toHaveLength(6);
  expect(new Set(classroom.polygon.map((p) => `${p.x},${p.y}`))).toEqual(new Set(["0,0", "6000,0", "6000,3000", "3000,3000", "3000,6000", "0,6000"]));
  expect(rooms.find((room) => room.number === "102")).toMatchObject({ isExternal: false });
  expect(rooms.find((room) => room.number === "102")).not.toHaveProperty("occupancyType");
  // What every one of them read as before: the class for a name, and a 6 m box that swallowed the storage room.
  const asBefore = extractLinkedSpaces([{ ...source, elements: source.elements.map(({ globalId, ifcClass, kind, box }) => ({ globalId, ifcClass, kind, box, name: ifcClass })) }]);
  expect(asBefore.find((room) => room.globalId === classroom.globalId)).toMatchObject({ name: "IFCSPACE", areaM2: 36, footprintSource: "bounding_box" });
});

test("an outline follows the link's saved placement", async () => {
  const [turned] = extractLinkedSpaces([await sourceOf(today, { x: 10, y: 4, z: 1, rotationDeg: 90 })]).filter((room) => room.number === "101");
  // (x, y) turns to (-y, x), then moves 10 m east, 4 m north and 1 m up.
  expect(new Set(turned!.polygon.map((p) => `${p.x},${p.y}`))).toEqual(new Set(["10000,4000", "10000,10000", "7000,10000", "7000,7000", "4000,7000", "4000,4000"]));
  expect(turned).toMatchObject({ areaM2: 27, footprintSource: "mesh", baseMm: 1000, topMm: 4000 });
});

test("walls, doors and windows keep their names, types and stated properties", async () => {
  const source = await sourceOf(today);
  const walls = extractLinkedWalls([source]);
  const exterior = walls.filter((wall) => wall.isExternal === true);
  expect(exterior).toHaveLength(2);
  expect(exterior[0]).toMatchObject({ name: "Basic Wall:Exterior - Brick on Block:1000", typeName: "Exterior - Brick on Block", uValueWPerM2K: 0.35, lengthMm: 6000, thicknessMm: 300 });
  const interior = walls.filter((wall) => wall.isExternal === false);
  expect(interior).toHaveLength(2);
  expect(interior[0]).toMatchObject({ typeName: "Interior - Partition" });
  expect(interior[0]).not.toHaveProperty("uValueWPerM2K");

  const openings = extractLinkedOpenings([source]);
  const window = openings.find((opening) => opening.openingKind === "window")!;
  expect(window).toMatchObject({
    name: "Fixed:1200 x 1500:5000", typeName: "Fixed 1200 x 1500", isExternal: true, uValueWPerM2K: 1.8, shgc: 0.4,
    hostGlobalId: exterior[0]!.globalId, hostSource: "ifc", widthMm: 1200,
  });
  const door = openings.find((opening) => opening.openingKind === "door")!;
  expect(door).toMatchObject({ typeName: "Single Flush 900 x 2100", isExternal: false, hostGlobalId: interior[0]!.globalId, hostSource: "ifc" });
  expect(door).not.toHaveProperty("shgc");
  // Every element, not only these kinds, is named as the file names it.
  expect(source.elements.find((element) => element.kind === "slab")).toMatchObject({ name: "Floor:Concrete 200:9000", storey: "Level 1" });
  expect(source.elements.some((element) => element.name === element.ifcClass)).toBe(false);
});

test("a link converted before this change reads its names and outlines with no new upload; only an opening's wall is found by plan", async () => {
  const source = await sourceOf(before);
  expect(extractLinkedSpaces([source]).map((room) => `${room.number} ${room.name} ${room.areaM2} ${room.footprintSource}`).sort()).toEqual([
    "101 Classroom 27 mesh", "102 Storage 9 mesh", "103 Art Room 27 mesh", "104 Kiln Room 9 mesh",
  ]);
  expect(source.elements.some((element) => element.hostGlobalId !== undefined)).toBe(false);
  const walls = extractLinkedWalls([source]);
  expect(walls.filter((wall) => wall.isExternal).map((wall) => wall.uValueWPerM2K)).toEqual([0.35, 0.35]);
  const stated = extractLinkedOpenings([await sourceOf(today)]);
  const found = extractLinkedOpenings([source]);
  expect(found.map((opening) => opening.hostSource)).toEqual(["geometry", "geometry", "geometry", "geometry"]);
  // The wall found round each opening is the wall the file names for it.
  expect(new Map(found.map((opening) => [opening.globalId, opening.hostGlobalId]))).toEqual(new Map(stated.map((opening) => [opening.globalId, opening.hostGlobalId])));
});

test("the hosted index passes the script slice's limits, and nothing unlisted crosses with it", async () => {
  const source = await sourceOf(today);
  const parsed = modelSliceSchema.shape.linkedSources.parse([source]);
  expect(parsed).toEqual([source]);
  const allowed = new Set(["globalId", "name", "ifcClass", "kind", "box", "trianglesMm", "footprint", "footprintSource", "footprintHoles", "number", "typeName", "storey", "isExternal", "uValueWPerM2K", "shgc", "hostGlobalId", "occupancyType", "occupants"]);
  for (const element of source.elements) for (const key of Object.keys(element)) expect(allowed.has(key)).toBe(true);
  // The fixture's other property (LoadBearing) and set names never reach a script.
  expect(JSON.stringify(source)).not.toMatch(/LoadBearing|Pset_|Reference/);
});

test("about 2,000 elements index to under 400 bytes each, with every outline inside the corner budget", async () => {
  const input = join(folder, "many.ifc"), output = join(folder, "many.frag");
  await run(process.execPath, ["scripts/bim/write-rooms-ifc.mjs", input, "--modules", "286"], { cwd: REPO_ROOT });
  await tsx("packages/bim-devserver/src/linked-convert.ts", input, output);
  const bytes = await readFile(output);
  const started = performance.now();
  const index = await reader(bytes)("active", bytes.length, none);
  const elapsed = performance.now() - started;
  expect(index.elements).toHaveLength(2002);
  const rooms = index.elements.filter((element) => element.kind === "space");
  expect(rooms).toHaveLength(572);
  for (const room of rooms) {
    expect(room.footprintSource).toBe("mesh");
    expect(room.footprint!.length).toBeLessThanOrEqual(MAX_LINKED_FOOTPRINT_POINTS * 2);
  }
  // Faces are budgeted separately (2,048 a file); this is the part that grows with names and outlines.
  const size = (elements: readonly object[]) => Buffer.byteLength(JSON.stringify(elements));
  const withoutFaces = index.elements.map(({ trianglesMm: _faces, ...element }) => element);
  const asBefore = withoutFaces.map(({ globalId, ifcClass, kind, box }) => ({ globalId, ifcClass, kind, box, name: ifcClass }));
  const perElement = size(withoutFaces) / withoutFaces.length, perElementBefore = size(asBefore) / asBefore.length;
  expect(perElementBefore).toBeGreaterThan(120);
  expect(perElement).toBeLessThan(400);
  expect(perElement).toBeLessThan(perElementBefore * 2);
  expect(modelSliceSchema.shape.linkedSources.safeParse([{ modelId: "m", label: "m", elements: index.elements }]).success).toBe(true);
  // The whole read (a fresh process, geometry, names and outlines) stays far inside its 30 s limit.
  expect(elapsed).toBeLessThan(15_000);
}, 90_000);

describe("through the script tools", () => {
  type Body = Record<string, unknown>;
  const bodyOf = (result: unknown): Body => {
    const text = (result as { content?: { text?: string }[] }).content?.[0]?.text ?? "";
    return text.trimStart().startsWith("{") ? JSON.parse(text) as Body : { message: text };
  };
  function reference(bytes: number): IfcReference {
    const version = { id: "active", number: 1, bytes: 1, fragBytes: bytes, fileId: "file", originalFileName: "rooms.ifc", createdAt: "now", suppliedBy: { name: "architect", organization: null } };
    return { id: "architect", label: "Architect", currentVersionId: "active", disciplines: ["architecture"], contributor: null, adjustment: none, adjustedAt: null, versions: [version] };
  }

  it("the linked-room-schedule example reports the hosted link's rooms, exterior walls and windows", async () => {
    installFirstPartyAddOns();
    const models = startInMemoryModelServer();
    await models.seed(starterModel("demo"));
    const surfaces = hostedSurfaces(async () => [reference(today.length)], reader(today));
    const host = createLocalHost({
      server: models, repoRoot: REPO_ROOT, approve: "auto",
      linkedSurfaces: async (_extra, _project, modelId) => surfaces(modelId ?? "", async () => true),
    });
    const server = createBimToolServer({ host, schemas: LOCAL_SCHEMAS, runsWhere: LOCAL_RUNS_WHERE });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: "linked-rooms-test", version: "0.1.0" });
    await client.connect(clientTransport);
    try {
      expect((await client.listTools()).tools.length).toBeLessThanOrEqual(CORE_TOOL_BUDGET);
      const summary = bodyOf(await client.callTool({ name: "bim_model_summary", arguments: { model_id: "demo" } }));
      expect(summary.linked_models).toMatchObject([{ id: "architect", element_count: 14, wall_count: 4, opening_count: 4, space_count: 4 }]);
      const script = { source: KIT_EXAMPLE_SOURCES["linked-room-schedule"]!, reads: { levels: true, linked: true } };
      const checked = bodyOf(await client.callTool({ name: "bim_check_output", arguments: { model_id: "demo", script } }));
      expect(checked.findings ?? []).toEqual([]);
      const result = bodyOf(await client.callTool({ name: "bim_run_script", arguments: { model_id: "demo", script } }));
      expect(result.status).toBe("reported");
      const report = new Map((result.report as { label: string; value: unknown }[]).map((row) => [row.label, row.value]));
      expect(report.get("Linked room schedule")).toMatchObject([
        { number: "101", name: "Classroom", areaM2: 27, areaFt2: 290.6, occupancyType: "Education", occupants: 24, outlineFrom: "mesh", checkArea: false },
        { number: "102", name: "Storage", areaM2: 9, outlineFrom: "mesh", checkArea: false },
        { number: "103", name: "Art Room", areaM2: 27, occupants: 20 },
        { number: "104", name: "Kiln Room", areaM2: 9 },
      ]);
      expect(report.get("Linked exterior walls")).toMatchObject([
        { wall: "Exterior - Brick on Block", lengthMm: 6000, heightMm: 3000, uValueWPerM2K: 0.35 },
        { wall: "Exterior - Brick on Block", lengthMm: 6000, heightMm: 3000, uValueWPerM2K: 0.35 },
      ]);
      expect(report.get("Linked windows")).toMatchObject([
        { window: "Fixed 1200 x 1500", widthMm: 1200, heightMm: 1500, isExternal: true, uValueWPerM2K: 1.8, shgc: 0.4, wall: "Exterior - Brick on Block", wallFrom: "ifc" },
        { window: "Fixed 1200 x 1500", wall: "Exterior - Brick on Block", wallFrom: "ifc" },
      ]);
      expect(report.get("Linked walls that do not say inside or outside")).toBe(0);
    } finally {
      await client.close();
      host.dispose();
      await models.close();
    }
  }, 120_000);
});
