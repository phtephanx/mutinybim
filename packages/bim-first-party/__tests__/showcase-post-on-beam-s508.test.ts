/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
/**
 * Showcase S-508 (#1513): nine timber posts, counted by hand. Four stand on
 * footings, four on posts and one on a beam. Only that one is reported, as
 * struct.column_on_beam's warning naming the beam. Deleting the beam in a
 * saved edit resolves it and raises struct.footing_unsupported's error.
 */
import { buildSheetSceneFor, executeCommand, sceneToSvg, sheetProof, type ModelState } from "@permitzip/bim-kernel";
import { withModelStatePacks } from "@permitzip/bim-kernel/packs";
import { DEFAULT_LINT_CONFIG, lintEdit, LintEngine } from "@permitzip/bim-lint";
import { structuralLoadPath } from "@permitzip/bim-pack-structural";
import { createShowcaseDemoModel } from "../src/seed";
import { COLUMN_RESECTION_IDS } from "../src/seed/showcase-column-resection";
import { OWN_SECTION_IDS } from "../src/seed/showcase-own-sections";
import { SECTION_OUTLINE_IDS } from "../src/seed/showcase-section-outlines";
import { HSS_TUBE_IDS } from "../src/seed/showcase-hss-tubes";
import { POST_ON_BEAM_FOOTING_MARKS, POST_ON_BEAM_IDS, POST_ON_BEAM_SHEET } from "../src/seed/showcase-post-on-beam";

const model: ModelState = createShowcaseDemoModel("showcase-s508");
const options = { config: DEFAULT_LINT_CONFIG, onlyRules: ["struct.footing_unsupported", "struct.column_on_beam"] };
const [, , , , onBeam] = POST_ON_BEAM_IDS.upperPosts;
const [beam] = POST_ON_BEAM_IDS.beams;

it("reports the one post on a beam and preserves the eight unsupported columns on S-506, S-507, S-510 and S-533", () => {
  withModelStatePacks(model, () => {
    const engine = new LintEngine();
    engine.build(model, []);
    const findings = engine.check(options);
    expect(findings.filter((f) => f.rule === "struct.footing_unsupported").flatMap((f) => f.elementIds).sort()).toEqual([
      SECTION_OUTLINE_IDS.cross, SECTION_OUTLINE_IDS.h, HSS_TUBE_IDS.squareColumn, HSS_TUBE_IDS.rectColumn, COLUMN_RESECTION_IDS["RS-C1"], COLUMN_RESECTION_IDS["RS-C2"], OWN_SECTION_IDS["OS-C1"], OWN_SECTION_IDS["OS-C2"],
    ].sort());
    expect(findings.filter((f) => f.rule === "struct.column_on_beam").map((f) => [f.rule, f.severity, f.message])).toEqual([
      ["struct.column_on_beam", "warning", "TP-9 stands on TB-1, but the load path does not yet carry its load into that beam"],
    ]);
    const mine = new Set<string>(Object.values(POST_ON_BEAM_IDS).flat());
    expect(engine.check({ config: DEFAULT_LINT_CONFIG }).filter((f) => f.rule !== "struct.column_on_beam" && f.elementIds.some((id) => mine.has(id))).map((f) => f.message)).toEqual([]);
  });
});

it("becomes the error when a saved edit deletes the beam", () => {
  withModelStatePacks(model, () => {
    const done = executeCommand(model, { type: "delete_elements", ids: [beam], policy: "disconnect" });
    if (!done.ok) throw new Error("the beam could not be deleted");
    const engine = new LintEngine();
    engine.build(model, []);
    const block = lintEdit(engine, { budgetMs: 5_000, before: model, after: done.model, changedIds: [beam], options });
    expect(block.new).toEqual([expect.objectContaining({ rule: "struct.footing_unsupported", sev: "error", ids: [onBeam], msg: "TP-9 has no footing below it, so its load reaches no foundation" })]);
    expect(block.resolved).toHaveLength(1);
  });
});

it("carries none of the post's load into the beam, as the note says", () => {
  const lp = structuralLoadPath(model);
  expect(lp.columns.find((c) => c.id === onBeam)?.bearsOn).toBeNull();
  for (const id of POST_ON_BEAM_IDS.upperPosts.slice(0, 4)) expect(lp.columns.find((c) => c.id === id)?.bearsOn?.kind).toBe("column");
  for (const id of POST_ON_BEAM_IDS.groundPosts) expect(lp.columns.find((c) => c.id === id)?.bearsOn?.kind).toBe("footing");
});

it("draws and tags the frame on S-508 with no crowded label, and stays off S-101's footing schedule", () => {
  const page = sceneToSvg(buildSheetSceneFor(model, POST_ON_BEAM_SHEET, { projectName: "Showcase" }));
  for (const text of ["TP-5", "TP-9", "TB-1", "SECTION ALONG TB-1 UNDER TP-9"]) expect(page).toContain(text);
  expect(sheetProof(model, POST_ON_BEAM_SHEET, { projectName: "Showcase" }).findings).toEqual([]);
  const campus = sceneToSvg(buildSheetSceneFor(model, "sheet-s101", { projectName: "Showcase" }));
  expect(campus).toContain("FOOTING AND PILE CAP SCHEDULE");
  for (const mark of POST_ON_BEAM_FOOTING_MARKS) expect(campus).not.toContain(`>${mark}<`);
});
