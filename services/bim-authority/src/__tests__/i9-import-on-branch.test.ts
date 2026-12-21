/**
 * @jest-environment node
 *
 * i9-import-on-branch and i9-import-is-server-only: opening a linked model
 * as a proposal makes a new branch from Main's head and lands the converted
 * records on it in chunks (server-only `import_elements` revisions, the
 * person's name on each); Main never changes; Cancel closes the half-made
 * branch; a client can't send `import_elements`; and the person who opened
 * the proposal may edit it with only read access to Main, nobody else.
 *
 * Fails on round 8b's code: there was no import command, no server path to
 * land one and no proposal owner.
 */
import { DEFAULT_SETTINGS, IMPORT_OBJECT_EVIDENCE_PER_OUTCOME, IMPORT_SERVER_ONLY_REFUSAL, asRevision, executeCommand, gatedRecordFeatures, hostVoidsOf, type Actor, type ModelState } from "@permitzip/bim-kernel";
import { InMemoryBranchHost, PROTOCOL_FEATURES } from "@permitzip/bim-sync";
import { exportIfc, readIfcSource, readStep } from "@permitzip/bim-ifc";
import { runScript, sliceModel } from "@permitzip/bim-script";
import { createHash } from "node:crypto";
import { Log, twoLevels } from "../../../../packages/bim-kernel/__tests__/a13a-fixtures";
import { ofType, ref, refs } from "../../../../packages/bim-ifc/__tests__/a13a-ifc-support";
import { architectureAndStructure, hostModel, IfcText } from "../../../../packages/bim-ifc/__tests__/i9-fixtures";
import commercialKitchen from "../../../../packages/bim-script/examples/commercial-kitchen-dwv-grease";
import { ImportService, InMemoryImportRuns, landImportOnBranch, proposalOwnerCanWrite, type ImportLandDeps, type RunningConvert } from "../import";

const rao: Actor = { id: "user-rao", name: "J. Rao", kind: "human" };

function main(): ModelState {
  return { ...hostModel(), modelId: "site-1" };
}

function source(collectObjectEvidence = true) {
  return readIfcSource(architectureAndStructure().text, { sourceId: "ver-arch-1", label: "Main St shell", disciplines: ["architecture", "structure"], collectObjectEvidence });
}

function depsFor(host: InMemoryBranchHost): ImportLandDeps {
  return {
    createBranch: (input) => host.registry.create({ baseModelId: "site-1", ...input }),
    closeBranch: async (id) => void (await host.registry.close(id)),
    openBranch: async (id) => {
      const served = await host.open(id);
      if (!served) throw new Error(`branch ${id} not served`);
      return served.sequencer;
    },
  };
}

async function settle(): Promise<void> {
  for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r));
}

