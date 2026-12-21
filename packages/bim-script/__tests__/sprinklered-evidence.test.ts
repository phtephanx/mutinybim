/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import { building, checks, defineScript, runScript, sliceModel, type ScriptContext } from "../src";

installFirstPartyAddOns();
const empty: ModelState = { modelId: "station-0", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
const spec = { sprinklered: true, state: "specified", source: "FP-01", decidedBy: "Sample reviewer", reasoning: "The design calls for sprinklers." } as const;

async function run(body: (ctx: ScriptContext) => void, partial = false, model = empty) {
  const script = defineScript({ kind: "layout", reads: partial ? { levels: true } : { kinds: ["determination"] }, parameters: {}, run: body });
  const slice = sliceModel(model, script.manifest.reads, [], SERVER_FEATURES);
  // An empty model is complete even with a levels-only read. Simulate an omitted determination.
  return runScript(script, { slice: partial ? { ...slice, complete: undefined } : slice, values: {}, scriptHash: "sprinklered-evidence" });
}

it("inherits the same evidence on each note and requires the current id before replacing it", async () => {
  await run((ctx) => {
    expect(checks.sprinklered(ctx)).toMatchObject({ status: "missing", sprinklered: null });
    let id = building.setSprinklered(ctx, spec);
    const review = checks.sprinklered(ctx, ["Area", "Egress"]);
    expect(review).toMatchObject({ status: "recorded", sprinklered: true, state: "specified", source: "FP-01", determinationId: id });
    expect(review.notes.map((n) => n.printed)).toEqual(["Area — Sprinklered [specified]", "Egress — Sprinklered [specified]"]);
    expect(() => building.setSprinklered(ctx, spec)).toThrow("current determinationId");
    expect(() => building.setSprinklered(ctx, spec, "stale")).toThrow("current determinationId");
    for (const state of ["drawn", "modelled"] as const) {
      id = building.setSprinklered(ctx, { ...spec, state, source: "FP-02" }, id);
      expect(checks.sprinklered(ctx, ["Area"])).toMatchObject({ state, determinationId: id, notes: [{ state }] });
    }
    const tested = { ...spec, state: "tested", source: "Test certificate 01" } as const;
    expect(() => building.setSprinklered(ctx, tested, id)).toThrow("recordLocations");
    id = building.setSprinklered(ctx, { ...tested, recordLocations: "FP-03" }, id);
    expect(checks.sprinklered(ctx)).toMatchObject({ determinationId: id, tag: "Sprinklered [tested]", recordLocations: "FP-03" });
    building.setSprinklered(ctx, { ...spec, sprinklered: false }, id);
    expect(checks.sprinklered(ctx)).toMatchObject({ sprinklered: false, tag: "Not sprinklered [specified]" });
  });
});

it("keeps unsupported, missing and conflicting evidence out of code notes", async () => {
  await run((ctx) => {
    const raw = { subject: { kind: "model" as const }, key: "sprinklered", value: true, decidedBy: spec.decidedBy, reasoning: spec.reasoning };
    ctx.decisions.record({ ...raw, status: "draft" });
    expect(checks.sprinklered(ctx).status).toBe("missing");
    const id = ctx.decisions.record({ ...raw, privateNote: "private material" });
    const report = checks.sprinklered(ctx, ["Area"]);
    expect(report).toMatchObject({ status: "incomplete", notes: [{ state: null }] });
    expect(JSON.stringify(report)).not.toContain("private material");
    ctx.decisions.supersede({ ...raw, determinationId: id, inputs: [{ key: "sprinklered.state", value: "future" }] });
    expect(checks.sprinklered(ctx)).toMatchObject({ status: "incomplete", state: "future" });
    ctx.decisions.record({ ...raw, value: false });
    expect(checks.sprinklered(ctx)).toMatchObject({ status: "conflict", sprinklered: null });
    expect(() => building.setSprinklered(ctx, spec)).toThrow("conflicting");
  });
});

it("refuses partial reads for both listing and recording evidence", async () => {
  await expect(run((ctx) => { checks.sprinklered(ctx); }, true)).rejects.toThrow("reads.kinds");
  await expect(run((ctx) => { building.setSprinklered(ctx, spec); }, true)).rejects.toThrow("reads.kinds");
});

it("warns on a stored determination without inputs and allows replacement by its current id", async () => {
  const legacy = {
    id: "old-sprinkler-decision", kind: "determination", version: 1, authoredRev: {},
    determination: {
      subject: { kind: "model" }, key: "sprinklered", value: true, status: "recorded",
      confidence: "medium", decidedBy: spec.decidedBy, reasoning: spec.reasoning,
    },
  };
  // A stored snapshot may omit inputs even though the normalized body always has them.
  const model = { ...empty, elements: { [legacy.id]: legacy } as unknown as ModelState["elements"] };
  await run((ctx) => {
    const review = checks.sprinklered(ctx, ["Area"]);
    expect(review).toMatchObject({
      status: "incomplete", determinationId: legacy.id,
      notes: [{ state: null, printed: "Area — Sprinkler evidence [incomplete]" }],
    });
    const id = building.setSprinklered(ctx, spec, legacy.id);
    expect(checks.sprinklered(ctx)).toMatchObject({ status: "recorded", determinationId: id, source: "FP-01" });
  }, false, model);
});
