/**
 * @jest-environment node
 *
 * Print Proof: a printed sheet checked against the model that printed it.
 * Tiny models, one lie each: two tags printed on top of each other (#718),
 * an explicit tag placed outside its L-shaped space, a tag that agrees with
 * its host, a metric model whose dimension still prints feet and inches
 * (#659), notes on
 * top of each other on the sheet, feet typed into a note or printed by a live
 * diagram, and a schedule cell that prints a link's label.
 */
import { DEFAULT_SETTINGS, asElementId, buildSheetSceneFor, buildViewScene, commandSchema, dimensionLabels, estimatedTextBox, evaluateSchedule, executeCommand, exampleFloorDrain, frameForViewport, imperialUnitIn, isNominalSize, modelToPaper, paperToModel, sheetProof, withUpgradePolicy, type DrawingItem, type ModelState, type ScheduleDefinition, type Tag, type ViewElement } from "../src";

import { referenceBuilding } from "./fixtures/electrical-building";

const FT = 304.8;

function run(model: ModelState, command: Record<string, unknown> & { type: string }): ModelState {
  const r = executeCommand(model, commandSchema.parse(command));
  if (!r.ok) throw new Error(`${command.type} refused: ${r.error.message}`);
  return { ...r.model, revision: (model.revision + 1) as ModelState["revision"] };
}

