/**
 * @jest-environment node
 *
 * Piles and pile caps (idea bank #78). A pile cap is written as an IfcFooting
 * of type PILE_CAP with the block a pad footing gets, and a pile as an IfcPile
 * whose body is a round shaft of its width, running down from its top by its
 * specified length, with the length in MutinyBIM_Structural.
 * Showcase column D3-DC (Building B) stands on one, over four piles.
 *
 * Fails on main: neither class existed, so a pile cap or a pile could not be
 * made, and a component in the "pile" category was a proxy with no body.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { fieldProviderRegistry, type ModelState } from "@permitzip/bim-kernel";
import { importIfc, danglingReferences, type ReadEntity, type StepFile } from "../src";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { hostModel } from "./i9-fixtures";
import { derivedIfcGuid } from "../src/guid";
import { PROJECT, exported, num, ofType, ref, refs, text } from "./a13a-ifc-support";

const FT = 304.8;
const IN = 25.4;

/** A 7 ft pile cap 3 ft deep, its top 8 in. under Level 1, on a 40 ft pile and a second adjustable pile. */
function foundation(length: number | null = 30 * FT): ModelState {
  const m = twoLevels("piles-and-pile-caps");
  m.ok({ type: "create_element", elementId: "pc-1", levelId: "L1", kind: "component", category: "footing", classId: "struct.pile_cap", placement: { kind: "point", position: { x: 0, y: 0 } }, baseOffsetMm: -Math.round(8 * IN), size: { widthMm: Math.round(7 * FT), depthMm: Math.round(7 * FT) }, values: { mark: "PC1", "struct.footing_thickness_mm": Math.round(36 * IN) } });
  m.ok({ type: "create_element", elementId: "p-1", levelId: "L1", kind: "component", category: "pile", classId: "struct.pile", placement: { kind: "point", position: { x: -600, y: -600 } }, baseOffsetMm: -Math.round(38 * IN), size: { widthMm: Math.round(16 * IN), depthMm: Math.round(16 * IN) }, values: { mark: "P1", "struct.pile_length_mm": Math.round(40 * FT) } });
  // No class given: the "pile" category is enough for it to be a pile.
  m.ok({ type: "create_element", elementId: "p-2", levelId: "L1", kind: "component", category: "pile", placement: { kind: "point", position: { x: 600, y: 600 } }, baseOffsetMm: -Math.round(38 * IN), size: { widthMm: Math.round(16 * IN), depthMm: Math.round(16 * IN) }, values: { mark: "P2", ...(length === null ? {} : { "struct.pile_length_mm": length }) } });
  return m.head;
}

const productNamed = (file: StepFile, type: string, name: string): ReadEntity => {
  const found = ofType(file, type).find((e) => text(e, 2) === name);
  if (!found) throw new Error(`no ${type} named ${name}`);
  return found;
};

/** Follow the occurrence's relationship, since readers may take the subtype from the type. */
function footingType(file: StepFile, footing: ReadEntity): ReadEntity {
  const links = ofType(file, "IFCRELDEFINESBYTYPE").filter((r) => refs(r, 4).includes(footing.id));
  expect(links).toHaveLength(1);
  const type = links[0] && file.entities.get(ref(links[0], 5));
  if (type?.type !== "IFCFOOTINGTYPE") throw new Error("Expected a footing type");
  return type;
}

/** The one extruded solid in a product's body. */
function extrusionOf(file: StepFile, product: ReadEntity): ReadEntity {
  const shape = file.entities.get(ref(product, 6)) as ReadEntity;
  const [rep] = refs(shape, 2).map((id) => file.entities.get(id) as ReadEntity);
  const items = refs(rep as ReadEntity, 3).map((id) => file.entities.get(id) as ReadEntity);
  expect(items.map((i) => i.type)).toEqual(["IFCEXTRUDEDAREASOLID"]);
  return items[0] as ReadEntity;
}

