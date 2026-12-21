/**
 * @jest-environment node
 *
 * Synthetic public AEC tests for linked-IFC script-first clash detection:
 * - Multi-trade native plumbing pipe + electrical conduit/panelboard clashing
 *   with synthetic linked IFC wall, beam, column, and slab (`clash-hard`,
 *   `clash-soft`, `clearance-intrusion`).
 * - Default `includeLinked: true` detection + `CompactClashFinding.linked` +
 *   honest `ClashReport` coverage (`include_linked`, `linked_models`), and
 *   explicit `includeLinked: false` suppression.
 * - `ModelSlice` Zod round-trip preserving `storey`, `storeys`, `discipline`.
 * - `linkedIndexesFromSources` kind normalization (`curtain_wall` -> `wall`,
 *   unknown -> `other`) and safe defaults.
 * - Multi-point scale benchmark (500 -> 2,000 linked elements) verifying
 *   linear O(N) broad-phase scaling.
 */
import { performance } from "node:perf_hooks";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import {
  DEFAULT_SETTINGS,
  asRevision,
  executeCommand,
  type BimElement,
  type LinkedSurfaceElement,
  type LinkedSurfaceSource,
  type ModelState,
} from "@permitzip/bim-kernel";
import { linkedIndexesFromSources, type Finding } from "@permitzip/bim-lint";
import { serverProtocol } from "@permitzip/bim-sync";
import {
  checks,
  defineScript,
  equipment,
  evaluateClashReport,
  evaluateSelfClashesOnModel,
  kitDeclarations,
  modelSliceSchema,
  parts,
  routes,
  runScript,
  searchReference,
  sliceModel,
  units,
  type ClashReport,
  type CompactClashFinding,
} from "../src";

function baseModel(): ModelState {
  const els = [
    { id: "L1", version: 1, authoredRev: {}, kind: "level", name: "Level 1", elevationMm: 0 },
    { id: "L2", version: 1, authoredRev: {}, kind: "level", name: "Level 2", elevationMm: 3600 },
  ] as unknown as BimElement[];
  return {
    modelId: "synthetic-linked-clash-test",
    revision: asRevision(1),
    elements: Object.fromEntries(els.map((e) => [e.id, e])),
    connections: [],
    settings: DEFAULT_SETTINGS,
  };
}

const SYNTHETIC_LINKED_SOURCES: readonly LinkedSurfaceSource[] = [
  {
    modelId: "ifc-shell-01",
    label: "Synthetic Structure & Shell.ifc",
    revision: "rev-1",
    discipline: "structure",
    storeys: [
      { name: "Level 1", elevationMm: 0 },
      { name: "Level 2", elevationMm: 3600 },
    ],
    elements: [
      {
        globalId: "ifc-wall-1",
        name: "Core Corridor Wall",
        ifcClass: "IfcWallStandardCase",
        kind: "wall",
        storey: "Level 1",
        box: [4000, 0, 0, 4200, 8000, 3600],
      },
      {
        globalId: "ifc-beam-1",
        name: "W16x31 Girder",
        ifcClass: "IfcBeam",
        kind: "beam",
        storey: "Level 1",
        box: [6000, 0, 2900, 6300, 8000, 3300],
      },
      {
        globalId: "ifc-col-1",
        name: "W12x50 Column B2",
        ifcClass: "IfcColumn",
        kind: "column",
        storey: "Level 1",
        box: [1850, 1500, 0, 2150, 1800, 3600],
      },
      {
        globalId: "ifc-slab-2",
        name: "Level 2 Structural Slab",
        ifcClass: "IfcSlab",
        kind: "slab",
        storey: "Level 2",
        box: [0, 0, 3400, 12000, 8000, 3600],
        hull: [0, 0, 12000, 0, 12000, 8000, 0, 8000],
      },
    ],
  },
];