describe("i9-import-on-branch", () => {
  it("lands every converted record on a new branch in chunks, as the person; Main is unchanged", async () => {
    const host = await InMemoryBranchHost.start(main());
    const before = await host.main.store.head();
    const result = await landImportOnBranch(depsFor(host), { main: before, source: source(), referenceId: "ref-arch", sourceKey: "v1", branchName: "Proposal: Main St shell", actor: rao, chunkSize: 3 });
    if (result.status !== "done") throw new Error(`expected done, got ${result.status}`);
    // Round 14 A14 + plain rectangular beam widthMm/depthMm: the 300 × 500 beam converts natively
    // alongside the roof and stair, so 10 records land in 4 chunks of 3 (3+3+3+1).
    expect(result.revisions).toBe(4);
    expect(result.landed).toBe(10);
    const branch = await host.open(result.branch.modelId);
    const head = await branch?.store.head();
    const imported = Object.values(head?.elements ?? {}).filter((e) => e.id.startsWith("imp."));
    expect(imported.map((e) => e.kind).sort()).toEqual(["architecture.roof", "architecture.stair", "beam", "column", "level", "opening", "room", "slab", "wall", "wall"]);
    const receipt = result.report.objectEvidence;
    expect(receipt?.total).toBe(10);
    expect(receipt?.landing).toEqual({ modelId: result.branch.modelId, revision: head?.revision });
    expect(receipt?.rows).toHaveLength(10);
    const byName = new Map(receipt?.rows.map((row) => [row.name, row]));
    const wall = byName.get("Wall A");
    const archSource = source();
    const sourceWall = archSource.products.find((product) => product.name === "Wall A");
    expect(wall).toMatchObject({ outcome: "converted", sourceId: sourceWall?.sourceId, entity: "IfcWall", classLabel: "Walls" });
    expect(wall?.outcome === "converted" && head?.elements[wall.elementId]).toMatchObject({ kind: "wall", provenance: { ifcGlobalId: sourceWall?.sourceId } });
    expect(byName.get("B1")).toMatchObject({ outcome: "converted", entity: "IfcBeam" });
    expect(byName.get("Storefront")).toMatchObject({ outcome: "unreadable", entity: "IfcCurtainWall", sourceId: expect.stringMatching(/^[0-9A-Za-z_$]{22}$/), reason: expect.stringMatching(/no shape of its own/) });
    const changes = await branch?.store.changesSince(result.branch.baseRevision);
    expect(changes?.map((c) => [c.command.type, c.actor.name])).toEqual([["import_elements", "J. Rao"], ["import_elements", "J. Rao"], ["import_elements", "J. Rao"], ["import_elements", "J. Rao"]]);
    // Main: same revision, none of the imported records.
    const after = await host.main.store.head();
    expect(after.revision).toBe(before.revision);
    expect(Object.keys(after.elements).some((id) => id.startsWith("imp."))).toBe(false);
    expect(result.branch).toMatchObject({ baseModelId: "site-1", name: "Proposal: Main St shell", createdBy: rao.id, state: "open" });
  });

  it("marks a duplicate converted source id even when the colliding unreadable object is beyond the receipt sample", async () => {
    const text = IfcText.start("mm");
    text.storey("Level 1", 0);
    text.wall("Level 1", "Converted wall", [0, 0], 6000, 200, 3000);
    const read = () => readIfcSource(text.text(), { sourceId: "duplicate-source", label: "Duplicate test", disciplines: ["architecture"], collectObjectEvidence: true });
    const productId = read().products.find((p) => p.name === "Converted wall")!.sourceId;
    for (let i = 0; i < IMPORT_OBJECT_EVIDENCE_PER_OUTCOME; i++) {
      text.add("IFCWALL", `${text.guid()},$,'Unread before duplicate',$,$,$,$,$,.STANDARD.`);
    }
    text.add("IFCWALL", `'${productId}',$,'Unread duplicate',$,$,$,$,$,.STANDARD.`);
    const parsed = read();
    expect(parsed.unreadableObjects?.some((row) => row.sourceId === productId)).toBe(false);
    expect(parsed.duplicateSourceIds).toEqual([productId]);
    const host = await InMemoryBranchHost.start(main());
    const result = await landImportOnBranch(depsFor(host), { main: await host.main.store.head(), source: parsed,
      referenceId: "ref-duplicate", sourceKey: "dup", branchName: "Duplicate source", actor: rao });
    if (result.status !== "done") throw new Error(`expected done, got ${result.status}`);
    expect(result.report.objectEvidence?.rows.find((row) => row.sourceId === productId))
      .toMatchObject({ outcome: "converted", ambiguousSource: true });
  });

  it("Cancel between chunks closes the half-made branch and leaves Main alone", async () => {
    const host = await InMemoryBranchHost.start(main());
    const before = await host.main.store.head();
    let progressed = 0;
    const result = await landImportOnBranch(depsFor(host), {
      main: before,
      source: source(),
      referenceId: "ref-arch",
      sourceKey: "v1",
      branchName: "Stopped",
      actor: rao,
      chunkSize: 2,
      onProgress: () => void (progressed += 1),
      isCancelled: () => progressed >= 2,
    });
    expect(result.status).toBe("cancelled");
    expect(result.report.objectEvidence).toBeUndefined();
    const branches = await host.registry.list("site-1");
    expect(branches.map((b) => b.state)).toEqual(["closed"]);
    expect((await host.main.store.head()).revision).toBe(before.revision);
  });

  it("reports what could not convert even when no proposal could be made", async () => {
    const host = await InMemoryBranchHost.start(main());
    const before = await host.main.store.head();
    const archSource = source();
    const curvedBeam = archSource.products
      .filter((product) => product.name === "B1")
      .map((product) => ({ ...product, geometry: { ...product.geometry, extrusions: [], unread: "a curved surface" } }));
    const answer = await landImportOnBranch(depsFor(host), {
      main: before,
      source: { ...archSource, products: curvedBeam },
      referenceId: "ref-arch",
      sourceKey: "v1",
      branchName: "Proposal with no conversion",
      actor: rao,
    });
    expect(answer.status).toBe("nothing");
    expect(await host.registry.list("site-1")).toHaveLength(0);
    expect(answer.report.objectEvidence?.rows.map((row) => row.outcome).sort()).toEqual(["linked", "unreadable"]);
  });

  it("compares only measured wall fields after landing and keeps unread values separate from a changed value", async () => {
    const text = IfcText.start("mm");
    text.storey("Level 1", 0);
    const west = text.wall("Level 1", "West wall", [0, 0], 6000, 200, 3000);
    text.wall("Level 1", "East wall", [0, 2000], 6000, 200.04, 3000);
    text.pset("Pset_WallCommon", [west], { IsExternal: true, LoadBearing: "yes", FireRating: "1 HR" });
    const source = readIfcSource(text.text(), { sourceId: "ver-wall", label: "Sample walls", disciplines: ["architecture"], collectObjectEvidence: true });
    const host = await InMemoryBranchHost.start(main());
    const result = await landImportOnBranch(depsFor(host), { main: await host.main.store.head(), source, referenceId: "ref-wall", sourceKey: "v1", branchName: "Proposal: walls", actor: rao });
    expect(result.status).toBe("done");
    const byName = new Map(result.report.objectEvidence?.rows.map((row) => [row.name, row]));
    const westRow = byName.get("West wall");
    expect(westRow?.outcome).toBe("converted");
    expect(westRow?.outcome === "converted" && westRow.fieldChecks).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: "Wall thickness", outcome: "preserved", sourceValue: { kind: "length", unit: "mm", value: 200 }, branchValue: { kind: "length", unit: "mm", value: 200 } }),
      expect.objectContaining({ sourceField: "Pset_WallCommon.IsExternal", outcome: "preserved", sourceValue: { kind: "boolean", value: true }, branchValue: { kind: "boolean", value: true } }),
      expect.objectContaining({ sourceField: "Pset_WallCommon.LoadBearing", outcome: "unread", sourceValue: null, branchValue: null }),
    ]));
    expect(westRow?.outcome === "converted" && westRow.fieldChecks?.map((row) => row.sourceField)).not.toContain("Pset_WallCommon.FireRating");
    expect(byName.get("East wall")).toMatchObject({
      outcome: "converted",
      fieldChecks: [expect.objectContaining({ label: "Wall thickness", outcome: "changed", sourceValue: { kind: "length", unit: "mm", value: 200.04 }, branchValue: { kind: "length", unit: "mm", value: 200 } })],
    });
  });
});

