/**
 * @jest-environment node
 *
 * Mike's idea #79 (load-path results readable from a script): the Structural add-on's gravity load path is an
 * add-on read, `ctx.read("struct.load_path")`, so a script reads beam reactions, column and footing loads,
 * deflections and unsupported beam ends inside the chain instead of from a saved model outside it.
 *
 * Synthetic two-beam frame (no client data): two W16x26 beams span 20 ft on lines y = 0 and y = 14 ft, on four
 * W10x33 columns on 5 ft pad footings, carrying a 14 × 20 ft office floor deck that spans between them.
 */
import { DEFAULT_SETTINGS, ELEMENTS_CREATE_FEATURE, WALLS_TOP_CONSTRAINT_FEATURE, executeCommand, measureElement, withUpgradePolicy, type BimElement, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { WHOLE_MODEL_READ_SCOPE } from "@permitzip/bim-kernel/packs";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { LOAD_PATH_READ_KINDS, STEEL_BEAM_PLAN_GRAPHICS, STRUCTURAL_FIELD_PROVIDER, STRUCTURAL_READS, structuralLoadPath, type LoadPathResult } from "@permitzip/bim-pack-structural";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import { to } from "@permitzip/bim-units";
import { building, defineScript, runScript, searchReference, sliceModel, units, type ScriptOutput } from "../src";

const FEATURES = [ELEMENTS_CREATE_FEATURE, WALLS_TOP_CONSTRAINT_FEATURE];
/** Every kind the load path walk reads (the fields' READS_FRAME). */
const KINDS = ["level", "beam", "column", "slab", "component", "part", "part_type", "element_type"];
const UNTYPED = KINDS.filter((k) => k !== "part_type" && k !== "element_type");

async function twoBeamFrame(): Promise<ModelState> {
  const empty: ModelState = { modelId: "two-beam-frame", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const script = defineScript({
    kind: "layout",
    reads: { levels: true },
    parameters: {},
    run(ctx) {
      building.level(ctx, { id: "L1", name: "Level 1", elevation: units.ft(0) });
      building.level(ctx, { id: "L2", name: "Level 2", elevation: units.ft(12) });
      const corners = [
        ["a", 0, 0],
        ["b", 20, 0],
        ["c", 0, 14],
        ["d", 20, 14],
      ] as const;
      for (const [k, x, y] of corners) {
        building.footing(ctx, { id: `f-${k}`, level: "L1", at: { x: units.ft(x), y: units.ft(y) }, width: units.ft(5), thickness: units.in(18), mark: `F-${k.toUpperCase()}` });
        building.column(ctx, { id: `c-${k}`, level: "L1", at: { x: units.ft(x), y: units.ft(y) }, topLevel: "L2", section: "W10x33", mark: `C-${k.toUpperCase()}` });
      }
      building.beam(ctx, { id: "b-1", level: "L2", from: { x: units.ft(0), y: units.ft(0) }, to: { x: units.ft(20), y: units.ft(0) }, section: "W16x26", elasticModulus: units.of("stress", 29000, "ksi"), mark: "B-1" });
      building.beam(ctx, { id: "b-2", level: "L2", from: { x: units.ft(0), y: units.ft(14) }, to: { x: units.ft(20), y: units.ft(14) }, section: "W16x26", elasticModulus: units.of("stress", 29000, "ksi"), mark: "B-2" });
      building.floor(ctx, {
        id: "deck",
        level: "L2",
        points: [
          { x: units.ft(0), y: units.ft(0) },
          { x: units.ft(20), y: units.ft(0) },
          { x: units.ft(20), y: units.ft(14) },
          { x: units.ft(0), y: units.ft(14) },
        ],
        thickness: units.in(6),
        classId: "struct.floor_deck",
        spanDirectionDeg: 90,
        occupancy: "office_space",
      });
    },
  });
  const out = await runScript(script, { slice: sliceModel(empty, script.manifest.reads, [], FEATURES), values: {}, scriptHash: "sha256:two-beam-frame" });
  if (out.kind !== "edits") throw new Error(`the frame script returned ${out.kind}`);
  let model = empty;
  withUpgradePolicy(
    () => true,
    () => {
      for (const cmd of out.batches) {
        const res = executeCommand(model, cmd);
        if (!res.ok) throw new Error(`${cmd.type} failed: ${res.error.code}: ${res.error.message}`);
        model = { ...res.model, revision: (model.revision + 1) as Revision };
      }
    },
  );
  return model;
}

/** The same frame with its sections and E on element types, not on the members (as the Showcase draws its frame). */
async function typedFrame(): Promise<ModelState> {
  const model = await twoBeamFrame();
  const elements = { ...model.elements } as Record<string, BimElement>;
  const types = {
    beam: { id: "type-bm-w16x26", name: "Steel Beam - W16x26 (ASTM A992)", values: { "struct.section": "W16x26", "struct.elastic_modulus": 29000 } },
    column: { id: "type-col-w10x33", name: "Steel Column - W10x33 (ASTM A992)", values: { "struct.section": "W10x33" } },
  };
  for (const [kind, t] of Object.entries(types)) {
    elements[t.id] = { id: t.id, kind: "element_type", name: t.name, forKinds: [kind], values: t.values } as unknown as BimElement;
  }
  for (const el of Object.values(model.elements)) {
    if (el.kind !== "beam" && el.kind !== "column") continue;
    const own = { ...(el.values ?? {}) };
    delete own["struct.section"];
    delete own["struct.elastic_modulus"];
    const type = types[el.kind];
    // A beam drawn with a type is named for the type (create_element), not for its section.
    elements[el.id] = { ...el, typeId: type.id, values: own, ...(el.kind === "beam" ? { sectionName: type.name } : {}) } as BimElement;
  }
  return { ...model, elements };
}

async function readLoadPath(model: ModelState, reads: Record<string, unknown>): Promise<ScriptOutput> {
  const script = defineScript({
    kind: "check",
    reads: reads as never,
    parameters: {},
    run(ctx) {
      ctx.report("load path", ctx.read("struct.load_path"));
    },
  });
  return (await runScript(script, { slice: sliceModel(model, script.manifest.reads, [], SERVER_FEATURES), values: {}, scriptHash: "sha256:load-path-read" })) as ScriptOutput;
}

const reported = (out: ScriptOutput): LoadPathResult | undefined =>
  ((out as { report?: { label: string; value: unknown }[] }).report ?? []).find((r) => r.label === "load path")?.value as LoadPathResult | undefined;

describe("struct.load_path: the load path read from a script (#79)", () => {
  let model: ModelState;
  beforeAll(async () => {
    installFirstPartyAddOns();
    model = await twoBeamFrame();
  });

  it("refuses an unverified frame even on a host that omits the scope", () => {
    const read = STRUCTURAL_READS.find((row) => row.id === "struct.load_path")!;
    expect(read.run(model, {})).toMatchObject({ refused: expect.stringContaining("complete frame") });
    for (const omitted of KINDS) {
      expect(read.run(model, {}, { holdsAll: (kind) => kind !== omitted })).toMatchObject({ refused: expect.stringContaining(`"${omitted}"`) });
    }
    expect(read.run(model, {}, WHOLE_MODEL_READ_SCOPE)).toEqual(structuralLoadPath(model));
  });

  it("leaves an unconnected footing reaction blank while preserving a real zero component", async () => {
    const elements = { ...model.elements };
    delete elements["c-a"];
    const result = reported(await readLoadPath({ ...model, elements }, { kinds: KINDS }));
    expect(result?.footings.find(f => f.id === "f-a")).toMatchObject({ columnIds: [], load: null });
    expect(result?.footings.find(f => f.id === "f-b")).toMatchObject({ columnIds: ["c-b"], load: { equipment: 0 } });
  });

  it("invalidates beam and support fields for every kind required by the script read", () => {
    expect(new Set(LOAD_PATH_READ_KINDS)).toEqual(new Set(KINDS));
    for (const path of ["end_reaction", "max_deflection", "gravity_equipment"]) {
      const field = STRUCTURAL_FIELD_PROVIDER.fields?.find((f) => f.path === path);
      expect(new Set(field?.deps?.elementKinds)).toEqual(new Set(LOAD_PATH_READ_KINDS));
    }
  });

  it("returns the beams' reactions and deflections and the column and footing loads, as the fields compute them", async () => {
    const out = await readLoadPath(model, { kinds: KINDS });
    expect(out.kind).not.toBe("error");
    const lp = reported(out);
    expect(lp).toBeDefined();
    expect(lp!.beams.map((b) => b.id).sort()).toEqual(["b-1", "b-2"]);
    // Each beam carries 7 ft of the 50 psf deck and its own 26 plf. Check wL/2
    // and 5wL⁴/(384EI) independently of the solver, using the fixture's 301 in⁴.
    const plf = 7 * 50 + 26;
    const reactionLb = plf * 20 / 2;
    const deflectionIn = 5 * (plf / 12) * 240 ** 4 / (384 * 29_000_000 * 301);
    for (const b of lp!.beams) {
      expect(to(b.startReaction.total, "lbf")).toBeCloseTo(reactionLb, 2);
      expect(to(b.endReaction.total, "lbf")).toBeCloseTo(reactionLb, 2);
      expect(b.endReaction.total).toBeCloseTo(b.startReaction.total, 6);
      expect(to(b.maxDeflection!, "in")).toBeCloseTo(deflectionIn, 5);
    }
    expect(lp!.columns).toHaveLength(4);
    expect(lp!.footings).toHaveLength(4);
    // A 12 ft W10x33 adds 396 lb to each support. The solver omits the six-inch slab’s weight.
    for (const support of [...lp!.columns, ...lp!.footings]) {
      expect(to(support.load.total, "lbf")).toBeCloseTo(reactionLb + 12 * 33, 2);
    }
    expect(lp!.basis).toContain("Deck and footing self-weight are excluded");
    expect(lp!.basis).toContain("Only equipment with a modeled weight and a load path contributes");
    expect(lp!.basis).toContain("licensed structural engineer");
    expect(lp!.unsupportedBeamEnds).toEqual([]);
    // The same numbers the host computes on the whole model (detached: the report is plain data).
    expect(JSON.parse(JSON.stringify(lp))).toEqual(JSON.parse(JSON.stringify(structuralLoadPath(model))));
  });

  // Codex P1 on #1030: a frame whose section and E come from its element types (as the Showcase draws them). The
  // walk reads the types, so the read asks for them like the fields do: without them the beams would lose their
  // self-weight and deflection and the columns their section, with no warning.
  it("reads a frame whose section and E come from its types, as the fields compute them", async () => {
    const typed = await typedFrame();
    const whole = structuralLoadPath(typed);
    expect(whole.beams.every((b) => b.maxDeflection !== undefined && b.maxDeflection > 0)).toBe(true);
    const out = await readLoadPath(typed, { kinds: KINDS });
    const lp = reported(out);
    expect(lp).toBeDefined();
    expect(lp!.beams.map((b) => b.maxDeflection)).toEqual(whole.beams.map((b) => b.maxDeflection));
    expect(JSON.parse(JSON.stringify(lp))).toEqual(JSON.parse(JSON.stringify(whole)));
    // Reads that leave the types out are refused, not answered with untyped members.
    await expect(readLoadPath(typed, { kinds: UNTYPED })).rejects.toThrow('Add "part_type", "element_type" to reads.kinds (or read all).');
  });

  it("does not infer steel weight or stiffness from a plain beam's drawing label", async () => {
    const member = model.elements["b-1"];
    if (member?.kind !== "beam") throw new Error("missing beam");
    const plain = { ...member, classId: "struct.beam", sectionName: "W16x26", widthMm: 100, depthMm: 200,
      values: { "struct.elastic_modulus": 29_000 } };
    const elements = { ...model.elements, [plain.id]: plain };
    expect(measureElement(elements, plain)?.values["qto.mass"]).toBeUndefined();
    const result = reported(await readLoadPath({ ...model, elements }, { kinds: KINDS }));
    const beam = result?.beams.find((b) => b.id === plain.id);
    expect(beam?.maxDeflection).toBeUndefined();
    expect(beam?.uniformDead).toBe(0);
    expect(result?.problems).toEqual(expect.arrayContaining([expect.stringContaining("own weight isn't counted")]));
    // The same plain beam with an explicit section can use the catalogue properties.
    const selected = { ...plain, values: { ...plain.values, "struct.section": "W16x26" } };
    const explicit = reported(await readLoadPath({ ...model, elements: { ...elements, [plain.id]: selected } }, { kinds: KINDS }));
    expect(explicit?.beams.find((b) => b.id === plain.id)?.maxDeflection).toBeGreaterThan(0);
  });

  it.each(["member", "type"])("does not substitute a legacy section for malformed data on the %s", async (where) => {
    const typed = await typedFrame();
    const elements = { ...typed.elements } as Record<string, BimElement>;
    const beam = elements["b-1"];
    if (beam?.kind !== "beam") throw new Error("missing beam");
    elements[beam.id] = { ...beam, sectionName: "W16x26" };
    const planTags = () => STEEL_BEAM_PLAN_GRAPHICS.planGraphics(elements[beam.id]!, {
      elements, scale: 48, levelId: "L2", detail: "fine", drawing: "sheet", lookingUp: false,
      discipline: "structure", connectedTo: () => null,
    })?.flatMap(g => g.form === "tag_place" ? [g.text] : []);
    expect(planTags()).toEqual(["W16×26"]);
    const id = where === "member" ? beam.id : "type-bm-w16x26";
    const source = elements[id];
    if (!source) throw new Error("missing section source");
    elements[id] = { ...source, values: { ...("values" in source ? source.values : {}), "struct.section": 42 } } as BimElement;
    expect(planTags()).toEqual([]);
    // A malformed override must not leave the old profile in the quantity takeoff.
    for (const [classId, sectionName] of [["struct.beam_steel", "W16x26"], ["struct.beam_precast", "IT42/24"]] as const) {
      const member = { ...elements[beam.id]!, classId, sectionName };
      const values = measureElement({ ...elements, [beam.id]: member }, member)!.values;
      expect(values["qto.length"]).toBeGreaterThan(0);
      expect(values["qto.volume"]).toBeUndefined();
      expect(values["qto.mass"]).toBeUndefined();
    }
    const lp = reported(await readLoadPath({ ...typed, elements }, { kinds: KINDS }));
    const result = lp?.beams.find((b) => b.id === beam.id);
    expect(result).toBeDefined();
    expect(result?.maxDeflection).toBeUndefined();
    expect(lp?.basis).toContain("self-weight only for beams and columns with catalogue sections");
    expect(lp?.problems).toEqual(expect.arrayContaining([expect.stringContaining("own weight isn't counted")]));
    if (where === "member") expect(lp?.beams.find((b) => b.id === "b-2")?.maxDeflection).toBeGreaterThan(0);
    // Blank values still allow the legacy name. An explicit unknown name remains visible.
    elements[id] = { ...source, values: { "struct.section": " " } } as BimElement;
    expect(planTags()).toEqual(["W16×26"]);
    elements[id] = { ...source, values: { "struct.section": "Unknown profile" } } as BimElement;
    expect(planTags()).toEqual(["Unknown profile"]);
  });

  it("refuses, in words, when the script's reads don't bring every kind the walk adds up", async () => {
    const refused = readLoadPath(model, { kinds: ["beam"], levels: true });
    await expect(refused).rejects.toThrow(/the load path adds up every beam/);
    await expect(refused).rejects.toThrow('Add "column", "slab", "component", "part", "part_type", "element_type" to reads.kinds (or read all).');
  });

  it("refuses an input it doesn't take", async () => {
    const script = defineScript({ kind: "check", reads: { kinds: KINDS } as never, parameters: {}, run(ctx) { ctx.read("struct.load_path", { beam: "b-1" }); } });
    await expect(runScript(script, { slice: sliceModel(model, script.manifest.reads, [], SERVER_FEATURES), values: {}, scriptHash: "sha256:load-path-input" })).rejects.toThrow("struct.load_path takes no input; pass {} or nothing.");
  });
});

it.each(["S-301", "unsupported beam ends", "check beam deflection", "beam deflection"])("finds the load path example by %s", (query) => {
  expect(searchReference(query, 3).map((hit) => hit.name)).toContain("structural-load-path");
});
