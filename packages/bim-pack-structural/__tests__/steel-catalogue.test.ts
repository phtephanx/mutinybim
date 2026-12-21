/**
 * @jest-environment node
 *
 * The steel shapes catalogue: typed records for every shape family, the
 * importer that checks a shapes table row by row, and the gated property
 * request a strength check will make. Public tests use only invented shapes
 * (`fixtures/synthetic-steel-shapes.ts`); a run against a real workbook is a
 * local step (`tools/steel-shapes`).
 */
import { to, type InUnit, type Quantity } from "@permitzip/bim-units";
import {
  HSS_FORM_SPECS,
  STEEL_FAMILIES,
  STEEL_FAMILY_SPECS,
  STEEL_PROPERTY_DEFS,
  SteelCatalogue,
  steelCatalogueFileSchema,
  importSteelShapes,
  loadSteelCatalogue,
  recordSteelPropertyVerification,
  normalizeDesignation,
  parseDoubleAngle,
  propertyKindOf,
  sectionById,
  memberSectionById,
  precastSectionById,
  WIDE_FLANGE_SECTIONS,
  type ImportResult,
  type ShapesTable,
} from "../src";
import { SYNTH_HEADERS, SYNTH_SHAPES, synthRow, synthTable, type SynthShape } from "./fixtures/synthetic-steel-shapes";

const SOURCE = { publication: "Synthetic shapes", release: "v0.0", consistentWith: "no printed reference" };
const run = (table: ShapesTable = synthTable()): ImportResult => importSteelShapes(table, { source: SOURCE });
const catalogue = (): SteelCatalogue => {
  const r = run();
  if (!r.file) throw new Error(JSON.stringify(r.problems.slice(0, 5)));
  return loadSteelCatalogue(r.file);
};
const errors = (r: ImportResult) => r.problems.filter((p) => p.severity === "error");
const withRow = (shape: SynthShape, edit: (cells: (string | undefined)[]) => void): ShapesTable => {
  const cells = synthRow(shape);
  edit(cells);
  return { headers: SYNTH_HEADERS, rows: [cells], firstRowNumber: 2 };
};
const col = (header: string, block: 1 | 2 = 1) => (block === 1 ? 4 : 4 + STEEL_PROPERTY_DEFS.length + 2) + STEEL_PROPERTY_DEFS.findIndex((d) => d.header === header);
const W1 = SYNTH_SHAPES[0] as SynthShape;

describe("import: row reconciliation and families", () => {
  const r = run();
  it("imports every row of the synthetic table with no problem", () => {
    expect(r.problems).toEqual([]);
    expect(r.summary.recordCount).toBe(SYNTH_SHAPES.length);
    expect(r.file?.shapes).toHaveLength(SYNTH_SHAPES.length);
  });
  it("covers all thirteen source type codes", () => {
    expect(Object.keys(r.summary.byFamily).sort()).toEqual([...STEEL_FAMILIES].sort());
    for (const f of STEEL_FAMILIES) expect(r.summary.byFamily[f]).toBeGreaterThan(0);
  });
  it("reports blank rows rather than importing them", () => {
    const table = synthTable(SYNTH_SHAPES, [[], [undefined, " "]]);
    const out = run(table);
    expect(out.summary.blankRows).toBe(2);
    expect(out.summary.recordCount).toBe(SYNTH_SHAPES.length);
  });
  it("reports unique designations in each naming system", () => {
    expect(r.summary.uniqueManualDesignations).toBe(SYNTH_SHAPES.length);
    expect(r.summary.uniqueEdiDesignations).toBe(SYNTH_SHAPES.length);
    expect(r.summary.uniqueMetricDesignations).toBe(SYNTH_SHAPES.length);
  });
  it("is deterministic: the same table gives the same file, byte for byte", () => {
    expect(JSON.stringify(run().file)).toBe(JSON.stringify(run().file));
  });
});