/** The height of a product's placement above its storey. */
function placementZ(file: StepFile, product: ReadEntity): number | null {
  const local = file.entities.get(ref(product, 5)) as ReadEntity;
  const axis = file.entities.get(ref(local, 1)) as ReadEntity;
  const point = file.entities.get(ref(axis, 0)) as ReadEntity;
  const coords = point.args[0];
  const z = coords?.kind === "list" ? coords.items[2] : undefined;
  return z?.kind === "number" ? z.value : null;
}

/** A single value property of a product, by property set and name. */
function propertyOf(file: StepFile, product: ReadEntity, pset: string, name: string): number | null {
  for (const rel of ofType(file, "IFCRELDEFINESBYPROPERTIES")) {
    if (!refs(rel, 4).includes(product.id)) continue;
    const set = file.entities.get(ref(rel, 5)) as ReadEntity;
    if (set.type !== "IFCPROPERTYSET" || text(set, 2) !== pset) continue;
    for (const id of refs(set, 4)) {
      const prop = file.entities.get(id) as ReadEntity;
      if (prop.type !== "IFCPROPERTYSINGLEVALUE" || text(prop, 0) !== name) continue;
      const value = prop.args[2];
      if (value?.kind === "typed" && value.value.kind === "number") return value.value.value;
    }
  }
  return null;
}

