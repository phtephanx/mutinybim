/**
 * @jest-environment node
 *
 * WS-8 Flagship Showcase Commercial Plumbing Set & Cross-Stream Integration Tests.
 *
 * Verifies:
 * 1. Showcase plumbing bug fixes: expansion tank ET-1 connected onto DCW water-heater
 *    inlet (dcw-wh), 0 hard/self/soft plumbing pipe clashes across all MEP runs and structure,
 *    and 0 plumbing code-lint findings across all active lint rules.
 * 2. Flagship 5-sheet commercial plumbing set (P-001, P-101, P-102, P-103, P-501)
 *    with 0 viewport-off-sheet overlaps/clipping.
 * 3. Cross-stream integration of WS-1 (generic WH CW+HW WSFU coupling, DHWR, 2 psi -> 7" w.c.
 *    IFGC gas sizing, Water Pressure Loss & Gas Sizing calc sheets), WS-2 (plumbing lint rules),
 *    WS-3 (labeled plumbing risers & isometric), WS-4 (realistic parts & materials),
 *    WS-6 (P-501 model-linked detail views via linkedElementIds), and WS-9 (clickable cut_sheet
 *    hyperlinks in SVG and PDF exports).
 */

import { ifgcEdition } from "@permitzip/bim-calc";
import {
  buildSheetSceneFor,
  buildViewScene,
  checkDetailView,
  codesOfRecord,
  elementsOfKind,
  executeCommand,
  sceneToSvg,
  validateModel,
  withUpgradePolicy,
} from "@permitzip/bim-kernel";
import { activeLintRules, DEFAULT_LINT_CONFIG, LintEngine } from "@permitzip/bim-lint";
import {
  GAS_SIZING_TEMPLATE_ID,
  VENT_LAYOUT_RULES,
  WATER_PRESSURE_LOSS_TEMPLATE_ID,
  analyzeVentLayout,
  gasNetwork,
  sizeGasSystem,
  waterReportOf,
} from "@permitzip/bim-pack-plumbing";
import { createShowcaseDemoModel } from "../src/seed";