describe("import: refusals (nothing skipped silently)", () => {
  it("refuses a header that is not in the glossary", () => {
    const t = synthTable();
    const out = run({ ...t, headers: t.headers.map((h, i) => (i === 10 ? "Mystery" : h)) });
    expect(out.file).toBeNull();
    expect(errors(out).map((p) => p.code)).toEqual(expect.arrayContaining(["header_unknown", "header_missing"]));
  });
  it("refuses a missing metric block", () => {
    const out = run({ headers: SYNTH_HEADERS.slice(0, 40), rows: [] });
    expect(out.file).toBeNull();
    expect(errors(out)[0]?.code).toBe("header_layout");
  });
  it("refuses an unknown type code", () => {
    const out = run(withRow(W1, (c) => { c[0] = "ZZ"; }));
    expect(errors(out)[0]).toMatchObject({ code: "family_unknown", row: 2 });
  });
  it("refuses a blank cell (the source marks 'does not apply' with an en dash, so blank is damage)", () => {
    const out = run(withRow(W1, (c) => { c[col("Ix")] = undefined; }));
    expect(out.file).toBeNull();
    expect(errors(out)[0]).toMatchObject({ code: "cell_blank", designation: "W99X1" });
  });
  it("refuses a value that is not a number", () => {
    const out = run(withRow(W1, (c) => { c[col("Ix")] = "n/a"; c[col("Ix", 2)] = "n/a"; }));
    expect(errors(out)[0]?.code).toBe("cell_not_numeric");
  });
  it("refuses a cell that is an en dash in one block and a number in the other", () => {
    const out = run(withRow(W1, (c) => { c[col("Ix", 2)] = "–"; }));
    expect(errors(out)[0]?.code).toBe("block_mismatch");
  });
  it("refuses a required property that does not apply (never fills in a zero)", () => {
    const out = run(withRow(W1, (c) => { c[col("Cw")] = "–"; c[col("Cw", 2)] = "–"; }));
    expect(errors(out)[0]).toMatchObject({ code: "property_missing" });
    expect(errors(out)[0]?.message).toContain("Cw");
  });
  it("refuses a property the family does not use", () => {
    const out = run(withRow(W1, (c) => { c[col("tan(α)")] = "0.5"; c[col("tan(α)", 2)] = "0.5"; }));
    expect(errors(out)[0]).toMatchObject({ code: "property_unexpected" });
  });
  it("refuses a duplicate designation", () => {
    const t = synthTable([W1, W1]);
    expect(errors(run(t)).map((p) => p.code)).toContain("designation_duplicate");
  });
  it("refuses a malformed double-angle designation and a bad orientation suffix", () => {
    const bad = SYNTH_SHAPES.find((s) => s.manual === "2L4X3X1/4LLBB") as SynthShape;
    expect(errors(run(synthTable([{ ...bad, manual: "2L4X3X1/4", edi: "2L4X3X.250", metricManual: "2L102X76X6.4", metricEdi: "2L102X76X6.4" }]))).map((p) => p.code)).toContain("double_angle_designation");
  });
  it("refuses customary and metric angle labels with different orientations", () => {
    const llbb = SYNTH_SHAPES.find((s) => s.manual === "2L4X3X1/4LLBB") as SynthShape;
    const out = run(synthTable([{ ...llbb, metricManual: "2L102X76X6.4SLBB", metricEdi: "2L102X76X6.4SLBB" }]));
    expect(errors(out).some((p) => p.code === "angle_orientation" && p.message.includes("SLBB"))).toBe(true);
  });
  it.each([
    ["leg", "2L105X76X6.4LLBB"],
    ["thickness", "2L102X76X8LLBB"],
  ])("refuses customary and metric angle labels with different %s", (_name, metricManual) => {
    const llbb = SYNTH_SHAPES.find((s) => s.manual === "2L4X3X1/4LLBB") as SynthShape;
    const out = run(synthTable([{ ...llbb, metricManual, metricEdi: metricManual }]));
    expect(errors(out).map((p) => p.code)).toContain("angle_designation_mismatch");
  });
  it("refuses customary and metric angle labels with different back-to-back spacing", () => {
    const spaced = SYNTH_SHAPES.find((s) => s.manual === "2L4X3X1/4X3/8LLBB") as SynthShape;
    const out = run(synthTable([{ ...spaced, metricManual: "2L102X76X6.4X12.7LLBB", metricEdi: "2L102X76X6.4X12.7LLBB" }]));
    const mismatch = errors(out).find((p) => p.code === "angle_designation_mismatch" && p.message.includes("spacing"));
    // Preserve the workbook's fractional spacing and both source designations.
    expect(mismatch?.message).toContain("2L4X3X1/4X3/8LLBB");
    expect(mismatch?.message).toContain("2L102X76X6.4X12.7LLBB");
  });
  it.each([
    ["d", "3.25"],
    ["b", "4.25"],
    ["t", "0.31"],
  ])("refuses a customary tabulated angle %s that conflicts with its designation", (key, value) => {
    const angle = SYNTH_SHAPES.find((s) => s.manual === "L4X3X1/4") as SynthShape;
    const out = run(withRow(angle, (cells) => { cells[col(key)] = value; }));
    expect(errors(out).some((p) => p.code === "angle_tabulated_dimension" && p.message.includes(` ${key} dimension`))).toBe(true);
    expect(out.file).toBeNull();
  });
  it("accepts rounded customary/metric angle designations and their family-specific tabulated dimensions", () => {
    const out = run();
    expect(errors(out)).toEqual([]);
    expect(out.problems).toEqual([]);
    expect(out.summary.doubleAngleConfigurations).toEqual({ equal_legs: 2, long_legs_back_to_back: 2, short_legs_back_to_back: 1 });
  });
  it.each([
    ["equal legs", "2L4X4X1/4", "d", "4", "b", "4"],
    ["LLBB", "2L4X3X1/4LLBB", "d", "4", "b", "3"],
    ["SLBB", "2L4X3X1/4SLBB", "d", "3", "b", "4"],
    ["spaced LLBB", "2L4X3X1/4X3/8LLBB", "d", "4", "b", "3"],
  ])("matches AISC d/b conventions for %s without adding spacing or doubling legs", (_label, designation, dKey, d, bKey, b) => {
    const shape = SYNTH_SHAPES.find((s) => s.manual === designation) as SynthShape;
    const out = run(synthTable([shape]));
    expect(out.problems).toEqual([]);
    expect(out.file?.shapes[0]?.values).toMatchObject({ [dKey]: d, [bKey]: b });
  });
  it("accepts the AISC metric nominal 9 mm designation for 3/8 in spacing", () => {
    const shape = SYNTH_SHAPES.find((s) => s.manual === "2L4X3X1/4X3/8LLBB") as SynthShape;
    expect(shape.metricManual).toContain("X9LLBB");
    const out = run(synthTable([shape]));
    expect(out.problems).toEqual([]);
    expect(out.file?.shapes[0]?.values).toMatchObject({ d: "4", b: "3" });
  });
  it("accepts printed single-angle thickness and checks the metric block against that printed value", () => {
    const base = SYNTH_SHAPES.find((s) => s.manual === "L4X4X1/4") as SynthShape;
    const shape: SynthShape = {
      ...base,
      manual: "L6X6X1-1/8",
      edi: "L6X6X1.125",
      metricManual: "L152X152X28.6",
      metricEdi: "L152X152X28.6",
      values: { d: 6, b: 6, t: 1.13 },
    };
    const out = run(synthTable([shape]));
    expect(out.problems).toEqual([]);
    expect(out.file?.shapes[0]?.values.t).toBe("1.13");
    expect(out.file?.shapes[0]?.metricValues.t).toBe("28.7");
  });
  it.each([
    ["LLBB", "2L4X3X1/4LLBB", { d: 3, b: 4 }],
    ["SLBB", "2L4X3X1/4SLBB", { d: 4, b: 3 }],
  ])("rejects d/b values inconsistent with %s orientation", (_orientation, designation, dimensions) => {
    const base = SYNTH_SHAPES.find((s) => s.manual === designation) as SynthShape;
    const out = run(synthTable([{ ...base, values: { ...base.values, ...dimensions } }]));
    expect(errors(out).filter((p) => p.code === "angle_tabulated_dimension").map((p) => p.message)).toEqual(
      expect.arrayContaining([expect.stringContaining("d dimension"), expect.stringContaining("b dimension")]),
    );
    expect(out.file).toBeNull();
  });
  it("refuses an HSS that is neither round nor rectangular", () => {
    const hss = SYNTH_SHAPES.find((s) => s.manual === "HSS99X55X1/4") as SynthShape;
    const out = run(withRow(hss, (c) => { c[col("OD")] = "5"; c[col("OD", 2)] = "127"; }));
    expect(errors(out).map((p) => p.code)).toContain("hss_form");
  });
  it("refuses a rectangular HSS whose Ht is shorter than B", () => {
    const hss = SYNTH_SHAPES.find((s) => s.manual === "HSS99X55X1/4") as SynthShape;
    const out = run(synthTable([{ ...hss, values: { Ht: 3, B: 6, h: 2, b: 5 } }]));
    expect(errors(out).map((p) => p.message).join(" ")).toContain("longer wall");
  });
});

