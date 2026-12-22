/**
 * @jest-environment node
 *
 * Verifies the default MutinyBIM flagship showcase model (`createShowcaseDemoModel`)
 * used by `npm run demo` (`BIM_DEV_MODEL=showcase`) and `apps/mutinybim-web`:
 * - Builds cleanly with zero validation issues across Architecture + Mechanical + Electrical + Plumbing
 * - Uses smooth non-ribbed PBR materials on cut-sheet commercial equipment, sinks, luminaires & millwork
 * - Has zero 3D ceiling coordination clashes (lights vs diffusers/grilles, lights vs columns, ducts vs ceiling/deck)
 * - Uses `connect_into` flex duct runs on four supply diffusers, with rigid ducts at five more outlets and all four returns
 * - Circuits all mechanical/plumbing loads (`RTU-1`, `WH-1`, `EF-1`) and interior + exterior luminaires
 * - Populates all 6 live diagrams (Air Schematic, One-Line, Lighting Controls, Water Riser, Sanitary/Vent Riser, Isometric)
 * - Renders all 12 Arch D construction sheets cleanly via `buildSheetSceneFor`
 * - Leaves the legacy `createDemoModel("f-a-demo")` mechanical fixture untouched
 */
import { MEMBER_COPY_IDS, MEMBER_MOVE_IDS } from "../src/seed/showcase-member-move-copy";
import { LINKED_ADVICE_SHOWCASE_SHEET, LINKED_ADVICE_SHOWCASE_TABLE, showcaseLinkedAdviceRows } from "../src/seed/showcase-linked-properties-advice";
import { BEAM_END_STRETCH_IDS } from "../src/seed/showcase-beam-end-stretch";
import { ANCHORAGE_PLATE_IDS, ANCHORAGE_SUPPORT_IDS } from "../src/seed/showcase-anchorage";
import { COLUMN_RESECTION_IDS } from "../src/seed/showcase-column-resection";
import { OWN_SECTION_IDS } from "../src/seed/showcase-own-sections";
import { buildSheetSceneFor, builtinFormTemplate, evaluateFormSchedule, hostedPipeLayout, hostedSlidePlan, straightPiece, openEndsOf, projectIssueVariant, sheetProof, buildViewScene, calloutHead, ceilingGridCellCenter, checkDetailView, clipSegment, columnVerticalSpan, documentIndex, elementValues, frameForViewport, openingCutOf, openingKeepOutZones, hostVoidsOf, evaluateDiagram, orphanedFittingReason, paperTextWidth, planAutoPartMarks, pointInPolygon, resolveElementMaterial, resolveSymbol, resolveViewProps, sceneToSvg, scheduleV2Paper, sheetPaper, sheetViewports, tagLines, TILE_2FT_MM, TILE_4FT_MM, unitSystemOf, validateModel, visiblePlanParts, visibleViewLevelElements } from "@permitzip/bim-kernel";
import { asRailing, asStair, railingCompliance, railingSpec, stairGeometry, stairLayout } from "@permitzip/bim-pack-architecture";
import { activeLintRules, DEFAULT_LINT_CONFIG, LintEngine } from "@permitzip/bim-lint";
import { decodeFeatureLineRecord } from "@permitzip/bim-pack-civil";
import { circuitHomeRunsOnPaper, circuitJoinsOnPaper, collectPlacedLuminaires, ELECTRICAL_SCRIPT_READS, evaluateEgressPhotometrics, evaluateNormalPhotometrics, modelCodeOutsideNec, outageFrom, standbyReport } from "@permitzip/bim-pack-electrical";
import { createDemoModel } from "@permitzip/bim-pack-mechanical/seed";
import { plumbingDiagramGraph } from "@permitzip/bim-pack-plumbing";
import { BEAM_SCHEDULE, COLUMN_SCHEDULE, beamStrips, footingUnsupportedAll, frameOf, structuralLoadPath } from "@permitzip/bim-pack-structural";
import { SHOWCASE_LOAD_PATH_WARNINGS } from "./showcase-precast-weights";
import { createShowcaseDemoModel, showcaseInUnits } from "../src/seed";
import { showcaseIssueVariantSelections } from "../src/seed/showcase-issue-variants";
import { showcaseDataHall } from "../src/seed/showcase-data-hall";
import { SHOWCASE_PRECAST_BAY_IDS } from "../src/seed/showcase-precast-bearing";
import { SHOWCASE_STEEL_BAY_IDS } from "../src/seed/showcase-steel-connectivity";
import { FOOTING_BODY_IDS, FOOTING_BODIES_SCHEDULE_VIEW, PEDESTAL_IDS, PEDESTAL_PAD_IDS } from "../src/seed/showcase-footing-bodies";
import { FOUNDATION_TYPES_ELEMENTS } from "../src/seed/showcase-foundation-types";
import { FOUNDATION_ANCHORS_IDS } from "../src/seed/showcase-foundation-anchors";
import { STEM_WALLS_FOOTINGS, STEM_WALLS_GROUP } from "../src/seed/showcase-stem-walls";
import { PAD_DESIGN_COLUMN, PAD_DESIGN_FOOTING, PAD_DESIGN_GROUP, PAD_HSS_COLUMN, PAD_HSS_FOOTING, PAD_HSS_GROUP } from "../src/seed/showcase-pad-footing";
import { SECTION_OUTLINE_IDS } from "../src/seed/showcase-section-outlines";
import { HSS_TUBE_IDS } from "../src/seed/showcase-hss-tubes";
import { DOUBLE_TEE_TROUGH_IDS } from "../src/seed/showcase-double-tee-trough";
import { POST_ON_BEAM_IDS } from "../src/seed/showcase-post-on-beam";
import { STRUCTURAL_ANNOTATION_COLUMNS, STRUCTURAL_ANNOTATION_FOOTINGS } from "../src/seed/showcase-structural-annotation";
import { IFC_ROOM_IDS } from "../src/seed/showcase-ifc-rooms";
import { TYPICAL_FLOOR_DIFFUSERS } from "../src/seed/showcase-typical-floors";
import { REJOIN_DIFFUSER } from "../src/seed/showcase-typical-floor-rejoin";
import { CHANGE_HEIGHT_REGISTERS } from "../src/seed/showcase-change-height";
import { AIR_SCHEMATIC_FIT_DIFFUSERS } from "../src/seed/showcase-air-schematic-fit";
import { REGISTER_DETAIL_IDS } from "../src/seed/showcase-duct-registers";
import { DUCT_PRESSURE_DIFFUSER, DUCT_PRESSURE_DIFFUSER_OPEN } from "../src/seed/showcase-duct-pressure-parts";
import { SEQUENCE_PART_IDS } from "../src/seed/showcase-sequence";
import { LINED_RETURN_GRILLES } from "../src/seed/showcase-lined-return-sound";
import { PART_LEVEL_GRILLES } from "../src/seed/showcase-part-level";
import { SMALL_AIR_TERMINALS_PART_IDS } from "../src/seed/showcase-small-air-terminals";
import { AIRFLOW_GRILLES, AIRFLOW_SYSTEM } from "../src/seed/showcase-air-terminal-airflow";
import { NECK_SWAP_GRILLES } from "../src/seed/showcase-terminal-neck-swap";
import { codeOfRecordCalcBasis, supportedCodeOfRecordEditionOf } from "@permitzip/bim-calc";
import { codesOfRecord, projectJurisdiction, commandSchema, highestRoofTopAt, technicalRoomFitSchedule } from "@permitzip/bim-kernel";
import { SHOWCASE_TECHNICAL_ROOM_FIT } from "../src/seed/showcase-technical-room";

