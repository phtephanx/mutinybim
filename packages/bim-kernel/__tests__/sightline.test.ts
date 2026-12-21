/** @jest-environment node */
import {
  DEFAULT_SETTINGS,
  SIGHTLINE_EYE_HEIGHT_MM,
  buildViewScene,
  builtinPartType,
  elementsAabb,
  executeCommand,
  sightlineSectionCommands,
  sightlineTableCommand,
  sightlineViewCommands,
  sightlineVisibility,
  withUpgradePolicy,
  type Command,
  type ModelState,
  type Revision,
} from "../src/index";

/**
 * Line of sight from an eye at 5'-6" to a unit on a flat roof behind a 3'-0"
 * parapet. Expected values are worked by hand from the drawn geometry: the
 * parapet's near top corner, the unit's near top edge and similar triangles.
 */
const FT = 304.8;
const IN = 25.4;
const L2 = 12 * FT;
const PARAPET_TOP = L2 + 3 * FT;
/** The parapet's face toward the street (centre line y = 0, 8 in thick). */
const PARAPET_FACE_Y = -4 * IN;

function runCmds(initial: ModelState, commands: readonly Command[]): ModelState {
  return withUpgradePolicy(
    () => true,
    () => {
      let m = initial;
      for (const cmd of commands) {
        const res = executeCommand(m, cmd);
        if (!res.ok) throw new Error(`${cmd.type} failed: ${res.error.code} — ${res.error.message}`);
        m = res.model;
      }
      return m;
    },
  );
}

