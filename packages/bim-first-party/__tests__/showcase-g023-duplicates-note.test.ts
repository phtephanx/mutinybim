/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
/**
 * The duplicate review note on Showcase G-023 names specific pairs the duplicate
 * checks find on the seed model, and prints clear of the sheet's other note.
 */
import { buildSheetSceneFor } from "@permitzip/bim-kernel";
import { DUPLICATE_PIPE_RULE, LintEngine, activeLintRules, readLintConfig } from "@permitzip/bim-lint";
import { createShowcaseDemoModel } from "../src/seed";

const GAP_MM = 2;
const model = createShowcaseDemoModel("showcase-g023-duplicates-note");

it("the G-023 note matches what the duplicate checks find", () => {
  const engine = new LintEngine([...activeLintRules(), DUPLICATE_PIPE_RULE]);
  engine.build(model);
  const findings = engine.check({ config: readLintConfig({ ruleset: "coordination" }) });
  const footprints = findings.filter((f) => f.rule === "duplicate-footprint");
  const pipes = findings.filter((f) => f.rule === DUPLICATE_PIPE_RULE.id);
  const text = JSON.stringify(model.elements["note-g023-duplicates"]);
  // Other sheets can add legitimate candidates. Verify the actual pairs this note names.
  const pairs = footprints.map(f => [...f.elementIds].sort());
  // A base plate and its column deliberately share a center on S-604.
  // Check that both are present so a missing seed cannot make this pass.
  for (const i of [1, 2, 3, 4]) {
    const plate = `s604-bp-${i}`;
    const column = `s604-fc-${i}`;
    expect(model.elements[plate]?.kind).toBe("part");
    expect(model.elements[column]?.kind).toBe("part");
    expect(pairs).not.toContainEqual([plate, column]);
  }
  expect(text).not.toMatch(/S-604|base plate/i);
  for (const side of ["e", "w"]) {
    expect(pairs).toContainEqual(["site-slab-asphalt-south", `site-slab-mulch-island-${side}`]);
  }
  expect(text).toContain("south asphalt slab overlaps the east and west mulch islands");
  const pipe = pipes.find(f => f.elementIds.includes("dhw-main-s5") && f.elementIds.includes("dhw-riser-s1"));
  expect(pipe?.message).toContain("dhw-main-s5 and dhw-riser-s1 overlap for 396 mm");
  expect(text).toContain("dhw-main-s5 and dhw-riser-s1 run within 150 mm of each other for 396 mm");
});

it("the G-023 note prints clear of the sheet's other note", () => {
  const scene = buildSheetSceneFor(model, "sheet-g023-audience", { projectName: "Showcase" });
  const blocks = scene.textBlocks ?? [];
  const printed = blocks.find((b) => b.itemId === "note-g023-duplicates");
  if (!printed) throw new Error("The duplicate review note does not print on G-023");
  const box = (b: typeof printed) => ({ minX: b.origin.x, minY: b.origin.y, maxX: b.origin.x + b.layout.width, maxY: b.origin.y + b.layout.height });
  const note = box(printed);
  expect(note.maxY).toBeLessThan(230);
  const hits = blocks.filter((b) => b !== printed).filter((b) => {
    const o = box(b);
    return o.minX < note.maxX + GAP_MM && o.maxX > note.minX - GAP_MM && o.minY < note.maxY + GAP_MM && o.maxY > note.minY - GAP_MM;
  });
  expect(hits.map((b) => b.itemId)).toEqual([]);
});
