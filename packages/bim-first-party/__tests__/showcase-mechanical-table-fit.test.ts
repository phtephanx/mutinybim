/** @jest-environment node */
import { blockHashInput, buildSheetSceneFor, executeCommand, renderFieldBlock } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel, showcaseInUnits } from "../src/seed";

describe("Showcase mechanical schedules fit on the printed sheets", () => {
  const showcase = createShowcaseDemoModel("showcase-mechanical-table-fit");

  it("tracks the second RTU-1 zone that the Level 1 block names and reprints its new name", () => {
    const item = showcase.elements["blk-m301-zone-air"];
    if (item?.kind !== "drawing_item" || !item.block) throw new Error("Missing M-301 air balance");
    const before = renderFieldBlock(showcase, item.block);
    expect(before.text).toContain("RTU-1 Level 2 Thermal & Vent Zone");
    expect(before.dependsOn).toContain("zone-vent-rtu1");
    expect(before.dependsOn).not.toContain("zone-thermal-dc-hall1");
    const renamed = executeCommand(showcase, { type: "edit_zone", zoneId: "zone-vent-rtu1", name: "Upper Studio" });
    if (!renamed.ok) throw new Error(renamed.error.message);
    const after = renderFieldBlock(renamed.model, item.block);
    expect(after.text).toContain("Upper Studio");
    expect(after.text).not.toContain("RTU-1 Level 2 Thermal & Vent Zone");
    expect(blockHashInput(after)).not.toBe(blockHashInput(before));
    const scene = buildSheetSceneFor(renamed.model, "sheet-m301", { projectName: "Showcase" });
    const printed = scene.primitives.flatMap((p) => p.kind === "text" ? [p.text] : []).join(" ");
    expect(printed).toContain("Upper Studio");
  });

  for (const units of ["imperial", "metric"] as const) {
    const model = showcaseInUnits(showcase, units);

    it(`M-301 keeps the full loads summary above the coil schedule and both clear of ventilation in ${units}`, () => {
      // Use the expanded tables on the PDF scene, including wrapped rows and footnotes.
      const scene = buildSheetSceneFor(model, "sheet-m301", { projectName: "Showcase" });
      if (units === "metric") {
        const printed = scene.primitives.flatMap((p) => p.kind === "text" ? [p.text] : []).join(" ");
        for (const symbol of ["(kW)", "(m²)", "(L/s)", "(g/kg)", "(kJ/kg)"]) expect(printed).toContain(symbol);
        expect(printed).not.toMatch(/\((?:KW|M²|L\/S|G\/KG|KJ\/KG)\)/);
      }
      const loads = scene.itemBounds?.["blk-m301-loads"];
      const coil = scene.itemBounds?.["blk-m301-psych"];
      const vent = scene.itemBounds?.["blk-m301-vent"];
      const balance = scene.itemBounds?.["blk-m301-zone-air"];
      if (!loads || !coil || !vent || !balance) throw new Error("Missing M-301 schedule bounds");
      expect(vent.y + vent.h).toBeLessThan(balance.y);
      expect(balance.y + balance.h).toBeLessThan(scene.paper.y);
      expect(coil.x + coil.w).toBeLessThan(balance.x);
      const text = scene.primitives.flatMap((p) => p.kind === "text" ? [p.text] : []).join(" ");
      expect(text).toContain("ZONE AIR BALANCE");
      expect(text).toContain(units === "metric" ? "+189" : "+400");
      expect(loads.y + loads.h).toBeLessThan(coil.y);
      expect(loads.x + loads.w).toBeLessThan(vent.x);
      expect(coil.x + coil.w).toBeLessThan(vent.x);
      expect(Math.max(coil.y + coil.h, vent.y + vent.h)).toBeLessThan(scene.paper.y);
    });

    it(`M-303 keeps the envelope schedule above the load assumptions in ${units}`, () => {
      const scene = buildSheetSceneFor(model, "sheet-m303", { projectName: "Showcase" });
      const envelope = scene.itemBounds?.["blk-m303-envelope"];
      const assumptions = scene.itemBounds?.["blk-m303-assumptions"];
      if (!envelope || !assumptions) throw new Error("Missing M-303 schedule bounds");
      expect(envelope.y + envelope.h).toBeLessThan(assumptions.y);
      expect(assumptions.y + assumptions.h).toBeLessThan(scene.paper.y);
    });
  }
});
