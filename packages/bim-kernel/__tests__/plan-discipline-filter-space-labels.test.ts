/**
 * @jest-environment node
 *
 * Nov 8 showcase: a plumbing plan (P-101) printed the mechanical ductwork
 * (screened) beside the plumbing, and no plan printed its rooms' names. A
 * plan drawn for one discipline now prints its own work in ink, the building
 * and other disciplines' equipment halftone, and leaves other disciplines'
 * runs out; each space on the plan's level prints its name and number unless
 * the view tags it or hides rooms.
 */
import {
  DEFAULT_SETTINGS,
  buildViewScene,
  disciplineDef,
  exampleFloorDrain,
  exampleRooftopUnit,
  leftOutOfDisciplineView,
  listDisciplines,
  paperToModel,
  planAutoPartMarks,
  planCommit,
  withUpgradePolicy,
  type Command,
  type ModelState,
} from "../src";
import { pointInPolygon } from "../src/drawing/polygon-clip";

const NOW = () => "2026-11-08T00:00:00.000Z";
let seq = 0;
function ok(head: ModelState, command: Command): ModelState {
  seq += 1;
  const d = withUpgradePolicy(() => true, () => planCommit(head, [], { idempotencyKey: `k-${seq}`, baseRevision: head.revision, actor: { id: "a", name: "A", kind: "human" }, command, clientSessionId: "t" }, NOW, []));
  if (!d.ok) throw new Error(`${command.type} refused: ${d.error.message}`);
  return d.model;
}

const FT = 304.8;
function office(): ModelState {
  let m: ModelState = { modelId: "m", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  m = ok(m, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
  m = ok(m, { type: "create_element", elementId: "w-1", kind: "wall", levelId: "L1", placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 30 * FT, y: 0 } } });
  m = ok(m, { type: "place_part", partId: "p-drain", typeId: "test.drain", partType: exampleFloorDrain(), levelId: "L1", discipline: "plumbing", position: { x: 5 * FT, y: 5 * FT } });
  m = ok(m, { type: "place_part", partId: "p-rtu", typeId: "test.rtu", partType: exampleRooftopUnit(), levelId: "L1", discipline: "mechanical", position: { x: 20 * FT, y: 5 * FT } });
  m = ok(m, { type: "route_run", idPrefix: "sa", levelId: "L1", domain: "duct", size: { shape: "rect", width: 14 * 25.4, height: 10 * 25.4 }, elevationMm: 9 * FT, system: { id: "sys-sa", kind: "supply_air", name: "Supply Air 1" }, points: [{ x: 2 * FT, y: 8 * FT }, { x: 28 * FT, y: 8 * FT }] });
  m = ok(m, { type: "create_space", spaces: [{ spaceId: "s-101", levelId: "L1", number: "101", name: "Toilet room", outline: [{ x: 0, y: 0 }, { x: 18 * FT, y: 0 }, { x: 18 * FT, y: 10 * FT }, { x: 0, y: 10 * FT }] }] });
  m = ok(m, { type: "create_view", viewId: "v-p", name: "Level 1 - Plumbing", viewType: "floor_plan", props: { level: "Level 1", discipline: "plumbing", scale: 48 }, crop: { min: { x: -5 * FT, y: -5 * FT }, max: { x: 35 * FT, y: 15 * FT } } });
  m = ok(m, { type: "create_view", viewId: "v-all", name: "Level 1 - All", viewType: "floor_plan", props: { level: "Level 1", scale: 48 }, crop: { min: { x: -5 * FT, y: -5 * FT }, max: { x: 35 * FT, y: 15 * FT } } });
  return m;
}
const lineCount = (m: ModelState, viewId: string) => buildViewScene(m, viewId).scene.primitives.filter((p) => p.kind === "line").length;
const texts = (m: ModelState, viewId: string) => buildViewScene(m, viewId).scene.primitives.flatMap((p) => (p.kind === "text" ? [p.text] : []));
const without = (m: ModelState, id: string): ModelState => ({ ...m, elements: Object.fromEntries(Object.entries(m.elements).filter(([k]) => k !== id)) });

