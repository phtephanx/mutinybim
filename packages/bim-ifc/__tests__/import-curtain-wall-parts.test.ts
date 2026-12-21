/** @jest-environment node */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { importIfc, readIfcSource } from "../src";
import { hostModel, IfcText } from "./i9-fixtures";

/**
 * A curtain wall as Revit writes it: an IfcCurtainWall with no shape of its own, and its mullions (IfcMember),
 * panels (IfcPlate), doors and windows put in it with IfcRelAggregates. The curtain wall stays on the linked model;
 * its mullions and panels come in on their own. Its doors and windows have no wall to go in, and their reason says
 * they are part of a curtain wall, instead of "the file doesn't say which wall it is in", which the file does say.
 * Only that reason changes: a frame piece, or one inside two walls, keeps its own.
 * Synthetic STEP only.
 */

beforeAll(() => installFirstPartyAddOns());

const IN_CURTAIN_WALL = "it is part of a curtain wall, which stays on the linked model";
const NO_WALL = "the file doesn't say which wall it is in, and it isn't inside a wall on its level, lined up with it";
const IN_TWO_WALLS = "the file doesn't say which wall it is in, and it is inside 2 walls, so which one isn't clear";
const PART_OF_FRAME =
  "it has no size of its own and stands against a door or window that has one, so it is part of that one's frame, not a door or window by itself";

function box(f: IfcText, x: number, y: number, z: number): number {
  return f.body([f.extrude(f.rect(x, y), z)]);
}

