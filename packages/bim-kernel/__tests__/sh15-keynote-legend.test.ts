/**
 * @jest-environment node
 *
 * Round 15 (lane SH15): keynotes, one concept for every trade. An element
 * carries its keynote as its own value, a `keynote` tag prints the key, and a
 * sheet's keynote list (a field block table) lists only the keys on the views
 * placed on that sheet, worded by the keynote table it was given. Fails on
 * round 14: no keynote list kind, and a tag field read no element value.
 */
import { buildSheetSceneFor, commandSchema, executeCommand, renderKeynotesTable, sheetKeynoteKeys, tagLines, keynoteOf, withUpgradePolicy, type ModelState, type Sheet } from "../src";
import { K15Model, SA } from "./k15-fixtures";
import { createDemoModel } from "@permitzip/bim-pack-mechanical/seed";

function run(model: ModelState, command: Record<string, unknown> & { type: string }): ModelState {
  const r = executeCommand(model, commandSchema.parse(command));
  if (!r.ok) throw new Error(r.error.message);
  return { ...r.model, revision: (model.revision + 1) as ModelState["revision"] };
}

const table = {
  id: "zz:keynote_table:general",
  revision: 1,
  name: "General keynotes",
  keynotes: [
    { key: "3", text: "Provide fire damper at rated wall.", group: "Ductwork" },
    { key: "7", text: "Seal penetration.", group: "Ductwork" },
    { key: "10", text: "Route condensate to nearest drain." },
  ],
};

function sheetOf(m: ModelState): Sheet {
  const s = m.elements["s1"];
  if (s?.kind !== "sheet") throw new Error("no sheet");
  return s;
}

/** The demo's ducts: two inside the plan's crop get keys 3 and 10; one outside gets 7. */
function model(): ModelState {
  let m = createDemoModel();
  const ducts = Object.values(m.elements).filter((e) => e.kind === "duct_segment");
  expect(ducts.length).toBeGreaterThanOrEqual(3);
  m = run(m, { type: "create_sheet", sheetId: "s1", number: "M-101", name: "Plan" });
  m = run(m, { type: "create_view", viewId: "v1", name: "L1", viewType: "floor_plan", props: { level: "L1" } });
  m = run(m, { type: "place_viewport", viewportId: "vp1", sheetId: "s1", viewId: "v1", center: { x: 300, y: 300 } });
  const [a, b, c] = ducts;
  m = { ...m, elements: { ...m.elements, [a!.id]: { ...a!, values: { keynote: "10" } }, [b!.id]: { ...b!, values: { keynote: "3" } }, [c!.id]: { ...c!, values: { keynote: "3" } } } as ModelState["elements"] };
  return m;
}

