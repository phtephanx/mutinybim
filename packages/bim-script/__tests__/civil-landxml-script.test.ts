/**
 * @jest-environment node
 *
 * End-to-end bim-script execution of the civil LandXML TIN import and
 * prismoidal cut-and-fill calc under real server protocol features.
 */
import { DEFAULT_SETTINGS, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { PackSet, bindModelPacks, runPackLint, withPackSet } from "@permitzip/bim-pack";
import { CIVIL_PACK, CREATE_TERRAIN_WALL_CONTACT, IMPORT_LANDXML_SURFACES, readGradingSurfaces } from "@permitzip/bim-pack-civil";
import { PROTOCOL_FEATURES } from "@permitzip/bim-sync";
import { KIT_RECIPES, checkScriptOutput, checks, civil, defineScript, evaluateClashes, runScript, searchReference, sliceAsModel, sliceModel, units, type ModelSlice } from "../src";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";

const DEMO_LANDXML = `<?xml version="1.0"?>
<LandXML version="1.2">
  <Units><Imperial linearUnit="foot"/></Units>
  <Surfaces>
    <Surface name="Existing"><Definition surfType="TIN">
      <Pnts><P id="1">0 0 100</P><P id="2">0 80 100</P><P id="3">50 80 100</P><P id="4">50 0 100</P></Pnts>
      <Faces><F>1 2 3</F><F>1 3 4</F></Faces>
    </Definition></Surface>
    <Surface name="Proposed"><Definition surfType="TIN">
      <Pnts><P id="1">0 0 101.25</P><P id="2">0 80 101.25</P><P id="3">50 80 101.25</P><P id="4">50 0 101.25</P></Pnts>
      <Faces><F>1 2 3</F><F>1 3 4</F></Faces>
    </Definition></Surface>
  </Surfaces>
</LandXML>`;

describe("civil LandXML grading in bim-script", () => {
  it.each(["check access grade", "drainage grade", "utility cover", "parcel footprint"])("finds the site constraint check for '%s'", (query) => {
    expect(searchReference(query, 3).map((hit) => hit.name)).toContain("civil.siteConstraints");
  });

  it("surfaces the grading recipe via searchReference", () => {
    expect(KIT_RECIPES.some((r) => r.name === "Civil LandXML grading and cut/fill")).toBe(true);
    const hits = searchReference("landxml cut fill");
    expect(hits.map((h) => h.name)).toContain("Civil LandXML grading and cut/fill");
  });

  it("imports LandXML TIN surfaces and computes cut/fill through runScript + checkScriptOutput", async () => {
    const modelId = "script-civil-landxml";
    const set = PackSet.create([CIVIL_PACK]);
    bindModelPacks(modelId, set);
    const base: ModelState = { modelId, revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    const features = Object.values(PROTOCOL_FEATURES);

    const script = defineScript({
      kind: "layout",
      reads: { levels: true, calc: ["civil.surface_cut_fill"] },
      parameters: {},
      run(ctx) {
        ctx.edit({ type: IMPORT_LANDXML_SURFACES, landXml: DEMO_LANDXML });
        const earthwork = ctx.calc({ calc: "civil.surface_cut_fill", inputs: { existingId: "gs-existing", proposedId: "gs-proposed" } });
        ctx.report("Cut and fill", earthwork);
        ctx.label("Import LandXML surfaces and compute earthwork");
      },
    });

    const slice = sliceModel(base, script.manifest.reads, [], features);
    const out = await runScript(script, { slice, scriptHash: "civil-landxml-test", values: {}, packs: set });
    expect(out.kind).toBe("edits");
    if (out.kind !== "edits") return;

    let after: ModelState | null = null;
    const checked = withPackSet(set, () =>
      checkScriptOutput(base, out, {
        features,
        onAfterEdits: (m) => {
          after = m;
        },
      }),
    );
    expect(checked.ok).toBe(true);
    expect(after).not.toBeNull();
    if (!after) return;
    const surfaces = readGradingSurfaces((after as ModelState).elements);
    expect(surfaces.problems).toEqual([]);
    expect(surfaces.surfaces.map((s) => s.id).sort()).toEqual(["gs-existing", "gs-proposed"]);

    const entry = out.report?.[0]?.value as { ok?: boolean; run?: { values?: readonly { key: string; value: number }[] } } | undefined;
    expect(entry?.ok).toBe(true);
    const fillYd3 = entry?.run?.values?.find((v) => v.key === "fill_yd3")?.value ?? Number.NaN;
    expect(fillYd3).toBeCloseTo(5000 / 27, 4);
  });
});

function terrainWindow(modelId: string, sillMm: number) {
  const set = PackSet.create([CIVIL_PACK]);
  const log = twoLevels(modelId);
  bindModelPacks(log.head.modelId, set);
  withPackSet(set, () => {
    log.ok({ type: IMPORT_LANDXML_SURFACES, landXml: DEMO_LANDXML });
    // The existing ground is at 100 ft. This wall starts 100 mm below it.
    log.ok({ type: "update_level", levelId: "L1", elevationMm: 100 * 304.8 - 100 });
    log.ok({ type: "create_element", kind: "wall", elementId: "wall", levelId: "L1",
      placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 6000, y: 0 } }, size: { thicknessMm: 200, heightMm: 3000 } });
    log.ok({ type: CREATE_TERRAIN_WALL_CONTACT, id: "c", wallId: "wall", wallSide: "left", terrainId: "gs-existing",
      from: { xMm: 0, yMm: 0 }, to: { xMm: 6000, yMm: 0 } });
    for (const id of ["low-window", "unrelated-window"]) {
      log.ok({ type: "create_element_type", typeId: id, name: id, forKinds: ["opening"], values: { "opening.sill_mm": sillMm } });
    }
    log.ok({ type: "create_hosted", kind: "opening", elementId: "window", openingType: "window",
      typeId: "low-window", hostId: "wall", side: 1, s: 3100, size: { widthMm: 900, heightMm: 1200 } });
  });
  return { model: log.head, set };
}