describe("exportIfc: piles and pile caps", () => {
  beforeAll(() => {
    installFirstPartyAddOns();
  });

  it("writes a pile cap as an IfcFooting of type PILE_CAP with its block below its top", () => {
    const { file } = exported(foundation());
    expect(danglingReferences(file)).toEqual([]);
    const cap = productNamed(file, "IFCFOOTING", "PC1");
    expect(text(cap, 8)).toBe("PILE_CAP");
    expect(placementZ(file, cap)).toBeCloseTo(-Math.round(8 * IN), 3);
    const solid = extrusionOf(file, cap);
    expect(num(solid, 3)).toBeCloseTo(Math.round(36 * IN), 3);
  });

  it.each([null, 0, -100])("blocks the whole export for a missing or invalid length (%s)", (length) => {
    expect(() => exported(foundation(length))).toThrow(/IFC export blocked for p-2.*positive pile length/);
  });

  it("exports a length inherited from the pile type", () => {
    const m = twoLevels("typed-pile");
    m.ok({ type: "create_element_type", typeId: "pile-type", name: "Deep", forKinds: ["component"], values: { "struct.pile_length_mm": 8123 } });
    m.ok({ type: "create_element", elementId: "deep", typeId: "pile-type", levelId: "L1", kind: "component", category: "pile", classId: "struct.pile", placement: { kind: "point", position: { x: 100, y: 100 } }, size: { widthMm: 400, depthMm: 400 }, values: { mark: "D1" } });
    const { file } = exported(m.head);
    const product = productNamed(file, "IFCPILE", "D1");
    expect(num(extrusionOf(file, product), 3)).toBeCloseTo(8123, 3);
    expect(propertyOf(file, product, "MutinyBIM_Structural", "PileLength")).toBeCloseTo(8123, 3);
  });

  it("keeps the type length on the occurrence when the pile has no instance values", () => {
    const m = twoLevels("unmarked-typed-pile");
    m.ok({ type: "create_element_type", typeId: "pile-type", name: "Deep", forKinds: ["component"], values: { "struct.pile_length_mm": 8123 } });
    m.ok({
      type: "create_element", elementId: "deep", typeId: "pile-type", levelId: "L1",
      kind: "component", category: "pile", classId: "struct.pile",
      placement: { kind: "point", position: { x: 100, y: 100 } }, size: { widthMm: 400, depthMm: 400 },
    });
    expect(m.head.elements.deep).not.toHaveProperty("values");
    const { file } = exported(m.head);
    const piles = ofType(file, "IFCPILE");
    expect(piles).toHaveLength(1);
    expect(num(extrusionOf(file, piles[0]!), 3)).toBeCloseTo(8123, 3);
    expect(propertyOf(file, piles[0]!, "MutinyBIM_Structural", "PileLength")).toBeCloseTo(8123, 3);
  });

  it("writes each pile as an IfcPile: a round shaft of its width, down from its top by its length", () => {
    const { file } = exported(foundation());
    expect(ofType(file, "IFCPILE")).toHaveLength(2);
    for (const [mark, lengthMm] of [["P1", Math.round(40 * FT)], ["P2", 30 * FT]] as const) {
      const pile = productNamed(file, "IFCPILE", mark);
      expect(placementZ(file, pile)).toBeCloseTo(-Math.round(38 * IN), 3);
      const solid = extrusionOf(file, pile);
      expect(num(solid, 3)).toBeCloseTo(lengthMm, 3);
      const profile = file.entities.get(ref(solid, 0)) as ReadEntity;
      expect(profile.type).toBe("IFCCIRCLEPROFILEDEF");
      expect(num(profile, 3)).toBeCloseTo(Math.round(16 * IN) / 2, 3);
    }
  });

  it.each([
    { provider: true, expected: 7321 },
    { provider: false, expected: 30 * FT },
  ])("uses the registered pile length when present, preserving legacy export without it (provider=$provider)", ({ provider, expected }) => {
    const registry = fieldProviderRegistry();
    const lookup = registry.field.bind(registry);
    // Distinguish a pack's effective length from the standalone export fallback.
    const spy = jest.spyOn(registry, "field").mockImplementation((id, path) => {
      const field = lookup(id, path);
      if (id !== "struct.pile" || path !== "pile_length" || !field) return field;
      if (!provider) return undefined;
      return { ...field, read: (el, ctx) => el.id === "p-2" ? 7321 : field.read?.(el, ctx) ?? null };
    });
    try {
      const { file } = exported(foundation());
      expect(num(extrusionOf(file, productNamed(file, "IFCPILE", "P2")), 3)).toBeCloseTo(expected, 3);
      expect(propertyOf(file, productNamed(file, "IFCPILE", "P2"), "MutinyBIM_Structural", "PileLength")).toBeCloseTo(expected, 3);
      if (!provider) expect(() => exported(foundation(null))).toThrow(/positive pile length/);
      expect(num(extrusionOf(file, productNamed(file, "IFCPILE", "P1")), 3)).toBeCloseTo(40 * FT, 3);
    } finally {
      spy.mockRestore();
    }
  });

  it("carries a pile's length in MutinyBIM_Structural", () => {
    const { file } = exported(foundation());
    expect(propertyOf(file, productNamed(file, "IFCPILE", "P1"), "MutinyBIM_Structural", "PileLength")).toBeCloseTo(Math.round(40 * FT), 3);
  });

  it.each(["cap", "pad"])("keeps shared dimensions but separates pile cap and pad IFC types with the %s first", (first) => {
    const m = twoLevels("mixed-footing-types");
    m.ok({ type: "create_element_type", typeId: "shared", name: "Concrete 1800", forKinds: ["component"], values: { "struct.footing_thickness_mm": 508 } });
    // The exporter visits elements by id. Put each class first in turn, and reuse both types.
    for (const [i, mark] of ["cap", "pad", "cap2", "pad2"].entries()) {
      m.ok({
        type: "create_element", elementId: mark === first ? "a-first" : mark, levelId: "L1",
        kind: "component", category: "footing", classId: mark.startsWith("cap") ? "struct.pile_cap" : "struct.footing_pad",
        typeId: "shared", values: { mark }, size: { widthMm: 1800, depthMm: 1800 },
        placement: { kind: "point", position: { x: 3000 * i, y: 0 } },
      });
    }
    const { file } = exported(m.head);
    expect(danglingReferences(file)).toEqual([]);
    expect(ofType(file, "IFCFOOTINGTYPE")).toHaveLength(2);
    for (const [mark, subtype] of [["cap", "PILE_CAP"], ["pad", "PAD_FOOTING"]] as const) {
      const footing = productNamed(file, "IFCFOOTING", mark);
      const type = footingType(file, footing);
      expect(text(footing, 8)).toBe(subtype);
      expect(text(type, 9)).toBe(subtype);
      // A partial export, or adding a cap before a pad, must not transfer the
      // existing pad type's GlobalId to another subtype.
      const legacy = "type:etype:shared|IfcFooting";
      expect(text(type, 0)).toBe(derivedIfcGuid(PROJECT.id, mark === "pad" ? legacy : `${legacy}|PILE_CAP`));
      expect(footingType(file, productNamed(file, "IFCFOOTING", `${mark}2`)).id).toBe(type.id);
      expect(num(extrusionOf(file, footing), 3)).toBeCloseTo(508, 3);
    }
  });

  it("stands Showcase column D3-DC on a pile cap over four piles, written as IfcFooting PILE_CAP and IfcPile", () => {
    const showcase = createShowcaseDemoModel("piles-and-pile-caps-showcase");
    const cap = showcase.elements["ftg-dh-D3-DC"];
    const seat = { kind: "point", levelId: "L1", offsetMm: -Math.round(18 * IN) };
    expect(cap).toMatchObject({ placement: seat });
    expect(showcase.elements["col-dh-D3-DC"]).toMatchObject({ placement: seat });
    expect(cap).toMatchObject({ kind: "component", category: "footing", classId: "struct.pile_cap", typeName: expect.stringMatching(/^Pile Cap/) });
    const piles = Object.values(showcase.elements).filter((e) => e.kind === "component" && e.category === "pile");
    expect(piles.map((p) => p.id).sort()).toEqual([1, 2, 3, 4].map((i) => `pile-dh-D3-DC-${i}`));
    const only = { ...showcase, elements: Object.fromEntries(Object.entries(showcase.elements).filter(([, e]) => e.kind === "level" || e.kind === "element_type" || e.id === cap?.id || e.id === "ftg-2b" || piles.includes(e))) };
    const { file } = exported(only);
    expect(danglingReferences(file)).toEqual([]);
    const exportedCap = productNamed(file, "IFCFOOTING", "FD-D3DC");
    expect(text(exportedCap, 8)).toBe("PILE_CAP");
    expect(text(footingType(file, exportedCap), 9)).toBe("PILE_CAP");
    expect(text(footingType(file, productNamed(file, "IFCFOOTING", "F2B")), 9)).toBe("PAD_FOOTING");
    expect(num(extrusionOf(file, exportedCap), 3)).toBeCloseTo(508, 3);
    expect(ofType(file, "IFCPILE")).toHaveLength(4);
  });
});

it("reimports the pile cap, shaft dimensions, placement and identity", () => {
  installFirstPartyAddOns();
  const result = importIfc(exported(foundation()).text, {
    model: hostModel(), referenceId: "ref", sourceKey: "foundation", sourceId: "rt", label: "Round trip", disciplines: ["structure"],
  });
  const components = result.records.filter((e) => e.kind === "component");
  expect(components).toHaveLength(3);
  const byMark = (mark: string) => components.find((c) => c.values?.mark === mark);
  expect(byMark("PC1")).toMatchObject({ classId: "struct.pile_cap", values: { "struct.footing_thickness_mm": Math.round(36 * IN) } });
  for (const mark of ["P1", "P2"]) {
    expect(byMark(mark)).toMatchObject({
      category: "pile",
      size: { x: Math.round(16 * IN), y: Math.round(16 * IN) },
      placement: { kind: "point", offsetMm: -Math.round(38 * IN) },
    });
  }
  expect(byMark("P1")?.values?.["struct.pile_length_mm"]).toBe(40 * FT);
  expect(byMark("P2")?.values?.["struct.pile_length_mm"]).toBe(30 * FT);
});
