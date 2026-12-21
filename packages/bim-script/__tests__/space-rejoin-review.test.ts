import { DEFAULT_SETTINGS, asElementId, asRevision, executeCommand, withUpgradePolicy, type Command, type ModelState } from "@permitzip/bim-kernel";
import { serverProtocol } from "@permitzip/bim-sync";
import { building, defineScript, runScript, sliceModel, type SpaceRejoinReview, type SpaceRejoinSpec } from "@permitzip/bim-script";

const features = serverProtocol().features;
const kinds = ["wall", "space", "space_separator", "ceiling", "zone", "load_point", "organization"] as const;
const room = "review-room", west = "sub-west", east = "sub-east", sep = "review-separation";

function apply(model: ModelState, cmd: Command): ModelState {
  const result = withUpgradePolicy(() => true, () => executeCommand(model, cmd));
  if (!result.ok) throw new Error(result.error.message);
  return { ...result.model, revision: asRevision(Number(model.revision) + 1) };
}

function prepared() {
  let model: ModelState = { modelId: "native-rejoin-test", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  model = apply(model, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
  const points = [{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 4000 }, { x: 0, y: 4000 }];
  for (const [i, start] of points.entries()) model = apply(model, { type: "create_element", kind: "wall", elementId: `wall-${i}`,
    levelId: "L1", placement: { kind: "line", start, end: points[(i + 1) % points.length]! }, size: { heightMm: 3000, thicknessMm: 200 } });
  model = apply(model, { type: "place_space_in_walls", levelId: "L1", spaceId: room, seed: { x: 2500, y: 2000 }, name: "Office", number: "S101" });
  model = apply(model, { type: "create_space", spaces: [{ spaceId: "namesake", levelId: "L1", number: "S102", name: "Office" }] });
  return apply(model, { type: "create_load", loads: [
    { id: "lights", anchor: { kind: "space", id: room }, basis: "density", rates: [{ per: "area", key: "va", value: 10 }] },
    { id: "copier", anchor: { kind: "space", id: room }, basis: "lump", values: { va: 200 } },
  ] });
}

function split(model = prepared()): ModelState {
  return apply(model, { type: "split_space", spaceId: room, childIds: [west, east], separatorId: sep, typedLoadsTo: west,
    line: { start: { x: 3000, y: -200 }, end: { x: 3000, y: 4200 } } });
}

async function preview(model: ModelState, spec: SpaceRejoinSpec = { spaceId: room }, options?: { partial?: boolean; edited?: boolean; noNesting?: boolean }) {
  const script = defineScript({ kind: "layout", reads: { levels: true, kinds: options?.partial ? ["wall", "space"] : [...kinds] }, parameters: {},
    run(ctx) {
      if (options?.edited) building.editSpace(ctx, room, { name: "Working name" });
      ctx.report("Rejoin", building.previewSpaceRejoin(ctx, spec));
    },
  });
  const slice = sliceModel(model, script.manifest.reads, [], options?.noNesting ? features.filter((feature) => feature !== "spaces:nested") : features);
  const result = await runScript(script, { slice, values: {}, scriptHash: "space-rejoin-fixture" });
  if (result.kind !== "edits" || !result.report?.length) throw new Error("Expected a rejoin review report.");
  return { result, review: result.report[0]!.value as unknown as SpaceRejoinReview };
}

it("retains the exact parent across a native split and rejoin and compares the real dependency changes", async () => {
  const before = prepared();
  let saved = split(before);
  expect(saved.elements[room]).toEqual(before.elements[room]);
  expect(saved.elements.copier).toHaveProperty("anchor.id", west);
  expect(saved.elements[`lights@${east}`]).toHaveProperty("anchor.id", east);
  saved = apply(saved, { type: "create_zone", zoneId: "east-zone", purpose: "thermal", name: "East zone", spaceIds: [east, "namesake"] });
  const serialized = JSON.stringify(saved);
  const spec = { spaceId: room, expected: { modelId: saved.modelId, revision: saved.revision } };
  const got = await preview(saved, spec);
  expect(got.result.steps).toBe(0);
  expect(got.review).toMatchObject({ status: "would_rejoin", snapshot: spec.expected,
    parent: { id: room, name: "Office", number: "S101", levelId: "L1" }, separationLineId: sep,
    removedChildren: { total: 2, shown: [east, west] }, createdLoadIds: { total: 1, shown: ["lights"] },
    changedIds: { total: 3, shown: ["copier", "east-zone", "lights"] },
    removedIds: { total: 5, shown: [`lights@${east}`, `lights@${west}`, sep, east, west] },
    references: { left: 0, total: 4, shown: [
      { id: "copier", kind: "space_load", targetId: west, effect: "would_move_anchor", newTargetId: room },
      { id: `lights@${east}`, kind: "space_load", targetId: east, effect: "would_remove_record" },
      { id: `lights@${west}`, kind: "space_load", targetId: west, effect: "would_remove_record" },
      { id: "east-zone", kind: "zone_membership", targetId: east, effect: "would_remove_membership" },
    ] },
  });
  expect(JSON.stringify(saved)).toBe(serialized);
  const next = apply(saved, { type: "merge_space_children", spaceId: room });
  expect(next.elements[room]).toEqual(before.elements[room]);
  expect(next.elements.namesake).toEqual(saved.elements.namesake);
  expect(next.elements.copier).toHaveProperty("anchor.id", room);
  expect(next.elements.lights).toMatchObject({ anchor: { id: room }, rates: [{ key: "va", per: "area", value: 10 }] });
  expect(next.elements["east-zone"]).toHaveProperty("spaceIds", ["namesake"]);
  for (const removed of [east, west, sep]) expect(next.elements[removed]).toBeUndefined();
});

it("surfaces a stored ceiling reference the native rejoin would leave, rather than suggesting it is rehosted", async () => {
  const saved = apply(split(), { type: "create_ceiling", ceilings: [{ ceilingId: "west-ceiling", levelId: "L1", spaceId: west, heightMm: 2600,
    outline: [{ x: 500, y: 500 }, { x: 2500, y: 500 }, { x: 2500, y: 3500 }, { x: 500, y: 3500 }] }] });
  const { review } = await preview(saved);
  expect(review).toMatchObject({ status: "would_rejoin", references: { left: 1, total: 4, shown: [
    { id: "west-ceiling", kind: "ceiling_host", targetId: west, effect: "would_leave_reference" },
    { id: "copier", effect: "would_move_anchor" }, { id: `lights@${east}` }, { id: `lights@${west}` },
  ] } });
  expect(apply(saved, { type: "merge_space_children", spaceId: room }).elements["west-ceiling"]).toHaveProperty("spaceId", west);
});

it("does not infer a split from nesting, a namesake, an open boundary or a similar ID", async () => {
  const unsplit = prepared();
  const addSuiteMember = (model: ModelState): ModelState => {
    const member = model.elements.namesake;
    if (member?.kind !== "space") throw new Error("Expected a suite member.");
    return { ...model, elements: { ...model.elements, namesake: { ...member, parentId: asElementId(room) } } };
  };
  const suite = addSuiteMember(unsplit);
  expect((await preview(suite)).review).toMatchObject({ status: "not_checked", message: expect.stringMatching(/unambiguous/) });
  const saved = split();
  for (const spaceId of ["Office", "S101", ` ${room}`, "constructor"]) expect((await preview(saved, { spaceId })).review.status).toBe("not_checked");
  const mixed = addSuiteMember(saved);
  expect((await preview(mixed)).review.status).toBe("not_checked");
  const child = saved.elements[west];
  if (child?.kind !== "space" || child.bounds.kind !== "bounded") throw new Error("Expected a bounded child.");
  const open = { ...saved, elements: { ...saved.elements, [west]: { ...child, bounds: { ...child.bounds, open: { near: { x: 2000, y: 0 } } } } } } as ModelState;
  expect((await preview(open)).review.status).toBe("not_checked");
});

it("fails closed on an incomplete or stale read, staged edits, and unsupported or nested native operations", async () => {
  const saved = split();
  expect((await preview(saved, { spaceId: room }, { partial: true })).review).toMatchObject({ status: "not_checked", message: expect.stringMatching(/complete/) });
  for (const expected of [{ modelId: saved.modelId, revision: 1 }, { modelId: "other", revision: saved.revision }]) {
    expect((await preview(saved, { spaceId: room, expected })).review).toMatchObject({ status: "not_checked", message: expect.stringMatching(/changed/) });
  }
  expect((await preview(saved, { spaceId: room }, { edited: true })).review).toMatchObject({ status: "not_checked", message: expect.stringMatching(/other edits/) });
  expect((await preview(saved, { spaceId: room }, { noNesting: true })).review).toMatchObject({ status: "refused", message: expect.stringMatching(/yet/) });
  const nested = apply(saved, { type: "split_space", spaceId: west, typedLoadsTo: `${west}-A`,
    line: { start: { x: -200, y: 2000 }, end: { x: 3200, y: 2000 } } });
  expect((await preview(nested)).review).toMatchObject({ status: "refused", message: expect.stringMatching(/Merge it first/) });
});


it("reports the full count and keeps important references first when the sample is bounded", async () => {
  let saved = apply(split(), { type: "create_load", loads: Array.from({ length: 38 }, (_, i) => ({
    id: `additional-load-${i}`, anchor: { kind: "space" as const, id: west }, values: { va: 200 },
  })) });
  saved = apply(saved, { type: "create_ceiling", ceilings: [{ ceilingId: "review-ceiling", levelId: "L1", spaceId: west, heightMm: 2600,
    outline: [{ x: 500, y: 500 }, { x: 2500, y: 500 }, { x: 2500, y: 3500 }, { x: 500, y: 3500 }] }] });
  const got = await preview(saved);
  expect(got.review.status).toBe("would_rejoin");
  if (got.review.status !== "would_rejoin") throw new Error("Expected a rejoin review.");
  expect(got.review.references).toMatchObject({ total: 42, left: 1 });
  expect(got.review.references.shown.length).toBeLessThan(42);
  expect(got.review.references.shown[0]).toMatchObject({ id: "review-ceiling", effect: "would_leave_reference" });
});

it("refuses both saved-room previews after staging a settings change with no touched elements", async () => {
  const saved = split();
  const model = { ...saved, settings: { ...saved.settings, strictProvenance: true } };
  const script = defineScript({ kind: "layout", reads: { all: true }, parameters: {},
    run(ctx) {
      ctx.edit({ type: "set_strict_provenance", enabled: false });
      ctx.report("Delete", building.previewSpaceDelete(ctx, "namesake"));
      ctx.report("Rejoin", building.previewSpaceRejoin(ctx, { spaceId: room }));
    },
  });
  const slice = sliceModel(model, script.manifest.reads, [], features);
  const result = await runScript(script, { slice, values: {}, scriptHash: "settings-only-edit" });
  expect(result).toMatchObject({ kind: "edits", report: [
    { value: { status: "not_checked" } },
    { value: { status: "not_checked" } },
  ] });
  expect(model.settings.strictProvenance).toBe(true);
});