test("the script slice measures a window with its inherited sill and asks for a type omitted by an older host", async () => {
  const { model, set } = terrainWindow("script-terrain-window", 0);
  const reads = { levels: true, kinds: ["wall", "opening", "civil.terrain_wall_contact", "civil.grading_surface", "civil.feature_line"] };
  const full = sliceModel(model, { all: true });
  const partial = sliceModel(model, reads);
  expect(partial.elements["low-window"]).toBeDefined();
  expect(partial.elements["unrelated-window"]).toBeUndefined();

  const script = defineScript({
    kind: "layout", reads, parameters: {},
    run(ctx) { ctx.report("Contact", civil.terrainWallFindings(ctx, "c", units.mm(10))); },
  });
  const report = async (slice: ModelSlice) => {
    const output = await runScript(script, { slice, packs: set, values: {}, scriptHash: "terrain-low-window" });
    return output.report?.[0]?.value;
  };
  const clashes = (slice: ModelSlice) => withPackSet(set, () => evaluateClashes(
    sliceAsModel(slice), { types: ["junctions"], toleranceIn: 10 / 25.4 }, [], slice,
  ));
  const expected = await report(full);
  expect(expected).toMatchObject({ status: "checked", findings: [{ subject: "opening/window/2650" }] });
  expect(await report(partial)).toEqual(expected);
  expect(clashes(partial)).toEqual(clashes(full));
  expect(clashes(partial)).toHaveLength(1);
  const onLevel = (level: string) => withPackSet(set, () => evaluateClashes(
    model, { types: ["junctions"], level, toleranceIn: 10 / 25.4 },
  ));
  expect(onLevel("L1")).toEqual(clashes(full));
  expect(onLevel("L2")).toEqual([]);
  const editedType = runPackLint(model, set, { ids: ["low-window"], config: { tolerance_in: 10 / 25.4 } });
  expect(editedType.filter(f => f.rule === "civil.terrain_wall_contact").map(f => f.subject)).toEqual(["opening/window/2650"]);

  const elements = { ...partial.elements };
  delete elements["low-window"];
  const truncated = { ...partial, elements };
  expect(await report(truncated)).toMatchObject({ status: "unavailable", reason: expect.stringContaining("low-window") });
  expect(() => clashes(truncated)).toThrow(/low-window/);
});

