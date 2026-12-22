/** @jest-environment node */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { MeshCache } from "@permitzip/bim-geometry";
import { asRevision, DEFAULT_SETTINGS, partGeometryReady, setPartMeshProvider, type ModelState } from "@permitzip/bim-kernel";
import { serverProtocol } from "@permitzip/bim-sync";
import { nodeManifoldEngine } from "../../bim-geometry/testing/node-manifold";
import { building, checks, checkScriptOutput, defineScript, equipment, evaluateClashes, parts, routes, runScript, sliceModel, units } from "../src";

installFirstPartyAddOns();

it("measures the move needed to clear a wall even for thin air terminals", async () => {
  const model: ModelState = { modelId: "wall", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const { mm } = units;
  const script = defineScript({
    kind: "layout", reads: { all: true }, parameters: {},
    run(ctx) {
      const level = building.level(ctx, { name: "Sample", elevation: mm(0) });
      building.wall(ctx, { level, from: { x: mm(0), y: mm(50) }, to: { x: mm(5000), y: mm(50) }, thickness: mm(100), height: mm(3000) });
      const plate = parts.part("Grille", { type: "Thin", category: "air_terminal" });
      plate.box({ length: mm(400), width: mm(400), height: mm(6) });
      plate.connector("top", { id: "neck", label: "Neck", domain: "duct", systemKind: "supply_air", shape: "round", diameter: mm(100), flowDirection: "in" });
      ctx.edit({ type: "save_part_types", label: "Grille", types: [{ typeId: "sample.grille", definition: plate.build() }] });
      for (const [id, x, y] of [["deep", 600, 260], ["shallow", 1800, 295], ["near", 3000, 320], ["clear", 4200, 380]] as const) {
        equipment.place(ctx, { level, type: "sample.grille", id, mark: id, at: { x: mm(x), y: mm(y) }, height: mm(2200) });
      }
      const results = checks.clashes(ctx, { onlyRules: ["clash-hard", "clash-soft"] });
      for (const id of ["deep", "shallow", "near", "clear"]) {
        ctx.report(id, results.filter(r => r.elementIds.includes(id)).map(r => r.rule));
      }
    },
  });
  const slice = sliceModel(model, script.manifest.reads, [], serverProtocol().features);
  const output = await runScript(script, { slice, values: {}, scriptHash: "sha256:plate" });
  expect(output.report).toEqual([
    { label: "deep", value: ["clash-hard"] },
    { label: "shallow", value: ["clash-soft"] },
    { label: "near", value: ["clash-soft"] },
    { label: "clear", value: [] },
  ]);
});

it.each(["absent", "open", "plugged"] as const)("measures the same stepped profile with and without a mesh provider (joined ring: %s)", async (ring) => {
  const model: ModelState = { modelId: "profile", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const { mm } = units;
  const script = defineScript({
    kind: "route", reads: { all: true }, parameters: {},
    run(ctx) {
      const level = building.level(ctx, { name: "Sample", elevation: mm(0) });
      const body = parts.part("Stepped cylinder", { type: "Sample", category: "generic" });
      body.cylinder({ axis: "x", diameter: mm(50), length: mm(50) }, { x: mm(-25), z: mm(0) });
      body.cylinder({ axis: "x", diameter: mm(20), length: mm(40) }, { x: mm(20), z: mm(0) });
      if (ring !== "absent") {
        const profile = parts.circle(mm(160)).hole(parts.circle(mm(120))).at(mm(0), mm(250));
        body.extrude(profile, { on: "front", from: mm(-10), to: mm(10) });
        // A bore in one joined feature is not a passage through the union.
        if (ring === "plugged") body.extrude(parts.circle(mm(124)).at(mm(0), mm(250)), { on: "front", from: mm(-3), to: mm(3) });
      }
      ctx.edit({ type: "save_part_types", label: "Save cylinder", types: [{ typeId: "sample.cylinder", definition: body.build() }] });
      equipment.place(ctx, { level, type: "sample.cylinder", id: "stepped", mark: "CYL", at: { x: mm(1000), y: mm(0) }, height: mm(1000) });

      // The diagonal offsets clear the round stock by about 17 and 28 mm after insulation.
      // Using its enclosing box instead flags both pipes at the 25.4 mm threshold.
      for (const [id, y, z] of [["near", 40, 40], ["clear", -49, 49], ["hit", 1, -5], ["through", -1, 250], ["rim", -1, 320]] as const) {
        const segment = routes.along(ctx, {
          id, level, domain: "pipe", size: routes.pipe(mm(6.35), "copper"), height: mm(1000 + z),
          system: { id: "system-" + id, kind: "domestic_cold_water", name: id },
          points: [{ x: mm(500), y: mm(y) }, { x: mm(1500), y: mm(y) }],
        }).segment(1);
        ctx.edit({ type: "set_run_insulation", elementId: segment, scope: "system", insulation: { kind: "wrap", thicknessMm: 12.7, material: "Foam" } });
        ctx.edit({ type: "set_element_values", elementIds: [segment], values: { "geometry.outer_diameter_mm": 6.35 } });
        ctx.edit({ type: "drag_run", elementId: segment, delta: { x: 0, y: 1, z: 0 } });
      }
      ctx.report("all", checks.clashes(ctx, { scope: "all" }).filter(f => f.elementIds.includes("stepped")));
      ctx.report("involving", checks.clashes(ctx, { scope: "all", ids: ["stepped"], involving: true }));
    },
  });
  const slice = sliceModel(model, script.manifest.reads, [], serverProtocol().features);
  expect(partGeometryReady()).toBe(false);
  const output = await runScript(script, { slice, values: {}, scriptHash: "sha256:stepped" });
  const expected = [
    expect.objectContaining({ rule: "clash-hard", elementIds: ["hit-s1", "stepped"] }),
    ...(ring !== "absent" ? [expect.objectContaining({ rule: "clash-hard", elementIds: ["rim-s1", "stepped"] })] : []),
    ...(ring === "plugged" ? [expect.objectContaining({ rule: "clash-hard", elementIds: ["stepped", "through-s1"], message: expect.stringContaining('0.236"') })] : []),
    expect.objectContaining({ rule: "clash-soft", elementIds: ["near-s1", "stepped"], message: expect.stringContaining('0.667"') }),
  ];
  setPartMeshProvider(new MeshCache(await nodeManifoldEngine()));
  try {
    expect(partGeometryReady()).toBe(true);
    let host;
    const check = checkScriptOutput(model, output, { features: slice.features, slice, onAfterEdits(after) {
      host = evaluateClashes(after, { scope: "all" }).filter(f => f.elementIds.includes("stepped"));
    } });
    expect(check.ok).toBe(true);
    expect(host).toEqual(expected);
    expect(output.report?.find(r => r.label === "all")?.value).toEqual(host);
    expect(output.report?.find(r => r.label === "involving")?.value).toEqual(expected);
  } finally {
    setPartMeshProvider(null);
  }
});
