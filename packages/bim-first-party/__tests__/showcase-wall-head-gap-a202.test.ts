/**
 * @jest-environment node
 *
 * Showcase A-202: partition heads under the structure above. The junctions
 * check (`wall-top-structure-gap`) reports P-1, 2 in. short of an 8 in. slab,
 * and P-3, 10 in. short of a flat roof built up from Level 2. P-2 (attached
 * to the structure), P-4 (under a 12DT34 tee's flange), P-5 (under a shaft
 * opening) and P-6 (a pony wall) are clear, and nothing else on the strip is
 * reported. The sheet prints the section, the plan and the result.
 */
import { withModelStatePacks } from "@permitzip/bim-kernel/packs";
import { buildSheetSceneFor, lengthText, sceneToSvg, sheetProof, wallHeadStations, type Wall } from "@permitzip/bim-kernel";
import { DEFAULT_LINT_CONFIG, LintEngine } from "@permitzip/bim-lint";
import { createShowcaseDemoModel, showcaseInUnits } from "../src/seed/showcase";
import { WALL_HEAD_GAP_FINDINGS, WALL_HEAD_GAP_IDS, WALL_HEAD_GAP_SHEET } from "../src/seed/showcase-wall-head-gap";

const IN = 25.4;
const model = createShowcaseDemoModel("showcase-a202");
const ids = WALL_HEAD_GAP_IDS;
const strip = new Set<string>([...Object.values(ids.walls), ...Object.values(ids.bearing), ids.slab, ids.shaftSlab, ids.roof, ids.topping, ids.tee]);
const markOf = new Map<string, string>(Object.entries(ids.walls).map(([mark, id]) => [id, mark]));
const wall = (mark: keyof typeof ids.walls): Wall => {
  const el = model.elements[ids.walls[mark]];
  if (el?.kind !== "wall") throw new Error(`Missing ${mark}`);
  return el;
};

describe("Showcase A-202: partition heads under the structure above", () => {
  const found = withModelStatePacks(model, () => {
    const engine = new LintEngine();
    engine.build(model, []);
    return engine.check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "coordination" } });
  });

  it("reports P-1 under the slab and P-3 under the flat roof, and nothing else on the strip", () => {
    const onStrip = found.filter((f) => f.elementIds.some((id) => strip.has(id)));
    expect(onStrip.map((f) => f.rule)).toEqual(WALL_HEAD_GAP_FINDINGS.map(() => "wall-top-structure-gap"));
    expect(onStrip.map((f) => [markOf.get(f.elementIds.find((id) => markOf.has(id)) ?? ""), f.elementIds.find((id) => !markOf.has(id))])).toEqual(
      WALL_HEAD_GAP_FINDINGS.map(([mark, structure]) => [mark, structure]),
    );
    for (const [f, [mark, , gapIn]] of onStrip.map((f, i) => [f, WALL_HEAD_GAP_FINDINGS[i]!] as const)) {
      expect(f.severity).toBe("warning");
      expect(f.message).toMatch(new RegExp(`^Wall ${mark} stops 0'-${gapIn}" short of the underside of (slab S-1|roof R-1) over it`));
      expect(f.message).toContain("Attach its top to the structure above.");
    }
    // A-1077 intentionally leaves one partition 2 in. short. On A-1097 both
    // partitions are 10 ft tall. The 8 in. slab at 12 ft leaves a 16 in. slot
    // above one partition. Its twin under the stair opening has no slab above.
    const elsewhere = found.filter((f) => f.rule === "wall-top-structure-gap" && !f.elementIds.some((id) => strip.has(id)));
    expect(elsewhere).toHaveLength(2);
    for (const [wallId, slabId, gap] of [
      ["showcase-heads-as-drawn", "showcase-heads-slab-l2", "0'-2\""],
      ["a1097-partition-under-floor", "a1097-floor-l2", "1'-4\""],
    ] as const) {
      const finding = elsewhere.find((f) => f.elementIds.includes(wallId));
      expect(finding?.elementIds).toEqual([wallId, slabId].sort());
      expect(finding?.severity).toBe("warning");
      expect(finding?.message).toContain(`Wall ${wallId} stops ${gap} short of the underside of slab ${slabId} over it`);
    }
  });

  it("keeps P-4 out because it is under the tee, not because its slot is out of range", () => {
    const stations = withModelStatePacks(model, () => wallHeadStations(model, wall("P-4")));
    expect(stations.length).toBeGreaterThan(0);
    for (const s of stations) {
      expect(s).toMatchObject({ structureFlat: true, structure: { element: { id: ids.topping } } });
      expect(s.gapMm).toBeCloseTo(7 * IN, 0);
    }
    // P-5 has nothing over it, and P-2's attached top is measured by the bound-wall checks.
    expect(withModelStatePacks(model, () => wallHeadStations(model, wall("P-5")))).toEqual([]);
    expect(withModelStatePacks(model, () => wallHeadStations(model, wall("P-2")))).toEqual([]);
    expect(wall("P-2").placement).toMatchObject({ topSurface: { to: "structure" } });
  });

  it.each(["imperial", "metric"] as const)("prints the measured A-202 gaps and low wall in %s after a unit switch", (units) => {
    const switched = showcaseInUnits(model, units);
    const svg = sceneToSvg(buildSheetSceneFor(switched, WALL_HEAD_GAP_SHEET, { projectName: "Showcase" })).replace(/\u00a0/g, " ").replace(/&quot;/g, '"');
    expect(svg).toContain("PARTITION HEADS UNDER THE STRUCTURE ABOVE");
    expect(svg).toContain(`${lengthText(51, units)} SHORT OF SLAB S-1`);
    expect(svg).toContain(`${lengthText(254, units)} SHORT OF ROOF R-1`);
    expect(svg).toContain(`${lengthText(1067, units)} HIGH`);
    expect(svg).toContain("UNDER THE TEE'S FLANGE");
    const proof = sheetProof(switched, WALL_HEAD_GAP_SHEET, { projectName: "Showcase" });
    expect(proof.counts).toMatchObject({ unit_leak: 0, collision: 0, viewport_overlap: 0, viewport_overhang: 0 });
  });
});
