/**
 * @jest-environment node
 *
 * Title block values fit their slots (`drawing/title-block-fit.ts`). Found issuing a 36x24 structural set:
 * "MULTI-MODAL TRANSPORTATION FACILITY (PARKING GARAGE)" printed as one line, ran past the built-in block's
 * 100 mm strip and was clipped at the sheet edge ("…(PARKING G"), and Print Proof said nothing. A value now
 * wraps at word boundaries where its slot has room, shrinks to no less than 1.8 mm text, and is otherwise cut
 * short and reported. The same proof reports viewports that run past the drawing area or overlap.
 */
import {
  DEFAULT_SETTINGS,
  TITLE_BLOCK_MIN_CAP_MM,
  asRevision,
  buildSheetSceneFor,
  commandSchema,
  drawView,
  executeCommand,
  fitTitleBlockText,
  frameForViewport,
  sheetProof,
  sheetViewportOverlaps,
  titleBlockDefinitionSchema,
  titleBlockTextWidthMm,
  type ModelState,
  type Primitive,
  type TitleBlockRow,
  type ViewElement,
  type Viewport,
} from "../src";

type TextPrim = Extract<Primitive, { kind: "text" }>;

const PROJECT = "MULTI-MODAL TRANSPORTATION FACILITY (PARKING GARAGE)";
const TITLE = "SCHEDULES - FOUNDATIONS, COLUMNS & PRECAST PIECES";
const CLIENT = "Metropolitan Regional Transit Authority, Capital Programs and Facilities Design Division";

function run(model: ModelState, command: Record<string, unknown> & { type: string }): ModelState {
  const r = executeCommand(model, commandSchema.parse(command));
  if (!r.ok) throw new Error(r.error.message);
  return { ...r.model, revision: (model.revision + 1) as ModelState["revision"] };
}

const empty = (): ModelState => ({ modelId: "tb-fit", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS });

function sheet(name: string, fields: Record<string, string> = {}, extra: Record<string, unknown> = {}): ModelState {
  return run(empty(), { type: "create_sheet", sheetId: "s1", number: "S-601", name, ...(Object.keys(fields).length ? { fields } : {}), ...extra });
}

const texts = (m: ModelState) => buildSheetSceneFor(m, "s1", { projectName: "Test" }).primitives.filter((p): p is TextPrim => p.kind === "text");

