/**
 * @jest-environment node
 *
 * `building.assemblyThermal(…, { requireComplete: true })` stops the script when
 * a layer has no thermal data (idea #28, "Thermal properties on every built-in
 * material, or a loud refusal"). Without the option the call still returns null
 * R and U with `missingLayers`. The model's own materials count as registered
 * once `ctx` comes first.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { PROTOCOL_FEATURES } from "@permitzip/bim-sync";
import { building, defineScript, rendering, runScript, sliceModel, units, type ScriptContext } from "../src";

beforeAll(() => installFirstPartyAddOns());

const brick = { materialId: "architecture.brick_red", thickness: units.mm(90) };
const unknown = { materialId: "example.unknown", thickness: units.mm(10) };
const strict = { requireComplete: true } as const;

const EMPTY: ModelState = { modelId: "assembly-thermal", revision: 1 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };

async function inScript<T>(read: (ctx: ScriptContext) => T): Promise<T> {
  let captured: { readonly value: T } | undefined;
  const script = defineScript({
    kind: "layout",
    reads: { all: true },
    parameters: {},
    run(ctx) {
      captured = { value: read(ctx) };
      ctx.report("read", "done");
    },
  });
  const out = await runScript(script, { slice: sliceModel(EMPTY, { all: true }, [], Object.values(PROTOCOL_FEATURES)), values: {}, scriptHash: "sha256:assembly-thermal" });
  if (out.kind !== "edits" || !captured) throw new Error(`unexpected ${out.kind}`);
  return captured.value;
}

describe("building.assemblyThermal requireComplete", () => {
  it("names every layer without thermal data, by position", () => {
    expect(() => building.assemblyThermal([unknown, brick, unknown], strict)).toThrow(
      /incomplete assembly.*layer 1 example\.unknown is not a registered material; layer 3 example\.unknown is not a registered material/,
    );
  });

  it("still returns null R and U with the missing layers when it is left off", () => {
    for (const opts of [undefined, {}, { requireComplete: false }]) {
      const env = building.assemblyThermal([brick, unknown], opts);
      expect(env).toMatchObject({ complete: false, rImperial: null, uValueImperial: null });
      expect(env.missingLayers.map((m) => m.layer)).toEqual([2]);
    }
  });

  it("gives the same answer as the plain call for a complete assembly", () => {
    expect(building.assemblyThermal([brick], strict)).toEqual(building.assemblyThermal([brick]));
    expect(building.assemblyThermal([brick], { ...strict, includeAirFilms: false })).toEqual(building.assemblyThermal([brick], { includeAirFilms: false }));
  });

  it("refuses an assembly with nothing to rate, and allows a 0 mm layer beside a real one", () => {
    const bare = { ...brick, thickness: units.mm(0) };
    expect(() => building.assemblyThermal([], strict)).toThrow(/no layer thicker than 0 mm/);
    expect(() => building.assemblyThermal([bare], strict)).toThrow(/no layer thicker than 0 mm/);
    expect(building.assemblyThermal([bare, brick], strict).complete).toBe(true);
  });

  it("refuses a negative layer even beside a rated layer", () => {
    const invalid = { ...unknown, thickness: units.mm(-100) };
    expect(() => building.assemblyThermal([brick, invalid], strict)).toThrow(/layer 2 .*needs a thickness of 0 mm or more/);
  });

  it("rates the model's own materials and layer sets, and asks for ctx when it is left out", async () => {
    const read = await inScript((ctx) => {
      const board = rendering.defineMaterial(ctx, { id: "project.board", name: "Board", category: "insulation", color: "#b99b6b", thermalConductivityWPerMK: 0.04 });
      const set = rendering.defineLayerSet(ctx, { id: "project.board_wall", name: "Board wall", layers: [{ material: board, thickness: units.mm(40), function: "insulation" }] });
      const layers = [{ materialId: board, thickness: units.mm(40) }];
      const refusal = (() => { try { building.assemblyThermal(layers, strict); return ""; } catch (e) { return (e as Error).message; } })();
      return { byLayers: building.assemblyThermal(ctx, layers, strict), bySet: building.assemblyThermal(ctx, set, strict), refusal };
    });
    // 0.17 air films + 0.040 / 0.04
    expect(read.byLayers).toMatchObject({ complete: true, rSiM2KPerW: 1.17, missingLayers: [] });
    expect(read.bySet).toEqual(read.byLayers);
    expect(read.refusal).toMatch(/project\.board is not a registered material.*pass ctx first/);
  });

  it("says a project material has no conductivity, not that it is unregistered, in layers and in a saved set", async () => {
    const messages = await inScript((ctx) => {
      const finish = rendering.defineMaterial(ctx, { id: "project.finish", name: "Finish", category: "finish", color: "#eeeeee" });
      const set = rendering.defineLayerSet(ctx, { id: "project.finish_wall", name: "Finish wall", layers: [{ material: finish, thickness: units.mm(10), function: "finish" }] });
      return [[{ materialId: finish, thickness: units.mm(10) }], set].map((subject) => {
        try { building.assemblyThermal(ctx, subject, strict); return ""; } catch (e) { return (e as Error).message; }
      });
    });
    for (const m of messages) {
      expect(m).toMatch(/layer 1 project\.finish has no thermal conductivity/);
      expect(m).not.toMatch(/not a registered|pass ctx first/);
    }
  });
});
