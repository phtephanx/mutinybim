/**
 * @jest-environment node
 *
 * Showcase S-604: a building frame drawn as parts, classed as structure.
 * Four frame columns in two walls, a base plate under each and two crossing
 * brace rods are generic part types classed `struct.framing_part`. They draw
 * under Structure and the coordination check reads them as an obstacle, so
 * the frame is clear in its walls and against itself. A duct through a brace
 * rod is still a hard clash, and so is a fifth column of the same type left
 * unclassed in its wall. Unclassed, the same bay reports every frame piece.
 */
import { withModelStatePacks } from "@permitzip/bim-kernel/packs";
import { asRevision, buildSheetSceneFor, elementClass, elementViewCategory, sceneToSvg, sheetProof, type ModelState } from "@permitzip/bim-kernel";
import { DEFAULT_LINT_CONFIG, LintEngine } from "@permitzip/bim-lint";
import { createShowcaseDemoModel } from "../src/seed/showcase";
import { STRUCTURAL_FRAME_PARTS_CLASHES, STRUCTURAL_FRAME_PARTS_CLASS, STRUCTURAL_FRAME_PARTS_IDS, STRUCTURAL_FRAME_PARTS_SHEET } from "../src/seed/showcase-structural-frame-parts";

const model = createShowcaseDemoModel("showcase-s604");
const ids = STRUCTURAL_FRAME_PARTS_IDS;
const marks = { ...ids.frame, ...ids.unclassed, ...ids.walls, ...ids.ducts, "S-1": ids.slab };
const mark = new Map<string, string>(Object.entries(marks).map(([name, id]) => [id, name] as const));

function bayFindings(m: ModelState) {
  return withModelStatePacks(m, () => {
    const engine = new LintEngine();
    engine.build(m, []);
    return engine.check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "coordination" } });
  }).filter((f) => f.elementIds.some((id) => mark.has(id)));
}
const pairs = (found: ReturnType<typeof bayFindings>) => found.map((f) => [f.rule, ...f.elementIds.map((id) => mark.get(id) ?? id).sort()]).sort((a, b) => a.join().localeCompare(b.join()));

describe("Showcase S-604: a frame drawn as parts, classed as structure", () => {
  const svg = sceneToSvg(buildSheetSceneFor(model, STRUCTURAL_FRAME_PARTS_SHEET, { projectName: "Showcase" })).replace(/\u00a0/g, " ");

  it("reports the duct through the brace rod and the unclassed column, and nothing on the classed frame", () => {
    const found = bayFindings(model);
    expect(pairs(found)).toEqual(STRUCTURAL_FRAME_PARTS_CLASHES.map(([a, b]) => ["clash-hard", a, b]));
    const duct = found.find((f) => f.elementIds.includes(ids.ducts["SA-HIGH"]));
    expect(duct?.severity).toBe("error");
    expect(duct?.message).toMatch(/^SA-HIGH .* passes .* into BR-1/);
    expect(duct?.fix?.hint).toMatch(/^move or reroute SA-HIGH/);
  });

  it("classes the ten frame pieces with one class that the view category and the class list read", () => {
    withModelStatePacks(model, () => {
      for (const id of Object.values(ids.frame)) {
        const el = model.elements[id];
        expect(el).toMatchObject({ kind: "part", classId: STRUCTURAL_FRAME_PARTS_CLASS });
        expect(elementViewCategory(model.elements, el!)).toBe("structure");
        expect(elementClass(model.elements, el!)).toBe(STRUCTURAL_FRAME_PARTS_CLASS);
      }
      const loose = model.elements[ids.unclassed["FC-5"]];
      expect(loose).toMatchObject({ kind: "part", typeId: (model.elements[ids.frame["FC-1"]] as { typeId: string }).typeId });
      expect(loose && "classId" in loose ? loose.classId : undefined).toBeUndefined();
      expect(elementViewCategory(model.elements, loose!)).not.toBe("structure");
    });
  });

  it("reports every frame piece again once the class is cleared", () => {
    const elements = { ...model.elements };
    for (const id of Object.values(ids.frame)) {
      const { classId: _classId, ...rest } = elements[id] as (typeof elements)[string] & { classId?: string };
      elements[id] = rest as (typeof elements)[string];
    }
    const found = pairs(bayFindings({ ...model, revision: asRevision(model.revision + 1), elements }));
    expect(found.every((f) => f[0] === "clash-hard")).toBe(true);
    // The example's 22 (12 against the walls) and FC-5 in its wall.
    expect(found).toHaveLength(23);
    const againstWalls = found.filter((f) => f.includes("W-1") || f.includes("W-2"));
    expect(againstWalls).toHaveLength(13);
    expect(svg).toContain(`UNCLASSED, THIS BAY REPORTS ${found.length} HARD CLASHES, ${againstWalls.length} OF THEM AGAINST ITS OWN WALLS.`);
    expect(found).toContainEqual(["clash-hard", "FC-1", "W-1"]);
    expect(found).toContainEqual(["clash-hard", "BP-1", "FC-1"]);
    expect(found).toContainEqual(["clash-hard", "BR-1", "BR-2"]);
    expect(found).toContainEqual(["clash-hard", "BR-1", "SA-HIGH"]);
  });

  it("prints the section, the plan and the result on S-604", () => {
    expect(svg).toContain("A FRAME DRAWN AS PARTS IS STRUCTURE");
    expect(svg).toContain("struct.framing_part");
    expect(svg).toContain("THROUGH BRACE ROD BR-1: HARD CLASH");
    expect(svg).toContain("LEFT UNCLASSED IN W-1");
    const proof = sheetProof(model, STRUCTURAL_FRAME_PARTS_SHEET, { projectName: "Showcase" });
    expect(proof.counts).toMatchObject({ unit_leak: 0, note_overhang: 0 });
  });
});