describe("fitTitleBlockText", () => {
  it("leaves a value that fits on one line at its own size alone", () => {
    expect(fitTitleBlockText("PARKING GARAGE", { widthMm: 94, capMm: 3, bold: true, heightMm: 7.7 })).toEqual({ lines: ["PARKING GARAGE"], size: 3, pitchMm: 3 * 1.45, fits: true, wrapped: false, shrunk: false });
    expect(fitTitleBlockText("   ", { widthMm: 94, capMm: 3 }).lines).toEqual([]);
  });

  it("wraps at word boundaries at its own size when the slot has room for the line", () => {
    const fit = fitTitleBlockText(PROJECT, { widthMm: 94, capMm: 3, bold: true, heightMm: 7.7 });
    expect(fit).toMatchObject({ lines: ["MULTI-MODAL TRANSPORTATION FACILITY", "(PARKING GARAGE)"], size: 3, fits: true, wrapped: true, shrunk: false });
    for (const l of fit.lines) expect(titleBlockTextWidthMm(l, fit.size, true)).toBeLessThanOrEqual(94);
  });

  it("shrinks (one line when the slot has no room for another) and stays at or above the legible minimum", () => {
    const fit = fitTitleBlockText(PROJECT, { widthMm: 94, capMm: 3, bold: true });
    expect(fit.lines).toEqual([PROJECT]);
    expect(fit.shrunk).toBe(true);
    expect(fit.size).toBeLessThan(3);
    expect(fit.size).toBeGreaterThanOrEqual(TITLE_BLOCK_MIN_CAP_MM);
    expect(titleBlockTextWidthMm(PROJECT, fit.size, true)).toBeLessThanOrEqual(94);
    // The largest 0.05 mm step that fits: one step up does not.
    expect(titleBlockTextWidthMm(PROJECT, fit.size + 0.05, true)).toBeGreaterThan(94);
  });

  it("cuts a value short with … at the minimum when nothing fits, and says so", () => {
    const fit = fitTitleBlockText(CLIENT, { widthMm: 94, capMm: 2.5, bold: true });
    expect(fit.fits).toBe(false);
    expect(fit.size).toBe(TITLE_BLOCK_MIN_CAP_MM);
    expect(fit.lines).toHaveLength(1);
    expect(fit.lines[0]!.endsWith("…")).toBe(true);
    expect(titleBlockTextWidthMm(fit.lines[0]!, fit.size, true)).toBeLessThanOrEqual(94);
  });

  it("respects the vertical limit and never draws an ellipsis wider than its slot", () => {
    expect(fitTitleBlockText("ABC", { widthMm: 30, capMm: 4, heightMm: 2 })).toMatchObject({ size: 2, fits: true });
    for (const limits of [{ widthMm: 1 }, { widthMm: 90, heightMm: 1 }]) {
      expect(fitTitleBlockText("WIDE", { capMm: 3, ...limits })).toMatchObject({ fits: false, lines: [] });
    }
  });

  it("keeps Unicode code points whole at a truncation boundary", () => {
    const capMm = 1.8;
    const widthMm = titleBlockTextWidthMm("A…", capMm);
    const fit = fitTitleBlockText("A🏢WIDE", { capMm, widthMm });
    expect(fit).toMatchObject({ fits: false, lines: ["A…"] });
  });

  it("is deterministic", () => {
    const spec = { widthMm: 61.3, capMm: 4, heightMm: 12, maxLines: 2, pitch: 1.4 } as const;
    expect(fitTitleBlockText(`${PROJECT} ${TITLE}`, spec)).toEqual(fitTitleBlockText(`${PROJECT} ${TITLE}`, spec));
  });
});