function roofModel(parapetType?: string): ModelState {
  const rtu = builtinPartType("builtin:rtu-5-ton@1");
  if (!rtu) throw new Error("builtin RTU part type missing");
  return runCmds(
    { modelId: "sightline-test", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS },
    [
      { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
      { type: "create_level", levelId: "L2", name: "Level 2", elevationMm: L2 },
      {
        type: "create_element", elementId: "roof", kind: "slab", levelId: "L2",
        placement: { kind: "area", outline: [{ x: 0, y: 0 }, { x: 40 * FT, y: 0 }, { x: 40 * FT, y: 30 * FT }, { x: 0, y: 30 * FT }] },
        size: { thicknessMm: 10 * IN },
      },
      {
        type: "add_architecture", levelId: "L2", openings: [], rooms: [], casework: [],
        walls: [{ wallId: "parapet", start: { x: 0, y: 0 }, end: { x: 40 * FT, y: 0 }, thicknessMm: 8 * IN, heightMm: 3 * FT, ...(parapetType ? { wallType: parapetType } : {}) }],
      },
      // The facade under the parapet: stacked, the two screen as one.
      {
        type: "add_architecture", levelId: "L1", openings: [], rooms: [], casework: [],
        walls: [{ wallId: "facade", start: { x: 0, y: 0 }, end: { x: 40 * FT, y: 0 }, thicknessMm: 8 * IN, heightMm: L2 }],
      },
      { type: "save_part_types", types: [{ typeId: rtu.id, definition: rtu.definition }] },
      { type: "place_part", partId: "unit", typeId: rtu.id, levelId: "L2", position: { x: 20 * FT, y: 12 * FT }, offsetMm: 0, mark: "U-1" },
    ],
  );
}

const eyeSouth = (ft: number) => ({ x: 20 * FT, y: -ft * FT, z: SIGHTLINE_EYE_HEIGHT_MM });

/** The grazing line over the parapet's near top corner, at the unit's near edge, less the unit's top. */
function handClearance(m: ModelState, eyeFt: number): number {
  const box = elementsAabb(m, ["unit"]);
  if (!box) throw new Error("unit has no body");
  const eye = eyeSouth(eyeFt);
  const toParapet = PARAPET_FACE_Y - eye.y;
  const toUnit = box.min.y - eye.y;
  const lineAtUnit = eye.z + ((PARAPET_TOP - eye.z) * toUnit) / toParapet;
  return lineAtUnit - box.max.z;
}

describe("sightlineVisibility", () => {
  const m = roofModel();
  const box = elementsAabb(m, ["unit"])!;

  it("hides a unit behind a parapet from the sidewalk and names the parapet as the screen", () => {
    const r = sightlineVisibility(m, { eye: eyeSouth(30), targets: ["unit"] });
    const unit = r.targets[0]!;
    expect(r.verdict).toBe("hidden");
    expect(unit).toMatchObject({ id: "unit", verdict: "hidden", visibleSamples: 0, visibleFraction: 0 });
    // One face turned to the eye (it is below the top): 4 x 4, 4 along its top edge and the critical point.
    expect(unit.samples).toBe(21);
    expect(unit.blockers.map((b) => b.id)).toContain("parapet");
    const c = unit.critical;
    expect(c.occluderId).toBe("parapet");
    expect(Math.abs(c.grazing!.y - PARAPET_FACE_Y)).toBeLessThan(3);
    expect(Math.abs(c.grazing!.z - PARAPET_TOP)).toBeLessThan(3);
    expect(c.target).toEqual({ x: 20 * FT, y: Math.round(box.min.y * 10) / 10, z: Math.round(box.max.z * 10) / 10 });
    expect(c.clearanceMm!).toBeGreaterThan(0);
    expect(Math.abs(c.clearanceMm! - handClearance(m, 30))).toBeLessThan(3);
  });

  it("sees the top of the same unit over the parapet from across the street, exposed by the hand-worked amount", () => {
    const r = sightlineVisibility(m, { eye: eyeSouth(300), targets: ["unit"] });
    const unit = r.targets[0]!;
    expect(unit.verdict).toBe("partly_visible");
    expect(unit.visibleSamples).toBeGreaterThan(0);
    expect(unit.visibleSamples).toBeLessThan(unit.samples);
    expect(unit.critical.occluderId).toBe("parapet");
    expect(unit.critical.clearanceMm!).toBeLessThan(0);
    expect(Math.abs(unit.critical.clearanceMm! - handClearance(m, 300))).toBeLessThan(3);
  });

  it("a parapet standing on the facade screens as one: the line grazes the parapet, not the facade under it", () => {
    // From the alley side the facade is lower than the line, and the parapet alone is wholly above the line to the unit's top.
    const r = sightlineVisibility(m, { eye: eyeSouth(12), targets: ["unit"] });
    expect(r.targets[0]!.critical.occluderId).toBe("parapet");
    expect(Math.abs(r.targets[0]!.critical.clearanceMm! - handClearance(m, 12))).toBeLessThan(3);
  });

  it("without the parapet the roof edge is the only screen and the unit shows from the sidewalk", () => {
    const r = sightlineVisibility(m, { eye: eyeSouth(30), targets: ["unit"], ignore: ["parapet"] });
    // The facade's top and the roof's edge meet at the same corner; either is the grazed screen.
    const unit = r.targets[0]!;
    expect(unit.verdict).not.toBe("hidden");
    expect(unit.visibleSamples).toBeGreaterThan(0);
    expect(["roof", "facade"]).toContain(unit.critical.occluderId);
    expect(unit.critical.clearanceMm!).toBeLessThan(0);
  });

  it("a glazed parapet screens nothing: it is see-through like an opening", () => {
    const glass = roofModel("Curtain wall");
    const r = sightlineVisibility(glass, { eye: eyeSouth(30), targets: ["unit"] });
    expect(r.targets[0]!.verdict).not.toBe("hidden");
    expect(r.targets[0]!.blockers.map((b) => b.id)).not.toContain("parapet");
  });

  it("only the occluders given block when the caller names them, and an unknown target is reported, not guessed", () => {
    const r = sightlineVisibility(m, { eye: eyeSouth(30), targets: ["unit", "nothing-here"], occluders: [] });
    expect(r.unmeasured).toEqual(["nothing-here"]);
    expect(r.targets[0]!.verdict).toBe("visible");
    expect(r.targets[0]!.critical.occluderId).toBeNull();
    expect(r.occludersTested).toBe(0);
  });

  it.each([
    { phaseCreated: "phase-existing", phaseDemolished: "phase-new" },
    { phaseCreated: "phase-new", phaseDemolished: "phase-new" },
    { phaseCreated: "phase-later" },
  ])("uses only completed screens in the active phase, even for explicit blockers (%j)", (phase) => {
    const base = runCmds(m, [{ type: "create_phase", phaseId: "phase-later", name: "Later" }]);
    const scene = { ...base, elements: { ...base.elements, parapet: { ...base.elements.parapet!, ...phase } } };
    const query = { eye: eyeSouth(30), targets: ["unit"] };
    const report = sightlineVisibility(scene, query);
    expect(report.phaseId).toBe("phase-new");
    expect(report.verdict).not.toBe("hidden");
    expect(report.targets[0]!.critical.occluderId).not.toBe("parapet");
    expect(sightlineVisibility(scene, { ...query, occluders: ["parapet"] }).verdict).toBe("visible");
    expect(sightlineVisibility(scene, { ...query, targets: ["parapet"] })).toMatchObject({ verdict: "unmeasured", unmeasured: ["parapet"] });
  });

  it("frames a room outline in the viewer but does not test it as a solid target", () => {
    const outline = [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 4000 }, { x: 0, y: 4000 }];
    const scene = runCmds(m, [{
      type: "add_architecture", levelId: "L1", walls: [], openings: [], casework: [],
      rooms: [{ roomId: "rm-1", number: "101", name: "Office", outline }],
    }]);
    expect(elementsAabb(scene, ["rm-1"])).toMatchObject({ max: { x: 4000, y: 4000, z: 0 } });
    expect(sightlineVisibility(scene, { eye: eyeSouth(30), targets: ["rm-1"] })).toMatchObject({ verdict: "unmeasured", rays: 0 });
  });

  it("never claims screening with missing geometry", () => {
    for (const targets of [[], ["L1"], ["unit", "unknown"]]) {
      expect(sightlineVisibility(m, { eye: eyeSouth(30), targets }).verdict).toBe("unmeasured");
    }
  });

  it("looks at the top too when the eye is above the unit (from a taller building)", () => {
    const r = sightlineVisibility(m, { eye: { ...eyeSouth(60), z: 40 * FT }, targets: ["unit"] });
    expect(r.targets[0]!.samples).toBe(21 + 16);
    expect(r.targets[0]!.verdict).toBe("visible");
  });
});