it.each([
  "untouched", "turned-window", "offset", "ambiguous", "unread-placement", "no-host", "unfilled-void", "unmeasured-axis",
  "upper-storey", "raised-bottom", "rotated-body", "reversed-axis", "width-not-longer", "square-body", "unread-body",
] as const)("checks independent opening geometry and host against the landed branch (%s)", async (variant) => {
  const turned = variant === "turned-window" || variant === "upper-storey";
  const expected = turned ? { x: 0, y: 1500 } : { x: 1500, y: 0 };
  const native = twoLevels("opening-fidelity");
  native.ok({ type: "create_element", elementId: "w1", levelId: variant === "upper-storey" ? "L2" : "L1", kind: "wall", size: { thicknessMm: variant === "width-not-longer" ? 1200 : 200, heightMm: 3000 }, placement: { kind: "line", start: { x: 0, y: 0 }, end: turned ? { x: 0, y: 6000 } : { x: 6000, y: 0 } } });
  native.ok({ type: "create_hosted", elementId: "fill1", kind: "opening", openingType: turned ? "window" : "door", mark: "O-1", hostId: "w1", s: 1500, side: 1, size: { widthMm: 900, heightMm: 1200 } });
  const exported = exportIfc({ model: native.head, project: { id: "opening-fidelity", name: "Synthetic opening" }, timeStamp: "2026-11-25T00:00:00" });
  const file = readStep(exported.text);
  const [opening] = ofType(file, turned ? "IFCWINDOW" : "IFCDOOR");
  const [fill] = ofType(file, "IFCRELFILLSELEMENT");
  const [voidLink] = ofType(file, "IFCRELVOIDSELEMENT");
  if (!opening || !fill || !voidLink) throw new Error("the fixture must export the filler and its relationship");
  const placement = file.entities.get(ref(opening, 5));
  const axis = placement && file.entities.get(ref(placement, 1));
  if (!axis || !placement) throw new Error("the fixture must export the opening's placement");
  const shape = file.entities.get(ref(opening, 6));
  const rep = shape && file.entities.get(refs(shape, 2)[0] ?? -1);
  const solid = rep && file.entities.get(refs(rep, 3)[0] ?? -1);
  const profile = solid && file.entities.get(ref(solid, 0));
  if (!solid || !profile) throw new Error("the fixture must export a rectangular opening body");
  const wallGuid = exported.report.globalIds.w1;
  const openingGuid = exported.report.globalIds.fill1;
  const rewrite = (id: number, replacement: string, source = exported.text) => {
    const line = new RegExp(`^#${id}=.*;\r?$`, "m");
    if (!line.test(source)) throw new Error(`no STEP row #${id}`);
    return source.replace(line, () => replacement);
  };
  const text = variant === "offset" ? rewrite(ref(axis, 0), `#${ref(axis, 0)}=IFCCARTESIANPOINT((1500.,50.,0.));`)
    : variant === "raised-bottom" ? rewrite(ref(axis, 0), `#${ref(axis, 0)}=IFCCARTESIANPOINT((1500.,0.,75.));`)
    : variant === "rotated-body" || variant === "reversed-axis" ? rewrite(axis.id, `#${axis.id}=IFCAXIS2PLACEMENT3D(#${ref(axis, 0)},$,#999998);\n#999998=IFCDIRECTION((${variant === "rotated-body" ? "1.,1." : "-1.,0."},0.));`)
    : variant === "square-body" ? rewrite(profile.id, `#${profile.id}=IFCRECTANGLEPROFILEDEF(.AREA.,$,$,900.,900.);`)
    : variant === "unread-body" ? rewrite(solid.id, `#${solid.id}=IFCEXTRUDEDAREASOLID(#${profile.id},#999999,#${ref(solid, 2)},1200.);`)
    : variant === "ambiguous" ? rewrite(fill.id, `#${fill.id}=IFCRELFILLSELEMENT('0000000000000000000001',$,$,$,#${ref(fill, 4)},#${opening.id});\n#999999=IFCRELFILLSELEMENT('0000000000000000000002',$,$,$,#${ref(fill, 4)},#${opening.id});`)
    : variant === "unread-placement" ? rewrite(placement.id, `#${placement.id}=IFCLOCALPLACEMENT(#999999,#${axis.id});`)
    // A valid 2D local placement resolves an origin, but cannot attest a full 3D frame.
    : variant === "unmeasured-axis" ? rewrite(axis.id, `#${axis.id}=IFCAXIS2PLACEMENT2D(#999997,$);\n#999997=IFCCARTESIANPOINT((1500.,0.));`)
    : variant === "unfilled-void" ? rewrite(fill.id, "")
    : variant === "no-host" ? rewrite(voidLink.id, "", rewrite(fill.id, ""))
    : exported.text;
  const opts = { sourceId: "ver-opening", label: "Synthetic opening", disciplines: ["architecture"] };
  const measured = readIfcSource(text, { ...opts, collectObjectEvidence: true });
  const ordinary = readIfcSource(text, opts);
  const ordinaryOpening = ordinary.products.find((p) => p.sourceId === openingGuid);
  expect(ordinaryOpening).toBeDefined();
  expect(ordinaryOpening).not.toHaveProperty("verifiedOpeningHostId");
  expect(ordinaryOpening).not.toHaveProperty("measuredOpeningPlacement");
  expect(ordinaryOpening).not.toHaveProperty("measuredOpeningBody");
  const host = await InMemoryBranchHost.start(main());
  const starting = await host.main.store.head();
  const result = await landImportOnBranch(depsFor(host), { main: starting, source: measured, referenceId: "ref-opening", sourceKey: "v1", branchName: "Proposal: opening", actor: rao });
  expect((await host.main.store.head()).revision).toBe(starting.revision);
  const row = result.report.objectEvidence?.rows.find((item) => item.sourceId === openingGuid);
  const wall = result.report.objectEvidence?.rows.find((item) => item.sourceId === wallGuid);
  if (variant === "unread-placement" || variant === "unfilled-void") {
    // An unreadable door leaves a cut too large to omit. Removing only the fill link
    // leaves both the empty cut and a door inferred at that same spot (#859).
    const cut = variant === "unread-placement" ? "unplaced" : "empty";
    expect(ordinary.products.find((p) => p.sourceId === wallGuid)?.features).toMatchObject([{ kind: cut }]);
    expect(result.status).toBe("nothing");
    expect(await host.registry.list("site-1")).toHaveLength(0);
    expect(wall).toMatchObject({
      outcome: "linked",
      reason: variant === "unread-placement" ? expect.stringContaining("would come in solid")
        : "an opening with nothing in it overlaps another opening in it, and a wall here keeps its openings apart",
    });
    expect(row).toMatchObject({ outcome: "linked", reason: expect.stringContaining(variant === "unread-placement" ? "placement that is missing" : "wall it is in stays") });
    return;
  }
  expect(result.status).toBe("done");
  if (result.status !== "done") throw new Error("no proposal");
  // With neither a fill link nor a void the door still converts in the only wall it fits (#859).
  const hostUnread = variant === "ambiguous" || variant === "no-host";
  if (row?.outcome !== "converted") throw new Error("expected a converted opening");
  const mm = (value: number) => ({ kind: "length", unit: "mm", value });
  const guid = { kind: "global-id", value: wallGuid };
  const branch = await host.open(result.branch.modelId);
  const onBranch = (await branch?.store.head())?.elements[row.elementId];
  expect(onBranch).toMatchObject({ kind: "opening", position: expected, provenance: { ifcGlobalId: openingGuid } });
  if (wall?.outcome !== "converted") throw new Error("expected a converted wall");
  expect(onBranch).toHaveProperty("hostId", wall.elementId);
  expect(row.fieldChecks).toEqual([
    expect.objectContaining({ label: "Host wall", outcome: hostUnread ? "unread" : "preserved", sourceValue: hostUnread ? null : guid, branchValue: guid }),
    expect.objectContaining({ label: "Plan centre X", outcome: variant === "unmeasured-axis" ? "unread" : "preserved", sourceValue: variant === "unmeasured-axis" ? null : mm(expected.x), branchValue: mm(expected.x) }),
    expect.objectContaining({ label: "Plan centre Y", outcome: variant === "unmeasured-axis" ? "unread" : variant === "offset" ? "changed" : "preserved", sourceValue: variant === "unmeasured-axis" ? null : mm(variant === "offset" ? 50 : expected.y), branchValue: mm(expected.y) }),
  ]);
  const bottom = variant === "upper-storey" ? 4900 : turned ? 900 : 0;
  const unreadGeometry = variant === "unmeasured-axis" || variant === "unread-body";
  const axisUnread = unreadGeometry || variant === "square-body";
  const deg = (value: number) => ({ kind: "angle", unit: "deg", value });
  const nativeAngle = turned ? 90 : 0;
  expect(row.openingGeometryChecks).toEqual([
    // A door raised in the file keeps that height as its sill, so its bottom is preserved.
    expect.objectContaining({ label: "Bottom elevation", outcome: unreadGeometry ? "unread" : "preserved", sourceValue: unreadGeometry ? null : mm(variant === "raised-bottom" ? 75 : bottom), branchValue: mm(variant === "raised-bottom" ? 75 : bottom) }),
    expect.objectContaining({ label: "Width axis in plan", outcome: axisUnread ? "unread" : variant === "rotated-body" ? "changed" : "preserved", sourceValue: axisUnread ? null : deg(variant === "rotated-body" ? 45 : nativeAngle), branchValue: deg(nativeAngle) }),
  ]);
});