describe("import: US and metric are one shape", () => {
  it("compares the metric block against the converted customary block and counts agreement", () => {
    const r = run();
    expect(r.summary.metricAgainstCustomary.compared).toBeGreaterThan(500);
    expect(r.summary.metricAgainstCustomary.outsideRounding).toBe(0);
  });
  it("warns, and does not refuse, when the blocks disagree beyond printing precision", () => {
    const out = run(withRow(W1, (c) => { c[col("Ix", 2)] = "99999"; }));
    expect(out.file).not.toBeNull();
    expect(out.problems.find((p) => p.code === "metric_differs")?.message).toContain("Ix");
    expect(out.summary.metricAgainstCustomary.outsideRounding).toBe(1);
  });
  it("converts every metric unit through @permitzip/bim-units (warping constant in mm⁶ included)", () => {
    const cat = catalogue();
    const cw = cat.value("W99X1", "Cw");
    expect(cw?.unit).toBe("in6");
    expect(to(cw!.quantity as never, "mm6" as never)).toBeCloseTo(Number(cw!.raw) * 25.4 ** 6, -3);
    const ix = cat.value("W99X1", "Ix");
    expect(cat.valueIn("W99X1", "Ix", "cm4")).toBeCloseTo(Number(ix!.raw) * 2.54 ** 4, 6);
  });
  it("records metric text beside, not instead of, the customary value", () => {
    const cat = catalogue();
    expect(cat.metricRaw("W99X1", "Ix")).toMatchObject({ unit: "mm4", scale: 1e6 });
    expect(cat.size).toBe(SYNTH_SHAPES.length);
  });
  it("checks tabulated identities and reports them", () => {
    const r = run();
    expect(r.summary.identities["Ix = A·rx²"]?.compared).toBeGreaterThan(0);
    expect(r.summary.identities["ho = d − tf"]?.outsideRounding).toBe(0);
    const off = run(withRow(W1, (c) => { c[col("Ix")] = "9"; c[col("Ix", 2)] = String(Number((9 * 416231.426).toPrecision(3)) / 1e6); }));
    expect(off.problems.some((p) => p.code === "identity_differs")).toBe(true);
  });
});