describe("plans drawn for a discipline", () => {
  it("the kernel's shared disciplines are the underlay; trade rows are not", () => {
    for (const id of ["architecture", "structure", "civil", "general_contracting", "documentation", "general"]) expect(disciplineDef(id)?.underlay).toBe(true);
    expect(listDisciplines().filter((d) => d.underlay !== true).map((d) => d.id)).toEqual(expect.arrayContaining(["mechanical", "plumbing"]));
  });

  it("a plumbing plan leaves the ductwork out and keeps the wall, the drain and the unit (halftone)", () => {
    const m = office();
    const view = m.elements["v-p"];
    if (view?.kind !== "view") throw new Error("no view");
    const ducts = Object.values(m.elements).filter((e) => (e.kind === "run_segment" || e.kind === "run_fitting") && e.id.startsWith("sa"));
    expect(ducts.length).toBeGreaterThan(0);
    for (const d of ducts) expect(leftOutOfDisciplineView(view, d)).toBe(true);
    expect(leftOutOfDisciplineView(view, m.elements["p-rtu"]!)).toBe(false);
    expect(leftOutOfDisciplineView(view, m.elements["p-drain"]!)).toBe(false);
    expect(leftOutOfDisciplineView(view, m.elements["w-1"]!)).toBe(false);
    const noDucts = ducts.reduce((acc, d) => without(acc, d.id), m);
    // Removing the ductwork changes nothing on the plumbing plan; it still prints on the plan for every discipline.
    expect(lineCount(noDucts, "v-p")).toBe(lineCount(m, "v-p"));
    expect(lineCount(noDucts, "v-all")).toBeLessThan(lineCount(m, "v-all"));
    expect(texts(m, "v-p")).toContain("RTU");
    expect(lineCount(without(m, "p-drain"), "v-p")).toBeLessThan(lineCount(m, "v-p"));
  });

  it("each space prints its name and number; hiding rooms or tagging the space removes the plain label", () => {
    let m = office();
    expect(texts(m, "v-all")).toEqual(expect.arrayContaining(["TOILET ROOM", "101"]));
    expect(texts(m, "v-p")).toEqual(expect.arrayContaining(["TOILET ROOM", "101"]));
    m = ok(m, { type: "set_view_properties", viewId: "v-all", props: { hiddenCategories: ["rooms"] } });
    expect(texts(m, "v-all")).not.toContain("TOILET ROOM");
    expect(texts(m, "v-all")).not.toContain("101");
  });

  it("hides an individual space label and its pick target in just that view", () => {
    const m = ok(office(), { type: "set_view_properties", viewId: "v-all", props: { hiddenElementIds: ["s-101"] } });
    for (const id of ["v-all", "v-p"]) {
      const view = m.elements[id];
      if (view?.kind !== "view") throw new Error("no plan");
      const { frame } = buildViewScene(m, id);
      const labels = texts(m, id);
      expect(labels.includes("TOILET ROOM")).toBe(id === "v-p");
      expect(labels.includes("101")).toBe(id === "v-p");
      expect(planAutoPartMarks(m, view, frame).some((mark) => mark.partId === "s-101")).toBe(id === "v-p");
    }
  });

  it("moves a label off a reentrant corner and picks both printed lines when only space labels are on", () => {
    // This L has its vertex average exactly on the notch at (3000, 3000).
    let m: ModelState = { modelId: "corner", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    m = ok(m, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
    const outline = [
      { x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 3000 },
      { x: 3000, y: 3000 }, { x: 3000, y: 6000 }, { x: 0, y: 6000 },
    ];
    m = ok(m, { type: "create_space", spaces: [{ spaceId: "lobby", levelId: "L1", name: "Lobby", number: "205", outline }] });
    m = ok(m, { type: "create_view", viewId: "v-all", name: "Level 1", viewType: "floor_plan",
      props: { level: "Level 1", scale: 48, hiddenCategories: ["part_marks", "run_labels"] },
      crop: { min: { x: -500, y: -500 }, max: { x: 6500, y: 6500 } },
    });
    const view = m.elements["v-all"];
    if (view?.kind !== "view") throw new Error("no plan");
    const { scene, frame } = buildViewScene(m, view.id);
    const hit = planAutoPartMarks(m, view, frame).find((mark) => mark.partId === "lobby");
    if (!hit) throw new Error("missing lobby hit");
    const { x, y } = paperToModel(frame, hit.at);
    expect(x > 0 && x < 6000 && y > 0 && y < 6000 && Math.min(x, y) < 3000).toBe(true);
    const baselines = scene.primitives.flatMap((p) => p.kind === "text" && (p.text === "205" || p.text === "LOBBY") ? [p.at] : []);
    expect(baselines).toHaveLength(2);
    for (const at of baselines) {
      expect(at.x).toBeCloseTo(hit.at.x);
      expect(at.y).toBeGreaterThan(hit.box.min.y);
      expect(at.y).toBeLessThan(hit.box.max.y);
    }
    m = ok(m, { type: "set_view_properties", viewId: "v-all", props: { hiddenCategories: ["space_labels"] } });
    const hidden = m.elements["v-all"];
    if (hidden?.kind !== "view") throw new Error("no plan");
    expect(planAutoPartMarks(m, hidden, frame).some((mark) => mark.partId === "lobby")).toBe(false);
  });

  it("keeps a concave space's default label inside its outline and leaves convex anchors put", () => {
    const outline = (pairs: readonly (readonly [number, number])[]) => pairs.map(([x, y]) => ({ x, y }));
    const hallOutline = outline([[0, 0], [6000, 0], [6000, 1500], [1500, 1500], [1500, 6000], [0, 6000]]);
    const closetOutline = outline([[2000, 2000], [3000, 2000], [3000, 3000], [2000, 3000]]);
    const rectHallOutline = outline([[0, 0], [6000, 0], [6000, 1500], [0, 1500]]);

    let m: ModelState = { modelId: "m", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    m = ok(m, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
    m = ok(m, { type: "create_space", spaces: [
      { spaceId: "hall", levelId: "L1", name: "Hall", number: "101", outline: hallOutline },
      { spaceId: "closet", levelId: "L1", name: "Closet", number: "102", outline: closetOutline },
    ] });
    m = ok(m, { type: "create_view", viewId: "plan", name: "Level 1", viewType: "floor_plan", props: { level: "Level 1", scale: 48 }, crop: { min: { x: -500, y: -500 }, max: { x: 6500, y: 6500 } } });

    const { scene, frame } = buildViewScene(m, "plan");
    const labels = Object.fromEntries(scene.primitives.flatMap((p) =>
      p.kind === "text" && ["HALL", "CLOSET", "101", "102"].includes(p.text) ? [[p.text, p.at] as const] : [],
    ));
    expect(Object.keys(labels).sort()).toEqual(["101", "102", "CLOSET", "HALL"]);
    expect(labels.HALL).not.toEqual(labels.CLOSET);

    const hallAnchor = paperToModel(frame, { x: labels.HALL!.x, y: (labels.HALL!.y + labels["101"]!.y) / 2 });
    expect(pointInPolygon(hallAnchor, hallOutline)).toBe(true);
    expect(pointInPolygon(hallAnchor, closetOutline)).toBe(false);

    const closetAnchor = paperToModel(frame, { x: labels.CLOSET!.x, y: (labels.CLOSET!.y + labels["102"]!.y) / 2 });
    expect(closetAnchor.x).toBeCloseTo(2500, 6);
    expect(closetAnchor.y).toBeCloseTo(2500, 6);

    // Rectangle control keeps its existing (centroid) anchor.
    let r: ModelState = { modelId: "r", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    r = ok(r, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
    r = ok(r, { type: "create_space", spaces: [{ spaceId: "hall", levelId: "L1", name: "Hall", number: "101", outline: rectHallOutline }] });
    r = ok(r, { type: "create_view", viewId: "plan", name: "Level 1", viewType: "floor_plan", props: { level: "Level 1", scale: 48 }, crop: { min: { x: -500, y: -500 }, max: { x: 6500, y: 6500 } } });
    const rectPlan = buildViewScene(r, "plan");
    const rect = Object.fromEntries(rectPlan.scene.primitives.flatMap((p) =>
      p.kind === "text" && ["HALL", "101"].includes(p.text) ? [[p.text, p.at] as const] : [],
    ));
    const rectAnchor = paperToModel(rectPlan.frame, { x: rect.HALL!.x, y: (rect.HALL!.y + rect["101"]!.y) / 2 });
    expect(rectAnchor.x).toBeCloseTo(3000, 6);
    expect(rectAnchor.y).toBeCloseTo(750, 6);
  });

  it("keeps a displaced label and its pick point out of a narrow notch between the label corners", () => {
    let m: ModelState = { modelId: "notch", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    m = ok(m, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
    // A run blocks the default centre (3000, 4050). The nearest gap above
    // crosses the notch even though all four corners of the text box fit.
    const outline = [
      { x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 6000 }, { x: 3100, y: 6000 },
      { x: 3100, y: 4200 }, { x: 2900, y: 4200 }, { x: 2900, y: 6000 }, { x: 0, y: 6000 },
    ];
    m = ok(m, { type: "create_space", spaces: [{ spaceId: "hall", levelId: "L1", name: "Hall", number: "101", outline }] });
    m = ok(m, { type: "route_run", idPrefix: "sa", levelId: "L1", domain: "duct", size: { shape: "rect", width: 400, height: 250 }, elevationMm: 2700, system: { id: "sys-sa", kind: "supply_air", name: "Supply Air 1" }, points: [{ x: 50, y: 3970 }, { x: 5950, y: 3970 }] });
    m = ok(m, { type: "create_view", viewId: "plan", name: "Plan", viewType: "floor_plan", props: { level: "Level 1", scale: 48 },
      crop: { min: { x: -500, y: -500 }, max: { x: 6500, y: 6500 } } });
    const view = m.elements.plan;
    if (view?.kind !== "view") throw new Error("no plan");
    const { scene, frame } = buildViewScene(m, view.id);
    const hit = planAutoPartMarks(m, view, frame).find((mark) => mark.partId === "hall");
    if (!hit) throw new Error("missing hall hit");
    const anchor = paperToModel(frame, hit.at);
    expect(pointInPolygon(anchor, outline)).toBe(true);
    expect(Math.abs(anchor.y - 3970)).toBeGreaterThan(200);
    const labels = scene.primitives.flatMap((p) => p.kind === "text" && (p.text === "HALL" || p.text === "101") ? [p.at] : []);
    expect(labels).toHaveLength(2);
    for (const at of labels) expect(pointInPolygon(paperToModel(frame, at), outline)).toBe(true);
  });
});