describe("bim-script linked-IFC clash detection", () => {
  beforeAll(() => {
    installFirstPartyAddOns();
  });

  it("normalizes linked sources via linkedIndexesFromSources and preserves metadata through ModelSlice Zod round-trip", () => {
    const raw: readonly LinkedSurfaceSource[] = [
      {
        modelId: "ifc-arch-02",
        label: "Facade.ifc",
        discipline: "architecture",
        storeys: [{ name: "Ground", elevationMm: 0 }],
        elements: [
          {
            globalId: "cw-1",
            name: "South Glazing",
            ifcClass: "IfcCurtainWall",
            kind: "curtain_wall",
            storey: "Ground",
            box: [0, 0, 0, 6000, 150, 3600],
            hull: [0, 0, 6000, 0, 6000, 150, 0, 150],
          },
          {
            globalId: "misc-1",
            name: "Unknown Proxy",
            ifcClass: "IfcBuildingElementProxy",
            kind: "custom_proxy_kind",
            box: [1000, 1000, 0, 1200, 1200, 1000],
          },
        ],
      },
      {
        modelId: "ifc-minimal",
        label: "Minimal.ifc",
        elements: [
          {
            globalId: "b-1",
            name: "Beam 1",
            ifcClass: "IfcBeam",
            kind: "beam",
            box: [0, 0, 2800, 4000, 300, 3200],
          },
        ],
      },
    ];

    const slice = sliceModel(baseModel(), { levels: true, linked: true }, [], [], {}, { linkedSources: raw });
    const parsed = modelSliceSchema.parse(slice);
    expect(parsed.linkedSources).toHaveLength(2);
    expect(parsed.linkedSources?.[0]?.discipline).toBe("architecture");
    expect(parsed.linkedSources?.[0]?.storeys).toEqual([{ name: "Ground", elevationMm: 0 }]);
    expect(parsed.linkedSources?.[0]?.elements[0]?.storey).toBe("Ground");

    const indexes = linkedIndexesFromSources(parsed.linkedSources ?? []);
    expect(indexes).toHaveLength(2);
    expect(indexes[0]?.discipline).toBe("architecture");
    expect(indexes[0]?.storeys).toEqual([{ name: "Ground", elevationMm: 0 }]);
    expect(indexes[0]?.elements[0]).toMatchObject({
      globalId: "cw-1",
      kind: "wall",
      storey: "Ground",
      hull: [0, 0, 6000, 0, 6000, 150, 0, 150],
    });
    expect(indexes[0]?.elements[1]).toMatchObject({
      globalId: "misc-1",
      kind: "other",
      storey: null,
    });
    expect(indexes[1]?.discipline).toBe("other");
    expect(indexes[1]?.storeys).toEqual([]);
    expect(indexes[1]?.elements[0]).toMatchObject({
      globalId: "b-1",
      kind: "beam",
      storey: null,
    });
  });

  it("reviews part and duct overlaps with linked bounds without flagging bearing or small gaps", async () => {
    const linkedSources: LinkedSurfaceSource[] = [{
      modelId: "arch", label: "Synthetic shell", discipline: "architecture",
      elements: [
        { globalId: "roof", name: "Roof", ifcClass: "IfcRoof", kind: "roof", box: [0, 0, 3800, 10000, 2000, 4000] },
        { globalId: "slab", name: "Deck", ifcClass: "IfcSlab", kind: "slab", box: [0, 3000, 3800, 10000, 5000, 4000] },
        { globalId: "finish", name: "Ceiling", ifcClass: "IfcCovering", kind: "covering", box: [0, 6000, 2700, 10000, 8000, 2718] },
        { globalId: "space", name: "Room", ifcClass: "IfcSpace", kind: "space", box: [0, 0, 0, 10000, 8000, 5000] },
      ],
    }];
    const script = defineScript({
      kind: "layout", reads: { all: true, linked: true }, parameters: {},
      run(ctx) {
        const { mm } = units;
        const types = (["mechanical_equipment", "air_terminal"] as const).map(category => ({
          typeId: "test." + category,
          definition: parts.part("Sample", { type: category, category })
            .box({ length: mm(500), width: mm(500), height: mm(400) }).build(),
        }));
        ctx.edit({ type: "save_part_types", types });
        for (const [id, x, y, z] of [
          ["sunken", 1000, 1000, 3900], ["seated", 3000, 1000, 4000], ["shallow", 5000, 1000, 3995],
          ["above", 7000, 1000, 4020], ["through-deck", 1000, 4000, 3900], ["terminal", 1000, 7000, 2600],
        ] as const) {
          equipment.place(ctx, {
            id, level: "L1", type: id === "terminal" ? "test.air_terminal" : "test.mechanical_equipment",
            mark: id, at: { x: mm(x), y: mm(y) }, height: mm(z),
          });
        }
        routes.along(ctx, {
          id: "duct", level: "L1", domain: "duct", size: routes.round(mm(150)), height: mm(2700),
          system: { id: "sa", kind: "supply_air", name: "Supply" },
          points: [3000, 7000].map(x => ({ x: mm(x), y: mm(7000) })),
        });
        const options = { types: ["hard", "soft"], scope: "all", detail: "compact" } as const;
        ctx.report("linked", checks.clashReport(ctx, options));
        ctx.report("native", checks.clashReport(ctx, { ...options, includeLinked: false }).total);
      },
    });
    const slice = sliceModel(baseModel(), script.manifest.reads, [], serverProtocol().features, {}, { linkedSources });
    const result = await runScript(script, { slice, values: {}, scriptHash: "linked-surface-pairs" });
    expect(result.kind).toBe("edits");
    if (result.kind !== "edits") return;
    expect(result.report?.find(r => r.label === "native")?.value).toBe(0);
    const report = result.report?.find(r => r.label === "linked")?.value as ClashReport;
    expect(report.by_rule).toEqual({ "clash-hard": 4 });
    const findings = report.findings as readonly CompactClashFinding[];
    expect(findings.map(f => [f.elementIds[0], f.linked?.[0]?.globalId]).sort()).toEqual([
      ["duct-s1", "finish"], ["sunken", "roof"], ["terminal", "finish"], ["through-deck", "slab"],
    ]);
    for (const f of findings) expect(f.message).toMatch(/linked bounds/i);
  });

  it("keeps only the uphill panel clearance against a closed sloping slab in both script reports", async () => {
    // At the slab top, z = 1000 - (x + y)/5. Both zones overlap the index bounds.
    const a = [0, 0, -1000], b = [10000, 0, -1000], c = [0, 10000, -1000], d = [0, 0, 1000];
    const linkedSources: LinkedSurfaceSource[] = [{ modelId: "structure", label: "Structure", elements: [{
      globalId: "deck", name: "Slope", kind: "slab", ifcClass: "IfcSlab",
      box: [0, 0, -1000, 10000, 10000, 1000], trianglesMm: [a,c,b, a,b,d, b,c,d, c,a,d].flat(),
    }] }];
    const script = defineScript({
      kind: "layout", reads: { all: true, linked: true }, parameters: {},
      run(ctx) {
        for (const [id, x] of [["uphill", 2000], ["downhill", 7500]] as const) {
          equipment.place(ctx, { id, type: "builtin:panelboard-225-480@3", mark: id,
            level: "L1", at: { x: units.mm(x), y: units.mm(1000) } });
        }
        const options = { onlyRules: ["clearance-intrusion"], scope: "all" } as const;
        ctx.report("full", checks.clashes(ctx, options).map(f => [f.elementIds, f.message]));
        ctx.report("compact", checks.clashReport(ctx, { ...options, detail: "compact" }).findings?.map(f => [f.elementIds, f.message]));
      },
    });
    const slice = modelSliceSchema.parse(sliceModel(baseModel(), script.manifest.reads, [], serverProtocol().features, {}, { linkedSources }));
    const result = await runScript(script, { slice, values: {}, scriptHash: "linked-zone" });
    expect(result.kind).toBe("edits");
    if (result.kind !== "edits") return;
    for (const label of ["full", "compact"]) expect(result.report?.find(r => r.label === label)?.value).toEqual([
      [["uphill"], expect.stringMatching(/^Linked bounds overlap .*Verify in section.*Slope/)],
    ]);
  });

  it("uses the linked slab height at a seat and still detects local movement in a script slice", async () => {
    const linkedSources: LinkedSurfaceSource[] = [{ modelId: "structure", label: "Structure", elements: [{
      globalId: "deck", name: "Slope", kind: "slab", ifcClass: "IfcSlab",
      box: [0, 0, 1500, 4000, 4000, 2500],
      trianglesMm: [0,0,1500, 4000,0,2500, 4000,4000,2500, 0,0,1500, 4000,4000,2500, 0,4000,1500],
    }] }];
    const script = defineScript({
      kind: "layout", reads: { all: true, linked: true }, parameters: {},
      run(ctx) {
        const { mm } = units;
        const definition = parts.part("Sample", { type: "Unit", category: "mechanical_equipment" })
          .box({ length: mm(500), width: mm(500), height: mm(400) }).build();
        ctx.edit({ type: "save_part_types", types: [{ typeId: "test.unit", definition }] });
        for (const [id, x] of [["seated", 2000], ["moved", 3000]] as const) {
          equipment.place(ctx, { id, level: "L1", type: "test.unit", mark: id, at: { x: mm(x), y: mm(1000) }, height: mm(2000) });
          ctx.edit({ type: "set_part_host", ids: [id], host: {
            kind: "linked", referenceId: "structure", globalId: "deck", surface: "roof", name: "Slope", topMm: 2000,
          } });
        }
        const options = { onlyRules: ["floating-equipment"], scope: "all" } as const;
        ctx.report("seats", checks.clashes(ctx, options).map(f => f.elementIds));
        ctx.report("local", checks.clashes(ctx, { ...options, includeLinked: false }).length);
      },
    });
    const slice = sliceModel(baseModel(), script.manifest.reads, [], serverProtocol().features, {}, { linkedSources });
    const result = await runScript(script, { slice, values: {}, scriptHash: "linked-seat" });
    expect(result.kind).toBe("edits");
    if (result.kind !== "edits") return;
    expect(result.report?.find(r => r.label === "seats")?.value).toEqual([["moved"]]);
    expect(result.report?.find(r => r.label === "local")?.value).toBe(0);
  });

  it("checks the swept service against linked deck faces, including drops, lateral offsets and bounds-only links", async () => {
    // Two pitched faces at z = 1500 + x/4 over a 4 m square. The same bounding
    // box also covers a low duct and a high drop that both miss the slope.
    const face = {
      globalId: "slope", name: "Slope", ifcClass: "IfcRoof", kind: "roof",
      box: [0, 0, 1500, 4000, 4000, 2500] as const,
      trianglesMm: [0,0,1500, 4000,0,2500, 4000,4000,2500, 0,0,1500, 4000,4000,2500, 0,4000,1500],
    };
    const linkedSources: LinkedSurfaceSource[] = [{ modelId: "building", label: "Test", elements: [
      face,
      // Repeat the drop against a flat surface and a sheet with a 2 mm rise.
      // Neither box is deep enough to qualify as a solid overlap. Both faces
      // pass through the core of the duct, far from either end.
      ...[0, 2].map(rise => ({
        globalId: "deck-" + rise, name: "Deck", ifcClass: "IfcSlab", kind: "slab",
        box: [1500, 1500, 2100, 2500, 2500, 2100 + rise] as const,
        trianglesMm: [1500,1500,2100, 2500,1500,2100 + rise, 2000,2500,2100],
      })),
      { globalId: "bounds", name: "Slab", ifcClass: "IfcSlab", kind: "slab", box: [5000, 0, 1700, 9000, 4000, 1900] },
    ] }];
    const script = defineScript({
      kind: "layout", reads: { all: true, linked: true }, parameters: {},
      run(ctx) {
        const { mm } = units;
        for (const [id, x, y, z, x2, z2] of [
          ["drop", 2000, 2000, 3000, 2000, 1000],
          ["offset", 500, 600, 3000, 500, 2200],
          ["low", 2800, 1100, 1700, 4500, 1700],
          ["cross", 300, 2800, 1850, 3700, 1850],
          ["fallback", 6200, 3500, 3000, 6200, 1000],
        ] as const) {
          routes.along(ctx, {
            id, level: "L1", domain: "duct", size: routes.rect(mm(200), mm(160)), height: mm(z),
            system: { id: "air", kind: "supply_air", name: "Supply" },
            points: [{ x: mm(x), y: mm(y), height: mm(z) }, { x: mm(x2), y: mm(y), height: mm(z2) }],
          });
        }
        const options = { types: ["hard"], scope: "all", detail: "compact" } as const;
        ctx.report("linked", checks.clashReport(ctx, options));
        ctx.report("no-clearance", checks.clashReport(ctx, { ...options, structureClearance: mm(0) }).total);
        ctx.report("soft", checks.clashes(ctx, { ...options, types: ["soft"] }).filter(f =>
          f.linked?.some(link => link.globalId.startsWith("deck-"))).length);
        ctx.report("native", checks.clashReport(ctx, { ...options, includeLinked: false }).total);
      },
    });
    const slice = modelSliceSchema.parse(sliceModel(baseModel(), script.manifest.reads, [], serverProtocol().features, {}, { linkedSources }));
    const output = await runScript(script, { slice, values: {}, scriptHash: "service-crossings" });
    if (output.kind !== "edits") throw new Error("Expected a preview");
    expect(output.report?.find(r => r.label === "native")?.value).toBe(0);
    const report = output.report?.find(r => r.label === "linked")?.value as ClashReport;
    expect(output.report?.find(r => r.label === "no-clearance")?.value).toBe(5);
    expect(output.report?.find(r => r.label === "soft")?.value).toBe(0);
    const findings = report.findings as readonly CompactClashFinding[];
    expect(findings.map(f => [f.elementIds[0], f.linked?.[0]?.globalId]).sort()).toEqual([
      ["cross-s1", "slope"], ["drop-s1", "deck-0"], ["drop-s1", "deck-2"], ["drop-s1", "slope"], ["fallback-s1", "bounds"],
    ]);
    for (const f of findings) expect(f.message).toMatch(f.linked?.[0]?.globalId === "bounds" ? /linked bounds/i : /mesh face/i);
  });

  it("detects multi-trade clash-hard, clash-soft, and clearance-intrusion against linked IFC wall, beam, column, and slab, and respects includeLinked: false", async () => {
    const model = baseModel();
    const script = defineScript({
      kind: "layout",
      reads: { levels: true, linked: true },
      parameters: {},
      run(ctx) {
        // 1. Plumbing pipe passing straight through linked IFC wall -> clash-hard
        routes.along(ctx, {
          level: "L1",
          domain: "pipe",
          size: routes.pipe(units.in(2), "copper"),
          system: { id: "sys-dcw", kind: "domestic_cold_water", name: "Domestic Cold Water" },
          height: units.mm(2600),
          points: [
            { x: units.mm(1000), y: units.mm(4000) },
            { x: units.mm(5500), y: units.mm(4000) },
          ],
        });

        // 2. Plumbing pipe routed horizontally through linked IFC Level 2 slab -> clash-hard
        routes.along(ctx, {
          level: "L1",
          domain: "pipe",
          size: routes.pipe(units.in(2), "copper"),
          system: { id: "sys-dhw", kind: "domestic_hot_water", name: "Domestic Hot Water" },
          height: units.mm(3480),
          points: [
            { x: units.mm(8000), y: units.mm(2000) },
            { x: units.mm(10000), y: units.mm(2000) },
          ],
        });

        // 3. Electrical conduit 22 mm below linked IFC beam soffit (within 2" structure clearance) -> clash-soft
        routes.along(ctx, {
          level: "L1",
          domain: "conduit",
          size: routes.conduit(units.in(2), "emt"),
          system: { id: "sys-pwr", kind: "power", name: "Power Conduit 1" },
          height: units.mm(2850),
          points: [
            { x: units.mm(5000), y: units.mm(6000) },
            { x: units.mm(7500), y: units.mm(6000) },
          ],
        });

        // 4. Electrical panelboard whose NEC 110.26 working clearance is intruded by linked IFC column -> clearance-intrusion
        equipment.place(ctx, {
          level: "L1",
          type: "builtin:panelboard-225-480@3",
          at: { x: units.mm(2000), y: units.mm(1000) },
          mark: "HP-1",
        });

        const defaultClashes = checks.clashes(ctx, {
          types: ["hard", "soft", "clearance"],
          scope: "all",
        });
        const compactWithLinked = checks.clashReport(ctx, {
          types: ["hard", "soft", "clearance"],
          scope: "all",
          detail: "compact",
          maxFindings: 50,
        });
        const suppressedReport = checks.clashReport(ctx, {
          types: ["hard", "soft", "clearance"],
          scope: "all",
          includeLinked: false,
          detail: "compact",
          maxFindings: 50,
        });

        ctx.report("default_clashes", defaultClashes);
        ctx.report("compact_with_linked", compactWithLinked);
        ctx.report("suppressed_report", suppressedReport);
      },
    });

    const slice = modelSliceSchema.parse(
      sliceModel(model, script.manifest.reads, [], [], {}, { linkedSources: SYNTHETIC_LINKED_SOURCES }),
    );
    const output = await runScript(script, { slice, values: {}, scriptHash: "linked-clash-multi-trade" });
    expect(output.kind).toBe("edits");
    if (output.kind !== "edits") return;

    const defaultClashes = output.report?.find((r) => r.label === "default_clashes")?.value as readonly Finding[];
    const compactWithLinked = output.report?.find((r) => r.label === "compact_with_linked")?.value as ClashReport;
    const suppressedReport = output.report?.find((r) => r.label === "suppressed_report")?.value as ClashReport;

    // Verify full Finding[] from checks.clashes includes all three rule kinds and all four linked IFC obstacles.
    expect(defaultClashes.some((f) => f.rule === "clash-hard" && f.linked?.some((l) => l.globalId === "ifc-wall-1"))).toBe(true);
    expect(defaultClashes.some((f) => f.rule === "clash-hard" && f.linked?.some((l) => l.globalId === "ifc-slab-2"))).toBe(true);
    expect(defaultClashes.some((f) => f.rule === "clash-soft" && f.linked?.some((l) => l.globalId === "ifc-beam-1"))).toBe(true);
    expect(
      defaultClashes.some((f) => f.rule === "clearance-intrusion" && f.linked?.some((l) => l.globalId === "ifc-col-1")),
    ).toBe(true);

    // Verify compact ClashReport preserves linked refs and honest coverage metadata.
    expect(compactWithLinked.include_linked).toBe(true);
    expect(compactWithLinked.linked_models).toBe(1);
    expect(compactWithLinked.total).toBeGreaterThanOrEqual(4);
    const compactFindings = (compactWithLinked.findings ?? []) as readonly CompactClashFinding[];
    expect(
      compactFindings.some(
        (f) =>
          f.rule === "clash-hard" &&
          f.linked?.some((l) => l.modelId === "ifc-shell-01" && l.globalId === "ifc-wall-1" && l.ifcClass === "IfcWallStandardCase"),
      ),
    ).toBe(true);
    expect(
      compactFindings.some(
        (f) => f.rule === "clash-soft" && f.linked?.some((l) => l.globalId === "ifc-beam-1" && l.ifcClass === "IfcBeam"),
      ),
    ).toBe(true);
    expect(
      compactFindings.some(
        (f) => f.rule === "clearance-intrusion" && f.linked?.some((l) => l.globalId === "ifc-col-1" && l.ifcClass === "IfcColumn"),
      ),
    ).toBe(true);

    // Verify includeLinked: false suppresses all linked clashes cleanly.
    expect(suppressedReport.include_linked).toBe(false);
    expect(suppressedReport.linked_models).toBe(0);
    expect(suppressedReport.total).toBe(0);
    expect(suppressedReport.findings).toEqual([]);

    // Verify automatic self-clash guard remains native-only (does not flag linked obstacles).
    let after = model;
    const touched = new Set<string>();
    for (const batch of output.batches) {
      const res = executeCommand(after, batch, { actorId: "test-self-clash" });
      expect(res.ok).toBe(true);
      if (res.ok) {
        after = res.model;
        for (const id of res.changedIds) touched.add(id);
      }
    }
    const selfReport = evaluateSelfClashesOnModel(after, [...touched]);
    expect(selfReport.evaluated).toBe(true);
    expect(selfReport.total).toBe(0);
  });

  it("keeps linked coverage alongside a level warning at every detail setting (#870)", () => {
    const model = baseModel();
    for (const detail of ["summary", "compact", "full"] as const) {
      const options = { scope: "all", detail } as const;
      const whole = evaluateClashReport(model, options, [], model, SYNTHETIC_LINKED_SOURCES);
      expect(whole).toMatchObject({ include_linked: true, linked_models: 1 });
      expect(whole).not.toHaveProperty("warning");
      const scoped = evaluateClashReport(model, { ...options, level: "L1" }, [], model, SYNTHETIC_LINKED_SOURCES);
      expect(scoped).toEqual({ ...whole, warning: expect.stringContaining("limited to a level or zone") });
    }
  });

  it("documents linked clash options and discovery topics in reference search and kitDeclarations()", () => {
    const hits = searchReference("linked ifc clash", 10);
    const names = hits.map((h) => h.name);
    expect(names).toEqual(expect.arrayContaining(["checks.clashes", "checks.clashReport"]));

    const dts = kitDeclarations();
    expect(dts).toContain("readonly includeLinked?: boolean;");
    expect(dts).toContain("readonly include_linked?: boolean;");
    expect(dts).toContain("readonly linked_models?: number;");
    expect(dts).toContain("export interface CompactClashFinding");
    expect(dts).toContain("readonly linked?: readonly LinkedRef[];");
  });

  it("scales linearly O(N) from 500 to 2,000 linked IFC obstacles", () => {
    // Build a synthetic model with 10 spaced native pipes.
    let model = baseModel();
    for (let i = 0; i < 10; i++) {
      const y = i * 4000;
      const res = executeCommand(
        model,
        {
          type: "route_run",
          idPrefix: `pipe-scale-${i}`,
          levelId: "L1",
          domain: "pipe",
          size: routes.pipe(units.in(2), "copper"),
          elevationMm: 2600,
          system: { id: "sys-scale", kind: "domestic_cold_water", name: "Scale DCW" },
          points: [
            { x: 0, y },
            { x: 10_000, y },
          ],
        },
        { actorId: "scale-bench" },
      );
      expect(res.ok).toBe(true);
      if (res.ok) model = res.model;
    }

    const makeLinked = (count: number): readonly LinkedSurfaceSource[] => {
      const elements: LinkedSurfaceElement[] = [];
      const cols = 50;
      for (let i = 0; i < count; i++) {
        const cx = (i % cols) * 3000;
        const cy = Math.floor(i / cols) * 3000;
        elements.push({
          globalId: `scale-col-${i}`,
          name: `Column ${i}`,
          ifcClass: "IfcColumn",
          kind: "column",
          storey: "Level 1",
          box: [cx + 500, cy + 500, 0, cx + 800, cy + 800, 3600],
        });
      }
      return [{ modelId: `scale-ifc-${count}`, label: "Scale.ifc", discipline: "structure", elements }];
    };

    const linked500 = makeLinked(500);
    const linked2000 = makeLinked(2000);

    // Warm up JIT.
    evaluateClashReport(model, { types: ["hard", "soft"], scope: "all", detail: "summary" }, [], model, linked500);

    const t0 = performance.now();
    const r500 = evaluateClashReport(model, { types: ["hard", "soft"], scope: "all", detail: "summary" }, [], model, linked500);
    const ms500 = performance.now() - t0;

    const t1 = performance.now();
    const r2000 = evaluateClashReport(model, { types: ["hard", "soft"], scope: "all", detail: "summary" }, [], model, linked2000);
    const ms2000 = performance.now() - t1;

    expect(r500.include_linked).toBe(true);
    expect(r500.linked_models).toBe(1);
    expect(r2000.include_linked).toBe(true);
    expect(r2000.linked_models).toBe(1);
    // 4x input size must remain linear (far below 16x quadratic growth) and fast.
    expect(ms2000).toBeLessThan(Math.max(ms500 * 10, 500));
  });
});