describe("property typing", () => {
  it("keeps a property's quantity kind and requested unit in the TypeScript API", () => {
    const cat = catalogue();
    const areaValue = cat.value("W99X1", "A");
    if (!areaValue) throw new Error("Synthetic area was not imported.");

    const area: Quantity<"area"> = areaValue.quantity;
    expect(to(area, "in2")).toBeCloseTo(Number(areaValue.raw), 6);

    const squareFeet: InUnit<"ft2"> = cat.valueIn("W99X1", "A", "ft2")!;
    expect(squareFeet).toBeCloseTo(Number(areaValue.raw) / 144, 8);

    if (false) {
      // These are compile-time regressions. The false branch keeps the intentionally invalid calls out of runtime.
      // @ts-expect-error Area must never be assignable to a moment.
      const moment: Quantity<"moment"> = areaValue.quantity;
      // @ts-expect-error A square-inch result must retain its requested unit brand.
      const mislabeled: InUnit<"ft2"> = cat.valueIn("W99X1", "A", "in2")!;
      // @ts-expect-error An area conversion cannot request a moment unit.
      cat.valueIn("W99X1", "A", "kip.ft");
      void moment;
      void mislabeled;
    }
  });

  it("gives every property a unit kind that bim-units knows", () => {
    for (const d of STEEL_PROPERTY_DEFS) expect(propertyKindOf(d.key)).toBe(d.kind);
  });
  it("maps lengths, areas, moduli, second moments and the warping constant to distinct kinds", () => {
    const kinds = Object.fromEntries(STEEL_PROPERTY_DEFS.map((d) => [d.key, d.kind]));
    expect(kinds).toMatchObject({ A: "area", d: "length", Ix: "second_moment_of_area", Sx: "section_modulus", Cw: "warping_constant", W: "line_load", bf_2tf: "ratio", H: "dimensionless" });
  });
  it("lists only properties a family may carry, and HSS forms add their own", () => {
    for (const f of STEEL_FAMILIES) expect(STEEL_FAMILY_SPECS[f].required.length).toBeGreaterThan(5);
    expect(HSS_FORM_SPECS.round.required).toContain("OD");
    expect(HSS_FORM_SPECS.rectangular.required).not.toContain("OD");
  });
  it("preserves the source's precision as text", () => {
    const cat = catalogue();
    expect(cat.value("W99X1", "d")?.raw).toBe(synthRow(W1)[col("d")]);
    expect(cat.value("W99X1", "Ix")?.raw).toBe(synthRow(W1)[col("Ix")]);
  });
});

