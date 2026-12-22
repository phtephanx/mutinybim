/**
 * @jest-environment node
 *
 * Showcase S-602: conceptual steel stopped short of its supports reports no
 * bearing length and no connectivity finding, and pulling one end back does.
 */
import { sheetProof } from "@permitzip/bim-kernel";
import { withModelStatePacks } from "@permitzip/bim-kernel/packs";
import { DEFAULT_LINT_CONFIG, LintEngine } from "@permitzip/bim-lint";
import { createShowcaseDemoModel } from "../src/seed/showcase";
import { SHOWCASE_STEEL_BAY_IDS } from "../src/seed/showcase-steel-connectivity";

const model = createShowcaseDemoModel("showcase-steel");
const bay = new Set<string>(Object.values(SHOWCASE_STEEL_BAY_IDS).flat());

function structure(m: typeof model) {
  return withModelStatePacks(m, () => {
    const engine = new LintEngine();
    engine.build(m, []);
    return engine.check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "coordination" } }).filter((f) => f.rule.startsWith("struct.") && f.elementIds.some((id) => bay.has(id)));
  });
}

describe("Showcase S-602: steel analytical connectivity", () => {
  it("reports nothing on the conceptual steel bay", () => {
    expect(model.elements["sheet-s602-steel-connectivity"]).toMatchObject({ kind: "sheet", number: "S-602" });
    expect(sheetProof(model, "sheet-s602-steel-connectivity", { projectName: "Showcase" }).findings).toEqual([]);
    expect(structure(model).map((f) => f.message)).toEqual([]);
  });

  it("reports the filler once its end is pulled back from the girder", () => {
    const filler = model.elements[SHOWCASE_STEEL_BAY_IDS.filler];
    if (filler?.kind !== "beam" || filler.placement?.kind !== "line") throw new Error("The filler beam is missing");
    const end = { x: filler.end.x, y: filler.end.y - 203 };
    const moved = { ...model, elements: { ...model.elements, [filler.id]: { ...filler, end, placement: { ...filler.placement, end } } } };
    expect(structure(moved).map((f) => `${f.rule}: ${f.message}`)).toEqual(["struct.steel_connectivity: SB-1's end stops 9\" from the face of SG-2: its centerline connects to nothing"]);
  });
});
