/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import {
  applyChangeset, asRevision, builtinPartType, canonicalJson, commandSchema, DEFAULT_SETTINGS, elementClass, executeCommand, planCommit, planWallFacePartCopy, withUpgradePolicy,
  type Changeset, type ModelState,
} from "@permitzip/bim-kernel";
import { planWallFaceDeviceCopy } from "@permitzip/bim-pack-electrical";
import { KIT_EXAMPLE_SOURCES } from "@permitzip/bim-script";
import { withShowcaseFixture } from "../../bim-first-party/testing/showcase";
import { runScriptThroughCoreTools } from "../src/examples";
import { withSuiteRunner } from "../testing/local-runner";

const repoRoot = resolve(__dirname, "../../..");
const runner = withSuiteRunner(repoRoot);

const setup = () => {
  installFirstPartyAddOns();
  const original: ModelState = { modelId: "wall-face-remap-proof", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const log: Changeset[] = [];
  let head = original;
  const save = (raw: unknown) => {
    const command = commandSchema.parse(raw);
    const result = withUpgradePolicy(() => true, () => planCommit(head, [], {
      baseRevision: head.revision, idempotencyKey: `saved-wall-remap-${log.length + 1}`, command,
      actor: { id: "reviewer", name: "Reviewer", kind: "human" },
    }, () => "2026-12-01T10:00:00Z", log));
    if (!result.ok) throw new Error(`${command.type}: ${result.error.message}`);
    head = result.model;
    log.push(result.changeset);
  };
  save({ type: "create_level", levelId: "L1", name: "Lower", elevationMm: 0 });
  save({ type: "create_level", levelId: "L2", name: "Upper", elevationMm: 3600 });
  save({ type: "create_element", kind: "wall", elementId: "lower-wall", levelId: "L1", baseOffsetMm: 200,
    placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 4000, y: 0 } }, size: { thicknessMm: 180, heightMm: 2800 } });
  save({ type: "create_element", kind: "wall", elementId: "upper-wall", levelId: "L2", baseOffsetMm: 100,
    placement: { kind: "line", start: { x: 6000, y: 0 }, end: { x: 6000, y: 4000 } }, size: { thicknessMm: 200, heightMm: 2600 } });
  const definition = builtinPartType("builtin:duplex-receptacle@1");
  if (!definition) throw new Error("Missing built-in receptacle example");
  save({ type: "place_part", partId: "review-receptacle", typeId: definition.id, partType: definition.definition, levelId: "L1",
    mark: "R-001", position: { x: 0, y: 0 }, offsetMm: 600,
    host: { kind: "wall_face", elementId: "lower-wall", stationMm: 1100, side: 1, faceOffsetMm: 10 } });
  save({ type: "place_part", partId: "unselected-part", typeId: definition.id, levelId: "L1", position: { x: 0, y: 0 }, offsetMm: 600,
    host: { kind: "wall_face", elementId: "lower-wall", stationMm: 1790, side: 1 } });
  const read = () => log.reduce((model, changeset) => applyChangeset(model, changeset), original);
  expect(read()).toEqual(head);
  return { read, save };
};

const selection = { sourcePartId: "review-receptacle", sourceWallId: "lower-wall", targetWallId: "upper-wall",
  copyId: "upper-receptacle", targetStationMm: 900, targetSide: -1 as const };

const planned = (model: ModelState) => {
  const result = withUpgradePolicy(() => true, () => planWallFacePartCopy(model, selection));
  if (!result.ok) throw new Error(result.error.message);
  return result;
};