describe("built-in ARCH D title block", () => {
  it("prints short values exactly as before: one line, own size, own place, nothing reported", () => {
    const m = sheet("FOUNDATION PLAN", { project_name: "Parking Garage" });
    const t = texts(m);
    const name = t.find((p) => p.text === "PARKING GARAGE");
    const title = t.find((p) => p.text === "FOUNDATION PLAN");
    // Strip 100 mm wide, 12.7 mm in from the right edge; PROJECT's field line at 12.7 + 32 - 6, its value 3 + 1 mm under it.
    expect(name).toMatchObject({ size: 3, at: { x: 914.4 - 12.7 - 100 + 3, y: 12.7 + 32 + 3 + 1 } });
    expect(title).toMatchObject({ size: 2.8, at: { x: 914.4 - 12.7 - 100 + 3, y: 12.7 + 62 + 2.8 + 1 } });
    expect(buildSheetSceneFor(m, "s1", { projectName: "Test" }).titleBlockFits).toBeUndefined();
  });

  it("wraps the reported project name and sheet title onto two lines inside their slots", () => {
    const m = sheet(TITLE, { project_name: PROJECT });
    const scene = buildSheetSceneFor(m, "s1", { projectName: "Test" });
    const x = 914.4 - 12.7 - 100;
    const t = texts(m);
    for (const [field, fieldY, nextRuleY] of [["project_name", 12.7 + 32, 12.7 + 47 - 6], ["sheet_title", 12.7 + 62, 12.7 + 80 - 6]] as const) {
      const fit = scene.titleBlockFits?.find((f) => f.field === field);
      expect(fit).toMatchObject({ fits: true });
      expect(fit!.lines).toHaveLength(2);
      expect(fit!.lines.join(" ")).toBe(field === "project_name" ? PROJECT : TITLE);
      for (const line of fit!.lines) {
        const p = t.find((q) => q.text === line);
        if (!p) throw new Error(`${line} not printed`);
        // Across: inside the strip, 3 mm in, never to the sheet edge. Down: under the field's line, above the next field's rule.
        expect(p.at.x + titleBlockTextWidthMm(p.text, p.size, true)).toBeLessThanOrEqual(x + 97 + 1e-6);
        expect(p.at.y - p.size).toBeGreaterThan(fieldY - 6);
        expect(p.at.y + p.size * 0.25).toBeLessThan(nextRuleY);
      }
    }
    expect(t.some((p) => p.text.startsWith("MULTI-MODAL TRANSPORTATION FACILITY (PARKING G"))).toBe(false);
    expect(sheetProof(m, "s1", { projectName: "Test" }).counts.title_block_overflow).toBe(0);
  });

  it("shrinks a name too long for two lines at its size, and keeps it whole", () => {
    const long = `${PROJECT} WITH PEDESTRIAN BRIDGE AND TRANSIT PLAZA`;
    const m = sheet("PLAN", { project_name: long });
    const fit = buildSheetSceneFor(m, "s1", { projectName: "Test" }).titleBlockFits?.find((f) => f.field === "project_name");
    expect(fit).toMatchObject({ fits: true, nominalSize: 3 });
    expect(fit!.size).toBeLessThan(3);
    expect(fit!.size).toBeGreaterThanOrEqual(TITLE_BLOCK_MIN_CAP_MM);
    expect(fit!.lines.join(" ")).toBe(long);
  });

  it("reports a value that cannot fit even at the minimum, and only that one", () => {
    const m = sheet(TITLE, { project_name: PROJECT, client: CLIENT });
    const proof = sheetProof(m, "s1", { projectName: "Test" });
    const overflow = proof.findings.filter((f) => f.kind === "title_block_overflow");
    expect(overflow).toHaveLength(1);
    expect(overflow[0]!.message).toMatch(/client .*does not fit its 3\.701" slot even at 0\.071" text/);
    const metric = run(m, { type: "set_model_unit_system", unitSystem: "metric", expected: "imperial" });
    const issue = sheetProof(metric, "s1", { projectName: "Test" }).findings.find((f) => f.kind === "title_block_overflow");
    expect(issue?.message).toMatch(/client .*does not fit its 94 mm slot even at 1\.8 mm text/);
    expect(issue?.at).toEqual(overflow[0]!.at);
    expect(proof.counts.title_block_overflow).toBe(1);
    // The printed value is cut short and stays inside the strip.
    const cut = texts(m).find((p) => p.text.endsWith("…") && p.text.startsWith(CLIENT.slice(0, 20)));
    expect(cut).toBeDefined();
    expect(cut!.at.x + titleBlockTextWidthMm(cut!.text, cut!.size, true)).toBeLessThanOrEqual(914.4 - 12.7 - 3 + 1e-6);
    // labelsOnly keeps to the label checks.
    expect(sheetProof(m, "s1", { projectName: "Test", labelsOnly: true }).counts.title_block_overflow).toBe(0);
  });
});

