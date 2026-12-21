/**
 * @jest-environment node
 *
 * Duct sound read from the model by element id: a lined run gives its size
 * inside the liner, its straight length and air speed; an elbow gives its clear
 * dimension in the plane of the turn; a shop-built elbow part reads as one too.
 */
import { DEFAULT_SETTINGS, executeCommand, straightPiece, type Command, type ModelState, type PartTypeDefinition, type Revision, type RunInsulation } from "@permitzip/bim-kernel";
import { CalcRegistry } from "@permitzip/bim-calc";
import { pathAttenuation } from "../src/calc/acoustics/engine";
import { DUCT_ACOUSTIC_CALCS, type DuctAcousticsDetail } from "../src/calc/acoustics";
import { pieceFromModel } from "../src/calc/acoustics/model";

const FT = 304.8;
const IN = 25.4;
const LINER: RunInsulation = { kind: "liner", thicknessMm: IN };

function run(model: ModelState, commands: readonly Command[]): ModelState {
  return commands.reduce((m, c) => {
    const r = executeCommand(m, c);
    if (!r.ok) throw new Error(`${c.type}: ${r.error.message}`);
    return r.model;
  }, model);
}
const EMPTY: ModelState = { modelId: "duct-sound", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };

/** A 20 x 14 return, up 4 ft and over 8 ft: the elbow turns on the 14 in. height. */
function returnRun(insulation: RunInsulation | null): ModelState {
  return run(EMPTY, [
    { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
    {
      type: "route_run", idPrefix: "ra", levelId: "L1", domain: "duct", size: { shape: "rect", width: 20 * IN, height: 14 * IN }, elevationMm: 9 * FT, insulation,
      system: { id: "ra-1", kind: "return_air", name: "Return" }, points: [{ x: 0, y: 0 }, { x: 0, y: 0, elevationMm: 13 * FT }, { x: 8 * FT, y: 0 }],
    },
  ]);
}

/** A 14 x 14 lined elbow made in the shop: a mouth facing down and one facing forward. */
function elbowPart(connector: { readonly width: number; readonly height: number }, liner?: number, leaving = connector): PartTypeDefinition {
  const end = (id: string, position: [number, number, number], direction: [number, number, number], size = connector): PartTypeDefinition["connectors"][number] => ({
    id, label: id, domain: "duct", systemKind: "return_air", position, direction, shape: "rect", width: size.width * IN, height: size.height * IN,
  });
  return {
    familyName: "Lined return elbow", typeName: "Shop built", category: "duct_accessory", description: "Shop-built lined elbow",
    typeParams: liner === undefined ? [] : [{ name: "liner_thickness", label: "Liner", kind: "length", unit: "mm" }], typeValues: liner === undefined ? {} : { liner_thickness: liner * IN },
    instanceParams: [], tagFields: ["mark"], connectors: [end("grille", [0, 0, -300], [0, 0, -1]), end("open", [300, 0, 0], [1, 0, 0], leaving)],
    geometry: [{ kind: "box", center: [0, 0, 0], size: [600, 356, 600] }], symbol: [{ kind: "rect", center: [0, 0], size: [600, 356] }], source: { kind: "builtin", libraryVersion: "test" },
  };
}
const withPart = (definition: PartTypeDefinition): ModelState =>
  run(EMPTY, [
    { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
    { type: "place_part", partId: "p1", typeId: "test:elbow@1", partType: definition, levelId: "L1", position: { x: 0, y: 0 }, offsetMm: 9 * FT, mark: "RE-1" },
  ]);

describe("a duct run read for sound", () => {
  const model = returnRun(LINER);
  const riser = model.elements["ra-s1"];

  it("gives the size inside the liner and the length between its fittings", () => {
    if (riser?.kind !== "run_segment") throw new Error("no riser");
    expect(pieceFromModel(model, { elementId: "ra-s1" })).toMatchObject({ kind: "duct", linerIn: 1, size: { widthIn: expect.closeTo(18, 6), heightIn: expect.closeTo(12, 6) }, lengthFt: straightPiece(model.elements, riser).lengthMm / FT });
  });

  it("reads the elbow's clear dimension in the plane of the turn, with lined duct on both sides", () => {
    const elbow = pieceFromModel(model, { elementId: "ra-f1" });
    expect(pieceFromModel(model, { elementId: "ra-f1", ductLinedBothSides: true })).toEqual(elbow);
    expect(elbow).toMatchObject({ kind: "elbow", shape: "rect", angleDeg: expect.closeTo(90, 6), linerIn: 1, ductLinedBothSides: true, linedBesideFt: expect.any(Number) });
    expect(elbow).not.toHaveProperty("sizeChange");
    // The level leg lies flat, 20 wide by 14 high, so a rise turns it on the 14 in. height: 12 in. clear.
    expect(elbow).toMatchObject({ turnIn: expect.closeTo(12, 6) });
  });

  it("gives the same answer by element id as by entered sizes", () => {
    const registry = new CalcRegistry();
    for (const c of DUCT_ACOUSTIC_CALCS) registry.register(c);
    const ask = (path: unknown) => {
      const r = registry.run({ calc: "mech.duct_acoustics", inputs: { path }, model });
      if (!r.ok) throw new Error(r.reason);
      return (r.run.detail as DuctAcousticsDetail).path?.attenuationDb;
    };
    const pieces = ["ra-s1", "ra-f1", "ra-s2"].map((elementId) => pieceFromModel(model, { elementId }));
    const entered = pieces.map((p) => {
      if (p.kind === "duct" && "widthIn" in p.size) return { kind: "duct", clear_width_in: p.size.widthIn, clear_height_in: p.size.heightIn, length_ft: p.lengthFt, liner_in: 1 };
      if (p.kind === "elbow") return { kind: "elbow", turn_dimension_in: p.turnIn, liner_in: 1 };
      throw new Error("unexpected piece");
    });
    const byId = ask(["ra-s1", "ra-f1", "ra-s2"].map((element_id) => ({ kind: "element", element_id })));
    expect(byId).toEqual(ask(entered));
    expect(byId?.[4]).toBeGreaterThan(10);
  });

  it("counts a modeled run once per path, while allowing two sources to share the same duct", () => {
    const registry = new CalcRegistry();
    for (const c of DUCT_ACOUSTIC_CALCS) registry.register(c);
    const leg = { kind: "element", element_id: "ra-s1" };
    const source = { name: "Fan", power_db: Array(8).fill(60), source: "Catalog", path: [leg] };
    const ask = (sources: unknown[]) => registry.run({ calc: "mech.duct_acoustics", inputs: { sources }, model });
    expect(ask([source, { ...source, name: "Fan 2" }]).ok).toBe(true);
    expect(ask([{ ...source, path: [leg, { ...leg, label: "Again" }] }]).ok).toBe(false);
  });

  it("prints the same acoustic refusal in the model's display units", () => {
    const registry = new CalcRegistry();
    for (const c of DUCT_ACOUSTIC_CALCS) registry.register(c);
    const path = [{ kind: "duct", clear_width_in: 12, clear_height_in: 12, length_ft: 1, liner_in: 2 }];
    const r = registry.run({ calc: "mech.duct_acoustics", inputs: { path }, model: { ...model, settings: { ...model.settings, unitSystem: "metric" } } });
    expect(r.ok && r.run.issues.map((i) => i.message).join(" ")).toMatch(/this one is 51 mm/);
  });

  it("does not infer glass fiber from a generic exterior wrap", () => {
    const wrapped = returnRun({ kind: "wrap", thicknessMm: IN, material: "Elastomeric foam" });
    expect(pieceFromModel(wrapped, { elementId: "ra-s1" })).not.toMatchObject({ wrapped: true });
    const glass = returnRun({ kind: "wrap", thicknessMm: IN, material: "Glass fiber" });
    expect(pieceFromModel(glass, { elementId: "ra-s1" })).toMatchObject({ wrapped: true });
  });

  it("withholds a bare elbow and a missing element in words", () => {
    const bare = returnRun(null);
    expect(pieceFromModel(bare, { elementId: "ra-f1" })).toMatchObject({ kind: "elbow", linerIn: 0 });
    expect(pieceFromModel(bare, { elementId: "nope" })).toMatchObject({ kind: "unread", why: expect.stringMatching(/No element nope/) });
    expect(pieceFromModel(bare, { elementId: "ra-1" })).toMatchObject({ kind: "unread", why: expect.stringMatching(/duct runs, duct elbows and elbow parts/) });
  });
});

describe("a shop-built elbow part read for sound", () => {
  it("reads its liner and its clear turn from the part", () => {
    expect(pieceFromModel(withPart(elbowPart({ width: 14, height: 14 }, 1)), { elementId: "p1" })).toMatchObject({ kind: "elbow", label: "RE-1 lined return elbow", linerIn: 1, turnIn: expect.closeTo(12, 6), angleDeg: 90 });
  });

  it("asks for the liner when the part doesn't say, and takes it from the call", () => {
    const model = withPart(elbowPart({ width: 14, height: 14 }));
    expect(pieceFromModel(model, { elementId: "p1" })).toMatchObject({ kind: "unread", why: expect.stringMatching(/liner_thickness/) });
    expect(pieceFromModel(model, { elementId: "p1", linerIn: 1 })).toMatchObject({ kind: "elbow", turnIn: expect.closeTo(12, 6) });
  });

  it("doesn't guess which side of an oblong part turns", () => {
    const model = withPart(elbowPart({ width: 20, height: 14 }, 1));
    expect(pieceFromModel(model, { elementId: "p1" })).toMatchObject({ kind: "elbow", turnIn: null });
    expect(pieceFromModel(model, { elementId: "p1", turnIn: 12 })).toMatchObject({ kind: "elbow", turnIn: 12 });
  });
  it("says when the part leaves at another size than it enters", () => {
    const boot = pieceFromModel(withPart(elbowPart({ width: 22, height: 22 }, 1, { width: 22, height: 14 })), { elementId: "p1", ductLinedBothSides: true });
    expect(boot).toMatchObject({ kind: "elbow", sizeChange: '20" x 20" to 20" x 12"' });
    const r = pathAttenuation([boot]).pieces[0];
    expect(r?.db.every((v) => v === null)).toBe(true);
    expect(r?.withheld.join(" ")).toMatch(/table is for one size through the turn/);
  });
});
