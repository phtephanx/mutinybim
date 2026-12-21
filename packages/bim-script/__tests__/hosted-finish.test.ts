/** @jest-environment node */
import { createHash } from "node:crypto";
import { asElementId, buildViewScene, canonicalBytes, ceilingsOnLevel, DEFAULT_SETTINGS, surfacesAt, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import { building, documents, checkScriptOutput, defineScript, runScript, searchReference, sliceModel, units, type HostedFinishResult, type HostedFinishSpec, type ScriptDefinition } from "../src";

const EMPTY: ModelState = { modelId: "hosted-finish", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
const features = [...SERVER_FEATURES, "elements:ceilings"];
const point = (x: number, y: number) => ({ x: units.m(x), y: units.m(y) });
const rect = (x: number, y: number, w: number, h: number) => [point(x, y), point(x + w, y), point(x + w, y + h), point(x, y + h)];
const reads = { all: true } as const;
const execute = (model: ModelState, script: ScriptDefinition) =>
  runScript(script, { slice: sliceModel(model, script.manifest.reads, [], features), values: {}, scriptHash: "sample" });
function land(model: ModelState, output: Awaited<ReturnType<typeof execute>>) {
  if (output.kind !== "edits") throw new Error(JSON.stringify(output));
  if (!output.batches.length) return model;
  let after: ModelState | undefined;
  const checked = checkScriptOutput(model, output, { features, pictures: false, onAfterEdits(m) { after = m; } });
  if (!checked.ok || !after) throw new Error(JSON.stringify(checked));
  return after;
}
async function fixture(scenario: "normal" | "slab_hole" | "overlap" | "nonrect_room" | "wrong_level" = "normal") {
  return land(EMPTY, await execute(EMPTY, defineScript({
    kind: "layout", reads, parameters: {}, run(ctx) {
      const lower = building.level(ctx, { id: "lower", name: "Lower floor", elevation: units.m(1) });
      building.level(ctx, { id: "datum", name: "Non-story datum", elevation: units.m(3.9), buildingStory: false });
      if (scenario === "wrong_level") building.level(ctx, { id: "mid", name: "Middle floor", elevation: units.m(4), buildingStory: true });
      const upper = building.level(ctx, { id: "upper", name: "Upper floor", elevation: units.m(5), buildingStory: true });
      for (const [id, y] of [["through", 3], ["tangent", 2], ["outside", 1]] as const) {
        documents.sectionView(ctx, { id, name: id, from: point(-1, y), to: point(9, y), depth: units.m(3), scale: 50,
          crop: { from: point(0, 0), to: point(10, 6) } });
      }
      const shape = scenario === "nonrect_room"
        ? [point(0, 0), point(8, 0), point(8, 4), point(7, 4), point(7, 6), point(0, 6)]
        : rect(0, 0, 8, 6);
      building.space(ctx, { id: "room", level: lower, name: "Host room", number: "01", outline: shape, ceilingHeight: units.m(3.1) });
      building.floor(ctx, { id: "slab", level: upper, points: rect(-1, -1, 10, 8), thickness: units.mm(200),
        ...(scenario === "slab_hole" ? { holes: [rect(2, 2, 1, 1)] } : {}) });
      ctx.edit({ type: "create_element_type", typeId: "finish-type", name: "Synthetic ceiling finish", forKinds: ["ceiling"] });
      ctx.edit({ type: "create_element_type", typeId: "thick-finish", name: "Thick ceiling finish", forKinds: ["ceiling"], size: { thicknessMm: 32 } });
      ctx.edit({ type: "create_element_type", typeId: "wall-only", name: "Not a ceiling", forKinds: ["wall"] });
      if (scenario === "overlap") building.ceiling(ctx, { id: "old", space: "room", level: lower,
        outline: rect(4, 3, 2, 2), height: units.m(2.9), typeId: "finish-type" });
    },
  })));
}
function spec(model: ModelState): HostedFinishSpec {
  return { expectedRevision: model.revision, id: "new-finish", spaceId: "room", overheadSlabId: "slab", typeId: "finish-type",
    outline: rect(2, 2, 3, 2), height: units.m(2.8), minimumHeightAboveDatum: units.m(2.7), minimumGapBelowSlab: units.m(0.3),
    assumption: "finish_only_support_not_designed" };
}
async function stage(model: ModelState, options: Partial<HostedFinishSpec> = {}) {
  const output = await execute(model, defineScript({
    kind: "layout", reads, parameters: {}, run(ctx) {
      const answer = building.reviewHostedFinish(ctx, { ...spec(model), ...options });
      if (answer.status === "proposed") ctx.note({ publicNote: "Propose only this nonstructural finish." });
      ctx.report("Review", answer);
    },
  }));
  if (output.kind !== "edits") throw new Error(JSON.stringify(output));
  return { after: land(model, output), output, result: output.report?.[0]?.value as HostedFinishResult };
}

it("finds the review by its ceiling and slab clearance", () => {
  for (const query of ["ceiling under slab", "ceiling gap", "room ceiling"]) {
    expect(searchReference(query, 3).map((hit) => hit.name)).toContain("building.reviewHostedFinish");
  }
});

it("reviews exactly 6 m² and a 1 m slab gap, then creates one native ceiling with independent lower/upper readback", async () => {
  const model = await fixture();
  const review = await stage(model);
  expect(review.after).toBe(model);
  if (review.result.status !== "reviewed") throw new Error(JSON.stringify(review.result));
  expect(review.result.receipt).toMatchObject({ spaceId: "room", levelId: "lower", upperLevelId: "upper", overheadSlabId: "slab",
    outlineMm: [{ x: 2000, y: 2000 }, { x: 5000, y: 2000 }, { x: 5000, y: 4000 }, { x: 2000, y: 4000 }],
    planArea: { kind: "area", value: 6 }, height: { kind: "length", value: expect.closeTo(2.8, 10) },
    undersideElevation: { kind: "length", value: 4.8 }, gapToUnderside: { kind: "length", value: 1 } });
  const result = await stage(model, { confirm: review.result.receipt.digest });
  expect(result.result.status).toBe("proposed");
  expect(result.after.elements["new-finish"]).toMatchObject({ kind: "ceiling", form: "cloud", levelId: "lower", spaceId: "room",
    heightMm: 2800, typeId: "finish-type", outline: review.result.receipt.outlineMm });
  for (const id of ["room", "slab", "lower", "upper", "datum", "finish-type"])
    expect(result.after.elements[id]).toEqual(model.elements[id]);
  const world = { x: 3200, y: 3200 };
  expect(surfacesAt(result.after, { point: world, levelId: asElementId("lower") })).toMatchObject({
    ok: true, ceiling: { elevationMm: 3800, source: { id: "new-finish" } }, structureAbove: { elevationMm: 4800, source: { id: "slab" } },
  });
  expect(ceilingsOnLevel(result.after.elements, asElementId("upper"))).toEqual([]);
  expect(ceilingsOnLevel(result.after.elements, asElementId("lower")).map((e) => e.id)).toEqual(["new-finish"]);
  expect(await stage(result.after, { id: "second-finish", confirm: review.result.receipt.digest })).toMatchObject({ result: { status: "withheld" } });
});

it("issues SHA-512 receipts and verifies the exact reviewed bytes with the recorded algorithm", async () => {
  const model = await fixture();
  const { result } = await stage(model);
  if (result.status !== "reviewed") throw new Error(JSON.stringify(result));
  const { digest, ...body } = result.receipt;
  const bytes = canonicalBytes({
    ...body,
    spaceOutline: { minX: 0, minY: 0, maxX: 8000, maxY: 6000 },
    slabOutline: { minX: -1000, minY: -1000, maxX: 9000, maxY: 7000 },
  });
  expect(digest).toBe(`sha512:${createHash("sha512").update(bytes).digest("hex")}`);
  for (const alg of ["sha256", "sha384", "sha512"]) {
    const confirm = `${alg}:${createHash(alg).update(bytes).digest("hex")}`;
    const accepted = await stage(model, { confirm });
    expect(accepted.result).toMatchObject({ status: "proposed", receipt: { digest: confirm } });
    expect(accepted.after.elements["new-finish"]?.kind).toBe("ceiling");
    const changed = await stage(model, { confirm, height: units.m(2.81) });
    expect(changed.result.status).toBe("withheld");
    expect(changed.after).toBe(model);
  }
});

it("rejects malformed or unsupported receipt algorithms without editing the model", async () => {
  const model = await fixture();
  for (const confirm of ["md5:" + "0".repeat(32), "sha1:" + "a".repeat(40), "sha512:" + "a".repeat(64), "sha384:" + "F".repeat(96)]) {
    const rejected = await stage(model, { confirm });
    expect(rejected.result.status).toBe("withheld");
    expect(rejected.after).toBe(model);
  }
});

it("withholds review and confirmation after a settings edit with no touched elements", async () => {
  const model = await fixture();
  const { result } = await stage(model);
  if (result.status !== "reviewed") throw new Error(JSON.stringify(result));
  const confirm = result.receipt.digest;
  const output = await execute(model, defineScript({
    kind: "layout", reads, parameters: {}, run(ctx) {
      ctx.edit({ type: "set_strict_provenance", enabled: !model.settings.strictProvenance });
      ctx.report("Review", building.reviewHostedFinish(ctx, spec(model)));
      ctx.report("Confirm", building.reviewHostedFinish(ctx, { ...spec(model), confirm }));
    },
  }));
  expect(output).toMatchObject({ kind: "edits", steps: 1, report: [
    { value: { status: "withheld" } },
    { value: { status: "withheld" } },
  ] });
});

it("draws the approved finish at the independently calculated section span and slab clearance", async () => {
  const model = await fixture();
  const review = await stage(model);
  if (review.result.status !== "reviewed") throw new Error(JSON.stringify(review.result));
  const { after } = await stage(model, { confirm: review.result.receipt.digest });
  const lines = (m: ModelState, id: string) => {
    const { frame, scene } = buildViewScene(m, id);
    const x = (n: number) => Math.round((n - frame.center.x) * frame.scale + frame.modelCenter.x);
    const z = (n: number) => Math.round((frame.center.y - n) * frame.scale + frame.modelCenter.y);
    return scene.primitives.flatMap((p) => p.kind === "line" ? [[x(p.a.x), z(p.a.y), x(p.b.x), z(p.b.y)]] : []);
  };
  // Cut starts at -1 m. The 2..5 m patch is 3..6 m from it, 1 + 2.8 m above world zero.
  const span = [3000, 3800, 6000, 3800];
  expect(lines(model, "through")).not.toContainEqual(span);
  const drawn = lines(after, "through");
  expect(drawn).toContainEqual(span);
  expect(drawn).toContainEqual([0, 4800, 10000, 4800]);
  for (const id of ["tangent", "outside"]) expect(lines(after, id)).not.toContainEqual(span);
});

it("measures the slab gap from the top of a finish whose type states a thickness", async () => {
  const model = await fixture();
  const review = await stage(model, { typeId: "thick-finish", minimumGapBelowSlab: units.mm(968) });
  if (review.result.status !== "reviewed") throw new Error(JSON.stringify(review.result));
  expect(review.result.receipt.gapToUnderside).toEqual({ kind: "length", value: expect.closeTo(0.968, 10) });
  const { after } = await stage(model, { typeId: "thick-finish", minimumGapBelowSlab: units.mm(968), confirm: review.result.receipt.digest });
  expect(after.elements["new-finish"]).toMatchObject({ heightMm: 2800, thicknessMm: 32 });
});

it.each([
  ["edge-touching", () => ({ outline: rect(0, 2, 3, 2) })],
  ["a missing corner", () => ({ outline: new Array<ReturnType<typeof point>>(4) })],
  ["a repeated corner", () => ({ outline: [point(2, 2), point(5, 2), point(5, 4), point(5, 2)] })],
  ["crossed rectangle", () => ({ outline: [point(2, 2), point(5, 4), point(5, 2), point(2, 4)] })],
  ["wrong type", () => ({ typeId: "wall-only" })],
  ["absent host", () => ({ overheadSlabId: "not-a-slab" })],
  ["requested datum height", () => ({ minimumHeightAboveDatum: units.m(2.9) })],
  ["requested slab gap", () => ({ minimumGapBelowSlab: units.m(1.01) })],
  ["slab gap above a thick type", () => ({ typeId: "thick-finish", minimumGapBelowSlab: units.mm(969) })],
  ["stale revision", () => ({ expectedRevision: -1 })],
  ["wrong confirmation", () => ({ confirm: "sha256:" + "f".repeat(64) })],
])("withholds %s without edits", async (_, options) => {
  const model = await fixture();
  const result = await stage(model, options());
  expect(result.result.status).toBe("withheld");
  expect(result.after).toBe(model);
});

it.each(["slab_hole", "overlap", "nonrect_room", "wrong_level"] as const)("withholds unsupported host condition %s", async (s) => {
  const model = await fixture(s);
  const result = await stage(model);
  expect(result.result.status).toBe("withheld");
  expect(result.after).toBe(model);
});
