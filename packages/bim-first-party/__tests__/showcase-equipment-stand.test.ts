/**
 * @jest-environment node
 *
 * The Showcase's spare water heater (WH-3) stands on an 18 in. stand over the Level 1 slab. The part keeps its slab
 * host and curb height, sits at the slab top plus the curb, and the original water heater is untouched. The stand
 * states how high the unit stands; nothing here says what holds it up.
 */
import { buildSheetSceneFor, sheetProof, spaceOf } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed";

const IN = 25.4;

describe("Showcase equipment stand", () => {
  const model = createShowcaseDemoModel("showcase-equipment-stand");
  const part = (id: string) => {
    const el = model.elements[id];
    if (el?.kind !== "part") throw new Error(`no part ${id}`);
    return el;
  };

  it("stands WH-3 on an 18 in. curb over the Level 1 slab", () => {
    const wh = part("wh-3");
    expect(wh.host).toEqual({ kind: "slab", elementId: "slab-l1-main" });
    expect(wh.curbMm).toBeCloseTo(18 * IN, 1);
    expect(wh.mark).toBe("WH-3");
  });

  it("places the stand in MEP 101 on the equipment side of the wet wall", () => {
    expect(spaceOf(model.elements, part("wh-3").id)?.id).toBe("sp-101");
    expect(spaceOf(model.elements, part("lav-102").id)?.id).toBe("sp-102");
  });

  it("keeps the heater, lavatory and door marks legible on A-105", () => {
    const sheet = "sheet-a105";
    const options = { projectName: "Showcase" };
    const labels = buildSheetSceneFor(model, sheet, options).primitives.flatMap((p) => p.kind === "text" ? [p.text] : []);
    expect(labels).toEqual(expect.arrayContaining(["WH-3", "L-2", "D106"]));
    expect(sheetProof(model, sheet, options).findings.filter((f) => f.kind === "collision")).toEqual([]);
  });

  it("seats it at the slab top plus the curb, above where the slab-level WH-1 sits", () => {
    expect(part("wh-3").offsetMm - part("wh-1").offsetMm).toBeCloseTo(18 * IN, 1);
  });

  it("leaves WH-1 as it was: on the slab with no curb", () => {
    expect(part("wh-1").curbMm).toBeUndefined();
    expect(part("wh-1").host).toBeUndefined();
  });
});
