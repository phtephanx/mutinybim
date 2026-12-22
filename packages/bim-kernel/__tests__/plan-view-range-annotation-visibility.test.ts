/**
 * @jest-environment node
 *
 * A structural foundation plan showed roof-level bracing and many MEP and architectural tags. Three causes, told apart:
 *
 * 1. DEFECT, fixed. A plan's view range clipped only elements with a kind-row body (runs, fittings, parts,
 *    equipment). A beam, column or footing was never clipped, so a brace filed under the foundation level but
 *    raised to roof height drew on a plan whose top is at 1200 mm.
 * 2. DEFECT, fixed. A placed tag was drawn whatever became of its element in the plan. Tags on elements the plan
 *    doesn't draw (outside its range, on a level it doesn't reach, in a hidden category, another discipline's run)
 *    stayed on it.
 * 3. SETTINGS, not a defect. A plan with no view range draws everything on its level, a plan with no discipline
 *    prints every discipline in ink, and another discipline's equipment is kept as halftone reference on purpose.
 *    `explainPlanVisibility` reports which setting is the reason.
 *
 * Synthetic "Sample Warehouse"; nothing here is a real project.
 */
import { buildViewScene, commandSchema, executeCommand, explainPlanVisibility, visibleViewLevelElements, withUpgradePolicy, type ModelState, type ViewElement } from "../src";
import { createDemoModel } from "@permitzip/bim-pack-mechanical/seed";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";

const FT = 304.8;

function run(model: ModelState, command: Record<string, unknown> & { type: string }): ModelState {
  const r = withUpgradePolicy(
    () => true,
    () => executeCommand(model, commandSchema.parse(command)),
  );
  if (!r.ok) throw new Error(`${command.type}: ${r.error.message}`);
  return { ...r.model, revision: (model.revision + 1) as ModelState["revision"] };
}

/** Level 1 and a Roof datum 24 ft up. Foundation (footing, column), a wall, roof bracing two ways, and the demo's ducts and diffusers as the MEP. */
function warehouse(): ModelState {
  let m = createDemoModel();
  m = run(m, { type: "create_level", levelId: "L1", name: "L1", elevationMm: 0 });
  m = run(m, { type: "create_level", levelId: "ROOF", name: "Roof", elevationMm: 24 * FT, buildingStory: false });
  m = run(m, { type: "create_element", elementId: "ftg", levelId: "L1", kind: "component", category: "footing", classId: "struct.footing_pad", placement: { kind: "point", position: { x: 0, y: 6000 } }, baseOffsetMm: -600, size: { widthMm: 1500, depthMm: 1500 }, values: { mark: "F1", "struct.footing_thickness_mm": 450 } });
  m = run(m, { type: "create_element", elementId: "col", levelId: "L1", kind: "column", classId: "struct.column_steel", placement: { kind: "point", position: { x: 0, y: 6000 } }, size: { widthMm: 250, depthMm: 250 }, values: { mark: "C1" } });
  m = run(m, { type: "create_element", elementId: "brace-roof", levelId: "ROOF", kind: "beam", classId: "struct.beam_steel", placement: { kind: "line", start: { x: 0, y: 6000 }, end: { x: 6000, y: 9000 } }, values: { mark: "BR1" } });
  m = run(m, { type: "create_element", elementId: "brace-raised", levelId: "L1", kind: "beam", classId: "struct.beam_steel", placement: { kind: "line", start: { x: 0, y: 7000 }, end: { x: 6000, y: 10000 } }, values: { mark: "BR2" } });
  m = run(m, { type: "set_element_placement", elementId: "brace-raised", placement: { kind: "line", levelId: "L1", start: { x: 0, y: 7000 }, end: { x: 6000, y: 10000 }, startOffsetMm: 24 * FT, endOffsetMm: 24 * FT, lateral: "center", vertical: "bottom" } });
  m = run(m, { type: "create_element", elementId: "wall-a", levelId: "L1", kind: "wall", placement: { kind: "line", start: { x: -2000, y: 4000 }, end: { x: 12000, y: 4000 } }, values: { mark: "W1" } });
  return m;
}

const TAGGED = ["sd-1", "sd-2", "wall-a", "brace-roof", "brace-raised", "ftg", "col"];

function withPlan(m: ModelState, id: string, props: Record<string, unknown>): ModelState {
  m = run(m, { type: "create_view", viewId: id, name: id, viewType: "floor_plan", crop: { min: { x: -4000, y: -2000 }, max: { x: 14000, y: 12000 } }, props: { level: "L1", scale: 96, ...props } });
  for (const t of TAGGED) {
    const el = m.elements[t] as unknown as { position?: { x: number; y: number }; start?: { x: number; y: number } };
    const at = el.position ?? el.start ?? { x: 0, y: 0 };
    m = run(m, { type: "add_drawing_item", itemId: `${id}-tag-${t}`, ownerId: id, shape: "tag", points: [{ x: at.x + 700, y: at.y + 700 }], tag: { elementId: t, template: "mark", leader: false } });
  }
  return m;
}

