/**
 * @jest-environment node
 *
 * Wave 9 #837 Electrical Depth:
 * 1. Compact & multi-sheet radial one-line diagrams for 55-node multifamily services
 *    (`CONT. ON SHEET <N>` / `CONT. FROM SHEET <N>`, dashed continuation arrows, auto-compact).
 * 2. Meter-stack horizontal bus recognition in `electricalDiagramGraph` & `oneLineSpecFromModel`.
 * 3. Type SER / SEU service-entrance cable routing (NEC 2023 §338) & NEC bend-radius /
 *    unlisted-size lint (`conduit-bend-radius`, `conduit-size-unlisted`).
 * 4. Multi-primitive cabinet geometry (`PANEL`, `CABINET`, `SWBD_SECTIONS`, AABB delta <= 10 mm)
 *    and 4-gang / 6-gang meter-stack part types (`builtin:meter-stack-4gang-208@1`,
 *    `builtin:meter-stack-6gang-208@1`).
 */
import {
  CONDUIT_TYPES,
  DEFAULT_SETTINGS,
  asElementId,
  asRevision,
  builtinPartType,
  builtinPartTypes,
  diagramHintsSchema,
  evaluateDiagram,
  executeCommand,
  layoutOneLine,
  localBounds,
  partTypeIssues,
  resolveGeometry,
  withUpgradePolicy,
  type Command,
  type ModelState,
  type PartInstance,
  type RunFitting,
  type RunSegment,
  type RunSize,
  type ViewElement,
} from "@permitzip/bim-kernel";
import { PackSet, withPackSet } from "@permitzip/bim-kernel/packs";
import { FIRST_PARTY_ADDONS } from "@permitzip/bim-first-party";
import { DEFAULT_LINT_CONFIG, LintEngine } from "@permitzip/bim-lint";
import {
  CONDUIT_FITTINGS,
  ELECTRICAL_LINT_RULES,
  ELECTRICAL_SCRIPT_READS,
  checkOneLineSpec,
  conduitBendRadiusIssue,
  conduitOutsideDiameterMm,
  conduitProduct,
  conduitSizeIssue,
  electricalDiagramGraph,
  layoutRadialOneLine,
  oneLineKindOf,
  oneLineSpecFromModel,
  oneLineSpecSchema,
  racewayMinBendRadiusMm,
  splitOneLineSpec,
  type ElectricalOneLineNode,
  type ElectricalOneLineSpec,
} from "../src";

const IN = 25.4;
const FT = 304.8;
const ALL = PackSet.create(FIRST_PARTY_ADDONS);
const POWER = { id: "sys-pw", kind: "power" as const, name: "Power" };

function runCmd(model: ModelState, command: Command): ModelState {
  const res = withPackSet(ALL, () => withUpgradePolicy(() => true, () => executeCommand(model, command)));
  if (!res.ok) throw new Error(`Command ${command.type} failed: ${res.error.code} — ${res.error.message}`);
  return res.model;
}