/** A level, a 1/4" plan of a 40 x 30 ft crop, placed on sheet A-101. */
function sheetWithPlan(): ModelState {
  let m: ModelState = { modelId: "proof", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  m = run(m, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
  m = run(m, { type: "create_view", viewId: "v-plan", name: "Level 1", viewType: "floor_plan", props: { level: "Level 1", scale: 48 }, crop: { min: { x: -5 * FT, y: -5 * FT }, max: { x: 35 * FT, y: 25 * FT } } });
  m = run(m, { type: "create_sheet", sheetId: "s-1", number: "A-101", name: "Plan" });
  m = run(m, { type: "place_viewport", viewportId: "vp-1", sheetId: "s-1", viewId: "v-plan", center: { x: 300, y: 250 } });
  return m;
}

function withDrains(m: ModelState): ModelState {
  m = run(m, { type: "place_part", partId: "fd-1", typeId: "test.drain", partType: exampleFloorDrain(), levelId: "L1", discipline: "plumbing", position: { x: 10 * FT, y: 10 * FT }, mark: "FD-1" });
  m = run(m, { type: "place_part", partId: "fd-2", typeId: "test.drain", levelId: "L1", discipline: "plumbing", position: { x: 11 * FT, y: 10 * FT }, mark: "FD-2" });
  return m;
}

const kinds = (m: ModelState, kind: string) => sheetProof(m, "s-1").findings.filter((f) => f.kind === kind);

describe("sheetProof", () => {
  it("attributes coincident space labels only to the visible space in that view", () => {
    const outline = [{ x: 0, y: 0 }, { x: 2400, y: 0 }, { x: 2400, y: 2400 }, { x: 0, y: 2400 }];
    // The two alternatives have the same printed name and anchor. A third label forces a collision.
    const base = run(sheetWithPlan(), { type: "create_space", spaces: [
      { spaceId: "office-a", levelId: "L1", number: "", name: "Office", outline },
      { spaceId: "office-b", levelId: "L1", number: "", name: "Office", outline },
      { spaceId: "store", levelId: "L1", number: "", name: "Storage", outline },
    ] });
    const collisions = (hiddenElementIds: string[]) => kinds(withUpgradePolicy(() => true, () => run(base, {
      type: "set_view_properties", viewId: "v-plan", props: { hiddenElementIds },
    })), "collision").map((finding) => [...finding.ids].sort());

    expect(collisions(["office-a"])).toEqual([["office-b", "store"]]);
    expect(collisions(["office-b"])).toEqual([["office-a", "store"]]);
    expect(collisions(["office-a", "office-b"])).toEqual([]);
  });

  it("distinguishes bearing marks from lengths after a turn", () => {
    expect(imperialUnitIn("S 12° 04′ 09.5″ W")).toBeNull();
    expect(imperialUnitIn("45°20′30″")).toBeNull();
    expect(imperialUnitIn("ELBOW 90° 6' TO WALL")).toBe("feet");
    expect(imperialUnitIn("N 45°30′ E  6′-4″")).toBe("ft-in");
  });

  it("estimates a text box from its anchor and cap height", () => {
    const box = estimatedTextBox({ text: "WC-1", at: { x: 100, y: 50 }, size: 2.5, anchor: "middle" });
    expect(box[0]!.y).toBeCloseTo(47.5);
    expect(box[2]!.y).toBeCloseTo(50);
    expect(box[0]!.x + box[1]!.x).toBeCloseTo(200);
    expect(imperialUnitIn(`10'-6"`)).toBe("ft-in");
    expect(imperialUnitIn("126 ft²")).toBe("sq ft");
    expect(imperialUnitIn("3200 mm")).toBeNull();
    expect(imperialUnitIn("REQ ESP 0.26 in. w.g.")).toBeNull();
    expect(isNominalSize(`4" PVC`)).toBe(true);
    expect(isNominalSize(`3/4" EMT`)).toBe(true);
    expect(isNominalSize(`16"x12"`)).toBe(false);
  });

  it("flags two tags printed on top of each other as a collision, naming both tags and the paper spot", () => {
    let m = withDrains(sheetWithPlan());
    // Both heads 100 mm apart in the model: 2 mm on paper at 1:48, so the estimated boxes cross.
    m = run(m, { type: "add_drawing_item", itemId: "tag-1", ownerId: "v-plan", shape: "tag", points: [{ x: 10 * FT, y: 14 * FT }], tag: { elementId: "fd-1", template: "mark", leader: false } });
    m = run(m, { type: "add_drawing_item", itemId: "tag-2", ownerId: "v-plan", shape: "tag", points: [{ x: 10 * FT + 100, y: 14 * FT }], tag: { elementId: "fd-2", template: "mark", leader: false } });
    const hits = kinds(m, "collision").filter((f) => f.ids.includes("tag-1") && f.ids.includes("tag-2"));
    expect(hits).toHaveLength(1);
    expect(hits[0]!.viewId).toBe("v-plan");
    expect(sheetProof(m, "s-1").crowdedLabels).toBe(2);
    expect(hits[0]!.message).toMatch(/estimated boxes of "FD-1" \(tag tag-1\) and "FD-2" \(tag tag-2\)|estimated boxes of "FD-2" \(tag tag-2\) and "FD-1" \(tag tag-1\)/);
    expect(hits[0]!.at.x).toBeGreaterThan(0);
    expect(hits[0]!.at.y).toBeGreaterThan(0);
    // 7.25 mm apart on paper the boxes only touch (0.5 mm): tight, not a collision.
    m = run(m, { type: "update_drawing_item", itemId: "tag-2", points: [{ x: 10 * FT + 7.25 * 48, y: 14 * FT }] });
    expect(kinds(m, "collision").filter((f) => f.ids.includes("tag-2"))).toEqual([]);
    expect(kinds(m, "tight").filter((f) => f.ids.includes("tag-1") && f.ids.includes("tag-2"))).toHaveLength(1);
    // Pulled 3 ft apart (18 mm on paper) they print clear.
    m = run(m, { type: "update_drawing_item", itemId: "tag-2", points: [{ x: 13 * FT + 100, y: 14 * FT }] });
    expect(sheetProof(m, "s-1").findings.filter((f) => f.ids.includes("tag-2"))).toEqual([]);
  });

  it("passes the default L-shaped space label (#746), but flags an explicit tag outside it", () => {
    let m = sheetWithPlan();
    // Vertex average (8 ft, 8 ft) sits in the cutout, where the closet is.
    const hall = [{ x: 0, y: 0 }, { x: 20 * FT, y: 0 }, { x: 20 * FT, y: 4 * FT }, { x: 4 * FT, y: 4 * FT }, { x: 4 * FT, y: 20 * FT }, { x: 0, y: 20 * FT }];
    const closet = [{ x: 5 * FT, y: 5 * FT }, { x: 11 * FT, y: 5 * FT }, { x: 11 * FT, y: 11 * FT }, { x: 5 * FT, y: 11 * FT }];
    m = run(m, { type: "create_space", spaces: [{ spaceId: "sp-hall", levelId: "L1", number: "100", name: "Hall", outline: hall }, { spaceId: "sp-closet", levelId: "L1", number: "101", name: "Closet", outline: closet }] });
    expect(kinds(m, "label_off_host")).toEqual([]);
    expect(kinds(m, "collision")).toEqual([]);
    // Only automatic placement changes: deliberately reproduce the old position with a placed tag.
    m = run(m, { type: "add_drawing_item", itemId: "tag-hall", ownerId: "v-plan", shape: "tag",
      points: [{ x: 8 * FT, y: 8 * FT }], tag: { elementId: "sp-hall", template: "auto", leader: false } });
    const off = kinds(m, "label_off_host");
    expect(off.map((f) => f.ids)).toEqual([["tag-hall", "sp-hall"]]);
    expect(off[0]!.message).toMatch(/space Hall \("HALL", "100"\) prints outside its outline/);
    expect(kinds(m, "collision").some((f) => f.ids.includes("tag-hall") && f.ids.includes("sp-closet"))).toBe(true);
  });

  it("passes a tag whose text is its host's mark, and flags one that prints '?' for a host with no mark", () => {
    let m = withDrains(sheetWithPlan());
    m = run(m, { type: "add_drawing_item", itemId: "tag-1", ownerId: "v-plan", shape: "tag", points: [{ x: 10 * FT, y: 14 * FT }], tag: { elementId: "fd-1", template: "mark", leader: false } });
    expect(sheetProof(m, "s-1").findings).toEqual([]);
    m = run(m, { type: "place_part", partId: "fd-3", typeId: "test.drain", levelId: "L1", discipline: "plumbing", position: { x: 25 * FT, y: 10 * FT } });
    m = run(m, { type: "add_drawing_item", itemId: "tag-3", ownerId: "v-plan", shape: "tag", points: [{ x: 25 * FT, y: 14 * FT }], tag: { elementId: "fd-3", template: "mark", leader: false } });
    const bad = kinds(m, "value_mismatch");
    expect(bad.map((f) => f.ids)).toEqual([["tag-3", "fd-3"]]);
    expect(bad[0]!.message).toMatch(/tag prints "\?"/);
  });

  it("on a metric model, a dimension prints millimetres whether its style names no units or feet and inches; the imperial model is clean", () => {
    let m = withDrains(sheetWithPlan());
    // dim-0 names no units; dim-1's style names feet and inches, which a metric model reads as its pair, millimetres.
    m = run(m, { type: "add_drawing_item", itemId: "dim-0", ownerId: "v-plan", shape: "dimension", points: [{ x: 0, y: 8 * FT }, { x: 20 * FT, y: 8 * FT }], dim: { kind: "linear", direction: "horizontal", offsetMm: 6 } });
    m = run(m, { type: "add_drawing_item", itemId: "dim-1", ownerId: "v-plan", shape: "dimension", points: [{ x: 0, y: 2 * FT }, { x: 20 * FT, y: 2 * FT }], dim: { kind: "linear", direction: "horizontal", offsetMm: 6, style: { units: "ft_in" } } });
    expect(kinds(m, "unit_leak")).toEqual([]);
    expect(dimensionLabels(m, m.elements["v-plan"] as ViewElement, m.elements["dim-1"] as DrawingItem)).toEqual([`20'-0"`]);
    const metric = run(m, { type: "set_model_unit_system", unitSystem: "metric", expected: "imperial" });
    expect(kinds(metric, "unit_leak").filter((f) => f.ids.includes("dim-0") || f.ids.includes("dim-1"))).toEqual([]);
    expect(dimensionLabels(metric, metric.elements["v-plan"] as ViewElement, metric.elements["dim-1"] as DrawingItem)).toEqual(["6096"]);
  });

  it("flags two different notes placed on top of each other on the sheet itself; one note alone, or the two apart, print clear", () => {
    let m = sheetWithPlan();
    m = run(m, { type: "add_drawing_item", itemId: "note-a", ownerId: "s-1", shape: "text", points: [{ x: 60, y: 60 }], text: "VERIFY IN FIELD", textSize: 2.5 });
    // A note is never in collision with the words it holds itself.
    expect(sheetProof(m, "s-1").findings).toEqual([]);
    m = run(m, { type: "add_drawing_item", itemId: "note-b", ownerId: "s-1", shape: "text", points: [{ x: 64, y: 61 }], text: "SEE STRUCTURAL", textSize: 2.5 });
    const hits = kinds(m, "collision");
    expect(hits.map((f) => [...f.ids].sort())).toEqual([["note-a", "note-b"]]);
    expect(hits[0]!.viewId).toBeUndefined();
    // The lint rule's pass (labels only) sees the same pair.
    expect(sheetProof(m, "s-1", { labelsOnly: true }).counts.collision).toBe(1);
    m = run(m, { type: "update_drawing_item", itemId: "note-b", points: [{ x: 64, y: 80 }] });
    expect(sheetProof(m, "s-1").findings).toEqual([]);
  });

  it("flags two different notes with the same words at the exact same spot; one such note alone prints clear", () => {
    let m = sheetWithPlan();
    m = run(m, { type: "add_drawing_item", itemId: "note-a", ownerId: "s-1", shape: "text", points: [{ x: 60, y: 60 }], text: "VERIFY IN FIELD", textSize: 2.5 });
    expect(sheetProof(m, "s-1").findings).toEqual([]);
    m = run(m, { type: "add_drawing_item", itemId: "note-b", ownerId: "s-1", shape: "text", points: [{ x: 60, y: 60 }], text: "VERIFY IN FIELD", textSize: 2.5 });
    const hits = kinds(m, "collision");
    expect(hits.map((f) => [...f.ids].sort())).toEqual([["note-a", "note-b"]]);
    expect(sheetProof(m, "s-1", { labelsOnly: true }).counts.collision).toBe(1);
  });

  it("on a metric model, reads the words inside notes: feet and inches a person typed into a sheet note or a view note are typed leaks, never generated ones", () => {
    let m = sheetWithPlan();
    m = run(m, { type: "add_drawing_item", itemId: "note-sheet", ownerId: "s-1", shape: "text", points: [{ x: 60, y: 60 }], text: "Length 10 ft", textSize: 2.5 });
    m = run(m, { type: "add_drawing_item", itemId: "note-view", ownerId: "v-plan", shape: "text", points: [{ x: 5 * FT, y: 20 * FT }], text: "MOUNT AT 48 in. AFF", textSize: 2.5 });
    m = run(m, { type: "add_drawing_item", itemId: "note-size", ownerId: "s-1", shape: "text", points: [{ x: 60, y: 80 }], text: `ROUTE IN 4" PVC`, textSize: 2.5 });
    m = run(m, { type: "add_drawing_item", itemId: "note-metric", ownerId: "s-1", shape: "text", points: [{ x: 60, y: 100 }], text: "Length 3000 mm", textSize: 2.5 });
    expect(kinds(m, "unit_leak")).toEqual([]);
    const metric = run(m, { type: "set_model_unit_system", unitSystem: "metric", expected: "imperial" });
    const scene = buildSheetSceneFor(metric, "s-1", { projectName: "Proof" });
    expect(scene.primitives).toContainEqual(expect.objectContaining({ kind: "text", text: "SCALE: 1:48" }));
    const leaks = kinds(metric, "unit_leak").filter((f) => f.ids.some((id) => id.startsWith("note-")));
    expect(leaks.map((f) => `${f.ids.join(",")} ${f.source}`).sort()).toEqual(["note-sheet typed", "note-size nominal", "note-view typed"]);
    expect(kinds(metric, "unit_leak").filter((f) => f.source === "generated")).toEqual([]);
    expect(leaks.find((f) => f.ids.includes("note-sheet"))!.message).toBe(`metric model prints feet (typed): "Length 10 ft" (note note-sheet)`);
    expect(leaks.find((f) => f.ids.includes("note-view"))!.message).toBe(`metric model prints inches (typed): "MOUNT AT 48 in. AFF" (note note-view)`);
    // Where on the paper: inside the note, not the sheet's corner.
    expect(leaks.find((f) => f.ids.includes("note-sheet"))!.at.x).toBeGreaterThan(60);
    // The label pass skips units altogether.
    expect(sheetProof(metric, "s-1", { labelsOnly: true }).counts.unit_leak).toBe(0);
  });

  it("on a metric model, reads each printed line of a wrapped rich note once, without its list number", () => {
    let m = sheetWithPlan();
    m = run(m, { type: "create_text_note", itemId: "note-rich", ownerId: "s-1", at: { x: 60, y: 60 }, width: 60, paragraphs: [{ runs: [{ text: "KEEP " }, { text: "3 ft", bold: true }, { text: " CLEAR IN FRONT OF THE PANEL AT ALL TIMES" }], list: { kind: "numbered", level: 0 } }, { runs: [{ text: "SEAL ALL JOINTS" }], list: { kind: "numbered", level: 0 } }] });
    const metric = run(m, { type: "set_model_unit_system", unitSystem: "metric", expected: "imperial" });
    const leaks = kinds(metric, "unit_leak").filter((f) => f.ids.includes("note-rich"));
    expect(leaks.map((f) => [f.ids, f.source])).toEqual([[["note-rich"], "typed"]]);
    expect(leaks[0]!.message).toMatch(/^metric model prints feet \(typed\): "KEEP 3 ft CLEAR/);
  });

  it("on a metric model, reads a note the sheet prints as a table once, as the table's cells, not also as the words it was typed in", () => {
    let m = sheetWithPlan();
    m = run(m, { type: "create_view", viewId: "v-detail", name: "Hose detail", viewType: "detail", props: { scale: 1 } });
    m = run(m, { type: "place_viewport", viewportId: "vp-detail", sheetId: "s-1", viewId: "v-detail", center: { x: 650, y: 400 } });
    m = run(m, { type: "create_text_note", itemId: "note-table", ownerId: "v-detail", at: { x: 10, y: 60 }, width: 80, paragraphs: [{ runs: [{ text: "ITEM | LENGTH" }] }, { runs: [{ text: "HOSE | 10 ft" }] }] });
    const metric = run(m, { type: "set_model_unit_system", unitSystem: "metric", expected: "imperial" });
    // The paper prints the cell "10 ft"; the line "HOSE | 10 ft" it was typed as prints nowhere.
    const hits = kinds(metric, "unit_leak").filter((f) => f.message.includes("10 ft"));
    expect(hits).toHaveLength(1);
    expect(hits[0]!.message).toContain(`: "10 ft" (`);
  });

  it("on a metric model, counts a live diagram's labels as generated: the kernel writes them from the model, no person typed them", () => {
    const b = referenceBuilding();
    b.ok({ type: "create_view", viewId: "v-one-line", name: "One-line diagram", viewType: "detail", props: { diagram: { kind: "one_line", hints: { lengthMode: "shortest" } } } });
    b.ok({ type: "create_sheet", sheetId: "s-e601", number: "E-601", name: "Electrical one-line diagram" });
    b.ok({ type: "place_viewport", viewportId: "vp-one-line", sheetId: "s-e601", viewId: "v-one-line", center: { x: 300, y: 250 } });
    expect(sheetProof(b.head, "s-e601").counts.unit_leak).toBe(0);
    b.ok({ type: "set_model_unit_system", unitSystem: "metric", expected: "imperial" });
    // The feeder lengths are laid out in text boxes like notes, but they are not stored notes: they belong to the view.
    const leaks = sheetProof(b.head, "s-e601").findings.filter((f) => f.kind === "unit_leak");
    expect(leaks.map((f) => [f.ids, f.source, f.message])).toEqual(
      ["L = 2'", "L = 4'", "L = 2'"].map((text) => [["v-one-line"], "generated", `metric model prints feet (generated): "${text}" (view v-one-line)`]),
    );
  });

  it("checks a sheet note against printed schedule text in full proof and lint", () => {
    let m = withDrains(sheetWithPlan());
    const schedule: ScheduleDefinition = { category: "plumbing_fixture", columns: [{ field: "mark" }] };
    m = run(m, { type: "create_view", viewId: "v-sched", name: "Fixtures", viewType: "schedule", props: { schedule } });
    m = run(m, { type: "place_viewport", viewportId: "vp-2", sheetId: "s-1", viewId: "v-sched", center: { x: 650, y: 200 } });
    const cell = buildSheetSceneFor(m, "s-1", { projectName: "Test" }).primitives.find((p) => p.kind === "text" && p.text === "FD-1" && p.at.x > 500);
    if (cell?.kind !== "text") throw new Error("Missing fixture mark in schedule");
    const box = estimatedTextBox(cell);
    const x = Math.min(...box.map((p) => p.x));
    const baseline = Math.max(...box.map((p) => p.y));
    const top = Math.min(...box.map((p) => p.y));
    const note = (left: number) => run(m, { type: "add_drawing_item", itemId: "check", ownerId: "s-1", shape: "text", points: [{ x: left, y: baseline }], text: "VERIFY", textSize: 2.5 });
    const rich = run(m, {
      type: "create_text_note", itemId: "rich", ownerId: "s-1", at: { x, y: top }, width: 25,
      paragraphs: [{ runs: [{ text: "Check this" }] }], textSize: 2.5,
    });
    for (const labelsOnly of [true, false]) {
      const hits = (model: ModelState) => sheetProof(model, "s-1", { labelsOnly }).findings.filter((f) => f.kind === "collision" && f.ids.includes("v-sched"));
      expect(hits(m)).toEqual([]);
      expect(hits(note(x))).toEqual([expect.objectContaining({ ids: expect.arrayContaining(["check", "v-sched"]), message: expect.stringContaining("FD-1") })]);
      expect(hits(rich)).toEqual([expect.objectContaining({ ids: expect.arrayContaining(["rich", "v-sched"]), message: expect.stringContaining("FD-1") })]);
      expect(hits(note(x + 70))).toEqual([]);
    }
  });

  it("expects a schedule's link cell the way the paper prints it: a document reference prints its label, which is no mismatch", () => {
    let m = sheetWithPlan();
    const drain = exampleFloorDrain();
    const withCutSheet = { ...drain, instanceParams: [...drain.instanceParams, { name: "cut_sheet", label: "Cut sheet", kind: "text" }] };
    m = run(m, { type: "place_part", partId: "fd-1", typeId: "test.drain", partType: withCutSheet, levelId: "L1", discipline: "plumbing", position: { x: 10 * FT, y: 10 * FT }, mark: "FD-1", values: { cut_sheet: "doc:part-1" } });
    m = run(m, { type: "place_part", partId: "fd-2", typeId: "test.drain", levelId: "L1", discipline: "plumbing", position: { x: 20 * FT, y: 10 * FT }, mark: "FD-2", values: { cut_sheet: "[3 ft lead](doc:part-2)" } });
    const def: ScheduleDefinition = { category: "plumbing_fixture", columns: [{ field: "mark" }, { field: "cut_sheet", heading: "CUT SHEET" }] };
    m = run(m, { type: "create_view", viewId: "v-sched", name: "Fixtures", viewType: "schedule", props: { schedule: def } });
    m = run(m, { type: "place_viewport", viewportId: "vp-2", sheetId: "s-1", viewId: "v-sched", center: { x: 650, y: 200 } });
    // The schedule holds the references; the paper prints "Cut Sheet" and "3 ft lead".
    expect(evaluateSchedule(m, def).rows).toEqual([["FD-1", "doc:part-1"], ["FD-2", "[3 ft lead](doc:part-2)"]]);
    expect(kinds(m, "value_mismatch")).toEqual([]);
    // Each printed cell is traced to its row: the label's feet are reported on the part that carries them.
    const metric = run(m, { type: "set_model_unit_system", unitSystem: "metric", expected: "imperial" });
    expect(kinds(metric, "unit_leak").filter((f) => f.ids.includes("v-sched")).map((f) => f.ids)).toEqual([["fd-2", "v-sched"]]);
  });

  it("attributes relocated space labels in a rotated viewport to their host", () => {
    let m: ModelState = { modelId: "proof-rot", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    m = run(m, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
    m = run(m, {
      type: "create_view", viewId: "v-plan", name: "Level 1 (30 deg)", viewType: "floor_plan",
      props: { level: "Level 1", scale: 48, orientation: "working_angle", workingAngleDeg: 30 },
      crop: { min: { x: -5 * FT, y: -5 * FT }, max: { x: 35 * FT, y: 25 * FT } },
    });
    m = run(m, { type: "create_sheet", sheetId: "s-1", number: "A-101", name: "Plan" });
    m = run(m, { type: "place_viewport", viewportId: "vp-1", sheetId: "s-1", viewId: "v-plan", center: { x: 300, y: 250 } });
    const hall = [{ x: 0, y: 0 }, { x: 20 * FT, y: 0 }, { x: 20 * FT, y: 4 * FT }, { x: 4 * FT, y: 4 * FT }, { x: 4 * FT, y: 20 * FT }, { x: 0, y: 20 * FT }];
    m = run(m, { type: "create_space", spaces: [{ spaceId: "sp-hall", levelId: "L1", number: "100", name: "Hall", outline: hall }] });
    expect(kinds(m, "label_off_host")).toEqual([]);
    const { scene, frame } = buildViewScene(m, "v-plan");
    const hallName = scene.primitives.find((p) => p.kind === "text" && p.text === "HALL");
    const viewport = m.elements["vp-1"];
    const view = m.elements["v-plan"];
    if (hallName?.kind !== "text" || viewport?.kind !== "viewport" || view?.kind !== "view") throw new Error("missing hall label or viewport");
    const at = modelToPaper(frameForViewport(m, viewport, view), paperToModel(frame, hallName.at));
    m = run(m, { type: "add_drawing_item", itemId: "note-hall", ownerId: "s-1", shape: "text",
      points: [{ x: at.x - 3, y: at.y }], text: "VERIFY IN FIELD", textSize: 2.5 });
    expect(kinds(m, "collision").some((f) => f.ids.includes("sp-hall") && f.ids.includes("note-hall"))).toBe(true);
  });

  it("flags two distinct tags printing identical text at the exact same position as a collision", () => {
    let m = withDrains(sheetWithPlan());
    m = run(m, { type: "add_drawing_item", itemId: "tag-a", ownerId: "v-plan", shape: "tag", points: [{ x: 10 * FT, y: 14 * FT }], tag: { elementId: "fd-1", template: "mark", leader: false } });
    m = run(m, { type: "add_drawing_item", itemId: "tag-b", ownerId: "v-plan", shape: "tag", points: [{ x: 10 * FT, y: 14 * FT }], tag: { elementId: "fd-1", template: "mark", leader: false } });
    const hits = kinds(m, "collision").filter((f) => f.ids.includes("tag-a") && f.ids.includes("tag-b"));
    expect(hits).toHaveLength(1);
  });

  it("catches imperial units split across a soft-wrapped paragraph in a rich note", () => {
    let m = sheetWithPlan();
    m = run(m, { type: "set_model_unit_system", unitSystem: "metric", expected: "imperial" });
    m = run(m, {
      type: "create_text_note", itemId: "note-wrap", ownerId: "s-1", at: { x: 80, y: 80 }, width: 15.5, textSize: 2.5,
      paragraphs: [{ runs: [{ text: "Length 10 ft" }] }],
    });
    const hits = kinds(m, "unit_leak").filter((f) => f.ids.includes("note-wrap"));
    expect(hits).toHaveLength(1);
    expect(hits[0]!.source).toBe("typed");
  });

  it("compares complete identifier tokens when validating authored tag text (FD-10 does not match FD-1)", () => {
    const base = withDrains(sheetWithPlan());
    const partition = base.elements["fd-1"]!.partition;
    const staleTag: Tag = {
      id: asElementId("t-stale"), kind: "tag", version: 1, authoredRev: {}, partition,
      targetId: asElementId("fd-1"), offset: { x: 0, y: 2 * FT }, text: "FD-10", position: { x: 10 * FT, y: 12 * FT },
    };
    const proseTag: Tag = {
      id: asElementId("t-prose"), kind: "tag", version: 1, authoredRev: {}, partition,
      targetId: asElementId("fd-1"), offset: { x: 0, y: 6 * FT }, text: "DRAIN FD-1 (NORTH)", position: { x: 10 * FT, y: 16 * FT },
    };
    const m: ModelState = { ...base, elements: { ...base.elements, "t-stale": staleTag, "t-prose": proseTag } };
    const mismatches = kinds(m, "value_mismatch").filter((f) => f.ids.includes("t-stale"));
    expect(mismatches).toHaveLength(1);
    expect(mismatches[0]!.message).toContain('"FD-10"');
    expect(kinds(m, "value_mismatch").filter((f) => f.ids.includes("t-prose"))).toEqual([]);
  });
});