/** A 3000 mm curtain wall along +x from `x0`: a mullion, a panel, a door and a window, all aggregated into it. */
function curtainWall(f: IfcText, x0: number): number {
  const cw = f.product("Level 1", "IFCCURTAINWALL", `CW ${x0}`, [x0, 0, 0], null, ".NOTDEFINED.");
  const parts = [
    f.product("Level 1", "IFCMEMBER", "Mullion", [x0, 0, 0], box(f, 50, 150, 2400), ".MULLION."),
    f.product("Level 1", "IFCPLATE", "Panel", [x0 + 750, 0, 0], box(f, 1400, 25, 2400), ".CURTAIN_PANEL."),
    f.product("Level 1", "IFCDOOR", "CW Door", [x0 + 2250, 0, 0], box(f, 1400, 60, 2100), "2100.,1400.", { tag: "D-CW" }),
    f.product("Level 1", "IFCWINDOW", "CW Window", [x0 + 750, 0, 900], box(f, 1200, 60, 1200), "1200.,1200.", { tag: "W-CW" }),
  ];
  f.add("IFCRELAGGREGATES", `${f.guid()},$,$,$,#${cw},(${parts.map((p) => `#${p}`).join(",")})`);
  return cw;
}

function plan(text: string) {
  const opts = { model: hostModel(), referenceId: "ref", sourceKey: "v1", sourceId: "v1", label: "Curtain walls", disciplines: ["architecture"] };
  const planned = importIfc(text, opts);
  const linked = planned.report.classes.flatMap((c) => c.linked.map((l) => ({ label: c.label, ...l })));
  return { planned, products: readIfcSource(text, opts).products, linked };
}

describe("a door or window in a curtain wall", () => {
  it("stays linked with a reason that names the curtain wall it is part of", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    curtainWall(f, 0);
    const { products, linked } = plan(f.text());
    const named = (name: string) => products.find((p) => p.name === name);
    const cw = named("CW Door")?.curtainWallId;
    expect(cw).toEqual(expect.any(String));
    for (const name of ["Mullion", "Panel", "CW Window"]) expect(named(name)?.curtainWallId).toBe(cw);
    expect(linked).toEqual(expect.arrayContaining([
      { label: "Doors", reason: IN_CURTAIN_WALL, count: 1 },
      { label: "Windows", reason: IN_CURTAIN_WALL, count: 1 },
    ]));
    expect(linked.some((l) => l.reason.startsWith("the file doesn't say which wall"))).toBe(false);
  });

  it("changes only the reason: the mullion and panel still come in, the doors and windows still don't", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    curtainWall(f, 0);
    const { planned, products } = plan(f.text());
    const ids = (names: string[]) => names.map((n) => products.find((p) => p.name === n)?.sourceId ?? "");
    for (const id of ids(["Mullion", "Panel"])) expect(planned.converted.has(id)).toBe(true);
    for (const id of ids(["CW Door", "CW Window"])) expect(planned.converted.has(id)).toBe(false);
  });

  it("a door in no curtain wall keeps its own reason", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    f.product("Level 1", "IFCDOOR", "Free door", [3000, 2000, 0], box(f, 900, 60, 2100), "2100.,900.", { tag: "D1" });
    const { products, linked } = plan(f.text());
    expect(products.find((p) => p.name === "Free door")?.curtainWallId).toBeUndefined();
    expect(linked).toEqual(expect.arrayContaining([{ label: "Doors", reason: NO_WALL, count: 1 }]));
  });

  it.each([true, false])("a second parent cannot decide the reason by STEP order (curtain last %s)", (curtainLast) => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    const cw = f.product("Level 1", "IFCCURTAINWALL", "Facade", [0, 0, 0], null, ".NOTDEFINED.");
    const assembly = f.product("Level 1", "IFCELEMENTASSEMBLY", "Assembly", [0, 0, 0], null);
    const door = f.product("Level 1", "IFCDOOR", "Shared", [0, 0, 0], box(f, 900, 60, 2100), "2100.,900.");
    for (const owner of curtainLast ? [assembly, cw] : [cw, assembly]) {
      f.add("IFCRELAGGREGATES", `${f.guid()},$,$,$,#${owner},(#${door})`);
    }
    const { products, linked, planned } = plan(f.text());
    const opening = products.find(p => p.name === "Shared")!;
    expect(opening.curtainWallId).toBeUndefined();
    expect(planned.converted.has(opening.sourceId)).toBe(false);
    expect(linked).toContainEqual({ label: "Doors", reason: NO_WALL, count: 1 });
  });

  it.each(["IFCCOLUMN", "IFCGROUP"])("ignores a shapeless curtain wall whose GlobalId also names an %s", (type) => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    curtainWall(f, 0);
    if (type === "IFCGROUP") f.add("IFCGROUP", `${f.guid()},$,'Other',$,$`);
    else f.product("Level 1", "IFCCOLUMN", "Other", [10000, 0, 0], box(f, 300, 300, 3000), ".COLUMN.");
    const original = f.text();
    const id = original.match(/IFCCURTAINWALL\('([^']+)'/)![1]!;
    const { products, linked } = plan(original.replace(/IFC(COLUMN|GROUP)\('[^']+'/, () => `${type}('${id}'`));
    expect(products.find(p => p.name === "CW Door")?.curtainWallId).toBeUndefined();
    expect(linked).toContainEqual({ label: "Doors", reason: NO_WALL, count: 1 });
  });

  it("follows a door through an intermediate assembly, but not through a cycle", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    const cw = f.product("Level 1", "IFCCURTAINWALL", "Facade", [0, 0, 0], null);
    const unit = f.product("Level 1", "IFCELEMENTASSEMBLY", "Unit", [0, 0, 0], null);
    const door = f.product("Level 1", "IFCDOOR", "Leaf", [0, 0, 0], box(f, 900, 60, 2100), "2100.,900.");
    f.add("IFCRELAGGREGATES", `${f.guid()},$,$,$,#${unit},(#${door})`);
    f.add("IFCRELAGGREGATES", `${f.guid()},$,$,$,#${cw},(#${unit})`);
    const text = f.text();
    const result = plan(text);
    expect(result.linked).toContainEqual({ label: "Doors", reason: IN_CURTAIN_WALL, count: 1 });
    const cycle = text.replace(`#${cw},(#${unit})`, `#${door},(#${unit})`);
    expect(cycle).not.toBe(text);
    expect(plan(cycle).linked).toContainEqual({ label: "Doors", reason: NO_WALL, count: 1 });
  });

  it("a part of another whole (a stair's flight) isn't taken for a curtain wall's", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    const stair = f.product("Level 1", "IFCSTAIR", "Stair", [0, 0, 0], null, ".STRAIGHT_RUN_STAIR.");
    const flight = f.product("Level 1", "IFCSTAIRFLIGHT", "Flight", [0, 0, 0], box(f, 1000, 3000, 1500), ".STRAIGHT.");
    f.add("IFCRELAGGREGATES", `${f.guid()},$,$,$,#${stair},(#${flight})`);
    const { products } = plan(f.text());
    for (const p of products) expect(p.curtainWallId).toBeUndefined();
  });

  it("a frame piece in a curtain wall keeps its own reason, on its own line", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    const cw = curtainWall(f, 0);
    const frame = f.product("Level 1", "IFCDOOR", "Frame piece", [2250, 0, 0], box(f, 1400, 60, 2100), "", { tag: "F" });
    f.add("IFCRELAGGREGATES", `${f.guid()},$,$,$,#${cw},(#${frame})`);
    const { products, linked } = plan(f.text());
    expect(products.find((p) => p.name === "Frame piece")?.curtainWallId).toEqual(expect.any(String));
    expect(linked.filter((l) => l.label === "Doors")).toEqual(expect.arrayContaining([
      { label: "Doors", reason: PART_OF_FRAME, count: 1 },
      { label: "Doors", reason: IN_CURTAIN_WALL, count: 1 },
    ]));
  });

  it("one inside two walls keeps saying which one isn't clear", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    f.wall("Level 1", "A", [0, 0], 6000, 200, 3000);
    f.wall("Level 1", "B", [0, 0], 6000, 200, 3000);
    curtainWall(f, 1000);
    const { linked } = plan(f.text());
    expect(linked).toEqual(expect.arrayContaining([
      { label: "Doors", reason: IN_TWO_WALLS, count: 1 },
      { label: "Windows", reason: IN_TWO_WALLS, count: 1 },
    ]));
    expect(linked.some((l) => l.reason === IN_CURTAIN_WALL)).toBe(false);
  });

  it("a curtain-wall door that sits inside a converted wall still goes in that wall", () => {
    const f = IfcText.start();
    f.storey("Level 1", 0);
    f.wall("Level 1", "Host", [0, 0], 6000, 200, 3000);
    curtainWall(f, 1000);
    const { planned, products } = plan(f.text());
    const doorId = products.find((p) => p.name === "CW Door")?.sourceId ?? "";
    const record = planned.records.find((r) => r.id === planned.converted.get(doorId));
    expect(record).toMatchObject({ kind: "opening", openingType: "door", offset: 3250 });
  });
});