describe("sightline drawings", () => {
  const m = roofModel();
  const report = sightlineVisibility(m, { eye: eyeSouth(30), targets: ["unit"] });
  const unit = report.targets[0]!;

  it("cuts a section along the critical sightline with the eye, both lines and the clearance dimension, in the section's frame", () => {
    const cmds = sightlineSectionCommands(report, unit, { viewId: "sec-vp1", name: "VP-1 Sightline", label: "VP-1" });
    const after = runCmds(m, cmds);
    const view = after.elements["sec-vp1"];
    expect(view).toMatchObject({ kind: "view", viewType: "section", props: { phaseId: report.phaseId, phaseFilterId: "pf-complete" } });
    const section = view!.kind === "view" ? view!.props?.section : undefined;
    // The cut starts 6 ft behind the eye and runs north toward the unit.
    expect(section!.start.x).toBeCloseTo(20 * FT, 3);
    expect(section!.start.y).toBeCloseTo(-36 * FT, 0);
    expect(section!.end.y).toBeGreaterThan(box(m).max.y);
    const dim = after.elements["sec-vp1-clearance"];
    expect(dim).toMatchObject({ kind: "drawing_item", shape: "dimension", ownerId: "sec-vp1", dim: { style: { units: "ft_in", roundTo: 1 / 16 } } });
    // u = 6 ft back + the plan distance to the unit's near edge; v = the unit's top and the grazing line there.
    const pts = dim!.kind === "drawing_item" ? dim!.points : [];
    expect(pts[0]!.x).toBeCloseTo(6 * FT + unit.critical.distanceMm, 0);
    expect(pts[0]!.y).toBeCloseTo(unit.critical.target.z, 0);
    expect(pts[1]!.y).toBeCloseTo(unit.critical.lineAtTargetMm!, 0);
    const sightline = after.elements["sec-vp1-sightline"];
    expect(sightline).toMatchObject({ shape: "line" });
    const line = sightline!.kind === "drawing_item" ? sightline!.points : [];
    expect(line[0]!.x).toBeCloseTo(6 * FT, 3);
    expect(line[0]!.y).toBeCloseTo(SIGHTLINE_EYE_HEIGHT_MM, 3);
    expect(line[1]!.x).toBeCloseTo(pts[0]!.x, 3);
    expect(line[1]!.y).toBeCloseTo(unit.critical.target.z, 3);
  });

  it("refuses a mismatched length caption and preserves a later text edit in either display system", () => {
    const commands = sightlineSectionCommands(report, unit, { viewId: "manual", name: "User caption" });
    const eye = commands.find((c) => c.type === "add_drawing_item" && c.itemId === "manual-eye-label");
    if (eye?.type !== "add_drawing_item") throw new Error("Missing eye label");
    const bare = runCmds(m, [commands[0]!]);
    expect(executeCommand(bare, { ...eye, text: "Incorrect" }).ok).toBe(false);
    const edited = runCmds(bare, [eye, { type: "update_drawing_item", itemId: eye.itemId, text: "Custom" }]);
    for (const unitSystem of ["imperial", "metric"] as const) {
      const scene = buildViewScene({ ...edited, settings: { ...edited.settings, unitSystem } }, "manual").scene;
      const block = scene.textBlocks?.find((b) => b.itemId === eye.itemId);
      expect(block?.layout.lines[0]?.pieces.map((p) => p.text).join("")).toBe("Custom");
    }
  });

  it("prints every note of the section: each fits the section's crop, near and far", () => {
    for (const [feet, scale] of [[30, 96], [300, 384]] as const) {
      const r = sightlineVisibility(m, { eye: eyeSouth(feet), targets: ["unit"] });
      const viewId = `sec-${feet}`;
      const cmds = sightlineSectionCommands(r, r.targets[0]!, { viewId, name: `From ${feet} ft`, label: "VP", targetLabel: "U-1" });
      const sec = cmds[0] as Extract<Command, { type: "create_view" }>;
      expect(sec.props?.scale).toBe(scale);
      const notes = cmds.flatMap((c) => (c.type === "add_drawing_item" && c.shape === "text" ? [c.itemId] : []));
      expect(notes.sort()).toEqual([`${viewId}-eye-label`, `${viewId}-grazing-label`, `${viewId}-verdict`]);
      const printed = (buildViewScene(runCmds(m, cmds), viewId).scene.textBlocks ?? []).map((b) => b.itemId);
      expect(printed.sort()).toEqual(notes);
    }
  });

  it("labels the screen by kind and puts its top above grade in the table", () => {
    expect(unit.critical.occluderLabel).toBe("Wall");
    expect(Math.abs(unit.critical.grazing!.z - PARAPET_TOP)).toBeLessThan(0.5);
    const table = sightlineTableCommand("tbl-g", "Line of sight", [{ viewpoint: "VP-1", target: "U-1", result: unit, groundMm: 0 }]);
    const rows = (table as { props?: { scheduleV2?: { source?: { rows?: Array<Record<string, string>> } } } }).props?.scheduleV2?.source?.rows;
    expect(rows?.[0]?.screen).toMatchObject({ kind: "length", prefix: "Wall, ", mm: PARAPET_TOP });
  });

  it("names a perspective eye-level 3D view and a verdict table that both land as commands", () => {
    const view = sightlineViewCommands(report, unit, { viewId: "v3d-vp1", name: "VP-1 Eye level" });
    const table = sightlineTableCommand("tbl-vp", "Line of sight", [{ viewpoint: "VP-1", target: "U-1", result: unit }]);
    const after = runCmds(m, [...view, table]);
    const v = after.elements["v3d-vp1"];
    expect(v).toMatchObject({ kind: "view", viewType: "three_d" });
    const props = v!.kind === "view" ? v!.props : undefined;
    expect(props?.projection).toBe("perspective");
    expect(props).toMatchObject({ phaseId: report.phaseId, phaseFilterId: "pf-complete" });
    expect(props?.camera3d?.eye).toEqual(report.eye);
    const rows = (after.elements["tbl-vp"] as { props?: { scheduleV2?: { source?: { rows?: unknown[] } } } }).props?.scheduleV2?.source?.rows;
    expect(rows).toEqual([expect.objectContaining({ viewpoint: "VP-1", target: "U-1", verdict: "HIDDEN", seen: "0/21" })]);
  });
});

function box(m: ModelState) {
  return elementsAabb(m, ["unit"])!;
}