describe("createShowcaseDemoModel", () => {
  const model = createShowcaseDemoModel("showcase-test");
  const active = elementValues(model.elements).filter((el) => !("deleted" in el && el.deleted));

  it("lists the recorded electrical, plumbing and fuel gas editions and resolves their tables at the project location", () => {
    const place = projectJurisdiction(model.elements);
    expect(place).toMatchObject({ country: "US", subdivision: "US-VA" });
    const codes = codesOfRecord(model.elements);
    const expected = [
      ["electrical", "NFPA 70 (NEC) 2023", "nec", "2023"],
      ["plumbing", "IPC 2021", "ipc", "2021"],
      ["fuel_gas", "IFGC 2021", "ifgc", "2021"],
    ] as const;
    for (const [discipline, label, family, edition] of expected) {
      const code = codes.find((c) => c.discipline === discipline);
      expect(code).toBeDefined();
      if (!code) continue;
      expect(supportedCodeOfRecordEditionOf(code)?.label).toBe(label);
      expect(codeOfRecordCalcBasis(code, place)).toMatchObject({ runs: true, family, edition });
    }
  });

  it("uses valid placement and rating commands for the data hall lights", () => {
    const isLight = (id: string) => id.startsWith("lt-dc-") || id.startsWith("lt-dh-ext-");
    const placed = new Set<string>();
    const rated = new Set<string>();
    for (const command of showcaseDataHall()) {
      if (command.type === "place_part" && isLight(command.partId)) {
        commandSchema.parse(command);
        placed.add(command.partId);
      }
      if (command.type === "set_element_values" && command.elementIds.some(isLight)) {
        commandSchema.parse(command);
        if (command.values?.["electrical.emergency_lumens"] === undefined) continue;
        for (const id of command.elementIds) {
          expect(placed.has(id)).toBe(true);
          rated.add(id);
        }
      }
    }
    expect(placed).toContain("lt-dc-dh1-0-0");
    expect(placed).toContain("lt-dh-ext-4");
    expect(rated).toEqual(placed);
    for (const id of placed) {
      expect(model.elements[id]).toMatchObject({
        kind: "part",
        values: {
          emergency: true,
          emergency_mode: "unswitched",
          "electrical.emergency_mode": "battery_pack",
          "electrical.emergency_runtime_min": 90,
          "electrical.emergency_end_factor": 0.6,
          "electrical.emergency_lumens": id.startsWith("lt-dh-ext-") ? 1200 : 1400,
        },
      });
    }
  });

  it("keeps EX-1 as a sign and credits only EX-2’s rated emergency heads", () => {
    const lights = collectPlacedLuminaires(model);
    const sign = lights.find((light) => light.id === "exit-1");
    const combo = lights.find((light) => light.id === "exit-2");
    expect(model.elements["exit-1"]).toMatchObject({ values: { "electrical.emergency_role": "exit_sign" } });
    expect(model.elements["exit-2"]).toMatchObject({ values: { "electrical.emergency_role": "emergency_heads" } });
    expect(sign?.photo).toMatchObject({ isExitSignOnly: true, emergencyScale: 0 });
    expect(combo?.photo).toMatchObject({
      isEmergencyOnly: true,
      hasExitLegend: true,
      emergencyRating: { source: "declared", output: "lumens", runtimeMin: 90, endFactor: 0.6 },
    });
    expect(combo && combo.photo.normalLumens * combo.photo.emergencyScale).toBeCloseTo(450);
  });

  it("keeps E-203 readings clear of contour labels, grid references and fixture marks", () => {
    const scene = buildSheetSceneFor(model, "sheet-e203", { projectName: "Showcase" });
    for (const color of ["#334155", "#0369a1"]) {
      expect(scene.primitives.some((item) => item.kind === "text" && item.color === color && /^\d/.test(item.text))).toBe(true);
    }
    const note = scene.textBlocks?.find((block) => block.itemId === "note-e203-designated-exits");
    const printed = note?.layout.lines.map((line) => line.pieces.map((piece) => piece.text).join("").trim()).join(" ");
    const selected = evaluateEgressPhotometrics(model, { gridSpacingFt: 2, workplaneHeightIn: 0, exitDoorIds: ["d-101"] });
    const pad = selected.paths.find((path) => path.kind === "exit_discharge");
    expect(selected.coverage.exitDoors.sampled).toEqual(["d-101"]);
    expect(pad?.gridPoints).toHaveLength(9);
    expect(printed).toContain("projecting exit over a buried slab");
    expect(printed).toContain("5 exterior door pads. Selecting D101 alone samples 1.");
    expect(printed).toContain(`${pad?.minFc} fc initially and ${pad?.minFc90Min} fc after 90 minutes.`);
    const proof = sheetProof(model, "sheet-e203", { labelsOnly: true });
    expect(proof.findings).toEqual([]);
  });

  it("keeps both G-905 demonstration moves inside the plotted slab", () => {
    const outline = (frame: number, row: number) => {
      const item = model.elements[`sheet-design-option-brief-outline-${frame}-${row}`];
      if (item?.kind !== "drawing_item" || item.shape !== "polyline" || !item.closed) throw new Error("Missing G-905 outline");
      return item.points;
    };
    for (const frame of [0, 1]) {
      const slab = outline(frame, 0);
      for (const row of [1, 2]) {
        expect(outline(frame, row).every((p) => pointInPolygon(p, slab))).toBe(true);
      }
    }
    const svg = sceneToSvg(buildSheetSceneFor(model, "sheet-design-option-brief", { projectName: "Showcase" })).replace(/\u00a0/g, " ");
    expect(svg).toContain("studio 300 mm left");
    expect(svg).toContain("retained room 300 mm right");
    expect(svg).toContain("lock changed");
  });

  it("puts G-923 in the sheet list once, with its table on it", () => {
    expect(model.elements[LINKED_ADVICE_SHOWCASE_SHEET]).toMatchObject({ kind: "sheet", number: "G-923", title: "LINKED PROPERTIES ADVICE" });
    expect(Object.values(model.elements).filter((e) => e.kind === "sheet" && Reflect.get(e, "number") === "G-923")).toHaveLength(1);
    const placed = Object.values(model.elements).filter((e) => e.kind === "viewport" && Reflect.get(e, "sheetId") === LINKED_ADVICE_SHOWCASE_SHEET).map((e) => Reflect.get(e, "viewId"));
    expect(placed).toEqual([LINKED_ADVICE_SHOWCASE_TABLE]);
    const scene = buildSheetSceneFor(model, LINKED_ADVICE_SHOWCASE_SHEET, { projectName: "Showcase" });
    expect(scene.primitives.length).toBeGreaterThan(50);
    expect(sceneToSvg(scene).replace(/\u00a0/g, " ")).toContain("WHAT THE PANEL SAYS");
  });

  it("names the program each file states, and Revit only for Revit's files", () => {
    const rows = Reflect.get(Reflect.get(Reflect.get(Reflect.get(model.elements[LINKED_ADVICE_SHOWCASE_TABLE] ?? {}, "props") ?? {}, "scheduleV2") ?? {}, "source") ?? {}, "rows") as Record<string, string>[];
    expect(rows).toEqual(showcaseLinkedAdviceRows());
    expect(rows.map((r) => r.program)).toEqual(["Revit", "Revit", "Not stated", "Archicad", "Tekla Structures", "Synthetic", "Not stated", "Not stated", "Not stated"]);
    // A file named for Revit but written by another program never gets Revit's wording.
    expect(rows.find((r) => r.file?.startsWith("revit-coordination"))?.advice).toContain("from the program that made it,");
    // A program the list doesn't know is quoted as the file's own name, outside the instruction.
    expect(rows.find((r) => r.program === "Synthetic")?.advice).toContain("(the file names it “Synthetic”)");
    for (const row of rows) {
      if (row.program === "Revit") expect(row.advice).toContain("Export it again from Revit");
      else expect(`${row.title} ${row.advice}`).not.toMatch(/revit/i);
    }
    expect(rows.find((r) => r.program === "Archicad")?.advice).toContain("Export it again from Archicad");
    expect(rows.filter((r) => r.program === "Not stated").every((r) => r.advice?.includes("from the program that made it"))).toBe(true);
  });

  it("keeps both M-303 schedules visible below the design-day evidence note", () => {
    const scene = buildSheetSceneFor(model, "sheet-m303", { projectName: "Showcase" });
    expect(sceneToSvg(scene).replace(/\u00a0/g, " ")).toContain("DESIGN-DAY EVIDENCE");
    const envelope = scene.itemBounds?.["blk-m303-envelope"];
    const loads = scene.itemBounds?.["blk-m303-assumptions"];
    if (!envelope || !loads) throw new Error("Missing M-303 schedule bounds");
    expect(envelope.y + envelope.h).toBeLessThan(loads.y);
    expect(loads.y + loads.h).toBeLessThan(scene.paper.y);
  });

  it("checks ground contact and the specified finish grade on the south face of the north lawn wall on C-101", () => {
    const sheet = buildSheetSceneFor(model, "sheet-c101", { projectName: "Showcase" });
    expect(sceneToSvg(sheet).replace(/\u00a0/g, " ")).toContain("along the middle 8 ft of its south face");

    const wall = model.elements["w-north-lawn"];
    const design = model.elements["fl-north-curb"];
    if (wall?.kind !== "wall" || wall.placement?.kind !== "line" || !design) throw new Error("Missing north lawn wall or grade");
    const decoded = decodeFeatureLineRecord(design);
    if (!decoded.ok) throw new Error(decoded.reason);
    const contact = "civil.terrain_wall_contact";
    const grade = "civil.terrain_wall_grade";
    const rules = activeLintRules().filter(rule => rule.id === contact || rule.id === grade);
    expect(rules).toHaveLength(2);
    const engine = new LintEngine(rules);
    engine.build(model);
    expect(engine.check({ config: DEFAULT_LINT_CONFIG })).toEqual([]);

    // Raising the wall leaves air between the ground and the wall body.
    const raisedWall = { ...wall, placement: { ...wall.placement, startOffsetMm: 0, endOffsetMm: 0 } };
    engine.build({ ...model, elements: { ...model.elements, [wall.id]: raisedWall } });
    expect(engine.check({ config: DEFAULT_LINT_CONFIG }).map(finding => finding.rule)).toEqual([contact]);

    // The original wall still touches the ground when only the design elevation changes.
    const raisedGrade = { ...design, vertices: decoded.featureLine.vertices.map(vertex => ({
      ...vertex, elevationMm: vertex.elevationMm! + 150,
    })) };
    engine.build({ ...model, elements: { ...model.elements, [design.id]: raisedGrade } });
    expect(engine.check({ config: DEFAULT_LINT_CONFIG }).map(finding => finding.rule)).toEqual([grade]);
  });

  it("preflights the two synthetic Showcase drawing variants from the same model", () => {
    const [owner, submission] = showcaseIssueVariantSelections().map((selection) => projectIssueVariant(model, selection).plan);
    expect(owner?.sheets.map((sheet) => [sheet.number, sheet.wallCount, sheet.noteCount])).toEqual([["G-903", 2, 2], ["G-904", 0, 1]]);
    expect(submission?.sheets.map((sheet) => [sheet.number, sheet.wallCount, sheet.noteCount])).toEqual([["G-903", 1, 1]]);
  });

  it("prints the atan2 formula markers from their stored part geometry and parameter tags", () => {
    const markerType = model.elements["inverse-trig-angle-marker"];
    const first = model.elements["inverse-trig-atan2-q1"];
    const second = model.elements["inverse-trig-atan2-q2"];
    expect(markerType?.kind).toBe("part_type");
    expect(first?.kind).toBe("part");
    expect(second?.kind).toBe("part");
    expect(model.elements["sheet-g439-inverse-trig"]?.kind).toBe("sheet");
    expect(model.elements["vp-g439-inverse-trig"]?.kind).toBe("viewport");
    if (markerType?.kind !== "part_type" || first?.kind !== "part" || second?.kind !== "part") return;

    const bearing = markerType.definition.instanceParams.find((p) => p.name === "atan2_angle");
    expect(bearing?.formula).toBe("atan2(atan2_y, atan2_x)");
    const radial = (values: typeof first.values) => resolveSymbol(markerType.definition, values).filter((symbol) => symbol.kind === "line")[1];
    const firstRadial = radial(first.values);
    const secondRadial = radial(second.values);
    expect(firstRadial?.kind).toBe("line");
    expect(secondRadial?.kind).toBe("line");
    if (firstRadial?.kind !== "line" || secondRadial?.kind !== "line") throw new Error("the Showcase marker has no radial symbol line");
    expect(firstRadial.to.x).toBeCloseTo(Math.SQRT1_2 * 70);
    expect(firstRadial.to.y).toBeCloseTo(Math.SQRT1_2 * 70);
    expect(secondRadial.to.x).toBeCloseTo(-Math.SQRT1_2 * 70);
    expect(secondRadial.to.y).toBeCloseTo(Math.SQRT1_2 * 70);

    const view = buildViewScene(model, "view-g439-inverse-trig").scene;
    const text = view.primitives.flatMap((p) => p.kind === "text" ? [p.text] : []);
    expect(text).toContain("atan2(1, 1) = 45°");
    expect(text).toContain("atan2(1, -1) = 135°");
    expect(view.primitives.filter((p) => p.kind === "line").length).toBeGreaterThanOrEqual(4);
    expect(view.primitives.filter((p) => p.kind === "circle").length).toBe(2);

    const sheet = buildSheetSceneFor(model, "sheet-g439-inverse-trig", { projectName: "MutinyBIM Showcase" });
    const svg = sceneToSvg(sheet);
    expect(svg).toContain("atan2(1, 1) = 45°");
    expect(svg).toContain("atan2(1, -1) = 135°");
    const existingSheetSvg = sceneToSvg(buildSheetSceneFor(model, "sheet-a101", { projectName: "MutinyBIM Showcase" }));
    expect(existingSheetSvg).not.toContain("atan2(1, 1)");
    expect(existingSheetSvg).not.toContain("atan2(1, -1)");
  });

  it("shows on P-001 a short branch continued into its main with one shortest piece and a tee", () => {
    const branch = model.elements["p001-takeoff-branch-s1"];
    const piece = model.elements["p001-takeoff-join-s1"];
    const tee = model.elements["p001-takeoff-join-f1"];
    if (branch?.kind !== "run_segment" || piece?.kind !== "run_segment" || tee?.kind !== "run_fitting") throw new Error("the P-001 short takeoff was not seeded");
    // The branch stopped 30 mm short: it was pulled back, and one piece of the shortest length runs on into the tee.
    expect(branch.links.end).toEqual({ elementId: piece.id, port: "start" });
    expect(Math.hypot(piece.end.x - piece.start.x, piece.end.y - piece.start.y)).toBeCloseTo(model.settings.minStraightMm, 3);
    expect(tee.fittingType).toBe("tee");
    expect(tee.host?.segmentId).toBe("p001-takeoff-main-s1");
    expect(piece.end).toEqual(tee.position);

    const viewport = model.elements["vp-p001-short-takeoff"];
    expect(viewport?.kind === "viewport" && viewport.sheetId).toBe("sheet-p001");
    const view = buildViewScene(model, "view-p001-short-takeoff").scene;
    expect(view.tags.map((t) => t.elementId).sort()).toEqual(["p001-takeoff-branch-s1", "p001-takeoff-main-s1"]);
    const proof = sheetProof(model, "sheet-p001", { projectName: "MutinyBIM Showcase" });
    expect(proof.findings.filter((f) => f.kind === "collision")).toEqual([]);
    // The P-101 riser selects systems by service, independent of plan group visibility.
    const riser = model.elements["view-plumb-riser-water"];
    expect(riser?.kind === "view" && riser.props?.diagram?.hints?.hidden).toContain(branch.systemId);
    // Kept to that one view: every piece is in a group hidden everywhere else.
    const group = model.elements["group-p001-short-takeoff"];
    expect(group?.kind === "organization" && group.entry.type === "group" && group.entry.defaultVisibility).toBe("hide");
    for (const el of [branch, piece, tee, model.elements["p001-takeoff-main-s1"]]) expect(el && "groupId" in el && el.groupId).toBe("group-p001-short-takeoff");
  });

  it("prints the active-phase fixture check with its synthetic table on P-001", () => {
    const svg = sceneToSvg(buildSheetSceneFor(model, "sheet-p001", { projectName: "MutinyBIM Showcase" })).replace(/\u00a0/g, " ");
    expect(svg).toContain("Synthetic fixture table A");
    expect(svg).toMatch(/2 required, [0-9]+ modelled/);
    expect(svg).toMatch(/1 required, [0-9]+ modelled/);
  });

  it("shows on P-001 a 45° wye, a short stub and a drain resized with its branch fitting slid clear (#1116)", () => {
    const trunk = model.elements["p001-dwv-trunk-s1"];
    const arm = model.elements["p001-dwv-short-stub-s1"];
    if (trunk?.kind !== "run_segment" || arm?.kind !== "run_segment") throw new Error("the P-001 sanitary fitting rules were not seeded");
    const hosted = trunk.branches.map((id) => model.elements[id]).filter((f) => f?.kind === "run_fitting");
    // The 45° wye, placed with angleDeg: 45 on the sloped drain.
    const wye = hosted.find((f) => f.id.startsWith("p001-dwv-wye-"));
    expect(wye?.family).toBe("dwv.wye");
    expect(wye?.host?.angleDeg).toBe(45);
    // The short stub: 90 mm of 1-1/2" pipe, under the model's shortest straight piece, with its elbow fitting.
    const armLength = Math.hypot(arm.end.x - arm.start.x, arm.end.y - arm.start.y);
    expect(armLength).toBeCloseTo(90, 0);
    expect(armLength).toBeLessThan(model.settings.minStraightMm);
    expect(straightPiece(model.elements, arm).lengthMm).toBeGreaterThan(0);
    const outlet = model.elements["p001-dwv-foot-s1"];
    if (outlet?.kind !== "run_segment") throw new Error("Missing outlet from the drop");
    expect(outlet.start.z).toBe(100);
    expect(outlet.end.z).toBe(80);
    const foot = model.elements[outlet.links.start?.elementId ?? ""];
    expect(foot?.kind === "run_fitting" && foot.ports.some((p) => p.link?.elementId === "p001-dwv-short-stub-s2")).toBe(true);
    // The drain is 6" now, and the square branch slid from where it was drawn (2550 mm) to just clear of the elbow.
    expect(trunk.size).toEqual({ shape: "pipe", nominalMm: 6 * 25.4, material: "pvc" });
    const layout = hostedPipeLayout(model.elements, trunk);
    const branch = layout.spans.find((s) => s.id.startsWith("p001-dwv-branch-"));
    if (!branch) throw new Error("the P-001 branch fitting is not on the drain");
    expect(branch.s).toBeLessThan(2550);
    expect(branch.s + branch.half).toBeCloseTo(layout.hi, 1);
    expect(hostedSlidePlan(layout)).toEqual({ ok: true, slides: [] });

    const viewport = model.elements["vp-p001-dwv-rules"];
    expect(viewport?.kind === "viewport" && viewport.sheetId).toBe("sheet-p001");
    const proof = sheetProof(model, "sheet-p001", { projectName: "MutinyBIM Showcase" });
    expect(proof.findings.filter((f) => f.kind === "collision")).toEqual([]);
    const svg = sceneToSvg(buildSheetSceneFor(model, "sheet-p001", { projectName: "MutinyBIM Showcase" })).replace(/\u00a0/g, " ");
    expect(svg).toContain("SHOWCASE: SANITARY FITTING RULES");
    expect(svg).toContain("OPEN ON PURPOSE");
    expect(proof.findings.filter(f => f.kind === "note_overhang")).toEqual([]);
    expect(svg).toContain("Drop 62.5 mm over 3000 mm horizontal");
    expect(svg).toContain("Model against design");
    expect(svg).toContain("Exercise criterion B");
    // The sanitary riser and isometric on P-102 select systems by service: this one is hidden from both.
    for (const id of ["view-plumb-riser-dwv", "view-plumb-iso"]) {
      const diagram = model.elements[id];
      expect(diagram?.kind === "view" && diagram.props?.diagram?.hints?.hidden).toContain(trunk.systemId);
    }
    // Kept to that one view: every piece is in a group hidden everywhere else.
    const group = model.elements["group-p001-dwv-rules"];
    expect(group?.kind === "organization" && group.entry.type === "group" && group.entry.defaultVisibility).toBe("hide");
    for (const el of [trunk, arm, wye]) expect(el && "groupId" in el && el.groupId).toBe("group-p001-dwv-rules");
  });

  it("shows on P-001 an air admittance valve joined to the sanitary trap arm it vents (#1112)", () => {
    const arm = model.elements["p001-aav-arm-s2"];
    const takeoff = model.elements["p001-aav-vent-f1"];
    const riserPipe = model.elements["p001-aav-vent-s1"];
    const valve = model.elements["p001-aav-valve"];
    if (arm?.kind !== "run_segment" || takeoff?.kind !== "run_fitting" || riserPipe?.kind !== "run_segment" || valve?.kind !== "part") throw new Error("the P-001 air admittance valve detail was not seeded");
    // A vent takeoff hosted on the top of the sanitary trap arm; the riser above it ends on the valve's inlet.
    expect(arm.systemId).toBe("sys-p001-aav-sanitary");
    expect(arm.branches).toEqual([takeoff.id]);
    expect(takeoff).toMatchObject({ systemId: "sys-p001-aav-vent", host: { segmentId: arm.id, face: "top" } });
    expect(riserPipe).toMatchObject({ systemId: "sys-p001-aav-vent", links: { start: { elementId: takeoff.id, port: "branch" }, end: { elementId: valve.id, port: "vent_in" } } });
    expect(valve.links?.vent_in).toEqual({ elementId: riserPipe.id, port: "end" });
    expect(openEndsOf(model.elements, { ids: [valve.id] })).toEqual([]);

    for (const [viewportId, viewId] of [["vp-p001-aav", "view-p001-aav"], ["vp-p001-aav-riser", "view-p001-aav-riser"]] as const) {
      const viewport = model.elements[viewportId];
      expect(viewport?.kind === "viewport" && viewport.sheetId).toBe("sheet-p001");
      expect(viewport?.kind === "viewport" && viewport.viewId).toBe(viewId);
    }
    // The vent riser starts at the valve and ends on the drain; it no longer reads as a vent with no source.
    // Beside it, the stack vent goes from the top of the drainage stack through the roof (IPC 918.7).
    const words = (buildViewScene(model, "view-p001-aav-riser").scene.textBlocks ?? []).map((b) => b.layout.lines.map((l) => l.pieces.map((piece) => piece.text).join("").trim()).join(" "));
    expect(words).toEqual(expect.arrayContaining(["AAV-1 VENT (AAV)", "VENT (AAV) THRU ROOF", "TO DRAIN"]));
    expect(words.filter((w) => w === "TO DRAIN")).toHaveLength(2);
    expect(words.join(" ")).not.toMatch(/NO SOURCE CONNECTED|OPEN END/);
    // Leave the sanitary fittings detail (#1116) clear: every printed riser label, level datums included, sits outside that view's box.
    const sheet = buildSheetSceneFor(model, "sheet-p001", { projectName: "MutinyBIM Showcase" });
    const riserLabels = (sheet.textBlocks ?? []).filter((block) => block.itemId.startsWith("view-p001-aav-riser~"));
    expect(riserLabels.length).toBeGreaterThan(0);
    const fittings = model.elements["vp-p001-dwv-rules"];
    if (fittings?.kind !== "viewport") throw new Error("the P-001 sanitary fittings detail was not seeded");
    const [left, right] = [fittings.center.x - fittings.size.x / 2, fittings.center.x + fittings.size.x / 2];
    for (const block of riserLabels) expect(block.origin.x + block.layout.width <= left || block.origin.x >= right).toBe(true);
    const proof = sheetProof(model, "sheet-p001", { projectName: "MutinyBIM Showcase" });
    expect(proof.findings.filter((f) => f.kind === "collision")).toEqual([]);
    expect(validateModel(model).filter((i) => i.elementIds.some((id) => id.startsWith("p001-aav-")))).toEqual([]);
    // Kept to P-001: the demo systems are hidden on the building's own DWV riser and isometric, and every piece is in a group hidden elsewhere.
    for (const id of ["view-plumb-riser-dwv", "view-plumb-iso"]) {
      const view = model.elements[id];
      expect(view?.kind === "view" && view.props?.diagram?.hints?.hidden).toEqual(expect.arrayContaining(["sys-p001-aav-sanitary", "sys-p001-aav-vent"]));
    }
    const group = model.elements["group-p001-aav"];
    expect(group?.kind === "organization" && group.entry.type === "group" && group.entry.defaultVisibility).toBe("hide");
    for (const el of [arm, takeoff, riserPipe, valve, model.elements["p001-aav-sink"]]) expect(el && "groupId" in el && el.groupId).toBe("group-p001-aav");
    // The vent to the open air: the arm drains to a stack whose upright top continues on the vent system, up through a roof.
    const stackTop = model.elements["p001-aav-stack-s2"];
    const stackVent = model.elements["p001-aav-stack-vent-s1"];
    const roof = model.elements["p001-aav-roof"];
    if (stackTop?.kind !== "run_segment" || stackVent?.kind !== "run_segment" || roof === undefined) throw new Error("the P-001 stack vent was not seeded");
    expect(stackVent).toMatchObject({ systemId: "sys-p001-aav-vent", links: { start: { elementId: stackTop.id, port: "end" } } });
    const ventPipes = Object.values(model.elements).filter((el) => el.kind === "run_segment" && el.id.startsWith("p001-aav-stack-vent-s"));
    const ventTop = Math.max(...ventPipes.flatMap((el) => (el.kind === "run_segment" ? [el.start.z, el.end.z] : [])));
    const roofTop = highestRoofTopAt(model, { x: stackVent.start.x, y: stackVent.start.y });
    expect(roofTop).not.toBeNull();
    expect(ventTop).toBeGreaterThan(roofTop as number);
    for (const el of [stackTop, stackVent, roof, model.elements["p001-aav-co"]]) expect(el && "groupId" in el && el.groupId).toBe("group-p001-aav");
  });

  it("shows on P-001 an air admittance valve straight on the open top of a lavatory riser, through a reducer", () => {
    const branch = model.elements["p001-aav-lav-s1"];
    const riser = model.elements["p001-aav-lav-s2"];
    const reducer = model.elements["p001-aav-top-vent-f1"];
    const vent = model.elements["p001-aav-top-vent-s1"];
    const valve = model.elements["p001-aav-valve-top"];
    if (riser?.kind !== "run_segment" || reducer?.kind !== "run_fitting" || vent?.kind !== "run_segment" || valve?.kind !== "part") throw new Error("the P-001 riser-top valve was not seeded");
    if (branch?.kind !== "run_segment" || !branch.links.start || !branch.links.end) throw new Error("missing lavatory drain branch");
    expect(branch.systemId).toBe("sys-p001-aav-sanitary");
    expect(model.elements[branch.links.start.elementId]).toMatchObject({ host: { segmentId: "p001-aav-stack-s2" } });
    expect(branch.end.z - branch.start.z).toBeCloseTo(10, 3);
    expect(riser).toMatchObject({ systemId: branch.systemId, links: { start: { elementId: branch.links.end.elementId } }, size: { nominalMm: 2 * 25.4 } });
    expect(riser.start).toEqual(branch.end);
    // One plumb piece of 1½" vent from the riser's top to the valve, 4" above it; the reducer sits on the riser's top.
    expect(vent).toMatchObject({ systemId: "sys-p001-aav-top-vent", size: { nominalMm: 1.5 * 25.4 }, links: { start: { elementId: reducer.id, port: "b" }, end: { elementId: valve.id, port: "vent_in" } } });
    expect([vent.start.x - riser.end.x, vent.start.y - riser.end.y, vent.start.z - riser.end.z, vent.end.x - vent.start.x, vent.end.y - vent.start.y]).toEqual([0, 0, 0, 0, 0]);
    expect(vent.end.z - vent.start.z).toBeCloseTo(4 * 25.4, 3);
    expect(reducer).toMatchObject({ fittingType: "transition", ports: [{ link: { elementId: riser.id, port: "end" } }, { link: { elementId: vent.id, port: "start" } }] });
    expect(openEndsOf(model.elements, { ids: [valve.id] })).toEqual([]);
    for (const el of [branch, riser, reducer, vent, valve]) expect("groupId" in el && el.groupId).toBe("group-p001-aav");
    // Drawn on the P-001 plan of the detail, inside its crop; kept off the trap arm's vent riser diagram (its own vent system).
    const plan = model.elements["view-p001-aav"];
    if (plan?.kind !== "view") throw new Error("the P-001 AAV plan was not seeded");
    expect(vent.start.x > plan.cropMin.x && vent.start.x < plan.cropMax.x && vent.start.y > plan.cropMin.y && vent.start.y < plan.cropMax.y).toBe(true);
    const riserView = model.elements["view-p001-aav-riser"];
    expect(riserView?.kind === "view" && riserView.props?.diagram?.hints?.hidden).toEqual(expect.arrayContaining(["sys-p001-aav-top-vent"]));
  });

  it("shows on P-001 a lavatory's trap arm off the stack's side routed with no height: the waste's height, falling to the tee (#1243)", () => {
    const lav = model.elements["p001-aav-side-lav"];
    if (lav?.kind !== "part") throw new Error("the P-001 side lavatory was not seeded");
    const arm = Object.values(model.elements).filter((el): el is Extract<typeof el, { kind: "run_segment" }> => el.kind === "run_segment" && el.id.startsWith("p001-aav-side-arm-"));
    expect(arm).toHaveLength(1);
    const [pipe] = arm;
    if (!pipe) throw new Error("missing trap arm");
    expect(pipe).toMatchObject({ systemId: "sys-p001-aav-sanitary", size: { nominalMm: 1.25 * 25.4 }, links: { end: { elementId: lav.id, port: "waste" } } });
    const tee = pipe.links.start ? model.elements[pipe.links.start.elementId] : undefined;
    expect(tee).toMatchObject({ kind: "run_fitting", host: { segmentId: "p001-aav-stack-s2" } });
    // Falls from the waste to the stack at 1/4" per ft.
    const plan = Math.hypot(pipe.end.x - pipe.start.x, pipe.end.y - pipe.start.y);
    expect((pipe.end.z - pipe.start.z) / (plan / 304.8)).toBeCloseTo(0.25 * 25.4, 1);
    expect(lav.links?.waste?.elementId).toBe(pipe.id);
    expect("groupId" in lav && lav.groupId).toBe("group-p001-aav");
    const view = model.elements["view-p001-aav"];
    if (view?.kind !== "view") throw new Error("the P-001 AAV plan was not seeded");
    expect(lav.position.x > view.cropMin.x && lav.position.x < view.cropMax.x).toBe(true);
    const labels = buildViewScene(model, view.id).scene.primitives.filter((p) => p.kind === "text").map((p) => p.text);
    expect(labels.filter((label) => label === lav.mark)).toHaveLength(1);
    // The drain below the floor shares the same plan line. Only the stack's UP/DN mark belongs here.
    expect(labels.some((text) => /^3"\s*PVC$/.test(text))).toBe(false);
  });

  it("shows on P-001 an air admittance valve over a riser's top elbow, made a sanitary tee", () => {
    const branch = model.elements["p001-aav-lav2-s1"];
    const riser = model.elements["p001-aav-lav2-s2"];
    const valve = model.elements["p001-aav-valve-tee"];
    const vent = model.elements["p001-aav-tee-vent-s1"];
    if (riser?.kind !== "run_segment" || valve?.kind !== "part" || vent?.kind !== "run_segment") throw new Error("the P-001 riser-elbow valve was not seeded");
    if (branch?.kind !== "run_segment" || !branch.links.start || !branch.links.end) throw new Error("missing second drain branch");
    expect(model.elements[branch.links.start.elementId]).toMatchObject({ host: { segmentId: "p001-aav-stack-s2" } });
    expect(branch.end.z - branch.start.z).toBeCloseTo(10, 3);
    expect(riser.links.start?.elementId).toBe(branch.links.end.elementId);
    expect(riser.start).toEqual(branch.end);
    const arm = model.elements["p001-aav-lav2-s3"];
    const plan = model.elements["view-p001-aav"];
    if (arm?.kind !== "run_segment" || plan?.kind !== "view") throw new Error("missing trap arm or its plan");
    expect(arm.end.x).toBeGreaterThan(plan.cropMin.x);
    expect(arm.end.x).toBeLessThan(plan.cropMax.x);
    expect(arm.end.y).toBeGreaterThan(plan.cropMin.y);
    expect(arm.end.y).toBeLessThan(plan.cropMax.y);
    expect(model.elements["p001-aav-lav2-f2"]).toBeUndefined();
    const tee = Object.values(model.elements).find((el) => el.kind === "run_fitting" && el.host?.segmentId === riser.id);
    expect(tee).toMatchObject({ family: "dwv.sanitary_tee", systemId: "sys-p001-aav-sanitary", position: { z: 2 * 304.8 } });
    expect(vent.end.z - 2 * 304.8).toBeCloseTo(6 * 25.4, 3);
    // The riser runs on 100 mm past the arm, then 1½" vent straight up into the valve.
    expect(riser.end.z - 2 * 304.8).toBeCloseTo(100, 0);
    expect(vent).toMatchObject({ systemId: "sys-p001-aav-top-vent", links: { end: { elementId: valve.id, port: "vent_in" } } });
    expect([vent.start.x - riser.end.x, vent.start.y - riser.end.y, vent.start.z - riser.end.z, vent.end.x - vent.start.x, vent.end.y - vent.start.y]).toEqual([0, 0, 0, 0, 0]);
    expect(openEndsOf(model.elements, { ids: [valve.id] })).toEqual([]);
    for (const el of [branch, riser, vent, valve, tee]) expect(el && "groupId" in el && el.groupId).toBe("group-p001-aav");
  });

  it("keeps the P-001 tee valve's live mark clear of the drain in plan and on the sheet", () => {
    const valve = model.elements["p001-aav-valve-tee"];
    if (valve?.kind !== "part") throw new Error("missing tee valve");
    const viewId = "view-p001-aav";
    for (const { primitives } of [buildViewScene(model, viewId).scene, buildSheetSceneFor(model, "sheet-p001", { projectName: "Showcase" })]) {
      const marks = primitives.filter((p) => p.kind === "text").filter((p) => p.text === valve.mark);
      expect(marks).toHaveLength(1);
      const label = marks[0]!;
      expect(label.anchor).toBe("middle");
      const halfWidth = paperTextWidth(label.text, label.size, label.bold) / 2;
      const min = { x: label.at.x - halfWidth, y: label.at.y - label.size };
      const max = { x: label.at.x + halfWidth, y: label.at.y };
      expect(primitives.filter((p) => p.kind === "line" && clipSegment(p.a, p.b, min, max))).toEqual([]);
    }
    const renamed = { ...model, elements: { ...model.elements, [valve.id]: { ...valve, mark: "AAV-X" } } };
    const marks = buildViewScene(renamed, viewId).scene.primitives.flatMap((p) => p.kind === "text" ? [p.text] : []);
    expect(marks).toContain("AAV-X");
    expect(marks).not.toContain(valve.mark);
  });

  it("prints the A-105 overview labels clear of nearby marks and section cuts", () => {
    const { primitives } = buildSheetSceneFor(model, "sheet-a105", { projectName: "Showcase" });
    const labels = primitives.filter((p) => p.kind === "text");
    const labelBounds = (text: string) => {
      const matches = labels.filter((p) => p.text === text);
      expect(matches).toHaveLength(1);
      const label = matches[0]!;
      expect(label.anchor).toBe("middle");
      const halfWidth = paperTextWidth(text, label.size, label.bold) / 2;
      return {
        min: { x: label.at.x - halfWidth, y: label.at.y - label.size },
        max: { x: label.at.x + halfWidth, y: label.at.y },
      };
    };
    for (const [first, second] of [["W101", "WC-1"], ["KS-1", "RECEPTION & BREAK"]] as const) {
      const a = labelBounds(first);
      const b = labelBounds(second);
      const gapX = Math.max(a.min.x, b.min.x) - Math.min(a.max.x, b.max.x);
      const gapY = Math.max(a.min.y, b.min.y) - Math.min(a.max.y, b.max.y);
      expect(Math.max(gapX, gapY)).toBeGreaterThan(0);
    }
    const cuts = primitives.filter((p) => p.kind === "line").filter((line) => line.dash && line.pen === "medium" && !line.tone);
    expect(cuts.length).toBeGreaterThan(0);
    const room = labelBounds("MEP / ELECTRICAL");
    expect(cuts.filter((line) => clipSegment(line.a, line.b, room.min, room.max))).toEqual([]);
  });

  it("hides tags on the overall water plan and keeps the enlarged-plan callout", () => {
    const overall = model.elements["view-plumb-water-l1"];
    const enlarged = model.elements["view-plumb-water-enlarged"];
    expect(overall?.kind === "view" ? overall.props?.hiddenDraftingCategories : undefined).toEqual(["tags"]);
    expect(enlarged?.kind === "view" ? enlarged.props?.hiddenDraftingCategories : undefined).toBeUndefined();
    const texts = (id: string) => buildViewScene(model, id).scene.primitives.flatMap((p) => (p.kind === "text" ? [p.text] : []));
    expect(texts("view-plumb-water-l1")).not.toContain("WH-1");
    expect(texts("view-plumb-water-enlarged")).toContain("WH-1");
    expect(calloutHead(model, { viewId: "view-plumb-water-enlarged" })).toMatchObject({ bottom: "P-101", resolved: true });
    expect(texts("view-plumb-water-l1")).toContain("P-101");
  });

  it("draws the floor slabs in a partial section whose cut line starts and ends inside the floor plate", () => {
    const view = model.elements["view-sec-partial-west"];
    const cut = view?.kind === "view" ? view.props?.section : undefined;
    const scale = view?.kind === "view" ? view.props?.scale : undefined;
    if (!cut || !scale) throw new Error("the Showcase has no partial section");
    const cutOnPaper = Math.hypot(cut.end.x - cut.start.x, cut.end.y - cut.start.y) / scale;
    // The Level 1 slab and the west roof deck lie under the whole cut line. The cut ends inside the Level 2 stair
    // opening, so the Level 2 slab is cut from the start of the line to the opening's edge and no floor is drawn across the hole.
    const l2 = model.elements["slab-l2-main"];
    const stairHole = l2?.kind === "slab" && l2.placement?.kind === "area" ? l2.placement.holes?.find((h) => h.some((q) => q.x > cut.start.x && q.x < cut.end.x) && Math.min(...h.map((q) => q.y)) < cut.start.y && Math.max(...h.map((q) => q.y)) > cut.start.y && h.length === 4) : undefined;
    if (!stairHole) throw new Error("the Showcase's Level 2 stair opening no longer crosses the partial section");
    const toOpeningOnPaper = (Math.min(...stairHole.map((q) => q.x)) - cut.start.x) / scale;
    const widths = buildViewScene(model, "view-sec-partial-west").scene.primitives.flatMap((p) => {
      if (p.kind !== "fill" || p.grey <= 0 || p.grey >= 1) return [];
      const xs = p.points.map((q) => q.x);
      return [Math.max(...xs) - Math.min(...xs)];
    });
    expect(widths.filter((w) => Math.abs(w - cutOnPaper) < 0.5).length).toBeGreaterThanOrEqual(2);
    expect(widths.filter((w) => Math.abs(w - toOpeningOnPaper) < 0.5).length).toBeGreaterThanOrEqual(1);
    expect(widths.filter((w) => Math.abs(w - cutOnPaper) < 0.5 || Math.abs(w - toOpeningOnPaper) < 0.5).length).toBeGreaterThanOrEqual(3);
    expect(documentIndex(model).viewportByView.get("view-sec-partial-west")?.sheetId).toBe("sheet-a201");
  });

  it("labels the architect's rooms Stair 1 on A-101 and Roof Mechanical on the A-106 roof plan (#61 IFC room bodies)", () => {
    const svgOf = (sheetId: string) => sceneToSvg(buildSheetSceneFor(model, sheetId, { projectName: "Showcase" })).replace(/ /g, " ");
    expect(svgOf("sheet-a101")).toContain("STAIR 1");
    expect(svgOf("sheet-a106")).toContain("ROOF MECHANICAL");
    expect(documentIndex(model).viewportByView.get("view-plan-roof")?.sheetId).toBe("sheet-a106");
  });

  it("keeps A-103’s room schedule clear of the Print Room 105 note", () => {
    const sheet = model.elements["sheet-a103"];
    const note = model.elements["a103-passage-widths"];
    if (sheet?.kind !== "sheet" || note?.kind !== "drawing_item") throw new Error("Missing A-103 or its width note");
    const rooms = sheetViewports(model, sheet).find(({ viewport }) => viewport.id === "vp-sched-rooms");
    if (!rooms) throw new Error("Missing room schedule");
    const { center, size } = frameForViewport(model, rooms.viewport, rooms.view);
    expect(center.y + size.y / 2 + 6).toBeLessThanOrEqual(note.points[0]!.y);
  });

  it("prints the open D104 width conflict and the provisional plan choice on A-103", () => {
    expect(model.elements["d-104"]).toMatchObject({ kind: "opening", mark: "D104", width: Math.round(42 * 25.4) });
    const q = model.elements["q-a103-d104-width"];
    if (q?.kind !== "question") throw new Error("Missing door width question");
    expect(q).toMatchObject({ number: "RFI-104", anchor: { elementIds: ["d-104"] }, status: "open", askOf: "Architect" });
    expect(Object.fromEntries(q.externalRefs!.map(r => [r.provider, r.ref]))).toEqual({
      "conflict.about": "D104 width", "conflict.a": "A-101 plan", "conflict.a.says": "42 in",
      "conflict.b": "Sample hardware schedule", "conflict.b.says": "36 in", "conflict.follows": "a",
    });
    const scene = buildSheetSceneFor(model, "sheet-a103", { projectName: "Showcase" });
    const cells = scene.primitives.filter(p => p.kind === "text").map(p => p.text.replace(/\u00a0/g, " "));
    expect(cells).toEqual(expect.arrayContaining([
      q.number, "D104 width", "A-101 plan — 42 in", "Sample hardware schedule — 36 in", "MODEL FOLLOWS", "A-101 plan", q.askOf, q.status,
    ]));
    expect(sheetProof(model, "sheet-a103").findings).toEqual([]);
  });

  it("prints the same C2S offset on A-103 as the linked drawing check", () => {
    const engine = new LintEngine();
    engine.build(model);
    const findings = engine.check({ config: DEFAULT_LINT_CONFIG, onlyRules: ["off-linked-drawing"] });
    const sample = findings.find(f => f.elementIds.includes("cad-arch-plan-l1") && f.elementIds.includes("col-l1-2s"));
    expect(sample?.message).toContain('17.642" off A-101_Arch_Floor_Plan.dwg (A-GRID)');
    const scene = buildSheetSceneFor(model, "sheet-a103", { projectName: "Showcase" });
    const note = scene.textBlocks?.find(block => block.itemId === "note-a103-drawing-offsets");
    const text = note?.layout.lines.map(line => line.pieces.map(piece => piece.text).join("")).join(" ");
    expect(text).toContain('Column C2S is 17.642" off the nearest line on A-GRID.');
  });

  it("shows a partition retyped to the 8 in CMU on sheet A-103, drawn at the CMU's 7 5/8 in", () => {
    const thick = (id: string) => {
      const w = model.elements[id];
      return w?.kind === "wall" ? [w.typeId, w.thickness, w.wallType] : null;
    };
    expect(thick("type-swap-partition")).toEqual(["architecture.type.interior_partition", 124, 'Interior partition 4 7/8"']);
    expect(thick("type-swap-cmu")).toEqual(["architecture.type.exterior_cmu_8", 194, 'Exterior 8" CMU']);
    expect(documentIndex(model).viewportByView.get("view-type-swap")?.sheetId).toBe("sheet-a103");
    const svg = sceneToSvg(buildSheetSceneFor(model, "sheet-a103", { projectName: "Showcase" })).replace(/ /g, " ");
    expect(svg).toContain("TYPE SWAP: PARTITION TO 8&quot; CMU");
  });

  it("prints the duration reader's results for explicit and unitless ratings on A-103", () => {
    const scene = buildSheetSceneFor(model, "sheet-a103", { projectName: "Showcase" });
    const note = scene.textBlocks?.find(block => block.itemId === "note-a103-rating-durations");
    const lines = note?.layout.lines.map(line => line.pieces.map(piece => piece.text).join("").trim());
    expect(lines).toEqual(expect.arrayContaining(["60 min = 60 minutes", "1 h = 60 minutes", "1-hour = 60 minutes", "90 = no unit"]));
  });

  it("shows the saved sub-rooms and read-only example on A-103", () => {
    expect(model.elements["w-dh-office-stem"]).toMatchObject({ kind: "wall", height: 450, placement: { startOffsetMm: -600 } });
    const office = model.elements["sp-219"];
    if (office?.kind !== "space" || office.bounds.kind !== "bounded") throw Error("Expected a wall-bounded office");
    expect(office.bounds.boundary.map(b => b.elementId)).not.toContain("w-dh-office-stem");
    expect(Math.max(...office.bounds.outline.map(p => p.x))).toBeGreaterThan(225 * 304.8);
    for (const id of ["sp-219", "sp-219a", "sp-219b", "sp-219-line", "dc-zone-219-lights"]) {
      expect(model.elements[id]).toMatchObject({ groupId: "grp-demolition", phaseCreated: "phase-2-data-center" });
    }
    const svg = sceneToSvg(buildSheetSceneFor(model, "sheet-a103", { projectName: "Showcase" })).replace(/\u00a0/g, " ");
    expect(svg).toContain(">219A</text>");
    expect(svg).toContain(">219B</text>");
    expect(svg).toContain("room-rejoin-review");
    expect(svg).toContain("showcase=true");
  });

  it("preserves the specified southwest corner of Print / Plotter 105 on sheet A-101", () => {
    const sheet = buildSheetSceneFor(model, "sheet-a101", { projectName: "Showcase" });
    expect(sceneToSvg(sheet).replace(/\u00a0/g, " ")).toContain("at the southwest corner");
    expect(model.elements["w-l1-print-w"]).toMatchObject({
      kind: "wall", endAttachments: { start: { wallId: "w-l1-print-s", part: "start" } },
    });
    const rules = activeLintRules().filter(rule => rule.id === "wall-end-junction");
    expect(rules).toHaveLength(1);
    const engine = new LintEngine(rules);
    engine.build(model);
    expect(engine.check({ config: DEFAULT_LINT_CONFIG })).toEqual([]);
  });

  it("binds the U-stair at the south edge of the Level 2 opening on A-102", () => {
    const sheet = buildSheetSceneFor(model, "sheet-a102", { projectName: "Showcase" });
    expect(sceneToSvg(sheet).replace(/\u00a0/g, " ")).toContain("south edge of the opening");
    expect(asStair(model.elements["stair-main"]!)?.arrivalSlabId).toBe("slab-l2-main");
    const rules = activeLintRules().filter(rule => rule.id === "architecture.stair_arrival");
    expect(rules).toHaveLength(1);
    const engine = new LintEngine(rules);
    engine.build(model);
    expect(engine.check({ config: DEFAULT_LINT_CONFIG })).toEqual([]);
  });

  it("brings the Level 2 wall heads to the west shed roof shown on sheet A-201", () => {
    const sheet = buildSheetSceneFor(model, "sheet-a201", { projectName: "Showcase" });
    expect(sceneToSvg(sheet).replace(/\u00a0/g, " ")).toContain("underside of the shed roof");

    const attached = active.filter(el => el.kind === "wall" && el.placement?.kind === "line" && el.placement.topSurface?.elementId === "roof-west-shed");
    expect(attached.map(wall => wall.id)).toContain("w-l2-core");
    const rules = activeLintRules().filter(rule => rule.id === "wall-junction-clearance");
    expect(rules).toHaveLength(1);
    const engine = new LintEngine(rules);
    engine.build(model);
    expect(engine.check({ config: DEFAULT_LINT_CONFIG })).toEqual([]);
  });

  it("checks the Level 1 core wall's base against the ground-floor slab shown on sheet A-201", () => {
    const sheet = buildSheetSceneFor(model, "sheet-a201", { projectName: "Showcase" });
    expect(sceneToSvg(sheet).replace(/\u00a0/g, " ")).toContain("on the main ground-floor slab");

    const wall = model.elements["w-l1-core"];
    if (wall?.kind !== "wall" || wall.placement?.kind !== "line" || !wall.placement.baseSurface) {
      throw new Error("The Showcase core wall has no base binding");
    }
    const binding = wall.placement.baseSurface;
    expect(binding).toMatchObject({ to: "floor", elementId: "slab-l1-main" });
    expect(binding.offsetMm ?? 0).toBe(0);

    const ruleId = "wall-floor-junction-clearance";
    const rules = activeLintRules().filter(rule => rule.id === ruleId);
    expect(rules).toHaveLength(1);
    const engine = new LintEngine(rules);
    engine.build(model);
    expect(engine.check({ config: DEFAULT_LINT_CONFIG })).toEqual([]);

    // Mimic an imported wall whose stored base has yet to follow its intended offset.
    const staleWall = { ...wall, placement: { ...wall.placement, baseSurface: { ...binding, offsetMm: 150 } } };
    engine.build({
      ...model,
      elements: { ...model.elements, [wall.id]: staleWall },
      settings: { ...model.settings, unitSystem: "metric" },
    });
    expect(engine.check({ config: DEFAULT_LINT_CONFIG })).toEqual([
      expect.objectContaining({
        rule: ruleId,
        elementIds: ["slab-l1-main", wall.id],
        message: expect.stringMatching(/0 mm from the slab top.+planned 150 mm above/),
        at: expect.objectContaining({ z_ft: 0 }),
      }),
    ]);
  });

  it("shows the core wall meeting the Level 2 slab on A-201 and flags a shortened wall", () => {
    const sheet = buildSheetSceneFor(model, "sheet-a201", { projectName: "Showcase" });
    expect(sceneToSvg(sheet).replace(/\u00a0/g, " ")).toContain("At grid 2, its head meets the underside of the Level 2 slab.");

    const wall = model.elements["w-l1-core"];
    const slab = model.elements["slab-l2-main"];
    const level = model.elements["L2"];
    if (wall?.kind !== "wall" || wall.placement?.kind !== "line" || slab?.kind !== "slab" || level?.kind !== "level") {
      throw new Error("Missing Showcase core wall or Level 2 slab");
    }
    expect(wall.placement.topSurface).toEqual({ to: "structure", elementId: slab.id });
    expect(wall.height).toBe(level.elevationMm - slab.thickness);

    const rule = "wall-top-slab-clearance";
    const engine = new LintEngine(activeLintRules().filter(r => r.id === rule));
    engine.build(model);
    expect(engine.check({ config: DEFAULT_LINT_CONFIG })).toEqual([]);

    const shortWall = { ...wall, height: wall.height - 50 };
    engine.build({
      ...model,
      elements: { ...model.elements, [wall.id]: shortWall },
      settings: { ...model.settings, unitSystem: "metric" },
    });
    expect(engine.check({ config: DEFAULT_LINT_CONFIG })).toEqual([
      expect.objectContaining({
        rule, elementIds: [slab.id, wall.id],
        message: expect.stringContaining("50 mm below the slab underside"),
        at: expect.objectContaining({ z_ft: expect.closeTo(shortWall.height / 304.8, 4) }),
      }),
    ]);
  });

  it("passes model validation cleanly with coordinated architecture and MEP elements", () => {
    expect(model.modelId).toBe("showcase-test");
    expect(validateModel(model)).toEqual([]);

    const count = (kind: string) => active.filter((el) => el.kind === kind).length;
    expect(count("level")).toBe(4);
    expect(count("wall")).toBeGreaterThanOrEqual(25);
    expect(count("opening")).toBeGreaterThanOrEqual(17);
    expect(count("space")).toBe(22); // 19 parent spaces, the two sub-rooms in 219, and M-309's return plenum.
    expect(count("grid")).toBe(30); // 17, plus S-520's five anchored-footing grid lines and S-530's eight grid-head demonstration lines
    // Three building roofs plus the P-001 vent detail, M-212 wing, A-202 partition,
    // A-501 cool roof, A-1097 gable roof, A-1110 clay barrel tile gable and the M-307 stand-in roof.
    expect(count("architecture.roof")).toBe(10);
    expect(count("architecture.stair")).toBe(1);
    expect(count("part")).toBeGreaterThanOrEqual(70);
    expect(count("run_segment")).toBeGreaterThanOrEqual(45);
    expect(count("service_link")).toBeGreaterThanOrEqual(12);

    // Cut-sheet commercial equipment, fixtures & millwork resolve smooth non-ribbed PBR materials (solid, stone, or metallic sheet metal)
    for (const id of ["rtu-1", "ef-1", "gv-1", "wh-1", "wc-101", "lav-101", "ks-101", "sd-1", "lt-4", "wp-1", "vanity-l1", "cafe-island-l1"]) {
      const el = model.elements[id];
      expect(el).toBeDefined();
      const mat = el ? resolveElementMaterial(model, el) : null;
      expect(mat?.id).toBeTruthy();
      expect(["solid", "stone", "metal"]).toContain(mat?.pattern);
    }

    // Real-scale 2'×4' ACT ceiling tile grid on Studio 104 cloud: troffers (2'×4') & diffusers (2'×2') seat squarely inside tiles
    const studioCloud = model.elements["clg-l1-studio"];
    expect(studioCloud?.kind).toBe("ceiling");
    if (studioCloud?.kind === "ceiling") {
      expect(studioCloud.grid).toEqual({
        spacingXMm: TILE_4FT_MM,
        spacingYMm: TILE_2FT_MM,
        origin: { x: Math.round(36 * 304.8), y: Math.round(2 * 304.8) },
        rotationDeg: 0,
      });
      for (const trofferId of ["lt-4", "lt-5", "lt-6", "lt-7"]) {
        const p = model.elements[trofferId];
        expect(p?.kind).toBe("part");
        if (p?.kind === "part" && studioCloud.grid) {
          const snapped = ceilingGridCellCenter(studioCloud.grid, p.position);
          expect(Math.hypot(snapped.x - p.position.x, snapped.y - p.position.y)).toBeLessThanOrEqual(2);
        }
      }
      for (const airId of ["sd-1", "sd-2", "rg-1"]) {
        const p = model.elements[airId];
        expect(p?.kind).toBe("part");
        if (p?.kind === "part" && studioCloud.grid) {
          const snapped = ceilingGridCellCenter(studioCloud.grid, p.position, { deviceWidthMm: TILE_2FT_MM, deviceDepthMm: TILE_2FT_MM });
          expect(Math.hypot(snapped.x - p.position.x, snapped.y - p.position.y)).toBeLessThanOrEqual(2);
        }
      }
    }
  });

  it("keeps supply and return ducts clear and the four supply flex connections intact", () => {
    const parts = active.filter((el): el is Extract<typeof el, { kind: "part" }> => el.kind === "part");
    const cols = active.filter((el): el is Extract<typeof el, { kind: "column" }> => el.kind === "column");
    const partCategory = (p: Extract<(typeof active)[number], { kind: "part" }>) => {
      const pt = model.elements[p.typeId];
      return pt?.kind === "part_type" ? pt.definition.category : undefined;
    };

    const l1CeilingLights = parts.filter((p) => partCategory(p) === "lighting_fixture" && p.levelId === "L1" && !p.host);
    // The M-401 grilles, M-402 grilles, M-205/M-207 diffusers, M-208 registers, M-215 grilles, M-216 registers, M-217 diffusers, M-403 terminals, M-404 diffusers and M-405 grilles are standalone examples outside the campus.
    const detail = new Set<string>([...AIRFLOW_GRILLES, ...NECK_SWAP_GRILLES, ...TYPICAL_FLOOR_DIFFUSERS, REJOIN_DIFFUSER, ...CHANGE_HEIGHT_REGISTERS, ...SMALL_AIR_TERMINALS_PART_IDS, ...PART_LEVEL_GRILLES, ...REGISTER_DETAIL_IDS, ...AIR_SCHEMATIC_FIT_DIFFUSERS, DUCT_PRESSURE_DIFFUSER, DUCT_PRESSURE_DIFFUSER_OPEN, ...LINED_RETURN_GRILLES, ...SEQUENCE_PART_IDS]);
    const l1AirTerminals = parts.filter((p) => partCategory(p) === "air_terminal" && p.levelId === "L1" && !detail.has(p.id));
    expect(l1CeilingLights.length).toBeGreaterThanOrEqual(10);
    expect(l1AirTerminals.length).toBe(9);

    // Minimum clearance: lights vs air terminals >= 950 mm, lights vs columns >= 750 mm
    for (const l of l1CeilingLights) {
      for (const a of l1AirTerminals) {
        expect(Math.hypot(l.position.x - a.position.x, l.position.y - a.position.y)).toBeGreaterThanOrEqual(950);
      }
      for (const c of cols) {
        expect(Math.hypot(l.position.x - c.position.x, l.position.y - c.position.y)).toBeGreaterThanOrEqual(750);
      }
    }

    // All horizontal L1 plenum ducts sit cleanly above 9'-6" ceiling (2896 mm), below 11'-4" deck underside (3454 mm),
    // and completely outside the L1→L2 stairwell shaft (26.7'..33.5', 15.2'..27.4')
    const ducts = active.filter((el): el is Extract<typeof el, { kind: "run_segment" }> => el.kind === "run_segment" && el.domain === "duct" && el.systemId !== AIRFLOW_SYSTEM);
    const swMinX = Math.round(26.7 * 304.8);
    const swMaxX = Math.round(33.5 * 304.8);
    const swMinY = Math.round(15.2 * 304.8);
    const swMaxY = Math.round(27.4 * 304.8);
    // The campus building's plenum: synthetic demos far outside the lot (-48'..264' x -40'..108'), such as M-204's riser, keep their own heights.
    const onCampus = (d: { start: { x: number; y: number } }) => d.start.x > -48 * 304.8 && d.start.x < 264 * 304.8 && d.start.y > -40 * 304.8 && d.start.y < 108 * 304.8;
    for (const d of ducts) {
      if (d.id === "showcase-ohdoor-duct-s1") continue;
      const isHoriz = Math.abs(d.start.z - d.end.z) < 20;
      if (d.levelId === "L1" && isHoriz && d.start.z < 3658 && onCampus(d)) {
        const halfH = d.size.shape === "rect" ? d.size.height / 2 : d.size.shape === "round" ? d.size.diameter / 2 : 0;
        expect(d.start.z - halfH).toBeGreaterThanOrEqual(2896);
        expect(d.start.z + halfH).toBeLessThanOrEqual(3454);
        const segMinX = Math.min(d.start.x, d.end.x);
        const segMaxX = Math.max(d.start.x, d.end.x);
        const segMinY = Math.min(d.start.y, d.end.y);
        const segMaxY = Math.max(d.start.y, d.end.y);
        const overlapsShaft = segMaxX > swMinX && segMinX < swMaxX && segMaxY > swMinY && segMinY < swMaxY;
        expect(overlapsShaft).toBe(false);
      }
    }

    // Real `connect_into` flex connectors for SD-1..SD-4. The four return runs are rigid.
    const flexSegments = ducts.filter((d) => d.id.includes("-flex"));
    expect(flexSegments).toHaveLength(8);
    expect(flexSegments.every(d => d.systemId === "sys-sa")).toBe(true);

    // Zero 3D clashes between Supply Air and Return Air duct segments (including insulation wrap!)
    const ductAabb = (d: (typeof ducts)[number]) => {
      const ins = d.insulation?.thicknessMm ?? 0;
      const halfW = (d.size.shape === "rect" ? d.size.width / 2 : d.size.shape === "round" ? d.size.diameter / 2 : 0) + ins;
      const halfH = (d.size.shape === "rect" ? d.size.height / 2 : d.size.shape === "round" ? d.size.diameter / 2 : 0) + ins;
      const dx = Math.abs(d.end.x - d.start.x);
      const dy = Math.abs(d.end.y - d.start.y);
      const dz = Math.abs(d.end.z - d.start.z);
      const isVert = dz > 20 && dx < 20 && dy < 20;
      const isEW = dx >= dy && !isVert;
      const padX = isVert ? halfW : isEW ? 0 : halfW;
      const padY = isVert ? halfH : isEW ? halfW : 0;
      const padZ = isVert ? 0 : halfH;
      // Segment elevations are local to each level. Compare their occupied volumes in a common frame.
      const level = model.elements[d.levelId];
      if (level?.kind !== "level") throw new Error(`Unknown level for ${d.id}`);
      return {
        minX: Math.min(d.start.x, d.end.x) - padX,
        maxX: Math.max(d.start.x, d.end.x) + padX,
        minY: Math.min(d.start.y, d.end.y) - padY,
        maxY: Math.max(d.start.y, d.end.y) + padY,
        minZ: level.elevationMm + Math.min(d.start.z, d.end.z) - padZ,
        maxZ: level.elevationMm + Math.max(d.start.z, d.end.z) + padZ,
      };
    };
    const saDucts = ducts.filter((d) => d.systemId === "sys-sa");
    const raDucts = ducts.filter((d) => d.systemId === "sys-ra");
    const clashes: string[] = [];
    for (const s of saDucts) {
      const sb = ductAabb(s);
      for (const r of raDucts) {
        const rb = ductAabb(r);
        if (sb.maxX > rb.minX && sb.minX < rb.maxX && sb.maxY > rb.minY && sb.minY < rb.maxY && sb.maxZ > rb.minZ && sb.minZ < rb.maxZ) {
          clashes.push(`${s.id} x ${r.id}`);
        }
      }
    }
    expect(clashes).toEqual([]);
  });

  it("seeds the A-109 duct 70 mm above the specified track and 200 mm into the headroom zone", () => {
    const door = model.elements["showcase-ohdoor-door"];
    const duct = model.elements["showcase-ohdoor-duct-s1"];
    const doorType = model.elements["showcase-ohdoor-high-lift"];
    if (door?.kind !== "opening" || duct?.kind !== "run_segment" || duct.size.shape !== "rect" || doorType?.kind !== "element_type") {
      throw new Error("A-109 door, supply duct, or type is missing");
    }
    // The type changed from four to six panels after both doors were placed.
    expect(door.typeId).toBe(doorType.id);
    expect(doorType.values?.["architecture.sectional_section_count"]).toBe(6);
    expect(door.values?.["architecture.sectional_section_count"]).toBeUndefined();
    const control = model.elements["showcase-ohdoor-control"];
    if (control?.kind !== "opening") throw new Error("A-109 needs the unlined OH-2 control");
    expect(control).toMatchObject({ typeId: door.typeId, width: door.width, height: door.height });
    expect(openingCutOf(control, model.elements)).toEqual({ start: 0, end: 0, below: 0, above: 0 });
    expect(openingCutOf(door, model.elements)).toEqual({ start: 40, end: 75, below: 0, above: 90 });
    expect(control.values?.["architecture.sectional_section_count"]).toBeUndefined();
    // The A-109 trial duct is isolated from the building's air systems.
    for (const id of ["view-diag-air", "view-diag-hvac-system"]) {
      const view = model.elements[id];
      if (view?.kind !== "view") throw new Error("Missing building air schematic");
      expect(view.props?.diagram?.hints?.hidden).toContain(duct.systemId);
    }
    const zones = openingKeepOutZones(model, door);
    const headroom = zones.find((zone) => zone.id === "headroom");
    if (!headroom) throw new Error("A-109 sectional door has no headroom zone");
    const headroomMm = doorType.values?.["architecture.keep_out_headroom_mm"];
    if (typeof headroomMm !== "number") throw new Error("A-109 has no headroom dimension");
    const trackTopMm = headroom.bottomMm + Math.max(0, headroomMm - 270);
    const level = model.elements[duct.levelId];
    if (level?.kind !== "level") throw new Error("A-109 duct level is missing");
    const ductBottomMm = level.elevationMm + duct.start.z - duct.size.height / 2;
    expect(level.id).toBe("L1");
    expect(trackTopMm).toBe(3030);
    expect(ductBottomMm - trackTopMm).toBe(70);
    expect(headroom.topMm - ductBottomMm).toBe(200);

    // The architectural plan template hides ducts. Prove the two long edges
    // in plan and the two cross-section diagonals are actually on paper.
    const edges = (viewId: string, scale: number, width: number, height: number) =>
      buildViewScene(model, viewId).scene.primitives.filter(p => p.kind === "line"
        && Math.abs(Math.abs(p.a.x - p.b.x) * scale - width) < 0.1
        && Math.abs(Math.abs(p.a.y - p.b.y) * scale - height) < 0.1);
    expect(edges("view-ohdoor-high-lift", 24, 3400, 0)).toHaveLength(2);
    // Both pairs of plan guides run to the same depth as the 3D tracks, regardless of the hole.
    expect(edges("view-ohdoor-high-lift", 24, 0, 2019)).toHaveLength(4);
    expect(edges("view-ohdoor-track-section", 12, duct.size.width, duct.size.height)).toHaveLength(2);
  });

  it("circuits RTU-1, WH-1, EF-1, and interior + exterior luminaires and populates all 6 live diagrams", () => {
    const links = active.filter((el): el is Extract<typeof el, { kind: "service_link" }> => el.kind === "service_link");
    const hasMember = (sourceId: string, elementId: string) =>
      links.some((l) => l.source.elementId === sourceId && l.members.some((m) => m.elementId === elementId));

    expect(hasMember("hp-1", "disc-rtu-1")).toBe(true);
    expect(hasMember("disc-rtu-1", "rtu-1")).toBe(true);
    expect(hasMember("hp-1", "wh-1")).toBe(true);
    expect(hasMember("hp-1", "wp-1")).toBe(true);
    expect(hasMember("lp-1", "ef-1")).toBe(true);

    const views = active.filter((el): el is Extract<typeof el, { kind: "view" }> => el.kind === "view");
    const view3d = views.find((v) => v.id === "view-3d-hero");
    expect(view3d?.viewType).toBe("three_d");
    expect(view3d?.props?.projection).toBe("perspective");
    expect(view3d?.props?.camera3d?.fovDeg).toBe(40);

    // All 6 live diagrams evaluate richly from the model graph
    for (const vid of ["view-diag-air", "view-oneline", "view-controls", "view-plumb-riser-water", "view-plumb-riser-dwv", "view-plumb-iso"]) {
      const v = views.find((el) => el.id === vid);
      expect(v).toBeDefined();
      const ev = v ? evaluateDiagram(model.elements, v, "imperial") : null;
      expect(ev?.items.length ?? 0).toBeGreaterThan(20);
    }

    // The final model includes separate data center equipment added after placing this viewport.
    const e201 = model.elements["vp-oneline"];
    const oneLine = model.elements["view-oneline"];
    if (e201?.kind !== "viewport" || oneLine?.kind !== "view") throw new Error("Missing E-201 one-line");
    const diagram = evaluateDiagram(model.elements, oneLine, "imperial")!;
    expect(diagram.equipment).toEqual(expect.arrayContaining(["mdp", "hp-1", "t-1", "lp-1", "rtu-1", "rec-tl", "sd-1e", "sd-2d"]));
    const labels = diagram.items.flatMap((item) => item.shape === "text"
      ? (item.note?.paragraphs ?? []).map((p) => p.runs.map((r) => r.text).join(""))
      : []);
    expect(labels).toContain("100A MCB");
    expect(labels).toContain("100A, 80A FUSES");
    expect(diagram.extent.max.x - diagram.extent.min.x).toBeLessThanOrEqual(e201.size.x);
    expect(diagram.extent.max.y - diagram.extent.min.y).toBeLessThanOrEqual(e201.size.y);

    // Discipline & system filters use canonical category and service:<id> keys (resolved through bound View Templates)
    const archL1 = views.find((v) => v.id === "view-plan-l1");
    const archL1Props = archL1 ? resolveViewProps(model.elements, archL1).props : undefined;
    expect(archL1Props?.categoryOverrides?.duct?.visible).toBe(false);
    expect(archL1Props?.categoryOverrides?.lighting_fixtures?.visible).toBe(false);

    const powerL1 = views.find((v) => v.id === "view-elec-power");
    const powerL1Props = powerL1 ? resolveViewProps(model.elements, powerL1).props : undefined;
    expect(powerL1Props?.categoryOverrides?.["electrical.lighting_control"]?.visible).toBe(false);

    const lightingL1 = views.find((v) => v.id === "view-elec-ltg");
    const lightingL1Props = lightingL1 ? resolveViewProps(model.elements, lightingL1).props : undefined;
    expect(lightingL1Props?.categoryOverrides?.["electrical.receptacle"]?.visible).toBe(false);

    const waterL1 = views.find((v) => v.id === "view-plumb-water-l1");
    const waterL1Props = waterL1 ? resolveViewProps(model.elements, waterL1).props : undefined;
    expect(waterL1Props?.categoryOverrides?.["service:sanitary"]?.visible).toBe(false);
    expect(waterL1Props?.categoryOverrides?.["service:vent"]?.visible).toBe(false);

    const dwvL1 = views.find((v) => v.id === "view-plumb-dwv-l1");
    const dwvL1Props = dwvL1 ? resolveViewProps(model.elements, dwvL1).props : undefined;
    expect(dwvL1Props?.categoryOverrides?.["service:domestic_cold_water"]?.visible).toBe(false);
    expect(dwvL1Props?.categoryOverrides?.["service:domestic_hot_water"]?.visible).toBe(false);

    // Exterior water meter (MTR-1) and sanitary manhole (MH-1) keep >= 5'-0" IPC 603.2 separation; FCO-1 extends via parametric riser_height
    const mtr = model.elements["mtr-1"];
    const mh = model.elements["mh-1"];
    const fco = model.elements["fco-1"];
    expect(mtr?.kind).toBe("part");
    expect(mh?.kind).toBe("part");
    expect(fco?.kind).toBe("part");
    if (mtr?.kind === "part" && mh?.kind === "part") {
      expect(Math.hypot(mtr.position.x - mh.position.x, mtr.position.y - mh.position.y)).toBeGreaterThanOrEqual(1524);
    }
    if (fco?.kind === "part") {
      expect(Number(fco.values?.riser_height ?? 0)).toBeGreaterThanOrEqual(450);
    }
  });

  it("E-201 prints live outage and emergency supply results from the electrical reads", () => {
    const check = (m: typeof model) => {
      const link = m.elements["fdr-hp1"];
      if (link?.kind !== "service_link") throw new Error("Missing HP-1 feeder");
      const outage = outageFrom(m.elements, { linkId: link.id });
      if (!outage) throw new Error("No outage result");
      const { lifeSafety } = standbyReport(m.elements, null);
      const text = buildSheetSceneFor(m, "sheet-e201", { projectName: "Showcase" }).primitives
        .flatMap((p) => p.kind === "text" ? [p.text] : []).join(" ").replace(/\u00a0/g, " ");
      expect(text).toContain(`${outage.lost.length} loads lost, ${outage.rooms.length} rooms affected, ${outage.held.length} held`);
      expect(text).toContain(" / 1 declared / ");
      expect(text).toContain("2 generators, 4 UPS");
      expect(text).toContain(`${lifeSafety.traced} traced, ${lifeSafety.onOwnBattery} on battery, ${lifeSafety.findings.length} untraced`);
      return { outage, lifeSafety };
    };
    const before = check(model);
    const fixture = before.outage.lost.find((p) => p.category === "lighting_fixture");
    const lamp = fixture && model.elements[fixture.id];
    if (lamp?.kind !== "part") throw new Error("No ordinary fixture on HP-1");
    const after = check({ ...model, elements: { ...model.elements, [lamp.id]: { ...lamp, values: { ...lamp.values, "electrical.emergency_mode": "battery_pack" } } } });
    expect(after.outage.lost).toHaveLength(before.outage.lost.length - 1);
    expect(after.lifeSafety.onOwnBattery).toBe(before.lifeSafety.onOwnBattery + 1);
  });

  it("E-204 shows panel HP-1 under two registered demand rule sets: same connected load, different demand (#1098)", () => {
    const rulesOf = (viewId: string) => {
      const view = model.elements[viewId];
      return view?.kind === "view" ? (view.props as { formSchedule?: { elementId?: string; rules?: string } }).formSchedule : undefined;
    };
    expect(rulesOf("view-sched-hp1-demand-standard")).toMatchObject({ elementId: "hp-1", rules: "nec-2023" });
    expect(rulesOf("view-sched-hp1-demand-hospital")).toMatchObject({ elementId: "hp-1", rules: "nec-2023-hospital" });
    const loads = (occupancy?: string) =>
      ELECTRICAL_SCRIPT_READS.find((entry) => entry.id === "electrical.loads")!.run(model, { panel: "HP-1", nec_edition: "2023", ...(occupancy ? { occupancy } : {}) }) as { rules: { id: string }; demand: { connectedVa: number; demandVa: number } };
    const standard = loads();
    const hospital = loads("hospital");
    expect(standard.rules.id).toBe("nec-2023");
    expect(hospital.rules.id).toBe("nec-2023-hospital");
    expect(hospital.demand.connectedVa).toBe(standard.demand.connectedVa);
    expect(hospital.demand.demandVa).toBeLessThan(standard.demand.demandVa);
    // The third schedule names a profile saved in the project; its override and reason travel with the model.
    expect(rulesOf("view-sched-hp1-demand-project")).toMatchObject({ elementId: "hp-1", rules: "showcase.hp1-lighting-controls" });
    const project = ELECTRICAL_SCRIPT_READS.find((entry) => entry.id === "electrical.loads")!.run(model, { panel: "HP-1", profile: "showcase.hp1-lighting-controls" }) as typeof standard & { demand: { lines: { key: string; cite: string[] }[] } };
    expect(project.rules.id).toBe("showcase.hp1-lighting-controls");
    expect(project.demand.connectedVa).toBe(standard.demand.connectedVa);
    expect(project.demand.demandVa).toBeLessThan(standard.demand.demandVa);
    expect(project.demand.demandVa).toBeGreaterThan(hospital.demand.demandVa);
    expect(project.demand.lines.find((l) => l.key === "lighting")!.cite.join(" ")).toContain("not a code value");
    const printed = evaluateFormSchedule(model, { kind: "panel", elementId: "hp-1", template: builtinFormTemplate("panel"), rules: "showcase.hp1-lighting-controls" });
    expect(printed.footer).toBe("Demand: Showcase project profile: lighting controls");
    // LP-1 names its own profile with a reason: its E-101 schedule (which stores nec-2023) prints both, and the figures are unchanged.
    const lp1 = evaluateFormSchedule(model, { kind: "panel", elementId: "lp-1", template: builtinFormTemplate("panel"), rules: "nec-2023" });
    expect(lp1.footer).toBe("Demand: Showcase project profile: receptacles at 100%. Set on LP-1: Showcase example: studio bench receptacles run together");
    const lp1Loads = ELECTRICAL_SCRIPT_READS.find((entry) => entry.id === "electrical.loads")!.run(model, { panel: "LP-1", nec_edition: "2023" }) as typeof standard;
    const lp1Standard = ELECTRICAL_SCRIPT_READS.find((entry) => entry.id === "electrical.loads")!.run(model, { panel: "LP-1", nec_edition: "2023", method: "standard" }) as typeof standard;
    expect(lp1Loads.rules.id).toBe("showcase.lp1-receptacles");
    expect(lp1Standard.rules.id).toBe("nec-2023");
    expect(lp1Loads.demand.demandVa).toBeCloseTo(lp1Standard.demand.demandVa, 6);
    const scene = buildSheetSceneFor(model, "sheet-e204", { projectName: "MutinyBIM Showcase" });
    expect(scene.textBlocks?.length ?? 0).toBeGreaterThanOrEqual(1);
    // What a person reads on the printed sheets: each schedule's Demand line and the inventory-only comparison.
    const printedDemandLines = (sheetScene: typeof scene) =>
      sheetScene.primitives.flatMap((p) => (p.kind === "text" && p.text.startsWith("Demand:") ? [p] : []));
    const e204Lines = printedDemandLines(scene);
    expect(e204Lines.map((p) => p.text).sort()).toEqual(["Demand: NEC 2023 Article 220", "Demand: NEC 2023 Article 220 (hospital lighting)", "Demand: Showcase project profile: lighting controls"]);
    const e101Lines = printedDemandLines(buildSheetSceneFor(model, "sheet-e101", { projectName: "MutinyBIM Showcase" }));
    expect(e101Lines.map((p) => p.text)).toContain(lp1.footer);
    for (const line of [...e204Lines, ...e101Lines]) {
      expect(line.size).toBeGreaterThanOrEqual(1.5);
      expect(line.at.x).toBeGreaterThan(0);
      expect(line.at.x).toBeLessThan(scene.paper.x);
      expect(line.at.y).toBeGreaterThan(0);
      expect(line.at.y).toBeLessThan(scene.paper.y);
    }
    // The shared rule's words for a recorded code that isn't the NEC (#1512), while the Showcase itself stays on the NEC.
    expect(JSON.stringify(model.elements["note-e204-recorded-code"])).toContain("This project's electrical code is I.S. 10101 2020. MutinyBIM has no tables for it.");
    expect(modelCodeOutsideNec(model)).toBeNull();
    const note = model.elements["note-e204-demand-profiles"];
    const noteText = JSON.stringify(note);
    expect(noteText).toContain("All four schedules read panel HP-1");
    expect(scene.primitives.some((p) => p.kind === "text" && p.text.includes("Inventory only"))).toBe(true);
    expect(scene.primitives.some((p) => p.kind === "text" && p.text.includes("INVENTORY SUBTOTAL"))).toBe(true);
    expect(noteText).not.toContain("Both schedules");
  });

  it("renders all expected sheets cleanly with resolved callouts and passing normal + egress photometrics", () => {
    const sheets = active.filter((el): el is Extract<typeof el, { kind: "sheet" }> => el.kind === "sheet");
    const doorHoleSheet = "A-1098";
    const wallOpeningSheet = "M-211";
    const regionSheet = "G-907";
    const connectorSheet = "M-210";
    expect(sheets.map((s) => s.number).sort()).toEqual([
      "A-101",
      "A-102",
      "A-103",
      "A-104",
      "A-105",
      "A-106",
      "A-107",
      "A-1076",
      "A-1077",
      "A-1080",
      "A-109",
      "A-1090",
      "A-1093",
      "A-1095",
      "A-1096",
      "A-1097",
      "A-1099",
      "A-1100",
      "A-1101",
      "A-1102",
      "A-1110",
      "A-151",
      "A-201",
      "A-202",
      "A-301",
      "A-302",
      "A-501",
      "BA-101",
      "BA-102",
      "BA-103",
      "BA-104",
      "BA-105",
      "BA-201",
      "BA-202",
      "BA-203",
      "BA-204",
      "BA-205",
      "C-001",
      "C-100",
      "C-101",
      "C-102",
      "C-103",
      "C-104",
      "C-105",
      "C-106",
      "C-107",
      "C-108",
      "C-301",
      "C-302",
      "E-001",
      "E-101",
      "E-102",
      "E-104",
      "E-106",
      "E-152",
      "E-201",
      "E-202",
      "E-203",
      "E-204",
      "E-205",
      "G-023",
      "G-024",
      "G-025",
      "G-026",
      "G-027",
      "G-028",
      "G-029",
      "G-030",
      "G-031",
      "G-057",
      "G-058",
      "G-059",
      "G-061",
      "G-075",
      "G-439",
      "G-440",
      "G-700",
      "G-704",
      "G-705",
      "G-706",
      "G-707",
      "G-708",
      "G-709",
      "G-710",
      "G-711",
      "G-712",
      "G-721",
      "G-901",
      "G-902",
      "G-903",
      "G-904",
      "G-905",
      "G-908",
      "G-909",
      "G-910",
      "G-911",
      "G-912",
      "G-913",
      "G-914",
      "G-916",
      "G-917",
      "G-918",
      "G-921",
      "G-923",
      "M-101",
      "M-152",
      "M-201",
      "M-202",
      "M-203",
      "M-204",
      "M-205",
      "M-206",
      "M-207",
      "M-208",
      "M-209",
      "M-212",
      "M-213",
      "M-214",
      "M-215",
      "M-216",
      "M-217",
      "M-218",
      "M-219",
      "M-220",
      "M-301",
      "M-302",
      "M-303",
      "M-304",
      "M-305",
      "M-306",
      "M-307",
      "M-308",
      "M-309",
      "M-310",
      "M-311",
      "M-312",
      "M-313",
      "M-401",
      "M-402",
      "M-403",
      "M-404",
      "M-405",
      "M-501",
      "M-701",
      "P-001",
      "P-101",
      "P-102",
      "P-103",
      "P-104",
      "P-105",
      "P-106",
      "P-107",
      "P-108",
      "P-109",
      "P-110",
      "P-111",
      "P-112",
      "P-113",
      "P-501",
      "Q-001",
      "Q-005",
      "Q-211",
      "S-101",
      "S-102",
      "S-103",
      "S-151",
      "S-201",
      "S-202",
      "S-301",
      "S-501",
      "S-502",
      "S-503",
      "S-504",
      "S-505",
      "S-506",
      "S-507",
      "S-508",
      "S-509",
      "S-510",
      "S-514",
      "S-520",
      "S-521",
      "S-522",
      "S-523",
      "S-524",
      "S-525",
      "S-526",
      "S-527",
      "S-528",
      "S-529",
      "S-530",
      "S-531",
      "S-532",
      "S-533",
      "S-601",
      "S-602",
      "S-603",
      "S-604",
      "S-605",
      doorHoleSheet,
      wallOpeningSheet,
      regionSheet,
      connectorSheet,
    ].sort());

    // The building's lit rooms and spaces: G-916's imported rooms stand apart, west of the site, with no fixtures.
    const imported = new Set<string>(Object.values(IFC_ROOM_IDS));
    const lit = Object.values(model.elements).filter((e) => (e.kind === "room" || e.kind === "space") && !imported.has(e.id)).map((e) => e.id);
    const normal = evaluateNormalPhotometrics(model, { gridSpacingFt: 2, interReflectance: true, spaceIds: lit });
    expect(normal.spaces.length).toBe(23); // 21 spaces + architect rooms Stair 1 and Roof Mechanical; the M-309 plenum is no room to light
    expect(normal.failingSpaces).toBe(0);
    expect(normal.pass).toBe(true);

    const egress = evaluateEgressPhotometrics(model, { gridSpacingFt: 2, workplaneHeightIn: 0 });
    expect(egress.paths.length).toBeGreaterThanOrEqual(4);
    expect(egress.passInitial).toBe(true);
    expect(egress.pass90Min).toBe(true);
    expect(egress.pass).toBe(true);

    for (const sh of sheets) {
      const scene = buildSheetSceneFor(model, sh.id, { projectName: "MutinyBIM Showcase" });
      if (sh.number === "G-059") {
        const plan = sceneToSvg(scene).replace(/\u00a0/g, " ");
        for (const mark of ["LOAD-01", "D-01", "B-01", "G-01"]) expect(plan).toContain(mark);
        expect(plan).toContain("Inspect decision");
      } else if (sh.number === "S-605") {
        expect(sceneToSvg(scene).replace(/\u00a0/g, " ")).toContain("SECONDARY BEAMS FRAME INTO G1");
        expect(scene.primitives.length).toBeGreaterThan(20);
      } else if (sh.number === "G-058") {
        expect(scene.textBlocks?.length ?? 0).toBeGreaterThan(0);
      } else if (sh.number === "G-030") {
        const view = model.elements["view-g030-generic-import"];
        if (view?.kind !== "view") throw new Error("Missing generic import view");
        const visible = new Set(visibleViewLevelElements(model, view).map((el) => el.id as string));
        expect(visible.has("g030-generic-proxy")).toBe(true);
        expect(visible.has("g030-explicit-rtu")).toBe(false);
        const other = model.elements["view-g030-equipment"];
        if (other?.kind !== "view") throw new Error("Missing equipment comparison view");
        const equipment = visibleViewLevelElements(model, other).map((el) => el.id);
        expect(equipment).toContain("g030-explicit-rtu");
        expect(equipment).not.toContain("g030-generic-proxy");
        expect(sheetProof(model, sh.id, { projectName: "Showcase" }).findings).toHaveLength(0);
        expect(sceneToSvg(scene).replace(/\u00a0/g, " ")).toContain("GENERIC IMPORTS STAY OUT OF THE EQUIPMENT CATEGORY");
      } else if (sh.number === "G-057") {
        expect(scene.textBlocks?.length ?? 0).toBeGreaterThanOrEqual(1);
      } else if (sh.number === "E-001") {
        expect(scene.textBlocks?.length ?? 0).toBeGreaterThanOrEqual(2);
      } else if (sh.number === "M-152" || sh.number === "A-151" || sh.number === "S-151" || sh.number === "E-152" || sh.number === "G-905") {
        expect(scene.textBlocks?.length ?? 0).toBeGreaterThanOrEqual(1);
      } else if (sh.number === "G-023" || sh.number === "G-024" || sh.number === "G-025" || sh.number === "G-027" || sh.number === "G-700" || sh.number === "G-903" || sh.number === "G-904" || sh.number === "G-908" || sh.number === "Q-001" || sh.number === "Q-005") {
        // Drawing-control and review notes sheets: text, title block and selected viewports only.
        expect((scene.textBlocks?.length ?? 0) + scene.primitives.length).toBeGreaterThanOrEqual(1);
      } else if (sh.number === "G-704") {
        expect(scene.textBlocks).toHaveLength(1);
      } else if (sh.number === "G-026" || sh.number === "G-721" || sh.number === "G-901" || sh.number === "G-902") {
        // Expanded into bordered CAD table primitives (plus live graphical plan viewports on G-721 and G-901)
        expect(scene.primitives.length).toBeGreaterThan(60);
      } else if (sh.number === "G-705" || sh.number === "G-706" || sh.number === "G-707" || sh.number === "G-708" || sh.number === "G-709" || sh.number === "G-710" || sh.number === "G-711" || sh.number === "G-712") {
        expect(scene.textBlocks).toHaveLength(1);
        if (sh.number === "G-711") {
          const guide = sceneToSvg(scene).replace(/\u00a0/g, " ");
          expect(guide).toContain("target requires passing checks");
          expect(guide).not.toContain("never block the merge");
        }
      } else if (sh.number === regionSheet) {
        expect(scene.textBlocks?.length ?? 0).toBeGreaterThanOrEqual(1);
      } else if (sh.number === "G-439") {
        expect(scene.primitives.length).toBeGreaterThanOrEqual(10);
        const svg = sceneToSvg(scene);
        expect(svg).toContain("atan2(1, 1) = 45°");
        expect(svg).toContain("atan2(1, -1) = 135°");
      } else if (sh.number === "G-440") {
        // Saved slider proof: one small plan of the rail, shuttle and post.
        expect(scene.primitives.length).toBeGreaterThanOrEqual(40);
        const svg = sceneToSvg(scene);
        for (const mark of ["RAIL-1", "SHUTTLE-1", "POST-1"]) expect(svg).toContain(mark);
      } else if (sh.number === "A-1076") {
        const voids = hostVoidsOf(model.elements, "showcase-sill-wall");
        const verticalExtents = (id: string) => {
          const ys = voids.find((v) => v.elementId === id)?.profile.map((p) => p.y) ?? [];
          return [Math.min(...ys), Math.max(...ys)];
        };
        expect(verticalExtents("showcase-sill-default")).toEqual([900, 2600]);
        expect(verticalExtents("showcase-sill-inherited")).toEqual([1100, 2600]);
        // Its own sill under opening.sill_mm, over its type's 1100 mm (bug 76).
        expect(verticalExtents("showcase-sill-own")).toEqual([1500, 2500]);
        expect(scene.primitives.length).toBeGreaterThan(10);
        expect(sceneToSvg(scene).replace(/\u00a0/g, " ")).toContain("NO INSTANCE SILL OVERRIDE");
        expect(sceneToSvg(scene).replace(/\u00a0/g, " ")).toContain("OWN SILL");
      } else if (sh.number === "M-214") {
        const drawing = sceneToSvg(scene).replace(/\u00a0/g, " ");
        expect(drawing).toContain("ROOF EXHAUST FANS OVER SHAFT OPENINGS");
        for (const mark of ["M214-1", "M214-2", "M214-3"]) expect(drawing).toContain(mark);
      } else if (sh.number === "M-213") {
        // Two small typical-floor HVAC schematics placed at the size they print, plus the note.
        expect(scene.primitives.length).toBeGreaterThan(50);
        expect(sceneToSvg(scene).replace(/\u00a0/g, " ")).toContain("A SCHEMATIC PRINTS AT ITS OWN SIZE");
      } else if (sh.number === "A-1077") {
        // Partitions drawn 10 in under Level 2 under an 8 in slab: the left one as drawn (a 2 in slot), the middle
        // one raised to 8 in under Level 2 and the right one run to the structure above (building.setWallTop).
        const slab = model.elements["showcase-heads-slab-l2"];
        const level2 = model.elements["L2"];
        if (slab?.kind !== "slab" || level2?.kind !== "level") throw new Error("A-1077 needs its slab and Level 2");
        const underside = level2.elevationMm - slab.thickness;
        const height = (id: string) => { const w = model.elements[id]; return w?.kind === "wall" ? w.height : NaN; };
        expect(underside - height("showcase-heads-as-drawn")).toBe(51);
        expect(height("showcase-heads-to-level")).toBe(underside);
        expect(height("showcase-heads-to-slab")).toBe(underside);
        expect(scene.primitives.length).toBeGreaterThan(10);
        expect(sceneToSvg(scene).replace(/\u00a0/g, " ")).toContain("RAISE EXISTING PARTITIONS TO THE SLAB ABOVE");
      } else if (sh.number === "A-1090") {
        // Two sightline sections, two eye-level views and the verdict table of the line-of-sight study.
        expect(scene.primitives.length).toBeGreaterThan(100);
        const text = sceneToSvg(scene).replace(/\u00a0/g, " ");
        expect(text).toContain("LINE-OF-SIGHT STUDY");
        expect(text).toContain("PARTLY VISIBLE");
      } else if (sh.number === "A-1099") {
        // Level 1 with each room's route to D101, D105 or D107 drawn on it, and the note of lengths, pinches and doorways.
        expect(scene.primitives.length).toBeGreaterThan(100);
        const text = sceneToSvg(scene).replace(/\u00a0/g, " ");
        expect(text).toContain("PATH OF TRAVEL: LEVEL 1 ROOMS TO D101, D105 AND D107");
        expect(text).toContain("In doorway D102");
      } else if (sh.number === "A-1100") {
        expect(scene.primitives.length).toBeGreaterThan(100);
        expect(sceneToSvg(scene).replace(/\u00a0/g, " ")).toContain("WALK PROFILE");
        expect(model.elements["vp-a1100"]).toMatchObject({ viewId: "view-3d-walkthrough-low-body", sheetId: sh.id });
        expect(model.elements["view-3d-walkthrough-low-body"]).toMatchObject({
          props: { walkProfile: { eyeHeightMm: 1200, bandsMm: [50, 250, 450, 740, 1100], maxStepMm: 13 } },
        });
      } else if (sh.number === "A-1097") {
        // Two 3D views of one small pavilion, its floors, roof and ceiling printed as solids, plus the note.
        expect(scene.primitives.length).toBeGreaterThan(100);
        expect(sceneToSvg(scene).replace(/\u00a0/g, " ")).toContain("PRINTED 3D VIEWS DRAW FLOORS, ROOFS AND CEILINGS");
      } else if (sh.number === doorHoleSheet) {
        const text = sceneToSvg(scene).replace(/\u00a0/g, " ");
        for (const mark of ["D-HOLE-A", "D-HOLE-B", "D-HOLE-C"]) expect(text).toContain(mark);
        expect(text).toContain("1045 x 2190");
        expect(text).toContain("1130 x 2100");
      } else if (sh.number === "A-1096") {
        // A 3D view of a sunken basin and its sump pit beside a section through them, with the note: a sparse sheet.
        expect(scene.primitives.length).toBeGreaterThan(100);
        expect(sceneToSvg(scene).replace(/\u00a0/g, " ")).toContain("3D VIEWS REACH WHAT IS SET BELOW THE LEVEL");
      } else if (sh.number === "P-109") {
        // One plan of two short walls, two doors and the demo pipes and sinks, with its note: a sparse sheet.
        expect(scene.primitives.length).toBeGreaterThan(100);
        const text = sceneToSvg(scene).replace(/\u00a0/g, " ");
        expect(text).toContain("PIPES AND FIXTURES IN FRONT OF DOORS");
        expect(text).toContain("P109-1");
      } else if (sh.number === "A-1080") {
        // One small parking deck in plan beside the printed building-code results.
        expect(scene.primitives.length).toBeGreaterThan(20);
        expect(sceneToSvg(scene).replace(/\u00a0/g, " ")).toContain("IBC 2021 GEOMETRY CHECK");
      } else if (sh.number === "A-501") {
        // A small sample pavilion in plan and in a realistic 3D view beside the assemblies' printed R and U.
        expect(scene.primitives.length).toBeGreaterThan(40);
        expect(sceneToSvg(scene).replace(/\u00a0/g, " ")).toContain("PROJECT MATERIALS AND ENVELOPE ASSEMBLIES");
      } else if (sh.number === connectorSheet) {
        // This small plan must print both units and both downturned drains.
        const labels = scene.primitives.flatMap((p) => p.kind === "text" ? [p.text] : []);
        expect(labels).toEqual(expect.arrayContaining(["FCU-A", "FCU-B"]));
        expect(labels.filter((label) => /PVC\s+DN$/.test(label))).toHaveLength(2);
      } else if (sh.number === "M-203") {
        // One small riser plan (#1247): the riser, three takeoffs and their caps, plus the note.
        expect(scene.primitives.length).toBeGreaterThan(50);
        expect(sceneToSvg(scene).replace(/\u00a0/g, " ")).toContain("OPPOSED TAKEOFFS ON A SHAFT RISER");
      } else if (sh.number === "P-113") {
        // One table: the utility demand summary, marked preliminary.
        expect(scene.primitives.length).toBeGreaterThan(50);
        const text = sceneToSvg(scene).replace(/\u00a0/g, " ");
        expect(text).toContain("UTILITY DEMAND SUMMARY");
        expect(text).toContain("PRELIMINARY, FOR COORDINATION ONLY");
      } else if (sh.number === "M-212") {
        // One small roof plan: the wing roof, a shaft cap and two condensers, plus the note.
        expect(scene.primitives.length).toBeGreaterThan(50);
        expect(sceneToSvg(scene).replace(/\u00a0/g, " ")).toContain("ROOFTOP EQUIPMENT AND THE MODELED FOOTPRINT");
      } else if (sh.number === "A-1093") {
        // One small deck plan (two closed railings) beside two short schedules and the note.
        expect(scene.primitives.length).toBeGreaterThan(50);
        expect(sceneToSvg(scene).replace(/\u00a0/g, " ")).toContain("NET SLAB AREA AND CLOSED RAILING LOOPS");
      } else if (sh.number === "M-215") {
        // One small elevation of two wings' roof equipment and a three-column schedule, plus the note.
        expect(scene.primitives.length).toBeGreaterThan(50);
        expect(sceneToSvg(scene).replace(/\u00a0/g, " ")).toContain("ROOF EQUIPMENT | A ORIGINAL (LEFT) AND B LOWERED (RIGHT)");
      } else if (sh.number === "M-216") {
        expect(sceneToSvg(scene).replace(/\u00a0/g, " ")).toContain("DIRECT MOUNTS ON EXPOSED DUCT");
      } else if (sh.number === "M-218") {
        // One small plan of three units over their boxes and a section through the drops, plus the note.
        expect(scene.primitives.length).toBeGreaterThan(50);
        expect(sceneToSvg(scene).replace(/\u00a0/g, " ")).toContain("RECTANGULAR DROP OUT OF A UNIT");
      } else if (sh.number === "M-219") {
        // One small locked isometric of RTU-1 with its own dimensions, note and tags, plus the sheet's explanation.
        expect(scene.primitives.length).toBeGreaterThan(50);
        expect(sceneToSvg(scene).replace(/\u00a0/g, " ")).toContain("NOTES, TAGS AND DIMENSIONS ON A 3D VIEW");
      } else if (sh.number === "M-220") {
        // An elevation and a plan of three short stepped trunks, plus the note.
        expect(scene.primitives.length).toBeGreaterThan(50);
        expect(sceneToSvg(scene).replace(/\u00a0/g, " ")).toContain("REDUCERS FLAT ON ONE SIDE CARRY THE RUN");
      } else if (sh.number === "G-075") {
        // A cover sheet of two pictures, a black band, three shade swatches and its notes: no views, so few primitives.
        expect(scene.primitives.length).toBeGreaterThan(20);
        const text = sceneToSvg(scene).replace(/\u00a0/g, " ");
        expect(text).toContain("PICTURES AND SOLID FILLS ON A SHEET");
        expect(text.match(/<image\b/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
      } else if (sh.number === "G-029") {
        // Two pictures (stills a script had the server path trace: in sun, and at dusk by glowing lights) and their notes: no views, so few primitives.
        expect(scene.primitives.length).toBeGreaterThan(10);
        const text = sceneToSvg(scene).replace(/\u00a0/g, " ");
        expect(text).toContain("PRESENTATION RENDER  •  MADE BY A SCRIPT");
        expect(text).toContain("AMENITY DECK AT DUSK");
        expect(text.match(/<image\b/g)?.length ?? 0).toBe(2);
      } else if (sh.number === "G-912") {
        // One table of what an imported wall kept from its IFC file, plus the note: no drawn views.
        expect(scene.primitives.length).toBeGreaterThan(50);
        expect(sceneToSvg(scene).replace(/ /g, " ")).toContain("VALUE AS THE FILE GIVES IT");
      } else if (sh.number === "G-921") {
        // Three small imported meshes in a plan and a section, their table and the note: a sparse sheet.
        expect(scene.primitives.length).toBeGreaterThan(50);
        expect(sceneToSvg(scene).replace(/\u00a0/g, " ")).toContain("MESH FILE");
      } else if (sh.number === "G-923") {
        // One table of what the advice for a linked element with no properties says, file by file, plus the note: no drawn views.
        expect(scene.primitives.length).toBeGreaterThan(50);
        expect(sceneToSvg(scene).replace(/\u00a0/g, " ")).toContain("WHAT THE PANEL SAYS");
      } else if (sh.number === "G-913") {
        // Two tables read from a linked file's index (its rooms, then its walls, windows and doors), plus the note: no drawn views.
        expect(scene.primitives.length).toBeGreaterThan(50);
        const text = sceneToSvg(scene).replace(/\u00a0/g, " ");
        expect(text).toContain("AREA OF ITS OUTLINE (M2)");
        expect(text).toContain("Classroom");
        expect(text).toContain("WALL FROM");
      } else if (sh.number === "G-914") {
        // One small wall elevation and a plan of the wall and a slab, plus the note.
        expect(scene.primitives.length).toBeGreaterThan(50);
        expect(sceneToSvg(scene).replace(/\u00a0/g, " ")).toContain("OPENINGS NOTHING FILLS, FROM AN IFC FILE (mm)");
      } else if (sh.number === "G-916") {
        // One table of imported rooms' heights and floor offsets, plus the note with the import's notes: no drawn views.
        expect(scene.primitives.length).toBeGreaterThan(30);
        expect(sceneToSvg(scene).replace(/\u00a0/g, " ")).toContain("HEIGHT, FROM ITS BODY");
      } else if (sh.number === "M-305") {
        // A text sheet: the energy export's HVAC systems (object, zones, terminals, control zone, sizing source), no views.
        expect(scene.primitives.length).toBeGreaterThan(10);
        expect(sceneToSvg(scene).replace(/\u00a0/g, " ")).toContain("HVAC SYSTEMS IN THE ENERGY MODEL");
      } else if (sh.number === "M-308") {
        // A text sheet: a rooftop unit checked against its published capacity at three humidity setpoints, no views.
        expect(scene.primitives.length).toBeGreaterThan(50);
        expect(sceneToSvg(scene).replace(/\u00a0/g, " ")).toContain("SUBCOOLING AND HOT GAS REHEAT BY HUMIDITY SETPOINT");
      } else if (sh.number === "M-309") {
        // A text sheet: the return path and sides of a ceiling return plenum in the energy export, no views.
        expect(scene.primitives.length).toBeGreaterThan(30);
        expect(sceneToSvg(scene).replace(/\u00a0/g, " ")).toContain("WHAT A NATIVE RUN REPORTS");
      } else if (sh.number === "M-313") {
        // Three printed tables: unit types checked against IECC 2021 C403, the open items, and the values for COMcheck.
        expect(scene.primitives.length).toBeGreaterThan(200);
        expect(sceneToSvg(scene).replace(/\u00a0/g, " ")).toContain("HVAC VALUES TO TYPE INTO COMCHECK");
      } else if (sh.number === "M-306") {
        // A text sheet: the ventilation engine's table for three school rooms and its recirculation check, no views.
        expect(scene.primitives.length).toBeGreaterThan(50);
        expect(sceneToSvg(scene).replace(/\u00a0/g, " ")).toContain("OUTDOOR AIR AND EXHAUST BY ROOM");
      } else if (sh.number === "M-311") {
        // A text sheet: a rooftop unit's plenum return and coil load, no views.
        expect(scene.primitives.length).toBeGreaterThan(30);
        expect(sceneToSvg(scene).replace(/\u00a0/g, " ")).toContain("COIL LOAD AT THE UNIT'S PEAK HOUR");
      } else if (sh.number === "A-1101") {
        // One small facade in elevation and plan: two windows, their surrounds and install kits, plus the note.
        expect(scene.primitives.length).toBeGreaterThan(50);
        expect(sceneToSvg(scene).replace(/\u00a0/g, " ")).toContain("WINDOW TRIM ON WALL FACES");
      } else if (sh.number === "G-918") {
        // Two 3D views of the linked rooms (drawn where the host has the linked file), the table of what each prints, and the note.
        expect(scene.primitives.length).toBeGreaterThan(50);
        const text = sceneToSvg(scene).replace(/\u00a0/g, " ");
        expect(text).toContain("IFC GLOBALID");
        expect(text).toContain("Hidden by GlobalId");
      } else if (sh.number === "G-917") {
        // One small plan (three walls and a slab) beside the layers read from the model and the note.
        expect(scene.primitives.length).toBeGreaterThan(50);
        expect(sceneToSvg(scene).replace(/\u00a0/g, " ")).toContain("LAYERS KEPT FROM THE IFC FILE");
      } else if (sh.number === "A-106") {
        // Roof plan: roof, deck and framing plus Roof Mechanical R1, a sparser sheet than the floor plans.
        expect(scene.primitives.length).toBeGreaterThan(100);
      } else if (sh.number === "A-109") {
        expect(scene.primitives.length).toBeGreaterThan(20);
        expect(scene.textBlocks?.some((block) => block.itemId === "note-ohdoor-high-lift")).toBe(true);
      } else if (sh.number === "S-520") {
        // One small plan of four columns, three footings and four dimensions, beside its note.
        expect(scene.primitives.length).toBeGreaterThan(100);
      } else if (sh.number === "S-602") {
        // One small steel bay: four columns, their pads and four beams, beside its note.
        expect(scene.primitives.length).toBeGreaterThan(40);
        expect(scene.textBlocks?.some((block) => block.itemId === "note-s602-checks")).toBe(true);
      } else if (sh.number === "S-522") {
        // Three lines and a schedule. Each mark must print on both the plan and the table.
        const labels = scene.primitives.flatMap((p) => p.kind === "text" ? [p.text] : []);
        for (const mark of ["EN-G1", "EN-J1", "EN-J2"]) expect(labels.filter((label) => label === mark)).toHaveLength(2);
        expect(labels.filter((label) => label === `20'-0"`)).toHaveLength(2);
        expect(labels).toEqual(expect.arrayContaining([`24'-0"`, "GRAND TOTAL", `64'-0"`]));
        expect(scene.textBlocks?.some((block) => block.itemId === "note-s522-basis")).toBe(true);
      } else if (sh.number.startsWith("BA-")) {
        // Native diagrams draw their lettering as separate text blocks.
        const expected: Record<string, string[]> = {
          "BA-101": ["CONTROL FLOW DIAGRAM", "Ducted return, 1,700 CFM at the grilles.", "104 DESIGN STUDIO", "Measured outdoor air", "Trim to 400 CFM", "OAD-C", "PRESSURE SWITCH", "15 of 15 terminals assigned"],
          "BA-102": ["OPERATING MODES", "GAS HEAT", "hold 400 CFM of outdoor air in 2,000 CFM of supply air (OAD-C)", "Exhaust: EF-1 300 CFM."],
          "BA-103": ["Occupied outdoor air below 400 CFM", "WITNESSED RESULTS", "SIMULATED PASS", "SF-P ALARM"],
          "BA-104": ["DDC-1 / BAS-01 / DEVICE 1001", "SF-P", "Supply fan proof", "OAD-C", "analog-input", "Alarm: 1,200 ppm for 2 min", "Mon to Fri, 7 am to 6 pm"],
          "BA-105": ["STATE POINTS AND ENERGYPLUS PARTS", "Mixed air"],
          // A second unit: electric heat, hot gas reheat, a ceiling plenum return and its own controller.
          "BA-201": ["Ceiling plenum return, 1,300 CFM at the grilles.", "218 NOC / OPERATIONS CENTER", "1 served space.", "Position for 500 CFM", "HGR", "SMK", "DMP-C", "CO2", "19 of 19 terminals assigned", "DESIGN INTENT ONLY"],
          "BA-202": ["ELECTRIC HEAT", "HOT GAS REHEAT", "BAROMETRIC RELIEF", "SMOKE SHUTDOWN", "hold 500 CFM of outdoor air in 1,600 CFM of supply air", "Exhaust: EF-81 300 CFM."],
          "BA-203": ["Duct smoke detector in alarm", "1,300 ppm for 10 min", "NOT SIMULATED", "it covers gas heat, and this unit has electric heat"],
          "BA-204": ["DEVICE 1081", "RTU-81 Electric heat", "HT1", "DMP-P", "RH-C"],
          "BA-205": ["STATE POINTS AND ENERGYPLUS PARTS", "HOT GAS REHEAT, ", "Room humidity control"],
        };
        // One space between lines, so a phrase is found where it wraps.
        const text = sceneToSvg(scene).replace(/<[^>]*>/g, " ").replace(/[\s\u00a0]+/g, " ");
        for (const token of expected[sh.number]!) expect({ sheet: sh.number, text }).toMatchObject({ text: expect.stringContaining(token) });
        if (sh.number.startsWith("BA-2")) expect(text).not.toMatch(/gas heat stage|DDC-1/i);
        expect(scene.textBlocks?.length).toBeGreaterThan(100);
        expect(sheetProof(model, sh.id).findings).toEqual([]);
      } else if (sh.number === "S-526") {
        // The original and the placed copy must both print the footing callout.
        const printed = sceneToSvg(scene).replace(/\u00a0/g, " ");
        expect(printed.match(/#5 BARS EACH WAY, BOTTOM/g)).toHaveLength(2);
        expect(printed).toContain("SAVING A DETAIL FOR REUSE");
      } else if (sh.number === "S-532") {
        // A two-bay plan and its girder schedule. Each girder appears in both.
        const labels = scene.primitives.flatMap((p) => p.kind === "text" ? [p.text] : []);
        for (const mark of ["MV-G1", "MV-G2"]) expect(labels.filter((label) => label === mark)).toHaveLength(2);
        expect(labels.filter((label) => label === `20'-0"`)).toHaveLength(2);
        expect(labels).toEqual(expect.arrayContaining(["MV-C1", "MV-C2", "MV-C3", "MV-C4", "GRAND TOTAL", `40'-0"`]));
        expect(scene.textBlocks?.some((block) => block.itemId === "note-s532-basis")).toBe(true);
      } else if (sh.number !== "Q-211") {
        expect(scene.primitives.length).toBeGreaterThan(200);
      }
      const svg = sceneToSvg(scene);
      expect(svg).toContain("<svg");
      expect(svg).not.toContain("?? DIMENSION REFERENCE MISSING");
      if (sh.number === "G-905") {
        const plain = svg.replace(/\u00a0/g, " ");
        expect(plain).toContain("SAME-SCALE PLAN REVIEW");
        expect(plain).toContain("move the studio");
        expect(plain).toContain("lock changed");
      }
      if (sh.number === "G-908") {
        const plain = svg.replace(/\u00a0/g, " ");
        expect(plain).toContain("PLACEHOLDER");
        expect(plain).toContain("Net operating income");
      }
      if (sh.number === "A-105") {
        expect(sh.props?.titleBlock).toBe("iso_a3_mutinybim");
        expect(svg).toContain('viewBox="0 0 420 297"');
      }
      if (sh.number === regionSheet) {
        const plain = svg.replace(/\u00a0/g, " ");
        expect(plain).toContain("Outside proposal refused");
        expect(plain).toContain("Inside proposal changes only sp-105");
      }
      if (sh.number === "G-024") {
        expect(scene.textBlocks?.length ?? 0).toBeGreaterThanOrEqual(1);
        expect(svg.replace(/\u00a0/g, " ")).toContain("AUTHOR PDF REVIEW");
        expect(svg.replace(/\u00a0/g, " ")).toContain("90 mm interval needs review");
        const exitText = svg.replace(/\u00a0/g, " ");
        expect(exitText).toContain("needs 560 mm, credited 560 mm. Meets the supplied width criteria.");
        expect(exitText).toContain("credited width unknown");
      }
      if (sh.number === "G-023") {
        expect(scene.textBlocks?.length ?? 0).toBeGreaterThanOrEqual(1);
        expect(svg.replace(/\u00a0/g, " ")).toContain("SYNTHETIC SUBMISSION PREFLIGHT");
        expect(svg.replace(/\u00a0/g, " ")).toContain("Worksheet 3 cell C9");
      }
      if (sh.number === "Q-001") {
        const plainSvg = svg.replace(/\u00a0/g, " ");
        expect(plainSvg).toContain("D-01 reserved-disabled, D-02 expected");
        expect(plainSvg).toContain("Project values copied: 0");
      }
      if (sh.number === "G-057") {
        const plain = svg.replace(/\u00a0/g, " ");
        expect(plain).toContain("Growing hall");
        expect(plain).toContain("Transfer depot");
        expect(plain).toContain("reference-only");
        expect(plain).toContain("Far section elevation 2928 mm");
        expect(plain).toContain("Far section elevation 3392.424 mm");
      }
      if (sh.number === "G-025") {
        expect(scene.textBlocks?.length ?? 0).toBeGreaterThanOrEqual(1);
        expect(svg).toContain("PROJECT NO.");
        expect(svg).toContain("ai-summary-check");
        expect(svg).toContain("P-SYN-025");
        expect(svg).toContain("CONTRACT NO.");
        expect(svg).toContain("AG-SYN-462");
        expect(svg.replace(/\u00a0/g, " ")).toContain("WHICH ADDED ELEMENTS CHANGED A RESULT");
        const lighting = svg.replace(/\u00a0/g, " ");
        expect(lighting).toContain("11.81 fc before and 2.94 fc with both additions.");
        expect(lighting).toContain("Without VAV-1 the average is 11.81 fc. Without R-1 the average is 2.94 fc.");
        expect(lighting).toContain("Removing VAV-1 restores the earlier reading");
        expect(lighting).toContain("no modeled walls");
        expect(lighting).toContain("which-elements-changed for a walled room");
        const sprinklerNotes = svg.replace(/\u00a0/g, " ");
        expect(sprinklerNotes).toContain("Area review assumption");
        expect(sprinklerNotes).toContain("Egress review assumption");
        expect(sprinklerNotes.match(/Sprinklered \[specified\]/g)).toHaveLength(2);
      }
      if (sh.number === "Q-005") {
        const plainSvg = svg.replace(/\u00a0/g, " ");
        expect(plainSvg).toContain("Section drawing: candidate");
        expect(plainSvg).toContain("Supplier reactions: missing");
        expect(plainSvg).toContain("no owner assigned");
        expect(plainSvg).toContain("evidence supplied 1, absent 1");
        expect(plainSvg).toContain("Supplement revisions: 02 (1), 03 (1).");
        expect(plainSvg).toContain("Supplied metadata only.");
        expect(plainSvg).toContain("Unseen instructions were not reviewed.");
        expect(plainSvg).toContain("0 of 6 ready. Ask for the pad height. It blocks 6 of 6 options.");
        expect(plainSvg).toContain("4 of 6 ready. Ask for the breaker rating. It blocks 2 of 6 options.");
        expect(plainSvg).toContain("Run the blocking-input script.");
        // The longer intake note must end above the equipment options note.
        const [intakeNote, optionsNote] = ["note-q005-intake-brief", "note-q005-blocking-input"].map((id) => scene.textBlocks!.find((b) => b.itemId === id)!);
        expect(intakeNote!.origin.y + intakeNote!.layout.height).toBeLessThan(optionsNote!.origin.y);
      }
      if (sh.number === "G-704") {
        const plainSvg = svg.replace(/\u00a0/g, " ");
        expect(plainSvg).toContain("Client correspondence address: masked");
        expect(plainSvg).toContain("Contract identifier: unconfirmed");
        expect(plainSvg).toContain("SAMPLE-A17");
        expect(plainSvg).toContain("Physical site for this draft: Fictional Parcel West");
        expect(plainSvg).not.toContain("Internal contact example");
      }
      if (sh.number === "G-700") {
        const plainSvg = svg.replace(/\u00a0/g, " ");
        expect(plainSvg).toContain("Consultant markups: 2027-01-13");
        expect(plainSvg).toContain("Recap note: 2027-01-10");
        expect(plainSvg).toContain("Approval: pending event");
        expect(plainSvg).toContain("2027-01-19 to 2027-01-22 (estimate)");
        expect(plainSvg).not.toMatch(/2027-02-26|showcase-private-main-terms|Internal owner deadline|MAIN-ONLY/);
      }
      if (sh.number === "A-151") {
        expect(svg.replace(/\u00a0/g, " ")).toContain("BUILDING B — TIER III ENTERPRISE DATA CENTER");
      }
      if (sh.number === "E-152") {
        expect(svg.replace(/\u00a0/g, " ")).toContain("BUILDING B — DATA HALL OVERHEAD CABLE TRAY GRID");
        const view = model.elements["view-data-hall-electrical"];
        if (view?.kind !== "view") throw new Error("Missing view-data-hall-electrical");
        const visible = visibleViewLevelElements(model, view).filter((el) => el.id.startsWith("show-hall-"));
        expect(visible.filter((el) => el.kind === "run_segment").length).toBeGreaterThanOrEqual(24);
      }
      if (sh.number === "M-152") {
        expect(svg.replace(/\u00a0/g, " ")).toContain("BUILDING B — DATA HALL ROUTING");
        const view = model.elements["view-data-hall-mechanical"];
        if (view?.kind !== "view") throw new Error("Missing view-data-hall-mechanical");
        const visible = visibleViewLevelElements(model, view).filter((el) => el.id.startsWith("show-hall-"));
        expect(visible.filter((el) => el.kind === "run_segment").length).toBeGreaterThanOrEqual(14);
        expect(buildViewScene(model, view.id).scene.primitives.length).toBeGreaterThan(40);
      }
      if (sh.number === "G-721") {
        const plainSvg = svg.replace(/\u00a0/g, " ");
        expect(plainSvg).toContain("stage-campus-b-shell");
        expect(plainSvg).toContain("stage-campus-b-mep");
      }
      if (sh.number === "G-901") {
        const plainSvg = svg.replace(/\u00a0/g, " ");
        expect(plainSvg).toContain("Open data cable tray");
        expect(plainSvg).toContain("Liquid cooling supply");
        expect(plainSvg).toContain("Remove chilled-water header");
        expect(plainSvg).toContain("-$4,800.00");
      }
      if (sh.number === "G-902") {
        const plainSvg = svg.replace(/\u00a0/g, " ");
        expect(plainSvg).toContain("A-151");
        expect(plainSvg).toContain("M-152");
      }
      if (sh.number === "G-710") {
        const plainSvg = svg.replace(/\u00a0/g, " ");
        expect(plainSvg).toContain("survey: read-only");
        expect(plainSvg).toContain("structure: ambiguous");
        expect(plainSvg).toContain("Review/Base.dxf: ready (copy)");
        expect(plainSvg).toContain("review/notes.TXT: collision (link)");
        expect(plainSvg).toContain("Review/Grid.dxf: source-unavailable (link)");
      }
      if (sh.number === "Q-211") {
        expect(svg.replace(/\u00a0/g, " ")).toContain("TWO PLAN REGIONS");
        const fit = technicalRoomFitSchedule(model, SHOWCASE_TECHNICAL_ROOM_FIT);
        expect(fit.variants).toMatchObject([
          { regionId: "region-fit-a", footprint: {status:"inside_plan"}, clearances: [{ id:"service",status:"inside_plan" }, {id:"headroom",status:"unmeasurable"}] },
          { regionId: "region-fit-b", footprint: {status:"inside_plan"}, clearances: [{ id:"service",status:"crosses_plan" }, {id:"headroom",status:"unmeasurable"}] },
        ]);
      }
      if (sh.number === "G-707") {
        const plainSvg = svg.replace(/\u00a0/g, " ");
        expect(plainSvg).toContain("CLOSE A FINISHED BRANCH WITHOUT DELETING IT");
        expect(plainSvg).toContain("MEP test branch (carried into unified set)");
        expect(plainSvg).toContain("nothing is deleted");
      }
      if (sh.number === "G-712") {
        const plainSvg = svg.replace(/\u00a0/g, " ");
        expect(plainSvg).toContain("AN OLD RECORD THE REBASE NEVER CHANGES DOES NOT BLOCK IT");
        expect(plainSvg).toContain("Access panels (stored material name)");
        expect(plainSvg).toContain("branch-rebase-warnings");
      }
      if (sh.number === "G-708") {
        const plainSvg = svg.replace(/\u00a0/g, " ");
        expect(plainSvg).toContain("INTEGRATE TRADES ON A SHARED BRANCH BEFORE MAIN");
        expect(plainSvg).toContain("Plumbing (condensate interface)");
        expect(plainSvg).toContain("A merge into Main is refused");
        expect(plainSvg).toContain("locked_on_target");
        expect(plainSvg).toContain("the element's id, kind and name and each field");
        expect(plainSvg).toContain("never three copies");
      }
      if (sh.number === "G-709") {
        const plainSvg = svg.replace(/\u00a0/g, " ");
        expect(plainSvg).toContain("A BRANCH AWAITING MERGE APPROVAL IS NEVER LOST");
        expect(plainSvg).toContain("Review the merge proposal under it.");
        expect(plainSvg).toContain("Merged or closed, each with its state");
        expect(plainSvg).toContain("run the branch-proposals example");
        expect(plainSvg).toContain("pullRequests.conflicts(ctx)");
        expect(plainSvg).toContain("names them");
      }
      if (sh.number === "G-705") {
        const plainSvg = svg.replace(/\u00a0/g, " ");
        expect(plainSvg).toContain("READ THE CONSEQUENCES, NOT THE LABEL");
        expect(plainSvg).toContain("apply-consequences example");
        expect(plainSvg).toContain("ctx.consequences()");
      }
      if (sh.number === "G-706") {
        const plainSvg = svg.replace(/\u00a0/g, " ");
        expect(plainSvg).toContain("The IFC export is excluded");
        expect(plainSvg).toContain("ordinary approval gate");
      }
      if (sh.number === "G-058") {
        const plainSvg = svg.replace(/\u00a0/g, " ");
        expect(plainSvg).toContain("NATIVE SUBSYSTEM REVIEW");
        expect(plainSvg).toContain("ASSEMBLY BOUNDARIES");
        expect(plainSvg).toContain("Verified geometry and reciprocal joins are reported separately.");
        expect(plainSvg).toContain("fertigation route is unresolved");
        expect(plainSvg).toContain("Aligned references are not connections");
      }
      if (sh.number === "C-100") {
        const plainSvg = svg.replace(/\u00a0/g, " ");
        expect(plainSvg).toContain("PARKING BAY SUMMARY SCHEDULE");
        expect(plainSvg).toContain("South Customer Parking Bay");
        expect(plainSvg).toContain("SITE EASEMENT SCHEDULE");
        expect(plainSvg).toContain("10' Public Utility Easement (North)");
        expect(plainSvg).toContain("SITE PLAN LEGEND");
        expect(plainSvg).toContain("SITE STATISTICS &amp; ZONING COMPLIANCE SUMMARY");
        expect(plainSvg).toContain("PARCEL-B1");
        expect(plainSvg).not.toContain("LOT-7A");
      }
      if (sh.number === "C-101") {
        const plainSvg = svg.replace(/\u00a0/g, " ");
        expect(plainSvg).toContain("STORM STRUCTURE SCHEDULE");
        expect(plainSvg).toContain("STORM PIPE SCHEDULE");
        expect(plainSvg).toContain("STORM CATCHMENT SCHEDULE");
        expect(plainSvg).toContain("GRADING SURFACE SCHEDULE");
        expect(plainSvg).toContain("EARTHWORK CUT &amp; FILL SUMMARY");
        expect(plainSvg).toContain("Existing Grade");
        expect(plainSvg).toContain("Proposed Pad");
        expect(plainSvg).toContain("SITE CONSTRAINT REVIEW: 1 meets supplied criteria, 1 unresolved. Not a design approval.");
        expect(plainSvg).toContain("C-1 South Apron &amp; Roof");
        expect(plainSvg).toContain("CI-1");
        expect(plainSvg).toContain("SMH-1");
        expect(plainSvg).toContain("OF-1");
        expect(plainSvg).not.toContain("CE-1");
        // Bug #7: C-101 prints project elevations and says where project zero sits in NAVD88; no canned FFE.
        const c101Text = scene.primitives.flatMap((p) => (p.kind === "text" ? [p.text] : []));
        expect(c101Text).toEqual(expect.arrayContaining(["ELEVATIONS: PROJECT", "PROJECT ZERO = 102.00' NAVD88", "PROPOSED BUILDING PAD — FFE 0.00'"]));
      }
      if (sh.number === "C-107") {
        const plain = svg.replace(/\u00a0/g, " ");
        expect(plain).toContain("10% maximum grade");
        expect(plain).toContain("A  /  SU-30  /  TERRAIN PASS  /  6.0% peak");
        expect(plain).toContain("B  /  SU-30  /  TERRAIN CONFLICT  /  12.0% peak");
        // At 7.8 m the rise is 576 mm. At 8.1 m it is 612 mm, over 10% of 6096 mm.
        expect(plain).toContain("STA 0+26.57 ft  /  GRADE EXCEEDED");
      }
      if (sh.number === "C-108") {
        const plain = svg.replace(/\u00a0/g, " ");
        for (const issue of ["CROSS SLOPE EXCEEDED", "HIGH CENTRED", "FRONT OVERHANG STRIKE", "REAR OVERHANG STRIKE"]) {
          expect(plain).toContain(`STA 0+00.00 ft  /  ${issue}`);
        }
        expect(plain).not.toContain("NOT EVALUATED");
      }
      if (sh.number === "C-001") {
        const text = svg.replace(/\u00a0/g, " ");
        expect(text).toContain("441 points");
        expect(text).toContain("800 triangles");
        expect(text).toContain("Missed rise   /   22 m");
      }
      if (sh.number === "C-106") {
        // Bug #7: the same grading in NAVD88 — contours on whole datum feet, FFE from the Level 1 slab top.
        const c106Text = scene.primitives.flatMap((p) => (p.kind === "text" ? [p.text] : []));
        expect(c106Text).toEqual(expect.arrayContaining(["ELEVATIONS: NAVD88", "PROJECT ZERO = 102.00' NAVD88", "PROPOSED BUILDING PAD — FFE 102.00' NAVD88"]));
        const contourFeet = c106Text.filter((t) => /^(EG|FG) -?\d+'$/.test(t)).map((t) => Number(t.slice(3, -1)));
        expect(contourFeet.length).toBeGreaterThan(0);
        expect(contourFeet.every((ft) => ft > 90 && ft < 110)).toBe(true);
      }
      if (sh.number === "C-103") {
        const plainSvg = svg.replace(/\u00a0/g, " ");
        expect(plainSvg).toContain("PHASED E&amp;SC QUANTITY TAKEOFF");
        expect(plainSvg).toContain("E&amp;SC BMP LEGEND");
        expect(plainSvg).toContain("CI-1 INLET / IP-1 SILT SACK");
        expect(plainSvg).toContain("PHASE 1");
        expect(plainSvg).toContain("PHASE 2");
      }
      if (sh.number === "C-104") {
        const plainSvg = svg.replace(/\u00a0/g, " ");
        expect(plainSvg).toContain("PLANT SCHEDULE");
        expect(plainSvg).toContain("LANDSCAPE &amp; BUFFER COMPLIANCE SUMMARY");
        expect(plainSvg).toContain("LANDSCAPE LEGEND");
      }
      if (sh.number === "C-105") {
        const plainSvg = svg.replace(/\u00a0/g, " ");
        expect(plainSvg).toContain("EXTERIOR SITE LUMINAIRE SCHEDULE");
        expect(plainSvg).toContain("EXTERIOR SITE PHOTOMETRICS &amp; DARK-SKY SUMMARY");
        expect(plainSvg).toContain("LP-1");
        expect(plainSvg).not.toContain("TRESPASS");
        expect(plainSvg).not.toContain("CHECK");
        expect(plainSvg).toContain("PASS");
      }
      if (sh.number === "C-102") {
        const plainSvg = svg.replace(/\u00a0/g, " ");
        expect(plainSvg).toContain("SITE UTILITY LEGEND");
        expect(plainSvg).toContain("SITE UTILITY PIPE SCHEDULE");
        expect(plainSvg).toContain("SITE UTILITY APPURTENANCE SCHEDULE");
        expect(plainSvg).toContain("SITE UTILITIES DESIGN BASIS");
        expect(plainSvg).toContain("FH-1");
        expect(plainSvg).toContain("PIV-1");
        expect(plainSvg).toContain("FDC-1");
        expect(plainSvg).toContain("SAN MH-1");
        expect(plainSvg).toContain("1000 GPM");
        expect(plainSvg).not.toContain("Shallow");
        expect(plainSvg).not.toContain("No Surface");
      }
      if (sh.number === "C-301") {
        const plainSvg = svg.replace(/\u00a0/g, " ");
        expect(plainSvg).toContain("STORM LINE A PROFILE");
        expect(plainSvg).toContain("STORM BRANCH B PROFILE");
        expect(plainSvg).toContain("FIRE MAIN PROFILE");
        expect(plainSvg).toContain("SCALE: 1&quot; = 10' H, 1&quot; = 2' V");
        expect(plainSvg).toContain("CI-1");
        expect(plainSvg).toContain("SMH-1");
        expect(plainSvg).toContain("OF-1");
        expect(plainSvg).toContain("PIV-1");
        expect(plainSvg).toContain("SANITARY CROSSING");
        expect(plainSvg).toContain("EPSG:2283");
        expect(plainSvg).not.toContain("INV INV");
      }
      if (sh.number === "C-302") {
        const plainSvg = svg.replace(/\u00a0/g, " ");
        expect(plainSvg).toContain("10-YR STORM PIPE CAPACITY COMPUTATIONS");
        expect(plainSvg).toContain("10-YR HEC-22 HGL / EGL COMPUTATIONS");
        expect(plainSvg).toContain("FHWA HEC-22 INLET CAPACITY CURVE");
        expect(plainSvg).toContain("STORMWATER DETENTION ROUTING");
        expect(plainSvg).toContain("OUTFALL RIPRAP APRON");
      }
      if (sh.number === "E-201") {
        expect(svg.replace(/\u00a0/g, " ")).toContain("AFC 42 KA");
        // The live schedule points to both read-only examples for load details.
        expect(svg.replace(/\u00a0/g, " ")).toContain("electrical-outage");
        expect(svg.replace(/\u00a0/g, " ")).toContain("standby-sources");
        expect(svg).toMatch(/\d+(?:\.\d+)?\s*kVA/i);
      }
      if (sh.number === "M-501") {
        const plain = svg.replace(/\u00a0/g, " ");
        expect(plain).toContain("TRANE YHK072 CANDIDATE");
        expect(plain).toContain("6-TON");
        expect(plain).toContain("INSULATED ROOF CURB");
        expect(plain).toContain("HOODED WALL CAP");
      }
      if (sh.number === "E-202") {
        expect(svg).toContain("LIGHTING CONTROLS");
        expect(svg).toContain("<a ");
      }
      if (sh.number === "E-203") {
        expect(svg).toContain("PHOTOMETRICS (NORMAL)");
        expect(svg).toContain("EGRESS LIGHTING (NFPA 101) — PASS PER PATH");
        expect(svg).toContain("40:1 per modeled path.");
        expect(svg).toContain("PHOTOMETRIC SUMMARY SCHEDULE");
        expect(svg).toContain("EMERGENCY / EGRESS LIGHTING COMPLIANCE SCHEDULE");
      }
      if (sh.number === "M-101") {
        // Level 1 Mech HVAC plan uses viewTopRef: "level_above" so 10'-8" plenum trunks show cleanly,
        // and Air Device Schedule + plan display canonical Type Marks (SD-1, RG-1, EG-1).
        expect(svg).toContain("SD-1");
        expect(svg).toContain("RG-1");
        expect(svg).toContain("EG-1");
        expect(svg).toContain("20&quot;x10&quot;");
      }
      if (sh.number === "S-101") {
        expect(svg).toContain("FOOTING AND PILE CAP SCHEDULE");
        expect(svg).toContain("FD-D3DC");
        expect(svg).toContain("Pile cap");
        expect(svg).toContain("F1A");
        expect(svg).toContain("C25B");
      }
      if (sh.number === "S-102") {
        expect(svg).toContain("FLOOR DECK (50 PSF LL)");
        expect(svg).toContain("ROOF DECK (20 PSF LL)");
        expect(svg).toContain("W18×35");
      }
      if (sh.number === "S-103") {
        // The Level 2 framing piece-mark plan (#1238): beams and columns tagged with their marks.
        expect(svg).toContain("B2-A3");
      }
      if (sh.number === "S-301") {
        expect(svg).toContain("STRUCTURAL COLUMN SCHEDULE");
        expect(svg).toContain("STRUCTURAL BEAM FRAMING SCHEDULE");
        expect(svg).toContain("W10×33");
        expect(svg).toContain("W16×26");
      }
      if (sh.number === "S-502") {
        // The live struct.prestressed_member block (#1224): the 12DT34-like tee's checks, each with its ACI 318-19 clause.
        // Keep the design assumptions clear of the Arch D title block (100 mm plus the border).
        const basis = scene.textBlocks?.find((block) => block.itemId === "note-s502-basis");
        if (!basis) throw new Error("S-502 is missing the basis of design");
        expect(basis.origin.x + basis.layout.width).toBeLessThan(scene.paper.x - 12.7 - 100);
        expect(basis.layout.overflow).toBe(false);
        expect(svg).toContain("DT-1 PRESTRESSED DOUBLE TEE CHECK (ACI 318-19)");
        expect(svg).toContain("Strength: Mu ≤ phi Mn");
        expect(svg).toContain("Table 24.5.3.1");
        expect(svg.replace(/\u00a0/g, " ")).toContain("NEEDS LICENSED REVIEW");
      }
    }
  });

  it("keeps the full S-301 schedules inside the border and clear of the basis note", () => {
    const sheet = model.elements["sheet-s301"];
    const note = model.elements["note-s301-basis"];
    if (sheet?.kind !== "sheet" || note?.kind !== "drawing_item" || !note.note) throw new Error("Missing S-301 or basis note");
    const paper = sheetPaper(sheet);
    const origin = note.points[0]!;
    // Schedule rows grow down from the placed top left. Check the live frame after all framing is present.
    const tables = sheetViewports(model, sheet);
    expect(tables.map(({ viewport }) => viewport.id).sort()).toEqual(["vp-sched-beams", "vp-sched-column-pieces", "vp-sched-columns"]);
    for (const { viewport, view } of tables) {
      const { center, size } = frameForViewport(model, viewport, view);
      const left = center.x - size.x / 2;
      const bottom = center.y + size.y / 2;
      expect(center.y - size.y / 2).toBeGreaterThan(12);
      expect(bottom).toBeLessThan(paper.y - 12);
      if (left < origin.x + note.note.box.width) expect(bottom).toBeLessThan(origin.y);
    }
  });

  it("keeps isolated studies out of campus quantities, handoff and the linked plan", () => {
    const studies = ["group-g030-visibility", "group-g058-trial", "group-s505-footings", "group-s509-annotation", "group-s520-foundation-anchors", "group-s521-anchorage", "group-s533-own-sections", "group-s602-steel-bay", "group-s605-secondary-girder", PAD_DESIGN_GROUP, PAD_HSS_GROUP, STEM_WALLS_GROUP];
    const members = new Set<string>();
    for (const group of studies) {
      const ids = Object.values(model.elements).filter(el => el.groupId === group).map(el => el.id);
      expect(ids.length).toBeGreaterThan(0);
      for (const id of ids) members.add(id);
    }
    // Only Level 1 walls feed the linked CAD. Neither face of the G-058 trial wall belongs in it.
    const cad = model.elements["cad-arch-plan-l1"];
    const trial = model.elements["g058-wall"];
    if (cad?.kind !== "drawing_underlay" || !cad.vectors || trial?.kind !== "wall") throw new Error("Missing CAD or wall trial");
    expect(cad.vectors.cadUnit).toBe("ft");
    const walls = cad.vectors.segments.filter(s => s[4] === 0);
    expect(walls.length).toBeGreaterThan(0);
    expect(walls.some(([x1, y1, x2, y2]) =>
      Math.abs((x1 + x2) * 304.8 - trial.start.x - trial.end.x) < 1 &&
      Math.abs((y1 + y2) * 304.8 - trial.start.y - trial.end.y) <= trial.thickness + 1,
    )).toBe(false);

    for (const id of ["view-sched-campus-takeoff", "view-quantity-handoff", "view-sched-rtu"]) {
      const view = model.elements[id];
      if (view?.kind !== "view" || !view.props?.scheduleV2) throw new Error(`Missing schedule ${id}`);
      const paper = scheduleV2Paper(model, view.props.scheduleV2);
      if (paper.kind !== "list") throw new Error(`Expected list schedule ${id}`);
      const measured = paper.table.evaluated.elementIds.flat();
      expect(measured).toContain("rtu-1");
      expect(measured.filter(member => members.has(member))).toEqual([]);
      expect(measured).not.toContain("g030-generic-proxy");
      expect(measured).not.toContain("g030-explicit-rtu");
    }
    const inventory = model.elements["view-sched-walls"];
    if (inventory?.kind !== "view" || !inventory.props?.scheduleV2) throw new Error("Missing A-103 wall schedule");
    const paper = scheduleV2Paper(model, inventory.props.scheduleV2);
    if (paper.kind !== "list") throw new Error("Expected A-103 wall rows");
    const wallIds = paper.table.evaluated.elementIds.flat();
    expect(wallIds.length).toBeGreaterThan(0);
    expect(wallIds.filter(id => members.has(id))).toEqual([]);
    // The dedicated S-505 takeoff must still list each footing, including the stepped and joined examples.
    const local = model.elements[FOOTING_BODIES_SCHEDULE_VIEW];
    if (local?.kind !== "view" || !local.props?.scheduleV2) throw new Error("Missing S-505 schedule");
    const study = scheduleV2Paper(model, local.props.scheduleV2);
    if (study.kind !== "list") throw new Error("Missing S-505 rows");
    expect(study.table.evaluated.elementIds.flat().sort()).toEqual([...FOOTING_BODY_IDS].sort());
  });

  it("distinguishes the pile cap from adjacent pads in the S-101 footing schedule", () => {
    const view = model.elements["view-sched-footings"];
    if (view?.kind !== "view" || !view.props?.scheduleV2) throw new Error("Missing footing schedule");
    const paper = scheduleV2Paper(model, view.props.scheduleV2);
    if (paper.kind !== "list") throw new Error("Expected a list of footings");
    const { headings, rows, elementIds } = paper.table.evaluated;
    expect(headings.slice(0, 2)).toEqual(["MARK", "KIND"]);
    // The schedule covers all 39 campus foundations and the four S-501 pads.
    expect(rows).toHaveLength(43);
    for (const id of [...SHOWCASE_PRECAST_BAY_IDS.footings, ...SHOWCASE_STEEL_BAY_IDS.footings, ...FOOTING_BODY_IDS, ...PEDESTAL_IDS, ...PEDESTAL_PAD_IDS, ...POST_ON_BEAM_IDS.footings, ...STRUCTURAL_ANNOTATION_FOOTINGS, DOUBLE_TEE_TROUGH_IDS.footing, ...FOUNDATION_ANCHORS_IDS.footings, ...ANCHORAGE_SUPPORT_IDS, ...Object.values(FOUNDATION_TYPES_ELEMENTS).flat(), PAD_DESIGN_FOOTING, PAD_HSS_FOOTING, ...STEM_WALLS_FOOTINGS.map((f) => f.id)]) expect(elementIds.flat()).not.toContain(id);
    expect(rows.filter((row) => row[1] === "Pad")).toHaveLength(42);
    const entry = (id: string) => rows[elementIds.findIndex((ids) => ids.includes(id))]?.slice(0, 2);
    for (const n of [1, 2, 3, 4]) expect(entry(`s501-ftg-c${n}`)).toEqual([`F${n}`, "Pad"]);
    expect(entry("ftg-dh-D3-DC")).toEqual(["FD-D3DC", "Pile cap"]);
    expect(entry("ftg-dh-D2-DC")).toEqual(["FD-D2DC", "Pad"]);
    expect(elementIds.flat().filter((id) => id.startsWith("pile-dh-"))).toEqual([]);
  });

  it("keeps the S-151 pile note consistent with the S-101 cap mark in metric", () => {
    const metric = showcaseInUnits(model, "metric");
    const scene = buildSheetSceneFor(metric, "sheet-s151", { projectName: "Showcase" });
    const text = sceneToSvg(scene).replace(/\u00a0/g, " ");
    expect(text).toContain("pile cap FD-D3DC");
    expect(text).toContain("406 mm diameter piles");
    expect(text).toContain("12.192 m long");
    expect(sheetProof(metric, "sheet-s151", { projectName: "Showcase" }).counts.unit_leak).toBe(0);
  });

  it.each([
    ["S-601", SHOWCASE_PRECAST_BAY_IDS.footings[0], "PF-1"],
    ["S-602", SHOWCASE_STEEL_BAY_IDS.footings[0], "SF-1"],
    ["S-508", POST_ON_BEAM_IDS.footings[0], "TF-1"],
    ["S-603", DOUBLE_TEE_TROUGH_IDS.footing, "F-5"],
    ["S-527", FOUNDATION_TYPES_ELEMENTS.pads[0], "F5.0"],
    ["S-532", MEMBER_COPY_IDS.footingWest, "MV-F1"],
  ] as const)("keeps S-101 foundation membership when the pile cap and a %s pad swap marks", (_sheet, padId, padMark) => {
    const view = model.elements["view-sched-footings"];
    const cap = model.elements["ftg-dh-D3-DC"];
    const pad = model.elements[padId];
    if (view?.kind !== "view" || !view.props?.scheduleV2 || cap?.kind !== "component" || pad?.kind !== "component") {
      throw new Error("Missing foundation schedule, cap or study pad");
    }
    const swapped = { ...model, elements: {
      ...model.elements,
      [cap.id]: { ...cap, values: { ...cap.values, mark: padMark } },
      [pad.id]: { ...pad, values: { ...pad.values, mark: "FD-D3DC" } },
    } };
    const paper = scheduleV2Paper(swapped, view.props.scheduleV2);
    if (paper.kind !== "list") throw new Error("Expected a list of footings");
    const { elementIds, rows } = paper.table.evaluated;
    expect(rows).toHaveLength(43);
    expect(elementIds.flat()).not.toContain(pad.id);
    expect(rows[elementIds.findIndex(ids => ids.includes(cap.id))]?.slice(0, 2)).toEqual([padMark, "Pile cap"]);
  });

  it("checks the full column head at C2B-2 on S-301 and notices a lowered deck", () => {
    const sheet = buildSheetSceneFor(model, "sheet-s301", { projectName: "Showcase" });
    expect(sceneToSvg(sheet).replace(/\u00a0/g, " ")).toContain("COLUMN C2B-2");
    const deck = model.elements["deck-roof-west"];
    if (deck?.kind !== "slab") throw new Error("Missing roof deck");
    const engine = new LintEngine(activeLintRules().filter(rule => rule.id === "struct.column_head_contact"));
    engine.build(model);
    expect(engine.check({ config: DEFAULT_LINT_CONFIG })).toEqual([]);
    engine.build({ ...model, elements: { ...model.elements, [deck.id]: { ...deck, thickness: deck.thickness + 50 } } });
    expect(engine.check({ config: DEFAULT_LINT_CONFIG })).toEqual([
      expect.objectContaining({ elementIds: ["c2b-head", "col-l2-2b", deck.id], message: expect.stringContaining("overlap") }),
    ]);
  });

  it("exercises the full @permitzip/bim-pack-structural gravity load path, column constraints, tributary zones, and footing lint", () => {
    // 1. Level-tied, continuous multi-story, and fixed-height columns preserve exact vertical spans
    const continuous = model.elements["col-l1-1"];
    const l1Grid = model.elements["col-l1-1a"];
    const balcony = model.elements["col-l1-2s"];
    expect(continuous?.kind).toBe("column");
    expect(l1Grid?.kind).toBe("column");
    expect(balcony?.kind).toBe("column");
    if (continuous?.kind === "column" && l1Grid?.kind === "column" && balcony?.kind === "column") {
      // Continuous L1 → ROOF (22'-0" - 4" = 21'-8" = 6604 mm)
      expect(columnVerticalSpan(model.elements, continuous, 0).heightMm).toBeCloseTo(22 * 304.8 - Math.round(4 * 25.4), 0);
      // Level-tied L1 → L2 (12'-0" - 4" = 11'-8" = 3556 mm)
      expect(columnVerticalSpan(model.elements, l1Grid, 0).heightMm).toBeCloseTo(12 * 304.8 - Math.round(4 * 25.4), 0);
      // Explicit fixed-height exterior balcony column (11'-4" = 3454 mm)
      expect(columnVerticalSpan(model.elements, balcony, 0).heightMm).toBeCloseTo(12 * 304.8 - Math.round(8 * 25.4), 0);
    }

    // 2. Full gravity load path: Roof & Floor decks + RTU-1 equipment weight → Beams → Columns → Footings
    const lp = structuralLoadPath(model);
    // S-501's tee-on-ledge and face-hung spandrel bearings are not yet
    // represented (#1214). S-202 intentionally has no modeled supports.
    // S-601's precast bay (#1226) is left out: the load path doesn't yet follow a tee onto a girder's ledge (#1214),
    // and its concrete members have no catalogue section to weigh. Its seats are checked by struct.bearing_length.
    // S-602's conceptual steel bay is left out the same way: the load path follows ends to columns only, and its
    // members state no catalogue section. struct.steel_connectivity checks its connections.
    // S-505's footings (footings of every kind drawn at their thickness) stand under no column, so they carry no load,
    // and neither do its two pedestals and their pads (no column bears on them).
    // S-506's own-section members are a section demonstration, not a frame: its beams rest on nothing.
    // S-510's tubes are the same: a section demonstration whose beams rest on nothing and whose columns have no foundation.
    // S-508's timber frame (#1513) has no catalogue section either; its own test covers it.
    // S-520's anchored footings stand under bare columns with nothing above them: a placement demonstration, not a frame.
    // The S-528 and S-529 pads are designed from typed reactions, not the frame: its column carries nothing modelled above it.
    // S-527 is a construction-type and quantity study. Its pads and strip carry no columns.
    const studySupports: string[] = [...FOUNDATION_TYPES_ELEMENTS.pads, FOUNDATION_TYPES_ELEMENTS.alternate, FOUNDATION_TYPES_ELEMENTS.strip, ...STEM_WALLS_FOOTINGS.map((f) => f.id)];
    const studyFootings = lp.footings.filter((f) => studySupports.includes(f.id));
    expect(studyFootings.map((f) => f.id).sort()).toEqual(studySupports.slice().sort());
    expect(studyFootings.map((f) => f.load.total)).toEqual(studySupports.map(() => 0));
    // S-532 has four independently anchored study pads, outside the building totals.
    const movedBays = [MEMBER_MOVE_IDS, MEMBER_COPY_IDS];
    for (const ids of movedBays) {
      for (const id of [ids.west, ids.east]) expect(lp.columns.find(c => c.id === id)?.load.total).toBe(0);
      for (const id of [ids.footingWest, ids.footingEast]) expect(lp.footings.find(f => f.id === id)?.load.total).toBe(0);
      expect(lp.unsupportedBeamEnds.filter(u => u.beamId === ids.girder)).toEqual([]);
    }
    const bay = new Set<string>([...movedBays.flatMap(ids => Object.values(ids)), ...studySupports, ...Object.values(SHOWCASE_STEEL_BAY_IDS).flat(), ...Object.values(SHOWCASE_PRECAST_BAY_IDS).flat(), ...FOOTING_BODY_IDS, ...PEDESTAL_IDS, ...PEDESTAL_PAD_IDS, ...Object.values(SECTION_OUTLINE_IDS), ...Object.values(HSS_TUBE_IDS), ...Object.values(POST_ON_BEAM_IDS).flat(), ...STRUCTURAL_ANNOTATION_COLUMNS, ...STRUCTURAL_ANNOTATION_FOOTINGS, ...Object.values(FOUNDATION_ANCHORS_IDS).flat(), ...ANCHORAGE_SUPPORT_IDS, ...ANCHORAGE_PLATE_IDS, PAD_DESIGN_COLUMN, PAD_DESIGN_FOOTING, PAD_HSS_COLUMN, PAD_HSS_FOOTING]);
    // Isolated S-605 checks bearing separately. Preserve the campus count below.
    const study = Object.values(model.elements).filter((el) => el.groupId === "group-s605-secondary-girder");
    const studyIds = new Set<string>(study.map(el => el.id));
    expect(lp.columns.filter(c => studyIds.has(c.id))).toHaveLength(4);
    const studyPads = lp.footings.filter(f => studyIds.has(f.id));
    expect(studyPads).toHaveLength(4);
    for (const pad of studyPads) expect(pad.load.total).toBeGreaterThan(0);
    for (const id of studyIds) bay.add(id);
    // S-603's tees and A-202's tee bear on two walls each, which the load path doesn't follow yet (#1214).
    // S-522's joists touch the girder in plan, but neither end of any of its three beams
    // has a column below it. Retain each end in the load path report.
    const unsupported = [...Object.values(BEAM_END_STRETCH_IDS), "s501-dt1", "s501-dt2", "s501-dt3", "s501-sp1", "s501-sp2",
      "ramp-dt-1", "ramp-dt-2", "ramp-sp-s", "ramp-sp-n", "s603-dt-a", "s603-dt-b", "a202-dt"];
    expect(lp.unsupportedBeamEnds.filter((u) => !bay.has(u.beamId)).map((u) => `${u.beamId}:${u.end}`).sort()).toEqual(
      unsupported.flatMap((id) => [`${id}:start`, `${id}:end`]).sort(),
    );
    const s522 = BEAM_END_STRETCH_IDS;
    const receiving = lp.beams.find((b) => b.id === s522.girder);
    expect(receiving?.pointLoads).toEqual([]);
    for (const joist of [s522.short, s522.long]) {
      expect(lp.beams.find((b) => b.id === joist)?.endSupport).toBeNull();
    }
    expect([...lp.problems].sort()).toEqual(SHOWCASE_LOAD_PATH_WARNINGS);
    expect(lp.beams.length).toBeGreaterThanOrEqual(68);
    expect(lp.columns.filter((c) => !bay.has(c.id)).length).toBe(57); // 48 campus columns + S-501's four PC24X24s + two on S-507 + two on S-533 + S-603's PC-6 through the tees' joint
    expect(lp.footings.filter((f) => !bay.has(f.id)).length).toBe(44); // 38 campus pads + one pile cap + S-501's four + S-603's F-5
    // S-531's strip footings carry walls, not columns: the column load path has nothing to give them.
    for (const f of lp.footings.filter((x) => !bay.has(x.id))) {
      expect(f.load.total).toBeGreaterThan(0);
    }
    // RTU-1 (1,300 lb operating weight allowance on East Roof) transfers into East Studio footings
    expect(lp.footings.some((f) => f.load.equipment > 0)).toBe(true);
    // Continuous column C25B receives both L2 floor and Roof gravity reactions
    const c25bLoad = lp.columns.find((c) => c.id === "col-l1-1");
    expect(c25bLoad?.load.dead ?? 0).toBeGreaterThan(0);
    expect(c25bLoad?.load.live ?? 0).toBeGreaterThan(0);

    // 3. Tributary zones computed for one-way structural deck framing beams
    const frame = frameOf(model);
    const strips = frame.beams.flatMap((b) => beamStrips(frame, b));
    expect(strips.length).toBeGreaterThanOrEqual(10);

    // Campus columns bear on pads or the pile cap. The S-506, S-507, S-510 and S-533 samples have no foundation.
    // S-508's TP-9 stands on a beam, which footingUnsupportedAll does not follow.
    expect(footingUnsupportedAll(model).flatMap((f) => f.elementIds).sort()).toEqual([
      SECTION_OUTLINE_IDS.cross, SECTION_OUTLINE_IDS.h, HSS_TUBE_IDS.squareColumn, HSS_TUBE_IDS.rectColumn, COLUMN_RESECTION_IDS["RS-C1"], COLUMN_RESECTION_IDS["RS-C2"], OWN_SECTION_IDS["OS-C1"], OWN_SECTION_IDS["OS-C2"], POST_ON_BEAM_IDS.upperPosts[4],
    ].sort());
  });

  it("integrates vent trees onto sanitary risers only, never onto domestic water risers", () => {
    const graph = plumbingDiagramGraph(model.elements, {
      systemKinds: ["domestic_cold_water", "domestic_hot_water", "sanitary", "vent"],
    });
    const hasService = (node: (typeof graph.roots)[number], service: string): boolean =>
      node.service === service || node.children.some((c) => hasService(c, service));
    const waterRoots = graph.roots.filter((r) => r.service === "domestic_cold_water");
    const sanitaryRoots = graph.roots.filter((r) => r.service === "sanitary");
    expect(waterRoots.length).toBeGreaterThan(0);
    expect(sanitaryRoots.length).toBeGreaterThan(0);
    for (const w of waterRoots) expect(hasService(w, "vent")).toBe(false);
    expect(sanitaryRoots.some((r) => hasService(r, "vent"))).toBe(true);
  });
  it("opens as a metric model for the #659 demo (BIM_DEV_UNITS=metric) with every element unchanged", () => {
    expect(unitSystemOf(model)).toBe("imperial");
    const metric = showcaseInUnits(model, "metric");
    expect(unitSystemOf(metric)).toBe("metric");
    expect(metric.elements).toEqual(model.elements);
    expect(showcaseInUnits(metric, "metric")).toBe(metric);
  });
  it("keeps legacy createDemoModel('f-a-demo') intact for existing fixtures and E2E specs", () => {
    const legacy = createDemoModel("f-a-demo");
    const legacyEls = elementValues(legacy.elements).filter((el) => !("deleted" in el && el.deleted));
    expect(legacy.modelId).toBe("f-a-demo");
    expect(legacyEls.some((el) => el.kind === "duct_segment")).toBe(true);
    expect(legacyEls.some((el) => el.kind === "sheet")).toBe(false);
  });

  it("showcases floor-hosted floor boxes, view range, per-view hidden elements, filtered >=60A one-line, multi-line leader notes, and locked service gear", () => {
    const fb1 = model.elements["fb-studio-1"];
    const fb2 = model.elements["fb-conf-1"];
    expect(fb1?.kind).toBe("part");
    expect(fb2?.kind).toBe("part");
    if (fb1?.kind === "part" && fb2?.kind === "part") {
      expect(fb1.host).toBeUndefined();
      expect(fb2.host).toBeUndefined();
    }

    const mechL1 = model.elements["view-mech-l1"];
    expect(mechL1?.kind).toBe("view");
    if (mechL1?.kind === "view") {
      expect(mechL1.props?.hiddenElementIds).toContain("cafe-island-l1");
      expect(resolveViewProps(model.elements, mechL1).props.viewTopRef).toBe("level_above");
    }

    const distOneLine = model.elements["view-oneline-dist"];
    expect(distOneLine?.kind).toBe("view");
    if (distOneLine?.kind === "view") {
      expect(distOneLine.props?.diagram?.hints?.minLoadRatingA).toBe(60);
      expect(distOneLine.props?.diagram?.hints?.phaseScope).toBe("new");
      const ev = evaluateDiagram(model.elements, distOneLine, "imperial");
      expect(ev?.items.length ?? 0).toBeGreaterThan(10);
    }

    expect(model.elements["note-elec-fb1"]?.kind).toBe("drawing_item");
    expect(model.elements["note-elec-clearance"]?.kind).toBe("drawing_item");
    expect(model.elements["sheet-e001"]?.kind).toBe("sheet");
    expect(model.elements["note-e001-general"]?.kind).toBe("drawing_item");
    expect(model.elements["note-e001-demo"]?.kind).toBe("drawing_item");

    // Verify E-101 renders merged NEC 110.26 working-space clearances cleanly in halftone dashed lines
    const e101 = buildSheetSceneFor(model, "sheet-e101", { projectName: "MutinyBIM Showcase" });
    const e101Svg = sceneToSvg(e101);
    expect(e101Svg).toContain("110.26");
    expect(e101Svg).toContain('stroke-dasharray="2.2 1.2"');

    // Verify E-001 renders the Standard General Notes library blocks
    const e001 = buildSheetSceneFor(model, "sheet-e001", { projectName: "MutinyBIM Showcase" });
    const e001Svg = sceneToSvg(e001).replace(/\u00A0/g, " ");
    expect(e001Svg).toContain("ELECTRICAL");
    expect(e001Svg).toContain("UNDO AN EQUIPMENT TYPE CHANGE");
    expect(e001Svg).toContain("DELETE AND UNDO");
    expect(e001Svg).toContain("prepare-authored");
    expect(e001Svg).toContain("prepare-defaults");
    expect(model.elements["vp-undo-phase-review"]).toMatchObject({ kind: "viewport", sheetId: "sheet-e001", viewId: "view-undo-phase-review" });
    expect(model.elements["group-review-already"]).toMatchObject({ kind: "wall", groupId: "bulk-review-target", phaseCreated: "phase-esc-1" });

    // Verify One-Line diagram renders existing-phase SD-1(E) in halftone and demolished SD-2(D) dotted + halftone,
    // AND intelligently shrinks a panel bus bar when child loads are squished closer together via nodeOffsets.
    const fullOneLine = model.elements["view-oneline"];
    expect(fullOneLine?.kind).toBe("view");
    if (fullOneLine?.kind === "view") {
      const ev = evaluateDiagram(model.elements, fullOneLine, "imperial");
      expect(ev?.items.some((it) => it.lineStyle?.tone === "halftone" && !it.lineStyle.pattern)).toBe(true);
      expect(ev?.items.some((it) => it.lineStyle?.tone === "halftone" && it.lineStyle.pattern === "dotted")).toBe(true);

      const heavyHorizSpans = (items: readonly { shape: string; points: readonly { x: number; y: number }[]; lineStyle?: { weight?: string } }[]) =>
        items
          .filter((it) => it.shape === "line" && it.lineStyle?.weight === "heavy" && it.points.length >= 2 && Math.abs(it.points[0]!.y - it.points[1]!.y) < 0.2)
          .map((it) => Math.abs(it.points[1]!.x - it.points[0]!.x))
          .reduce((sum, w) => sum + w, 0);

      const totalBusBefore = heavyHorizSpans(ev?.items ?? []);
      expect(totalBusBefore).toBeGreaterThan(50);
      const squishedView = {
        ...fullOneLine,
        props: {
          ...fullOneLine.props,
          diagram: {
            ...fullOneLine.props?.diagram!,
            hints: {
              ...fullOneLine.props?.diagram?.hints,
              pins: {
                "hw-mep-1": { dx: 30, dy: 0 },
                "rec-tl": { dx: -30, dy: 0 },
              },
            },
          },
        },
      };
      const evAfter = evaluateDiagram(model.elements, squishedView, "imperial");
      const totalBusAfter = heavyHorizSpans(evAfter?.items ?? []);
      expect(totalBusAfter).toBeLessThan(totalBusBefore - 10);
    }

    // Verify Lighting Plan & Lighting Controls Plan both use chamfered orthogonal wire routing
    const ltg = model.elements["view-elec-ltg"];
    expect(ltg?.kind).toBe("view");
    if (ltg?.kind === "view") {
      expect((resolveViewProps(model.elements, ltg).props as { circuitGraphics?: { style?: string } }).circuitGraphics?.style).toBe("chamfered");
    }
    const ctrl = model.elements["view-elec-ctrl"];
    expect(ctrl?.kind).toBe("view");
    if (ctrl?.kind === "view") {
      expect((ctrl.props as { circuitGraphics?: { style?: string } } | undefined)?.circuitGraphics?.style).toBe("chamfered");
    }

    // Verify special-purpose NEMA 6-20R, Twist-Lock, and Hardwired devices + home-run callouts + hideDeviceMarks on E-101
    expect(model.elements["rec-240v"]?.kind).toBe("part");
    expect(model.elements["rec-tl"]?.kind).toBe("part");
    expect(model.elements["hw-mep-1"]?.kind).toBe("part");
    expect(e101Svg).toContain("240V");
    expect(e101Svg).toContain("#10 CU");
    expect(e101Svg).toContain("(BL)");
    const powerView = model.elements["view-elec-power"];
    expect(powerView?.kind).toBe("view");
    if (powerView?.kind === "view") {
      expect(resolveViewProps(model.elements, powerView).props.hideDeviceMarks).toBe(true);
    }

    // Verify per-equipment includeEquipmentIds pins RTU-1 (25A) onto the >=60A Distribution One-Line
    const dist60 = model.elements["view-oneline-dist"];
    expect(dist60?.kind).toBe("view");
    if (dist60?.kind === "view") {
      const ev60 = evaluateDiagram(model.elements, dist60, "imperial");
      expect(ev60?.equipment).toContain("rtu-1");
    }

    // Verify PR #151 + PR #171 live-load vs total-load elastic beam deflection wired into gravity load path + Sheet S-301
    const lp = structuralLoadPath(model);
    const loadedWithDefl = lp.beams.filter((b) => b.maxDeflection !== undefined && b.maxDeflection > 0);
    const loadedWithLiveDefl = lp.beams.filter((b) => b.maxLiveDeflection !== undefined && b.maxLiveDeflection > 0);
    expect(loadedWithDefl.length).toBeGreaterThanOrEqual(12);
    expect(loadedWithLiveDefl.length).toBeGreaterThanOrEqual(12);
    // Clear-span 22' East Studio roof girder G2-B4 carries deck live load + RTU-1 equipment point load -> total > live deflection
    const g2b4 = lp.beams.find((b) => b.id === "bm-l2-b4");
    expect(g2b4?.maxLiveDeflection).toBeGreaterThan(0);
    expect(g2b4?.maxDeflection).toBeGreaterThan(g2b4!.maxLiveDeflection! * 1.15);
    // L2 office floor girder G2-B1 and L2 south balcony beam B2-S1 both carry non-zero live load deflection
    const g2b1 = lp.beams.find((b) => b.id === "bm-l2-b1");
    expect(g2b1?.maxLiveDeflection).toBeGreaterThan(0);
    expect(g2b1?.maxDeflection).toBeGreaterThan(g2b1!.maxLiveDeflection!);
    const b2s1 = lp.beams.find((b) => b.id === "bm-l2-s1");
    expect(b2s1?.maxLiveDeflection).toBeGreaterThan(0);
    expect(b2s1?.maxDeflection).toBeGreaterThan(b2s1!.maxLiveDeflection!);

    const s301 = model.elements["sheet-s301"];
    expect(s301?.kind).toBe("sheet");
    if (s301?.kind === "sheet") {
      const s301Scene = buildSheetSceneFor(model, s301.id, { projectName: "MutinyBIM Showcase" });
      const s301Svg = sceneToSvg(s301Scene);
      expect(s301Svg).toContain("LIVE DEFL.");
      expect(s301Svg).toContain("LIVE L/Δ");
      expect(s301Svg).toContain("TOTAL DEFL.");
      expect(s301Svg).toContain("TOTAL L/Δ");
      expect(s301Svg).toContain("L/1032");
      // G2-B4 takes the 1,300 lb design RTU's share of roof equipment load.
      // The 6.706 m span and about 9.05 mm total deflection round to L/741.
      expect(Math.round(g2b4!.span / g2b4!.maxDeflection!)).toBe(741);
      expect(s301Svg).toContain("L/741");
      expect(s301Svg).toContain("L/754");
      expect(s301Svg.replace(/\u00a0/g, " ")).toContain("STRUCTURAL DEFLECTION &amp; LOAD PATH BASIS");
      // The load path read (#79) is shown here: the basis note names the script that reads these numbers.
      expect(s301Svg.replace(/\u00a0/g, " ")).toContain("structural-load-path");
      // Verify the two placed schedule viewports on Arch D Sheet S-301 do not overlap horizontally and fit inside the titleblock margin
      const colVp = model.elements["vp-sched-columns"];
      const bmVp = model.elements["vp-sched-beams"];
      const colPaper = scheduleV2Paper(model, COLUMN_SCHEDULE);
      const bmPaper = scheduleV2Paper(model, BEAM_SCHEDULE);
      expect(colVp?.kind).toBe("viewport");
      expect(bmVp?.kind).toBe("viewport");
      expect(colPaper.kind).toBe("list");
      expect(bmPaper.kind).toBe("list");
      if (colVp?.kind === "viewport" && bmVp?.kind === "viewport" && colPaper.kind === "list" && bmPaper.kind === "list") {
        const colW = colPaper.table.columnWidths.reduce((a, b) => a + b, 0);
        const bmW = bmPaper.table.columnWidths.reduce((a, b) => a + b, 0);
        expect(colVp.center.x + colW / 2).toBeLessThan(bmVp.center.x - bmW / 2);
        expect(bmVp.center.x + bmW / 2).toBeLessThan(815);
      }
    }

    // Verify first-class View Templates and full discipline tagging across Showcase views, schedules, and diagrams
    const docs = documentIndex(model);
    expect(docs.viewTemplates.map((t) => t.id).sort()).toEqual([
      "vt-arch-plan",
      "vt-elec-lighting",
      "vt-elec-power",
      "vt-mech-hvac",
      "vt-plumb-dwv",
      "vt-plumb-gas",
      "vt-plumb-water",
    ]);
    const mechPlan = model.elements["view-mech-l1"];
    expect(mechPlan?.kind).toBe("view");
    if (mechPlan?.kind === "view") {
      const resolvedMech = resolveViewProps(model.elements, mechPlan);
      expect(resolvedMech.template?.id).toBe("vt-mech-hvac");
      expect(resolvedMech.props.viewTopRef).toBe("level_above");
      expect(resolvedMech.props.discipline).toBe("mechanical");
      // Hidden-line overhead ducts emit opaque white mask fills over walls/furniture below
      const mechBuilt = buildViewScene(model, mechPlan.id);
      const whiteMasks = mechBuilt.scene.primitives.filter((pr) => pr.kind === "fill" && pr.grey === 1);
      expect(whiteMasks.length).toBeGreaterThan(10);
      // Type-mark GRDs (SD-1, RG-3) expose draggable auto-mark hit boxes and promote cleanly into mark tags
      const mechMarks = planAutoPartMarks(model, mechPlan, mechBuilt.frame);
      expect(mechMarks.some((h) => h.text === "SD-1")).toBe(true);
      expect(mechMarks.some((h) => h.partId === "rg-2" && h.text === "RG-3")).toBe(true);
      const sdHit = mechMarks.find((h) => h.text === "SD-1")!;
      expect(tagLines(model, { elementId: sdHit.partId, template: "mark", leader: false })).toEqual(["SD-1"]);
    }
    const elecPower = model.elements["view-elec-power"];
    expect(elecPower?.kind).toBe("view");
    if (elecPower?.kind === "view") {
      const resolvedElec = resolveViewProps(model.elements, elecPower);
      expect(resolvedElec.template?.id).toBe("vt-elec-power");
      expect((resolvedElec.props as Record<string, unknown>).circuitGraphics).toEqual({
        style: "chamfered",
        hashMarksOn: "home_runs",
      });
      // Wire & home-run interactive picking resolves through the bound View Template automatically
      const shownElec = visiblePlanParts(model, elecPower);
      expect(circuitJoinsOnPaper(model, elecPower, shownElec, 96, (pt) => pt).length).toBeGreaterThan(0);
      expect(circuitHomeRunsOnPaper(model, elecPower, shownElec, 96, (pt) => pt).length).toBeGreaterThan(0);
    }
    // Roof / L2 Electrical Power Plan: SD-RTU-1 is wall-mounted on East parapet, RTU-1 connects to SD-RTU-1
    // with a branch wire, and the home run leaves SD-RTU-1 labelled HP-1-1,3,5 (never "SD-RTU-1 to RTU-1").
    const discRtu = model.elements["disc-rtu-1"];
    expect(discRtu?.kind).toBe("part");
    if (discRtu?.kind === "part") {
      expect(discRtu.host?.kind).toBe("wall_face");
      const discType = model.elements[discRtu.typeId];
      expect(discType?.kind).toBe("part_type");
      if (discType?.kind === "part_type") {
        expect(discType.definition.hosting).toBe("wall_face");
      }
    }
    const elecL2 = model.elements["view-elec-power-l2"];
    expect(elecL2?.kind).toBe("view");
    if (elecL2?.kind === "view") {
      const shownL2 = visiblePlanParts(model, elecL2);
      const joinsL2 = circuitJoinsOnPaper(model, elecL2, shownL2, 96, (pt) => pt);
      const hrsL2 = circuitHomeRunsOnPaper(model, elecL2, shownL2, 96, (pt) => pt);
      // Branch wire connects RTU-1 <-> SD-RTU-1
      const rtuToDisc = joinsL2.find(
        (j) =>
          (j.a === "rtu-1" && j.b === "disc-rtu-1") ||
          (j.a === "disc-rtu-1" && j.b === "rtu-1"),
      );
      expect(rtuToDisc).toBeDefined();
      // Home run originates at SD-RTU-1 (disc-rtu-1) and carries upstream panel circuit HP-1-1,3,5
      const rtuHr = hrsL2.find((h) => h.memberId === "disc-rtu-1");
      expect(rtuHr).toBeDefined();
      expect(rtuHr!.label).toContain("HP-1-1,3,5");
      expect(hrsL2.some((h) => h.label.includes("SD-RTU-1 to RTU-1"))).toBe(false);
    }
    const missingDisciplineViews = docs.views
      .filter((v) => v.viewType !== "three_d")
      .filter((v) => !resolveViewProps(model.elements, v).props.discipline)
      .map((v) => v.id);
    expect(missingDisciplineViews).toEqual([]);

    // Verify new-feature showcase coverage:
    // 1. Live feeder kVA demand load tags enabled on both One-Line diagrams (#168)
    const olFull = model.elements["view-oneline"];
    const olDist = model.elements["view-oneline-dist"];
    expect(olFull?.kind === "view" && olFull.props?.diagram?.hints?.showLinkLoads).toBe(true);
    expect(olDist?.kind === "view" && olDist.props?.diagram?.hints?.showLinkLoads).toBe(true);

    // 2. Structured electrical.disconnect pack parameters populated on RTU-1 and WH-1 (#165)
    const rtu1 = model.elements["rtu-1"];
    const wh1 = model.elements["wh-1"];
    expect(rtu1?.kind === "part" && rtu1.values?.["electrical.disconnect_required"]).toBe(true);
    expect(rtu1?.kind === "part" && rtu1.values?.["electrical.local_disconnect"]).toBe("required");
    expect(wh1?.kind === "part" && wh1.values?.["electrical.disconnect_required"]).toBe(false);
    expect(wh1?.kind === "part" && wh1.values?.["electrical.local_disconnect"]).toBe("not_required");

    // 3. Drafted Mechanical Details on Sheet M-501 pass automated CAD overlap & crop QA cleanly
    const rtuQa = checkDetailView(model, "view-detail-rtu-curb");
    const fanQa = checkDetailView(model, "view-detail-ef-wall");
    expect(rtuQa.textOverlaps).toEqual([]);
    expect(rtuQa.lineCrossings).toEqual([]);
    expect(rtuQa.clippedItems).toEqual([]);
    expect(rtuQa.orphanedDimensions).toEqual([]);
    expect(rtuQa.clean).toBe(true);
    expect(fanQa.textOverlaps).toEqual([]);
    expect(fanQa.lineCrossings).toEqual([]);
    expect(fanQa.clippedItems).toEqual([]);
    expect(fanQa.orphanedDimensions).toEqual([]);
    expect(fanQa.clean).toBe(true);

    // 4. U-stair connects L1 (0) -> L2 (3658 mm), skips non-story L1_CLG datum, meets IBC riser/tread specs, and lands flush at L2 stairwell edge
    const stair = asStair(model.elements["stair-main"]!);
    expect(stair).not.toBeNull();
    const sg = stair ? stairGeometry(stair, model.elements) : null;
    expect(sg).not.toBeNull();
    expect(sg!.topLevelId).toBe("L2");
    expect(sg!.heightMm).toBe(Math.round(12 * 304.8));
    expect(sg!.riserMm).toBeLessThanOrEqual(178);
    const sl = stairLayout(stair!, sg!, 0);
    expect(sl.flights.length).toBe(2);
    expect(sl.flights[0]!.treadMm).toBeGreaterThanOrEqual(280);
    expect(sl.flights[1]!.treadMm).toBeGreaterThanOrEqual(280);
    expect(sl.flights[0]!.riserMm).toBeLessThanOrEqual(178);
    expect(sl.flights[1]!.riserMm).toBeLessThanOrEqual(178);
    expect(sl.flights[1]!.z1).toBe(Math.round(12 * 304.8));
    // Upper flight arrives heading South (-y) flush onto the south edge of the L2 stairwell hole (y = 15.2 ft = 4633 mm) opening directly into the L2 Loft
    expect(sl.flights[1]!.u.y).toBeCloseTo(-1, 3);
    expect(Math.abs(sl.flights[1]!.end.y - Math.round(15.2 * 304.8))).toBeLessThanOrEqual(5);

    // 5. First-class `architecture.railing` (IfcRailing) 42" glass guardrails protect L2 balcony & stairwell opening
    for (const rid of ["rail-l2-balcony", "rail-l2-stair-w", "rail-l2-stair-s"]) {
      const r = asRailing(model.elements[rid]!);
      expect(r).not.toBeNull();
      const spec = railingSpec(r!, model.elements);
      expect(spec.style).toBe("glass");
      expect(spec.heightMm).toBeGreaterThanOrEqual(1067);
      expect(railingCompliance(r!, model.elements).compliant).toBe(true);
    }
    expect(railingSpec(asRailing(model.elements["rail-l2-balcony"]!)!, model.elements).path).toHaveLength(4);

    // 6. L2 Architectural Plan renders the L1→L2 stair (`DN` + treads) even with non-story L1_CLG datum between L1 and L2
    const l2Svg = sceneToSvg(buildViewScene(model, "view-plan-l2").scene);
    expect(l2Svg).toContain(">DN<");

    // 7. Showcase demonstrates `general.space_occupancy` preset, pinned space uses, typed overrides, and room schedule occupancy
    const occStyle = model.elements["tst-space-occupancy"];
    expect(occStyle?.kind).toBe("organization");
    if (occStyle?.kind === "organization" && occStyle.entry.type === "tag_style") {
      expect(occStyle.entry.lines).toEqual(["{name}", "{number}", "{occupants}"]);
      expect(occStyle.entry.box).toBe("rounded");
      expect(occStyle.entry.defaultFor).toContain("space");
    }
    const studioTag = model.elements["tag-sp-104-l1"];
    const confTag = model.elements["tag-sp-201-l2"];
    const storageTag = model.elements["tag-sp-101-l1"];
    const terraceTag = model.elements["tag-sp-204-l2"];
    expect(studioTag?.kind === "drawing_item" && studioTag.tag ? tagLines(model, studioTag.tag) : []).toEqual([
      "DESIGN STUDIO",
      "104",
      "12",
    ]);
    expect(confTag?.kind === "drawing_item" && confTag.tag ? tagLines(model, confTag.tag) : []).toEqual([
      "CONFERENCE",
      "201",
      "19", // 378 ft² × 50 occ / 1000 ft² = 18.9 → ceil 19
    ]);
    expect(terraceTag?.kind === "drawing_item" && terraceTag.tag ? tagLines(model, terraceTag.tag) : []).toEqual([
      "BALCONY TERRACE",
      "204",
      "6",
    ]);
    // Storage space has no default density and no typed override → `{occupants}` line drops cleanly
    expect(storageTag?.kind === "drawing_item" && storageTag.tag ? tagLines(model, storageTag.tag) : []).toEqual([
      "MEP / ELECTRICAL",
      "101",
    ]);

    const l1Svg = sceneToSvg(buildViewScene(model, "view-plan-l1").scene);
    expect(l1Svg).toContain(">DESIGN STUDIO<");
    expect(l1Svg).toContain(">12<");
    expect(l2Svg).toContain(">CONFERENCE<");
    expect(l2Svg).toContain(">19<");

    const roomSched = model.elements["view-sched-rooms"];
    expect(roomSched?.kind).toBe("view");
    if (roomSched?.kind === "view" && roomSched.props?.scheduleV2) {
      const paper = scheduleV2Paper(model, roomSched.props.scheduleV2);
      expect(paper.kind).toBe("list");
      if (paper.kind === "list") {
        expect(paper.table.evaluated.headings).toEqual(["NO.", "ROOM NAME", "LEVEL", "USE", "AREA", "OCCUPANTS"]);
        const studioRow = paper.table.evaluated.rows.find((r) => r[0] === "104");
        const confRow = paper.table.evaluated.rows.find((r) => r[0] === "201");
        expect(studioRow?.[5]).toContain("12");
        expect(confRow?.[5]).toContain("19");
      }
    }
  });

  it("showcases Plan Reference Notes (keynotes) on placed mechanical parts and live Keynote List on sheet M-101", () => {
    for (const [id, expected] of [["ktag-m1", ["M1"]], ["ktag-m2", ["M2"]], ["ktag-m3", ["M3"]]] as const) {
      const item = model.elements[id];
      expect(item?.kind).toBe("drawing_item");
      expect(item?.kind === "drawing_item" && item.tag ? tagLines(model, item.tag) : []).toEqual(expected);
    }
    const m101Svg = sceneToSvg(buildSheetSceneFor(model, "sheet-m101", { projectName: "Showcase" })).replace(/\u00a0/g, " ");
    expect(m101Svg).toContain("PLAN REFERENCE NOTES (KEYNOTES)");
    expect(m101Svg).toContain("Provide manual balancing damper at branch takeoff");
    expect(m101Svg).toContain("Center return grille in 2");
    expect(m101Svg).toContain("Route restroom exhaust duct up through plenum to EF-1");
    expect(m101Svg).not.toContain(">?<");
  });

  it("has zero orphaned run fittings and binds controlled studio receptacles & L2 dimmer into the Lighting Controls Diagram", () => {
    const orphans = active.filter((el) => el.kind === "run_fitting" && orphanedFittingReason(model.elements, el) !== null);
    expect(orphans).toEqual([]);

    const rec4 = model.elements["rec-110"];
    const rec5 = model.elements["rec-111"];
    expect(rec4?.kind === "part" ? rec4.values["electrical.switch_leg"] : undefined).toBe("b");
    expect(rec5?.kind === "part" ? rec5.values["electrical.switch_leg"] : undefined).toBe("b");
    expect(model.elements["sw-e1"]?.kind).toBe("part");

    const ctrlSvg = sceneToSvg(buildViewScene(model, "view-controls").scene).replace(/\u00a0/g, " ");
    expect(ctrlSvg).toContain("SW-E1");
    expect(ctrlSvg).toContain("HP-1-7, LP-1-3");
    expect(ctrlSvg).toContain("11 FIXTURES");
  });

  it("continues WH-2's flue from its open end with the elbow right on that end (route_run turnAtStart)", () => {
    const south = model.elements["wh2-flue-s2"];
    const elbow = model.elements["wh2-flue-out-f1"];
    const out = model.elements["wh2-flue-out-s1"];
    if (south?.kind !== "run_segment" || elbow?.kind !== "run_fitting" || out?.kind !== "run_segment") throw new Error("WH-2 flue run is missing");
    expect(elbow.fittingType).toBe("elbow");
    expect(elbow.position).toEqual(south.end);
    expect(out.start).toEqual(south.end);
    // Out through the west wall at the flue's height, where the single run used to end.
    expect(out.end).toEqual({ x: Math.round(-0.6 * 304.8), y: Math.round(16.8 * 304.8), z: 3060 });
    expect(out.links.end).toBeUndefined();
    expect(south.links.end?.elementId).toBe(elbow.id);
    expect(out.links.start?.elementId).toBe(elbow.id);
  });
});
