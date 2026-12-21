/**
 * @jest-environment node
 *
 * The landscape library through the script kit: civil.plant, civil.groundcover,
 * civil.amenity, civil.scaleFigure, civil.siteLight and the emissive filter on
 * rendering.materials. Each places the Civil add-on's built-in type, pinned
 * into the model with the values the script gave, and the model accepts it.
 */
import { DEFAULT_SETTINGS, builtinPartTypes, resolveGeometry, type ModelState, type PartInstance, type Revision, type Slab } from "@permitzip/bim-kernel";
import { PackSet, bindModelPacks, withPackSet } from "@permitzip/bim-pack";
import { CIVIL_PACK, LANDSCAPE_PART_TYPE_ID } from "@permitzip/bim-pack-civil";
import { PROTOCOL_FEATURES } from "@permitzip/bim-sync";
import { building, checkScriptOutput, civil, defineScript, rendering, runScript, searchReference, sliceModel, units } from "../src";

const FT = 304.8;
const ft = units.ft;
const at = (x: number, y: number) => ({ x: ft(x), y: ft(y) });
const features = Object.values(PROTOCOL_FEATURES);

async function apply(modelId: string, script: ReturnType<typeof defineScript>) {
  const set = PackSet.create([CIVIL_PACK]);
  bindModelPacks(modelId, set);
  const start: ModelState = { modelId, revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const out = await runScript(script, { slice: sliceModel(start, script.manifest.reads, [], features), scriptHash: `sha256:${modelId}`, values: {}, packs: set });
  if (out.kind !== "edits") throw new Error(`expected edits, got ${out.kind}: ${JSON.stringify(out).slice(0, 600)}`);
  let after: ModelState | null = null;
  const checked = withPackSet(set, () => checkScriptOutput(start, out, { features, onAfterEdits: (m) => { after = m; } }));
  if (!checked.ok || !after) throw new Error(`script refused: ${JSON.stringify(checked).slice(0, 800)}`);
  return { model: after as ModelState, set, out };
}

async function refusal(modelId: string, run: Parameters<typeof defineScript>[0]["run"]): Promise<string> {
  const set = PackSet.create([CIVIL_PACK]);
  bindModelPacks(modelId, set);
  const script = defineScript({ kind: "layout", reads: { levels: true }, parameters: {}, run });
  const start: ModelState = { modelId, revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  try {
    const out = await runScript(script, { slice: sliceModel(start, script.manifest.reads, [], features), scriptHash: `sha256:${modelId}`, values: {}, packs: set });
    return JSON.stringify(out);
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

const deck = defineScript({
  kind: "layout",
  reads: { levels: true },
  parameters: {},
  run(ctx) {
    const level = building.level(ctx, { name: "Level 1", elevation: ft(0), id: "L1" });
    civil.plant(ctx, { species: "royal_palm", level, at: at(0, 0), trunkHeight: ft(25), frondLength: ft(11), id: "palm", mark: "RP-1" });
    civil.plant(ctx, { species: "clipped_hedge", level, at: at(10, 0), length: ft(12), width: ft(2), plantHeight: ft(4), id: "hedge" });
    civil.plant(ctx, { species: "ornamental_grass", level, at: at(20, 0), id: "grass" });
    civil.groundcover(ctx, { level, species: "Asiatic jasmine", points: [at(0, 10), at(20, 10), at(20, 16), at(0, 16)], id: "bed" });
    civil.amenity(ctx, { item: "market_umbrella", level, at: at(0, 20), open: false, id: "umbrella" });
    civil.amenity(ctx, { item: "fire_pit", level, at: at(20, 20), rotationDeg: 45, id: "pit" });
    civil.scaleFigure(ctx, { pose: "seated", level, at: at(30, 20), id: "person" });
    civil.siteLight(ctx, { item: "string_lights", level, at: at(20, 20), span: ft(16), sag: units.in(8), id: "festoon" });
    civil.siteLight(ctx, { item: "uplight_3000k", level, at: at(1, 1), id: "up" });
    ctx.report("glow", rendering.materials(ctx, { emissive: true }).map((m) => m.id));
  },
});

describe("civil landscape kit", () => {
  it("places the built-in types with the script's sizes, pinned into the model", async () => {
    const { model, out } = await apply("civil-landscape-kit", deck);
    const part = (id: string) => model.elements[id] as PartInstance;
    expect(part("palm")).toMatchObject({ typeId: "builtin:civil-royal-palm@1", mark: "RP-1", values: { trunk_height: 25 * FT, frond_length: 11 * FT } });
    const hedge = part("hedge").values ?? {};
    expect(Object.keys(hedge).sort()).toEqual(["length", "plant_height", "width"]);
    expect([hedge.length, hedge.width, hedge.plant_height].map((v) => Math.round(Number(v) * 1000) / 1000)).toEqual([3657.6, 609.6, 1219.2]);
    expect(part("grass").values ?? {}).toEqual({});
    expect(part("umbrella").values).toEqual({ open: false });
    expect(part("pit").rotationDeg).toBe(45);
    expect(part("person").typeId).toBe("builtin:civil-scale-figure-seated@1");
    expect(part("festoon").values).toEqual({ span: 16 * FT, sag: 8 * 25.4 });
    expect(part("up").typeId).toBe("builtin:civil-uplight-3000k@1");
    // Each type is pinned once, as the library has it.
    const pinned = Object.values(model.elements).filter((e) => e.kind === "part_type").map((e) => e.id).sort();
    expect(pinned).toEqual([
      "builtin:civil-fire-pit@1", "builtin:civil-clipped-hedge@1", "builtin:civil-market-umbrella@1", "builtin:civil-ornamental-grass@1",
      "builtin:civil-royal-palm@1", "builtin:civil-scale-figure-seated@1", "builtin:civil-string-lights@1", "builtin:civil-uplight-3000k@1",
    ].sort());
    // The palm's pinned type draws its trunk at the height the script gave.
    const palmType = model.elements["builtin:civil-royal-palm@1"];
    if (palmType?.kind !== "part_type") throw new Error("palm type not pinned");
    const top = Math.max(...resolveGeometry(palmType.definition, part("palm").values ?? {}).filter((g) => g.kind === "cylinder" && g.material === "civil.palm_trunk_smooth").map((g) => (g.kind === "cylinder" ? g.center[2] + g.height / 2 : 0)));
    expect(top).toBeCloseTo(25 * FT, 6);
    // The groundcover is a planted site surface, 6 in. thick, on the level.
    const bed = model.elements.bed as Slab;
    expect(bed).toMatchObject({ kind: "slab", classId: "civil.site_surface", values: { "material.id": "civil.groundcover", mark: "GC · Asiatic jasmine" } });
    expect(bed.thickness).toBeCloseTo(152.4, 6);
    expect(bed.placement).toMatchObject({ kind: "area", levelId: "L1", offsetMm: 152.4, vertical: "top" });
    // The emissive filter lists only self-lit materials, the landscape ones among them.
    const glow = (out.report ?? []).find((r) => r.label === "glow")?.value as string[];
    expect(glow).toEqual(expect.arrayContaining(["civil.uplight_2700k", "civil.uplight_3000k", "civil.string_light_bulb", "civil.pool_light", "civil.fire_glow"]));
  });

  it("mounts a pool light on the pool face of a pool wall", async () => {
    const script = defineScript({
      kind: "layout",
      reads: { levels: true },
      parameters: {},
      run(ctx) {
        const level = building.level(ctx, { name: "Level 1", elevation: ft(0), id: "L1" });
        const wall = building.wall(ctx, { level, from: at(0, 0), to: at(20, 0), thickness: units.in(8), base: { offset: ft(-5) }, height: units.in(54), id: "pool-wall" });
        civil.siteLight(ctx, { item: "pool_light", level, onWall: { wall, along: ft(10), toward: at(10, 5) }, height: units.in(-24), id: "pl" });
      },
    });
    const { model } = await apply("civil-pool-light", script);
    const light = model.elements.pl as PartInstance;
    expect(light.host).toMatchObject({ kind: "wall_face", elementId: "pool-wall-1" });
    expect(light.offsetMm).toBeCloseTo(-24 * 25.4, 6);
  });

  it("refuses sizes and options a part doesn't take, in words that say which it does", async () => {
    expect(await refusal("r1", (ctx) => { civil.plant(ctx, { species: "sabal_palm", at: at(0, 0), plantHeight: ft(3) }); })).toContain("doesn't take plantHeight");
    expect(await refusal("r2", (ctx) => { civil.plant(ctx, { species: "ornamental_grass", at: at(0, 0), length: ft(3) }); })).toContain("doesn't take length");
    expect(await refusal("r3", (ctx) => { civil.plant(ctx, { species: "oak" as never, at: at(0, 0) }); })).toContain('species "oak" isn\'t one of royal_palm');
    expect(await refusal("r4", (ctx) => { civil.amenity(ctx, { item: "cabana", at: at(0, 0), open: true }); })).toContain("only a market umbrella opens and closes");
    expect(await refusal("r5", (ctx) => { civil.siteLight(ctx, { item: "uplight_2700k", at: at(0, 0), span: ft(10) }); })).toContain("span, hangHeight and sag are for string lights");
    expect(await refusal("r6", (ctx) => { civil.siteLight(ctx, { item: "pool_light" }); })).toContain("civil.siteLight needs `at` or `onWall`");
    expect(await refusal("r7", (ctx) => { civil.groundcover(ctx, { points: [at(0, 0), at(1, 0)] }); })).toContain("at least 3 points");
    expect(await refusal("r8", (ctx) => { civil.amenity(ctx, { item: "chaise_lounge", at: at(0, 0), colour: "red" } as never); })).toContain('Unknown civil.amenity option "colour"');
  });

  it("is found by the reference for the words people use", () => {
    const top = (q: string, n = 5) => searchReference(q, n).map((h) => h.name);
    expect(top("royal palm")).toContain("civil.plant");
    expect(top("place a palm tree")).toContain("civil.plant");
    expect(top("clipped hedge shrub")).toContain("civil.plant");
    expect(top("groundcover planting bed")).toContain("civil.groundcover");
    expect(top("chaise lounge pool deck")).toContain("civil.amenity");
    expect(top("fire pit seating")).toContain("civil.amenity");
    expect(top("market umbrella cabana")).toContain("civil.amenity");
    expect(top("scale figure person")).toContain("civil.scaleFigure");
    expect(top("string lights uplight dusk")).toContain("civil.siteLight");
    expect(top("emissive glow materials")).toContain("rendering.materials");
  });

  it("names only ids the add-on's library offers", () => {
    // The kit can't import the add-on, so it names the ids; each must be one the library hands out.
    const set = PackSet.create([CIVIL_PACK]);
    const offered = withPackSet(set, () => builtinPartTypes().map((e) => e.id).filter((id) => id.startsWith("builtin:civil-")));
    expect(offered.sort()).toEqual(Object.values(LANDSCAPE_PART_TYPE_ID).sort());
    const named = ["royal-palm", "sabal-palm", "foxtail-palm", "date-palm", "clipped-hedge", "ornamental-grass", "tropical-shrub", "chaise-lounge", "market-umbrella", "cabana", "fire-pit", "scale-figure-standing", "scale-figure-seated", "uplight-2700k", "uplight-3000k", "string-lights", "pool-light"].map((id) => `builtin:civil-${id}@1`);
    expect(named.sort()).toEqual(offered.sort());
  });
});
