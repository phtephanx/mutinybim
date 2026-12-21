/** @jest-environment node */
import { importIfc, readIfcSource } from "../src";
import { IfcText, hostModel } from "./i9-fixtures";

const opts = { model: hostModel(), referenceId: "ref", sourceKey: "test", sourceId: "v1", label: "Structure", disciplines: ["structural"] };

function fixture() {
  const t = IfcText.start();
  t.storey("Level 1", 0);
  const solid = t.extrude(t.rect(300, 400), 3000);
  const body = t.body([solid]);
  t.product("Level 1", "IFCCOLUMN", "Control", [4200, 300, 0], body, ".COLUMN.");
  return { t, solid, body };
}

function check(text: string) {
  const plan = importIfc(text, opts);
  const columns = plan.records.filter(el => el.kind === "column");
  expect(columns).toHaveLength(1);
  expect(columns[0]).toMatchObject({ height: 3000 });
  const product = readIfcSource(text, opts).products.find(p => p.name === "Suspect")!;
  expect(product.geometry.unread).toBeTruthy();
  expect(product.geometry.extrusions).toHaveLength(0);
  expect(product.geometry.bounds).toBeNull();
  return product;
}

it.each(["missing axis", "missing parent axis", "bad origin", "parallel axes", "cycle"])("does not place a column at a fallback origin with %s", fault => {
  const { t, body } = fixture();
  const axis = t.axis3([100, 0, 0]);
  const parent = t.place(null, fault === "missing parent axis" ? 99999 : axis);
  const relative = fault === "missing axis" ? 99999 : fault === "bad origin" ? t.add("IFCAXIS2PLACEMENT3D", "#99999,$,$")
    : fault === "parallel axes" ? t.axis3([0,0,0], [0,0,1], [0,0,1]) : axis;
  const place = t.place(parent, relative);
  const id = t.add("IFCCOLUMN", `${t.guid()},$,'Suspect',$,$,#${place},#${body},$,.COLUMN.`);
  t.contained.get(t.storeys.get("Level 1")!)!.push(id);
  const text = t.text();
  const input = fault === "cycle" ? text.replace(`#${parent}=IFCLOCALPLACEMENT($,`, `#${parent}=IFCLOCALPLACEMENT(#${place},`) : text;
  expect(check(input).placement).toBeNull();
});

it.each(["missing target", "missing target with type", "bad target", "bad scale", "bad axis", "missing source", "type source", "singular"])("rejects a mapped column with %s", fault => {
  const { t, solid } = fixture();
  const rep = t.add("IFCSHAPEREPRESENTATION", `#${t.context},'Body','SweptSolid',(#${solid})`);
  const source = fault === "missing source" || fault === "type source" ? 99999 : t.axis3([0,0,0]);
  const map = t.add("IFCREPRESENTATIONMAP", `#${source},#${rep}`);
  const origin = t.pt(0,0,0);
  const axis = fault === "bad axis" ? "#99999" : fault === "singular" ? `#${t.dir(0,1,0)}` : "$";
  const target = fault.startsWith("missing target") ? 99999 : fault === "bad target" ? origin
    : t.add("IFCCARTESIANTRANSFORMATIONOPERATOR3D", `${axis},#${t.dir(0,1,0)},#${origin},${fault === "bad scale" ? "-2." : "1."},$`);
  const item = t.add("IFCMAPPEDITEM", `#${map},#${target}`);
  const id = t.product("Level 1", "IFCCOLUMN", "Suspect", [2000,0,0], fault === "type source" ? null : t.body([item]), ".COLUMN.");
  if (fault === "type source" || fault === "missing target with type") {
    const type = t.add("IFCCOLUMNTYPE", `${t.guid()},$,'Template',$,$,$,(#${map}),$,$,.COLUMN.`);
    t.add("IFCRELDEFINESBYTYPE", `${t.guid()},$,$,$,(#${id}),#${type}`);
    if (fault === "missing target with type") {
      check(t.text());
      return;
    }
    // Without an occurrence body or a usable type, the column belongs in the unreadable count.
    const source = readIfcSource(t.text(), opts);
    expect(source.products.map(p => p.name)).toEqual(["Control"]);
    expect(source.unreadable).toContainEqual(expect.objectContaining({ entity: "IfcColumn", count: 1 }));
    expect(importIfc(t.text(), opts).records.filter(el => el.kind === "column")).toHaveLength(1);
    return;
  }
  check(t.text());
});