describe("designations and aliases", () => {
  it("normalises case, spacing and the multiplication sign", () => {
    for (const s of ["w99x1", " W99 X 1", "W99×1", "W99x1 "]) expect(normalizeDesignation(s)).toBe("W99X1");
  });
  it("finds a shape by manual label, EDI name, or either metric name", () => {
    const cat = catalogue();
    for (const name of ["HSS99X55X1/4", "hss99x55x.250", "HSS2500X1400X6.4"]) {
      const f = cat.find(name);
      expect(f.ok && f.shape.id).toBe("HSS99X55X1/4");
    }
  });
  it("answers not_found rather than guessing", () => {
    const f = catalogue().find("W99X3");
    expect(f).toMatchObject({ ok: false, reason: "not_found" });
  });
  it("refuses an alias two shapes answer to and names both", () => {
    const a = SYNTH_SHAPES.find((s) => s.type === "PIPE") as SynthShape;
    const b: SynthShape = { ...a, manual: "Pipe98STD", edi: "Pipe99STD", metricManual: "Pipe2400STD", metricEdi: "Pipe2400STD" };
    const out = run(synthTable([a, b]));
    expect(out.summary.ambiguousAliases.map((x) => x.alias)).toEqual(["PIPE99STD"]);
    const cat = loadSteelCatalogue(out.file!);
    const f = cat.find("Pipe99STD");
    // "Pipe99STD" is one shape's manual label and another's EDI name: the manual label wins.
    expect(f).toMatchObject({ ok: true });
    expect(f.ok && f.shape.id).toBe("Pipe99STD");
    expect(cat.aliasesOf("Pipe99STD")).toEqual(["Pipe98STD", "Pipe99STD"]);
    // An alias that is nobody's manual label and two shapes' other names is refused.
    const c = SYNTH_SHAPES.find((s) => s.type === "PIPE") as SynthShape;
    const two = run(synthTable([{ ...c, manual: "Pipe97STD", edi: "PipeSHARED", metricManual: "Pipe2300STD", metricEdi: "Pipe2300STD" }, { ...c, manual: "Pipe96STD", edi: "PIPEshared", metricManual: "Pipe2200STD", metricEdi: "Pipe2200STD" }]));
    expect(loadSteelCatalogue(two.file!).find("pipeshared")).toMatchObject({ ok: false, reason: "ambiguous", candidates: ["Pipe96STD", "Pipe97STD"] });
    expect(two.summary.ambiguousAliases.map((x) => x.alias)).toEqual(["PIPESHARED"]);
  });
});

