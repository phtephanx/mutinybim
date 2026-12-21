/**
 * @jest-environment node
 *
 * An object that converts to a native element keeps every property set and quantity set the file gives it, as the
 * file writes them: single values, lists, ranges, choices from an enumeration, tables, groups of properties
 * (`IfcComplexProperty`) and quantities (`IfcElementQuantity`), its type's sets merged under its own. Before, a
 * converted element kept only the values the model maps onto its fields; every other value, and every list, range,
 * table and quantity, was dropped. The sets come back through a native IFC export and re-import, and a quantity set
 * is no longer written once the element has been edited (it would describe a shape the element no longer has).
 * Synthetic STEP only.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { IFC_SET_KIND, executeCommand, keptSetsCurrent, keptSetsOf, keptValueText, landImport, validateModel, withUpgradePolicy, type BimElement, type IfcKeptSet, type ModelState } from "@permitzip/bim-kernel";
import { exportIfc, exportIfc4Architecture, importIfc } from "../src";
import { hostModel, IfcText } from "./i9-fixtures";

beforeAll(() => installFirstPartyAddOns());

const opts = { model: hostModel(), referenceId: "ref", sourceKey: "v1", sourceId: "ver-1", label: "Kept sets", disciplines: ["architecture"] };
const STAMP = "2026-12-18T00:00:00Z";
const PROJECT = { id: "8a0c1d2e-3f40-4a5b-9c6d-7e8f90a1b2c3", name: "Kept sets" };

/** A wall with a type, and on the two every kind of property and quantity IFC has, in millimetres. */
function wallWithEverything(): string {
  const f = IfcText.start();
  // Area and volume units, so the quantities' units are settled by the project.
  f.storey("Level 1", 0);
  const wall = f.wall("Level 1", "Kept wall", [0, 0], 4000, 200, 3000);
  const type = f.type("IFCWALLTYPE", "Block 200", [wall], "STANDARD");
  const add = (entity: string, args: string) => `#${f.add(entity, args)}`;
  const label = (v: string) => `IFCLABEL('${v}')`;
  const length = (v: number) => `IFCLENGTHMEASURE(${v}.)`;
  const enumeration = f.add("IFCPROPERTYENUMERATION", `'PEnum_Finish',(${label("PAINTED")},${label("RAW")},${label("TILED")}),$`);
  const own = [
    add("IFCPROPERTYSINGLEVALUE", `'FireRating',$,${label("2 HR")},$`),
    add("IFCPROPERTYSINGLEVALUE", `'IsExternal',$,IFCBOOLEAN(.T.),$`),
    add("IFCPROPERTYLISTVALUE", `'Finishes',$,(${label("Paint")},${label("Sealer")}),$`),
    add("IFCPROPERTYBOUNDEDVALUE", `'Tolerance',$,${length(5)},${length(-3)},$,$`),
    add("IFCPROPERTYENUMERATEDVALUE", `'Finish',$,(${label("PAINTED")}),#${enumeration}`),
    add("IFCPROPERTYTABLEVALUE", `'AcousticLoss','Loss by band',(IFCFREQUENCYMEASURE(125.),IFCFREQUENCYMEASURE(500.)),(IFCREAL(33.),IFCREAL(41.)),$,$,$,.LINEAR.`),
    add("IFCCOMPLEXPROPERTY", `'Maker',$,'Manufacturer',(${add("IFCPROPERTYSINGLEVALUE", `'Name',$,${label("Acme Block")},$`)},${add("IFCPROPERTYSINGLEVALUE", `'Year',$,IFCINTEGER(2024),$`)})`),
  ];
  const ownSet = f.add("IFCPROPERTYSET", `${f.guid()},$,'Pset_Survey',$,(${own.join(",")})`);
  const quantities = [
    add("IFCQUANTITYLENGTH", `'Length',$,$,4000.,$`),
    add("IFCQUANTITYAREA", `'NetSideArea',$,$,12.,$`),
    add("IFCQUANTITYVOLUME", `'NetVolume',$,$,2.4,$`),
    add("IFCQUANTITYWEIGHT", `'GrossWeight',$,$,4800.,'by density'`),
    add("IFCQUANTITYCOUNT", `'Blocks',$,$,300,$`),
  ];
  const qto = f.add("IFCELEMENTQUANTITY", `${f.guid()},$,'Qto_WallBaseQuantities',$,$,(${quantities.join(",")})`);
  f.add("IFCRELDEFINESBYPROPERTIES", `${f.guid()},$,$,$,(#${wall}),#${ownSet}`);
  f.add("IFCRELDEFINESBYPROPERTIES", `${f.guid()},$,$,$,(#${wall}),#${qto}`);
  // On the type: one set only the type has, and one the wall's own set of that name partly overrides.
  const typeOnly = f.add("IFCPROPERTYSET", `${f.guid()},$,'Pset_TypeData',$,(${add("IFCPROPERTYSINGLEVALUE", `'Supplier',$,${label("Block Co")},$`)})`);
  const shared = f.add("IFCPROPERTYSET", `${f.guid()},$,'Pset_Shared',$,(${add("IFCPROPERTYSINGLEVALUE", `'Colour',$,${label("Grey")},$`)},${add("IFCPROPERTYSINGLEVALUE", `'Grade',$,${label("A")},$`)})`);
  const sharedOwn = f.add("IFCPROPERTYSET", `${f.guid()},$,'Pset_Shared',$,(${add("IFCPROPERTYSINGLEVALUE", `'Colour',$,${label("White")},$`)})`);
  f.add("IFCRELDEFINESBYPROPERTIES", `${f.guid()},$,$,$,(#${wall}),#${sharedOwn}`);
  // A type's HasPropertySets is its sixth attribute: rewrite the type line with the two sets.
  const text = f.text().replace(new RegExp(`#${type}=IFCWALLTYPE\\(('[^']*'),\\$,'Block 200',\\$,\\$,\\$,`), `#${type}=IFCWALLTYPE($1,$,'Block 200',$,$,(#${typeOnly},#${shared}),`);
  return text;
}