it("remaps the selected part only, preserving its shared type and actual mounting reference rather than its old world position", () => {
  const model = setup().read();
  const reviewed = planned(model);
  expect(Object.isFrozen(reviewed.basis.remap)).toBe(true);
  expect(reviewed.basis).toMatchObject({
    remap: { sourcePartId: "review-receptacle", copyId: "upper-receptacle", sourceWallId: "lower-wall", targetWallId: "upper-wall",
      sourceLevelId: "L1", targetLevelId: "L2", sharedTypeId: "builtin:duplex-receptacle@1" },
    stationMm: 900, side: -1, heightAboveWallBaseMm: 400, offsetMm: 500, position: { x: 6110, y: 900 }, rotationDeg: 270,
    startsUnmarked: true,
  });
  const command = commandSchema.parse({ type: "copy_wall_face_part_to_storey", selection,
    expected: { modelId: model.modelId, revision: model.revision }, reviewDigest: reviewed.reviewDigest });
  const result = withUpgradePolicy(() => true, () => executeCommand(model, command));
  if (!result.ok) throw new Error(result.error.message);
  expect(result.changedIds).toEqual(["upper-receptacle"]);
  expect(result.removedIds).toEqual([]);
  expect(result.model.connections).toEqual(model.connections);
  expect(result.model.settings).toEqual(model.settings);
  for (const [id, original] of Object.entries(model.elements)) expect(result.model.elements[id]).toEqual(original);
  expect(result.model.elements["upper-receptacle"]).toMatchObject({ kind: "part", mark: "", typeId: "builtin:duplex-receptacle@1",
    levelId: "L2", host: { kind: "wall_face", elementId: "upper-wall", stationMm: 900, side: -1, faceOffsetMm: 10 } });
  expect(withUpgradePolicy(() => true, () => executeCommand({ ...model, revision: asRevision(model.revision + 1) }, command)))
    .toMatchObject({ ok: false, error: { code: "stale_base" } });
  expect(withUpgradePolicy(() => true, () => executeCommand(model, { ...command, selection: { ...selection, copyId: "other" } })))
    .toMatchObject({ ok: false, error: { code: "conflict" } });
});

it("refuses a missing required host or type, opened or occupied station, wrong level/wall, and a dependency instead of stripping it", () => {
  const fixture = setup();
  const model = fixture.read();
  const check = (changed: ModelState, input = selection) => withUpgradePolicy(() => true, () => planWallFacePartCopy(changed, input));
  const { ["builtin:duplex-receptacle@1"]: _missing, ...withoutType } = model.elements;
  expect(check({ ...model, elements: withoutType })).toMatchObject({ ok: false, error: { message: expect.stringMatching(/exact type/) } });
  expect(check(model, { ...selection, targetWallId: "missing" })).toMatchObject({ ok: false, error: { code: "element_not_found" } });
  expect(check(model, { ...selection, targetWallId: "lower-wall" })).toMatchObject({ ok: false });
  expect(check(model, { ...selection, targetStationMm: 4100 })).toMatchObject({ ok: false });
  fixture.save({ type: "create_hosted", kind: "opening", openingType: "door", elementId: "upper-door", hostId: "upper-wall",
    s: 900, side: 1, size: { widthMm: 800, heightMm: 2000 } });
  expect(check(fixture.read())).toMatchObject({ ok: false, error: { message: expect.stringMatching(/occupies this destination/) } });
  fixture.save({ type: "place_part", partId: "upper-stopper", typeId: "builtin:duplex-receptacle@1", levelId: "L2",
    position: { x: 0, y: 0 }, offsetMm: 500, host: { kind: "wall_face", elementId: "upper-wall", stationMm: 1800, side: -1 } });
  expect(check(fixture.read(), { ...selection, targetStationMm: 1800 })).toMatchObject({ ok: false, error: { message: expect.stringMatching(/occupies this destination/) } });
  expect(check(fixture.read(), { ...selection, targetStationMm: 1810 })).toMatchObject({ ok: false });
  expect(check(fixture.read(), { ...selection, targetStationMm: 1310 })).toMatchObject({ ok: false });
  fixture.save({ type: "record_determination", determinationId: "source-review-note",
    subject: { kind: "element", id: "review-receptacle" }, key: "place.review",
    value: "kept", reasoning: "Synthetic review", decidedBy: "Reviewer", confidence: "medium", privateNote: "private test token" });
  const nonoverlap = check(fixture.read(), { ...selection, targetStationMm: 2000 });
  expect(nonoverlap).toMatchObject({ ok: false, error: { message: expect.stringMatching(/dependency/) } });
  expect(JSON.stringify(nonoverlap)).not.toContain("private test token");
});

