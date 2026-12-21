/**
 * @jest-environment node
 *
 * Showcase S-603: jet fans hung in a precast garage's double tee troughs.
 * The coordination check tests the 12DT34 tees by their section (flange and
 * stems), so JF-1 in DT-A's trough, JF-2 in the joint trough between the two
 * tees and JF-4 under a stem are clear, and JF-3 across DT-A's east stem is the
 * only hard clash. Before, each tee was a 12 ft x 34 in. box and JF-1, JF-2 and
 * JF-3 all clashed. The sheet prints both views and the result.
 *
 * PC-6, one continuous column, rises through the joint between the tees, and
 * each tee's flange is blocked out round it (`struct.blockouts`): the
 * structure check reads no member clash. Without the blockouts the same
 * column clashes with both tees.
 */
import { withModelStatePacks } from "@permitzip/bim-kernel/packs";
import { buildSheetSceneFor, executeCommand, sceneToSvg, sheetProof, withUpgradePolicy, type ModelState } from "@permitzip/bim-kernel";
import { BLOCKOUTS_KEY } from "@permitzip/bim-pack-structural";
import { DEFAULT_LINT_CONFIG, LintEngine } from "@permitzip/bim-lint";
import { createShowcaseDemoModel } from "../src/seed/showcase";
import { DOUBLE_TEE_JOINT_COLUMN, DOUBLE_TEE_TROUGH_CLASHES, DOUBLE_TEE_TROUGH_IDS, DOUBLE_TEE_TROUGH_SHEET } from "../src/seed/showcase-double-tee-trough";

const model = createShowcaseDemoModel("showcase-s603");
const mark = new Map<string, string>([...Object.entries(DOUBLE_TEE_TROUGH_IDS.tees), ...Object.entries(DOUBLE_TEE_TROUGH_IDS.walls), ...Object.entries(DOUBLE_TEE_TROUGH_IDS.fans)].map(([m, id]) => [id, m]));

describe("Showcase S-603: jet fans in double tee troughs", () => {
  it("reports JF-3 across a stem as the only clash of the bay", () => {
    const found = withModelStatePacks(model, () => {
      const engine = new LintEngine();
      engine.build(model, []);
      return engine.check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "coordination" } });
    }).filter((f) => f.elementIds.some((id) => mark.has(id)));
    expect(found.map((f) => [f.rule, ...f.elementIds.map((id) => mark.get(id) ?? id).sort()])).toEqual(DOUBLE_TEE_TROUGH_CLASHES.map(([a, b]) => ["clash-hard", a, b]));
    expect(found[0]?.severity).toBe("error");
    // The fan straddles the whole stem. Moving it by the stem width still leaves a clash.
    expect(found[0]?.message).toContain("intersects the section");
    expect(found[0]?.fix?.hint).toContain("clear of every piece");
    expect(found[0]?.fix?.hint).not.toMatch(/by at least|[0-9]/);
  });

  it("reads PC-6 through the blocked-out tees' joint as no member clash, and through whole tees as two", () => {
    const structure = (m: ModelState) => withModelStatePacks(m, () => {
      const engine = new LintEngine();
      engine.build(m, []);
      return engine.check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "coordination" } });
    }).filter((f) => f.elementIds.includes(DOUBLE_TEE_TROUGH_IDS.column)).map((f) => [f.rule, ...f.elementIds.map((id) => mark.get(id) ?? id).sort()]);
    expect(model.elements[DOUBLE_TEE_TROUGH_IDS.column]).toMatchObject({ kind: "column", classId: "struct.column_precast" });
    for (const [tee, side] of [["DT-A", "right"], ["DT-B", "left"]] as const) {
      const stored = JSON.parse(String((model.elements[DOUBLE_TEE_TROUGH_IDS.tees[tee]] as { values?: Record<string, unknown> }).values?.[BLOCKOUTS_KEY]));
      expect(stored).toEqual([{ along: DOUBLE_TEE_JOINT_COLUMN.alongFt * 304.8, side, length: 508, depth: 254 }]);
    }
    expect(structure(model)).toEqual([]);
    const res = withUpgradePolicy(() => true, () => executeCommand(model, { type: "set_element_values", elementIds: Object.values(DOUBLE_TEE_TROUGH_IDS.tees), values: { [BLOCKOUTS_KEY]: null } }));
    if (!res.ok) throw new Error(res.error.message);
    expect(structure(res.model)).toEqual([
      ["struct.member_clash", "DT-A", DOUBLE_TEE_TROUGH_IDS.column],
      ["struct.member_clash", "DT-B", DOUBLE_TEE_TROUGH_IDS.column],
    ]);
  });

  it("draws the tees by their catalogue section", () => {
    for (const id of Object.values(DOUBLE_TEE_TROUGH_IDS.tees)) {
      expect(model.elements[id]).toMatchObject({ kind: "beam", classId: "struct.beam_precast", values: expect.objectContaining({ "struct.section": "12DT34" }) });
    }
  });

  it("prints the section, the plan and the result on S-603", () => {
    const svg = sceneToSvg(buildSheetSceneFor(model, DOUBLE_TEE_TROUGH_SHEET, { projectName: "Showcase" })).replace(/\u00a0/g, " ");
    expect(svg).toContain("JET FANS IN DOUBLE TEE TROUGHS");
    expect(svg).toContain("ACROSS DT-A'S EAST STEM");
    expect(svg).toContain("HARD CLASH");
    expect(svg).toContain("PRECASTER");
    expect(svg).toContain("BLOCKED OUT 20");
    expect(svg).toContain("PC-6 JOINT BLOCKOUT PLAN");
    expect(svg).toContain("ENLARGED PLAN 3");
    const proof = sheetProof(model, DOUBLE_TEE_TROUGH_SHEET, { projectName: "Showcase" });
    expect(proof.counts).toMatchObject({ unit_leak: 0 });
  });
});