const setNamed = (sets: readonly IfcKeptSet[], name: string): IfcKeptSet | undefined => sets.find((s) => s.name === name);
const prop = (sets: readonly IfcKeptSet[], set: string, name: string) => setNamed(sets, set)?.properties.find((p) => p.name === name)?.value;

/** The one converted wall's kept sets, its type's merged under its own, as the plan's records hold them. */
function keptOfWall(text: string, model: ModelState = hostModel()): readonly IfcKeptSet[] {
  const plan = importIfc(text, { ...opts, model });
  const walls = plan.records.filter((r) => r.kind === "wall");
  expect(walls).toHaveLength(1);
  return keptSetsOf(walls[0], Object.fromEntries(plan.records.map((r) => [r.id, r])));
}

describe("a converted element keeps the file's property and quantity sets", () => {
  it("keeps every kind of property as the file writes it", () => {
    const sets = keptOfWall(wallWithEverything());
    expect(prop(sets, "Pset_Survey", "FireRating")).toEqual({ kind: "single", value: "2 HR", measure: "IFCLABEL" });
    expect(prop(sets, "Pset_Survey", "IsExternal")).toEqual({ kind: "single", value: true, measure: "IFCBOOLEAN" });
    expect(prop(sets, "Pset_Survey", "Finishes")).toEqual({ kind: "list", values: ["Paint", "Sealer"], measure: "IFCLABEL" });
    expect(prop(sets, "Pset_Survey", "Tolerance")).toEqual({ kind: "bounded", lower: -3, upper: 5, measure: "IFCLENGTHMEASURE", unit: "mm" });
    expect(prop(sets, "Pset_Survey", "Finish")).toEqual({ kind: "enumerated", values: ["PAINTED"], measure: "IFCLABEL", enumeration: { name: "PEnum_Finish", choices: ["PAINTED", "RAW", "TILED"] } });
    expect(setNamed(sets, "Pset_Survey")?.properties.find((p) => p.name === "AcousticLoss")).toEqual({
      name: "AcousticLoss",
      description: "Loss by band",
      value: { kind: "table", defining: [125, 500], defined: [33, 41], definingMeasure: { measure: "IFCFREQUENCYMEASURE", unit: "Hz" }, definedMeasure: { measure: "IFCREAL" }, interpolation: "LINEAR" },
    });
    expect(prop(sets, "Pset_Survey", "Maker")).toEqual({
      kind: "complex",
      usage: "Manufacturer",
      properties: [
        { name: "Name", value: { kind: "single", value: "Acme Block", measure: "IFCLABEL" } },
        { name: "Year", value: { kind: "single", value: 2024, measure: "IFCINTEGER" } },
      ],
    });
  });

  it("keeps the quantity set, each quantity in the unit the file settles", () => {
    const qto = setNamed(keptOfWall(wallWithEverything()), "Qto_WallBaseQuantities");
    expect(qto?.kind).toBe("quantities");
    expect(qto?.properties.map((p) => [p.name, p.value])).toEqual([
      ["Length", { kind: "quantity", quantity: "length", value: 4000, unit: "mm" }],
      ["NetSideArea", { kind: "quantity", quantity: "area", value: 12, unit: "m2" }],
      ["NetVolume", { kind: "quantity", quantity: "volume", value: 2.4, unit: "m3" }],
      ["GrossWeight", { kind: "quantity", quantity: "weight", value: 4800, unit: "kg", formula: "by density" }],
      ["Blocks", { kind: "quantity", quantity: "count", value: 300, unit: "ea" }],
    ]);
  });

  it("keeps the type's sets, the wall's own values over the type's", () => {
    const sets = keptOfWall(wallWithEverything());
    expect(prop(sets, "Pset_TypeData", "Supplier")).toEqual({ kind: "single", value: "Block Co", measure: "IFCLABEL" });
    expect(setNamed(sets, "Pset_Shared")?.properties).toEqual([
      { name: "Grade", value: { kind: "single", value: "A", measure: "IFCLABEL" } },
      { name: "Colour", value: { kind: "single", value: "White", measure: "IFCLABEL" } },
    ]);
  });

  it("stores a set several elements carry once, on one record each of them names", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    const walls = [f.wall("Level 1", "A", [0, 0], 4000, 200, 3000), f.wall("Level 1", "B", [0, 2000], 4000, 200, 3000)];
    const type = f.type("IFCWALLTYPE", "Block 200", walls, "STANDARD");
    const typeSet = f.add("IFCPROPERTYSET", `${f.guid()},$,'Pset_TypeData',$,(#${f.add("IFCPROPERTYSINGLEVALUE", "'Supplier',$,IFCLABEL('Block Co'),$")})`);
    const text = f.text().replace(new RegExp(`#${type}=IFCWALLTYPE\\(('[^']*'),\\$,'Block 200',\\$,\\$,\\$,`), `#${type}=IFCWALLTYPE($1,$,'Block 200',$,$,(#${typeSet}),`);
    const plan = importIfc(text, opts);
    const shared = plan.records.filter((r) => String(r.kind) === IFC_SET_KIND);
    expect(shared).toHaveLength(1);
    const typeId = shared[0]?.id;
    const planned = plan.records.filter((r) => r.kind === "wall");
    expect(planned).toHaveLength(2);
    // Each wall names the record; neither holds a copy of the type's set.
    for (const w of planned) expect((Reflect.get(w, "provenance") as { ifcSets?: unknown }).ifcSets).toEqual([{ shared: typeId }]);
    const landed = landImport(opts.model, plan.records);
    expect(landed.dropped).toEqual([]);
    const wallIds = planned.map((w) => w.id);
    for (const id of wallIds) expect(prop(keptSetsOf(landed.model.elements[id], landed.model.elements), "Pset_TypeData", "Supplier")).toEqual({ kind: "single", value: "Block Co", measure: "IFCLABEL" });
    // Planned again into the model that has it (a later chunk, or the same version once more), it isn't made twice.
    const again = importIfc(text, { ...opts, model: landed.model });
    expect(again.records.filter((r) => String(r.kind) === IFC_SET_KIND)).toEqual([]);
    // Deleting every wall that names it leaves the record: never drawn, never written to IFC, nothing to fix.
    const deleted = executeCommand(landed.model, { type: "delete_elements", ids: wallIds, policy: "refuse" } as Parameters<typeof executeCommand>[1]);
    if (!deleted.ok) throw new Error(JSON.stringify(deleted.error));
    if (!typeId) throw new Error("no shared set");
    expect(deleted.model.elements[typeId]).toBeTruthy();
    expect(validateModel(deleted.model).filter((i) => i.elementIds.includes(typeId))).toEqual([]);
    const exported = exportIfc({ model: deleted.model, project: PROJECT, timeStamp: STAMP });
    expect(exported.text).not.toContain("'Pset_TypeData'");
    expect(exported.report.warnings.join("\n")).not.toMatch(/ifc_set|shared/i);
  });

  it("comes back through a native IFC export and re-import", () => {
    const plan = importIfc(wallWithEverything(), opts);
    const landed = landImport(opts.model, plan.records);
    expect(landed.dropped).toEqual([]);
    const before = keptSetsOf(Object.values(landed.model.elements).find((e) => e.kind === "wall"), landed.model.elements);
    const exported = exportIfc({ model: landed.model, project: PROJECT, timeStamp: STAMP });
    const again = keptOfWall(exported.text, hostModel());
    for (const set of before) {
      const back = again.find((s) => s.name === set.name && s.kind === set.kind);
      expect(back).toBeDefined();
      for (const p of set.properties) expect(back?.properties.find((q) => q.name === p.name)).toEqual(p);
    }
  });

  it("a temperature keeps its unit; a number in a unit whose parts don't make what it says is kept with no unit, and left out of an export", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    const wall = f.wall("Level 1", "Units wall", [0, 0], 4000, 200, 3000);
    const celsius = f.add("IFCSIUNIT", "*,.THERMODYNAMICTEMPERATUREUNIT.,$,.DEGREE_CELSIUS.");
    // Labelled a thermal transmittance, but built as W·K/m²: not W/(m²·K).
    const watt = f.add("IFCDERIVEDUNITELEMENT", `#${f.add("IFCSIUNIT", "*,.POWERUNIT.,$,.WATT.")},1`);
    const kelvin = f.add("IFCDERIVEDUNITELEMENT", `#${f.add("IFCSIUNIT", "*,.THERMODYNAMICTEMPERATUREUNIT.,$,.KELVIN.")},1`);
    const area = f.add("IFCDERIVEDUNITELEMENT", `#${f.add("IFCSIUNIT", "*,.AREAUNIT.,$,.SQUARE_METRE.")},-1`);
    const wrongU = f.add("IFCDERIVEDUNIT", `(#${watt},#${kelvin},#${area}),.THERMALTRANSMITTANCEUNIT.,$`);
    const props = [
      f.add("IFCPROPERTYSINGLEVALUE", `'DesignTemperature',$,IFCTHERMODYNAMICTEMPERATUREMEASURE(21.),#${celsius}`),
      f.add("IFCPROPERTYSINGLEVALUE", `'Transmittance',$,IFCTHERMALTRANSMITTANCEMEASURE(1.47),#${wrongU}`),
    ];
    const set = f.add("IFCPROPERTYSET", `${f.guid()},$,'Pset_Units',$,(${props.map((p) => `#${p}`).join(",")})`);
    f.add("IFCRELDEFINESBYPROPERTIES", `${f.guid()},$,$,$,(#${wall}),#${set}`);
    const plan = importIfc(f.text(), opts);
    const sets = keptSetsOf(plan.records.find((r) => r.kind === "wall"), Object.fromEntries(plan.records.map((r) => [r.id, r])));
    expect(prop(sets, "Pset_Units", "DesignTemperature")).toEqual({ kind: "single", value: 21, measure: "IFCTHERMODYNAMICTEMPERATUREMEASURE", unit: "degC" });
    expect(prop(sets, "Pset_Units", "Transmittance")).toEqual({ kind: "single", value: 1.47, measure: "IFCTHERMALTRANSMITTANCEMEASURE" });
    const landed = landImport(opts.model, plan.records);
    const exported = exportIfc({ model: landed.model, project: PROJECT, timeStamp: STAMP });
    expect(exported.text).not.toContain("'Transmittance'");
    expect(exported.report.warnings.join("\n")).toMatch(/1 value kept from imported files left out: the file didn't say what unit/);
    const again = keptOfWall(exported.text);
    // Written in the project's kelvin; the same temperature.
    expect(prop(again, "Pset_Units", "DesignTemperature")).toEqual({ kind: "single", value: 294.15, measure: "IFCTHERMODYNAMICTEMPERATUREMEASURE", unit: "K" });
  });

  it("an edited element keeps its sets but no longer writes its quantities", () => {
    const plan = importIfc(wallWithEverything(), opts);
    const landed = landImport(opts.model, plan.records);
    const wall = Object.values(landed.model.elements).find((e) => e.kind === "wall");
    if (wall?.kind !== "wall") throw new Error("no wall");
    expect(keptSetsCurrent(wall, landed.model.elements)).toBe(true);
    const edited = executeCommand(landed.model, { type: "move_wall", wallId: wall.id, delta: { x: 500, y: 0 } });
    if (!edited.ok) throw new Error(JSON.stringify(edited.error));
    const now = edited.model.elements[wall.id] as BimElement;
    expect(keptSetsCurrent(now, edited.model.elements)).toBe(false);
    expect(keptSetsOf(now, edited.model.elements).map((s) => s.name)).toContain("Qto_WallBaseQuantities");
    const exported = exportIfc({ model: edited.model, project: PROJECT, timeStamp: STAMP });
    expect(exported.text).not.toContain("'Qto_WallBaseQuantities'");
    expect(exported.text).toContain("'Pset_Survey'");
    expect(exported.report.warnings.join("\n")).toMatch(/quantity set/);
  });
});

