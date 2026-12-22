/**
 * @jest-environment node
 *
 * Showcase S-601 (#1226): a precast bay checked structure against structure.
 * The campus steel frame and the S-601 bay report no member clash and no
 * short or missing seat. Elsewhere on the Showcase, the S-202 ramp's tees
 * and spandrels (#1208), whose supports aren't modeled, and S-501's
 * face-hung spandrels (#1223) warn under struct.beam_end_unsupported that
 * they bear on nothing; S-501's tees sit the whole 6 in. ledge of LB-1 and
 * IT-1, read by their sections. The S-601 tees' 4 in. seats are measured:
 * a project minimum of 5 in. reports each at 4 in.
 */
import { withModelStatePacks } from "@permitzip/bim-kernel/packs";
import { buildSheetSceneFor, sceneToSvg, sheetProof } from "@permitzip/bim-kernel";
import { DEFAULT_LINT_CONFIG, LintEngine, type Finding, type LintConfig } from "@permitzip/bim-lint";
import { createShowcaseDemoModel, showcaseInUnits } from "../src/seed/showcase";
import { BEAM_END_STRETCH_IDS } from "../src/seed/showcase-beam-end-stretch";
import { SHOWCASE_PRECAST_BAY_IDS } from "../src/seed/showcase-precast-bearing";

const model = createShowcaseDemoModel("showcase-1226");

const free = (mark: string) => [`${mark} has no verified support at its end. Check for a missing seat, connection or cantilever.`, `${mark} has no verified support at its start. Check for a missing seat, connection or cantilever.`];
/**
 * Beam ends the free-end check reports elsewhere on the Showcase, each a warning under its own rule id:
 * S-202's ramp (#1208) draws sloped framing only, its tees and spandrels alike, and S-501's face-hung
 * spandrels (#1223) aren't connected to anything yet (#1214). The load path names the same ends. (The
 * ramp's two tees lie flange edge to flange edge: neither frames into the other.)
 */
// S-506 (#923) shows two beams with their own section, resting on nothing: a section demonstration, not a frame.
// S-510 shows a tube beam and a solid bar the same way.
// On S-522 both joist ends meet the girder geometrically. The starts and the two
// girder ends are free. This check can see the crossing, unlike the gravity load path.
const S522_IDS = new Set<string>(Object.values(BEAM_END_STRETCH_IDS));
const S522_WARNINGS = [...free("EN-G1"), ...["EN-J1", "EN-J2"].map((mark) => `${mark} has no verified support at its start. Check for a missing seat, connection or cantilever.`)];
const FREE_END_WARNINGS = [...S522_WARNINGS, ...free("SP-1"), ...free("SP-2"), ...free("SP-N"), ...free("SP-S"), ...free("DT-R1"), ...free("DT-R2"), ...free("SO-L1"), ...free("SO-B1"), ...free("HT-B1"), ...free("HT-B2")].sort();
/**
 * S-501 (#1223) starts its three 62 ft 12DT30s at LB-1's web face, so each sits the whole 6 in. ledge. The check
 * reads LB-1 by its L42/24 section (web on its line, ledge to one side). It used to read a box of the overall 30 in.
 * centred on the line, which put the ledge's edge 3 in. short and reported a 3 in. seat where 4 in. is needed.
 */
const S501_SEATS = ["DT-1", "DT-2", "DT-3"].flatMap((m) => [`${m} bears 6" on IT-1 at its end; it needs 7" (clear span/180, at least 7")`, `${m} bears 6" on LB-1 at its start; it needs 7" (clear span/180, at least 7")`]);
const elsewhere = (f: Finding) => f.elementIds.some((id) => id.startsWith("ramp-") || id.startsWith("s501-") || id.startsWith("s506-") || id.startsWith("s510-") || S522_IDS.has(id));
const inBay = (f: Finding) => f.elementIds.some((id) => id.startsWith("pc-"));
const STRUCTURE_RULES = new Set(["struct.member_clash", "struct.bearing_length", "struct.beam_end_unsupported"]);

function structure(config: Partial<LintConfig> = {}): Finding[] {
  return withModelStatePacks(model, () => {
    const engine = new LintEngine();
    engine.build(model, []);
    return engine.check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "coordination", ...config } }).filter((f) => STRUCTURE_RULES.has(f.rule));
  });
}