describe("double angles", () => {
  it("reads legs, thickness, spacing and orientation from the designation", () => {
    expect(parseDoubleAngle("2L4X4X1/4")).toMatchObject({ configuration: "equal_legs", spacingIn: 0, spacingStated: false });
    expect(parseDoubleAngle("2L4X4X1/4X3/8")).toMatchObject({ configuration: "equal_legs", spacingIn: 0.375, spacingStated: true });
    expect(parseDoubleAngle("2L8X6X1-1/8X3/4LLBB")).toMatchObject({ configuration: "long_legs_back_to_back", leg1In: 8, leg2In: 6, thicknessIn: 1.125, spacingIn: 0.75 });
    expect(parseDoubleAngle("2L2-1/2X1-1/2X3/16X3/8SLBB")).toMatchObject({ configuration: "short_legs_back_to_back", leg1In: 2.5, leg2In: 1.5 });
  });
  it("rejects unequal legs without an orientation, and equal legs with one", () => {
    expect(parseDoubleAngle("2L8X6X1")).toBeNull();
    expect(parseDoubleAngle("2L4X4X1/4LLBB")).toBeNull();
    expect(parseDoubleAngle("L4X4X1/4")).toBeNull();
  });
  it("keeps two configurations of the same angles as two shapes", () => {
    const cat = catalogue();
    const l = cat.find("2L4X3X1/4LLBB");
    const s = cat.find("2L4X3X1/4SLBB");
    expect(l.ok && s.ok).toBe(true);
    if (l.ok && s.ok) {
      expect(l.shape.id).not.toBe(s.shape.id);
      expect(l.shape.doubleAngle?.configuration).toBe("long_legs_back_to_back");
      expect(s.shape.doubleAngle?.configuration).toBe("short_legs_back_to_back");
    }
    const spaced = cat.find("2L4X4X1/4X3/8");
    expect(spaced.ok && spaced.shape.doubleAngle?.spacingIn).toBe(0.375);
  });
  it("counts configurations in the import summary", () => {
    expect(run().summary.doubleAngleConfigurations).toEqual({ equal_legs: 2, long_legs_back_to_back: 2, short_legs_back_to_back: 1 });
  });
});

describe("HSS forms", () => {
  it("tells rectangular, square and round apart from the dimensions the row carries", () => {
    const cat = catalogue();
    expect(cat.byId("HSS99X55X1/4")?.hssForm).toBe("rectangular");
    expect(cat.byId("HSS99X99X1/4")?.hssForm).toBe("square");
    expect(cat.byId("HSS99.000X0.250")?.hssForm).toBe("round");
    expect(run().summary.hssForms).toEqual({ rectangular: 1, square: 1, round: 1 });
  });
  it("refuses a round-only property on a rectangular HSS, naming why", () => {
    const req = catalogue().require("HSS99X55X1/4", ["OD"]);
    expect(req.ok).toBe(false);
    if (!req.ok) expect(req.refusals[0]).toMatchObject({ key: "OD", reason: "not_applicable" });
  });
  it("gives a round HSS an outside diameter and no depth", () => {
    const cat = catalogue();
    expect(cat.require("HSS99.000X0.250", ["OD", "D_t"]).ok).toBe(true);
    const r = cat.require("HSS99.000X0.250", ["Ht"]);
    expect(r.ok).toBe(false);
  });
});

