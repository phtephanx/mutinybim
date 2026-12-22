/**
 * @jest-environment node
 *
 * A plan with jogged grid heads prints to the vector PDF and the SVG the way it draws:
 * the slanted leaders are in the file, and the page loads.
 */
import { PDFDocument } from "pdf-lib";
import { buildSheetSceneFor, commandSchema, DEFAULT_SETTINGS, executeCommand, sceneToSvg, withUpgradePolicy, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import "../src";
import { renderSheetPdf } from "../src";

const META = { title: "S-001", modelRevision: 1, snapshotSha256: "0".repeat(64), renderer: "test" } as const;

function model(gridHeads?: Record<string, unknown>): ModelState {
  let m: ModelState = { modelId: "grid-heads-pdf", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const cmds: Command[] = [
    { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
    ...["I.3", "I.4", "J", "K"].map((label, i): Command => ({ type: "create_element", elementId: `g${i}`, kind: "grid", levelId: "L1", label, placement: { kind: "line", start: { x: i * 500, y: 0 }, end: { x: i * 500, y: 12000 } } }) as Command),
    { type: "create_view", viewId: "plan", name: "Level 1 Plan", viewType: "floor_plan", crop: { min: { x: -2000, y: 1000 }, max: { x: 4000, y: 11000 } }, props: { level: "Level 1", scale: 96, ...(gridHeads ? { gridHeads } : {}) } } as Command,
    { type: "create_sheet", sheetId: "sh", number: "S-001", name: "Grid heads" },
    { type: "place_viewport", viewportId: "vp", sheetId: "sh", viewId: "plan", center: { x: 300, y: 250 } },
  ];
  return withUpgradePolicy(
    () => true,
    () => {
      for (const c of cmds) {
        const r = executeCommand(m, commandSchema.parse(c));
        if (!r.ok) throw new Error(`${c.type}: ${r.error.message}`);
        m = { ...r.model, revision: (m.revision + 1) as Revision };
      }
      return m;
    },
  );
}

describe("grid heads on a printed sheet", () => {
  it("prints the jogs to SVG and to a one-page vector PDF", async () => {
    const jogged = model();
    const straight = model({ auto: false });
    const svgJogged = sceneToSvg(buildSheetSceneFor(jogged, "sh", { projectName: "T" }));
    const svgStraight = sceneToSvg(buildSheetSceneFor(straight, "sh", { projectName: "T" }));
    expect(svgJogged).not.toBe(svgStraight);
    expect(svgJogged).toContain("I.4");
    const pdf = await renderSheetPdf(buildSheetSceneFor(jogged, "sh", { projectName: "T" }), META);
    const doc = await PDFDocument.load(pdf.bytes);
    expect(doc.getPageCount()).toBe(1);
    const plain = await renderSheetPdf(buildSheetSceneFor(straight, "sh", { projectName: "T" }), META);
    expect(pdf.bytes.length).not.toBe(plain.bytes.length);
  });

  it("prints the same bytes twice for the same model", async () => {
    const a = await renderSheetPdf(buildSheetSceneFor(model(), "sh", { projectName: "T" }), META);
    const b = await renderSheetPdf(buildSheetSceneFor(model(), "sh", { projectName: "T" }), META);
    expect(Buffer.from(a.bytes).equals(Buffer.from(b.bytes))).toBe(true);
  });
});