const FOUNDATION = { discipline: "structure", cutHeightMm: 600, viewBottomMm: -1500, viewTopMm: 1200 };
const texts = (m: ModelState, id: string) => buildViewScene(m, id).scene.primitives.flatMap((p) => (p.kind === "text" ? [p.text] : []));
const drawn = (m: ModelState, id: string) => visibleViewLevelElements(m, m.elements[id] as ViewElement).map((e) => e.id).filter((x) => !x.startsWith("seg-") && !x.startsWith("tap") && !x.startsWith("elbow") && !x.includes("-tag-") && !x.startsWith("v-"));

describe("structural foundation plan: view range and placed tags", () => {
  beforeAll(() => installFirstPartyAddOns());

  it("clips a brace raised to roof height out of a foundation plan, and keeps the footing, column and wall", () => {
    const m = withPlan(warehouse(), "v-fnd", FOUNDATION);
    const ids = drawn(m, "v-fnd");
    expect(ids).not.toContain("brace-raised");
    expect(ids).toEqual(expect.arrayContaining(["ftg", "col", "wall-a"]));
  });

  it("draws no tag for an element the plan leaves out: the raised brace and the brace on the roof level", () => {
    const m = withPlan(warehouse(), "v-fnd", FOUNDATION);
    const t = texts(m, "v-fnd");
    expect(t).not.toContain("BR1");
    expect(t).not.toContain("BR2");
    expect(t).toEqual(expect.arrayContaining(["F1", "C1", "W1"]));
  });

  it("keeps the equipment the range clips (the rooftop unit) and its labels off the foundation plan", () => {
    const m = withPlan(warehouse(), "v-fnd", FOUNDATION);
    expect(drawn(m, "v-fnd")).not.toContain("ahu-1");
    expect(texts(m, "v-fnd")).not.toContain("RTU-1");
  });

  it("draws the raised brace and its tag when the view range reaches it, so the clip is the range and nothing else", () => {
    const m = withPlan(warehouse(), "v-tall", { discipline: "structure", cutHeightMm: 600, viewBottomMm: -1500, viewTopMm: 26 * FT });
    expect(drawn(m, "v-tall")).toContain("brace-raised");
    expect(texts(m, "v-tall")).toContain("BR2");
  });

  it("clips a beam wholly below the view's bottom", () => {
    let m = warehouse();
    m = run(m, { type: "create_element", elementId: "grade-beam", levelId: "L1", kind: "beam", classId: "struct.beam_steel", placement: { kind: "line", start: { x: 0, y: 1000 }, end: { x: 6000, y: 1000 } }, values: { mark: "GB1" } });
    m = run(m, { type: "set_element_placement", elementId: "grade-beam", placement: { kind: "line", levelId: "L1", start: { x: 0, y: 1000 }, end: { x: 6000, y: 1000 }, startOffsetMm: -3000, endOffsetMm: -3000, lateral: "center", vertical: "top" } });
    m = run(m, { type: "create_view", viewId: "v-shallow", name: "v-shallow", viewType: "floor_plan", crop: { min: { x: -4000, y: -2000 }, max: { x: 14000, y: 12000 } }, props: { level: "L1", scale: 96, discipline: "structure", cutHeightMm: 600, viewBottomMm: -1500, viewTopMm: 1200 } });
    expect(drawn(m, "v-shallow")).not.toContain("grade-beam");
  });

  it("does not change a plan with no view range: it still draws everything on its level and reaches no framing from other levels", () => {
    const m = withPlan(warehouse(), "v-legacy", { discipline: "structure" });
    const ids = drawn(m, "v-legacy");
    expect(ids).toEqual(expect.arrayContaining(["ftg", "col", "wall-a", "brace-raised"]));
    expect(ids).not.toContain("brace-roof");
  });

  it("keeps a tag in a plan stored with no level (an older record): every element is drawn, so every tag is", () => {
    let m = withPlan(warehouse(), "v-old", { discipline: "structure" });
    const view = m.elements["v-old"] as ViewElement;
    m = { ...m, elements: { ...m.elements, "v-old": { ...view, props: { ...view.props, level: undefined } } } };
    expect(texts(m, "v-old")).toEqual(expect.arrayContaining(["BR1", "BR2", "F1"]));
  });
});

