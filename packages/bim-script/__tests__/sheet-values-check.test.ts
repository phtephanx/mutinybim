/**
 * @jest-environment node
 *
 * No sheet values typed into generators. A script marked `// @sheet-values`
 * builds from drawing sheets: the check flags a length typed into it as a
 * number, and leaves alone one taken from a pinned read (a reviewed
 * reference measurement on the sheet's calibrated PDF). A typed value marked
 * ASSUMED, a parameter default and a zero datum aren't flagged; a sheet the
 * marker names that nothing reads is listed. A script without the marker is
 * never flagged, so nothing the kit ships is.
 *
 * Fails on the kit before: there was no such check.
 */
import { KIT_EXAMPLES, KIT_RECIPES, sheetValueWarnings } from "../src";

/** A synthetic generator: the wall's length comes from a reviewed measurement on sheet A-101; its height is typed. */
const GENERATOR = [
  'import { defineScript, building, units } from "@permitzip/bim-script";',
  "// @sheet-values A-101",
  "export default defineScript({",
  '  kind: "layout",',
  '  reads: { levels: true, kinds: ["drawing_underlay"] },',
  '  parameters: { thickness: { type: "quantity", kind: "length", unit: "in", label: "Thickness", default: units.in(8) } },',
  "  run(ctx, v) {",
  '    const sheet = ctx.model.get("a101-underlay") as unknown as { referenceMeasurements: { label: string; quantity: never }[] };',
  '    const north = sheet.referenceMeasurements.find((m) => m.label === "A-101 north wall")!;',
  '    building.walls(ctx, { level: "L1", points: [{ x: units.mm(0), y: units.mm(0) }, { x: north.quantity, y: units.mm(0) }], thickness: v.thickness, height: units.ft(10) });',
  "  },",
  "});",
  "",
].join("\n");