describe("library title block", () => {
  const font = (weight: number) => ({ family: "Liberation Sans", weight, file: `/fonts/ls-${weight}.ttf`, capHeight: 0.716 });
  const def = titleBlockDefinitionSchema.parse({
    schema: 1,
    paperName: "ARCH D",
    paperMm: { x: 36 * 25.4, y: 24 * 25.4 },
    marginsMm: { top: 12.7, right: 12.7, bottom: 12.7, left: 38.1 },
    stripWidthMm: 3.5 * 25.4,
    colors: { ink: "#111111", label: "#444444", accent: "#0055AA" },
    fonts: { display: font(700), displayBold: font(700), body: font(400) },
    lines: { borderMm: 0.7, dividerMm: 0.35, ruleMm: 0.18 },
    slots: [
      { kind: "project", heightMm: 38 },
      { kind: "revisions" },
      { kind: "sheet_id", heightMm: 44, titleCapMm: 4, numberCapMm: 11 },
      { kind: "graphic", heightMm: 20, texts: [{ field: "contract_number", x: 4, y: 10, capMm: 3, maxWidthMm: 30 }] },
    ],
  });
  const row: TitleBlockRow = { id: "test:title_block:d", revision: 1, name: "Test 24x36", definition: def };
  const room = 3.5 * 25.4 - 8;

  it("flags the printed lines of a sheet note crossing the ARCH D binding margin once", () => {
    const base = sheet("PLAN", {}, { titleBlockRow: row });
    const note = (x: number, align = "left", rotation = 0) => run(base, {
      type: "create_text_note", itemId: "note", ownerId: "s1", at: { x, y: 90 }, width: 165, rotation,
      paragraphs: ["GENERAL NOTES", "Verify clearances before installation."].map(text => ({ align, runs: [{ text }] })),
    });
    const bad = note(28);
    const proof = sheetProof(bad, "s1");
    expect(proof.findings).toEqual([expect.objectContaining({
      kind: "note_overhang", ids: ["note"], at: expect.objectContaining({ x: 28 }), message: expect.stringContaining("S-601"),
    })]);
    expect(proof.counts.note_overhang).toBe(1);
    expect(sheetProof(bad, "s1", { labelsOnly: true }).findings).toEqual([]);
    // A blank part of the box may cross the line. A note within the 0.5 mm tolerance is clear.
    expect(sheetProof(note(28, "right"), "s1").findings).toEqual([]);
    expect(sheetProof(note(37.6), "s1").findings).toEqual([]);
    expect(sheetProof(note(40), "s1").findings).toEqual([]);
    expect(sheetProof(note(40, "left", 90), "s1").counts.note_overhang).toBe(1);
    const line = run(base, { type: "add_drawing_item", ownerId: "s1", itemId: "border", shape: "line", points: [{ x: 28, y: 50 }, { x: 80, y: 50 }] });
    expect(sheetProof(line, "s1").findings).toEqual([]);
  });

  it("leaves a detail note to its viewport's overhang check", () => {
    let m = sheet("PLAN", {}, { titleBlockRow: row });
    m = run(m, { type: "create_view", viewId: "detail", name: "Detail", viewType: "detail", props: { scale: 1 } });
    m = run(m, { type: "create_text_note", itemId: "label", ownerId: "detail", at: { x: 0, y: 0 }, width: 65, paragraphs: [{ runs: [{ text: "SECTION" }] }] });
    m = run(m, { type: "place_viewport", viewportId: "vp", sheetId: "s1", viewId: "detail", center: { x: 28, y: 110 } });
    const block = buildSheetSceneFor(m, "s1", { projectName: "Test" }).textBlocks?.find(b => b.itemId === "label");
    expect(block?.origin.x).toBeLessThan(38.1);
    expect(sheetProof(m, "s1").counts).toMatchObject({ viewport_overhang: 1, note_overhang: 0 });
  });

  it("fits the project and sheet identifiers while keeping the sheet number right aligned", () => {
    const number = "S-PARKING-LEVEL-0102";
    const project = "TRANSIT-2026-SOUTH-PARKING-PHASE-1";
    const m = sheet("PLAN", { project_number: project }, { number, titleBlockRow: row });
    const scene = buildSheetSceneFor(m, "s1", { projectName: "Test" });
    expect(scene.titleBlockFits?.map((fit) => fit.field)).toEqual(["project_number", "sheet_number"]);
    const id = texts(m).find((p) => p.text === number);
    expect(id?.anchor).toBe("end");
    expect(titleBlockTextWidthMm(number, id!.size, true, 0.716)).toBeLessThanOrEqual(room);
    for (const fit of scene.titleBlockFits ?? []) {
      for (const line of fit.lines) expect(titleBlockTextWidthMm(line, fit.size, fit.field === "sheet_number", 0.716)).toBeLessThanOrEqual(fit.widthMm);
    }
  });

  it("fits the project name and sheet title in the slot's width and records them", () => {
    const m = sheet(TITLE, { project_name: PROJECT }, { titleBlockRow: row });
    const scene = buildSheetSceneFor(m, "s1", { projectName: "Test" });
    const fits = scene.titleBlockFits ?? [];
    for (const field of ["project_name", "sheet_title"]) {
      const fit = fits.find((f) => f.field === field);
      expect(fit).toMatchObject({ fits: true });
      expect(fit!.lines.join(" ")).toBe(field === "project_name" ? PROJECT : TITLE);
      for (const line of fit!.lines) expect(titleBlockTextWidthMm(line, fit!.size, true, 0.716)).toBeLessThanOrEqual(room + 1e-6);
    }
    expect(sheetProof(m, "s1", { projectName: "Test" }).counts.title_block_overflow).toBe(0);
  });

  it("a short value prints as before; a graphic text too long for its width is cut short and reported", () => {
    const ok = sheet("PLAN", { project_name: "Garage", contract_number: "C-1" }, { titleBlockRow: row });
    expect(buildSheetSceneFor(ok, "s1", { projectName: "Test" }).titleBlockFits).toBeUndefined();
    const name = texts(ok).find((p) => p.text === "GARAGE");
    expect(name).toMatchObject({ size: 5 });
    const bad = sheet("PLAN", { contract_number: "CONTRACT 2026-TRANSIT-PROGRAM-000123-PHASE-2" }, { titleBlockRow: row });
    const proof = sheetProof(bad, "s1", { projectName: "Test" });
    expect(proof.findings.filter((f) => f.kind === "title_block_overflow").map((f) => f.message)).toEqual([expect.stringMatching(/contract number .*1\.181" slot/)]);
  });
});

describe("Print Proof: viewports against the drawing area and each other", () => {
  function withPlan(min: { x: number; y: number }, size: { x: number; y: number }): ModelState {
    // A plan at 1/4" = 1'-0" whose frame is `size` on paper, placed with its top-left at `min`.
    let m = sheet("PLAN");
    m = run(m, { type: "create_view", viewId: "v1", name: "Level 1 Plan", viewType: "floor_plan", crop: { min: { x: 0, y: 0 }, max: { x: size.x * 48, y: size.y * 48 } }, props: { level: "L1" } });
    return run(m, { type: "place_viewport", viewportId: "vp1", sheetId: "s1", viewId: "v1", center: { x: min.x + size.x / 2, y: min.y + size.y / 2 }, scale: 48 });
  }

  it("reports the layout an edit warned about (top edge 14.39 mm, inside the 18.7 mm drawing area line) and not one inside", () => {
    const bad = withPlan({ x: 218.97, y: 14.39 }, { x: 162.06, y: 161.23 });
    const found = sheetProof(bad, "s1", { projectName: "Test" }).findings.filter((f) => f.kind === "viewport_overhang");
    expect(found).toHaveLength(1);
    expect(found[0]!.ids).toEqual(["vp1", "v1"]);
    expect(found[0]!.message).toMatch(/runs past the sheet's drawing area \(inside the border, left of the title block: 30 9\/16" x 22 1\/2"/);
    const ok = withPlan({ x: 218.97, y: 30 }, { x: 162.06, y: 161.23 });
    expect(sheetProof(ok, "s1", { projectName: "Test" }).counts.viewport_overhang).toBe(0);
  });

  const STATIC = (name: string, notes = true) => ({
    name,
    source: { kind: "static", columns: [{ key: "mark", label: "MARK" }, { key: "qty", label: "QTY" }], rows: [{ mark: "P1", qty: 4 }, { mark: "P2", qty: 6 }] },
    columns: [{ id: "mark", kind: "field", path: "mark", heading: "MARK" }, { id: "qty", kind: "field", path: "qty", heading: "QTY", total: true }],
    filters: [], sort: [], groups: [], grandTotals: true, itemize: true, presentation: { kind: "list" },
    display: { textSizeMm: 2.5, emptyText: "-" },
    ...(notes ? { footerNotes: ["1. ALL PILES TO BE TESTED PER THE SPECIFICATION AND THE GEOTECHNICAL REPORT.", "2. QUANTITIES ARE FOR BIDDING ONLY."] } : {}),
  });

  function schedules(lowerTopY: (upperBottom: number) => number): { m: ModelState; upperBottom: number } {
    let m = sheet("SCHEDULES");
    m = run(m, { type: "create_view", viewId: "va", name: "Pile Schedule", viewType: "schedule", props: { scheduleV2: STATIC("Pile Schedule") } });
    m = run(m, { type: "create_view", viewId: "vb", name: "Pile Cap Schedule", viewType: "schedule", props: { scheduleV2: STATIC("Pile Cap Schedule") } });
    m = run(m, { type: "place_viewport", viewportId: "vpa", sheetId: "s1", viewId: "va", center: { x: 200, y: 150 } });
    const a = frameForViewport(m, m.elements["vpa"] as Viewport, m.elements["va"] as ViewElement);
    const upperBottom = a.center.y + a.size.y / 2;
    const top = lowerTopY(upperBottom);
    m = run(m, { type: "place_viewport", viewportId: "vpb", sheetId: "s1", viewId: "vb", center: { x: 200, y: top + a.size.y / 2 } });
    return { m, upperBottom };
  }

  it("a schedule's frame takes in its grand total and footer notes, as printed", () => {
    const { m, upperBottom } = schedules((b) => b + 20);
    const prims: Primitive[] = [];
    const vp = m.elements["vpa"] as Viewport;
    const view = m.elements["va"] as ViewElement;
    drawView(prims, [], m, view, frameForViewport(m, vp, view), []);
    const t = prims.filter((p): p is TextPrim => p.kind === "text");
    const total = t.find((p) => p.text === "GRAND TOTAL");
    const lastNote = t.filter((p) => p.text.includes("BIDDING")).at(-1);
    expect(total).toBeDefined();
    expect(lastNote).toBeDefined();
    // Baseline plus descender of the last footer note sits inside the frame.
    expect(lastNote!.at.y + lastNote!.size * 0.25).toBeLessThanOrEqual(upperBottom);
    // Without its notes the frame is shorter: the notes are part of it.
    const bare = run(m, { type: "set_view_properties", viewId: "va", props: { scheduleV2: STATIC("Pile Schedule", false) } });
    const bareFrame = frameForViewport(bare, bare.elements["vpa"] as Viewport, bare.elements["va"] as ViewElement);
    expect(bareFrame.center.y + bareFrame.size.y / 2).toBeLessThan(upperBottom - 5);
  });

  it("reports a schedule whose footer notes run onto the schedule under it, and not one placed clear", () => {
    const { m } = schedules((b) => b - 4);
    const overlaps = sheetViewportOverlaps(m, "s1");
    expect(overlaps.map((o) => o.viewportIds)).toEqual([["vpa", "vpb"]]);
    const proof = sheetProof(m, "s1", { projectName: "Test" });
    expect(proof.counts.viewport_overlap).toBe(1);
    expect(proof.findings.find((f) => f.kind === "viewport_overlap")?.message).toMatch(/"Pile Schedule" and "Pile Cap Schedule" on sheet S-601 overlap by/);
    const clear = schedules((b) => b + 6).m;
    expect(sheetViewportOverlaps(clear, "s1")).toEqual([]);
    expect(sheetProof(clear, "s1", { projectName: "Test" }).counts.viewport_overlap).toBe(0);
  });
});
