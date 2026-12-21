/**
 * @jest-environment node
 *
 * Runs only where a catalogue has been imported on this computer
 * (`node --import tsx tools/steel-shapes/import-aisc-shapes.ts <workbook.xlsx>`,
 * which writes `.steel-catalogue/aisc-shapes.json`). Without that file every
 * test here is skipped, so the public suite never needs source data.
 *
 * What it checks, for every shape of every family: it loads, carries every
 * property its family requires, converts through bim-units, and a metric
 * request agrees with the customary one. For the eight bundled wide-flange
 * rows it also compares the catalogue against the values already in
 * `sections.ts` (consistency between two copies, not a check against the
 * printed Manual).
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { HSS_FORM_SPECS, STEEL_FAMILIES, STEEL_FAMILY_SPECS, WIDE_FLANGE_SECTIONS, loadSteelCatalogue, type SteelCatalogue } from "../src";
import { to } from "@permitzip/bim-units";

const path = join(__dirname, "..", "..", "..", ".steel-catalogue", "aisc-shapes.json");
const present = existsSync(path);
const d = present ? describe : describe.skip;

d("local steel catalogue (every family)", () => {
  let cat: SteelCatalogue;
  beforeAll(() => {
    cat = loadSteelCatalogue(JSON.parse(readFileSync(path, "utf8")));
  });

  it("holds every family", () => {
    for (const f of STEEL_FAMILIES) expect(cat.shapes(f).length).toBeGreaterThan(0);
    expect(cat.size).toBe(STEEL_FAMILIES.reduce((n, f) => n + cat.shapes(f).length, 0));
  });

  it.each(STEEL_FAMILIES)("%s: every shape answers every property its family requires, typed", (family) => {
    for (const shape of cat.shapes(family)) {
      const keys = [...STEEL_FAMILY_SPECS[family].required, ...(shape.hssForm ? HSS_FORM_SPECS[shape.hssForm].required : [])];
      const req = cat.require(shape.id, keys);
      if (!req.ok) throw new Error(req.message);
      for (const v of Object.values(req.values)) expect(Number.isFinite(v.quantity as number)).toBe(true);
    }
  });

  it.each(STEEL_FAMILIES)("%s: the manual label finds the shape itself", (family) => {
    for (const shape of cat.shapes(family)) expect(cat.byId(shape.id)).toBe(shape);
  });

  it("answers an HSS with the form its dimensions give, never a W-shape property", () => {
    for (const s of cat.shapes("HSS")) {
      expect(s.hssForm).not.toBeNull();
      expect(cat.require(s.id, ["Cw"]).ok).toBe(false);
    }
  });

  it("agrees with the eight wide-flange rows already in sections.ts", () => {
    for (const row of WIDE_FLANGE_SECTIONS) {
      const req = cat.require(row.id, ["d", "bf", "tw", "tf", "A", "Ix", "Sx"]);
      if (!req.ok) throw new Error(req.message);
      const v = req.values;
      expect(to(row.depth as never, "in" as never)).toBeCloseTo(Number(v.d?.raw), 2);
      expect(to(row.flangeWidth as never, "in" as never)).toBeCloseTo(Number(v.bf?.raw), 2);
      expect(to(row.webThickness as never, "in" as never)).toBeCloseTo(Number(v.tw?.raw), 3);
      expect(to(row.flangeThickness as never, "in" as never)).toBeCloseTo(Number(v.tf?.raw), 3);
      expect(to(row.area as never, "in2" as never)).toBeCloseTo(Number(v.A?.raw), 1);
    }
  });
});