describe("kept sets an export can trust", () => {
  /**
   * One wall at an angle with a quantity set, and a door in it with its own quantity set. Landing works the door's
   * place out again from the wall and the door's offset, to its own rounding.
   */
  function wallWithDoor(): string {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    const start = [100.3, 50.7] as const;
    const angle = (33 * Math.PI) / 180;
    const along = 1234.567;
    const wall = f.wall("Level 1", "Hosting wall", start, 5000, 200, 3000, 33);
    const at = [start[0] + along * Math.cos(angle), start[1] + along * Math.sin(angle)] as const;
    // The fixture's door sits `along` east of the start it is given: hand it a start that puts it on the wall.
    const door = f.door("Level 1", wall, [at[0] - along, at[1]], along, 900, 2100, "D-1");
    const qto = (name: string, quantities: readonly number[]) => f.add("IFCELEMENTQUANTITY", `${f.guid()},$,'${name}',$,$,(${quantities.map((q) => `#${q}`).join(",")})`);
    const wallQto = qto("Qto_WallBaseQuantities", [f.add("IFCQUANTITYAREA", "'NetSideArea',$,$,13.11,$")]);
    const doorQto = qto("Qto_DoorBaseQuantities", [f.add("IFCQUANTITYAREA", "'Area',$,$,1.89,$"), f.add("IFCQUANTITYLENGTH", "'Width',$,$,900.,$")]);
    f.add("IFCRELDEFINESBYPROPERTIES", `${f.guid()},$,$,$,(#${wall}),#${wallQto}`);
    f.add("IFCRELDEFINESBYPROPERTIES", `${f.guid()},$,$,$,(#${door}),#${doorQto}`);
    return f.text();
  }

  /** A wall with one set of the given properties (STEP property entities, written by `props`). */
  function wallWithSet(setName: string, props: (f: IfcText) => readonly number[]): string {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    const wall = f.wall("Level 1", "Set wall", [0, 0], 4000, 200, 3000);
    const set = f.add("IFCPROPERTYSET", `${f.guid()},$,'${setName}',$,(${props(f).map((p) => `#${p}`).join(",")})`);
    f.add("IFCRELDEFINESBYPROPERTIES", `${f.guid()},$,$,$,(#${wall}),#${set}`);
    return f.text();
  }

  const landedFrom = (text: string): ModelState => {
    const landed = landImport(opts.model, importIfc(text, opts).records);
    expect(landed.dropped).toEqual([]);
    return landed.model;
  };
  const only = (model: ModelState, kind: string): BimElement => {
    const found = Object.values(model.elements).filter((e) => e.kind === kind);
    expect(found).toHaveLength(1);
    return found[0] as BimElement;
  };

  it("a door in a wall is as it landed right after a plain import, and both keep their quantity sets in an export", () => {
    const model = landedFrom(wallWithDoor());
    const door = only(model, "opening");
    expect(keptSetsOf(door, model.elements).map((s) => s.name)).toEqual(["Qto_DoorBaseQuantities"]);
    expect(keptSetsCurrent(door, model.elements)).toBe(true);
    expect(keptSetsCurrent(only(model, "wall"), model.elements)).toBe(true);
    const exported = exportIfc({ model, project: PROJECT, timeStamp: STAMP });
    expect(exported.text).toContain("'Qto_DoorBaseQuantities'");
    expect(exported.text).toContain("'Qto_WallBaseQuantities'");
    expect(exported.report.warnings.join("\n")).not.toMatch(/imported/);
  });

  it("a door added to an imported wall makes its kept quantities out of date: they are left out of an export", () => {
    const model = landedFrom(wallWithDoor());
    const wall = only(model, "wall");
    // A peer that takes drawn elements, as the editor is.
    const added = withUpgradePolicy(() => true, () => executeCommand(model, { type: "create_hosted", elementId: "new-door", kind: "opening", hostId: wall.id, s: 3800, side: 1, openingType: "door", size: { widthMm: 900, heightMm: 2100 } }));
    if (!added.ok) throw new Error(JSON.stringify(added.error));
    expect(keptSetsCurrent(added.model.elements[wall.id] as BimElement, added.model.elements)).toBe(false);
    const exported = exportIfc({ model: added.model, project: PROJECT, timeStamp: STAMP });
    expect(exported.text).not.toContain("'Qto_WallBaseQuantities'");
    expect(exported.text).toContain("'Qto_DoorBaseQuantities'");
    expect(exported.report.warnings.join("\n")).toMatch(/1 quantity set kept from imported files left out/);
  });

  it("only what shapes a door's hole makes its wall's kept quantities out of date: a fire rating doesn't, a sill, a move or a width does", () => {
    const model = landedFrom(wallWithDoor());
    const wall = only(model, "wall");
    const door = only(model, "opening");
    const wallCurrent = (m: ModelState) => keptSetsCurrent(m.elements[wall.id] as BimElement, m.elements);
    const edit = (command: Parameters<typeof executeCommand>[1]): ModelState => {
      const done = withUpgradePolicy(() => true, () => executeCommand(model, command));
      if (!done.ok) throw new Error(JSON.stringify(done.error));
      return done.model;
    };
    const rated = edit({ type: "set_element_values", elementIds: [door.id], values: { "opening.fire_rating": "20 min", "ifc.review_note": "checked" } });
    expect(wallCurrent(rated)).toBe(true);
    expect(exportIfc({ model: rated, project: PROJECT, timeStamp: STAMP }).text).toContain("'Qto_WallBaseQuantities'");
    expect(wallCurrent(edit({ type: "set_element_values", elementIds: [door.id], values: { "opening.sill_mm": 150 } }))).toBe(false);
    expect(wallCurrent(edit({ type: "move_elements", ids: [door.id], delta: { x: 300 * Math.cos((33 * Math.PI) / 180), y: 300 * Math.sin((33 * Math.PI) / 180) } }))).toBe(false);
    // No command resizes an opening in place (it is drawn again); a record with another width is another hole.
    const wider = { ...model, elements: { ...model.elements, [door.id]: { ...door, width: 1000 } as BimElement } };
    expect(wallCurrent(wider)).toBe(false);
  });

  it("a hole changed through the door's type, two doors moved in one command, or a door deleted makes the wall's quantities out of date", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    const wall = f.wall("Level 1", "Two-door wall", [0, 0], 6000, 200, 3000, 15);
    // The fixture's door sits `d` east of the start it is given: hand it a start that puts it on the 15° wall.
    const onWall = (d: number) => [d * Math.cos((15 * Math.PI) / 180) - d, d * Math.sin((15 * Math.PI) / 180)] as const;
    f.door("Level 1", wall, onWall(1300), 1300, 900, 2100, "D-1");
    f.door("Level 1", wall, onWall(2700), 2700, 900, 2100, "D-2");
    f.add("IFCRELDEFINESBYPROPERTIES", `${f.guid()},$,$,$,(#${wall}),#${f.add("IFCELEMENTQUANTITY", `${f.guid()},$,'Qto_WallBaseQuantities',$,$,(#${f.add("IFCQUANTITYAREA", "'NetSideArea',$,$,14.22,$")}))`)}`);
    const model = landedFrom(f.text());
    const host = only(model, "wall");
    const doors = Object.values(model.elements).filter((e) => e.kind === "opening").map((e) => e.id).sort();
    expect(doors).toHaveLength(2);
    const current = (m: ModelState) => keptSetsCurrent(m.elements[host.id] as BimElement, m.elements);
    expect(current(model)).toBe(true);
    const run = (m: ModelState, command: Parameters<typeof executeCommand>[1]): ModelState => {
      const done = withUpgradePolicy(() => true, () => executeCommand(m, command));
      if (!done.ok) throw new Error(JSON.stringify(done.error));
      return done.model;
    };
    // Through the type: a type giving the sill the doors already have leaves the hole as it was; changing the type's sill moves both holes.
    const typed = run(run(model, { type: "create_element_type", typeId: "door-type", name: "Flush door", forKinds: ["opening"], values: { "opening.sill_mm": 0 } }), { type: "set_element_type", elementIds: doors, typeId: "door-type" });
    expect(current(typed)).toBe(true);
    expect(current(run(typed, { type: "set_element_values", elementIds: ["door-type"], values: { "opening.sill_mm": 200 } }))).toBe(false);
    // Both doors along the wall in one command, then one door deleted.
    const step = 250;
    const angle = (15 * Math.PI) / 180;
    expect(current(run(model, { type: "move_elements", ids: doors, delta: { x: step * Math.cos(angle), y: step * Math.sin(angle) } }))).toBe(false);
    expect(current(run(model, { type: "delete_elements", ids: [doors[0] ?? ""], policy: "refuse" }))).toBe(false);
  });

  it("a wall moved at a shared corner carries its neighbour's end, so the neighbour's kept quantities are out of date too", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    const a = f.wall("Level 1", "A", [0, 0], 4000, 200, 3000);
    const b = f.wall("Level 1", "B", [4000, 0], 3000, 200, 3000, 90);
    for (const [w, area] of [[a, "12."], [b, "9."]] as const) {
      f.add("IFCRELDEFINESBYPROPERTIES", `${f.guid()},$,$,$,(#${w}),#${f.add("IFCELEMENTQUANTITY", `${f.guid()},$,'Qto_WallBaseQuantities',$,$,(#${f.add("IFCQUANTITYAREA", `'NetSideArea',$,$,${area},$`)}))`)}`);
    }
    const model = landedFrom(f.text());
    const walls = Object.values(model.elements).filter((e) => e.kind === "wall");
    const wallA = walls.find((w) => w.kind === "wall" && Math.abs(w.end.y) < 1 && Math.abs(w.start.y) < 1);
    const wallB = walls.find((w) => w !== wallA);
    if (!wallA || !wallB) throw new Error("both walls should land");
    for (const w of walls) expect(keptSetsCurrent(w, model.elements)).toBe(true);
    const moved = executeCommand(model, { type: "move_wall", wallId: wallB.id, delta: { x: 500, y: 0 } });
    if (!moved.ok) throw new Error(JSON.stringify(moved.error));
    expect(keptSetsCurrent(moved.model.elements[wallA.id] as BimElement, moved.model.elements)).toBe(false);
  });

  it("export, import and export again writes the same kept sets", () => {
    const first = exportIfc({ model: landedFrom(wallWithEverything()), project: PROJECT, timeStamp: STAMP });
    const second = exportIfc({ model: landedFrom(first.text), project: PROJECT, timeStamp: STAMP });
    const setLines = (text: string) => text.split("\n").map((l) => l.replace(/^#\d+=/, "").replace(/#\d+/g, "#")).filter((l) => /^IFC(PROPERTY|QUANTITY|COMPLEXPROPERTY|PHYSICALCOMPLEXQUANTITY|ELEMENTQUANTITY|PROPERTYSET)/.test(l)).sort();
    expect(setLines(second.text)).toEqual(setLines(first.text));
  });

  it("refuses to delete a shared set an element still keeps; once none does, it may go", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    const walls = [f.wall("Level 1", "A", [0, 0], 4000, 200, 3000), f.wall("Level 1", "B", [0, 2000], 4000, 200, 3000)];
    const set = f.add("IFCPROPERTYSET", `${f.guid()},$,'Pset_Shared',$,(#${f.add("IFCPROPERTYSINGLEVALUE", "'Supplier',$,IFCLABEL('Block Co'),$")})`);
    f.add("IFCRELDEFINESBYPROPERTIES", `${f.guid()},$,$,$,(${walls.map((w) => `#${w}`).join(",")}),#${set}`);
    const model = landedFrom(f.text());
    const shared = Object.values(model.elements).filter((e) => String(e.kind) === IFC_SET_KIND);
    expect(shared).toHaveLength(1);
    const setId = shared[0]?.id ?? "";
    const wallIds = Object.values(model.elements).filter((e) => e.kind === "wall").map((e) => e.id);
    for (const policy of ["refuse", "disconnect", "cascade"] as const) {
      const refused = executeCommand(model, { type: "delete_elements", ids: [setId], policy } as Parameters<typeof executeCommand>[1]);
      expect(refused.ok).toBe(false);
      if (refused.ok) continue;
      expect(refused.error.code).toBe("has_dependents");
      expect(refused.error.message).toMatch(/2 imported elements .* still keep this set from their IFC file/);
      expect(refused.error.elementIds).toEqual(expect.arrayContaining([...wallIds, setId]));
    }
    // With one of the two walls it still refuses; with both, or once both are gone, it goes.
    expect(executeCommand(model, { type: "delete_elements", ids: [setId, wallIds[0] ?? ""], policy: "refuse" } as Parameters<typeof executeCommand>[1]).ok).toBe(false);
    expect(executeCommand(model, { type: "delete_elements", ids: [setId, ...wallIds], policy: "refuse" } as Parameters<typeof executeCommand>[1]).ok).toBe(true);
    const bare = executeCommand(model, { type: "delete_elements", ids: wallIds, policy: "refuse" } as Parameters<typeof executeCommand>[1]);
    if (!bare.ok) throw new Error(JSON.stringify(bare.error));
    const orphan = executeCommand(bare.model, { type: "delete_elements", ids: [setId], policy: "refuse" } as Parameters<typeof executeCommand>[1]);
    expect(orphan.ok).toBe(true);
  });

  it("an edited element leaves out the lengths, areas and volumes in its kept property sets, with a warning naming it", () => {
    const text = wallWithSet("PSet_Revit_Dimensions", (f) => [
      f.add("IFCPROPERTYSINGLEVALUE", "'Unconnected Height',$,IFCLENGTHMEASURE(3000.),$"),
      f.add("IFCPROPERTYSINGLEVALUE", "'Area',$,IFCAREAMEASURE(12.),$"),
      f.add("IFCPROPERTYSINGLEVALUE", "'Comments',$,IFCTEXT('Block wall'),$"),
    ]);
    const model = landedFrom(text);
    const wall = only(model, "wall");
    const before = exportIfc({ model, project: PROJECT, timeStamp: STAMP });
    expect(before.text).toContain("'Unconnected Height'");
    const edited = executeCommand(model, { type: "move_wall", wallId: wall.id, delta: { x: 0, y: 500 } });
    if (!edited.ok) throw new Error(JSON.stringify(edited.error));
    const after = exportIfc({ model: edited.model, project: PROJECT, timeStamp: STAMP });
    expect(after.text).not.toContain("'Unconnected Height'");
    expect(after.text).not.toMatch(/'Area',\$,IFCAREAMEASURE/);
    expect(after.text).toContain("'Comments'");
    expect(after.report.warnings.filter((w) => w.startsWith(`${wall.id}: 2 sizes kept from its imported file left out (Unconnected Height, Area)`))).toHaveLength(1);
  });

  it("removes a nested size after resizing a wall and keeps its sibling label on re-import", () => {
    const text = wallWithSet("Pset_Nested", (f) => {
      const width = f.add("IFCPROPERTYSINGLEVALUE", "'NestedWidth',$,IFCLENGTHMEASURE(200.),$");
      const label = f.add("IFCPROPERTYSINGLEVALUE", "'Finish',$,IFCLABEL('Paint'),$");
      const inner = f.add("IFCCOMPLEXPROPERTY", `'Inner',$,'Panel',(#${width},#${label})`);
      return [f.add("IFCCOMPLEXPROPERTY", `'Outer',$,'Assembly',(#${inner})`)];
    });
    const model = landedFrom(text);
    const wall = only(model, "wall");
    const before = exportIfc({ model, project: PROJECT, timeStamp: STAMP });
    expect(before.text).toContain("'NestedWidth'");
    expect(before.report.warnings.join("\n")).not.toContain("NestedWidth");

    const edited = withUpgradePolicy(() => true, () => executeCommand(model, { type: "set_element_thickness", elementIds: [wall.id], thicknessMm: 300 }));
    if (!edited.ok) throw new Error(JSON.stringify(edited.error));
    const after = exportIfc({ model: edited.model, project: PROJECT, timeStamp: STAMP });
    expect(after.report.warnings.filter((w) => w.includes("1 size kept from its imported file left out (NestedWidth)"))).toHaveLength(1);
    expect(after.text).not.toContain("'NestedWidth'");
    expect(prop(keptOfWall(after.text), "Pset_Nested", "Outer")).toEqual({
      kind: "complex", usage: "Assembly",
      properties: [{
        name: "Inner",
        value: {
          kind: "complex", usage: "Panel",
          properties: [{ name: "Finish", value: { kind: "single", value: "Paint", measure: "IFCLABEL" } }],
        },
      }],
    });
  });

  it("an edited element leaves out a size however the file writes it: a number with a length unit, a choice, a range, a table, a group", () => {
    const text = wallWithSet("Pset_Sizes", (f) => {
      const mm = f.add("IFCSIUNIT", "*,.LENGTHUNIT.,.MILLI.,.METRE.");
      const m2 = f.add("IFCSIUNIT", "*,.AREAUNIT.,$,.SQUARE_METRE.");
      const choices = f.add("IFCPROPERTYENUMERATION", `'PEnum_Thickness',(IFCLENGTHMEASURE(100.),IFCLENGTHMEASURE(200.)),#${mm}`);
      const realChoices = f.add("IFCPROPERTYENUMERATION", `'PEnum_RealThickness',(IFCREAL(100.),IFCREAL(200.)),#${mm}`);
      return [
        f.add("IFCPROPERTYSINGLEVALUE", `'RealWidth',$,IFCREAL(200.),#${mm}`),
        f.add("IFCPROPERTYSINGLEVALUE", `'RealArea',$,IFCREAL(12.),#${m2}`),
        f.add("IFCPROPERTYENUMERATEDVALUE", `'ThicknessChoice',$,(IFCLENGTHMEASURE(200.)),#${choices}`),
        f.add("IFCPROPERTYENUMERATEDVALUE", `'RealThicknessChoice',$,(IFCREAL(200.)),#${realChoices}`),
        f.add("IFCPROPERTYBOUNDEDVALUE", `'ThicknessRange',$,IFCPOSITIVELENGTHMEASURE(250.),IFCPOSITIVELENGTHMEASURE(150.),$,$`),
        f.add("IFCPROPERTYTABLEVALUE", `'LossByThickness',$,(IFCREAL(36.),IFCREAL(48.)),(IFCLENGTHMEASURE(100.),IFCLENGTHMEASURE(200.)),$,$,$,.LINEAR.`),
        f.add("IFCCOMPLEXPROPERTY", `'Measured',$,'Survey',(#${f.add("IFCPHYSICALCOMPLEXQUANTITY", `'Layers',$,(#${f.add("IFCQUANTITYLENGTH", "'LayerWidth',$,$,200.,$")}),'LAYER',$,$`)})`),
        f.add("IFCPROPERTYSINGLEVALUE", "'Ratio',$,IFCREAL(0.5),$"),
        f.add("IFCPROPERTYSINGLEVALUE", "'Comments',$,IFCTEXT('Block wall'),$"),
      ];
    });
    const model = landedFrom(text);
    const wall = only(model, "wall");
    const before = exportIfc({ model, project: PROJECT, timeStamp: STAMP });
    for (const name of ["RealWidth", "RealArea", "ThicknessChoice", "RealThicknessChoice", "ThicknessRange", "LossByThickness", "Measured", "Ratio", "Comments"]) expect(before.text).toContain(`'${name}'`);
    // An enumeration of lengths keeps the unit it names, so it is written, and comes back the same.
    expect(before.report.warnings.join("\n")).not.toMatch(/didn't say what unit/);
    const again = keptOfWall(before.text);
    const thickness = prop(again, "Pset_Sizes", "ThicknessChoice");
    if (thickness?.kind !== "enumerated") throw new Error("missing thickness choice");
    expect(keptValueText(thickness)).toBe("200 mm (of 100, 200 mm)");
    expect(thickness).toEqual({ kind: "enumerated", values: [200], measure: "IFCLENGTHMEASURE", unit: "mm", enumeration: { name: "PEnum_Thickness", choices: [100, 200] } });
    expect(prop(again, "Pset_Sizes", "RealThicknessChoice")).toMatchObject({ kind: "enumerated", values: [200], unit: "mm" });
    const edited = withUpgradePolicy(() => true, () => executeCommand(model, { type: "set_element_thickness", elementIds: [wall.id], thicknessMm: 300 }));
    if (!edited.ok) throw new Error(JSON.stringify(edited.error));
    const after = exportIfc({ model: edited.model, project: PROJECT, timeStamp: STAMP });
    const gone = ["RealWidth", "RealArea", "ThicknessChoice", "RealThicknessChoice", "ThicknessRange", "LossByThickness", "LayerWidth"];
    expect(gone.filter((name) => after.text.includes(`'${name}'`))).toEqual([]);
    // A group left with nothing in it goes too; a ratio and a text stay.
    expect(after.text).not.toContain("'Measured'");
    expect(after.text).toContain("'Ratio'");
    expect(after.text).toContain("'Comments'");
    const warning = after.report.warnings.find((w) => w.startsWith(`${wall.id}: 7 sizes kept from its imported file left out`));
    expect(warning).toBeDefined();
  });

  it("a property set and a quantity set of the same name each get their own GlobalId, and the element stays in the file", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    const wall = f.wall("Level 1", "Same names", [0, 0], 4000, 200, 3000);
    const pset = f.add("IFCPROPERTYSET", `${f.guid()},$,'Pset_Dup',$,(#${f.add("IFCPROPERTYSINGLEVALUE", "'A',$,IFCLABEL('a'),$")})`);
    const qto = f.add("IFCELEMENTQUANTITY", `${f.guid()},$,'Pset_Dup',$,$,(#${f.add("IFCQUANTITYLENGTH", "'Q',$,$,5.,$")})`);
    f.add("IFCRELDEFINESBYPROPERTIES", `${f.guid()},$,$,$,(#${wall}),#${pset}`);
    f.add("IFCRELDEFINESBYPROPERTIES", `${f.guid()},$,$,$,(#${wall}),#${qto}`);
    const exported = exportIfc({ model: landedFrom(f.text()), project: PROJECT, timeStamp: STAMP });
    expect(exported.report.warnings.join("\n")).not.toMatch(/twice/);
    expect(exported.report.byEntity.IFCWALL ?? exported.report.byEntity.IfcWall).toBe(1);
    const again = keptOfWall(exported.text);
    expect(again.filter((s) => s.name === "Pset_Dup").map((s) => s.kind).sort()).toEqual(["properties", "quantities"]);
  });

  it("the IFC4 architecture profile leaves kept sets out with a note, and still writes the wall", () => {
    const text = wallWithSet("Pset_Note", (f) => [
      f.add("IFCPROPERTYSINGLEVALUE", "'Note',$,IFCTEXT('a note'),$"),
      f.add("IFCPROPERTYSINGLEVALUE", "'Depth',$,IFCLENGTHMEASURE(5.),$"),
      f.add("IFCPROPERTYSINGLEVALUE", "'Fill',$,IFCVOLUMEMEASURE(5.),$"),
    ]);
    const exported = exportIfc4Architecture({ model: landedFrom(text), project: { ...PROJECT, number: "1" }, timeStamp: STAMP });
    expect(exported.text).toContain("IFCWALL(");
    expect(exported.text).not.toContain("'Pset_Note'");
    expect(exported.report.warnings).toEqual([]);
    expect(exported.report.notes).toEqual([expect.stringMatching(/^1 set kept from imported IFC files left out: the IFC4 architecture profile writes the model's own fields only/)]);
  });
});
