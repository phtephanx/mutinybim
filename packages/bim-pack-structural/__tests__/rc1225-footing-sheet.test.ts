/**
 * @jest-environment node
 *
 * #1225: the spread footing check as a live calculation block. On the
 * two-bay frame, pad footing F2A carries the B2 reaction: the block reads
 * the footing's plan size and the load path's dead and live load, runs
 * struct.spread_footing, prints every check with its clause, and depends on
 * the whole frame (a beam it never names changes its load), through the
 * kernel's block dependency rows. Without options it says what to add.
 */
import { PackSet, installedFirstPartyPacks, withPackSet } from "@permitzip/bim-pack";
import { renderCalcBlock, type ElementId } from "@permitzip/bim-kernel";
import { SPREAD_FOOTING_SHEET_ID, spreadFooting, spreadFootingInputSchema, structuralLoadPath } from "../src";
import { twoBayFrame } from "./two-bay-frame";

const SET = PackSet.create([...installedFirstPartyPacks()]);
const OPTIONS = { allowable_bearing_psf: 2000, bars_x_size: "#5", bars_x_count: 6 } as const;

describe("rc1225 spread footing calculation block", () => {
  it("reads the footing and its load path, and prints the checks", () => {
    withPackSet(SET, () => {
      const model = twoBayFrame();
      const r = renderCalcBlock(model, { template: SPREAD_FOOTING_SHEET_ID, options: OPTIONS }, "F2A" as ElementId);
      // The same numbers the calc gives for the load path's footing load (5 ft square, 18 in. default thickness, W8 on an 12 in. plate).
      const load = structuralLoadPath(model).footings.find((f) => f.id === "F2A");
      if (!load) throw new Error("F2A carries no load");
      const N = 4448.2216152605;
      const expected = spreadFooting(
        spreadFootingInputSchema.parse({
          width_x_ft: 5, width_y_ft: 5, thickness_in: 18, column_x_in: 8, column_y_in: 8, column_type: "steel_base_plate", base_plate_x_in: 12, base_plate_y_in: 12,
          dead_kip: Math.round(((load.load.dead + load.load.equipment) / N) * 100) / 100, live_kip: Math.round((load.load.live / N) * 100) / 100,
          allowable_bearing_psf: 2000, bars_x: { size: "#5", count: 6 },
        }),
      );
      expect(r.unresolved).toEqual([]);
      expect(r.text).toContain("Footing size, x | 5 | ft | F2A plan size (model)");
      expect(r.text).toContain(`Service soil pressure | ${Math.round(expected.bearingPressurePsf).toLocaleString("en-US")} | psf`);
      expect(r.text).toContain("Section: ACI 318-19 checks");
      // The numbers are the calc's; the status is not a pass: the thickness is the default and no plate is established.
      expect(r.text).toMatch(/Two-way \(punching\) shear \| Vu [\d.]+ kip vs phi Vc [\d.,]+ kip \| [\d.]+ \| INCOMPLETE \| 22\.6\.5\.2, 22\.6\.4\.1/);
      expect(r.text).not.toMatch(/ \| OK \| /);
      expect(r.text).not.toContain("φ");
      expect(r.text).toMatch(/Reference: Not checked, .*A licensed engineer must review this check\./);
      // The whole frame: the beam that delivers the load, and the RTU on another beam.
      for (const id of ["F2A", "C2A", "B2", "B1", "DECK-1", "RTU-1"]) expect(r.dependsOn).toContain(id);
    });
  });

  it("words the checks in SI on a metric model and in US units on an imperial one, with the same utilisation", () => {
    withPackSet(SET, () => {
      const model = twoBayFrame();
      const metric = { ...model, settings: { ...model.settings, unitSystem: "metric" as const } };
      const us = renderCalcBlock(model, { template: SPREAD_FOOTING_SHEET_ID, options: OPTIONS }, "F2A" as ElementId).text;
      const si = renderCalcBlock(metric, { template: SPREAD_FOOTING_SHEET_ID, options: OPTIONS }, "F2A" as ElementId).text;
      const row = (text: string, label: string) => text.split("\n").find((l) => l.startsWith(`${label} |`)) ?? "";
      expect(row(us, "Two-way (punching) shear")).toMatch(/\| Vu [\d.]+ kip vs phi Vc [\d.,]+ kip \| ([\d.]+) \|/);
      expect(row(si, "Two-way (punching) shear")).toMatch(/\| Vu [\d. ]+ kN vs phi Vc [\d. ]+ kN \| ([\d.]+) \|/);
      expect(row(si, "Depth above the bottom bars")).toMatch(/\| \d+ mm vs 152 mm \|/);
      expect(row(si, "Flexure, x direction")).toContain("kN·m");
      // The ratio column is the calc's and does not change with the wording.
      const ratio = (line: string) => line.split(" | ")[2];
      for (const label of ["Two-way (punching) shear", "Flexure, x direction", "Depth above the bottom bars"]) expect(ratio(row(si, label))).toBe(ratio(row(us, label)));
    });
  });

  it("identifies an assumed thickness and follows a pad override without hiding invalid values", () => {
    withPackSet(SET, () => {
      const model = twoBayFrame();
      const pad = model.elements["F2A"];
      if (pad?.kind !== "component") throw new Error("Missing F2A");
      const calc = { template: SPREAD_FOOTING_SHEET_ID, options: OPTIONS };
      expect(renderCalcBlock(model, calc, pad.id).text).toContain("Footing thickness | 18 | in | assumed default");
      const at = (mm: number) => {
        const updated = { ...pad, values: { ...pad.values, "struct.footing_thickness_mm": mm } };
        return renderCalcBlock({ ...model, elements: { ...model.elements, [pad.id]: updated } }, calc, pad.id);
      };
      expect(at(508).text).toContain("Footing thickness | 20 | in | F2A instance");
      expect(at(-3).unresolved).toContain(SPREAD_FOOTING_SHEET_ID);
    });
  });

  it("keeps a pile cap in the load path but refuses a spread footing check on it or an unspecified footing", () => {
    withPackSet(SET, () => {
      const model = twoBayFrame();
      const pad = model.elements["F2A"];
      if (pad?.kind !== "component") throw new Error("Missing F2A");
      for (const classId of ["struct.pile_cap", "struct.footing"]) {
        const changed = { ...model, elements: { ...model.elements, [pad.id]: { ...pad, classId } } };
        expect(structuralLoadPath(changed).footings.find((f) => f.id === pad.id)?.columnIds).toContain("C2A");
        const r = renderCalcBlock(changed, { template: SPREAD_FOOTING_SHEET_ID, options: OPTIONS }, pad.id);
        expect(r.unresolved).toContain(SPREAD_FOOTING_SHEET_ID);
        expect(r.text).toContain("Pick a pad footing");
      }
    });
  });

  it("refuses an eccentric or shared pad and still tracks the columns that could fix it", () => {
    withPackSet(SET, () => {
      const model = twoBayFrame();
      const column = model.elements["C2A"];
      if (column?.kind !== "column" || column.placement?.kind !== "line") throw new Error("Missing C2A");
      const position = { ...column.position, x: column.position.x + 300 };
      const moved = { ...column, position, placement: { ...column.placement, start: position, end: position } };
      for (const shared of [false, true]) {
        const id = shared ? ("second" as ElementId) : column.id;
        const changed = { ...model, elements: { ...model.elements, [id]: { ...moved, id } } };
        const r = renderCalcBlock(changed, { template: SPREAD_FOOTING_SHEET_ID, options: OPTIONS }, "F2A" as ElementId);
        expect(r.unresolved).toContain(SPREAD_FOOTING_SHEET_ID);
        expect(r.text).toMatch(shared ? /more than one column/ : /off centre/);
        expect(r.dependsOn).toContain(id);
      }
    });
  });

  it("does not replace an invalid explicit option with a design assumption", () => {
    withPackSet(SET, () => {
      const model = twoBayFrame();
      const invalid: Record<string, string | number>[] = [{ bars_y_size: "#6" }, { base_plate_x_in: 14 }, { base_plate_x_in: -12, base_plate_y_in: 14 }, { fc_psi: -4000 }, { soil_depth_ft: -1 }];
      for (const extra of invalid) {
        const r = renderCalcBlock(model, { template: SPREAD_FOOTING_SHEET_ID, options: { ...OPTIONS, ...extra } }, "F2A" as ElementId);
        expect(r.unresolved).toContain(SPREAD_FOOTING_SHEET_ID);
      }
    });
  });

  it("says what it needs instead of guessing the soil or the bars", () => {
    withPackSet(SET, () => {
      const model = twoBayFrame();
      expect(renderCalcBlock(model, { template: SPREAD_FOOTING_SHEET_ID }, "F2A" as ElementId).text).toMatch(/allowable soil bearing pressure/);
      expect(renderCalcBlock(model, { template: SPREAD_FOOTING_SHEET_ID, options: { allowable_bearing_psf: 2000 } }, "F2A" as ElementId).text).toMatch(/Give the bottom bars/);
      expect(renderCalcBlock(model, { template: SPREAD_FOOTING_SHEET_ID, options: OPTIONS }, "B2" as ElementId).text).toMatch(/Pick a pad footing/);
    });
  });
});
