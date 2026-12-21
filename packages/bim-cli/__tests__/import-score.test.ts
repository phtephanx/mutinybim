/**
 * @jest-environment node
 *
 * `mutiny score import` with the real engine: web-ifc reads the original,
 * the 3D view's own solids give what the app draws. On two hand-written files
 * (`packages/bim-ifc/__tests__/i9-fixtures.ts`), the counts are held as a
 * ratchet like the export score's: they may only get better. Lower a ceiling
 * or raise a floor in the same change that improves one.
 */
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { IfcImportScore, IfcImportScoreCounts } from "@permitzip/bim-ifc";
import { runMutiny, type MutinyIo } from "../src/cli";
import type { ModelState } from "@permitzip/bim-kernel";
import type { Solid } from "@permitzip/bim-viewer-3d/native-geometry";
import { closedAndOriented, measureNativeSolids } from "../src/import-score";
import { IfcText, architectureAndStructure, mechanicalAndSprinkler } from "../../bim-ifc/__tests__/i9-fixtures";

let dir: string;
const at = (name: string) => path.join(dir, name);

async function mutiny(...argv: string[]): Promise<{ code: number; out: string; err: string }> {
  const out: string[] = [];
  const err: string[] = [];
  const io: MutinyIo = {
    repoRoot: path.resolve(__dirname, "../../.."),
    readFile: async (f) => new Uint8Array(await readFile(f)),
    readFileIfExists: async (f) => (existsSync(f) ? new Uint8Array(await readFile(f)) : null),
    writeFile: async (f, bytes) => {
      await mkdir(path.dirname(f), { recursive: true });
      await writeFile(f, bytes);
    },
    writeNewFile: async (f, bytes) => {
      try {
        await writeFile(f, bytes, { flag: "wx" });
        return true;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "EEXIST") return false;
        throw err;
      }
    },
    stdout: (t) => out.push(t),
    stderr: (t) => err.push(t),
  };
  const code = await runMutiny(argv, io);
  return { code, out: out.join("\n"), err: err.join("\n") };
}

const scoreOf = async (file: string): Promise<IfcImportScore> => JSON.parse(await readFile(file, "utf8")) as IfcImportScore;

type Bound = Partial<Record<keyof IfcImportScoreCounts, number>>;
/** Baselines on the hand-written files. Floors may only rise and ceilings only fall. */
const BASELINE: Readonly<Record<string, { readonly objects: number; readonly floor: Bound; readonly ceiling: Bound }>> = {
  // A wall at each corner is drawn into its join, 100 mm past the file's end; the stair is drawn to its top level; rooms have no 3D body.
  "arch.ifc": { objects: 10, floor: { native: 6, within: 4, redrawn: 3, redrawnWithin: 1, drawable: 9 }, ceiling: { linked: 1, notMentioned: 0, off: 2, noBody: 0, notMeasured: 0, redrawnOff: 1, redrawnNoBody: 1, redrawnNotMeasured: 0 } },
  // The two sprinkler heads have no class without the fire protection add-on; the round duct names no material.
  "mech.ifc": { objects: 6, floor: { native: 3, within: 3, drawable: 6 }, ceiling: { linked: 3, notMentioned: 0, off: 0, noBody: 0, notMeasured: 0 } },
};

beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "mutiny-import-score-"));
  writeFileSync(at("arch.ifc"), architectureAndStructure().text);
  writeFileSync(at("mech.ifc"), mechanicalAndSprinkler().text);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("mutiny score import", () => {
  it.each(Object.keys(BASELINE))("holds the score of %s at or above its baseline", async (name) => {
    const ran = await mutiny("score", "import", at(name), "--out", at(`${name}.json`));
    expect(ran).toMatchObject({ code: 0, err: "" });
    const s = await scoreOf(at(`${name}.json`));
    const want = BASELINE[name]!;
    expect(s.engine).toMatch(/^web-ifc /);
    expect(s.file.digest).toMatch(/^sha384:[0-9a-f]{96}$/);
    expect(s.counts.objects).toBe(want.objects);
    for (const [k, v] of Object.entries(want.floor)) expect(s.counts[k as keyof IfcImportScoreCounts]).toBeGreaterThanOrEqual(v);
    for (const [k, v] of Object.entries(want.ceiling)) expect(s.counts[k as keyof IfcImportScoreCounts]).toBeLessThanOrEqual(v);
    expect(ran.out).toMatch(/objects in the file/);
    expect(ran.out).toMatch(/frame trim or gap in the file +0 doors and windows/);
    expect(ran.out).toMatch(/size not compared +0 doors and windows/);
  });

  it("never replaces the source IFC or baseline, and rejects a mistyped comparison flag", async () => {
    const file = at("protected.ifc");
    const target = at("protected.json");
    writeFileSync(file, mechanicalAndSprinkler().text);
    const args = ["score", "import", file, "--no-shapes"];
    expect((await mutiny(...args, "--out", target)).code).toBe(0);
    const baseline = await readFile(target, "utf8");
    expect((await mutiny(...args, "--out", file)).code).toBe(2);
    expect(await readFile(file, "utf8")).toBe(mechanicalAndSprinkler().text);
    expect((await mutiny(...args, "--against", target, "--out", target)).code).toBe(2);
    expect(await readFile(target, "utf8")).toBe(baseline);
    expect((await mutiny(...args, "--aginst", target)).code).toBe(2);
    expect((await mutiny("score", "compare", target, target, "--out", file)).code).toBe(2);
  });

  it("refuses unrelated files, missing digests and incomplete score documents", async () => {
    const a = at("arch-score.json"), b = at("mech-score.json");
    expect((await mutiny("score", "import", at("arch.ifc"), "--no-shapes", "--out", a)).code).toBe(0);
    expect((await mutiny("score", "import", at("mech.ifc"), "--no-shapes", "--out", b)).code).toBe(0);
    expect(await mutiny("score", "compare", a, b)).toMatchObject({ code: 1, out: expect.stringMatching(/different files/) });
    const score = await scoreOf(a);
    writeFileSync(b, JSON.stringify({ ...score, file: { ...score.file, digest: undefined } }));
    expect(await mutiny("score", "compare", a, b)).toMatchObject({ code: 1, out: expect.stringMatching(/digest/) });
    for (const bad of [{ file: null }, { counts: {} }, { counts: { ...score.counts, linked: score.counts.linked + 1 } }, { objects: [] }, { objects: score.objects.map(() => null) }]) {
      writeFileSync(b, JSON.stringify({ ...score, ...bad }));
      expect(await mutiny("score", "compare", a, b)).toMatchObject({ code: 2, err: expect.stringMatching(/not an import score/) });
    }
  });

  it("measures real bodies: the slab, column and beam match the file; the joined walls are off by their join", async () => {
    await mutiny("score", "import", at("arch.ifc"), "--out", at("arch.json"));
    const s = await scoreOf(at("arch.json"));
    const row = (name: string) => s.objects.find((o) => o.name === name);
    for (const name of ["Floor", "C1", "B1"]) expect(row(name)).toMatchObject({ outcome: "native", fit: "within", offMm: 0, volumePct: 0 });
    expect(row("Door")).toMatchObject({ outcome: "redrawn", fit: "within", offMm: 0, widthMm: 0, heightMm: 0, depthMm: expect.any(Number) });
    // web-ifc draws the opening the door fills: the hole we cut matches it, and what we store matches the stated size.
    expect(row("Door")).toMatchObject({ judgedBy: "stated", statedWidthMm: 0, statedHeightMm: 0, openingOffMm: 0, openingWidthMm: 0, openingHeightMm: 0, ownBodyOffMm: 0 });
    expect(row("Door")!.bodyDiffers).toBeUndefined();
    expect(s.counts.redrawnBodyDiffers).toBe(0);
    expect(row("Wall B")).toMatchObject({ fit: "off", offMm: 100, volumePct: 0 });
    expect(row("101")).toMatchObject({ outcome: "redrawn", fit: "no_body" });
  });

  it("compares the original body along a diagonal wall, including trim and an oversized frame", async () => {
    const t = IfcText.start();
    t.storey("L", 0);
    const wall = t.wall("L", "Diagonal", [0, 0], 12000, 200, 3000, 45);
    const axis = [Math.SQRT1_2, Math.SQRT1_2, 0] as const;
    for (const [index, width] of [900, 1050, 1500].entries()) {
      const xy = (1500 + index * 3000) * Math.SQRT1_2;
      const centre = [xy, xy, 0] as const;
      const voidShape = t.body([t.extrude(t.rect(900, 300), 2100)]);
      const place = t.place(t.storeyPlacements.get("L")!, t.axis3(centre, undefined, axis));
      const opening = t.add("IFCOPENINGELEMENT", `${t.guid()},$,'Opening',$,$,#${place},#${voidShape},$,.OPENING.`);
      t.add("IFCRELVOIDSELEMENT", `${t.guid()},$,$,$,#${wall},#${opening}`);
      const body = t.body([t.extrude(t.rect(width, 50), 2100)]);
      const door = t.product("L", "IFCDOOR", `D${width}`, centre, body, "2100.,900.,.DOOR.,.SINGLE_SWING_LEFT.,$", { axis });
      t.add("IFCRELFILLSELEMENT", `${t.guid()},$,$,$,#${opening},#${door}`);
    }
    writeFileSync(at("diagonal.ifc"), t.text());
    expect((await mutiny("score", "import", at("diagonal.ifc"), "--out", at("diagonal.json"))).code).toBe(0);
    const score = await scoreOf(at("diagonal.json"));
    const door = (width: number) => score.objects.find((o) => o.name === `D${width}`);
    expect(door(900)).toMatchObject({ fit: "within", widthMm: 0, openingWidthMm: 0 });
    expect(door(1050)).toMatchObject({ fit: "within", widthMm: 150, bodyDiffers: true });
    expect(door(1500)).toMatchObject({ fit: "off", widthMm: 600, bodyBeyondTrim: true });
  });

  it("compares two runs: nothing worse is 0, a worse number is 1", async () => {
    await mutiny("score", "import", at("mech.ifc"), "--out", at("mech-a.json"));
    expect(await mutiny("score", "compare", at("mech-a.json"), at("mech-a.json"))).toMatchObject({ code: 0, out: expect.stringMatching(/nothing got worse/) });
    // A "before" in which one more object was within the limits.
    const before = await scoreOf(at("mech-a.json"));
    const one = before.objects.find((o) => o.outcome === "linked")!;
    writeFileSync(at("mech-better.json"), JSON.stringify({
      ...before,
      counts: { ...before.counts, native: before.counts.native + 1, within: before.counts.within + 1, linked: before.counts.linked - 1 },
      objects: before.objects.map((o) => o === one ? { ...o, outcome: "native", fit: "within" } : o),
    }));
    const worse = await mutiny("score", "compare", at("mech-better.json"), at("mech-a.json"));
    expect(worse).toMatchObject({ code: 1, out: expect.stringContaining(`worse: within ${before.counts.within + 1} -> ${before.counts.within}`) });
    expect((await mutiny("score", "import", at("mech.ifc"), "--against", at("mech-better.json"))).code).toBe(1);
    expect((await mutiny("score", "import", at("mech.ifc"), "--against", at("mech-a.json"))).code).toBe(0);
    // Without shapes, the run can't be compared with a measured one.
    const unmeasured = await mutiny("score", "import", at("mech.ifc"), "--no-shapes", "--against", at("mech-a.json"));
    expect(unmeasured).toMatchObject({ code: 1, out: expect.stringMatching(/can't compare: One run measured shapes/) });
    // Another web-ifc version draws differently: the runs can't be compared.
    writeFileSync(at("mech-engine.json"), JSON.stringify({ ...before, engine: "web-ifc 9.9.9" }));
    expect(await mutiny("score", "compare", at("mech-engine.json"), at("mech-a.json"))).toMatchObject({ code: 1, out: expect.stringMatching(/different engines/) });
  });

  it("fails when one object gets worse, even if another gets better and every count stays the same", async () => {
    await mutiny("score", "import", at("arch.ifc"), "--out", at("arch-a.json"));
    const now = await scoreOf(at("arch-a.json"));
    const within = now.objects.find((o) => o.outcome === "native" && o.fit === "within")!;
    const off = now.objects.find((o) => o.outcome === "native" && o.fit === "off")!;
    // A "before" in which those two had swapped: the counts match, but one object is worse now.
    const swap = (o: (typeof now.objects)[number]) => (o === within ? { ...o, fit: "off" as const } : o === off ? { ...o, fit: "within" as const } : o);
    writeFileSync(at("arch-swapped.json"), JSON.stringify({ ...now, objects: now.objects.map(swap) }));
    const ran = await mutiny("score", "compare", at("arch-swapped.json"), at("arch-a.json"));
    expect(ran.code).toBe(1);
    expect(ran.out).toContain("worse: 1 object");
    expect(ran.out).toContain(`${off.globalId}: native within -> native off`);
    expect(ran.out).not.toMatch(/nothing got worse/);
  });

  it("says what is wrong with a file that is not IFC, an empty one, or a score that is not one", async () => {
    writeFileSync(at("text.ifc"), "hello");
    writeFileSync(at("empty.ifc"), "");
    writeFileSync(at("cut.ifc"), architectureAndStructure().text.slice(0, 600));
    writeFileSync(at("not-score.json"), JSON.stringify({ hello: 1 }));
    const text = await mutiny("score", "import", at("text.ifc"));
    expect(text).toMatchObject({ code: 2, err: expect.stringMatching(/is not an IFC \(STEP\) file/) });
    // One line, not the whole usage text.
    expect(text.err).not.toMatch(/usage:/);
    expect(await mutiny("score", "import", at("empty.ifc"))).toMatchObject({ code: 2, err: expect.stringMatching(/is not an IFC \(STEP\) file/) });
    expect(await mutiny("score", "import", at("cut.ifc"), "--no-shapes")).toMatchObject({ code: 2, err: expect.stringMatching(/can't be read: STEP/) });
    expect(await mutiny("score", "import", at("missing.ifc"))).toMatchObject({ code: 2, err: expect.stringMatching(/There is no file/) });
    expect(await mutiny("score", "compare", at("not-score.json"), at("not-score.json"))).toMatchObject({ code: 2, err: expect.stringMatching(/is not an import score/) });
    expect(await mutiny("score", "compare", at("missing.json"), at("not-score.json"))).toMatchObject({ code: 2, err: expect.stringMatching(/There is no file/) });
    // Wrong arguments still print the usage.
    expect(await mutiny("score", "import")).toMatchObject({ code: 2, err: expect.stringMatching(/usage:/) });
    // Two objects with one GlobalId: the import keeps both linked, and the score gives the importer's reason.
    writeFileSync(at("dup.ifc"), architectureAndStructure().text.replace("'0000000000000000000007'", "'0000000000000000000006'"));
    expect(await mutiny("score", "import", at("dup.ifc"), "--no-shapes")).toMatchObject({ code: 0, err: "", out: expect.stringMatching(/same GlobalId/) });
  });
});

describe("closedAndOriented", () => {
  // A unit cube: 8 corners, 12 triangles turned outwards.
  const keys = ["000", "100", "110", "010", "001", "101", "111", "011"];
  const cube = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7];
  it("knows a closed mesh from one with a face missing or turned the wrong way", () => {
    expect(closedAndOriented(keys, cube)).toBe(true);
    expect(closedAndOriented(keys, cube.slice(0, -6))).toBe(false);
    expect(closedAndOriented(keys, [2, 0, 1, ...cube.slice(3)])).toBe(false);
    expect(closedAndOriented(keys, [])).toBe(false);
  });
});

describe("measureNativeSolids", () => {
  const piece = (yaw: number, center: [number, number, number]): Solid => ({ elementId: "door", version: 1, group: "door", shape: "box", center, size: [0.9, 2.1, 0.2], yaw }) as unknown as Solid;
  it("gives a body's plan direction and its extent along and across it, when its pieces face one way", () => {
    const yaw = Math.PI / 6;
    const one = measureNativeSolids({} as ModelState, [piece(yaw, [0, 1.05, 0]), piece(yaw + Math.PI, [0, 1.05, 0])]).get("door")!;
    expect(one.angled).toBe(true);
    expect(one.plan!.along[0]).toBeCloseTo(Math.cos(yaw), 9);
    expect(one.plan!.along[1]).toBeCloseTo(Math.sin(yaw), 9);
    expect(one.plan!.alongMm[1] - one.plan!.alongMm[0]).toBeCloseTo(900, 6);
    expect(one.plan!.acrossMm[1] - one.plan!.acrossMm[0]).toBeCloseTo(200, 6);
    expect(measureNativeSolids({} as ModelState, [piece(yaw, [0, 1.05, 0]), piece(yaw * 2, [0, 1.05, 0])]).get("door")!.plan).toBeUndefined();
  });

  // A door or window's body is drawn in model coordinates, its pieces with no turn of their own, as the 3D view draws one.
  const wallModel = (deg: number): ModelState => {
    const a = (deg * Math.PI) / 180;
    const wall = { id: "w", kind: "wall", version: 1, authoredRev: {}, levelId: "L1", start: { x: 0, y: 0 }, end: { x: 6000 * Math.cos(a), y: 6000 * Math.sin(a) }, thickness: 200, height: 3000 };
    const door = { id: "door", kind: "opening", version: 1, authoredRev: {}, levelId: "L1", openingType: "door", mark: "D1", hostId: "w", offset: 1500, width: 900, height: 2100, position: { x: 1500 * Math.cos(a), y: 1500 * Math.sin(a) } };
    return { elements: { w: wall, door } } as unknown as ModelState;
  };
  /** A 900 x 200 x 2100 mm door body centred 1500 mm along a wall at `deg`, as a mesh in model coordinates (scene metres: x, y up, z = -model y). */
  const meshDoor = (deg: number): Solid => {
    const a = (deg * Math.PI) / 180;
    const u = [Math.cos(a), Math.sin(a)], n = [-Math.sin(a), Math.cos(a)];
    const positions: number[] = [];
    for (const s of [-450, 450]) for (const t of [-100, 100]) for (const z of [0, 2100]) {
      const x = 1500 * u[0]! + s * u[0]! + t * n[0]!, y = 1500 * u[1]! + s * u[1]! + t * n[1]!;
      positions.push(x / 1000, z / 1000, -y / 1000);
    }
    const indices = [0, 1, 3, 0, 3, 2, 4, 6, 7, 4, 7, 5, 0, 4, 5, 0, 5, 1, 2, 3, 7, 2, 7, 6, 0, 2, 6, 0, 6, 4, 1, 5, 7, 1, 7, 3];
    return { elementId: "door", version: 1, group: "door", shape: "mesh", center: [0, 0, 0], size: [1, 1, 1], yaw: 0, mesh: { positions, indices } } as unknown as Solid;
  };

  it("measures a door along its host wall when the wall runs north-south, though its pieces carry no turn", () => {
    const m = measureNativeSolids(wallModel(90), [meshDoor(90)]).get("door")!;
    expect(m.angled).toBeUndefined();
    expect(Math.abs(m.plan!.along[0])).toBeCloseTo(0, 9);
    expect(Math.abs(m.plan!.along[1])).toBeCloseTo(1, 9);
    expect(m.plan!.alongMm[1] - m.plan!.alongMm[0]).toBeCloseTo(900, 3);
    expect(m.plan!.acrossMm[1] - m.plan!.acrossMm[0]).toBeCloseTo(200, 3);
  });

  it("measures a door along its host wall when the wall is at an angle, and says it is at one", () => {
    const m = measureNativeSolids(wallModel(30), [meshDoor(30)]).get("door")!;
    expect(m.angled).toBe(true);
    expect(m.plan!.along[0]).toBeCloseTo(Math.cos(Math.PI / 6), 9);
    expect(m.plan!.along[1]).toBeCloseTo(Math.sin(Math.PI / 6), 9);
    expect(m.plan!.alongMm[1] - m.plan!.alongMm[0]).toBeCloseTo(900, 3);
    expect(m.plan!.acrossMm[1] - m.plan!.acrossMm[0]).toBeCloseTo(200, 3);
    // Something that is not in a wall keeps its pieces' own direction.
    expect(measureNativeSolids(wallModel(30), [{ ...meshDoor(0), elementId: "w" } as Solid]).get("w")!.plan!.along).toEqual([1, 0]);
  });
});