describe("sh15-keynote-legend", () => {
  it("lists each key on the sheet once, in natural order, with its words and group", () => {
    let m = model();
    expect(sheetKeynoteKeys(m, sheetOf(m))).toEqual(["3", "10"]);
    m = run(m, { type: "add_field_block", itemId: "kn1", sheetId: "s1", at: { x: 700, y: 40 }, block: { template: "Keynotes", title: "KEYNOTES", table: { kind: "keynotes", sheetId: "s1", table } } });
    const scene = buildSheetSceneFor(m, "s1", { projectName: "Test" });
    const knPrims = scene.primitives.filter((p) => p.noteId === "kn1");
    const knTexts = knPrims.filter((p): p is Extract<typeof p, { kind: "text" }> => p.kind === "text").map((p) => p.text);
    expect(knTexts).toContain("DUCTWORK");
    expect(knTexts).toContain("3");
    expect(knTexts).toContain("10");
    expect(knTexts.join(" ")).toContain("Provide fire damper at rated wall.");
    expect(knTexts.join(" ")).toContain("Route condensate to nearest drain.");
    // 7 is in the table but on no element here: the list shows only keys used on this sheet.
    expect(knTexts.join(" ")).not.toContain("Seal penetration");
    // Structured table emits an outer box border and key badges identically for SVG & PDF.
    expect(knPrims.some((p) => p.kind === "rect")).toBe(true);
    // Snapshot text renderer stays deterministic & backwards-compatible.
    const rendered = renderKeynotesTable(m, { kind: "keynotes", sheetId: sheetOf(m).id, table });
    expect(rendered.text).toContain("3  Provide fire damper at rated wall.");
    expect(rendered.text).toContain("10  Route condensate to nearest drain.");
  });

  it("collects a hidden element's key only if another placed view shows it", () => {
    let m = model();
    const carrier = Object.values(m.elements).find((e) => e.kind === "duct_segment" && keynoteOf(e) === "10");
    if (!carrier) throw new Error("missing keynote carrier");
    m = withUpgradePolicy(() => true, () => run(m, { type: "set_view_properties", viewId: "v1", props: { hiddenElementIds: [carrier.id] } }));
    expect(sheetKeynoteKeys(m, sheetOf(m))).toEqual(["3"]);
    expect(renderKeynotesTable(m, { kind: "keynotes", sheetId: sheetOf(m).id, table }).text).not.toContain("Route condensate");
    m = run(m, { type: "create_view", viewId: "v2", name: "Detail", viewType: "floor_plan", props: { level: "L1" } });
    m = run(m, { type: "place_viewport", viewportId: "vp2", sheetId: "s1", viewId: "v2", center: { x: 600, y: 300 } });
    expect(sheetKeynoteKeys(m, sheetOf(m))).toEqual(["3", "10"]);
    m = run(m, { type: "remove_viewport", viewportId: "vp2" });
    expect(sheetKeynoteKeys(m, sheetOf(m))).toEqual(["3"]);
    m = run(m, { type: "remove_viewport", viewportId: "vp1" });
    expect(sheetKeynoteKeys(m, sheetOf(m))).toEqual([]);
  });

  it("a key the table lacks is named, not dropped; a sheet with no plan lists nothing", () => {
    let m = model();
    const duct = Object.values(m.elements).find((e) => e.kind === "duct_segment");
    m = { ...m, elements: { ...m.elements, [duct!.id]: { ...duct!, values: { keynote: "99" } } } as ModelState["elements"] };
    m = run(m, { type: "add_field_block", itemId: "kn1", sheetId: "s1", at: { x: 700, y: 40 }, block: { template: "Keynotes", table: { kind: "keynotes", sheetId: "s1", table } } });
    const scene = buildSheetSceneFor(m, "s1", { projectName: "Test" });
    const knTexts = scene.primitives
      .filter((p): p is Extract<typeof p, { kind: "text" }> => p.noteId === "kn1" && p.kind === "text")
      .map((p) => p.text);
    expect(knTexts).toContain("99");
    expect(knTexts.join(" ")).toContain("(not in General keynotes)");
    const bare = run(m, { type: "create_sheet", sheetId: "s2", number: "M-001", name: "Notes" });
    const s2 = bare.elements["s2"];
    expect(s2?.kind === "sheet" ? sheetKeynoteKeys(bare, s2) : null).toEqual([]);
  });

  it("a keynote tag prints the element's key", () => {
    const m = model();
    const keyed = Object.values(m.elements).find((e) => e.kind === "duct_segment" && "values" in e && (e.values as Record<string, unknown> | undefined)?.keynote === "10");
    expect(tagLines(m, { elementId: keyed!.id, template: "fields", fields: ["keynote"], leader: true })).toEqual(["10"]);
  });
});

