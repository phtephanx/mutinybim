/** @jest-environment node */
import { importIfc, readIfcSource } from "../src";
import { IfcText, hostModel } from "./i9-fixtures";

const opts = { model: hostModel(), referenceId: "ref", sourceKey: "test", sourceId: "v1", label: "Building", disciplines: ["structural", "architectural", "mechanical"] };
const products = [
  ["IFCCOLUMN", ".COLUMN."],
  ["IFCREINFORCINGBAR", ".MAIN."],
  ["IFCBEAM", ".BEAM."],
  ["IFCWALL", ".STANDARD."],
  ["IFCDUCTSEGMENT", ".RIGIDSEGMENT."],
  ["IFCPIPESEGMENT", ".RIGIDSEGMENT."],
] as const;
type Product = typeof products[number];
const broken = ["missing shape", "empty shape", "missing representation", "empty body", "missing item", "missing target", "cycle", 9, 11] as const;
type Body = typeof broken[number] | "type only" | "axis only" | "missing auxiliary item" | "empty reference" | 1 | 8;

// The type has a 3 m body. An occurrence with its own 4.5 m solid must never silently shrink to 3 m.
function fixture([entity, predefined]: Product, body: Body): string {
  const t = IfcText.start();
  t.storey("Level 1", 0);
  const bar = entity === "IFCREINFORCINGBAR";
  const horizontal = entity === "IFCBEAM" || entity.endsWith("SEGMENT");
  const profile = bar ? t.circle(8) : entity === "IFCPIPESEGMENT" ? t.circle(60) : entity === "IFCWALL" ? t.rect(6000, 200) : t.rect(300, 400);
  const position = horizontal ? t.axis3([0, 0, 0], [1, 0, 0], [0, 1, 0]) : null;
  const origin = t.axis3([0, 0, 0]);
  const mapOf = (item: number, kind: string) => {
    const rep = t.add("IFCSHAPEREPRESENTATION", `#${t.context},'Body','${kind}',(#${item})`);
    return t.add("IFCREPRESENTATIONMAP", `#${origin},#${rep}`);
  };
  const typeMap = mapOf(t.extrude(profile, 3000, position), "SweptSolid");
  const target = t.add("IFCCARTESIANTRANSFORMATIONOPERATOR3D", `$,$,#${t.pt(0, 0, 0)},1.,$`);
  let cycle: number | undefined;
  function occurrence(): number | null {
    switch (body) {
      case "type only": return null;
      case "axis only": return t.body([t.add("IFCPOLYLINE", `(#${t.pt(0, 0)},#${t.pt(1000, 0)})`)], "Axis", "Curve2D");
      case "missing auxiliary item": return t.body([99999], "Reference");
      case "empty reference": return t.body([], "Reference");
      case "missing shape": return 99999;
      case "empty shape": return t.add("IFCPRODUCTDEFINITIONSHAPE", "$,$,()");
      case "missing representation": return t.add("IFCPRODUCTDEFINITIONSHAPE", "$,$,(#99999)");
      case "empty body": return t.body([]);
      case "missing item": return t.body([99999]);
      case "missing target": return t.body([t.add("IFCMAPPEDITEM", `#${typeMap},#99999`)], "Body", "MappedRepresentation");
      case "cycle":
        cycle = t.add("IFCMAPPEDITEM", `#${mapOf(99998, "MappedRepresentation")},#${target}`);
        return t.body([cycle], "Body", "MappedRepresentation");
      default: {
        let item = t.extrude(profile, 4500, position);
        for (let i = 0; i < body; i++) {
          const map = mapOf(item, i === 0 ? "SweptSolid" : "MappedRepresentation");
          item = t.add("IFCMAPPEDITEM", `#${map},#${target}`);
        }
        return t.body([item], "Body", "MappedRepresentation");
      }
    }
  }
  const id = t.product("Level 1", entity, "Subject", [2000, 0, 0], occurrence(), bar ? "$,16.,$,$,.MAIN.,$" : predefined);
  const type = t.add(entity + "TYPE", `${t.guid()},$,'Template',$,$,$,(#${typeMap}),$,$,${predefined}${bar ? ",16.,$,$,$,$,$" : ""}`);
  t.add("IFCRELDEFINESBYTYPE", `${t.guid()},$,$,$,(#${id}),#${type}`);
  const text = t.text();
  return cycle ? text.replace("#99998)", `#${cycle})`) : text;
}

for (const product of products) {
  describe(product[0], () => {
    it.each(broken)("withholds the type solid for an unreadable occurrence (%s)", body => {
      const text = fixture(product, body);
      const subject = readIfcSource(text, opts).products.find(p => p.name === "Subject");
      expect(subject?.geometry.unread).toBeTruthy();
      expect(subject?.geometry.extrusions).toEqual([]);
      expect(subject?.geometry.bounds).toBeNull();
      const records = importIfc(text, opts).records;
      expect(records.filter(e => e.kind !== "level")).toEqual([]);
    });

    it.each(["type only", "axis only", "missing auxiliary item", "empty reference", 1, 8] as const)("reads the correct solid when the body is absent or valid (%s)", body => {
      const text = fixture(product, body);
      const expected = typeof body === "number" ? 4500 : 3000;
      const subject = readIfcSource(text, opts).products.find(p => p.name === "Subject");
      expect(subject?.geometry.unread).toBeNull();
      expect(subject?.geometry.extrusions.map(({ along }) => Math.hypot(along.x, along.y, along.z))).toEqual([expected]);
      const records = importIfc(text, opts).records;
      if (product[0] === "IFCCOLUMN") expect(records).toContainEqual(expect.objectContaining({ kind: "column", height: expected }));
      if (product[0] === "IFCWALL") expect(records).toContainEqual(expect.objectContaining({ kind: "wall", height: expected }));
      if (product[0] === "IFCBEAM") expect(records).toContainEqual(expect.objectContaining({ kind: "beam", start: { x: 2000, y: 0 }, end: { x: 2000 + expected, y: 0 } }));
    });
  });
}