describe("sheet-values-check", () => {
  it("in a marked generator, flags the typed length and not the pinned read", () => {
    const found = sheetValueWarnings(GENERATOR);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ line: 10, rule: "sheet_values", code: "typed_sheet_value" });
    expect(found[0]?.message).toContain("units.ft(10)");
    expect(found[0]?.message).not.toContain("north.quantity");
    expect(found[0]?.message).toContain("ASSUMED");
  });

  it("leaves a typed value marked ASSUMED on its line or the comment line above it", () => {
    const sameLine = GENERATOR.replace("height: units.ft(10) });", "height: units.ft(10) }); // ASSUMED: stage A carry-over, not on A-101");
    expect(sheetValueWarnings(sameLine)).toEqual([]);
    const above = GENERATOR.replace("    building.walls(", "    // ASSUMED: height carried from stage A\n    building.walls(");
    expect(sheetValueWarnings(above)).toEqual([]);
  });

  it("flags a millimetre field typed as a number, and not a number inside a string or a zero", () => {
    const source = GENERATOR.replace("height: units.ft(10) });", 'height: v.thickness });\n    ctx.edit({ type: "create_level", levelId: "L9", name: "Level 9 at 3000", elevationMm: 3000 });\n    ctx.edit({ type: "create_level", levelId: "L0", name: "Datum", elevationMm: 0 });');
    const found = sheetValueWarnings(source);
    expect(found.map((w) => [w.line, w.code])).toEqual([[11, "typed_sheet_value"]]);
    expect(found[0]?.message).toContain("elevationMm: 3000");
  });

  it("lists a sheet the marker names that nothing else in the script mentions", () => {
    const found = sheetValueWarnings(GENERATOR.replace("// @sheet-values A-101", "// @sheet-values A-101, M-201"));
    expect(found.map((w) => [w.line, w.code])).toEqual([[2, "unread_sheet"], [10, "typed_sheet_value"]]);
    expect(found[0]?.message).toContain("M-201");
    expect(found[0]?.message).not.toContain("A-101");
  });

  it("the reference's worked example is marked, reads its length from the reviewed measurement and flags nothing", () => {
    const recipe = KIT_RECIPES.find((r) => r.task === "sheet values");
    expect(recipe?.example).toContain("// @sheet-values A-101");
    expect(recipe?.example).toContain("north.quantity");
    expect(sheetValueWarnings(recipe?.example ?? "")).toEqual([]);
  });

  it("catches bare, array, signed, scientific and multiline literals, even beside a default", () => {
    const source = [
      "// @sheet-values M-01",
      'const label = "M-01 // ASSUMED: draft"; const x = 1_500;',
      '/* const hidden = 32; */ const a = { default: units.mm(23), z: -4.5e2 };',
      'const point = [0, .75]; // ASSUMED',
      'const y = units.mm(',
      '  12',
      '); // M-01',
      'const s = ctx.model.get("M-010")',
    ].join("\n");
    expect(sheetValueWarnings(source).map(w => w.line)).toEqual([1, 2, 3, 4, 6]);
    expect(sheetValueWarnings(source)[2]?.message).not.toContain("23");
  });

  it("ignores markers in strings and block comments and accepts exact direct lookups", () => {
    expect(sheetValueWarnings("/*\n// @sheet-values A\n*/\nconst x = 21;")).toEqual([]);
    expect(sheetValueWarnings('// @sheet-values ABC\nctx.model.get("ABC")')).toEqual([]);
  });

  it("checks expressions in nested templates, ignoring their prose, regexp digits and escaped line continuations", () => {
    const source = [
      "// @sheet-values A-101",
      'const caption = `draft 300 ${ctx.model.get("A-101")} ${`wall ${units.ft(15)}`}`;',
      'const offsetMm = Number(`${450}`);',
      'const room = /Room[1-9]/g;',
      'const label = "continued\\',
      'draft 123";',
    ].join("\r\n");
    const warnings = sheetValueWarnings(source);
    expect(warnings.map((w) => [w.line, w.code])).toEqual([[2, "typed_sheet_value"], [3, "typed_sheet_value"]]);
    expect(warnings[0]?.message).toContain("units.ft(15)");
    expect(warnings[0]?.message).not.toContain("300");
    expect(warnings[1]?.message).toContain("450");
  });

  it("leaves aliased parameter defaults alone without skipping the next value", () => {
    const source = "// @sheet-values\nconst inch = units.in; const size = { default: inch(6), min: inch(4) };";
    const [warning] = sheetValueWarnings(source);
    expect(warning?.message).toContain("types 4 into");
    expect(warning?.message).not.toContain("6");
  });

  it("requires an exact marker and sheet read, except for a measurement label's description", () => {
    expect(sheetValueWarnings("// @sheet-values-disabled\nconst length = 5;")).toEqual([]);
    const source = [
      "// @sheet-values A-101 M-101 P-101",
      'otherctx.model.get("A-101");',
      'ctx.model.find("M-101 draft");',
      'ctx.read("P-101");',
    ].join("\n");
    expect(sheetValueWarnings(source).map(w => w.code)).toEqual(["unread_sheet", "unread_sheet", "unread_sheet"]);
    expect(sheetValueWarnings(source + '\nctx.model.get("A-101"); ctx.model.find("M-101"); m.label === "P-101 pipe";')).toEqual([]);
  });

  it("bounds a dense line and counts the unlisted literal values", () => {
    const [warning] = sheetValueWarnings("// @sheet-values\nconst points = [" + "42,".repeat(10000) + "];");
    expect(warning?.message).toContain("9994 more values");
    expect(warning?.message.length).toBeLessThan(512);
  });

  it("never flags a script without the marker, so nothing the kit ships is flagged", () => {
    expect(sheetValueWarnings(GENERATOR.replace("// @sheet-values A-101\n", ""))).toEqual([]);
    for (const example of KIT_EXAMPLES) expect([example.name, sheetValueWarnings(example.source)]).toEqual([example.name, []]);
    for (const recipe of KIT_RECIPES.filter((r) => !r.example.includes("@sheet-values"))) expect([recipe.name, sheetValueWarnings(recipe.example)]).toEqual([recipe.name, []]);
  });
});
