/** @jest-environment node */
import type { Sheet, ViewElement, Viewport } from "@permitzip/bim-kernel";
import { config, engineFor, id, linkedBuilding, Model } from "./fixtures";

const meta = { version: 0, authoredRev: {}, partition: { level: "project", zone: "documents", discipline: "mechanical" as const } };

function plan(name: string): ViewElement {
  return {
    ...meta, kind: "view", id: id(name), name, viewType: "ceiling_plan",
    cropMin: { x: 0, y: 0 }, cropMax: { x: 1000, y: 1000 },
    props: { level: "Ground", levelElevationMm: 0 },
  };
}

function viewport(name: string, x: number, y: number): Viewport {
  return {
    ...meta, kind: "viewport", id: id(`vp-${name}`), sheetId: id("sheet"), viewId: id(name),
    center: { x, y }, size: { x: 100, y: 60 }, scale: 48,
  };
}

function layout(...placements: Viewport[]) {
  const m = new Model();
  const sheet: Sheet = {
    ...meta, kind: "sheet", id: id("sheet"), number: "M-101", title: "Ceiling plans",
    viewIds: placements.map((v) => v.viewId), props: { titleBlock: "iso_a4_mutinybim" },
  };
  m.put(sheet, ...placements.map((v) => plan(v.viewId)), ...placements);
  return engineFor(m.head).check({ config: config({ ruleset: "issue" }), onlyRules: ["viewport-off-sheet"] });
}

describe("viewport placement on A4 paper (297 × 210 mm)", () => {
  it.each<[string, number, number, number, number]>([
    ["left", -1, 0, 50, 100],
    ["right", 1, 0, 247, 100],
    ["minimum y", 0, -1, 150, 30],
    ["maximum y", 0, 1, 150, 180],
  ])("allows 1 mm past the %s edge and flags 2 mm", (_, dx, dy, x, y) => {
    expect(layout(viewport("Lobby", x + dx, y + dy))).toEqual([]);
    expect(layout(viewport("Lobby", x + 2 * dx, y + 2 * dy))).toMatchObject([
      { severity: "warning", elementIds: ["sheet", "vp-Lobby"], message: expect.stringContaining("Lobby hangs off sheet M-101") },
    ]);
  });

  it("names both overlapping views even when another view was placed between them", () => {
    const lobby = viewport("Lobby", 60, 40);
    const office = viewport("Office", 230, 170);
    // The hall meets the lobby at a corner. Both axes must overlap by more than 1 mm.
    expect(layout(lobby, office, viewport("Hall", 159, 98))).toEqual([]);
    expect(layout(lobby, office, viewport("Hall", 158, 99))).toEqual([]);
    expect(layout(lobby, office, viewport("Hall", 158, 98))).toMatchObject([
      { severity: "warning", elementIds: ["sheet", "vp-Hall", "vp-Lobby"], message: expect.stringMatching(/(Lobby and Hall|Hall and Lobby) overlap on sheet M-101/) },
    ]);
  });
});

it("checks every link against a ceiling plan at zero elevation and skips links without storeys", () => {
  const m = new Model();
  m.put(plan("Lobby"));
  const link = (modelId: string, elevationMm: number) => ({
    ...linkedBuilding({ storeys: [{ name: "Level 1", elevationMm }] }), modelId, label: modelId,
  });
  const engine = engineFor(m.head, [
    link("Architecture", 4),
    { ...linkedBuilding({ storeys: [] }), modelId: "survey", label: "Survey" },
    link("Structure", -5),
  ]);
  expect(engine.check({ config: config({ ruleset: "issue" }), onlyRules: ["level-name-mismatch"] })).toMatchObject([
    { severity: "warning", elementIds: ["Lobby"], linked: [{ modelId: "Structure" }] },
  ]);
});