it("lands a genuinely empty through-opening as one cut on the proposal wall", async () => {
  const native = twoLevels("empty-opening");
  native.ok({ type: "create_element", elementId: "w1", levelId: "L1", kind: "wall", size: { thicknessMm: 200, heightMm: 3000 }, placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 6000, y: 0 } } });
  native.ok({ type: "create_hosted", elementId: "pass", kind: "opening", openingType: "opening", mark: "O-1", hostId: "w1", s: 1500, side: 1, size: { widthMm: 900, heightMm: 1200 }, values: { "opening.sill_mm": 450 } });
  const exported = exportIfc({ model: native.head, project: { id: "empty-opening", name: "Synthetic opening" }, timeStamp: "2026-11-25T00:00:00" });
  const source = readIfcSource(exported.text, { sourceId: "ver-opening", label: "Synthetic opening", disciplines: ["architecture"], collectObjectEvidence: true });
  const host = await InMemoryBranchHost.start(main());
  const before = await host.main.store.head();
  const result = await landImportOnBranch(depsFor(host), { main: before, source, referenceId: "ref-opening", sourceKey: "v1", branchName: "Proposal: empty opening", actor: rao });
  if (result.status !== "done") throw new Error("expected a proposal");
  expect(await host.main.store.head()).toEqual(before);
  const wall = result.report.objectEvidence?.rows.find((item) => item.sourceId === exported.report.globalIds.w1);
  if (wall?.outcome !== "converted") throw new Error("expected a converted wall");
  const branch = await host.open(result.branch.modelId);
  const head = await branch?.store.head();
  if (!head) throw new Error("expected a landed branch");
  const cuts = hostVoidsOf(head.elements, wall.elementId);
  expect(cuts).toHaveLength(1);
  const [cut] = cuts;
  if (!cut) throw new Error("missing wall cut");
  expect(head.elements[cut.elementId]).toMatchObject({
    kind: "opening", openingType: "opening", hostId: wall.elementId,
    provenance: { ifcGlobalId: exported.report.globalIds.pass },
  });
  const xs = cut.profile.map((p) => p.x);
  const ys = cut.profile.map((p) => p.y);
  expect([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]).toEqual([1050, 1950, 450, 1650]);
});

