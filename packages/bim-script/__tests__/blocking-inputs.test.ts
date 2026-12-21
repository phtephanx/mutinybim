/** @jest-environment node */
import { DEFAULT_SETTINGS, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { PROTOCOL_FEATURES } from "@permitzip/bim-sync";
import { checks, defineScript, runScript, searchReference, sliceModel, type ScriptContext } from "../src";

const ctx = { edit: () => undefined } as unknown as ScriptContext;
const options = (n: number, missing: (i: number) => string[]) => Array.from({ length: n }, (_, i) => ({ id: `opt-${i + 1}`, missing: missing(i) }));

describe("checks.blockingInputs (IDEA-432)", () => {
  it("names the input every option waits on, and says ranking them means nothing yet", () => {
    const report = checks.blockingInputs(ctx, options(446, (i) => (i % 3 === 0 ? ["pad height", "breaker rating"] : ["pad height"])));
    expect(report).toMatchObject({ results: 446, blocked: 446, ready: 0, tiedWithTop: [] });
    expect(report.top).toMatchObject({ input: "pad height", blocks: 446, blocksAll: true });
    expect(report.top?.firstIds).toHaveLength(10);
    expect(report.inputs.map((i) => [i.input, i.blocks])).toEqual([["pad height", 446], ["breaker rating", 149]]);
    expect(report.ask).toBe('Every one of the 446 results waits on "pad height". Enter it first: ranking them before it is known would mean nothing.');
  });

  it("names the top input of a partly blocked run, with the inputs tied with it", () => {
    const report = checks.blockingInputs(ctx, [
      { id: "door-1", missing: ["door 1 extent"] },
      { id: "load", missing: ["breaker size", " breaker size "] },
      { id: "door-2", missing: [] },
      { id: "wall", missing: ["breaker size"] },
      { id: "roof", missing: ["roof U-value", "door 1 extent"] },
    ]);
    expect(report).toMatchObject({ results: 5, blocked: 4, ready: 1 });
    expect(report.top).toMatchObject({ input: "breaker size", blocks: 2, blocksAll: false, firstIds: ["load", "wall"] });
    expect(report.tiedWithTop).toEqual(["door 1 extent"]);
    expect(report.ask).toBe('Enter "breaker size" first: it holds back 2 of 5 results. "door 1 extent" holds back as many.');
  });

  it("says nothing is missing only when every result says so", () => {
    expect(checks.blockingInputs(ctx, options(3, () => []))).toMatchObject({ top: null, blocked: 0, ready: 3, ask: "None of the 3 results is waiting on a missing input." });
    expect(checks.blockingInputs(ctx, []).ask).toBe("There are no results to count.");
  });

  it("refuses a result that doesn't say what it is missing: unknown is never ready", () => {
    expect(() => checks.blockingInputs(ctx, [{ id: "a", missing: [] }, { id: "b" } as never])).toThrow(
      "checks.blockingInputs: result b doesn't say what it is missing. Give missing: [] when it is complete, so an unknown result isn't counted as ready.",
    );
    expect(() => checks.blockingInputs(ctx, [{ id: "a", missing: [""] }])).toThrow("names an empty missing input");
    expect(() => checks.blockingInputs(ctx, [{ id: "a", missing: [] }, { id: "a", missing: [] }])).toThrow("result a is listed twice");
    expect(() => checks.blockingInputs(ctx, [{ missing: [] } as never])).toThrow("result 1 has no id");
  });

  it("refuses an absent result instead of counting its empty slot as ready", () => {
    const results = options(1, () => ["height"]);
    results.length = 2;
    expect(() => checks.blockingInputs(ctx, results)).toThrow("result 2 has no id");
  });

  it("counts every blocked result but keeps only the first ten IDs per input", () => {
    const results = options(10_000, () => ["height", "height"]);
    const report = checks.blockingInputs(ctx, results);
    expect(report.top).toEqual({
      input: "height", blocks: 10_000, blocksAll: true,
      firstIds: results.slice(0, 10).map((r) => r.id),
    });
  });

  it("finds the missing input check before ranking incomplete results", () => {
    expect(searchReference("rank incomplete results")[0]?.name).toBe("checks.blockingInputs");
  });

  it("runs inside a script", async () => {
    const script = defineScript({
      kind: "layout", reads: {}, parameters: {},
      run(c) {
        c.report("ask", checks.blockingInputs(c, [{ id: "x", missing: ["pad height"] }, { id: "y", missing: ["pad height"] }]).ask);
      },
    });
    const model: ModelState = { modelId: "blocking", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    const out = await runScript(script, { slice: sliceModel(model, script.manifest.reads, [], Object.values(PROTOCOL_FEATURES)), values: {}, scriptHash: "blocking" });
    expect(out.report?.[0]?.value).toBe('Every one of the 2 results waits on "pad height". Enter it first: ranking them before it is known would mean nothing.');
  });
});