describe("gated property requests", () => {
  const cat = catalogue();
  it("returns typed values when every property is present", () => {
    const req = cat.require("W99X1", ["d", "tf", "Zx", "Cw"]);
    expect(req.ok).toBe(true);
    if (req.ok) {
      expect(Object.keys(req.values)).toEqual(["d", "tf", "Zx", "Cw"]);
      expect(req.values.Zx?.unit).toBe("in3");
      expect(req.values.Zx?.source).toContain("Synthetic shapes v0.0");
    }
  });
  it("refuses with each missing property named, never a zero", () => {
    const req = cat.require("C99X1", ["Ix", "tan_alpha", "k1", "nonsense"]);
    expect(req.ok).toBe(false);
    if (!req.ok) {
      expect(req.refusals.map((r) => [r.key, r.reason])).toEqual([["tan_alpha", "not_applicable"], ["k1", "not_applicable"], ["nonsense", "unknown_property"]]);
      expect(req.message).toContain("C99X1");
    }
  });
  it("says 'not tabulated' for an optional property this row does not carry", () => {
    const req = cat.require("W99X1", ["WGo"]);
    expect(req.ok).toBe(false);
    if (!req.ok) expect(req.refusals[0]?.reason).toBe("not_tabulated");
    expect(cat.require("W99X2", ["WGo"]).ok).toBe(true);
  });
  it("distinguishes an unknown shape from a refused property", () => {
    const req = cat.require("W1X1", ["d"]);
    expect(req).toMatchObject({ ok: false, shape: null });
  });
  it("requires property-specific evidence and does not let one property authorize another", () => {
    const unverified = cat.require("W99X1", ["d"], { verified: true });
    expect(unverified.ok).toBe(false);
    if (!unverified.ok) expect(unverified.refusals[0]?.reason).toBe("unverified");
    expect(cat.require("W99X1", ["d"]).ok).toBe(true);
    const sourceFile = run().file!;
    const reviewedFile = recordSteelPropertyVerification(sourceFile, "W99X1", "d", {
      method: "printed_reference",
      reference: "Synthetic reference, test only",
      location: "W99X1 row, d column",
      checkedBy: "Synthetic test reviewer",
      checkedAt: "2026-01-01T00:00:00.000Z",
      note: "Invented values; not engineering data.",
    });
    const reviewed = loadSteelCatalogue(reviewedFile);
    const ok = reviewed.require("W99X1", ["d"], { verified: true });
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.values.d?.verified).toBe(true);
    expect(reviewed.require("W99X1", ["A"], { verified: true })).toMatchObject({ ok: false, refusals: [{ reason: "unverified" }] });
    expect(reviewed.value("W99X1", "A")?.verified).toBe(false);
    expect(reviewed.value("W99X1", "d")?.raw).toBe(sourceFile.shapes.find((shape) => shape.manual === "W99X1")?.values.d);
  });
  it("migrates legacy catalogue-wide attestations as notes without authorizing properties", () => {
    const current = run().file!;
    const legacy = {
      format: current.format,
      version: 1,
      source: current.source,
      verification: { state: "attested", note: "Legacy whole-catalogue note" },
      shapes: current.shapes.map((shape) => {
        const legacyShape = { ...shape } as Record<string, unknown>;
        delete legacyShape.propertyVerification;
        return legacyShape;
      }),
    };
    const migrated = loadSteelCatalogue(legacy);
    expect(migrated.legacyVerificationNote).toBe("Legacy whole-catalogue note");
    expect(migrated.value("W99X1", "d")?.verified).toBe(false);
    expect(migrated.require("W99X1", ["d"], { verified: true })).toMatchObject({ ok: false, refusals: [{ reason: "unverified" }] });
  });
  it("keeps unbound v2 property evidence as legacy history until it is reviewed again", () => {
    const current = run().file!;
    const sourceRow = current.shapes.find((shape) => shape.manual === "W99X1")!;
    const oldEvidence = {
      state: "verified",
      sourceValue: sourceRow.values.d,
      metricValue: sourceRow.metricValues.d,
      evidence: {
        method: "printed_reference",
        reference: "Old synthetic reference",
        location: "W99X1 row, d column",
        checkedBy: "Old synthetic reviewer",
        checkedAt: "2026-01-01T00:00:00.000Z",
      },
    };
    const legacy = {
      format: current.format,
      version: 2,
      source: current.source,
      shapes: current.shapes.map((shape) => {
        const oldShape = { ...shape } as Record<string, unknown>;
        delete oldShape.propertyVerification;
        delete oldShape.legacyPropertyVerification;
        return { ...oldShape, propertyVerification: shape.manual === "W99X1" ? { d: oldEvidence } : {} };
      }),
    };
    const migratedFile = steelCatalogueFileSchema.parse(legacy);
    const migrated = loadSteelCatalogue(legacy);
    expect(migratedFile.version).toBe(3);
    expect(migratedFile.shapes.find((shape) => shape.manual === "W99X1")?.propertyVerification).toEqual({});
    expect(migratedFile.shapes.find((shape) => shape.manual === "W99X1")?.legacyPropertyVerification.d).toEqual(oldEvidence);
    expect(migrated.require("W99X1", ["d"], { verified: true })).toMatchObject({ ok: false, refusals: [{ reason: "unverified" }] });

    const reviewedAgain = loadSteelCatalogue(recordSteelPropertyVerification(migratedFile, "W99X1", "d", {
      method: "printed_reference",
      reference: "New synthetic reference",
      location: "W99X1 row, d column",
      checkedBy: "Current synthetic reviewer",
      checkedAt: "2026-02-01T00:00:00.000Z",
    }));
    expect(reviewedAgain.require("W99X1", ["d"], { verified: true }).ok).toBe(true);
  });
  it("never marks an imported property verified by itself", () => {
    expect(loadSteelCatalogue(run().file!).value("W99X1", "d")?.verified).toBe(false);
  });
  it("carries the source's special-note flag and leaves it null where the family has none", () => {
    expect(cat.byId("W99X2")?.specialNote).toBe(true);
    expect(cat.byId("W99X1")?.specialNote).toBe(false);
    expect(cat.byId("S99X1")?.specialNote).toBeNull();
  });
});