describe("i9-import-is-server-only", () => {
  it("the hub refuses a client's import_elements in plain words, and the kernel refuses it without the server's records", async () => {
    const host = await InMemoryBranchHost.start(main());
    const before = await host.main.store.head();
    const heard: string[] = [];
    const raw = { id: "raw-rao", send: (data: string) => heard.push(data) };
    host.main.hub.join(raw, { actorId: rao.id, canWrite: true });
    const forged = { type: "import_elements", sourceId: "ver-x", label: "Forged", chunk: 1, of: 1 };
    await host.main.hub.handle(raw, JSON.stringify({ type: "command", request: { idempotencyKey: "forged-import-1", baseRevision: before.revision, actor: rao, command: forged } }));
    await settle();
    const answers = heard.map((h): unknown => JSON.parse(h));
    expect(answers).toContainEqual({ type: "outcome", idempotencyKey: "forged-import-1", outcome: { status: "rejected", error: expect.objectContaining({ code: "forbidden", message: IMPORT_SERVER_ONLY_REFUSAL }) } });
    expect((await host.main.store.head()).revision).toBe(before.revision);
    const direct = executeCommand(before, { type: "import_elements", sourceId: "ver-x", label: "Forged", chunk: 1, of: 1 });
    expect(direct).toEqual({ ok: false, error: { code: "forbidden", message: IMPORT_SERVER_ONLY_REFUSAL, elementIds: [] } });
  });
});