describe("WS-8 Flagship Showcase Plumbing Set & Cross-Stream Integration", () => {
  const model = createShowcaseDemoModel("ws8-showcase-plumbing");
  const eng = new LintEngine(activeLintRules());
  eng.build(model, []);
  const findings = eng.check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "issue" } });

  it("requires proof of the shared stack outlet for all three P-001 valves", () => {
    const elements = { ...model.elements };
    delete elements["p001-aav-roof"];
    const unverified = analyzeVentLayout({ elements, settings: model.settings }).findings.filter((f) => f.rule === "air-admittance-valve-check");
    expect(unverified.map((f) => [f.code, f.elementIds])).toEqual([
      ["aav_open_air_unverified", ["p001-aav-valve", "p001-aav-valve-tee", "p001-aav-valve-top"]],
    ]);
  });

  it("flags only AAV-3 when its branch loses the physical connection to the stack", () => {
    const disconnected = withUpgradePolicy(() => true, () =>
      executeCommand(model, { type: "delete_elements", ids: ["p001-aav-lav2-f3"], policy: "disconnect" }),
    );
    if (!disconnected.ok) throw new Error(disconnected.error.message);
    const findings = analyzeVentLayout(disconnected.model).findings.filter((f) => f.rule === "air-admittance-valve-check");
    expect(findings.map((f) => [f.code, f.elementIds])).toEqual([
      ["aav_no_open_air_vent", ["p001-aav-valve-tee"]],
    ]);
  });

  it("passes kernel validation with 0 plumbing hard/self/soft run clashes and 0 structural pipe clashes", () => {
    expect(validateModel(model)).toEqual([]);

    const pipeToRunClashes = findings.filter(
      (f) =>
        f.rule.startsWith("clash-") &&
        f.elementIds.every((id) => {
          const el = model.elements[id];
          return el?.kind === "run_segment" || el?.kind === "run_fitting";
        }) &&
        f.elementIds.some((id) => {
          const el = model.elements[id];
          return (el?.kind === "run_segment" || el?.kind === "run_fitting") && el.domain === "pipe";
        }),
    );
    expect(pipeToRunClashes).toEqual([]);

    const pipeToStructHardClashes = findings.filter(
      (f) =>
        (f.rule === "clash-hard" || f.rule === "clash-self") &&
        f.elementIds.some((id) => {
          const el = model.elements[id];
          return el?.kind === "run_segment" && el.domain === "pipe";
        }) &&
        f.elementIds.some((id) => {
          const el = model.elements[id];
          return el?.kind === "column" || el?.kind === "beam";
        }),
    );
    expect(pipeToStructHardClashes).toEqual([]);
  });

  it("coordinates the RTU supply, return and gas runs with plumbing, structure, wall openings and lighting access", () => {
    const branch = /^(?:sa-|ra-|rg-[1-4]$|sd-[1-9]$|rtu-1$|gas-7in-hdr-)/;
    const issues = findings.filter(f => f.elementIds.some(id => branch.test(id)) && /clash|clearance|floating-equipment|buried-equipment|open-part-connector/.test(f.rule));
    expect(issues).toEqual([]);
    // Both insulated trunks cross the partition through coordinated openings above the door.
    for (const id of ["sa-main-s5", "ra-main-s5", "gas-7in-hdr-s4"]) {
      const crossings = findings.filter(f => f.elementIds.includes(id) && f.elementIds.includes("w-l1-studio-div"));
      expect(crossings.map(f => f.rule)).toEqual(["penetration"]);
    }
  });

  it("clears all WS-2 plumbing code-lint rules and all P-001..P-501 sheet viewport layout checks", () => {
    const plumbingRuleIds = new Set([
      "closed-water-expansion-tank",
      "water-heater-condensate-neutralizer",
      "gas-system-sizing-lint",
      "gas-appliance-venting-check",
      "vtr-air-intake-clearance",
      "backflow-protection-missing",
      "backflow-protection-insufficient",
      // DWV and venting (IPC 708, 901, 912 to 916) and the venting layout rules of #1128 (IPC 904.5, 905, 909, 912, 918).
      "cleanout-required-missing",
      "wet-vent-sizing",
      "circuit-vent-check",
      "island-vent-check",
      "unvented-fixture-trap",
      // Stack venting (IPC 910 / 913): the lavatory and sink drops are fixture drains and the water closets are wet vented (#1147).
      "stack-vent-check",
      ...VENT_LAYOUT_RULES,
    ]);
    const plumbingHits = findings.filter((f) => plumbingRuleIds.has(f.rule));
    // None is intended. The P-001 air admittance valve detail drains to a stack whose stack vent goes through a roof
    // to the open air (IPC 918.7); a finding here is a regression.
    expect(plumbingHits.map((f) => [f.rule, f.severity, f.subject, f.elementIds])).toEqual([]);
    // Every one of those rules ran: none is missing from the rule set the check used.
    const ran = new Set(activeLintRules().map((r) => r.id));
    expect([...plumbingRuleIds].filter((id) => !ran.has(id))).toEqual([]);

    const plumbingSheetIds = new Set(["sheet-p001", "sheet-p101", "sheet-p102", "sheet-p103", "sheet-p501"]);
    const plumbingSheetLayoutIssues = findings.filter(
      (f) => f.rule === "viewport-off-sheet" && f.elementIds.some((id) => plumbingSheetIds.has(id)),
    );
    expect(plumbingSheetLayoutIssues).toEqual([]);
  });

  it("connects ET-1 to sys-dcw, couples full CW+HW WSFU on sys-dcw, and models DHWR loop with powered RP-1", () => {
    const allSegs = elementsOfKind(model.elements, "run_segment");
    // Expansion tank ET-1 is connected via dcw-et1 onto sys-dcw
    const etSegs = allSegs.filter((el) => el.systemId === "sys-dcw" && el.id.startsWith("dcw-et1"));
    expect(etSegs.length).toBeGreaterThan(0);

    // Four 10-unit WCs plus five mixed fixtures at 2 combined units each.
    // The project LAV catalogue (1.5 cold, 1.5 hot) overrides the family's
    // 1-unit defaults. Subtracting only 1 per cold lavatory counted 52 here.
    const waterReport = waterReportOf(model.elements, "sys-dcw");
    expect(waterReport).not.toBeNull();
    expect(waterReport?.totalFixtureUnits).toBe(50);
    expect(model.elements["dcw-street-s1"]).toMatchObject({ flow: 50 });
    expect(model.elements["dcw-lav1-s1"]).toMatchObject({ flow: 1.5 });
    expect(model.elements["dcw-wh-s1"]).toMatchObject({ flow: 7.5 });
    expect(waterReportOf(model.elements, "sys-dhw")?.totalFixtureUnits).toBe(7.5);
    expect(waterReport?.pass).toBe(true);
    expect(waterReport?.deviceLosses.map((d) => d.label)).toEqual(
      expect.arrayContaining([expect.stringMatching(/MTR-1/), expect.stringMatching(/RPZ-1/)]),
    );

    // DHWR return system + circuited recirc pump RP-1
    const dhwrSys = model.elements["sys-dhwr"];
    expect(dhwrSys?.kind).toBe("mep_system");
    if (dhwrSys?.kind === "mep_system") {
      expect(dhwrSys.systemKind).toBe("domestic_hot_water_return");
    }
    const dhwrSegs = allSegs.filter((el) => el.systemId === "sys-dhwr");
    expect(dhwrSegs.length).toBeGreaterThanOrEqual(4);

    const rp1 = model.elements["rp-1"];
    expect(rp1?.kind).toBe("part");
    const rp1Link = model.elements["ckt-lp-rp1"];
    expect(rp1Link?.kind).toBe("service_link");
    if (rp1Link?.kind === "service_link") {
      expect(rp1Link.source.elementId).toBe("lp-1");
      expect(rp1Link.members.some((m) => m.elementId === "rp-1")).toBe(true);
    }
  });

  it("models roof drain RD-1 on storm system and 2 psi -> 7\" w.c. IFGC fuel gas system with WH-2, CN-1, drip legs & RTU-1", () => {
    const rd1 = model.elements["rd-1"];
    expect(rd1?.kind).toBe("part");
    const stormSegs = elementsOfKind(model.elements, "run_segment").filter(
      (el) => el.systemId === "sys-plumb-storm",
    );
    expect(stormSegs.length).toBeGreaterThanOrEqual(2);

    const gn = gasNetwork(model, "sys-gas");
    expect(gn).not.toBeNull();
    // The design RTU draws 120 MBH to deliver 97.2 MBH. Size the line on input.
    expect(gn?.appliances.find(a => a.elementId === "rtu-1")?.mbh).toBe(120);
    expect(gn?.appliances.find(a => a.elementId === "wh-2")?.mbh).toBe(199);
    expect(gn?.totalMbh).toBe(120 + 199);
    expect(gn?.zones).toHaveLength(2);
    expect(gn?.zones[0]?.inletInWc).toBeCloseTo(55.4, 1);
    expect(gn?.zones[1]?.inletInWc).toBeCloseTo(7, 1);
    expect(gn?.appliances.map((a) => a.elementId).sort()).toEqual(["rtu-1", "wh-2"]);

    const sized = sizeGasSystem(model, "sys-gas", ifgcEdition("2021"));
    expect(sized.ok).toBe(true);
    if (sized.ok) {
      expect(sized.sizing.findings.filter((f) => f.severity === "error")).toEqual([]);
    }

    expect(model.elements["cn-1"]?.kind).toBe("part");
    const dripWh2 = model.elements["drip-wh2"];
    const dripRtu1 = model.elements["drip-rtu1"];
    expect(dripWh2?.kind).toBe("run_fitting");
    expect(dripRtu1?.kind).toBe("run_fitting");
    if (dripWh2?.kind === "run_fitting") expect(dripWh2.family).toBe("pipe.gas.drip_leg");
    if (dripRtu1?.kind === "run_fitting") expect(dripRtu1.family).toBe("pipe.gas.drip_leg");
  });

  it("dimensions the drafted RPZ discharge at the grate in active sheet units", () => {
    const metric = executeCommand(model, { type: "set_model_unit_system", unitSystem: "metric", expected: "imperial" });
    if (!metric.ok) throw new Error(metric.error.message);
    for (const [state, gap] of [[model, "0'-2\" GAP"], [metric.model, "51 GAP"]] as const) {
      const scene = buildSheetSceneFor(state, "sheet-p501", { projectName: "MutinyBIM Showcase" });
      const labels = scene.primitives.flatMap(p => p.kind === "text" ? [p.text] : []);
      expect(labels).toContain(gap);
      expect(sceneToSvg(scene).replace(/\u00a0/g, " ")).toContain("NO DIRECT CONNECTION");
    }
  });

  it("builds the flagship 5-sheet plumbing set (P-001..P-501) with live calc sheets, WS-6 linkedElementIds, and WS-9 clickable cut_sheet links", () => {
    const expectedSheets = [
      { id: "sheet-p001", number: "P-001" },
      { id: "sheet-p101", number: "P-101" },
      { id: "sheet-p102", number: "P-102" },
      { id: "sheet-p103", number: "P-103" },
      { id: "sheet-p501", number: "P-501" },
    ];

    for (const s of expectedSheets) {
      const el = model.elements[s.id];
      expect(el?.kind).toBe("sheet");
      if (el?.kind === "sheet") {
        expect(el.number).toBe(s.number);
      }
      const scene = buildSheetSceneFor(model, s.id, { projectName: "MutinyBIM Showcase" });
      expect(scene.primitives.length).toBeGreaterThan(200);
    }

    // Live calc sheet blocks on P-101 and P-103
    const waterCalc = model.elements["calc-water-loss"];
    expect(waterCalc?.kind).toBe("drawing_item");
    if (waterCalc?.kind === "drawing_item") {
      expect(waterCalc.block?.calc?.template).toBe(WATER_PRESSURE_LOSS_TEMPLATE_ID);
    }
    const gasCalc = model.elements["calc-gas-sizing"];
    expect(gasCalc?.kind).toBe("drawing_item");
    if (gasCalc?.kind === "drawing_item") {
      expect(gasCalc.block?.calc?.template).toBe(GAS_SIZING_TEMPLATE_ID);
    }

    // WS-9 clickable cut_sheet hyperlinks on P-101 in both scene primitives (consumed by bim-sheets PDF) and SVG output
    const p101Scene = buildSheetSceneFor(model, "sheet-p101", { projectName: "MutinyBIM Showcase" });
    const linkedPrimitives = p101Scene.primitives.filter(
      (p) => p.kind === "text" && typeof p.href === "string" && p.href.startsWith("https://"),
    );
    expect(linkedPrimitives.length).toBeGreaterThanOrEqual(2);
    const p101Svg = sceneToSvg(p101Scene);
    expect(p101Svg).toContain("<a ");
    expect(p101Svg).toContain("https://");

    // WS-6 model-linked CAD plumbing details on P-501 + P-001 legend QA
    const detailChecks: Array<{ viewId: string; linked: string[] }> = [
      { viewId: "view-detail-wh-assembly", linked: ["wh-1", "et-1"] },
      { viewId: "view-detail-rpz", linked: ["rpz-1"] },
      { viewId: "view-detail-fco", linked: ["fco-1"] },
      { viewId: "view-detail-vtr", linked: ["vtr-1"] },
    ];
    for (const d of detailChecks) {
      const v = model.elements[d.viewId];
      expect(v?.kind).toBe("view");
      if (v?.kind === "view") {
        expect(v.props?.linkedElementIds).toEqual(d.linked);
      }
      const qa = checkDetailView(model, d.viewId);
      expect(qa.textOverlaps).toEqual([]);
      expect(qa.clippedItems).toEqual([]);
      expect(qa.orphanedDimensions).toEqual([]);
    }
    // P-001 uses a live dynamic Legend field_block (replacing the old static DetailBuilder legend)
    expect(model.elements["view-plumb-legend"]).toBeUndefined();
    const legendBlock = model.elements["legend-plumbing"];
    expect(legendBlock?.kind).toBe("drawing_item");
    if (legendBlock?.kind === "drawing_item") {
      expect(legendBlock.ownerId).toBe("sheet-p001");
      expect(legendBlock.block?.template).toBe("Legend");
      expect(legendBlock.block?.title).toBe("PLUMBING LEGEND");
      expect((legendBlock.block as { table?: { kind?: string; discipline?: string } } | undefined)?.table).toEqual({
        kind: "legend",
        discipline: "plumbing",
      });
    }

    // P-101 Water Pressure Loss Calculation is expanded into real bordered table primitives (NOT raw pipe-delimited textBlocks!)
    const rawWaterTextBlock = (p101Scene.textBlocks ?? []).find((tb) =>
      tb.layout.lines.some((l) => l.pieces.map((p) => p.text).join("").includes("Line | Value | Unit | How")),
    );
    expect(rawWaterTextBlock).toBeUndefined();
    const waterTableBox = p101Scene.itemBounds?.["calc-water-loss"];
    expect(waterTableBox).toBeDefined();
    if (waterTableBox) {
      expect(waterTableBox.x).toBeGreaterThanOrEqual(40);
      expect(waterTableBox.x + waterTableBox.w).toBeLessThan(430);
    }
    const waterTablePrims = p101Scene.primitives.filter((p) => "noteId" in p && p.noteId === "calc-water-loss");
    expect(waterTablePrims.some((p) => p.kind === "rect")).toBe(true);
    expect(waterTablePrims.some((p) => p.kind === "text" && p.text.includes("WATER PRESSURE LOSS CALCULATION"))).toBe(true);

    // P-103 IFGC Gas Sizing Calculation is expanded into real bordered table primitives clear of Gas Schedules & title block
    const p103Scene = buildSheetSceneFor(model, "sheet-p103", { projectName: "MutinyBIM Showcase" });
    const rawGasTextBlock = (p103Scene.textBlocks ?? []).find((tb) =>
      tb.layout.lines.some((l) => l.pieces.map((p) => p.text).join("").includes("Line | Value | Unit | How")),
    );
    expect(rawGasTextBlock).toBeUndefined();
    const gasTableBox = p103Scene.itemBounds?.["calc-gas-sizing"];
    expect(gasTableBox).toBeDefined();
    if (gasTableBox) {
      expect(gasTableBox.x + gasTableBox.w).toBeLessThan(p103Scene.paper.x - 105);
    }
    const gasTablePrims = p103Scene.primitives.filter((p) => "noteId" in p && p.noteId === "calc-gas-sizing");
    expect(gasTablePrims.some((p) => p.kind === "rect")).toBe(true);
    expect(gasTablePrims.some((p) => p.kind === "text" && p.text.includes("IFGC GAS PIPE SIZING CALCULATION"))).toBe(true);
  });

  it("aligns GM-1 parallel to west wall, buries civil & sanitary site utilities below grade, and seeds IPC/IFGC 2021 + passing DHW hydraulics", () => {
    // GM-1 rotated 90° flat/parallel against exterior west wall (x ≈ -1.2 ft)
    const gm1 = model.elements["gm-1"];
    expect(gm1?.kind).toBe("part");
    if (gm1?.kind === "part") {
      expect(gm1.rotationDeg).toBe(90);
      expect(gm1.position.x).toBeGreaterThan(-600);
      expect(gm1.position.x).toBeLessThan(-100);
    }

    // Sanitary MH-1 and all civil storm structures sit below proposed grade (no cylinders poking above grade in 3D!)
    const mh1 = model.elements["mh-1"];
    expect(mh1?.kind).toBe("part");
    if (mh1?.kind === "part") {
      expect(mh1.offsetMm).toBeLessThanOrEqual(-900);
    }
    for (const id of ["ci-1", "ci-2", "smh-1", "of-1"]) {
      const st = model.elements[id];
      expect(st?.kind).toBe("part");
      if (st?.kind === "part") {
        // 2400 mm cylinder centered at offsetMm -> top = offsetMm + 1200 <= -700 mm (below proposed grade!)
        expect((st.offsetMm ?? 0) + 1200).toBeLessThanOrEqual(-650);
      }
    }

    // Adopted Code Study editions (IPC 2021 & IFGC 2021) seeded on model
    const codes = codesOfRecord(model.elements);
    expect(codes.find((c) => c.discipline === "plumbing")?.edition).toBe("2021");
    expect(codes.find((c) => c.discipline === "fuel_gas")?.edition).toBe("2021");

    // DHW system passes waterReport out of the box (no -4.78 psi error!)
    const dhwReport = waterReportOf(model.elements, "sys-dhw");
    expect(dhwReport).not.toBeNull();
    expect(dhwReport?.pass).toBe(true);
    expect(dhwReport?.critical?.pressure).toBeGreaterThan(15);

    // Enlarged L1 water core suppresses noisy clearance labels, uses explicit staggered tags, has 0 "?" tags, and separates copper pipe labels
    const enlView = model.elements["view-plumb-water-enlarged"];
    expect(enlView?.kind).toBe("view");
    if (enlView?.kind === "view") {
      expect(enlView.props?.showClearanceLabels).toBe(false);
    }
    for (const tagId of ["tag-wh1-enl", "tag-et1-enl", "tag-rp1-enl", "tag-rpz1-enl"]) {
      expect(model.elements[tagId]?.kind).toBe("drawing_item");
    }
    const enlScene = buildViewScene(model, "view-plumb-water-enlarged").scene;
    const questionMarks = enlScene.primitives.filter((p) => p.kind === "text" && /\?/.test(p.text));
    expect(questionMarks).toEqual([]);
  });

  it("verifies Batch 4 fixes: 2\" CW RPZ-1 inline, WH-1 circuit & editability, RP-1 beside WH-1, buried gas riser w/ GR-SVC, grade-flush gray concrete manholes on C-101, 3D MEP Core view, and live Provenance + 1 Stale detail", () => {
    // 1. RPZ-1 sits inline on the 2" CW service trunk downstream of buried MTR-1
    const mtr1 = model.elements["mtr-1"];
    expect(mtr1?.kind).toBe("part");
    if (mtr1?.kind === "part") expect(mtr1.offsetMm).toBeLessThanOrEqual(-750);
    const dcwMainSegs = elementsOfKind(model.elements, "run_segment").filter((s) => s.id.startsWith("dcw-main-"));
    expect(dcwMainSegs.length).toBeGreaterThan(0);
    expect(dcwMainSegs[0]?.size.shape).toBe("pipe");
    if (dcwMainSegs[0]?.size.shape === "pipe") {
      expect(dcwMainSegs[0].size.nominalMm).toBeCloseTo(2 * 25.4, 1);
    }

    // 2. WH-1 electrical circuit linkage (ckt-hp-wh) has explicit power connector and WH-1 edits cleanly with 0 integrity errors
    const cktWh = model.elements["ckt-hp-wh"];
    expect(cktWh?.kind).toBe("service_link");
    if (cktWh?.kind === "service_link") {
      expect(cktWh.members).toContainEqual({ elementId: "wh-1", connector: "power" });
    }
    const editWh = withUpgradePolicy(() => true, () =>
      executeCommand(model, { type: "set_parameters", id: "wh-1", scope: "instance", values: { room: "MEP / Electrical 101" } }),
    );
    expect(editWh.ok).toBe(true);

    // 3. RP-1 tucked inline beside WH-1 inside MEP Room 101 (not floating out in midair south of WH-1)
    const rp1 = model.elements["rp-1"];
    const wh1 = model.elements["wh-1"];
    expect(rp1?.kind).toBe("part");
    expect(wh1?.kind).toBe("part");
    if (rp1?.kind === "part" && wh1?.kind === "part") {
      expect(Math.hypot(rp1.position.x - wh1.position.x, rp1.position.y - wh1.position.y)).toBeLessThan(650);
    }

    // 4. Exterior gas service exits downward underground (-950 mm) and includes utility service regulator GR-SVC (25 PSI -> 2 PSI)
    const grSvc = model.elements["gr-svc"];
    expect(grSvc?.kind).toBe("part");
    const gasStreetSegs = elementsOfKind(model.elements, "run_segment").filter((s) => s.id.startsWith("gas-street-"));
    expect(gasStreetSegs.some((s) => s.start.z <= -900 && s.end.z <= -900)).toBe(true);

    // 5. Exterior cleanout FCO-1 flush with grade, gray precast concrete material on MH-1 & civil storm structures, all visible on C-101
    const fco1 = model.elements["fco-1"];
    expect(fco1?.kind).toBe("part");
    if (fco1?.kind === "part") {
      expect(fco1.offsetMm).toBeLessThan(-200);
      expect(fco1.offsetMm).toBeGreaterThan(-300);
    }
    for (const typeId of ["showcase:plumbing-sanitary-manhole@1", "civil-inlet-grate", "civil-manhole-48", "civil-outfall-hw"]) {
      const pt = model.elements[typeId];
      expect(pt?.kind).toBe("part_type");
      if (pt?.kind === "part_type") {
        expect(pt.definition.typeValues["material_id"]).toBe("architecture.concrete_slab");
      }
    }
    const c101Scene = buildViewScene(model, "view-civil-site").scene;
    const c101Text = c101Scene.primitives.filter((p) => p.kind === "text").map((p) => p.text);
    for (const mark of ["CI-1", "CI-2", "SMH-1", "OF-1", "MH-1", "GCO-1", "MTR-1"]) {
      expect(c101Text).toContain(mark);
    }

    // 6. Pre-cropped 3D Mechanical / Plumbing Core coordination view
    const mepCore3d = model.elements["view-3d-mep-core"];
    expect(mepCore3d?.kind).toBe("view");
    if (mepCore3d?.kind === "view") {
      expect(mepCore3d.name).toBe("3D - Mechanical / Plumbing Core");
      expect(mepCore3d.viewType).toBe("three_d");
      expect(mepCore3d.props?.cropView).not.toBe(false);
      expect(mepCore3d.props?.cropBox3d).toBeDefined();
      expect(mepCore3d.props?.camera3d).toBeDefined();
    }

    // 7. Strict provenance enabled + seeded Public/Private & superseded determinations + 1 visible stale linked detail
    expect(model.settings.strictProvenance).toBe(true);
    const dets = elementsOfKind(model.elements, "determination");
    expect(dets.some((d) => d.id === "det-rpz-selection" && Boolean(d.determination.publicNote) && Boolean(d.determination.privateNote))).toBe(true);
    expect(dets.some((d) => d.id === "det-gas-pressure-v1" && d.determination.status === "superseded")).toBe(true);
    expect(dets.some((d) => d.id === "det-gas-pressure-v2" && d.determination.supersedes === "det-gas-pressure-v1")).toBe(true);

    const staleDetails = findings.filter((f) => f.rule === "linked-detail-stale");
    expect(staleDetails).toHaveLength(1);
    expect(staleDetails[0]?.elementIds).toContain("view-detail-wh-assembly");
  });

  it("verifies Huddle fixes: C-101 underground storm/sanitary pipes, P-103 L1/Roof split & per-zone gas calc, P-102 DWV venting & cleanouts, P-101 calc wrapping & evidence, and monochrome black dash-dot gas legend", () => {
    // 1. C-101 Civil Site: underground storm pipes (st-101/102/103) render visible lines (wireframe avoids TIN occlusion!)
    //    AND building storm (storm-rd1) & sanitary (san-main -> MH-1) are both connected and visible.
    const c101View = model.elements["view-civil-site"];
    expect(c101View?.kind).toBe("view");
    if (c101View?.kind === "view") {
      expect(c101View.props?.visualStyle).toBe("wireframe");
    }
    const c101Scene = buildViewScene(model, "view-civil-site").scene;
    const c101Lines = c101Scene.primitives.filter((p) => p.kind === "line");
    // Storm trunk st-101 (54 ft horizontal) and st-102 (52 ft vertical) both render as crisp long lines inside C-101
    expect(c101Lines.some((l) => l.kind === "line" && Math.abs(l.a.y - l.b.y) < 1 && Math.abs(l.b.x - l.a.x) > 90)).toBe(true);
    expect(c101Lines.some((l) => l.kind === "line" && Math.abs(l.a.x - l.b.x) < 1 && Math.abs(l.b.y - l.a.y) > 90)).toBe(true);
    // Building storm storm-rd1 extends to x = -13' at y = 17.5' (meeting st-102); sanitary main connects to MH-1
    const stormSegs = elementsOfKind(model.elements, "run_segment").filter((s) => s.id.startsWith("storm-rd1"));
    expect(Math.min(...stormSegs.flatMap((s) => [s.start.x, s.end.x]))).toBeLessThanOrEqual(-3900);
    const buried = stormSegs.filter(s => s.start.z < 0 && s.end.z < 0);
    expect(buried.length).toBeGreaterThan(0);
    for (const segment of buried) expect(segment.partition?.level).toBe("Level 1");
    expect(buildViewScene(model, "view-plumb-dwv-l1").scene.primitives.some(
      p => p.kind === "line" && p.runGroup === "sys-plumb-storm" && Math.abs(p.b.x - p.a.x) > 5,
    )).toBe(true);

    // 2. P-103 Fuel Gas: split into Level 1 Fuel Gas Plan (viewTopMm <= 3300 mm, zero L2 conference table bleed!) + Roof Fuel Gas Plan
    const gasL1View = model.elements["view-plumb-gas-l1"];
    const gasRoofView = model.elements["view-plumb-gas-roof"];
    expect(gasL1View?.kind).toBe("view");
    expect(gasRoofView?.kind).toBe("view");
    if (gasL1View?.kind === "view") {
      expect(gasL1View.name).toBe("Level 1 — Fuel Gas Plan");
      expect(gasL1View.props?.viewTopMm).toBeLessThanOrEqual(3300);
    }
    const gasL1Texts = buildViewScene(model, "view-plumb-gas-l1").scene.primitives
      .filter((p) => p.kind === "text")
      .map((p) => (p.kind === "text" ? p.text : ""));
    expect(gasL1Texts.some((t) => /conference/i.test(t))).toBe(false);

    // P-103 Gas Calc includes explicit Per-Zone Pressure & Capacity Breakdown (2 PSI vs 7 in. w.c.)
    const p103Scene = buildSheetSceneFor(model, "sheet-p103", { projectName: "MutinyBIM Showcase" });
    const gasCalcTexts = p103Scene.primitives
      .filter((p) => p.noteId === "calc-gas-sizing" && p.kind === "text")
      .map((p) => (p.kind === "text" ? p.text : ""));
    expect(gasCalcTexts.some((t) => /PER-ZONE PRESSURE/i.test(t))).toBe(true);
    expect(gasCalcTexts.some((t) => /Z1:.*2 psi/i.test(t))).toBe(true);
    expect(gasCalcTexts.some((t) => /Z2:.*7 in\. w\.c\./i.test(t))).toBe(true);

    // 3. P-102 DWV IPC venting & cleanouts: zero unvented-fixture-trap lint findings and zero missing IPC 708.1 cleanouts!
    const unventedHits = findings.filter((f) => f.rule === "unvented-fixture-trap");
    expect(unventedHits).toEqual([]);
    expect(model.elements["co-stack-base"]?.kind).toBe("run_fitting");
    expect(model.elements["co-stack-l2"]?.kind).toBe("run_fitting");

    // 3b. P-102 venting check (#1128): the note says what the venting rules read on this model, and the design is what it says.
    const ventNote = model.elements["note-p102-venting-check"];
    const ventNoteText = ventNote?.kind === "drawing_item" ? JSON.stringify(ventNote) : "";
    expect(ventNoteText).toContain("VENTING CHECK (IPC CHAPTER 9)");
    expect(ventNoteText).toContain("9 fixtures, 11 venting layout rules, no findings.");
    expect(ventNoteText).toMatch(/Horizontal wet vent \(912\): WC-1, WC-2, WC-3, WC-4/);
    const venting = analyzeVentLayout(model);
    // No venting finding, the P-001 valve detail included: its drain has a stack vent to the open air (IPC 918.7).
    expect(venting.findings.map((f) => [f.code, f.anchorId, f.systemId])).toEqual([]);
    // P-112 (#1304): the tub is vented past the in-line cleanout on its drain; the walk goes through the cleanout.
    expect(Object.fromEntries(venting.fixtures.map((f) => [f.mark, f.ventedBy]))).toEqual({ "WC-1": "wet", "WC-2": "wet", "WC-3": "wet", "WC-4": "wet", "L-1": "own", "L-2": "own", "L-3": "own", "L-4": "own", "KS-1": "own", "KS-AAV": "dry", "LAV-AAV": "stack", "WC-1A": "dry", "WC-1B": "dry", "WC-P112": "dry", "L-P112": "own", "BT-P112": "dry" });
    // The kitchenette sink joins the building drain downstream of the last wet-vented fixture on Level 1 (IPC 912.1): WC-1 at 4'-0", KS-1 at 3'-1".
    const drainJoint = (prefix: string) => Object.values(model.elements).find((el) => el.kind === "run_fitting" && el.id.startsWith(`${prefix}-`) && el.host?.segmentId === "san-main-s1");
    const ksJoint = drainJoint("san-ks1");
    const wc1Joint = drainJoint("san-wc1");
    expect(ksJoint?.kind === "run_fitting" && wc1Joint?.kind === "run_fitting" && (ksJoint.host?.s ?? 0) > (wc1Joint.host?.s ?? Infinity)).toBe(true);
    // The vent stack has no capped leg below the Level 1 branch vent (IPC 905.2): its foot turns into the branch.
    const stackFoot = model.elements["vent-stack-s1"];
    expect(stackFoot?.kind === "run_segment" && stackFoot.links.start !== undefined && stackFoot.branches.length === 0).toBe(true);
    expect(model.elements["co-ks-bend"]?.kind).toBe("run_fitting");

    // 4. P-101 Water Pressure Loss calc table: explicit engineering evidence (zero "from the model") and zero right-edge text overflow!
    const p101Scene = buildSheetSceneFor(model, "sheet-p101", { projectName: "MutinyBIM Showcase" });
    const waterCalcPrims = p101Scene.primitives.filter((p) => p.noteId === "calc-water-loss");
    const waterCalcTexts = waterCalcPrims.filter((p) => p.kind === "text").map((p) => (p.kind === "text" ? p.text : ""));
    expect(waterCalcTexts.some((t) => /from the model/i.test(t))).toBe(false);
    expect(waterCalcTexts.some((t) => /MTR-1.*RPZ-1/i.test(t))).toBe(true);
    expect(waterCalcTexts.some((t) => /Critical:/i.test(t))).toBe(true);
    const waterBounds = p101Scene.itemBounds?.["calc-water-loss"];
    expect(waterBounds).toBeDefined();
    if (waterBounds) {
      const rightEdge = waterBounds.x + waterBounds.w;
      for (const p of waterCalcPrims) {
        if (p.kind === "text" && p.anchor !== "end") {
          expect(p.at.x).toBeLessThan(rightEdge);
        }
      }
    }

    // 5. P-001 Plumbing Legend: monochrome black dash-dot fuel gas line style & showQuantities defaults to false
    const gasSys = model.elements["sys-gas"];
    expect(gasSys?.kind).toBe("mep_system");
    if (gasSys?.kind === "mep_system") {
      expect(gasSys.graphics?.pattern).toBe("dash_dot");
      expect(gasSys.graphics?.colour).toBe("#111111");
    }
    const p001Scene = buildSheetSceneFor(model, "sheet-p001", { projectName: "MutinyBIM Showcase" });
    const legendPrims = p001Scene.primitives.filter((p) => p.noteId === "legend-plumbing");
    const legendTexts = legendPrims.filter((p) => p.kind === "text").map((p) => (p.kind === "text" ? p.text : ""));
    expect(legendTexts).toContain("G");
    expect(legendTexts).not.toContain("QTY");
  });
});