describe("provenance and file format", () => {
  it("records the source publication and release on the file and each value", () => {
    const r = run();
    expect(r.file?.source).toEqual(SOURCE);
    expect(r.file?.format).toBe("mutinybim.steel-shapes");
  });
  it("refuses a file in another format", () => {
    expect(() => loadSteelCatalogue({ format: "other", version: 1 })).toThrow();
  });
  it("refuses a catalogue that lists a designation twice", () => {
    const f = run().file!;
    expect(() => new SteelCatalogue({ ...f, shapes: [...f.shapes, f.shapes[0]!] })).toThrow(/twice/);
  });
});

describe("bundled model sections", () => {
  it("keeps stable wide-flange ids and the original default", () => {
    expect(WIDE_FLANGE_SECTIONS.map((s) => s.id)).toEqual(["W8X31", "W8X10", "W10X33", "W12X26", "W14X22", "W16X26", "W18X35", "W21X44", "W24X55"]);
    expect(sectionById("w16×26")?.id).toBe("W16X26");
  });
  it("resolves the light W8 with its own geometry and unverified properties", () => {
    const row = sectionById(" w8 × 10 ")!;
    expect(memberSectionById("W8X10")).toBe(row);
    expect(row.id).toBe("W8X10");
    expect(row.verified).toBe(false);
    expect(to(row.depth, "in")).toBeCloseTo(7.89, 3);
    expect(to(row.flangeWidth, "in")).toBeCloseTo(3.94, 3);
    expect(to(row.webThickness, "in")).toBeCloseTo(0.17, 3);
    expect(to(row.flangeThickness, "in")).toBeCloseTo(0.205, 4);
    expect(to(row.weight, "plf")).toBeCloseTo(10, 2);
    expect(to(row.area, "in2")).toBeCloseTo(2.96, 2);
    expect(to(row.ix, "in4")).toBeCloseTo(30.8, 2);
    expect(to(row.sx, "in3")).toBeCloseTo(7.81, 2);
    expect(memberSectionById("W8X11")).toBeNull();
  });
  it("does not let a catalogue shape resolve as a model section", () => {
    catalogue();
    expect(sectionById("W99X1")).toBeNull();
    expect(memberSectionById("W99X1")).toBeNull();
    expect(memberSectionById("HSS99X55X1/4")).toBeNull();
  });
  it("still resolves precast sections", () => {
    const id = "12DT30";
    expect(precastSectionById(id)?.id).toBe(memberSectionById(id)?.id);
  });
});