describe("Showcase S-601: precast bearing and member coordination (#1226)", () => {
  it("S-601 and the campus report no structural member clash and no short or missing seat", () => {
    const found = structure();
    expect(found.filter((f) => !elsewhere(f)).map((f) => f.message)).toEqual([]);
    expect(model.elements[SHOWCASE_PRECAST_BAY_IDS.edge]).toMatchObject({ kind: "beam", placement: { startOffsetMm: 0, endOffsetMm: -305 } });
    expect(found.filter(inBay)).toEqual([]);
    expect(found.filter((f) => f.rule === "struct.member_clash")).toEqual([]);
  });

  it("free beam ends elsewhere are warnings under struct.beam_end_unsupported, never struct.bearing_length", () => {
    const found = structure();
    const freeEnds = found.filter((f) => f.rule === "struct.beam_end_unsupported");
    expect(freeEnds.map((f) => f.message).sort()).toEqual(FREE_END_WARNINGS);
    expect(freeEnds.every((f) => f.severity === "warning")).toBe(true);
    expect(found.filter((f) => f.rule === "struct.bearing_length")).toEqual([]);
  });

  it("measures S-501's tees on the whole 6 in. ledge of LB-1 and IT-1", () => {
    const found = structure({ rule_overrides: { "struct.bearing_length": { params: { min_bearing_in: 7 } } } }).filter((f) => f.rule === "struct.bearing_length" && f.elementIds.some((id) => id.startsWith("s501-dt")));
    expect(found.map((f) => f.message).sort()).toEqual([...S501_SEATS].sort());
  });

  it("measures each tee's seat on its girder's ledge: 4 in.", () => {
    const found = structure({ rule_overrides: { "struct.bearing_length": { params: { min_bearing_in: 5 } } } }).filter(inBay);
    expect(found.map((f) => f.message).sort()).toEqual([
      "DT-1 bears 4\" on IT-1 at its start; it needs 5\" (clear span/180, at least 5\")",
      "DT-1 bears 4\" on IT-2 at its end; it needs 5\" (clear span/180, at least 5\")",
      "DT-2 bears 4\" on IT-1 at its start; it needs 5\" (clear span/180, at least 5\")",
      "DT-2 bears 4\" on IT-2 at its end; it needs 5\" (clear span/180, at least 5\")",
    ]);
    for (const f of found) expect(f.elementIds).toEqual(expect.arrayContaining([expect.stringMatching(/^pc-dt-/), expect.stringMatching(/^pc-it-/)]));
  });

  it("keeps both nominal seat dimensions readable on the metric copy of S-601", () => {
    const metric = showcaseInUnits(model, "metric");
    const id = "sheet-s601-precast-bearing";
    const svg = sceneToSvg(buildSheetSceneFor(metric, id, { projectName: "Showcase" })).replace(/\u00a0/g, " ");
    expect(svg).toContain("INCHES [MM]");
    expect(svg).toContain("4 [101.6]");
    expect(svg).toContain("3 [76.2]");
    expect(sheetProof(metric, id, { projectName: "Showcase" }).counts.unit_leak).toBe(0);
  });

  it("keeping EW-1 through New Construction clashes with both tees and the sloped edge beam at midspan", () => {
    const wall = model.elements[SHOWCASE_PRECAST_BAY_IDS.existingWall];
    expect(wall).toMatchObject({ kind: "wall", phaseCreated: "phase-existing", phaseDemolished: "phase-new" });
    // struct.member_clash is what checks.clashes runs for types ["structure"] and ["hard"].
    const check = (m: typeof model) => withModelStatePacks(m, () => {
      const engine = new LintEngine();
      engine.build(m, []);
      return engine.check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "coordination" } })
        .filter((f) => f.rule === "struct.member_clash" && f.elementIds.includes(SHOWCASE_PRECAST_BAY_IDS.existingWall));
    });
    expect(check(model)).toEqual([]);
    // The same wall kept for good: it stands with the tees, and each tee clashes with it.
    const kept = { ...model, elements: { ...model.elements, [wall!.id]: { ...wall!, phaseDemolished: undefined } } } as typeof model;
    const clashes = check(kept).map((f) => f.message).sort();
    expect(clashes).toEqual([
      expect.stringMatching(/^DT-1 and EW-1 overlap .*not a joint$/),
      expect.stringMatching(/^DT-2 and EW-1 overlap .*not a joint$/),
      'E-1 and EW-1 overlap 8", away from either one\'s end: not a joint',
    ]);
  });

  it("prints the bay, its section and the check basis on S-601", () => {
    const svg = sceneToSvg(buildSheetSceneFor(model, "sheet-s601-precast-bearing", { projectName: "Showcase" })).replace(/\u00a0/g, " ");
    expect(svg).toContain("STRUCTURE AGAINST STRUCTURE");
    expect(svg).toContain("EW-1 (DASHED IN THE SECTION) IS DEMOLISHED");
    expect(svg).toContain("TEMPORARY WORK");
    expect(svg).toContain("struct.bearing_length");
    expect(svg).toContain("struct.beam_end_unsupported");
    expect(model.elements[SHOWCASE_PRECAST_BAY_IDS.tees[0]]?.kind).toBe("beam");
  });
});