describe("the printed keynote list follows a long duct through a viewport", () => {
  const plan = { level: "Level 1", discipline: "mechanical" };
  const section = (y: number, direction = 1, depthMm = 1000) => ({
    section: { start: { x: 0, y }, end: { x: 10000, y }, direction, depthMm },
  });
  const crop = (x: number, y: number) => ({ min: { x: x - 900, y: y - 700 }, max: { x: x + 900, y: y + 700 } });
  it.each([
    ["floor_plan", plan, crop(1000, 0), true],
    ["floor_plan", plan, crop(15000, 0), false],
    ["floor_plan", plan, crop(1000, 800), true], // Lower edge clips the 400 mm duct but not its axis.
    ["floor_plan", plan, crop(1000, 920), false],
    ["section", section(0), crop(1000, 1200), true],
    ["floor_plan", { ...plan, discipline: "plumbing" }, crop(5000, 0), false],
    ["section", section(-500), crop(1000, 1200), true],
    ["section", section(-5000), crop(1000, 1200), false],
    ["section", section(-500), crop(1000, 5000), false],
    ["elevation", section(500, -1), crop(1000, 1200), true],
    ["elevation", section(500), crop(1000, 1200), false],
  ] as const)("%s %j in %j shows duct and key together", (viewType, props, window, visible) => {
    const b = new K15Model();
    b.ok({ type: "route_run", idPrefix: "air", levelId: "lvl-1", domain: "duct", size: { shape: "rect", width: 400, height: 300 },
      elevationMm: 1200, system: SA, points: [{ x: 0, y: 0 }, { x: 10000, y: 0 }] });
    const duct = b.head.elements["air-s1"];
    if (duct?.kind !== "run_segment") throw new Error("missing duct");
    let m: ModelState = { ...b.head, elements: { ...b.head.elements, [duct.id]: { ...duct, values: { keynote: "10" } } } };
    m = run(m, { type: "create_sheet", sheetId: "s1", number: "M-101", name: "Duct" });
    m = run(m, { type: "create_view", viewId: "v1", name: "Window", viewType, props: { ...props, scale: 48 }, crop: window });
    m = run(m, { type: "place_viewport", viewportId: "vp1", sheetId: "s1", viewId: "v1", center: { x: 200, y: 200 } });
    const scene = (state: ModelState) => buildSheetSceneFor(state, "s1", { projectName: "Test" }).primitives;
    const empty = run(m, { type: "delete_elements", ids: [duct.id], policy: "disconnect" });
    expect(scene(m).length > scene(empty).length).toBe(visible);
    expect(sheetKeynoteKeys(m, sheetOf(m))).toEqual(visible ? ["10"] : []);
    m = run(m, { type: "add_field_block", itemId: "kn", sheetId: "s1", at: { x: 700, y: 40 },
      block: { template: "Keynotes", table: { kind: "keynotes", sheetId: "s1", table } } });
    expect(scene(m).some(p => p.noteId === "kn" && p.kind === "text" && p.text === "10")).toBe(visible);
  });
});

describe("a keynote on a floor with a shaft opening", () => {
  const rect = (x: number, y: number, w: number, h: number) =>
    [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
  it.each([
    ["section", 1000, true],
    ["section", 4500, false],
    ["floor_plan", 4500, false],
  ] as const)("%s window at %i mm matches the drawn slab after removing the key", (viewType, x, expected) => {
    const b = new K15Model();
    b.ok({ type: "create_element", elementId: "floor", levelId: "lvl-1", kind: "slab", size: { thicknessMm: 200 },
      placement: { kind: "area", outline: rect(0, -500, 10000, 1000), holes: [rect(4000, -300, 2000, 600)] } });
    b.ok({ type: "set_element_values", elementIds: ["floor"], values: { keynote: "7" } });
    b.ok({ type: "create_sheet", sheetId: "s1", number: "A-100", name: "Shaft" });
    const props = viewType === "floor_plan" ? { level: "Level 1" }
      : { section: { start: { x: 0, y: 0 }, end: { x: 10000, y: 0 }, direction: 1 as const, depthMm: 1000 } };
    b.ok({ type: "create_view", viewId: "v1", name: "Shaft", viewType, props: { ...props, scale: 48 },
      crop: { min: { x, y: -250 }, max: { x: x + 1000, y: 250 } } });
    b.ok({ type: "place_viewport", viewportId: "vp1", sheetId: "s1", viewId: "v1", center: { x: 200, y: 200 } });
    const state = b.head;
    const count = (m: ModelState) => buildSheetSceneFor(m, "s1", { projectName: "Test" }).primitives.length;
    const empty = run(state, { type: "delete_elements", ids: ["floor"], policy: "disconnect" });
    expect(count(state) > count(empty)).toBe(expected);
    expect(sheetKeynoteKeys(state, sheetOf(state))).toEqual(expected ? ["7"] : []);
    b.ok({ type: "set_element_values", elementIds: ["floor"], values: { keynote: null } });
    expect(sheetKeynoteKeys(b.head, sheetOf(b.head))).toEqual([]);
    expect(sheetKeynoteKeys(state, sheetOf(state))).toEqual(expected ? ["7"] : []);
  });
});