test("the contact builder returns the ID the model saves", async () => {
  const { model, set } = terrainWindow("script-terrain-id", 900);
  const script = defineScript({
    kind: "layout", reads: { all: true }, parameters: {},
    run(ctx) {
      const id = civil.terrainWallContact(ctx, {
        id: "  edge  ", wallId: "wall", wallSide: "left", terrainId: "gs-existing",
        from: { x: units.mm(0), y: units.mm(0) }, to: { x: units.mm(2000), y: units.mm(0) },
      });
      ctx.report(id, civil.terrainWallFindings(ctx, id, units.mm(10)));
    },
  });
  const slice = sliceModel(model, script.manifest.reads, [], Object.values(PROTOCOL_FEATURES));
  const out = await runScript(script, { slice, packs: set, values: {}, scriptHash: "terrain-id" });
  expect(out.report).toMatchObject([{ label: "edge", value: { status: "checked", findings: [] } }]);
});

test.each([
  { id: "low-window", sillMm: 900, edit: { type: "set_element_values", elementIds: ["low-window"], values: { "opening.sill_mm": 0 } }, affected: true },
  { id: "L1", sillMm: 900, edit: { type: "update_level", levelId: "L1", elevationMm: 100 * 304.8 + 100 }, affected: true },
  // Keep an existing warning on the wall so dropping the touched filter would fail these controls.
  { id: "unrelated-window", sillMm: 0, edit: { type: "set_element_values", elementIds: ["unrelated-window"], values: { "opening.sill_mm": 900 } }, affected: false },
  { id: "L2", sillMm: 0, edit: { type: "update_level", levelId: "L2", elevationMm: 4500 }, affected: false },
])("the touched report keeps only terrain contacts affected by editing $id", async ({ id, sillMm, edit, affected }) => {
  const { model, set } = terrainWindow(`script-terrain-${id}`, sillMm);
  const script = defineScript({
    kind: "layout", reads: { all: true }, parameters: {},
    run(ctx) {
      ctx.edit(edit);
      ctx.report("All", checks.clashReport(ctx, { types: ["junctions"], scope: "all" }).findings);
      ctx.report("Touched", checks.clashReport(ctx, { types: ["junctions"], scope: "touched" }).findings);
    },
  });
  const slice = sliceModel(model, script.manifest.reads, [], Object.values(PROTOCOL_FEATURES));
  const out = await runScript(script, { slice, packs: set, values: {}, scriptHash: `terrain-edit-${id}` });
  const all = out.report?.[0]?.value;
  expect(all).toMatchObject([{ rule: "civil.terrain_wall_contact", severity: "warning" }]);
  expect(out.report?.[1]?.value).toEqual(affected ? all : []);
});

test("deleting the named terrain leaves a touched warning in both the script and its preview", async () => {
  const { model, set } = terrainWindow("script-terrain-delete", 900);
  const options = { types: ["junctions"], scope: "touched", detail: "full" } as const;
  const script = defineScript({
    kind: "layout", reads: { all: true }, parameters: {},
    run(ctx) {
      ctx.edit({ type: "delete_elements", ids: ["gs-existing"], policy: "disconnect" });
      ctx.report("Touched", checks.clashReport(ctx, options).findings);
    },
  });
  const features = Object.values(PROTOCOL_FEATURES);
  const slice = sliceModel(model, script.manifest.reads, [], features);
  const out = await runScript(script, { slice, packs: set, values: {}, scriptHash: "terrain-delete" });
  let preview: ReturnType<typeof evaluateClashes> | undefined;
  const checked = withPackSet(set, () => checkScriptOutput(model, out, {
    features,
    onAfterEdits(after, touched) {
      expect(after.elements["gs-existing"]).toBeUndefined();
      preview = evaluateClashes(after, options, touched);
    },
  }));
  expect(checked.ok).toBe(true);
  expect(preview).toMatchObject([{ rule: "civil.terrain_wall_contact", subject: "terrain", elementIds: expect.arrayContaining(["gs-existing", "wall", "c"]) }]);
  expect(out.report?.[0]?.value).toEqual(preview);
});