it("rejects a clamped station even if the offset body fits, and refuses a part supporting a run", () => {
  const fixture = setup();
  const definition = builtinPartType("builtin:duplex-receptacle@1")!.definition;
  fixture.save({
    type: "place_part", partId: "support", typeId: "offset-support", levelId: "L1",
    partType: { ...definition, connectors: [], geometry: [{ kind: "box", center: [200, 10, 0], size: [100, 20, 100] }] },
    position: { x: 0, y: 0 }, offsetMm: 600,
    host: { kind: "wall_face", elementId: "lower-wall", stationMm: 2500, side: 1 },
  });
  const review = (targetStationMm: number) => withUpgradePolicy(() => true, () =>
    planWallFacePartCopy(fixture.read(), { ...selection, sourcePartId: "support", targetStationMm }));
  expect(review(3900)).toMatchObject({ ok: true });
  // On the right face, the box spans 3850..3950 but the insertion would clamp to 4000.
  expect(review(4100)).toMatchObject({ ok: false, error: { code: "unsupported_geometry" } });
  fixture.save({ type: "route_run", idPrefix: "run", levelId: "L1", domain: "duct", size: { shape: "rect", width: 300, height: 200 },
    elevationMm: 600, system: { id: "sa", kind: "supply_air", name: "Supply" }, points: [{ x: 0, y: 260 }, { x: 4000, y: 260 }] });
  fixture.save({ type: "set_run_support", partId: "support", segmentId: "run-s1" });
  expect(review(3900)).toMatchObject({ ok: false, error: { code: "invalid_value" } });
});

it("does not silently discard a connector disposition", () => {
  const fixture = setup();
  const connector = builtinPartType("builtin:duplex-receptacle@1")!.definition.connectors[0]!.id;
  fixture.save({ type: "set_parameters", scope: "instance", id: selection.sourcePartId, connectorDispositions: { [connector]: { status: "future" } } });
  expect(withUpgradePolicy(() => true, () => planWallFacePartCopy(fixture.read(), selection))).toMatchObject({ ok: false });
});

const digestFor = (algorithm: "sha256" | "sha384" | "sha512", data: unknown) =>
  `${algorithm}:${createHash(algorithm).update(canonicalJson(data)).digest("hex")}`;

it("checks independent receipts for the original part payload and uses the archival default for new reviews", () => {
  const model = setup().read();
  const { basis, place, reviewDigest } = planned(model);
  const source = model.elements[selection.sourcePartId];
  if (source?.kind !== "part") throw new Error("Missing source part");
  const payload = { basis, place, expectedClass: elementClass(model.elements, source) };
  expect(reviewDigest).toBe(digestFor("sha512", payload));
  for (const alg of ["sha256", "sha384", "sha512"] as const) {
    const command = commandSchema.parse({ type: "copy_wall_face_part_to_storey", selection,
      expected: { modelId: model.modelId, revision: model.revision }, reviewDigest: digestFor(alg, payload) });
    expect(withUpgradePolicy(() => true, () => executeCommand(model, command)).ok).toBe(true);
  }
});

it("accepts shared digest formats on both command envelopes but refuses unmatched reviews", () => {
  const model = setup().read();
  const expected = { modelId: model.modelId, revision: model.revision };
  const part = { type: "copy_wall_face_part_to_storey", selection, expected };
  const device = { type: "copy_wall_face_device_with_branch", selection: onShowcase, expected };
  for (const reviewDigest of ["sha384:" + "0".repeat(96), "sha512:" + "0".repeat(128)]) {
    const command = commandSchema.parse({ ...part, reviewDigest });
    expect(commandSchema.safeParse({ ...device, reviewDigest }).success).toBe(true);
    expect(withUpgradePolicy(() => true, () => executeCommand(model, command))).toMatchObject({ ok: false, error: { code: "conflict" } });
  }
  for (const command of [part, device]) {
    expect(commandSchema.safeParse({ ...command, reviewDigest: "sha384:00" }).success).toBe(false);
  }
});