it("counts a broken type-only bar as unreadable and keeps the neighbouring bar", () => {
  const { t } = fixture();
  const solid = t.extrude(t.circle(8), 2000);
  const rep = t.add("IFCSHAPEREPRESENTATION", `#${t.context},'Body','SweptSolid',(#${solid})`);
  for (const valid of [false, true]) {
    const bar = t.product("Level 1", "IFCREINFORCINGBAR", valid ? "Good" : "Broken", [valid ? 200 : 0, 0, 0], null, "$,16.,$,$,.MAIN.,$");
    const map = t.add("IFCREPRESENTATIONMAP", `#${valid ? t.axis3([0, 0, 0]) : 99999},#${rep}`);
    const type = t.add("IFCREINFORCINGBARTYPE", `${t.guid()},$,'B16',$,$,$,(#${map}),$,$,.MAIN.,16.,$,$,$,$,$`);
    t.add("IFCRELDEFINESBYTYPE", `${t.guid()},$,$,$,(#${bar}),#${type}`);
  }
  const source = readIfcSource(t.text(), opts);
  const bars = source.products.filter(p => p.entity === "IfcReinforcingBar");
  expect(bars.map(p => p.name)).toEqual(["Good"]);
  expect(bars[0]!.geometry.extrusions).toHaveLength(1);
  expect(source.unreadable).toContainEqual(expect.objectContaining({ entity: "IfcReinforcingBar", count: 1 }));
});

it.each([false, true])("applies the 64-frame limit independently of product order (parent first: %s)", parentFirst => {
  const { t, body } = fixture();
  const axis = t.axis3([10, 0, 0]);
  let parent = t.place(null, axis);
  for (let i = 1; i < 64; i++) parent = t.place(parent, axis);
  const child = t.place(parent, axis);
  for (const p of parentFirst ? [parent, child] : [child, parent]) {
    const id = t.add("IFCCOLUMN", `${t.guid()},$,'${p === parent ? "At limit" : "Too deep"}',$,$,#${p},#${body},$,.COLUMN.`);
    t.contained.get(t.storeys.get("Level 1")!)!.push(id);
  }
  const { products } = readIfcSource(t.text(), opts);
  expect(products.find(p => p.name === "At limit")!.placement?.origin.x).toBe(640);
  expect(products.find(p => p.name === "Too deep")!.placement).toBeNull();
});

it.each(["bad placement", "bad map", "good"])("checks a small mapped opening before discounting it (%s)", fault => {
  const { t } = fixture();
  const wall = t.wall("Level 1", "W", [0, 0], 5000, 200, 3000);
  const solid = t.extrude(t.rect(100, 200), 100);
  const rep = t.add("IFCSHAPEREPRESENTATION", `#${t.context},'Body','SweptSolid',(#${solid})`);
  const map = t.add("IFCREPRESENTATIONMAP", `#${t.axis3([0,0,0])},#${rep}`);
  const target = fault === "bad map" ? 99999 : t.add("IFCCARTESIANTRANSFORMATIONOPERATOR3D", `$,$,#${t.pt(0,0,0)},$,$`);
  const item = t.add("IFCMAPPEDITEM", `#${map},#${target}`);
  const place = t.place(null, fault === "bad placement" ? 99999 : t.axis3([1500,0,0]));
  const opening = t.add("IFCOPENINGELEMENT", `${t.guid()},$,'Void',$,$,#${place},#${t.body([item])},$,.OPENING.`);
  t.add("IFCRELVOIDSELEMENT", `${t.guid()},$,$,$,#${wall},#${opening}`);
  expect(importIfc(t.text(), opts).records.filter(el => el.kind === "wall")).toHaveLength(fault === "good" ? 1 : 0);
});

it("respects the second scale of a planar map and leaves elevation unchanged", () => {
  const { t, solid } = fixture();
  const rep = t.add("IFCSHAPEREPRESENTATION", `#${t.context},'Body','SweptSolid',(#${solid})`);
  const map = t.add("IFCREPRESENTATIONMAP", `#${t.axis2([0,0])},#${rep}`);
  const target = t.add("IFCCARTESIANTRANSFORMATIONOPERATOR2DNONUNIFORM", `$,$,#${t.pt(0,0)},2.,3.`);
  const item = t.add("IFCMAPPEDITEM", `#${map},#${target}`);
  t.product("Level 1", "IFCCOLUMN", "Scaled", [0,0,0], t.body([item]), ".COLUMN.");
  expect(readIfcSource(t.text(), opts).products.find(p => p.name === "Scaled")!.geometry.bounds).toEqual({
    min: { x: -300, y: -600, z: 0 }, max: { x: 300, y: 600, z: 3000 },
  });
});