describe("i9 proposal owner (product decision answer 7)", () => {
  it("the person who opened a proposal may edit it with read access to Main; another reader may not; Main never", async () => {
    const runs = new InMemoryImportRuns();
    await runs.create({ id: "11111111-1111-4111-8111-111111111111", baseModelId: "site-1", createdBy: rao.id, referenceId: "ref", sourceVersionId: "ver", sourceSha256: "a".repeat(64), hostJobId: null, status: "converting" });
    await runs.update("11111111-1111-4111-8111-111111111111", { status: "done", branchModelId: "site-1~abc" });
    expect(await proposalOwnerCanWrite(runs, { modelId: "site-1~abc", userId: rao.id, canRead: true, canWrite: false })).toBe(true);
    expect(await proposalOwnerCanWrite(runs, { modelId: "site-1~abc", userId: "user-other", canRead: true, canWrite: false })).toBe(false);
    expect(await proposalOwnerCanWrite(runs, { modelId: "site-1~abc", userId: rao.id, canRead: false, canWrite: false })).toBe(false);
    expect(await proposalOwnerCanWrite(runs, { modelId: "site-1", userId: rao.id, canRead: true, canWrite: false })).toBe(false);
  });
});

describe("i9 import service", () => {
  it("uses only the starter's finished review for the same source bytes and exact selected groups", async () => {
    const seed = new Log({ modelId: "kitchen", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS });
    const output = await runScript(commercialKitchen, {
      slice: sliceModel(seed.head, commercialKitchen.manifest.reads, [], [...Object.values(PROTOCOL_FEATURES), ...gatedRecordFeatures()]),
      values: {}, scriptHash: "sha256:import-kitchen-review",
    });
    if (output.kind !== "edits") throw new Error(`Fixture script: ${output.kind}`);
    for (const batch of output.batches) seed.ok(batch);
    const { text } = exportIfc({
      model: seed.head, project: { id: "2c9a7e14-5b3d-4f86-a1e0-7d4c3b2a1f09", name: "Synthetic kitchen" },
      timeStamp: "2026-11-12T00:00:00",
    });
    const sha256 = createHash("sha256").update(text).digest("hex");
    const host = await InMemoryBranchHost.start(main());
    const runs = new InMemoryImportRuns();
    const service = new ImportService({
      runs, verify: async (token) => ({ userId: token }), canRead: async () => true,
      servedModelId: (m) => m, mainHead: () => host.main.store.head(), landDeps: () => depsFor(host),
      convert: ({ sha256: expected, read }) => {
        expect(expected).toBe(sha256);
        return { result: Promise.resolve(readIfcSource(text, read)), cancel: () => undefined };
      },
      allowedSource: () => true,
    });
    const login = { userId: rao.id };
    const body = {
      name: "Kitchen candidate", personName: rao.name, referenceId: "ref-kitchen", versionId: "ver-kitchen-1",
      label: "Synthetic kitchen", disciplines: ["plumbing"], sourceUrl: "https://example.invalid/kitchen.ifc", sha256,
    };
    const waitForReport = async (id: string) => {
      for (let i = 0; i < 50; i++) {
        const run = await service.progress(id, login);
        if (run?.status === "done" || run?.status === "failed") return run;
        await settle();
      }
      throw new Error("Import did not finish in the test");
    };
    const before = await host.main.store.head();
    const priorId = await service.start("site-1", login, body);
    const prior = await waitForReport(priorId);
    const groups = prior.report?.pipeSlopeReview?.groups;
    expect(groups?.map((row) => row.status)).toEqual(["not_reviewed", "not_reviewed"]);
    const groupIds = groups?.map((row) => row.sourceGroupId) ?? [];
    const request = { ...body, name: "Kitchen reviewed", reviewSlopeFromRun: { runId: priorId, groupIds } };
    const refusedRequests: readonly [string, { userId: string }, typeof request][] = [
      ["site-1", { userId: "other-person" }, request],
      ["site-2", login, request],
      ["site-1", login, { ...request, referenceId: "different-reference" }],
      ["site-1", login, { ...request, versionId: "later-version" }],
      ["site-1", login, { ...request, sha256: "f".repeat(64) }],
      ["site-1", login, { ...request, reviewSlopeFromRun: { runId: priorId, groupIds: ["000000000000000000001A"] } }],
    ];
    for (const [model, actor, candidate] of refusedRequests) {
      await expect(service.start(model, actor, candidate)).rejects.toThrow("slope review no longer matches");
    }
    expect(runs.rows.size).toBe(1);
    const valid = await waitForReport(await service.start("site-1", login, request));
    expect(valid.status).toBe("done");
    expect(valid.report?.pipeSlopeReview?.groups.map((row) => row.status)).toEqual(["planned", "planned"]);
    expect(valid.landed).toBeGreaterThan(prior.landed);
    const branch = await host.open(valid.branch?.modelId ?? "");
    const elements = Object.values((await branch?.sequencer.head())?.elements ?? {});
    expect(elements.filter((row) => row.kind === "mep_system" && row.design?.pipe?.slopes?.length)).toHaveLength(2);
    expect(await host.main.store.head()).toEqual(before);
  });

  it("runs a conversion to a branch, reports progress to its starter only, and Cancel during conversion makes no branch", async () => {
    const host = await InMemoryBranchHost.start(main());
    const runs = new InMemoryImportRuns();
    let release: (() => void) | null = null;
    const service = new ImportService({
      runs,
      verify: async (token) => ({ userId: token }),
      canRead: async () => true,
      servedModelId: (m) => m,
      mainHead: () => host.main.store.head(),
      landDeps: () => depsFor(host),
      convert: ({ read }): RunningConvert => {
        let cancel: (reason: Error) => void = () => undefined;
        const result = new Promise<ReturnType<typeof source>>((resolve, reject) => {
          cancel = reject;
          release = () => resolve(source(read.collectObjectEvidence ?? false));
        });
        return { result, cancel: () => cancel(new Error("stopped")) };
      },
      allowedSource: () => true,
    });
    const body = { name: "Proposal", personName: "J. Rao", referenceId: "ref-arch", versionId: "ver-arch-1", label: "Main St shell", disciplines: ["architecture"], sourceUrl: "https://example.invalid/storage/v1/object/sign/x", sha256: "b".repeat(64) };
    const runId = await service.start("site-1", { userId: rao.id }, body);
    expect((await service.progress(runId, { userId: rao.id }))?.status).toBe("converting");
    expect(await service.progress(runId, { userId: "user-other" })).toBeNull();
    const releaseNow: () => void = release ?? (() => undefined);
    releaseNow();
    for (let i = 0; i < 20 && (await service.progress(runId, { userId: rao.id }))?.status !== "done"; i++) await settle();
    const done = await service.progress(runId, { userId: rao.id });
    expect(done).toMatchObject({ status: "done", landed: 10, report: { converted: 9 } });
    expect(done?.report?.objectEvidence?.rows.length).toBe(10);
    expect(await service.progress(runId, { userId: "user-other" })).toBeNull();
    expect(done?.branch?.modelId).toMatch(/^site-1~/);
    expect(runs.rows.get(runId)).toMatchObject({ status: "done", branchModelId: done?.branch?.modelId });
    expect(runs.rows.get(runId)?.report?.objectEvidence).toEqual(done?.report?.objectEvidence);

    expect(runs.rows.get(runId)?.hostJobId).toBeNull();

    // The host's own record of the import is kept with the run, under its current or its earlier wire name.
    const second = await service.start("site-1", { userId: rao.id }, { ...body, name: "Second", hoursJobId: "job-earlier-name" });
    expect(runs.rows.get(second)?.hostJobId).toBe("job-earlier-name");
    expect(service.cancel(second, { userId: "user-other" })).toBe(false);
    expect(service.cancel(second, { userId: rao.id })).toBe(true);
    for (let i = 0; i < 20 && (await service.progress(second, { userId: rao.id }))?.status === "converting"; i++) await settle();
    expect(await service.progress(second, { userId: rao.id })).toMatchObject({ status: "cancelled", branch: null, error: "Stopped. Nothing was converted and Main didn't change." });
    expect((await host.registry.list("site-1")).map((b) => b.name)).toEqual(["Proposal"]);
  });
});