it("the core recipe reports a full saved remap, withholds partial or stale requests, and applies only after approval", async () => {
  const model = setup().read();
  const source = KIT_EXAMPLE_SOURCES["storey-wall-face-part-copy"]!;
  const run = (script: string, values: Record<string, string>, apply: boolean) =>
    runScriptThroughCoreTools(model, script, { repoRoot, runner, values, apply, acceptReports: true });
  const previewOnly = await run(source, {}, true);
  expect(previewOnly.preview).toMatchObject({ status: "reported", report: [{ value: { state: "reviewed" } }] });
  expect(previewOnly.model).toEqual(model);
  const review = (previewOnly.preview?.report as { value: { reviewDigest: string } }[])[0]!.value;
  expect(review.reviewDigest).toMatch(/^sha512:/);
  const legacy = withUpgradePolicy(() => true, () => planWallFacePartCopy(model, selection, { algorithm: "sha256" }));
  if (!legacy.ok) throw new Error(legacy.error.message);
  const legacyPreview = await run(source, { digest: legacy.reviewDigest }, false);
  expect(legacyPreview.preview).toMatchObject({ status: "previewed", report: [{ value: { state: "staged", reviewDigest: legacy.reviewDigest } }] });
  const changed = await run(source, { digest: review.reviewDigest, copyId: "not-reviewed" }, true);
  expect(changed.preview).toMatchObject({ status: "reported", report: [{ value: { state: "refused" } }] });
  const partial = await run(source.replace("all: true", "levels: true"), {}, true);
  expect(partial.preview).toMatchObject({ status: "reported", report: [{ value: { state: "not_checked" } }] });
  const staged = await run(source, { digest: review.reviewDigest }, false);
  if (!staged.ok) throw new Error(JSON.stringify(staged.preview));
  expect(staged.preview).toMatchObject({ status: "previewed", report: [{ value: { state: "staged" } }] });
  expect(staged.model).toEqual(model);
  const saved = await run(source, { digest: review.reviewDigest }, true);
  if (!saved.ok) throw new Error(JSON.stringify({ preview: saved.preview, applied: saved.applied }));
  expect(saved.applied).toMatchObject({ status: "saved" });
  expect(saved.model.elements["upper-receptacle"]).toMatchObject({ host: { kind: "wall_face", elementId: "upper-wall" } });
  for (const [id, original] of Object.entries(model.elements)) expect(saved.model.elements[id]).toEqual(original);
  expect(saved.model.connections).toEqual(model.connections);
}, 120_000);

const freshShowcase = withShowcaseFixture();
const circuit = { sourceLinkId: "ckt-lp-remap", copyLinkId: "ckt-lp-remap-l2", panelId: "lp-1", position: 19 };
const onShowcase = { sourcePartId: "rec-remap", sourceWallId: "w-l1-studio-div", targetWallId: "w-l2-core",
  copyId: "rec-remap-l2", targetStationMm: 5500, targetSide: -1 as const, circuit };