describe("explainPlanVisibility: which setting is the reason", () => {
  beforeAll(() => installFirstPartyAddOns());

  it("distinguishes the plan crop from view range and counts intersecting bodies, not just origins", () => {
    const crop = { min: { x: 80, y: 3800 }, max: { x: 500, y: 6100 } };
    const m = run(warehouse(), { type: "create_view", viewId: "detail", name: "Detail", viewType: "floor_plan", crop, props: { level: "L1", scale: 96, ...FOUNDATION } });
    const report = explainPlanVisibility(m, "detail")!;
    const row = (id: string) => report.elements.find(e => e.id === id);
    expect(row("sd-1")).toMatchObject({ drawn: false, tone: null, reason: "outside the view crop" });
    expect(row("brace-raised")?.reason).toBe("outside the view range");
    expect(row("col")?.drawn).toBe(true);
    expect(row("wall-a")?.drawn).toBe(true);
    // The crossing wall remains as reference, but the two off-crop diffusers do not.
    expect(report.findings.find(f => f.code === "other_discipline_drawn")?.message).toMatch(/^1 element /);
    const uncropped = run(m, { type: "create_view", viewId: "all", name: "All", viewType: "floor_plan", crop, props: { level: "L1", scale: 96, ...FOUNDATION, cropView: false } });
    expect(explainPlanVisibility(uncropped, "all")!.elements.find(e => e.id === "sd-1")?.drawn).toBe(true);
  });

  it("tests the ceiling plan crop polygon inside its bounding box", () => {
    const crop = { min: { x: 0, y: 0 }, max: { x: 12000, y: 5000 } };
    const cropPolygon = [crop.min, { x: 12000, y: 0 }, { x: 0, y: 5000 }];
    const m = run(warehouse(), { type: "create_view", viewId: "rcp", name: "Ceiling", viewType: "ceiling_plan", crop, props: { level: "L1", scale: 96, cropPolygon } });
    const rows = explainPlanVisibility(m, "rcp")!.elements;
    expect(rows.find(e => e.id === "sd-2")).toMatchObject({ drawn: false, reason: "outside the view crop" });
    expect(rows.find(e => e.id === "tap-1")?.drawn).toBe(true);
  });

  it("says a plan with no range draws everything on its level, with the setting that changes it", () => {
    const m = withPlan(warehouse(), "v-legacy", { discipline: "structure" });
    const r = explainPlanVisibility(m, "v-legacy")!;
    expect(r.range.mode).toBe("unset");
    const f = r.findings.find((x) => x.code === "view_range_unset");
    expect(f?.severity).toBe("setting");
    expect(f?.fix).toMatch(/viewTopMm/);
    expect(r.elements.find((e) => e.id === "brace-raised")).toMatchObject({ drawn: true, tone: "ink", reason: "drawn" });
  });

  it("uses category overrides and the model's display units in the explanation", () => {
    const m = withPlan(warehouse(), "v-tone", { discipline: "structure", categoryOverrides: { air_terminal: { halftone: false } } });
    const read = (model: ModelState) => explainPlanVisibility(model, "v-tone")!;
    const report = read(m);
    expect(report.elements.find(e => e.id === "sd-1")?.tone).toBe("ink");
    const advice = (model: ModelState) => read(model).findings.find(f => f.code === "view_range_unset")!.fix;
    expect(advice(m)).not.toContain("600 mm");
    const metric = run(m, { type: "set_model_unit_system", expected: "imperial", unitSystem: "metric" });
    expect(advice(metric)).toContain("600 mm");
    expect(read(metric).range.auto).toContain(" mm");
  });

  it("lists what the foundation range hides, with the reason", () => {
    const m = withPlan(warehouse(), "v-fnd", FOUNDATION);
    const r = explainPlanVisibility(m, "v-fnd")!;
    expect(r.range.mode).toBe("bounded");
    expect(r.findings.map((x) => x.code)).not.toContain("view_range_unset");
    expect(r.elements.find((e) => e.id === "brace-raised")).toMatchObject({ drawn: false, reason: "outside the view range" });
    expect(r.elements.find((e) => e.id === "ahu-1")).toMatchObject({ drawn: false, reason: "outside the view range" });
    expect(r.tags.filter((t) => !t.drawn).map((t) => t.hostId).sort()).toEqual(["brace-raised", "brace-roof"]);
    expect(r.findings.find((x) => x.code === "tags_on_hidden_elements")?.severity).toBe("info");
  });

  it("names the MEP reference left in a structural plan as a setting, with the category-hiding fix", () => {
    const m = withPlan(warehouse(), "v-fnd", FOUNDATION);
    const r = explainPlanVisibility(m, "v-fnd")!;
    const other = r.findings.find((x) => x.code === "other_discipline_drawn");
    expect(other?.fix).toMatch(/hiddenCategories/);
    expect(r.elements.filter((e) => e.drawn && e.tone === "halftone").map((e) => e.id)).toEqual(expect.arrayContaining(["sd-1", "sd-2"]));
  });

  it("flags a plan with no discipline and a plan with no level; refuses a view that isn't a plan", () => {
    let m = withPlan(warehouse(), "v-nodisc", { cutHeightMm: 600, viewBottomMm: -1500, viewTopMm: 1200 });
    expect(explainPlanVisibility(m, "v-nodisc")!.findings.map((x) => x.code)).toContain("discipline_unset");
    const view = m.elements["v-nodisc"] as ViewElement;
    m = { ...m, elements: { ...m.elements, "v-nodisc": { ...view, props: { ...view.props, level: undefined } } } };
    expect(explainPlanVisibility(m, "v-nodisc")!.findings.map((x) => x.code)).toContain("view_has_no_level");
    expect(explainPlanVisibility(m, "col")).toBeNull();
    expect(explainPlanVisibility(m, "missing")).toBeNull();
  });
});