test("a touched wall does not require the missing terrain of an unrelated contact", async () => {
  const { model, set } = terrainWindow("script-terrain-partial", 900);
  const script = defineScript({
    kind: "layout", reads: { levels: true, kinds: ["wall", "opening", "civil.terrain_wall_contact"] }, parameters: {},
    run(ctx) {
      ctx.edit({ type: "create_element", kind: "wall", elementId: "other", levelId: "L1",
        placement: { kind: "line", start: { x: 0, y: 2000 }, end: { x: 6000, y: 2000 } }, size: { thicknessMm: 200, heightMm: 3000 } });
      ctx.report("Touched", checks.clashReport(ctx, { types: ["junctions"], scope: "touched" }).findings);
    },
  });
  const slice = sliceModel(model, script.manifest.reads, [], Object.values(PROTOCOL_FEATURES));
  expect(slice.elements.c).toBeDefined();
  expect(slice.elements["gs-existing"]).toBeUndefined();
  expect(() => withPackSet(set, () => evaluateClashes(sliceAsModel(slice),
    { types: ["junctions"], scope: "touched" }, ["wall"], slice))).toThrow(/terrain/);
  const out = await runScript(script, { slice, packs: set, values: {}, scriptHash: "terrain-partial" });
  expect(out.report?.[0]?.value).toEqual([]);
});

test("civil.sweptPath and saved terrain lint use the same selected TIN and supplied limits", async () => {
  const modelId = "script-swept-ramp";
  const set = PackSet.create([CIVIL_PACK]);
  bindModelPacks(modelId, set);
  const base: ModelState = { modelId, revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const features = Object.values(PROTOCOL_FEATURES);
  const script = defineScript({
    kind: "layout", parameters: {},
    reads: { kinds: ["civil.feature_line", "civil.grading_surface"], calc: ["civil.swept_path"] },
    run(ctx) {
      // Only the east edge of Proposed drops 1 ft over 80 ft. Existing stays flat.
      const landXml = DEMO_LANDXML.replaceAll("80 101.25", "80 100.25");
      civil.importLandXml(ctx, { landXml });
      const terrain = { surfaceId: "gs-proposed", maxGradePct: 1, maxCrossSlopePct: 2,
        groundClearanceMm: 200, approachAngleDeg: 5, departureAngleDeg: 6 };
      const featureLineId = civil.featureLine(ctx, {
        name: "SU-30", role: "swept_path", sweptPathTerrain: terrain,
        vertices: [30, 40].map(x => ({ x: units.ft(x), y: units.ft(20), relativeToSurfaceId: terrain.surfaceId })),
      });
      for (const surfaceId of ["gs-proposed", "gs-existing", "absent"]) {
        const r = civil.sweptPath(ctx, { vehicle: "su_30", featureLineId, stepFt: 0.5, terrain: { ...terrain, surfaceId } });
        if (!r.ok) throw new Error(r.reason);
        ctx.report(surfaceId, r.run.values.find(v => v.key === "status")?.value);
      }
    },
  });
  const slice = sliceModel(base, script.manifest.reads, [], features);
  const out = await runScript(script, { slice, packs: set, values: {}, scriptHash: modelId });
  expect(out.report?.map(row => row.value)).toEqual(["CONFLICT", "PASS", "NOT_EVALUATED"]);
  let lint: string[] = [];
  const checked = withPackSet(set, () => checkScriptOutput(base, out, {
    features,
    onAfterEdits(model) {
      lint = runPackLint(model, set).filter(f => f.rule === "civil.swept_path_terrain").map(f => f.message);
    },
  }));
  expect(checked.ok).toBe(true);
  expect(lint).toEqual([expect.stringContaining("grade_exceeded")]);
});