it("copies one selected native branch with exact host, shared type, member, panel, connector and position", async () => {
  const model = freshShowcase("storey-remap");
  expect(model.elements["note-e101-remap"]).toMatchObject({ ownerId: "sheet-e101" });
  const review = (input = onShowcase) => withUpgradePolicy(() => true, () => planWallFaceDeviceCopy(model, input));
  const result = review();
  if (!result.ok) throw new Error(result.error.message);
  // Review the actual E-101 recipe too, so an occupied target cannot be fixed in the test alone.
  const preview = await runScriptThroughCoreTools(model, KIT_EXAMPLE_SOURCES["storey-wall-face-part-copy"]!, {
    repoRoot, runner, values: { showcase: true }, apply: false, acceptReports: true,
  });
  expect(preview.preview).toMatchObject({ status: "reported", report: [{ value: { state: "reviewed", reviewDigest: result.reviewDigest } }] });
  expect(Object.isFrozen(result.basis.circuit)).toBe(true);
  expect(result.basis).toMatchObject({
    remap: { sourceLevelId: "L1", targetLevelId: "L2", sharedTypeId: "builtin:duplex-receptacle@1" },
    circuit: { ...circuit, sourcePosition: 17, panelTypeId: "builtin:panelboard-225@1" },
    omittedHostIds: expect.arrayContaining(["d-104", "rec-106"]),
  });
  for (const change of [{ position: 17 }, { panelId: "hp-1" }, { sourceLinkId: "ckt-lp-rec" }, { copyLinkId: "lp-1" }]) {
    expect(review({ ...onShowcase, circuit: { ...circuit, ...change } })).toMatchObject({ ok: false });
  }
  // The cased passage CO201 and the pocket door D201 must both block a receptacle.
  for (const targetStationMm of [900, 3048]) {
    expect(review({ ...onShowcase, targetStationMm })).toMatchObject({ ok: false, error: { message: expect.stringMatching(/occupies this destination/) } });
  }
  expect(review({ ...onShowcase, sourcePartId: "rec-106", circuit: { ...circuit, sourceLinkId: "ckt-lp-rec" } })).toMatchObject({ ok: false });
  const noted = withUpgradePolicy(() => true, () => executeCommand(model, commandSchema.parse({ type: "record_determination", determinationId: "branch-review-note",
    subject: { kind: "element", id: circuit.sourceLinkId }, key: "place.review", value: "kept", reasoning: "Synthetic review", decidedBy: "Reviewer", confidence: "medium" })));
  if (!noted.ok) throw new Error(noted.error.message);
  expect(withUpgradePolicy(() => true, () => planWallFaceDeviceCopy(noted.model, onShowcase))).toMatchObject({ ok: false, error: { message: expect.stringMatching(/nothing else may depend on it/) } });
  const { circuit: _circuit, ...partOnly } = onShowcase;
  expect(withUpgradePolicy(() => true, () => planWallFacePartCopy(model, partOnly))).toMatchObject({ ok: false, error: { message: expect.stringMatching(/dependency/) } });
  const command = commandSchema.parse({ type: "copy_wall_face_device_with_branch", selection: onShowcase,
    expected: { modelId: model.modelId, revision: model.revision }, reviewDigest: result.reviewDigest });
  if (command.type !== "copy_wall_face_device_with_branch") throw new Error("Expected the electrical add-on's copy command");
  expect(withUpgradePolicy(() => true, () => executeCommand({ ...model, revision: asRevision(model.revision + 1) }, command)))
    .toMatchObject({ ok: false, error: { code: "stale_base" } });
  expect(withUpgradePolicy(() => true, () => executeCommand(model, { ...command, selection: { ...onShowcase, circuit: { ...circuit, position: 21 } } })))
    .toMatchObject({ ok: false, error: { code: "conflict" } });
  const source = model.elements[onShowcase.sourcePartId];
  if (source?.kind !== "part") throw new Error("Missing source device");
  const expectedClass = elementClass(model.elements, source);
  for (const alg of ["sha256", "sha384", "sha512"] as const) {
    const part = digestFor(alg, { basis: result.part.basis, place: result.part.place, expectedClass });
    const reviewDigest = digestFor(alg, { part, circuit: result.basis.circuit, branch: result.branch });
    if (alg === "sha512") expect(result.reviewDigest).toBe(reviewDigest);
    expect(withUpgradePolicy(() => true, () => executeCommand(model, { ...command, reviewDigest })).ok).toBe(true);
  }
  const apply = withUpgradePolicy(() => true, () => executeCommand(model, command));
  if (!apply.ok) throw new Error(apply.error.message);
  expect([...apply.changedIds].sort()).toEqual([circuit.copyLinkId, circuit.panelId, onShowcase.copyId]);
  expect(apply.model.elements[circuit.copyLinkId]).toMatchObject({ kind: "service_link", role: "branch", source: { elementId: "lp-1", positions: [19] },
    members: [{ elementId: onShowcase.copyId, connector: result.basis.circuit!.connector }] });
  expect(apply.model.elements[onShowcase.copyId]).toMatchObject({ typeId: result.basis.remap.sharedTypeId, host: { elementId: "w-l2-core", stationMm: onShowcase.targetStationMm, side: onShowcase.targetSide },
    served: { [result.basis.circuit!.connector]: circuit.copyLinkId } });
  for (const [id, original] of Object.entries(model.elements)) if (id !== circuit.panelId) expect(apply.model.elements[id]).toEqual(original);
});

it("requires the host's write authorization before the remap can be built or saved", async () => {
  const { editAs } = await import("../src/caller");
  const build = jest.fn();
  const resolveCaller = jest.fn(async () => { throw new Error("Write access denied"); });
  const denied = await editAs(resolveCaller, "bim_apply_output", {}, { project_id: "local", model_id: "storey-remap" }, onShowcase, build);
  expect(resolveCaller).toHaveBeenCalledWith({}, "local", true);
  expect(denied.isError).toBe(true);
  expect(build).not.toHaveBeenCalled();
});