function emptySite(): ModelState {
  const base: ModelState = { modelId: "w9-837", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  return runCmd(base, { type: "create_level", levelId: "lvl-1", name: "Level 1", elevationMm: 0 });
}

function multifamilySpec(tenantCount = 52): ElectricalOneLineSpec {
  const tenants: ElectricalOneLineNode[] = Array.from({ length: tenantCount }, (_, i) => {
    const unit = 101 + i;
    return {
      id: `unit_${unit}`,
      kind: "panelboard",
      name: `UNIT ${unit}`,
      ratings: ["125A BUS 125A MCB", "120/208V 1PH 3W"],
      feeder: { device: "breaker", device_label: "125A/2P", conductors: "3#1 AL SER" },
    };
  });
  return {
    title: "MULTIFAMILY SERVICE ONE-LINE DIAGRAM",
    roots: [
      {
        id: "util",
        kind: "utility",
        name: "UTILITY",
        ratings: ["120/208V 3PH 4W"],
        children: [
          {
            id: "ct_meter",
            kind: "ct_cabinet",
            name: "CT / METER",
            ratings: ["1600A"],
            children: [
              {
                id: "mdp",
                kind: "switchboard",
                name: "MDP",
                ratings: ["1600A BUS 1600A MCB", "120/208V 3PH 4W", "65 kAIC"],
                main: { device: "breaker", label: "1600A/3P" },
                children: tenants,
              },
            ],
          },
        ],
      },
    ],
  };
}

describe("Wave 9 #837 — compact & multi-sheet SLD for 55-node multifamily services", () => {
  it("validates 55-node multifamily spec (>40 bus children) and compacts width cleanly", () => {
    const spec = multifamilySpec(52); // 1 utility + 1 CT + 1 MDP + 52 tenants = 55 nodes
    expect(oneLineSpecSchema.safeParse(spec).success).toBe(true);
    expect(checkOneLineSpec(spec)).toBeNull();

    const std = withPackSet(ALL, () => layoutRadialOneLine(spec));
    const compact = withPackSet(ALL, () => layoutRadialOneLine(spec, { compact: true }));
    const autoCompact = withPackSet(ALL, () => layoutRadialOneLine(spec, { maxWidthMm: 820 }));

    const stdW = std.extent.max.x - std.extent.min.x;
    const compactW = compact.extent.max.x - compact.extent.min.x;
    const autoW = autoCompact.extent.max.x - autoCompact.extent.min.x;

    expect(compactW).toBeLessThan(stdW * 0.72);
    expect(autoW).toBeCloseTo(compactW, 2);
  });

  it("splits wide multifamily bus deterministically across sheets with CONT. ON / CONT. FROM stubs and dashed arrows", () => {
    const spec = multifamilySpec(52);
    const sheetNumbers = ["E-601", "E-602", "E-603"];
    const first = splitOneLineSpec(spec, { sheetCount: 3, sheetNumbers, compact: true });
    const second = splitOneLineSpec(spec, { sheetCount: 3, sheetNumbers, compact: true });
    expect(first).toEqual(second);
    expect(first).toHaveLength(3);
    expect(first.every((s) => s.splitBusId === "mdp")).toBe(true);

    // Every sheet spec is schema-valid and passes checkOneLineSpec.
    for (const s of first) {
      expect(oneLineSpecSchema.safeParse(s.spec).success).toBe(true);
      expect(checkOneLineSpec(s.spec)).toBeNull();
    }

    // All 52 tenant panels appear once across the 3 sheets with zero duplicates or drops.
    const seenTenants: string[] = [];
    const collect = (n: ElectricalOneLineNode) => {
      if (n.id.startsWith("unit_")) seenTenants.push(n.id);
      for (const c of n.children ?? []) collect(c);
    };
    for (const s of first) for (const r of s.spec.roots) collect(r);
    expect(seenTenants).toHaveLength(52);
    expect(new Set(seenTenants).size).toBe(52);

    // Continuation labels on sheets 1, 2, 3 via kernel layoutOneLine forwarding.
    const sheet1 = withPackSet(ALL, () => layoutOneLine(spec, { compact: true, sheetIndex: 1, sheetCount: 3, sheetNumbers }));
    const sheet2 = withPackSet(ALL, () => layoutOneLine(spec, { compact: true, sheetIndex: 2, sheetCount: 3, sheetNumbers }));
    const sheet3 = withPackSet(ALL, () => layoutOneLine(spec, { compact: true, sheetIndex: 3, sheetCount: 3, sheetNumbers }));

    const textsOf = (layout: ReturnType<typeof layoutOneLine>) =>
      layout.items.flatMap((it) => (it.shape === "text" ? it.lines.map((l) => l.text) : []));
    const hasDashedLine = (layout: ReturnType<typeof layoutOneLine>) =>
      layout.items.some((it) => (it.shape === "line" || it.shape === "polyline") && it.dashed === true);

    expect(textsOf(sheet1)).toContain("CONT. ON SHEET E-602");
    expect(textsOf(sheet1).some((t) => t.startsWith("CONT. FROM SHEET"))).toBe(false);
    expect(hasDashedLine(sheet1)).toBe(true);

    expect(textsOf(sheet2)).toContain("CONT. FROM SHEET E-601");
    expect(textsOf(sheet2)).toContain("CONT. ON SHEET E-603");
    expect(hasDashedLine(sheet2)).toBe(true);

    expect(textsOf(sheet3)).toContain("CONT. FROM SHEET E-602");
    expect(textsOf(sheet3).some((t) => t.startsWith("CONT. ON SHEET"))).toBe(false);
    expect(hasDashedLine(sheet3)).toBe(true);

    // Multi-sheet hints validate in kernel diagramHintsSchema.
    expect(
      diagramHintsSchema.safeParse({
        compact: true,
        maxWidthMm: 820,
        sheetIndex: 2,
        sheetCount: 3,
        sheetNumbers,
      }).success,
    ).toBe(true);
  });

  it("recognizes meter stacks as horizontal buses in electricalDiagramGraph, oneLineSpecFromModel, and evaluateDiagram", () => {
    const ms4 = withPackSet(ALL, () => builtinPartType("builtin:meter-stack-4gang-208@1"));
    const unitPanel = withPackSet(ALL, () => builtinPartType("builtin:panelboard-125-208-1ph@3"));
    expect(ms4).toBeDefined();
    expect(unitPanel).toBeDefined();

    let model = emptySite();
    model = runCmd(model, {
      type: "place_part",
      partId: "ms-1",
      typeId: ms4!.id,
      partType: ms4!.definition,
      levelId: "lvl-1",
      position: { x: 0, y: 0 },
      values: { panel_name: "MS-1" },
    });
    for (let i = 1; i <= 4; i++) {
      const pid = `u-${i}`;
      model = runCmd(model, {
        type: "place_part",
        partId: pid,
        typeId: unitPanel!.id,
        partType: unitPanel!.definition,
        levelId: "lvl-1",
        position: { x: i * 1000, y: 0 },
        values: { panel_name: `U10${i}` },
      });
      model = runCmd(model, {
        type: "create_service_link",
        linkId: `fdr-${i}`,
        sourceId: "ms-1",
        members: [{ elementId: pid }],
        electrical: { ratingA: 125 },
      });
    }

    const msPart = model.elements["ms-1"] as PartInstance;
    expect(withPackSet(ALL, () => oneLineKindOf(model.elements, msPart, null))).toBe("switchboard");

    const graph = withPackSet(ALL, () => electricalDiagramGraph(model.elements));
    expect(graph.roots).toHaveLength(1);
    expect(graph.roots[0]?.kind).toBe("switchboard");
    expect(graph.roots[0]?.children).toHaveLength(4);

    // Evaluate multi-sheet live diagram directly through kernel evaluateDiagram.
    const view: Pick<ViewElement, "id" | "props"> = {
      id: asElementId("v-sld-2"),
      props: {
        diagram: {
          kind: "one_line",
          hints: { compact: true, sheetIndex: 2, sheetCount: 2, sheetNumbers: ["E-601", "E-602"] },
        },
      },
    };
    const evaluated = withPackSet(ALL, () => evaluateDiagram(model.elements, view, "imperial"));
    expect(evaluated).not.toBeNull();
    const hasHeavyHorizontalBus = evaluated!.items.some(
      (it) => it.shape === "line" && it.lineStyle?.weight === "heavy" && it.points.length === 2 && Math.abs(it.points[0]!.y - it.points[1]!.y) < 0.2,
    );
    const evaluatedTexts = evaluated!.items.flatMap((it) =>
      it.shape === "text" ? (it.note?.paragraphs ?? []).map((p) => p.runs.map((r) => r.text).join("")) : [],
    );
    expect(hasHeavyHorizontalBus).toBe(true);
    expect(evaluatedTexts).toContain("CONT. FROM SHEET E-601");

    // Also verify oneLineSpecFromModel recognizes "Meter stack" as a switchboard bus.
    const modelSpec = withPackSet(ALL, () => oneLineSpecFromModel(model));
    expect(modelSpec.kindsFromNames.find((k) => k.name === "MS-1")?.kind).toBe("switchboard");
  });
});

describe("Wave 9 #837 — SER/SEU cable routing & NEC conduit bend-radius lint", () => {
  it("keeps SER and SEU bend radii unknown without verified cable dimensions", () => {
    expect(CONDUIT_TYPES).toEqual(["emt", "rmc", "imc", "pvc", "fmc", "ser", "seu"]);

    for (const t of ["ser", "seu"] as const) {
      const prod = conduitProduct(t);
      expect(prod).toMatchObject({ type: t, article: "338", minInches: 0.75, maxInches: 3, ductBank: false, isCable: true, minBendMultiple: 5.5 });
      expect(conduitOutsideDiameterMm({ shape: "conduit", tradeSizeMm: 1 * IN, conduitType: t })).toBeNull();
      expect(conduitSizeIssue({ shape: "conduit", tradeSizeMm: 0.5 * IN, conduitType: t })).toMatch(/3\/4" to 3"/);
      expect(conduitSizeIssue({ shape: "conduit", tradeSizeMm: 1 * IN, conduitType: t })).toBeNull();
    }
    expect(conduitOutsideDiameterMm({ shape: "conduit", tradeSizeMm: 1 * IN, conduitType: "fmc" })).toBeNull();

    // NEC 2023 Ch. 9 Table 2: 2" EMT (other bends) = 12" = 304.8 mm centerline.
    expect(racewayMinBendRadiusMm({ shape: "conduit", tradeSizeMm: 2 * IN, conduitType: "emt" }, "other")).toBeCloseTo(304.8, 3);
    // FMC is a raceway. Missing OD must not disable its trade-size table lookup.
    expect(racewayMinBendRadiusMm({ shape: "conduit", tradeSizeMm: IN, conduitType: "fmc" })).toBeCloseTo(6 * IN, 3);
  });

  it("routes straight cable but refuses an unverifiable bend even with an explicit radius ratio", () => {
    for (const conduitType of ["ser", "seu"] as const) {
      const size: RunSize = { shape: "conduit", tradeSizeMm: IN, conduitType };
      expect(racewayMinBendRadiusMm(size)).toBeNull();
      expect(conduitBendRadiusIssue(size, { r_over_w: 5.5 })).toMatch(/verified cable outside diameter.*NEC 2023 §338\.24/);
      expect(conduitBendRadiusIssue(size, { r_over_w: 40 })).toMatch(/verified cable outside diameter/);
      const straight: Extract<Command, { type: "route_run" }> = {
        type: "route_run",
        idPrefix: conduitType,
        levelId: "lvl-1",
        domain: "conduit",
        size,
        system: POWER,
        elevationMm: 9 * FT,
        points: [{ x: 0, y: 0 }, { x: 15 * FT, y: 0 }],
      };
      const model = runCmd(emptySite(), straight);
      expect(Object.values(model.elements).filter((el) => el.kind === "run_segment")).toHaveLength(1);
      const bend = withPackSet(ALL, () =>
        executeCommand(emptySite(), { ...straight, points: [...straight.points, { x: 15 * FT, y: 10 * FT }] }),
      );
      expect(bend.ok).toBe(false);
      if (!bend.ok) {
        expect(bend.error.code).toBe("profile_incompatible");
        expect(bend.error.message).toMatch(/verified cable outside diameter/);
      }
    }
  });

  it("checks existing SE cable bends on swap and preserves the raceway-only 360° limit", () => {
    const ser1: RunSize = { shape: "conduit", tradeSizeMm: IN, conduitType: "ser" };
    const emt2: RunSize = { shape: "conduit", tradeSizeMm: 2 * IN, conduitType: "emt" };
    expect(conduitBendRadiusIssue(emt2, { r_over_w: 4 })).toBe('2" EMT bend radius 8" is below minimum 12" per NEC 2023 Ch. 9 Table 2');
    expect(conduitBendRadiusIssue(emt2, { r_over_w: 4 }, "metric")).toBe(
      "EMT (metric designator 53) bend radius 203.2 mm is below minimum 304.8 mm per NEC 2023 Ch. 9 Table 2",
    );

    // Dedicated SE cable bend family carries no raceway-only 360° pull-box runTurnLimit.
    const cableRow = CONDUIT_FITTINGS.find((r) => r.family.id === "conduit.cable_bend");
    expect(cableRow).toBeDefined();
    expect(cableRow?.runTurnLimit).toBeUndefined();

    // (a) swap_fitting with undersized { r_over_w: 1 } on a 2" EMT elbow is refused at edit time citing NEC Ch. 9 Table 2.
    const emtModel = runCmd(emptySite(), {
      type: "route_run",
      idPrefix: "emt2",
      levelId: "lvl-1",
      domain: "conduit",
      size: emt2,
      system: POWER,
      elevationMm: 9 * FT,
      points: [
        { x: 0, y: 0 },
        { x: 20 * FT, y: 0 },
        { x: 20 * FT, y: 10 * FT },
      ],
    });
    const emtElbow = Object.values(emtModel.elements).find((e): e is RunFitting => e.kind === "run_fitting" && e.fittingType === "elbow")!;
    const emtSwap = withPackSet(ALL, () =>
      executeCommand(emtModel, { type: "swap_fitting", fittingId: emtElbow.id, family: "conduit.bend", params: { r_over_w: 1 } }),
    );
    expect(emtSwap.ok).toBe(false);
    if (!emtSwap.ok) {
      expect(emtSwap.error.code).toBe("profile_incompatible");
      expect(emtSwap.error.message).toContain('2" EMT bend radius 2" is below minimum 12" per NEC 2023 Ch. 9 Table 2');
    }

    // A saved cable bend may predate the diameter check. Both families must reject it.
    const legacyElbow: RunFitting = { ...emtElbow, ports: emtElbow.ports.map((port) => ({ ...port, size: ser1 })) };
    const legacy = { ...emtModel, elements: { ...emtModel.elements, [legacyElbow.id]: legacyElbow } };
    for (const family of ["conduit.bend", "conduit.cable_bend"]) {
      const serSwap = withPackSet(ALL, () =>
        executeCommand(legacy, { type: "swap_fitting", fittingId: legacyElbow.id, family, params: { r_over_w: 5.5 } }),
      );
      expect(serSwap.ok).toBe(false);
      if (!serSwap.ok) {
        expect(serSwap.error.code).toBe("profile_incompatible");
        expect(serSwap.error.message).toMatch(/verified cable outside diameter.*NEC 2023 §338\.24/);
      }
    }

    // Test the turn-limit policy separately from bend placement, which requires a verified OD.
    const turnLimit = CONDUIT_FITTINGS.find((row) => row.family.id === "conduit.bend")?.runTurnLimit;
    expect(turnLimit?.appliesTo?.(ser1)).toBe(false);
    expect(turnLimit?.appliesTo?.({ ...ser1, conduitType: "seu" })).toBe(false);
    expect(turnLimit?.appliesTo?.(emt2)).toBe(true);
    const pts450 = [
      [0, 0],
      [20, 0],
      [20, 20],
      [0, 20],
      [0, 5],
      [10, 5],
      [10, 15],
    ].map(([x, y]) => ({ x: (x ?? 0) * FT, y: (y ?? 0) * FT }));

    const emt450 = withPackSet(ALL, () =>
      executeCommand(emptySite(), {
        type: "route_run",
        idPrefix: "emt450",
        levelId: "lvl-1",
        domain: "conduit",
        size: emt2,
        system: POWER,
        elevationMm: 9 * FT,
        points: pts450,
      }),
    );
    expect(emt450.ok).toBe(false);
    if (!emt450.ok) {
      expect(emt450.error.message).toMatch(/turns 450° in all, more than 360°.*pull box/);
    }
  });

  it("reports the pull-point angle limit only for raceways, including in mixed catalogs", () => {
    const read = ELECTRICAL_SCRIPT_READS.find((r) => r.id === "electrical.conduit_products")!;
    const site = emptySite();
    for (const type of ["ser", "seu"]) {
      expect(read.run(site, { type })).toMatchObject({
        maxBendsDeg: null,
        source: expect.stringContaining("360° raceway limit does not apply"),
        products: [{ type, maxBendsDeg: null }],
      });
    }
    const emt = { type: "emt", maxBendsDeg: 360 };
    expect(read.run(site, { type: "emt" })).toMatchObject({ maxBendsDeg: 360, products: [emt] });
    expect(read.run(site, {})).toMatchObject({
      maxBendsDeg: 360,
      source: expect.stringContaining("360° limit applies only to raceways"),
      products: expect.arrayContaining([
        expect.objectContaining(emt),
        expect.objectContaining({ type: "ser", maxBendsDeg: null }),
        expect.objectContaining({ type: "seu", maxBendsDeg: null }),
      ]),
    });
  });

  it("electrical.conduit_products script read returns Ch. 9 Table 2 radii for EMT and null radii for SER/SEU without outside diameters", () => {
    const read = ELECTRICAL_SCRIPT_READS.find((r) => r.id === "electrical.conduit_products");
    expect(read).toBeDefined();

    interface ConduitReadPayload {
      readonly products: readonly {
        readonly type: string;
        readonly bendRadiusSource?: string;
        readonly sizes: readonly {
          readonly inches: number;
          readonly bendRadiusMm: { readonly oneShot: number | null; readonly other: number | null };
        }[];
      }[];
      readonly source: string;
    }

    const site = emptySite();
    const emtRes = read!.run(site, { type: "emt" }) as ConduitReadPayload;
    expect(emtRes.products).toHaveLength(1);
    expect(emtRes.products[0]?.bendRadiusSource).toBe("NEC 2023 Ch. 9 Table 2");
    expect(emtRes.source).toMatch(/Chapter 9 Table 2/);
    expect(emtRes.source).not.toMatch(/§338\.24/);
    const emt2Row = emtRes.products[0]?.sizes.find((s) => s.inches === 2);
    expect(emt2Row?.bendRadiusMm).toEqual({ oneShot: 241.3, other: 304.8 });

    for (const cableType of ["ser", "seu"] as const) {
      const cableRes = read!.run(site, { type: cableType }) as ConduitReadPayload;
      expect(cableRes.products).toHaveLength(1);
      expect(cableRes.products[0]?.bendRadiusSource).toBe("NEC 2023 §338.24");
      expect(cableRes.source).toMatch(/NEC 2023 §338\.24/);
      expect(cableRes.source).not.toMatch(/Chapter 9 Table 2/);
      expect(cableRes.source).toContain("Bend radii are unknown without a verified cable outside diameter");
      const row1 = cableRes.products[0]?.sizes.find((s) => s.inches === 1);
      const row2 = cableRes.products[0]?.sizes.find((s) => s.inches === 2);
      expect(row1?.bendRadiusMm).toEqual({ oneShot: null, other: null });
      expect(row2?.bendRadiusMm).toEqual({ oneShot: null, other: null });
    }
  });

  it("emits conduit-bend-radius errors (2\" EMT & 1\" SER) and conduit-size-unlisted warnings via ELECTRICAL_LINT_RULES", () => {
    const emt2: RunSize = { shape: "conduit", tradeSizeMm: 2 * IN, conduitType: "emt" };
    const ser1: RunSize = { shape: "conduit", tradeSizeMm: 1 * IN, conduitType: "ser" };

    const m = runCmd(emptySite(), {
      type: "route_run",
      idPrefix: "emt2",
      levelId: "lvl-1",
      domain: "conduit",
      size: emt2,
      system: POWER,
      elevationMm: 9 * FT,
      points: [
        { x: 0, y: 0 },
        { x: 20 * FT, y: 0 },
        { x: 20 * FT, y: 10 * FT },
      ],
    });

    const runLint = (model: ModelState) =>
      withPackSet(ALL, () => {
        const engine = new LintEngine([...ELECTRICAL_LINT_RULES]);
        engine.build(model, []);
        return engine.check({ config: { ...DEFAULT_LINT_CONFIG, max_findings: 50 } });
      });

    // Compliant freshly-routed bends pass with zero conduit-bend-radius findings.
    expect(runLint(m).filter((f) => f.rule === "conduit-bend-radius")).toHaveLength(0);

    // Tighten the EMT elbow and inject a saved nominal SER bend plus an unlisted EMT segment.
    const elbows = Object.values(m.elements).filter((e): e is RunFitting => e.kind === "run_fitting" && e.fittingType === "elbow");
    const emtElbow = elbows.find((e) => e.ports[0]?.size.shape === "conduit" && e.ports[0].size.conduitType === "emt")!;
    const serElbow: RunFitting = {
      ...emtElbow,
      id: asElementId("saved-ser-bend"),
      ports: emtElbow.ports.map((port) => ({ ...port, size: ser1 })),
      params: { r_over_w: 5.5 },
    };
    const firstSeg = Object.values(m.elements).find((e): e is RunSegment => e.kind === "run_segment")!;

    const badModel: ModelState = {
      ...m,
      elements: {
        ...m.elements,
        [emtElbow.id]: { ...emtElbow, params: { ...(emtElbow.params ?? {}), r_over_w: 4 } }, // 8" = 203.2 mm < 12" (304.8 mm)
        [serElbow.id]: serElbow,
        "seg-bad-size": {
          ...firstSeg,
          id: asElementId("seg-bad-size"),
          size: { shape: "conduit", tradeSizeMm: 6 * IN, conduitType: "emt" },
          links: {},
        },
      },
    };

    const findings = runLint(badModel);
    const bendErrors = findings.filter((f) => f.rule === "conduit-bend-radius");
    expect(bendErrors).toHaveLength(2);
    expect(bendErrors.every((f) => f.severity === "error")).toBe(true);

    const emtFinding = bendErrors.find((f) => f.elementIds.includes(emtElbow.id));
    expect(emtFinding?.message).toBe('2" EMT bend radius 8" is below minimum 12" per NEC 2023 Ch. 9 Table 2');
    expect(emtFinding?.fix?.tool).toBe("bim_run_script");
    expect(emtFinding?.fix?.hint).toBe('swap_fitting with r_over_w >= 6 (12" per NEC 2023 Ch. 9 Table 2)');

    const metricFinding = runLint({ ...badModel, settings: { ...badModel.settings, unitSystem: "metric" } })
      .find((f) => f.rule === "conduit-bend-radius" && f.elementIds.includes(emtElbow.id));
    expect(metricFinding?.message).toBe("EMT (metric designator 53) bend radius 203.2 mm is below minimum 304.8 mm per NEC 2023 Ch. 9 Table 2");
    expect(metricFinding?.fix?.hint).toBe("swap_fitting with r_over_w >= 6 (304.8 mm per NEC 2023 Ch. 9 Table 2)");

    const serFinding = bendErrors.find((f) => f.elementIds.includes(serElbow.id));
    expect(serFinding?.message).toMatch(/cannot be verified without the cable outside diameter/);
    expect(serFinding?.message).toMatch(/NEC 2023 §338\.24/);
    expect(serFinding?.fix).toBeUndefined();

    const sizeWarnings = findings.filter((f) => f.rule === "conduit-size-unlisted");
    expect(sizeWarnings).toHaveLength(1);
    expect(sizeWarnings[0]?.severity).toBe("warning");
    expect(sizeWarnings[0]?.elementIds).toContain("seg-bad-size");
    expect(sizeWarnings[0]?.fix?.tool).toBe("bim_run_script");
  });
});

describe("Wave 9 #837 — multi-primitive cabinet geometry & 4-gang / 6-gang meter stacks", () => {
  it("upgrades kernel PANEL, electrical CABINET, and SWBD_SECTIONS with AABB delta <= 10 mm", () => {
    const cases: ReadonlyArray<{
      readonly id: string;
      readonly expectedOrig: { readonly min: readonly [number, number, number]; readonly max: readonly [number, number, number] };
      readonly minPrimitives: number;
    }> = [
      {
        id: "builtin:panelboard-225@1",
        expectedOrig: { min: [-10 * IN, 0, 300], max: [10 * IN, 5.75 * IN, 60 * IN + 300] },
        minPrimitives: 7,
      },
      {
        id: "builtin:panelboard-225-480@1",
        expectedOrig: { min: [-10 * IN, 0, 300], max: [10 * IN, 5.75 * IN, 60 * IN + 300] },
        minPrimitives: 7,
      },
      {
        // Version 2 mounts by the bottom of the enclosure (panel-mounting-v2.test.ts).
        id: "builtin:panelboard-225-480@3",
        expectedOrig: { min: [-10 * IN, 0, 0], max: [10 * IN, 5.75 * IN, 60 * IN] },
        minPrimitives: 7,
      },
      {
        id: "builtin:switchboard-sections-1600-480@1",
        expectedOrig: { min: [-60 * IN, 0, 0], max: [60 * IN, 36 * IN, 90 * IN] },
        minPrimitives: 10,
      },
    ];

    for (const tc of cases) {
      const entry = withPackSet(ALL, () => builtinPartType(tc.id));
      expect(entry).toBeDefined();
      expect(partTypeIssues(entry!.definition)).toEqual([]);
      const prims = resolveGeometry(entry!.definition);
      expect(prims.length).toBeGreaterThanOrEqual(tc.minPrimitives);
      const box = localBounds(prims);
      for (const axis of [0, 1, 2] as const) {
        expect(Math.abs(box.min[axis] - tc.expectedOrig.min[axis])).toBeLessThanOrEqual(10 + 1e-6);
        expect(Math.abs(box.max[axis] - tc.expectedOrig.max[axis])).toBeLessThanOrEqual(10 + 1e-6);
      }
    }
  });

  it("provides valid 4-gang and 6-gang meter stacks with cylindrical meter sockets, tenant breaker doors, nameplate, and workingSpace", () => {
    const offeredIds = withPackSet(ALL, () => builtinPartTypes().map((t) => t.id));
    for (const [id, gangs] of [
      ["builtin:meter-stack-4gang-208@1", 4],
      ["builtin:meter-stack-6gang-208@1", 6],
    ] as const) {
      expect(offeredIds).toContain(id);
      const entry = withPackSet(ALL, () => builtinPartType(id));
      expect(entry).toBeDefined();
      expect(partTypeIssues(entry!.definition)).toEqual([]);
      expect(entry!.definition.clearances?.some((c) => c.id === "working_space" && c.purpose === "working_space")).toBe(true);

      const prims = resolveGeometry(entry!.definition);
      const meterSockets = prims.filter((p) => p.kind === "cylinder" && p.axis === "y");
      const frontDoors = prims.filter((p) => p.kind === "box" && Math.abs(p.center[1] - 2) < 0.1 && Math.abs(p.size[1] - 4) < 0.1);
      const nameplate = prims.find((p) => p.kind === "box" && p.center[1] < 0);

      expect(meterSockets).toHaveLength(gangs);
      expect(frontDoors).toHaveLength(gangs);
      expect(nameplate).toBeDefined();
    }
  });
});
